/**
 * S-226 (#494) — the pure logic behind the `/tower` page (spec §10.2): the
 * client-side name check, the stale threshold field, the message for every
 * typed Server Action result, and the CLI line of the show-once reveal.
 *
 * Client-safe: it imports nothing server-only. The name and threshold checks
 * are the same functions the Server Actions run (`tower-repository-save.ts`),
 * so the browser's verdict always equals the server's (D-50).
 */

import {
  normalizeTowerRepositoryName,
  validateTowerStaleThreshold,
  TOWER_STALE_THRESHOLD_MAX,
  TOWER_STALE_THRESHOLD_MIN,
  type TowerErrorCode,
} from "@/lib/domain/tower-repository-save";
import type { TowerHideErrorCode } from "@/lib/domain/tower-hide";
import type { RoadmapStatus } from "@/lib/tower/names";
import type { RepositorySummary } from "@/lib/tower/read";

/** A repository on the page: its read-contract summary plus the id the actions take. */
export interface TowerRepositoryView {
  id: string;
  summary: RepositorySummary;
}

const MESSAGES: Record<TowerErrorCode, string> = {
  invalid_name: "Invalid name. Use owner/name: letters, digits, and _ . - only.",
  already_registered: "Already registered. This repository is already in the Control Tower.",
  invalid_id: "Unknown repository. Reload the page and try again.",
  not_found: "This repository is no longer registered. Reload the page.",
  invalid_threshold: `Enter a whole number of hours from ${TOWER_STALE_THRESHOLD_MIN} to ${TOWER_STALE_THRESHOLD_MAX}, or use the default.`,
  conflict: "Another change finished first. The old token is still active; rotate again.",
  database_error: "Could not register the repository. Try again.",
  rollback_failed:
    "The repository was created without a token and could not be cleaned up. Remove it, then register it again.",
};

/** Which action failed: only a database error's wording depends on it. */
export type TowerAction = "register" | "rotate" | "revoke" | "remove" | "threshold";

const DATABASE_ERROR: Record<TowerAction, string> = {
  register: MESSAGES.database_error,
  rotate: "Could not rotate the token. The old token is still active. Try again.",
  revoke: "Could not revoke the token. Try again.",
  remove: "Could not remove the repository. Try again.",
  threshold: "Could not save the threshold. Try again.",
};

/** The message the page shows for a failed action. Never the server's raw text. */
export function towerErrorMessage(code: TowerErrorCode, action: TowerAction = "register"): string {
  if (code === "database_error") return DATABASE_ERROR[action];
  return MESSAGES[code] ?? DATABASE_ERROR[action];
}

/** Trim, lowercase and check an `owner/name`, exactly as the register action does. */
export function checkTowerRepositoryName(
  raw: string,
): { ok: true; name: string } | { ok: false; message: string } {
  const name = normalizeTowerRepositoryName(raw);
  return name === null ? { ok: false, message: MESSAGES.invalid_name } : { ok: true, name };
}

const hours = (n: number) => `${n} hour${n === 1 ? "" : "s"}`;

/** "24 hours, default" or "48 hours, this repository" (D-29). */
export function towerThresholdInEffect(
  s: Pick<RepositorySummary, "stale_threshold_hours" | "threshold_source">,
): string {
  return `${hours(s.stale_threshold_hours)}, ${
    s.threshold_source === "repository" ? "this repository" : "default"
  }`;
}

/**
 * The threshold field's text → what to submit. Empty means "use the default"
 * (null). Anything else must be a whole number 1–720, written as plain digits.
 */
export function parseTowerThresholdInput(
  raw: string,
): { ok: true; value: number | null } | { ok: false; message: string } {
  const text = raw.trim();
  if (text === "") return { ok: true, value: null };
  if (!/^\d+$/.test(text)) return { ok: false, message: MESSAGES.invalid_threshold };
  const v = validateTowerStaleThreshold(Number(text));
  return v.ok ? { ok: true, value: v.value } : { ok: false, message: MESSAGES.invalid_threshold };
}

/** What the empty states show in place of a token they never have. */
export const TOKEN_PLACEHOLDER = "<token>";

/**
 * The exact `dev-tasks tower login` line: the reveal shows it with the real
 * token, the empty states with `TOKEN_PLACEHOLDER`. The only place it is built.
 */
export function towerLoginLine(origin: string, token: string): string {
  const url = origin.replace(/\/+$/, "") || "<panel-url>";
  return `dev-tasks tower login --url ${url} --token ${token}`;
}

// ---------------------------------------------------------------------------
// S-230 (#498) — the hierarchy's text
// ---------------------------------------------------------------------------

/** `1 PRD`, `2 PRDs`, `0 issues`: a reported count is always a number. */
export function towerCount(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A PRD's roadmap status as the page shows it (spec §5.2 `roadmap_status`). */
export const TOWER_PRD_STATUS_LABEL: Record<RoadmapStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  done: "Done",
};

const HIDE_MESSAGES: Record<TowerHideErrorCode, (hidden: boolean) => string> = {
  invalid_id: () => MESSAGES.invalid_id,
  invalid_target: () => "Unknown item. Reload the page and try again.",
  not_found: () => "This item is no longer reported for this repository. Reload the page.",
  database_error: (hidden) => `Could not ${hidden ? "hide" : "unhide"} the item. Try again.`,
};

/** The message for a failed hide or unhide. Never the server's raw text. */
export function towerHideErrorMessage(code: TowerHideErrorCode, hidden: boolean): string {
  return (HIDE_MESSAGES[code] ?? HIDE_MESSAGES.database_error)(hidden);
}

/** The message for a tree request that failed, by HTTP status (0: no response). */
export function towerTreeErrorMessage(status: number): string {
  if (status === 401) return "Your session has ended. Sign in again to load the hierarchy.";
  if (status === 404) return "This repository is no longer registered. Reload the page.";
  return "Could not load the hierarchy. Try again.";
}

// ---------------------------------------------------------------------------
// S-232 (#500) — live updates
// ---------------------------------------------------------------------------

/** The banner while the stream is down (S-232-AC-6, D-24). */
export const TOWER_LIVE_PAUSED =
  "Live updates paused. Checking for changes every 30 seconds; the page reconnects when it can.";

/** The page-level message when a read answers 401 (D-86, EC-54). */
export const TOWER_SESSION_ENDED = "Your session has ended, so this page has stopped updating.";

/**
 * The message for a live refetch that failed while the block keeps its last
 * good data (S-232-AC-5), by HTTP status (0: no response or an unreadable
 * body). A 404 shows the repository as removed (D-86, EC-53).
 */
export function towerRefreshErrorMessage(status: number): string {
  if (status === 404) return "This repository is no longer registered. Reload the page.";
  if (status === 401) return "Your session has ended. Sign in again to refresh.";
  return "Could not refresh this repository. Showing the last data received.";
}

/**
 * S-233 (#501): a repository is drawn stale, and counted stale in the page
 * header, when the contract says `stale` and it has an accepted push: the
 * never-pushed empty state wins over stale (FR-32). One rule for both (DR-3).
 */
export function towerShowsStale(s: { stale: boolean; last_accepted_at: string | null }): boolean {
  return s.stale && s.last_accepted_at !== null;
}
