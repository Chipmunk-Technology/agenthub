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
