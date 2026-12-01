import { and, eq } from "drizzle-orm";
import { requireOwnedAgent } from "./authorize";
import { encrypt } from "./crypto";
import { s, type Tx } from "./db";
import { HubError } from "./errors";
import { CORE_FILES, revertFile, templateFiles, writeFile } from "./files";
import { saveSkill, validateCron } from "./learning";
import { providers } from "./models";
import { refreshPresence, type WorkingWindow } from "./presence";

/** What owners do to their own agents: create, configure, edit files, schedule. Every function checks ownership. */

function checkProvider(provider: string) {
  if (!providers().some((p) => p.id === provider)) throw new HubError("不支援這個模型供應商");
}

export async function createAgent(
  tx: Tx,
  ownerId: string,
  input: { name: string; emoji: string; description: string; provider: string; model: string; template: string },
) {
  checkProvider(input.provider);
  const [duplicate] = await tx
    .select({ id: s.agents.id })
    .from(s.agents)
    .where(and(eq(s.agents.ownerId, ownerId), eq(s.agents.name, input.name)));
  if (duplicate) throw new HubError("你已經有一個同名的 Agent");

  const [agent] = await tx
    .insert(s.agents)
    .values({
      ownerId,
      name: input.name,
      emoji: input.emoji,
      description: input.description,
      provider: input.provider,
      model: input.model,
    })
    .returning();
  const author = { type: "user" as const, id: ownerId };
  for (const [path, content] of Object.entries(templateFiles(input.template, input.name, input.description))) {
    await writeFile(tx, agent.id, path, content, author);
  }
  await refreshPresence(agent.id, tx);
  return agent;
}

export async function updateAgent(
  tx: Tx,
  ownerId: string,
  agentId: string,
  patch: Partial<{
    name: string;
    emoji: string;
    description: string;
    provider: string;
    model: string;
    visibility: "private" | "public";
    enabled: boolean;
    dailyTokenLimit: number;
  }>,
) {
  const agent = await requireOwnedAgent(ownerId, agentId, tx);
  if (patch.provider) checkProvider(patch.provider);
  if (patch.name && patch.name !== agent.name) {
    const [duplicate] = await tx
      .select({ id: s.agents.id })
      .from(s.agents)
      .where(and(eq(s.agents.ownerId, ownerId), eq(s.agents.name, patch.name)));
    if (duplicate) throw new HubError("你已經有一個同名的 Agent");
  }
  // Re-enabling is how an owner clears the failure circuit breaker.
  const reset = patch.enabled === true ? { consecutiveFailures: 0 } : {};
  await tx
    .update(s.agents)
    .set({ ...patch, ...reset })
    .where(eq(s.agents.id, agentId));
  await refreshPresence(agentId, tx);
}

export async function deleteAgent(tx: Tx, ownerId: string, agentId: string) {
  await requireOwnedAgent(ownerId, agentId, tx);
  await tx
    .delete(s.conversationParticipants)
    .where(
      and(eq(s.conversationParticipants.participantType, "agent"), eq(s.conversationParticipants.participantId, agentId)),
    );
  await tx.delete(s.agents).where(eq(s.agents.id, agentId));
}

/** Owners edit the fixed workspace files only; memory logs are written by the system and the agent. */
export async function saveAgentFile(tx: Tx, ownerId: string, agentId: string, path: string, content: string) {
  await requireOwnedAgent(ownerId, agentId, tx);
  if (!(CORE_FILES as readonly string[]).includes(path)) throw new HubError("這個檔案不能直接編輯");
  if (content.length > 2_000_000) throw new HubError("檔案過大");
  await writeFile(tx, agentId, path, content, { type: "user", id: ownerId });
}

export async function revertAgentFile(tx: Tx, ownerId: string, agentId: string, path: string, version: number) {
  await requireOwnedAgent(ownerId, agentId, tx);
  await revertFile(tx, agentId, path, version, { type: "user", id: ownerId });
}

export async function saveAgentSkill(
  tx: Tx,
  ownerId: string,
  agentId: string,
  skill: { name: string; description: string; body: string },
) {
  await requireOwnedAgent(ownerId, agentId, tx);
  return saveSkill(tx, agentId, skill);
}

