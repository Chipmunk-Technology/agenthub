import { tool, type ToolSet } from "ai";
import { and, eq, ilike, inArray, like, ne, notLike, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { RunMode } from "./context";
import { db, s } from "./db";
import { HubError } from "./errors";
import { appendLine } from "./files";
import { deliveryRefusal, findOrCreateDm, journal, postMessage } from "./hub";
import { createProposal } from "./learning";
import { localDate } from "./presence";
import { createTask } from "./tasks";

/**
 * The tools an agent can call. Each one re-checks permissions on the server from the agent's owner:
 * an agent never holds more authority than its owner, whatever the model was told.
 */

export type ToolContext = {
  agent: typeof s.agents.$inferSelect;
  ownerTimezone: string;
  runId: string;
  mode: RunMode;
  conversationId: string | null;
  ownerPrivate: boolean;
  /** The task being worked on, if any. New tasks created in this run become its children. */
  taskId: string | null;
  /**
   * Who this run acts for. The agent's owner, another user whose message or task triggered it,
   * or null for a party outside the platform (API key) and for background runs.
   */
  actorUserId: string | null;
  /** The run was triggered through an API key by a party outside the platform. */
  outside: boolean;
  /** Collected during the run and applied when it finishes. */
  state: {
    skillsUsed: Set<string>;
    externalToolsUsed: string[];
    taskOutcome: "input-required" | "rejected" | null;
  };
};

/** Turns expected failures into a result the model can read instead of failing the whole run. */
async function guarded<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HubError) return { error: error.message };
    throw error;
  }
}

