import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db, s } from "./db";
import { mailEnabled, sendMail } from "./mail";

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user: s.user, session: s.session, account: s.account, verification: s.verification },
  }),
  // With outgoing mail configured, an account must verify its address before it can sign in.
  emailAndPassword: { enabled: true, minPasswordLength: 8, requireEmailVerification: mailEnabled() },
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
  },
  // Must be last: lets server actions set the session cookie.
  plugins: [nextCookies()],
});

export type SessionUser = { id: string; name: string; email: string; timezone: string };

/** The signed-in user, or null. Reads the session cookie, so call it inside a <Suspense> boundary. */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, name, email, timezone, suspendedAt } = session.user;
  if (suspendedAt) redirect("/suspended");
  return { id, name, email, timezone: timezone ?? "Asia/Hong_Kong" };
});

/** The signed-in user; sends anonymous visitors to the login page. Every page and action starts here. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}
