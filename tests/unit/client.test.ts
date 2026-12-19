// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { traceSentence, fetchTrace } from "../../src/scripts/trace";
import { validate } from "../../src/scripts/contact";
import { referrerHost } from "../../src/scripts/rum";

describe("trace sentence", () => {
  it("describes a Cloudflare request", () => {
    const s = traceSentence({ pod: "portfolio-7d9f", edge: "YVR", nodes: 4, serverMicros: 42, roundTripMs: 83.6 });
    expect(s).toContain("entered Cloudflare in <strong>YVR</strong>");
    expect(s).toContain("pod <strong>portfolio-7d9f</strong>");
    expect(s).toContain("42 µs");
    expect(s).toContain("84 ms");
  });
  it("describes a LAN request and escapes values", () => {
    const s = traceSentence({ pod: "<img src=x>", edge: null, nodes: null, serverMicros: 2500, roundTripMs: 3 });
    expect(s).toContain("directly, without Cloudflare");
    expect(s).not.toContain("<img");
    expect(s).toContain("2.5 ms");
  });
  it("returns null when the API fails", async () => {
    expect(await fetchTrace((async () => new Response("", { status: 500 })) as typeof fetch)).toBeNull();
    expect(await fetchTrace((async () => { throw new Error("offline"); }) as typeof fetch)).toBeNull();
  });
});

describe("contact validation", () => {
  const ok = { name: "Ada", email: "ada@example.com", message: "Hello, I have a role.", website: "", started: 0 };
  it("accepts a complete message", () => expect(validate(ok)).toEqual([]));
  it("names each missing field", () => {
    expect(validate({ ...ok, name: " ", email: "x", message: "hi" }).map((p) => p.field)).toEqual(["name", "email", "message"]);
  });
});

describe("referrer host", () => {
  it("keeps other sites and drops this one", () => {
    expect(referrerHost("https://www.google.com/search?q=x", "hire.nickdavenock.pro")).toBe("www.google.com");
    expect(referrerHost("https://hire.nickdavenock.pro/", "hire.nickdavenock.pro")).toBe("");
    expect(referrerHost("", "hire.nickdavenock.pro")).toBe("");
  });
});