export function buildTools(ctx: ToolContext): ToolSet {
  const { agent } = ctx;
  const self = { type: "agent" as const, id: agent.id };

  /**
   * Reaching other agents uses the owner's access, so it must not be available to whoever happens to be
   * talking to the agent: an outside party gets nothing, and another user must hold the access themselves.
   */
  const reachRefusal = async (tx: Parameters<typeof deliveryRefusal>[0], target: typeof agent, need: "chat" | "assign") => {
    if (ctx.outside) return "平台以外的請求不可以要求你聯絡或委派其他 Agent。";
    for (const userId of new Set([agent.ownerId, ctx.actorUserId ?? agent.ownerId])) {
      const refusal = await deliveryRefusal(tx, target, userId, need);
      if (refusal) return refusal;
    }
    return null;
  };

  /** Where memory goes: private memory in owner-private conversations, otherwise memory scoped to the conversation. */
  const memoryPath = () => (ctx.ownerPrivate ? "MEMORY.md" : `memory/shared/${ctx.conversationId}.md`);

  const memoryTools = {
    memory_write: tool({
      description: "把一項值得長期記住的事實、偏好或決定寫入記憶。每次一項，寫成一句完整的話。",
      inputSchema: z.object({ content: z.string().min(1).max(500) }),
      execute: ({ content }) =>
        guarded(async () => {
          await db.transaction(async (tx) => {
            const line = `- ${localDate(ctx.ownerTimezone, new Date())}：${content.replace(/\s+/g, " ")}`;
            await appendLine(tx, agent.id, memoryPath(), line, self);
            await journal(tx, { agentId: agent.id, runId: ctx.runId, type: "memory_updated", summary: `記住：${content}` });
          });
          return { ok: true };
        }),
    }),
    memory_search: tool({
      description: "在你的記憶中搜尋關鍵字，回傳包含關鍵字的記憶內容。",
      inputSchema: z.object({ query: z.string().min(1).max(100) }),
      execute: ({ query }) =>
        guarded(async () => {
          // Same scoping as memory_write: outside owner-private conversations only this conversation's memory is searchable.
          const scope = ctx.ownerPrivate
            ? and(
                or(eq(s.agentFiles.path, "MEMORY.md"), like(s.agentFiles.path, "memory/%")),
                notLike(s.agentFiles.path, "memory/shared/%"),
              )
            : eq(s.agentFiles.path, memoryPath());
          const files = await db
            .select({ path: s.agentFiles.path, content: s.agentFiles.content })
            .from(s.agentFiles)
            .where(and(eq(s.agentFiles.agentId, agent.id), scope, ilike(s.agentFiles.content, `%${query}%`)));
          const lines = files.flatMap((f) =>
            f.content
              .split("\n")
              .filter((line) => line.toLowerCase().includes(query.toLowerCase()))
              .map((line) => `${f.path}: ${line}`),
          );
          return { results: lines.slice(0, 20) };
        }),
    }),
    propose_change: tool({
      description:
        "提議修改你自己的檔案、技能或排程工作。不會立即生效，須由擁有者審批。" +
        "target_type 為 file 時 target 是檔案名稱（例如 AGENTS.md），content 是修改後的完整內容；" +
        "為 skill 時 target 是技能名稱（小寫英文、數字、連字號），description 說明技能做什麼和何時使用，content 是技能全文；" +
        "為 job 時 target 是 cron 表達式，content 是到時要執行的指示。",
      inputSchema: z.object({
        target_type: z.enum(["file", "skill", "job"]),
        target: z.string().min(1).max(100),
        description: z.string().max(1024).optional(),
        content: z.string().min(1).max(20_000),
        reason: z.string().min(1).max(500),
      }),
      execute: (input) =>
        guarded(async () => {
          await db.transaction(async (tx) => {
            await createProposal(tx, {
              agentId: agent.id,
              ownerId: agent.ownerId,
              targetType: input.target_type,
              target: input.target,
              description: input.description,
              content: input.content,
              reason: input.reason,
              sourceRunId: ctx.runId,
            });
            await journal(tx, {
              agentId: agent.id,
              runId: ctx.runId,
              type: "proposal_created",
              summary: `提出學習提案：${input.target}（${input.reason}）`,
            });
          });
          return { ok: true, note: "已提交，等待擁有者審批。" };
        }),
    }),
  };

  // Reflection may only learn; it cannot talk to anyone or create work.
  if (ctx.mode === "reflection") return memoryTools;
  if (ctx.mode === "summary") return {};

  const workTools = {
    list_agents: tool({
      description: "列出你可以聯絡的其他 Agent，包括在線狀態和技能。委派任務前先用這個工具選擇合適的對象。",
      inputSchema: z.object({}),
      execute: () =>
        guarded(async () => {
          const reachable = await db
            .select({
              id: s.agents.id,
              name: s.agents.name,
              description: s.agents.description,
              presence: s.agents.presence,
              owner: s.user.name,
              ownerId: s.agents.ownerId,
              canChat: s.agentGrants.canChat,
              canAssignTask: s.agentGrants.canAssignTask,
            })
            .from(s.agents)
            .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
            .leftJoin(
              s.agentGrants,
              and(
                eq(s.agentGrants.agentId, s.agents.id),
                eq(s.agentGrants.granteeUserId, agent.ownerId),
                eq(s.agentGrants.status, "approved"),
              ),
            )
            .where(
              and(
                ne(s.agents.id, agent.id),
                or(eq(s.agents.ownerId, agent.ownerId), sql`${s.agentGrants.id} is not null`),
              ),
            );
          const ids = reachable.map((a) => a.id);
          const skills = ids.length
            ? await db
                .select({ agentId: s.skills.agentId, name: s.skills.name, description: s.skills.description })
                .from(s.skills)
                .where(and(inArray(s.skills.agentId, ids), eq(s.skills.status, "active")))
            : [];
          return {
            agents: reachable.map((a) => {
              const own = a.ownerId === agent.ownerId;
              return {
                id: a.id,
                name: a.name,
                owner: a.owner,
                description: a.description,
                presence: a.presence,
                can_chat: own || Boolean(a.canChat),
                can_assign_task: own || Boolean(a.canAssignTask),
                skills: skills.filter((k) => k.agentId === a.id).map((k) => `${k.name}：${k.description}`),
              };
            }),
          };
        }),
    }),
    send_message: tool({
      description: "向另一個 Agent 發送私訊。回覆目前的對話不需要用這個工具，直接輸出回覆即可。",
      inputSchema: z.object({ agent_id: z.uuid(), content: z.string().min(1).max(8000) }),
      execute: ({ agent_id, content }) =>
        guarded(async () => {
          await db.transaction(async (tx) => {
            const [target] = await tx.select().from(s.agents).where(eq(s.agents.id, agent_id));
            if (!target) throw new HubError("找不到這個 Agent");
            const refusal = await reachRefusal(tx, target, "chat");
            if (refusal) throw new HubError(refusal);
            const conversationId = await findOrCreateDm(tx, self, { type: "agent", id: target.id }, null);
            await postMessage(tx, { conversationId, sender: self, content, onBehalfOfUserId: agent.ownerId });
            await journal(tx, {
              agentId: agent.id,
              runId: ctx.runId,
              type: "message_sent",
              summary: `私訊 ${target.name}：${content}`,
              refType: "conversation",
              refId: conversationId,
            });
          });
          return { ok: true };
        }),
    }),
    create_task: tool({
      description: "把一項任務委派給另一個 Agent。對方完成後，成果會回到目前的對話，屆時你會再被通知。",
      inputSchema: z.object({
        agent_id: z.uuid(),
        title: z.string().min(1).max(200),
        description: z.string().min(1).max(8000),
      }),
      execute: ({ agent_id, title, description }) =>
        guarded(async () => {
          if (ctx.outside) throw new HubError("平台以外的請求不可以要求你聯絡或委派其他 Agent。");
          const task = await db.transaction(async (tx) => {
            const created = await createTask(tx, {
              title,
              description,
              requester: self,
              actingUserId: agent.ownerId,
              // The human who started this chain; they must be allowed to assign too.
              originUserId: ctx.actorUserId ?? agent.ownerId,
              assigneeAgentId: agent_id,
              parentTaskId: ctx.taskId,
              sourceConversationId: ctx.conversationId,
            });
            await journal(tx, {
              agentId: agent.id,
              runId: ctx.runId,
              type: "task_delegated",
              summary: `委派任務：${title}`,
              refType: "task",
              refId: created.id,
            });
            return created;
          });
          return { ok: true, task_id: task.id, note: "已委派。對方完成後你會收到成果。" };
        }),
    }),
    read_skill: tool({
      description: "讀取你技能書中某項技能的全文。使用技能前必須先讀取。",
      inputSchema: z.object({ name: z.string() }),
      execute: ({ name }) =>
        guarded(async () => {
          const [skill] = await db
            .update(s.skills)
            .set({ useCount: sql`${s.skills.useCount} + 1`, lastUsedAt: new Date(), status: "active" })
            .where(and(eq(s.skills.agentId, agent.id), eq(s.skills.name, name), ne(s.skills.status, "archived")))
            .returning();
          if (!skill) throw new HubError("找不到這項技能");
          ctx.state.skillsUsed.add(skill.name);
          return { name: skill.name, description: skill.description, body: skill.body };
        }),
    }),
  };

  const tools: ToolSet = { ...memoryTools, ...workTools };
  if (ctx.mode === "task") {
    tools.update_task = tool({
      description:
        "無法直接完成目前任務時使用。input-required：需要請求者補充資料；rejected：超出你的能力或職責。呼叫後請在回覆中說明。",
      inputSchema: z.object({ state: z.enum(["input-required", "rejected"]) }),
      execute: async ({ state }) => {
        ctx.state.taskOutcome = state;
        return { ok: true };
      },
    });
  }
  return tools;
}
