// Wires the Ask section, in three tiers that each work without the next:
// - keyword search answers at once;
// - the embedding model loads by itself about a screen before the section and then finds answers by meaning;
// - the language model runs only when the visitor turns it on, then writes each answer from the passages search found,
//   streaming on their GPU. A question without a matching passage never reaches it. It sits behind the `llm` feature
//   flag (flags.ts) until it's ready: without the flag its row stays hidden and its worker is never fetched.
import { passages as written, type Passage } from "../../data/knowledge";
import { fetchLive } from "../live";
import { flagOn } from "../flags";
import { KeywordIndex, answerFrom, livePassages, semanticRank, type Answer } from "./search";
import { GENERATOR } from "./prompt";

type Progress = { type: "progress"; file?: string; loaded: number; total: number };
type EmbedMessage =
  | Progress
  | { type: "ready"; backend: string }
  | { type: "vectors"; id: number; vectors: number[][] }
  | { type: "error"; message: string };
type GenerateMessage =
  | Progress
  | { type: "warming" }
  | { type: "ready" }
  | { type: "token"; id: number; text: string }
  | { type: "done"; id: number; tokens: number; ms: number }
  | { type: "error"; id?: number; message: string };

// True when the browser can run the embedding model and the visitor hasn't asked to save data.
export function canAutoLoad(nav: Navigator & { connection?: { saveData?: boolean } }): boolean {
  return (
    typeof Worker === "function" &&
    typeof WebAssembly === "object" &&
    typeof IntersectionObserver === "function" &&
    !nav.connection?.saveData
  );
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

// Supporting passages as run-in notes: the topic in bold, then the text.
function notesList(list: Passage[]): HTMLUListElement {
  const ul = el("ul", "notes");
  for (const p of list) {
    const li = el("li", "note");
    li.append(el("strong", "", `${p.topic}. `), p.text);
    ul.append(li);
  }
  return ul;
}

export function render(target: HTMLElement, answer: Answer, question: string): void {
  target.replaceChildren();
  if (!answer.best) {
    target.append(el("p", "none", `I don't have a write-up that answers "${question}". Try deploys, monitoring, backups, security or self-healing nodes.`));
    return;
  }
  const box = el("div", "answer");
  box.append(el("p", "answer-topic", answer.best.passage.topic), el("p", "answer-text", answer.best.passage.text));
  target.append(box);
  if (answer.related.length) target.append(notesList(answer.related.map((h) => h.passage)));
}

type Writing = { box: HTMLElement; text: HTMLElement; meta: HTMLElement };

// An answer the language model is about to write: the text fills in as tokens arrive, and the notes it was given sit
// underneath, so every sentence can be checked against what I actually wrote.
function renderWriting(target: HTMLElement, notes: Passage[]): Writing {
  target.replaceChildren();
  const box = el("div", "answer");
  box.dataset.writing = "";
  const text = el("p", "answer-text");
  const meta = el("p", "answer-meta", `${GENERATOR.name} is writing this on your GPU from these notes`);
  box.append(text, meta);
  target.append(box, notesList(notes));
  return { box, text, meta };
}

type Row = { led: HTMLElement; state: HTMLElement; detail: HTMLElement; progress: HTMLProgressElement; start: HTMLButtonElement };

function modelRow(root: HTMLElement, name: string): Row {
  const r = root.querySelector<HTMLElement>(`[data-model="${name}"]`)!;
  return {
    led: r.querySelector("[data-led]")!,
    state: r.querySelector("[data-state]")!,
    detail: r.querySelector("[data-detail]")!,
    progress: r.querySelector("[data-progress]")!,
    start: r.querySelector("[data-start]")!,
  };
}

// One model's status: its LED, one sentence, and a download bar while it loads.
function show(row: Row, led: "idle" | "busy" | "up", text: string): void {
  row.led.toggleAttribute("data-busy", led === "busy");
  row.led.toggleAttribute("data-up", led === "up");
  row.state.textContent = text;
  row.detail.textContent = "";
  row.progress.hidden = led !== "busy";
  row.start.hidden = true;
}

// Download progress summed over a model's files, shown as a bar and a running count of megabytes.
function tracker(row: Row) {
  const files = new Map<string, { loaded: number; total: number }>();
  return (msg: Progress) => {
    files.set(msg.file ?? "model", { loaded: msg.loaded, total: msg.total });
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    row.progress.value = loaded / Math.max(1, total);
    row.detail.textContent = `${Math.round(loaded / 1e6)} of ${Math.round(total / 1e6)} MB`;
  };
}

export function initAsk(root: HTMLElement): void {
  const form = root.querySelector<HTMLFormElement>("[data-ask-form]")!;
  const input = form.querySelector<HTMLInputElement>("input")!;
  const result = root.querySelector<HTMLElement>("[data-ask-result]")!;
  const embedRow = modelRow(root, "embed");
  const generateRow = modelRow(root, "generate");

  let corpus: Passage[] = [...written];
  let index = new KeywordIndex(corpus);
  let embedder: Worker | null = null;
  let vectors: Map<string, number[]> | null = null;
  let generator: Worker | null = null;
  let generatorReady = false;
  let nextId = 1;
  let current = 0;
  let writing: (Writing & { id: number; fallback: Answer; question: string }) | null = null;
  const pending = new Map<number, (v: number[][]) => void>();

  void fetchLive().then((figures) => {
    const live = figures ? livePassages(figures) : [];
    if (!live.length) return;
    corpus = [...live, ...written];
    index = new KeywordIndex(corpus);
    if (vectors) void embedPassages(live);
  });

  function embed(texts: string[]): Promise<number[][]> {
    const { promise, resolve } = Promise.withResolvers<number[][]>();
    const id = nextId++;
    pending.set(id, resolve);
    embedder!.postMessage({ type: "embed", id, texts });
    return promise;
  }

  async function embedPassages(list: Passage[]) {
    const out = await embed(list.map((p) => `${p.topic}. ${p.text}`));
    vectors ??= new Map();
    list.forEach((p, i) => vectors!.set(p.id, out[i]));
  }

  async function ask(question: string) {
    const q = question.trim();
    if (!q) return;
    const ticket = ++current;
    const hits = vectors && embedder ? semanticRank((await embed([q]))[0], vectors, corpus) : index.search(q);
    if (ticket !== current) return; // a newer question arrived while this one was being embedded
    const answer = answerFrom(hits, vectors ? "semantic" : "keyword");
    if (!answer.best || !generatorReady) {
      writing = null;
      render(result, answer, q);
      return;
    }
    const notes = [answer.best, ...answer.related].map((h) => h.passage);
    writing = { id: ticket, fallback: answer, question: q, ...renderWriting(result, notes) };
    generator!.postMessage({ type: "generate", id: ticket, question: q, notes: notes.map(({ topic, text }) => ({ topic, text })) });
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

  function startEmbedder() {
    if (embedder) return;
    show(embedRow, "busy", "Loading in your browser…");
    const progress = tracker(embedRow);
    embedder = new Worker(new URL("./embed.worker.ts", import.meta.url), { type: "module" });
    embedder.addEventListener("message", async (e: MessageEvent<EmbedMessage>) => {
      const msg = e.data;
      if (msg.type === "progress") progress(msg);
      else if (msg.type === "vectors") {
        pending.get(msg.id)?.(msg.vectors);
        pending.delete(msg.id);
      } else if (msg.type === "ready") {
        show(embedRow, "busy", "Reading my write-ups…");
        const started = performance.now();
        await embedPassages(corpus);
        const where = msg.backend === "webgpu" ? "GPU" : "CPU";
        show(embedRow, "up", `Running on your ${where}. Read ${corpus.length} write-ups in ${Math.round(performance.now() - started)} ms.`);
        if (input.value.trim() && !writing) void ask(input.value);
      } else {
        console.error(`Embedding model failed to start: ${msg.message}`);
        show(embedRow, "idle", "Couldn't start in this browser, so search matches keywords.");
        embedder?.terminate();
        embedder = null;
        vectors = null;
      }
    });
    embedder.postMessage({ type: "load" });
  }

  function startGenerator() {
    if (generator) return;
    show(generateRow, "busy", "Downloading to your browser…");
    const progress = tracker(generateRow);
    generator = new Worker(new URL("./generate.worker.ts", import.meta.url), { type: "module" });
    generator.addEventListener("message", (e: MessageEvent<GenerateMessage>) => {
      const msg = e.data;
      if (msg.type === "progress") progress(msg);
      else if (msg.type === "warming") show(generateRow, "busy", "Starting on your GPU…");
      else if (msg.type === "ready") {
        generatorReady = true;
        show(generateRow, "up", "Running on your GPU. Ask a question and watch it write.");
        if (input.value.trim()) void ask(input.value);
      } else if (msg.type === "token") {
        if (writing?.id === msg.id) writing.text.textContent += msg.text;
      } else if (msg.type === "done") {
        if (writing?.id !== msg.id) return;
        delete writing.box.dataset.writing;
        writing.text.textContent = writing.text.textContent?.trim() ?? "";
        const seconds = msg.ms / 1000;
        const rate = msg.tokens / seconds;
        writing.meta.textContent = `Written by ${GENERATOR.name} on your GPU in ${seconds.toFixed(1)} s, ${rate < 10 ? rate.toFixed(1) : Math.round(rate)} tokens a second, from these notes`;
      } else if (msg.id !== undefined) {
        console.error(`Language model failed to answer: ${msg.message}`);
        if (writing?.id === msg.id) render(result, writing.fallback, writing.question);
        writing = null;
      } else {
        console.error(`Language model failed to start: ${msg.message}`);
        show(generateRow, "idle", "Couldn't start in this browser, so answers come straight from my notes.");
        generator?.terminate();
        generator = null;
      }
    });
    generator.postMessage({ type: "load" });
  }

  embedRow.start.addEventListener("click", startEmbedder);
  generateRow.start.addEventListener("click", startGenerator);

  if (canAutoLoad(navigator)) {
    // The bottom margin of one viewport height starts the download a screen before the section comes into view.
    const near = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        near.disconnect();
        startEmbedder();
      },
      { rootMargin: "0px 0px 100% 0px" },
    );
    near.observe(root);
  } else {
    embedRow.start.hidden = false;
  }

  if (!flagOn("llm")) return;
  root.querySelector<HTMLElement>('[data-model="generate"]')!.hidden = false;
  if ("gpu" in navigator && typeof Worker === "function") generateRow.start.hidden = false;
  else generateRow.state.textContent = "Needs WebGPU, which this browser doesn't have.";
}
