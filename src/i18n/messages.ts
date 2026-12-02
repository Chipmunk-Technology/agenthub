import en from "./messages/en.json";
import zhHant from "./messages/zh-Hant.json";
import type { Locale } from "./config";
import type { Keys, Messages, Vars } from "./translate";

/** zh-Hant is the source of truth: its keys define MessageKey, and tests/i18n.test.ts requires every other language to match it exactly. */
export type MessageKey = Keys<typeof zhHant>;

const all: Record<Locale, Messages> = { "zh-Hant": zhHant, en };
export const messagesFor = (locale: Locale): Messages => all[locale];

/** The shape of the `t` function both server and client code receive. */
export type Translate = (key: MessageKey, vars?: Vars) => string;
