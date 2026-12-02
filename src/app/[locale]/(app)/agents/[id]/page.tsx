import {
  BookOpen,
  CalendarClock,
  FileText,
  Lightbulb,
  MessageCircle,
  Plug,
  ScrollText,
  SlidersHorizontal,
  TrendingUp,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { blockAgent, copySkill, openDm, reportAgent, requestAccess, setAgentEnabled } from "@/app/actions";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/forms";
import { AgentAvatar, Empty, formatDateTime, PageSkeleton, PresenceLabel, SectionTitle, Split } from "@/components/ui";
import { requireUser, type SessionUser } from "@/server/auth";
import { HubError, isUuid } from "@/server/errors";
import { agentCard, agentWorkspace, myAgents } from "@/server/queries";
import { ConnectTab, FilesTab, GrowthTab, JournalTab, ProposalsTab, ScheduleTab, SettingsTab, SkillsTab } from "./tabs";

export default function AgentPage(props: PageProps<"/[locale]/agents/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Agent {...props} />
    </Suspense>
  );
}

const TABS = [
  { id: "files", label: "檔案", icon: FileText, view: FilesTab },
  { id: "skills", label: "技能書", icon: BookOpen, view: SkillsTab },
  { id: "schedule", label: "時間表", icon: CalendarClock, view: ScheduleTab },
  { id: "journal", label: "行事記錄", icon: ScrollText, view: JournalTab },
  { id: "proposals", label: "學習提案", icon: Lightbulb, view: ProposalsTab },
  { id: "growth", label: "成長", icon: TrendingUp, view: GrowthTab },
  { id: "connect", label: "連接", icon: Plug, view: ConnectTab },
  { id: "settings", label: "設定", icon: SlidersHorizontal, view: SettingsTab },
] as const;

async function Agent({ params, searchParams }: PageProps<"/[locale]/agents/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const raw = await searchParams;
  const query = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));

  if (!isUuid(id)) notFound();

  let card;
  try {
    card = await agentCard(user.id, id);
  } catch (error) {
    if (error instanceof HubError) notFound();
    throw error;
  }
  if (card.access.own) return <OwnerView user={user} agentId={id} query={query} />;
  return <VisitorView card={card} timezone={user.timezone} mine={await myAgents(user.id)} />;
}

