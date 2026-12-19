// Which commit this page was built from, read from the checkout's .git at build time (Node, in Astro's frontmatter).
// The image build's context includes .git, so a deployed page names the commit that produced it.
import { existsSync, readFileSync } from "node:fs";

function readCommit(): string | null {
  try {
    const head = readFileSync(".git/HEAD", "utf8").trim();
    if (!head.startsWith("ref: ")) return head;
    const ref = head.slice(5);
    if (existsSync(`.git/${ref}`)) return readFileSync(`.git/${ref}`, "utf8").trim();
    const packed = existsSync(".git/packed-refs") ? readFileSync(".git/packed-refs", "utf8") : "";
    const line = packed.split("\n").find((l) => l.endsWith(` ${ref}`));
    return line ? line.split(" ")[0] : null;
  } catch {
    return null;
  }
}

const commit = readCommit();
export const build = {
  commit: commit ? commit.slice(0, 12) : "local",
  date: new Date().toISOString().slice(0, 10),
};
