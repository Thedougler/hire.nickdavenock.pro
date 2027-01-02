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
      "I helped replace computers across a university campus.",
      "I took the bot further. A worker brings its own tools for the job.",
    ]);
    const results = stories.locator(".result");
    await expect(results).toHaveText([
      "The fault was in software other people use too. I reported it, its author confirmed it, and my own servers now run my fix.",
      "AI writes small software changes and tests them. Fixed rules decide what goes live, and anything risky waits for me.",
      "Around 2012, I worked in the IT department at Vancouver Island University, rolling out new, more efficient workstations.",
      "Bots and agents are so 2026. A bot is a helper with no desk. A worker has a job, a workspace and its own tools, and it works alongside you. Tell it what you need, and it builds you the app for it, made exactly how you like it. Use it on your phone or your computer like any other app, or just talk to your worker. Need an audio studio, a gym tracker, a dinner planner or somewhere to write code? Just ask. I decided what Workbench does and set the checks. AI agents wrote most of the code.",
    ]);
    for (const result of await results.all()) await expect(result).toBeVisible();
  });

  test("the technical stories link to their proof and unfold how it was done, and the campus story does neither", async ({
    page,
  }) => {
    await open(page);
    const [server, factory, campus, workbench] = await page.locator("#work article").all();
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
      await expect(story.locator("details dl")).toBeHidden();
      await story.locator("summary", { hasText: "How I did it" }).click();
      await expect(story.locator("details dl")).toBeVisible();
      await expect(story.locator("details dt")).toHaveText([
        "Problem",
        "Constraint",
        "Decision",
        "Trade-off",
        "Verification",
      ]);
    }
    await expect(factory).toContainText("none may hold my login or have the last word");
  });

  test("the Workbench story says at once how a worker differs from a chatbot, an agent and a bot", async ({ page }) => {
    await open(page);
    const kinds = page.locator("#work article").last().locator(".compare dt");
    await expect(kinds).toHaveText(["Chatbot", "Agent", "Always-on bot", "Worker"]);
    for (const kind of await kinds.all()) await expect(kind).toBeVisible();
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
