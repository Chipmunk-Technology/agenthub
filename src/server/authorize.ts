import { and, eq, inArray } from "drizzle-orm";
import { db, s, type Tx } from "./db";
import { HubError } from "./errors";

/**
 * The only place that decides who may do what. Server actions, queries and agent tools all go through here.
 * Permissions are enforced in code; nothing in a prompt can widen them.
 */

export type AgentRef = { id: string; ownerId: string; visibility: "private" | "public" };
export type GrantRef = { status: string; canChat: boolean; canAssignTask: boolean } | null | undefined;
export type Access = { own: boolean; view: boolean; chat: boolean; assign: boolean };

/** Pure decision: what a user may do with an agent, given the grant (if any) from the agent's owner. */
export function decideAccess(userId: string, agent: AgentRef, grant: GrantRef): Access {
  if (agent.ownerId === userId) return { own: true, view: true, chat: true, assign: true };
  const approved = grant?.status === "approved";
  return {
    own: false,
    view: agent.visibility === "public" || approved,
    chat: approved && grant.canChat,
    assign: approved && grant.canAssignTask,
  };
}

export async function agentAccess(userId: string, agent: AgentRef, tx: Tx = db): Promise<Access> {
  if (agent.ownerId === userId) return decideAccess(userId, agent, null);
  const [grant] = await tx
    .select()
    .from(s.agentGrants)
    .where(and(eq(s.agentGrants.agentId, agent.id), eq(s.agentGrants.granteeUserId, userId)));
  return decideAccess(userId, agent, grant);
}

/** Loads an agent the user owns, or fails as "not found" so existence is not revealed. */
export async function requireOwnedAgent(userId: string, agentId: string, tx: Tx = db) {
  const [agent] = await tx
    .select()
    .from(s.agents)
    .where(and(eq(s.agents.id, agentId), eq(s.agents.ownerId, userId)));
  if (!agent) throw new HubError("找不到這個 Agent");
  return agent;
}

/** Loads an agent and the user's access to it; fails as "not found" unless the user may at least view it. */
export async function requireVisibleAgent(userId: string, agentId: string, tx: Tx = db) {
  const [agent] = await tx.select().from(s.agents).where(eq(s.agents.id, agentId));
  const access = agent ? await agentAccess(userId, agent, tx) : null;
  if (!agent || !access?.view) throw new HubError("找不到這個 Agent");
  return { agent, access };
}

export type Party = { type: "user" | "agent" | "external"; id: string };

/**
 * A user's standing in a conversation.
 * member: is a participant in person and may post. viewer: may read (members, and owners of participating agents).
 */
export async function conversationRole(userId: string, conversationId: string, tx: Tx = db) {
  const users = await conversationUserIds(conversationId, tx);
  const [self] = await tx
    .select()
    .from(s.conversationParticipants)
    .where(
      and(
        eq(s.conversationParticipants.conversationId, conversationId),
        eq(s.conversationParticipants.participantType, "user"),
        eq(s.conversationParticipants.participantId, userId),
      ),
    );
  return { member: Boolean(self), viewer: users.includes(userId) };
}

/** Everyone entitled to read a conversation: user participants plus the owners of agent participants. */
export async function conversationUserIds(conversationId: string, tx: Tx = db): Promise<string[]> {
  const parts = await tx
    .select()
    .from(s.conversationParticipants)
    .where(eq(s.conversationParticipants.conversationId, conversationId));
  const userIds = parts.filter((p) => p.participantType === "user").map((p) => p.participantId);
  const agentIds = parts.filter((p) => p.participantType === "agent").map((p) => p.participantId);
  const owners = agentIds.length
    ? await tx.select({ ownerId: s.agents.ownerId }).from(s.agents).where(inArray(s.agents.id, agentIds))
    : [];
  return [...new Set([...userIds, ...owners.map((o) => o.ownerId)])];
}

/**
 * A conversation is owner-private for an agent when every participant is the agent's owner or one of the
 * owner's own agents. Only then may the agent's private memory be loaded or written.
 */
export function isOwnerPrivate(
  ownerId: string,
  participants: { type: "user" | "agent" | "external"; id: string; ownerId?: string }[],
): boolean {
  return participants.every((p) =>
    p.type === "user" ? p.id === ownerId : p.type === "agent" ? p.ownerId === ownerId : false,
  );
}
