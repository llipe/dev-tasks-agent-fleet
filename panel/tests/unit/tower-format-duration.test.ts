import { describe, expect, it } from "vitest";

import { mulberry32, testSeed } from "../helpers/prng";
import { formatTowerDuration, towerSecondsBetween } from "@/lib/tower/format-duration";
import {
  towerIssueElapsedSeconds,
  towerIssueTicks,
  towerIssueWaitingSeconds,
  towerWaveElapsedSeconds,
  towerWaveOldestOpenSeconds,
  type TowerIssueTimes,
  type TowerWaveTimes,
} from "@/lib/tower/metrics";

/**
 * Layer 1 — S-231 (#499): the Control Tower duration text (DESIGN §7.2,
 * control-tower D-82) and the pure ticking functions behind elapsed, waiting
 * on you and the wave rollups (D-13, D-34, D-43, D-46, D-87, read contract
 * "Times"). No I/O, no wall clock: every function takes `nowMs`.
 *
 * Test plan `workstream/test-plan-control-tower-wave-b.md` v1.2 §3.3 (FMT-U):
 * TC-231-01, -02, -03, -15; §6 EC-36, EC-43, EC-45, EC-48; §7 RT-12.
 */

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

describe("formatTowerDuration (D-82)", () => {
  it("TC-231-01: the story's examples", () => {
    const cases: [number, string][] = [
      [0, "< 1m"],
      [59, "< 1m"],
      [60, "1m"],
      [960, "16m"],
      [3_599, "59m"],
      [34_500, "9h 35m"],
      [273_600, "3d 4h"],
    ];
    for (const [s, text] of cases) expect(formatTowerDuration(s), `${s}s`).toBe(text);
  });

  it("TC-231-02: floored, never rounded; the zero second component is kept", () => {
    const cases: [number, string][] = [
      [3_600, "1h 0m"],
      [5_999, "1h 39m"],
      [86_399, "23h 59m"],
      [86_400, "1d 0h"],
      [2_592_000, "30d 0h"],
      [34_560_000, "400d 0h"],
    ];
    for (const [s, text] of cases) expect(formatTowerDuration(s), `${s}s`).toBe(text);
  });

  it("TC-231-03: no negative or non-finite text; a fraction is floored", () => {
    expect(formatTowerDuration(-1)).toBeNull();
    expect(formatTowerDuration(Number.NaN)).toBeNull();
    expect(formatTowerDuration(Number.POSITIVE_INFINITY)).toBeNull();
    expect(formatTowerDuration(59.9)).toBe("< 1m");
    expect(formatTowerDuration(119.99)).toBe("1m");
  });

  it("EC-43: a `null` gap (a negative gap arrives as `null`) has no text", () => {
    expect(formatTowerDuration(null)).toBeNull();
    expect(formatTowerDuration(undefined)).toBeNull();
  });

  it("RT-12: 10,000 integers in [0, 10^8] match the form and order (seed 231012)", () => {
    const seed = testSeed(231012);
    const rand = mulberry32(seed);
    const FORM = /^(< 1m|\d+m|\d+h \d+m|\d+d \d+h)$/;
    /** The text back to seconds, at the precision it shows. */
    const back = (t: string): number => {
      if (t === "< 1m") return 0;
      const [a, b] = t.split(" ");
      const n = (x: string) => Number.parseInt(x, 10);
      if (t.endsWith("h") && t.includes("d")) return n(a!) * 86_400 + n(b!) * 3_600;
      if (t.includes("h")) return n(a!) * 3_600 + n(b!) * 60;
      return n(a!) * 60;
    };
    const values = Array.from({ length: 10_000 }, () => Math.floor(rand() * 1e8)).sort(
      (x, y) => x - y,
    );
    let prev = -1;
    values.forEach((s, iter) => {
      const msg = `RT-12 seed=${seed} iteration=${iter} input=${s}`;
      const text = formatTowerDuration(s);
      expect(text, msg).not.toBeNull();
      expect(text!, msg).toMatch(FORM);
      expect(text!.length, msg).toBeLessThanOrEqual(9);
      const shown = back(text!);
      expect(shown, msg).toBeLessThanOrEqual(s); // floored: never more than has passed
      expect(shown, msg).toBeGreaterThanOrEqual(prev); // non-decreasing in the input
      prev = shown;
    });
  });
});

describe("towerSecondsBetween: ticking from an anchor", () => {
  it("whole seconds from an ISO anchor to a clock", () => {
    expect(towerSecondsBetween(ago(125), NOW)).toBe(125);
    expect(towerSecondsBetween(new Date(NOW - 1_999).toISOString(), NOW)).toBe(1);
  });

  it("TC-231-15 / EC-48 / EC-45: a future anchor clamps to 0; 30 days back is 30d 0h", () => {
    const future = new Date(NOW + 3 * 60_000).toISOString();
    expect(towerSecondsBetween(future, NOW)).toBe(0);
    expect(formatTowerDuration(towerSecondsBetween(future, NOW))).toBe("< 1m");
    expect(formatTowerDuration(towerSecondsBetween(ago(30 * 86_400), NOW))).toBe("30d 0h");
  });

  it("no anchor, or an unparseable one, is `null` (not 0)", () => {
    expect(towerSecondsBetween(null, NOW)).toBeNull();
    expect(towerSecondsBetween("not a time", NOW)).toBeNull();
  });
});

const issue = (over: Partial<TowerIssueTimes> = {}): TowerIssueTimes => ({
  first_observed_at: null,
  shipped_at: null,
  waiting_seconds: null,
  waiting_since: null,
  ...over,
});

