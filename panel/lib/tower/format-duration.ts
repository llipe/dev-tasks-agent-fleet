/**
 * S-231 (#499) — the Control Tower duration text (DESIGN §7.2, control-tower
 * D-82), used for step gaps, elapsed, waiting on you and the wave rollups.
 *
 * - `< 1m` for 0–59 seconds;
 * - `Nm` under an hour, `Nh Mm` under a day, `Nd Hh` from one day;
 * - two components at most, the second kept when zero (`1h 0m`, `1d 0h`);
 * - every unit floored, never rounded, so a value never reads as more time
 *   than has passed.
 *
 * A negative, non-finite or missing value has no text (`null`): a `null` gap
 * draws no label (§3.11), and the caller decides what an unreported value
 * reads as (D-83). Pure and client-safe: it imports nothing.
 */

const MINUTE = 60;
const HOUR = 3_600;
const DAY = 86_400;

/** `seconds` in the D-82 form, or null when it is not a duration. */
export function formatTowerDuration(seconds: number | null | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
  const s = Math.floor(seconds);
  if (s < MINUTE) return "< 1m";
  if (s < HOUR) return `${Math.floor(s / MINUTE)}m`;
  if (s < DAY) return `${Math.floor(s / HOUR)}h ${Math.floor((s % HOUR) / MINUTE)}m`;
  return `${Math.floor(s / DAY)}d ${Math.floor((s % DAY) / HOUR)}h`;
}

/**
 * Whole seconds from an anchor (an ISO timestamp from the read contract) to a
 * clock in epoch milliseconds: the open-ended durations the page ticks
 * (read contract "Times"). An anchor in the future, as clock skew allows
 * (D-47), clamps to 0, never a negative. No anchor, or one that does not
 * parse, is `null`.
 */
export function towerSecondsBetween(fromIso: string | null, toMs: number): number | null {
  if (fromIso === null) return null;
  const from = Date.parse(fromIso);
  if (Number.isNaN(from)) return null;
  return Math.max(0, Math.floor((toMs - from) / 1000));
}
