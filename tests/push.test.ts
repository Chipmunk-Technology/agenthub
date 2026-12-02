import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { createECDH, randomBytes } from "node:crypto";
import { generateRequestDetails, generateVAPIDKeys } from "web-push";
import { afterAll, describe, expect, it } from "vitest";
import { db, pool, s } from "@/server/db";
import { HubError } from "@/server/errors";
import { createProposal } from "@/server/learning";
import { deliverPending, isPushEndpoint, notify, saveSubscription, type Sender } from "@/server/notifications";
import { makeAgent, makeUser, grant } from "./helpers";

afterAll(() => pool.end());

const sub = (host = "fcm.googleapis.com") => ({ endpoint: `https://${host}/fcm/send/${randomUUID()}`, keys: { p256dh: "p", auth: "a" } });
const forUser = (userId: string) => db.select().from(s.notifications).where(eq(s.notifications.userId, userId));

describe("push endpoints", () => {
  it("accepts the real push services and nothing else", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/abc",
      "https://wns2-par02p.notify.windows.com/?token=abc",
    ]) {
      expect(isPushEndpoint(ok), ok).toBe(true);
    }
    for (const bad of [
      "http://fcm.googleapis.com/x",
      "https://localhost/x",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5/x",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evil.example/?u=fcm.googleapis.com",
      "https://fcm.googleapis.com:8443/x",
      "https://user:pass@fcm.googleapis.com/x",
      "not a url",
    ]) {
      expect(isPushEndpoint(bad), bad).toBe(false);
    }
    expect(isPushEndpoint("https://push.example-vendor.com/x", ".example-vendor.com")).toBe(true);
  });

  it("refuses to store a bad endpoint, and a repeat subscription replaces the old one", async () => {
    const first = await makeUser("PushA");
    const second = await makeUser("PushB");
    await expect(saveSubscription(db, first, { endpoint: "https://169.254.169.254/x", keys: { p256dh: "p", auth: "a" } }, null)).rejects.toThrow(HubError);

    const device = sub();
    await saveSubscription(db, first, device, "agent-1");
    await saveSubscription(db, second, device, "agent-2");
    const rows = await db.select().from(s.pushSubscriptions).where(eq(s.pushSubscriptions.endpoint, device.endpoint));
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(second);
  });
});

describe("notifications are written with the change that causes them", () => {
  it("tells the owner about an access request, and the requester about the decision", async () => {
    const owner = await makeUser("Owner");
    const visitor = await makeUser("Visitor");
    const agent = await makeAgent(owner, "Open", "public");
    await grant(visitor, owner, agent.id);

    expect((await forUser(owner)).map((n) => n.kind)).toContain("access-request");
    const decided = (await forUser(visitor)).find((n) => n.kind === "access-decided");
    expect(decided?.title).toBe("你的存取申請已獲批准");
    // Generic text and an in-app path: nothing about who asked or what for.
    expect((await forUser(owner)).find((n) => n.kind === "access-request")).toMatchObject({ title: "有新的存取申請", url: `/agents/${agent.id}?tab=settings` });
  });

  it("tells the owner when their agent proposes a change", async () => {
    const owner = await makeUser("Learner");
    const agent = await makeAgent(owner, "Learns");
    await createProposal(db, { agentId: agent.id, ownerId: owner, targetType: "file", target: "SOUL.md", content: "x", reason: "y" });
    expect((await forUser(owner)).map((n) => n.kind)).toContain("learning-proposal");
  });

  it("is rolled back with the transaction", async () => {
    const user = await makeUser("Rollback");
    await db
      .transaction(async (tx) => {
        await notify(tx, user, { kind: "task-update", title: "t", url: "/tasks" });
        throw new Error("abort");
      })
      .catch(() => {});
    expect(await forUser(user)).toHaveLength(0);
  });
});

