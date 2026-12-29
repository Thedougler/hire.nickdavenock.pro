import { randomInt } from "node:crypto";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { person } from "../../src/data/site";
import { ask, GITHUB, open, settledModel, turnOnModel } from "./fixtures";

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

// Waits until everything that arrives after the first paint has, for a page opened with `open`'s own feeds: what the
// trace and the two feeds fill in, the fonts, then `settled`.
async function loaded(page: Page) {
  await expect(page.locator("[data-route]")).toHaveAttribute("data-via", /./);
  await expect(page.locator('[data-stats] [data-stat="commits"]')).toBeAttached();
  await expect(page.locator('#work li:has(a[href$="pull/134"])')).toContainText(/\bopen\b/i);
  await expect(page.locator("[data-projects] h3")).toHaveCount(2);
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

test("no serious accessibility problems", async ({ page }) => {
  // Live figures fade in; mid-fade text has less contrast than it settles at, so check the settled page.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await loaded(page);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
});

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

test("nothing overflows sideways", async ({ page }) => {
  await open(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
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
});

test("the route names the pod that answered", async ({ page }) => {
  await open(page);
  const route = page.locator("[data-route]");
  await expect(route, "the route waits until it is on screen").not.toHaveAttribute("data-state", "live");
  await route.scrollIntoViewIfNeeded();
  await expect(route).toHaveAttribute("data-state", "live");
  await expect(route.locator('[data-value="pod"]')).not.toBeEmpty();
  await expect(route.locator("[data-timing]")).toContainText("The server answered in");
});

test("on a Cloudflare visit the edge panel names the data centre the trace reports", async ({ page }) => {
  await page.route("**/api/trace", (r) =>
    r.fulfill({ json: { pod: "portfolio-7d9f", edge: "YVR", nodes: 4, serverMicros: 42 } }),
  );
  await open(page);
  const route = page.locator("[data-route]");
  await route.scrollIntoViewIfNeeded();
  await expect(route).toHaveAttribute("data-state", "live");
  const edgePanel = page.locator("#hop-panel-edge");
  await expect(edgePanel).toBeVisible();
  await expect(edgePanel).toContainText("YVR");
});

test("on a direct visit no route panel says the request went through Cloudflare", async ({ page }) => {
  await page.route("**/api/trace", (r) =>
    r.fulfill({ json: { pod: "portfolio-7d9f", edge: null, nodes: 4, serverMicros: 42 } }),
  );
  await open(page);
  const route = page.locator("[data-route]");
  await route.scrollIntoViewIfNeeded();
  await expect(route).toHaveAttribute("data-state", "live");
  await expect(route.locator('[data-value="edge"]')).toHaveText("Not used");
  const throughCloudflare = /your (browser|request) (reached|passed|went|travelled|came)/i;
  await expect(page.locator("#hop-panel-edge")).not.toContainText(throughCloudflare);
  await expect(page.locator("#hop-panel-tunnel")).not.toContainText(throughCloudflare);
});

test("without a trace the route says it is a generic example, not this visit's path", async ({ page }) => {
  await page.route("**/api/trace", (r) => r.fulfill({ status: 503, json: { message: "The trace is unavailable." } }));
  const traced = page.waitForResponse("**/api/trace");
  await open(page);
  await traced;
  const route = page.locator("[data-route]");
  await route.scrollIntoViewIfNeeded();
  const values = route.locator("[data-value]");
  expect(await values.count()).toBeGreaterThan(0);
  for (const value of await values.all()) await expect(value).toHaveText("");
  await expect(route).toContainText(/example/i, { useInnerText: true });
  await expect(page.locator("#hop-panel-edge")).not.toContainText("Your browser reached");
});

test("the hero shows one live figure, and my lab the others with the year's output on GitHub", async ({ page }) => {
  await open(page);
  await expect(page.locator("#top dd")).toHaveText(["99.94%"]);
  await expect(page.locator("#top dd")).toBeVisible();
  const stats = page.locator("[data-stats]");
  await expect(stats).toBeVisible();
  await expect(stats.locator('[data-stat="response"] dd')).toHaveText("38 ms");
  await expect(stats.locator('[data-stat="commits"] dd')).toHaveText("17,572");
});

test("projects are my pinned repositories and my pull requests upstream", async ({ page }) => {
  await open(page);
  const list = page.locator("[data-projects]");
  // The featured pull requests (#408, #134) are shown in the case studies, so the list does not repeat them.
  await expect(list.locator("h3")).toHaveText(["hob", "example/widget"]);
  await list.locator("summary", { hasText: "example/widget" }).click();
  await expect(list).toContainText("Merged into example/widget, a project with 12 stars, on 20 November 2026.");
  await expect(list.getByRole("link", { name: "The pull request on GitHub" })).toHaveAttribute("href", /pull\/7$/);
});

test("the featured pull requests show their live state in their case studies", async ({ page }) => {
  // #134 is merged in this feed, so its state can only come from /api/github; #408 keeps the fixture's OPEN state.
  const feed = {
    ...GITHUB,
    upstream: GITHUB.upstream.map((u) =>
      u.url.endsWith("/pull/134") ? { ...u, state: "MERGED", mergedAt: "2026-12-18T00:00:00Z" } : u,
    ),
  };
  await open(page, "/", (r) => r.fulfill({ json: feed }));
  const pr408 = page.locator("#work article").filter({ has: page.locator('a[href$="pull/408"]') });
  await expect(pr408, "the case study that links #408").toHaveCount(1);
  await expect(pr408).toContainText("Open since 10 December 2026");
  const pr134 = page.locator('#work li:has(a[href$="pull/134"])');
  await expect(pr134, "the example that links #134").toHaveCount(1);
  await expect(pr134).toContainText(/\bmerged\b/i);
});

test("a delayed feed moves nothing in the curated work section, and the featured pull requests stay out of the list", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  let release!: () => void;
  const feed = new Promise<void>((resolve) => (release = resolve));
  await open(page, "/", async (r) => {
    await feed;
    await r.fulfill({ json: GITHUB });
  });
  const articles = page.locator("#work article");
  await expect(articles).toHaveCount(4);
  const measure = () =>
    page.evaluate(() => {
      const top = document.querySelector("#work")!.getBoundingClientRect().top;
      const items = [...document.querySelectorAll("#work article")];
      return {
        hrefs: items.map((a) => a.querySelector("a")?.getAttribute("href") ?? ""),
        tops: items.map((a) => a.querySelector("h2, h3, h4")!.getBoundingClientRect().top - top),
      };
    });
  const before = await measure();
  release();
  await expect(page.locator('#work li:has(a[href$="pull/134"])')).toContainText(/\bopen\b/i);
  await expect(page.locator("[data-projects] h3")).toHaveText(["hob", "example/widget"]);
  const after = await measure();
  expect(after.hrefs).toEqual(before.hrefs);
  const drift = after.tops.map((t, i) => Math.abs(t - before.tops[i]));
  expect(Math.max(...drift)).toBeLessThanOrEqual(1);
  await expect(page.locator('[data-projects] a[href$="pull/408"]')).toHaveCount(0);
  await expect(page.locator('[data-projects] a[href$="pull/134"]')).toHaveCount(0);
});

test("the live figures stay hidden when the cluster can't be reached, and nothing moves", async ({ page }) => {
  let release!: () => void;
  const answer = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/live", async (r) => {
    await answer;
    await r.fulfill({ status: 503, json: { message: "Live figures are unavailable." } });
  });
  const answered = page.waitForResponse("**/api/live");
  await page.goto("/");
  const work = page.locator("#work");
  const before = await work.boundingBox();
  release();
  await (await answered).finished();
  await expect(page.locator("#top dd")).toBeHidden();
  await expect(page.locator("[data-stats]")).toBeHidden();
  expect(await work.boundingBox()).toEqual(before);
});

