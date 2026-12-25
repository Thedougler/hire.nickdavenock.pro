import { describe, expect, it } from "vitest";
import {
  EXAMPLES,
  KeywordIndex,
  answerFrom,
  cosine,
  githubPassages,
  livePassages,
  lookupSource,
  pagePassages,
  profilePassages,
  semanticRank,
  sourceState,
  tokenize,
  type Passage,
  type Source,
  type SourceState,
} from "../../src/scripts/ask/search";
import { requestPath } from "../../src/data/site";
import type { GitHubFacts } from "../../src/scripts/github";

// What /api/live and /api/github answer, frozen: the passages are built from these exactly as the page builds them.
const live = livePassages({
  machines_online: 4,
  machines_expected: 4,
  pods_running: 212,
  workloads: 87,
  uptime_7d_ratio: 0.9994,
  check_response_seconds: 0.038,
  deploys_day: 12,
  ci_jobs_day: 140,
  pull_requests_merged: 2213,
});
const github: GitHubFacts = {
  at: "2026-12-21T00:00:00Z",
  contributions: { total: 25088, commits: 17572, pullRequests: 3008, issues: 4448 },
  repositories: [
    {
      owner: "Thedougler",
      name: "portfolio",
      description:
        "Nick Davenock's portfolio site: an Astro page in a small Go server, run on his homelab's K3s cluster.",
      language: "TypeScript",
      pushedAt: "2026-12-21T02:00:00Z",
      private: true,
    },
    {
      owner: "hobvtt",
      name: "hob",
      description: "A ridiculously adaptable virtual tabletop.",
      language: "TypeScript",
      pushedAt: "2026-12-21T01:00:00Z",
      private: false,
      url: "https://github.com/hobvtt/hob",
      summary: "An infinitely extendable, self-hosted virtual tabletop for people who take make-believe seriously.",
    },
    {
      owner: "Thedougler",
      name: "catpcha",
      description: "A self-hosted cat game that unlocks an encrypted note.",
      language: "Go",
      pushedAt: "2026-12-20T00:00:00Z",
      private: true,
    },
    {
      owner: "Thedougler",
      name: "homelab-ops",
      description: "Agent-operated homelab control repo.",
      language: "Python",
      pushedAt: "2026-12-19T00:00:00Z",
      private: true,
    },
    {
      owner: "Thedougler",
      name: "nido",
      description: "",
      language: "JavaScript",
      pushedAt: "2026-12-18T00:00:00Z",
      private: false,
      url: "https://github.com/Thedougler/nido",
    },
  ],
  pinned: [],
  upstream: [],
};
const facts = [...profilePassages(), ...live, ...githubPassages(github)];
const index = new KeywordIndex(facts);
const top = (q: string) => answerFrom(index.search(q), "keyword").best?.passage.id;

describe("looking up facts", () => {
  // Each example question on the page (suggestions in Ask.astro), and wording a recruiter might use, must land on the
  // figure that answers it.
  it.each([
    ["Are you open to relocating?", "me-place"],
    ["Is Nick available and where is he based?", "me-availability"],
    ["Do you work remote?", "me-place"],
    ["What role are you looking for?", "me-role"],
    ["What did you do for the double reboot?", "result-double-reboot"],
    ["How many pods are running right now?", "live-pods"],
    ["What's the uptime this week?", "live-health"],
    ["How often do you deploy?", "live-automation"],
    ["How much do you commit?", "github-activity"],
    ["What languages do you write?", "github-languages"],
    ["How many pull requests have you merged?", "live-prs"],
    ["What are you working on lately?", "github-recent"],
    ["What is catpcha?", "repo-thedougler-catpcha"],
  ])("%s -> %s", (question, id) => {
    expect(top(question)).toBe(id);
  });

  it("finds no figure for a how or why question, rather than guessing", () => {
    expect(answerFrom(index.search("How are backups done?"), "keyword").best).toBeNull();
    expect(answerFrom(index.search("favourite pizza topping"), "keyword").best).toBeNull();
    expect(answerFrom(index.search(""), "keyword").best).toBeNull();
  });
});

