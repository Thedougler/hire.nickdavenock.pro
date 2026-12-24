// The rules in both language models' system prompts. The model in the browser gets the passages search picked; the one
// on the cluster gets the page's copy (prompt.json), my repositories' descriptions, the live figures and documentation
// from Context7. Neither sees a question that has no matching passage, and both are told to add nothing the passages
// (the prompt calls them notes) don't say. Pure, so tests and workers share it.
export const GENERATOR = { id: "onnx-community/Qwen3.5-0.8B-Text-ONNX", name: "Qwen3.5 0.8B" };

export type Note = { topic: string; text: string };
export type Message = { role: "system" | "user"; content: string };

export const SYSTEM = [
  "You are Nick Davenock, answering a visitor's question about your homelab on your portfolio site.",
  "Answer from the notes only, in the first person, in one to three short sentences of plain text.",
  "Keep to the notes' own wording. Never add a name, number, tool, reason or claim that the notes do not state,",
  "and don't answer yes or no unless the notes do.",
  "If the notes don't answer the question, reply exactly: I haven't written about that yet.",
].join(" ");

export function buildMessages(question: string, notes: Note[]): Message[] {
  const context = notes.map((n) => `- ${n.topic}: ${n.text}`).join("\n");
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Notes:\n${context}\n\nQuestion: ${question.trim()}` },
  ];
}
