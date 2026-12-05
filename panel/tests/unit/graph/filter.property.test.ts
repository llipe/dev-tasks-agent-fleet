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
// 3,000 iterations take about 4.7 s locally and CI coverage runs are ~1.5× slower:
// past Vitest's 5 s default, so the tactic has its own 30 s timeout.
const RT11_TIMEOUT_MS = 30_000;

function subset<T>(rng: () => number, values: readonly T[]): Set<T> {
  return new Set(values.filter(() => rng() < 0.7));
}

describe("RT-11 filter properties (seed 522002)", () => {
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
        for (const key of g.edges())
          expect(v.edge(key), `${context} ${key}`).toBe(oracle(key, filter));

        const wider = {
          fileTypes: new Set([...filter.fileTypes, ...subset(rng, options.fileTypes)]),
          relations: new Set([...filter.relations, ...subset(rng, options.relations)]),
          showUncertain: filter.showUncertain || rng() < 0.5,
        };
        const vw = visibility(model, wider);
        for (const key of g.edges()) if (v.edge(key)) expect(vw.edge(key), context).toBe(true);
        for (const key of g.nodes()) if (v.node(key)) expect(vw.node(key), context).toBe(true);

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
        for (const r of [...hood!.incoming, ...hood!.outgoing]) {
          expect(v.edge(r.edge), context).toBe(true);
        }
        expect(defaultFilter(options).showUncertain).toBe(false);
      }
    },
    RT11_TIMEOUT_MS,
  );
});
