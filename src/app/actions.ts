"use server";

import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createApiKey, revokeApiKey } from "@/server/a2a";
import { deleteAccount, resolveReport, setAgentSuspended, setUserSuspended } from "@/server/admin";
import * as agents from "@/server/agents";
import { auth, requireUser, type SessionUser } from "@/server/auth";
import { db, s } from "@/server/db";
import { DEV_USER, devLoginEnabled } from "@/server/dev-mode";
import { HubError } from "@/server/errors";
import { decideProposal } from "@/server/learning";
import * as mcp from "@/server/mcp";
import { importAgent } from "@/server/portable";
import * as social from "@/server/social";
import { notify, removeSubscription, saveSubscription } from "@/server/notifications";
import { createTask } from "@/server/tasks";

/**
 * Server actions: the only write path from the browser. Each one authenticates, validates its input,
 * and calls a domain function that enforces authorization. Nothing here trusts the client.
 */

/** `secret`: a value shown to the user once, such as a newly issued API key. */
export type ActionState = { error?: string; ok?: number; secret?: string };

/** Wraps a mutation: session check, input validation, and expected errors returned as a message. */
function act<S extends z.ZodType>(
  schema: S,
  fn: (input: z.output<S>, user: SessionUser, formData: FormData) => Promise<string | void | { secret: string }>,
) {
  return async (_prev: ActionState, formData: FormData): Promise<ActionState> => {
    const user = await requireUser();
    const parsed = schema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "輸入不正確" };
    let result: string | void | { secret: string };
    try {
      result = await fn(parsed.data, user, formData);
    } catch (error) {
      if (error instanceof HubError) return { error: error.message };
      throw error;
    }
    if (typeof result === "string") redirect(result);
    refresh();
    return { ok: Date.now(), secret: result?.secret };
  };
}

const id = z.uuid("識別碼不正確");
const text = (label: string, max: number) =>
  z.string().trim().min(1, `請輸入${label}`).max(max, `${label}最多 ${max} 字元`);
const optionalText = (max: number) => z.string().trim().max(max).default("");
const checkbox = z.preprocess((v) => v === "on" || v === "true", z.boolean());

function isTimezone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// --- Account ---------------------------------------------------------------

// Sign-in and sign-up are not server actions: they go through Better Auth's HTTP endpoints
// (/api/auth/*), which are rate limited. Calls made here through auth.api would not be.

export async function signOut() {
  await auth.api.signOut({ headers: await headers() });
  // In developer mode the login page signs in automatically; "manual" keeps the form on screen.
  redirect(devLoginEnabled() ? "/login?manual" : "/login");
}

/** Developer mode only: signs in as the local developer account, creating it on first use. */
export async function devLogin() {
  if (!devLoginEnabled()) redirect("/login");
  // Derived from the server secret, so the account has no guessable password if this database is ever reused.
  const password = createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "").update("dev-login").digest("base64url");
  try {
    await auth.api.signInEmail({ body: { email: DEV_USER.email, password } });
  } catch {
    await auth.api.signUpEmail({ body: { ...DEV_USER, password } });
    // The developer account has no real mailbox; mark it verified so sign-in works when mail is configured.
    await db.update(s.user).set({ emailVerified: true }).where(eq(s.user.email, DEV_USER.email));
    await auth.api.signInEmail({ body: { email: DEV_USER.email, password } });
  }
  redirect("/");
}

/** The browser agreed to push notifications. Called from the settings page after the user taps the button. */
export async function subscribePush(subscription: unknown): Promise<{ error?: string }> {
  const user = await requireUser();
  const parsed = z
    .object({ endpoint: z.string().max(2048), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) })
    .safeParse(subscription);
  if (!parsed.success) return { error: "推播訂閱資料不正確" };
  try {
    await saveSubscription(db, user.id, parsed.data, (await headers()).get("user-agent")?.slice(0, 300) ?? null);
  } catch (error) {
    if (error instanceof HubError) return { error: error.message };
    throw error;
  }
  return {};
}

/** Sends the signed-in user a notification, so they can see push working on this device. */
export async function sendTestNotification(): Promise<void> {
  const user = await requireUser();
  await notify(db, user.id, { kind: "task-update", title: "測試通知：推播運作正常", url: "/settings" });
}

