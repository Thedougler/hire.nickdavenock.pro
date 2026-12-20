// Wires the Ask section: keyword answers at once, live figures when the server provides them, and the in-browser
// model on request. The model is never loaded unless the visitor asks for it.
import { passages as written, type Passage } from "../../data/knowledge";
import { KeywordIndex, answerFrom, livePassages, semanticRank, type Answer, type LiveFigures } from "./search";

type WorkerMessage =
  | { type: "ready"; backend: string }
  | { type: "progress"; loaded: number; total: number }
  | { type: "vectors"; id: number; vectors: number[][]; ms: number; backend: string }
  | { type: "error"; message: string };

export function render(target: HTMLElement, answer: Answer, question: string): void {
  target.replaceChildren();
  if (!answer.best) {
    const p = document.createElement("p");
    p.className = "none";
    p.textContent = `I don't have a write-up that answers "${question}". Try asking about deploys, monitoring, backups, security or self-healing nodes.`;
    target.append(p);
    return;
  }
  const box = document.createElement("div");
  box.className = "answer";
  const topic = document.createElement("p");
  topic.className = "answer-topic";
  topic.textContent = answer.best.passage.topic;
  const text = document.createElement("p");
  text.className = "answer-text";
  text.textContent = answer.best.passage.text;
  box.append(topic, text);
  target.append(box);
  if (answer.related.length) {
    const rel = document.createElement("div");
    rel.className = "related";
    const h = document.createElement("h3");
    h.textContent = "Related";
    const ul = document.createElement("ul");
    for (const hit of answer.related) {
      const li = document.createElement("li");
      li.textContent = hit.passage.text;
      ul.append(li);
    }
    rel.append(h, ul);
    target.append(rel);
  }
}

export function initAsk(root: HTMLElement): void {
  const form = root.querySelector<HTMLFormElement>("[data-ask-form]")!;
  const input = form.querySelector<HTMLInputElement>("input")!;
  const result = root.querySelector<HTMLElement>("[data-ask-result]")!;
  const engine = root.querySelector<HTMLElement>("[data-ask-engine]")!;
  const modelButton = root.querySelector<HTMLButtonElement>("[data-ask-model]")!;
  const progress = root.querySelector<HTMLProgressElement>("[data-ask-progress]")!;

  let corpus: Passage[] = [...written];
  let index = new KeywordIndex(corpus);
  let worker: Worker | null = null;
  let vectors: Map<string, number[]> | null = null;
  let nextId = 1;
  const pending = new Map<number, (v: number[][]) => void>();

  fetch("/api/live", { headers: { accept: "application/json" } })
    .then((r) => (r.ok ? (r.json() as Promise<LiveFigures>) : null))
    .then((figures) => {
      if (!figures) return;
      const live = livePassages(figures);
      if (!live.length) return;
      corpus = [...live, ...written];
      index = new KeywordIndex(corpus);
      if (vectors) void embedPassages(live);
    })
    .catch(() => {});

  const embed = (texts: string[]) =>
    new Promise<number[][]>((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      worker!.postMessage({ type: "embed", id, texts });
    });

  async function embedPassages(list: Passage[]) {
    const out = await embed(list.map((p) => `${p.topic}. ${p.text}`));
    vectors ??= new Map();
    list.forEach((p, i) => vectors!.set(p.id, out[i]));
  }

  async function ask(question: string) {
    const q = question.trim();
    if (!q) return;
    if (vectors && worker) {
      const [qv] = await embed([q]);
      render(result, answerFrom(semanticRank(qv, vectors, corpus), "semantic"), q);
    } else {
      render(result, answerFrom(index.search(q), "keyword"), q);
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void ask(input.value);
  });
  root.querySelectorAll<HTMLButtonElement>("[data-suggest]").forEach((b) =>
    b.addEventListener("click", () => {
      input.value = b.textContent ?? "";
      void ask(input.value);
    }),
  );

  modelButton.addEventListener("click", () => {
    if (worker) return;
    modelButton.disabled = true;
    progress.hidden = false;
    engine.textContent = "Downloading the model (about 35 MB, cached for next time)…";
    const files = new Map<string, { loaded: number; total: number }>();
    worker = new Worker(new URL("./embed.worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", async (e: MessageEvent<WorkerMessage>) => {
      const msg = e.data;
      if (msg.type === "progress") {
        files.set(String((msg as { file?: string }).file ?? "model"), { loaded: msg.loaded, total: msg.total });
        const all = [...files.values()];
        progress.value = all.reduce((s, f) => s + f.loaded, 0) / Math.max(1, all.reduce((s, f) => s + f.total, 0));
      } else if (msg.type === "ready") {
        engine.textContent = "Preparing answers…";
        const started = performance.now();
        await embedPassages(corpus);
        progress.hidden = true;
        const where = msg.backend === "webgpu" ? "on your GPU with WebGPU" : "on your CPU with WebAssembly";
        engine.textContent = `The AI model is on, running ${where}. It read ${corpus.length} answers in ${Math.round(performance.now() - started)} ms.`;
        modelButton.hidden = true;
        if (input.value.trim()) void ask(input.value);
      } else if (msg.type === "vectors") {
        pending.get(msg.id)?.(msg.vectors);
        pending.delete(msg.id);
      } else if (msg.type === "error") {
        console.error(`AI model failed to start: ${msg.message}`);
        progress.hidden = true;
        engine.textContent = "The AI model couldn't start in this browser, so answers keep using keyword matching.";
        modelButton.hidden = true;
        worker?.terminate();
        worker = null;
        vectors = null;
      }
    });
    worker.postMessage({ type: "load" });
  });
}