test("with GitHub unavailable, my lab's figures don't name it as their source", async ({ page }) => {
  await open(page, "/", (r) => r.fulfill({ status: 503, json: { message: "GitHub is unavailable." } }));
  const source = page.locator("[data-stats] .source");
  await expect(source.getByRole("link", { name: "my public dashboard" })).toBeVisible();
  await expect(source.getByRole("link", { name: "GitHub" })).toBeHidden();
});

test("a jump to a section lands on text that already shows", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "");
  await expect(page.locator("#homelab-title")).toHaveCSS("opacity", "0");
  await page.getByRole("navigation").getByRole("link", { name: "My lab" }).click();
  await expect(
    page.locator(":is(section > .wrap > h2, [data-reveal], [data-reveal-children] > *):not([data-shown])"),
  ).toHaveCount(0);
});

test("with GitHub unavailable, its questions say so, offer no hand-off and render no chips", async ({ page }) => {
  await page.route("**/api/flags*", (r) => r.fulfill({ json: { clusterLlm: true, clusterModel: "qwen3-4b" } }));
  await open(page, "/", (r) => r.fulfill({ status: 503, json: { message: "GitHub is unavailable." } }));
  await expect(page.getByRole("radio", { name: "On my cluster" })).toBeVisible();
  const result = page.locator("[data-ask-result]");
  await page.getByLabel("Your question").fill("How much do you commit?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(result.getByRole("link", { name: /GitHub/ })).toHaveAttribute("href", person.github);
  await expect(result.getByRole("button")).toHaveCount(0);
  await expect(result).not.toContainText(/\d+ pods/);
  await page.getByLabel("Your question").fill("What languages do you write?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(result.getByRole("link", { name: /GitHub/ })).toHaveAttribute("href", person.github);
  await expect(result.getByRole("button")).toHaveCount(0);
  await expect(result).not.toContainText("No figure answers");
  await expect(page.locator("[data-suggest]", { hasText: "How much do you commit?" })).toHaveCount(0);
  await expect(page.locator("[data-suggest]", { hasText: "What languages do you write?" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "How many pods are running right now?" })).toBeVisible();
});

test("a delayed GitHub feed shows Still loading, and a later question takes precedence over it", async ({ page }) => {
  let release!: () => void;
  const feed = new Promise<void>((resolve) => (release = resolve));
  await open(page, "/", async (r) => {
    await feed;
    await r.fulfill({ json: GITHUB });
  });
  const result = page.locator("[data-ask-result]");
  await page.getByLabel("Your question").fill("How much do you commit?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(result).toContainText("Still loading");
  await page.getByLabel("Your question").fill("How many pods are running right now?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(result).toContainText("Right now 212 pods are running across 87 workloads.");
  release();
  await expect(page.locator('[data-stat="commits"] dd')).toHaveText("17,572");
  await expect(result).toContainText("Right now 212 pods are running across 87 workloads.");
  await expect(result).not.toContainText("17,572");
  await page.getByLabel("Your question").fill("How much do you commit?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(result).toContainText("In the last year on GitHub I made 17,572 commits");
});

test("a question asked while GitHub loads is answered when it arrives, and its example is offered only then", async ({
  page,
}) => {
  let release!: () => void;
  const feed = new Promise<void>((resolve) => (release = resolve));
  await open(page, "/", async (r) => {
    await feed;
    await r.fulfill({ json: GITHUB });
  });
  const result = page.locator("[data-ask-result]");
  await expect(page.getByRole("button", { name: "How often do you deploy?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "How much do you commit?" })).toBeHidden();
  await page.getByLabel("Your question").fill("How much do you commit?");
  await page.keyboard.press("Enter");
  await expect(result).toContainText("Still loading");
  release();
  await expect(result).toContainText("In the last year on GitHub I made 17,572 commits");
  await expect(page.getByRole("button", { name: "How much do you commit?" })).toBeVisible();
});

// Counts what the page asks of the Hugging Face Hub, where the embedding model comes from.
function hubRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith("https://huggingface.co/")) urls.push(r.url());
  });
  return urls;
}

test("the embedding model loads only for a question no keyword answers", async ({ page }) => {
  const downloads = hubRequests(page);
  await open(page);
  await page.locator("#ai").scrollIntoViewIfNeeded();
  const result = page.locator("[data-ask-result]");
  await page.getByRole("button", { name: "Are you open to relocating?" }).click();
  await expect(result).toContainText("Remote, hybrid or on-site, and open to relocating.");
  await page.getByRole("button", { name: "What languages do you write?" }).click();
  await expect(result).toContainText("written mostly in TypeScript (2)");
  expect(downloads).toEqual([]);
  await ask(page, "favourite pizza topping");
  await expect.poll(() => downloads.length).toBeGreaterThan(0);
});

test("under the browser model's heading too, an unmatched question loads the embedding model; under the cluster's it doesn't", async ({
  page,
}) => {
  // On the navigator itself, so that it wins over the prototype's getter, which `open` sets to hide WebGPU.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "gpu", { get: () => ({ requestAdapter: async () => ({}) }) }),
  );
  await page.route("**/api/flags*", (r) => r.fulfill({ json: { clusterLlm: true, clusterModel: "qwen3-4b" } }));
  await page.route("**/api/chat", (r) =>
    r.fulfill({
      headers: { "content-type": "text/event-stream" },
      body: 'data: {"t":"Margherita."}\n\nevent: done\ndata: {"tokens":2,"ms":600}\n\n',
    }),
  );
  const downloads = hubRequests(page);
  await open(page);
  await page.getByRole("radio", { name: "On my cluster" }).check();
  await ask(page, "favourite pizza topping");
  await expect(page.locator("[data-ask-result] .answer-text")).toHaveText("Margherita.");
  expect(downloads).toEqual([]);
  await page.getByRole("radio", { name: "In your browser" }).check();
  await expect.poll(() => downloads.length).toBeGreaterThan(0);
});

test("with Save-Data on, only its button loads the embedding model", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: true }) }),
  );
  const downloads = hubRequests(page);
  await open(page);
  await ask(page, "favourite pizza topping");
  await expect(page.locator("[data-ask-result]")).toContainText("No figure answers");
  await expect(page.locator('[data-model="embed"] [data-state]')).toHaveText(/^Matches meaning/);
  expect(downloads).toEqual([]);
  await turnOnModel(page);
  await expect(await settledModel(page)).toContainText("Couldn't start");
});

