import { test, expect } from "@playwright/test";
import { GITHUB, LIVE } from "./fixtures";

// The real in-browser model, end to end: it downloads from the Hugging Face Hub (about 35 MB) and runs on the
// WebAssembly backend, since CI browsers have no GPU. The WebGPU path uses the same code with another device; the
// fallback from WebGPU to WebAssembly is covered by the worker's try/catch and by the keyword fallback test.
test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");

test("the AI model loads by itself near the AI section and answers by meaning", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one size is enough for the model");
  test.setTimeout(180_000);
  const logs: string[] = [];
  page.on("console", (m) => logs.push(`${m.type()}: ${m.text()}`));
  page.on("requestfailed", (r) => logs.push(`request failed: ${r.url()} ${r.failure()?.errorText}`));
  await page.route("**/api/live", (r) => r.fulfill({ json: LIVE }));
  await page.route("**/api/github", (r) => r.fulfill({ json: GITHUB }));
  await page.goto("/");
  await page.locator("#ai").scrollIntoViewIfNeeded();
  await expect(page.locator('[data-model="embed"] [data-state]'), logs.join("\n")).toContainText("Running on your", { timeout: 150_000 });
  // No keyword matches any passage: only a model that understands meaning finds the languages I write.
  await page.getByLabel("Your question").fill("Which tongues do you speak as a developer?");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-ask-result] .answer-topic")).toHaveText("Languages");
});
