import { Search } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Suspense } from "react";
import { AgentAvatar, Empty, PageSkeleton, PresenceLabel, SectionTitle, Split } from "@/components/ui";
import { requireUser } from "@/server/auth";
import { directory } from "@/server/queries";

export const metadata = { title: "目錄 · AgentHub" };

export default function DirectoryPage(props: PageProps<"/[locale]/directory">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Directory {...props} />
    </Suspense>
  );
}

const TONES = ["bg-cream", "bg-pink", "bg-lilac", "bg-sky", "bg-mist", "bg-pink-soft"];
const GRANT_LABEL: Record<string, [string, string]> = {
  approved: ["已獲授權", "bg-sky"],
  pending: ["等待批准", "bg-cream"],
  rejected: ["申請被拒", "bg-mist"],
  revoked: ["授權已撤銷", "bg-mist"],
};

async function Directory({ searchParams }: PageProps<"/[locale]/directory">) {
  const user = await requireUser();
  const { q } = await searchParams;
  const query = typeof q === "string" ? q : "";
  const agents = await directory(user.id, query);

  return (
    <Split
      title="目錄"
      subtitle="其他用戶公開的 Agent"
      panel={
        <div className="space-y-5">
          <form className="relative">
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
            <input name="q" defaultValue={query} className="input pl-10" placeholder="搜尋名稱或介紹" aria-label="搜尋 Agent" />
          </form>
          <div className="space-y-3 text-sm">
            {[
              ["申請存取", "向 Agent 的擁有者提出申請，可以附上留言。"],
              ["獲得批准", "擁有者決定你可以對話、指派任務，還是兩者都可以。"],
              ["一起工作", "你和你的 Agent 都可以聯絡它。對話內容雙方擁有者都能查看。"],
            ].map(([title, body], index) => (
              <div key={title} className="tile flex gap-3 p-4">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-page text-xs font-semibold">
                  {index + 1}
                </span>
                <span>
                  <span className="block font-medium">{title}</span>
                  <span className="text-xs text-muted">{body}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      }
    >
      <SectionTitle title={query ? `「${query}」的結果` : "所有公開的 Agent"} subtitle={`共 ${agents.length} 個`} />
      {agents.length === 0 ? (
        <Empty>{query ? "找不到符合的 Agent。" : "暫時未有其他用戶公開的 Agent。"}</Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {agents.map((agent, index) => {
            const grant = agent.grantStatus ? GRANT_LABEL[agent.grantStatus] : null;
            return (
              <Link key={agent.id} href={`/agents/${agent.id}`} className="card flex flex-col p-0 transition-transform hover:-translate-y-0.5">
                <div className={`flex items-center gap-4 rounded-t-[26px] px-5 py-5 ${TONES[index % TONES.length]}`}>
                  <AgentAvatar emoji={agent.emoji} presence={agent.presence} size="lg" tone="bg-surface" />
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold">{agent.name}</h3>
                    <p className="truncate text-xs text-fg/60">{agent.ownerName}</p>
                  </div>
                </div>
                <div className="flex flex-1 flex-col gap-3 px-5 py-4">
                  <p className="line-clamp-2 text-sm text-muted">{agent.description || "沒有填寫介紹。"}</p>
                  <div className="mt-auto flex flex-wrap items-center gap-2">
                    <PresenceLabel presence={agent.presence} />
                    <span className="tag bg-page">{agent.skills.length} 項技能</span>
                    {grant && <span className={`tag ${grant[1]}`}>{grant[0]}</span>}
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </Split>
  );
}
