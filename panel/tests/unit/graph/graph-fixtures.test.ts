import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import { genGraph, genSized } from "../../helpers/graph-gen";
import { mulberry32 } from "../../helpers/prng";

/**
 * S-227 (#521) — the committed generated graph fixtures stay what their seeds
 * produce (test plan §2.4, §9 RT-09). Rebuild with
 * `UPDATE_GRAPH_FIXTURES=1 pnpm exec vitest run tests/unit/graph/graph-fixtures.test.ts`;
 * a regenerated fixture then shows as a diff.
 *
 * `n1500` and `n1501` are not committed: they are rebuilt from their seeds by
 * the tests that use them (`genSized`), which keeps two large JSON files out
 * of the repository with the same reproducibility.
 */

const dir = join(__dirname, "..", "..", "fixtures", "graph");
const e2eDir = join(__dirname, "..", "..", "e2e", "fixtures", "repo-knowledge");

/** `communities-7.json`: 40 nodes in 7 communities, seed 521007. */
export const COMMUNITIES_7_SEED = 521_007;

/** S-229 E2E `fixture/big` graph: 2,000 nodes in 24 communities, seed 529002. */
export const E2E_BIG_SEED = 529_002;
export const E2E_BIG_NODES = 2_000;
export const E2E_BIG_COMMUNITIES = 24;

function communities7(): string {
  return JSON.stringify(
    genGraph(mulberry32(COMMUNITIES_7_SEED), { nodes: 40, communities: 7, linkFactor: 3 }),
  );
}

describe("RKV S-227 generated graph fixtures", () => {
  it("RKV TC-227-10 communities-7.json is the generator's output for seed 521007", () => {
    const path = join(dir, "communities-7.json");
    const expected = communities7();
    if (process.env.UPDATE_GRAPH_FIXTURES === "1" || !existsSync(path)) {
      writeFileSync(path, expected);
    }
    expect(readFileSync(path, "utf8")).toBe(expected);
    const doc = JSON.parse(expected) as { nodes: { community: number }[] };
    expect(doc.nodes).toHaveLength(40);
    expect(new Set(doc.nodes.map((n) => n.community)).size).toBe(7);
  });

  it("RKV S-229 the E2E 2,000-node graph is the generator's output for seed 529002", () => {
    const path = join(e2eDir, "big", "docs", "graph", "graph.json");
    const expected = JSON.stringify(genSized(E2E_BIG_SEED, E2E_BIG_NODES, E2E_BIG_COMMUNITIES));
    if (process.env.UPDATE_GRAPH_FIXTURES === "1" || !existsSync(path)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, expected);
    }
    expect(readFileSync(path, "utf8")).toBe(expected);
    const doc = JSON.parse(expected) as { nodes: { community: number }[] };
    expect(doc.nodes).toHaveLength(E2E_BIG_NODES);
    expect(new Set(doc.nodes.map((n) => n.community)).size).toBe(E2E_BIG_COMMUNITIES);
  });

  it("RKV S-229 the E2E 200-node graph and report are the committed graphify samples", () => {
    const guide = join(e2eDir, "guide", "docs", "graph");
    expect(readFileSync(join(guide, "graph.json"), "utf8")).toBe(
      readFileSync(join(dir, "valid-200.json"), "utf8"),
    );
    expect(readFileSync(join(guide, "GRAPH_REPORT.md"), "utf8")).toBe(
      readFileSync(join(dir, "graphify-0.9.120-fixture-report.md"), "utf8"),
    );
  });
});
