import { describe, expect, it } from "vitest";

import { SEARCH_LIMIT, createSearchIndex, searchLabels } from "@/lib/graph/search";

import { LABEL_POOL } from "../../helpers/graph-gen";
import { mulberry32 } from "../../helpers/prng";

/**
 * S-228 (#522) — label search for the graph toolbar (L1; story AC1; FR-18;
 * spec §8.5 "Search"; DF-30 pinned here).
 *
 * Pinned rules:
 *   - case folding is `String.prototype.toLowerCase()` with no locale and no
 *     Unicode normalisation;
 *   - a query that is empty or only whitespace has no results; any other
 *     query is matched exactly as typed (not trimmed);
 *   - matching is literal: no character has a regex meaning;
 *   - prefix matches come before substring-only matches, and inside each
 *     group the order is document order (the graph's node order);
 *   - at most 20 results.
 *
 * RKV TC-228-01, -02, -03, -04, -25.
 */

const entries = (labels: readonly string[]) => labels.map((label, i) => ({ key: `n${i}`, label }));
const labelsOf = (hits: { label: string }[]) => hits.map((h) => h.label);

describe("RKV TC-228-01 case-insensitive prefix, then substring", () => {
  const items = entries(["Reader", "readArtifact", "createReader", "LRU", "thread"]);

  it("RKV TC-228-01 `read` and `READ` give the same results, prefix matches first", () => {
    const lower = searchLabels(items, "read");
    const upper = searchLabels(items, "READ");
    expect(labelsOf(lower)).toEqual(["Reader", "readArtifact", "createReader", "thread"]);
    expect(upper).toEqual(lower);
    expect(lower.map((h) => h.match)).toEqual(["prefix", "prefix", "substring", "substring"]);
  });

  it("RKV TC-228-01 inside a group the order is document order, not alphabetical", () => {
    const hits = searchLabels(entries(["zeta-x", "alpha-x", "x-zeta", "x-alpha"]), "x");
    expect(labelsOf(hits)).toEqual(["x-zeta", "x-alpha", "zeta-x", "alpha-x"]);
  });

  it("RKV TC-228-01 each hit carries the node key", () => {
    expect(searchLabels(items, "lru")).toEqual([{ key: "n3", label: "LRU", match: "prefix" }]);
  });
});

describe("RKV TC-228-02 top 20, deterministic; empty query", () => {
  const many = entries(Array.from({ length: 50 }, (_, i) => `node${i}`));

  it("RKV TC-228-02 50 matches → exactly 20, the same order both times", () => {
    const first = searchLabels(many, "node");
    expect(first).toHaveLength(SEARCH_LIMIT);
    expect(SEARCH_LIMIT).toBe(20);
    expect(searchLabels(many, "node")).toEqual(first);
    expect(labelsOf(first)).toEqual(Array.from({ length: 20 }, (_, i) => `node${i}`));
  });

  it.each(["", " ", "   ", "\t\n"])("RKV TC-228-02 query %j → no results", (q) => {
    expect(searchLabels(many, q)).toEqual([]);
  });

  it("RKV TC-228-02 a query is not trimmed: `node ` matches only labels containing the space", () => {
    const items = entries(["node a", "nodeb"]);
    expect(labelsOf(searchLabels(items, "node "))).toEqual(["node a"]);
  });

  it("RKV TC-228-02 a substring hit is never pushed in front of a later prefix hit by the cap", () => {
    const items = entries([
      ...Array.from({ length: 25 }, (_, i) => `xnode${i}`),
      ...Array.from({ length: 5 }, (_, i) => `node${i}`),
    ]);
    const hits = searchLabels(items, "node");
    expect(labelsOf(hits).slice(0, 5)).toEqual(["node0", "node1", "node2", "node3", "node4"]);
    expect(hits).toHaveLength(20);
  });
});

