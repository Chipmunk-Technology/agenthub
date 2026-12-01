import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { agentAccess, conversationUserIds, type Party } from "./authorize";
import { mentionedAgents } from "./context";
import { s, type Tx } from "./db";
import { HubError } from "./errors";
import { emit, wakeWorkers } from "./events";
import { MAX_AGENT_STREAK } from "./limits";

/** Conversations, messages and the run queue: the paths every message and task travels through. */

type RunTrigger = "message" | "task" | "schedule" | "reflection" | "summary";

export async function journal(
  tx: Tx,
  entry: { agentId: string; runId?: string | null; type: string; summary: string; refType?: string; refId?: string },
) {
  await tx.insert(s.journalEntries).values({ ...entry, summary: entry.summary.slice(0, 500) });
}

/**
 * Queues a run. The unique (agent, trigger) index makes this idempotent: queuing the same trigger twice
 * yields one run. Call inside the transaction that wrote the trigger so both commit together.
 */
export async function enqueueRun(
  tx: Tx,
  run: {
    agentId: string;
    triggerType: RunTrigger;
    triggerId: string;
    conversationId?: string | null;
    onBehalfOfUserId?: string | null;
    runAfter?: Date;
  },
) {
  await tx.insert(s.runs).values(run).onConflictDoNothing();
  await wakeWorkers(tx);
}

/**
 * Whether an agent will act for a given human right now. Checked at delivery time, so a revoked grant
 * or an exhausted hourly limit takes effect on the very next message. Returns a refusal reason, or null.
 */
export async function deliveryRefusal(
  tx: Tx,
  agent: { id: string; ownerId: string; visibility: "private" | "public"; name: string },
  onBehalfOfUserId: string,
  need: "chat" | "assign",
): Promise<string | null> {
  if (agent.ownerId === onBehalfOfUserId) return null;
  const access = await agentAccess(onBehalfOfUserId, agent, tx);
  if (!access[need]) return `${agent.name} 的擁有者沒有授權這項操作。`;

  const [grant] = await tx
    .select({ limit: s.agentGrants.hourlyMessageLimit })
    .from(s.agentGrants)
    .where(and(eq(s.agentGrants.agentId, agent.id), eq(s.agentGrants.granteeUserId, onBehalfOfUserId)));
  const [used] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(s.runs)
    .where(
      and(
        eq(s.runs.agentId, agent.id),
        eq(s.runs.onBehalfOfUserId, onBehalfOfUserId),
        gte(s.runs.createdAt, new Date(Date.now() - 3_600_000)),
      ),
    );
  if (grant && used.count >= grant.limit) return `已達到 ${agent.name} 的每小時訊息上限，請稍後再試。`;
  return null;
}

export function dmKey(a: Party, b: Party): string {
  return [a, b]
    .map((p) => `${p.type}:${p.id}`)
    .sort()
    .join("|");
}

/** The single DM between two parties, created on first use. */
export async function findOrCreateDm(tx: Tx, a: Party, b: Party, createdBy: string | null): Promise<string> {
  if (a.type === b.type && a.id === b.id) throw new HubError("不能和自己對話");
  const key = dmKey(a, b);
  const [created] = await tx
    .insert(s.conversations)
    .values({ type: "dm", dmKey: key, createdBy })
    .onConflictDoNothing()
    .returning({ id: s.conversations.id });
  if (!created) {
    const [existing] = await tx
      .select({ id: s.conversations.id })
      .from(s.conversations)
      .where(eq(s.conversations.dmKey, key));
    return existing.id;
  }
  await tx.insert(s.conversationParticipants).values(
    [a, b].map((p) => ({ conversationId: created.id, participantType: p.type, participantId: p.id })),
  );
  return created.id;
}

/**
 * Writes a message and queues a run for every agent that should reply:
 * in a DM, the other agent; in a room, only agents that were @mentioned.
 */
export async function postMessage(
  tx: Tx,
  input: {
    conversationId: string;
    sender: { type: "user" | "agent" | "system" | "external"; id: string | null };
    content: string;
    /** The human responsible for this message: the sending user, or the sending agent's owner. */
    onBehalfOfUserId?: string | null;
    /** false: record the message without asking anyone to reply. */
    trigger?: boolean;
    /** Agent messages: the run that produced it. */
    runId?: string;
  },
) {
  const [message] = await tx
    .insert(s.messages)
    .values({
      conversationId: input.conversationId,
      senderType: input.sender.type,
      senderId: input.sender.id,
      content: input.content,
      runId: input.runId,
    })
    .returning();
  const [conversation] = await tx
    .update(s.conversations)
    .set({ lastMessageAt: message.createdAt })
    .where(eq(s.conversations.id, input.conversationId))
    .returning();

  if (input.trigger !== false && input.sender.type !== "system" && input.onBehalfOfUserId) {
    await queueReplies(tx, conversation, message, input.onBehalfOfUserId);
  }
  await emit(
    { type: "message", users: await conversationUserIds(input.conversationId, tx), conversationId: input.conversationId },
    tx,
  );
  return message;
}

async function queueReplies(
  tx: Tx,
  conversation: typeof s.conversations.$inferSelect,
  message: typeof s.messages.$inferSelect,
  onBehalfOfUserId: string,
) {
  const agentIds = (
    await tx
      .select({ id: s.conversationParticipants.participantId })
      .from(s.conversationParticipants)
      .where(
        and(
          eq(s.conversationParticipants.conversationId, conversation.id),
          eq(s.conversationParticipants.participantType, "agent"),
        ),
      )
  ).map((p) => p.id);
  const others = agentIds.filter((id) => !(message.senderType === "agent" && id === message.senderId));
  if (others.length === 0) return;

  const candidates = await tx.select().from(s.agents).where(inArray(s.agents.id, others));
  const responders = conversation.type === "dm" ? candidates : mentionedAgents(message.content, candidates);
  if (responders.length === 0) return;

  const system = (content: string) =>
    tx.insert(s.messages).values({ conversationId: conversation.id, senderType: "system", content });

  // Agents talking to each other must not run away: after a streak with no human message, pause.
  if (message.senderType === "agent" && (await agentStreak(tx, conversation.id)) >= MAX_AGENT_STREAK) {
    await system(`Agent 已連續對話 ${MAX_AGENT_STREAK} 則訊息，對話已暫停。有人發言後才會繼續。`);
    return;
  }

  for (const agent of responders) {
    const refusal = await deliveryRefusal(tx, agent, onBehalfOfUserId, "chat");
    if (refusal) {
      await system(refusal);
      continue;
    }
    await enqueueRun(tx, {
      agentId: agent.id,
      triggerType: "message",
      triggerId: message.id,
      conversationId: conversation.id,
      onBehalfOfUserId,
    });
  }
}

/** Number of agent messages since the last message from a human or an outside party. */
export async function agentStreak(tx: Tx, conversationId: string): Promise<number> {
  const recent = await tx
    .select({ senderType: s.messages.senderType })
    .from(s.messages)
    .where(eq(s.messages.conversationId, conversationId))
    .orderBy(desc(s.messages.createdAt))
    .limit(MAX_AGENT_STREAK + 5);
  let streak = 0;
  for (const m of recent) {
    if (m.senderType === "user" || m.senderType === "external") break;
    if (m.senderType === "agent") streak++;
  }
  return streak;
}
