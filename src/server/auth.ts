import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { haveIBeenPwned, twoFactor } from "better-auth/plugins";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db, s } from "./db";
import { mailEnabled, sendMail } from "./mail";

const baseUrl = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000");

/** Social sign-in buttons appear only for providers whose credentials are configured. */
const socialProviders = {
  ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? { google: { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET } }
    : {}),
  ...(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
    ? { github: { clientId: process.env.GITHUB_CLIENT_ID, clientSecret: process.env.GITHUB_CLIENT_SECRET } }
    : {}),
  ...(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET
    ? { microsoft: { clientId: process.env.MICROSOFT_CLIENT_ID, clientSecret: process.env.MICROSOFT_CLIENT_SECRET } }
    : {}),
};
export const socialProviderIds = Object.keys(socialProviders) as ("google" | "github" | "microsoft")[];

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: s.user,
      session: s.session,
      account: s.account,
      verification: s.verification,
      twoFactor: s.twoFactor,
      passkey: s.passkey,
    },
  }),
  socialProviders,
  // A social account with a verified email may link to the existing account with the same address.
  account: { accountLinking: { enabled: true, trustedProviders: ["google", "github", "microsoft"] } },
  // With outgoing mail configured, an account must verify its address before it can sign in.
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    requireEmailVerification: mailEnabled(),
    resetPasswordTokenExpiresIn: 60 * 60,
    // A reset means the old password may be known to someone else: end every session.
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendMail({
        to: user.email,
        subject: "重設你的 AgentHub 密碼",
        text: `${user.name} 你好，\n\n請開啟以下連結設定新密碼（一小時內有效）：\n${url}\n\n如果你沒有提出這個要求，可以忽略這封電郵，你的密碼不會改變。`,
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendMail({
        to: user.email,
        subject: "驗證你的 AgentHub 電郵地址",
        text: `${user.name} 你好，\n\n請開啟以下連結完成電郵驗證：\n${url}\n\n如果你沒有註冊 AgentHub，可以忽略這封電郵。`,
      });
    },
  },
  user: {
    additionalFields: {
      // Set by our own code after sign-up, never from sign-up input.
      timezone: { type: "string", required: false, defaultValue: "Asia/Hong_Kong", input: false },
      suspendedAt: { type: "date", required: false, input: false },
    },
    // The old address must approve a change before the new one is verified.
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        await sendMail({
          to: user.email,
          subject: "確認更改 AgentHub 電郵地址",
          text: `${user.name} 你好，\n\n有人要求把這個帳戶的電郵改為 ${newEmail}。如果是你，請開啟以下連結確認：\n${url}\n\n如果不是你，請忽略這封電郵，並盡快更改密碼。`,
        });
      },
    },
  },
  plugins: [
    twoFactor({ issuer: "AgentHub" }),
    passkey({ rpID: baseUrl.hostname, rpName: "AgentHub", origin: baseUrl.origin }),
    // Rejects passwords found in known breaches (k-anonymity lookup: only a hash prefix leaves the server).
    // Production only, so development and tests make no outside requests.
    ...(process.env.NODE_ENV === "production" ? [haveIBeenPwned()] : []),
    // Must be last: lets server actions set the session cookie.
    nextCookies(),
  ],
});

export type SessionUser = { id: string; name: string; email: string; timezone: string; twoFactorEnabled: boolean };

/** The signed-in user, or null. Reads the session cookie, so call it inside a <Suspense> boundary. */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, name, email, timezone, suspendedAt, twoFactorEnabled } = session.user;
  if (suspendedAt) redirect("/suspended");
  return { id, name, email, timezone: timezone ?? "Asia/Hong_Kong", twoFactorEnabled: Boolean(twoFactorEnabled) };
});

/** The signed-in user; sends anonymous visitors to the login page. Every page and action starts here. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}
