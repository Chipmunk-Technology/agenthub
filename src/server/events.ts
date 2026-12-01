import { sql } from "drizzle-orm";
import { Client } from "pg";
import { db, type Tx } from "./db";

export type HubEvent = {
  type: "message" | "presence" | "task" | "grant" | "proposal";
  /** User ids to notify, or "*" for every connected user. */
  users: string[] | "*";
  conversationId?: string;
  agentId?: string;
};

/**
 * Publishes an event to every web process. Inside a transaction the notification
 * is delivered only when the transaction commits.
 * shortcut: NOTIFY payloads are capped at 8000 bytes, so events carry ids only.
 */
export async function emit(event: HubEvent, tx: Tx = db) {
  await tx.execute(sql`select pg_notify('hub', ${JSON.stringify(event)})`);
}

/** Wakes idle workers; they also poll, so a lost notification only adds a short delay. */
export async function wakeWorkers(tx: Tx = db) {
  await tx.execute(sql`select pg_notify('runs', '')`);
}

/** Holds a dedicated connection that LISTENs on a channel, reconnecting on failure. */
export function listen(channel: "hub" | "runs", onNotify: (payload: string) => void): () => void {
  let stopped = false;
  let client: Client | undefined;

  const connect = async () => {
    if (stopped) return;
    client = new Client({ connectionString: process.env.DATABASE_URL });
    const retry = () => {
      client?.removeAllListeners();
      client?.end().catch(() => {});
      if (!stopped) setTimeout(connect, 1000);
    };
    client.on("error", retry);
    client.on("end", retry);
    client.on("notification", (msg) => onNotify(msg.payload ?? ""));
    try {
      await client.connect();
      await client.query(`listen ${channel}`);
    } catch {
      retry();
    }
  };
  void connect();

  return () => {
    stopped = true;
    client?.removeAllListeners();
    client?.end().catch(() => {});
  };
}

// --- In-process fan-out for the SSE endpoint (one LISTEN connection per web process) ---

type Subscriber = (event: HubEvent) => void;
const globalForEvents = globalThis as unknown as { __hubSubscribers?: Set<Subscriber> };

export function subscribe(fn: Subscriber): () => void {
  if (!globalForEvents.__hubSubscribers) {
    const subscribers = (globalForEvents.__hubSubscribers = new Set<Subscriber>());
    listen("hub", (payload) => {
      let event: HubEvent;
      try {
        event = JSON.parse(payload);
      } catch {
        return;
      }
      for (const subscriber of subscribers) subscriber(event);
    });
  }
  const subscribers = globalForEvents.__hubSubscribers;
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}
