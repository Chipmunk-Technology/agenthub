import { CronExpressionParser } from "cron-parser";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { db, s } from "./db";
import { enqueueRun, findOrCreateDm, postMessage } from "./hub";
import { curateSkills, queueReflection } from "./learning";
import { REFLECT_IDLE_MINUTES, REFLECT_MIN_MESSAGES } from "./limits";
import { refreshPresence } from "./presence";
import { recoverStaleRuns } from "./runs";

/** Once-a-minute housekeeping, run by the worker. Every step is safe to run from several workers at once. */
export async function tick(now = new Date()) {
  await recoverStaleRuns();
  await fireDueJobs(now);
  await queueIdleReflections();
  await queueDailySummaries();
  if (now.getMinutes() === 0) await curateSkills(db);
  await refreshAllPresence();
}

/** Fires each scheduled job whose latest cron slot has passed since it last ran. Missed slots fire once, not once each. */
export async function fireDueJobs(now: Date) {
  const jobs = await db
    .select({ job: s.scheduledJobs, agent: s.agents, timezone: s.user.timezone })
    .from(s.scheduledJobs)
    .innerJoin(s.agents, eq(s.agents.id, s.scheduledJobs.agentId))
    .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
    .where(and(eq(s.scheduledJobs.enabled, true), eq(s.agents.enabled, true)));

  for (const { job, agent, timezone } of jobs) {
    let slot: Date;
    try {
      slot = CronExpressionParser.parse(job.cron, { currentDate: now, tz: timezone }).prev().toDate();
    } catch {
      continue;
    }
    if (slot <= (job.lastRunAt ?? job.createdAt)) continue;

    await db.transaction(async (tx) => {
      // Claim the slot; if another worker got there first, nothing is returned.
      const [claimed] = await tx
        .update(s.scheduledJobs)
        .set({ lastRunAt: now })
        .where(
          and(eq(s.scheduledJobs.id, job.id), or(isNull(s.scheduledJobs.lastRunAt), lt(s.scheduledJobs.lastRunAt, slot))),
        )
        .returning({ id: s.scheduledJobs.id });
      if (!claimed) return;

      const owner = { type: "user" as const, id: agent.ownerId };
      const conversationId = await findOrCreateDm(tx, owner, { type: "agent", id: agent.id }, agent.ownerId);
      await postMessage(tx, {
        conversationId,
        sender: { type: "system", id: null },
        content: `【排程工作】${job.prompt}`,
      });
      await enqueueRun(tx, {
        agentId: agent.id,
        triggerType: "schedule",
        triggerId: `${job.id}:${slot.toISOString()}`,
        conversationId,
        onBehalfOfUserId: agent.ownerId,
      });
    });
  }
}

/** Conversations that have gone quiet with enough new messages get one reflection per participating agent. */
async function queueIdleReflections() {
  const due = await db.execute<{ conversation_id: string; agent_id: string }>(sql`
    select cp.conversation_id, cp.participant_id as agent_id
    from conversation_participants cp
    join conversations c on c.id = cp.conversation_id
    where cp.participant_type = 'agent'
      and c.last_message_at < now() - make_interval(mins => ${REFLECT_IDLE_MINUTES})
      and c.last_message_at > coalesce(cp.reflected_at, 'epoch')
      and (
        select count(*) from messages m
        where m.conversation_id = c.id and m.created_at > coalesce(cp.reflected_at, 'epoch')
      ) >= ${REFLECT_MIN_MESSAGES}`);
  for (const row of due.rows) {
    await db.transaction((tx) => queueReflection(tx, row.agent_id, row.conversation_id));
  }
}

/** Each past day (in the owner's timezone) with journal activity and no summary file gets a summary run. */
async function queueDailySummaries() {
  const due = await db.execute<{ agent_id: string; day: string }>(sql`
    select distinct j.agent_id, (j.created_at at time zone u.timezone)::date::text as day
    from journal_entries j
    join agents a on a.id = j.agent_id
    join "user" u on u.id = a.owner_id
    where j.created_at > now() - interval '3 days'
      and j.type <> 'daily_summary'
      and (j.created_at at time zone u.timezone)::date < (now() at time zone u.timezone)::date
      and not exists (
        select 1 from agent_files f
        where f.agent_id = j.agent_id
          and f.path = 'memory/' || (j.created_at at time zone u.timezone)::date::text || '.md'
      )`);
  for (const row of due.rows) {
    // Idempotent: the run's unique trigger (agent, summary, day) means each day is summarised once.
    await enqueueRun(db, { agentId: row.agent_id, triggerType: "summary", triggerId: row.day });
  }
}

/**
 * Presence depends on the clock (working hours, daily budget reset), so it is recomputed every minute.
 * shortcut: one pass over all agents; when that takes more than a few seconds, limit it to agents with working hours or a non-online state.
 */
async function refreshAllPresence() {
  const agents = await db.select({ id: s.agents.id }).from(s.agents);
  for (const agent of agents) await refreshPresence(agent.id);
}
