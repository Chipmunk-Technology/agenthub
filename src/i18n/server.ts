import { cookies, headers } from "next/headers";
import { locale as rootLocale } from "next/root-params";
import { defaultLocale, hasLocale, LOCALE_COOKIE, type Locale } from "./config";
import { messagesFor, type MessageKey } from "./messages";
import { createT, type Vars } from "./translate";

/**
 * Server side. In a page or layout the language is the [locale] route segment (a root parameter, so cached pages stay per language).
 * Server Actions and route handlers cannot read root parameters: there, the proxy tells us the language in a request header.
 */

export async function getLocale(): Promise<Locale> {
  const value = await rootLocale();
  return hasLocale(value) ? value : defaultLocale;
}

export async function getT() {
  const locale = await getLocale();
  return Object.assign(createT<typeof import("./messages/zh-Hant.json")>(messagesFor(locale), locale), { locale });
}

/** For Server Actions and anything outside a page render: the language of the request that is being served. */
export async function getRequestLocale(): Promise<Locale> {
  const fromProxy = (await headers()).get("x-locale");
  if (hasLocale(fromProxy)) return fromProxy;
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  return hasLocale(fromCookie) ? fromCookie : defaultLocale;
}

export async function getRequestT() {
  const locale = await getRequestLocale();
  return createT<typeof import("./messages/zh-Hant.json")>(messagesFor(locale), locale);
}

export type { MessageKey, Vars };
