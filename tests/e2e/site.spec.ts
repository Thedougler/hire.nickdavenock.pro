import { randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { open } from "./fixtures";

const RESUME = "/Nick-Davenock-resume.pdf";

// Waits for the page to come to rest: the hero's live figure arrived and every finite, time-driven animation and
// transition ended. The figure fades in, and axe reads half-faded text as low contrast. The header's scroll-driven edge
// never finishes, so only animations on the document's clock count.
async function settled(page: Page) {
  await expect(page.locator("[data-now]")).toHaveAttribute("data-state", "live");
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.timeline === document.timeline && a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished),
    ).then(() => undefined),
  );
}

// Waits until everything that arrives after the first paint has, for a page opened with `open`'s own live figure: the
// fonts, then `settled`.
async function loaded(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await settled(page);
}

test("the page loads with no errors and names Nick", async ({ page }) => {
  const errors = await open(page);
  await expect(page).toHaveTitle(/Nick Davenock/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await loaded(page);
  expect(errors).toEqual([]);
});

test("security headers are set", async ({ page }) => {
  const res = await page.goto("/");
  const h = res!.headers();
  expect(h["content-security-policy"]).toContain("default-src 'self'");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["cross-origin-opener-policy"]).toBe("same-origin");
});

test("a shared link has a preview card, and its image is the size the page says", async ({ page, request }) => {
  await open(page);
  const tag = (property: string) => page.locator(`meta[property="${property}"]`);
  // Sites that show the card don't resolve a relative address, so the image's is absolute.
  await expect(tag("og:image")).toHaveAttribute("content", "https://hire.nickdavenock.pro/og.png");
  await expect(tag("og:image:width")).toHaveAttribute("content", "1200");
  await expect(tag("og:image:height")).toHaveAttribute("content", "630");
  await expect(tag("og:image:alt")).toHaveAttribute("content", /^Nick Davenock\. Systems and infrastructure engineer/);
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");

  const image = await request.get("/og.png");
  expect([image.status(), image.headers()["content-type"]]).toEqual([200, "image/png"]);
  // `decode` rejects a damaged image, whose header alone would still give the right size.
  const size = await page.evaluate(async () => {
    const card = new Image();
    card.src = "/og.png";
    await card.decode();
    return [card.naturalWidth, card.naturalHeight];
  });
  expect(size).toEqual([1200, 630]);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`no serious accessibility problems in ${colorScheme}, with the contact form's errors showing`, async ({
    page,
  }) => {
    // The live figure fades in; mid-fade text has less contrast than it settles at, so check the settled page.
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
    await open(page);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Enter your name.")).toBeVisible();
    await loaded(page);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
  });
}

test("blocks settle in as they come into view, and nothing on screen at load waits", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "");
  await expect(page.locator("#hero-title")).toHaveCSS("opacity", "1");
  const heading = page.locator("#contact-title");
  await expect(heading).not.toHaveAttribute("data-shown");
  await expect(heading).toHaveCSS("opacity", "0");
  await heading.scrollIntoViewIfNeeded();
  await expect(heading).toHaveAttribute("data-shown", "reveal");
  await expect(heading).toHaveCSS("opacity", "1");
});

test("with reduced motion, nothing is hidden for a reveal", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await expect(page.locator("html")).not.toHaveAttribute("data-motion");
  await expect(page.locator("#contact-title")).toHaveCSS("opacity", "1");
});

test("nothing overflows sideways, down to 320 px wide", async ({ page }) => {
  await open(page);
  for (const { width, height } of [page.viewportSize()!, { width: 320, height: 640 }]) {
    await page.setViewportSize({ width, height });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `at ${width}`).toBeLessThanOrEqual(0);
  }
});

test("on a phone the first screen holds the summary and both calls to action", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const hero = page.locator("#top");
  await expect(hero.locator(".summary")).toBeInViewport({ ratio: 1 });
  const role = hero.getByRole("link", { name: "Tell me about the role" });
  await expect(role).toBeInViewport({ ratio: 1 });
  await expect(role).toHaveAttribute("href", "#contact");
  const work = hero.getByRole("link", { name: "See my work" });
  await expect(work).toBeInViewport({ ratio: 1 });
  await expect(work).toHaveAttribute("href", "#work");
  await expect(hero.getByRole("link", { name: "hire@nickdavenock.pro" })).toBeInViewport({ ratio: 1 });
  await expect(hero.getByRole("link", { name: "My résumé (PDF)" })).toBeInViewport({ ratio: 1 });
});

