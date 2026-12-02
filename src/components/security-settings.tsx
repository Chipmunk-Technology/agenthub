"use client";

import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useT } from "@/i18n/client";
import { INTL_LOCALE } from "@/i18n/config";
import type { MessageKey, Translate } from "@/i18n/messages";
import { authClient, authMessage } from "./auth-client";
import { ConfirmDialog } from "./overlay";

type Notice = { ok: boolean; text: string } | null;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card space-y-3">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Feedback({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <p role={notice.ok ? "status" : "alert"} className={`text-sm ${notice.ok ? "" : "text-danger"}`}>
      {notice.text}
    </p>
  );
}

function PasswordField({ id, label, autoComplete = "current-password" }: { id: string; label: string; autoComplete?: string }) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input id={id} name={id} type="password" className="input" autoComplete={autoComplete} required minLength={8} maxLength={128} />
    </div>
  );
}

const field = (event: FormEvent<HTMLFormElement>, name: string) => String(new FormData(event.currentTarget).get(name) ?? "");
const fail = (t: Translate, error: Parameters<typeof authMessage>[1], fallback: MessageKey): Notice => ({ ok: false, text: authMessage(t, error, fallback) });

export function SecuritySettings({ email, twoFactorEnabled }: { email: string; twoFactorEnabled: boolean }) {
  return (
    <div className="grid max-w-3xl gap-4">
      <EmailSection email={email} />
      <PasswordSection />
      <TwoFactorSection enabled={twoFactorEnabled} />
      <PasskeySection />
      <SessionSection />
    </div>
  );
}

function EmailSection({ email }: { email: string }) {
  const t = useT();
  const [notice, setNotice] = useState<Notice>(null);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.changeEmail({ newEmail: field(event, "newEmail"), callbackURL: "/settings/security" });
    setNotice(result.error ? fail(t, result.error, "security.email.failed") : { ok: true, text: t("security.email.sent") });
  }
  return (
    <Section title={t("security.email.title")}>
      <p className="text-sm text-muted">{t("security.email.current", { email })}</p>
      <form onSubmit={onSubmit} className="flex gap-2">
        <input
          name="newEmail"
          type="email"
          className="input"
          required
          autoComplete="email"
          aria-label={t("security.email.new")}
          placeholder={t("security.email.new")}
        />
        <button type="submit" className="btn btn-dark shrink-0">
          {t("common.change")}
        </button>
      </form>
      <Feedback notice={notice} />
    </Section>
  );
}

function PasswordSection() {
  const t = useT();
  const [notice, setNotice] = useState<Notice>(null);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const result = await authClient.changePassword({
      currentPassword: field(event, "current"),
      newPassword: field(event, "next"),
      revokeOtherSessions: true,
    });
    if (result.error) return setNotice(fail(t, result.error, "security.password.wrong"));
    form.reset();
    setNotice({ ok: true, text: t("security.password.updated") });
  }
  return (
    <Section title={t("security.password.title")}>
      <form onSubmit={onSubmit} className="space-y-3">
        <PasswordField id="current" label={t("security.password.current")} />
        <PasswordField id="next" label={t("security.password.new")} autoComplete="new-password" />
        <button type="submit" className="btn btn-dark">
          {t("security.password.change")}
        </button>
      </form>
      <Feedback notice={notice} />
    </Section>
  );
}

function TwoFactorSection({ enabled: initial }: { enabled: boolean }) {
  const t = useT();
  const [enabled, setEnabled] = useState(initial);
  const [setup, setSetup] = useState<{ uri: string; codes: string[] } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.twoFactor.enable({ password: field(event, "password") });
    if (result.error || result.data?.method !== "totp") return setNotice(fail(t, result.error ?? {}, "security.twoFactor.wrongPassword"));
    setNotice(null);
    setSetup({ uri: result.data.totpURI, codes: result.data.backupCodes });
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.twoFactor.verifyTotp({ code: field(event, "code").trim() });
    if (result.error) return setNotice(fail(t, result.error, "security.twoFactor.wrongCode"));
    setEnabled(true);
    setCodes(setup?.codes ?? null);
    setSetup(null);
    setNotice({ ok: true, text: t("security.twoFactor.enabled") });
  }

  async function disable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.twoFactor.disable({ password: field(event, "password") });
    if (result.error) return setNotice(fail(t, result.error, "security.twoFactor.wrongPassword"));
    setEnabled(false);
    setCodes(null);
    setNotice({ ok: true, text: t("security.twoFactor.disabled") });
  }

  async function regenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.twoFactor.generateBackupCodes({ password: field(event, "password") });
    if (result.error || !result.data) return setNotice(fail(t, result.error ?? {}, "security.twoFactor.wrongPassword"));
    setCodes(result.data.backupCodes);
    setNotice({ ok: true, text: t("security.twoFactor.regenerated") });
  }

  return (
    <Section title={t("security.twoFactor.title")}>
      <p className="text-sm text-muted">
        {t("security.twoFactor.explain")}
        {enabled ? t("security.twoFactor.stateOn") : t("security.twoFactor.stateOff")}
      </p>
      {setup ? (
        <div className="space-y-3">
          <p className="text-sm">{t("security.twoFactor.scan")}</p>
          <div className="w-fit rounded-2xl bg-white p-3">
            <QRCodeSVG value={setup.uri} size={176} title={t("security.twoFactor.qrTitle")} />
          </div>
          <p className="text-sm text-muted">
            {t("security.twoFactor.manual")}
            <code data-testid="totp-secret">{new URL(setup.uri).searchParams.get("secret")}</code>
          </p>
          <form onSubmit={confirm} className="flex gap-2">
            <input
              name="code"
              className="input"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              maxLength={6}
              aria-label={t("security.twoFactor.codeLabel")}
            />
            <button type="submit" className="btn btn-dark shrink-0">
              {t("security.twoFactor.confirm")}
            </button>
          </form>
        </div>
      ) : enabled ? (
        <div className="space-y-3">
          <form onSubmit={regenerate} className="space-y-2">
            <PasswordField id="password" label={t("security.twoFactor.regenPassword")} />
            <button type="submit" className="btn btn-ghost">
              {t("security.twoFactor.regen")}
            </button>
          </form>
          <form onSubmit={disable} className="space-y-2">
            <PasswordField id="password" label={t("security.twoFactor.disablePassword")} />
            <button type="submit" className="btn border border-danger text-danger">
              {t("security.twoFactor.disable")}
            </button>
          </form>
        </div>
      ) : (
        <form onSubmit={start} className="space-y-2">
          <PasswordField id="password" label={t("security.twoFactor.startPassword")} />
          <button type="submit" className="btn btn-dark">
            {t("security.twoFactor.enable")}
          </button>
        </form>
      )}
      {codes && (
        <div className="rounded-2xl bg-cream p-4">
          <p className="mb-2 text-sm font-medium">{t("security.twoFactor.backupTitle")}</p>
          <ul className="grid grid-cols-2 gap-1 font-mono text-sm">
            {codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        </div>
      )}
      <Feedback notice={notice} />
    </Section>
  );
}

