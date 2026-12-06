import { describe, expect, it } from "vitest";

import { buildView, communityKey, viewKeyOf, type ViewMode } from "@/lib/graph/community";
import { defaultFilter, filterOptions, neighbourhood, visibility } from "@/lib/graph/filter";
import { focusEdgeStyle, focusNodeStyle, highlightFor } from "@/lib/graph/focus";
import { buildGraphModel, type GraphDocument } from "@/lib/graph/model";

/**
 * S-228 (#522) — the focus highlight the canvas reducers apply (L1; story
 * AC3; spec §8.5 "Focus"; DESIGN §2.10 `--graph-focus`, `--graph-dim`).
 *
 * Pinned rules:
 *   - the highlighted view nodes are the view keys of the focused node and its
 *     neighbours: a neighbour inside a collapsed community lights its
 *     super-node;
 *   - a view edge is highlighted when one end is the focused node's view key
 *     and the other end is highlighted; every other edge is dimmed;
 *   - highlighted nodes and edges take `--graph-focus`; highlighted nodes show
 *     their label and draw above the rest; the focused node is `highlighted`;
 *     everything else takes `--graph-dim` and dimmed nodes lose their label;
 *   - with no focus, the reducers change nothing.
 *
 * RKV TC-228-11 (pure part), TC-228-06 (super-node neighbour).
 */

const COLORS = { focus: "#f5f4ff", dim: "#e9e9ed1f" };

function doc(): GraphDocument {
  return {
    nodes: [
      { id: "a", label: "A", file_type: "code", community: 0, source_file: "a.ts" },
      { id: "b", label: "B", file_type: "code", community: 0, source_file: "b.ts" },
      { id: "c", label: "C", file_type: "code", community: 1, source_file: "c.ts" },
      { id: "d", label: "D", file_type: "code", community: 1, source_file: "d.ts" },
      { id: "e", label: "E", file_type: "code", community: 2, source_file: "e.ts" },
    ],
    links: [
      { source: "a", target: "b", relation: "imports", confidence: "EXTRACTED" }, // l0
      { source: "c", target: "a", relation: "calls", confidence: "EXTRACTED" }, // l1
      { source: "b", target: "d", relation: "uses", confidence: "EXTRACTED" }, // l2
      { source: "d", target: "e", relation: "uses", confidence: "EXTRACTED" }, // l3
    ],
  };
}

function setup(mode: ViewMode, focus: string) {
  const model = buildGraphModel(doc());
  const v = visibility(model, defaultFilter(filterOptions(model)));
  const view = buildView(model, mode, v);
  const hood = neighbourhood(model, v, focus)!;
  return { view, highlight: highlightFor(view, (id) => viewKeyOf(model, mode, id), hood) };
}

describe("RKV TC-228-11 highlight sets", () => {
  it("RKV TC-228-11 full view: a, b, c lit; edges a–b and c–a lit, b–d and d–e dimmed", () => {
    const { highlight } = setup({ collapsed: false, expanded: new Set() }, "a");
    expect(highlight.focus).toBe("a");
    expect([...highlight.nodes].sort()).toEqual(["a", "b", "c"]);
    expect([...highlight.edges].sort()).toEqual(["l0", "l1"]);
  });

  it("RKV TC-228-06 a neighbour in a collapsed community lights its super-node", () => {
    const mode = { collapsed: true, expanded: new Set([0]) };
    const { view, highlight } = setup(mode, "a");
    expect([...highlight.nodes].sort()).toEqual(["a", "b", communityKey(1)]);
    const agg = view.edges.find(
      (e) => e.source === communityKey(1) || e.target === communityKey(1),
    );
    const toA = view.edges.filter(
      (e) => [e.source, e.target].includes("a") && [e.source, e.target].includes(communityKey(1)),
    );
    expect(toA).toHaveLength(1);
    expect(highlight.edges.has(toA[0]!.key)).toBe(true);
    // b → community 1 (through d) is not incident to the focus.
    const fromB = view.edges.find(
      (e) => [e.source, e.target].includes("b") && [e.source, e.target].includes(communityKey(1)),
    )!;
    expect(agg).toBeDefined();
    expect(highlight.edges.has(fromB.key)).toBe(false);
  });
});

describe("RKV TC-228-11 reducer styles", () => {
  const { highlight } = setup({ collapsed: false, expanded: new Set() }, "a");

  it("RKV TC-228-11 no focus → no change", () => {
    expect(focusNodeStyle("a", null, COLORS)).toEqual({});
    expect(focusEdgeStyle("l0", null, COLORS)).toEqual({});
  });

  it("RKV TC-228-11 the focused node: --graph-focus, highlighted, label forced, on top", () => {
    expect(focusNodeStyle("a", highlight, COLORS)).toEqual({
      color: COLORS.focus,
      highlighted: true,
      labelVisibility: "visible",
      zIndex: 2,
    });
  });

  it("RKV TC-228-11 a neighbour: --graph-focus, label forced, not `highlighted`", () => {
    expect(focusNodeStyle("b", highlight, COLORS)).toEqual({
      color: COLORS.focus,
      highlighted: false,
      labelVisibility: "visible",
      zIndex: 1,
    });
  });

  it("RKV TC-228-11 any other node: --graph-dim, no label, at the back", () => {
    expect(focusNodeStyle("e", highlight, COLORS)).toEqual({
      color: COLORS.dim,
      highlighted: false,
      labelVisibility: "hidden",
      zIndex: 0,
    });
  });

  it("RKV TC-228-11 edges: lit ones --graph-focus on top, the rest --graph-dim", () => {
    expect(focusEdgeStyle("l0", highlight, COLORS)).toEqual({ color: COLORS.focus, zIndex: 1 });
    expect(focusEdgeStyle("l3", highlight, COLORS)).toEqual({ color: COLORS.dim, zIndex: 0 });
  });
});
