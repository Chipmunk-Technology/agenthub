"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { setTimezone } from "@/app/actions";
import { useT } from "@/i18n/client";
import type { MessageKey, Translate } from "@/i18n/messages";
import { Link, useRouter } from "@/i18n/navigation";
import { authClient, authMessage, SOCIAL_LABEL, type SocialProvider } from "./auth-client";

function message(t: Translate, error: { status?: number; message?: string; code?: string }, register: boolean): string {
  if (error.status === 403) return t("authErrors.verifyEmail");
  if (register && /exist|already/i.test(error.message ?? "")) return t("authErrors.emailTaken");
  return authMessage(t, error, register ? "authErrors.registerFailed" : "authErrors.loginFailed");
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
  const t = useT();
  const register = mode === "register";
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<MessageKey | null>(null);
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
      setError(message(t, result.error, register));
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
      setNotice("auth.accountCreated");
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
      setError(authMessage(t, result.error, "authErrors.badCode"));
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
      setError(authMessage(t, result.error, "authErrors.passkeyFailed"));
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
        <p className="text-sm text-muted">{t("auth.secondStep")}</p>
        <div>
          <label className="label" htmlFor="code">
            {t("auth.code")}
          </label>
          <input id="code" name="code" className="input" inputMode="numeric" autoComplete="one-time-code" required maxLength={20} autoFocus />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="backup" /> {t("auth.isBackup")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="trust" /> {t("auth.trustDevice")}
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-dark w-full" disabled={pending}>
          {t("auth.verify")}
        </button>
      </form>
    );
  }

  const shownNotice = notice ?? (justReset ? "auth.passwordUpdated" : null);
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {register && (
        <div>
          <label className="label" htmlFor="name">
            {t("auth.name")}
          </label>
          <input id="name" name="name" className="input" autoComplete="name" required maxLength={50} />
        </div>
      )}
      <div>
        <label className="label" htmlFor="email">
          {t("auth.email")}
        </label>
        <input id="email" name="email" type="email" className="input" autoComplete="username webauthn" required />
      </div>
      <div>
        <label className="label" htmlFor="password">
          {register ? t("auth.passwordNew") : t("auth.password")}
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
            {t("auth.forgot")}
          </Link>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {shownNotice && (
        <p role="status" className="rounded-2xl bg-cream px-4 py-3 text-sm">
          {t(shownNotice)}
        </p>
      )}
      <button type="submit" className="btn btn-dark w-full" disabled={pending}>
        {register ? t("auth.register") : t("auth.login")}
      </button>
      {(providers.length > 0 || !register) && (
        <div className="space-y-2">
          <p className="text-center text-xs text-muted">{t("common.or")}</p>
          {!register && (
            <button type="button" className="btn btn-ghost w-full" disabled={pending} onClick={withPasskey}>
              {t("auth.passkey")}
            </button>
          )}
          {providers.map((provider) => (
            <button key={provider} type="button" className="btn btn-ghost w-full" onClick={() => withProvider(provider)}>
              {t(register ? "auth.withProviderRegister" : "auth.withProviderLogin", { provider: SOCIAL_LABEL[provider] })}
            </button>
          ))}
        </div>
      )}
      <p className="text-center text-sm text-muted">
        {register ? t("auth.haveAccount") : t("auth.noAccount")}
        <Link href={register ? "/login" : "/register"} className="ml-1 font-medium text-fg underline">
          {register ? t("auth.toLogin") : t("auth.toRegister")}
        </Link>
      </p>
    </form>
  );
}
