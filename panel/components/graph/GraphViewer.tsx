"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/Button";
import {
  COMMUNITY_VIEW_THRESHOLD,
  buildView,
  communityKey,
  defaultsToCommunityView,
  summarizeCommunities,
  viewKeyOf,
  type GraphView,
} from "@/lib/graph/community";
import { createLayoutWorker } from "@/lib/graph/create-layout-worker";
import {
  defaultFilter,
  filterOptions,
  neighbourhood,
  visibility,
  type FilterState,
  type Relation,
} from "@/lib/graph/filter";
import { highlightFor } from "@/lib/graph/focus";
import {
  readPositionCache,
  seedPositions,
  writePositionCache,
  type LayoutRequest,
  type LayoutResponse,
  type LayoutWorker,
  type Point,
} from "@/lib/graph/layout";
import { buildGraphModel, type GraphModel } from "@/lib/graph/model";
import { createSearchIndex } from "@/lib/graph/search";
import type { GraphSuccess } from "@/lib/knowledge/graph-client";
import { formatUtcInstant } from "@/lib/knowledge/staleness-label";

import { GraphCanvas } from "./GraphCanvas";
import { GraphToolbar } from "./GraphToolbar";
import styles from "./GraphViewer.module.css";
import { NodePanel, type PanelRelation } from "./NodePanel";
import { ReportPanel } from "./ReportPanel";

/**
 * The dependency graph viewer (S-227 / issue 521; spec §5.1, §8.5, §10, §11;
 * FR-9, FR-16, FR-19, FR-21; D-20, D-26, D-46).
 *
 * Client-only and reached only through the Graph tab's `next/dynamic` import,
 * so sigma and graphology load with this tab and nowhere else (D-26). The tab
 * fetches the graph route and passes the 200 body here.
 *
 *   - Header strip: the short SHA linked to the commit, the commit date
 *     (`committedAt`, §7.1 UTC form) and `graphify {graphify_version}` when
 *     the document names one (story AC8; DF-34 settled for the header).
 *   - The model is a `MultiUndirectedGraph` (D-46). Above 1,500 nodes the view
 *     opens collapsed into communities; at or below, on the full graph
 *     (FR-19, D-20). A super-node expands on click (canvas) or Enter (the
 *     community list, the keyboard path); an expanded community collapses
 *     from the list. "Expand all" is disabled above 1,500 nodes; at or below,
 *     "Group by community" switches to the community view and "Expand all"
 *     returns to the full graph.
 *   - Layout: ForceAtlas2 in a web worker (`layout.worker.ts`), stopped on
 *     settle or at 3 s. Positions are cached per `(repoId, sha)` for the
 *     session, so returning to the tab starts no new layout. Nodes that
 *     already have a position stay fixed while new ones (an expanded
 *     community) are laid out. Without a worker, or when it fails, the graph
 *     stays at deterministic seed positions.
 *   - Footer: node and link counts, and the links dropped for a missing
 *     endpoint ("{n} links dropped (missing endpoint)"), shown only when
 *     there are some.
 *   - An empty graph shows "This graph has no nodes." and no canvas.
 *
 * Interactions (S-228 / issue 522; FR-18, FR-20; D-35, D-41, D-46):
 *
 *   - Toolbar: search, `file_type` and `relation` filters, and the
 *     INFERRED/AMBIGUOUS switch (`GraphToolbar`). Filters change what is
 *     drawn; the layout and its cache always use the unfiltered view, so a
 *     filter never restarts the layout.
 *   - Focus: selecting a search result, clicking a node on the canvas, or a
 *     neighbour in the side panel focuses that node. A node inside a
 *     collapsed community expands its community first (DF-29 pinned). The
 *     node and its 1-hop neighbourhood (visible links only) are lit with
 *     `--graph-focus`, the rest dimmed with `--graph-dim`.
 *   - Keys: `/` outside an editable field moves focus to the search box; Esc
 *     clears the focus and moves keyboard focus to the search box.
 *   - A filter change that hides the focused node clears the focus.
 *   - Side column, beside the canvas at the 1,024 px minimum (D-35): the
 *     community list (community view), then `NodePanel` for the focused node
 *     or `ReportPanel` when nothing is focused.
 *
 * Every string from the graph renders as React text (labels on the canvas
 * are painted by sigma), never as markup.
 */

export interface GraphViewerProps {
  repoId: string;
  fullName: string;
  data: GraphSuccess;
  /** Layout worker factory; tests inject one. `null` (or a throw) means no worker. */
  createWorker?: () => LayoutWorker | null;
}

const numberFormat = new Intl.NumberFormat("en-US");

