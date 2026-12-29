// Retrieval for the AI section. Two rankers over the same passages:
// - keyword: BM25 over words and the passage's keywords, available instantly and everywhere;
// - semantic: cosine similarity between embeddings from the in-browser model, when it is loaded.
// Nothing here is a fact of its own. Passages are built from what is queried when the page loads (the cluster's live
// figures, my GitHub account) and from the page's own copy (site.ts); the sentences are fixed templates filled
// with those values, so an answer is always the data, word for word. A question about a figure that didn't arrive says
// so, and is never answered with a figure about something else (lookupSource).
import {
  about,
  ai,
  capabilities,
  caseStudies,
  caseStudyFacts,
  contributions,
  deliveryPath,
  person,
  requestPath,
  skills,
} from "../../data/site";
import type { GitHubFacts } from "../github";
import { has as present, percent, type LiveFigures } from "../live";

export type Passage = { id: string; topic: string; text: string; keywords?: string[] };
export type Hit = { passage: Passage; score: number };
export type Answer = { best: Hit | null; related: Hit[]; mode: "keyword" | "semantic" };

// How many, how much and how often ask for a figure without saying which, so they are no more a topic than "the" is.
const STOP = new Set(
  "a an and are as at be by can do does for from has have how i in is it its me my of on or so that the this to was what when where which who why will with you your about does did many much often".split(
    " ",
  ),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/[\s-]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

// A light suffix stripper: enough to match "backups"/"backup" and "reboots"/"rebooting"/"reboot".
function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && w.endsWith("es") && !w.endsWith("ses")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  return w;
}

export class KeywordIndex {
  private docs: { passage: Passage; terms: Map<string, number>; length: number }[] = [];
  private df = new Map<string, number>();
  private avgLength = 0;

  constructor(passages: Passage[]) {
    for (const passage of passages) {
      const tokens = [
        ...tokenize(passage.topic),
        ...tokenize(passage.text),
        ...(passage.keywords ?? []).flatMap(tokenize),
        ...(passage.keywords ?? []).flatMap(tokenize),
      ];
      const terms = new Map<string, number>();
      for (const t of tokens) terms.set(t, (terms.get(t) ?? 0) + 1);
      for (const t of terms.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ passage, terms, length: tokens.length });
    }
    this.avgLength = this.docs.reduce((s, d) => s + d.length, 0) / Math.max(1, this.docs.length);
  }

  search(query: string, k1 = 1.4, b = 0.75): Hit[] {
    const q = [...new Set(tokenize(query))];
    if (!q.length) return [];
    const n = this.docs.length;
    return this.docs
      .map(({ passage, terms, length }) => {
        let score = 0;
        for (const t of q) {
          const f = terms.get(t);
          if (!f) continue;
          const df = this.df.get(t) ?? 0;
          const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
          score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * length) / this.avgLength)));
        }
        return { passage, score };
      })
      .filter((h) => h.score > 0)
      .sort((a, b) => b.score - a.score);
  }
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function semanticRank(
  query: ArrayLike<number>,
  vectors: Map<string, ArrayLike<number>>,
  passages: Passage[],
): Hit[] {
  return passages
    .filter((p) => vectors.has(p.id))
    .map((passage) => ({ passage, score: cosine(query, vectors.get(passage.id)!) }))
    .sort((a, b) => b.score - a.score);
}

// Thresholds below which the search says it has no write-up, rather than returning a weak guess.
export const KEYWORD_MIN = 1.2;
export const SEMANTIC_MIN = 0.62;

export function answerFrom(hits: Hit[], mode: Answer["mode"]): Answer {
  const min = mode === "semantic" ? SEMANTIC_MIN : KEYWORD_MIN;
  const good = hits.filter((h) => h.score >= min);
  if (!good.length) return { best: null, related: [], mode };
  // Related answers must be close to the best one, so a strong match is not padded with noise.
  const floor = mode === "semantic" ? good[0].score - 0.08 : good[0].score * 0.55;
  return { best: good[0], related: good.slice(1, 3).filter((h) => h.score >= floor), mode };
}

