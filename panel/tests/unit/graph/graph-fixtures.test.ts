import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { genGraph } from "../../helpers/graph-gen";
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

/** `communities-7.json`: 40 nodes in 7 communities, seed 521007. */
export const COMMUNITIES_7_SEED = 521_007;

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
});
