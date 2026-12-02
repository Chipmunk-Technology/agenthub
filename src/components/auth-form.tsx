"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { setTimezone } from "@/app/actions";
import { authClient, authMessage, SOCIAL_LABEL, type SocialProvider } from "./auth-client";

function message(error: { status?: number; message?: string; code?: string }, register: boolean): string {
  if (error.status === 403) return "請先驗證電郵地址。驗證連結已寄到你的郵箱。";
  if (register && /exist|already/i.test(error.message ?? "")) return "這個電郵已經註冊";
  return authMessage(error, register ? "註冊失敗，請檢查輸入後再試" : "電郵或密碼不正確");
}

export function AuthForm({
  mode,
  providers = [],
  canReset = false,
}: {
  mode: "login" | "register";
  /** Social providers the server has credentials for. */
  providers?: SocialProvider[];
  /** Outgoing mail is configured, so a forgotten password can be reset. */
  canReset?: boolean;
}) {
  const register = mode === "register";
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Set after the password step when the account has two-step verification on.
  const [second, setSecond] = useState(false);
  const router = useRouter();
  const justReset = useSearchParams().has("reset");

  function done() {
    router.push("/");
    router.refresh();
  }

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
    if (!register && result.data && "twoFactorRedirect" in result.data && result.data.twoFactorRedirect) {
      setSecond(true);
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
    done();
  }

  async function onSecond(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const code = String(form.get("code")).trim();
    const backup = form.get("backup") === "on";
    setError(null);
    setPending(true);
    const result = backup
      ? await authClient.twoFactor.verifyBackupCode({ code })
      : await authClient.twoFactor.verifyTotp({ code, trustDevice: form.get("trust") === "on" });
    if (result.error) {
      setError(authMessage(result.error, "驗證碼不正確"));
      setPending(false);
      return;
    }
    done();
  }

  async function withPasskey() {
    setError(null);
    setPending(true);
    const result = await authClient.signIn.passkey();
    if (result?.error) {
      setError(authMessage(result.error, "通行密鑰登入失敗"));
      setPending(false);
      return;
    }
    done();
  }

  async function withProvider(provider: SocialProvider) {
    setError(null);
    await authClient.signIn.social({ provider, callbackURL: "/" });
  }

  if (second) {
    return (
      <form onSubmit={onSecond} className="space-y-4">
        <p className="text-sm text-muted">請輸入驗證器 App 顯示的 6 位數字，或使用一組備用碼。</p>
        <div>
          <label className="label" htmlFor="code">
            驗證碼
          </label>
          <input
            id="code"
            name="code"
            className="input"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            maxLength={20}
            autoFocus
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="backup" /> 這是備用碼
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="trust" /> 信任這部裝置 30 天
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-dark w-full" disabled={pending}>
          驗證
        </button>
      </form>
    );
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
        <input id="email" name="email" type="email" className="input" autoComplete="username webauthn" required />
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
        {!register && canReset && (
          <Link href="/forgot-password" className="mt-1 block text-right text-sm text-muted underline">
            忘記密碼？
          </Link>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {(notice ?? (justReset ? "密碼已更新，請用新密碼登入。" : null)) && (
        <p role="status" className="rounded-2xl bg-cream px-4 py-3 text-sm">
          {notice ?? "密碼已更新，請用新密碼登入。"}
        </p>
      )}
      <button type="submit" className="btn btn-dark w-full" disabled={pending}>
        {register ? "建立帳戶" : "登入"}
      </button>
      {(providers.length > 0 || !register) && (
        <div className="space-y-2">
          <p className="text-center text-xs text-muted">或</p>
          {!register && (
            <button type="button" className="btn btn-ghost w-full" disabled={pending} onClick={withPasskey}>
              使用通行密鑰登入
            </button>
          )}
          {providers.map((provider) => (
            <button key={provider} type="button" className="btn btn-ghost w-full" onClick={() => withProvider(provider)}>
              使用 {SOCIAL_LABEL[provider]} {register ? "註冊" : "登入"}
            </button>
          ))}
        </div>
      )}
      <p className="text-center text-sm text-muted">
        {register ? "已經有帳戶？" : "還沒有帳戶？"}
        <Link href={register ? "/login" : "/register"} className="ml-1 font-medium text-ink underline">
          {register ? "登入" : "註冊"}
        </Link>
      </p>
    </form>
  );
}
