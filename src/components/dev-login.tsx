"use client";

import { Link } from "@/i18n/navigation";
import { useSearchParams } from "next/navigation";
import { startTransition, useEffect } from "react";
import { devLogin } from "@/app/actions";
import { useT } from "@/i18n/client";

/**
 * Developer mode on the login page: signs in automatically, unless the URL has ?manual
 * (after signing out, or to log in as another account), where it offers a one-click button instead.
 * Only rendered when the server has developer mode enabled.
 */
export function DevLogin() {
  const t = useT();
  const manual = useSearchParams().has("manual");

  useEffect(() => {
    if (!manual) startTransition(() => devLogin());
  }, [manual]);

  return (
    <div className="mb-5 rounded-2xl bg-cream px-4 py-3 text-sm">
      <p className="font-medium">{t("devLogin.title")}</p>
      {manual ? (
        <form action={devLogin} className="mt-2">
          <button type="submit" className="btn btn-dark w-full py-2">
            {t("devLogin.loginButton")}
          </button>
        </form>
      ) : (
        <p className="mt-1 text-fg/70">
          {t("devLogin.auto")}
          <Link href="/login?manual" className="ml-1 underline">
            {t("devLogin.other")}
          </Link>
        </p>
      )}
    </div>
  );
}
