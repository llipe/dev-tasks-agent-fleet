/**
 * The field-guide staleness label text (S-226 / issue 520; spec §10, FR-15, DF-44).
 *
 * Client-safe and pure. The numbers come from the server's `staleness()`
 * (S-221) and are rendered as given: this module never applies the warning
 * rule (CT-10), it only words the numbers.
 *
 * DF-44, pinned: `1 day` and `1 commit` are singular; every other count,
 * zero included, is plural (`0 days ago · 0 commits behind` for a guide at
 * HEAD). A count that is not a finite, non-negative number renders as `0`, so
 * the label never shows `NaN`, `undefined` or a negative number.
 */

function count(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function stalenessLabelText(ageDays: number, commitsBehind: number): string {
  const days = count(ageDays);
  const commits = count(commitsBehind);
  return `Updated ${days} ${days === 1 ? "day" : "days"} ago · ${commits} ${
    commits === 1 ? "commit" : "commits"
  } behind`;
}

/**
 * An ISO 8601 instant in the DESIGN.md §7.1 absolute UTC form,
 * `YYYY-MM-DD HH:MM:SS UTC`, or `null` when it does not parse.
 */
export function formatUtcInstant(iso: string): string | null {
  const ms = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(ms)) return null;
  const text = new Date(ms).toISOString();
  return `${text.slice(0, 10)} ${text.slice(11, 19)} UTC`;
}
