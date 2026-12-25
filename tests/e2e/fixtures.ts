import { expect, type Locator, type Page, type Route } from "@playwright/test";

// What /api/live and /api/github answer in production, frozen so every browser test sees the same page.
export const LIVE = {
  machines_online: 4,
  machines_expected: 4,
  pods_running: 212,
  workloads: 87,
  uptime_7d_ratio: 0.9994,
  check_response_seconds: 0.038,
  deploys_day: 12,
  ci_jobs_day: 140,
  pull_requests_merged: 2213,
  at: "2026-12-19T00:00:00Z",
};

export const GITHUB = {
  at: "2026-12-21T00:00:00Z",
  contributions: { total: 25088, commits: 17572, pullRequests: 3008, issues: 4448 },
  repositories: [
    {
      owner: "Thedougler",
      name: "portfolio",
      description:
        "Nick Davenock's portfolio site: an Astro page in a small Go server, run on his homelab's K3s cluster.",
      language: "TypeScript",
      pushedAt: "2026-12-21T02:00:00Z",
      private: true,
    },
    {
      owner: "hobvtt",
      name: "hob",
      description: "A ridiculously adaptable virtual tabletop.",
      language: "TypeScript",
      pushedAt: "2026-12-21T01:00:00Z",
      private: false,
      url: "https://github.com/hobvtt/hob",
      summary: "An infinitely extendable, self-hosted virtual tabletop for people who take make-believe seriously.",
    },
    {
      owner: "Thedougler",
      name: "homelab-ops",
      description: "Agent-operated homelab control repo.",
      language: "Python",
      pushedAt: "2026-12-20T00:00:00Z",
      private: true,
    },
  ],
  pinned: [
    {
      owner: "hobvtt",
      name: "hob",
      description: "A ridiculously adaptable virtual tabletop.",
      language: "TypeScript",
      pushedAt: "2026-12-21T01:00:00Z",
      private: false,
      url: "https://github.com/hobvtt/hob",
      summary: "An infinitely extendable, self-hosted virtual tabletop for people who take make-believe seriously.",
    },
  ],
  upstream: [
    {
      repo: "medik8s/self-node-remediation",
      title: "Don't re-fence a node that already rebooted for its SNR",
      url: "https://github.com/medik8s/self-node-remediation/pull/408",
      state: "OPEN",
      createdAt: "2026-12-10T00:00:00Z",
      mergedAt: null,
      stars: 150,
    },
    {
      repo: "FairwindsOps/controller-utils",
      title: "Keep a controller's probe timeouts when its chart renders",
      url: "https://github.com/FairwindsOps/controller-utils/pull/134",
      state: "OPEN",
      createdAt: "2026-11-02T00:00:00Z",
      mergedAt: null,
      stars: 80,
    },
    {
      repo: "example/widget",
      title: "Add a dark-mode toggle",
      url: "https://github.com/example/widget/pull/7",
      state: "MERGED",
      createdAt: "2026-11-15T00:00:00Z",
      mergedAt: "2026-11-20T00:00:00Z",
      stars: 12,
    },
  ],
};

// The live figures and my GitHub account are queried in production; tests serve a fixed set so answers are stable.
// The Hugging Face Hub is blocked, so the embedding model fails fast when a test turns it on, and answers stay on
// keyword matching; model.spec.ts covers the real model. WebGPU is hidden, as on CI's GPU-less browsers, so the
// browser's language model never shows up by chance.
export async function open(page: Page, path = "/", github: (r: Route) => unknown = (r) => r.fulfill({ json: GITHUB })) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "gpu", { get: () => undefined }));
  await page.route("**/api/live", (r) => r.fulfill({ json: LIVE }));
  await page.route("**/api/github", (r) => github(r));
  await page.route("https://huggingface.co/**", (r) => r.abort());
  await page.goto(path);
  return errors;
}

export const turnOnModel = (page: Page) => page.getByRole("button", { name: "Turn on (35 MB)" }).click();

// The embedding model's status line, once the page says the model runs or couldn't start, so the caller's assertion says
// which it was. Loading must begin within Playwright's own assertion limit, and an error the page didn't catch ends the
// wait at once, because the status line then never changes again.
// Context7: /microsoft/playwright, "page.pageErrors, page.waitForEvent pageerror"
export async function settledModel(page: Page): Promise<Locator> {
  const state = page.locator('[data-model="embed"] [data-state]');
  const uncaught = page.waitForEvent("pageerror").then((error) => Promise.reject(error));
  const settled = async () => {
    const [error] = await page.pageErrors();
    if (error) throw error;
    await expect(state, "the embedding model never began to load").not.toHaveText(/^Matches meaning/);
    await state.filter({ hasText: /Running on your|Couldn't start/ }).waitFor();
  };
  await Promise.race([settled(), uncaught]);
  return state;
}

// Asks a question and returns the result once the page has finished answering it, whatever the outcome.
export async function ask(page: Page, question: string): Promise<Locator> {
  await page.getByLabel("Your question").fill(question);
  await page.keyboard.press("Enter");
  await page.locator("[data-ask-result]:not([data-answering])").waitFor({ state: "attached" });
  return page.locator("[data-ask-result]");
}
