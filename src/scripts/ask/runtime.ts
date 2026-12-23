// Shared set-up for the model workers. Models come from the Hugging Face Hub and the browser caches them; the ONNX
// runtime's own files come from this site, emitted by the build with content hashes so they cache forever.
import { env } from "@huggingface/transformers";
import ortWasm from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import ortMjs from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url";

env.allowLocalModels = false;
// Transformers.js would otherwise re-host the runtime's .mjs as a blob: URL and import it, which the CSP's
// script-src ('self' only) blocks. The runtime files are same-origin and cached as immutable, so the browser's HTTP
// cache already does that job.
env.useWasmCache = false;
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } };
if (onnx.wasm) {
  onnx.wasm.wasmPaths = {
    mjs: new URL(ortMjs, self.location.origin).href,
    wasm: new URL(ortWasm, self.location.origin).href,
  };
}

type Gpu = { requestAdapter(): Promise<{ features: Set<string> } | null> };

// What the GPU can do: "f16" when it runs 16-bit shaders (smaller, faster model files), "f32" for plain WebGPU, and
// null when the browser has no usable WebGPU.
export async function gpuSupport(): Promise<"f16" | "f32" | null> {
  const gpu = (self.navigator as Navigator & { gpu?: Gpu }).gpu;
  if (!gpu) return null;
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return null;
    return adapter.features.has("shader-f16") ? "f16" : "f32";
  } catch {
    return null;
  }
}

// Forwards Transformers.js download progress to the page, one message per file chunk.
export function reportProgress(p: { status: string; file?: string; loaded?: number; total?: number }): void {
  if (p.status === "progress" && p.total)
    self.postMessage({ type: "progress", file: p.file, loaded: p.loaded ?? 0, total: p.total });
}
