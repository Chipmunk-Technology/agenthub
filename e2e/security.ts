import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { chromium } from "playwright-core";
import { BASE, OUT, register, see, stamp } from "./lib";

/**
 * End-to-end checks for accounts and security headers, against a PRODUCTION build
 * (`next build`, then `next start -p 3100` with BETTER_AUTH_URL=http://localhost:3100):
 * no page may trigger a Content-Security-Policy violation; two-step verification and passkeys work through the real UI;
 * the session list and data export work.
 *   E2E_BASE_URL=http://localhost:3100 tsx e2e/security.ts
 */

// Random, so the breached-password check on a production server does not reject it.
const PASSWORD = `Pw-${randomBytes(9).toString("base64url")}`;

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  const context = await browser.newContext({ locale: "zh-HK", viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  // Every Content-Security-Policy violation, from the browser's own event.
  const violations: string[] = [];
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __csp: string[] }).__csp ??= [];
      (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  const collect = async (label: string) => {
    const found = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
    for (const v of found) violations.push(`${label}: ${v}`);
  };

  try {
  // Headers on a page.
  const response = await page.goto(`${BASE}/login`);
  const headers = response!.headers();
  for (const name of ["content-security-policy", "permissions-policy", "x-frame-options", "x-content-type-options", "referrer-policy"]) {
    if (!headers[name]) throw new Error(`missing header ${name}`);
  }
  if (!/script-src 'self' 'unsafe-inline'(;|$)/.test(headers["content-security-policy"])) throw new Error("unexpected script-src");
  await collect("/login");

  // --- Account, then walk every page for violations ---
  const name = `Sec${stamp % 10000}`;
  await register(page, name, PASSWORD);
  const email = `${name.toLowerCase()}-${stamp}@example.com`;
  for (const path of ["/", "/agents/new", "/chat", "/tasks", "/directory", "/settings", "/settings/security", "/forgot-password"]) {
    await page.goto(`${BASE}${path}`);
    await page.waitForLoadState("networkidle");
    await collect(path);
  }

  // A fresh load of the login page: after a client-side redirect the previous page can stay mounted (hidden) with the same ids.
  const passwordStep = async () => {
    await page.goto(`${BASE}/login`);
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(PASSWORD);
    await page.getByRole("button", { name: "登入", exact: true }).click();
  };

  // --- Two-step verification ---
  await page.goto(`${BASE}/settings/security`);
  await page.getByLabel("輸入密碼以開始設定").fill(PASSWORD);
  await page.getByRole("button", { name: "啟用兩步驟驗證" }).click();
  const secret = (await page.getByTestId("totp-secret").textContent())!;
  const code = () => createOTP(new TextDecoder().decode(base32.decode(secret))).totp();
  await page.getByLabel("6 位數驗證碼").fill(await code());
  await page.getByRole("button", { name: "確認" }).click();
  await see(page.getByText("備用碼（只顯示這一次）"));
  const backup = await page.locator("ul.font-mono li").first().textContent();
  await page.screenshot({ path: `${OUT}/security-2fa.png` });

  // Sign out, then sign in: the password alone must not be enough.
  await page.locator('button[aria-label="登出"]').click();
  await page.waitForURL(/\/login/);
  await passwordStep();
  await see(page.getByLabel("驗證碼"));
  await page.goto(`${BASE}/settings`);
  // The app redirects an anonymous visitor (after the page streams); with only the password step done, that must happen.
  await page.waitForURL(/\/login/, { timeout: 10_000 }).catch(() => {
    throw new Error("reached the app with only the password step done");
  });
  // Back to the second step (the challenge cookie is still valid) and use a wrong code first.
  await passwordStep();
  await page.getByLabel("驗證碼").fill("000000");
  await page.getByRole("button", { name: "驗證" }).click();
  await see(page.getByRole("alert"));
  await page.getByLabel("驗證碼").fill(await code());
  await page.getByRole("button", { name: "驗證" }).click();
  await page.waitForURL(`${BASE}/`);

  // A backup code also signs in (sign out first).
  await page.locator('button[aria-label="登出"]').click();
  await page.waitForURL(/\/login/);
  await passwordStep();
  await page.getByLabel("驗證碼").fill(backup!.trim());
  await page.getByLabel("這是備用碼").check();
  await page.getByRole("button", { name: "驗證" }).click();
  await page.waitForURL(`${BASE}/`);

  // --- Passkey: register with a virtual authenticator, sign out, sign in with it ---
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await page.goto(`${BASE}/settings/security`);
  await page.getByLabel("通行密鑰名稱").fill("測試裝置");
  await page.getByRole("button", { name: "新增", exact: true }).click();
  await see(page.getByText("已新增通行密鑰。"));
  await see(page.getByText("測試裝置"));

  // --- Sessions and export ---
  await see(page.getByText("這部裝置"));
  const exported = await page.request.get(`${BASE}/api/export`);
  if (exported.status() !== 200 || exported.headers()["content-type"] !== "application/zip") throw new Error("data export failed");
  await collect("/settings/security");

  await page.locator('button[aria-label="登出"]').click();
  await page.waitForURL(/\/login/);
  // Routes that read server configuration must see it at run time.
  const metrics = await page.request.get(`${BASE}/api/metrics`, { headers: { authorization: "Bearer e2e-metrics-token" } });
  if (metrics.status() !== 200) throw new Error(`/api/metrics answered ${metrics.status()}`);
  if ((await page.request.get(`${BASE}/api/metrics`)).status() !== 401) throw new Error("/api/metrics must reject a request with no token");
  if (!(await (await page.request.get(`${BASE}/.well-known/security.txt`)).text()).includes("security@example.com")) throw new Error("security.txt missing the contact");
  await page.getByRole("button", { name: "使用通行密鑰登入" }).click();
  await page.waitForURL(`${BASE}/`);
  await collect("passkey sign-in");

  } catch (error) {
    await page.screenshot({ path: `${OUT}/security-failure.png` });
    console.error("failed at", page.url());
    throw error;
  }
  await browser.close();
  if (violations.length) throw new Error(`CSP violations:\n${[...new Set(violations)].join("\n")}`);
  console.log("security e2e passed: headers, no CSP violations, two-step verification, backup code, passkey, sessions, export");
}

await main();
