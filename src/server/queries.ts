import { and, desc, eq, ilike, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { voiceSettings, type VoiceSettings } from "./files";
import { conversationRole, requireOwnedAgent, requireVisibleAgent } from "./authorize";
import { db, s } from "./db";
import { HubError } from "./errors";
import { tokensToday } from "./presence";

/** Read side for pages. Every function takes the signed-in user's id and returns only what that user may see. */

const card = {
  id: s.agents.id,
  name: s.agents.name,
  emoji: s.agents.emoji,
  description: s.agents.description,
  presence: s.agents.presence,
  offlineReason: s.agents.offlineReason,
  visibility: s.agents.visibility,
  ownerId: s.agents.ownerId,
  ownerName: s.user.name,
  lastActiveAt: s.agents.lastActiveAt,
};

export function myAgents(userId: string) {
  return db
    .select(card)
    .from(s.agents)
    .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
    .where(eq(s.agents.ownerId, userId))
    .orderBy(s.agents.createdAt);
}

/** Other people's agents the user holds an approved grant for. */
export function grantedAgents(userId: string) {
  return db
    .select({ ...card, canChat: s.agentGrants.canChat, canAssignTask: s.agentGrants.canAssignTask })
    .from(s.agentGrants)
    .innerJoin(s.agents, eq(s.agents.id, s.agentGrants.agentId))
    .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
    .where(and(eq(s.agentGrants.granteeUserId, userId), eq(s.agentGrants.status, "approved")));
}

/** Public agents of other users, minus any the user blocked, with the user's grant status for each. */
export async function directory(userId: string, query = "", limit = 60) {
  const blocked = db
    .select({ id: s.blocks.blockedAgentId })
    .from(s.blocks)
    .where(eq(s.blocks.userId, userId));
  const search = query.trim()
    ? or(ilike(s.agents.name, `%${query.trim()}%`), ilike(s.agents.description, `%${query.trim()}%`))
    : undefined;
  const agents = await db
    .select({ ...card, grantStatus: s.agentGrants.status })
    .from(s.agents)
    .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
    .leftJoin(s.agentGrants, and(eq(s.agentGrants.agentId, s.agents.id), eq(s.agentGrants.granteeUserId, userId)))
    .where(
      and(
        eq(s.agents.visibility, "public"),
        isNull(s.agents.suspendedAt),
        ne(s.agents.ownerId, userId),
        notInArray(s.agents.id, blocked),
        search,
      ),
    )
    .orderBy(desc(s.agents.lastActiveAt))
    .limit(limit);
  const ids = agents.map((a) => a.id);
  const skills = ids.length
    ? await db
        .select({ agentId: s.skills.agentId, name: s.skills.name, description: s.skills.description })
        .from(s.skills)
        .where(and(inArray(s.skills.agentId, ids), eq(s.skills.status, "active")))
    : [];
  return agents.map((a) => ({ ...a, skills: skills.filter((k) => k.agentId === a.id) }));
}

/** The public card of an agent: what anyone allowed to view it sees. Never workspace files. */
export async function agentCard(userId: string, agentId: string) {
  const { agent, access } = await requireVisibleAgent(userId, agentId);
  const [owner] = await db.select({ name: s.user.name }).from(s.user).where(eq(s.user.id, agent.ownerId));
  // The full text of a skill is shown only if its owner published it.
  const skills = await db
    .select({
      id: s.skills.id,
      name: s.skills.name,
      description: s.skills.description,
      shared: s.skills.shared,
      body: sql<string | null>`case when ${s.skills.shared} then ${s.skills.body} end`,
    })
    .from(s.skills)
    .where(and(eq(s.skills.agentId, agentId), eq(s.skills.status, "active")));
  const [grant] = await db
    .select({ status: s.agentGrants.status })
    .from(s.agentGrants)
    .where(and(eq(s.agentGrants.agentId, agentId), eq(s.agentGrants.granteeUserId, userId)));
  return {
    agent: {
      id: agent.id,
      name: agent.name,
      emoji: agent.emoji,
      description: agent.description,
      presence: agent.presence,
      lastActiveAt: agent.lastActiveAt,
    },
    ownerName: owner?.name ?? "",
    skills,
    access,
    grantStatus: grant?.status ?? null,
  };
}

/** Everything the owner's management page needs. Owner only. */
export async function agentWorkspace(userId: string, agentId: string) {
  const agent = await requireOwnedAgent(userId, agentId);
  const [files, skills, hours, jobs, journal, proposals, grants, used, taskStats, mcpServers, apiKeys] = await Promise.all([
    db
      .select({ path: s.agentFiles.path, content: s.agentFiles.content, version: s.agentFiles.version, updatedAt: s.agentFiles.updatedAt })
      .from(s.agentFiles)
      .where(eq(s.agentFiles.agentId, agentId))
      .orderBy(s.agentFiles.path),
    db.select().from(s.skills).where(eq(s.skills.agentId, agentId)).orderBy(s.skills.name),
    db.select().from(s.workingHours).where(eq(s.workingHours.agentId, agentId)),
    db.select().from(s.scheduledJobs).where(eq(s.scheduledJobs.agentId, agentId)).orderBy(s.scheduledJobs.createdAt),
    db
      .select()
      .from(s.journalEntries)
      .where(eq(s.journalEntries.agentId, agentId))
      .orderBy(desc(s.journalEntries.createdAt))
      .limit(100),
    db
      .select()
      .from(s.learningProposals)
      .where(eq(s.learningProposals.agentId, agentId))
      .orderBy(desc(s.learningProposals.createdAt))
      .limit(50),
    db
      .select({
        id: s.agentGrants.id,
        status: s.agentGrants.status,
        message: s.agentGrants.message,
        canChat: s.agentGrants.canChat,
        canAssignTask: s.agentGrants.canAssignTask,
        hourlyMessageLimit: s.agentGrants.hourlyMessageLimit,
        granteeId: s.agentGrants.granteeUserId,
        granteeName: s.user.name,
        // Tokens this grantee's requests have cost the owner.
        tokens: sql<number>`(
          select coalesce(sum(r.input_tokens + r.output_tokens), 0)::int from runs r
          where r.agent_id = ${s.agentGrants.agentId} and r.on_behalf_of_user_id = ${s.agentGrants.granteeUserId}
        )`,
      })
      .from(s.agentGrants)
      .innerJoin(s.user, eq(s.user.id, s.agentGrants.granteeUserId))
      .where(and(eq(s.agentGrants.agentId, agentId), inArray(s.agentGrants.status, ["pending", "approved"]))),
    tokensToday(agentId),
    db
      .select({
        completed: sql<number>`count(*) filter (where ${s.tasks.state} = 'completed')::int`,
        rated: sql<number>`count(*) filter (where ${s.tasks.rating} is not null)::int`,
        accepted: sql<number>`count(*) filter (where ${s.tasks.rating} = 'accepted')::int`,
      })
      .from(s.tasks)
      .where(eq(s.tasks.assigneeAgentId, agentId)),
    db
      .select({
        id: s.mcpServers.id,
        name: s.mcpServers.name,
        url: s.mcpServers.url,
        availableTools: s.mcpServers.availableTools,
        allowedTools: s.mcpServers.allowedTools,
      })
      .from(s.mcpServers)
      .where(eq(s.mcpServers.agentId, agentId))
      .orderBy(s.mcpServers.name),
    db
      .select({
        id: s.agentApiKeys.id,
        label: s.agentApiKeys.label,
        last4: s.agentApiKeys.last4,
        hourlyLimit: s.agentApiKeys.hourlyLimit,
        createdAt: s.agentApiKeys.createdAt,
      })
      .from(s.agentApiKeys)
      .where(and(eq(s.agentApiKeys.agentId, agentId), isNull(s.agentApiKeys.revokedAt)))
      .orderBy(s.agentApiKeys.createdAt),
  ]);
  return {
    agent,
    files,
    skills,
    hours,
    jobs,
    journal,
    proposals,
    grants,
    tokensToday: used,
    taskStats: taskStats[0],
    mcpServers,
    apiKeys,
  };
}

export async function fileVersions(userId: string, agentId: string, path: string) {
  await requireOwnedAgent(userId, agentId);
  return db
    .select({
      version: s.agentFileVersions.version,
      authorType: s.agentFileVersions.authorType,
      createdAt: s.agentFileVersions.createdAt,
    })
    .from(s.agentFileVersions)
    .innerJoin(s.agentFiles, eq(s.agentFiles.id, s.agentFileVersions.fileId))
    .where(and(eq(s.agentFiles.agentId, agentId), eq(s.agentFiles.path, path)))
    .orderBy(desc(s.agentFileVersions.version))
    .limit(20);
}

type Named = {
  type: "user" | "agent" | "external";
  id: string;
  name: string;
  emoji?: string;
  ownerName?: string;
  presence?: string;
};

async function namesFor(userIds: string[], agentIds: string[], keyIds: string[] = []): Promise<Named[]> {
  const keys = keyIds.length
    ? await db
        .select({ id: sql<string>`${s.agentApiKeys.id}::text`, name: s.agentApiKeys.label })
        .from(s.agentApiKeys)
        .where(inArray(s.agentApiKeys.id, keyIds))
    : [];
  return [...keys.map((k) => ({ type: "external" as const, emoji: "🌐", ...k })), ...(await platformNames(userIds, agentIds))];
}

async function platformNames(userIds: string[], agentIds: string[]): Promise<Named[]> {
  const users = userIds.length
    ? await db.select({ id: s.user.id, name: s.user.name }).from(s.user).where(inArray(s.user.id, userIds))
    : [];
  const agents = agentIds.length
    ? await db
        .select({ id: s.agents.id, name: s.agents.name, emoji: s.agents.emoji, presence: s.agents.presence, ownerName: s.user.name })
        .from(s.agents)
        .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
        .where(inArray(s.agents.id, agentIds))
    : [];
  return [...users.map((u) => ({ type: "user" as const, ...u })), ...agents.map((a) => ({ type: "agent" as const, ...a }))];
}

/** Conversations the user may read: ones they are in, and ones their agents are in. */
export async function myConversations(userId: string) {
  const mine = db.select({ id: sql<string>`${s.agents.id}::text` }).from(s.agents).where(eq(s.agents.ownerId, userId));
  const rows = await db
    .selectDistinct({
      id: s.conversations.id,
      type: s.conversations.type,
      title: s.conversations.title,
      lastMessageAt: s.conversations.lastMessageAt,
    })
    .from(s.conversations)
    .innerJoin(s.conversationParticipants, eq(s.conversationParticipants.conversationId, s.conversations.id))
    .where(
      or(
        and(eq(s.conversationParticipants.participantType, "user"), eq(s.conversationParticipants.participantId, userId)),
        and(eq(s.conversationParticipants.participantType, "agent"), inArray(s.conversationParticipants.participantId, mine)),
      ),
    )
    .orderBy(desc(s.conversations.lastMessageAt))
    .limit(100);
  if (rows.length === 0) return [];

  const parts = await db
    .select()
    .from(s.conversationParticipants)
    .where(inArray(s.conversationParticipants.conversationId, rows.map((r) => r.id)));
  const names = await namesFor(
    [...new Set(parts.filter((p) => p.participantType === "user").map((p) => p.participantId))],
    [...new Set(parts.filter((p) => p.participantType === "agent").map((p) => p.participantId))],
    [...new Set(parts.filter((p) => p.participantType === "external").map((p) => p.participantId))],
  );
  return rows.map((row) => {
    const members = parts
      .filter((p) => p.conversationId === row.id)
      .map((p) => names.find((n) => n.type === p.participantType && n.id === p.participantId))
      .filter((n): n is Named => Boolean(n));
    // A DM is named after the other side; a room after its title.
    const others = members.filter((m) => !(m.type === "user" && m.id === userId));
    const lead = others.find((m) => m.type === "agent") ?? others[0];
    return {
      ...row,
      label: row.type === "room" ? (row.title ?? "房間") : (row.title ?? others.map((m) => m.name).join(" ↔ ")),
      emoji: row.type === "room" ? "👥" : (lead?.emoji ?? "💬"),
      presence: row.type === "dm" && others.length === 1 ? lead?.presence : undefined,
    };
  });
}

export async function conversationView(userId: string, conversationId: string) {
  const role = await conversationRole(userId, conversationId);
  if (!role.viewer) throw new HubError("找不到這個對話");
  const [conversation] = await db.select().from(s.conversations).where(eq(s.conversations.id, conversationId));
  const parts = await db
    .select()
    .from(s.conversationParticipants)
    .where(eq(s.conversationParticipants.conversationId, conversationId));
  const messages = (
    await db
      .select()
      .from(s.messages)
      .where(eq(s.messages.conversationId, conversationId))
      .orderBy(desc(s.messages.createdAt))
      .limit(200)
  ).reverse();
  const ids = (type: "user" | "agent" | "external") => [
    ...new Set([
      ...parts.filter((p) => p.participantType === type).map((p) => p.participantId),
      ...messages.filter((m) => m.senderType === type && m.senderId).map((m) => m.senderId!),
    ]),
  ];
  const names = await namesFor(ids("user"), ids("agent"), ids("external"));
  const messageIds = messages.map((m) => m.id);
  const attachments = messageIds.length
    ? await db
        .select({
          id: s.attachments.id,
          messageId: s.attachments.messageId,
          name: s.attachments.name,
          mimeType: s.attachments.mimeType,
          size: s.attachments.size,
        })
        .from(s.attachments)
        .where(inArray(s.attachments.messageId, messageIds))
    : [];
  // How each agent's messages should sound when read aloud, from its VOICE.md.
  const voiceFiles = ids("agent").length
    ? await db
        .select({ agentId: s.agentFiles.agentId, content: s.agentFiles.content })
        .from(s.agentFiles)
        .where(and(inArray(s.agentFiles.agentId, ids("agent")), eq(s.agentFiles.path, "VOICE.md")))
    : [];
  const voices: Record<string, VoiceSettings> = Object.fromEntries(
    voiceFiles.map((f) => [f.agentId, voiceSettings(f.content)]),
  );
  const myAgentIds = (await db.select({ id: s.agents.id }).from(s.agents).where(eq(s.agents.ownerId, userId))).map((a) => a.id);
  const feedback = await db
    .select({ messageId: s.messageFeedback.messageId, value: s.messageFeedback.value })
    .from(s.messageFeedback)
    .innerJoin(s.messages, eq(s.messages.id, s.messageFeedback.messageId))
    .where(and(eq(s.messages.conversationId, conversationId), eq(s.messageFeedback.userId, userId)));
  return {
    conversation,
    canPost: role.member,
    participants: parts
      .map((p) => names.find((n) => n.type === p.participantType && n.id === p.participantId))
      .filter((n): n is Named => Boolean(n)),
    names,
    messages,
    attachments,
    voices,
    myAgentIds,
    feedback,
  };
}

/** Tasks the user requested (directly or through their agents) or that are assigned to their agents. */
export async function myTasks(userId: string, limit = 100) {
  const mine = db.select({ id: s.agents.id }).from(s.agents).where(eq(s.agents.ownerId, userId));
  return db
    .select({
      task: s.tasks,
      assigneeName: s.agents.name,
      assigneeEmoji: s.agents.emoji,
      assigneeOwnerId: s.agents.ownerId,
      assigneeOwnerName: s.user.name,
    })
    .from(s.tasks)
    .innerJoin(s.agents, eq(s.agents.id, s.tasks.assigneeAgentId))
    .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
    .where(or(eq(s.tasks.originUserId, userId), inArray(s.tasks.assigneeAgentId, mine)))
    .orderBy(desc(s.tasks.createdAt))
    .limit(limit);
}

/** What needs the user's attention: access requests for their agents and their agents' learning proposals. */
export async function inbox(userId: string) {
  const mine = db.select({ id: s.agents.id }).from(s.agents).where(eq(s.agents.ownerId, userId));
  const [requests, proposals] = await Promise.all([
    db
      .select({
        id: s.agentGrants.id,
        message: s.agentGrants.message,
        createdAt: s.agentGrants.createdAt,
        agentId: s.agents.id,
        agentName: s.agents.name,
        granteeName: s.user.name,
      })
      .from(s.agentGrants)
      .innerJoin(s.agents, eq(s.agents.id, s.agentGrants.agentId))
      .innerJoin(s.user, eq(s.user.id, s.agentGrants.granteeUserId))
      .where(and(inArray(s.agentGrants.agentId, mine), eq(s.agentGrants.status, "pending"))),
    db
      .select({
        id: s.learningProposals.id,
        target: s.learningProposals.target,
        reason: s.learningProposals.reason,
        agentId: s.agents.id,
        agentName: s.agents.name,
      })
      .from(s.learningProposals)
      .innerJoin(s.agents, eq(s.agents.id, s.learningProposals.agentId))
      .where(and(inArray(s.learningProposals.agentId, mine), eq(s.learningProposals.status, "pending"))),
  ]);
  return { requests, proposals };
}

export async function settingsView(userId: string) {
  const [profile] = await db
    .select({ name: s.user.name, email: s.user.email, timezone: s.user.timezone })
    .from(s.user)
    .where(eq(s.user.id, userId));
  const keys = await db
    .select({ provider: s.providerKeys.provider, last4: s.providerKeys.last4, createdAt: s.providerKeys.createdAt })
    .from(s.providerKeys)
    .where(eq(s.providerKeys.userId, userId));
  const outgoing = await db
    .select({ id: s.agentGrants.id, status: s.agentGrants.status, agentId: s.agents.id, agentName: s.agents.name, ownerName: s.user.name })
    .from(s.agentGrants)
    .innerJoin(s.agents, eq(s.agents.id, s.agentGrants.agentId))
    .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
    .where(eq(s.agentGrants.granteeUserId, userId))
    .orderBy(desc(s.agentGrants.createdAt));
  return { profile, keys, outgoing };
}

/** Agents the user may start a chat with or assign a task to: their own, plus granted ones. */
export async function reachableAgents(userId: string) {
  const [own, granted] = await Promise.all([myAgents(userId), grantedAgents(userId)]);
  return [...own.map((a) => ({ ...a, canChat: true, canAssignTask: true })), ...granted];
}
