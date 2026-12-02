"use client";

import { createContext, use, useMemo, type ReactNode } from "react";
import type { Locale } from "./config";
import { createT, type Messages } from "./translate";

type Zh = typeof import("./messages/zh-Hant.json");
type T = ReturnType<typeof createT<Zh>>;
const Context = createContext<{ locale: Locale; t: T } | null>(null);

/** Gives client components the language and its messages. Rendered once, by the root layout. */
export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  const value = useMemo(() => ({ locale, t: createT<Zh>(messages, locale) }), [locale, messages]);
  return <Context value={value}>{children}</Context>;
}

function useI18n() {
  const value = use(Context);
  if (!value) throw new Error("I18nProvider is missing: client components must be rendered under the root layout");
  return value;
}

export const useLocale = () => useI18n().locale;
export const useT = () => useI18n().t;
