// Feature flags, decided by flagd in the cluster (server/flags.go); flipping one is a pull request in homelab-ops.
// /api/flags answers for this visitor, once per page. Opening the site with ?preview=on marks this browser as a
// preview visitor (remembered; ?preview=off forgets it), whom the flags' targeting turns features on for before they
// are live for everyone. Everything stays off when the flags can't be read.
export type Flags = { clusterLlm: boolean; clusterModel?: string };

type PreviewStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function previewOn(search: string = location.search, storage?: PreviewStorage): boolean {
  const asked = new URLSearchParams(search).get("preview");
  try {
    const store = storage ?? localStorage;
    if (asked === "on") store.setItem("preview", "on");
    else if (asked === "off") store.removeItem("preview");
    return store.getItem("preview") === "on";
  } catch {
    // Storage can be blocked (some private modes); preview then lasts for this page only.
    return asked === "on";
  }
}

const OFF: Flags = { clusterLlm: false };
let shared: Promise<Flags> | null = null;

export function fetchFlags(preview: boolean = previewOn(), fetchImpl: typeof fetch = fetch): Promise<Flags> {
  shared ??= fetchImpl(`/api/flags${preview ? "?preview=1" : ""}`, { headers: { accept: "application/json" } })
    .then((r) => (r.ok ? (r.json() as Promise<Flags>) : OFF))
    .catch(() => OFF);
  return shared;
}
