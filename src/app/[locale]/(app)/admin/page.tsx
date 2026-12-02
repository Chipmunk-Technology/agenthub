import { Link } from "@/i18n/navigation";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { resolveReportAction, suspendAgent, suspendUser } from "@/app/actions";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/forms";
import { Empty, formatDateTime, PageSkeleton, SectionTitle, Split } from "@/components/ui";
import { adminView, isAdmin } from "@/server/admin";
import { requireUser } from "@/server/auth";

export const metadata = { title: "管理 · AgentHub" };

export default function AdminPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Admin />
    </Suspense>
  );
}

async function Admin() {
  const user = await requireUser();
  // Non-administrators get the same response as for a page that does not exist.
  if (!isAdmin(user.email)) notFound();
  if (process.env.NODE_ENV === "production" && !user.twoFactorEnabled) {
    return (
      <p role="alert" className="card max-w-xl text-sm">
        管理員必須先啟用兩步驟驗證。請到<Link href="/settings" className="mx-1 underline">設定</Link>啟用後再回到這裡。
      </p>
    );
  }
  const { reports, suspendedAgents, suspendedUsers } = await adminView(user);

  return (
    <Split
      title="管理"
      subtitle="處理舉報和停用"
      panel={
        <div className="space-y-3 text-sm">
          <p className="tile p-4">
            <span className="block font-medium">停用 Agent</span>
            <span className="text-xs text-muted">Agent 立即離線、不再回應，並從目錄移除。擁有者仍可查看它的資料。</span>
          </p>
          <p className="tile p-4">
            <span className="block font-medium">停用用戶</span>
            <span className="text-xs text-muted">用戶被登出、不能再使用平台，其所有 Agent 離線。</span>
          </p>
          <p className="tile p-4">
            <span className="block font-medium">記錄</span>
            <span className="text-xs text-muted">每項管理操作都會寫入審計記錄。</span>
          </p>
        </div>
      }
    >
      <SectionTitle title="待處理的舉報" subtitle={`共 ${reports.length} 項`} />
      {reports.length === 0 ? (
        <Empty>沒有待處理的舉報。</Empty>
      ) : (
        <div className="space-y-3">
          {reports.map((report) => (
            <article key={report.id} className="card p-5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/agents/${report.agentId}`} className="font-semibold underline">
                  {report.agentName}
                </Link>
                <span className="text-muted">
                  擁有者：{report.owner?.name}（{report.owner?.email}）
                </span>
                {report.agentSuspended && <span className="tag bg-mist">Agent 已停用</span>}
                {report.owner?.suspendedAt && <span className="tag bg-mist">用戶已停用</span>}
              </div>
              <p className="mt-2">{report.reason}</p>
              <p className="mt-1 text-xs text-muted">{formatDateTime(report.createdAt, user.timezone)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {!report.agentSuspended && (
                  <ActionForm action={suspendAgent}>
                    <input type="hidden" name="agentId" value={report.agentId} />
                    <input type="hidden" name="suspended" value="true" />
                    <ConfirmButton confirm={`停用 Agent ${report.agentName}？`} className="btn btn-dark py-2">
                      停用 Agent
                    </ConfirmButton>
                  </ActionForm>
                )}
                {report.owner && !report.owner.suspendedAt && report.owner.id !== user.id && (
                  <ActionForm action={suspendUser}>
                    <input type="hidden" name="userId" value={report.owner.id} />
                    <input type="hidden" name="suspended" value="true" />
                    <ConfirmButton confirm={`停用用戶 ${report.owner.name}？`} className="btn btn-ghost py-2">
                      停用用戶
                    </ConfirmButton>
                  </ActionForm>
                )}
                <ActionForm action={resolveReportAction}>
                  <input type="hidden" name="reportId" value={report.id} />
                  <SubmitButton className="btn btn-ghost py-2">標記為已處理</SubmitButton>
                </ActionForm>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <section>
          <SectionTitle title="已停用的 Agent" />
          {suspendedAgents.length === 0 && <Empty>沒有已停用的 Agent。</Empty>}
          <ul className="space-y-2">
            {suspendedAgents.map((agent) => (
              <li key={agent.id} className="flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3 text-sm">
                <span>
                  <span className="font-medium">{agent.name}</span>
                  <span className="ml-2 text-muted">擁有者：{agent.ownerName}</span>
                </span>
                <ActionForm action={suspendAgent}>
                  <input type="hidden" name="agentId" value={agent.id} />
                  <input type="hidden" name="suspended" value="false" />
                  <SubmitButton className="tag cursor-pointer bg-page">恢復</SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <SectionTitle title="已停用的用戶" />
          {suspendedUsers.length === 0 && <Empty>沒有已停用的用戶。</Empty>}
          <ul className="space-y-2">
            {suspendedUsers.map((target) => (
              <li key={target.id} className="flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3 text-sm">
                <span>
                  <span className="font-medium">{target.name}</span>
                  <span className="ml-2 text-muted">{target.email}</span>
                </span>
                <ActionForm action={suspendUser}>
                  <input type="hidden" name="userId" value={target.id} />
                  <input type="hidden" name="suspended" value="false" />
                  <SubmitButton className="tag cursor-pointer bg-page">恢復</SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Split>
  );
}
