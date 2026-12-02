import { chromium } from "playwright-core";
import { BASE, see } from "./lib";

/**
 * Languages end to end, against the development server (developer mode signs in automatically):
 * the address decides the language, the choice is remembered, the switcher changes it without losing the page,
 * and a visitor's browser language picks the first one.
 *   npx tsx e2e/i18n.ts
 */

async function main() {
  const browser = await chromium.launch({ channel: "msedge" });

  // A visitor whose browser asks for English is sent to the English address; one asking for Chinese is not.
  const english = await (await browser.newContext({ locale: "en-US", extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" } })).newPage();
  await english.goto(`${BASE}/login?manual`);
  await see(english.getByRole("heading", { name: "Welcome back" }), 30_000);
  if (!english.url().includes("/en/login")) throw new Error(`expected the English address, got ${english.url()}`);
  if ((await english.locator("html").getAttribute("lang")) !== "en") throw new Error("html lang should be en");
  await english.close();

  const chinese = await (await browser.newContext({ locale: "zh-HK", extraHTTPHeaders: { "Accept-Language": "zh-HK,zh;q=0.9" } })).newPage();
  await chinese.goto(`${BASE}/login?manual`);
  await see(chinese.getByRole("heading", { name: "歡迎回來" }), 30_000);
  if (chinese.url().includes("/en")) throw new Error("a Chinese browser must stay on the unprefixed address");

  // Signed in (developer mode): switch language from the settings page.
  const page = await (await browser.newContext({ locale: "zh-HK", viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto(`${BASE}/`);
  await see(page.getByRole("heading", { name: "我的 Agent" }), 60_000);
  await page.goto(`${BASE}/settings`);
  await see(page.getByRole("heading", { name: "外觀" }));
  await page.waitForLoadState("networkidle"); // the page must be interactive before its select is used
  await page.locator("#pref-language").selectOption("en");
  await page.waitForURL(`${BASE}/en/settings`);
  await see(page.getByRole("heading", { name: "Appearance" }));
  await see(page.getByRole("link", { name: "Chat" }).first());

  // The choice is remembered: a plain address comes back to English, and so does a redirect.
  await page.goto(`${BASE}/chat`);
  await page.waitForURL(`${BASE}/en/chat`);
  await see(page.getByRole("link", { name: "Chat" }).first());

  // Back to Chinese: the unprefixed address, and it sticks.
  await page.goto(`${BASE}/en/settings`);
  await page.waitForLoadState("networkidle");
  await page.locator("#pref-language").selectOption("zh-Hant");
  await page.waitForURL(`${BASE}/settings`);
  await see(page.getByRole("heading", { name: "外觀" }));
  await page.goto(`${BASE}/chat`);
  if (page.url() !== `${BASE}/chat`) throw new Error(`should stay Chinese, got ${page.url()}`);

  // The offline page exists in both languages (the service worker keeps both).
  for (const [path, heading] of [["/offline", "目前離線"], ["/en/offline", "You are offline"]] as const) {
    await page.goto(`${BASE}${path}`);
    await see(page.getByRole("heading", { name: heading }));
  }

  await browser.close();
  console.log("i18n e2e passed: address picks the language, browser language on first visit, switcher, remembered choice, offline pages");
}

await main();
