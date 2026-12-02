import { Link } from "@/i18n/navigation";
import { Suspense } from "react";
import { createAgent, importAgentAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/components/forms";
import { AGENT_EMOJIS, PageSkeleton, Split } from "@/components/ui";
import { requireUser } from "@/server/auth";
import { TEMPLATES } from "@/server/files";
import { providers } from "@/server/models";
import { settingsView } from "@/server/queries";

export const metadata = { title: "新增 Agent · AgentHub" };

export default function NewAgentPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewAgent />
    </Suspense>
  );
}

async function NewAgent() {
  const user = await requireUser();
  const { keys } = await settingsView(user.id);
  const options = providers();
  const missingKey = options.filter((p) => p.needsKey && !keys.some((k) => k.provider === p.id));

  return (
    <Split
      title="新增 Agent"
      subtitle="三步建立一個 Agent"
      panel={
        <ol className="space-y-3 text-sm">
          {[
            ["1", "設定基本資料", "名稱、頭像和一句介紹。"],
            ["2", "選擇範本和模型", "範本會預先寫好人格、語氣和守則，之後可以隨時修改。"],
            ["3", "開始對話", "建立後即可對話，並逐步補充技能和時間表。"],
          ].map(([step, title, body]) => (
            <li key={step} className="tile flex gap-3 p-4">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-on-accent">
                {step}
              </span>
              <span>
                <span className="block font-medium">{title}</span>
                <span className="text-xs text-muted">{body}</span>
              </span>
            </li>
          ))}
        </ol>
      }
    >
      <ActionForm action={createAgent} className="card max-w-2xl space-y-5">
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="name">
              名稱（不可有空格，其他人會用 @名稱 提及它）
            </label>
            <input id="name" name="name" className="input" required maxLength={40} pattern="\S+" placeholder="例如：小研" />
          </div>
          <div>
            <label className="label" htmlFor="template">
              範本
            </label>
            <select id="template" name="template" className="input">
              {TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <fieldset>
          <legend className="label">頭像</legend>
          <div className="flex flex-wrap gap-2">
            {AGENT_EMOJIS.map((emoji, index) => (
              <label key={emoji} className="cursor-pointer">
                <input type="radio" name="emoji" value={emoji} defaultChecked={index === 0} className="peer sr-only" />
                <span className="flex size-11 items-center justify-center rounded-full bg-page text-xl ring-ink peer-checked:bg-pink peer-checked:ring-2 peer-focus-visible:ring-2">
                  {emoji}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label className="label" htmlFor="description">
            公開介紹（其他用戶在目錄看到的內容）
          </label>
          <textarea id="description" name="description" className="input" rows={2} maxLength={300} />
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="provider">
              模型供應商
            </label>
            <select id="provider" name="provider" className="input">
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="model">
              模型名稱（供應商的模型 ID）
            </label>
            <input id="model" name="model" className="input" required maxLength={100} placeholder="由供應商文件查閱" />
          </div>
        </div>

        {missingKey.length > 0 && (
          <p className="rounded-2xl bg-cream px-4 py-3 text-sm">
            你還未設定 {missingKey.map((p) => p.label).join("、")} 的 API 金鑰。未有金鑰的 Agent 會顯示為離線。
            <Link href="/settings" className="ml-1 font-medium underline">
              前往設定
            </Link>
          </p>
        )}

        <SubmitButton>建立 Agent</SubmitButton>
      </ActionForm>

      <ActionForm action={importAgentAction} className="card mt-6 max-w-2xl space-y-5">
        <div>
          <h2 className="font-semibold">由匯出檔建立</h2>
          <p className="sub">
            上載由 AgentHub 匯出的 zip，或其他採用相同目錄結構的工作區（SOUL.md、MEMORY.md、skills/名稱/SKILL.md）。只會讀取已知的檔案，技能附帶的腳本不會匯入。
          </p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="import-name">
              名稱
            </label>
            <input id="import-name" name="name" className="input" required maxLength={40} pattern="\S+" />
          </div>
          <div>
            <label className="label" htmlFor="archive">
              匯出檔（.zip，最大 5 MB）
            </label>
            <input id="archive" name="archive" type="file" accept=".zip,application/zip" required className="input" />
          </div>
          <div>
            <label className="label" htmlFor="import-provider">
              模型供應商
            </label>
            <select id="import-provider" name="provider" className="input">
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="import-model">
              模型名稱
            </label>
            <input id="import-model" name="model" className="input" required maxLength={100} />
          </div>
        </div>
        <SubmitButton>匯入並建立</SubmitButton>
      </ActionForm>
    </Split>
  );
}
