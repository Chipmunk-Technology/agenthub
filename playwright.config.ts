import { defineConfig } from "@playwright/test";

/**
 * Accessibility and visual checks of the design system page (/design, development server only).
 *   npx playwright test            starts `next dev` if nothing is listening on :3000
 * Locally it drives Microsoft Edge; in CI (CI=true) it uses the Chromium that `npx playwright install chromium` provides.
 */
export default defineConfig({
  testDir: "e2e/visual",
  timeout: 60_000,
  reporter: process.env.CI ? "github" : "list",
  // The tests read Traditional Chinese labels; without an explicit language the visitor's browser language decides (src/proxy.ts).
  use: { baseURL: "http://localhost:3000", channel: process.env.CI ? undefined : "msedge", locale: "zh-HK" },
  webServer: {
    command: "npm run dev:web",
    url: "http://localhost:3000/design",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
