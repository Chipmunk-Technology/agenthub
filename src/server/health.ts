import { sql } from "drizzle-orm";
import { db, pool } from "./db";

/** A queued run that has been due this long means no worker is taking work. */
export const QUEUE_STUCK_SECONDS = 300;

/** Liveness plus the one thing a dead worker looks like from here: due runs that nobody claims. */
export async function health() {
  try {
    const [row] = (
      await db.execute(sql`
        select coalesce(extract(epoch from now() - min(run_after)), 0)::float as oldest
        from runs where status = 'queued' and run_after <= now()`)
    ).rows as { oldest: number }[];
    const oldest = Number(row?.oldest ?? 0);
    return { ok: oldest < QUEUE_STUCK_SECONDS, status: oldest < QUEUE_STUCK_SECONDS ? "ok" : "degraded", queueOldestSeconds: Math.round(oldest) };
  } catch {
    return { ok: false, status: "database unreachable", queueOldestSeconds: null };
  }
}

/** Prometheus text format. Counts only: no names, no content. */
export async function metrics(): Promise<string> {
  const [runs, totals, failed, oldest] = await Promise.all([
    db.execute(sql`select status::text as status, count(*)::int as n from runs group by status`),
    db.execute(sql`select (select count(*) from "user")::int as users, (select count(*) from agents)::int as agents`),
    db.execute(sql`select count(*)::int as n from runs where status = 'failed' and finished_at > now() - interval '1 hour'`),
    db.execute(sql`select coalesce(extract(epoch from now() - min(run_after)), 0)::float as s from runs where status = 'queued' and run_after <= now()`),
  ]);
  const t = (totals.rows[0] ?? {}) as { users: number; agents: number };
  const lines: string[] = [];
  const gauge = (name: string, help: string, samples: [string, number][]) => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
    for (const [labels, value] of samples) lines.push(`${name}${labels} ${value}`);
  };
  const byStatus = new Map((runs.rows as { status: string; n: number }[]).map((r) => [r.status, r.n]));
  gauge(
    "agenthub_runs",
    "Agent runs by status",
    ["queued", "running", "completed", "failed", "skipped"].map((s) => [`{status="${s}"}`, byStatus.get(s) ?? 0]),
  );
  gauge("agenthub_runs_failed_last_hour", "Runs that failed in the last hour", [["", Number((failed.rows[0] as { n: number }).n)]]);
  gauge("agenthub_run_queue_oldest_seconds", "Age of the oldest due queued run; grows when no worker is running", [["", Number((oldest.rows[0] as { s: number }).s)]]);
  gauge("agenthub_users", "Registered users", [["", t.users ?? 0]]);
  gauge("agenthub_agents", "Agents", [["", t.agents ?? 0]]);
  gauge("agenthub_db_pool_connections", "Database pool connections of this web process", [
    ['{state="total"}', pool.totalCount],
    ['{state="idle"}', pool.idleCount],
    ['{state="waiting"}', pool.waitingCount],
  ]);
  gauge("agenthub_process_uptime_seconds", "Uptime of this web process", [["", Math.round(process.uptime())]]);
  gauge("agenthub_process_heap_bytes", "Heap in use by this web process", [["", process.memoryUsage().heapUsed]]);
  return `${lines.join("\n")}\n`;
}
