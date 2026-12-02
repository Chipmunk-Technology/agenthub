import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

/**
 * Renders the app icons (public/icons/*.png) from the logo mark. Run again only when the logo changes:
 *   npx tsx scripts/make-icons.ts
 * "any" icons are a round mark on a transparent background; the maskable one fills the square, with the mark inside the
 * safe zone (the middle 60%), because Android crops it to its own shape.
 */

const MARK = `<svg viewBox="0 0 32 32" width="100%" height="100%"><rect x="5" y="12" width="13" height="13" rx="3.5" fill="#fff"/><rect x="14" y="6" width="13" height="13" rx="3.5" fill="#f9c3ce"/></svg>`;

const page = (size: number, kind: "round" | "square") => `<!doctype html><html><body style="margin:0;background:transparent">
<div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;background:${kind === "square" ? "#0b0b0f" : "transparent"}">
  <div style="width:${kind === "square" ? size : size}px;height:${size}px;border-radius:${kind === "round" ? "50%" : "0"};background:#0b0b0f;display:flex;align-items:center;justify-content:center">
    <div style="width:${kind === "square" ? "56%" : "62%"};height:${kind === "square" ? "56%" : "62%"}">${MARK}</div>
  </div>
</div></body></html>`;

mkdirSync("public/icons", { recursive: true });
const browser = await chromium.launch({ channel: "msedge" });
const jobs: [string, number, "round" | "square"][] = [
  ["icon-192.png", 192, "round"],
  ["icon-512.png", 512, "round"],
  ["maskable-512.png", 512, "square"],
  // iOS draws the home screen icon on a rounded square itself and does not accept transparency.
  ["apple-touch-icon.png", 180, "square"],
];
for (const [file, size, kind] of jobs) {
  const p = await browser.newPage({ viewport: { width: size, height: size } });
  await p.setContent(page(size, kind));
  await p.screenshot({ path: `public/icons/${file}`, omitBackground: kind === "round" });
  await p.close();
}
await browser.close();
console.log(`wrote ${jobs.length} icons to public/icons`);
