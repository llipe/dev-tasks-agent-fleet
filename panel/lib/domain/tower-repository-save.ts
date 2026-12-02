/**
 * S-220 (#488) — pure, injectable cores for the `/tower` Server Actions
 * (spec §6.3, §13). They live outside the `"use server"` module, the same split
 * as `webhook-endpoint-save.ts`; the store is `towerLifecycleStore` in
 * `lib/tower/queries.ts`.
 *
 * - Names are trimmed and lowercased, then checked against the §5.1 pattern;
 *   uppercase is accepted and normalized, not rejected (D-50).
 * - Register returns the plain token once. Rotate returns the new one once.
 *   Nothing else returns a token, and no failure contains one: every database
 *   error maps to `database_error` with a fixed message.
 * - Imports nothing server-only: names and thresholds can be checked in the
 *   browser with the same functions (spec §10.2).
 * - Rotate revokes the active token and inserts the new one in one transaction
 *   (`public.tower_rotate_token`, spec §5.1): a failure leaves the old token
 *   active, and concurrent rotations never leave two active tokens (D-11).
 * - A register that fails after the repository row exists deletes it again;
 *   if that delete fails too, the result is `rollback_failed`, not swallowed.
 * - Revoke with no active token is a no-op `ok`; rotate after revoke issues a
 *   token (D-51).
 * - The stale threshold is an integer 1–720, or null for the panel default (D-29).
 *
 * Nothing here logs.
 */

import type { GeneratedTowerToken } from "@/lib/tower/token";

/** Spec §5.1, after lowercasing. */
export const TOWER_REPOSITORY_NAME = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
/** The ingestion contract's cap on `repository` (S-221, spec §6.1.1). */
export const TOWER_REPOSITORY_NAME_MAX = 200;
export const TOWER_STALE_THRESHOLD_MIN = 1;
export const TOWER_STALE_THRESHOLD_MAX = 720;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TowerErrorCode =
  | "invalid_name"
  | "already_registered"
  | "invalid_id"
  | "not_found"
  | "invalid_threshold"
  | "conflict"
  | "database_error"
  | "rollback_failed";

export type TowerFailure = { ok: false; code: TowerErrorCode; message: string };
export type TowerActionResult = { ok: true } | TowerFailure;
export type RegisterTowerRepositoryResult =
  | { ok: true; repositoryId: string; fullName: string; token: string }
  | TowerFailure;
export type RotateTowerTokenResult = { ok: true; token: string } | TowerFailure;

/** The writes the lifecycle needs. Implemented over PostgREST in `lib/tower/queries.ts`. */
export interface TowerLifecycleStore {
  /** Insert a repository, or report that the name is taken. */
  insertRepository(fullName: string): Promise<{ id: string } | "duplicate">;
  insertChangeMarker(repositoryId: string): Promise<void>;
  /** `not_found`: the repository is gone. `active_exists`: another token is active. */
  insertToken(
    repositoryId: string,
    publicId: string,
    secretHash: Uint8Array,
  ): Promise<"ok" | "not_found" | "active_exists">;
  /**
   * Revoke the active token and insert the new one in ONE transaction
   * (`public.tower_rotate_token`). On any failure nothing changes: the old token
   * stays active. `not_found`: the repository is gone. `conflict`: another token
   * became active in between.
   */
  rotateToken(
    repositoryId: string,
    publicId: string,
    secretHash: Uint8Array,
  ): Promise<"ok" | "not_found" | "conflict">;
  /** Revoke the active token, if any. Returns the number of rows revoked. */
  revokeActiveToken(repositoryId: string): Promise<number>;
  repositoryExists(repositoryId: string): Promise<boolean>;
  /** Delete the repository; everything under it cascades. False when it did not exist. */
  deleteRepository(repositoryId: string): Promise<boolean>;
  /** False when the repository does not exist. */
  setStaleThreshold(repositoryId: string, hours: number | null): Promise<boolean>;
}

/**
 * `generate` is `generateTowerToken`, injected so this module imports nothing
 * server-only and the name and threshold checks can run in the browser too.
 */
export interface TowerLifecycleDeps {
  store: TowerLifecycleStore;
  generate: () => GeneratedTowerToken;
}

const fail = (code: TowerErrorCode, message: string): TowerFailure => ({
  ok: false,
  code,
  message,
});
const invalidId = () => fail("invalid_id", "Unknown repository.");
const notFound = () => fail("not_found", "This repository is no longer registered.");

function idOf(raw: unknown): string | null {
  return typeof raw === "string" && UUID.test(raw) ? raw.toLowerCase() : null;
}

