import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { CronExpressionParser } from "cron-parser";
import { requireOwnedAgent } from "./authorize";
import { s, type Tx } from "./db";
import { HubError } from "./errors";
import { emit } from "./events";
import { notify } from "./notifications";
import { PROPOSABLE_FILES, writeFile } from "./files";
import { enqueueRun, journal } from "./hub";
import { SKILL_ARCHIVE_DAYS, SKILL_STALE_DAYS } from "./limits";

/** Skills book, learning proposals and outcome signals. Learning means editing Markdown, never the model. */

// Agent Skills specification: 1-64 chars, lowercase letters, digits and single hyphens.
const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function validateSkill(name: string, description: string, body: string) {
  if (name.length > 64 || !SKILL_NAME.test(name)) {
    throw new HubError("技能名稱只可用小寫英文字母、數字和連字號，最多 64 字元");
  }
  if (description.length < 1 || description.length > 1024) throw new HubError("技能描述須為 1 至 1,024 字元");
  if (body.trim().length === 0) throw new HubError("技能內容不可為空");
}

export function validateCron(cron: string) {
  try {
    CronExpressionParser.parse(cron);
  } catch {
    throw new HubError("排程時間格式不正確，請用 cron 表達式，例如「0 9 * * *」代表每天 09:00");
  }
}

/** Creates a skill or saves a new version of it. */
export async function saveSkill(
  tx: Tx,
  agentId: string,
  skill: { name: string; description: string; body: string; source?: "authored" | "learned" | "imported" },
) {
  validateSkill(skill.name, skill.description, skill.body);
  const [existing] = await tx
    .select()
    .from(s.skills)
    .where(and(eq(s.skills.agentId, agentId), eq(s.skills.name, skill.name)))
    .for("update");
  const version = (existing?.version ?? 0) + 1;
  const values = { description: skill.description, body: skill.body, version, updatedAt: new Date() };
  const [saved] = existing
    ? await tx
        .update(s.skills)
        .set({ ...values, status: "active" })
        .where(eq(s.skills.id, existing.id))
        .returning()
    : await tx
        .insert(s.skills)
        .values({ agentId, name: skill.name, source: skill.source ?? "authored", ...values })
        .returning();
  await tx
    .insert(s.skillVersions)
    .values({ skillId: saved.id, version, description: skill.description, body: skill.body });
  return saved;
}

/** An agent asks to change one of its own files, skills or scheduled jobs. Nothing changes until the owner approves. */
export async function createProposal(
  tx: Tx,
  proposal: {
    agentId: string;
    ownerId: string;
    targetType: "file" | "skill" | "job";
    target: string;
    description?: string | null;
    content: string;
    reason: string;
    sourceRunId?: string | null;
  },
) {
  if (proposal.targetType === "file" && !PROPOSABLE_FILES.includes(proposal.target)) {
    throw new HubError(`只可以提議修改：${PROPOSABLE_FILES.join("、")}`);
  }
  if (proposal.targetType === "skill") validateSkill(proposal.target, proposal.description ?? "", proposal.content);
  if (proposal.targetType === "job") validateCron(proposal.target);

  const { ownerId, ...values } = proposal;
  const [created] = await tx.insert(s.learningProposals).values(values).returning();
  await emit({ type: "proposal", users: [ownerId], agentId: proposal.agentId }, tx);
  await notify(tx, ownerId, { kind: "learning-proposal", title: "你的 Agent 提出了學習提案", url: `/agents/${proposal.agentId}?tab=proposals` });
  return created;
}

/** The owner decides a proposal. On approval the change is applied, optionally with the owner's edits. */
export async function decideProposal(
  tx: Tx,
  userId: string,
  proposalId: string,
  decision: "approved" | "rejected",
  editedContent?: string,
) {
  const [proposal] = await tx
    .select()
    .from(s.learningProposals)
    .where(eq(s.learningProposals.id, proposalId))
    .for("update");
  if (!proposal) throw new HubError("找不到這項提案");
  const agent = await requireOwnedAgent(userId, proposal.agentId, tx);
  if (proposal.status !== "pending") throw new HubError("這項提案已經處理");

  if (decision === "approved") {
    const content = editedContent?.trim() ? editedContent : proposal.content;
    if (proposal.targetType === "file") {
      await writeFile(tx, agent.id, proposal.target, content, { type: "agent", id: agent.id });
    } else if (proposal.targetType === "skill") {
      await saveSkill(tx, agent.id, {
        name: proposal.target,
        description: proposal.description ?? "",
        body: content,
        source: "learned",
      });
    } else {
      await tx.insert(s.scheduledJobs).values({ agentId: agent.id, cron: proposal.target, prompt: content });
    }
  }
  await tx
    .update(s.learningProposals)
    .set({ status: decision, decidedAt: new Date() })
    .where(eq(s.learningProposals.id, proposalId));
  await journal(tx, {
    agentId: agent.id,
    type: decision === "approved" ? "proposal_approved" : "proposal_rejected",
    summary: `擁有者${decision === "approved" ? "批准" : "拒絕"}了學習提案：${proposal.target}`,
    refType: "proposal",
    refId: proposal.id,
  });
}

/**
 * The outcome signal: credits a result to the skills that were read in the run(s) that produced it.
 * This is what lets skill quality be measured by results, not only by what was said in the conversation.
 */
export async function creditSkills(tx: Tx, agentId: string, skillNames: string[], success: boolean) {
  if (skillNames.length === 0) return;
  await tx
    .update(s.skills)
    .set({
      ratedCount: sql`${s.skills.ratedCount} + 1`,
      successCount: sql`${s.skills.successCount} + ${success ? 1 : 0}`,
    })
    .where(and(eq(s.skills.agentId, agentId), inArray(s.skills.name, skillNames)));
}

/** Queues a background reflection for an agent on a conversation and marks the conversation as reflected. */
export async function queueReflection(tx: Tx, agentId: string, conversationId: string) {
  await tx
    .update(s.conversationParticipants)
    .set({ reflectedAt: new Date() })
    .where(
      and(
        eq(s.conversationParticipants.conversationId, conversationId),
        eq(s.conversationParticipants.participantType, "agent"),
        eq(s.conversationParticipants.participantId, agentId),
      ),
    );
  await enqueueRun(tx, {
    agentId,
    triggerType: "reflection",
    triggerId: `${conversationId}:${Date.now()}`,
    conversationId,
  });
}

/** Unused skills go stale, then are archived. Nothing is ever deleted; owners can restore archived skills. */
export async function curateSkills(tx: Tx) {
  const lastUsed = sql`coalesce(${s.skills.lastUsedAt}, ${s.skills.updatedAt})`;
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
  await tx
    .update(s.skills)
    .set({ status: "archived" })
    .where(and(inArray(s.skills.status, ["active", "stale"]), lt(lastUsed, daysAgo(SKILL_ARCHIVE_DAYS))));
  await tx
    .update(s.skills)
    .set({ status: "stale" })
    .where(and(eq(s.skills.status, "active"), lt(lastUsed, daysAgo(SKILL_STALE_DAYS))));
}
