/**
 * S-220 (#488) — Control Tower lifecycle queries (spec §5.1, §6.3, §7).
 *
 * PostgREST through the service-role client (the tower tables are RLS
 * deny-all, D-22). Each helper is one request, so each is one transaction;
 * rotation is the `public.tower_rotate_token` RPC so that its revoke and insert
 * share one. The schema is the final authority: the name pattern, the
 * threshold range, the public-id alphabet, the 32-byte hash and the
 * one-active-token index are all CHECKs or indexes of
 * `20261201120000_tower_schema.sql`.
 *
 * Errors become a `DatabaseError` built from the Postgres code and message
 * only. `details` and `hint` are dropped on purpose: for a failed insert they
 * can echo the row, and a token row holds the secret's hash.
 *
 * S-222 adds `applyTowerPush`, the `tower_apply_push` RPC call. S-223 adds
 * the ingest route's context lookup and rejection record, and the store that
 * bundles them for `lib/tower/ingest.ts`. Later stories add the read queries
 * (S-225) to this file.
 */

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError } from "@/lib/supabase/errors";
import type { TowerPush } from "@/lib/tower/contract";
import type { TowerLifecycleStore } from "@/lib/domain/tower-repository-save";
import type { TowerIngestContext, TowerIngestStore, TowerRejection } from "@/lib/tower/ingest";
import {
  TOWER_LAST_USED_INTERVAL_MS,
  type TowerTokenLookupRow,
  type VerifyTowerTokenDeps,
} from "@/lib/tower/token";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const ONE_ACTIVE_INDEX = "uq_tower_tokens_one_active";

interface PgError {
  code?: string;
  message?: string;
}

function dbError(operation: string, error: PgError | null | undefined): DatabaseError {
  return new DatabaseError(
    operation,
    error ? { code: error.code, message: error.message } : undefined,
  );
}

/** PostgREST sends `bytea` as `\x` + hex in both directions. */
const toBytea = (b: Uint8Array) => `\\x${Buffer.from(b).toString("hex")}`;
function fromBytea(v: unknown): Buffer {
  return typeof v === "string" && v.startsWith("\\x")
    ? Buffer.from(v.slice(2), "hex")
    : Buffer.alloc(0);
}

export async function insertTowerRepository(
  client: SupabaseClient,
  fullName: string,
): Promise<{ id: string } | "duplicate"> {
  const r = await client
    .from("tower_repositories")
    .insert({ full_name: fullName })
    .select("id")
    .single();
  if (r.error) {
    if (r.error.code === UNIQUE_VIOLATION) return "duplicate";
    throw dbError("insertTowerRepository", r.error);
  }
  return { id: (r.data as { id: string }).id };
}

export async function insertTowerChangeMarker(
  client: SupabaseClient,
  repositoryId: string,
): Promise<void> {
  const r = await client.from("tower_change_markers").insert({ repository_id: repositoryId });
  if (r.error) throw dbError("insertTowerChangeMarker", r.error);
}

export async function insertTowerToken(
  client: SupabaseClient,
  repositoryId: string,
  publicId: string,
  secretHash: Uint8Array,
): Promise<"ok" | "not_found" | "active_exists"> {
  const r = await client.from("tower_tokens").insert({
    repository_id: repositoryId,
    public_id: publicId,
    secret_hash: toBytea(secretHash),
  });
  if (r.error) {
    if (r.error.code === FOREIGN_KEY_VIOLATION) return "not_found";
    if (r.error.code === UNIQUE_VIOLATION && (r.error.message ?? "").includes(ONE_ACTIVE_INDEX)) {
      return "active_exists";
    }
    throw dbError("insertTowerToken", r.error);
  }
  return "ok";
}

/**
 * Revoke the active token and insert the new one in one transaction
 * (`public.tower_rotate_token`, spec §5.1, S-220-AC-5). Only the public id and
 * the hash reach the database. On any error nothing changed: the old token is
 * still active.
 */
export async function rotateTowerTokenAtomically(
  client: SupabaseClient,
  repositoryId: string,
  publicId: string,
  secretHash: Uint8Array,
): Promise<"ok" | "not_found" | "conflict"> {
  const r = await client.rpc("tower_rotate_token", {
    p_repository_id: repositoryId,
    p_public_id: publicId,
    p_secret_hash: toBytea(secretHash),
  });
  if (r.error) throw dbError("rotateTowerTokenAtomically", r.error);
  const outcome = (r.data as { outcome?: unknown } | null)?.outcome;
  if (outcome === "ok" || outcome === "not_found" || outcome === "conflict") return outcome;
  throw dbError("rotateTowerTokenAtomically", { message: "unexpected outcome" });
}

