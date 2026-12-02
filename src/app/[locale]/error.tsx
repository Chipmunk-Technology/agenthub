"use client";

import { useT } from "@/i18n/client";
import { Link } from "@/i18n/navigation";

/** Shown when a page fails unexpectedly. The error itself goes to the error tracker (src/instrumentation.ts), not to the user. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT();
  return (
    <main className="flex min-h-dvh items-center justify-center px-5">
      <div className="card max-w-sm text-center" role="alert">
        <h1 className="h1">{t("status.errorTitle")}</h1>
        <p className="sub">{t("status.errorBody")}</p>
        {error.digest && <p className="mt-2 text-xs text-muted">{t("status.errorCode", { code: error.digest })}</p>}
        <div className="mt-5 flex justify-center gap-2">
          <button className="btn btn-dark" onClick={reset}>
            {t("common.retry")}
          </button>
          <Link href="/" className="btn btn-ghost">
            {t("common.backHome")}
          </Link>
        </div>
      </div>
    </main>
  );
}