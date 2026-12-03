/**
 * S-231 (#499) — the times an issue or wave row shows, from the read contract's
 * anchors and a clock (spec §8.3, FR-18, FR-24, FR-26, FR-30). The read module
 * sends open-ended durations as anchors (`first_observed_at`, `waiting_since`)
 * so the page can tick them; these functions turn an anchor and `nowMs` into
 * whole seconds. They decide nothing the contract has not: rework, counts and
 * the closed waiting total are the contract's numbers (D-20, D-34).
 *
 * `null` means "not reported" (D-83), never 0: elapsed with no
 * `first_observed_at`, waiting with no block ever reported. Pure and
 * client-safe: it imports types only.
 */

import { towerSecondsBetween } from "./format-duration";
import type { Issue, Wave } from "./read";

/** The issue fields the times are computed from. */
export type TowerIssueTimes = Pick<
  Issue,
  "first_observed_at" | "shipped_at" | "waiting_seconds" | "waiting_since"
>;

/** The wave fields the times are computed from. */
export type TowerWaveTimes = Pick<
  Wave,
  "first_observed_at" | "shipped_at" | "oldest_open_issue_since"
>;

/**
 * The end of an item's clock: its ship time when shipped, else now. A
 * `shipped_at` that does not parse leaves the end unknown (`null`): the value
 * it bounds is not reported (D-83) rather than measured to now, and a shipped
 * item never ticks, so it cannot appear to move.
 */
function endMs(shippedAt: string | null, nowMs: number): number | null {
  if (shippedAt === null) return nowMs;
  const t = Date.parse(shippedAt);
  return Number.isNaN(t) ? null : t;
}

/** First seen to shipped, or to now while open (FR-24). `null`: first seen not reported. */
export function towerIssueElapsedSeconds(issue: TowerIssueTimes, nowMs: number): number | null {
  const end = endMs(issue.shipped_at, nowMs);
  return end === null ? null : towerSecondsBetween(issue.first_observed_at, end);
}

/**
 * Waiting on the owner (FR-26): the closed total plus the open interval, which
 * runs to now, or stops at `shipped_at` once the issue shipped (D-87).
 * `null` when no block on the owner was ever reported, or when a block is open
 * and the end is unknown (an unparsable `shipped_at`).
 */
export function towerIssueWaitingSeconds(issue: TowerIssueTimes, nowMs: number): number | null {
  if (issue.waiting_seconds === null && issue.waiting_since === null) return null;
  const closed = issue.waiting_seconds ?? 0;
  if (issue.waiting_since === null) return closed;
  const end = endMs(issue.shipped_at, nowMs);
  if (end === null) return null;
  return closed + (towerSecondsBetween(issue.waiting_since, end) ?? 0);
}

/** An open issue with an anchor ticks; a shipped issue never does (FR-30, D-87). */
export function towerIssueTicks(issue: TowerIssueTimes): boolean {
  return (
    issue.shipped_at === null && (issue.first_observed_at !== null || issue.waiting_since !== null)
  );
}

/** A wave's first seen to shipped, or to now while open (FR-18). */
export function towerWaveElapsedSeconds(wave: TowerWaveTimes, nowMs: number): number | null {
  const end = endMs(wave.shipped_at, nowMs);
  return end === null ? null : towerSecondsBetween(wave.first_observed_at, end);
}

/** The age of the wave's oldest open issue; `null` when no issue is open (D-83). */
export function towerWaveOldestOpenSeconds(wave: TowerWaveTimes, nowMs: number): number | null {
  return towerSecondsBetween(wave.oldest_open_issue_since, nowMs);
}
