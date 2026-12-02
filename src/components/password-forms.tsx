"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useT } from "@/i18n/client";
import { Link, useRouter } from "@/i18n/navigation";
import { authClient, authMessage } from "./auth-client";

export function ForgotPasswordForm() {
  const t = useT();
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
    if (result.error) setError(authMessage(t, result.error, "password.sendFailed"));
    else setSent(true);
  }

  if (sent) {
    return (
      <p role="status" className="rounded-2xl bg-cream px-4 py-3 text-sm">
        {t("password.sent")}
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label className="label" htmlFor="email">
          {t("auth.email")}
        </label>
        <input id="email" name="email" type="email" className="input" autoComplete="email" required />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-dark w-full" disabled={pending}>
        {t("password.send")}
      </button>
      <p className="text-center text-sm">
        <Link href="/login" className="text-muted underline">
          {t("password.backToLogin")}
        </Link>
      </p>
    </form>
  );
}

export function ResetPasswordForm() {
  const t = useT();
  const params = useSearchParams();
  const token = params.get("token");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!token || params.get("error")) {
    return (
      <div className="space-y-4">
        <p role="alert" className="text-sm text-danger">
          {t("password.invalidLink")}
        </p>
        <Link href="/forgot-password" className="btn btn-dark w-full">
          {t("password.resend")}
        </Link>
      </div>
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    if (password !== String(form.get("confirm"))) {
      setError(t("password.mismatch"));
      return;
    }
    setError(null);
    setPending(true);
    const result = await authClient.resetPassword({ newPassword: password, token: token! });
    if (result.error) {
      setError(authMessage(t, result.error, "password.resetFailed"));
      setPending(false);
      return;
    }
    router.push("/login?reset=1");
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label className="label" htmlFor="password">
          {t("password.new")}
        </label>
        <input id="password" name="password" type="password" className="input" autoComplete="new-password" required minLength={8} maxLength={128} />
      </div>
      <div>
        <label className="label" htmlFor="confirm">
          {t("password.again")}
        </label>
        <input id="confirm" name="confirm" type="password" className="input" autoComplete="new-password" required minLength={8} maxLength={128} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-dark w-full" disabled={pending}>
        {t("password.set")}
      </button>
    </form>
  );
}
