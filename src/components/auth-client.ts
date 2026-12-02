import { passkeyClient } from "@better-auth/passkey/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

// Browser-side Better Auth client. These calls go through /api/auth/*, which is rate limited per IP in production.
export const authClient = createAuthClient({ plugins: [twoFactorClient(), passkeyClient()] });

export type SocialProvider = "google" | "github" | "microsoft";
export const SOCIAL_LABEL: Record<SocialProvider, string> = { google: "Google", github: "GitHub", microsoft: "Microsoft" };

/** Turns an auth error into a message the user can act on. Never says whether an email address exists. */
export function authMessage(error: { status?: number; message?: string; code?: string }, fallback: string): string {
  if (error.status === 429) return "嘗試次數過多，請稍後再試";
  if (error.code === "ACCOUNT_TEMPORARILY_LOCKED") return "驗證失敗次數過多，帳戶暫時鎖定，請稍後再試";
  if (error.code === "INVALID_CODE" || error.code === "INVALID_BACKUP_CODE") return "驗證碼不正確";
  if (error.code === "INVALID_TWO_FACTOR_COOKIE") return "驗證已逾時，請重新登入";
  if (/compromised|breach/i.test(error.message ?? "")) return "這個密碼曾出現在外洩資料中，請改用另一個密碼";
  return fallback;
}
