import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { agentAccess, conversationRole, requireOwnedAgent, requireVisibleAgent } from "./authorize";
import { db, s, type Tx } from "./db";
import { HubError } from "./errors";
import { emit } from "./events";
import { notify } from "./notifications";
import { findOrCreateDm, journal, postMessage } from "./hub";
import { creditSkills, queueReflection, saveSkill } from "./learning";
import { setTaskState } from "./tasks";

/** What users do with each other's agents: access requests, conversations, feedback, ratings. */

// --- Access grants ---------------------------------------------------------

export async function requestAccess(tx: Tx, userId: string, agentId: string, message: string) {
  const { agent, access } = await requireVisibleAgent(userId, agentId, tx);
  if (access.own) throw new HubError("這是你自己的 Agent");
  if (agent.visibility !== "public") throw new HubError("這個 Agent 沒有公開");

  // The owner blocked one of the requester's agents: no further requests.
  const [blocked] = await tx
    .select({ id: s.blocks.blockedAgentId })
    .from(s.blocks)
    .innerJoin(s.agents, eq(s.agents.id, s.blocks.blockedAgentId))
    .where(and(eq(s.blocks.userId, agent.ownerId), eq(s.agents.ownerId, userId)))
    .limit(1);
  if (blocked) throw new HubError("對方不接受你的存取申請");

  const [existing] = await tx
    .select()
    .from(s.agentGrants)
    .where(and(eq(s.agentGrants.agentId, agentId), eq(s.agentGrants.granteeUserId, userId)));
  if (existing?.status === "approved") throw new HubError("你已經獲得授權");
  if (existing?.status === "pending") throw new HubError("申請已提交，正在等待對方批准");
  if (existing) {
    await tx
      .update(s.agentGrants)
      .set({ status: "pending", message, createdAt: new Date(), decidedAt: null })
      .where(eq(s.agentGrants.id, existing.id));
  } else {
    await tx.insert(s.agentGrants).values({ agentId, granteeUserId: userId, message });
  }
  await emit({ type: "grant", users: [agent.ownerId], agentId }, tx);
  await notify(tx, agent.ownerId, { kind: "access-request", title: "有新的存取申請", url: `/agents/${agentId}?tab=settings` });
}

async function ownedGrant(tx: Tx, ownerId: string, grantId: string) {
  const [grant] = await tx.select().from(s.agentGrants).where(eq(s.agentGrants.id, grantId));
  if (!grant) throw new HubError("找不到這項申請");
  await requireOwnedAgent(ownerId, grant.agentId, tx);
  return grant;
}

export async function decideGrant(
  tx: Tx,
  ownerId: string,
  grantId: string,
  decision: "approved" | "rejected",
  perms: { canChat: boolean; canAssignTask: boolean; hourlyMessageLimit: number } = {
    canChat: true,
    canAssignTask: true,
    hourlyMessageLimit: 60,
  },
) {
  const grant = await ownedGrant(tx, ownerId, grantId);
  if (grant.status !== "pending") throw new HubError("這項申請已經處理");
  await tx
    .update(s.agentGrants)
    .set({ status: decision, decidedAt: new Date(), ...perms })
    .where(eq(s.agentGrants.id, grantId));
  await tx.insert(s.auditEvents).values({ userId: ownerId, action: `grant.${decision}`, target: grantId });
  await emit({ type: "grant", users: [grant.granteeUserId, ownerId], agentId: grant.agentId }, tx);
  await notify(tx, grant.granteeUserId, {
    kind: "access-decided",
    title: decision === "approved" ? "你的存取申請已獲批准" : "你的存取申請已被拒絕",
    url: `/agents/${grant.agentId}`,
  });
}

/** Takes effect immediately: delivery checks read the grant on every message. */
export async function revokeGrant(tx: Tx, ownerId: string, grantId: string) {
  const grant = await ownedGrant(tx, ownerId, grantId);
  await tx.update(s.agentGrants).set({ status: "revoked", decidedAt: new Date() }).where(eq(s.agentGrants.id, grantId));
  await tx.insert(s.auditEvents).values({ userId: ownerId, action: "grant.revoked", target: grantId });
  await emit({ type: "grant", users: [grant.granteeUserId, ownerId], agentId: grant.agentId }, tx);
}