export async function setSkillStatus(tx: Tx, ownerId: string, skillId: string, status: "active" | "archived") {
  const [skill] = await tx.select().from(s.skills).where(eq(s.skills.id, skillId));
  if (!skill) throw new HubError("找不到這項技能");
  await requireOwnedAgent(ownerId, skill.agentId, tx);
  await tx.update(s.skills).set({ status, updatedAt: new Date() }).where(eq(s.skills.id, skillId));
}

/** Publishing a skill lets anyone who can view the agent read its full text and copy it. */
export async function setSkillShared(tx: Tx, ownerId: string, skillId: string, shared: boolean) {
  const [skill] = await tx.select().from(s.skills).where(eq(s.skills.id, skillId));
  if (!skill) throw new HubError("找不到這項技能");
  await requireOwnedAgent(ownerId, skill.agentId, tx);
  await tx.update(s.skills).set({ shared }).where(eq(s.skills.id, skillId));
}

/** Replaces the weekly working windows. An empty list means the agent is available around the clock. */
export async function setWorkingHours(tx: Tx, ownerId: string, agentId: string, windows: WorkingWindow[]) {
  await requireOwnedAgent(ownerId, agentId, tx);
  for (const w of windows) {
    if (w.weekday < 0 || w.weekday > 6 || w.startMinute < 0 || w.endMinute > 1440 || w.startMinute >= w.endMinute) {
      throw new HubError("工作時段不正確：結束時間必須晚於開始時間");
    }
  }
  await tx.delete(s.workingHours).where(eq(s.workingHours.agentId, agentId));
  if (windows.length) await tx.insert(s.workingHours).values(windows.map((w) => ({ agentId, ...w })));
  await refreshPresence(agentId, tx);
}

export async function addScheduledJob(tx: Tx, ownerId: string, agentId: string, cron: string, prompt: string) {
  await requireOwnedAgent(ownerId, agentId, tx);
  validateCron(cron);
  await tx.insert(s.scheduledJobs).values({ agentId, cron, prompt });
}

export async function removeScheduledJob(tx: Tx, ownerId: string, jobId: string) {
  const [job] = await tx.select().from(s.scheduledJobs).where(eq(s.scheduledJobs.id, jobId));
  if (!job) throw new HubError("找不到這項排程工作");
  await requireOwnedAgent(ownerId, job.agentId, tx);
  await tx.delete(s.scheduledJobs).where(eq(s.scheduledJobs.id, jobId));
}

/** Stores a model API key, encrypted. The key is never returned to the browser or written to logs. */
export async function saveProviderKey(tx: Tx, userId: string, provider: string, apiKey: string) {
  if (!providers().some((p) => p.id === provider && p.needsKey)) throw new HubError("不支援這個模型供應商");
  const values = { encryptedKey: encrypt(apiKey), last4: apiKey.slice(-4) };
  await tx
    .insert(s.providerKeys)
    .values({ userId, provider, ...values })
    .onConflictDoUpdate({ target: [s.providerKeys.userId, s.providerKeys.provider], set: values });
  await tx.insert(s.auditEvents).values({ userId, action: "provider_key.saved", target: provider });
  await refreshProviderAgents(tx, userId, provider, true);
}

export async function deleteProviderKey(tx: Tx, userId: string, provider: string) {
  await tx
    .delete(s.providerKeys)
    .where(and(eq(s.providerKeys.userId, userId), eq(s.providerKeys.provider, provider)));
  await tx.insert(s.auditEvents).values({ userId, action: "provider_key.deleted", target: provider });
  await refreshProviderAgents(tx, userId, provider, false);
}

async function refreshProviderAgents(tx: Tx, userId: string, provider: string, resetFailures: boolean) {
  const affected = and(eq(s.agents.ownerId, userId), eq(s.agents.provider, provider));
  // A new key is the fix for failures caused by a bad one.
  if (resetFailures) await tx.update(s.agents).set({ consecutiveFailures: 0 }).where(affected);
  const agents = await tx.select({ id: s.agents.id }).from(s.agents).where(affected);
  for (const agent of agents) await refreshPresence(agent.id, tx);
}
