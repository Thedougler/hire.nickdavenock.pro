// Wires the AI section. Every question is routed first (lookupSource): by keyword search, whose curated words are precise
// for short sentences, and, when no keyword matches, by semantic search. The first such question loads the embedding
// model, and so does its button. A question whose figure is still loading waits for it, and one whose
// figure didn't arrive says so, whichever heading is chosen. The radio headings choose what happens next:
// - lookup ("When not to generate"): objective data only, word for word: the live figures, my GitHub account and what the
//   page says of me. A how or why question about a figure is handed to a language model when one is available;
// - browser: a language model on the visitor's GPU writes the answer from the passages search found, the page's copy
//   included (retrieval-augmented generation). Its heading appears when the browser has a WebGPU adapter; its worker
//   loads when the visitor asks;
// - cluster: the language model on my cluster (/api/chat). Its heading appears only while the cluster-llm flag is on
//   and the model is answering (the server checks both).
import { fetchLive } from "../live";
import { fetchGitHub } from "../github";
import { fetchFlags, previewOn } from "../flags";
import { person } from "../../data/site";
import {
  EXAMPLES,
  KeywordIndex,
  answerFrom,
  gapsIn,
  githubPassages,
  livePassages,
  lookupSource,
  pagePassages,
  profilePassages,
  resolveMatch,
  semanticRank,
  sourceState,
  wantsExplanation,
  type Answer,
  type Passage,
  type Source,
  type SourceStates,
} from "./search";
import { GENERATOR } from "./prompt";
import { askCluster } from "./cluster";
import { fetchDocs } from "./docs";

type Mode = "lookup" | "browser" | "cluster";

type Progress = { type: "progress"; file?: string; loaded: number; total: number };
type EmbedMessage =
  | Progress
  | { type: "ready"; backend: string }
  | { type: "vectors"; id: number; vectors: number[][] }
  | { type: "error"; id?: number; message: string }; // with an id, one request failed; without, the model didn't load
type GenerateMessage =
  | Progress
  | { type: "warming" }
  | { type: "ready" }
  | { type: "token"; id: number; text: string }
  | { type: "done"; id: number; tokens: number; ms: number }
  | { type: "error"; id?: number; message: string };

