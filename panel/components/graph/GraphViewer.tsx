"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { Button } from "@/components/Button";
import {
  COMMUNITY_VIEW_THRESHOLD,
  buildView,
  communityKey,
  defaultsToCommunityView,
  summarizeCommunities,
  type GraphView,
} from "@/lib/graph/community";
import { createLayoutWorker } from "@/lib/graph/create-layout-worker";
import {
  readPositionCache,
  seedPositions,
  writePositionCache,
  type LayoutRequest,
  type LayoutResponse,
  type LayoutWorker,
  type Point,
} from "@/lib/graph/layout";
import { buildGraphModel } from "@/lib/graph/model";
import type { GraphSuccess } from "@/lib/knowledge/graph-client";
import { formatUtcInstant } from "@/lib/knowledge/staleness-label";

import { GraphCanvas } from "./GraphCanvas";
import styles from "./GraphViewer.module.css";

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
  const view = useMemo(
    () => buildView(model, { collapsed, expanded }),
    [model, collapsed, expanded],
  );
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

  const toggleCommunity = useCallback((community: number) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(community)) next.delete(community);
      else next.add(community);
      return next;
    });
  }, []);

  const onNodeClick = useCallback(
    (key: string) => {
      const node = view.nodes.find((n) => n.key === key);
      if (node?.kind === "community") toggleCommunity(node.community);
    },
    [view, toggleCommunity],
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

          <div className={collapsed ? styles.body : `${styles.body} ${styles.full}`}>
            <GraphCanvas view={view} positions={positions} onNodeClick={onNodeClick} />
            {collapsed && (
              <ul className={styles.communities} aria-label="Communities">
                {communities.map((c) => {
                  const open = expanded.has(c.community);
                  return (
                    <li key={communityKey(c.community)}>
                      <button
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
