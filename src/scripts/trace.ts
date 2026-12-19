// The live request trace: what the server saw of this visit, as /api/trace reports it.
export type Trace = {
  pod: string;
  edge: string | null; // Cloudflare data-centre code from the CF-Ray header, null off Cloudflare
  nodes: number | null; // machines in the cluster, from the public showcase figures
  serverMicros: number; // time the server spent on the trace request itself
  roundTripMs: number; // measured in the browser
};

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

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

export function traceSentence(t: Trace): string {
  const parts: string[] = [];
  parts.push(
    t.edge
      ? `Your request entered Cloudflare in <strong>${escape(t.edge)}</strong>, crossed the tunnel into my cluster`
      : "Your request reached my cluster directly, without Cloudflare,",
  );
  parts.push(`and was answered by pod <strong>${escape(t.pod)}</strong>`);
  const server = t.serverMicros < 1000 ? `${Math.max(1, Math.round(t.serverMicros))} µs` : `${(t.serverMicros / 1000).toFixed(1)} ms`;
  return `${parts.join(" ")}. The server took ${server}; the round trip took ${Math.round(t.roundTripMs)} ms.`;
}
