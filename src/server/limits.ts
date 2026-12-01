/** Operating limits. Initial values from docs/system-plan.md section 6.4; tune with real usage data. */

/** Model steps (tool-call rounds) in a single run. */
export const MAX_STEPS = 15;
/** Consecutive agent messages in one conversation before a human must step in. */
export const MAX_AGENT_STREAK = 20;
/** Task delegation depth. A task created by a user has depth 0. */
export const MAX_TASK_DEPTH = 3;
/** Consecutive failed runs before an agent goes offline. */
export const MAX_FAILURES = 3;
/** Attempts per run before it is marked failed. */
export const MAX_ATTEMPTS = 3;
/** Longest a single run may spend calling the model. Must stay below STALE_RUN_MINUTES. */
export const RUN_TIMEOUT_MS = 5 * 60_000;
/** A run still "running" after this long is assumed crashed and is re-queued. */
export const STALE_RUN_MINUTES = 10;

/** Context limits per workspace file and in total, in characters. */
export const FILE_CHAR_LIMIT = 20_000;
export const TOTAL_CHAR_LIMIT = 60_000;
/** Most recent messages included in the transcript. */
export const HISTORY_MESSAGES = 40;

/** Reflection: messages since the last reflection, and idle time, before one is queued. */
export const REFLECT_MIN_MESSAGES = 6;
export const REFLECT_IDLE_MINUTES = 10;

/** Skill curation: days unused before a skill becomes stale, then archived. */
export const SKILL_STALE_DAYS = 30;
export const SKILL_ARCHIVE_DAYS = 90;
