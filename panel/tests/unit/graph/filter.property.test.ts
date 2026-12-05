import { describe, expect, it } from "vitest";

import { defaultFilter, filterOptions, neighbourhood, visibility } from "@/lib/graph/filter";
import { buildGraphModel } from "@/lib/graph/model";

import { genGraph } from "../../helpers/graph-gen";
import { mulberry32, testSeed } from "../../helpers/prng";

/**
 * RT-11 (S-228, #522): the filter predicate over seeded random graphs (test
 * plan §9). Seed 522002; replay with
 * `TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/graph/filter.property.test.ts -t "RT-11"`.
 *
 * RT-09 graphs of up to 300 nodes, random `file_type`/`relation` selections,
 * the toggle and a random focused node. Properties: visible links equal the
 * oracle (both endpoints' `file_type` selected, relation selected, confidence
 * `EXTRACTED` or toggle on); monotone (selecting more values or turning the
 * toggle on never hides a link); the focus neighbourhood is a subset of the
 * node's visible neighbours plus itself, and equals it.
 */

const SEED = testSeed(522_002);
const ITERATIONS = 3_000;
// 3,000 iterations take about 1 s locally. CI coverage runs have been up to ~6×
// slower for RT-09, past Vitest's 5 s default, so the tactic has its own timeout.
const RT11_TIMEOUT_MS = 30_000;

function subset<T>(rng: () => number, values: readonly T[]): Set<T> {
  return new Set(values.filter(() => rng() < 0.7));
}

describe("RKV RT-11 filter properties (seed 522002)", () => {
  it(
    "RKV RT-11 visible links match the oracle, are monotone, and bound the neighbourhood",
    () => {
      const rng = mulberry32(SEED);
      for (let it = 0; it < ITERATIONS; it++) {
        const doc = genGraph(rng, { maxNodes: 300, nodes: Math.floor(rng() * 301) });
        const model = buildGraphModel(doc);
        const options = filterOptions(model);
        const filter = {
          fileTypes: subset(rng, options.fileTypes),
          relations: subset(rng, options.relations),
          showUncertain: rng() < 0.5,
        };
        const context = `seed ${SEED}, iteration ${it}`;
        const v = visibility(model, filter);
        const g = model.graph;

        const oracle = (key: string, f: typeof filter) => {
          const a = g.getEdgeAttributes(key);
          return (
            f.fileTypes.has(g.getNodeAttribute(a.source, "file_type")) &&
            f.fileTypes.has(g.getNodeAttribute(a.target, "file_type")) &&
            f.relations.has(a.relation) &&
            (a.confidence === "EXTRACTED" || f.showUncertain)
          );
        };
        // Plain comparisons per edge, one assertion per iteration: an expect() per
        // edge dominated the run time.
        const mismatch = g.edges().find((key) => v.edge(key) !== oracle(key, filter));
        expect(mismatch, `${context}: visibility differs from the oracle`).toBeUndefined();

        const wider = {
          fileTypes: new Set([...filter.fileTypes, ...subset(rng, options.fileTypes)]),
          relations: new Set([...filter.relations, ...subset(rng, options.relations)]),
          showUncertain: filter.showUncertain || rng() < 0.5,
        };
        const vw = visibility(model, wider);
        const hiddenEdge = g.edges().find((key) => v.edge(key) && !vw.edge(key));
        const hiddenNode = g.nodes().find((key) => v.node(key) && !vw.node(key));
        expect(hiddenEdge, `${context}: a wider filter hid a link`).toBeUndefined();
        expect(hiddenNode, `${context}: a wider filter hid a node`).toBeUndefined();

        if (g.order === 0) continue;
        const focus = g.nodes()[Math.floor(rng() * g.order)]!;
        const hood = neighbourhood(model, v, focus);
        if (!v.node(focus)) {
          expect(hood, context).toBeNull();
          continue;
        }
        const expected = new Set([focus]);
        g.forEachEdge(focus, (key, _a, s, t) => {
          if (v.edge(key)) expected.add(s === focus ? t : s);
        });
        expect(new Set(hood!.nodes), context).toEqual(expected);
        const hiddenRelation = [...hood!.incoming, ...hood!.outgoing].find((r) => !v.edge(r.edge));
        expect(hiddenRelation, context).toBeUndefined();
        expect(defaultFilter(options).showUncertain).toBe(false);
      }
    },
    RT11_TIMEOUT_MS,
  );
});
