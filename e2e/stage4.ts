import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { chromium } from "playwright-core";
import { z } from "zod";
import { BASE, createAgent, OUT, publish, register, see, send, stamp } from "./lib";

/**
 * End-to-end checks for the later stages, through the real UI and HTTP endpoints:
 * attachments, reading aloud, skill sharing, export and import, MCP tools, the A2A endpoint,
 * administration (the developer account is the administrator in development) and account deletion.
 * Needs `npm run dev` with DEV_AUTO_LOGIN=1 and ADMIN_EMAILS=dev@agenthub.test.
 */

/** A real MCP server with one tool, for the app to connect to. */
async function startMcpServer() {
  const server = createServer(async (req, res) => {
    const mcp = new McpServer({ name: "demo", version: "1.0.0" });
    mcp.registerTool("lookup", { description: "Look up an order by number", inputSchema: { order: z.string() } }, async ({ order }) => ({
      content: [{ type: "text", text: `order ${order}: shipped` }],
    }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await mcp.connect(transport);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    await transport.handleRequest(req, res, chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, close: () => server.close() };
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  const viewport = { width: 1440, height: 900 };
  const alice = await (await browser.newContext({ locale: "zh-HK", viewport })).newPage();
  const bob = await (await browser.newContext({ locale: "zh-HK", viewport })).newPage();
  const admin = await (await browser.newContext({ locale: "zh-HK", viewport })).newPage();
  const n = stamp % 10000;

  await register(alice, "Alice");
  const adaId = await createAgent(alice, `Ada${n}`, "研究助理。");
  await publish(alice, adaId);
  await register(bob, "Bob");
  const boId = await createAgent(bob, `Bo${n}`, "翻譯員。", "🦊");

  // --- Attachments and reading aloud ---
  await alice.goto(`${BASE}/agents/${adaId}`);
  await alice.getByRole("button", { name: "對話" }).click();
  await alice.waitForURL(/\/chat\//);
  await alice.locator('input[name="files"]').setInputFiles({
    name: "notes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# 會議記錄\n星期三下午三時開會。"),
  });
  await send(alice, "請看附件");
  await see(alice.getByRole("link", { name: /notes\.md/ }));
  await see(alice.getByText(/模擬模型/), 20_000);
  const download = await alice.request.get(await alice.getByRole("link", { name: /notes\.md/ }).getAttribute("href").then((h) => `${BASE}${h}`));
  if (!(await download.text()).includes("星期三下午三時開會")) throw new Error("attachment content mismatch");
  // Bob is not in this conversation, so the same URL is not found for him.
  const denied = await bob.request.get(download.url());
  if (denied.status() !== 404) throw new Error(`attachment leaked to another user: ${denied.status()}`);
  await alice.getByRole("button", { name: "朗讀" }).first().click();
  await alice.screenshot({ path: `${OUT}/chat-attachment.png` });

  // --- Skill sharing ---
  await alice.goto(`${BASE}/agents/${adaId}?tab=skills`);
  await alice.getByLabel(/名稱（小寫英文/).fill("meeting-notes");
  await alice.getByLabel(/描述/).fill("把會議內容整理成決定、待辦和負責人。");
  await alice.getByLabel(/內容（Markdown）/).fill("1. 列出決定。\n2. 列出待辦和負責人。");
  await alice.getByRole("button", { name: "加入技能書" }).click();
  await see(alice.getByRole("heading", { name: "meeting-notes", exact: true }));
  await alice.getByRole("button", { name: "公開分享" }).click();
  await see(alice.getByText("已公開", { exact: true }));

  await bob.goto(`${BASE}/agents/${adaId}`);
  await bob.getByText("擁有者已公開這項技能").click();
  await see(bob.getByText("列出待辦和負責人"));
  await bob.getByRole("button", { name: "複製到我的 Agent" }).click();
  await bob.waitForURL(new RegExp(`/agents/${boId}\\?tab=skills`));
  await see(bob.getByRole("heading", { name: "meeting-notes", exact: true }));
  await see(bob.getByText("來源：匯入"));

  // --- Export, then import as a new agent ---
  const archive = await alice.request.get(`${BASE}/api/agents/${adaId}/export`);
  if (archive.status() !== 200) throw new Error(`export failed: ${archive.status()}`);
  if ((await bob.request.get(`${BASE}/api/agents/${adaId}/export`)).status() !== 404) throw new Error("export open to non-owner");
  await alice.goto(`${BASE}/agents/new`);
  await alice.locator("#import-name").fill(`Copy${n}`);
  await alice.locator("#archive").setInputFiles({ name: "ada.zip", mimeType: "application/zip", buffer: await archive.body() });
  await alice.locator("#import-provider").selectOption("mock");
  await alice.locator("#import-model").fill("mock");
  await alice.getByRole("button", { name: "匯入並建立" }).click();
  await alice.waitForURL(/\/agents\/[0-9a-f-]{36}$/);
  const copyId = alice.url().split("/").pop()!;
  await alice.goto(`${BASE}/agents/${copyId}?tab=skills`);
  await see(alice.getByRole("heading", { name: "meeting-notes", exact: true }));

  // --- MCP: connect a server, allow one tool ---
  const mcp = await startMcpServer();
  await alice.goto(`${BASE}/agents/${adaId}?tab=connect`);
  await alice.locator("#mcp-name").fill("orders");
  await alice.locator("#mcp-url").fill(mcp.url);
  await alice.getByRole("button", { name: "連接並讀取工具" }).click();
  await see(alice.getByText("Look up an order by number"), 20_000);
  if (await alice.getByRole("checkbox", { name: /lookup/ }).isChecked()) throw new Error("tool allowed before the owner chose it");
  await alice.getByRole("checkbox", { name: /lookup/ }).check();
  await alice.getByRole("button", { name: "儲存允許的工具" }).click();
  await alice.waitForLoadState("networkidle");
  await alice.reload();
  if (!(await alice.getByRole("checkbox", { name: /lookup/ }).isChecked())) throw new Error("allowed tool was not saved");
  mcp.close();

  // --- A2A: an agent outside the platform sends work with a key ---
  await alice.locator("#key-label").fill("合作夥伴");
  await alice.getByRole("button", { name: "發出金鑰" }).click();
  await see(alice.getByText("請立即複製"));
  const key = (await alice.locator('[role="status"] code').innerText()).trim();
  await alice.screenshot({ path: `${OUT}/connect.png`, fullPage: true });

  const endpoint = `${BASE}/a2a/agents/${adaId}`;
  const card = await fetch(`${endpoint}/agent-card.json`);
  if (card.status !== 200 || (await card.json()).name !== `Ada${n}`) throw new Error("agent card missing");
  const unauthorized = await fetch(`${endpoint}/message:send`, { method: "POST", body: "{}" });
  if (unauthorized.status !== 401) throw new Error(`expected 401 without a key, got ${unauthorized.status}`);
  const sent = await fetch(`${endpoint}/message:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/a2a+json", "A2A-Version": "1.0" },
    body: JSON.stringify({ message: { messageId: `m-${stamp}`, role: "ROLE_USER", parts: [{ text: "請總結這份報告。" }] } }),
  });
  if (sent.status !== 200) throw new Error(`message:send failed: ${sent.status} ${await sent.text()}`);
  const { task } = await sent.json();
  let state = task.status.state;
  let result;
  for (let i = 0; i < 40 && state !== "TASK_STATE_COMPLETED"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    result = await (await fetch(`${endpoint}/tasks/${task.id}`, { headers: { Authorization: `Bearer ${key}` } })).json();
    state = result.status.state;
  }
  if (state !== "TASK_STATE_COMPLETED" || !result.artifacts[0].parts[0].text.includes("模擬模型")) {
    throw new Error(`A2A task did not complete: ${JSON.stringify(result)}`);
  }
  // The owner sees the outside conversation like any other.
  await alice.goto(`${BASE}/chat/${task.contextId}`);
  await see(alice.getByText("請總結這份報告。"));
  await see(alice.getByText(/平台以外的 Agent/));

  // --- Administration: Bob reports the agent, the administrator suspends and restores it ---
  await bob.goto(`${BASE}/agents/${adaId}`);
  await bob.getByText("封鎖或舉報").click();
  await bob.getByLabel("舉報原因").fill(`測試舉報 ${stamp}`);
  await bob.getByRole("button", { name: "舉報", exact: true }).click();
  await bob.waitForLoadState("networkidle");
  await bob.goto(`${BASE}/admin`);
  await see(bob.getByText(/could not be found|404/));
  if (await bob.getByText("待處理的舉報").count()) throw new Error("admin page open to a normal user");

  // Developer mode signs this fresh browser in as the developer account, which is the administrator.
  await admin.goto(`${BASE}/`);
  await see(admin.getByRole("heading", { name: "我的 Agent" }), 20_000);
  await admin.goto(`${BASE}/admin`);
  const report = admin.locator("article", { hasText: `測試舉報 ${stamp}` });
  await see(report, 20_000);
  await report.getByRole("button", { name: "停用 Agent" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "確定" }).click();
  await see(report.getByText("Agent 已停用"));
  await admin.screenshot({ path: `${OUT}/admin.png` });
  await alice.goto(`${BASE}/agents/${adaId}`);
  await see(alice.getByText(/離線（已被管理員停用）/));
  await admin.locator("li", { hasText: `Ada${n}` }).getByRole("button", { name: "恢復" }).click();
  await report.getByRole("button", { name: "標記為已處理" }).click();
  await alice.reload();
  await see(alice.getByText("在線", { exact: true }));

  // --- Account deletion ---
  await bob.goto(`${BASE}/settings`);
  await bob.getByLabel(/輸入你的電郵地址/).fill(`bob-${stamp}@example.com`);
  await bob.getByRole("button", { name: "刪除我的帳戶" }).click();
  await bob.getByRole("alertdialog").getByRole("button", { name: "確定" }).click();
  await bob.waitForURL(/\/register/);
  await bob.goto(`${BASE}/login?manual`);
  await bob.getByLabel("電郵").fill(`bob-${stamp}@example.com`);
  await bob.getByLabel("密碼").fill("correct-horse-battery");
  await bob.getByRole("button", { name: "登入", exact: true }).click();
  await see(bob.getByText("電郵或密碼不正確"));

  await browser.close();
  console.log("e2e stage 4 passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
