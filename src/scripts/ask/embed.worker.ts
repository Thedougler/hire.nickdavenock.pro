// Runs the embedding model off the main thread. WebGPU when the browser has it (with 16-bit float support for the
// smaller model file), otherwise WebAssembly on the CPU. The model comes from the Hugging Face Hub and is cached by
// the browser after the first visit; the runtime's own files come from this site.
import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
// The runtime files, emitted by the build with content hashes so they cache forever.
import ortWasm from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import ortMjs from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url";

const MODEL = "Xenova/bge-small-en-v1.5";

type Request = { type: "load" } | { type: "embed"; id: number; texts: string[] };

env.allowLocalModels = false;
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } };
if (onnx.wasm) {
  onnx.wasm.wasmPaths = {
    mjs: new URL(ortMjs, self.location.origin).href,
    wasm: new URL(ortWasm, self.location.origin).href,
  };
}

let extractor: Promise<FeatureExtractionPipeline> | null = null;
let backend: "webgpu" | "wasm" = "wasm";

async function pickDevice(): Promise<{ device: "webgpu" | "wasm"; dtype: "q4f16" | "q8" }> {
  const gpu = (self.navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  if (gpu) {
    try {
      const adapter = await gpu.requestAdapter();
      if (adapter?.features.has("shader-f16")) return { device: "webgpu", dtype: "q4f16" };
    } catch {
      /* fall through to WebAssembly */
    }
  }
  return { device: "wasm", dtype: "q8" };
}

function load(): Promise<FeatureExtractionPipeline> {
  extractor ??= (async () => {
    const { device, dtype } = await pickDevice();
    const progress = (p: { status: string; loaded?: number; total?: number; file?: string }) => {
      if (p.status === "progress" && p.total) self.postMessage({ type: "progress", loaded: p.loaded ?? 0, total: p.total, file: p.file });
    };
    try {
      const pipe = await pipeline("feature-extraction", MODEL, { device, dtype, progress_callback: progress });
      backend = device;
      return pipe;
    } catch (err) {
      if (device === "wasm") throw err;
      backend = "wasm";
      return pipeline("feature-extraction", MODEL, { device: "wasm", dtype: "q8", progress_callback: progress });
    }
  })();
  return extractor;
}

self.addEventListener("message", async (event: MessageEvent<Request>) => {
  const msg = event.data;
  try {
    if (msg.type === "load") {
      await load();
      self.postMessage({ type: "ready", backend });
    } else if (msg.type === "embed") {
      const pipe = await load();
      const started = performance.now();
      const output = await pipe(msg.texts, { pooling: "cls", normalize: true });
      const vectors = output.tolist() as number[][];
      self.postMessage({ type: "vectors", id: msg.id, vectors, ms: performance.now() - started, backend });
    }
  } catch (err) {
    self.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
});
