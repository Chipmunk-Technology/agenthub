import type { Locale } from "./config";

/**
 * Translation lookup: nested JSON of strings, "{name}" placeholders, and { one, other } for plurals.
 * shortcut: no ICU message syntax (select, nested plurals, rich text). If a message ever needs that, move to next-intl.
 */

export type Plural = { one: string; other: string };
export type Messages = { [key: string]: string | Plural | Messages };

/** All dotted keys of a messages object whose value is text (a string or a plural). */
export type Keys<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string | Plural ? `${P}${K}` : T[K] extends Messages ? Keys<T[K], `${P}${K}.`> : never;
}[keyof T & string];

export type Vars = Record<string, string | number>;

const isPlural = (v: unknown): v is Plural => typeof v === "object" && v !== null && "other" in v && typeof (v as Plural).other === "string";

export function lookup(messages: Messages, key: string): string | Plural | undefined {
  let node: string | Plural | Messages | undefined = messages;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null || isPlural(node)) return undefined;
    node = (node as Messages)[part];
  }
  return typeof node === "string" || isPlural(node) ? node : undefined;
}

export function format(template: string, vars?: Vars): string {
  return vars ? template.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole)) : template;
}

export function createT<M extends Messages>(messages: Messages, locale: Locale) {
  const rules = new Intl.PluralRules(locale);
  return function t(key: Keys<M>, vars?: Vars): string {
    const found = lookup(messages, key);
    if (found === undefined) return key; // a missing key shows itself, and tests/i18n.test.ts fails the build before it ships
    const template = typeof found === "string" ? found : rules.select(Number(vars?.count ?? 0)) === "one" ? found.one : found.other;
    return format(template, vars);
  };
}
