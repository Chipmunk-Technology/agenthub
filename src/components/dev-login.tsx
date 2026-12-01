"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { startTransition, useEffect } from "react";
import { devLogin } from "@/app/actions";

/**
 * Developer mode on the login page: signs in automatically, unless the URL has ?manual
 * (after signing out, or to log in as another account), where it offers a one-click button instead.
 * Only rendered when the server has developer mode enabled.
 */
export function DevLogin() {
  const manual = useSearchParams().has("manual");

  useEffect(() => {
    if (!manual) startTransition(() => devLogin());
  }, [manual]);

  return (
    <div className="mb-5 rounded-2xl bg-cream px-4 py-3 text-sm">
      <p className="font-medium">開發者模式</p>
      {manual ? (
        <form action={devLogin} className="mt-2">
          <button type="submit" className="btn btn-dark w-full py-2">
            以開發者帳戶登入
          </button>
        </form>
      ) : (
        <p className="mt-1 text-ink/70">
          正在以開發者帳戶自動登入…
          <Link href="/login?manual" className="ml-1 underline">
            改用其他帳戶
          </Link>
        </p>
      )}
    </div>
  );
}