test("the hero shows one live figure", async ({ page }) => {
  await open(page);
  await expect(page.locator("#top dd")).toHaveText(["99.94%"]);
  await expect(page.locator("#top dd")).toBeVisible();
});

// Holds the answer of /api/live back, so that a test can see the page before it, until the returned function is called.
async function holdLive(page: Page, answer: { status: number; json: unknown }) {
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route("**/api/live", async (r) => {
    await promise;
    await r.fulfill(answer);
  });
  return resolve;
}

test("the live figure stays hidden when Prometheus can't be reached, and nothing moves", async ({ page }) => {
  const release = await holdLive(page, { status: 503, json: { message: "Live figures are unavailable." } });
  const answered = page.waitForResponse("**/api/live");
  await page.goto("/");
  const work = page.locator("#work");
  const before = await work.boundingBox();
  release();
  await (await answered).finished();
  await expect(page.locator("#top dd")).toBeHidden();
  expect(await work.boundingBox()).toEqual(before);
});

// Also at 360 px, a common phone's width, where a sentence a little longer than the first one takes a second line.
for (const width of [undefined, 360]) {
  test(`the hero says so when the homelab doesn't answer, and nothing moves${width ? `, at ${width} px` : ""}`, async ({
    page,
  }) => {
    if (width) await page.setViewportSize({ width, height: 740 });
    const json = { status: 530, error_code: 1033, cloudflare_error: true };
    const release = await holdLive(page, { status: 530, json });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const served = page.locator("#top [data-served]");
    await expect(served).toHaveText("This page comes from servers in my home.");
    const work = page.locator("#work");
    const before = await work.boundingBox();
    release();
    await expect(served).toHaveText("My home servers aren't answering right now.");
    await expect(page.locator("#top dd")).toBeHidden();
    expect(await work.boundingBox()).toEqual(before);
  });
}

test("a jump to a section lands on text that already shows", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "");
  await expect(page.locator("#skills-title")).toHaveCSS("opacity", "0");
  await page.getByRole("navigation").getByRole("link", { name: "What I do" }).click();
  await expect(
    page.locator(":is(section > .wrap > h2, [data-reveal], [data-reveal-children] > *):not([data-shown])"),
  ).toHaveCount(0);
});

// The answers as the issue gives them, in Nick's words. Without JavaScript, so that they are text in the page itself.
test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("the usual first questions are answered in the page's text, just before the contact form", async ({ page }) => {
    await page.goto("/");
    const section = page.getByRole("region", { name: "Quick answers" });
    await expect(section.getByRole("term")).toHaveText([
      "When can you start?",
      "Would you relocate?",
      "What experience do you have?",
      "How do you use AI?",
    ]);
    const answers = section.getByRole("definition");
    await expect(answers).toHaveText([
      "Two weeks after an offer. I'm looking for full-time work.",
      "Yes. I can also work remotely, hybrid or on-site from Vancouver Island, BC.",
      "I've spent most of my working life in tech sales, customer service and troubleshooting, at stores including The Source, Best Buy and Staples. At home I run my own servers, including the ones that send you this page. Around 2012, I worked in the IT department at Vancouver Island University, rolling out new, more efficient workstations across campus.",
      "For work I can check. Anything that can't be undone waits for me.",
    ]);
    for (const answer of await answers.all()) await expect(answer).toBeVisible();
    await expect(page.locator("section:has(+ #contact)")).toHaveAccessibleName("Quick answers");
  });

  test("the email address is a link and selectable text, on the first screen and beside the form", async ({ page }) => {
    await page.goto("/");
    for (const section of ["#top", "#contact"]) {
      const address = page.locator(section).getByRole("link", { name: "hire@nickdavenock.pro", exact: true });
      if (section === "#contact") await page.locator("#contact").scrollIntoViewIfNeeded();
      await expect(address).toBeInViewport({ ratio: 1 });
      await expect(address).toHaveAttribute("href", "mailto:hire@nickdavenock.pro");
      const selected = await address.evaluate((link) => {
        getSelection()!.selectAllChildren(link);
        return getSelection()!.toString();
      });
      expect(selected).toBe("hire@nickdavenock.pro");
    }
  });
});

