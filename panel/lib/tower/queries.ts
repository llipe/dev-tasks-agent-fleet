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
 * bundles them for `lib/tower/ingest.ts`. S-225 adds the read queries: every
 * table read is paged in 1,000-row pages (the PostgREST `max_rows` limit,
 * spec §11), and the config and counters come from one
 * `public.tower_read_context` call.
 */

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError } from "@/lib/supabase/errors";
import type { TowerPush } from "@/lib/tower/contract";
import type { TowerLifecycleStore } from "@/lib/domain/tower-repository-save";
import type { TowerHideStore, TowerHideTarget } from "@/lib/domain/tower-hide";
import type { TowerIngestContext, TowerIngestStore, TowerRejection } from "@/lib/tower/ingest";
import type { TowerReadSource } from "@/lib/tower/read-handlers";
import type {
  TowerCounterRow,
  TowerIssueRow,
  TowerPrdRow,
  TowerReadConfig,
  TowerReadRows,
  TowerRepositoryRow,
  TowerSummaryIssueRow,
  TowerSummaryPrdRow,
  TowerSummaryRows,
  TowerSummaryWaveRow,
  TowerWaveRow,
} from "@/lib/tower/read";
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

/**
 * S-232 (#500): a tower repository's `full_name` by id, or null when it is
 * gone. The stream relay names a change marker's repository with it; a uuid
 * that is not one is null too (D-86, EC-53).
 */
export async function getTowerRepositoryName(
  client: SupabaseClient,
  repositoryId: string,
): Promise<string | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(repositoryId)) {
    return null;
  }
  const r = await client
    .from("tower_repositories")
    .select("full_name")
    .eq("id", repositoryId)
    .maybeSingle();
  if (r.error) throw dbError("getTowerRepositoryName", r.error);
  const name = (r.data as { full_name?: unknown } | null)?.full_name;
  return typeof name === "string" ? name : null;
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

// ---------------------------------------------------------------------------
// S-225 (#493) — the read contract's queries (spec §6.2, §11)
// ---------------------------------------------------------------------------

/** The PostgREST row limit (`max_rows` in `supabase/config.toml`, guidelines §7). */
export const TOWER_READ_PAGE_SIZE = 1000;
/** PRD ids per wave request, so the `in.(…)` filter keeps the URL short. */
export const TOWER_READ_ID_CHUNK = 100;

/**
 * Read every row of a query in pages of `pageSize`, asking for consecutive
 * ranges until a page comes back short (an empty page included). The caller's
 * query must have a stable order. A row seen twice — an insert ahead of the
 * cursor shifts later rows by one — is kept once, by `id` (EC-16). Tower rows
 * are never deleted while a repository exists (D-58), so no row is skipped.
 */
export async function readAllPages<T>(
  fetchPage: (from: number, to: number) => Promise<T[]>,
  pageSize: number = TOWER_READ_PAGE_SIZE,
): Promise<T[]> {
  const out: T[] = [];
  const seen = new Set<unknown>();
  for (let from = 0; ; from += pageSize) {
    const page = await fetchPage(from, from + pageSize - 1);
    for (const row of page) {
      const id = (row as { id?: unknown } | null)?.id;
      if (id !== undefined) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      out.push(row);
    }
    if (page.length < pageSize) return out;
  }
}

const REPO_COLUMNS =
  "id, full_name, stale_threshold_hours, last_accepted_at, last_received_at, last_push_outcome";
const PRD_COLUMNS = "id, repository_id, slug, title, roadmap_status, last_activity_at, hidden_at";
const WAVE_COLUMNS =
  "id, prd_id, key, name, scope, position, stages, first_observed_at, shipped_at, hidden_at";
// Token totals and models are not selected: they are not in version 1 (spec §6.2).
const ISSUE_COLUMNS =
  "id, repository_id, prd_id, wave_id, number, title, steps, subtasks_done, subtasks_total, " +
  "coverage_gate, coverage_gate_reason, drift_findings, pull_requests, blocked_on_owner_since, " +
  "blocked, first_observed_at, shipped_at, rework_count, waiting_seconds, waiting_reported, " +
  "event_count, workflow_agents, hidden_at";

