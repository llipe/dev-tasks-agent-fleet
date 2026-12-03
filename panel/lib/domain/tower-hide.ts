/**
 * S-230 (#498) — the pure core of the hide and unhide Server Actions (spec
 * §6.2 hidden items, FR-28, D-58, D-60, D-73, D-85).
 *
 * The owner hides a PRD, a wave or an issue that was abandoned; hiding sets
 * the item's own `hidden_at`, unhiding clears it, and nothing is ever deleted.
 * Each item keeps its own flag, so unhiding a PRD does not unhide a wave or an
 * issue that was hidden on its own (D-85). The read module hides everything
 * under a hidden PRD or wave.
 *
 * The page knows the repository's id and each item's contract keys (a PRD's
 * `slug`, a wave's `prd_slug` and `key`, an issue's `number`), so those are
 * the inputs. Both are validated here before the store is called; the store
 * (`public.tower_set_hidden`) matches the item inside that repository only,
 * so an item of another repository is `not_found` (SN-19), and bumps the
 * repository's change marker in the same transaction (D-85).
 *
 * Imports nothing server-only.
 */

import { MAX_INTEGER } from "@/lib/tower/contract";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The contract's cap on a PRD slug and a wave key (spec §6.1.1). */
const KEY_MAX = 100;

export type TowerHideTarget =
  | { kind: "prd"; slug: string }
  | { kind: "wave"; prd_slug: string; key: string }
  | { kind: "issue"; number: number };

export type TowerHideErrorCode = "invalid_id" | "invalid_target" | "not_found" | "database_error";
export type TowerHideResult =
  | { ok: true }
  | { ok: false; code: TowerHideErrorCode; message: string };

export interface TowerHideStore {
  /**
   * Set (`hidden` true) or clear the target's own `hidden_at` and bump the
   * repository's change marker, in one transaction. `not_found` when the
   * repository or the item in it does not exist; nothing changes then.
   */
  setHidden(
    repositoryId: string,
    target: TowerHideTarget,
    hidden: boolean,
  ): Promise<"ok" | "not_found">;
}

const isKey = (v: unknown): v is string =>
  typeof v === "string" && v.length >= 1 && v.length <= KEY_MAX;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A clean target, or null when `raw` is not one. Extra keys are dropped. */
export function parseTowerHideTarget(raw: unknown): TowerHideTarget | null {
  if (!isObject(raw)) return null;
  switch (raw.kind) {
    case "prd":
      return isKey(raw.slug) ? { kind: "prd", slug: raw.slug } : null;
    case "wave":
      return isKey(raw.prd_slug) && isKey(raw.key)
        ? { kind: "wave", prd_slug: raw.prd_slug, key: raw.key }
        : null;
    case "issue":
      return typeof raw.number === "number" &&
        Number.isInteger(raw.number) &&
        raw.number >= 1 &&
        raw.number <= MAX_INTEGER
        ? { kind: "issue", number: raw.number }
        : null;
    default:
      return null;
  }
}

const fail = (code: TowerHideErrorCode, message: string): TowerHideResult => ({
  ok: false,
  code,
  message,
});

export async function resolveSetTowerHidden(
  rawId: unknown,
  rawTarget: unknown,
  hidden: boolean,
  deps: { store: TowerHideStore },
): Promise<TowerHideResult> {
  if (typeof rawId !== "string" || !UUID.test(rawId)) {
    return fail("invalid_id", "Unknown repository.");
  }
  const target = parseTowerHideTarget(rawTarget);
  if (target === null || typeof hidden !== "boolean") {
    return fail("invalid_target", "Unknown item.");
  }
  try {
    const outcome = await deps.store.setHidden(rawId.toLowerCase(), target, hidden);
    return outcome === "ok"
      ? { ok: true }
      : fail("not_found", "This item is no longer reported for this repository.");
  } catch {
    return fail(
      "database_error",
      hidden ? "Could not hide the item." : "Could not unhide the item.",
    );
  }
}