// Where a fact comes from: the cluster (/api/live), my GitHub account (/api/github), or the page's own copy (site.ts),
// which is always here.
export type Source = "live" | "github" | "page";

// What each fact is about, and the words that ask for it. They are kept apart from the figures so that a question about
// a figure that didn't arrive is still recognised. A passage takes only the words its own figures answer; words too
// vague to say which feed a question belongs to ("now", "busy") are added where the passage is built.
const TOPICS = {
  "me-role": {
    source: "page",
    topic: "What I'm looking for",
    keywords: ["role", "looking", "position", "sysadmin", "infrastructure", "platform", "sre"],
  },
  "me-place": {
    source: "page",
    topic: "Where I work",
    keywords: [
      "based",
      "location",
      "located",
      "remote",
      "hybrid",
      "onsite",
      "on-site",
      "relocate",
      "relocating",
      "timezone",
    ],
  },
  "me-availability": {
    source: "page",
    topic: "When I can start",
    keywords: ["available", "availability", "start", "notice", "hire", "full-time"],
  },
  "live-machines": { source: "live", topic: "Machines", keywords: ["machines", "nodes", "online"] },
  "live-pods": { source: "live", topic: "Workloads", keywords: ["pods", "containers", "running", "workloads"] },
  "live-usage": { source: "live", topic: "Capacity", keywords: ["cpu", "memory", "ram", "load", "usage"] },
  "live-health": {
    source: "live",
    topic: "Reliability",
    keywords: ["uptime", "sla", "health", "reliability", "checks", "latency", "response", "performance"],
  },
  "live-automation": {
    source: "live",
    topic: "Deploys and CI",
    keywords: ["deploys", "deployments", "deploy", "ship", "ci", "jobs", "builds", "backups"],
  },
  "live-prs": {
    source: "live",
    topic: "Delivery",
    keywords: ["pull requests", "prs", "merged", "changes", "delivery", "velocity"],
  },
  "live-power": { source: "live", topic: "Power", keywords: ["power", "watts", "energy", "electricity"] },
  "live-security": {
    source: "live",
    topic: "Security",
    keywords: ["attacks", "hackers", "blocked", "security", "crowdsec"],
  },
  "github-activity": {
    source: "github",
    topic: "On GitHub, last year",
    keywords: ["github", "commits", "activity", "contributions", "productive", "output", "pull requests"],
  },
  "github-languages": {
    source: "github",
    topic: "Languages",
    keywords: ["languages", "language", "write", "code", "programming", "stack"],
  },
  "github-recent": {
    source: "github",
    topic: "Lately",
    keywords: ["working on", "lately", "recent", "recently", "projects"],
  },
} satisfies Record<string, { source: Source; topic: string; keywords: string[] }>;
type TopicId = keyof typeof TOPICS;

// A topic's passage. `absent` are the topic's words whose figure is missing, so a question about backups never lands on
// a sentence without them.
function fact(
  id: TopicId,
  text: string,
  { vague = [], absent = [] }: { vague?: string[]; absent?: string[] } = {},
): Passage {
  const { topic, keywords } = TOPICS[id];
  return { id, topic, text, keywords: [...keywords.filter((k) => !absent.includes(k)), ...vague] };
}

// What a recruiter asks first, and each case study's outcome, in the page's own words (site.ts).
export function profilePassages(): Passage[] {
  return [
    fact("me-role", `${person.role}. ${person.alsoWelcome}.`),
    fact("me-place", `${person.place}: ${person.clock}. ${person.arrangements}.`),
    fact("me-availability", `${person.availability}.`),
    ...caseStudies.map((c) => ({
      id: `result-${c.id}`,
      topic: c.title,
      text: c.result,
      keywords: ["experience", "achievement", "built", "project"],
    })),
  ];
}

// Live figures from the public showcase metrics, turned into passages the search can return.
const pct = (r: number) => percent(r, 1);

