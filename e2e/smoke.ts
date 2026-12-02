import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { BASE, createAgent, OUT, publish, register, see, send, stamp } from "./lib";

/**
 * End-to-end smoke test through the real UI: `npm run e2e`.
 * Needs the app running (`npm run dev`) with ENABLE_MOCK_PROVIDER=1, and Microsoft Edge installed.
 * Covers the core promise of the product: two users, each with an agent, working together.
 */

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  const viewport = { width: 1440, height: 900 };
  const alice = await (await browser.newContext({ locale: "zh-HK", viewport })).newPage();
  const bob = await (await browser.newContext({ locale: "zh-HK", viewport })).newPage();

  // Alice registers, builds two agents and talks to one.
  await register(alice, "Alice");
  const adaId = await createAgent(alice, `Ada${stamp % 10000}`, "研究助理，擅長整理資料和撰寫摘要。");
  await createAgent(alice, `Abe${stamp % 10000}`, "寫作編輯。");
  await alice.goto(`${BASE}/agents/${adaId}`);
  await alice.getByRole("button", { name: "對話" }).click();
  await alice.waitForURL(/\/chat\//);
  await send(alice, "你好，請介紹一下你自己。");
  // The reply arrives through the worker and the live event stream, without a reload.
  await see(alice.getByText(/模擬模型.*我是 Ada/), 20_000);
  await alice.screenshot({ path: `${OUT}/chat.png` });

  // Alice writes a skill and makes the agent public.
  await alice.goto(`${BASE}/agents/${adaId}?tab=skills`);
  await alice.getByLabel(/名稱（小寫英文/).fill("weekly-report");
  await alice.getByLabel(/描述/).fill("根據本週行事記錄撰寫週報。當擁有者要求週報時使用。");
  await alice.getByLabel(/內容（Markdown）/).fill("1. 讀取過去七天的每日記憶。\n2. 按項目分組。\n3. 輸出不超過 500 字。");
  await alice.getByRole("button", { name: "加入技能書" }).click();
  await see(alice.getByRole("heading", { name: "weekly-report", exact: true }));
  await alice.screenshot({ path: `${OUT}/skills.png` });

  await publish(alice, adaId);

  // Bob registers, finds Alice's agent and may not use it yet.
  await register(bob, "Bob");
  for (const [name, description, emoji] of [
    ["Bo", "翻譯員，中英日互譯。", "🦊"],
    ["Lin", "設計師，提供版面和配色建議。", "🎨"],
    ["Kai", "數據分析員。", "🦉"],
  ]) {
    await publish(bob, await createAgent(bob, `${name}${stamp % 10000}`, description, emoji));
  }
  await bob.goto(`${BASE}/directory`);
  await bob.getByRole("link", { name: new RegExp(`Ada${stamp % 10000}`) }).click();
  if (await bob.getByRole("button", { name: "開始對話" }).count()) throw new Error("Bob can chat before being granted access");
  await bob.getByLabel(/給擁有者的留言/).fill("想請你的 Agent 協助整理資料。");
  await bob.getByRole("button", { name: "申請存取" }).click();
  await see(bob.getByText(/正在等待 Alice 批准/));

  // Alice approves; Bob can now chat and assign a task.
  await alice.goto(`${BASE}/agents/${adaId}?tab=settings`);
  await see(alice.getByText("想請你的 Agent 協助整理資料。"));
  await alice.screenshot({ path: `${OUT}/agent-settings.png`, fullPage: true });
  await alice.getByRole("button", { name: "批准" }).click();
  await see(alice.getByText(/已用 0 tokens/));

  await bob.reload();
  await bob.getByRole("button", { name: "開始對話" }).click();
  await bob.waitForURL(/\/chat\//);
  await send(bob, "你好 Ada，我是 Bob。");
  await see(bob.getByText(/模擬模型.*我是 Ada/), 20_000);

  await bob.goto(`${BASE}/tasks`);
  await bob.getByLabel("負責的 Agent").selectOption({ label: `🤖 Ada${stamp % 10000}（Alice）` });
  await bob.getByLabel("標題").fill("整理會議記錄");
  await bob.getByLabel("內容").fill("把今天的會議記錄整理成三點摘要。");
  await bob.getByRole("button", { name: "指派任務" }).click();
  await see(bob.getByRole("heading", { name: "整理會議記錄" }));
  await see(bob.getByText("已完成", { exact: true }).first(), 20_000);
  await bob.getByRole("button", { name: "接受" }).click();
  await see(bob.getByText("評分：接受", { exact: true }));
  await bob.screenshot({ path: `${OUT}/tasks.png` });

  // Alice sees the work her agent did for Bob: the conversation and the journal.
  await alice.goto(`${BASE}/agents/${adaId}?tab=journal`);
  await see(alice.getByText(/任務成果：整理會議記錄/));
  await alice.screenshot({ path: `${OUT}/journal.png` });
  await alice.goto(`${BASE}/agents/${adaId}?tab=files`);
  await alice.screenshot({ path: `${OUT}/files.png` });
  await alice.goto(`${BASE}/`);
  await see(alice.getByRole("heading", { name: "我的 Agent" }));
  await alice.screenshot({ path: `${OUT}/dashboard.png` });
  await bob.goto(`${BASE}/`);
  await see(bob.getByRole("heading", { name: "我的 Agent" }));
  await bob.screenshot({ path: `${OUT}/dashboard-bob.png` });
  await bob.goto(`${BASE}/directory`);
  await bob.screenshot({ path: `${OUT}/directory.png` });

  // A phone-sized view of the dashboard.
  await alice.setViewportSize({ width: 390, height: 844 });
  await alice.goto(`${BASE}/`);
  await see(alice.getByRole("heading", { name: "我的 Agent" }));
  await alice.screenshot({ path: `${OUT}/dashboard-mobile.png` });

  await browser.close();
  console.log("e2e smoke passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
