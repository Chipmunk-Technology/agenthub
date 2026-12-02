import { eq } from "drizzle-orm";
import { conversationUserIds, type Party } from "./authorize";
import { s, type Tx } from "./db";
import { HubError } from "./errors";
import { emit } from "./events";
import { notify } from "./notifications";
import { deliveryRefusal, enqueueRun, findOrCreateDm, postMessage } from "./hub";
import { MAX_TASK_DEPTH } from "./limits";

/** Task lifecycle. State names and rules follow A2A v1.0: terminal tasks are immutable. */

export type TaskState = (typeof s.taskStateEnum.enumValues)[number];

export const TASK_LABEL: Record<TaskState, string> = {
  submitted: "已提交",
  working: "處理中",
  "input-required": "等待補充",
  completed: "已完成",
  failed: "失敗",
  canceled: "已取消",
  rejected: "已拒絕",
};

const TRANSITIONS: Record<TaskState, TaskState[]> = {
  submitted: ["working", "rejected", "canceled"],
  working: ["input-required", "completed", "failed", "rejected", "canceled"],
  "input-required": ["working", "canceled"],
  completed: [],
  failed: [],
  canceled: [],
  rejected: [],
};

export const isTerminal = (state: TaskState) => TRANSITIONS[state].length === 0;
export const canTransition = (from: TaskState, to: TaskState) => TRANSITIONS[from].includes(to);

export async function setTaskState(tx: Tx, taskId: string, to: TaskState, patch: { artifact?: string } = {}) {
  const [task] = await tx.select().from(s.tasks).where(eq(s.tasks.id, taskId)).for("update");
  if (!task) throw new HubError("找不到這項任務");
  if (!canTransition(task.state, to)) {
    throw new HubError(`任務不能由「${TASK_LABEL[task.state]}」改為「${TASK_LABEL[to]}」`);
  }
  const [updated] = await tx
    .update(s.tasks)
    .set({ state: to, updatedAt: new Date(), ...patch })
    .where(eq(s.tasks.id, taskId))
    .returning();
  await emit(
    { type: "task", users: await conversationUserIds(task.conversationId, tx), conversationId: task.conversationId },
    tx,
  );
  // Tell the person who started the task when it finishes, fails, or needs them.
  if (to === "completed" || to === "failed" || to === "input-required") {
    await notify(tx, task.originUserId, { kind: "task-update", title: "你的任務有更新", url: "/tasks" });
  }
  return updated;
}

/**
 * Creates a task and queues the assignee. Used by people (UI) and by agents (tool); the same checks apply.
 * `actingUserId` is the human responsible for the request: the user, or the requesting agent's owner.
 * Delegation never widens authority: both the acting user and the origin user must be allowed to assign.
 */
export async function createTask(
  tx: Tx,
  input: {
    title: string;
    description: string;
    requester: Party;
    actingUserId: string;
    assigneeAgentId: string;
    /** The human whose request started this chain, when it is not the acting user. Ignored if there is a parent task. */
    originUserId?: string;
    parentTaskId?: string | null;
    /** Agent requesters: the conversation they delegated from, where the outcome is reported back. */
    sourceConversationId?: string | null;
    dueAt?: Date | null;
  },
) {
  const [assignee] = await tx.select().from(s.agents).where(eq(s.agents.id, input.assigneeAgentId));
  if (!assignee) throw new HubError("找不到負責的 Agent");
  if (input.requester.type === "agent" && input.requester.id === assignee.id) {
    throw new HubError("不能把任務指派給自己");
  }

  let depth = 0;
  let originUserId = input.originUserId ?? input.actingUserId;
  if (input.parentTaskId) {
    const [parent] = await tx.select().from(s.tasks).where(eq(s.tasks.id, input.parentTaskId));
    if (!parent) throw new HubError("找不到上層任務");
    depth = parent.depth + 1;
    originUserId = parent.originUserId;
  }
  if (depth > MAX_TASK_DEPTH) throw new HubError(`任務委派最多 ${MAX_TASK_DEPTH} 層`);

  for (const userId of new Set([input.actingUserId, originUserId])) {
    const refusal = await deliveryRefusal(tx, assignee, userId, "assign");
    if (refusal) throw new HubError(refusal);
  }

  const conversationId = await findOrCreateDm(
    tx,
    input.requester,
    { type: "agent", id: assignee.id },
    input.requester.type === "user" ? input.requester.id : null,
  );
  const [task] = await tx
    .insert(s.tasks)
    .values({
      conversationId,
      parentTaskId: input.parentTaskId ?? null,
      sourceConversationId: input.sourceConversationId ?? null,
      title: input.title,
      description: input.description,
      requesterType: input.requester.type,
      requesterId: input.requester.id,
      originUserId,
      assigneeAgentId: assignee.id,
      depth,
      dueAt: input.dueAt ?? null,
    })
    .returning();

  // Recorded in the conversation for the transcript; the task run below is what the assignee acts on.
  await postMessage(tx, {
    conversationId,
    sender: input.requester,
    content: `**任務：${input.title}**\n\n${input.description}`,
    trigger: false,
  });
  await enqueueRun(tx, {
    agentId: assignee.id,
    triggerType: "task",
    triggerId: task.id,
    conversationId,
    onBehalfOfUserId: input.actingUserId,
  });
  await emit({ type: "task", users: await conversationUserIds(conversationId, tx), conversationId }, tx);
  return task;
}
