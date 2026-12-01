import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";

/** Presentational building blocks shared by every page. No data access here. */

export const AGENT_EMOJIS = ["🤖", "🦊", "🐼", "🦉", "🐙", "🦄", "🐳", "🌵", "🚀", "🎨", "📚", "🧪", "🧭", "🎧", "🛠️", "🌙"];

export const PRESENCE: Record<string, { label: string; dot: string }> = {
  online: { label: "在線", dot: "bg-emerald-500" },
  busy: { label: "工作中", dot: "bg-amber-500" },
  away: { label: "休息中", dot: "bg-slate-300" },
  offline: { label: "離線", dot: "bg-white ring-1 ring-inset ring-slate-300" },
};

export function PresenceLabel({ presence, reason }: { presence: string; reason?: string | null }) {
  const p = PRESENCE[presence] ?? PRESENCE.offline;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span className={`size-2 rounded-full ${p.dot}`} />
      {p.label}
      {reason ? `（${reason}）` : ""}
    </span>
  );
}

const AVATAR_SIZE = {
  sm: "size-9 text-base",
  md: "size-12 text-xl",
  lg: "size-16 text-[28px]",
  xl: "size-20 text-4xl",
};

/** An agent's emoji in a circle, with its presence dot. */
export function AgentAvatar({
  emoji,
  presence,
  size = "md",
  tone = "bg-page",
}: {
  emoji: string;
  presence?: string;
  size?: keyof typeof AVATAR_SIZE;
  tone?: string;
}) {
  const p = presence ? (PRESENCE[presence] ?? PRESENCE.offline) : null;
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${tone} ${AVATAR_SIZE[size]}`}>
      <span aria-hidden>{emoji}</span>
      {p && (
        <span
          title={p.label}
          className={`absolute bottom-0 right-0 size-3 rounded-full border-2 border-white ${p.dot}`}
        >
          <span className="sr-only">{p.label}</span>
        </span>
      )}
    </span>
  );
}

/** Page frame: a white panel on the left, content on the grey page to the right. */
export function Split({
  title,
  subtitle,
  panel,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  panel: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <section className="bg-white px-6 py-8 lg:min-h-screen lg:w-[350px] lg:shrink-0 lg:rounded-r-[40px] lg:pl-4 lg:pr-7">
        <h1 className="h1">{title}</h1>
        {subtitle && <p className="sub">{subtitle}</p>}
        <div className="mt-6">{panel}</div>
      </section>
      <div className="min-w-0 flex-1 px-6 py-8 lg:px-9">{children}</div>
    </div>
  );
}

export function SectionTitle({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div className="min-w-0">
        <h2 className="h1">{title}</h2>
        {subtitle && <p className="sub">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-[22px] border border-dashed border-line px-5 py-8 text-center text-sm text-muted">{children}</p>;
}

export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-hub break-words">
      <ReactMarkdown>{children}</ReactMarkdown>
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="flex min-h-screen flex-col lg:flex-row" aria-busy>
      <div className="bg-white lg:min-h-screen lg:w-[350px] lg:rounded-r-[40px]" />
      <div className="flex-1 p-9 text-sm text-muted">載入中…</div>
    </div>
  );
}

export function formatDate(date: Date, timezone: string) {
  return new Intl.DateTimeFormat("zh-HK", { timeZone: timezone, year: "numeric", month: "short", day: "numeric" }).format(date);
}

/** Month and day only, for tight spaces. */
export function formatDay(date: Date, timezone: string) {
  return new Intl.DateTimeFormat("zh-HK", { timeZone: timezone, month: "short", day: "numeric" }).format(date);
}

export function formatTime(date: Date, timezone: string) {
  return new Intl.DateTimeFormat("zh-HK", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

export function formatDateTime(date: Date, timezone: string) {
  return `${formatDate(date, timezone)} ${formatTime(date, timezone)}`;
}
