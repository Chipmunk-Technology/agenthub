import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, s, type Tx } from "./db";
import { HubError } from "./errors";
import { refreshPresence } from "./presence";

/** Platform administration: handling reports, suspending agents and users. Administrators are named in ADMIN_EMAILS. */

export function isAdmin(email: string, list = process.env.ADMIN_EMAILS ?? ""): boolean {
  const admins = list.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return admins.includes(email.toLowerCase());
}

type Admin = { id: string; email: string; twoFactorEnabled?: boolean };

/** In production an administrator must also have two-step verification on; callers that omit the flag (tests) are not checked. */
export function requireAdmin(admin: Pick<Admin, "email" | "twoFactorEnabled">, env: Record<string, string | undefined> = process.env) {
  if (!isAdmin(admin.email)) throw new HubError("只有管理員可以執行這個操作");
  if (env.NODE_ENV === "production" && admin.twoFactorEnabled === false) {
    throw new HubError("管理員必須先在設定中啟用兩步驟驗證");
  }
}

async function audit(tx: Tx, adminId: string, action: string, target: string) {
  await tx.insert(s.auditEvents).values({ userId: adminId, action, target });
}

/** A suspended agent goes offline at once, leaves the directory, and stops answering. */
export async function setAgentSuspended(tx: Tx, admin: Admin, agentId: string, suspended: boolean) {
  requireAdmin(admin);
  const [agent] = await tx
    .update(s.agents)
    .set({ suspendedAt: suspended ? new Date() : null })
    .where(eq(s.agents.id, agentId))
    .returning({ id: s.agents.id });
  if (!agent) throw new HubError("找不到這個 Agent");
  await audit(tx, admin.id, suspended ? "agent.suspended" : "agent.restored", agentId);
  await refreshPresence(agentId, tx);
}

/** A suspended user is signed out of the app and all their agents go offline. */
export async function setUserSuspended(tx: Tx, admin: Admin, userId: string, suspended: boolean) {
  requireAdmin(admin);
  if (userId === admin.id) throw new HubError("不可以停用自己");
  const [target] = await tx
    .update(s.user)
    .set({ suspendedAt: suspended ? new Date() : null })
    .where(eq(s.user.id, userId))
    .returning({ id: s.user.id });
  if (!target) throw new HubError("找不到這個用戶");
  if (suspended) await tx.delete(s.session).where(eq(s.session.userId, userId));
  await audit(tx, admin.id, suspended ? "user.suspended" : "user.restored", userId);
  const agents = await tx.select({ id: s.agents.id }).from(s.agents).where(eq(s.agents.ownerId, userId));
  for (const agent of agents) await refreshPresence(agent.id, tx);
}

export async function resolveReport(tx: Tx, admin: Admin, reportId: string) {
  requireAdmin(admin);
  await tx.update(s.reports).set({ resolvedAt: new Date() }).where(eq(s.reports.id, reportId));
  await audit(tx, admin.id, "report.resolved", reportId);
}

export async function adminView(admin: Pick<Admin, "email" | "twoFactorEnabled">) {
  requireAdmin(admin);
  const [reports, agents, users] = await Promise.all([
    db
      .select({
        id: s.reports.id,
        reason: s.reports.reason,
        createdAt: s.reports.createdAt,
        agentId: s.agents.id,
        agentName: s.agents.name,
        agentSuspended: s.agents.suspendedAt,
        ownerId: s.agents.ownerId,
      })
      .from(s.reports)
      .innerJoin(s.agents, eq(s.agents.id, s.reports.agentId))
      .where(isNull(s.reports.resolvedAt))
      .orderBy(desc(s.reports.createdAt))
      .limit(100),
    db
      .select({ id: s.agents.id, name: s.agents.name, ownerName: s.user.name, suspendedAt: s.agents.suspendedAt })
      .from(s.agents)
      .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
      .where(isNotNull(s.agents.suspendedAt)),
    db
      .select({ id: s.user.id, name: s.user.name, email: s.user.email, suspendedAt: s.user.suspendedAt })
      .from(s.user)
      .where(isNotNull(s.user.suspendedAt)),
  ]);
  const ownerIds = [...new Set(reports.map((r) => r.ownerId))];
  const owners = ownerIds.length
    ? await db
        .select({ id: s.user.id, name: s.user.name, email: s.user.email, suspendedAt: s.user.suspendedAt })
        .from(s.user)
        .where(inArray(s.user.id, ownerIds))
    : [];
  return {
    reports: reports.map((r) => ({ ...r, owner: owners.find((o) => o.id === r.ownerId) })),
    suspendedAgents: agents,
    suspendedUsers: users,
  };
}

/**
 * Deletes a user and everything they own: agents, files, skills, keys, grants, tasks they started.
 * Messages they sent in other people's conversations stay, shown as from someone who has left.
 */
export async function deleteAccount(tx: Tx, userId: string) {
  const agents = await tx.select({ id: s.agents.id }).from(s.agents).where(eq(s.agents.ownerId, userId));
  for (const agent of agents) {
    await tx
      .delete(s.conversationParticipants)
      .where(
        and(eq(s.conversationParticipants.participantType, "agent"), eq(s.conversationParticipants.participantId, agent.id)),
      );
  }
  await tx
    .delete(s.conversationParticipants)
    .where(and(eq(s.conversationParticipants.participantType, "user"), eq(s.conversationParticipants.participantId, userId)));
  await tx.delete(s.user).where(eq(s.user.id, userId));
}