/** Revoke the repository's active token, if any; returns how many rows were revoked (0 or 1). */
export async function revokeActiveTowerToken(
  client: SupabaseClient,
  repositoryId: string,
  now: Date = new Date(),
): Promise<number> {
  const r = await client
    .from("tower_tokens")
    .update({ revoked_at: now.toISOString() })
    .eq("repository_id", repositoryId)
    .is("revoked_at", null)
    .select("id");
  if (r.error) throw dbError("revokeActiveTowerToken", r.error);
  return (r.data ?? []).length;
}

export async function towerRepositoryExists(
  client: SupabaseClient,
  repositoryId: string,
): Promise<boolean> {
  const r = await client
    .from("tower_repositories")
    .select("id")
    .eq("id", repositoryId)
    .maybeSingle();
  if (r.error) throw dbError("towerRepositoryExists", r.error);
  return r.data !== null;
}

/** Everything under the repository cascades (spec §5.1). */
export async function deleteTowerRepository(
  client: SupabaseClient,
  repositoryId: string,
): Promise<boolean> {
  const r = await client.from("tower_repositories").delete().eq("id", repositoryId).select("id");
  if (r.error) throw dbError("deleteTowerRepository", r.error);
  return (r.data ?? []).length > 0;
}

export async function setTowerStaleThresholdHours(
  client: SupabaseClient,
  repositoryId: string,
  hours: number | null,
): Promise<boolean> {
  const r = await client
    .from("tower_repositories")
    .update({ stale_threshold_hours: hours })
    .eq("id", repositoryId)
    .select("id");
  if (r.error) throw dbError("setTowerStaleThresholdHours", r.error);
  return (r.data ?? []).length > 0;
}

/** The token row for a public id, with its hash, or null. Server-side only. */
export async function findTowerTokenByPublicId(
  client: SupabaseClient,
  publicId: string,
): Promise<TowerTokenLookupRow | null> {
  const r = await client
    .from("tower_tokens")
    .select("id, repository_id, secret_hash, revoked_at, last_used_at")
    .eq("public_id", publicId)
    .maybeSingle()
    // Fail fast: during an outage the ingest route answers 500 at once instead
    // of waiting out postgrest-js's backoff on an idempotent read (verifier D-2).
    .retry(false);
  if (r.error) throw dbError("findTowerTokenByPublicId", r.error);
  if (!r.data) return null;
  const row = r.data as {
    id: string;
    repository_id: string;
    secret_hash: unknown;
    revoked_at: string | null;
    last_used_at: string | null;
  };
  return {
    tokenId: row.id,
    repositoryId: row.repository_id,
    secretHash: fromBytea(row.secret_hash),
    revokedAt: row.revoked_at,
    lastUsedAt: row.last_used_at,
  };
}

/**
 * Set `last_used_at` unless it was set less than a minute ago. The condition is
 * in the statement, so concurrent verifications write it once (spec §7).
 */
export async function touchTowerTokenLastUsed(
  client: SupabaseClient,
  tokenId: string,
  now: Date,
): Promise<void> {
  const cutoff = new Date(now.getTime() - TOWER_LAST_USED_INTERVAL_MS).toISOString();
  const r = await client
    .from("tower_tokens")
    .update({ last_used_at: now.toISOString() })
    .eq("id", tokenId)
    .or(`last_used_at.is.null,last_used_at.lte."${cutoff}"`);
  if (r.error) throw dbError("touchTowerTokenLastUsed", r.error);
}

/** The store the `/tower` Server Actions use. */
export function towerLifecycleStore(client: SupabaseClient): TowerLifecycleStore {
  return {
    insertRepository: (fullName) => insertTowerRepository(client, fullName),
    insertChangeMarker: (id) => insertTowerChangeMarker(client, id),
    insertToken: (id, publicId, hash) => insertTowerToken(client, id, publicId, hash),
    rotateToken: (id, publicId, hash) => rotateTowerTokenAtomically(client, id, publicId, hash),
    revokeActiveToken: (id) => revokeActiveTowerToken(client, id),
    repositoryExists: (id) => towerRepositoryExists(client, id),
    deleteRepository: (id) => deleteTowerRepository(client, id),
    setStaleThreshold: (id, hours) => setTowerStaleThresholdHours(client, id, hours),
  };
}

/** The lookup and `last_used_at` writer `verifyTowerToken` needs (used by S-223's route). */
export function towerTokenVerifyDeps(client: SupabaseClient): VerifyTowerTokenDeps {
  return {
    lookup: (publicId) => findTowerTokenByPublicId(client, publicId),
    touch: (tokenId, now) => touchTowerTokenLastUsed(client, tokenId, now),
  };
}