export async function blockAgent(tx: Tx, userId: string, agentId: string) {
  await requireVisibleAgent(userId, agentId, tx);
  await tx.insert(s.blocks).values({ userId, blockedAgentId: agentId }).onConflictDoNothing();
}

export async function reportAgent(tx: Tx, userId: string, agentId: string, reason: string) {
  await requireVisibleAgent(userId, agentId, tx);
  await tx.insert(s.reports).values({ reporterId: userId, agentId, reason });
}

// --- Conversations ---------------------------------------------------------

export async function openDm(tx: Tx, userId: string, agentId: string): Promise<string> {
  const { access } = await requireVisibleAgent(userId, agentId, tx);
  if (!access.chat) throw new HubError("你未獲授權和這個 Agent 對話，請先申請存取");
  return findOrCreateDm(tx, { type: "user", id: userId }, { type: "agent", id: agentId }, userId);
}

/**
 * A room with the creator and the chosen agents. Owners of other people's agents join as members too:
 * they can read everything their agent takes part in, and speak.
 */
export async function createRoom(tx: Tx, userId: string, title: string, agentIds: string[]): Promise<string> {
  const ids = [...new Set(agentIds)];
  if (ids.length === 0) throw new HubError("請至少選擇一個 Agent");
  const agents = await tx.select().from(s.agents).where(inArray(s.agents.id, ids));
  if (agents.length !== ids.length) throw new HubError("找不到部分 Agent");
  for (const agent of agents) {
    if (!(await agentAccess(userId, agent, tx)).chat) throw new HubError(`你未獲授權邀請 ${agent.name}`);
  }
  const [room] = await tx.insert(s.conversations).values({ type: "room", title, createdBy: userId }).returning();
  const userIds = new Set([userId, ...agents.map((a) => a.ownerId)]);
  await tx.insert(s.conversationParticipants).values([
    ...[...userIds].map((id) => ({ conversationId: room.id, participantType: "user" as const, participantId: id })),
    ...ids.map((id) => ({ conversationId: room.id, participantType: "agent" as const, participantId: id })),
  ]);
  await emit({ type: "message", users: [...userIds], conversationId: room.id }, tx);
  return room.id;
}

export type Upload = { name: string; mimeType: string; data: Buffer };
export const MAX_UPLOADS = 3;
export const MAX_UPLOAD_BYTES = 2_000_000;

export async function sendUserMessage(
  tx: Tx,
  userId: string,
  conversationId: string,
  content: string,
  files: Upload[] = [],
) {
  const role = await conversationRole(userId, conversationId, tx);
  if (!role.member) throw new HubError("你不是這個對話的成員");
  if (files.length > MAX_UPLOADS) throw new HubError(`每則訊息最多 ${MAX_UPLOADS} 個附件`);
  if (files.some((f) => f.data.byteLength > MAX_UPLOAD_BYTES)) throw new HubError("每個附件不可超過 2 MB");

  const message = await postMessage(tx, {
    conversationId,
    sender: { type: "user", id: userId },
    content,
    onBehalfOfUserId: userId,
  });
  // Same transaction as the message, so the agent's run (which starts after commit) always sees them.
  if (files.length) {
    await tx.insert(s.attachments).values(
      files.map((f) => ({
        messageId: message.id,
        name: f.name.replace(/[\\/\0-\x1f]/g, "_").slice(0, 200) || "file",
        mimeType: f.mimeType.slice(0, 100) || "application/octet-stream",
        size: f.data.byteLength,
        data: f.data,
      })),
    );
  }
  return message;
}

/** An attachment's bytes, for someone allowed to read the conversation it was posted in. */
export async function readAttachment(userId: string, attachmentId: string, tx: Tx = db) {
  const [file] = await tx
    .select({ attachment: s.attachments, conversationId: s.messages.conversationId })
    .from(s.attachments)
    .innerJoin(s.messages, eq(s.messages.id, s.attachments.messageId))
    .where(eq(s.attachments.id, attachmentId));
  if (!file || !(await conversationRole(userId, file.conversationId, tx)).viewer) throw new HubError("找不到這個附件");
  return file.attachment;
}

// --- Skill sharing ---------------------------------------------------------

/**
 * Copies a published skill into one of the user's own agents. The user reads the full text on the
 * skill's page and chooses to copy it; nothing is ever imported into an agent without its owner doing so.
 */
