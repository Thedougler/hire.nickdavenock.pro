// Writes .br and .gz beside every compressible file in the build, so the server sends compressed bytes with no work
// per request. Usage: node scripts/precompress.mjs <dir>
import { readdir, readFile, writeFile, stat } from "node:fs/promises";
import { join, extname } from "node:path";
import { brotliCompressSync, gzipSync, constants } from "node:zlib";

const COMPRESSIBLE = new Set([".html", ".css", ".js", ".mjs", ".json", ".svg", ".txt", ".xml", ".wasm", ".webmanifest"]);
const root = process.argv[2] ?? "dist";

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

let count = 0;
for await (const file of walk(root)) {
  if (!COMPRESSIBLE.has(extname(file))) continue;
  const { size } = await stat(file);
  if (size < 512) continue;
  const data = await readFile(file);
  const br = brotliCompressSync(data, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length },
  });
  const gz = gzipSync(data, { level: 9 });
  if (br.length < data.length) await writeFile(file + ".br", br);
  if (gz.length < data.length) await writeFile(file + ".gz", gz);
  count++;
}
console.log(`precompress: ${count} files in ${root}`);
