// What /api/live and /api/github answer in production, frozen so every browser test sees the same page.
export const LIVE = {
  machines_online: 4, machines_expected: 4, pods_running: 212, workloads: 87,
  uptime_7d_ratio: 0.9994, check_response_seconds: 0.038, deploys_day: 12, ci_jobs_day: 140, pull_requests_merged: 2213,
  at: "2026-12-19T00:00:00Z",
};

export const GITHUB = {
  at: "2026-12-21T00:00:00Z",
  contributions: { total: 25088, commits: 17572, pullRequests: 3008, issues: 4448 },
  repositories: [
    { owner: "Thedougler", name: "portfolio", description: "Nick Davenock's portfolio site: an Astro page in a small Go server, run on his homelab's K3s cluster.", language: "TypeScript", pushedAt: "2026-12-21T02:00:00Z", private: true },
    { owner: "hobvtt", name: "hob", description: "A ridiculously adaptable virtual tabletop.", language: "TypeScript", pushedAt: "2026-12-21T01:00:00Z", private: false, url: "https://github.com/hobvtt/hob", summary: "An infinitely extendable, self-hosted virtual tabletop for people who take make-believe seriously." },
    { owner: "Thedougler", name: "homelab-ops", description: "Agent-operated homelab control repo.", language: "Python", pushedAt: "2026-12-20T00:00:00Z", private: true },
  ],
  pinned: [
    { owner: "hobvtt", name: "hob", description: "A ridiculously adaptable virtual tabletop.", language: "TypeScript", pushedAt: "2026-12-21T01:00:00Z", private: false, url: "https://github.com/hobvtt/hob", summary: "An infinitely extendable, self-hosted virtual tabletop for people who take make-believe seriously." },
  ],
  upstream: [
    { repo: "medik8s/self-node-remediation", title: "Don't fence a node again right after it recovers", url: "https://github.com/medik8s/self-node-remediation/pull/408", state: "OPEN", createdAt: "2026-12-10T00:00:00Z", mergedAt: null, stars: 150 },
  ],
};
