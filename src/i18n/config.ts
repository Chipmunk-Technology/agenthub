/**
 * Languages. The default (Traditional Chinese) has no URL prefix: /chat. Others are prefixed: /en/chat.
 * src/proxy.ts does the routing; this file is plain data and string functions so both the proxy and components can use it.
 */

export const locales = ["zh-Hant", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "zh-Hant";
export const LOCALE_COOKIE = "NEXT_LOCALE";
/** How each language names itself, so a speaker can find it whatever language the page is in. */
export const LOCALE_NAME: Record<Locale, string> = { "zh-Hant": "繁體中文", en: "English" };

/** The locale tag Intl formats dates and numbers with (Hong Kong conventions for Chinese: the product started there). */
export const INTL_LOCALE: Record<Locale, string> = { "zh-Hant": "zh-HK", en: "en-GB" };

export const hasLocale = (value: string | undefined | null): value is Locale => locales.some((l) => l === value);

/** The path as the visitor sees it: no prefix for the default language. Keeps any ?query and #hash. */
export function localizePath(path: string, locale: Locale): string {
  if (locale === defaultLocale || !path.startsWith("/") || path.startsWith("//")) return path;
  const [, pathname, rest = ""] = path.match(/^([^?#]*)(.*)$/) ?? [];
  return `/${locale}${pathname === "/" ? "" : pathname}${rest}`;
}

/** Splits a pathname into its language prefix (if any) and the rest. */
export function stripLocale(pathname: string): { locale: Locale | null; path: string } {
  const [, first, ...rest] = pathname.split("/");
  if (!hasLocale(first)) return { locale: null, path: pathname };
  return { locale: first, path: `/${rest.join("/")}` };
}

/** Picks a language from an Accept-Language header. Any Chinese becomes Traditional (Simplified is not offered); anything unknown, the default. */
export function negotiate(header: string | null | undefined): Locale {
  const ranked = (header ?? "")
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().split(";");
      const q = Number(params.find((p) => p.trim().startsWith("q="))?.split("=")[1] ?? 1);
      return { tag: tag.toLowerCase(), q: Number.isFinite(q) ? q : 0 };
    })
    .filter((x) => x.tag && x.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of ranked) {
    if (tag === "zh" || tag.startsWith("zh-")) return "zh-Hant";
    if (tag === "en" || tag.startsWith("en-")) return "en";
  }
  return defaultLocale;
}
