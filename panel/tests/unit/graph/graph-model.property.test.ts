import { describe, expect, it } from "vitest";

import {
  COMMUNITY_VIEW_THRESHOLD,
  buildView,
  defaultsToCommunityView,
} from "@/lib/graph/community";
import { buildGraphModel, type GraphDocument } from "@/lib/graph/model";

import { genGraph } from "../../helpers/graph-gen";
import { mulberry32, testSeed } from "../../helpers/prng";

/**
 * RT-09 (S-227, #521): the viewer model and community view over seeded random
 * graphs (test plan §9). Seed 521001; replay with
 * `TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/graph/graph-model.property.test.ts -t "RT-09"`.
 *
 * Iterations: 120 graphs by default, not the plan's 500: measured on a
 * laptop, 500 graphs of up to 3,000 nodes take 3.95 s and 120 take 0.94 s,
 * against the plan's own 2 s budget per tactic. `RT09_ITERATIONS=500` runs the
 * full count. 30 % of the drawn node counts sit on 1,495…1,505. With the QA
 * P7 checks on the expanded view, 500 graphs took 4.26–4.30 s and 120 took
 * 1.0 s on the same laptop: the full count sits close to Vitest's 5 s default.
 *
 * P1 the build never throws · P2 `droppedLinks` = links with a missing
 * endpoint · P3 community view iff order > 1,500 · P4 super-node sizes sum to
 * the order · P5 aggregated weights sum to the kept inter-community links,
 * each link once (D-46) · P6 each super-node label is the label of a member of
 * maximal degree, ties to the smallest id (DF-29) · P7 expand then collapse
 * restores the serialised view · P8 same seed → byte-identical view.
 */

const SEED = testSeed(521_001);
const ITERATIONS = Number(process.env.RT09_ITERATIONS ?? 120);
// RT-09 timeout: 120 graphs took 6.2 s under CI coverage and 500 take 4.1–4.3 s locally; 30 s leaves headroom.
const RT09_TIMEOUT_MS = 30_000;

function oracle(doc: GraphDocument) {
  const community = new Map<string, number>();
  const label = new Map<string, string>();
  for (const n of doc.nodes) {
    if (community.has(n.id)) continue;
    community.set(n.id, n.community);
    label.set(n.id, n.label);
  }
  const kept = doc.links.filter((l) => community.has(l.source) && community.has(l.target));
  const degree = new Map<string, number>();
  for (const l of kept) {
    degree.set(l.source, (degree.get(l.source) ?? 0) + 1);
    degree.set(l.target, (degree.get(l.target) ?? 0) + 1);
  }
  return { community, label, kept, degree, dropped: doc.links.length - kept.length };
}

describe("RKV RT-09 viewer model and community view (seed 521001)", () => {
  it("RKV RT-09 P1–P8 hold over seeded graphs", { timeout: RT09_TIMEOUT_MS }, () => {
    const rng = mulberry32(SEED);
    for (let i = 0; i < ITERATIONS; i++) {
      const graphSeed = Math.floor(rng() * 2 ** 31);
      const doc = genGraph(mulberry32(graphSeed)) as unknown as GraphDocument;
      const context = `seed ${SEED}, iteration ${i}, graph seed ${graphSeed}`;
      const o = oracle(doc);

      const model = buildGraphModel(doc); // P1
      expect(model.droppedLinks, `P2 ${context}`).toBe(o.dropped);
      expect(defaultsToCommunityView(model), `P3 ${context}`).toBe(
        o.community.size > COMMUNITY_VIEW_THRESHOLD,
      );

      const view = buildView(model, { collapsed: true, expanded: new Set() });
      expect(
        view.nodes.reduce((s, n) => s + n.size, 0),
        `P4 ${context}`,
      ).toBe(o.community.size);

      const inter = o.kept.filter(
        (l) => o.community.get(l.source) !== o.community.get(l.target),
      ).length;
      expect(
        view.edges.reduce((s, e) => s + e.weight, 0),
        `P5 ${context}`,
      ).toBe(inter);

      for (const node of view.nodes) {
        const members = [...o.community].filter(([, c]) => c === node.community).map(([id]) => id);
        const max = Math.max(...members.map((id) => o.degree.get(id) ?? 0));
        const best = members
          .filter((id) => (o.degree.get(id) ?? 0) === max)
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0]!;
        expect(node.label, `P6 ${context}`).toBe(o.label.get(best));
      }

      if (view.nodes.length > 0) {
        const pick = view.nodes[Math.floor(rng() * view.nodes.length)]!.community;
        const open = buildView(model, { collapsed: true, expanded: new Set([pick]) });
        // QA: the expanded view really shows the members, not the super-node.
        const members = [...o.community].filter(([, c]) => c === pick).map(([id]) => id);
        expect(
          open.nodes.some((n) => n.kind === "community" && n.community === pick),
          `P7 ${context}`,
        ).toBe(false);
        const shown = new Set(open.nodes.filter((n) => n.kind === "node").map((n) => n.key));
        expect(
          members.every((id) => shown.has(id)),
          `P7 ${context}`,
        ).toBe(true);
        expect(
          open.nodes.reduce((s, n) => s + n.size, 0),
          `P7 ${context}`,
        ).toBe(o.community.size);
        const again = buildView(model, { collapsed: true, expanded: new Set() });
        expect(JSON.stringify(again), `P7 ${context}`).toBe(JSON.stringify(view));
      }

      const twin = buildView(buildGraphModel(genGraph(mulberry32(graphSeed)) as never), {
        collapsed: true,
        expanded: new Set(),
      });
      expect(JSON.stringify(twin), `P8 ${context}`).toBe(JSON.stringify(view));
    }
  });
});
