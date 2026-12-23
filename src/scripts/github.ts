// What my GitHub account shows right now, as /api/github serves it (server/github.go, refreshed hourly): the last
// year's contributions, my active repositories (private ones by name and description only), and the ones I've pinned.
// Fetched once per page and shared by the AI section, the stats strip and the projects list, like the live figures.
import type { Stat } from "./live";
export type Repo = {
  owner: string;
  name: string;
  description: string;
  language: string | null;
  pushedAt: string;
  private: boolean;
  url?: string; // public repositories only
  summary?: string; // the README's first paragraph, public repositories only
};

// A pull request of mine to someone else's public project: a recent one, or one the case studies feature (site.ts),
// which alone can be closed.
export type Upstream = {
  repo: string;
  title: string;
  url: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  createdAt: string;
  mergedAt: string | null;
  stars: number;
};

export type GitHubFacts = {
  at: string;
  contributions: { total: number; commits: number; pullRequests: number; issues: number };
  repositories: Repo[];
  pinned: Repo[];
  upstream: Upstream[];
};

const whole = new Intl.NumberFormat("en-GB");

// The year's output for the stats strip, beside the cluster's live figures. Commits count my agents' work too: they
// commit as me, through the same pull requests and checks.
export function githubStats(g: GitHubFacts): Stat[] {
  const c = g.contributions;
  const out: Stat[] = [];
  if (c.commits > 0)
    out.push({ id: "commits", value: whole.format(c.commits), label: "commits in the last year, with my agents" });
  if (c.pullRequests > 0)
    out.push({ id: "pull-requests", value: whole.format(c.pullRequests), label: "pull requests in the last year" });
  return out;
}

let shared: Promise<GitHubFacts | null> | null = null;

export function fetchGitHub(fetchImpl: typeof fetch = fetch): Promise<GitHubFacts | null> {
  shared ??= fetchImpl("/api/github", { headers: { accept: "application/json" } })
    .then((r) => (r.ok ? (r.json() as Promise<GitHubFacts>) : null))
    .catch(() => null);
  return shared;
}
