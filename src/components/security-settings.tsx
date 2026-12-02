"use client";

import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { authClient, authMessage } from "./auth-client";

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
  const [notice, setNotice] = useState<Notice>(null);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.changeEmail({ newEmail: field(event, "newEmail"), callbackURL: "/settings/security" });
    setNotice(
      result.error
        ? { ok: false, text: authMessage(result.error, "無法更改電郵，請檢查地址") }
        : { ok: true, text: "確認連結已寄到你目前的電郵。開啟後，新地址會再收到一封驗證電郵。" },
    );
  }
  return (
    <Section title="電郵">
      <p className="text-sm text-muted">目前：{email}</p>
      <form onSubmit={onSubmit} className="flex gap-2">
        <input name="newEmail" type="email" className="input" required autoComplete="email" aria-label="新電郵地址" placeholder="新電郵地址" />
        <button type="submit" className="btn btn-dark shrink-0">
          更改
        </button>
      </form>
      <Feedback notice={notice} />
    </Section>
  );
}

function PasswordSection() {
  const [notice, setNotice] = useState<Notice>(null);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const result = await authClient.changePassword({
      currentPassword: field(event, "current"),
      newPassword: field(event, "next"),
      revokeOtherSessions: true,
    });
    if (result.error) return setNotice({ ok: false, text: authMessage(result.error, "目前的密碼不正確") });
    form.reset();
    setNotice({ ok: true, text: "密碼已更新，其他裝置已登出。" });
  }
  return (
    <Section title="密碼">
      <form onSubmit={onSubmit} className="space-y-3">
        <PasswordField id="current" label="目前的密碼" />
        <PasswordField id="next" label="新密碼（最少 8 個字元）" autoComplete="new-password" />
        <button type="submit" className="btn btn-dark">
          更改密碼
        </button>
      </form>
      <Feedback notice={notice} />
    </Section>
  );
}

