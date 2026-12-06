/**
 * The Graph tab's browser request (S-227 / issue 521; spec §6.2, §8.4, §8.5;
 * D-40, D-41; CT-08).
 *
 * Client-safe: no `server-only` import and no graph library, so the tab shell
 * can use it without pulling sigma or graphology into the page bundle.
 *
 * One request, `GET /api/repositories/{id}/graph/{sha}` with the
 * server-resolved HEAD SHA (the route is the viewer's only data source,
 * FR-16). The answer becomes either the success envelope or an
 * `ArtifactState` through the shipped CT-04 mapping
 * (`graphEnvelopeToArtifactState`):
 *
 *   - a JSON error body with a `code` maps by status and code; an answer with
 *     no `code` (the proxy's 401, a gateway page) is `error` `HTTP_{status}`;
 *   - a 200 that is not a graph envelope is `error` `GRAPH_RESPONSE_INVALID`;
 *   - a rejected `fetch` (offline, DNS, CORS) is `error` `GRAPH_NETWORK`.
 *
 * A 200 with `report: null` and any `reportOmitted` is ready: only the report
 * side panel (S-228) differs.
 */

import { graphEnvelopeToArtifactState, type ArtifactStateProps } from "./artifact-state";

/** The graph route's 200 body (spec §6.2). `graph` is a validated `graph.json` v1. */
export interface GraphSuccess {
  graph: {
    graph?: { schema_version?: number; graphify_version?: string };
    nodes: {
      id: string;
      label: string;
      file_type: string;
      community: number;
      source_file: string;
      source_location?: string | null;
    }[];
    links: { source: string; target: string; relation: string; confidence: string }[];
  };
  report: string | null;
  reportOmitted: "too_large" | "upstream_error" | null;
  sha: string;
  committedAt: string;
}

export type GraphAnswer =
  | { kind: "ready"; data: GraphSuccess }
  | { kind: "state"; state: ArtifactStateProps };

export const GRAPH_NETWORK = "GRAPH_NETWORK";
export const GRAPH_RESPONSE_INVALID = "GRAPH_RESPONSE_INVALID";

export function graphRouteUrl(repoId: string, sha: string): string {
  return `/api/repositories/${encodeURIComponent(repoId)}/graph/${encodeURIComponent(sha)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isGraphSuccess(body: unknown): body is GraphSuccess {
  if (!isRecord(body) || !isRecord(body.graph)) return false;
  return (
    Array.isArray(body.graph.nodes) &&
    Array.isArray(body.graph.links) &&
    typeof body.sha === "string" &&
    typeof body.committedAt === "string"
  );
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

/** Fetches the graph for `(repoId, sha)` from the browser. Never rejects. */
export async function fetchGraph(
  repoId: string,
  sha: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GraphAnswer> {
  let res: Response;
  try {
    res = await fetchImpl(graphRouteUrl(repoId, sha), {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    });
  } catch {
    return { kind: "state", state: { variant: "error", code: GRAPH_NETWORK } };
  }
  const body = await readJson(res);
  if (res.status === 200) {
    return isGraphSuccess(body)
      ? { kind: "ready", data: body }
      : { kind: "state", state: { variant: "error", code: GRAPH_RESPONSE_INVALID } };
  }
  return { kind: "state", state: graphEnvelopeToArtifactState(res.status, body) };
}
