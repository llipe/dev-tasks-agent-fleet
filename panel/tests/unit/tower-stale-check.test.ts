import { describe, expect, it } from "vitest";

import {
  TOWER_LIST_REREAD_MS,
  TOWER_STALE_CHECK_MAX_MS,
  TOWER_STALE_CHECK_SKEW_MS,
  towerStaleCheckDelayMs,
} from "@/lib/tower/live";
import type { RepositorySummary } from "@/lib/tower/read";
import { towerShowsStale } from "@/lib/tower/ui";

// Layer 1 — S-233 (#501) fix round. DR-1: an open page with a healthy stream
// and no pushes must still see a repository go stale. The page never decides
// staleness (TC-233-05): it only schedules one read of the list at the
// earliest moment the contract could flip a repository's flag, and the
// server's answer decides. DR-3: the header counts with the same rule as the
// pill (`towerShowsStale`).

const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-30T12:00:00.000Z");

function s(over: Partial<RepositorySummary> = {}): RepositorySummary {
  return {
    full_name: "acme/console",
    prd_count: 1,
    open_issue_count: 1,
    issue_count: 1,
    last_accepted_at: new Date(NOW - 23 * HOUR).toISOString(),
    last_received_at: null,
    last_push_outcome: "accepted",
    rejected_since: null,
    held_events: 0,
    has_open_work: true,
    stale: false,
    stale_threshold_hours: 24,
    threshold_source: "default",
    pushes_last_day: { accepted: 1, rejected: 0 },
    ...over,
  };
}

describe("towerStaleCheckDelayMs (DR-1)", () => {
  it("the earliest crossing, plus one second", () => {
    const d = towerStaleCheckDelayMs(
      [
        s({ full_name: "a/a" }),
        s({
          full_name: "b/b",
          last_accepted_at: new Date(NOW - 30 * 60_000).toISOString(),
          stale_threshold_hours: 1,
        }),
      ],
      NOW,
    );
    expect(d).toBe(30 * 60_000 + 1_000);
  });

  it.each([
    ["already stale", s({ stale: true })],
    ["no open work", s({ has_open_work: false })],
    ["never accepted", s({ last_accepted_at: null })],
    ["an unparsable time", s({ last_accepted_at: "not a time" })],
  ])("no check when nothing can cross: %s", (_, x) => {
    expect(towerStaleCheckDelayMs([x], NOW)).toBeNull();
    expect(towerStaleCheckDelayMs([], NOW)).toBeNull();
  });

  it("at least one second", () => {
    const d = towerStaleCheckDelayMs(
      [s({ last_accepted_at: new Date(NOW - 24 * HOUR + 10).toISOString() })],
      NOW,
    );
    expect(d).toBe(1_010);
  });

  it("a crossing already past by this clock (the server disagrees) backs off, never a tight loop", () => {
    const d = towerStaleCheckDelayMs(
      [s({ last_accepted_at: new Date(NOW - 25 * HOUR).toISOString() })],
      NOW,
    );
    expect(d).toBe(TOWER_STALE_CHECK_SKEW_MS);
    expect(TOWER_STALE_CHECK_SKEW_MS).toBeGreaterThanOrEqual(10_000);
  });

  it("never beyond 24 hours (setTimeout's range)", () => {
    const d = towerStaleCheckDelayMs(
      [s({ last_accepted_at: new Date(NOW).toISOString(), stale_threshold_hours: 720 })],
      NOW,
    );
    expect(d).toBe(TOWER_STALE_CHECK_MAX_MS);
    expect(TOWER_STALE_CHECK_MAX_MS).toBe(24 * HOUR);
  });

  it("the slow re-read of the list is ten minutes", () => {
    expect(TOWER_LIST_REREAD_MS).toBe(10 * 60_000);
  });
});

describe("towerShowsStale (DR-3): the pill's rule, shared with the header", () => {
  it.each([
    [true, s({ stale: true })],
    [false, s({ stale: false })],
    [false, s({ stale: true, last_accepted_at: null })],
  ])("%s", (expected, x) => {
    expect(towerShowsStale(x)).toBe(expected);
  });
});