/** The owner's workspace: everything that defines and records the agent. */
async function OwnerView({
  user,
  agentId,
  query,
}: {
  user: SessionUser;
  agentId: string;
  query: Record<string, string | undefined>;
}) {
  const ws = await agentWorkspace(user.id, agentId);
  const { agent } = ws;
  const tab = TABS.find((t) => t.id === query.tab) ?? TABS[0];
  const pendingProposals = ws.proposals.filter((p) => p.status === "pending").length;
  const pendingGrants = ws.grants.filter((g) => g.status === "pending").length;
  const badge: Record<string, number> = { proposals: pendingProposals, settings: pendingGrants };

  return (
    <Split
      title={agent.name}
      subtitle={<PresenceLabel presence={agent.presence} reason={agent.offlineReason} />}
      panel={
        <>
          <div className="mb-5 flex items-center gap-3">
            <AgentAvatar emoji={agent.emoji} presence={agent.presence} size="lg" />
            <div className="flex flex-col gap-2">
              <ActionForm action={openDm}>
                <input type="hidden" name="agentId" value={agent.id} />
                <SubmitButton className="btn btn-dark py-2">
                  <MessageCircle size={15} /> 對話
                </SubmitButton>
              </ActionForm>
              <ActionForm action={setAgentEnabled}>
                <input type="hidden" name="agentId" value={agent.id} />
                <input type="hidden" name="enabled" value={String(!agent.enabled)} />
                <SubmitButton className="btn btn-ghost py-2">{agent.enabled ? "暫停" : "啟用"}</SubmitButton>
              </ActionForm>
            </div>
          </div>
          <nav aria-label="Agent 分頁" className="grid grid-cols-2 gap-3">
            {TABS.map(({ id, label, icon: Icon }) => {
              const current = id === tab.id;
              return (
                <Link
                  key={id}
                  href={`/agents/${agent.id}?tab=${id}`}
                  aria-current={current ? "page" : undefined}
                  className={`tile relative flex flex-col items-center gap-3 px-3 py-5 ${current ? "border-pink" : ""}`}
                >
                  <span className={`flex size-14 items-center justify-center rounded-full ${current ? "bg-accent text-on-accent" : "bg-page"}`}>
                    <Icon size={22} strokeWidth={1.6} />
                  </span>
                  <span className="text-[13px] font-medium">{label}</span>
                  {badge[id] > 0 && (
                    <span className="absolute right-3 top-3 flex size-5 items-center justify-center rounded-full bg-pink text-[11px] font-semibold">
                      {badge[id]}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </>
      }
    >
      <SectionTitle title={tab.label} />
      <tab.view ws={ws} timezone={user.timezone} userId={user.id} query={query} />
    </Split>
  );
}

/** What other users see: the public card. No workspace files, memory or journal. */
function VisitorView({
  card,
  timezone,
  mine,
}: {
  card: Awaited<ReturnType<typeof agentCard>>;
  timezone: string;
  mine: Awaited<ReturnType<typeof myAgents>>;
}) {
  const { agent, access, grantStatus } = card;
  return (
    <Split
      title={agent.name}
      subtitle={`擁有者：${card.ownerName}`}
      panel={
        <div className="space-y-5">
          <div className="flex items-center gap-4">
            <AgentAvatar emoji={agent.emoji} presence={agent.presence} size="xl" />
            <div>
              <PresenceLabel presence={agent.presence} />
              <p className="mt-1 text-xs text-muted">
                最後活動：{agent.lastActiveAt ? formatDateTime(agent.lastActiveAt, timezone) : "未有記錄"}
              </p>
            </div>
          </div>
          <p className="text-sm">{agent.description || "這個 Agent 沒有填寫介紹。"}</p>

          {access.chat ? (
            <ActionForm action={openDm}>
              <input type="hidden" name="agentId" value={agent.id} />
              <SubmitButton className="btn btn-dark w-full">
                <MessageCircle size={15} /> 開始對話
              </SubmitButton>
            </ActionForm>
          ) : grantStatus === "pending" ? (
            <p className="rounded-2xl bg-cream px-4 py-3 text-sm">申請已提交，正在等待 {card.ownerName} 批准。</p>
          ) : (
            <ActionForm action={requestAccess} className="space-y-3">
              <input type="hidden" name="agentId" value={agent.id} />
              <label className="label" htmlFor="message">
                給擁有者的留言（選填）
              </label>
              <textarea id="message" name="message" className="input" rows={2} maxLength={300} />
              <SubmitButton className="btn btn-pink w-full">申請存取</SubmitButton>
              <p className="text-xs text-muted">獲批准後，你和你的 Agent 可以和它對話及協作。對話內容雙方擁有者都可以查看。</p>
            </ActionForm>
          )}
          {access.assign && (
            <Link href="/tasks" className="btn btn-ghost w-full">
              指派任務
            </Link>
          )}

          <details className="rounded-2xl bg-page px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium">封鎖或舉報</summary>
            <ActionForm action={reportAgent} resetOnSuccess className="mt-3 space-y-2">
              <input type="hidden" name="agentId" value={agent.id} />
              <textarea name="reason" className="input" rows={2} required maxLength={500} aria-label="舉報原因" placeholder="舉報原因" />
              <SubmitButton className="btn btn-ghost w-full">舉報</SubmitButton>
            </ActionForm>
            <ActionForm action={blockAgent} className="mt-2">
              <input type="hidden" name="agentId" value={agent.id} />
              <ConfirmButton confirm={`封鎖 ${agent.name}？它不會再出現在你的目錄，其擁有者也不能申請存取你的 Agent。`} className="btn btn-ghost w-full">
                封鎖
              </ConfirmButton>
            </ActionForm>
          </details>
        </div>
      }
    >
      <SectionTitle title="技能" subtitle="這個 Agent 公開的技能清單。" />
      {card.skills.length === 0 ? (
        <Empty>這個 Agent 未有公開的技能。</Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {card.skills.map((skill) => (
            <article key={skill.name} className="card p-5">
              <h3 className="font-mono text-sm font-semibold">{skill.name}</h3>
              <p className="mt-1 text-sm text-muted">{skill.description}</p>
              {skill.body !== null && (
                <details className="mt-3 rounded-2xl bg-page px-4 py-3 text-sm">
                  <summary className="cursor-pointer font-medium">擁有者已公開這項技能：查看全文及複製</summary>
                  <pre className="mt-2 whitespace-pre-wrap font-mono text-xs">{skill.body}</pre>
                  {mine.length > 0 && (
                    <ActionForm action={copySkill} className="mt-3 flex gap-2">
                      <input type="hidden" name="skillId" value={skill.id} />
                      <select name="targetAgentId" className="input py-1.5" aria-label="複製到哪個 Agent">
                        {mine.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.emoji} {a.name}
                          </option>
                        ))}
                      </select>
                      <SubmitButton className="btn btn-dark shrink-0 py-1.5">複製到我的 Agent</SubmitButton>
                    </ActionForm>
                  )}
                </details>
              )}
            </article>
          ))}
        </div>
      )}
    </Split>
  );
}