interface PageResult {
  data: unknown[] | null;
  error: PgError | null;
}

async function pages<T>(
  operation: string,
  query: (from: number, to: number) => PromiseLike<PageResult>,
): Promise<T[]> {
  return readAllPages<T>(async (from, to) => {
    const r = await query(from, to);
    if (r.error) throw dbError(operation, r.error);
    return (r.data ?? []) as T[];
  });
}

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isTimeOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";

/**
 * `tower.config`'s stale threshold and default window, and per repository the
 * held events, the pushes of the last 24 hours and the first rejection after
 * the last accepted push (`public.tower_read_context`, S-225). `tower.*` is
 * not reachable through PostgREST, so they come through this function, as
 * `push_retention_days` does for ingest (D-71). `now` is the request's clock.
 */
export async function getTowerReadContext(
  client: SupabaseClient,
  repositoryId: string | null,
  now: Date,
): Promise<{ config: TowerReadConfig; counters: TowerCounterRow[] }> {
  const r = await client.rpc("tower_read_context", {
    p_repository_id: repositoryId,
    p_now: now.toISOString(),
  });
  if (r.error) throw dbError("getTowerReadContext", r.error);
  const data = r.data as {
    stale_threshold_hours?: unknown;
    default_window_days?: unknown;
    repositories?: unknown;
  } | null;
  const stale = data?.stale_threshold_hours;
  const window = data?.default_window_days;
  const list = data?.repositories;
  if (!isCount(stale) || !isCount(window) || !Array.isArray(list)) {
    throw dbError("getTowerReadContext", { message: "unexpected result" });
  }
  const counters: TowerCounterRow[] = [];
  for (const raw of list as Array<Record<string, unknown>>) {
    if (
      typeof raw?.repository_id !== "string" ||
      !isCount(raw.held_events) ||
      !isCount(raw.pushes_accepted_last_day) ||
      !isCount(raw.pushes_rejected_last_day) ||
      !isTimeOrNull(raw.rejected_since)
    ) {
      throw dbError("getTowerReadContext", { message: "unexpected result" });
    }
    counters.push({
      repository_id: raw.repository_id,
      held_events: raw.held_events,
      pushes_accepted_last_day: raw.pushes_accepted_last_day,
      pushes_rejected_last_day: raw.pushes_rejected_last_day,
      rejected_since: raw.rejected_since,
    });
  }
  return { config: { stale_threshold_hours: stale, default_window_days: window }, counters };
}

/** The rows of `GET /api/tower/repositories`: every repository, summary columns only. */
export async function getTowerListRows(
  client: SupabaseClient,
  now: Date,
): Promise<TowerSummaryRows> {
  const [repositories, prds, waves, issues, context] = await Promise.all([
    pages<TowerRepositoryRow>("getTowerListRows.repositories", (from, to) =>
      client.from("tower_repositories").select(REPO_COLUMNS).order("full_name").range(from, to),
    ),
    pages<TowerSummaryPrdRow>("getTowerListRows.prds", (from, to) =>
      client.from("tower_prds").select("id, repository_id, hidden_at").order("id").range(from, to),
    ),
    pages<TowerSummaryWaveRow>("getTowerListRows.waves", (from, to) =>
      client.from("tower_waves").select("id, prd_id, hidden_at").order("id").range(from, to),
    ),
    pages<TowerSummaryIssueRow>("getTowerListRows.issues", (from, to) =>
      client
        .from("tower_issues")
        .select("id, repository_id, prd_id, wave_id, shipped_at, hidden_at")
        .order("id")
        .range(from, to),
    ),
    getTowerReadContext(client, null, now),
  ]);
  return { ...context, repositories, prds, waves, issues };
}

/**
 * The rows of one repository's tree, by lowercase `owner/name`, or null when
 * it is not registered. Paged reads of its PRDs, waves and issues and the
 * context call, as spec §11 lays out; the scope is applied by the read
 * module, not here, so rollups stay complete (D-44).
 */