test.describe("the résumé, with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("a link on the first screen and one beside the form open it", async ({ page }) => {
    for (const section of ["#top", "#contact"]) {
      await page.goto("/");
      const link = page.locator(section).getByRole("link", { name: /^my résumé \(PDF\)$/i });
      if (section === "#contact") await page.locator("#contact").scrollIntoViewIfNeeded();
      await expect(link).toBeInViewport({ ratio: 1 });
      // Playwright's headless Chromium has no PDF viewer and downloads the file instead of showing it.
      const opened = page.waitForEvent("download");
      await link.click();
      expect((await readFile(await (await opened).path())).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });

  test("the server says it is a PDF to show, not to save", async ({ request }) => {
    const { "content-type": type, "content-disposition": disposition } = (await request.get(RESUME)).headers();
    expect([type, disposition]).toEqual(["application/pdf", undefined]);
  });
});

test("the page has no question box, and asks nothing of a model, GitHub or the request trace, nor for the résumé", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await open(page);
  await page.locator("#ai").scrollIntoViewIfNeeded();
  await page.locator("#contact").scrollIntoViewIfNeeded();
  await loaded(page);
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  expect(
    requests.filter((url) => /huggingface\.co|\.hf\.co|\/api\/(chat|docs|flags|github|trace)|\/prompt\.json/.test(url)),
  ).toEqual([]);
  expect(requests.filter((url) => new URL(url).pathname === RESUME)).toEqual([]);
});

test("the contact form validates and sends", async ({ page }) => {
  await openedAMinuteAgo(page);
  await open(page);
  await useOwnAddress(page.context());
  const form = page.locator("[data-contact]");
  await form.getByRole("button", { name: "Send message" }).click();
  await expect(form.getByLabel("Your name")).toBeFocused();
  await expect(form.getByLabel("Your name")).toHaveAccessibleDescription("Enter your name.");
  await expect(form.getByLabel("Message")).toHaveAccessibleDescription("Write a message of at least 10 characters.");
  await form.getByLabel("Your name").fill("Ada Lovelace");
  await expect(form.getByText("Enter your name.")).toBeHidden();
  await form.getByLabel("Your email").fill("ada@example.com");
  await form.getByLabel("Message").fill("We have a platform engineering role you'd be great for.");
  await form.getByRole("button", { name: "Send message" }).click();
  await expect(form.getByRole("status")).toHaveText("Thanks, your message is on its way. I'll reply by email.");
});

test("a failed send keeps the message, keeps focus and can be retried", async ({ page }) => {
  await openedAMinuteAgo(page);
  await open(page);
  await useOwnAddress(page.context());
  const form = page.locator("[data-contact]");
  const submit = form.getByRole("button", { name: "Send message" });
  await form.getByLabel("Your name").fill("Ada Lovelace");
  await form.getByLabel("Your email").fill("ada@example.com");
  await form.getByLabel("Message").fill("We have a platform engineering role. simulate relay failure");
  await form.getByLabel("Message").focus();
  await page.keyboard.press("Tab");
  await expect(submit).toBeFocused();
  await page.keyboard.press("Enter");
  const status = form.getByRole("status");
  await expect(status).toHaveText(
    "Your message didn't send. Please try again in a few minutes. You can also email me at hire@nickdavenock.pro.",
  );
  await expect(submit).toBeFocused();
  await expect(form.getByLabel("Your name")).toHaveValue("Ada Lovelace");
  await expect(form.getByLabel("Your email")).toHaveValue("ada@example.com");
  await expect(form.getByLabel("Message")).toHaveValue("We have a platform engineering role. simulate relay failure");
  expect(page.url()).not.toContain("Ada");
  expect(page.url()).not.toContain("ada@example.com");
  await form.getByLabel("Message").fill("We have a platform engineering role you'd be great for.");
  await submit.click();
  await expect(status).toHaveText("Thanks, your message is on its way. I'll reply by email.");
});

