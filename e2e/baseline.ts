import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { BASE, see } from "./lib";

/**
 * U0.1: the UI as it is before the redesign, for comparison afterwards.
 * Needs `npm run dev` (developer mode signs in automatically). Writes e2e/baseline/<viewport>-<page>.png.
 *   npx tsx e2e/baseline.ts
 */

const OUT = "e2e/baseline";
mkdirSync(OUT, { recursive: true });

const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "phone", width: 390, height: 844 },
];

const browser = await chromium.launch({ channel: "msedge" });

// Seed: an agent with one conversation, so every screen has content.
const seed = await (await browser.newContext({ locale: "zh-HK", viewport: { width: 1280, height: 900 } })).newPage();
await seed.goto(`${BASE}/`);
await see(seed.getByRole("heading", { name: "我的 Agent" }), 30_000);
await seed.goto(`${BASE}/agents/new`);
const name = `Base${Date.now() % 10000}`;
await seed.getByLabel(/名稱（不可有空格/).fill(name);
await seed.locator("#provider").selectOption("mock");
await seed.locator("#model").fill("mock");
await seed.getByRole("button", { name: "建立 Agent" }).click();
await seed.waitForURL(/\/agents\/[0-9a-f-]{36}$/);
const agentId = seed.url().split("/").pop()!;
await seed.getByRole("button", { name: "對話" }).click();
await seed.waitForURL(/\/chat\//);
const chatId = seed.url().split("/").pop()!;
await seed.getByLabel("訊息").fill("你好，請介紹你自己。");
await seed.getByRole("button", { name: "發送" }).click();
await see(seed.getByText(/模擬模型/), 30_000);
const state = await seed.context().storageState();
await seed.context().close();

const signedOut = [
  ["login", "/login?manual"],
  ["register", "/register"],
  ["forgot-password", "/forgot-password"],
  ["not-found", "/this-page-does-not-exist"],
] as const;

const signedIn = [
  ["dashboard", "/"],
  ["agent-new", "/agents/new"],
  ["agent-files", `/agents/${agentId}?tab=files`],
  ["agent-skills", `/agents/${agentId}?tab=skills`],
  ["agent-schedule", `/agents/${agentId}?tab=schedule`],
  ["agent-journal", `/agents/${agentId}?tab=journal`],
  ["agent-proposals", `/agents/${agentId}?tab=proposals`],
  ["agent-growth", `/agents/${agentId}?tab=growth`],
  ["agent-connections", `/agents/${agentId}?tab=connections`],
  ["agent-settings", `/agents/${agentId}?tab=settings`],
  ["chat-list", "/chat"],
  ["chat-thread", `/chat/${chatId}`],
  ["tasks", "/tasks"],
  ["directory", "/directory"],
  ["settings", "/settings"],
  ["settings-security", "/settings/security"],
  ["admin", "/admin"],
] as const;

let count = 0;
for (const vp of viewports) {
  const anon = await browser.newContext({ locale: "zh-HK", viewport: vp, deviceScaleFactor: 1 });
  const anonPage = await anon.newPage();
  for (const [label, path] of signedOut) {
    await anonPage.goto(`${BASE}${path}`);
    await anonPage.waitForLoadState("networkidle");
    await anonPage.screenshot({ path: `${OUT}/${vp.name}-${label}.png`, fullPage: true });
    count++;
  }
  await anon.close();

  const ctx = await browser.newContext({ locale: "zh-HK", viewport: vp, storageState: state, deviceScaleFactor: 1, hasTouch: vp.width < 900 });
  const page = await ctx.newPage();
  for (const [label, path] of signedIn) {
    await page.goto(`${BASE}${path}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${vp.name}-${label}.png`, fullPage: true });
    count++;
  }
  await ctx.close();
}
await browser.close();
console.log(`baseline: ${count} screenshots in ${OUT}`);
