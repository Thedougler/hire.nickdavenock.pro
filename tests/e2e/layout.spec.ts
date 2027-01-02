import { test, expect } from "@playwright/test";
import { open } from "./fixtures";

// How the whole page is laid out, as issue #31 asks: its order, its menu, where a jump lands and what stays legible.

const MENU = [
  ["Work", "#work"],
  ["What I do", "#skills"],
  ["How I work", "#about"],
  ["Contact", "#contact"],
];

test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("the menu and every section show, in order", async ({ page }) => {
    await open(page);
    const links = page.getByRole("navigation").getByRole("link");
    await expect(links).toHaveText(MENU.map(([name]) => name));
    for (const link of await links.all()) await expect(link).toBeInViewport({ ratio: 1 });
    const names = [
      "Nick Davenock",
      "Projects",
      "What I can do",
      "How I work",
      "Quick answers",
      "Tell me about the role, or the problem",
    ];
    const sections = page.locator("main > section");
    await expect(sections).toHaveCount(names.length);
    for (const [i, name] of names.entries()) {
      await expect(sections.nth(i)).toHaveAccessibleName(name);
      await expect(sections.nth(i).getByRole("heading", { name }).first()).toBeVisible();
    }
  });
});

test("a jump shows the section's whole heading under the header, and Back returns to the same place", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); // a jump then arrives at once, at the same place
  await open(page);
  const start = 100;
  const jumps = [...MENU, ["See my work", "#work"], ["Tell me about the role", "#contact"]];
  await page.evaluate((y) => scrollTo(0, y), start);
  for (const [name, target] of jumps) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${target}$`));
    await expect
      .poll(
        () =>
          page.locator(`${target} h2`).evaluate((h) => {
            const { top, bottom } = h.getBoundingClientRect();
            return (
              top >= document.querySelector("[data-header]")!.getBoundingClientRect().bottom && bottom <= innerHeight
            );
          }),
        { message: name },
      )
      .toBe(true);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => scrollY), { message: `Back from ${name}` }).toBe(start);
  }
});

test("the skip link shows the whole name under the header", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
  const name = await page.locator("#hero-title").boundingBox();
  const header = await page.locator("[data-header]").boundingBox();
  expect(name!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
});

test("with reduced motion set, nothing animates", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  const moving = await page.locator("*").evaluateAll((els) =>
    els.flatMap((el) =>
      ["", "::before", "::after", "::details-content"]
        .filter((part) => {
          const style = getComputedStyle(el, part);
          return `${style.transitionDuration}, ${style.animationDuration}`
            .split(", ")
            .some((duration) => parseFloat(duration) > 0.001);
        })
        .map((part) => `${el.tagName}.${el.className}${part}`),
    ),
  );
  expect(moving).toEqual([]);
  await expect(page.locator("html")).toHaveCSS("scroll-behavior", "auto");
});

test("on a wide screen the stories reach both edges of the content", async ({ page }) => {
  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    const edges = await page.locator("#work").evaluate((section) => {
      const boxes = (selector: string) =>
        [...section.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
      const [content] = boxes(".wrap");
      const [lead, second, third, last] = boxes("article");
      const [leadResult, , thirdResult, lastResult] = boxes("article .result");
      return {
        lead: [lead.left - content.left, content.right - leadResult.right],
        pair: [second.left - content.left, content.right - thirdResult.right, third.top - second.top],
        last: [last.left - content.left, content.right - lastResult.right],
      };
    });
    for (const gap of [...edges.lead, ...edges.pair, ...edges.last])
      expect(Math.abs(gap), `at ${width}: ${JSON.stringify(edges)}`).toBeLessThanOrEqual(1);
  }
});

test("the contact section stands on the introduction's navy band, in light and dark", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page);
    const navy = await page.locator("#top").evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(page.locator("#contact")).toHaveCSS("background-color", navy);
    await expect(page.locator("#answers")).not.toHaveCSS("background-color", navy);
  }
});

test("no text is smaller than 14 pixels", async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    const small = await page.locator("body *").evaluateAll((els) =>
      els
        .filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()))
        .map((el) => ({ text: el.textContent!.trim(), size: parseFloat(getComputedStyle(el).fontSize) }))
        .filter(({ size }) => size < 14)
        .map(({ text, size }) => `${text}: ${size}px`),
    );
    expect(small, `at ${width}`).toEqual([]);
  }
});

test("every link and button is at least 24 by 24 pixels", async ({ page }) => {
  for (const path of ["/", "/sent/", "/no-such-page"]) {
    await open(page, path);
    const small = await page.locator("a, button, summary").evaluateAll((els) =>
      els
        .map((el) => ({ text: el.textContent!.trim(), box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.width < 24 || box.height < 24))
        .map(({ text, box }) => `${text}: ${box.width} x ${box.height}`),
    );
    expect(small).toEqual([]);
  }
});