export function livePassages(f: LiveFigures): Passage[] {
  const out: Passage[] = [];
  const has = (k: Parameters<typeof present>[1]) => present(f, k);
  const without = (k: Parameters<typeof present>[1], words: string[]) => (has(k) ? [] : words);
  if (has("machines_online") && has("machines_expected"))
    out.push(
      fact("live-machines", `Right now ${f.machines_online} of ${f.machines_expected} machines are online.`, {
        vague: ["now", "up"],
      }),
    );
  if (has("pods_running") || has("workloads")) {
    const bits = [
      has("pods_running") ? `${f.pods_running} pods are running` : "",
      has("workloads") ? `across ${f.workloads} workloads` : "",
    ]
      .filter(Boolean)
      .join(" ");
    out.push(
      fact("live-pods", `Right now ${bits}.`, {
        vague: ["now"],
        absent: [...without("pods_running", ["pods", "containers", "running"]), ...without("workloads", ["workloads"])],
      }),
    );
  }
  if (has("cpu_used_ratio") || has("memory_used_ratio"))
    out.push(
      fact(
        "live-usage",
        `Right now the cluster is using ${[has("cpu_used_ratio") ? `${pct(f.cpu_used_ratio!)} of its CPU` : "", has("memory_used_ratio") ? `${pct(f.memory_used_ratio!)} of its memory` : ""].filter(Boolean).join(" and ")}.`,
        {
          vague: ["now", "busy"],
          absent: [...without("cpu_used_ratio", ["cpu"]), ...without("memory_used_ratio", ["memory", "ram"])],
        },
      ),
    );
  if (has("checks_passing_ratio") || has("uptime_7d_ratio") || has("check_response_seconds"))
    out.push(
      fact(
        "live-health",
        [
          has("uptime_7d_ratio")
            ? `Over the last 7 days, ${percent(f.uptime_7d_ratio!)} of service checks passed.`
            : "",
          has("checks_passing_ratio") ? `Right now ${pct(f.checks_passing_ratio!)} are passing.` : "",
          has("check_response_seconds")
            ? `Services answer the checks in ${Math.round(f.check_response_seconds! * 1000)} ms on average.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
        {
          absent: [
            ...without("uptime_7d_ratio", ["uptime", "sla"]),
            ...without("check_response_seconds", ["latency", "response", "performance"]),
          ],
        },
      ),
    );
  if (has("deploys_day") || has("ci_jobs_day") || has("backups_day"))
    out.push(
      fact(
        "live-automation",
        `In the last day the automation ran ${[has("deploys_day") ? `${f.deploys_day} deploys` : "", has("ci_jobs_day") ? `${f.ci_jobs_day} CI jobs` : "", has("backups_day") ? `${f.backups_day} backups` : ""].filter(Boolean).join(", ")}.`,
        {
          vague: ["today", "automation"],
          absent: [
            ...without("deploys_day", ["deploys", "deployments", "deploy", "ship"]),
            ...without("ci_jobs_day", ["ci", "jobs", "builds"]),
            ...without("backups_day", ["backups"]),
          ],
        },
      ),
    );
  if (has("pull_requests_merged"))
    out.push(
      fact(
        "live-prs",
        `The homelab's repository has merged ${f.pull_requests_merged} pull requests since it began, each through CI and the merge gate.`,
      ),
    );
  if (has("power_watts"))
    out.push(fact("live-power", `Right now the homelab draws about ${Math.round(f.power_watts!)} watts.`));
  if (has("requests_blocked_1h") || has("attacks_1h"))
    out.push(
      fact(
        "live-security",
        `In the last hour ${[has("attacks_1h") ? `${f.attacks_1h} attacks were detected` : "", has("requests_blocked_1h") ? `${f.requests_blocked_1h} requests were blocked` : ""].filter(Boolean).join(" and ")} at the edge of the public services.`,
        {
          absent: [...without("attacks_1h", ["attacks", "hackers"]), ...without("requests_blocked_1h", ["blocked"])],
        },
      ),
    );
  return out;
}

const count = new Intl.NumberFormat("en-GB");
const list = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

// My GitHub account, turned into passages: the last year's activity, the languages of my active repositories, what
// I'm working on, and each repository's own description (and, for public ones, its README's first paragraph). A year
// of zero contributions is an answer; an empty payload has none.
export function githubPassages(g: GitHubFacts): Passage[] {
  const out: Passage[] = [];
  const c = g.contributions;
  const repositories = g.repositories ?? [];
  if (Number.isFinite(c?.total))
    out.push(
      fact(
        "github-activity",
        `In the last year on GitHub I made ${count.format(c.commits)} commits, ${count.format(c.pullRequests)} pull requests and ${count.format(c.issues)} issues.`,
        { vague: ["work"] },
      ),
    );
  const byLanguage = new Map<string, number>();
  for (const r of repositories) if (r.language) byLanguage.set(r.language, (byLanguage.get(r.language) ?? 0) + 1);
  if (byLanguage.size)
    out.push(
      fact(
        "github-languages",
        `My ${repositories.length} active repositories are written mostly in ${list([...byLanguage].sort((a, b) => b[1] - a[1]).map(([lang, n]) => `${lang} (${n})`))}.`,
        { vague: [...byLanguage.keys()].map((l) => l.toLowerCase()) },
      ),
    );
  const recent = repositories.slice(0, 3).map((r) => r.name);
  if (recent.length)
    out.push(
      fact("github-recent", `Most recently I've pushed to ${list(recent)}.`, {
        vague: ["current", "currently", "now", "busy"],
      }),
    );
  for (const r of repositories) {
    const text = [r.description, r.summary].filter(Boolean).join(" ");
    if (!text) continue;
    out.push({
      id: `repo-${r.owner}-${r.name}`.toLowerCase(),
      topic: r.name,
      text,
      keywords: [r.name, ...r.name.split("-"), ...(r.language ? [r.language.toLowerCase()] : [])],
    });
  }
  return out;
}

// The page's own copy, which the language models may also answer from: how I work, what I bring, my case studies and
// smaller contributions, and the two paths this site draws (how a request reaches it, how a change ships). It is
// already on the page, so it can't drift from it. What the lookup also uses is in profilePassages.
export function pagePassages(): Passage[] {
  return [
    { id: "page-about", topic: "How I learned", text: about.lede },
    { id: "page-skills", topic: "Skills", text: `${skills.map((s) => `${s.name}: ${s.tools}`).join(". ")}.` },
    ...about.traits.map((t, i) => ({ id: `page-trait-${i}`, topic: t.title.replace(/\.$/, ""), text: t.body })),
    { id: "page-ai", topic: "How I use AI", text: ai.lede },
    ...[...ai.split, ...ai.limits, ai.offer].map((a, i) => ({
      id: `page-ai-${i}`,
      topic: a.title.replace(/\.$/, ""),
      text: a.body,
    })),
    ...capabilities.map((c, i) => ({ id: `page-capability-${i}`, topic: c.title, text: c.body })),
    ...caseStudies.map((c) => ({
      id: `page-case-${c.id}`,
      topic: c.title,
      text: [...caseStudyFacts(c), ...(c.steps ?? []).map((s) => [s.title, s.body])]
        .map(([label, body]) => `${label}: ${body}`)
        .join(" "),
    })),
    {
      id: "page-contributions",
      topic: "Contributions to other projects",
      text: contributions.map((c) => `${c.repo} (${c.kind.toLowerCase()}): ${c.body}`).join(" "),
    },
    {
      id: "page-request",
      topic: "How a request reaches this site",
      text: requestPath.map((h) => `${h.name}: ${h.body}`).join(" "),
    },
    {
      id: "page-delivery",
      topic: "How a change ships",
      text: deliveryPath.map((s) => `${s.name}: ${s.body}`).join(" "),
    },
  ];
}

// The example questions on the page (Ask.astro), each bound to the one fact that answers it and the feed it comes from.
// Asked by its button or typed, an example is answered by that fact or not at all.
export const EXAMPLES: { question: string; fact: TopicId; source: Source }[] = [
  { question: "Are you open to relocating?", fact: "me-place", source: "page" },
  { question: "How many pods are running right now?", fact: "live-pods", source: "live" },
  { question: "What's the uptime this week?", fact: "live-health", source: "live" },
  { question: "How often do you deploy?", fact: "live-automation", source: "live" },
  { question: "How much do you commit?", fact: "github-activity", source: "github" },
  { question: "What languages do you write?", fact: "github-languages", source: "github" },
];

export type SourceState = { status: "loading" } | { status: "unavailable" } | { status: "ready"; passages: Passage[] };
export type SourceStates = Record<Source, SourceState>;

// A feed that failed (null) or came back with nothing to say is unavailable. Zeros are figures, so they are ready.
export function sourceState(passages: Passage[] | null): SourceState {
  return passages?.length ? { status: "ready", passages } : { status: "unavailable" };
}

// What a question asks for: a fact; a figure whose feed is still loading or doesn't have it; or, for a how or why
// question about such a figure, an explanation, which no figure gives.
export type Lookup =
  | { kind: "fact"; passage: Passage }
  | { kind: "loading"; source: Source }
  | { kind: "unavailable"; source: Source }
  | { kind: "explanation" };

// Stands in the rankings for the figures a topic is missing, so that a question about them finds the gap rather than
// the nearest other figure. It is never shown.
export type Gap = Passage & { source: Source };
const isGap = (p: Passage): p is Gap => "source" in p;

export function gapsIn(states: SourceStates): Gap[] {
  return Object.entries(TOPICS).flatMap(([id, { source, keywords }]) => {
    const state = states[source];
    const found = state.status === "ready" ? state.passages.find((p) => p.id === id) : undefined;
    const missing = found ? keywords.filter((k) => !found.keywords?.includes(k)) : keywords;
    return missing.length ? [{ id: `missing-${id}`, topic: "", text: "", keywords: missing, source }] : [];
  });
}

// "How are backups done?" asks for an explanation; "How many backups ran?" asks for a figure.
export const wantsExplanation = (question: string): boolean =>
  /^\s*(why|how\s+(is|are|was|were|do|does|did|can|could|would|should|have|has|to))\b/i.test(question);

// What the best-ranked passage means for the question: itself, or what its gap says about the feed.
export function resolveMatch(question: string, best: Passage, states: SourceStates): Lookup {
  if (!isGap(best)) return { kind: "fact", passage: best };
  if (states[best.source].status === "loading") return { kind: "loading", source: best.source };
  return wantsExplanation(question) ? { kind: "explanation" } : { kind: "unavailable", source: best.source };
}

const plain = (question: string) =>
  question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .trim()
    .replace(/\s+/g, " ");

// Routes a question by its words, before any semantic ranking: an example to its own fact, any other to the best
// match among the facts, the gaps and `copy` (the page's copy, for the language models). Null means that nothing here
// covers it. While a feed is loading that can't be known yet, so the question waits for it.
export function lookupSource(question: string, states: SourceStates, copy: Passage[] = []): Lookup | null {
  const gaps = gapsIn(states);
  const example = EXAMPLES.find((e) => plain(e.question) === plain(question));
  if (example) {
    const state = states[example.source];
    if (state.status === "loading") return { kind: "loading", source: example.source };
    const passage = state.status === "ready" ? state.passages.find((p) => p.id === example.fact) : undefined;
    // The passage may be there without the figure asked for: "140 CI jobs" doesn't answer how often I deploy.
    const gap = gaps.find((g) => g.id === `missing-${example.fact}`);
    const words = new Set(tokenize(question));
    const lacking = gap?.keywords?.some((k) => tokenize(k).some((t) => words.has(t)));
    return passage && !lacking ? { kind: "fact", passage } : { kind: "unavailable", source: example.source };
  }
  const facts = Object.values(states).flatMap((s) => (s.status === "ready" ? s.passages : []));
  const { best } = answerFrom(new KeywordIndex([...facts, ...copy, ...gaps]).search(question), "keyword");
  if (best) return resolveMatch(question, best.passage, states);
  const loading = (Object.keys(states) as Source[]).find((s) => states[s].status === "loading");
  return loading ? { kind: "loading", source: loading } : null;
}
