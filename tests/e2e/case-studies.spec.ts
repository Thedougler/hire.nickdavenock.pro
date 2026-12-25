import { test, expect } from "@playwright/test";
import { GITHUB, open } from "./fixtures";

// The case studies sit in #work, directly after the hero. Their facts are fixed here: the upstream pull requests come
// from /api/github, and the copy is server-rendered, so it reads the same with JavaScript off.

test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("#work follows the hero and holds four case studies, each with its result, proof links and how it was done", async ({
    page,
  }) => {
    await open(page);
    await expect(page.locator("main > section").nth(1)).toHaveId("work");
    await expect(page.locator("#work article")).toHaveCount(4);

    const lab = page.locator("#work article").nth(0);
    for (const href of [
      "https://github.com/medik8s/self-node-remediation/pull/408",
      "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7698281793",
      "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7854513756",
    ]) {
      await expect(lab.locator(`a[href="${href}"]`)).toBeVisible();
    }
    await expect(lab).toContainText(/propos/i);

    const factory = page.locator("#work article").nth(1);
    await expect(factory.locator('a[href="https://github.com/Thedougler/skills/commit/2745115"]')).toBeVisible();

    const delivery = page.locator("#work article").nth(2);
    await expect(
      delivery.locator('a[href="https://github.com/Thedougler/.github/blob/main/.github/workflows/project-ci.yml"]'),
    ).toBeVisible();
    await expect(delivery).toContainText(/\b21\b/);
    await expect(delivery).toContainText(/GitHub Pro/);

    const site = page.locator("#work article").nth(3);
    await expect(
      site
        .locator(
          'a[href="https://github.com/Thedougler/hire.nickdavenock.pro"], a[href="https://github.com/Thedougler/hire.nickdavenock.pro/"]',
        )
        .first(),
    ).toBeVisible();

    for (const article of [lab, factory, delivery, site]) {
      await expect(article.locator(".result")).toBeVisible();
      await expect(article.locator("dl")).toBeHidden();
      await article.locator("summary").click();
      await expect(article.locator("dt")).toHaveText([
        "Problem",
        "Constraint",
        "Decision",
        "Trade-off",
        "Verification",
      ]);
      await expect(article.locator("dl")).toBeVisible();
    }

    await expect(page.locator('#work a[href*="github.com/Thedougler/portfolio"]')).toHaveCount(0);
    await expect(page.locator('#work a[href*="github.com/Thedougler/homelab-ops"]')).toHaveCount(0);
  });

  test("#work shows the featured FairwindsOps and Byparr examples as their own items", async ({ page }) => {
    await open(page);
    const fairwinds = page
      .locator("#work li")
      .filter({ has: page.locator('a[href="https://github.com/FairwindsOps/controller-utils/pull/134"]') });
    await expect(fairwinds).toBeVisible();
    await expect(fairwinds).toContainText(/pull request/i);

    const byparr = page
      .locator("#work li")
      .filter({ has: page.locator('a[href="https://github.com/ThePhaseless/Byparr/issues/467"]') });
    await expect(byparr).toBeVisible();
    await expect(byparr).toContainText(/issue|bug report/i);
    await expect(byparr).not.toContainText(/pull request|\bcode\b/i);
  });
});

test("with nothing pinned and no pull requests in the feed, the case studies stand alone and their links take the keyboard", async ({
  page,
}) => {
  let answered = false;
  await open(page, "/", async (r) => {
    await r.fulfill({ json: { ...GITHUB, pinned: [], upstream: [] } });
    answered = true;
  });
  await expect.poll(() => answered).toBe(true);
  await expect(page.locator("#work article")).toHaveCount(4);
  await expect(page.locator("[data-projects]")).toBeHidden();
  const links = page.locator("#work :is(a, summary)");
  await expect(links).toHaveCount(14);
  await links.first().focus();
  for (const link of await links.all()) {
    await expect(link).toBeFocused();
    await page.keyboard.press("Tab");
  }
});

test("with JavaScript on and /api/github down, the case studies still show and no copy states whether a pull request is open or merged", async ({
  page,
}) => {
  await open(page, "/", (r) => r.fulfill({ status: 503, json: { error: "unavailable" } }));
  await expect(page.locator("#work article")).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    await expect(page.locator("#work article").nth(i)).toBeVisible();
  }
  const fairwinds = page
    .locator("#work li")
    .filter({ has: page.locator('a[href="https://github.com/FairwindsOps/controller-utils/pull/134"]') });
  await expect(fairwinds).toBeVisible();
  for (const copy of [page.locator("#work article").nth(0), fairwinds]) {
    await expect(copy).not.toContainText(/\bopen\b(?!-source)|\bmerged\b/i);
  }
});
