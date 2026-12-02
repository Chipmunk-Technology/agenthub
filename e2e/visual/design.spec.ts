import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * The design system page, scanned by axe (WCAG 2.0, 2.1 and 2.2 level A and AA rules) at the window sizes that
 * matter, and under each accessibility preference. axe finds only part of the problems; U8.2 adds a manual review.
 */

const sizes = [
  { name: "compact", width: 390, height: 844 },
  { name: "medium", width: 820, height: 1180 },
  { name: "expanded", width: 1280, height: 900 },
];
const prefs = [
  { name: "default", value: {} },
  { name: "reduced transparency", value: { transparency: "reduced" } },
  { name: "increased contrast", value: { contrast: "more" } },
  { name: "solid glass", value: { glass: "solid" } },
];

for (const size of sizes) {
  for (const pref of prefs) {
    test(`/design has no axe violations: ${size.name}, ${pref.name}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.addInitScript((value) => localStorage.setItem("agenthub-prefs", JSON.stringify(value)), pref.value);
      await page.goto("/design");
      await expect(page.getByTestId("design")).toBeVisible();

      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length} nodes) ${v.nodes[0]?.html.slice(0, 100)}`),
      ).toEqual([]);
    });
  }
}

test("no horizontal overflow at the smallest supported width (320px)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/design");
  await expect(page.getByTestId("design")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

for (const size of sizes.filter((s) => s.name !== "medium")) {
  test(`overlays: accessible, keyboard operable, focus returns (${size.name})`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto("/design");
    await expect(page.getByTestId("design")).toBeVisible();

    // General overlay: opens as a labelled dialog, no axe violations while open, Esc closes, focus returns to the opener.
    const opener = page.getByRole("button", { name: "開啟浮層" });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "範例浮層" });
    await expect(dialog).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    // Phones get a sheet pinned to the bottom edge; wider windows a centred dialog.
    const box = (await dialog.boundingBox())!;
    if (size.name === "compact") expect(Math.round(box.y + box.height)).toBe(size.height);
    else expect(box.y).toBeGreaterThan(20);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();

    // Confirmation: an alert dialog; Cancel does nothing, Confirm acts.
    await page.getByRole("button", { name: "開啟確認視窗" }).click();
    const alert = page.getByRole("alertdialog");
    await expect(alert).toBeVisible();
    await alert.getByRole("button", { name: "取消" }).click();
    await expect(alert).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "結果" }).filter({ hasText: "結果" })).toContainText("尚未操作");
    await page.getByRole("button", { name: "開啟確認視窗" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "確定" }).click();
    await expect(page.getByRole("status").filter({ hasText: "結果" }).filter({ hasText: "結果" })).toContainText("已確認");
  });
}

test.describe("touch targets", () => {
  // A phone: touch input, so (pointer: coarse) applies.
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("every control on /design is at least 44x44 on a touch screen (24x24 is the WCAG 2.2 minimum)", async ({ page }) => {
    await page.goto("/design");
    await expect(page.getByTestId("design")).toBeVisible();
    const small = await page.evaluate(() => {
      const found: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>("a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button]")) {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (r.width === 0 || r.height === 0 || style.visibility === "hidden" || el.closest("[hidden], [aria-hidden=true]")) continue;
        // The Next.js development indicator is not part of the product.
        if (el.closest("nextjs-portal") || el.tagName === "NEXTJS-PORTAL") continue;
        if (r.width < 44 || r.height < 44) found.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 20)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return found;
    });
    expect(small).toEqual([]);
  });
});

test("tabs work with the keyboard, and a toast announces itself and can be closed", async ({ page }) => {
  await page.goto("/design");
  await expect(page.getByTestId("design")).toBeVisible();

  const first = page.getByRole("tab", { name: "概覽" });
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "檔案" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tabpanel", { name: "檔案" })).toContainText("檔案的內容");

  await page.getByRole("button", { name: "顯示通知" }).click();
  const toast = page.getByText("你的變更已儲存。");
  await expect(toast).toBeVisible();
  // A visible toast must not trip axe (for example a focusable control hidden from assistive technology).
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  await page.getByRole("button", { name: "關閉通知" }).click();
  await expect(toast).toBeHidden();
});

test("the data list is a table on wide windows and cards on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/design");
  await expect(page.getByRole("table", { name: "範例資料" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("table", { name: "範例資料" })).toBeHidden();
  await expect(page.getByRole("list", { name: "範例資料" })).toBeVisible();
});