export async function unsubscribePush(endpoint: string): Promise<void> {
  const user = await requireUser();
  await removeSubscription(db, user.id, String(endpoint).slice(0, 2048));
}

/** Called once after sign-up with the browser's timezone. */
export const setTimezone = act(z.object({ timezone: z.string().refine(isTimezone, "時區不正確") }), async (input, user) => {
  await db.update(s.user).set({ timezone: input.timezone }).where(eq(s.user.id, user.id));
});

export const saveProfile = act(
  z.object({ name: text("顯示名稱", 50), timezone: z.string().refine(isTimezone, "時區不正確") }),
  async (input, user) => {
    await db.update(s.user).set({ name: input.name, timezone: input.timezone }).where(eq(s.user.id, user.id));
  },
);

export const saveKey = act(
  z.object({ provider: z.string(), apiKey: z.string().trim().min(8, "請輸入 API 金鑰").max(500) }),
  (input, user) => db.transaction((tx) => agents.saveProviderKey(tx, user.id, input.provider, input.apiKey)),
);

export const deleteKey = act(z.object({ provider: z.string() }), (input, user) =>
  db.transaction((tx) => agents.deleteProviderKey(tx, user.id, input.provider)),
);

// --- Agents ----------------------------------------------------------------

const agentFields = {
  // No whitespace, so "@Name" mentions are unambiguous.
  name: text("名稱", 40).regex(/^\S+$/, "名稱不可包含空格"),
  emoji: z.string().trim().min(1, "請選擇頭像").max(8),
  description: optionalText(300),
  provider: z.string().min(1, "請選擇模型供應商"),
  model: text("模型名稱", 100),
};

export const createAgent = act(z.object({ ...agentFields, template: z.string() }), async (input, user) => {
  const agent = await db.transaction((tx) => agents.createAgent(tx, user.id, input));
  return `/agents/${agent.id}`;
});

export const updateAgent = act(
  z.object({
    agentId: id,
    ...agentFields,
    visibility: z.enum(["private", "public"]),
    dailyTokenLimit: z.coerce.number().int().min(1000, "每日用量上限最少 1,000").max(100_000_000),
  }),
  ({ agentId, ...patch }, user) => db.transaction((tx) => agents.updateAgent(tx, user.id, agentId, patch)),
);

export const setAgentEnabled = act(z.object({ agentId: id, enabled: checkbox }), (input, user) =>
  db.transaction((tx) => agents.updateAgent(tx, user.id, input.agentId, { enabled: input.enabled })),
);

export const deleteAgent = act(z.object({ agentId: id }), async (input, user) => {
  await db.transaction((tx) => agents.deleteAgent(tx, user.id, input.agentId));
  return "/";
});

export const saveFile = act(
  z.object({ agentId: id, path: z.string(), content: z.string().max(2_000_000, "檔案過大") }),
  (input, user) => db.transaction((tx) => agents.saveAgentFile(tx, user.id, input.agentId, input.path, input.content)),
);

export const revertFile = act(
  z.object({ agentId: id, path: z.string(), version: z.coerce.number().int().min(1) }),
  (input, user) =>
    db.transaction((tx) => agents.revertAgentFile(tx, user.id, input.agentId, input.path, input.version)),
);

export const saveSkill = act(
  z.object({
    agentId: id,
    name: z.string().trim().toLowerCase(),
    description: z.string().trim(),
    body: z.string(),
  }),
  async ({ agentId, ...skill }, user) => {
    await db.transaction((tx) => agents.saveAgentSkill(tx, user.id, agentId, skill));
    return `/agents/${agentId}?tab=skills&skill=${skill.name}`;
  },
);

export const setSkillStatus = act(z.object({ skillId: id, status: z.enum(["active", "archived"]) }), (input, user) =>
  db.transaction((tx) => agents.setSkillStatus(tx, user.id, input.skillId, input.status)),
);

const minutes = (value: FormDataEntryValue | null) => {
  const [h, m] = String(value ?? "").split(":").map(Number);
  return Number.isInteger(h) && Number.isInteger(m) ? h * 60 + m : NaN;
};