// Each example question, the figure it is bound to and the feed that holds that figure (Ask.astro's suggestions).
const examples: [string, string, Source][] = [
  ["Are you open to relocating?", "me-place", "page"],
  ["How many pods are running right now?", "live-pods", "live"],
  ["What's the uptime this week?", "live-health", "live"],
  ["How often do you deploy?", "live-automation", "live"],
  ["How much do you commit?", "github-activity", "github"],
  ["What languages do you write?", "github-languages", "github"],
];
const readyStates = (): Record<Source, SourceState> => ({
  page: { status: "ready", passages: profilePassages() },
  live: { status: "ready", passages: live },
  github: { status: "ready", passages: githubPassages(github) },
});

describe("example questions", () => {
  it("binds each example to one fact and one source, and answers from that fact when every source has data", () => {
    expect(EXAMPLES).toEqual(examples.map(([question, fact, source]) => ({ question, fact, source })));
    for (const [question, fact] of examples) {
      const hit = lookupSource(question, readyStates());
      expect(hit?.kind === "fact" && hit.passage.id).toBe(fact);
    }
  });

  // A missing feed, a failed feed or a feed without the bound figure must never answer with another topic's figure.
  it.each<[string, string, () => Record<Source, SourceState>, unknown]>([
    ...examples
      .filter(([, , source]) => source !== "page")
      .flatMap<[string, string, () => Record<Source, SourceState>, unknown]>(([question, , source]) => [
        [
          `${question} (${source} empty)`,
          question,
          () => ({ ...readyStates(), [source]: sourceState(source === "live" ? livePassages({}) : []) }),
          { kind: "unavailable", source },
        ],
        [
          `${question} (${source} failed)`,
          question,
          () => ({ ...readyStates(), [source]: sourceState(null) }),
          { kind: "unavailable", source },
        ],
      ]),
    [
      "pods while live loads",
      "How many pods are running right now?",
      () => ({ ...readyStates(), live: { status: "loading" } }),
      { kind: "loading", source: "live" },
    ],
    [
      "pods when live lacks pods",
      "How many pods are running right now?",
      () => ({ ...readyStates(), live: sourceState(livePassages({ uptime_7d_ratio: 0.9994 })) }),
      { kind: "unavailable", source: "live" },
    ],
    [
      "commits when GitHub failed",
      "how many commits did you make?",
      () => ({ ...readyStates(), github: sourceState(null) }),
      { kind: "unavailable", source: "github" },
    ],
    [
      "deploys when live has only CI jobs",
      "How often do you deploy?",
      () => ({ ...readyStates(), live: sourceState(livePassages({ ci_jobs_day: 140 })) }),
      { kind: "unavailable", source: "live" },
    ],
    [
      "commits by the day when GitHub failed",
      "How many commits did you make in the last day?",
      () => ({ ...readyStates(), github: sourceState(null) }),
      { kind: "unavailable", source: "github" },
    ],
    ["a how question about a figure that isn't here", "How are backups done?", readyStates, { kind: "explanation" }],
    ["a question no source covers", "favourite pizza topping", readyStates, null],
    ["a question no source covers, with a quantity", "How many bicycles do you own?", readyStates, null],
    [
      "a question no source covers yet",
      "What is catpcha?",
      () => ({ ...readyStates(), github: { status: "loading" } }),
      { kind: "loading", source: "github" },
    ],
  ])("%s", (_label, question, states, expected) => {
    expect(lookupSource(question, states())).toEqual(expected);
  });

  it("answers an example typed without its punctuation or capitals, and a neighbour of a failed feed", () => {
    const states = { ...readyStates(), github: sourceState(null) };
    const typed = lookupSource(" whats the uptime this week ", states);
    expect(typed?.kind === "fact" && typed.passage.id).toBe("live-health");
    const current = lookupSource("What's your current uptime?", states);
    expect(current?.kind === "fact" && current.passage.id).toBe("live-health");
  });
});

