"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import { ArtifactState } from "@/components/ArtifactState";
import { fetchGraph, type GraphAnswer } from "@/lib/knowledge/graph-client";

import { useSelectedRepositoryTab } from "./RepositoryTabs";
import styles from "./GraphTab.module.css";

/**
 * The Dependency graph tab (S-227 / issue 521; spec §8.4, §8.5, §10, §11;
 * FR-9, FR-10, FR-17; D-26, D-40, D-42).
 *
 * The tab shell the page renders. It holds no graph code: the viewer
 * (`components/graph/GraphViewer`, with sigma and graphology) is a
 * `next/dynamic` import with `ssr: false`, so its chunks load only once this
 * tab is opened and never ship with another page (D-26).
 *
 *   - The page server-renders HEAD only (D-40). This tab requests
 *     `/api/repositories/{id}/graph/{sha}` from the browser the first time it
 *     is shown — on mount when the page opens on `?tab=graph` — and keeps the
 *     answer for the page view: leaving and returning makes no second
 *     request. Outside `RepositoryTabs` it counts as shown.
 *   - The viewer is mounted only while the tab is shown, so the WebGL canvas
 *     never sits in a hidden, zero-size panel; its layout is cached per
 *     `(repoId, sha)` and comes back without a new layout run.
 *   - Error answers map to `ArtifactState` through the shipped CT-04 mapping.
 *     Retry fetches again in the browser. A HEAD failure on the server is the
 *     `error` state with its code, retried by re-rendering the page.
 *   - The tab never shows the removed `pending` placeholder (D-42).
 *
 * The request is started once per page view and never cancelled: React's
 * strict-mode double effect must not drop the only answer.
 */

export type GraphTabProps =
  | { state: "ready"; repoId: string; fullName: string; sha: string }
  | { state: "error"; code: string };

const GRAPH_TAB_ID = "graph";

const GraphViewer = dynamic(
  () => import("@/components/graph/GraphViewer").then((m) => m.GraphViewer),
  {
    ssr: false,
    loading: () => (
      <p className={styles.loading} role="status">
        Loading the graph viewer…
      </p>
    ),
  },
);

export function GraphTab(props: GraphTabProps) {
  if (props.state === "error") return <ArtifactState variant="error" code={props.code} />;
  return <GraphLoader {...props} />;
}

function GraphLoader({ repoId, fullName, sha }: Extract<GraphTabProps, { state: "ready" }>) {
  const selected = useSelectedRepositoryTab();
  const shown = selected === null || selected === GRAPH_TAB_ID;
  const [opened, setOpened] = useState(shown);
  const [answer, setAnswer] = useState<GraphAnswer | null>(null);
  const requested = useRef(false);

  // First show: remembered during render, so the tab stays "opened" when hidden.
  if (shown && !opened) setOpened(true);

  const request = useCallback(() => {
    requested.current = true;
    void fetchGraph(repoId, sha).then(setAnswer);
  }, [repoId, sha]);

  const retry = useCallback(() => {
    setAnswer(null);
    request();
  }, [request]);

  useEffect(() => {
    if (opened && !requested.current) request();
  }, [opened, request]);

  if (!opened || !shown) return null;
  if (answer === null) {
    return (
      <p className={styles.loading} role="status">
        Loading the dependency graph…
      </p>
    );
  }
  if (answer.kind === "state") {
    return answer.state.variant === "error" ? (
      <ArtifactState {...answer.state} onRetry={retry} />
    ) : (
      <ArtifactState {...answer.state} />
    );
  }
  return <GraphViewer repoId={repoId} fullName={fullName} data={answer.data} />;
}