function PasskeySection() {
  const t = useT();
  const list = authClient.useListPasskeys();
  const [notice, setNotice] = useState<Notice>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.passkey.addPasskey({ name: field(event, "name").trim() || undefined });
    setNotice(result?.error ? fail(t, result.error, "security.passkeys.addFailed") : { ok: true, text: t("security.passkeys.added") });
  }

  async function remove(id: string) {
    setDeleting(null);
    const result = await authClient.passkey.deletePasskey({ id });
    if (result.error) setNotice(fail(t, result.error, "security.passkeys.deleteFailed"));
  }

  return (
    <Section title={t("security.passkeys.title")}>
      <p className="text-sm text-muted">{t("security.passkeys.explain")}</p>
      <ul className="space-y-2">
        {(list.data ?? []).map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2 text-sm">
            <span>
              {p.name || t("security.passkeys.default")}
              <span className="ml-2 text-xs text-muted">{p.createdAt ? new Date(p.createdAt).toLocaleDateString() : ""}</span>
            </span>
            <button type="button" className="tag cursor-pointer bg-page" onClick={() => setDeleting(p.id)}>
              {t("common.delete")}
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex gap-2">
        <input
          name="name"
          className="input"
          maxLength={50}
          aria-label={t("security.passkeys.nameLabel")}
          placeholder={t("security.passkeys.namePlaceholder")}
        />
        <button type="submit" className="btn btn-dark shrink-0">
          {t("common.add")}
        </button>
      </form>
      <Feedback notice={notice} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        message={t("security.passkeys.confirmDelete")}
        onConfirm={() => deleting && void remove(deleting)}
      />
    </Section>
  );
}

function SessionSection() {
  const t = useT();
  const locale = useLocale();
  const current = authClient.useSession().data?.session.token;
  const [sessions, setSessions] = useState<
    { id: string; token: string; ipAddress?: string | null; userAgent?: string | null; createdAt: Date; expiresAt: Date }[] | null
  >(null);
  const [notice, setNotice] = useState<Notice>(null);

  const load = useCallback(async () => {
    const result = await authClient.listSessions();
    setSessions(result.data ?? []);
  }, []);
  useEffect(() => {
    // Initial load of server data; the setState happens after the awaited fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function revoke(token: string) {
    const result = await authClient.revokeSession({ token });
    if (result.error) setNotice(fail(t, result.error, "security.sessions.signOutFailed"));
    await load();
  }

  async function revokeOthers() {
    const result = await authClient.revokeOtherSessions();
    setNotice(result.error ? fail(t, result.error, "security.sessions.signOutOthersFailed") : { ok: true, text: t("security.sessions.signedOutOthers") });
    await load();
  }

  return (
    <Section title={t("security.sessions.title")}>
      <ul className="space-y-2">
        {(sessions ?? []).map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2 text-sm">
            <span className="min-w-0">
              <span className="block truncate">{s.userAgent || t("security.sessions.unknownDevice")}</span>
              <span className="text-xs text-muted">
                {s.ipAddress || t("security.sessions.unknownAddress")} ·{" "}
                {t("security.sessions.signedInAt", { when: new Date(s.createdAt).toLocaleString(INTL_LOCALE[locale]) })}
              </span>
            </span>
            {s.token === current ? (
              <span className="tag bg-sky shrink-0">{t("security.sessions.thisDevice")}</span>
            ) : (
              <button type="button" className="tag shrink-0 cursor-pointer bg-page" onClick={() => revoke(s.token)}>
                {t("security.sessions.signOut")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-ghost" onClick={revokeOthers}>
        {t("security.sessions.signOutOthers")}
      </button>
      <Feedback notice={notice} />
    </Section>
  );
}
