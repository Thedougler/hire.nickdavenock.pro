// The live figure beside my name, from /api/live, which serves the homelab's showcase recording rules (the same figures as
// the public dashboard). The answer holds more than this type, which has only what the page reads.
export type LiveFigures = { uptime_7d_ratio?: number };

export function fetchLive(): Promise<LiveFigures | null> {
  return fetch("/api/live", { headers: { accept: "application/json" } })
    .then((r) => (r.ok ? (r.json() as Promise<LiveFigures>) : null))
    .catch(() => null);
}

// The 7-day share of service checks that passed (Hero.astro, which has its label in the HTML from the start). It keeps two
// decimals, since the interesting part of 99.9x% is the last digit; a perfect week reads 100%. Null when it's missing.
export const healthChecks = ({ uptime_7d_ratio: share }: LiveFigures): string | null =>
  Number.isFinite(share) ? `${Number((share! * 100).toFixed(2))}%` : null;
