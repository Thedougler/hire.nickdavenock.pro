// Asks the language model on my cluster through /api/chat (server/llm.go), which streams the answer as server-sent
// events: {"t": text} per piece, then a "done" event with the piece count and the time taken.
export type Done = { tokens: number; ms: number };
export type ClusterEvent = { text: string } | { done: Done };

// Splits complete events out of what has arrived so far; the unfinished tail waits for the next chunk.
export function parseEvents(buffer: string): { events: ClusterEvent[]; rest: string } {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  const events: ClusterEvent[] = [];
  for (const part of parts) {
    let name = "message";
    let data = "";
    for (const line of part.split("\n")) {
      if (line.startsWith("event: ")) name = line.slice(7);
      else if (line.startsWith("data: ")) data += line.slice(6);
    }
    try {
      const value = JSON.parse(data);
      if (name === "done") events.push({ done: value as Done });
      else if (typeof value.t === "string") events.push({ text: value.t });
    } catch {
      // A malformed event is skipped; the answer carries on.
    }
  }
  return { events, rest };
}

const FAILED = "The cluster's language model didn't answer; try again in a moment.";

// Streams the answer into onText. Resolves with the done figures (null if the stream ended without them), or rejects
// with the server's one-sentence message.
export async function askCluster(
  question: string,
  preview: boolean,
  onText: (text: string) => void,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<Done | null> {
  const res = await fetchImpl("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ question, preview }),
    signal,
  }).catch(() => null);
  if (!res?.ok || !res.body) {
    const message = await res
      ?.json()
      .then((b: { message?: string }) => b.message)
      .catch(() => undefined);
    throw new Error(message ?? FAILED);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let done: Done | null = null;
  for (;;) {
    const chunk = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (chunk.done) break;
    buffer += chunk.value;
    const parsed = parseEvents(buffer);
    buffer = parsed.rest;
    for (const e of parsed.events) {
      if ("text" in e) onText(e.text);
      else done = e.done;
    }
  }
  return done;
}
