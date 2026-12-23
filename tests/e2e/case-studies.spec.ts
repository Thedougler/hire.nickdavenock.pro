import { test, expect } from "@playwright/test";
import { GITHUB, open } from "./fixtures";

// The case studies sit in #work, directly after the hero. Their facts are fixed here: the upstream pull requests come
// from /api/github, and the copy is server-rendered, so it reads the same with JavaScript off.

test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("#work follows the hero and holds three case studies, each with its six labels and proof links", async ({
    page,
  }) => {
    await open(page);
    await expect(page.locator("main > section").nth(1)).toHaveId("work");
    await expect(page.locator("#work article")).toHaveCount(3);

    const lab = page.locator("#work article").nth(0);
    for (const href of [
      "https://github.com/medik8s/self-node-remediation/pull/408",
      "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7698281793",
      "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7854513756",
    ]) {
      await expect(lab.locator(`a[href="${href}"]`)).toBeVisible();
    }
    await expect(lab).toContainText(/propos/i);

    const delivery = page.locator("#work article").nth(1);
    await expect(
      delivery.locator('a[href="https://github.com/Thedougler/.github/blob/main/.github/workflows/project-ci.yml"]'),
    ).toBeVisible();
    await expect(delivery).toContainText(/\b21\b/);
    await expect(delivery).toContainText(/GitHub Pro/);

    const site = page.locator("#work article").nth(2);
    await expect(
      site
        .locator(
          'a[href="https://github.com/Thedougler/hire.nickdavenock.pro"], a[href="https://github.com/Thedougler/hire.nickdavenock.pro/"]',
        )
        .first(),
    ).toBeVisible();

    for (const article of [lab, delivery, site]) {
      for (const label of [/problem/i, /constraint/i, /decision/i, /trade-off/i, /verification/i, /result/i]) {
        await expect(article).toContainText(label);
      }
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
  await expect(page.locator("#work article")).toHaveCount(3);
  await expect(page.locator("[data-projects]")).toBeHidden();
  const links = page.locator("#work a");
  const hrefs = await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")));
  expect(hrefs).toHaveLength(8);
  await links.first().focus();
  for (const href of hrefs) {
    await expect(page.locator("a:focus")).toHaveAttribute("href", href!);
    await page.keyboard.press("Tab");
  }
});

test("with JavaScript on and /api/github down, the case studies still show and no copy states whether a pull request is open or merged", async ({
  page,
}) => {
  await open(page, "/", (r) => r.fulfill({ status: 503, json: { error: "unavailable" } }));
  await expect(page.locator("#work article")).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    await expect(page.locator("#work article").nth(i)).toBeVisible();
  }
  const fairwinds = page
    .locator("#work li")
    .filter({ has: page.locator('a[href="https://github.com/FairwindsOps/controller-utils/pull/134"]') });
  await expect(fairwinds).toBeVisible();
  for (const copy of [page.locator("#work article").nth(0), fairwinds]) {
    await expect(copy).not.toContainText(/\b(open|merged)\b/i);
  }
});
