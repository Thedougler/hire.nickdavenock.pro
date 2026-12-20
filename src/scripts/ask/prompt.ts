// The language model's instructions. It only rephrases the passages search already picked: it never sees a question
// that has no matching write-up, and it's told to add nothing the notes don't say. Pure, so tests and the worker share it.
export const GENERATOR = { id: "onnx-community/Qwen3.5-0.8B-Text-ONNX", name: "Qwen3.5 0.8B" };

export type Note = { topic: string; text: string };
export type Message = { role: "system" | "user"; content: string };

const SYSTEM = [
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