/** What `public.tower_apply_push` did with one push (spec §8.1, §6.1 responses). */
export type TowerApplyResult =
  | { outcome: "accepted"; placedEvents: number; ignoredEvents: number }
  | { outcome: "duplicate" }
  | { outcome: "unknown_repository" };

/**
 * Apply one validated push in one transaction (`public.tower_apply_push`,
 * S-222). `repositoryId` is the token's repository, never a value from the
 * payload (spec §7 "Scope"). The route (S-223) maps `accepted` to 202,
 * `duplicate` to 200 and `unknown_repository` to the fixed 401 body (D-76).
 *
 * Not retried: an outage answers 500 at once and the CLI resends with the
 * same `push_id`, which the function recognises (D-25). On any error nothing
 * was applied, `tower_pushes` included.
 */
export async function applyTowerPush(
  client: SupabaseClient,
  repositoryId: string,
  push: TowerPush,
): Promise<TowerApplyResult> {
  const r = await client
    .rpc("tower_apply_push", { p_repository_id: repositoryId, p_push: push })
    .retry(false);
  if (r.error) throw dbError("applyTowerPush", r.error);
  const data = r.data as {
    outcome?: unknown;
    placed_events?: unknown;
    ignored_events?: unknown;
  } | null;
  switch (data?.outcome) {
    case "accepted":
      if (Number.isInteger(data.placed_events) && Number.isInteger(data.ignored_events)) {
        return {
          outcome: "accepted",
          placedEvents: data.placed_events as number,
          ignoredEvents: data.ignored_events as number,
        };
      }
      break;
    case "duplicate":
      return { outcome: "duplicate" };
    case "unknown_repository":
      return { outcome: "unknown_repository" };
  }
  throw dbError("applyTowerPush", { message: "unexpected outcome" });
}

/**
 * The repository's name and `push_retention_days` in one call
 * (`public.tower_ingest_context`, S-223), or null when the repository is gone,
 * which the route answers with the fixed 401 (D-76). `tower.config` is not
 * reachable through PostgREST, so the value comes through this function
 * (D-71). Not retried: an outage answers 500 at once.
 */
export async function getTowerIngestContext(
  client: SupabaseClient,
  repositoryId: string,
): Promise<TowerIngestContext | null> {
  const r = await client
    .rpc("tower_ingest_context", { p_repository_id: repositoryId })
    .retry(false);
  if (r.error) throw dbError("getTowerIngestContext", r.error);
  const data = r.data as {
    outcome?: unknown;
    full_name?: unknown;
    push_retention_days?: unknown;
  } | null;
  if (data?.outcome === "unknown_repository") return null;
  if (
    data?.outcome === "ok" &&
    typeof data.full_name === "string" &&
    Number.isInteger(data.push_retention_days) &&
    (data.push_retention_days as number) >= 1
  ) {
    return { fullName: data.full_name, pushRetentionDays: data.push_retention_days as number };
  }
  throw dbError("getTowerIngestContext", { message: "unexpected outcome" });
}

/**
 * Record one refusal after the token check (`public.tower_record_rejection`,
 * S-223): one `tower_pushes` row with the outcome and the readable `push_id`
 * and `kind`, and `last_received_at` / `last_push_outcome` on the repository,
 * in one transaction; `last_accepted_at` and tower data are untouched (D-33,
 * D-35, D-38). `unknown_repository` when the repository is gone (D-76).
 */
export async function recordTowerRejection(
  client: SupabaseClient,
  repositoryId: string,
  rejection: TowerRejection,
): Promise<"recorded" | "unknown_repository"> {
  const r = await client
    .rpc("tower_record_rejection", {
      p_repository_id: repositoryId,
      p_outcome: rejection.outcome,
      p_push_id: rejection.pushId,
      p_kind: rejection.kind,
    })
    .retry(false);
  if (r.error) throw dbError("recordTowerRejection", r.error);
  const outcome = (r.data as { outcome?: unknown } | null)?.outcome;
  if (outcome === "recorded" || outcome === "unknown_repository") return outcome;
  throw dbError("recordTowerRejection", { message: "unexpected outcome" });
}

/** The database side of `ingestTowerPush` (used by the S-223 route). */
export function towerIngestStore(client: SupabaseClient): TowerIngestStore {
  return {
    context: (id) => getTowerIngestContext(client, id),
    record: (id, rejection) => recordTowerRejection(client, id, rejection),
    apply: (id, push) => applyTowerPush(client, id, push),
  };
}
