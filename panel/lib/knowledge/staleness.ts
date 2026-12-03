/**
 * The field-guide staleness rule (S-221 / #515; spec §8.3, D-11, FR-15).
 *
 * `warning = ageDays > 30 || commitsBehind > 100` — 30 days and 100 commits
 * are not warnings (AC-6). Age runs from the guide commit's committer date to
 * the request time, in whole days (floor).
 *
 * A committer date in the future (clock skew, a rewritten commit) clamps the
 * age to 0, never negative (RF-12, ST-10).
 *
 * The reader caches only the commit facts (`GuideCommitFacts`) per
 * `(repoId, headSha)`; `stalenessAt` derives `ageDays` and `warning` on every
 * request, so the age warning appears while HEAD stays put (DF-12).
 *
 * The warning is advisory: it changes a flag and nothing else (BR-5).
 */

export const DAY_MS = 86_400_000;
export const STALENESS_MAX_AGE_DAYS = 30;
export const STALENESS_MAX_COMMITS_BEHIND = 100;

/** What the reader learns from GitHub and caches per `(repoId, headSha)`. */
export interface GuideCommitFacts {
  /** The last commit touching `docs/field-guide/` reachable from HEAD. */
  guideSha: string;
  /** That commit's committer date, as GitHub sent it (ISO 8601, offset kept). */
  committedAt: string;
  /** `ahead_by` of `compare/{guideSha}...{headSha}`. */
  commitsBehind: number;
}

export interface Staleness extends GuideCommitFacts {
  ageDays: number;
  warning: boolean;
}

/** Whole days from `committedAt` to `nowMs`, floored, clamped to ≥ 0. */
export function guideAgeDays(committedAt: string, nowMs: number): number {
  const committedMs = Date.parse(committedAt);
  if (!Number.isFinite(committedMs)) throw new RangeError("committedAt is not a date");
  const days = Math.floor((nowMs - committedMs) / DAY_MS);
  return days > 0 ? days : 0;
}

export function isStaleGuide(ageDays: number, commitsBehind: number): boolean {
  return ageDays > STALENESS_MAX_AGE_DAYS || commitsBehind > STALENESS_MAX_COMMITS_BEHIND;
}

/** The staleness of cached commit facts as seen at `nowMs`. */
export function stalenessAt(facts: GuideCommitFacts, nowMs: number): Staleness {
  const ageDays = guideAgeDays(facts.committedAt, nowMs);
  return {
    guideSha: facts.guideSha,
    committedAt: facts.committedAt,
    ageDays,
    commitsBehind: facts.commitsBehind,
    warning: isStaleGuide(ageDays, facts.commitsBehind),
  };
}
