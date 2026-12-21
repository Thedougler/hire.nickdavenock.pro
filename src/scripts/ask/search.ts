// Retrieval for the AI section. Two rankers over the same passages:
// - keyword: BM25 over words and the passage's keywords, available instantly and everywhere;
// - semantic: cosine similarity between embeddings from the in-browser model, when it is loaded.
// Nothing here is a hand-written fact. Passages are built from what is queried when the page loads (the cluster's
// live figures, my GitHub account) and from the page's own copy (site.ts); the sentences are fixed templates filled
// with those values, so an answer is always the data, word for word. A question without a matching passage never
// reaches a language model.
import { about, capabilities, deliveryPath, requestPath } from "../../data/site";
import type { GitHubFacts } from "../github";
import { has as present, percent, type LiveFigures } from "../live";

export type Passage = { id: string; topic: string; text: string; keywords?: string[] };
export type Hit = { passage: Passage; score: number };
export type Answer = { best: Hit | null; related: Hit[]; mode: "keyword" | "semantic" };

const STOP = new Set(
  "a an and are as at be by can do does for from has have how i in is it its me my of on or so that the this to was what when where which who why will with you your about does did".split(" "),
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
      const tokens = [...tokenize(passage.topic), ...tokenize(passage.text), ...(passage.keywords ?? []).flatMap(tokenize), ...(passage.keywords ?? []).flatMap(tokenize)];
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
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function semanticRank(query: ArrayLike<number>, vectors: Map<string, ArrayLike<number>>, passages: Passage[]): Hit[] {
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

// Live figures from the public showcase metrics, turned into passages the search can return.
const pct = (r: number) => percent(r, 1);

export function livePassages(f: LiveFigures): Passage[] {
  const out: Passage[] = [];
  const has = (k: Parameters<typeof present>[1]) => present(f, k);
  if (has("machines_online") && has("machines_expected"))
    out.push({ id: "live-machines", topic: "Machines", text: `Right now ${f.machines_online} of ${f.machines_expected} machines are online.`, keywords: ["live", "now", "machines", "nodes", "online", "up"] });
  if (has("pods_running") || has("workloads")) {
    const bits = [has("pods_running") ? `${f.pods_running} pods are running` : "", has("workloads") ? `across ${f.workloads} workloads` : ""].filter(Boolean).join(" ");
    out.push({ id: "live-pods", topic: "Workloads", text: `Right now ${bits}.`, keywords: ["live", "now", "pods", "containers", "workloads", "how many", "running"] });
  }
  if (has("cpu_used_ratio") || has("memory_used_ratio"))
    out.push({ id: "live-usage", topic: "Capacity", text: `Right now the cluster is using ${[has("cpu_used_ratio") ? `${pct(f.cpu_used_ratio!)} of its CPU` : "", has("memory_used_ratio") ? `${pct(f.memory_used_ratio!)} of its memory` : ""].filter(Boolean).join(" and ")}.`, keywords: ["live", "now", "cpu", "memory", "ram", "load", "usage", "busy"] });
  if (has("checks_passing_ratio") || has("uptime_7d_ratio") || has("check_response_seconds"))
    out.push({ id: "live-health", topic: "Reliability", text: [
      has("uptime_7d_ratio") ? `Over the last 7 days, ${percent(f.uptime_7d_ratio!)} of service checks passed.` : "",
      has("checks_passing_ratio") ? `Right now ${pct(f.checks_passing_ratio!)} are passing.` : "",
      has("check_response_seconds") ? `Services answer the checks in ${Math.round(f.check_response_seconds! * 1000)} ms on average.` : "",
    ].filter(Boolean).join(" "), keywords: ["live", "uptime", "availability", "health", "reliability", "sla", "checks", "latency", "response", "performance"] });
  if (has("deploys_day") || has("ci_jobs_day") || has("backups_day"))
    // Keywords only for the figures present, so a question about backups never lands on a sentence without them.
    out.push({ id: "live-automation", topic: "Deploys and CI", text: `In the last day the automation ran ${[has("deploys_day") ? `${f.deploys_day} deploys` : "", has("ci_jobs_day") ? `${f.ci_jobs_day} CI jobs` : "", has("backups_day") ? `${f.backups_day} backups` : ""].filter(Boolean).join(", ")}.`, keywords: ["live", "today", "automation", ...(has("deploys_day") ? ["deploys", "deployments", "deploy", "often", "ship"] : []), ...(has("ci_jobs_day") ? ["ci", "jobs", "builds"] : []), ...(has("backups_day") ? ["backups"] : [])] });
  if (has("pull_requests_merged"))
    out.push({ id: "live-prs", topic: "Delivery", text: `The homelab's repository has merged ${f.pull_requests_merged} pull requests since it began, each through CI and the merge gate.`, keywords: ["live", "pull requests", "prs", "merged", "changes", "delivery", "velocity"] });
  if (has("power_watts"))
    out.push({ id: "live-power", topic: "Power", text: `Right now the homelab draws about ${Math.round(f.power_watts!)} watts.`, keywords: ["live", "power", "watts", "energy", "electricity"] });
  if (has("requests_blocked_1h") || has("attacks_1h"))
    out.push({ id: "live-security", topic: "Security", text: `In the last hour ${[has("attacks_1h") ? `${f.attacks_1h} attacks were detected` : "", has("requests_blocked_1h") ? `${f.requests_blocked_1h} requests were blocked` : ""].filter(Boolean).join(" and ")} at the edge of the public services.`, keywords: ["live", "attacks", "blocked", "security", "crowdsec", "hackers"] });
  return out;
}

const count = new Intl.NumberFormat("en-GB");
const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

// My GitHub account, turned into passages: the last year's activity, the languages of my active repositories, what
// I'm working on, and each repository's own description (and, for public ones, its README's first paragraph).
export function githubPassages(g: GitHubFacts): Passage[] {
  const out: Passage[] = [];
  const c = g.contributions;
  if (c.total > 0)
    out.push({ id: "github-activity", topic: "On GitHub, last year", text: `In the last year on GitHub I made ${count.format(c.commits)} commits, ${count.format(c.pullRequests)} pull requests and ${count.format(c.issues)} issues.`, keywords: ["github", "commits", "activity", "contributions", "productive", "output", "how much", "pull requests", "work"] });
  const byLanguage = new Map<string, number>();
  for (const r of g.repositories) if (r.language) byLanguage.set(r.language, (byLanguage.get(r.language) ?? 0) + 1);
  if (byLanguage.size)
    out.push({ id: "github-languages", topic: "Languages", text: `My ${g.repositories.length} active repositories are written mostly in ${list([...byLanguage].sort((a, b) => b[1] - a[1]).map(([lang, n]) => `${lang} (${n})`))}.`, keywords: ["languages", "language", "write", "code", "programming", "stack", ...[...byLanguage.keys()].map((l) => l.toLowerCase())] });
  const recent = g.repositories.slice(0, 3).map((r) => r.name);
  if (recent.length)
    out.push({ id: "github-recent", topic: "Lately", text: `Most recently I've pushed to ${list(recent)}.`, keywords: ["working on", "lately", "recent", "recently", "current", "currently", "now", "projects", "busy"] });
  for (const r of g.repositories) {
    const text = [r.description, r.summary].filter(Boolean).join(" ");
    if (!text) continue;
    out.push({ id: `repo-${r.owner}-${r.name}`.toLowerCase(), topic: r.name, text, keywords: [r.name, ...r.name.split("-"), ...(r.language ? [r.language.toLowerCase()] : [])] });
  }
  return out;
}

// The page's own copy, which the language models may also answer from: how I work, what I bring, and the two paths
// this site draws (how a request reaches it, how a change ships). It is already on the page, so it can't drift from it.
export function pagePassages(): Passage[] {
  return [
    { id: "page-about", topic: "Who I am", text: about.lede },
    ...about.traits.map((t, i) => ({ id: `page-trait-${i}`, topic: t.title.replace(/\.$/, ""), text: t.body })),
    ...capabilities.map((c, i) => ({ id: `page-capability-${i}`, topic: c.title, text: c.body })),
    { id: "page-request", topic: "How a request reaches this site", text: requestPath.map((h) => `${h.name}: ${h.body}`).join(" ") },
    { id: "page-delivery", topic: "How a change ships", text: deliveryPath.map((s) => `${s.name}: ${s.body}`).join(" ") },
  ];
}
