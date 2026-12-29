import { test, expect } from "@playwright/test";
import { open } from "./fixtures";

// The section "How I work", in the words issue #30 gives it. It is text in the page itself, so it reads the same with
// JavaScript off.

test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("one section says how I work: how I learned, three points, three rules for AI, then the offer", async ({
    page,
  }) => {
    await open(page);
    const section = page.getByRole("region", { name: "How I work" });
    await expect(section.getByRole("heading")).toHaveText([
      "How I work",
      "How I use AI",
      "Thinking of automating something with AI?",
    ]);
    const text = section.getByRole("paragraph");
    await expect(text).toHaveText([
      "I'm largely self-taught, out of curiosity and a love of open-source software: programs that anyone can use, study and improve. I learned most of what I know by running my own servers the way a company would.",
      "I explain things until they make sense. I've spent most of my working life in tech sales, customer service and troubleshooting, so I've had practice. Once, I was telling someone what it means when AI starts building new mathematical proofs on top of its own, and he went blank. So I tried again: the Industrial Revolution automated physical work, computers automated knowledge work, and this could automate research and discovery.",
      "I fix the cause, not the symptom. When a healthy server kept restarting, I traced it to the software responsible instead of just turning it back on.",
      "I take the better idea. When that software's author preferred a different fix, I used theirs instead of mine.",
      "Jobs with one right answer go to ordinary code. It does them the same way every time.",
      "AI gets work I can check. Its work has to pass tests before it's used.",
      "I keep what can't be undone. Anything that could lose data or open a system to the internet waits for me.",
      "A chatbot will usually tell you it's a good idea. Describe the job to me, and I'll tell you if AI is the wrong tool for it, and what I'd use instead.",
    ]);
    for (const line of await text.all()) await expect(line).toBeVisible();
    await expect(section.getByRole("strong")).toHaveText([
      "I explain things until they make sense.",
      "I fix the cause, not the symptom.",
      "I take the better idea.",
      "Jobs with one right answer go to ordinary code.",
      "AI gets work I can check.",
      "I keep what can't be undone.",
    ]);
    await expect(section.getByRole("link", { name: "Describe the job" })).toHaveAttribute("href", "#contact");
  });

  test("it replaces the AI section, and the page says self-taught once", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("heading", { name: /I put AI to work|Where models go wrong/ })).toHaveCount(0);
    expect((await page.content()).match(/self-taught/gi)).toHaveLength(1);
    // The menu's AI link lands on the part of the section that is about AI.
    await expect(page.getByRole("navigation").getByRole("link", { name: "AI" })).toHaveAttribute("href", "#ai");
    await expect(page.locator("#ai")).toHaveText("How I use AI");
  });
});
