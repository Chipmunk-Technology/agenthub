"use client";

import { useRouter as useNextRouter } from "next/navigation";
import { useT, useLocale } from "@/i18n/client";
import { hasLocale, LOCALE_COOKIE, LOCALE_NAME, localizePath, locales, stripLocale } from "@/i18n/config";

/** Remembers the choice (the proxy reads it for plain links and redirects) and opens the same page in that language. */
function switchTo(locale: string, go: (path: string) => void) {
  if (!hasLocale(locale)) return;
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
  const { path } = stripLocale(window.location.pathname);
  go(localizePath(`${path}${window.location.search}${window.location.hash}`, locale));
}

export function LanguageSwitcher() {
  const t = useT();
  const locale = useLocale();
  const router = useNextRouter();
  return (
    <div>
      <label className="label" htmlFor="pref-language">
        {t("appearance.language.label")}
      </label>
      <select id="pref-language" className="input" value={locale} onChange={(e) => switchTo(e.target.value, (path) => router.push(path))}>
        {locales.map((l) => (
          <option key={l} value={l} lang={l}>
            {LOCALE_NAME[l]}
          </option>
        ))}
      </select>
      <p className="mt-1 text-xs text-muted">{t("appearance.language.hint")}</p>
    </div>
  );
}
