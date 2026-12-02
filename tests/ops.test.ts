import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { GET as securityTxt } from "@/app/.well-known/security.txt/route";
import { GET as metricsRoute } from "@/app/api/metrics/route";
import { db, pool, s } from "@/server/db";
import { health, metrics } from "@/server/health";
import { buildEnvelope, parseDsn, reportError } from "@/server/report-error";
import { makeAgent, makeUser } from "./helpers";

afterAll(() => pool.end());

describe("health", () => {
  const cleanup: string[] = [];
  afterEach(async () => {
    for (const id of cleanup.splice(0)) await db.delete(s.runs).where(eq(s.runs.id, id));
  });

  it("is healthy, and degraded when a due run has waited too long for a worker", async () => {
    expect(await health()).toMatchObject({ ok: true, status: "ok" });

    const owner = await makeUser("Ops");
    const agent = await makeAgent(owner, "Waiting");
    const [run] = await db
      .insert(s.runs)
      .values({ agentId: agent.id, triggerType: "message", triggerId: randomUUID(), runAfter: new Date(Date.now() - 10 * 60_000) })
      .returning({ id: s.runs.id });
    cleanup.push(run.id);

    const result = await health();
    expect(result.ok).toBe(false);
    expect(result.status).toBe("degraded");
    expect(result.queueOldestSeconds).toBeGreaterThanOrEqual(600);
  });

  it("does not count a run that is not due yet", async () => {
    const owner = await makeUser("Ops2");
    const agent = await makeAgent(owner, "Later");
    const [run] = await db
      .insert(s.runs)
      .values({ agentId: agent.id, triggerType: "message", triggerId: randomUUID(), runAfter: new Date(Date.now() + 3600_000) })
      .returning({ id: s.runs.id });
    cleanup.push(run.id);
    expect((await health()).ok).toBe(true);
  });
});

describe("metrics", () => {
  it("is Prometheus text with counts only", async () => {
    const text = await metrics();
    for (const name of ["agenthub_runs{status=\"queued\"}", "agenthub_run_queue_oldest_seconds", "agenthub_users", "agenthub_db_pool_connections{state=\"total\"}"]) {
      expect(text).toContain(name);
    }
    // Every non-comment line is `name{labels} number`.
    for (const line of text.trim().split("\n").filter((l) => !l.startsWith("#"))) expect(line).toMatch(/^[a-z_]+(\{[^}]*\})? [0-9.e+-]+$/);
  });

  it("is off without a token, and needs the exact token when on", async () => {
    delete process.env.METRICS_TOKEN;
    expect((await metricsRoute(new Request("http://x/api/metrics"))).status).toBe(404);
    process.env.METRICS_TOKEN = "s3cret-token";
    expect((await metricsRoute(new Request("http://x/api/metrics"))).status).toBe(401);
    expect((await metricsRoute(new Request("http://x/api/metrics", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    const ok = await metricsRoute(new Request("http://x/api/metrics", { headers: { authorization: "Bearer s3cret-token" } }));
    expect(ok.status).toBe(200);
    delete process.env.METRICS_TOKEN;
  });
});

describe("error reporting", () => {
  it("parses a DSN and rejects a malformed one", () => {
    expect(parseDsn("https://abc123@errors.example.com/7")).toEqual({ key: "abc123", endpoint: "https://errors.example.com/api/7/envelope/" });
    expect(() => parseDsn("https://errors.example.com/7")).toThrow();
    expect(() => parseDsn("https://k@errors.example.com/not-a-number")).toThrow();
  });

  it("builds an envelope with the error and the path, and never the query string", () => {
    const { body } = buildEnvelope(new Error("boom"), { source: "web", path: "/reset-password?token=SECRET", method: "GET" });
    const [header, item, event] = body.split("\n").map((l) => JSON.parse(l));
    expect(header.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(item).toEqual({ type: "event" });
    expect(event.exception.values[0]).toEqual({ type: "Error", value: "boom" });
    expect(event.request).toEqual({ url: "/reset-password", method: "GET" });
    expect(body).not.toContain("SECRET");
  });

  it("posts to the tracker with the key, and a tracker that is down does not break the caller", async () => {
    const seen: { url?: string; auth?: string; body: string }[] = [];
    const server = createServer(async (req: IncomingMessage, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c);
      seen.push({ url: req.url, auth: req.headers["x-sentry-auth"] as string, body: Buffer.concat(chunks).toString() });
      res.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    process.env.ERROR_DSN = `http://key123@127.0.0.1:${port}/9`;
    reportError(new Error("worker crashed"), { source: "worker", path: "run 1" });
    await expect.poll(() => seen.length, { timeout: 5000 }).toBe(1);
    expect(seen[0].url).toBe("/api/9/envelope/");
    expect(seen[0].auth).toContain("sentry_key=key123");
    expect(seen[0].body).toContain("worker crashed");

    await new Promise((resolve) => server.close(resolve));
    expect(() => reportError(new Error("tracker down"), { source: "web" })).not.toThrow();
    process.env.ERROR_DSN = "not a dsn";
    expect(() => reportError(new Error("bad dsn"), { source: "web" })).not.toThrow();
    delete process.env.ERROR_DSN;
  });
});

describe("security.txt", () => {
  it("is off until a contact is set, then names the contact and an expiry", async () => {
    delete process.env.SECURITY_CONTACT;
    expect((await securityTxt(new Request("http://x/.well-known/security.txt"))).status).toBe(404);
    process.env.SECURITY_CONTACT = "security@example.com";
    const text = await (await securityTxt(new Request("http://x/.well-known/security.txt"))).text();
    expect(text).toContain("Contact: mailto:security@example.com");
    expect(text).toMatch(/Expires: \d{4}-\d{2}-\d{2}T/);
    delete process.env.SECURITY_CONTACT;
  });
});
