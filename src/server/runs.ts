import { generateText, isStepCount, type LanguageModel } from "ai";
import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { conversationUserIds, isOwnerPrivate } from "./authorize";
import { buildInstructions, buildTranscript, type ContextParticipant, type RunMode } from "./context";
import { db, s, type Tx } from "./db";
import { emit } from "./events";
import { writeFile } from "./files";
import { agentStreak, enqueueRun, journal, postMessage } from "./hub";
import {
  HISTORY_MESSAGES,
  MAX_AGENT_STREAK,
  MAX_ATTEMPTS,
  MAX_STEPS,
  RUN_TIMEOUT_MS,
  STALE_RUN_MINUTES,
} from "./limits";
import { openMcpTools } from "./mcp";
import { getModel } from "./models";
import {
  computePresence,
  localDate,
  nextWindowStart,
  refreshPresence,
  tokensToday,
  withinWorkingHours,
} from "./presence";
import { isTerminal, setTaskState } from "./tasks";
import { buildTools, type ToolContext } from "./tools";

/** Claiming and executing runs. See docs/system-plan.md section 7.3 for the pipeline. */

type Run = typeof s.runs.$inferSelect;
type Agent = typeof s.agents.$inferSelect;
type Task = typeof s.tasks.$inferSelect;
type TaskOutcome = "completed" | "input-required" | "rejected" | "failed";

