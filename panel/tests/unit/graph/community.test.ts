import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildView, communityKey, type GraphView } from "@/lib/graph/community";
import { buildGraphModel, type GraphDocument, type GraphModel } from "@/lib/graph/model";

import { genGraph } from "../../helpers/graph-gen";
import { mulberry32 } from "../../helpers/prng";

/**
 * S-227 (#521) — the community view (L1; spec §8.5; FR-19; D-20, D-46).
 *
 * Pinned here (DF-29):
 *   - a super-node's label is its highest-degree member's label; degree is
 *     graphology's `degree` over the full model (a self-loop counts twice);
 *     ties go to the smallest node id;
 *   - one aggregated edge per pair of view nodes that has links, weight = the
 *     number of links between them, each link counted once (D-46);
 *   - links inside one collapsed community give no super-node self-loop;
 *   - an expanded community shows its members and their own links; a link
 *     from a member to a collapsed community becomes a member → super-node
 *     edge with the same weight rule.
 *
 * The expected values come from a small oracle over the document, not from
 * the code under test.
 *
 * RKV TC-227-10, -11 (a, b), -12.
 */

const fixtures = join(__dirname, "..", "..", "fixtures", "graph");
const doc = JSON.parse(
  readFileSync(join(fixtures, "communities-7.json"), "utf8"),
) as GraphDocument;
const model = buildGraphModel(doc);

/** Oracle: kept links (both endpoints exist, first node per id). */
function keptLinks(d: GraphDocument) {
  const ids = new Set(d.nodes.map((n) => n.id));
  return d.links.filter((l) => ids.has(l.source) && ids.has(l.target));
}

function communityOf(d: GraphDocument): Map<string, number> {
  const m = new Map<string, number>();
  for (const n of d.nodes) if (!m.has(n.id)) m.set(n.id, n.community);
  return m;
}

function collapsed(m: GraphModel, expanded: number[] = []): GraphView {
  return buildView(m, { collapsed: true, expanded: new Set(expanded) });
}

