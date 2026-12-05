import { describe, expect, it } from "vitest";

import { buildView, communityKey, viewKeyOf } from "@/lib/graph/community";
import {
  defaultFilter,
  filterOptions,
  isConfidenceShown,
  neighbourhood,
  visibility,
  type FilterState,
} from "@/lib/graph/filter";
import { buildGraphModel, type GraphDocument } from "@/lib/graph/model";

/**
 * S-228 (#522) — the filter predicate, the focus neighbourhood and the
 * filtered community view (L1; story AC2, AC3, AC4; FR-18; D-46; DF-28,
 * DF-29 pinned here).
 *
 * Pinned rules:
 *   - options are the distinct `file_type` and `relation` values present,
 *     sorted by code unit; the default selects all of them and hides every
 *     link whose confidence is not `EXTRACTED` (INFERRED, AMBIGUOUS and any
 *     unknown value) until the toggle is on;
 *   - a node is visible when its `file_type` is selected; a link when both
 *     endpoints are visible, its relation is selected and its confidence is
 *     `EXTRACTED` or the toggle is on;
 *   - the neighbourhood is computed over visible links only; outgoing = links
 *     whose own `source` is the node, incoming = links whose own `target` is
 *     the node (D-46 keeps both on the edge); a self-loop is listed in both;
 *     lists follow document order;
 *   - in the community view, aggregated weights count visible links only; a
 *     community with no visible member is not drawn; labels and sizes come
 *     from the full model, so a community keeps its name while filtering.
 *
 * RKV TC-228-07, -08, -09, -12 (neighbourhood), -13 (isolated), -14 (direction).
 */

function doc(): GraphDocument {
  return {
    nodes: [
      { id: "a", label: "A", file_type: "code", community: 0, source_file: "a.ts" },
      { id: "b", label: "B", file_type: "code", community: 0, source_file: "b.ts" },
      { id: "c", label: "C", file_type: "concept", community: 1, source_file: "" },
      { id: "d", label: "D", file_type: "rationale", community: 1, source_file: "d.md" },
      { id: "e", label: "E", file_type: "code", community: 2, source_file: "e.ts" },
    ],
    links: [
      { source: "a", target: "b", relation: "imports", confidence: "EXTRACTED" }, // l0
      { source: "c", target: "a", relation: "calls", confidence: "EXTRACTED" }, // l1
      { source: "a", target: "d", relation: "calls", confidence: "INFERRED" }, // l2
      { source: "d", target: "a", relation: "uses", confidence: "AMBIGUOUS" }, // l3
      { source: "b", target: "d", relation: "uses", confidence: "EXTRACTED" }, // l4
      { source: "a", target: "a", relation: "calls", confidence: "EXTRACTED" }, // l5
      { source: "b", target: "c", relation: "imports", confidence: "WEIRD" }, // l6
    ],
  };
}

const model = () => buildGraphModel(doc());
const edgesShown = (m: ReturnType<typeof model>, f: FilterState) => {
  const v = visibility(m, f);
  return m.graph.edges().filter((k) => v.edge(k));
};
const nodesShown = (m: ReturnType<typeof model>, f: FilterState) => {
  const v = visibility(m, f);
  return m.graph.nodes().filter((k) => v.node(k));
};

