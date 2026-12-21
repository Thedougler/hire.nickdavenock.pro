// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { hopValues, timing, fetchTrace, initServed, initRoute, type Trace } from "../../src/scripts/trace";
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

describe("the hero's trace sentence", () => {
  // The same slots as Hero.astro.
  const served = () => {
    document.body.innerHTML = `<p data-trace><span data-waiting>Stand-in.</span><span data-arrived hidden>Reached pod <strong data-value="pod"></strong> in my cluster<span data-via>, through Cloudflare in <strong data-value="edge"></strong>,</span> in <strong data-value="rtt"></strong>.</span></p>`;
    return document.querySelector<HTMLElement>("[data-trace]")!;
  };
  const shown = (root: HTMLElement) =>
    Array.from(root.querySelectorAll<HTMLElement>("[data-arrived] > *, [data-arrived] [data-via] > *"))
      .filter((el) => !el.closest("[hidden]"))
      .map((el) => el.textContent)
      .join("|");
  const trace = (over: Partial<Trace>): Trace => ({ pod: "portfolio-7d9f", edge: "YVR", nodes: 4, serverMicros: 42, roundTripMs: 83.6, ...over });

  it("names the pod, the edge and the round trip, as text", async () => {
    const root = served();
    await initServed(root, async () => trace({ pod: "<img src=x>" }));
    expect(root.dataset.state).toBe("live");
    expect(root.querySelector("[data-waiting]")!.hasAttribute("hidden")).toBe(true);
    expect(root.querySelector("[data-arrived]")!.textContent).toBe("Reached pod <img src=x> in my cluster, through Cloudflare in YVR, in 84 ms.");
    expect(root.querySelector("img")).toBeNull();
  });
  it("leaves Cloudflare out of a LAN visit", async () => {
    const root = served();
    await initServed(root, async () => trace({ edge: null }));
    expect(shown(root)).toBe("portfolio-7d9f|84 ms");
  });
  it("keeps the stand-in when the trace can't be fetched", async () => {
    const root = served();
    await initServed(root, async () => null);
    expect(root.dataset.state).toBeUndefined();
    expect(root.querySelector("[data-arrived]")!.hasAttribute("hidden")).toBe(true);
  });
});

describe("the request route", () => {
  it("lights up only once it is on screen", async () => {
    document.body.innerHTML = `<div data-route><button role="tab"></button><p role="tabpanel"></p><span data-value="pod"></span><p data-timing></p></div>`;
    const root = document.querySelector<HTMLElement>("[data-route]")!;
    let show!: () => void;
    const arrived = Promise.resolve({ pod: "portfolio-7d9f", edge: "YVR", nodes: 4, serverMicros: 42, roundTripMs: 9 });
    const lit = initRoute(root, () => arrived, new Promise((r) => (show = r)));
    await arrived;
    expect(root.dataset.state, "the trace is in, but the route is off screen").toBeUndefined();
    show();
    await lit;
    expect(root.dataset.state).toBe("live");
    expect(root.querySelector("[data-value='pod']")!.textContent).toBe("portfolio-7d9f");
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
