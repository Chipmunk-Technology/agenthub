import type { Locator, Page } from "playwright-core";

/** Shared steps for the end-to-end scripts. */

export const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
export const OUT = "e2e/out";
export const stamp = Date.now();

/** Waits until the element is on screen; throws if it never appears. */
export const see = (locator: Locator, timeout = 10_000) => locator.first().waitFor({ state: "visible", timeout });

/** `password` defaults to a fixed one; production servers reject passwords found in known breaches, so pass a random one there. */
export async function register(page: Page, name: string, password = "correct-horse-battery") {
  await page.goto(`${BASE}/register`);
  await page.getByLabel("顯示名稱").fill(name);
  await page.getByLabel("電郵").fill(`${name.toLowerCase()}-${stamp}@example.com`);
  await page.getByLabel(/密碼/).fill(password);
  await page.getByRole("button", { name: "建立帳戶" }).click();
  await page.waitForURL(`${BASE}/`);
}

export async function createAgent(page: Page, name: string, description: string, emoji = "🤖") {
  await page.goto(`${BASE}/agents/new`);
  await page.getByLabel(/名稱（不可有空格/).fill(name);
  await page.getByText(emoji, { exact: true }).click();
  await page.getByLabel(/公開介紹/).fill(description);
  await page.locator("#provider").selectOption("mock");
  await page.locator("#model").fill("mock");
  await page.getByRole("button", { name: "建立 Agent" }).click();
  await page.waitForURL(/\/agents\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

export async function publish(page: Page, agentId: string) {
  await page.goto(`${BASE}/agents/${agentId}?tab=settings`);
  await page.getByLabel("可見度").selectOption("public");
  await page.getByRole("button", { name: "儲存設定" }).click();
  await page.waitForLoadState("networkidle");
  await page.reload();
  if ((await page.getByLabel("可見度").inputValue()) !== "public") throw new Error("visibility was not saved");
}

export async function send(page: Page, text: string) {
  await page.getByLabel("訊息").fill(text);
  await page.getByRole("button", { name: "發送" }).click();
}

