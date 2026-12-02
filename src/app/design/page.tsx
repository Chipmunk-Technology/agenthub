import { notFound } from "next/navigation";
import { AgentArt } from "@/components/agent-art";
import { AgentAvatar } from "@/components/ui";
import { DataList } from "@/components/data-list";
import { KitDemo } from "./kit-demo";
import { OverlayDemo } from "./overlay-demo";

/**
 * Living style guide: every token, material and basic control in one place. Development only (404 in production).
 * It is also the page the visual and accessibility tests load.
 */

export const metadata = { title: "設計系統 · AgentHub" };

const TEXT_ROLES = [
  ["text-fg", "主要文字 fg"],
  ["text-muted", "次要文字 muted"],
  ["text-teal", "正向 positive"],
  ["text-danger", "危險 danger"],
  ["text-accent", "強調色 accent"],
] as const;
const PRESENCE_TEXT = { online: "在線", busy: "工作中", away: "休息中", offline: "離線" } as const;
const ROWS = [
  { id: "1", name: "LaiLai", state: "在線", runs: 42 },
  { id: "2", name: "YuenYuen", state: "工作中", runs: 17 },
  { id: "3", name: "Kai", state: "離線", runs: 0 },
];
const TINTS = ["bg-pink", "bg-pink-soft", "bg-lilac", "bg-cream", "bg-sky", "bg-mist"] as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export default function DesignPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main className="mx-auto max-w-5xl space-y-10 px-6 py-10" data-testid="design">
      <header>
        <h1 className="h1">設計系統</h1>
        <p className="sub">Ember 深色玻璃。顏色只存在於 globals.css，這裡的每個元素都只用語意 token。</p>
      </header>

      <Section title="四層材質">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="glass rounded-[28px] p-5">
            <p className="font-medium">玻璃容器 .glass</p>
            <p className="text-sm text-muted">包住一組卡片，只放少量文字。</p>
          </div>
          <div className="card">
            <p className="font-medium">文字卡片 .card</p>
            <p className="text-sm text-muted">較不透明，沒有自己的模糊。</p>
          </div>
          <div className="rounded-[22px] border border-line bg-solid p-5">
            <p className="font-medium">實心 bg-solid</p>
            <p className="text-sm text-muted">長文、編輯器、聊天氣泡、表單。</p>
          </div>
        </div>
      </Section>

      <Section title="文字角色">
        <div className="card space-y-1">
          {TEXT_ROLES.map(([cls, label]) => (
            <p key={cls} className={cls}>
              {label} · The quick brown fox · 敏捷的棕色狐狸 0123456789
            </p>
          ))}
          <p className="stat">12,480</p>
          <p className="h1">標題 Heading</p>
        </div>
      </Section>

      <Section title="按鈕和輸入">
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <button className="btn btn-dark">主要按鈕</button>
            <button className="btn btn-ghost">次要按鈕</button>
            <button className="btn btn-pink">色調按鈕</button>
            <button className="btn btn-dark" disabled>
              停用
            </button>
            <button className="btn-icon" aria-label="圖示按鈕">
              +
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className="label" htmlFor="d-input">
                輸入框
              </label>
              <input id="d-input" className="input" placeholder="placeholder" />
            </div>
            <div>
              <label className="label" htmlFor="d-select">
                選擇器
              </label>
              <select id="d-select" className="input">
                <option>選項一</option>
                <option>選項二</option>
              </select>
            </div>
          </div>
        </div>
      </Section>

      <Section title="浮層（手機是底部面板，其他是對話視窗）">
        <OverlayDemo />
      </Section>

      <Section title="分頁、數字、進度、載入、通知">
        <KitDemo />
      </Section>

      <Section title="資料列表（寬視窗是表格，手機是卡片）">
        <DataList
          caption="範例資料"
          rows={ROWS}
          rowKey={(r) => r.id}
          columns={[
            { key: "name", header: "名稱", cell: (r) => r.name },
            { key: "state", header: "狀態", cell: (r) => r.state },
            { key: "runs", header: "本週執行", cell: (r) => r.runs },
          ]}
        />
      </Section>

      <Section title="標籤色調">
        <div className="card flex flex-wrap gap-2">
          {TINTS.map((t) => (
            <span key={t} className={`tag ${t}`}>
              {t.replace("bg-", "")}
            </span>
          ))}
        </div>
      </Section>

      <Section title="在線狀態（顏色旁一定有文字）">
        <div className="card flex flex-wrap gap-6">
          {(["online", "busy", "away", "offline"] as const).map((p) => (
            <div key={p} className="flex items-center gap-3">
              <AgentAvatar emoji="🤖" presence={p} size="lg" />
              <span className="text-sm">{PRESENCE_TEXT[p]}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Agent 生成式藝術（同一個 id 永遠同一張）">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {["alpha", "beta", "gamma", "delta"].map((id) => (
            <AgentArt key={id} id={id} className="aspect-[5/3] w-full rounded-[22px]" />
          ))}
        </div>
      </Section>
    </main>
  );
}