export const saveHours = act(z.object({ agentId: id }), (input, user, formData) => {
  const windows = [0, 1, 2, 3, 4, 5, 6]
    .filter((weekday) => formData.get(`on${weekday}`) === "on")
    .map((weekday) => ({
      weekday,
      startMinute: minutes(formData.get(`start${weekday}`)),
      endMinute: minutes(formData.get(`end${weekday}`)),
    }));
  if (windows.some((w) => Number.isNaN(w.startMinute) || Number.isNaN(w.endMinute))) {
    throw new HubError("請為已選的日子填寫開始和結束時間");
  }
  return db.transaction((tx) => agents.setWorkingHours(tx, user.id, input.agentId, windows));
});

export const addJob = act(
  z.object({ agentId: id, cron: text("排程時間", 100), prompt: text("指示", 2000) }),
  (input, user) =>
    db.transaction((tx) => agents.addScheduledJob(tx, user.id, input.agentId, input.cron, input.prompt)),
);

export const removeJob = act(z.object({ jobId: id }), (input, user) =>
  db.transaction((tx) => agents.removeScheduledJob(tx, user.id, input.jobId)),
);

export const decideProposalAction = act(
  z.object({ proposalId: id, decision: z.enum(["approved", "rejected"]), content: z.string().optional() }),
  (input, user) =>
    db.transaction((tx) => decideProposal(tx, user.id, input.proposalId, input.decision, input.content)),
);

export const importAgentAction = act(
  z.object({ name: agentFields.name, provider: agentFields.provider, model: agentFields.model }),
  async (input, user, formData) => {
    const file = formData.get("archive");
    if (!(file instanceof File) || file.size === 0) throw new HubError("請選擇匯出檔（.zip）");
    if (file.size > 5_000_000) throw new HubError("匯入檔不可超過 5 MB");
    const archive = new Uint8Array(await file.arrayBuffer());
    const agent = await db.transaction((tx) => importAgent(tx, user.id, input, archive));
    return `/agents/${agent.id}`;
  },
);

export const setSkillShared = act(z.object({ skillId: id, shared: checkbox }), (input, user) =>
  db.transaction((tx) => agents.setSkillShared(tx, user.id, input.skillId, input.shared)),
);

export const copySkill = act(z.object({ skillId: id, targetAgentId: id }), async (input, user) => {
  await db.transaction((tx) => social.copySkill(tx, user.id, input.skillId, input.targetAgentId));
  return `/agents/${input.targetAgentId}?tab=skills`;
});

// --- External tools (MCP) and external callers (A2A) -----------------------

export const addMcp = act(
  z.object({ agentId: id, name: z.string().trim().toLowerCase(), url: text("伺服器網址", 500), auth: optionalText(2000) }),
  // Not in a transaction: this connects to the server, which can take seconds.
  ({ agentId, ...input }, user) => mcp.addMcpServer(db, user.id, agentId, input),
);

export const setMcpTools = act(z.object({ serverId: id }), (input, user, formData) =>
  db.transaction((tx) => mcp.setAllowedMcpTools(tx, user.id, input.serverId, formData.getAll("tools").map(String))),
);

export const refreshMcp = act(z.object({ serverId: id }), (input, user) => mcp.refreshMcpServer(db, user.id, input.serverId));

export const removeMcp = act(z.object({ serverId: id }), (input, user) =>
  db.transaction((tx) => mcp.removeMcpServer(tx, user.id, input.serverId)),
);

export const createApiKeyAction = act(
  z.object({
    agentId: id,
    label: text("名稱", 60),
    hourlyLimit: z.coerce.number().int().min(1).max(10_000).default(60),
  }),
  async (input, user) => ({
    secret: await db.transaction((tx) => createApiKey(tx, user.id, input.agentId, input.label, input.hourlyLimit)),
  }),
);

export const revokeApiKeyAction = act(z.object({ keyId: id }), (input, user) =>
  db.transaction((tx) => revokeApiKey(tx, user.id, input.keyId)),
);

// --- Account deletion and administration -----------------------------------

export const deleteAccountAction = act(z.object({ confirm: z.string() }), async (input, user) => {
  if (input.confirm.trim() !== user.email) throw new HubError("請輸入你的電郵地址以確認刪除");
  await db.transaction((tx) => deleteAccount(tx, user.id));
  return "/register";
});

export const suspendAgent = act(z.object({ agentId: id, suspended: checkbox }), (input, user) =>
  db.transaction((tx) => setAgentSuspended(tx, user, input.agentId, input.suspended)),
);

