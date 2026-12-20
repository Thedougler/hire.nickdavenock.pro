// Feature flags for work in progress, so it can be tried on the live site before visitors see it. Open the page with
// ?<flag>=on to turn a flag on in this browser (it is remembered), and ?<flag>=off to turn it off again.
// - llm: the in-browser language model in "Ask about my homelab".
export type Flag = "llm";

type FlagStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function flagOn(flag: Flag, search: string = location.search, storage?: FlagStorage): boolean {
  const asked = new URLSearchParams(search).get(flag);
  const key = `flag:${flag}`;
  try {
    const store = storage ?? localStorage;
    if (asked === "on") store.setItem(key, "on");
    else if (asked === "off") store.removeItem(key);
    return store.getItem(key) === "on";
  } catch {
    // Storage can be blocked (some private modes); the flag then lasts for this page only.
    return asked === "on";
  }
}
