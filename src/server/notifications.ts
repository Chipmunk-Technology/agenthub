import { and, eq, inArray, sql } from "drizzle-orm";
import { sendNotification } from "web-push";
import { db, s, type Tx } from "./db";
import { wakeWorkers } from "./events";
import { HubError } from "./errors";

/**
 * Notifications: written inside the transaction of whatever caused them (so they exist exactly when the change does),
 * then delivered as web push by the worker. Text is deliberately generic: it can appear on a lock screen and it passes
 * through the browser vendor's push service (the content is encrypted for the device, but the service still sees that a message was sent).
 */

export type NotificationKind = "access-request" | "access-decided" | "learning-proposal" | "task-update";

export async function notify(tx: Tx, userId: string, note: { kind: NotificationKind; title: string; url: string }) {
  await tx.insert(s.notifications).values({ userId, ...note });
  // Wake an idle worker; if the notification is lost, the worker's own timer still picks the row up.
  await wakeWorkers(tx);
}

// --- Subscriptions ------------------------------------------------------------

export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };

/**
 * The server will POST to whatever endpoint a user registers, so the endpoint must be a real push service, not an internal address
 * (that would be server-side request forgery). These are the push services of Chrome and Edge, Firefox, Safari and Windows.
 * A new browser vendor needs its host added here, or in PUSH_ENDPOINT_HOSTS (comma-separated suffixes, for example ".example-push.com").
 */
const PUSH_HOSTS = [".googleapis.com", ".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

export function isPushEndpoint(endpoint: string, extra = process.env.PUSH_ENDPOINT_HOSTS ?? ""): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  const suffixes = [...PUSH_HOSTS, ...extra.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)];
  return suffixes.some((suffix) => url.hostname === suffix.slice(1) || url.hostname.endsWith(suffix));
}

/** The same browser subscribing again (or another user on the same browser) replaces the old row. */
export async function saveSubscription(tx: Tx, userId: string, sub: PushSubscriptionInput, userAgent: string | null) {
  if (!isPushEndpoint(sub.endpoint)) throw new HubError("不支援這個推播服務");
  await tx
    .insert(s.pushSubscriptions)
    .values({ userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent })
    .onConflictDoUpdate({
      target: s.pushSubscriptions.endpoint,
      set: { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent },
    });
}

export async function removeSubscription(tx: Tx, userId: string, endpoint: string) {
  await tx.delete(s.pushSubscriptions).where(and(eq(s.pushSubscriptions.userId, userId), eq(s.pushSubscriptions.endpoint, endpoint)));
}

export async function subscriptionCount(userId: string) {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, userId));
  return row.n;
}

// --- Delivery -------------------------------------------------------------------

export type Sender = (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<void>;

export const pushConfigured = () => Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

/** The real sender: web push with our VAPID identity. A 404 or 410 means the device is gone for good. */
export const sendWebPush: Sender = (subscription, payload) =>
  sendNotification(subscription, payload, {
    vapidDetails: {
      subject: process.env.VAPID_SUBJECT ?? "mailto:admin@localhost",
      publicKey: process.env.VAPID_PUBLIC_KEY!,
      privateKey: process.env.VAPID_PRIVATE_KEY!,
    },
    TTL: 60 * 60 * 24,
  }).then(() => undefined);

/**
 * Claims undelivered notifications (FOR UPDATE SKIP LOCKED, so several workers never send the same one twice),
 * sends each to every device of the user, and drops devices the push service says are gone.
 * A notification is marked done even if a device fails: push is best effort, and the in-app list still has it.
 */
export async function deliverPending(send: Sender = sendWebPush, limit = 20): Promise<number> {
  // A push that is an hour late is noise (and after a long outage would arrive as a burst): drop it from the queue.
  await db.execute(sql`update notifications set pushed_at = now() where pushed_at is null and created_at < now() - interval '1 hour'`);
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx.execute(sql`
      update notifications set pushed_at = now()
      where id in (
        select id from notifications where pushed_at is null order by created_at limit ${limit} for update skip locked
      )
      returning id, user_id as "userId", title, url`);
    return rows.rows as { id: string; userId: string; title: string; url: string }[];
  });
  if (claimed.length === 0) return 0;

  const userIds = [...new Set(claimed.map((n) => n.userId))];
  const subs = await db.select().from(s.pushSubscriptions).where(inArray(s.pushSubscriptions.userId, userIds));
  const gone: string[] = [];
  for (const note of claimed) {
    const payload = JSON.stringify({ title: note.title, url: note.url });
    for (const sub of subs.filter((x) => x.userId === note.userId)) {
      try {
        await send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload);
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(sub.endpoint);
      }
    }
  }
  if (gone.length) await db.delete(s.pushSubscriptions).where(inArray(s.pushSubscriptions.endpoint, gone));
  return claimed.length;
}