describe("RKV TC-228-07 default filter state and the INFERRED/AMBIGUOUS toggle", () => {
  it("RKV TC-228-07 options are the distinct values present, sorted", () => {
    expect(filterOptions(model())).toEqual({
      fileTypes: ["code", "concept", "rationale"],
      relations: ["calls", "imports", "uses"],
    });
  });

  it("RKV TC-228-07 default: every value selected, only EXTRACTED links shown", () => {
    const m = model();
    const f = defaultFilter(filterOptions(m));
    expect([...f.fileTypes]).toEqual(["code", "concept", "rationale"]);
    expect([...f.relations]).toEqual(["calls", "imports", "uses"]);
    expect(f.showUncertain).toBe(false);
    expect(edgesShown(m, f)).toEqual(["l0", "l1", "l4", "l5"]);
    expect(nodesShown(m, f)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("RKV TC-228-07 toggle on → INFERRED, AMBIGUOUS and unknown shown; off → hidden again", () => {
    const m = model();
    const f = defaultFilter(filterOptions(m));
    expect(edgesShown(m, { ...f, showUncertain: true })).toEqual([
      "l0",
      "l1",
      "l2",
      "l3",
      "l4",
      "l5",
      "l6",
    ]);
    expect(edgesShown(m, { ...f, showUncertain: false })).toEqual(["l0", "l1", "l4", "l5"]);
  });

  it.each([
    ["EXTRACTED", false, true],
    ["INFERRED", false, false],
    ["AMBIGUOUS", false, false],
    ["extracted", false, false],
    ["", false, false],
    ["INFERRED", true, true],
    ["anything", true, true],
  ])("RKV TC-228-07 confidence %j with toggle %s → shown %s", (c, toggle, shown) => {
    expect(isConfidenceShown(c, toggle)).toBe(shown);
  });
});

describe("RKV TC-228-08 file_type and relation deselection", () => {
  it("RKV TC-228-08 deselecting concept hides C and every link touching it", () => {
    const m = model();
    const base = { ...defaultFilter(filterOptions(m)), showUncertain: true };
    const f = { ...base, fileTypes: new Set(["code", "rationale"]) };
    expect(nodesShown(m, f)).toEqual(["a", "b", "d", "e"]);
    expect(edgesShown(m, f)).toEqual(["l0", "l2", "l3", "l4", "l5"]);
  });

  it("RKV TC-228-08 then deselecting calls hides calls links; their endpoints stay", () => {
    const m = model();
    const base = { ...defaultFilter(filterOptions(m)), showUncertain: true };
    const f = {
      ...base,
      fileTypes: new Set(["code", "rationale"]),
      relations: new Set(["imports", "uses"]),
    };
    expect(edgesShown(m, f)).toEqual(["l0", "l3", "l4"]);
    expect(nodesShown(m, f)).toEqual(["a", "b", "d", "e"]);
  });
});

describe("RKV TC-228-09 community view follows the filters", () => {
  it("RKV TC-228-09 aggregated weights count visible links only", () => {
    const m = model();
    const mode = { collapsed: true, expanded: new Set<number>() };
    const f = defaultFilter(filterOptions(m));
    const weight = (showUncertain: boolean) => {
      const view = buildView(m, mode, visibility(m, { ...f, showUncertain }));
      const edge = view.edges.find(
        (e) =>
          [e.source, e.target].sort().join() === [communityKey(0), communityKey(1)].sort().join(),
      );
      return edge?.weight ?? 0;
    };
    // c→a (EXTRACTED), b→d (EXTRACTED); a→d INFERRED, d→a AMBIGUOUS, b→c unknown.
    expect(weight(false)).toBe(2);
    expect(weight(true)).toBe(5);
  });

  it("RKV TC-228-09 a pair with no visible link has no aggregated edge", () => {
    const m = model();
    const mode = { collapsed: true, expanded: new Set<number>() };
    const f = { ...defaultFilter(filterOptions(m)), relations: new Set(["imports"]) };
    const view = buildView(m, mode, visibility(m, f));
    expect(view.edges).toEqual([]);
  });

  it("RKV TC-228-09 a community with no visible member is not drawn; labels come from the full model", () => {
    const m = model();
    const mode = { collapsed: true, expanded: new Set<number>() };
    const all = buildView(m, mode);
    const f = { ...defaultFilter(filterOptions(m)), fileTypes: new Set(["concept", "rationale"]) };
    const view = buildView(m, mode, visibility(m, f));
    expect(view.nodes.map((n) => n.key)).toEqual([communityKey(1)]);
    const full = all.nodes.find((n) => n.key === communityKey(1))!;
    expect(view.nodes[0]).toEqual(full);
  });

  it("RKV TC-228-09 without a visibility argument the view is unchanged (S-227 behaviour)", () => {
    const m = model();
    const mode = { collapsed: false, expanded: new Set<number>() };
    const everything = { ...defaultFilter(filterOptions(m)), showUncertain: true };
    expect(buildView(m, mode, visibility(m, everything))).toEqual(buildView(m, mode));
  });

  it("RKV TC-228-09 the full view drops hidden nodes and links", () => {
    const m = model();
    const mode = { collapsed: false, expanded: new Set<number>() };
    const f = { ...defaultFilter(filterOptions(m)), fileTypes: new Set(["code"]) };
    const view = buildView(m, mode, visibility(m, f));
    expect(view.nodes.map((n) => n.key)).toEqual(["a", "b", "e"]);
    expect(view.edges.map((e) => e.key)).toEqual(["l0", "l5"]);
  });

  it("RKV TC-228-06 viewKeyOf maps a node to itself or to its collapsed community", () => {
    const m = model();
    expect(viewKeyOf(m, { collapsed: false, expanded: new Set() }, "c")).toBe("c");
    expect(viewKeyOf(m, { collapsed: true, expanded: new Set() }, "c")).toBe(communityKey(1));
    expect(viewKeyOf(m, { collapsed: true, expanded: new Set([1]) }, "c")).toBe("c");
  });
});

describe("RKV TC-228-14 incoming and outgoing from each link's own source/target (D-46, DF-28)", () => {
  it("RKV TC-228-14 with everything shown, a lists its relations by direction, in document order", () => {
    const m = model();
    const f = { ...defaultFilter(filterOptions(m)), showUncertain: true };
    const hood = neighbourhood(m, visibility(m, f), "a")!;
    expect(hood.outgoing).toEqual([
      { edge: "l0", neighbour: "b", relation: "imports", confidence: "EXTRACTED" },
      { edge: "l2", neighbour: "d", relation: "calls", confidence: "INFERRED" },
      { edge: "l5", neighbour: "a", relation: "calls", confidence: "EXTRACTED" },
    ]);
    expect(hood.incoming).toEqual([
      { edge: "l1", neighbour: "c", relation: "calls", confidence: "EXTRACTED" },
      { edge: "l3", neighbour: "d", relation: "uses", confidence: "AMBIGUOUS" },
      { edge: "l5", neighbour: "a", relation: "calls", confidence: "EXTRACTED" },
    ]);
    expect([...hood.nodes].sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("RKV TC-228-14 a reversed duplicate is one incoming and one outgoing, never merged", () => {
    const m = buildGraphModel({
      nodes: [
        { id: "x", label: "X", file_type: "code", community: 0, source_file: "x.ts" },
        { id: "y", label: "Y", file_type: "code", community: 0, source_file: "y.ts" },
      ],
      links: [
        { source: "x", target: "y", relation: "imports", confidence: "EXTRACTED" },
        { source: "y", target: "x", relation: "imports", confidence: "EXTRACTED" },
        { source: "x", target: "y", relation: "calls", confidence: "EXTRACTED" },
      ],
    });
    const hood = neighbourhood(m, visibility(m, defaultFilter(filterOptions(m))), "x")!;
    expect(hood.outgoing.map((r) => r.edge)).toEqual(["l0", "l2"]);
    expect(hood.incoming.map((r) => r.edge)).toEqual(["l1"]);
  });
});

describe("RKV TC-228-12 the neighbourhood uses visible links only", () => {
  it("RKV TC-228-12 d is a neighbour of a only through INFERRED/AMBIGUOUS links: 2 → 3 → 2", () => {
    const m = model();
    const f = defaultFilter(filterOptions(m));
    const size = (showUncertain: boolean) =>
      neighbourhood(m, visibility(m, { ...f, showUncertain }), "a")!.nodes.size - 1;
    // Without the toggle: b (l0), c (l1) — the self-loop adds no neighbour.
    expect(size(false)).toBe(2);
    expect(size(true)).toBe(3);
    expect(size(false)).toBe(2);
  });

  it("RKV TC-228-12 a hidden node has no neighbourhood; an unknown id neither", () => {
    const m = model();
    const f = { ...defaultFilter(filterOptions(m)), fileTypes: new Set(["concept"]) };
    expect(neighbourhood(m, visibility(m, f), "a")).toBeNull();
    expect(neighbourhood(m, visibility(m, f), "nope")).toBeNull();
  });
});

describe("RKV TC-228-13 an isolated node", () => {
  it("RKV TC-228-13 e has no relations: only itself in the neighbourhood", () => {
    const m = model();
    const hood = neighbourhood(m, visibility(m, defaultFilter(filterOptions(m))), "e")!;
    expect([...hood.nodes]).toEqual(["e"]);
    expect(hood.incoming).toEqual([]);
    expect(hood.outgoing).toEqual([]);
  });
});