describe("delivery", () => {
  /** Delivers only this user's notifications, so tests do not depend on each other's leftovers. */
  async function deliverFor(userId: string, send: Sender) {
    const mine: Sender = (subscription, payload) => send(subscription, payload);
    // Other users' pending rows are marked done first so they cannot be claimed here.
    await db.execute(sql`update notifications set pushed_at = now() where pushed_at is null and user_id <> ${userId}`);
    return deliverPending(mine);
  }

  it("sends only title and url to every device of the user, once", async () => {
    const user = await makeUser("Receiver");
    const phone = sub();
    const laptop = sub("updates.push.services.mozilla.com");
    await saveSubscription(db, user, phone, null);
    await saveSubscription(db, user, laptop, null);
    await notify(db, user, { kind: "access-request", title: "有新的存取申請", url: "/agents/x?tab=settings" });

    const sent: { endpoint: string; payload: string }[] = [];
    const send: Sender = async (subscription, payload) => void sent.push({ endpoint: subscription.endpoint, payload });
    expect(await deliverFor(user, send)).toBe(1);
    expect(sent.map((s) => s.endpoint).sort()).toEqual([phone.endpoint, laptop.endpoint].sort());
    for (const s of sent) expect(JSON.parse(s.payload)).toEqual({ title: "有新的存取申請", url: "/agents/x?tab=settings" });

    // Already delivered: a second pass sends nothing.
    expect(await deliverFor(user, send)).toBe(0);
    expect(sent).toHaveLength(2);
  });

  it("forgets a device the push service says is gone, and keeps going for the others", async () => {
    const user = await makeUser("Gone");
    const dead = sub();
    const alive = sub("web.push.apple.com");
    await saveSubscription(db, user, dead, null);
    await saveSubscription(db, user, alive, null);
    await notify(db, user, { kind: "task-update", title: "你的任務有更新", url: "/tasks" });

    const reached: string[] = [];
    const send: Sender = async (subscription) => {
      if (subscription.endpoint === dead.endpoint) throw Object.assign(new Error("gone"), { statusCode: 410 });
      reached.push(subscription.endpoint);
    };
    await deliverFor(user, send);
    expect(reached).toEqual([alive.endpoint]);
    const left = await db.select().from(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, user));
    expect(left.map((r) => r.endpoint)).toEqual([alive.endpoint]);
  });

  it("marks a notification done even for a user with no device, and drops stale ones without sending", async () => {
    const user = await makeUser("NoDevice");
    await notify(db, user, { kind: "task-update", title: "a", url: "/tasks" });
    await db.insert(s.notifications).values({ userId: user, kind: "task-update", title: "old", url: "/tasks", createdAt: new Date(Date.now() - 2 * 3600_000) });
    const device = sub();
    await saveSubscription(db, user, device, null);

    const sent: string[] = [];
    await deliverFor(user, async (_s, payload) => void sent.push(JSON.parse(payload).title));
    expect(sent).toEqual(["a"]);
    expect((await forUser(user)).every((n) => n.pushedAt)).toBe(true);
  });

  it("two workers at once never send the same notification twice", async () => {
    const user = await makeUser("Race");
    await saveSubscription(db, user, sub(), null);
    for (let i = 0; i < 12; i++) await notify(db, user, { kind: "task-update", title: `n${i}`, url: "/tasks" });
    await db.execute(sql`update notifications set pushed_at = now() where pushed_at is null and user_id <> ${user}`);

    const titles: string[] = [];
    const send: Sender = async (_s, payload) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      titles.push(JSON.parse(payload).title);
    };
    await Promise.all([deliverPending(send, 5), deliverPending(send, 5), deliverPending(send, 5)]);
    expect(titles.length).toBe(new Set(titles).size);
    expect(titles.length).toBeGreaterThan(0);
  });
});

describe("web push request", () => {
  it("is encrypted for the device and signed with our VAPID identity", async () => {
    // A stand-in for the browser's half of the key exchange.
    const browser = createECDH("prime256v1");
    browser.generateKeys();
    const device = {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: browser.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") },
    };
    const vapid = generateVAPIDKeys();
    const plaintext = JSON.stringify({ title: "有新的存取申請", url: "/agents/x" });

    const request = generateRequestDetails(device, plaintext, { vapidDetails: { subject: "mailto:ops@example.com", ...vapid } });
    expect(request.endpoint).toBe(device.endpoint);
    expect(request.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(request.headers.Authorization).toMatch(/^vapid t=/);
    // The push service relays the body but must not be able to read it.
    expect(Buffer.isBuffer(request.body)).toBe(true);
    expect((request.body as Buffer).toString("utf8")).not.toContain("存取申請");
  });
});
