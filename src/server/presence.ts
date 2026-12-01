import { and, eq, gte, sql } from "drizzle-orm";
import { db, s, type Tx } from "./db";
import { emit } from "./events";
import { MAX_FAILURES } from "./limits";
import { hasModel } from "./models";

export type Presence = "online" | "busy" | "away" | "offline";
export type WorkingWindow = { weekday: number; startMinute: number; endMinute: number };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Weekday (0 = Sunday) and minute of day in the given IANA timezone. */
export function localTime(timezone: string, at: Date): { weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { weekday: WEEKDAYS.indexOf(get("weekday")), minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** Calendar date (YYYY-MM-DD) in the given timezone. */
export function localDate(timezone: string, at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(at);
}

/** No configured windows means the agent works around the clock. */
export function withinWorkingHours(windows: WorkingWindow[], timezone: string, at: Date): boolean {
  if (windows.length === 0) return true;
  const { weekday, minute } = localTime(timezone, at);
  return windows.some((w) => w.weekday === weekday && minute >= w.startMinute && minute < w.endMinute);
}

/**
 * When the next working window opens, or null if there are no windows.
 * shortcut: adds wall-clock minutes, so it is off by the shift on a DST change day; fix with a timezone library if owners in DST zones report it.
 */
export function nextWindowStart(windows: WorkingWindow[], timezone: string, at: Date): Date | null {
  const { weekday, minute } = localTime(timezone, at);
  for (let offset = 0; offset <= 7; offset++) {
    const window = windows.find((w) => w.weekday === (weekday + offset) % 7);
    if (!window) continue;
    if (offset === 0 && minute >= window.startMinute) continue;
    const minutesUntil = offset * 1440 + window.startMinute - minute;
    const start = new Date(at.getTime() + minutesUntil * 60_000);
    start.setSeconds(0, 0);
    return start;
  }
  return null;
}

export type PresenceInput = {
  /** The agent or its owner was suspended by an administrator. */
  suspended?: boolean;
  enabled: boolean;
  hasModel: boolean;
  consecutiveFailures: number;
  tokensToday: number;
  dailyTokenLimit: number;
  running: boolean;
  withinHours: boolean;
};

/** Presence is computed by the server from facts; agents never report it themselves. */
export function computePresence(i: PresenceInput): { presence: Presence; reason: string | null } {
  if (i.suspended) return { presence: "offline", reason: "已被管理員停用" };
  if (!i.enabled) return { presence: "offline", reason: "擁有者已暫停" };
  if (!i.hasModel) return { presence: "offline", reason: "未設定模型金鑰" };
  if (i.consecutiveFailures >= MAX_FAILURES) return { presence: "offline", reason: "連續執行失敗" };
  if (i.tokensToday >= i.dailyTokenLimit) return { presence: "offline", reason: "已達每日用量上限" };
  if (i.running) return { presence: "busy", reason: null };
  if (!i.withinHours) return { presence: "away", reason: null };
  return { presence: "online", reason: null };
}

/** Tokens used since the start of the current UTC day. */
export async function tokensToday(agentId: string, tx: Tx = db): Promise<number> {
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const [row] = await tx
    .select({ total: sql<number>`coalesce(sum(${s.runs.inputTokens} + ${s.runs.outputTokens}), 0)::int` })
    .from(s.runs)
    .where(and(eq(s.runs.agentId, agentId), gte(s.runs.createdAt, dayStart)));
  return row?.total ?? 0;
}

/** User ids allowed to see this agent's presence: the owner and approved grantees, or everyone if public. */
export async function presenceAudience(
  agent: { id: string; ownerId: string; visibility: "private" | "public" },
  tx: Tx = db,
): Promise<string[] | "*"> {
  if (agent.visibility === "public") return "*";
  const grants = await tx
    .select({ userId: s.agentGrants.granteeUserId })
    .from(s.agentGrants)
    .where(and(eq(s.agentGrants.agentId, agent.id), eq(s.agentGrants.status, "approved")));
  return [agent.ownerId, ...grants.map((g) => g.userId)];
}

/** Recomputes and stores an agent's presence, publishing an event if it changed. */
export async function refreshPresence(agentId: string, tx: Tx = db): Promise<Presence | null> {
  const [agent] = await tx.select().from(s.agents).where(eq(s.agents.id, agentId));
  if (!agent) return null;
  const [owner] = await tx
    .select({ timezone: s.user.timezone, suspendedAt: s.user.suspendedAt })
    .from(s.user)
    .where(eq(s.user.id, agent.ownerId));
  const windows = await tx.select().from(s.workingHours).where(eq(s.workingHours.agentId, agentId));
  const [running] = await tx
    .select({ id: s.runs.id })
    .from(s.runs)
    .where(and(eq(s.runs.agentId, agentId), eq(s.runs.status, "running")))
    .limit(1);

  const { presence, reason } = computePresence({
    suspended: Boolean(agent.suspendedAt || owner?.suspendedAt),
    enabled: agent.enabled,
    hasModel: await hasModel(agent, tx),
    consecutiveFailures: agent.consecutiveFailures,
    tokensToday: await tokensToday(agentId, tx),
    dailyTokenLimit: agent.dailyTokenLimit,
    running: Boolean(running),
    withinHours: withinWorkingHours(windows, owner?.timezone ?? "UTC", new Date()),
  });

  if (presence !== agent.presence || reason !== agent.offlineReason) {
    await tx.update(s.agents).set({ presence, offlineReason: reason }).where(eq(s.agents.id, agentId));
    await emit({ type: "presence", users: await presenceAudience(agent, tx), agentId }, tx);
  }
  return presence;
}