function commitUrl(fullName: string, sha: string): string {
  const path = fullName.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${path}/commit/${sha}`;
}

function plural(n: number, one: string, many: string): string {
  return `${numberFormat.format(n)} ${n === 1 ? one : many}`;
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

function panelRelations(model: GraphModel, relations: Relation[]): PanelRelation[] {
  return relations.map((r) => ({
    ...r,
    neighbourLabel: model.graph.getNodeAttribute(r.neighbour, "label"),
  }));
}

function startWorker(create: () => LayoutWorker | null): LayoutWorker | null {
  try {
    return create();
  } catch {
    return null;
  }
}

function layoutRequest(
  view: GraphView,
  seeded: ReadonlyMap<string, Point>,
  known: ReadonlyMap<string, Point>,
): LayoutRequest {
  return {
    nodes: view.nodes.map((n) => {
      const p = seeded.get(n.key)!;
      return { key: n.key, x: p.x, y: p.y, size: n.size, fixed: known.has(n.key) };
    }),
    edges: view.edges
      .filter((e) => e.source !== e.target)
      .map((e) => ({ source: e.source, target: e.target, weight: e.weight })),
  };
}

export function GraphViewer({
  repoId,
  fullName,
  data,
  createWorker = createLayoutWorker,
}: GraphViewerProps) {
  const sha = data.sha;
  const model = useMemo(() => buildGraphModel(data.graph), [data]);
  const order = model.graph.order;
  const overThreshold = defaultsToCommunityView(model);
  const [collapsed, setCollapsed] = useState(overThreshold);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  const mode = useMemo(() => ({ collapsed, expanded }), [collapsed, expanded]);
  // The layout view: unfiltered, so filters never restart the layout.
  const view = useMemo(() => buildView(model, mode), [model, mode]);

  const options = useMemo(() => filterOptions(model), [model]);
  const [filter, setFilter] = useState<FilterState>(() => defaultFilter(options));
  const visible = useMemo(() => visibility(model, filter), [model, filter]);
  // The drawn view: what the filters leave.
  const shown = useMemo(() => buildView(model, mode, visible), [model, mode, visible]);

  const [focusId, setFocusId] = useState<string | null>(null);
  const hood = useMemo(
    () => (focusId === null ? null : neighbourhood(model, visible, focusId)),
    [model, visible, focusId],
  );
  const highlight = useMemo(
    () => (hood === null ? null : highlightFor(shown, (id) => viewKeyOf(model, mode, id), hood)),
    [hood, shown, model, mode],
  );

  const searchIndex = useMemo(
    () =>
      createSearchIndex(
        model.graph
          .nodes()
          .filter((id) => visible.node(id))
          .map((id) => ({ key: id, label: model.graph.getNodeAttribute(id, "label") })),
      ),
    [model, visible],
  );
  const searchInput = useRef<HTMLInputElement>(null);
  const communities = useMemo(
    () => (collapsed ? summarizeCommunities(model) : []),
    [model, collapsed],
  );

  const seeded = useMemo(
    () => seedPositions(view, readPositionCache(repoId, sha) ?? new Map<string, Point>()),
    [view, repoId, sha],
  );
  const [laidOut, setLaidOut] = useState<{
    view: GraphView;
    positions: ReadonlyMap<string, Point>;
  } | null>(null);
  const positions = laidOut?.view === view ? laidOut.positions : seeded;

  useEffect(() => {
    if (view.nodes.length === 0) return;
    const known = readPositionCache(repoId, sha) ?? new Map<string, Point>();
    if (view.nodes.every((n) => known.has(n.key))) return;
    const worker = startWorker(createWorker);
    if (worker === null) {
      writePositionCache(repoId, sha, seeded);
      return;
    }
    let done = false;
    const finish = (laid: ReadonlyMap<string, Point> | null) => {
      if (done) return;
      done = true;
      worker.terminate();
      const result = laid ?? seeded;
      writePositionCache(repoId, sha, result);
      if (laid !== null) setLaidOut({ view, positions: result });
    };
    worker.onmessage = (event) => {
      const message = event.data as LayoutResponse;
      if (message?.type !== "done") return finish(null);
      const laid = new Map(seeded);
      for (const [key, [x, y]] of Object.entries(message.positions)) {
        if (Number.isFinite(x) && Number.isFinite(y)) laid.set(key, { x, y });
      }
      finish(laid);
    };
    worker.onerror = () => finish(null);
    worker.postMessage(layoutRequest(view, seeded, known));
    return () => {
      if (!done) {
        done = true;
        worker.terminate();
      }
    };
  }, [view, seeded, repoId, sha, createWorker]);

  const communityButtons = useRef(new Map<number, HTMLButtonElement>());
  const toggleCommunity = useCallback(
    (community: number) => {
      const collapsing = expanded.has(community);
      setExpanded((current) => {
        const next = new Set(current);
        if (next.has(community)) next.delete(community);
        else next.add(community);
        return next;
      });
      // WC-03 (issue 593): collapsing the focused node's community hides that node,
      // so the node focus clears (the report panel returns) and keyboard focus
      // moves to the community's control in the list.
      if (
        collapsing &&
        focusId !== null &&
        model.graph.getNodeAttribute(focusId, "community") === community
      ) {
        setFocusId(null);
        communityButtons.current.get(community)?.focus();
      }
    },
    [expanded, focusId, model],
  );

  const focusNode = useCallback(
    (id: string) => {
      if (!visible.node(id)) return;
      setFocusId(id);
      if (!collapsed) return;
      const community = model.graph.getNodeAttribute(id, "community");
      setExpanded((current) =>
        current.has(community) ? current : new Set([...current, community]),
      );
    },
    [model, visible, collapsed],
  );

  const clearFocus = useCallback(() => {
    setFocusId(null);
    searchInput.current?.focus();
  }, []);

  const changeFilter = useCallback(
    (next: FilterState) => {
      setFilter(next);
      if (focusId !== null && !visibility(model, next).node(focusId)) setFocusId(null);
    },
    [model, focusId],
  );

  const focused = useRef(focusId);
  useEffect(() => {
    focused.current = focusId;
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (isEditable(event.target)) return;
        event.preventDefault();
        searchInput.current?.focus();
      } else if (event.key === "Escape" && focused.current !== null) {
        setFocusId(null);
        searchInput.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const onNodeClick = useCallback(
    (key: string) => {
      const node = shown.nodes.find((n) => n.key === key);
      if (node?.kind === "community") toggleCommunity(node.community);
      else if (node?.kind === "node") focusNode(key);
    },
    [shown, toggleCommunity, focusNode],
  );

  const date = formatUtcInstant(data.committedAt);
  const version = data.graph.graph?.graphify_version;

  return (
    <section className={styles.viewer} aria-label="Dependency graph">
      <div className={styles.strip}>
        <a
          className={styles.sha}
          href={commitUrl(fullName, sha)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {sha.slice(0, 7)}
        </a>
        {date !== null && (
          <span>
            committed <time dateTime={data.committedAt}>{date}</time>
          </span>
        )}
        {typeof version === "string" && version !== "" && <span>{`graphify ${version}`}</span>}
      </div>

      {order === 0 ? (
        <p className={styles.empty} role="status">
          This graph has no nodes.
        </p>
      ) : (
        <>
          <GraphToolbar
            searchInputRef={searchInput}
            search={searchIndex.search}
            onSelectNode={focusNode}
            options={options}
            filter={filter}
            onFilterChange={changeFilter}
          />
          <div className={styles.controls}>
            {collapsed ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={overThreshold}
                  title={
                    overThreshold
                      ? `More than ${numberFormat.format(COMMUNITY_VIEW_THRESHOLD)} nodes: expand communities one at a time`
                      : undefined
                  }
                  onClick={() => {
                    setExpanded(new Set());
                    setCollapsed(false);
                  }}
                >
                  Expand all
                </Button>
                <span>
                  {plural(communities.length, "community", "communities")} · select one to expand it
                </span>
              </>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setExpanded(new Set());
                  setCollapsed(true);
                }}
              >
                Group by community
              </Button>
            )}
          </div>

          <div className={styles.body}>
            <GraphCanvas
              view={shown}
              positions={positions}
              onNodeClick={onNodeClick}
              highlight={highlight}
            />
            <div className={styles.side}>
              {collapsed && (
                <ul className={styles.communities} aria-label="Communities">
                  {communities.map((c) => {
                    const open = expanded.has(c.community);
                    return (
                      <li key={communityKey(c.community)}>
                        <button
                          ref={(el) => {
                            if (el === null) communityButtons.current.delete(c.community);
                            else communityButtons.current.set(c.community, el);
                          }}
                          type="button"
                          className={styles.community}
                          aria-expanded={open}
                          onClick={() => toggleCommunity(c.community)}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter") return;
                            event.preventDefault();
                            toggleCommunity(c.community);
                          }}
                        >
                          {`${open ? "Collapse" : "Expand"} ${c.label} `}
                          <span className={styles.count}>({plural(c.size, "node", "nodes")})</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {hood === null ? (
                <ReportPanel report={data.report} reportOmitted={data.reportOmitted} />
              ) : (
                <NodePanel
                  fullName={fullName}
                  sha={sha}
                  node={{ id: hood.node, ...model.graph.getNodeAttributes(hood.node) }}
                  incoming={panelRelations(model, hood.incoming)}
                  outgoing={panelRelations(model, hood.outgoing)}
                  onFocusNode={focusNode}
                  onClear={clearFocus}
                />
              )}
            </div>
          </div>
        </>
      )}

      <div className={styles.footer}>
        <span>
          {plural(order, "node", "nodes")} · {plural(model.graph.size, "link", "links")}
        </span>
        {model.droppedLinks > 0 && (
          <span className={styles.dropped}>
            {`${plural(model.droppedLinks, "link", "links")} dropped (missing endpoint)`}
          </span>
        )}
      </div>
    </section>
  );
}
