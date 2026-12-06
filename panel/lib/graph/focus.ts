/**
 * The focus highlight (S-228 / issue 522; story AC3; spec §8.5 "Focus";
 * DESIGN §2.10 `--graph-focus`, `--graph-dim`).
 *
 * Pure, so the canvas reducers stay thin glue:
 *
 *   - `highlightFor` maps the focused node and its neighbours to view keys: a
 *     neighbour inside a collapsed community lights its super-node. A view
 *     edge is lit when one end is the focused node's view key and the other
 *     end is lit.
 *   - `focusNodeStyle` / `focusEdgeStyle` are what sigma's `nodeReducer` and
 *     `edgeReducer` add to a node's or edge's display data. With no focus
 *     they add nothing. Lit nodes and edges take `--graph-focus` and draw on
 *     top, lit nodes always show their label, and only the focused node is
 *     `highlighted`. Everything else takes `--graph-dim`, and dimmed nodes
 *     hide their label.
 */

import type { GraphView } from "./community";
import type { Neighbourhood } from "./filter";

export interface Highlight {
  /** The focused node's view key. */
  focus: string;
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

export interface FocusColors {
  focus: string;
  dim: string;
}

export interface FocusNodeStyle {
  color?: string;
  highlighted?: boolean;
  labelVisibility?: "visible" | "hidden";
  zIndex?: number;
}

export interface FocusEdgeStyle {
  color?: string;
  zIndex?: number;
}

export function highlightFor(
  view: GraphView,
  keyOf: (id: string) => string,
  hood: Neighbourhood,
): Highlight {
  const focus = keyOf(hood.node);
  const nodes = new Set<string>();
  for (const id of hood.nodes) nodes.add(keyOf(id));
  const edges = new Set<string>();
  for (const e of view.edges) {
    if (
      (e.source === focus && nodes.has(e.target)) ||
      (e.target === focus && nodes.has(e.source))
    ) {
      edges.add(e.key);
    }
  }
  return { focus, nodes, edges };
}

export function focusNodeStyle(
  key: string,
  highlight: Highlight | null,
  colors: FocusColors,
): FocusNodeStyle {
  if (highlight === null) return {};
  if (key === highlight.focus) {
    return { color: colors.focus, highlighted: true, labelVisibility: "visible", zIndex: 2 };
  }
  if (highlight.nodes.has(key)) {
    return { color: colors.focus, highlighted: false, labelVisibility: "visible", zIndex: 1 };
  }
  return { color: colors.dim, highlighted: false, labelVisibility: "hidden", zIndex: 0 };
}

export function focusEdgeStyle(
  key: string,
  highlight: Highlight | null,
  colors: FocusColors,
): FocusEdgeStyle {
  if (highlight === null) return {};
  return highlight.edges.has(key)
    ? { color: colors.focus, zIndex: 1 }
    : { color: colors.dim, zIndex: 0 };
}