describe("issue times (FR-24, FR-26, FR-30)", () => {
  it("elapsed runs from first seen to now while open, to shipped once shipped", () => {
    expect(towerIssueElapsedSeconds(issue({ first_observed_at: ago(7_200) }), NOW)).toBe(7_200);
    const shipped = issue({
      first_observed_at: "2026-11-20T10:00:00.000Z",
      shipped_at: "2026-11-23T14:00:00.000Z",
    });
    expect(towerIssueElapsedSeconds(shipped, NOW)).toBe(273_600);
    expect(towerIssueElapsedSeconds(shipped, NOW + 600_000)).toBe(273_600);
  });

  it("elapsed is `null` when first seen was not reported", () => {
    expect(towerIssueElapsedSeconds(issue(), NOW)).toBeNull();
    expect(towerIssueElapsedSeconds(issue({ shipped_at: ago(60) }), NOW)).toBeNull();
  });

  it("TC-231-18 (pure): waiting is `null` when no block was ever reported", () => {
    expect(towerIssueWaitingSeconds(issue(), NOW)).toBeNull();
  });

  it("TC-231-19 (pure): a reported 0 with no open block is 0, not `null`", () => {
    expect(towerIssueWaitingSeconds(issue({ waiting_seconds: 0 }), NOW)).toBe(0);
    expect(formatTowerDuration(0)).toBe("< 1m");
  });

  it("TC-231-11 (pure): an open block adds its interval to the closed total", () => {
    const blocked = issue({ waiting_seconds: 120, waiting_since: ago(600) });
    expect(towerIssueWaitingSeconds(blocked, NOW)).toBe(720);
    expect(towerIssueWaitingSeconds(blocked, NOW + 60_000)).toBe(780);
  });

  it("TC-231-22 (pure): waiting on a shipped issue is frozen at shipped_at (D-87)", () => {
    const shipped = issue({
      first_observed_at: "2026-11-20T10:00:00.000Z",
      shipped_at: "2026-11-23T14:00:00.000Z",
      waiting_seconds: 600,
      waiting_since: "2026-11-23T13:00:00.000Z",
    });
    expect(towerIssueWaitingSeconds(shipped, NOW)).toBe(4_200);
    expect(towerIssueWaitingSeconds(shipped, NOW + 600_000)).toBe(4_200);
    expect(formatTowerDuration(towerIssueWaitingSeconds(shipped, NOW))).toBe("1h 10m");
  });

  it("an open block that starts in the future (clock skew) adds nothing", () => {
    const skewed = issue({
      waiting_seconds: 60,
      waiting_since: new Date(NOW + 60_000).toISOString(),
    });
    expect(towerIssueWaitingSeconds(skewed, NOW)).toBe(60);
  });

  it("only an open issue with an anchor ticks; a shipped issue never does (FR-30)", () => {
    expect(towerIssueTicks(issue({ first_observed_at: ago(60) }))).toBe(true);
    expect(towerIssueTicks(issue({ waiting_seconds: 0, waiting_since: ago(60) }))).toBe(true);
    expect(towerIssueTicks(issue())).toBe(false);
    expect(towerIssueTicks(issue({ waiting_seconds: 30 }))).toBe(false);
    expect(
      towerIssueTicks(
        issue({ first_observed_at: ago(600), shipped_at: ago(60), waiting_since: ago(300) }),
      ),
    ).toBe(false);
  });
});

const wave = (over: Partial<TowerWaveTimes> = {}): TowerWaveTimes => ({
  first_observed_at: null,
  shipped_at: null,
  oldest_open_issue_since: null,
  ...over,
});

describe("an unparsable shipped_at: the end is unknown (D-83)", () => {
  it("elapsed and an open block's waiting are `null`, not measured to now; nothing ticks", () => {
    const bad = issue({
      first_observed_at: ago(7_200),
      shipped_at: "garbage",
      waiting_seconds: 120,
      waiting_since: ago(600),
    });
    expect(towerIssueElapsedSeconds(bad, NOW)).toBeNull();
    expect(towerIssueElapsedSeconds(bad, NOW + 600_000)).toBeNull();
    expect(towerIssueWaitingSeconds(bad, NOW)).toBeNull();
    expect(towerIssueTicks(bad)).toBe(false);
  });

  it("with no open block, waiting is still the closed total", () => {
    const bad = issue({ shipped_at: "garbage", waiting_seconds: 120 });
    expect(towerIssueWaitingSeconds(bad, NOW)).toBe(120);
  });

  it("a wave's elapsed is `null`", () => {
    const w = wave({ first_observed_at: ago(7_200), shipped_at: "garbage" });
    expect(towerWaveElapsedSeconds(w, NOW)).toBeNull();
  });
});

describe("wave times (FR-18)", () => {
  it("TC-231-08 (pure): elapsed to now while open; the oldest open issue's age", () => {
    const w = wave({
      first_observed_at: ago(5 * 86_400),
      oldest_open_issue_since: ago(3 * 86_400),
    });
    expect(towerWaveElapsedSeconds(w, NOW)).toBe(5 * 86_400);
    expect(towerWaveOldestOpenSeconds(w, NOW)).toBe(3 * 86_400);
  });

  it("TC-231-09 (pure): a shipped wave stops at shipped_at; no open issue is `null`", () => {
    const w = wave({ first_observed_at: ago(7_200), shipped_at: ago(3_600) });
    expect(towerWaveElapsedSeconds(w, NOW)).toBe(3_600);
    expect(towerWaveElapsedSeconds(w, NOW + 600_000)).toBe(3_600);
    expect(towerWaveOldestOpenSeconds(w, NOW)).toBeNull();
    expect(towerWaveElapsedSeconds(wave(), NOW)).toBeNull();
  });
});
