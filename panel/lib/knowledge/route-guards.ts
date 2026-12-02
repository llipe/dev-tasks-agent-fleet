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
 * Written for the graph route (S-224) and reused by the field-guide route
 * (S-223). The field-guide route adds one option (spec §12.1, D-38): a
 * capability check that, when a capability segment is present, REPLACES the
 * session check in step 1. A valid capability authorises without `getClaims()`
 * (`auth: "capability"`); an invalid one is a 401 `capability_invalid` even
 * with a valid session. The capability is verified against the lower-cased id
 * and the SHA, so a non-UUID id or a malformed SHA can never verify. Steps 2
 * and 3 then run unchanged. The graph route passes no option: session only.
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
  | { ok: false; status: 401; reason: "unauthorized" | "capability_invalid" }
  | {
      ok: false;
      status: 404;
      reason: "bad_id" | "bad_sha" | "unknown_repository" | "archived";
    };

export type KnowledgeAuth = "session" | "capability";

export type KnowledgeGuardResult =
  | { ok: true; auth: KnowledgeAuth; repository: KnowledgeRepository }
  | KnowledgeGuardFailure;

/** A capability taken from the request, and how to verify it for `(id, sha)`. */
export interface KnowledgeCapabilityCheck {
  value: string;
  /** Called only with a valid lower-cased UUID and a valid SHA; must not throw. */
  verify: (capability: string, repoId: string, sha: string) => boolean;
}

export interface KnowledgeGuardOptions {
  /** Present when the request URL carries a capability segment (field-guide route only). */
  capability?: KnowledgeCapabilityCheck | null;
}

/**
 * Runs the checks in order. A repository lookup failure is not swallowed: it
 * rejects, and the route answers with its internal-error envelope.
 */
export async function guardKnowledgeRequest(
  deps: KnowledgeGuardDeps,
  params: { id: unknown; sha: unknown },
  options: KnowledgeGuardOptions = {},
): Promise<KnowledgeGuardResult> {
  const { id, sha } = params;
  const capability = options.capability ?? null;
  let auth: KnowledgeAuth;
  if (capability !== null) {
    const verifiable =
      typeof id === "string" &&
      REPOSITORY_ID_RE.test(id) &&
      typeof sha === "string" &&
      COMMIT_SHA_RE.test(sha);
    let valid = false;
    if (verifiable) {
      try {
        valid = capability.verify(capability.value, id.toLowerCase(), sha);
      } catch {
        valid = false;
      }
    }
    if (!valid) return { ok: false, status: 401, reason: "capability_invalid" };
    auth = "capability";
  } else {
    const authenticated = await isAuthenticatedWithin(
      deps.getClaims,
      deps.claimsTimeoutMs ?? DEFAULT_GETCLAIMS_TIMEOUT_MS,
    );
    if (!authenticated) return { ok: false, status: 401, reason: "unauthorized" };
    auth = "session";
  }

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
    auth,
    repository: {
      id: row.id,
      installation_id: row.installation_id,
      full_name: row.full_name,
      default_branch: row.default_branch,
    },
  };
}
