/**
 * What an artifact tab shows when it cannot show the artifact (S-225 / issue 519;
 * spec §8.4, FR-10; CT-04).
 *
 * Client-safe: no `server-only` import, so the `ArtifactState` component, the
 * server page and (in S-227) the graph viewer's `fetch` handler share one
 * vocabulary.
 *
 *   not-present  the artifact is not in the repository at that commit; names
 *                the expected path (and the component links the skill)
 *   too-large    over the route's cap; carries the byte count
 *   unsupported  `graph.schema_version` is not one this panel renders
 *   malformed    the graph fails the §5.1 shape; carries the JSON path
 *   error        credential or upstream failure; retryable, carries a code
 *   pending      Wave B only: HEAD resolved, but the viewer is not built yet
 *                (S-226 and S-227 replace it)
 *
 * Codes are the stable codes of the read-path errors (ADR-009). An error that
 * is not one of those classes becomes `KNOWLEDGE_INTERNAL`; its message is
 * never shown, since it may carry anything.
 */

import { CredentialError, TokenScopeError, UpstreamError } from "@/lib/github/errors";
import { GRAPH_CAP_BYTES } from "./caps";
import { NotPresentError, TooLargeError } from "./errors";

/** The guide's entry file, named by `not-present` on the Field guide tab. */
export const GUIDE_EXPECTED_PATH = "docs/field-guide/index.html";
/** Mirrors `GRAPH_PATH` in `graph.ts`, which is server-only (pinned by a test). */
export const GRAPH_EXPECTED_PATH = "docs/graph/graph.json";

export const KNOWLEDGE_INTERNAL = "KNOWLEDGE_INTERNAL";

export type ArtifactStateProps =
  | { variant: "not-present"; path: string }
  | { variant: "too-large"; bytes: number; capBytes?: number }
  | { variant: "unsupported"; found: string | number; supported: number[] }
  | { variant: "malformed"; path: string }
  | { variant: "error"; code: string }
  | { variant: "pending"; artifact: string; sha: string | null };

export type ArtifactStateVariant = ArtifactStateProps["variant"];

/** The stable code of a read-path error, or `KNOWLEDGE_INTERNAL`. */
export function artifactErrorCode(err: unknown): string {
  if (
    err instanceof CredentialError ||
    err instanceof UpstreamError ||
    err instanceof TokenScopeError ||
    err instanceof NotPresentError ||
    err instanceof TooLargeError
  ) {
    return err.code;
  }
  return KNOWLEDGE_INTERNAL;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function foundText(found: unknown): string | number {
  if (typeof found === "number" || typeof found === "string") return found;
  return JSON.stringify(found) ?? String(found);
}

/**
 * The state for one graph route error answer (spec §6.2; CT-04).
 *
 * A code only maps to its variant with its own status and well-typed fields;
 * anything else is `error`. `GRAPH_NOT_FOUND` (a bad id or SHA, an unknown or
 * archived repository) and the route's own 401 are errors, never `not-present`
 * (RF-06).
 */
export function graphEnvelopeToArtifactState(status: number, body: unknown): ArtifactStateProps {
  if (!isRecord(body) || typeof body.code !== "string") {
    return { variant: "error", code: `HTTP_${status}` };
  }
  const code = body.code;
  if (status === 404 && code === "GRAPH_NOT_PRESENT") {
    return { variant: "not-present", path: GRAPH_EXPECTED_PATH };
  }
  if (status === 413 && code === "GRAPH_TOO_LARGE" && typeof body.bytes === "number") {
    return { variant: "too-large", bytes: body.bytes, capBytes: GRAPH_CAP_BYTES };
  }
  if (
    status === 422 &&
    code === "GRAPH_UNSUPPORTED" &&
    "found" in body &&
    Array.isArray(body.supported) &&
    body.supported.every((v) => typeof v === "number")
  ) {
    return {
      variant: "unsupported",
      found: foundText(body.found),
      supported: body.supported as number[],
    };
  }
  if (status === 422 && code === "GRAPH_MALFORMED" && typeof body.path === "string") {
    return { variant: "malformed", path: body.path };
  }
  return { variant: "error", code };
}
