// Fills the projects section from GitHub. The pull requests my case studies feature get their current state beside
// their link. The list below them has my pinned repositories (name, description, and, opened, the README's first
// paragraph, the language and the link), then my other pull requests to other people's projects. Text goes in with
// textContent; the list stays hidden when there is nothing to show.
import type { Repo, Upstream } from "./github";

// GitHub's times are UTC, and a date shouldn't move with the reader's time zone.
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

// "Written in TypeScript, last pushed 21 December 2026." Either half drops out when GitHub doesn't say.
export function projectMeta(repo: Pick<Repo, "language" | "pushedAt">): string {
  const pushed = Number.isNaN(Date.parse(repo.pushedAt)) ? "" : `last pushed ${day.format(new Date(repo.pushedAt))}`;
  const parts = [repo.language ? `Written in ${repo.language}` : "", pushed].filter(Boolean);
  if (!parts.length) return "";
  const text = parts.join(", ");
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

const when = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? day.format(new Date(iso)) : "");

// "Open since 10 December 2026", "Merged on …" or "Closed without merging": short, so it fits the one line the page
// keeps free for it.
export function pullState(pr: Pick<Upstream, "state" | "createdAt" | "mergedAt">): string {
  if (pr.state === "CLOSED") return "Closed without merging";
  if (pr.state === "MERGED") return when(pr.mergedAt) ? `Merged on ${when(pr.mergedAt)}` : "Merged";
  return when(pr.createdAt) ? `Open since ${when(pr.createdAt)}` : "Open";
}

// Writes each featured pull request's state into its slot (data-pull-state holds the URL) and returns the pull requests
// without a slot, which are the ones left for the list.
export function showPullStates(slots: Iterable<HTMLElement>, upstream: Upstream[]): Upstream[] {
  const byUrl = new Map([...slots].map((slot) => [slot.dataset.pullState, slot]));
  return upstream.filter((pr) => {
    const slot = byUrl.get(pr.url);
    if (slot) slot.textContent = pullState(pr);
    return !slot;
  });
}

// "Merged into medik8s/self-node-remediation on 2 December 2026." "Closed without merging at …." or
// "Open at …, since …". Stars when there are some.
export function upstreamMeta(pr: Pick<Upstream, "repo" | "state" | "createdAt" | "mergedAt" | "stars">): string {
  const stars = pr.stars > 0 ? `, a project with ${new Intl.NumberFormat("en-GB").format(pr.stars)} stars` : "";
  if (pr.state === "MERGED")
    return `Merged into ${pr.repo}${stars}${when(pr.mergedAt) ? `, on ${when(pr.mergedAt)}` : ""}.`;
  if (pr.state === "CLOSED") return `Closed without merging at ${pr.repo}${stars}.`;
  return `Open at ${pr.repo}${stars}${when(pr.createdAt) ? `, since ${when(pr.createdAt)}` : ""}.`;
}

function upstreamItem(pr: Upstream): HTMLDetailsElement {
  const item = el("details", "project");
  const summary = el("summary");
  summary.append(el("h3", "", pr.repo), el("p", "summary", pr.title));
  summary.append(Object.assign(el("span", "toggle"), { ariaHidden: "true" }));
  const detail = el("div", "detail");
  detail.append(el("p", "meta", upstreamMeta(pr)));
  const link = el("p", "link");
  link.append(Object.assign(el("a", "", "The pull request on GitHub"), { href: pr.url }));
  detail.append(link);
  item.append(summary, detail);
  return item;
}

export function renderProjects(list: HTMLElement, pinned: Repo[], upstream: Upstream[] = []): void {
  const shown = pinned.filter((r) => !r.private && r.url);
  list.replaceChildren(
    ...shown.map((r) => {
      const item = el("details", "project");
      item.id = `project-${r.owner}-${r.name}`.toLowerCase();
      const summary = el("summary");
      summary.append(el("h3", "", r.name));
      if (r.description) summary.append(el("p", "summary", r.description));
      summary.append(Object.assign(el("span", "toggle"), { ariaHidden: "true" }));
      const detail = el("div", "detail");
      if (r.summary) detail.append(el("p", "", r.summary));
      const meta = projectMeta(r);
      if (meta) detail.append(el("p", "meta", meta));
      const link = el("p", "link");
      link.append(Object.assign(el("a", "", `${r.owner}/${r.name} on GitHub`), { href: r.url! }));
      detail.append(link);
      item.append(summary, detail);
      return item;
    }),
    ...upstream.map(upstreamItem),
  );
  list.hidden = shown.length + upstream.length === 0;
}