const pgCode = (error: unknown) =>
  (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;

/**
 * Takes the oldest due run whose agent is idle. SKIP LOCKED lets several workers claim without blocking;
 * the one-running-run-per-agent unique index settles the race when two workers pick runs for the same agent.
 */
export async function claimRun(): Promise<Run | null> {
  try {
    const claimed = await db.execute<{ id: string }>(sql`
      update runs set status = 'running', started_at = now(), attempts = attempts + 1
      where id = (
        select r.id from runs r
        where r.status = 'queued' and r.run_after <= now()
          and not exists (select 1 from runs x where x.agent_id = r.agent_id and x.status = 'running')
        order by r.created_at
        limit 1
        for update skip locked
      )
      returning id`);
    const id = claimed.rows[0]?.id;
    if (!id) return null;
    const [run] = await db.select().from(s.runs).where(eq(s.runs.id, id));
    return run ?? null;
  } catch (error) {
    if (pgCode(error) === "23505") return null;
    throw error;
  }
}

/** Runs that have been "running" too long belonged to a crashed worker: queue them again, or fail them. */
export async function recoverStaleRuns() {
  const cutoff = new Date(Date.now() - STALE_RUN_MINUTES * 60_000);
  const stale = and(eq(s.runs.status, "running"), lt(s.runs.startedAt, cutoff));
  await db
    .update(s.runs)
    .set({ status: "failed", error: "執行逾時", finishedAt: new Date() })
    .where(and(stale, gte(s.runs.attempts, MAX_ATTEMPTS)));
  await db.update(s.runs).set({ status: "queued" }).where(stale);
}

/** Executes one claimed run end to end. `model` overrides the agent's model (tests). */
export async function executeRun(run: Run, opts: { model?: LanguageModel } = {}) {
  const [agent] = await db.select().from(s.agents).where(eq(s.agents.id, run.agentId));
  if (!agent) return;
  const [owner] = await db.select().from(s.user).where(eq(s.user.id, agent.ownerId));
  const timezone = owner?.timezone ?? "UTC";
  const background = run.triggerType === "reflection" || run.triggerType === "summary";

  try {
    const model = opts.model ?? (await getModel(agent));
    const gate = computePresence({
      suspended: Boolean(agent.suspendedAt || owner?.suspendedAt),
      enabled: agent.enabled,
      hasModel: Boolean(model),
      consecutiveFailures: agent.consecutiveFailures,
      tokensToday: await tokensToday(agent.id),
      dailyTokenLimit: agent.dailyTokenLimit,
      running: false,
      withinHours: true,
    });
    if (gate.presence === "offline" || !model) {
      await db.transaction((tx) => skipRun(tx, run, agent, gate.reason ?? "離線"));
      return;
    }

    // Outside working hours only the owner's own requests are handled now; the rest wait for the next window.
    if (!background && run.onBehalfOfUserId !== agent.ownerId) {
      const windows = await db.select().from(s.workingHours).where(eq(s.workingHours.agentId, agent.id));
      const now = new Date();
      const next = withinWorkingHours(windows, timezone, now) ? null : nextWindowStart(windows, timezone, now);
      if (next) {
        await db
          .update(s.runs)
          .set({ status: "queued", runAfter: next, attempts: run.attempts - 1 })
          .where(eq(s.runs.id, run.id));
        return;
      }
    }

    await refreshPresence(agent.id);
    const prepared = await prepare(run, agent, timezone);
    if (!prepared) {
      await db
        .update(s.runs)
        .set({ status: "skipped", error: "觸發來源已不存在", finishedAt: new Date() })
        .where(eq(s.runs.id, run.id));
      return;
    }

    // External tools run with the owner's credentials, so only the owner's own requests may use them.
    const external =
      !background && run.onBehalfOfUserId === agent.ownerId
        ? await openMcpTools(agent.id, (name) => prepared.tools.state.externalToolsUsed.push(name))
        : null;
    let result;
    try {
      result = await generateText({
        model,
        instructions: prepared.instructions,
        prompt: prepared.prompt,
        tools: { ...buildTools(prepared.tools), ...external?.tools },
        stopWhen: isStepCount(MAX_STEPS),
        // A provider that never answers must not hold the agent "busy" forever.
        abortSignal: AbortSignal.timeout(RUN_TIMEOUT_MS),
      });
    } finally {
      await external?.close();
    }

    await db.transaction((tx) =>
      finish(tx, run, agent, prepared, {
        text: result.text.trim(),
        inputTokens: result.usage.inputTokens ?? 0,
        outputTokens: result.usage.outputTokens ?? 0,
      }),
    );
  } catch (error) {
    await failRun(run, agent, error);
  } finally {
    await refreshPresence(agent.id);
  }
}

type Prepared = {
  mode: RunMode;
  instructions: string;
  prompt: string;
  task: Task | null;
  tools: ToolContext;
  /** summary mode: the date being summarised. */
  date?: string;
};

async function prepare(run: Run, agent: Agent, timezone: string): Promise<Prepared | null> {
  let mode: RunMode = run.triggerType;
  const state: ToolContext["state"] = { skillsUsed: new Set(), externalToolsUsed: [], taskOutcome: null };
  const outside = run.onBehalfOfUserId?.startsWith("key:") ?? false;
  const toolContext = (extra: Pick<ToolContext, "mode" | "ownerPrivate" | "taskId">): ToolContext => ({
    agent,
    ownerTimezone: timezone,
    runId: run.id,
    conversationId: run.conversationId,
    actorUserId: outside ? null : run.onBehalfOfUserId,
    outside,
    state,
    ...extra,
  });
  const skills = await db
    .select({ name: s.skills.name, description: s.skills.description })
    .from(s.skills)
    .where(and(eq(s.skills.agentId, agent.id), eq(s.skills.status, "active")));

  if (mode === "summary") {
    const date = run.triggerId;
    const entries = await db
      .select()
      .from(s.journalEntries)
      .where(and(eq(s.journalEntries.agentId, agent.id), sql`(${s.journalEntries.createdAt} at time zone ${timezone})::date = ${date}::date`))
      .orderBy(s.journalEntries.createdAt);
    if (entries.length === 0) return null;
    return {
      mode,
      date,
      task: null,
      instructions: buildInstructions({ agent, mode, files: await loadFiles(agent.id, []), ownerPrivate: false, skills: [] }),
      prompt: `${date} 的行事記錄：\n${entries.map((e) => `- [${e.type}] ${e.summary}`).join("\n")}`,
      tools: toolContext({ mode, ownerPrivate: true, taskId: null }),
    };
  }

  if (!run.conversationId) return null;
  const [conversation] = await db.select().from(s.conversations).where(eq(s.conversations.id, run.conversationId));
  if (!conversation) return null;

  // Resolve the task this run works on: the one that triggered it, or one that was waiting for this reply.
  let task: Task | null = null;
  if (mode === "task") {
    const [triggered] = await db.select().from(s.tasks).where(eq(s.tasks.id, run.triggerId));
    if (!triggered || isTerminal(triggered.state)) return null;
    task = triggered;
  } else if (mode === "message") {
    const [waiting] = await db
      .select()
      .from(s.tasks)
      .where(
        and(
          eq(s.tasks.conversationId, conversation.id),
          eq(s.tasks.assigneeAgentId, agent.id),
          eq(s.tasks.state, "input-required"),
        ),
      )
      .orderBy(desc(s.tasks.updatedAt))
      .limit(1);
    if (waiting) {
      task = waiting;
      mode = "task";
    }
  }
  if (task && task.state !== "working") {
    const started = task;
    await db.transaction(async (tx) => {
      await setTaskState(tx, started.id, "working");
      await journal(tx, {
        agentId: agent.id,
        runId: run.id,
        type: "task_started",
        summary: `開始處理任務：${started.title}`,
        refType: "task",
        refId: started.id,
      });
    });
  }

  const participants = await loadParticipants(conversation.id);
  const ownerPrivate = isOwnerPrivate(agent.ownerId, participants);
  const recent = (
    await db
      .select()
      .from(s.messages)
      .where(eq(s.messages.conversationId, conversation.id))
      .orderBy(desc(s.messages.createdAt))
      .limit(HISTORY_MESSAGES)
  ).reverse();
  // Messages can come from agents that are not participants (task outcomes reported back).
  const known = new Set(participants.filter((p) => p.type === "agent").map((p) => p.id));
  const strangers = [...new Set(recent.filter((m) => m.senderType === "agent" && m.senderId && !known.has(m.senderId)).map((m) => m.senderId!))];
  const senders = [...participants, ...(await loadAgentParties(strangers))];

  const conversationTasks = await db
    .select({ title: s.tasks.title, state: s.tasks.state, rating: s.tasks.rating, assigneeName: s.agents.name })
    .from(s.tasks)
    .innerJoin(s.agents, eq(s.agents.id, s.tasks.assigneeAgentId))
    .where(eq(s.tasks.conversationId, conversation.id))
    .orderBy(desc(s.tasks.createdAt))
    .limit(10);

  let feedback: string[] = [];
  if (mode === "reflection") {
    const rows = await db
      .select({ content: s.messages.content, value: s.messageFeedback.value })
      .from(s.messageFeedback)
      .innerJoin(s.messages, eq(s.messages.id, s.messageFeedback.messageId))
      .where(and(eq(s.messages.conversationId, conversation.id), eq(s.messages.senderId, agent.id)));
    feedback = rows.map((r) => `- 你的回覆「${r.content.slice(0, 80)}」獲得${r.value > 0 ? "讚好" : "倒讚"}`);
  }

  const today = new Date();
  const memoryPaths = ownerPrivate
    ? ["USER.md", "MEMORY.md", `memory/${localDate(timezone, today)}.md`, `memory/${localDate(timezone, new Date(today.getTime() - 86_400_000))}.md`]
    : [`memory/shared/${conversation.id}.md`];

  const files = await loadAttachments(recent.map((m) => m.id));
  const transcript = buildTranscript({
    agent,
    conversation,
    participants,
    senders,
    messages: recent.map((m) => ({ ...m, attachments: files.get(m.id) })),
    tasks: conversationTasks,
    feedback,
  });
  const closing =
    mode === "reflection"
      ? "請按「背景反思」的指示處理以上對話。"
      : `請以「${agent.name}」的身份回覆。只輸出回覆內容本身。`;

  return {
    mode,
    task,
    instructions: buildInstructions({
      agent,
      mode,
      files: await loadFiles(agent.id, memoryPaths),
      ownerPrivate,
      skills,
      task,
    }),
    prompt: `${transcript}\n\n${closing}`,
    tools: toolContext({ mode, ownerPrivate, taskId: task?.id ?? null }),
  };
}

async function loadFiles(agentId: string, memoryPaths: string[]): Promise<Record<string, string>> {
  const paths = ["IDENTITY.md", "SOUL.md", "VOICE.md", "AGENTS.md", ...memoryPaths];
  const files = await db
    .select({ path: s.agentFiles.path, content: s.agentFiles.content })
    .from(s.agentFiles)
    .where(and(eq(s.agentFiles.agentId, agentId), inArray(s.agentFiles.path, paths)));
  return Object.fromEntries(files.map((f) => [f.path, f.content]));
}

const TEXT_FILE = /^text\/|\/(json|xml|csv|yaml|javascript)$|\.(md|txt|csv|json|ya?ml|xml|html?|js|ts|py)$/i;

/** Attachments by message id. Text files up to 100 KB are read so the agent can see them; others are listed by name. */
async function loadAttachments(messageIds: string[]) {
  const byMessage = new Map<string, { name: string; mimeType: string; text: string | null }[]>();
  if (messageIds.length === 0) return byMessage;
  const rows = await db
    .select({
      id: s.attachments.id,
      messageId: s.attachments.messageId,
      name: s.attachments.name,
      mimeType: s.attachments.mimeType,
      size: s.attachments.size,
    })
    .from(s.attachments)
    .where(inArray(s.attachments.messageId, messageIds));
  for (const row of rows) {
    let text: string | null = null;
    if (row.size <= 100_000 && (TEXT_FILE.test(row.mimeType) || TEXT_FILE.test(row.name))) {
      const [file] = await db.select({ data: s.attachments.data }).from(s.attachments).where(eq(s.attachments.id, row.id));
      text = file.data.toString("utf8").slice(0, 10_000);
    }
    byMessage.set(row.messageId, [...(byMessage.get(row.messageId) ?? []), { name: row.name, mimeType: row.mimeType, text }]);
  }
  return byMessage;
}

async function loadAgentParties(agentIds: string[]): Promise<ContextParticipant[]> {
  if (agentIds.length === 0) return [];
  const rows = await db
    .select({ id: s.agents.id, name: s.agents.name, ownerId: s.agents.ownerId, ownerName: s.user.name, presence: s.agents.presence })
    .from(s.agents)
    .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
    .where(inArray(s.agents.id, agentIds));
  return rows.map((a) => ({ type: "agent" as const, ...a }));
}

export async function loadParticipants(conversationId: string): Promise<ContextParticipant[]> {
  const parts = await db
    .select()
    .from(s.conversationParticipants)
    .where(eq(s.conversationParticipants.conversationId, conversationId));
  const userIds = parts.filter((p) => p.participantType === "user").map((p) => p.participantId);
  const agentIds = parts.filter((p) => p.participantType === "agent").map((p) => p.participantId);
  const keyIds = parts.filter((p) => p.participantType === "external").map((p) => p.participantId);
  const users = userIds.length
    ? await db.select({ id: s.user.id, name: s.user.name }).from(s.user).where(inArray(s.user.id, userIds))
    : [];
  const keys = keyIds.length
    ? await db
        .select({ id: sql<string>`${s.agentApiKeys.id}::text`, name: s.agentApiKeys.label })
        .from(s.agentApiKeys)
        .where(inArray(s.agentApiKeys.id, keyIds))
    : [];
  return [
    ...users.map((u) => ({ type: "user" as const, ...u })),
    ...keys.map((k) => ({ type: "external" as const, ...k })),
    ...(await loadAgentParties(agentIds)),
  ];
}

async function finish(
  tx: Tx,
  run: Run,
  agent: Agent,
  prepared: Prepared,
  result: { text: string; inputTokens: number; outputTokens: number },
) {
  const { mode, task } = prepared;
  const self = { type: "agent" as const, id: agent.id };
  const skillsUsed = [...prepared.tools.state.skillsUsed];

  for (const name of skillsUsed) {
    await journal(tx, { agentId: agent.id, runId: run.id, type: "skill_used", summary: `使用技能：${name}` });
  }
  for (const name of new Set(prepared.tools.state.externalToolsUsed)) {
    await journal(tx, { agentId: agent.id, runId: run.id, type: "tool_used", summary: `使用外部工具：${name}` });
  }

  if (mode === "summary" && prepared.date) {
    await writeFile(tx, agent.id, `memory/${prepared.date}.md`, `# ${prepared.date}\n\n${result.text}\n`, { type: "system", id: null });
    await journal(tx, { agentId: agent.id, runId: run.id, type: "daily_summary", summary: `寫下 ${prepared.date} 的每日摘要` });
  } else if (mode === "reflection") {
    await journal(tx, { agentId: agent.id, runId: run.id, type: "reflection", summary: `反思：${result.text || "沒有新的發現"}` });
  } else if (task) {
    await finishTask(tx, task, agent, prepared.tools.state.taskOutcome ?? "completed", result.text, run.id);
  } else if (result.text && run.conversationId) {
    await postMessage(tx, {
      conversationId: run.conversationId,
      sender: self,
      content: result.text,
      onBehalfOfUserId: agent.ownerId,
      runId: run.id,
    });
    await journal(tx, {
      agentId: agent.id,
      runId: run.id,
      type: "message_sent",
      summary: `回覆：${result.text}`,
      refType: "conversation",
      refId: run.conversationId,
    });
  }

  await tx
    .update(s.runs)
    .set({
      status: "completed",
      finishedAt: new Date(),
      skillsUsed,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      error: null,
    })
    .where(eq(s.runs.id, run.id));
  await tx.update(s.agents).set({ lastActiveAt: new Date(), consecutiveFailures: 0 }).where(eq(s.agents.id, agent.id));
}

const OUTCOME_LABEL: Record<TaskOutcome, string> = {
  completed: "任務成果",
  "input-required": "任務需要補充資料",
  rejected: "任務被拒絕",
  failed: "任務失敗",
};

/** Records a task's outcome, replies in the task's conversation, and reports back to an agent requester. */
async function finishTask(tx: Tx, task: Task, agent: Agent, outcome: TaskOutcome, text: string, runId: string) {
  const self = { type: "agent" as const, id: agent.id };
  await setTaskState(tx, task.id, outcome, outcome === "completed" ? { artifact: text } : {});
  if (text) {
    // No trigger here: an agent requester is notified in the conversation it delegated from, below.
    await postMessage(tx, { conversationId: task.conversationId, sender: self, content: text, runId, trigger: false });
  }
  await journal(tx, {
    agentId: agent.id,
    runId,
    type: `task_${outcome.replace("-", "_")}`,
    summary: `${OUTCOME_LABEL[outcome]}：${task.title}`,
    refType: "task",
    refId: task.id,
  });

  if (task.requesterType !== "agent" || !task.sourceConversationId) return;
  const [requester] = await tx.select().from(s.agents).where(eq(s.agents.id, task.requesterId));
  if (!requester) return;
  const source = task.sourceConversationId;
  // Attributed to the assignee, so the requester treats the content with the right trust level.
  const report = await postMessage(tx, {
    conversationId: source,
    sender: self,
    content: `【${OUTCOME_LABEL[outcome]}：${task.title}】\n\n${text}`,
    trigger: false,
  });
  if ((await agentStreak(tx, source)) >= MAX_AGENT_STREAK) {
    await tx.insert(s.messages).values({
      conversationId: source,
      senderType: "system",
      content: `Agent 已連續對話 ${MAX_AGENT_STREAK} 則訊息，對話已暫停。有人發言後才會繼續。`,
    });
    return;
  }
  await enqueueRun(tx, {
    agentId: requester.id,
    triggerType: "message",
    triggerId: report.id,
    conversationId: source,
    // The continuation still acts for whoever started the chain, so it gains no extra authority.
    onBehalfOfUserId: task.originUserId,
  });
}

/** The agent cannot act (paused, no key, over budget, failing). Tell whoever is waiting. */
async function skipRun(tx: Tx, run: Run, agent: Agent, reason: string) {
  await tx
    .update(s.runs)
    .set({ status: "skipped", error: reason, finishedAt: new Date() })
    .where(eq(s.runs.id, run.id));
  if (run.triggerType === "reflection" || run.triggerType === "summary") return;
  await notifyUnavailable(tx, run, agent, `${agent.name} 目前離線（${reason}），未能處理。`, "rejected");
}

async function notifyUnavailable(tx: Tx, run: Run, agent: Agent, notice: string, taskOutcome: "rejected" | "failed") {
  if (!run.conversationId) return;
  const [task] = await tx
    .select()
    .from(s.tasks)
    .where(
      and(
        eq(s.tasks.conversationId, run.conversationId),
        eq(s.tasks.assigneeAgentId, agent.id),
        run.triggerType === "task" ? eq(s.tasks.id, run.triggerId) : eq(s.tasks.state, "working"),
      ),
    )
    .limit(1);
  if (task && !isTerminal(task.state)) {
    // submitted tasks cannot move to failed; both outcomes read the same to the requester.
    const outcome = task.state === "submitted" ? "rejected" : taskOutcome;
    await finishTask(tx, task, agent, outcome, notice, run.id);
    return;
  }
  await tx.insert(s.messages).values({ conversationId: run.conversationId, senderType: "system", content: notice });
  await emit(
    { type: "message", users: await conversationUserIds(run.conversationId, tx), conversationId: run.conversationId },
    tx,
  );
}

async function failRun(run: Run, agent: Agent, error: unknown) {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  if (run.attempts < MAX_ATTEMPTS) {
    await db
      .update(s.runs)
      .set({ status: "queued", error: message, runAfter: new Date(Date.now() + run.attempts * 15_000) })
      .where(eq(s.runs.id, run.id));
    return;
  }
  await db.transaction(async (tx) => {
    await tx
      .update(s.runs)
      .set({ status: "failed", error: message, finishedAt: new Date() })
      .where(eq(s.runs.id, run.id));
    await tx
      .update(s.agents)
      .set({ consecutiveFailures: sql`${s.agents.consecutiveFailures} + 1` })
      .where(eq(s.agents.id, agent.id));
    await journal(tx, { agentId: agent.id, runId: run.id, type: "run_failed", summary: `執行失敗：${message}` });
    if (run.triggerType === "reflection" || run.triggerType === "summary") return;
    await notifyUnavailable(tx, run, agent, `${agent.name} 執行失敗，未能回覆。`, "failed");
  });
}
