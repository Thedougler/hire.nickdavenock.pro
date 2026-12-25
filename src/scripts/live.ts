// The cluster's live public figures, as /api/live serves them from the homelab's showcase recording rules (the same
// figures as the public dashboard). Fetched once per page and shared by every section that shows them.
export type LiveKey =
  | "machines_online"
  | "machines_expected"
  | "pods_running"
  | "containers_running"
  | "workloads"
  | "cpu_used_ratio"
  | "memory_used_ratio"
  | "checks_passing_ratio"
  | "uptime_7d_ratio"
  | "check_response_seconds"
  | "deploys_day"
  | "ci_jobs_day"
  | "backups_day"
  | "pull_requests_merged"
  | "power_watts"
  | "requests_blocked_1h"
  | "attacks_1h";
export type LiveFigures = Partial<Record<LiveKey, number>> & { at?: string };

let shared: Promise<LiveFigures | null> | null = null;

export function fetchLive(): Promise<LiveFigures | null> {
  shared ??= fetch("/api/live", { headers: { accept: "application/json" } })
    .then((r) => (r.ok ? (r.json() as Promise<LiveFigures>) : null))
    .catch(() => null);
  return shared;
}

export const has = (f: LiveFigures, k: LiveKey): boolean => typeof f[k] === "number" && Number.isFinite(f[k]);

const whole = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
// The 7-day share of service checks that passed keeps two decimals, since the interesting part of 99.9x% is the last
// digit; a perfect week reads 100%.
export const percent = (r: number, digits = 2): string => `${Number((r * 100).toFixed(digits))}%`;

export type Stat = { id: string; value: string; label: string };

// The three figures beside my name (Hero.astro); my lab shows the others. Their labels are in the HTML from the start, so
// the figures can arrive without moving anything.
export const HEADLINE = [
  { id: "uptime", label: "service checks passed, last 7 days" },
  { id: "machines", label: "machines up right now" },
  { id: "prs", label: "pull requests merged into my lab" },
];
const headline = (id: string, value: string): Stat => ({ id, value, label: HEADLINE.find((h) => h.id === id)!.label });
export const isHeadline = (s: Stat): boolean => HEADLINE.some((h) => h.id === s.id);

// The reliability, speed and delivery figures, in the order the page shows them. Missing figures are left out rather
// than shown as zero.
export function stats(f: LiveFigures): Stat[] {
  const out: Stat[] = [];
  if (has(f, "uptime_7d_ratio")) out.push(headline("uptime", percent(f.uptime_7d_ratio!)));
  if (has(f, "machines_online") && has(f, "machines_expected"))
    out.push(headline("machines", `${f.machines_online}/${f.machines_expected}`));
  if (has(f, "check_response_seconds"))
    out.push({
      id: "response",
      value: `${whole.format(f.check_response_seconds! * 1000)} ms`,
      label: "average service response",
    });
  if (has(f, "deploys_day"))
    out.push({ id: "deploys", value: whole.format(f.deploys_day!), label: "deploys in the last day" });
  if (has(f, "ci_jobs_day"))
    out.push({ id: "ci", value: whole.format(f.ci_jobs_day!), label: "CI jobs in the last day" });
  if (has(f, "pull_requests_merged")) out.push(headline("prs", whole.format(f.pull_requests_merged!)));
  return out;
}
