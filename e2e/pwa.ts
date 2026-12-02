import { randomBytes } from "node:crypto";
import { chromium } from "playwright-core";
import { BASE, register, see, stamp } from "./lib";

/**
 * End-to-end checks for the installable app, against a PRODUCTION build (the service worker is registered only there):
 * the manifest and icons, the worker, the offline page, and above all that nothing personal ever lands in the cache.
 *   E2E_BASE_URL=http://localhost:3100 tsx e2e/pwa.ts
 */

async function main() {
  const browser = await chromium.launch({ channel: "msedge" });
  const context = await browser.newContext({ locale: "zh-HK", viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  // --- Manifest and icons ---
  const manifestResponse = await page.request.get(`${BASE}/manifest.webmanifest`);
  if (manifestResponse.status() !== 200) throw new Error(`manifest: ${manifestResponse.status()}`);
  const manifest = await manifestResponse.json();
  if (manifest.display !== "standalone" || manifest.start_url !== "/" || manifest.icons.length < 3) throw new Error("manifest is incomplete");
  if (!manifest.icons.some((i: { purpose?: string }) => i.purpose === "maskable")) throw new Error("no maskable icon");
  for (const icon of manifest.icons as { src: string }[]) {
    const r = await page.request.get(`${BASE}${icon.src}`);
    if (r.status() !== 200 || !r.headers()["content-type"]?.includes("image/png")) throw new Error(`icon ${icon.src}: ${r.status()}`);
  }

  // --- The worker script is never cached by the browser ---
  const sw = await page.request.get(`${BASE}/sw.js`);
  if (sw.status() !== 200 || !/no-cache|no-store/.test(sw.headers()["cache-control"] ?? "")) throw new Error("sw.js must be served uncacheable");

  // --- Sign in, use the app, and let the worker take control ---
  const password = `Pw-${randomBytes(9).toString("base64url")}`;
  await register(page, `Pwa${stamp % 10000}`, password);
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 15_000 });
  // The worker fetches the English offline page too; that must not switch a Chinese visitor to English (it once did).
  const language = (await context.cookies()).find((c) => c.name === "NEXT_LOCALE")?.value;
  if (language !== "zh-Hant") throw new Error(`the language cookie changed to ${language} behind the visitor's back`);
  for (const path of ["/chat", "/tasks", "/directory", "/settings", "/settings/security"]) {
    await page.goto(`${BASE}${path}`);
    await page.waitForLoadState("networkidle");
  }
  await page.request.get(`${BASE}/api/export`);

  // --- Notifications: with a worker in control and keys configured, the switch is offered (the browser asks permission only after a tap) ---
  await page.goto(`${BASE}/settings`);
  await see(page.getByRole("button", { name: "在這部裝置開啟通知" }));

  // --- Nothing personal in any cache ---
  const cached = await page.evaluate(async () => {
    const out: { cache: string; path: string }[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) out.push({ cache: name, path: new URL(request.url).pathname });
    }
    return out;
  });
  const allowed = (path: string) => path === "/offline" || path === "/en/offline" || path.startsWith("/_next/static/") || path.startsWith("/icons/");
  const offenders = cached.filter((c) => !allowed(c.path) || c.cache !== "agenthub-static-v1");
  if (offenders.length) throw new Error(`the service worker cached things it must not: ${JSON.stringify(offenders.slice(0, 5))}`);
  if (!cached.some((c) => c.path === "/offline")) throw new Error("the offline page was not cached");

  // --- Offline: a branded page instead of the browser's error, and recovery when the network returns ---
  await context.setOffline(true);
  await page.goto(`${BASE}/chat`).catch(() => {});
  await see(page.getByRole("heading", { name: "目前離線" }));
  await context.setOffline(false);
  await page.goto(`${BASE}/chat`);
  await page.waitForLoadState("networkidle");
  if (page.url().includes("/offline")) throw new Error("did not recover after coming back online");

  await browser.close();
  console.log("pwa e2e passed: manifest, icons, worker headers, offline page, nothing personal cached");
}

await main();
