import { randomUUID } from "node:crypto";

/**
 * Sends unexpected server errors to an error tracker that speaks the Sentry protocol (GlitchTip, self-hosted).
 * Enabled by ERROR_DSN (a project DSN such as https://<key>@errors.example.com/1); without it errors only go to the log.
 *
 * Privacy: only the error, the route path (no query string, which can carry tokens) and the method are sent.
 * Never headers, cookies, bodies or user data. Reporting never throws and never waits on the tracker for long.
 */

type Where = { path?: string; method?: string; source: "web" | "worker" };

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 30;
let windowStart = 0;
let sentInWindow = 0;

/** Pieces of a DSN: where to post and the key to post with. */
export function parseDsn(dsn: string) {
  const url = new URL(dsn);
  const project = url.pathname.replace(/^\/+|\/+$/g, "");
  if (!url.username || !/^\d+$/.test(project)) throw new Error("ERROR_DSN must look like https://<key>@host/<project id>");
  return { key: url.username, endpoint: `${url.protocol}//${url.host}/api/${project}/envelope/` };
}

/** The envelope the tracker ingests: a header line, an item header line, then the event. */
export function buildEnvelope(error: unknown, where: Where, now = new Date()) {
  const err = error instanceof Error ? error : new Error(String(error));
  const eventId = randomUUID().replaceAll("-", "");
  const event = {
    event_id: eventId,
    timestamp: now.toISOString(),
    platform: "node",
    level: "error",
    environment: process.env.NODE_ENV ?? "development",
    release: process.env.GIT_SHA,
    tags: { source: where.source },
    request: where.path ? { url: where.path.split("?")[0], method: where.method } : undefined,
    exception: { values: [{ type: err.name, value: err.message }] },
    // The stack as text: the tracker shows it, and no source maps are needed.
    extra: { stack: err.stack, digest: (error as { digest?: string } | null)?.digest },
  };
  const body = [JSON.stringify({ event_id: eventId, sent_at: now.toISOString() }), JSON.stringify({ type: "event" }), JSON.stringify(event)].join("\n");
  return { eventId, body };
}

export function reportError(error: unknown, where: Where): void {
  console.error(`[${where.source}] error${where.path ? ` at ${where.path.split("?")[0]}` : ""}:`, error);
  const dsn = process.env.ERROR_DSN;
  if (!dsn) return;
  const now = Date.now();
  if (now - windowStart > WINDOW_MS) {
    windowStart = now;
    sentInWindow = 0;
  }
  // A crash loop must not turn into a flood of reports.
  if (++sentInWindow > MAX_PER_WINDOW) return;
  try {
    const { key, endpoint } = parseDsn(dsn);
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-sentry-envelope", "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${key}, sentry_client=agenthub/1` },
      body: buildEnvelope(error, where).body,
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
  } catch {
    // A bad DSN is already visible in the log line above; do not make the original error worse.
  }
}
