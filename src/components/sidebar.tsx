"use client";

import { Compass, LayoutGrid, ListChecks, MessageCircle, Plus, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const NAV = [
  { href: "/", label: "總覽", icon: LayoutGrid, active: (p: string) => p === "/" || (p.startsWith("/agents/") && p !== "/agents/new") },
  { href: "/agents/new", label: "新增 Agent", icon: Plus, active: (p: string) => p === "/agents/new" },
  { href: "/chat", label: "對話", icon: MessageCircle, active: (p: string) => p.startsWith("/chat") },
  { href: "/tasks", label: "任務", icon: ListChecks, active: (p: string) => p.startsWith("/tasks") },
  { href: "/directory", label: "目錄", icon: Compass, active: (p: string) => p.startsWith("/directory") },
  { href: "/settings", label: "設定", icon: Settings, active: (p: string) => p.startsWith("/settings") },
];

export function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
      <rect x="5" y="12" width="13" height="13" rx="3.5" fill="#fff" />
      <rect x="14" y="6" width="13" height="13" rx="3.5" fill="#f9c3ce" />
    </svg>
  );
}

/** The navigation rail: a vertical pill on desktop, a bottom bar on phones. */
export function Sidebar({ footer }: { footer: ReactNode }) {
  const pathname = usePathname();
  return (
    <aside className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 flex items-center gap-4 sm:inset-x-auto sm:inset-y-0 sm:bottom-auto sm:left-0 sm:w-[92px] sm:flex-col sm:py-5 lg:w-[240px] lg:px-4">
      <Link
        href="/"
        aria-label="AgentHub"
        className="hidden size-14 shrink-0 items-center justify-center rounded-full bg-solid sm:flex"
      >
        <Logo />
      </Link>
      <nav
        aria-label="主要導覽"
        className="rail flex w-full items-center justify-between rounded-[30px] px-3 py-2 sm:w-[58px] lg:w-full sm:flex-1 sm:flex-col sm:justify-start sm:gap-3 sm:px-0 sm:pb-5 sm:pt-12"
      >
        {NAV.map(({ href, label, icon: Icon, active }) => {
          const current = active(pathname);
          return (
            <div key={href} className="rail-slot lg:w-full" data-active={current}>
              <Link href={href} title={label} aria-label={label} aria-current={current ? "page" : undefined} className="rail-item lg:w-full lg:justify-start lg:gap-3 lg:px-3.5">
                <Icon size={20} strokeWidth={1.8} />
                <span className="hidden text-sm font-medium lg:inline">{label}</span>
              </Link>
            </div>
          );
        })}
        <div className="flex items-center gap-3 sm:mt-auto sm:flex-col">{footer}</div>
      </nav>
    </aside>
  );
}
