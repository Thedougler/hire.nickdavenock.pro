import { test, expect, type Page } from "@playwright/test";
import { ask, GITHUB, LIVE, settledModel } from "./fixtures";
import { person } from "../../src/data/site";

// The real in-browser model, end to end: it downloads from the Hugging Face Hub (about 35 MB) and runs on the
// WebAssembly backend, since CI browsers have no GPU. The WebGPU path uses the same code with another device; the
// fallback from WebGPU to WebAssembly is covered by the worker's try/catch and by the keyword fallback test.
// The two tests that run it have no time limit: how long it takes follows the network and the CPU, and the page says
// when the model runs or couldn't start (settledModel). A stall that sends no event at all, such as a download that stops
// without an error, is ended by GitHub's own limit on a job (360 minutes).
// Context7: /github/docs, "jobs.<job_id>.timeout-minutes"
test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");

test("the AI model loads by itself near the AI section and answers by meaning", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one size is enough for the model");
  test.setTimeout(0);
  await page.route("**/api/github", (r) => r.fulfill({ json: GITHUB }));
  await openAndWaitForModel(page);
  // No keyword matches any passage: only a model that understands meaning finds the languages I write.
  const result = await ask(page, "Which tongues do you speak as a developer?");
  expect(await result.locator(".answer-topic").allTextContents()).toEqual(["Languages"]);
});

// Stands in for the embedding worker only (any worker URL containing "embed"); the generator keeps its real Worker.
// Options: failQuestion makes the second embed request (the question) fail; holdFirst holds the first vectors reply
// until window.__releaseVectors() is called. Every embed request's texts are recorded in window.__embeds.
function fakeEmbedWorker(opts: { failQuestion?: boolean; holdFirst?: boolean }) {
  const RealWorker = window.Worker;
  const embeds: string[][] = [];
  (window as unknown as { __embeds: string[][] }).__embeds = embeds;
  let calls = 0;
  const vector = [1, 0.5, 0.25, 0.125];
  class FakeEmbedWorker {
    listeners: ((e: { data: unknown }) => void)[] = [];
    addEventListener(type: string, fn: (e: { data: unknown }) => void) {
      if (type === "message") this.listeners.push(fn);
    }
    emit(data: unknown) {
      setTimeout(() => this.listeners.forEach((fn) => fn({ data })), 0);
    }
    postMessage(msg: { type: string; id?: number; texts?: string[] }) {
      if (msg.type === "load") return this.emit({ type: "ready", backend: "wasm" });
      const texts = msg.texts ?? [];
      embeds.push(texts);
      calls++;
      const id = msg.id;
      if (opts.failQuestion && calls === 2) return this.emit({ type: "error", id, message: "boom" });
      const reply = { type: "vectors", id, vectors: texts.map(() => vector) };
      if (opts.holdFirst && calls === 1) {
        (window as unknown as { __releaseVectors: () => void }).__releaseVectors = () => this.emit(reply);
        return;
      }
      this.emit(reply);
    }
    terminate() {}
  }
  window.Worker = function (url: string | URL, options?: WorkerOptions) {
    return String(url).includes("embed") ? new FakeEmbedWorker() : new RealWorker(url, options);
  } as unknown as typeof Worker;
}

async function openAndWaitForModel(page: Page) {
  const logs: string[] = [];
  page.on("console", (m) => logs.push(`${m.type()}: ${m.text()}`));
  page.on("requestfailed", (r) => logs.push(`request failed: ${r.url()} ${r.failure()?.errorText}`));
  await page.route("**/api/live", (r) => r.fulfill({ json: LIVE }));
  await page.goto("/");
  await page.locator("#ai").scrollIntoViewIfNeeded();
  await expect(await settledModel(page), logs.join("\n")).toContainText("Running on your");
}

test("without GitHub, questions about my commits and languages get the unavailable explanation, not a pod count", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one size is enough for the model");
  test.setTimeout(0);
  await page.route("**/api/github", (r) => r.fulfill({ status: 503 }));
  await openAndWaitForModel(page);
  for (const question of ["How much do you commit?", "What languages do you write?"]) {
    const result = await ask(page, question);
    const text = await result.textContent();
    expect(text, `"${question}" should render an answer`).not.toBe("");
    expect(text, `"${question}" must not answer with the pod count`).not.toMatch(/pods are running/);
    await expect(
      result.locator(`a[href="${person.github}"]`),
      `"${question}" should explain that GitHub is unavailable, with a link to GitHub`,
    ).toBeVisible();
    await expect(result, `"${question}" must not show the generic no-figure message`).not.toContainText(
      "No figure answers",
    );
    await expect(result.locator("button"), `"${question}" must not offer a model button`).toHaveCount(0);
  }
});

test("with the embedding worker failing on a question, that question still renders from keywords", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one size is enough for the worker");
  await page.addInitScript(fakeEmbedWorker, { failQuestion: true });
  await page.route("**/api/live", (r) => r.fulfill({ json: LIVE }));
  await page.route("**/api/github", (r) => r.fulfill({ json: GITHUB }));
  await page.route("https://huggingface.co/**", (r) => r.abort());
  await page.goto("/");
  await page.locator("#ai").scrollIntoViewIfNeeded();
  await expect(await settledModel(page)).toContainText("Running on your");
  const result = await ask(page, "favourite pizza topping");
  expect(await result.textContent(), "the failed embedding left the question unanswered").toContain(
    'No figure answers "favourite pizza topping"',
  );
});

test("a fact that arrives during the embedding's first run is embedded once it finishes", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one size is enough for the worker");
  await page.addInitScript(fakeEmbedWorker, { holdFirst: true });
  await page.route("**/api/live", (r) => r.fulfill({ json: LIVE }));
  let releaseGithub!: () => void;
  const githubGate = new Promise<void>((resolve) => (releaseGithub = resolve));
  await page.route("**/api/github", async (r) => {
    await githubGate;
    await r.fulfill({ json: GITHUB });
  });
  await page.route("https://huggingface.co/**", (r) => r.abort());
  await page.goto("/");
  await page.locator("#ai").scrollIntoViewIfNeeded();
  // The first corpus embedding is now held; the GitHub facts reach the page while it runs.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __embeds: string[][] }).__embeds.length)).toBe(1);
  const response = page.waitForResponse("**/api/github");
  releaseGithub();
  await response;
  await expect(page.locator('[data-stats] [data-stat="commits"]'), "the facts never reached the page").toBeAttached();
  await page.evaluate(() => (window as unknown as { __releaseVectors: () => void }).__releaseVectors());
  // The status line changes only once every passage that has arrived is embedded.
  await expect(await settledModel(page)).toContainText("Running on your");
  const embeds = await page.evaluate(() => (window as unknown as { __embeds: string[][] }).__embeds);
  expect(
    embeds.flat().some((text) => text.startsWith("Languages. My")),
    "the GitHub fact that arrived during the first embedding run was never embedded",
  ).toBe(true);
});