describe("RKV TC-228-03 regex characters are literal; no hits", () => {
  const items = entries(["a.b", "f(x)", "[x]", "a\\b", "$y", "^z", "abc"]);

  it.each([
    [".", ["a.b"]],
    ["(", ["f(x)"]],
    ["[", ["[x]"]],
    ["\\", ["a\\b"]],
    ["$", ["$y"]],
    ["^", ["^z"]],
    [".*", []],
  ])("RKV TC-228-03 %j matches literally", (q, expected) => {
    expect(() => searchLabels(items, q)).not.toThrow();
    expect(labelsOf(searchLabels(items, q))).toEqual(expected);
  });

  it("RKV TC-228-03 `zzz` → []", () => {
    expect(searchLabels(items, "zzz")).toEqual([]);
  });
});

describe("RKV TC-228-03 more regex syntax and hostile query sizes", () => {
  const items = entries(["a+b", "x|y", "q?", "{1,2}", "f(x)", "(a+)+$", "aaaa", "a.b"]);

  it.each([
    ["+", ["a+b", "(a+)+$"]],
    ["|", ["x|y"]],
    ["?", ["q?"]],
    ["{", ["{1,2}"]],
    [")", ["f(x)", "(a+)+$"]],
    ["(a+)+$", ["(a+)+$"]],
    ["a|aaaa", []],
    ["[^]", []],
  ])("RKV TC-228-03 %j matches literally", (q, expected) => {
    expect(labelsOf(searchLabels(items, q))).toEqual(expected);
  });

  it("RKV TC-228-03 a 1,000,000-character query returns [] without throwing", () => {
    const index = createSearchIndex(entries(Array.from({ length: 6_000 }, (_, i) => `a${i}`)));
    const huge = "a".repeat(1_000_000);
    expect(() => index.search(huge)).not.toThrow();
    expect(index.search(huge)).toEqual([]);
    expect(index.search("(".repeat(100_000))).toEqual([]);
  });

  it("RKV TC-228-03 a query longer than every label matches nothing; equal to a label matches it", () => {
    expect(searchLabels(items, "a.b!")).toEqual([]);
    expect(labelsOf(searchLabels(items, "A.B"))).toEqual(["a.b"]);
  });

  it("RKV TC-228-03 a whitespace-only query of any length has no results", () => {
    expect(searchLabels(items, " ".repeat(100_000))).toEqual([]);
    expect(searchLabels(items, "\t\n\u00A0")).toEqual([]);
  });

  it("RKV TC-228-03 a non-positive limit has no results", () => {
    expect(searchLabels(items, "a", 0)).toEqual([]);
    expect(searchLabels(items, "a", -1)).toEqual([]);
  });
});

describe("RKV TC-228-04 locale-independent case folding", () => {
  const items = entries(["Éclair", "éclair", "İstanbul", "istanbul"]);

  it("RKV TC-228-04 `é` and `É` both match Éclair and éclair", () => {
    expect(labelsOf(searchLabels(items, "é"))).toEqual(["Éclair", "éclair"]);
    expect(labelsOf(searchLabels(items, "É"))).toEqual(["Éclair", "éclair"]);
  });

  it("RKV TC-228-04 `İ` folds as toLowerCase() does (i + combining dot), never by locale", () => {
    expect(labelsOf(searchLabels(items, "İ"))).toEqual(["İstanbul"]);
    expect(labelsOf(searchLabels(items, "i̇"))).toEqual(["İstanbul"]);
    expect(labelsOf(searchLabels(items, "ist"))).toEqual(["istanbul"]);
  });
});

describe("RKV TC-228-25 6,000 labels stay fast", () => {
  it("RKV TC-228-25 median of 100 searches under 20 ms (×5 on CI)", () => {
    const rng = mulberry32(522_001);
    const labels = Array.from(
      { length: 6_000 },
      (_, i) => `${LABEL_POOL[Math.floor(rng() * LABEL_POOL.length)]}${i}`,
    );
    const index = createSearchIndex(entries(labels));
    const times: number[] = [];
    for (let i = 0; i < 100; i++) {
      const label = labels[Math.floor(rng() * labels.length)]!;
      const start = Math.floor(rng() * label.length);
      const query = label.slice(start, start + 1 + Math.floor(rng() * 4)) || "a";
      const t0 = performance.now();
      index.search(query);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const median = times[50]!;
    expect(median).toBeLessThan(process.env.CI ? 100 : 20);
  });
});
