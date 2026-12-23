// Current documentation for the technology a question is about, from Context7 through /api/docs (server/context7.go
// holds the key, caches each answer for a week and keeps within the free plan). The browser's language model reads it
// alongside the live figures and my repositories. Anything going wrong just means no documentation: never an error.
export async function fetchDocs(question: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  try {
    const res = await fetchImpl(`/api/docs?q=${encodeURIComponent(question)}`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return "";
    const body = (await res.json()) as { docs?: unknown };
    return typeof body.docs === "string" ? body.docs.trim() : "";
  } catch {
    return "";
  }
}
