// SYSTEM (src/scripts/ask/prompt.ts) and the page's own copy as passages, in one file the Go server embeds and gives the
// cluster's model as the start of its system prompt (server/llm.go); the rest is queried live. Built from the same
// sources as the page, so the two never disagree.
import type { APIRoute } from "astro";
import { pagePassages, profilePassages } from "../scripts/ask/search";
import { SYSTEM } from "../scripts/ask/prompt";

export const GET: APIRoute = () => {
  const notes = [...profilePassages(), ...pagePassages()].map(({ topic, text }) => ({ topic, text }));
  return new Response(JSON.stringify({ system: SYSTEM, notes }), { headers: { "Content-Type": "application/json" } });
};
