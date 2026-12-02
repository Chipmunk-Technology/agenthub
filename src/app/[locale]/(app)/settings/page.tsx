import { Link } from "@/i18n/navigation";
import { Suspense } from "react";
import { deleteAccountAction, deleteKey, saveKey, saveProfile } from "@/app/actions";
import { AppearanceSettings } from "@/components/appearance-settings";
import { InstallApp } from "@/components/pwa";
import { PushSettings } from "@/components/push-settings";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/forms";
import { Empty, formatDate, PageSkeleton, SectionTitle, Split } from "@/components/ui";
import { isAdmin } from "@/server/admin";
import { requireUser } from "@/server/auth";
import { providers } from "@/server/models";
import { inbox, settingsView } from "@/server/queries";

export const metadata = { title: "設定 · AgentHub" };

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Settings />
    </Suspense>
  );
}

const GRANT_LABEL: Record<string, [string, string]> = {
  approved: ["已獲授權", "bg-sky"],
  pending: ["等待批准", "bg-cream"],
  rejected: ["被拒絕", "bg-mist"],
  revoked: ["已撤銷", "bg-mist"],
};

async function Settings() {
  const user = await requireUser();
  const [{ profile, keys, outgoing }, attention] = await Promise.all([settingsView(user.id), inbox(user.id)]);
  const keyed = providers().filter((p) => p.needsKey);

  return (
    <Split
      title="設定"
      subtitle={profile.email}
      panel={
        <ActionForm action={saveProfile} className="space-y-4">
          <div>
            <label className="label" htmlFor="name">
              顯示名稱
            </label>
            <input id="name" name="name" className="input" defaultValue={profile.name} required maxLength={50} />
          </div>
          <div>
            <label className="label" htmlFor="timezone">
              時區（工作時段和排程以此為準）
            </label>
            <select id="timezone" name="timezone" className="input" defaultValue={profile.timezone}>
              {Intl.supportedValuesOf("timeZone").map((zone) => (
                <option key={zone}>{zone}</option>
              ))}
            </select>
          </div>
          <SubmitButton className="btn btn-dark w-full">儲存個人資料</SubmitButton>
          <Link href="/settings/security" className="btn btn-ghost w-full">
            帳戶安全
          </Link>
          {/* A plain link: the browser downloads the zip. */}
          <a href="/api/export" download className="btn btn-ghost w-full">
            匯出我的資料
          </a>
          {isAdmin(user.email) && (
            <Link href="/admin" className="btn btn-ghost w-full">
              管理員頁面
            </Link>
          )}
        </ActionForm>
      }
    >
      <SectionTitle title="模型金鑰" subtitle="你的 Agent 用你自己的 API 金鑰呼叫模型。金鑰加密儲存，儲存後不會再顯示。" />
      <div className="grid gap-4 md:grid-cols-2">
        {keyed.map((provider) => {
          const key = keys.find((k) => k.provider === provider.id);
          return (
            <div key={provider.id} className="card space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">{provider.label}</h3>
                <span className={`tag ${key ? "bg-sky" : "bg-mist"}`}>{key ? `已設定 ····${key.last4}` : "未設定"}</span>
              </div>
              <ActionForm action={saveKey} resetOnSuccess className="flex gap-2">
                <input type="hidden" name="provider" value={provider.id} />
                <input
                  name="apiKey"
                  type="password"
                  className="input"
                  required
                  autoComplete="off"
                  aria-label={`${provider.label} API 金鑰`}
                  placeholder={key ? "輸入新的金鑰以更換" : "貼上 API 金鑰"}
                />
                <SubmitButton className="btn btn-dark shrink-0">儲存</SubmitButton>
              </ActionForm>
              {key && (
                <ActionForm action={deleteKey}>
                  <input type="hidden" name="provider" value={provider.id} />
                  <ConfirmButton confirm={`刪除 ${provider.label} 的金鑰？使用它的 Agent 會變為離線。`} className="tag cursor-pointer bg-page">
                    刪除金鑰（{formatDate(key.createdAt, user.timezone)} 設定）
                  </ConfirmButton>
                </ActionForm>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-10">
        <SectionTitle title="等你處理" subtitle="其他用戶的存取申請，以及你的 Agent 提出的學習提案。" />
        {attention.requests.length + attention.proposals.length === 0 ? (
          <Empty>沒有待處理的事項。</Empty>
        ) : (
          <ul className="space-y-2">
            {attention.requests.map((r) => (
              <li key={r.id}>
                <Link href={`/agents/${r.agentId}?tab=settings`} className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-sm">
                  <span className="tag bg-cream">存取申請</span>
                  {r.granteeName} 申請存取 {r.agentName}
                </Link>
              </li>
            ))}
            {attention.proposals.map((p) => (
              <li key={p.id}>
                <Link href={`/agents/${p.agentId}?tab=proposals`} className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-sm">
                  <span className="tag bg-pink-soft">學習提案</span>
                  {p.agentName}：{p.target}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-10">
        <SectionTitle title="我申請的存取" subtitle="你向其他用戶的 Agent 提出的申請。" />
        {outgoing.length === 0 ? (
          <Empty>
            還沒有申請。到
            <Link href="/directory" className="mx-1 underline">
              目錄
            </Link>
            看看其他用戶公開的 Agent。
          </Empty>
        ) : (
          <ul className="space-y-2">
            {outgoing.map((grant) => {
              const [label, tone] = GRANT_LABEL[grant.status];
              return (
                <li key={grant.id}>
                  <Link href={`/agents/${grant.agentId}`} className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-sm">
                    <span className={`tag ${tone}`}>{label}</span>
                    <span className="font-medium">{grant.agentName}</span>
                    <span className="text-muted">擁有者：{grant.ownerName}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-10">
        <AppearanceSettings />
      </div>

      <div className="mt-10">
        <InstallApp />
      </div>

      <div className="mt-10">
        <PushSettings publicKey={process.env.VAPID_PUBLIC_KEY ?? null} />
      </div>

      <ActionForm action={deleteAccountAction} className="card mt-10 max-w-xl space-y-3">
        <h2 className="font-semibold text-danger">刪除帳戶</h2>
        <p className="text-sm text-muted">
          永久刪除你的帳戶，以及你所有的 Agent、檔案、記憶、技能、金鑰和你發出的任務。你在其他人對話中發出的訊息會保留，但不再顯示你的名字。這個操作不能還原。
        </p>
        <label className="label" htmlFor="confirm">
          輸入你的電郵地址（{profile.email}）以確認
        </label>
        <input id="confirm" name="confirm" className="input" autoComplete="off" required />
        <ConfirmButton confirm="永久刪除你的帳戶？這個操作不能還原。" className="btn border border-danger text-danger">
          刪除我的帳戶
        </ConfirmButton>
      </ActionForm>
    </Split>
  );
}
