// The live request trace in the hero: the path this visit's request took, as /api/trace reports it. The hops are an
// accessible tab list (arrow keys move between them; each tab shows what that layer does). When the trace arrives,
// each hop is labelled with what the server saw, and CSS lights the path hop by hop (Hero.astro).
export type Trace = {
  pod: string;
  edge: string | null; // Cloudflare data-centre code from the CF-Ray header, null off Cloudflare
  nodes: number | null; // machines in the cluster, from the public showcase figures
  serverMicros: number; // time the server spent on the trace request itself
  roundTripMs: number; // measured in the browser
};

export async function fetchTrace(fetchImpl: typeof fetch = fetch): Promise<Trace | null> {
  try {
    const start = performance.now();
    const res = await fetchImpl("/api/trace", { cache: "no-store", headers: { accept: "application/json" } });
    const roundTripMs = performance.now() - start;
    if (!res.ok) return null;
    const body = (await res.json()) as Omit<Trace, "roundTripMs">;
    if (typeof body.pod !== "string") return null;
    return { ...body, roundTripMs };
  } catch {
    return null;
  }
}

// What each hop shows once the trace arrives. A visit from the LAN skips Cloudflare entirely.
export function hopValues(t: Trace): Record<"edge" | "tunnel" | "pod", string> {
  return { edge: t.edge ?? "Not used", tunnel: t.edge ? "" : "Not used", pod: t.pod };
}

export function timing(t: Trace): string {
  const server = t.serverMicros < 1000 ? `${Math.max(1, Math.round(t.serverMicros))} µs` : `${(t.serverMicros / 1000).toFixed(1)} ms`;
  return `The server answered in ${server}; the round trip took ${Math.round(t.roundTripMs)} ms.`;
}

export function initTrace(root: HTMLElement, load: () => Promise<Trace | null> = fetchTrace): void {
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const panels = Array.from(root.querySelectorAll<HTMLElement>('[role="tabpanel"]'));

  const select = (index: number, focus = false) => {
    tabs.forEach((tab, i) => {
      const on = i === index;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      panels[i].hidden = !on;
    });
    if (focus) tabs[index].focus();
  };

  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(i));
    tab.addEventListener("keydown", (e) => {
      const keys: Record<string, number> = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 };
      if (!(e.key in keys)) return;
      e.preventDefault();
      select((keys[e.key] + tabs.length) % tabs.length, true);
    });
  });

  void load().then((t) => {
    if (!t) return;
    for (const [id, value] of Object.entries(hopValues(t))) {
      const el = root.querySelector<HTMLElement>(`[data-value="${id}"]`);
      if (el) el.textContent = value;
    }
    const text = root.querySelector<HTMLElement>("[data-trace-text]");
    if (text) text.textContent = timing(t);
    root.dataset.state = "live";
  });
}