describe("GitHub passages", () => {
  const byId = new Map(githubPassages(github).map((p) => [p.id, p.text]));
  it("states the year's activity, the languages and the latest work from the data", () => {
    expect(byId.get("github-activity")).toBe(
      "In the last year on GitHub I made 17,572 commits, 3,008 pull requests and 4,448 issues.",
    );
    expect(byId.get("github-languages")).toBe(
      "My 5 active repositories are written mostly in TypeScript (2), Go (1), Python (1) and JavaScript (1).",
    );
    expect(byId.get("github-recent")).toBe("Most recently I've pushed to portfolio, hob and catpcha.");
  });
  it("quotes each repository's own words, and skips one with none", () => {
    expect(byId.get("repo-hobvtt-hob")).toBe(
      "A ridiculously adaptable virtual tabletop. An infinitely extendable, self-hosted virtual tabletop for people who take make-believe seriously.",
    );
    expect(byId.get("repo-thedougler-catpcha")).toBe("A self-hosted cat game that unlocks an encrypted note.");
    expect(byId.has("repo-thedougler-nido")).toBe(false);
  });
  it("answers a zero with the zero, not with no data", () => {
    const zeros = githubPassages({
      ...github,
      contributions: { total: 0, commits: 0, pullRequests: 0, issues: 0 },
      repositories: [],
    });
    expect(zeros.map((p) => p.text)).toEqual([
      "In the last year on GitHub I made 0 commits, 0 pull requests and 0 issues.",
    ]);
    expect(livePassages({ deploys_day: 0 }).find((p) => p.id === "live-automation")?.text).toContain("0 deploys");
  });
});

describe("tokenize", () => {
  it("drops stop words and stems plurals", () => {
    expect(tokenize("How are the backups done?")).toEqual(["backup", "done"]);
  });
});

describe("the page's copy", () => {
  // The language models read it, and it is public: no internal addresses, LAN or tailnet names, or machine names.
  const forbidden = [
    /\b10\.\d+\.\d+\.\d+\b/,
    /\b192\.168\./,
    /\.lan\b/,
    /ts\.net/,
    /***REMOVED***/i,
    /***REMOVED***/i,
    /onward\.today/i,
    /\b(***REMOVED***|***REMOVED***|***REMOVED***|***REMOVED***|***REMOVED***|***REMOVED***|***REMOVED***)\b/i,
  ];
  const visits = requestPath.flatMap((h) =>
    h.visit ? [[`${h.id} visit`, `${h.visit.cloudflare} ${h.visit.direct}`]] : [],
  );
  it.each([...[...profilePassages(), ...pagePassages()].map((p) => [p.id, p.text]), ...visits])(
    "%s is public-safe",
    (_, text) => {
      for (const re of forbidden) expect(text).not.toMatch(re);
    },
  );
});

describe("semantic ranking", () => {
  const passages: Passage[] = [
    { id: "a", topic: "A", text: "a" },
    { id: "b", topic: "B", text: "b" },
  ];
  it("ranks by cosine similarity and applies the threshold", () => {
    const vectors = new Map<string, number[]>([
      ["a", [1, 0, 0]],
      ["b", [0, 1, 0]],
    ]);
    const hits = semanticRank([0.9, 0.1, 0], vectors, passages);
    expect(hits[0].passage.id).toBe("a");
    expect(answerFrom(hits, "semantic").best?.passage.id).toBe("a");
    expect(answerFrom(semanticRank([0, 0, 1], vectors, passages), "semantic").best).toBeNull();
  });
  it("cosine handles zero vectors", () => {
    expect(cosine([0, 0], [1, 1])).toBe(0);
    expect(cosine([1, 2], [2, 4])).toBeCloseTo(1);
  });
});

describe("live figures", () => {
  it("turns showcase figures into answers", () => {
    expect(
      livePassages({
        machines_online: 4,
        machines_expected: 4,
        pods_running: 212,
        workloads: 87,
        cpu_used_ratio: 0.234,
      }).map((p) => p.text),
    ).toEqual([
      "Right now 4 of 4 machines are online.",
      "Right now 212 pods are running across 87 workloads.",
      "Right now the cluster is using 23.4% of its CPU.",
    ]);
  });
  it("leaves out missing or invalid figures", () => {
    expect(livePassages({})).toEqual([]);
    expect(livePassages({ machines_online: Number.NaN, machines_expected: 4 })).toEqual([]);
  });
});
