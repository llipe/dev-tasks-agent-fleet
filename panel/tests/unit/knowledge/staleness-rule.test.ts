import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  STALENESS_MAX_AGE_DAYS,
  STALENESS_MAX_COMMITS_BEHIND,
  guideAgeDays,
  isStaleGuide,
  stalenessAt,
} from "@/lib/knowledge/staleness";

// S-221 (#515) — the staleness rule (spec §8.3, D-11, AC-6, FR-15).
// TC-221-20 executes rows ST-01…ST-11 of test plan §4.6.1; TC-221-25 pins the
// committer date. `warning = ageDays > 30 || commitsBehind > 100`,
// `ageDays = floor(days)`, clamped to ≥ 0 (RF-12).

const NOW = Date.parse("2026-12-01T12:00:00Z");
const H = 3_600_000;
const M = 60_000;
const S = 1_000;
const before = (ms: number) => new Date(NOW - ms).toISOString();

interface Row {
  id: string;
  committedAt: string;
  commitsBehind: number;
  ageDays: number;
  warning: boolean;
}

const ROWS: Row[] = [
  { id: "ST-01", committedAt: before(29 * DAY_MS), commitsBehind: 0, ageDays: 29, warning: false },
  { id: "ST-02", committedAt: before(30 * DAY_MS), commitsBehind: 0, ageDays: 30, warning: false },
  {
    id: "ST-03",
    committedAt: before(30 * DAY_MS + 23 * H + 59 * M + 59 * S),
    commitsBehind: 0,
    ageDays: 30,
    warning: false,
  },
  { id: "ST-04", committedAt: before(31 * DAY_MS), commitsBehind: 0, ageDays: 31, warning: true },
  { id: "ST-05", committedAt: before(0), commitsBehind: 99, ageDays: 0, warning: false },
  { id: "ST-06", committedAt: before(0), commitsBehind: 100, ageDays: 0, warning: false },
  { id: "ST-07", committedAt: before(0), commitsBehind: 101, ageDays: 0, warning: true },
  { id: "ST-08", committedAt: before(31 * DAY_MS), commitsBehind: 101, ageDays: 31, warning: true },
  {
    id: "ST-09",
    committedAt: before(30 * DAY_MS),
    commitsBehind: 100,
    ageDays: 30,
    warning: false,
  },
  { id: "ST-10", committedAt: before(-2 * H), commitsBehind: 0, ageDays: 0, warning: false },
];

describe("TC-221-20 staleness table", () => {
  it("thresholds are 30 days and 100 commits", () => {
    expect(STALENESS_MAX_AGE_DAYS).toBe(30);
    expect(STALENESS_MAX_COMMITS_BEHIND).toBe(100);
    expect(DAY_MS).toBe(86_400_000);
  });

  for (const row of ROWS) {
    it(`${row.id}: age ${row.ageDays} d, ${row.commitsBehind} behind → warning ${row.warning}`, () => {
      const result = stalenessAt(
        {
          guideSha: "a".repeat(40),
          committedAt: row.committedAt,
          commitsBehind: row.commitsBehind,
        },
        NOW,
      );
      expect(result.ageDays).toBe(row.ageDays);
      expect(result.warning).toBe(row.warning);
      expect(result.commitsBehind).toBe(row.commitsBehind);
      expect(result.committedAt).toBe(row.committedAt);
      expect(result.guideSha).toBe("a".repeat(40));
    });
  }

  it("ST-11 an offset is parsed, not dropped (…T23:30:00-05:00 is 04:30 UTC next day)", () => {
    // 2026-10-31T23:30:00-05:00 = 2026-11-01T04:30:00Z.
    const committedAt = "2026-10-31T23:30:00-05:00";
    // Exactly 31 days after the UTC instant: 31 → warning.
    const at31 = Date.parse("2026-12-02T04:30:00Z");
    expect(guideAgeDays(committedAt, at31)).toBe(31);
    // One second earlier: 30 → no warning. Dropping the offset would read
    // 2026-10-31T23:30Z and give 31 here.
    expect(guideAgeDays(committedAt, at31 - 1_000)).toBe(30);
    expect(
      stalenessAt({ guideSha: "b".repeat(40), committedAt, commitsBehind: 0 }, at31 - 1_000)
        .warning,
    ).toBe(false);
  });

  it("ST-10 a future commit date clamps ageDays to 0, never negative (RF-12)", () => {
    expect(guideAgeDays(before(-400 * DAY_MS), NOW)).toBe(0);
    expect(Object.is(guideAgeDays(before(-1), NOW), 0)).toBe(true);
  });

  it("an unparseable date is refused rather than yielding NaN", () => {
    expect(() => guideAgeDays("not a date", NOW)).toThrow(RangeError);
  });
});

describe("isStaleGuide", () => {
  it("is strict on both bounds", () => {
    expect(isStaleGuide(30, 100)).toBe(false);
    expect(isStaleGuide(31, 0)).toBe(true);
    expect(isStaleGuide(0, 101)).toBe(true);
  });
});

describe("TC-221-25 committer date, not author date", () => {
  it("author 40 days, committer 10 days → ageDays 10 (the caller passes the committer date)", () => {
    // stalenessAt is given the committer date; the L2 test (staleness.test.ts)
    // proves the reader extracts commit.committer.date, not commit.author.date.
    expect(
      stalenessAt(
        { guideSha: "c".repeat(40), committedAt: before(10 * DAY_MS), commitsBehind: 0 },
        NOW,
      ).ageDays,
    ).toBe(10);
  });
});
