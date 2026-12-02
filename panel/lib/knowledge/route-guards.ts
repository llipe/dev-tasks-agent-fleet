/**
 * The checks every repository knowledge route runs before it reads anything
 * (spec §6.1 rows 1–3, §6.2, §7 layer 2; D-22, D-25, D-28; DF-24).
 *
 *   1. Session — `getClaims()` through the gate's own fail-closed helper, with
 *      the same 5 s bound (`lib/auth/claims-check.ts`). Failure → 401. Checked
 *      first, so an anonymous caller learns nothing about ids or SHAs.
 *   2. `id` is a UUID and `sha` is 40 lowercase hex — syntax only, before any
 *      I/O. Failure → 404.
 *   3. The repository exists and `archived_at IS NULL` → else 404. A disabled
 *      repository (`is_enabled = false`) that is not archived passes: enablement
 *      governs agent invocation, not viewing (spec §10, DF-24).
 *
 * Whether the SHA belongs to the repository is not checked here: GitHub
 * answers 404/422 for a foreign SHA on the read itself, which the route maps
 * to its "not present" outcome (spec §6.1, D-25).
 *
 * Written for the graph route (S-224) and meant to be reused unchanged by the
 * field-guide route (S-223). Session-only: the field-guide capability URL
 * (D-38) is S-223's addition, not this module's.
 */

import type { RepositoryRow } from "@/lib/supabase/types";
import {
  DEFAULT_GETCLAIMS_TIMEOUT_MS,
  isAuthenticatedWithin,
  type ClaimsResult,
} from "@/lib/auth/claims-check";
import type { KnowledgeRepository } from "./reader";

export const REPOSITORY_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const COMMIT_SHA_RE = /^[0-9a-f]{40}$/;

/** The repository columns the guard reads. */
export type GuardRepository = Pick<
  RepositoryRow,
  "id" | "installation_id" | "full_name" | "default_branch" | "archived_at" | "is_enabled"
>;

export interface KnowledgeGuardDeps {
  getClaims: () => Promise<ClaimsResult>;
  /** The raw row by id, or null. Called only with a syntactically valid, lowercased UUID. */
  findRepository: (id: string) => Promise<GuardRepository | null>;
  claimsTimeoutMs?: number;
}

export type KnowledgeGuardFailure =
  | { ok: false; status: 401; reason: "unauthorized" }
  | {
      ok: false;
      status: 404;
      reason: "bad_id" | "bad_sha" | "unknown_repository" | "archived";
    };

export type KnowledgeGuardResult =
  | { ok: true; repository: KnowledgeRepository }
  | KnowledgeGuardFailure;

/**
 * Runs the checks in order. A repository lookup failure is not swallowed: it
 * rejects, and the route answers with its internal-error envelope.
 */
export async function guardKnowledgeRequest(
  deps: KnowledgeGuardDeps,
  params: { id: unknown; sha: unknown },
): Promise<KnowledgeGuardResult> {
  const authenticated = await isAuthenticatedWithin(
    deps.getClaims,
    deps.claimsTimeoutMs ?? DEFAULT_GETCLAIMS_TIMEOUT_MS,
  );
  if (!authenticated) return { ok: false, status: 401, reason: "unauthorized" };

  const { id, sha } = params;
  if (typeof id !== "string" || !REPOSITORY_ID_RE.test(id)) {
    return { ok: false, status: 404, reason: "bad_id" };
  }
  if (typeof sha !== "string" || !COMMIT_SHA_RE.test(sha)) {
    return { ok: false, status: 404, reason: "bad_sha" };
  }

  const row = await deps.findRepository(id.toLowerCase());
  if (row === null) return { ok: false, status: 404, reason: "unknown_repository" };
  if (row.archived_at !== null) return { ok: false, status: 404, reason: "archived" };

  return {
    ok: true,
    repository: {
      id: row.id,
      installation_id: row.installation_id,
      full_name: row.full_name,
      default_branch: row.default_branch,
    },
  };
}
