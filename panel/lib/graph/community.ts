/**
 * The community view (S-227 / issue 521; spec §8.5, §10; FR-19; D-20, D-46).
 *
 * Above 1,500 nodes the viewer opens collapsed: one super-node per graphify
 * `community`, sized by member count and labelled by its highest-degree
 * member, with aggregated weighted edges. At 1,500 or fewer it opens on the
 * full graph. Expanding a community (click or Enter) replaces its super-node
 * with its members.
 *
 * A view is a pure function of `(model, mode)`, so collapsing a community
 * again gives back exactly the view before it was expanded.
 *
 * Pinned here (DF-29):
 *   - "Highest degree" is graphology's `degree` over the full model (a
 *     self-loop counts twice); ties go to the smallest node id (code-unit
 *     order).
 *   - One aggregated edge per pair of view nodes that has links between them,
 *     weight = the number of those links, each link counted once (D-46).
 *   - Links inside one collapsed community give no super-node self-loop.
 *   - Inside an expanded community every link is its own edge (weight 1, its
 *     relation and confidence kept); a link from a member to a collapsed
 *     community is aggregated into a member → super-node edge by the same
 *     rule.
 *   - The order of nodes and edges follows the document: a super-node sits
 *     where its first member was, an aggregated edge where its first link
 *     was. So the same model and mode always give the same view.
 *
 * Filters (S-228 / issue 522; DF-29 pinned): with a `Visibility`, hidden
 * nodes and links leave the view and aggregated weights count visible links
 * only, so a pair with no visible link has no edge. A community with no
 * visible member is not drawn. A super-node keeps the label and size of the
 * full model, so a community keeps its name while the filters change.
 *
 * Super-node keys are `community:{n}`. graphify node ids are identifier
 * slugs, so they do not collide with that form.
 */

import type { Visibility } from "./filter";
import type { GraphModel } from "./model";

/** Above this many nodes the viewer opens on the community view (FR-19, D-20). */
export const COMMUNITY_VIEW_THRESHOLD = 1_500;

export interface ViewNode {
  key: string;
  kind: "node" | "community";
  label: string;
  /** 1 for a node; the member count for a community. */
  size: number;
  community: number;
  /** The node's `file_type`; for a community, its members' most common one. */
  fileType: string;
}

export interface ViewEdge {
  key: string;
  source: string;
  target: string;
  /** 1 for a link; the number of links for an aggregated edge. */
  weight: number;
  /** The link's relation; `null` for an aggregated edge. */
  relation: string | null;
  /** The link's confidence; `null` for an aggregated edge. */
  confidence: string | null;
}

export interface GraphView {
  nodes: ViewNode[];
  edges: ViewEdge[];
}

export interface ViewMode {
  /** `false`: every node and link. `true`: communities collapsed unless expanded. */
  collapsed: boolean;
  /** Communities shown as their members while collapsed. */
  expanded: ReadonlySet<number>;
}

export function communityKey(community: number): string {
  return `community:${community}`;
}

/** Whether the viewer opens on the community view (more than 1,500 nodes). */
export function defaultsToCommunityView(
  model: GraphModel,
  threshold: number = COMMUNITY_VIEW_THRESHOLD,
): boolean {
  return model.graph.order > threshold;
}

export interface CommunitySummary {
  community: number;
  size: number;
  /** The label of the highest-degree member. */
  label: string;
  /** The members' most common `file_type` (ties: the first met), for the colour. */
  fileType: string;
}

/** Every community in document order, with its size and label. */
export function summarizeCommunities(model: GraphModel): CommunitySummary[] {
  const { graph } = model;
  const best = new Map<
    number,
    { id: string; degree: number; size: number; label: string; types: Map<string, number> }
  >();
  graph.forEachNode((id, attrs) => {
    const degree = graph.degree(id);
    const current = best.get(attrs.community);
    if (current === undefined) {
      const types = new Map([[attrs.file_type, 1]]);
      best.set(attrs.community, { id, degree, size: 1, label: attrs.label, types });
      return;
    }
    current.size++;
    current.types.set(attrs.file_type, (current.types.get(attrs.file_type) ?? 0) + 1);
    if (degree > current.degree || (degree === current.degree && id < current.id)) {
      current.id = id;
      current.degree = degree;
      current.label = attrs.label;
    }
  });
  return [...best].map(([community, b]) => {
    let fileType = "";
    let most = 0;
    for (const [type, count] of b.types) {
      if (count > most) {
        fileType = type;
        most = count;
      }
    }
    return { community, size: b.size, label: b.label, fileType };
  });
}

/** The view key a model node is drawn under: itself, or its collapsed community. */
export function viewKeyOf(model: GraphModel, mode: ViewMode, id: string): string {
  if (!mode.collapsed) return id;
  const community = model.graph.getNodeAttribute(id, "community");
  return mode.expanded.has(community) ? id : communityKey(community);
}

const EVERYTHING: Visibility = { node: () => true, edge: () => true };

export function buildView(
  model: GraphModel,
  mode: ViewMode,
  visible: Visibility = EVERYTHING,
): GraphView {
  const { graph } = model;
  const nodes: ViewNode[] = [];
  const edges: ViewEdge[] = [];

  if (!mode.collapsed) {
    graph.forEachNode((id, a) => {
      if (!visible.node(id)) return;
      nodes.push({
        key: id,
        kind: "node",
        label: a.label,
        size: 1,
        community: a.community,
        fileType: a.file_type,
      });
    });
    graph.forEachEdge((key, a, source, target) => {
      if (!visible.edge(key)) return;
      edges.push({
        key,
        source,
        target,
        weight: 1,
        relation: a.relation,
        confidence: a.confidence,
      });
    });
    return { nodes, edges };
  }

  const summaries = new Map(summarizeCommunities(model).map((s) => [s.community, s]));
  const viewKey = (id: string): string => {
    const community = graph.getNodeAttribute(id, "community");
    return mode.expanded.has(community) ? id : communityKey(community);
  };

  const placed = new Set<number>();
  graph.forEachNode((id, a) => {
    if (!visible.node(id)) return;
    if (mode.expanded.has(a.community)) {
      nodes.push({
        key: id,
        kind: "node",
        label: a.label,
        size: 1,
        community: a.community,
        fileType: a.file_type,
      });
      return;
    }
    if (placed.has(a.community)) return;
    placed.add(a.community);
    const summary = summaries.get(a.community)!;
    nodes.push({
      key: communityKey(a.community),
      kind: "community",
      label: summary.label,
      size: summary.size,
      community: a.community,
      fileType: summary.fileType,
    });
  });

  const aggregated = new Map<string, ViewEdge>();
  graph.forEachEdge((key, a, source, target) => {
    if (!visible.edge(key)) return;
    const from = viewKey(source);
    const to = viewKey(target);
    if (from === source && to === target) {
      edges.push({
        key,
        source,
        target,
        weight: 1,
        relation: a.relation,
        confidence: a.confidence,
      });
      return;
    }
    if (from === to) return;
    const [lo, hi] = from < to ? [from, to] : [to, from];
    const pair = `${lo}\u0000${hi}`;
    const existing = aggregated.get(pair);
    if (existing !== undefined) {
      existing.weight++;
      return;
    }
    const edge: ViewEdge = {
      key: `agg:${lo}|${hi}`,
      source: lo,
      target: hi,
      weight: 1,
      relation: null,
      confidence: null,
    };
    aggregated.set(pair, edge);
    edges.push(edge);
  });

  return { nodes, edges };
}