export async function getTowerRepositoryRows(
  client: SupabaseClient,
  fullName: string,
  now: Date,
): Promise<TowerReadRows | null> {
  const r = await client
    .from("tower_repositories")
    .select(REPO_COLUMNS)
    .eq("full_name", fullName)
    .maybeSingle();
  if (r.error) throw dbError("getTowerRepositoryRows", r.error);
  if (!r.data) return null;
  const repo = r.data as TowerRepositoryRow;
  const issuesP = pages<TowerIssueRow>("getTowerRepositoryRows.issues", (from, to) =>
    client
      .from("tower_issues")
      .select(ISSUE_COLUMNS)
      .eq("repository_id", repo.id)
      .order("number")
      .range(from, to),
  );
  const contextP = getTowerReadContext(client, repo.id, now);
  // Settle both before awaiting, so a failure of one is never left unhandled.
  void issuesP.catch(() => {});
  void contextP.catch(() => {});
  const prds = await pages<TowerPrdRow>("getTowerRepositoryRows.prds", (from, to) =>
    client
      .from("tower_prds")
      .select(PRD_COLUMNS)
      .eq("repository_id", repo.id)
      .order("slug")
      .range(from, to),
  );
  // Waves carry no repository id: they are read by their PRDs' ids, a bounded
  // number of ids per request so the URL stays short, each chunk paged.
  const waves: TowerWaveRow[] = [];
  const ids = prds.map((p) => p.id);
  for (let i = 0; i < ids.length; i += TOWER_READ_ID_CHUNK) {
    const chunk = ids.slice(i, i + TOWER_READ_ID_CHUNK);
    waves.push(
      ...(await pages<TowerWaveRow>("getTowerRepositoryRows.waves", (from, to) =>
        client
          .from("tower_waves")
          .select(WAVE_COLUMNS)
          .in("prd_id", chunk)
          .order("id")
          .range(from, to),
      )),
    );
  }
  const [issues, context] = await Promise.all([issuesP, contextP]);
  return { ...context, repositories: [repo], prds, waves, issues };
}

/**
 * The row source the read route handlers use. Given a factory, the client is
 * created on the first read, inside the handler's error handling, so a
 * configuration error answers the JSON 500 like any other failure.
 */
export function towerReadSource(client: SupabaseClient | (() => SupabaseClient)): TowerReadSource {
  let made: SupabaseClient | undefined;
  const db = () => (made ??= typeof client === "function" ? client() : client);
  return {
    listRows: (now) => getTowerListRows(db(), now),
    repositoryRows: (fullName, now) => getTowerRepositoryRows(db(), fullName, now),
  };
}

// ---------------------------------------------------------------------------
// S-230 (#498) — hide and unhide (spec §6.2 hidden items, D-60, D-85)
// ---------------------------------------------------------------------------

/**
 * Set or clear one item's own `hidden_at` and bump the repository's change
 * marker in one transaction (`public.tower_set_hidden`). The item is matched
 * inside `repositoryId` only, so another repository's item is `not_found`.
 */
export async function setTowerHidden(
  client: SupabaseClient,
  repositoryId: string,
  target: TowerHideTarget,
  hidden: boolean,
): Promise<"ok" | "not_found"> {
  const r = await client.rpc("tower_set_hidden", {
    p_repository_id: repositoryId,
    p_kind: target.kind,
    p_prd_slug:
      target.kind === "prd" ? target.slug : target.kind === "wave" ? target.prd_slug : null,
    p_wave_key: target.kind === "wave" ? target.key : null,
    p_issue_number: target.kind === "issue" ? target.number : null,
    p_hidden: hidden,
  });
  if (r.error) throw dbError("setTowerHidden", r.error);
  const outcome = (r.data as { outcome?: unknown } | null)?.outcome;
  if (outcome === "ok" || outcome === "not_found") return outcome;
  throw dbError("setTowerHidden", { message: "unexpected outcome" });
}

/** The store the hide and unhide Server Actions use. */
export function towerHideStore(client: SupabaseClient): TowerHideStore {
  return { setHidden: (id, target, hidden) => setTowerHidden(client, id, target, hidden) };
}
