/**
 * Developer mode: skip the sign-in screen by signing in automatically as a local developer account.
 * Both conditions are required, so setting the flag on a production server does nothing.
 */
export function devLoginEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.DEV_AUTO_LOGIN === "1" && env.NODE_ENV !== "production";
}

export const DEV_USER = { name: "Developer", email: "dev@agenthub.test" };