test("without JavaScript a failed send shows the filled-in form and can be retried", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL: test.info().project.use.baseURL });
  await useOwnAddress(context);
  const page = await context.newPage();
  try {
    await page.goto("/#contact");
    const form = page.locator("[data-contact]");
    await form.getByLabel("Your name").fill("Ada Lovelace");
    await form.getByLabel("Your email").fill("ada@example.com");
    await form.getByLabel("Message").fill("We have a platform engineering role. simulate relay failure");
    await form.getByRole("button", { name: "Send message" }).click();
    expect(page.url()).not.toMatch(/\/sent\/?$/);
    const alert = page.getByRole("alert");
    await expect(alert).toHaveText(
      "Your message didn't send. Please try again in a few minutes. You can also email me at hire@nickdavenock.pro.",
    );
    await expect(alert.getByRole("link")).toHaveAttribute("href", "mailto:hire@nickdavenock.pro");
    await expect(page.getByLabel("Your name")).toHaveValue("Ada Lovelace");
    await expect(page.getByLabel("Your email")).toHaveValue("ada@example.com");
    await expect(page.getByLabel("Message")).toHaveValue("We have a platform engineering role. simulate relay failure");
    const home = await page.getByRole("link", { name: "Back to the home page" }).boundingBox();
    expect(home!.height).toBeGreaterThanOrEqual(24);
    await page.getByLabel("Message").fill("We have a platform engineering role you'd be great for.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page).toHaveURL(/\/sent\/?$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Message sent.");
    await expect(page.getByText("Thanks, your message is on its way. I'll reply by email.")).toBeVisible();
  } finally {
    await context.close();
  }
});

// The server refuses a message sent sooner after the form appeared than a person could type it (minFillTime in
// server/contact.go). The form reports when it appeared by the page's clock, so that clock reads a minute ago.
// Context7: /microsoft/playwright, "clock.setFixedTime"
async function openedAMinuteAgo(page: Page) {
  await page.clock.setFixedTime(Date.now() - 60_000);
}

// The server rate-limits each address and the two projects share one server, so every context sends from an address of
// its own: a random one per run, so a rerun inside the limit's window is not counted against an earlier run.
async function useOwnAddress(context: BrowserContext) {
  const octet = () => randomInt(1, 255);
  await context.setExtraHTTPHeaders({ "Cf-Connecting-Ip": `10.${octet()}.${octet()}.${octet()}` });
}

test("an unknown address shows the 404 page", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res!.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page doesn't exist.");
});

test("web vitals are reported to the server", async ({ page }) => {
  const beacons: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/rum")) beacons.push(r.postData() ?? "");
  });
  await open(page);
  await expect.poll(() => beacons.some((b) => b.includes('"kind":"view"'))).toBe(true);
  await page.getByRole("link", { name: "Tell me about the role" }).click(); // an interaction, so INP can settle
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => beacons.some((b) => b.includes('"name":"TTFB"'))).toBe(true);
});

test("the layout doesn't shift while loading on a slow phone connection", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 300,
    downloadThroughput: 100_000,
    uploadThroughput: 50_000,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.addInitScript(() => {
    let cls = 0;
    const add = (entries: PerformanceEntryList) => {
      for (const e of entries as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!e.hadRecentInput) cls += e.value;
      }
    };
    const observer = new PerformanceObserver((list) => add(list.getEntries()));
    observer.observe({ type: "layout-shift", buffered: true });
    // A shift is reported with the frame that paints it, so the total is read once a frame has been painted.
    (window as unknown as { cls: () => Promise<number> }).cls = async () => {
      for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
      add(observer.takeRecords());
      return cls;
    };
  });
  await open(page);
  await loaded(page);
  expect(await page.evaluate(() => (window as unknown as { cls: () => Promise<number> }).cls())).toBeLessThan(0.01);
});

test.describe("visual", () => {
  test("whole page", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    // The font uses font-display: optional, so a busy runner can miss its ~100 ms window and keep the fallback, which
    // wraps differently (the phone page grows 295 px). The screenshot is of the layout, not the loading policy, so it
    // asks for the font with `block`, which waits for it.
    await page.route("/", async (route) => {
      const res = await route.fetch();
      const html = await res.text();
      if (!html.includes("font-display:optional")) throw new Error("the page no longer sets font-display:optional");
      const headers = { ...res.headers() };
      delete headers["content-encoding"];
      delete headers["content-length"];
      await route.fulfill({
        status: res.status(),
        headers,
        body: html.replace("font-display:optional", "font-display:block"),
      });
    });
    await open(page);
    await loaded(page);
    // One screenshot of the page at rest, compared with the baseline. `toHaveScreenshot` instead shoots until two
    // consecutive shots match within its 5 s expect timeout; a full-page shot on a CPU-starved runner took longer than
    // that and failed a page that had not changed (CI run 50687415411, passed on retry). The page's own signals above
    // say when it is at rest, so the comparison waits on nothing else.
    const shot = await page.screenshot({
      fullPage: true,
      // As toHaveScreenshot shoots by default, so the baselines stay the same images.
      animations: "disabled",
      caret: "hide",
      scale: "css",
    });
    expect(shot).toMatchSnapshot("page.png");
  });
});
