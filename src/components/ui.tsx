import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { defaultLocale, INTL_LOCALE, type Locale } from "@/i18n/config";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";

/** Presentational building blocks shared by every page. No data access here. */

export const AGENT_EMOJIS = ["🤖", "🦊", "🐼", "🦉", "🐙", "🦄", "🐳", "🌵", "🚀", "🎨", "📚", "🧪", "🧭", "🎧", "🛠️", "🌙"];

export const PRESENCE: Record<string, { label: MessageKey; dot: string }> = {
  online: { label: "presence.online", dot: "bg-presence-online" },
  busy: { label: "presence.busy", dot: "bg-presence-busy" },
  away: { label: "presence.away", dot: "bg-presence-away" },
  offline: { label: "presence.offline", dot: "bg-surface ring-1 ring-inset ring-presence-away" },
};

export async function PresenceLabel({ presence, reason }: { presence: string; reason?: string | null }) {
  const p = PRESENCE[presence] ?? PRESENCE.offline;
  const t = await getT();
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span className={`size-2 rounded-full ${p.dot}`} />
      {reason ? t("presence.withReason", { label: t(p.label), reason }) : t(p.label)}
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
export async function AgentAvatar({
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
  const t = await getT();
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${tone} ${AVATAR_SIZE[size]}`}>
      <span aria-hidden>{emoji}</span>
      {p && (
        <span
          title={t(p.label)}
          className={`absolute bottom-0 right-0 size-3 rounded-full border-2 border-page ${p.dot}`}
        >
          <span className="sr-only">{t(p.label)}</span>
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
  focus,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  panel: ReactNode;
  children: ReactNode;
  /** List-detail pages: which pane a phone shows. Wide windows always show both. */
  focus?: "panel" | "content";
}) {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <section className={`glass px-6 py-8 ${focus === "content" ? "max-md:hidden" : ""} md:min-h-dvh md:w-[350px] md:shrink-0 md:rounded-r-[40px] md:pl-4 md:pr-7`}>
        <h1 className="h1">{title}</h1>
        {subtitle && <p className="sub">{subtitle}</p>}
        <div className="mt-6">{panel}</div>
      </section>
      <div className={`min-w-0 flex-1 px-6 py-8 md:px-9 ${focus === "panel" ? "max-md:hidden" : ""}`}>{children}</div>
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

export async function PageSkeleton() {
  const t = await getT();
  return (
    <div className="flex min-h-dvh flex-col md:flex-row" aria-busy>
      <div className="glass md:min-h-dvh md:w-[350px] md:rounded-r-[40px]" />
      <div className="flex-1 p-9 text-sm text-muted">{t("common.loading")}</div>
    </div>
  );
}

export function formatDate(date: Date, timezone: string, locale: Locale = defaultLocale) {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: timezone, year: "numeric", month: "short", day: "numeric" }).format(date);
}

/** Month and day only, for tight spaces. */
export function formatDay(date: Date, timezone: string, locale: Locale = defaultLocale) {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: timezone, month: "short", day: "numeric" }).format(date);
}

export function formatTime(date: Date, timezone: string, locale: Locale = defaultLocale) {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

export function formatDateTime(date: Date, timezone: string, locale: Locale = defaultLocale) {
  return `${formatDate(date, timezone, locale)} ${formatTime(date, timezone, locale)}`;
}
