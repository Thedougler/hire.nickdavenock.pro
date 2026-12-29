import type { Page } from "@playwright/test";

// What the page reads of /api/live, frozen so every browser test sees the same page.
const LIVE = { uptime_7d_ratio: 0.9994 };

// The live figure is queried in production; tests serve a fixed one so the page is the same.
export async function open(page: Page, path = "/") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.route("**/api/live", (r) => r.fulfill({ json: LIVE }));
  await page.goto(path);
  return errors;
}
