// Runs the embedding model off the main thread: WebGPU when the browser has 16-bit shader support (for the smaller
// model file), otherwise WebAssembly on the CPU. It turns passages and questions into vectors for semantic search.
import { pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { gpuSupport, reportProgress } from "./runtime";

const MODEL = "Xenova/bge-small-en-v1.5";

type Request = { type: "load" } | { type: "embed"; id: number; texts: string[] };

let extractor: Promise<FeatureExtractionPipeline> | null = null;
let backend: "webgpu" | "wasm" = "wasm";

function load(): Promise<FeatureExtractionPipeline> {
  extractor ??= (async () => {
    const gpu = await gpuSupport();
    if (gpu === "f16") {
      try {
        const pipe = await pipeline("feature-extraction", MODEL, {
          device: "webgpu",
          dtype: "q4f16",
          progress_callback: reportProgress,
        });
        backend = "webgpu";
        return pipe;
      } catch {
        /* fall through to WebAssembly */
      }
    }
    backend = "wasm";
    return pipeline("feature-extraction", MODEL, { device: "wasm", dtype: "q8", progress_callback: reportProgress });
  })();
  return extractor;
}

// A batch is padded to its longest text, so similar lengths are embedded together in small batches. On the CPU this
// reads the whole corpus about 30% faster than one big batch.
const BATCH = 8;
async function embedAll(pipe: FeatureExtractionPipeline, texts: string[]): Promise<number[][]> {
  const order = texts.map((_, i) => i).sort((a, b) => texts[a].length - texts[b].length);
  const vectors: number[][] = new Array(texts.length);
  for (let start = 0; start < order.length; start += BATCH) {
    const chunk = order.slice(start, start + BATCH);
    const output = await pipe(
      chunk.map((i) => texts[i]),
      { pooling: "cls", normalize: true },
    );
    (output.tolist() as number[][]).forEach((v, j) => (vectors[chunk[j]] = v));
  }
  return vectors;
}

self.addEventListener("message", async (event: MessageEvent<Request>) => {
  const msg = event.data;
  try {
    if (msg.type === "load") {
      await load();
      self.postMessage({ type: "ready", backend });
    } else {
      const vectors = await embedAll(await load(), msg.texts);
      self.postMessage({ type: "vectors", id: msg.id, vectors });
    }
  } catch (err) {
    // With an id, only that request failed and the model still runs; without one, the model couldn't load.
    self.postMessage({
      type: "error",
      id: msg.type === "embed" ? msg.id : undefined,
      message: err instanceof Error ? err.message : String(err),
    });
  }
});