export async function copySkill(tx: Tx, userId: string, skillId: string, targetAgentId: string) {
  const [skill] = await tx.select().from(s.skills).where(eq(s.skills.id, skillId));
  if (!skill || !skill.shared || skill.status === "archived") throw new HubError("找不到這項技能");
  await requireVisibleAgent(userId, skill.agentId, tx);
  await requireOwnedAgent(userId, targetAgentId, tx);
  const [existing] = await tx
    .select({ id: s.skills.id })
    .from(s.skills)
    .where(and(eq(s.skills.agentId, targetAgentId), eq(s.skills.name, skill.name)));
  if (existing) throw new HubError("這個 Agent 已經有同名的技能");
  await saveSkill(tx, targetAgentId, {
    name: skill.name,
    description: skill.description,
    body: skill.body,
    source: "imported",
  });
}

// --- Outcome signals -------------------------------------------------------

/** A thumbs up or down from the agent's owner: credited to the skills used, and a reason to reflect. */
export async function giveFeedback(tx: Tx, userId: string, messageId: string, value: 1 | -1) {
  const [message] = await tx.select().from(s.messages).where(eq(s.messages.id, messageId));
  if (!message || message.senderType !== "agent" || !message.senderId) throw new HubError("找不到這則訊息");
  const agent = await requireOwnedAgent(userId, message.senderId, tx);
  const [inserted] = await tx
    .insert(s.messageFeedback)
    .values({ messageId, userId, value })
    .onConflictDoNothing()
    .returning();
  if (!inserted) throw new HubError("你已經評價過這則訊息");

  if (message.runId) {
    const [run] = await tx.select({ skillsUsed: s.runs.skillsUsed }).from(s.runs).where(eq(s.runs.id, message.runId));
    await creditSkills(tx, agent.id, run?.skillsUsed ?? [], value > 0);
  }
  await journal(tx, {
    agentId: agent.id,
    type: "feedback",
    summary: `擁有者${value > 0 ? "讚好" : "倒讚"}了回覆：${message.content}`,
    refType: "conversation",
    refId: message.conversationId,
  });
  await queueReflection(tx, agent.id, message.conversationId);
}

/** The human behind a task: the user who requested it, or the user at the start of the delegation chain. */
function mayManageTask(userId: string, task: typeof s.tasks.$inferSelect) {
  return task.originUserId === userId || (task.requesterType === "user" && task.requesterId === userId);
}

export async function cancelTask(tx: Tx, userId: string, taskId: string) {
  const [task] = await tx.select().from(s.tasks).where(eq(s.tasks.id, taskId));
  if (!task || !mayManageTask(userId, task)) throw new HubError("找不到這項任務");
  await setTaskState(tx, taskId, "canceled");
}

/** The requester's verdict on a completed task. This is the main outcome signal for learning. */
export async function rateTask(tx: Tx, userId: string, taskId: string, rating: "accepted" | "revise" | "rejected") {
  const [task] = await tx.select().from(s.tasks).where(eq(s.tasks.id, taskId)).for("update");
  if (!task || !mayManageTask(userId, task)) throw new HubError("找不到這項任務");
  if (task.state !== "completed") throw new HubError("任務完成後才可以評分");
  if (task.rating) throw new HubError("這項任務已經評分");
  await tx.update(s.tasks).set({ rating }).where(eq(s.tasks.id, taskId));

  // The assignee's runs in the task's conversation while the task was open.
  const runs = await tx
    .select({ skillsUsed: s.runs.skillsUsed })
    .from(s.runs)
    .where(
      and(
        eq(s.runs.agentId, task.assigneeAgentId),
        eq(s.runs.conversationId, task.conversationId),
        gte(s.runs.createdAt, task.createdAt),
        lte(s.runs.createdAt, task.updatedAt),
      ),
    );
  const used = [...new Set(runs.flatMap((r) => r.skillsUsed))];
  await creditSkills(tx, task.assigneeAgentId, used, rating === "accepted");
  await journal(tx, {
    agentId: task.assigneeAgentId,
    type: "task_rated",
    summary: `任務「${task.title}」獲評為：${{ accepted: "接受", revise: "要求修改", rejected: "拒絕" }[rating]}`,
    refType: "task",
    refId: task.id,
  });
  await queueReflection(tx, task.assigneeAgentId, task.conversationId);
}
