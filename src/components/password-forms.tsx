"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { authClient, authMessage } from "./auth-client";

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const email = String(new FormData(event.currentTarget).get("email"));
    const result = await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
    setPending(false);
    // The same answer whether or not the address has an account, so this form cannot be used to look addresses up.
    if (result.error) setError(authMessage(result.error, "暫時無法寄出，請稍後再試"));
    else setSent(true);
  }

  if (sent) {
    return (
      <p role="status" className="rounded-2xl bg-cream px-4 py-3 text-sm">
        如果這個電郵有帳戶，重設密碼的連結已寄出，一小時內有效。請檢查郵箱（也看看垃圾郵件）。
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label className="label" htmlFor="email">
          電郵
        </label>
        <input id="email" name="email" type="email" className="input" autoComplete="email" required />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-dark w-full" disabled={pending}>
        寄出重設連結
      </button>
      <p className="text-center text-sm">
        <Link href="/login" className="text-muted underline">
          回到登入
        </Link>
      </p>
    </form>
  );
}

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get("token");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!token || params.get("error")) {
    return (
      <div className="space-y-4">
        <p role="alert" className="text-sm text-danger">
          這個重設連結無效或已過期。
        </p>
        <Link href="/forgot-password" className="btn btn-dark w-full">
          重新寄出
        </Link>
      </div>
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    if (password !== String(form.get("confirm"))) {
      setError("兩次輸入的密碼不一樣");
      return;
    }
    setError(null);
    setPending(true);
    const result = await authClient.resetPassword({ newPassword: password, token: token! });
    if (result.error) {
      setError(authMessage(result.error, "重設失敗，連結可能已過期"));
      setPending(false);
      return;
    }
    router.push("/login?reset=1");
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label className="label" htmlFor="password">
          新密碼（最少 8 個字元）
        </label>
        <input id="password" name="password" type="password" className="input" autoComplete="new-password" required minLength={8} maxLength={128} />
      </div>
      <div>
        <label className="label" htmlFor="confirm">
          再輸入一次
        </label>
        <input id="confirm" name="confirm" type="password" className="input" autoComplete="new-password" required minLength={8} maxLength={128} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-dark w-full" disabled={pending}>
        設定新密碼
      </button>
    </form>
  );
}
