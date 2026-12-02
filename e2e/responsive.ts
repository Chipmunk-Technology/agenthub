import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { BASE, see } from "./lib";

/**
 * Checks every main page at every window class: no sideways scrolling, and how many touch controls are
 * smaller than 24px (WCAG 2.2 minimum) and 44px (touch guideline). Exits non-zero on overflow or on any control under 24px.
 * Needs `npm run dev` (developer mode signs in automatically). Screenshots go to e2e/out/responsive-*.png.
 *   npx tsx e2e/responsive.ts
 */

const OUT = "e2e/out";
mkdirSync(OUT, { recursive: true });

const sizes = [
  { name: "reflow-320", width: 320, height: 568, touch: true },
  { name: "phone", width: 390, height: 844, touch: true },
  { name: "phone-landscape", width: 844, height: 390, touch: true },
  { name: "tablet", width: 820, height: 1180, touch: true },
  { name: "tablet-landscape", width: 1180, height: 820, touch: true },
  { name: "desktop", width: 1440, height: 900, touch: false },
];

async function measure(page: Page) {
  return page.evaluate(() => {
    const controls = [...document.querySelectorAll<HTMLElement>("a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]")].filter((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && !el.closest("[hidden], [aria-hidden=true], nextjs-portal") && !el.classList.contains("sr-only");
    });
    // No named helper functions in here: the TypeScript runner would inject a __name call that does not exist in the page.
    const small24 = controls.filter((el) => el.getBoundingClientRect().width < 24 || el.getBoundingClientRect().height < 24);
    const small44 = controls.filter((el) => el.getBoundingClientRect().width < 44 || el.getBoundingClientRect().height < 44);
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      controls: controls.length,
      under24: small24.map((el) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 18)}"`),
      under44: small44.length,
    };
  });
}

const browser = await chromium.launch({ channel: "msedge" });
const seed = await (await browser.newContext({ locale: "zh-HK", viewport: { width: 1280, height: 900 } })).newPage();
await seed.goto(`${BASE}/`);
await see(seed.getByRole("heading", { name: "我的 Agent" }), 60_000);
const agentHref = await seed.locator('a[href^="/agents/"]:not([href="/agents/new"])').first().getAttribute("href");
const chatHref = await (async () => {
  await seed.goto(`${BASE}/chat`);
  await seed.waitForLoadState("networkidle");
  return seed.locator('a[href^="/chat/"]').first().getAttribute("href");
})();
const state = await seed.context().storageState();
await seed.context().close();
if (!agentHref || !chatHref) throw new Error("the development database needs at least one agent and one conversation (run the smoke test first)");

const pages = [
  ["dashboard", "/"],
  ["agent-files", `${agentHref}?tab=files`],
  ["agent-schedule", `${agentHref}?tab=schedule`],
  ["chat-list", "/chat"],
  ["chat-thread", chatHref],
  ["tasks", "/tasks"],
  ["directory", "/directory"],
  ["settings", "/settings"],
  ["security", "/settings/security"],
] as const;

let failures = 0;
console.log("size | page | overflow px | controls | under 24 | under 44");
for (const size of sizes) {
  const ctx = await browser.newContext({ locale: "zh-HK", storageState: state, viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: size.touch && size.width < 700, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  for (const [label, path] of pages) {
    await page.goto(`${BASE}${path}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(400);
    const m = await measure(page);
    const bad = m.overflow > 0 || m.under24.length > 0;
    if (bad) failures++;
    console.log(`${size.name} | ${label} | ${m.overflow} | ${m.controls} | ${m.under24.length}${m.under24.length ? ` (${m.under24.slice(0, 3).join(", ")})` : ""} | ${m.under44}${bad ? "  <-- FAIL" : ""}`);
    if (["phone", "tablet", "desktop", "phone-landscape"].includes(size.name)) await page.screenshot({ path: `${OUT}/responsive-${size.name}-${label}.png` });
  }
  await ctx.close();
}
await browser.close();
if (failures) {
  console.error(`${failures} page/size combinations failed`);
  process.exit(1);
}
console.log("responsive check passed");
