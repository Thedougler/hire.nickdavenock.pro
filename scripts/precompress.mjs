// Writes .br and .gz beside every compressible file in the build, so the server sends compressed bytes with no work
// per request. Usage: node scripts/precompress.mjs <dir>
//
// The onnxruntime wasm (27 MB) takes Brotli 11 half a minute or more, and 9 a second for a file 17% larger. So a build
// uses 9 unless BROTLI_QUALITY says otherwise. The Dockerfile asks for 11 and compresses that wasm in a layer of its own,
// in the directory PRECOMPRESSED names: a file with the same bytes there is copied from it.
import { copyFile, readdir, readFile, writeFile, stat } from "node:fs/promises";
import { join, extname } from "node:path";
import { brotliCompressSync, gzipSync, constants } from "node:zlib";

const COMPRESSIBLE = new Set([
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".svg",
  ".txt",
  ".xml",
  ".wasm",
  ".webmanifest",
]);
const root = process.argv[2] ?? "dist";
const quality = Number(process.env.BROTLI_QUALITY ?? 9);

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

const done = [];
if (process.env.PRECOMPRESSED) {
  for await (const path of walk(process.env.PRECOMPRESSED)) {
    if (COMPRESSIBLE.has(extname(path))) done.push({ path, data: await readFile(path) });
  }
}

let count = 0;
for await (const file of walk(root)) {
  if (!COMPRESSIBLE.has(extname(file))) continue;
  const { size } = await stat(file);
  if (size < 512) continue;
  const data = await readFile(file);
  count++;
  const same = done.find((d) => d.data.equals(data));
  if (same) {
    await copyFile(same.path + ".br", file + ".br");
    await copyFile(same.path + ".gz", file + ".gz");
    continue;
  }
  const br = brotliCompressSync(data, {
    params: { [constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_SIZE_HINT]: data.length },
  });
  const gz = gzipSync(data, { level: 9 });
  if (br.length < data.length) await writeFile(file + ".br", br);
  if (gz.length < data.length) await writeFile(file + ".gz", gz);
}
console.log(`precompress: ${count} files in ${root}`);
