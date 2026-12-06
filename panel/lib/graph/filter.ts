/**
 * Graph filters and the focus neighbourhood (S-228 / issue 522; story AC2,
 * AC3, AC4; FR-18; spec §8.5 "Filters", "Focus"; D-46; DF-28 pinned here).
 *
 *   - Options are the distinct `file_type` and `relation` values present in
 *     the model, sorted by code unit. The default selects every value and
 *     shows only `EXTRACTED` links: INFERRED, AMBIGUOUS and any unknown
 *     confidence stay hidden until the toggle is on (`showUncertain`).
 *   - A node is visible when its `file_type` is selected. A link is visible
 *     when both endpoints are visible, its relation is selected, and its
 *     confidence is `EXTRACTED` or the toggle is on.
 *   - The neighbourhood is computed over visible links only. The graph is
 *     undirected, but every edge keeps its link's own `source` and `target`
 *     (D-46): outgoing = links whose `source` is the node ("what it
 *     imports"), incoming = links whose `target` is the node ("what calls
 *     it"). A self-loop is listed in both. Lists follow document order.
 */

import type { GraphModel } from "./model";

export interface FilterOptions {
  fileTypes: string[];
  relations: string[];
}

export interface FilterState {
  fileTypes: ReadonlySet<string>;
  relations: ReadonlySet<string>;
  /** Show links whose confidence is not `EXTRACTED`. Off by default. */
  showUncertain: boolean;
}

export interface Visibility {
  node(id: string): boolean;
  edge(key: string): boolean;
}

export interface Relation {
  edge: string;
  neighbour: string;
  relation: string;
  confidence: string;
}

export interface Neighbourhood {
  node: string;
  /** The node and every node one visible link away. */
  nodes: ReadonlySet<string>;
  incoming: Relation[];
  outgoing: Relation[];
}

function byCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

export function filterOptions(model: GraphModel): FilterOptions {
  const fileTypes = new Set<string>();
  const relations = new Set<string>();
  model.graph.forEachNode((_id, a) => fileTypes.add(a.file_type));
  model.graph.forEachEdge((_key, a) => relations.add(a.relation));
  return {
    fileTypes: [...fileTypes].sort(byCodeUnit),
    relations: [...relations].sort(byCodeUnit),
  };
}

export function defaultFilter(options: FilterOptions): FilterState {
  return {
    fileTypes: new Set(options.fileTypes),
    relations: new Set(options.relations),
    showUncertain: false,
  };
}

/** Whether a link with this confidence is shown (FR-18). */
export function isConfidenceShown(confidence: string, showUncertain: boolean): boolean {
  return confidence === "EXTRACTED" || showUncertain;
}

export function visibility(model: GraphModel, filter: FilterState): Visibility {
  const { graph } = model;
  const node = (id: string) =>
    graph.hasNode(id) && filter.fileTypes.has(graph.getNodeAttribute(id, "file_type"));
  return {
    node,
    edge(key: string) {
      if (!graph.hasEdge(key)) return false;
      const a = graph.getEdgeAttributes(key);
      return (
        filter.relations.has(a.relation) &&
        isConfidenceShown(a.confidence, filter.showUncertain) &&
        node(a.source) &&
        node(a.target)
      );
    },
  };
}

/** Document position of an edge key (`l{index}`, see model.ts). */
function edgeOrder(key: string): number {
  const n = Number(key.slice(1));
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

/** The node's visible relations; `null` when it is absent or hidden. */
export function neighbourhood(
  model: GraphModel,
  visible: Visibility,
  id: string,
): Neighbourhood | null {
  const { graph } = model;
  if (!visible.node(id)) return null;
  const keys: string[] = [];
  graph.forEachEdge(id, (key) => {
    if (visible.edge(key)) keys.push(key);
  });
  keys.sort((a, b) => edgeOrder(a) - edgeOrder(b) || byCodeUnit(a, b));

  const nodes = new Set([id]);
  const incoming: Relation[] = [];
  const outgoing: Relation[] = [];
  for (const key of new Set(keys)) {
    const a = graph.getEdgeAttributes(key);
    if (a.source === id) {
      outgoing.push({
        edge: key,
        neighbour: a.target,
        relation: a.relation,
        confidence: a.confidence,
      });
      nodes.add(a.target);
    }
    if (a.target === id) {
      incoming.push({
        edge: key,
        neighbour: a.source,
        relation: a.relation,
        confidence: a.confidence,
      });
      nodes.add(a.source);
    }
  }
  return { node: id, nodes, incoming, outgoing };
}