describe("RKV TC-227-10 collapse communities-7.json", () => {
  const view = collapsed(model);
  const comm = communityOf(doc);

  it("RKV TC-227-10 seven super-nodes, each sized by its member count", () => {
    expect(view.nodes).toHaveLength(7);
    for (const node of view.nodes) {
      expect(node.kind).toBe("community");
      const members = doc.nodes.filter((n) => n.community === node.community).length;
      expect(node.size).toBe(members);
      expect(node.key).toBe(communityKey(node.community));
    }
  });

  it("RKV TC-227-10 each super-node is labelled by its highest-degree member (tie: smallest id)", () => {
    const degree = new Map<string, number>();
    for (const l of keptLinks(doc)) {
      degree.set(l.source, (degree.get(l.source) ?? 0) + 1);
      degree.set(l.target, (degree.get(l.target) ?? 0) + 1);
    }
    for (const node of view.nodes) {
      const members = doc.nodes.filter((n) => n.community === node.community);
      const best = [...members].sort(
        (x, y) =>
          (degree.get(y.id) ?? 0) - (degree.get(x.id) ?? 0) ||
          (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
      )[0]!;
      expect(node.label).toBe(best.label);
    }
  });

  it("RKV TC-227-10 one aggregated edge per community pair, weight = links between them", () => {
    const expected = new Map<string, number>();
    for (const l of keptLinks(doc)) {
      const a = comm.get(l.source)!;
      const b = comm.get(l.target)!;
      if (a === b) continue;
      const key = [communityKey(Math.min(a, b)), communityKey(Math.max(a, b))].join("|");
      expected.set(key, (expected.get(key) ?? 0) + 1);
    }
    const actual = new Map(
      view.edges.map((e) => [[e.source, e.target].sort().join("|"), e.weight] as const),
    );
    expect(view.edges).toHaveLength(expected.size);
    expect(actual).toEqual(
      new Map([...expected].map(([k, w]) => [k.split("|").sort().join("|"), w] as const)),
    );
  });

  it("RKV TC-227-10 intra-community links give no super-node self-loop", () => {
    expect(view.edges.every((e) => e.source !== e.target)).toBe(true);
  });
});

describe("RKV TC-227-11 (a, b) one huge community", () => {
  it("RKV TC-227-11 (a) 2,000 nodes in one community → one super-node of size 2,000, no edges", () => {
    const d = genGraph(mulberry32(521_011), { nodes: 2_000, communities: 1 });
    const v = collapsed(buildGraphModel(d));
    expect(v.nodes).toHaveLength(1);
    expect(v.nodes[0]!.size).toBe(2_000);
    expect(v.edges).toHaveLength(0);
  });

  it("RKV TC-227-11 (b) 1,950 plus 50 singletons → 51 super-nodes summing to 2,000", () => {
    const d = genGraph(mulberry32(521_012), { nodes: 1_950, communities: 1 });
    for (let i = 0; i < 50; i++) {
      d.nodes.push({
        id: `single${i}`,
        label: `single ${i}`,
        file_type: "code",
        community: 100 + i,
        source_file: `s/${i}.ts`,
      });
    }
    const v = collapsed(buildGraphModel(d));
    expect(v.nodes).toHaveLength(51);
    expect(v.nodes.reduce((s, n) => s + n.size, 0)).toBe(2_000);
  });
});

describe("RKV TC-227-12 expand and collapse one community", () => {
  const before = collapsed(model);
  const target = before.nodes[0]!.community;
  const expanded = collapsed(model, [target]);
  const comm = communityOf(doc);

  it("RKV TC-227-12 the super-node is replaced by its members", () => {
    const members = doc.nodes.filter((n) => n.community === target).map((n) => n.id);
    expect(expanded.nodes.some((n) => n.key === communityKey(target))).toBe(false);
    expect(
      expanded.nodes
        .filter((n) => n.kind === "node")
        .map((n) => n.key)
        .sort(),
    ).toEqual([...members].sort());
    expect(expanded.nodes.filter((n) => n.kind === "community")).toHaveLength(6);
  });

  it("RKV TC-227-12 members keep their own links; member → collapsed community edges are weighted", () => {
    const internal = keptLinks(doc).filter(
      (l) => comm.get(l.source) === target && comm.get(l.target) === target,
    );
    const raw = expanded.edges.filter((e) => e.weight === 1 && e.relation !== null);
    expect(raw).toHaveLength(internal.length);

    const cross = new Map<string, number>();
    for (const l of keptLinks(doc)) {
      const [a, b] = [l.source, l.target];
      const inA = comm.get(a) === target;
      const inB = comm.get(b) === target;
      if (inA === inB) continue;
      const member = inA ? a : b;
      const other = communityKey(comm.get(inA ? b : a)!);
      const key = [member, other].sort().join("|");
      cross.set(key, (cross.get(key) ?? 0) + 1);
    }
    const aggregated = expanded.edges.filter((e) => e.relation === null);
    const superKeys = new Set(
      expanded.nodes.filter((n) => n.kind === "community").map((n) => n.key),
    );
    const memberEdges = aggregated.filter(
      (e) => !(superKeys.has(e.source) && superKeys.has(e.target)),
    );
    expect(new Map(memberEdges.map((e) => [[e.source, e.target].sort().join("|"), e.weight]))).toEqual(
      cross,
    );
  });

  it("RKV TC-227-12 collapsing again returns the exact prior view", () => {
    expect(JSON.stringify(collapsed(model, []))).toBe(JSON.stringify(before));
  });

  it("RKV TC-227-12 the full view lists every node and every kept link", () => {
    const full = buildView(model, { collapsed: false, expanded: new Set() });
    expect(full.nodes).toHaveLength(model.graph.order);
    expect(full.edges).toHaveLength(model.graph.size);
    expect(full.nodes.every((n) => n.kind === "node" && n.size === 1)).toBe(true);
  });
});
