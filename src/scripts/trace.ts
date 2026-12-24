// The live request trace: what the server saw of this visit, as /api/trace reports it. Fetched once per page and
// shown twice: the hero says it in one sentence (initServed), and the homelab's route shows it hop by hop as an
// accessible tab list (initRoute; arrow keys move between hops), lighting up once the route scrolls into view. Without
// a trace both keep the text they were built with, which claims nothing about this visit.
export type Trace = {
  pod: string;
  edge: string | null; // Cloudflare data-centre code from the CF-Ray header, null off Cloudflare
  nodes: number | null; // machines in the cluster, from the public showcase figures
  serverMicros: number; // time the server spent on the trace request itself
  roundTripMs: number; // the request's latency measured in the browser: network, any new connection and server time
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

let shared: Promise<Trace | null> | null = null;

export function sharedTrace(): Promise<Trace | null> {
  shared ??= fetchTrace();
  return shared;
}

// What each hop shows once the trace arrives. A visit from the LAN skips Cloudflare entirely; one through Cloudflare
// always came down the tunnel, the only way from there to the cluster.
export function hopValues(t: Trace): Record<"edge" | "tunnel" | "pod", string> {
  return { edge: t.edge ?? "Not used", tunnel: t.edge ? "Used" : "Not used", pod: t.pod };
}

export function timing(t: Trace): string {
  const server =
    t.serverMicros < 1000
      ? `${Math.max(1, Math.round(t.serverMicros))} µs`
      : `${(t.serverMicros / 1000).toFixed(1)} ms`;
  return `The server answered in ${server}; the round trip took ${Math.round(t.roundTripMs)} ms.`;
}

function fill(root: HTMLElement, values: Record<string, string>): void {
  for (const [id, value] of Object.entries(values)) {
    const el = root.querySelector<HTMLElement>(`[data-value="${id}"]`);
    if (el) el.textContent = value;
  }
}

// The hero's sentence: swaps the stand-in text for what the server saw. The Cloudflare clause drops out for a LAN visit.
export function initServed(root: HTMLElement, load: () => Promise<Trace | null> = sharedTrace): Promise<void> {
  return load().then((t) => {
    if (!t) return;
    fill(root, { pod: t.pod, edge: t.edge ?? "", rtt: `${Math.round(t.roundTripMs)} ms` });
    root.querySelector<HTMLElement>("[data-via]")!.hidden = !t.edge;
    root.querySelector<HTMLElement>("[data-waiting]")!.hidden = true;
    root.querySelector<HTMLElement>("[data-arrived]")!.hidden = false;
    root.dataset.state = "live";
  });
}

// Resolves once half of the element is on screen, so the route lights up where the visitor can see it.
function onScreen(el: Element): Promise<void> {
  return new Promise((resolve) => {
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        resolve();
      },
      { threshold: 0.5 },
    );
    io.observe(el);
  });
}

export function initRoute(
  root: HTMLElement,
  load: () => Promise<Trace | null> = sharedTrace,
  seen: Promise<void> = onScreen(root),
): Promise<void> {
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
      const keys: Record<string, number> = {
        ArrowDown: i + 1,
        ArrowRight: i + 1,
        ArrowUp: i - 1,
        ArrowLeft: i - 1,
        Home: 0,
        End: tabs.length - 1,
      };
      if (!(e.key in keys)) return;
      e.preventDefault();
      select((keys[e.key] + tabs.length) % tabs.length, true);
    });
  });

  // The text is right as soon as the trace is in, for a screen reader that never scrolls; only the lights wait.
  return load().then(async (t) => {
    if (!t) return;
    fill(root, hopValues(t));
    for (const el of root.querySelectorAll<HTMLElement>("[data-visit]")) {
      el.textContent = t.edge ? el.dataset.cloudflare!.replace("{edge}", () => t.edge!) : el.dataset.direct!;
    }
    root.querySelector<HTMLElement>("[data-timing]")!.textContent = timing(t);
    root.dataset.via = t.edge ? "cloudflare" : "direct";
    await seen;
    root.dataset.state = "live";
  });
}
