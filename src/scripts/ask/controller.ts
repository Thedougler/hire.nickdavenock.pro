// Wires the AI section. Every question is matched to a passage first: by keyword, whose curated words are precise for
// short figure sentences, and, when no keyword matches, by meaning once the embedding model has loaded by itself
// (about a screen before the section). The radio headings choose what happens next:
// - lookup ("When not to generate"): objective data only, the live figures and my GitHub account, word for word. A
//   how or why question has no figure to answer it, and is handed to a language model when one is available;
// - browser: a language model on the visitor's GPU writes the answer from the passages search found, the page's copy
//   included. Its heading appears when the browser has a WebGPU adapter; its worker loads when the visitor asks;
// - cluster: the language model on my cluster (/api/chat). Its heading appears only while the cluster-llm flag is on
//   and the model is answering (the server checks both).
import { fetchLive } from "../live";
import { fetchGitHub } from "../github";
import { fetchFlags, previewOn } from "../flags";
import { KeywordIndex, answerFrom, githubPassages, livePassages, pagePassages, semanticRank, type Answer, type Hit, type Passage } from "./search";
import { GENERATOR } from "./prompt";
import { askCluster } from "./cluster";
import { fetchDocs } from "./docs";

type Mode = "lookup" | "browser" | "cluster";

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

// Supporting passages as run-in notes: the topic in bold, then the text (long documentation cut to a glimpse).
function notesList(list: Passage[]): HTMLUListElement {
  const ul = el("ul", "notes");
  for (const p of list) {
    const li = el("li", "note");
    li.append(el("strong", "", `${p.topic}. `), p.text.length > 320 ? `${p.text.slice(0, 300).trimEnd()}…` : p.text);
    ul.append(li);
  }
  return ul;
}

type Next = string | { label: string; run: () => void };

// Shows a looked-up answer. Without one, says so and what to do next: a sentence, or a button that hands the question
// to a language model when one is available here.
export function render(target: HTMLElement, answer: Answer, question: string, next: Next = "Try uptime, deploys, pods running, or my GitHub activity."): void {
  target.replaceChildren();
  if (!answer.best) {
    const none = el("p", "none", `No figure answers "${question}". `);
    if (typeof next === "string") none.append(next);
    else {
      none.append("How and why are questions for a language model. ");
      const button = el("button", "button", next.label);
      button.type = "button";
      button.addEventListener("click", next.run);
      none.append(button);
    }
    target.append(none);
    return;
  }
  const box = el("div", "answer");
  box.append(el("p", "answer-topic", answer.best.passage.topic), el("p", "answer-text", answer.best.passage.text));
  target.append(box);
  if (answer.related.length) target.append(notesList(answer.related.map((h) => h.passage)));
}

type Writing = { box: HTMLElement; text: HTMLElement; meta: HTMLElement };

// An answer a language model is about to write: the text fills in as tokens arrive. The browser's model shows the
// notes it was given underneath, so every sentence can be checked against what I actually wrote.
function renderWriting(target: HTMLElement, meta: string, notes: Passage[] = []): Writing {
  target.replaceChildren();
  const box = el("div", "answer");
  box.dataset.writing = "";
  const text = el("p", "answer-text");
  const line = el("p", "answer-meta", meta);
  box.append(text, line);
  target.append(box);
  if (notes.length) target.append(notesList(notes));
  return { box, text, meta: line };
}