function TwoFactorSection({ enabled: initial }: { enabled: boolean }) {
  const [enabled, setEnabled] = useState(initial);
  const [setup, setSetup] = useState<{ uri: string; codes: string[] } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.twoFactor.enable({ password: field(event, "password") });
    if (result.error || result.data?.method !== "totp") return setNotice({ ok: false, text: authMessage(result.error ?? {}, "密碼不正確") });
    setNotice(null);
    setSetup({ uri: result.data.totpURI, codes: result.data.backupCodes });
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.twoFactor.verifyTotp({ code: field(event, "code").trim() });
    if (result.error) return setNotice({ ok: false, text: authMessage(result.error, "驗證碼不正確") });
    setEnabled(true);
    setCodes(setup?.codes ?? null);
    setSetup(null);
    setNotice({ ok: true, text: "兩步驟驗證已啟用。請妥善保存下面的備用碼，每組只能用一次。" });
  }

  async function disable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.twoFactor.disable({ password: field(event, "password") });
    if (result.error) return setNotice({ ok: false, text: authMessage(result.error, "密碼不正確") });
    setEnabled(false);
    setCodes(null);
    setNotice({ ok: true, text: "兩步驟驗證已關閉。" });
  }

  async function regenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.twoFactor.generateBackupCodes({ password: field(event, "password") });
    if (result.error || !result.data) return setNotice({ ok: false, text: authMessage(result.error ?? {}, "密碼不正確") });
    setCodes(result.data.backupCodes);
    setNotice({ ok: true, text: "已產生新的備用碼，舊的備用碼已失效。" });
  }

  return (
    <Section title="兩步驟驗證">
      <p className="text-sm text-muted">
        登入時除了密碼，還要輸入驗證器 App（例如 Google Authenticator、1Password、Authy）的 6 位數字。{enabled ? "目前：已啟用。" : "目前：未啟用。"}
      </p>
      {setup ? (
        <div className="space-y-3">
          <p className="text-sm">用驗證器 App 掃描這個 QR 碼，再輸入 App 顯示的 6 位數字完成設定。</p>
          <div className="w-fit rounded-2xl bg-surface p-3">
            <QRCodeSVG value={setup.uri} size={176} title="兩步驟驗證 QR 碼" />
          </div>
          <p className="text-sm text-muted">
            無法掃描時，手動輸入密鑰：<code data-testid="totp-secret">{new URL(setup.uri).searchParams.get("secret")}</code>
          </p>
          <form onSubmit={confirm} className="flex gap-2">
            <input name="code" className="input" inputMode="numeric" autoComplete="one-time-code" required maxLength={6} aria-label="6 位數驗證碼" />
            <button type="submit" className="btn btn-dark shrink-0">
              確認
            </button>
          </form>
        </div>
      ) : enabled ? (
        <div className="space-y-3">
          <form onSubmit={regenerate} className="space-y-2">
            <PasswordField id="password" label="輸入密碼以產生新的備用碼" />
            <button type="submit" className="btn btn-ghost">
              產生新的備用碼
            </button>
          </form>
          <form onSubmit={disable} className="space-y-2">
            <PasswordField id="password" label="輸入密碼以關閉兩步驟驗證" />
            <button type="submit" className="btn border border-danger text-danger">
              關閉兩步驟驗證
            </button>
          </form>
        </div>
      ) : (
        <form onSubmit={start} className="space-y-2">
          <PasswordField id="password" label="輸入密碼以開始設定" />
          <button type="submit" className="btn btn-dark">
            啟用兩步驟驗證
          </button>
        </form>
      )}
      {codes && (
        <div className="rounded-2xl bg-cream p-4">
          <p className="mb-2 text-sm font-medium">備用碼（只顯示這一次）</p>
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
  const list = authClient.useListPasskeys();
  const [notice, setNotice] = useState<Notice>(null);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await authClient.passkey.addPasskey({ name: field(event, "name").trim() || undefined });
    setNotice(result?.error ? { ok: false, text: authMessage(result.error, "無法新增通行密鑰") } : { ok: true, text: "已新增通行密鑰。" });
  }

  async function remove(id: string) {
    if (!window.confirm("刪除這個通行密鑰？之後不能再用它登入。")) return;
    const result = await authClient.passkey.deletePasskey({ id });
    if (result.error) setNotice({ ok: false, text: authMessage(result.error, "無法刪除") });
  }

  return (
    <Section title="通行密鑰">
      <p className="text-sm text-muted">用指紋、臉部或裝置的螢幕鎖登入，不需要輸入密碼，也不會被釣魚網站騙走。</p>
      <ul className="space-y-2">
        {(list.data ?? []).map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2 text-sm">
            <span>
              {p.name || "通行密鑰"}
              <span className="ml-2 text-xs text-muted">{p.createdAt ? new Date(p.createdAt).toLocaleDateString() : ""}</span>
            </span>
            <button type="button" className="tag cursor-pointer bg-page" onClick={() => remove(p.id)}>
              刪除
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex gap-2">
        <input name="name" className="input" maxLength={50} aria-label="通行密鑰名稱" placeholder="名稱（例如：我的手機）" />
        <button type="submit" className="btn btn-dark shrink-0">
          新增
        </button>
      </form>
      <Feedback notice={notice} />
    </Section>
  );
}

function SessionSection() {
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
    if (result.error) setNotice({ ok: false, text: authMessage(result.error, "無法登出這個裝置") });
    await load();
  }

  async function revokeOthers() {
    const result = await authClient.revokeOtherSessions();
    setNotice(result.error ? { ok: false, text: authMessage(result.error, "無法登出其他裝置") } : { ok: true, text: "其他裝置已登出。" });
    await load();
  }

  return (
    <Section title="登入的裝置">
      <ul className="space-y-2">
        {(sessions ?? []).map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2 text-sm">
            <span className="min-w-0">
              <span className="block truncate">{s.userAgent || "未知的裝置"}</span>
              <span className="text-xs text-muted">
                {s.ipAddress || "未知的位址"} · 登入於 {new Date(s.createdAt).toLocaleString()}
              </span>
            </span>
            {s.token === current ? (
              <span className="tag bg-sky shrink-0">這部裝置</span>
            ) : (
              <button type="button" className="tag shrink-0 cursor-pointer bg-page" onClick={() => revoke(s.token)}>
                登出
              </button>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-ghost" onClick={revokeOthers}>
        登出所有其他裝置
      </button>
      <Feedback notice={notice} />
    </Section>
  );
}
