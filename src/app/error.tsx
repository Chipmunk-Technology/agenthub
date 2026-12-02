"use client";

import Link from "next/link";

/** Shown when a page fails unexpectedly. The error itself goes to the error tracker (src/instrumentation.ts), not to the user. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-5">
      <div className="card max-w-sm text-center" role="alert">
        <h1 className="h1">出了點問題</h1>
        <p className="sub">這個頁面暫時無法顯示。我們已經記錄了這個問題。</p>
        {error.digest && <p className="mt-2 text-xs text-muted">錯誤代碼：{error.digest}</p>}
        <div className="mt-5 flex justify-center gap-2">
          <button className="btn btn-dark" onClick={reset}>
            重試
          </button>
          <Link href="/" className="btn btn-ghost">
            回到總覽
          </Link>
        </div>
      </div>
    </main>
  );
}
