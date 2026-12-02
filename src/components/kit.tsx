"use client";

import { Progress } from "@base-ui/react/progress";
import { Tabs } from "@base-ui/react/tabs";
import { Toast } from "@base-ui/react/toast";
import type { ReactNode } from "react";
import { useT } from "@/i18n/client";

/**
 * Small building blocks on Base UI, styled with the design tokens. See /design for each one.
 */

/** Segmented control with panels. On a phone the tab row scrolls sideways instead of wrapping. */
export function Segmented({ items, defaultValue }: { items: { value: string; label: string; content: ReactNode }[]; defaultValue?: string }) {
  const t = useT();
  return (
    <Tabs.Root defaultValue={defaultValue ?? items[0]?.value}>
      <Tabs.List className="glass flex max-w-full gap-1 overflow-x-auto rounded-full p-1" aria-label={t("kit.tabs")}>
        {items.map((item) => (
          <Tabs.Tab
            key={item.value}
            value={item.value}
            className="min-h-10 pointer-coarse:min-h-11 shrink-0 cursor-pointer rounded-full px-4 py-2 text-sm font-medium text-muted outline-none transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-accent data-[active]:bg-accent data-[active]:text-on-accent"
          >
            {item.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {items.map((item) => (
        <Tabs.Panel key={item.value} value={item.value} className="mt-4 outline-none">
          {item.content}
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}

/** Progress bar with a text value, so the number never depends on colour. */
export function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <Progress.Root value={value} aria-label={label} className="space-y-1.5">
      <div className="flex items-baseline justify-between text-sm">
        <Progress.Label>{label}</Progress.Label>
        <Progress.Value className="stat text-base" />
      </div>
      <Progress.Track className="h-2 overflow-hidden rounded-full bg-mist">
        <Progress.Indicator className="h-full rounded-full bg-accent transition-[width] duration-500" />
      </Progress.Track>
    </Progress.Root>
  );
}

/** A figure with its caption, for dashboards. */
export function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card">
      <p className="text-sm text-muted">{label}</p>
      <p className="stat mt-1">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Placeholder while content loads. Announced as busy, no motion when the user asked for less. */
export function Skeleton({ className = "h-5 w-full" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-xl bg-mist ${className}`} />;
}

// --- Toasts -----------------------------------------------------------------

/** Wrap the app once; call `useToast().add({ title, description })` from any client component. */
export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <Toast.Provider>
      {children}
      <Toast.Portal>
        <Toast.Viewport className="fixed inset-x-3 bottom-24 z-50 flex flex-col gap-2 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-80">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function ToastList() {
  const t = useT();
  const { toasts } = Toast.useToastManager();
  return toasts.map((toast) => (
    <Toast.Root key={toast.id} toast={toast} className="card flex items-start gap-3 p-4 shadow-lg">
      <Toast.Content className="min-w-0 flex-1">
        <Toast.Title className="text-sm font-semibold" />
        <Toast.Description className="text-sm text-muted" />
      </Toast.Content>
      <Toast.Close className="btn btn-ghost min-h-9 px-3 py-1 text-xs pointer-coarse:min-h-11" aria-label={t("kit.closeNotice")} aria-hidden={false}>
        {t("common.close")}
      </Toast.Close>
    </Toast.Root>
  ));
}

export const useToast = Toast.useToastManager;
