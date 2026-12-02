import { pool } from "./server/db";
import { listen } from "./server/events";
import { deliverPending, pushConfigured } from "./server/notifications";
import { reportError } from "./server/report-error";
import { claimRun, executeRun } from "./server/runs";
import { tick } from "./server/schedule";

/**
 * The worker process: executes agent runs and the once-a-minute housekeeping.
 * Run one or more alongside the web process; all coordination happens in PostgreSQL.
 */

const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 4);
let active = 0;
let pumping = false;
let stopping = false;

/** The underlying cause in one line; query errors otherwise print the whole statement. */
function brief(error: unknown): string {
  const cause = (error as { cause?: unknown })?.cause ?? error;
  const text = cause instanceof AggregateError ? cause.errors.map(String).join("; ") : String(cause);
  return text.split("\n")[0];
}

/** Claims runs until the queue is empty or all slots are busy. */
async function pump() {
  if (pumping || stopping) return;
  pumping = true;
  try {
    while (active < CONCURRENCY && !stopping) {
      const run = await claimRun();
      if (!run) break;
      active++;
      executeRun(run)
        .catch((error) => reportError(error, { source: "worker", path: `run ${run.id}` }))
        .finally(() => {
          active--;
          void pump();
        });
    }
  } catch (error) {
    // Usually the database is not reachable yet; the poll below retries.
    console.error("[worker] cannot claim runs:", brief(error));
  } finally {
    pumping = false;
  }
}

/** Sends queued notifications as web push. One pass at a time; a no-op until VAPID keys are configured. */
let delivering = false;
async function deliver() {
  if (delivering || stopping || !pushConfigured()) return;
  delivering = true;
  try {
    while ((await deliverPending()) > 0 && !stopping);
  } catch (error) {
    reportError(error, { source: "worker", path: "push delivery" });
  } finally {
    delivering = false;
  }
}

const runTick = () => tick().catch((error) => reportError(error, { source: "worker", path: "tick" }));

const wake = () => {
  void pump();
  void deliver();
};
const stopListening = listen("runs", wake);
const poll = setInterval(wake, 2000);
const minute = setInterval(runTick, 60_000);
void pump();
void runTick();
console.log(`[worker] started, concurrency ${CONCURRENCY}`);

async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(poll);
  clearInterval(minute);
  stopListening();
  // Let in-flight runs finish; anything left is re-queued by recoverStaleRuns.
  const deadline = Date.now() + 30_000;
  while (active > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200));
  await pool.end();
  process.exit(0);
}
// A crash is reported and then left to the container restart policy.
process.on("uncaughtException", (error) => {
  reportError(error, { source: "worker" });
  setTimeout(() => process.exit(1), 1000);
});
process.on("unhandledRejection", (error) => reportError(error, { source: "worker" }));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
