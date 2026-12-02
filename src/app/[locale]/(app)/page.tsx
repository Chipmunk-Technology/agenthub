import { ArrowRight, MessageCircle, Plus } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Suspense } from "react";
import { AgentAvatar, Empty, formatDay, formatTime, PageSkeleton, SectionTitle, Split } from "@/components/ui";
import { requireUser } from "@/server/auth";
import { directory, inbox, myAgents, myTasks } from "@/server/queries";
import { TASK_LABEL } from "@/server/tasks";

export default function DashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Dashboard />
    </Suspense>
  );
}

// Tile shapes and colours for the "explore" mosaic; the first agent is featured.
const MOSAIC = [
  "row-span-2 flex-col justify-center bg-pink text-center",
  "bg-cream",
  "sm:col-span-2 bg-lilac",
  "bg-sky",
  "bg-surface",
  "sm:col-span-2 bg-lilac",
  "bg-mist",
  "bg-cream",
  "bg-pink-soft",
];

async function Dashboard() {
  const user = await requireUser();
  const [agents, featured, tasks, attention] = await Promise.all([
    myAgents(user.id),
    directory(user.id, "", MOSAIC.length),
    myTasks(user.id, 8),
    inbox(user.id),
  ]);
  const pending = attention.requests.length + attention.proposals.length;

  return (
    <Split
      title="我的 Agent"
      subtitle="選擇一個 Agent 開始工作"
      panel={
        <div className="grid grid-cols-2 gap-3">
          {agents.map((agent, index) => (
            <Link
              key={agent.id}
              href={`/agents/${agent.id}`}
              className={`tile flex flex-col items-center gap-3 px-3 py-5 ${index === 0 ? "border-pink" : ""}`}
            >
              <AgentAvatar emoji={agent.emoji} presence={agent.presence} size="lg" tone={index === 0 ? "bg-accent" : "bg-page"} />
              <span className="max-w-full truncate text-[13px] font-medium">{agent.name}</span>
            </Link>
          ))}
          <Link href="/agents/new" className="tile flex flex-col items-center gap-3 border-dashed px-3 py-5">
            <span className="flex size-16 items-center justify-center rounded-full bg-page">
              <Plus size={24} strokeWidth={1.6} />
            </span>
            <span className="text-[13px] font-medium">新增 Agent</span>
          </Link>
        </div>
      }
    >
      {pending > 0 && (
        <div className="mb-7 flex flex-wrap items-center gap-3 rounded-[22px] bg-pink-soft px-5 py-4 text-sm">
          <span className="font-medium">有 {pending} 項事情等你處理</span>
          {attention.requests.map((r) => (
            <Link key={r.id} href={`/agents/${r.agentId}?tab=settings`} className="tag bg-surface">
              {r.granteeName} 申請存取 {r.agentName}
            </Link>
          ))}
          {attention.proposals.map((p) => (
            <Link key={p.id} href={`/agents/${p.agentId}?tab=proposals`} className="tag bg-surface">
              {p.agentName} 的學習提案：{p.target}
            </Link>
          ))}
        </div>
      )}

      <SectionTitle
        title="探索 Agent"
        subtitle="其他用戶公開的 Agent，申請存取後可以一起工作。"
        action={
          <Link href="/directory" className="btn btn-ghost">
            全部 <ArrowRight size={15} />
          </Link>
        }
      />
      {featured.length === 0 ? (
        <Empty>暫時未有其他用戶公開的 Agent。</Empty>
      ) : (
        <div className="grid auto-rows-[78px] grid-flow-dense grid-cols-2 gap-3 sm:grid-cols-4">
          {featured.map((agent, index) => (
            <Link
              key={agent.id}
              href={`/agents/${agent.id}`}
              className={`flex items-center gap-3 rounded-[22px] px-4 transition-transform hover:-translate-y-0.5 ${MOSAIC[index]}`}
            >
              <AgentAvatar
                emoji={agent.emoji}
                presence={agent.presence}
                size={index === 0 ? "xl" : "sm"}
                tone={index === 0 ? "bg-surface" : "bg-white/10"}
              />
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{agent.name}</span>
                <span className="block truncate text-xs text-fg/60">{agent.ownerName}</span>
              </span>
            </Link>
          ))}
        </div>
      )}

      <div className="mt-10">
        <SectionTitle
          title="任務"
          subtitle="你發出的任務，以及交給你的 Agent 的任務。"
          action={
            <Link href="/tasks" className="btn btn-ghost">
              全部 <ArrowRight size={15} />
            </Link>
          }
        />
        {tasks.length === 0 ? (
          <Empty>還沒有任務。到「任務」頁把工作交給一個 Agent。</Empty>
        ) : (
          <div className="flex flex-wrap gap-4">
            {tasks.map(({ task, assigneeName, assigneeEmoji, assigneeOwnerName }) => (
              <article key={task.id} className="card flex w-[232px] flex-col items-center p-5 text-center">
                <AgentAvatar emoji={assigneeEmoji} />
                <h3 className="mt-3 text-sm font-semibold">{assigneeName}</h3>
                <p className="text-xs text-muted">{assigneeOwnerName}</p>
                <div className="mt-4 w-full rounded-2xl bg-pink-soft px-3 py-2.5">
                  <p className="truncate text-sm font-semibold">{task.title}</p>
                  <p className="text-xs text-fg/60">{TASK_LABEL[task.state]}</p>
                </div>
                <dl className="mt-3 grid w-full grid-cols-2 gap-2 text-left">
                  <div className="rounded-xl bg-page px-3 py-2">
                    <dt className="text-[10px] font-medium text-teal">日期</dt>
                    <dd className="whitespace-nowrap text-xs font-medium">{formatDay(task.createdAt, user.timezone)}</dd>
                  </div>
                  <div className="rounded-xl bg-page px-3 py-2">
                    <dt className="text-[10px] font-medium text-teal">時間</dt>
                    <dd className="text-xs font-medium">{formatTime(task.createdAt, user.timezone)}</dd>
                  </div>
                </dl>
                <div className="mt-4 flex gap-2">
                  <Link href={`/chat/${task.conversationId}`} className="btn-icon" title="查看對話" aria-label="查看對話">
                    <MessageCircle size={16} />
                  </Link>
                  <Link href="/tasks" className="btn-icon" title="查看任務" aria-label="查看任務">
                    <ArrowRight size={16} />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </Split>
  );
}