// The line under a finished answer: which model wrote it, where, and how fast.
export function writtenBy(model: string, where: string, ms: number, tokens: number): string {
  const seconds = ms / 1000;
  const rate = seconds > 0 ? tokens / seconds : 0;
  return `Written by ${model} ${where} in ${seconds.toFixed(1)} s, ${rate < 10 ? rate.toFixed(1) : Math.round(rate)} tokens a second`;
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
  const modes = root.querySelector<HTMLFieldSetElement>("[data-modes]")!;
  const embedRow = modelRow(root, "embed");
  const generateRow = modelRow(root, "generate");
  const clusterRow = modelRow(root, "cluster");
  const preview = previewOn();
  let clusterModel = "";
  let clusterCall: AbortController | null = null;

  const mode = (): Mode => (modes.querySelector<HTMLInputElement>("input:checked")?.value as Mode) ?? "lookup";

  // The lookup answers from facts only; the language models may also use the page's copy.
  let facts: Passage[] = [];
  let corpus: Passage[] = pagePassages();
  let index = new KeywordIndex(corpus);
  const isFact = (p: Passage) => facts.includes(p);
  let embedder: Worker | null = null;
  let vectors: Map<string, number[]> | null = null;
  let generator: Worker | null = null;
  let generatorReady = false;
  let nextId = 1;
  let current = 0;
  let writing: (Writing & { id: number; fallback: Answer; question: string }) | null = null;
  const pending = new Map<number, (v: number[][]) => void>();

  function addFacts(found: Passage[]) {
    if (!found.length) return;
    facts = [...facts, ...found];
    corpus = [...facts, ...pagePassages()];
    index = new KeywordIndex(corpus);
    if (vectors) void embedPassages(found);
  }
  void fetchLive().then((figures) => addFacts(figures ? livePassages(figures) : []));
  void fetchGitHub().then((github) => addFacts(github ? githubPassages(github) : []));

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
    clusterCall?.abort();
    clusterCall = null;
    const how = mode();
    const eligible = (hits: Hit[]) => (how === "lookup" ? hits.filter((h) => isFact(h.passage)) : hits);
    let answer = answerFrom(eligible(index.search(q)), "keyword");
    if (!answer.best && vectors && embedder) {
      const semantic = semanticRank((await embed([q]))[0], vectors, corpus);
      if (ticket !== current) return; // a newer question arrived while this one was being embedded
      answer = answerFrom(eligible(semantic), "semantic");
    }
    if (how === "lookup") {
      writing = null;
      render(result, answer, q, handOff(q));
      return;
    }
    if (how === "browser") {
      if (!generatorReady) {
        writing = null;
        render(result, answer, q, "Run the model above and it will answer this.");
        return;
      }
      // The passages search found, plus current documentation for the technology asked about.
      const found = answer.best ? [answer.best, ...answer.related].map((h) => h.passage) : [];
      const docs = await fetchDocs(q);
      if (ticket !== current) return;
      const notes = docs ? [...found, { id: "docs", topic: "Documentation from Context7", text: docs }] : found;
      if (!notes.length) {
        writing = null;
        render(result, answer, q, "Nothing I can find covers that, so the model won't guess.");
        return;
      }
      writing = { id: ticket, fallback: answer, question: q, ...renderWriting(result, `${GENERATOR.name} is writing this on your GPU from these notes`, notes) };
      generator!.postMessage({ type: "generate", id: ticket, question: q, notes: notes.map(({ topic, text }) => ({ topic, text })) });
      return;
    }
    // The cluster's model gets its own context on the server: the page's copy, my repositories, the live figures and
    // Context7's documentation.
    writing = null;
    const call = new AbortController();
    clusterCall = call;
    const out = renderWriting(result, `${clusterModel} is writing this on my cluster`);
    show(clusterRow, "busy", "Writing…");
    try {
      const done = await askCluster(q, preview, (t) => (out.text.textContent += t), call.signal);
      if (ticket !== current) return;
      delete out.box.dataset.writing;
      out.text.textContent = out.text.textContent?.trim() ?? "";
      out.meta.textContent = done ? writtenBy(clusterModel, "on my cluster", done.ms, done.tokens) : `Written by ${clusterModel} on my cluster`;
      show(clusterRow, "up", "Running on my cluster.");
    } catch (e) {
      if (ticket !== current) return;
      render(result, answer, q);
      show(clusterRow, "idle", (e as Error).message);
    }
  }

  function choose(how: Mode) {
    const radio = modes.querySelector<HTMLInputElement>(`input[value="${how}"]`)!;
    radio.checked = true;
    radio.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // The first available language model, offered when a lookup finds no figure; none while no model heading is shown.
  function handOff(q: string): { label: string; run: () => void } | undefined {
    const available = (["browser", "cluster"] as const).find((m) => !root.querySelector<HTMLElement>(`[data-mode="${m}"]`)!.hidden);
    if (!available) return undefined;
    return {
      label: available === "browser" ? "Ask the model in your browser" : "Ask the model on my cluster",
      run: () => {
        input.value = q;
        choose(available);
      },
    };
  }

  // Switching heading answers the same question again, the new way.
  modes.addEventListener("change", () => {
    const how = mode();
    root.querySelectorAll<HTMLElement>("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== how));
    if (input.value.trim() && result.childElementCount) void ask(input.value);
  });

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
        writing.meta.textContent = `${writtenBy(GENERATOR.name, "on your GPU", msg.ms, msg.tokens)}, from these notes`;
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

  // A heading appears only for what works here: the browser has a WebGPU adapter, or the cluster-llm flag is on and
  // the cluster's model is answering.
  function reveal(m: Mode) {
    root.querySelector<HTMLElement>(`[data-mode="${m}"]`)!.hidden = false;
    modes.hidden = false;
  }
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (gpu && typeof Worker === "function")
    void gpu.requestAdapter().then((adapter) => adapter && reveal("browser"), () => {});
  void fetchFlags(preview).then((flags) => {
    if (!flags.clusterLlm || !flags.clusterModel) return;
    clusterModel = flags.clusterModel;
    root.querySelector<HTMLElement>("[data-cluster-model]")!.textContent = clusterModel;
    reveal("cluster");
  });
}