/** Trim, lowercase, check. Returns null for anything that is not a valid `owner/name`. */
export function normalizeTowerRepositoryName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().toLowerCase();
  if (name.length === 0 || name.length > TOWER_REPOSITORY_NAME_MAX) return null;
  return TOWER_REPOSITORY_NAME.test(name) ? name : null;
}

export function validateTowerStaleThreshold(
  raw: unknown,
): { ok: true; value: number | null } | { ok: false } {
  if (raw === null) return { ok: true, value: null };
  if (
    typeof raw === "number" &&
    Number.isInteger(raw) &&
    raw >= TOWER_STALE_THRESHOLD_MIN &&
    raw <= TOWER_STALE_THRESHOLD_MAX
  ) {
    return { ok: true, value: raw };
  }
  return { ok: false };
}

export async function resolveRegisterTowerRepository(
  rawName: unknown,
  deps: TowerLifecycleDeps,
): Promise<RegisterTowerRepositoryResult> {
  const fullName = normalizeTowerRepositoryName(rawName);
  if (!fullName) {
    return fail("invalid_name", "Use owner/name: letters, digits, and _ . - only.");
  }
  const { store } = deps;

  let inserted: { id: string } | "duplicate";
  try {
    inserted = await store.insertRepository(fullName);
  } catch {
    return fail("database_error", "Could not register the repository. Try again.");
  }
  if (inserted === "duplicate") {
    return fail("already_registered", "This repository is already registered.");
  }

  const repositoryId = inserted.id;
  const g = deps.generate();
  try {
    await store.insertChangeMarker(repositoryId);
    const outcome = await store.insertToken(repositoryId, g.publicId, g.secretHash);
    if (outcome !== "ok") throw new Error(outcome);
  } catch {
    // Leave nothing half-made behind: the repository row cascades to the rest.
    // If that cleanup fails too, say so: the owner must remove it by hand.
    try {
      await store.deleteRepository(repositoryId);
    } catch {
      return fail(
        "rollback_failed",
        "The repository was created without a token and could not be cleaned up. Remove it, then register it again.",
      );
    }
    return fail("database_error", "Could not register the repository. Try again.");
  }
  return { ok: true, repositoryId, fullName, token: g.token };
}

export async function resolveRotateTowerToken(
  rawId: unknown,
  deps: TowerLifecycleDeps,
): Promise<RotateTowerTokenResult> {
  const id = idOf(rawId);
  if (!id) return invalidId();
  const g = deps.generate();
  let outcome: "ok" | "not_found" | "conflict";
  try {
    outcome = await deps.store.rotateToken(id, g.publicId, g.secretHash);
  } catch {
    return fail("database_error", "Could not rotate the token. The old token is still active.");
  }
  if (outcome === "not_found") return notFound();
  if (outcome === "conflict") {
    return fail(
      "conflict",
      "Another change finished first. The old token is still active; rotate again.",
    );
  }
  return { ok: true, token: g.token };
}

export async function resolveRevokeTowerToken(
  rawId: unknown,
  deps: TowerLifecycleDeps,
): Promise<TowerActionResult> {
  const id = idOf(rawId);
  if (!id) return invalidId();
  try {
    const revoked = await deps.store.revokeActiveToken(id);
    if (revoked === 0 && !(await deps.store.repositoryExists(id))) return notFound();
    return { ok: true };
  } catch {
    return fail("database_error", "Could not revoke the token. Try again.");
  }
}

export async function resolveRemoveTowerRepository(
  rawId: unknown,
  deps: TowerLifecycleDeps,
): Promise<TowerActionResult> {
  const id = idOf(rawId);
  if (!id) return invalidId();
  try {
    return (await deps.store.deleteRepository(id)) ? { ok: true } : notFound();
  } catch {
    return fail("database_error", "Could not remove the repository. Try again.");
  }
}

export async function resolveSetTowerStaleThreshold(
  rawId: unknown,
  rawHours: unknown,
  deps: TowerLifecycleDeps,
): Promise<TowerActionResult> {
  const id = idOf(rawId);
  if (!id) return invalidId();
  const v = validateTowerStaleThreshold(rawHours);
  if (!v.ok) {
    return fail(
      "invalid_threshold",
      `Enter a whole number of hours from ${TOWER_STALE_THRESHOLD_MIN} to ${TOWER_STALE_THRESHOLD_MAX}, or clear it to use the default.`,
    );
  }
  try {
    return (await deps.store.setStaleThreshold(id, v.value)) ? { ok: true } : notFound();
  } catch {
    return fail("database_error", "Could not save the threshold. Try again.");
  }
}
