import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// Live figures come from the cluster's Prometheus in production; tests serve a fixed set so answers are stable.
const LIVE = { machines_online: 4, machines_expected: 4, pods_running: 212, workloads: 87, at: "2026-12-19T00:00:00Z" };

async function open(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.route("**/api/live", (r) => r.fulfill({ json: LIVE }));
  await page.goto("/");
  return errors;
}

test("the page loads with no errors and names Nick", async ({ page }) => {
  const errors = await open(page);
  await expect(page).toHaveTitle(/Nick Davenock/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(errors).toEqual([]);
});

test("security headers are set", async ({ page }) => {
  const res = await page.goto("/");
  const h = res!.headers();
  expect(h["content-security-policy"]).toContain("default-src 'self'");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["cross-origin-opener-policy"]).toBe("same-origin");
});

test("no serious accessibility problems", async ({ page }) => {
  await open(page);
  await page.waitForLoadState("networkidle");
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
});

test("nothing overflows sideways", async ({ page }) => {
  await open(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the live trace names the pod that answered", async ({ page }) => {
  await open(page);
  await expect(page.locator("[data-trace]")).toHaveAttribute("data-state", "live");
  await expect(page.locator("[data-trace-text]")).toContainText("answered by pod");
});

test("the request path explorer works from the keyboard", async ({ page }) => {
  await open(page);
  const first = page.getByRole("tab", { name: /Cloudflare edge/ });
  await first.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("tab", { name: /Cloudflare Tunnel/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: /Cloudflare Tunnel/ })).toBeVisible();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: /This site's pod/ })).toBeFocused();
});

test("asking a question answers from the write-ups", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "What happens when a node dies?" }).click();
  await expect(page.locator("[data-ask-result]")).toContainText("hardware watchdog");
  await page.getByLabel("Your question").fill("How many pods are running right now?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.locator("[data-ask-result]")).toContainText("212 pods are running");
  await page.getByLabel("Your question").fill("favourite pizza topping");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-ask-result]")).toContainText("I don't have a write-up");
});

test("the AI model falls back to keywords when it can't load", async ({ page }) => {
  await page.route("https://huggingface.co/**", (r) => r.abort());
  await open(page);
  await page.getByRole("button", { name: "Turn on the AI model" }).click();
  await expect(page.locator("[data-ask-engine]")).toContainText("couldn't start", { timeout: 30_000 });
  await page.getByRole("button", { name: "How are backups done?" }).click();
  await expect(page.locator("[data-ask-result]")).toContainText("off-site");
});

test("the contact form validates and sends", async ({ page }) => {
  await open(page);
  const form = page.locator("[data-contact]");
  await form.getByRole("button", { name: "Send message" }).click();
  await expect(form.getByRole("status")).toContainText("Enter your name.");
  await expect(form.getByLabel("Your name")).toBeFocused();
  await form.getByLabel("Your name").fill("Ada Lovelace");
  await form.getByLabel("Your email").fill("ada@example.com");
  await form.getByLabel("Message").fill("We have a platform engineering role you'd be great for.");
  // The server drops messages sent faster than a person could type; wait past that.
  await page.waitForTimeout(2600);
  await form.getByRole("button", { name: "Send message" }).click();
  await expect(form.getByRole("status")).toContainText("Sent.");
});

test("an unknown address shows the 404 page", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res!.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page doesn't exist.");
});

test("web vitals are reported to the server", async ({ page }) => {
  const beacons: string[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/api/rum")) beacons.push(r.postData() ?? ""); });
  await open(page);
  await page.waitForLoadState("networkidle");
  await page.getByRole("link", { name: "Get in touch" }).click(); // an interaction, so INP can settle
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => beacons.some((b) => b.includes('"kind":"view"'))).toBe(true);
  await expect.poll(() => beacons.some((b) => b.includes('"name":"TTFB"'))).toBe(true);
});

test("the layout doesn't shift while loading on a slow phone connection", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 300, downloadThroughput: 100_000, uploadThroughput: 50_000 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.addInitScript(() => {
    (window as unknown as { cls: number }).cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!e.hadRecentInput) (window as unknown as { cls: number }).cls += e.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await open(page);
  await page.waitForTimeout(6000);
  expect(await page.evaluate(() => (window as unknown as { cls: number }).cls)).toBeLessThan(0.01);
});

test.describe("visual", () => {
  test("whole page", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page);
    await page.waitForLoadState("networkidle");
    // The fonts use font-display: optional, so a first visit may keep the fallback; the second load uses the cache.
    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot("page.png", {
      fullPage: true,
      mask: [page.locator("[data-trace]"), page.locator(".layer-live"), page.locator(".footer .build")],
    });
  });
});
