"use client";

import { useSyncExternalStore } from "react";

/**
 * Appearance preferences. Saved in this browser (localStorage) and applied at once; the same values are
 * applied before first paint by the script in src/app/layout.tsx. "auto" follows the operating system.
 */

const KEY = "agenthub-prefs";
type Prefs = { transparency: string; contrast: string; glass: string };

const FIELDS: { key: keyof Prefs; label: string; hint: string; options: [string, string][] }[] = [
  {
    key: "transparency",
    label: "透明度",
    hint: "降低透明度會把半透明的面板變成實心，文字更清楚。",
    options: [["auto", "跟隨系統"], ["normal", "標準"], ["reduced", "降低透明度"]],
  },
  {
    key: "contrast",
    label: "對比",
    hint: "提高對比會加深邊框、加亮次要文字。",
    options: [["auto", "跟隨系統"], ["normal", "標準"], ["more", "提高對比"]],
  },
  {
    key: "glass",
    label: "玻璃效果",
    hint: "手機預設用較輕的效果以省電。完整效果最漂亮，實心最省資源。",
    options: [["auto", "自動"], ["full", "完整"], ["lite", "精簡"], ["solid", "實心"]],
  },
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
  const raw = useSyncExternalStore(subscribe, snapshot, () => "{}");
  const prefs: Prefs = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Prefs>) };

  function change(key: keyof Prefs, value: string) {
    localStorage.setItem(KEY, JSON.stringify({ ...prefs, [key]: value }));
    apply(key, value);
  }

  return (
    <div className="card max-w-xl space-y-4">
      <h2 className="font-semibold">外觀</h2>
      {FIELDS.map((f) => (
        <div key={f.key}>
          <label className="label" htmlFor={`pref-${f.key}`}>
            {f.label}
          </label>
          <select id={`pref-${f.key}`} className="input" value={prefs[f.key]} onChange={(e) => change(f.key, e.target.value)}>
            {f.options.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-muted">{f.hint}</p>
        </div>
      ))}
    </div>
  );
}
