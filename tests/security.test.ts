import { randomUUID } from "node:crypto";
import { createOTP } from "@better-auth/utils/otp";
import { base32 } from "@better-auth/utils/base32";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { requireAdmin } from "@/server/admin";
import { auth } from "@/server/auth";
import { pool } from "@/server/db";
import { HubError } from "@/server/errors";
import { exportUserData } from "@/server/data-export";
import { sendMail } from "@/server/mail";
import { unzipSync } from "fflate";
import { makeAgent, makeUser } from "./helpers";

// Outgoing mail is captured instead of sent.
vi.mock("@/server/mail", () => ({ mailEnabled: () => false, sendMail: vi.fn(async () => {}) }));

afterAll(() => pool.end());
beforeEach(() => vi.mocked(sendMail).mockClear());

const PASSWORD = "correct horse battery";

async function signUp(name = "Sam") {
  const email = `${randomUUID()}@example.com`;
  await auth.api.signUpEmail({ body: { name, email, password: PASSWORD } });
  return email;
}

/** Signs in and returns the cookie header a browser would send afterwards. */
async function signInCookie(email: string, password = PASSWORD) {
  const { headers } = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  return new Headers({ cookie: headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") });
}

/** Turns on two-step verification for the signed-in user and returns the authenticator setup. */
async function enableTotp(cookie: Headers) {
  const enabled = await auth.api.enableTwoFactor({ body: { password: PASSWORD }, headers: cookie });
  if (enabled.method !== "totp") throw new Error("expected a TOTP setup");
  return enabled;
}

/** The 6-digit code an authenticator app would show for the secret in a setup URI. */
async function codeFor(totpURI: string) {
  const secret = new URL(totpURI).searchParams.get("secret")!;
  const raw = new TextDecoder().decode(base32.decode(secret));
  return createOTP(raw).totp();
}

describe("password reset", () => {
  it("lets a user set a new password with the emailed link, and signs out every session", async () => {
    const email = await signUp();
    const before = await signInCookie(email);
    expect(await auth.api.getSession({ headers: before })).not.toBeNull();

    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
    const sent = vi.mocked(sendMail).mock.calls.at(-1)?.[0];
    expect(sent?.to).toBe(email);
    const token = sent?.text.match(/reset-password\/([^?\s]+)/)?.[1];
    expect(token).toBeTruthy();

    await auth.api.resetPassword({ body: { newPassword: "a brand new passphrase", token: token! } });

    await expect(auth.api.signInEmail({ body: { email, password: PASSWORD } })).rejects.toThrow();
    await expect(auth.api.signInEmail({ body: { email, password: "a brand new passphrase" } })).resolves.toBeTruthy();
    // The session that existed before the reset no longer works.
    expect(await auth.api.getSession({ headers: before })).toBeNull();
    // The link works once.
    await expect(auth.api.resetPassword({ body: { newPassword: "another passphrase!", token: token! } })).rejects.toThrow();
  });

  it("sends nothing for an address with no account, and answers the same way", async () => {
    const result = await auth.api.requestPasswordReset({ body: { email: `${randomUUID()}@example.com` } });
    expect(result.status).toBe(true);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe("two-step verification", () => {
  it("asks for a code at sign-in once enabled, and rejects a wrong one", async () => {
    const email = await signUp();
    const cookie = await signInCookie(email);

    const enabled = await enableTotp(cookie);
    expect(enabled.backupCodes.length).toBeGreaterThan(0);
    await auth.api.verifyTOTP({ body: { code: await codeFor(enabled.totpURI) }, headers: cookie });

    const signIn = await auth.api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true });
    expect(signIn.response).toMatchObject({ twoFactorRedirect: true });
    // No session until the second step: the response sets only the two-factor challenge cookie.
    const challenge = new Headers({ cookie: signIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") });
    expect(await auth.api.getSession({ headers: challenge })).toBeNull();

    await expect(auth.api.verifyTOTP({ body: { code: "000000" }, headers: challenge })).rejects.toThrow();
    const ok = await auth.api.verifyTOTP({ body: { code: await codeFor(enabled.totpURI) }, headers: challenge, returnHeaders: true });
    const session = new Headers({ cookie: ok.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") });
    expect((await auth.api.getSession({ headers: session }))?.user.email).toBe(email);
  });

  it("accepts a backup code once", async () => {
    const email = await signUp();
    const cookie = await signInCookie(email);
    const enabled = await enableTotp(cookie);
    await auth.api.verifyTOTP({ body: { code: await codeFor(enabled.totpURI) }, headers: cookie });

    const use = async () => {
      const step = await auth.api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true });
      const challenge = new Headers({ cookie: step.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") });
      return auth.api.verifyBackupCode({ body: { code: enabled.backupCodes[0] }, headers: challenge });
    };
    await expect(use()).resolves.toBeTruthy();
    await expect(use()).rejects.toThrow();
  });
});

describe("administrators", () => {
  it("must have two-step verification on in production, but only when the flag is known", () => {
    process.env.ADMIN_EMAILS = "boss@example.com";
    const production = { NODE_ENV: "production" };
    expect(() => requireAdmin({ email: "boss@example.com", twoFactorEnabled: false }, production)).toThrow(HubError);
    expect(() => requireAdmin({ email: "boss@example.com", twoFactorEnabled: true }, production)).not.toThrow();
    expect(() => requireAdmin({ email: "boss@example.com", twoFactorEnabled: false }, { NODE_ENV: "development" })).not.toThrow();
    expect(() => requireAdmin({ email: "other@example.com", twoFactorEnabled: true }, production)).toThrow(HubError);
  });
});

describe("data export", () => {
  it("contains the user's own data and no model keys", async () => {
    const userId = await makeUser("Exporter");
    await makeAgent(userId, "Exported");
    const { data } = await exportUserData(userId);
    const files = Object.keys(unzipSync(data));
    expect(files).toEqual(expect.arrayContaining(["profile.json", "messages-sent.json", "tasks-started.json"]));
    expect(files.some((f) => f.startsWith("agents/") && f.endsWith("Exported.zip"))).toBe(true);
    expect(files.join()).not.toMatch(/key/i);
  });
});