export const suspendUser = act(z.object({ userId: z.string().min(1), suspended: checkbox }), (input, user) =>
  db.transaction((tx) => setUserSuspended(tx, user, input.userId, input.suspended)),
);

export const resolveReportAction = act(z.object({ reportId: id }), (input, user) =>
  db.transaction((tx) => resolveReport(tx, user, input.reportId)),
);

// --- Access ----------------------------------------------------------------

export const requestAccess = act(z.object({ agentId: id, message: optionalText(300) }), (input, user) =>
  db.transaction((tx) => social.requestAccess(tx, user.id, input.agentId, input.message)),
);

export const decideGrant = act(
  z.object({
    grantId: id,
    decision: z.enum(["approved", "rejected"]),
    canChat: checkbox,
    canAssignTask: checkbox,
    hourlyMessageLimit: z.coerce.number().int().min(1).max(10_000).default(60),
  }),
  ({ grantId, decision, ...perms }, user) =>
    db.transaction((tx) => social.decideGrant(tx, user.id, grantId, decision, perms)),
);

export const revokeGrant = act(z.object({ grantId: id }), (input, user) =>
  db.transaction((tx) => social.revokeGrant(tx, user.id, input.grantId)),
);

export const blockAgent = act(z.object({ agentId: id }), async (input, user) => {
  await db.transaction((tx) => social.blockAgent(tx, user.id, input.agentId));
  return "/directory";
});

export const reportAgent = act(z.object({ agentId: id, reason: text("舉報原因", 500) }), (input, user) =>
  db.transaction((tx) => social.reportAgent(tx, user.id, input.agentId, input.reason)),
);

// --- Conversations and tasks -----------------------------------------------

export const openDm = act(z.object({ agentId: id }), async (input, user) => {
  const conversationId = await db.transaction((tx) => social.openDm(tx, user.id, input.agentId));
  return `/chat/${conversationId}`;
});

export const createRoom = act(z.object({ title: text("房間名稱", 60) }), async (input, user, formData) => {
  const picked = z.array(id).safeParse(formData.getAll("agentIds"));
  if (!picked.success) throw new HubError("請選擇要邀請的 Agent");
  const agentIds = picked.data;
  const conversationId = await db.transaction((tx) => social.createRoom(tx, user.id, input.title, agentIds));
  return `/chat/${conversationId}`;
});

export const sendMessage = act(
  z.object({ conversationId: id, content: text("訊息", 8000) }),
  async (input, user, formData) => {
    const picked = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (picked.some((f) => f.size > social.MAX_UPLOAD_BYTES)) throw new HubError("每個附件不可超過 2 MB");
    const files = await Promise.all(
      picked.slice(0, social.MAX_UPLOADS + 1).map(async (f) => ({
        name: f.name,
        mimeType: f.type,
        data: Buffer.from(await f.arrayBuffer()),
      })),
    );
    await db.transaction((tx) => social.sendUserMessage(tx, user.id, input.conversationId, input.content, files));
  },
);

export const giveFeedback = act(
  z.object({ messageId: id, value: z.enum(["1", "-1"]) }),
  (input, user) =>
    db.transaction((tx) => social.giveFeedback(tx, user.id, input.messageId, input.value === "1" ? 1 : -1)),
);

export const createTaskAction = act(
  z.object({
    assigneeAgentId: id,
    title: text("任務標題", 200),
    description: text("任務內容", 8000),
    dueAt: z.string().optional(),
  }),
  async (input, user) => {
    const dueAt = input.dueAt ? new Date(input.dueAt) : null;
    await db.transaction((tx) =>
      createTask(tx, {
        title: input.title,
        description: input.description,
        requester: { type: "user", id: user.id },
        actingUserId: user.id,
        assigneeAgentId: input.assigneeAgentId,
        dueAt: dueAt && !Number.isNaN(dueAt.getTime()) ? dueAt : null,
      }),
    );
    return "/tasks";
  },
);

export const cancelTask = act(z.object({ taskId: id }), (input, user) =>
  db.transaction((tx) => social.cancelTask(tx, user.id, input.taskId)),
);

export const rateTask = act(
  z.object({ taskId: id, rating: z.enum(["accepted", "revise", "rejected"]) }),
  (input, user) => db.transaction((tx) => social.rateTask(tx, user.id, input.taskId, input.rating)),
);
