"use client";

import { MultiUndirectedGraph } from "graphology";
import Sigma, { DEFAULT_STYLES } from "sigma";
import { useEffect, useRef } from "react";

import type { GraphView } from "@/lib/graph/community";
import { edgeStyle, nodeColorToken, resolveGraphColors, type GraphColors } from "@/lib/graph/color";
import {
  focusEdgeStyle,
  focusNodeStyle,
  type FocusColors,
  type Highlight,
} from "@/lib/graph/focus";
import type { Point } from "@/lib/graph/layout";

import styles from "./GraphViewer.module.css";

/**
 * The WebGL canvas (S-227 / issue 521; D-26, FR-21). Client-only, reached
 * through the Graph tab's dynamic import.
 *
 * Builds a graphology graph from the view and hands it to sigma: node colour
 * from the `file_type` token (a super-node takes its members' most common
 * type), node size from the member count, edge colour and width from the
 * `confidence` style (DF-33: sigma draws solid lines only, so width and the
 * token tell the classes apart); an aggregated edge uses the EXTRACTED colour
 * and grows with its weight. Self-loops are not drawn. A new view rebuilds
 * the sigma instance; new positions move the nodes in place. The instance is
 * killed on unmount, so a hidden tab holds no WebGL context.
 *
 * Focus (S-228 / issue 522): sigma 4's top-level `nodeReducer` and
 * `edgeReducer` read the current `highlight` from a ref and apply
 * `lib/graph/focus.ts` (`--graph-focus` for the node and its 1-hop
 * neighbourhood, `--graph-dim` for the rest). A new highlight only calls
 * `refresh()`, which re-runs the reducers; the instance is not rebuilt.
 *
 * Labels go to sigma as data and are painted on the canvas, never parsed as
 * markup.
 */

export interface GraphCanvasProps {
  view: GraphView;
  positions: ReadonlyMap<string, Point>;
  onNodeClick: (key: string) => void;
  /** The focused node's highlight; `null` when nothing is focused. */
  highlight?: Highlight | null;
}

/** Reads the graph tokens from the document (computed, else the inline value). */
function readTokens(): { colors: GraphColors; labelFont: string; surface: string } {
  const root = document.documentElement;
  const computed = getComputedStyle(root);
  const read = (name: string) =>
    computed.getPropertyValue(name).trim() || root.style.getPropertyValue(name).trim();
  return {
    colors: resolveGraphColors(read),
    labelFont: read("--font-body"),
    surface: read("--color-surface"),
  };
}

const NODE_SIZE = 3;

function nodeSize(kind: "node" | "community", members: number): number {
  return kind === "node" ? NODE_SIZE : NODE_SIZE + 2 * Math.sqrt(members);
}

function buildCanvasGraph(
  view: GraphView,
  positions: ReadonlyMap<string, Point>,
  colors: GraphColors,
): MultiUndirectedGraph {
  const graph = new MultiUndirectedGraph({ allowSelfLoops: false });
  for (const node of view.nodes) {
    const p = positions.get(node.key) ?? { x: 0, y: 0 };
    graph.addNode(node.key, {
      x: p.x,
      y: p.y,
      size: nodeSize(node.kind, node.size),
      label: node.kind === "community" ? `${node.label} (${node.size})` : node.label,
      color: colors[nodeColorToken(node.fileType)],
      kind: node.kind,
    });
  }
  for (const edge of view.edges) {
    if (edge.source === edge.target) continue;
    const aggregated = edge.relation === null;
    const style = aggregated ? edgeStyle("EXTRACTED") : edgeStyle(edge.confidence);
    graph.addEdgeWithKey(edge.key, edge.source, edge.target, {
      size: aggregated ? style.width + Math.log2(edge.weight) : style.width,
      color: colors[style.token],
      confidence: edge.confidence,
      relation: edge.relation,
      weight: edge.weight,
    });
  }
  return graph;
}

export function GraphCanvas({
  view,
  positions,
  onNodeClick,
  highlight = null,
}: Readonly<GraphCanvasProps>) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<{ sigma: Sigma; graph: MultiUndirectedGraph } | null>(null);
  const latestPositions = useRef(positions);
  const latestClick = useRef(onNodeClick);
  const latestHighlight = useRef(highlight);

  // Declared first, so it runs before the effects below read the refs.
  useEffect(() => {
    latestPositions.current = positions;
    latestClick.current = onNodeClick;
    latestHighlight.current = highlight;
  });

  useEffect(() => {
    const el = container.current;
    if (el === null) return;
    // Tokens are read when the canvas is built, once the viewer is in the document.
    const { colors, labelFont, surface } = readTokens();
    const graph = buildCanvasGraph(view, latestPositions.current, colors);
    const focusColors: FocusColors = {
      focus: colors["--graph-focus"],
      dim: colors["--graph-dim"],
    };
    // sigma 4 replaces a whole `styles.nodes` block, so its defaults are spread
    // first; only the label colour and font and the hover backdrop change.
    const sigma = new Sigma(graph, el, {
      settings: {
        allowInvalidContainer: true,
        renderEdgeLabels: false,
        labelRenderedSizeThreshold: 6,
      },
      styles: {
        nodes: {
          ...DEFAULT_STYLES.nodes,
          labelColor: colors["--color-text"],
          ...(labelFont !== "" ? { labelFont } : {}),
          ...(surface !== "" ? { backdropColor: surface } : {}),
        },
        edges: DEFAULT_STYLES.edges,
      },
      nodeReducer: (key, data) => ({
        ...data,
        ...focusNodeStyle(key, latestHighlight.current, focusColors),
      }),
      edgeReducer: (key, data) => ({
        ...data,
        ...focusEdgeStyle(key, latestHighlight.current, focusColors),
      }),
    });
    sigma.on("clickNode", ({ node }) => latestClick.current(node));
    instance.current = { sigma, graph };
    return () => {
      instance.current = null;
      sigma.kill();
    };
  }, [view]);

  useEffect(() => {
    instance.current?.sigma.refresh();
  }, [highlight]);

  useEffect(() => {
    const current = instance.current;
    if (current === null) return;
    current.graph.forEachNode((key) => {
      const p = positions.get(key);
      if (p !== undefined) current.graph.mergeNodeAttributes(key, { x: p.x, y: p.y });
    });
    current.sigma.refresh();
  }, [positions]);

  return <div ref={container} className={styles.canvas} data-testid="graph-canvas" />;
}
