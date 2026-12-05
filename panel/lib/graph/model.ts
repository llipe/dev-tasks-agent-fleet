/**
 * The dependency-graph viewer model (S-227 / issue 521; spec §5.1, §8.5;
 * D-26, D-46).
 *
 * Built in the browser from the graph route's `graph` (a `graph.json` v1
 * document the route has already validated). Client-only: this module is
 * reached only through the Graph tab's dynamic import, so graphology never
 * lands in another page's bundle (D-26).
 *
 *   - The graph is a graphology `MultiUndirectedGraph` (D-46): graphify can
 *     repeat a pair with another relation, in reverse order, or as a
 *     self-loop, and a simple graph throws on the second edge. Every link is
 *     kept with its original `source` and `target` as edge attributes, so a
 *     later side panel can still tell incoming from outgoing.
 *   - Links with a missing endpoint are dropped and counted (`droppedLinks`,
 *     shown in the footer).
 *   - A duplicate node id keeps the first node and is counted once
 *     (`duplicateNodes`; pinned for DF-27).
 *   - Edge keys are `l{index}` from the link's position in the document, so
 *     the same document always builds the same model.
 *   - Only the §5.1 fields are read; everything else is ignored. The document
 *     is never mutated.
 */

import { MultiUndirectedGraph } from "graphology";

export interface GraphDocumentNode {
  id: string;
  label: string;
  file_type: string;
  community: number;
  source_file: string;
  source_location?: string | null;
}

export interface GraphDocumentLink {
  source: string;
  target: string;
  relation: string;
  confidence: string;
}

/** The part of a `graph.json` v1 document the viewer reads (spec §5.1). */
export interface GraphDocument {
  graph?: { schema_version?: number; graphify_version?: string };
  nodes: GraphDocumentNode[];
  links: GraphDocumentLink[];
}

export interface ModelNodeAttributes {
  label: string;
  file_type: string;
  community: number;
  source_file: string;
  /** `null` when the document has `null`, or no `source_location` at all. */
  source_location: string | null;
}

export interface ModelEdgeAttributes {
  /** The link's own `source` (D-46: kept although the graph is undirected). */
  source: string;
  /** The link's own `target`. */
  target: string;
  relation: string;
  confidence: string;
}

export type ModelGraph = MultiUndirectedGraph<ModelNodeAttributes, ModelEdgeAttributes>;

export interface GraphModel {
  graph: ModelGraph;
  /** Links dropped because an endpoint is not a node. */
  droppedLinks: number;
  /** Nodes skipped because an earlier node had the same id. */
  duplicateNodes: number;
}

export function buildGraphModel(doc: GraphDocument): GraphModel {
  const graph: ModelGraph = new MultiUndirectedGraph<ModelNodeAttributes, ModelEdgeAttributes>({
    allowSelfLoops: true,
  });
  let duplicateNodes = 0;
  for (const node of doc.nodes) {
    if (graph.hasNode(node.id)) {
      duplicateNodes++;
      continue;
    }
    graph.addNode(node.id, {
      label: node.label,
      file_type: node.file_type,
      community: node.community,
      source_file: node.source_file,
      source_location: node.source_location ?? null,
    });
  }

  let droppedLinks = 0;
  doc.links.forEach((link, index) => {
    if (!graph.hasNode(link.source) || !graph.hasNode(link.target)) {
      droppedLinks++;
      return;
    }
    graph.addEdgeWithKey(`l${index}`, link.source, link.target, {
      source: link.source,
      target: link.target,
      relation: link.relation,
      confidence: link.confidence,
    });
  });

  return { graph, droppedLinks, duplicateNodes };
}
