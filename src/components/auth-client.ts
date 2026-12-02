import { passkeyClient } from "@better-auth/passkey/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import type { MessageKey, Translate } from "@/i18n/messages";

// Browser-side Better Auth client. These calls go through /api/auth/*, which is rate limited per IP in production.
export const authClient = createAuthClient({ plugins: [twoFactorClient(), passkeyClient()] });

export type SocialProvider = "google" | "github" | "microsoft";
export const SOCIAL_LABEL: Record<SocialProvider, string> = { google: "Google", github: "GitHub", microsoft: "Microsoft" };

/** Turns an auth error into a message the user can act on. Never says whether an email address exists. */
export function authMessage(t: Translate, error: { status?: number; message?: string; code?: string }, fallback: MessageKey): string {
  if (error.status === 429) return t("authErrors.tooMany");
  if (error.code === "ACCOUNT_TEMPORARILY_LOCKED") return t("authErrors.locked");
  if (error.code === "INVALID_CODE" || error.code === "INVALID_BACKUP_CODE") return t("authErrors.badCode");
  if (error.code === "INVALID_TWO_FACTOR_COOKIE") return t("authErrors.expired");
  if (/compromised|breach/i.test(error.message ?? "")) return t("authErrors.breached");
  return t(fallback);
}