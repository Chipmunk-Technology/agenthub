"use client";

import { createAuthClient } from "better-auth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { setTimezone } from "@/app/actions";

// Sign-in and sign-up go through Better Auth's HTTP endpoints, which are rate limited per IP in production.
const authClient = createAuthClient();

function message(error: { status?: number; message?: string }, register: boolean): string {
  if (error.status === 429) return "嘗試次數過多，請稍後再試";
  if (error.status === 403) return "請先驗證電郵地址。驗證連結已寄到你的郵箱。";
  if (!register) return "電郵或密碼不正確";
  if (/exist|already/i.test(error.message ?? "")) return "這個電郵已經註冊";
  return "註冊失敗，請檢查輸入後再試";
}

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const register = mode === "register";
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const router = useRouter();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    setError(null);
    setPending(true);
    const result = register
      ? await authClient.signUp.email({ name: String(form.get("name")).trim(), email, password })
      : await authClient.signIn.email({ email, password });
    if (result.error) {
      setError(message(result.error, register));
      setPending(false);
      return;
    }
    if (register && !result.data?.token) {
      // No session yet: the server requires the email address to be verified first.
      setNotice("帳戶已建立。請到郵箱開啟驗證連結，然後登入。");
      setPending(false);
      return;
    }
    if (register) {
      // The browser's timezone becomes the default for working hours and dates.
      const zone = new FormData();
      zone.set("timezone", Intl.DateTimeFormat().resolvedOptions().timeZone);
      await setTimezone({}, zone).catch(() => {});
    }
    router.push("/");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {register && (
        <div>
          <label className="label" htmlFor="name">
            顯示名稱
          </label>
          <input id="name" name="name" className="input" autoComplete="name" required maxLength={50} />
        </div>
      )}
      <div>
        <label className="label" htmlFor="email">
          電郵
        </label>
        <input id="email" name="email" type="email" className="input" autoComplete="email" required />
      </div>
      <div>
        <label className="label" htmlFor="password">
          密碼{register ? "（最少 8 個字元）" : ""}
        </label>
        <input
          id="password"
          name="password"
          type="password"
          className="input"
          autoComplete={register ? "new-password" : "current-password"}
          required
          minLength={8}
          maxLength={128}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-2xl bg-cream px-4 py-3 text-sm">
          {notice}
        </p>
      )}
      <button type="submit" className="btn btn-dark w-full" disabled={pending}>
        {register ? "建立帳戶" : "登入"}
      </button>
      <p className="text-center text-sm text-muted">
        {register ? "已經有帳戶？" : "還沒有帳戶？"}
        <Link href={register ? "/login" : "/register"} className="ml-1 font-medium text-ink underline">
          {register ? "登入" : "註冊"}
        </Link>
      </p>
    </form>
  );
}