// True when a question may load the embedding model: the browser can run it, and the visitor hasn't asked to save data.
export function canAutoLoad(nav: Navigator & { connection?: { saveData?: boolean } }): boolean {
  return typeof Worker === "function" && typeof WebAssembly === "object" && !nav.connection?.saveData;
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
export function render(target: HTMLElement, answer: Answer, question: string, next: Next): void {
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

// What to say about a figure that isn't here, and where the visitor can see it instead.
const FEEDS: Record<Exclude<Source, "page">, { loading: string; unavailable: string; link: string; href: string }> = {
  live: {
    loading: "Still loading my homelab's figures…",
    unavailable: "I can't get that from my homelab right now.",
    link: "See my public dashboard",
    href: person.showcase,
  },
  github: {
    loading: "Still loading my GitHub activity…",
    unavailable: "I can't get that from GitHub right now.",
    link: "See my GitHub profile",
    href: person.github,
  },
};

function renderMissing(target: HTMLElement, kind: "loading" | "unavailable", source: keyof typeof FEEDS): void {
  const feed = FEEDS[source];
  const line = el("p", "none", feed[kind]);
  if (kind === "unavailable") {
    const link = el("a", "", feed.link);
    link.href = feed.href;
    line.append(" ", link);
  }
  target.replaceChildren(line);
}

type Writing = { box: HTMLElement; text: HTMLElement; meta: HTMLElement };

// An answer a language model is about to write: the text fills in as tokens arrive. The browser's model shows the
// passages it was given underneath, so every sentence can be checked against what I actually wrote.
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

type Row = {
  led: HTMLElement;
  state: HTMLElement;
  detail: HTMLElement;
  progress: HTMLProgressElement;
  start: HTMLButtonElement;
};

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

  // The lookup answers from facts only; the language models may also use the page's longer copy.
  const states: SourceStates = {
    page: sourceState(profilePassages()),
    live: { status: "loading" },
    github: { status: "loading" },
  };
  const copy = pagePassages();
  let facts: Passage[] = profilePassages();
  let corpus: Passage[] = [...facts, ...copy];
  let index = new KeywordIndex(corpus);
  let embedder: Worker | null = null;
  const vectors = new Map<string, number[]>();
  let embedding = false; // passages are being embedded
  let semantic = false; // they have been, so semantic search can rank questions
  let mayLoad = canAutoLoad(navigator); // a question may still load the embedding model
  let generator: Worker | null = null;
  let generatorReady = false;
  let nextId = 1;
  let current = 0;
  let waiting: string | null = null; // the latest question, while a feed or the embedding model may still answer it
  let writing: (Writing & { id: number; fallback: Answer; question: string }) | null = null;
  const pending = new Map<number, (v: number[][] | null) => void>();

  // Only the examples whose figure is here are offered; one whose feed doesn't have it leaves the page.
  const examples = root.querySelector<HTMLElement>("[data-examples]")!;
  function offerExamples() {
    examples.querySelectorAll<HTMLButtonElement>("[data-suggest]").forEach((chip) => {
      const found = lookupSource(chip.textContent ?? "", states);
      if (found?.kind === "fact") chip.parentElement!.hidden = false;
      else if (found?.kind === "unavailable") chip.parentElement!.remove();
    });
    examples.hidden = !examples.querySelector("li:not([hidden])");
  }

  function settleFeed(source: Source, passages: Passage[] | null) {
    states[source] = sourceState(passages);
    facts = Object.values(states).flatMap((s) => (s.status === "ready" ? s.passages : []));
    corpus = [...facts, ...copy];
    index = new KeywordIndex(corpus);
    offerExamples();
    if (semantic) void embedPassages();
    if (waiting) void ask(waiting);
  }
  offerExamples();
  void fetchLive().then((figures) => settleFeed("live", figures && livePassages(figures)));
  void fetchGitHub().then((github) => settleFeed("github", github && githubPassages(github)));

  // Null when the model couldn't: the caller carries on with keywords.
  function embed(texts: string[]): Promise<number[][] | null> {
    if (!embedder) return Promise.resolve(null);
    const { promise, resolve } = Promise.withResolvers<number[][] | null>();
    const id = nextId++;
    pending.set(id, resolve);
    embedder.postMessage({ type: "embed", id, texts });
    return promise;
  }

  // Embeds what has no vector yet, until nothing is left: a feed may settle while an earlier batch is being embedded.
  // A gap is embedded by its keywords, once its feed has settled and what it lacks is known.
  async function embedPassages() {
    if (embedding) return;
    embedding = true;
    for (;;) {
      const gaps = gapsIn(states).filter((g) => states[g.source].status !== "loading");
      const list = [...corpus, ...gaps].filter((p) => !vectors.has(p.id));
      if (!list.length) break;
      const out = await embed(list.map((p) => (p.text ? `${p.topic}. ${p.text}` : p.keywords!.join(", "))));
      if (!out) break;
      list.forEach((p, i) => vectors.set(p.id, out[i]));
    }
    embedding = false;
  }

  // What to try instead: an example that is on offer.
  function tryExample(): string {
    const example = EXAMPLES.find((e) => lookupSource(e.question, states)?.kind === "fact");
    return example ? `Try "${example.question}"` : "";
  }

  async function ask(question: string) {
    const q = question.trim();
    if (!q) return;
    const ticket = ++current;
    // On the result until this question's answer is in place, or couldn't be: a slow answer looks like an old one otherwise.
    result.dataset.answering = "";
    try {
      await answerWith(q, ticket);
    } finally {
      if (ticket === current) delete result.dataset.answering;
    }
  }

  async function answerWith(q: string, ticket: number) {
    waiting = null;
    writing = null;
    clusterCall?.abort();
    clusterCall = null;
    const how = mode();
    const pool = how === "lookup" ? facts : corpus;
    let found = lookupSource(q, states, how === "lookup" ? [] : copy);
    let answer = answerFrom([], "keyword");
    if (how !== "lookup" || found?.kind === "fact")
      answer = answerFrom(
        index.search(q).filter((h) => pool.includes(h.passage)),
        "keyword",
      );
    if (found?.kind === "fact") {
      const { passage } = found;
      answer = {
        ...answer,
        best: { passage, score: answer.best?.score ?? 0 },
        related: answer.related.filter((h) => h.passage !== passage),
      };
    } else if (!found && !answer.best && semantic) {
      const vector = (await embed([q]))?.[0];
      if (ticket !== current) return; // a newer question arrived while this one was being embedded
      if (vector) {
        const hits = semanticRank(vector, vectors, [...pool, ...gapsIn(states)]);
        const { best } = answerFrom(hits, "semantic");
        if (best) found = resolveMatch(q, best.passage, states);
        // A gap has nothing to show, and the lookup has no figure for a question that wants an explanation.
        if (found?.kind === "fact" || how !== "lookup")
          answer = answerFrom(
            hits.filter((h) => pool.includes(h.passage)),
            "semantic",
          );
      }
    }
    // The page's own facts are always here, so only a feed can be loading or unavailable.
    if ((found?.kind === "loading" || found?.kind === "unavailable") && found.source !== "page") {
      if (found.kind === "loading") waiting = q;
      renderMissing(result, found.kind, found.source);
      return;
    }
    // No keyword matched, so meaning may. The cluster's model has its own context on the server and needs no search here.
    if (!found && !answer.best && !semantic && mayLoad && how !== "cluster") startEmbedder();
    if (how === "lookup") {
      if (!found && !semantic) waiting = q;
      render(result, answer, q, (wantsExplanation(q) && handOff(q)) || tryExample());
      return;
    }
    if (how === "browser") {
      if (!generatorReady) {
        render(result, answer, q, "Run the model above and it will answer this.");
        return;
      }
      // The passages search found, plus current documentation for the technology asked about.
      const found = answer.best ? [answer.best, ...answer.related].map((h) => h.passage) : [];
      const docs = await fetchDocs(q);
      if (ticket !== current) return;
      const notes = docs ? [...found, { id: "docs", topic: "Documentation from Context7", text: docs }] : found;
      if (!notes.length) {
        if (embedder && !semantic) waiting = q; // asked again once semantic search can look
        render(result, answer, q, "Nothing I can find covers that, so the model won't guess.");
        return;
      }
      writing = {
        id: ticket,
        fallback: answer,
        question: q,
        ...renderWriting(result, `${GENERATOR.name} is writing this on your GPU from these notes`, notes),
      };
      generator!.postMessage({
        type: "generate",
        id: ticket,
        question: q,
        notes: notes.map(({ topic, text }) => ({ topic, text })),
      });
      return;
    }
    // The cluster's model gets its own context on the server: the page's copy, my repositories, the live figures and
    // Context7's documentation.
    const call = new AbortController();
    clusterCall = call;
    const out = renderWriting(result, `${clusterModel} is writing this on my cluster`);
    show(clusterRow, "busy", "Writing…");
    try {
      const done = await askCluster(q, preview, (t) => (out.text.textContent += t), call.signal);
      if (ticket !== current) return;
      delete out.box.dataset.writing;
      out.text.textContent = out.text.textContent?.trim() ?? "";
      out.meta.textContent = done
        ? writtenBy(clusterModel, "on my cluster", done.ms, done.tokens)
        : `Written by ${clusterModel} on my cluster`;
      show(clusterRow, "up", "Running on my cluster.");
    } catch (e) {
      if (ticket !== current) return;
      render(result, answer, q, tryExample());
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
    const available = (["browser", "cluster"] as const).find(
      (m) => !root.querySelector<HTMLElement>(`[data-mode="${m}"]`)!.hidden,
    );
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
    const worker = new Worker(new URL("./embed.worker.ts", import.meta.url), { type: "module" });
    embedder = worker;
    const settle = (id: number, out: number[][] | null) => {
      pending.get(id)?.(out);
      pending.delete(id);
    };
    // Lets go of every question still waiting on the model, so each is answered by keyword.
    const fail = (message: string) => {
      console.error(`Embedding model failed to start: ${message}`);
      show(embedRow, "idle", "Couldn't start in this browser, so search matches keywords.");
      worker.terminate();
      embedder = null;
      mayLoad = false;
      semantic = false;
      for (const id of [...pending.keys()]) settle(id, null);
    };
    worker.addEventListener("error", (e) => fail(e.message));
    worker.addEventListener("message", async (e: MessageEvent<EmbedMessage>) => {
      const msg = e.data;
      if (msg.type === "progress") progress(msg);
      else if (msg.type === "vectors") settle(msg.id, msg.vectors);
      else if (msg.type === "ready") {
        show(embedRow, "busy", "Reading my write-ups…");
        const started = performance.now();
        await embedPassages();
        if (!embedder) return; // it failed meanwhile, and its row says so
        if (!vectors.size) return fail("it couldn't read the write-ups");
        semantic = true;
        const where = msg.backend === "webgpu" ? "GPU" : "CPU";
        show(
          embedRow,
          "up",
          `Running on your ${where}. Read ${corpus.length} write-ups in ${Math.round(performance.now() - started)} ms.`,
        );
        if (waiting) void ask(waiting);
      } else if (msg.id !== undefined) {
        console.error(`Embedding model failed to read: ${msg.message}`);
        settle(msg.id, null);
      } else fail(msg.message);
    });
    worker.postMessage({ type: "load" });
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
        if (writing?.id !== msg.id) return; // a newer question has taken its place
        render(result, writing.fallback, writing.question, tryExample());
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

  embedRow.start.hidden = false;

  // A heading appears only for what works here: the browser has a WebGPU adapter, or the cluster-llm flag is on and
  // the cluster's model is answering.
  function reveal(m: Mode) {
    root.querySelector<HTMLElement>(`[data-mode="${m}"]`)!.hidden = false;
    modes.hidden = false;
  }
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (gpu && typeof Worker === "function")
    void gpu.requestAdapter().then(
      (adapter) => adapter && reveal("browser"),
      () => {},
    );
  void fetchFlags(preview).then((flags) => {
    if (!flags.clusterLlm || !flags.clusterModel) return;
    clusterModel = flags.clusterModel;
    root.querySelector<HTMLElement>("[data-cluster-model]")!.textContent = clusterModel;
    reveal("cluster");
  });
}
