// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { hopValues, timing, fetchTrace, initServed, initRoute, type Trace } from "../../src/scripts/trace";
import { stats } from "../../src/scripts/live";
import { previewOn, fetchFlags } from "../../src/scripts/flags";
import { parseEvents, askCluster } from "../../src/scripts/ask/cluster";
import { initContact, validate } from "../../src/scripts/contact";
import { referrerHost } from "../../src/scripts/rum";
import { githubStats, type GitHubFacts } from "../../src/scripts/github";
import { projectMeta, pullState, renderProjects, showPullStates, upstreamMeta } from "../../src/scripts/projects";

describe("trace", () => {
  it("labels each hop of a Cloudflare request and times it", () => {
    const t = { pod: "portfolio-7d9f", edge: "YVR", nodes: 4, serverMicros: 42, roundTripMs: 83.6 };
    expect(hopValues(t)).toEqual({ edge: "YVR", tunnel: "Used", pod: "portfolio-7d9f" });
    expect(timing(t)).toBe("The server answered in 42 µs; the round trip took 84 ms.");
  });
  it("marks Cloudflare unused for a LAN request and switches to milliseconds", () => {
    const t = { pod: "portfolio-7d9f", edge: null, nodes: null, serverMicros: 2500, roundTripMs: 3 };
    expect(hopValues(t)).toEqual({ edge: "Not used", tunnel: "Not used", pod: "portfolio-7d9f" });
    expect(timing(t)).toContain("2.5 ms");
  });
  it("returns null when the API fails", async () => {
    expect(await fetchTrace((async () => new Response("", { status: 500 })) as typeof fetch)).toBeNull();
    expect(
      await fetchTrace((async () => {
        throw new Error("offline");
      }) as typeof fetch),
    ).toBeNull();
  });
});

describe("the hero's trace sentence", () => {
  // The same slot as Hero.astro.
  const served = () => {
    document.body.innerHTML = `<p data-trace>From my home.<span data-arrived hidden> Answered in <strong data-value="rtt"></strong>.</span></p>`;
    return document.querySelector<HTMLElement>("[data-trace]")!;
  };
  const trace = (over: Partial<Trace>): Trace => ({
    pod: "portfolio-7d9f",
    edge: "YVR",
    nodes: 4,
    serverMicros: 42,
    roundTripMs: 83.6,
    ...over,
  });

  it("adds the round trip once the trace is in", async () => {
    const root = served();
    await initServed(root, async () => trace({}));
    expect(root.dataset.state).toBe("live");
    expect(root.querySelector("[data-arrived]")!.hasAttribute("hidden")).toBe(false);
    expect(root.textContent).toBe("From my home. Answered in 84 ms.");
  });
  it("says nothing of this visit when the trace can't be fetched", async () => {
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
    const shown = stats({
      pull_requests_merged: 2213,
      uptime_7d_ratio: 0.999431,
      machines_online: 4,
      machines_expected: 4,
      check_response_seconds: 0.0384,
    });
    expect(shown.map((s) => [s.id, s.value])).toEqual([
      ["uptime", "99.94%"],
      ["machines", "4/4"],
      ["response", "38 ms"],
      ["prs", "2,213"],
    ]);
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
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
  };
  it("makes a preview visitor of ?preview=on until ?preview=off", () => {
    const store = memory();
    expect(previewOn("", store)).toBe(false);
    expect(previewOn("?preview=on", store)).toBe(true);
    expect(previewOn("?q=anything", store)).toBe(true);
    expect(previewOn("?preview=off", store)).toBe(false);
    expect(previewOn("", store)).toBe(false);
  });
  it("ignores other values and still works for one page when storage is blocked", () => {
    expect(previewOn("?preview=yes", memory())).toBe(false);
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    };
    expect(previewOn("?preview=on", blocked)).toBe(true);
    expect(previewOn("", blocked)).toBe(false);
  });
  it("turns everything off when the flags can't be read", async () => {
    expect(
      await fetchFlags(false, (async () => {
        throw new Error("offline");
      }) as typeof fetch),
    ).toEqual({ clusterLlm: false });
  });
});

