// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { hopValues, timing, fetchTrace } from "../../src/scripts/trace";
import { stats } from "../../src/scripts/live";
import { flagOn } from "../../src/scripts/flags";
import { validate } from "../../src/scripts/contact";
import { referrerHost } from "../../src/scripts/rum";

describe("trace", () => {
  it("labels each hop of a Cloudflare request and times it", () => {
    const t = { pod: "portfolio-7d9f", edge: "YVR", nodes: 4, serverMicros: 42, roundTripMs: 83.6 };
    expect(hopValues(t)).toEqual({ edge: "YVR", tunnel: "", pod: "portfolio-7d9f" });
    expect(timing(t)).toBe("The server answered in 42 µs; the round trip took 84 ms.");
  });
  it("marks Cloudflare unused for a LAN request and switches to milliseconds", () => {
    const t = { pod: "portfolio-7d9f", edge: null, nodes: null, serverMicros: 2500, roundTripMs: 3 };
    expect(hopValues(t)).toEqual({ edge: "Not used", tunnel: "Not used", pod: "portfolio-7d9f" });
    expect(timing(t)).toContain("2.5 ms");
  });
  it("returns null when the API fails", async () => {
    expect(await fetchTrace((async () => new Response("", { status: 500 })) as typeof fetch)).toBeNull();
    expect(await fetchTrace((async () => { throw new Error("offline"); }) as typeof fetch)).toBeNull();
  });
});

describe("live stats", () => {
  it("formats the headline figures in page order", () => {
    const shown = stats({ pull_requests_merged: 2213, uptime_7d_ratio: 0.999431, machines_online: 4, machines_expected: 4, check_response_seconds: 0.0384 });
    expect(shown.map((s) => [s.id, s.value])).toEqual([["uptime", "99.94%"], ["machines", "4/4"], ["response", "38 ms"], ["prs", "2,213"]]);
  });
  it("shows a perfect week as 100% and leaves out missing or broken figures", () => {
    expect(stats({ uptime_7d_ratio: 1 })[0].value).toBe("100%");
    expect(stats({})).toEqual([]);
    expect(stats({ machines_online: 4, deploys_day: Number.NaN })).toEqual([]);
  });
});

describe("feature flags", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  it("is off unless asked for, and remembers ?flag=on until ?flag=off", () => {
    const store = memory();
    expect(flagOn("llm", "", store)).toBe(false);
    expect(flagOn("llm", "?llm=on", store)).toBe(true);
    expect(flagOn("llm", "?q=anything", store)).toBe(true);
    expect(flagOn("llm", "?llm=off", store)).toBe(false);
    expect(flagOn("llm", "", store)).toBe(false);
  });
  it("ignores other values and still works for one page when storage is blocked", () => {
    expect(flagOn("llm", "?llm=yes", memory())).toBe(false);
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} };
    expect(flagOn("llm", "?llm=on", blocked)).toBe(true);
    expect(flagOn("llm", "", blocked)).toBe(false);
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
