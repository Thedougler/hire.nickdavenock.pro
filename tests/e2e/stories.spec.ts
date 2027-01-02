import { test, expect } from "@playwright/test";
import { open } from "./fixtures";

// The stories in #work. They are text in the page itself, so they read the same with JavaScript off.

test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("#work follows the hero and tells its stories, each a title and what happened", async ({ page }) => {
    await open(page);
    await expect(page.locator("main > section").nth(1)).toHaveId("work");
    const stories = page.locator("#work article");
    await expect(stories.getByRole("heading", { level: 3 })).toHaveText([
      "A healthy server kept restarting. I found out why.",
      "I built a system where AI does routine work and I keep control.",
      "I took the AI bot further: a worker with a workspace of its own.",
      "I helped replace computers across a university campus.",
    ]);
    const results = stories.locator(".result");
    await expect(results).toHaveText([
      "The fault was in software other people use too. I reported it, its author confirmed it, and my own servers now run my fix.",
      "AI writes small software changes and tests them. Fixed rules decide what goes live, and anything risky waits for me.",
      "Bots and agents are so 2026. A worker is a bot with its own files, memory and software, and a page where the two of you get the work done. Need an office worker, a dinner planner, a task manager or a writing partner? Just ask, and Workbench builds a bespoke workspace for the job. I decided what it does and set the checks. AI agents wrote most of the code.",
      "Around 2012, I worked in the IT department at Vancouver Island University, rolling out new, more efficient workstations.",
    ]);
    for (const result of await results.all()) await expect(result).toBeVisible();
  });

  test("the technical stories link to their proof and unfold how it was done, and the campus story does neither", async ({
    page,
  }) => {
    await open(page);
    const [server, factory, workbench, campus] = await page.locator("#work article").all();
    const hrefs = (story: typeof server) =>
      story.getByRole("link").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    expect(await hrefs(server)).toEqual([
      "https://github.com/medik8s/self-node-remediation/pull/408",
      "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7698281793",
    ]);
    expect(await hrefs(factory)).toEqual(["https://github.com/Thedougler/skills/commit/2745115"]);
    expect(await hrefs(workbench)).toEqual([
      "https://github.com/Thedougler/workbench",
      "https://www.npmjs.com/package/@thedougler/workbench",
    ]);
    expect(await hrefs(campus)).toEqual([]);
    await expect(campus.locator("details")).toHaveCount(0);

    for (const story of [server, factory, workbench]) {
      await expect(story.locator("dl")).toBeHidden();
      await story.locator("summary", { hasText: "How I did it" }).click();
      await expect(story.locator("dl")).toBeVisible();
      await expect(story.locator("dt")).toHaveText(["Problem", "Constraint", "Decision", "Trade-off", "Verification"]);
    }
    await expect(factory).toContainText("none may hold my login or have the last word");
  });
});

test("the section ends with one link to my GitHub profile, and says nothing of a pull request's state", async ({
  page,
}) => {
  await open(page);
  const work = page.locator("#work");
  await expect(work.locator('a[href="https://github.com/Thedougler"]')).toHaveCount(1);
  await expect(work.getByRole("link").last()).toHaveAttribute("href", "https://github.com/Thedougler");
  await expect(work.getByRole("link")).toHaveCount(6);
  await expect(work).not.toContainText(/\bopen since\b|\bmerged\b|\bclosed without\b/i);
});