describe("the cluster's answer stream", () => {
  it("keeps a split event until the rest arrives", () => {
    const first = parseEvents('data: {"t":"Long"}\n\ndata: {"t":"ho');
    expect(first.events).toEqual([{ text: "Long" }]);
    const second = parseEvents(first.rest + 'rn"}\n\nevent: done\ndata: {"tokens":2,"ms":900}\n\n');
    expect(second.events).toEqual([{ text: "horn" }, { done: { tokens: 2, ms: 900 } }]);
    expect(second.rest).toBe("");
  });
  it("streams the text and passes on the server's reason when it can't answer", async () => {
    const sse = 'data: {"t":"Backups "}\n\ndata: {"t":"go off-site."}\n\nevent: done\ndata: {"tokens":2,"ms":500}\n\n';
    let text = "";
    const done = await askCluster(
      "How are backups done?",
      false,
      (t) => (text += t),
      undefined,
      (async () => new Response(sse)) as typeof fetch,
    );
    expect(text).toBe("Backups go off-site.");
    expect(done).toEqual({ tokens: 2, ms: 500 });
    const busy = (async () =>
      Response.json(
        { message: "That's a lot of questions at once; try again in a few minutes." },
        { status: 429 },
      )) as typeof fetch;
    await expect(askCluster("Hi", false, () => {}, undefined, busy)).rejects.toThrow("That's a lot of questions");
  });
});

describe("GitHub on the page", () => {
  const facts: GitHubFacts = {
    at: "2026-12-21T00:00:00Z",
    contributions: { total: 25088, commits: 17572, pullRequests: 3008, issues: 4448 },
    repositories: [],
    pinned: [
      {
        owner: "hobvtt",
        name: "hob",
        description: "A ridiculously adaptable virtual tabletop.",
        language: "TypeScript",
        pushedAt: "2026-12-21T01:00:00Z",
        private: false,
        url: "https://github.com/hobvtt/hob",
        summary: "An infinitely extendable tabletop.",
      },
      {
        owner: "Thedougler",
        name: "secret",
        description: "Private.",
        language: "Go",
        pushedAt: "2026-12-21T01:00:00Z",
        private: true,
      },
    ],
    upstream: [
      {
        repo: "medik8s/self-node-remediation",
        title: "Don't fence a node twice",
        url: "https://github.com/medik8s/self-node-remediation/pull/408",
        state: "MERGED",
        createdAt: "2026-12-01T00:00:00Z",
        mergedAt: "2026-12-12T00:00:00Z",
        stars: 0,
      },
    ],
  };
  it("adds the year's commits and pull requests to the stats strip, and nothing when there are none", () => {
    expect(githubStats(facts).map((s) => `${s.value} ${s.label}`)).toEqual([
      "17,572 commits in the last year, with my agents",
      "3,008 pull requests in the last year",
    ]);
    expect(githubStats({ ...facts, contributions: { total: 0, commits: 0, pullRequests: 0, issues: 0 } })).toEqual([]);
  });
  it("describes a repository and an upstream pull request from their dates", () => {
    expect(projectMeta({ language: "Go", pushedAt: "2026-12-21T01:00:00Z" })).toBe(
      "Written in Go, last pushed 21 December 2026.",
    );
    expect(projectMeta({ language: null, pushedAt: "not a date" })).toBe("");
    expect(upstreamMeta(facts.upstream[0])).toBe("Merged into medik8s/self-node-remediation, on 12 December 2026.");
    expect(upstreamMeta({ ...facts.upstream[0], state: "CLOSED", mergedAt: null })).toBe(
      "Closed without merging at medik8s/self-node-remediation.",
    );
  });
  it("says where a featured pull request stands, and leaves the others for the list", () => {
    const [pr] = facts.upstream;
    expect(pullState({ ...pr, state: "OPEN" })).toBe("Open since 1 December 2026");
    expect(pullState({ ...pr, state: "CLOSED", mergedAt: null })).toBe("Closed without merging");
    document.body.innerHTML = `<span data-pull-state="${pr.url}"></span><span data-pull-state="https://github.com/a/b/pull/1"></span>`;
    const slots = document.querySelectorAll<HTMLElement>("[data-pull-state]");
    const other = { ...pr, url: "https://github.com/a/b/pull/2" };
    expect(showPullStates(slots, [pr, other])).toEqual([other]);
    expect([...slots].map((s) => s.textContent)).toEqual(["Merged on 12 December 2026", ""]);
  });
  it("lists pinned public repositories and upstream work, never a private repository", () => {
    document.body.innerHTML = `<div data-projects hidden></div>`;
    const list = document.querySelector<HTMLElement>("[data-projects]")!;
    renderProjects(list, facts.pinned, facts.upstream);
    expect([...list.querySelectorAll("h3")].map((h) => h.textContent)).toEqual([
      "hob",
      "medik8s/self-node-remediation",
    ]);
    expect(list.hidden).toBe(false);
    renderProjects(list, [facts.pinned[1]], []);
    expect(list.hidden).toBe(true);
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