test("the request path explorer works from the keyboard", async ({ page }) => {
  await open(page);
  const first = page.getByRole("tab", { name: /Cloudflare edge/ });
  await first.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("tab", { name: /Cloudflare Tunnel/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: /Cloudflare Tunnel/ })).toBeVisible();
  for (const [key, hop] of [
    ["End", "pod"],
    ["ArrowRight", "edge"],
    ["ArrowLeft", "pod"],
    ["ArrowUp", "gateway"],
    ["Home", "edge"],
  ]) {
    await page.keyboard.press(key);
    await expect(page.locator(`#hop-${hop}`), key).toBeFocused();
    await expect(page.locator('[data-route] [aria-selected="true"]')).toHaveId(`hop-${hop}`);
    await expect(page.locator("[data-route] [role=tabpanel]:visible")).toHaveId(`hop-panel-${hop}`);
  }
});

for (const [visit, edge, lit] of [
  ["Cloudflare", "YVR", ["edge", "tunnel", "gateway", "pod"]],
  ["direct", null, ["gateway", "pod"]],
] as const) {
  test(`with reduced motion, a ${visit} visit lights only the hops it used, at once`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/api/trace", (r) =>
      r.fulfill({ json: { pod: "portfolio-7d9f", edge, nodes: 4, serverMicros: 42 } }),
    );
    await open(page);
    const route = page.locator("[data-route]");
    await route.scrollIntoViewIfNeeded();
    await expect(route).toHaveAttribute("data-state", "live");
    await settled(page);
    const green = await route.locator(".origin .led").evaluate((el) => getComputedStyle(el).backgroundColor);
    const hops = await route.getByRole("tab").evaluateAll((tabs) =>
      tabs.map((tab) => {
        const led = getComputedStyle(tab.querySelector(".led")!);
        return {
          id: tab.id.replace("hop-", ""),
          colour: led.backgroundColor,
          seconds: parseFloat(led.animationDuration),
        };
      }),
    );
    expect(hops.filter((h) => h.colour === green).map((h) => h.id)).toEqual(lit);
    expect(Math.max(...hops.map((h) => h.seconds))).toBeLessThanOrEqual(0.001);
  });
}

