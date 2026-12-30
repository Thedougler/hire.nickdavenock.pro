// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { healthChecks, initLive } from "../../src/scripts/live";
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

describe("the sentence about where the page comes from", () => {
  afterEach(() => vi.unstubAllGlobals());

  const home = "This page comes from servers in my home.";
  const away = "My home servers aren't answering right now.";

  // Cloudflare's own error for a tunnel that is down, as it answers a request for JSON.
  // Cloudflare docs: fundamentals/reference/error-responses, "JSON"
  const tunnelDown = {
    title: "Error 1033: Cloudflare Tunnel error",
    status: 530,
    error_code: 1033,
    cloudflare_error: true,
  };

  it.each([
    ["the figure arrives", () => Response.json({ uptime_7d_ratio: 0.9994 }), home],
    ["the server has no figure", () => Response.json({}), home],
    [
      "the server can't reach Prometheus",
      () => Response.json({ message: "Live figures are unavailable right now." }, { status: 503 }),
      home,
    ],
    ["Cloudflare can't reach the homelab", () => Response.json(tunnelDown, { status: 530 }), away],
    ["the proxy has no server to ask", () => new Response("no available server", { status: 503 }), away],
    // It can be the visitor's own connection, which says nothing about my servers.
    ["the connection drops", () => Promise.reject(new TypeError("Failed to fetch")), home],
  ])("is true when %s", async (_, answer, sentence) => {
    vi.stubGlobal("fetch", async () => answer());
    // The parts of the hero that its script works with (src/components/Hero.astro).
    document.body.innerHTML = `<div data-now><p data-health></p><p data-served>${home}</p></div>`;
    await initLive(document.querySelector<HTMLElement>("[data-now]")!);
    expect(document.querySelector("[data-served]")!.textContent).toBe(sentence);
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

// The parts of the contact form that its script works with (src/components/Contact.astro), filled in and started.
function contactForm({ name = "", email = "", message = "" } = {}) {
  document.body.innerHTML = `<form><input name="name"><p id="n" data-problem="name" hidden></p>
    <input name="email"><p id="e" data-problem="email" hidden></p>
    <textarea name="message"></textarea><p id="m" data-problem="message" hidden></p>
    <input name="started" data-started><button type="submit"></button><p data-status></p></form>`;
  const form = document.querySelector("form")!;
  form.querySelector<HTMLInputElement>('[name="name"]')!.value = name;
  form.querySelector<HTMLInputElement>('[name="email"]')!.value = email;
  form.querySelector("textarea")!.value = message;
  initContact(form);
  return form;
}

describe("the contact form's problems", () => {
  it("shows each problem under its own field, and takes it away once that field is right", () => {
    const form = contactForm();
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

describe("a message that doesn't send", () => {
  afterEach(() => vi.unstubAllGlobals());

  // A dropped connection, and an answer that isn't the server's own, such as a proxy's error page.
  it.each([
    [
      "the connection drops",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "The message didn't send because the connection dropped. Check your connection and try again. You can also email me at hire@nickdavenock.pro.",
    ],
    [
      "the answer isn't JSON",
      () => Promise.resolve(new Response("<h1>Bad gateway</h1>", { status: 502 })),
      "Your message didn't send. Please try again in a few minutes. You can also email me at hire@nickdavenock.pro.",
    ],
  ])("gives the address and keeps the text when %s", async (_, answer, sentence) => {
    vi.stubGlobal("fetch", answer);
    const form = contactForm({ name: "Ada", email: "ada@example.com", message: "Hello, I have a role." });
    const status = form.querySelector<HTMLElement>("[data-status]")!;
    const failed = Promise.withResolvers<void>();
    new MutationObserver(() => {
      if (status.dataset.kind === "error") failed.resolve();
    }).observe(status, { attributes: true });
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await failed.promise;
    expect(status.textContent).toBe(sentence);
    expect(form.querySelector("textarea")!.value).toBe("Hello, I have a role.");
    expect(form.querySelector<HTMLInputElement>('[name="email"]')!.value).toBe("ada@example.com");
  });
});

describe("referrer host", () => {
  it("keeps other sites and drops this one", () => {
    expect(referrerHost("https://www.google.com/search?q=x", "hire.nickdavenock.pro")).toBe("www.google.com");
    expect(referrerHost("https://hire.nickdavenock.pro/", "hire.nickdavenock.pro")).toBe("");
    expect(referrerHost("", "hire.nickdavenock.pro")).toBe("");
  });
});
