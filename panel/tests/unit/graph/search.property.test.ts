import { describe, expect, it } from "vitest";

import { createSearchIndex } from "@/lib/graph/search";

import { LABEL_POOL } from "../../helpers/graph-gen";
import { mulberry32, testSeed } from "../../helpers/prng";

/**
 * RT-10 (S-228, #522): search over seeded random labels (test plan §9).
 * Seed 522001; replay with
 * `TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/graph/search.property.test.ts -t "RT-10"`.
 *
 * Labels mix the RT-09 pool (regex characters, markup, `İ`, emoji, combining
 * marks) with camelCase words and paths; 60 % of queries are substrings of a
 * label, 40 % random strings. Properties: results ⊆ labels containing the
 * query case-insensitively (the pinned `toLowerCase()` fold, query untrimmed);
 * at most 20; prefix hits precede substring-only hits, each group in document
 * order and complete up to the cap; same input → same output; never throws.
 */

const SEED = testSeed(522_001);
const ITERATIONS = 5_000;
// 5,000 searches over 200 labels each run in well under a second locally.
const RT10_TIMEOUT_MS = 20_000;

const WORDS = ["read", "Reader", "graphView", "lib/x.ts", "a.b", "(x)", "é", "İ", "🙂", " "];
const RANDOM_CHARS = "abcXYZ.*+?^$()[]{}|\\/ éÉİi̇🙂-_";

function drawLabel(rng: () => number, i: number): string {
  const parts = 1 + Math.floor(rng() * 3);
  let out = "";
  for (let p = 0; p < parts; p++) {
    const pool = rng() < 0.5 ? LABEL_POOL : WORDS;
    out += pool[Math.floor(rng() * pool.length)];
  }
  return rng() < 0.5 ? `${out}${i}` : out;
}

function drawQuery(rng: () => number, labels: string[]): string {
  if (rng() < 0.6 && labels.length > 0) {
    const label = labels[Math.floor(rng() * labels.length)]!;
    const start = Math.floor(rng() * (label.length + 1));
    return label.slice(start, start + 1 + Math.floor(rng() * 5));
  }
  const chars = [...RANDOM_CHARS];
  let q = "";
  const n = Math.floor(rng() * 4);
  for (let i = 0; i < n; i++) q += chars[Math.floor(rng() * chars.length)];
  return q;
}

describe("RKV RT-10 search properties (seed 522001)", () => {
  it(
    "RKV RT-10 results are matching labels, capped at 20, prefix first, deterministic",
    () => {
      const rng = mulberry32(SEED);
      for (let it = 0; it < ITERATIONS; it++) {
        const labels = Array.from({ length: Math.floor(rng() * 200) }, (_, i) => drawLabel(rng, i));
        const items = labels.map((label, i) => ({ key: `n${i}`, label }));
        const query = drawQuery(rng, labels);
        const index = createSearchIndex(items);
        const hits = index.search(query);
        const context = `seed ${SEED}, iteration ${it}, query ${JSON.stringify(query)}`;

        expect(hits.length, context).toBeLessThanOrEqual(20);
        if (query.trim() === "") {
          expect(hits, context).toEqual([]);
          continue;
        }
        const q = query.toLowerCase();
        const prefix = items.filter((x) => x.label.toLowerCase().startsWith(q));
        const substring = items.filter(
          (x) => !x.label.toLowerCase().startsWith(q) && x.label.toLowerCase().includes(q),
        );
        const expected = [
          ...prefix.map((x) => ({ ...x, match: "prefix" })),
          ...substring.map((x) => ({ ...x, match: "substring" })),
        ].slice(0, 20);
        expect(hits, context).toEqual(expected);
        expect(index.search(query), context).toEqual(hits);
      }
    },
    RT10_TIMEOUT_MS,
  );
});