test("the lookup answers from live data, word for word, and says when no figure answers", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "How many pods are running right now?" }).click();
  await expect(page.locator("[data-ask-result]")).toContainText("Right now 212 pods are running across 87 workloads.");
  await page.getByLabel("Your question").fill("How much do you commit?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.locator("[data-ask-result]")).toContainText("In the last year on GitHub I made 17,572 commits");
  await page.getByLabel("Your question").fill("How are backups done?");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-ask-result]")).toContainText('No figure answers "How are backups done?"');
});

test("in a browser without WebGPU and with the cluster's flag off, only the lookup shows", async ({ page }) => {
  const flags = page.waitForResponse("**/api/flags*");
  await open(page);
  await (await flags).finished();
  // The page has read its answer by the time a later request of its own has been answered.
  await page.evaluate(() => fetch("/api/flags").then((r) => r.json()));
  await expect(page.locator('[data-panel="lookup"]')).toBeVisible();
  await expect(page.locator("[data-modes]")).toBeHidden();
  await expect(page.locator('[data-panel="cluster"]')).toBeHidden();
});

test("a how question the lookup can't answer is handed to a language model", async ({ page }) => {
  await page.route("**/api/flags*", (r) => r.fulfill({ json: { clusterLlm: true, clusterModel: "qwen3-4b" } }));
  await page.route("**/api/chat", (r) =>
    r.fulfill({
      headers: { "content-type": "text/event-stream" },
      body: 'data: {"t":"Longhorn backs up every volume."}\n\nevent: done\ndata: {"tokens":6,"ms":600}\n\n',
    }),
  );
  await open(page);
  await expect(page.locator('[data-mode="cluster"]')).toBeVisible();
  await page.getByLabel("Your question").fill("How are backups done?");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Ask the model on my cluster" }).click();
  await expect(page.getByRole("radio", { name: "On my cluster" })).toBeChecked();
  await expect(page.locator("[data-ask-result] .answer-text")).toHaveText("Longhorn backs up every volume.");
});

