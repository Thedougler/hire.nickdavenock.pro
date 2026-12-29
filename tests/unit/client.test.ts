// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { healthChecks } from "../../src/scripts/live";
import { initContact, validate } from "../../src/scripts/contact";
import { referrerHost } from "../../src/scripts/rum";

describe("the live figure", () => {
  it("keeps two decimals, shows a perfect week as 100% and leaves out a missing or broken figure", () => {
    expect(healthChecks({ uptime_7d_ratio: 0.999431 })).toBe("99.94%");
    expect(healthChecks({ uptime_7d_ratio: 1 })).toBe("100%");
    expect(healthChecks({})).toBeNull();
    expect(healthChecks({ uptime_7d_ratio: Number.NaN })).toBeNull();
  });
});

describe("contact validation", () => {
  const ok = { name: "Ada", email: "ada@example.com", message: "Hello, I have a role.", website: "", started: 0 };
  it("accepts a complete message", () => expect(validate(ok)).toEqual([]));
  it("names each missing field", () => {
    expect(validate({ ...ok, name: " ", email: "x", message: "hi" }).map((p) => p.field)).toEqual([
      "name",
      "email",
      "message",
    ]);
  });
});

describe("the contact form's problems", () => {
  it("shows each problem under its own field, and takes it away once that field is right", () => {
    document.body.innerHTML = `<form><input name="name"><p id="n" data-problem="name" hidden></p>
      <input name="email"><p id="e" data-problem="email" hidden></p>
      <textarea name="message"></textarea><p id="m" data-problem="message" hidden></p>
      <input name="started" data-started><button type="submit"></button><p data-status></p></form>`;
    const form = document.querySelector("form")!;
    initContact(form);
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    const name = form.querySelector<HTMLInputElement>('[name="name"]')!;
    const line = form.querySelector<HTMLElement>("#n")!;
    expect([line.textContent, line.hidden, name.getAttribute("aria-describedby")]).toEqual([
      "Enter your name.",
      false,
      "n",
    ]);
    expect(form.querySelector("#e")!.textContent).toBe("Enter an email address I can reply to.");
    name.value = "Ada";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    expect([line.hidden, name.hasAttribute("aria-invalid"), name.hasAttribute("aria-describedby")]).toEqual([
      true,
      false,
      false,
    ]);
    expect(form.querySelector<HTMLElement>("#e")!.hidden).toBe(false);
  });
});

describe("referrer host", () => {
  it("keeps other sites and drops this one", () => {
    expect(referrerHost("https://www.google.com/search?q=x", "hire.nickdavenock.pro")).toBe("www.google.com");
    expect(referrerHost("https://hire.nickdavenock.pro/", "hire.nickdavenock.pro")).toBe("");
    expect(referrerHost("", "hire.nickdavenock.pro")).toBe("");
  });
});
