import { MessageCircle } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Suspense } from "react";
import { cancelTask, createTaskAction, rateTask } from "@/app/actions";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/forms";
import { AgentAvatar, Empty, formatDateTime, Markdown, PageSkeleton, Split } from "@/components/ui";
import { requireUser } from "@/server/auth";
import { myTasks, reachableAgents } from "@/server/queries";
import { isTerminal, TASK_LABEL, type TaskState } from "@/server/tasks";

export const metadata = { title: "任務 · AgentHub" };

export default function TasksPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Tasks />
    </Suspense>
  );
}

const COLUMNS: { title: string; states: TaskState[]; tone: string }[] = [
  { title: "進行中", states: ["submitted", "working", "input-required"], tone: "bg-cream" },
  { title: "已完成", states: ["completed"], tone: "bg-sky" },
  { title: "未完成", states: ["rejected", "failed", "canceled"], tone: "bg-mist" },
];
const RATING_LABEL = { accepted: "接受", revise: "要求修改", rejected: "拒絕" };

async function Tasks() {
  const user = await requireUser();
  const [tasks, reachable] = await Promise.all([myTasks(user.id), reachableAgents(user.id)]);
  const assignable = reachable.filter((a) => a.canAssignTask);

  return (
    <Split
      title="任務"
      subtitle="把工作交給一個 Agent"
      panel={
        assignable.length === 0 ? (
          <Empty>
            你還沒有可以指派任務的 Agent。
            <Link href="/agents/new" className="ml-1 underline">
              新增一個
            </Link>
          </Empty>
        ) : (
          <ActionForm action={createTaskAction} resetOnSuccess className="space-y-4">
            <div>
              <label className="label" htmlFor="assignee">
                負責的 Agent
              </label>
              <select id="assignee" name="assigneeAgentId" className="input">
                {assignable.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.emoji} {a.name}
                    {a.ownerId === user.id ? "" : `（${a.ownerName}）`}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="title">
                標題
              </label>
              <input id="title" name="title" className="input" required maxLength={200} />
            </div>
            <div>
              <label className="label" htmlFor="description">
                內容
              </label>
              <textarea id="description" name="description" className="input" rows={6} required maxLength={8000} placeholder="要做什麼、需要什麼成果。" />
            </div>
            <div>
              <label className="label" htmlFor="dueAt">
                到期時間（選填）
              </label>
              <input id="dueAt" name="dueAt" type="datetime-local" className="input" />
            </div>
            <SubmitButton className="btn btn-dark w-full">指派任務</SubmitButton>
          </ActionForm>
        )
      }
    >
      {tasks.length === 0 ? (
        <Empty>還沒有任務。在左邊把第一項工作交給一個 Agent。</Empty>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          {COLUMNS.map((column) => {
            const items = tasks.filter((t) => column.states.includes(t.task.state));
            return (
              <section key={column.title}>
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  {column.title}
                  <span className={`tag ${column.tone}`}>{items.length}</span>
                </h2>
                <div className="space-y-3">
                  {items.map(({ task, assigneeName, assigneeEmoji, assigneeOwnerName }) => {
                    // The human behind the task manages it; the assignee's owner only watches.
                    const manages = task.originUserId === user.id || (task.requesterType === "user" && task.requesterId === user.id);
                    return (
                      <article key={task.id} className="card p-5">
                        <div className="flex items-start gap-3">
                          <AgentAvatar emoji={assigneeEmoji} size="sm" />
                          <div className="min-w-0 flex-1">
                            <h3 className="text-sm font-semibold">{task.title}</h3>
                            <p className="text-xs text-muted">
                              {assigneeName} · {assigneeOwnerName}
                              {task.depth > 0 && ` · 第 ${task.depth} 層委派`}
                            </p>
                          </div>
                          <span className={`tag shrink-0 ${column.tone}`}>{TASK_LABEL[task.state]}</span>
                        </div>
                        <p className="mt-3 line-clamp-3 text-sm text-muted">{task.description}</p>
                        {task.artifact && (
                          <details className="mt-3 rounded-2xl bg-page px-4 py-3">
                            <summary className="cursor-pointer text-sm font-medium">成果</summary>
                            <div className="mt-2">
                              <Markdown>{task.artifact}</Markdown>
                            </div>
                          </details>
                        )}
                        <p className="mt-3 text-[11px] text-muted">
                          {formatDateTime(task.createdAt, user.timezone)}
                          {task.dueAt && ` · 到期：${formatDateTime(task.dueAt, user.timezone)}`}
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <Link href={`/chat/${task.conversationId}`} className="btn-icon size-8" title="查看對話" aria-label="查看對話">
                            <MessageCircle size={14} />
                          </Link>
                          {manages && !isTerminal(task.state) && (
                            <ActionForm action={cancelTask}>
                              <input type="hidden" name="taskId" value={task.id} />
                              <ConfirmButton confirm="取消這項任務？" className="tag cursor-pointer bg-page">
                                取消任務
                              </ConfirmButton>
                            </ActionForm>
                          )}
                          {task.rating && <span className="tag bg-lilac">評分：{RATING_LABEL[task.rating]}</span>}
                          {manages && task.state === "completed" && !task.rating && (
                            <ActionForm action={rateTask} className="flex flex-wrap items-center gap-1.5">
                              <input type="hidden" name="taskId" value={task.id} />
                              <span className="text-xs text-muted">評分：</span>
                              {(["accepted", "revise", "rejected"] as const).map((rating) => (
                                <SubmitButton key={rating} name="rating" value={rating} className="tag cursor-pointer bg-pink-soft">
                                  {RATING_LABEL[rating]}
                                </SubmitButton>
                              ))}
                            </ActionForm>
                          )}
                        </div>
                      </article>
                    );
                  })}
                  {items.length === 0 && <p className="text-xs text-muted">沒有任務。</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </Split>
  );
}
