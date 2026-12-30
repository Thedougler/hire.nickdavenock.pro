// Shows the live figure beside my name, and says when my home servers don't answer. /api/live reads the figure from the
// homelab's showcase recording rules, as the public dashboard does, and leaves it out when Prometheus has no value for it.
export type LiveFigures = { uptime_7d_ratio?: number };

// The figures, null when there are none, or "unanswered" when something in front of the server had to answer for it:
// Cloudflare or the homelab's proxy. The server's own errors have a `message` (docs/server.md), and theirs don't.
// Cloudflare docs: fundamentals/reference/error-responses, "Response fields"
async function fetchLive(): Promise<LiveFigures | "unanswered" | null> {
  try {
    const r = await fetch("/api/live", { headers: { accept: "application/json" } });
    if (r.ok) return (await r.json()) as LiveFigures;
    if (r.status < 500) return null;
    const problem = (await r.json().catch(() => null)) as { message?: unknown } | null;
    return typeof problem?.message === "string" ? null : "unanswered";
  } catch {
    return null; // The connection dropped, which can be the visitor's own.
  }
}

// The 7-day share of service checks that passed (Hero.astro, which has its label in the HTML from the start). It keeps two
// decimals, since the interesting part of 99.9x% is the last digit; a perfect week reads 100%. Null when it's missing.
export const healthChecks = ({ uptime_7d_ratio: share }: LiveFigures): string | null =>
  Number.isFinite(share) ? `${Number((share! * 100).toFixed(2))}%` : null;

// Fills in the hero's live figure. When the homelab doesn't answer, Cloudflare can still show its saved copy of the page,
// so the sentence that says where the page comes from says that instead. It's about as long, so that nothing moves.
export async function initLive(panel: HTMLElement): Promise<void> {
  const live = await fetchLive();
  if (live === "unanswered") {
    panel.querySelector("[data-served]")!.textContent = "My home servers aren't answering right now.";
    return;
  }
  const share = live && healthChecks(live);
  if (!share) return;
  panel.querySelector("[data-health]")!.textContent = share;
  panel.dataset.state = "live";
}
