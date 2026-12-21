import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// Live figures come from the cluster's Prometheus in production; tests serve a fixed set so answers are stable. The
// Hugging Face Hub is blocked, so the model that starts loading near the Ask section fails fast and answers stay on
// keyword matching; model.spec.ts covers the real model.
const LIVE = {
  machines_online: 4, machines_expected: 4, pods_running: 212, workloads: 87,
  uptime_7d_ratio: 0.9994, check_response_seconds: 0.038, deploys_day: 12, ci_jobs_day: 140, pull_requests_merged: 2213,
  at: "2026-12-19T00:00:00Z",
};

async function open(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.route("**/api/live", (r) => r.fulfill({ json: LIVE }));
  await page.route("https://huggingface.co/**", (r) => r.abort());
  await page.goto("/");
  return errors;
}

// Waits for the page to come to rest: the trace lit up and every finite, time-driven animation and transition ended.
// The hero's trace sentence fades in after it arrives, and axe reads half-faded text as low contrast. The header's
// scroll-driven edge never finishes, so only animations on the document's clock count.
async function settled(page: Page) {
  await expect(page.locator("[data-trace]")).toHaveAttribute("data-state", "live");
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.timeline === document.timeline && a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished),
    ).then(() => undefined),
  );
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
  // Live figures fade in; mid-fade text has less contrast than it settles at, so check the settled page.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await page.waitForLoadState("networkidle");
  await settled(page);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
});

test("nothing overflows sideways", async ({ page }) => {
  await open(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the live trace names the pod that answered, in the hero and along the route", async ({ page }) => {
  await open(page);
  const hero = page.locator("[data-trace]");
  await expect(hero).toHaveAttribute("data-state", "live");
  await expect(hero).toContainText("Your browser just reached pod");
  await expect(hero.locator('[data-value="pod"]')).not.toBeEmpty();
  const route = page.locator("[data-route]");
  await expect(route, "the route waits until it is on screen").not.toHaveAttribute("data-state", "live");
  await route.scrollIntoViewIfNeeded();
  await expect(route).toHaveAttribute("data-state", "live");
  await expect(route.locator('[data-value="pod"]')).not.toBeEmpty();
  await expect(route.locator("[data-timing]")).toContainText("The server answered in");
});

test("the homelab shows its live reliability figures", async ({ page }) => {
  await open(page);
  const stats = page.locator("[data-stats]");
  await expect(stats).toBeVisible();
  await expect(stats.locator('[data-stat="uptime"] dd')).toHaveText("99.94%");
  await expect(stats.locator('[data-stat="prs"] dd')).toHaveText("2,213");
});

test("the live figures stay hidden when the cluster can't be reached", async ({ page }) => {
  await page.route("**/api/live", (r) => r.fulfill({ status: 503, json: { message: "Live figures are unavailable." } }));
  await page.goto("/");
  await expect(page.locator("[data-trace]")).toHaveAttribute("data-state", "live");
  await expect(page.locator("[data-stats]")).toBeHidden();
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

test("the language model stays hidden unless its feature flag is on", async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-model="generate"]')).toBeHidden();
  await page.goto("/?llm=on");
  await expect(page.locator('[data-model="generate"]')).toBeVisible();
  await page.goto("/");
  await expect(page.locator('[data-model="generate"]'), "the flag is remembered").toBeVisible();
  await page.goto("/?llm=off");
  await expect(page.locator('[data-model="generate"]')).toBeHidden();
});

test("the AI model falls back to keywords when it can't load", async ({ page }) => {
  await open(page);
  await page.locator("#ask").scrollIntoViewIfNeeded();
  await expect(page.locator('[data-model="embed"] [data-state]')).toContainText("Couldn't start", { timeout: 30_000 });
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
    // The font uses font-display: optional, so a busy runner can miss its ~100 ms window and keep the fallback, which
    // wraps differently (the phone page grows 295 px). The snapshot is of the layout, not the loading policy, so it
    // asks for the font with `block`, which waits for it.
    await page.route("/", async (route) => {
      const res = await route.fetch();
      const html = await res.text();
      if (!html.includes("font-display:optional")) throw new Error("the page no longer sets font-display:optional");
      const headers = { ...res.headers() };
      delete headers["content-encoding"];
      delete headers["content-length"];
      await route.fulfill({ status: res.status(), headers, body: html.replace("font-display:optional", "font-display:block") });
    });
    await open(page);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot("page.png", {
      fullPage: true,
      mask: [
        page.locator("[data-trace]"), page.locator("[data-route] [data-value]"), page.locator("[data-timing]"),
        page.locator("[data-commit]"), page.locator('[data-model="embed"]'),
      ],
    });
  });
});
