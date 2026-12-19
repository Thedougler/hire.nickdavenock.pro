import { describe, expect, it } from "vitest";
import { passages } from "../../src/data/knowledge";
import { KeywordIndex, answerFrom, cosine, livePassages, semanticRank, tokenize } from "../../src/scripts/ask/search";

const index = new KeywordIndex(passages);
const top = (q: string) => answerFrom(index.search(q), "keyword").best?.passage.id;

describe("keyword answers", () => {
  // Each example question on the page, and the wording a recruiter might use, must land on the right write-up.
  it.each([
    ["What happens when a node dies?", "self-healing"],
    ["How does a change get deployed?", "gitops"],
    ["How are backups done?", "backups"],
    ["Is anything exposed to the internet?", "public-access"],
    ["Do you use Terraform?", "opentofu"],
    ["Which monitoring tools do you use?", "observability"],
    ["How do alerts reach you?", "alerting"],
    ["Tell me about your open source contribution", "snr-bug"],
    ["How are secrets stored?", "secrets"],
    ["Where does CI run?", "runners"],
  ])("%s -> %s", (question, id) => {
    expect(top(question)).toBe(id);
  });

  it("says it has no answer rather than guessing", () => {
    expect(answerFrom(index.search("favourite pizza topping"), "keyword").best).toBeNull();
    expect(answerFrom(index.search(""), "keyword").best).toBeNull();
  });

  it("returns related answers only when they are close", () => {
    const a = answerFrom(index.search("backups restore disaster recovery"), "keyword");
    expect(a.best?.passage.id).toBe("backups");
    expect(a.related.length).toBeLessThanOrEqual(2);
  });
});

describe("tokenize", () => {
  it("drops stop words and stems plurals", () => {
    expect(tokenize("How are the backups done?")).toEqual(["backup", "done"]);
  });
});

describe("knowledge base hygiene", () => {
  // The page is public: no internal addresses, LAN names, tailnet names or machine names may appear.
  const forbidden = [/\b10\.\d+\.\d+\.\d+\b/, /\b192\.168\./, /\.lan\b/, /ts\.net/, /***REMOVED***/i, /***REMOVED***/i, /onward\.today/i, /\b(***REMOVED***|***REMOVED***|***REMOVED***|***REMOVED***|***REMOVED***|***REMOVED***)\b/i];
  it.each(passages.map((p) => [p.id, p.text]))("%s is public-safe", (_, text) => {
    for (const re of forbidden) expect(text).not.toMatch(re);
  });
  it("has unique ids", () => {
    expect(new Set(passages.map((p) => p.id)).size).toBe(passages.length);
  });
});

describe("semantic ranking", () => {
  it("ranks by cosine similarity and applies the threshold", () => {
    const vectors = new Map<string, number[]>([["backups", [1, 0, 0]], ["alerting", [0, 1, 0]]]);
    const hits = semanticRank([0.9, 0.1, 0], vectors, passages);
    expect(hits[0].passage.id).toBe("backups");
    expect(answerFrom(hits, "semantic").best?.passage.id).toBe("backups");
    expect(answerFrom(semanticRank([0, 0, 1], vectors, passages), "semantic").best).toBeNull();
  });
  it("cosine handles zero vectors", () => {
    expect(cosine([0, 0], [1, 1])).toBe(0);
    expect(cosine([1, 2], [2, 4])).toBeCloseTo(1);
  });
});

describe("live figures", () => {
  it("turns showcase figures into answers", () => {
    const live = livePassages({ machines_online: 4, machines_expected: 4, pods_running: 212, workloads: 87, cpu_used_ratio: 0.234 });
    expect(live.map((p) => p.text)).toEqual([
      "Right now 4 of 4 machines are online.",
      "Right now 212 pods are running across 87 workloads.",
      "Right now the cluster is using 23.4% of its CPU.",
    ]);
    const idx = new KeywordIndex([...live, ...passages]);
    expect(answerFrom(idx.search("How many pods are running right now?"), "keyword").best?.passage.id).toBe("live-pods");
  });
  it("leaves out missing or invalid figures", () => {
    expect(livePassages({})).toEqual([]);
    expect(livePassages({ machines_online: Number.NaN, machines_expected: 4 })).toEqual([]);
  });
});
