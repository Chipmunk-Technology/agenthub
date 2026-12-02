"use client";

import { useSyncExternalStore } from "react";
import { useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n/messages";
import { LanguageSwitcher } from "./language-switcher";

/**
 * Appearance preferences. Saved in this browser (localStorage) and applied at once; the same values are
 * applied before first paint by the script in src/app/layout.tsx. "auto" follows the operating system.
 */

const KEY = "agenthub-prefs";
type Prefs = { transparency: string; contrast: string; glass: string };

const FIELDS: { key: keyof Prefs; options: string[] }[] = [
  { key: "transparency", options: ["auto", "normal", "reduced"] },
  { key: "contrast", options: ["auto", "normal", "more"] },
  { key: "glass", options: ["auto", "full", "lite", "solid"] },
];
const DEFAULTS: Prefs = { transparency: "auto", contrast: "auto", glass: "auto" };

// localStorage as an external store: the server renders the defaults, the browser then shows what is saved, without a hydration mismatch.
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const snapshot = () => localStorage.getItem(KEY) ?? "{}";

/** The value the page uses for "auto", the same rule as the pre-paint script. */
function resolve(key: keyof Prefs, value: string): string {
  if (value !== "auto") return value;
  const m = (q: string) => window.matchMedia(q).matches;
  if (key === "transparency") return m("(prefers-reduced-transparency: reduce)") ? "reduced" : "normal";
  if (key === "contrast") return m("(prefers-contrast: more)") ? "more" : "normal";
  return m("(pointer: coarse)") && m("(max-width: 839px)") ? "lite" : "full";
}

/** Writes the choice to <html> and tells subscribers. Outside the component: it changes the document, not React state. */
function apply(key: keyof Prefs, value: string) {
  document.documentElement.dataset[key] = resolve(key, value);
  listeners.forEach((fn) => fn());
}

export function AppearanceSettings() {
  const t = useT();
  const raw = useSyncExternalStore(subscribe, snapshot, () => "{}");
  const prefs: Prefs = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Prefs>) };

  function change(key: keyof Prefs, value: string) {
    localStorage.setItem(KEY, JSON.stringify({ ...prefs, [key]: value }));
    apply(key, value);
  }

  return (
    <div className="card max-w-xl space-y-4">
      <h2 className="font-semibold">{t("appearance.title")}</h2>
      <LanguageSwitcher />
      {FIELDS.map((f) => (
        <div key={f.key}>
          <label className="label" htmlFor={`pref-${f.key}`}>
            {t(`appearance.${f.key}.label` as MessageKey)}
          </label>
          <select id={`pref-${f.key}`} className="input" value={prefs[f.key]} onChange={(e) => change(f.key, e.target.value)}>
            {f.options.map((value) => (
              <option key={value} value={value}>
                {t(`appearance.${f.key}.${value}` as MessageKey)}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-muted">{t(`appearance.${f.key}.hint` as MessageKey)}</p>
        </div>
      ))}
    </div>
  );
}