test("the cluster's language model appears once its flag is on, for a preview visitor first, and streams answers", async ({
  page,
}) => {
  const flagRequests: string[] = [];
  await page.route("**/api/flags*", (r) => {
    flagRequests.push(r.request().url());
    return r.fulfill({ json: { clusterLlm: true, clusterModel: "qwen3-4b" } });
  });
  await page.route("**/api/chat", (r) =>
    r.fulfill({
      headers: { "content-type": "text/event-stream" },
      body: 'data: {"t":"Longhorn backs up "}\n\ndata: {"t":"every volume."}\n\nevent: done\ndata: {"tokens":2,"ms":800}\n\n',
    }),
  );
  await open(page);
  await page.goto("/?preview=on");
  await expect.poll(() => flagRequests.some((u) => u.endsWith("?preview=1"))).toBe(true);
  await page.getByRole("radio", { name: "On my cluster" }).check();
  await expect(page.locator('[data-panel="cluster"] [data-cluster-model]')).toHaveText("qwen3-4b");
  await page.getByRole("button", { name: "How many pods are running right now?" }).click();
  await expect(page.locator("[data-ask-result] .answer-text")).toHaveText("Longhorn backs up every volume.");
  await expect(page.locator("[data-ask-result] .answer-meta")).toHaveText(
    "Written by qwen3-4b on my cluster in 0.8 s, 2.5 tokens a second",
  );
  // Scroll motion fades blocks in; check them settled, as the page-wide accessibility test does.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const results = await new AxeBuilder({ page })
    .include("[data-ask]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
});

test("the AI model falls back to keywords when it can't load", async ({ page }) => {
  await open(page);
  await page.locator("#ai").scrollIntoViewIfNeeded();
  await turnOnModel(page);
  await expect(await settledModel(page)).toContainText("Couldn't start");
  await page.getByRole("button", { name: "What's the uptime this week?" }).click();
  await expect(page.locator("[data-ask-result]")).toContainText("99.94% of service checks passed");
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
  await expect(status).toHaveText("Your message didn't send. Please try again in a few minutes.");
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
    await expect(alert).toHaveText("Your message didn't send. Please try again in a few minutes.");
    await expect(page.getByLabel("Your name")).toHaveValue("Ada Lovelace");
    await expect(page.getByLabel("Your email")).toHaveValue("ada@example.com");
    await expect(page.getByLabel("Message")).toHaveValue("We have a platform engineering role. simulate relay failure");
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
      mask: [
        page.locator("[data-route] [data-value]"),
        page.locator("[data-timing]"),
        page.locator("[data-commit]"),
        page.locator('[data-model="embed"]'),
      ],
    });
    expect(shot).toMatchSnapshot("page.png");
  });
});
