import { availableParallelism } from "node:os";
import { defineConfig, devices } from "@playwright/test";

// Browser tests run against the real Go server serving the production build (`mise run build` first), never a dev
// server, so what is tested is what ships. Two sizes: a phone and a desktop. The server's contact form posts to a fake
// Alertmanager (tests/e2e/alertmanager.mjs), so no message reaches anyone.
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  // Playwright's default counts the host's cores. A CI runner pod shares them (24 on one node) and has a memory limit, so
  // it says how many a job counts in OMP_NUM_THREADS, which Node.js doesn't read. Too many browsers made full-page
  // screenshots miss their deadline.
  workers: process.env.CI ? Number(process.env.OMP_NUM_THREADS) || availableParallelism() : undefined,
  forbidOnly: !!process.env.CI,
  // No retries: a test that passes on a second try failed on the same code, and a retry would hide it.
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  snapshotPathTemplate: "tests/e2e/__screenshots__/{projectName}/{arg}{ext}",
  expect: { toMatchSnapshot: { maxDiffPixelRatio: 0.01 } },
  use: {
    baseURL: "http://127.0.0.1:4180",
    trace: "retain-on-failure",
    // A local Chromium may stand in for Playwright's download (CHROMIUM_PATH); CI uses Playwright's own.
    launchOptions: process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] }
      : {},
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  // Each server is ready when its port or health check answers, and a server that exits first fails the run at once. One
  // that stays alive without answering sends no event, so Playwright's own limit of 60 s ends that wait.
  // Context7: /microsoft/playwright, "testConfig.webServer timeout"
  webServer: [
    {
      command: "node tests/e2e/alertmanager.mjs",
      port: 4182,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "./server/portfolio -addr 127.0.0.1:4180 -admin 127.0.0.1:4181",
      url: "http://127.0.0.1:4181/healthz",
      env: { ALERTMANAGER_URL: "http://127.0.0.1:4182" },
      reuseExistingServer: !process.env.CI,
    },
  ],
});
