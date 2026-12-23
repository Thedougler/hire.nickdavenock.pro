// Runs the language model on the visitor's GPU with WebGPU, off the main thread, and only when they turn it on. It
// writes each answer from the passages search already found (prompt.ts), streams the words back as they come, and
// drops an answer the visitor has moved on from.
import {
  AutoModelForCausalLM,
  AutoTokenizer,
  InterruptableStoppingCriteria,
  TextStreamer,
  type PreTrainedModel,
  type PreTrainedTokenizer,
} from "@huggingface/transformers";
import { gpuSupport, reportProgress } from "./runtime";
import { buildMessages, GENERATOR, type Note } from "./prompt";

type Request = { type: "load" } | { type: "generate"; id: number; question: string; notes: Note[] };
type Loaded = { tokenizer: PreTrainedTokenizer; model: PreTrainedModel };

let loaded: Promise<Loaded> | null = null;
const stop = new InterruptableStoppingCriteria();
let latest = 0;
let queue: Promise<void> = Promise.resolve();

function load(): Promise<Loaded> {
  loaded ??= (async () => {
    const gpu = await gpuSupport();
    if (!gpu) throw new Error("This browser has no WebGPU.");
    // 4-bit weights; 16-bit activations where the GPU supports them, which halves the download and runs faster.
    const dtype = gpu === "f16" ? "q4f16" : "q4";
    const [tokenizer, model] = await Promise.all([
      AutoTokenizer.from_pretrained(GENERATOR.id, { progress_callback: reportProgress }),
      AutoModelForCausalLM.from_pretrained(GENERATOR.id, {
        device: "webgpu",
        dtype,
        progress_callback: reportProgress,
      }),
    ]);
    // One token now compiles the GPU shaders, so the visitor's first answer starts at full speed.
    self.postMessage({ type: "warming" });
    await model.generate({ ...tokenizer("Hi"), max_new_tokens: 1 });
    return { tokenizer, model };
  })();
  return loaded;
}

async function generate(id: number, question: string, notes: Note[]): Promise<void> {
  if (id !== latest) return; // a newer question replaced this one before it started
  const { tokenizer, model } = await load();
  stop.reset();
  // enable_thinking is a variable of Qwen's chat template, which Transformers.js passes through but its types don't
  // list. Short, grounded answers need no reasoning trace, and skipping it is several times faster.
  const templateOptions = { add_generation_prompt: true, return_dict: true, enable_thinking: false } as const;
  const inputs = tokenizer.apply_chat_template(buildMessages(question, notes), templateOptions) as Record<
    string,
    unknown
  >;
  const started = performance.now();
  const streamer = new TextStreamer(tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (text: string) => self.postMessage({ type: "token", id, text }),
  });
  const output = (await model.generate({
    ...inputs,
    max_new_tokens: 160,
    do_sample: false,
    repetition_penalty: 1.05,
    streamer,
    stopping_criteria: stop,
  })) as { dims: number[] };
  // The streamer's token callback isn't called in every Transformers.js build (it reported 0 tokens a second); the
  // output's length minus the prompt's is the count of tokens actually written.
  const tokens = output.dims[1] - (inputs.input_ids as { dims: number[] }).dims[1];
  self.postMessage({ type: "done", id, tokens, ms: performance.now() - started });
}

self.addEventListener("message", (event: MessageEvent<Request>) => {
  const msg = event.data;
  if (msg.type === "load") {
    load().then(
      () => self.postMessage({ type: "ready" }),
      (err: unknown) => self.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) }),
    );
    return;
  }
  latest = msg.id;
  stop.interrupt(); // stop the answer in progress, if any; the next one resets this
  queue = queue
    .then(() => generate(msg.id, msg.question, msg.notes))
    .catch((err: unknown) =>
      self.postMessage({ type: "error", id: msg.id, message: err instanceof Error ? err.message : String(err) }),
    );
});
