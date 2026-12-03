import { describe, expect, it } from "vitest";

import { validatePush } from "@/lib/tower/contract";
import { mulberry32 } from "../helpers/prng";
import {
  TOWER_TIMING_CEILING_FACTOR,
  TOWER_TIMING_TARGETS_MS,
  formatTimingReport,
  percentile,
  summarizeTiming,
  timingVerdict,
} from "../helpers/tower-timing";
import {
  TOWER_TIMING_ISSUES,
  TOWER_TIMING_SEED,
  TOWER_TIMING_SNAPSHOT_ISSUES,
  timingEvent,
  timingSnapshot,
  timingWindow,
} from "../helpers/tower-timing-fixture";

// Layer 1 — S-234 (#502): the pure half of the Wave B timing report.
// `tests/integration/tower-timing.test.ts` measures; this file pins the
// arithmetic, the verdict, the report text and the generated fixture.
//
// Test plan: workstream/test-plan-control-tower-wave-b.md §3.6 TC-234-05 (the
// formatter: over, at and under each target; stable lines), TC-234-04's
// "missing, NaN or zero samples fails" rule, and TC-234-03's generated
// fixture (seed 234003) as a valid contract-v1 push. Spec §11 targets.

const NOW = Date.parse("2026-12-03T12:00:00Z");

describe("TC-234-05: the timing verdict and report", () => {
  it("spec §11 targets: event 300 ms, 200-issue snapshot 1 s, 500-issue tree read 500 ms", () => {
    expect(TOWER_TIMING_TARGETS_MS).toEqual({
      ingestEvent: 300,
      ingestSnapshot: 1_000,
      treeRead: 500,
    });
  });

  it.each(Object.entries(TOWER_TIMING_TARGETS_MS))(
    "%s: over, at and under the target read over, within, within",
    (_name, target) => {
      expect(timingVerdict(target + 0.1, target)).toBe("over");
      expect(timingVerdict(target, target)).toBe("within");
      expect(timingVerdict(target - 0.1, target)).toBe("within");
    },
  );

  it("percentile is nearest-rank on the sorted samples, whatever their order", () => {
    const samples = [50, 10, 40, 20, 30];
    expect(percentile(samples, 50)).toBe(30);
    expect(percentile(samples, 95)).toBe(50);
    expect(percentile([7], 95)).toBe(7);
    const twenty = Array.from({ length: 20 }, (_, i) => 20 - i); // 20..1
    expect(percentile(twenty, 95)).toBe(19);
    expect(percentile(twenty, 50)).toBe(10);
    expect(samples).toEqual([50, 10, 40, 20, 30]); // not sorted in place
  });

  it("TC-234-04: a measure with no samples, NaN, Infinity or a negative sample is refused", () => {
    expect(() => summarizeTiming({ name: "x", targetMs: 300, samples: [] })).toThrow(/no samples/);
    expect(() => summarizeTiming({ name: "x", targetMs: 300, samples: [1, Number.NaN] })).toThrow(
      /not a finite/,
    );
    expect(() =>
      summarizeTiming({ name: "x", targetMs: 300, samples: [1, Number.POSITIVE_INFINITY] }),
    ).toThrow(/not a finite/);
    expect(() => summarizeTiming({ name: "x", targetMs: 300, samples: [-1] })).toThrow(
      /not a finite/,
    );
  });

  it("summarizes a measure with n, p50, p95, the target, the verdict and the ceiling", () => {
    const row = summarizeTiming({
      name: "ingest event",
      targetMs: 300,
      samples: [100, 120, 400, 90, 110],
    });
    expect(row).toEqual({
      name: "ingest event",
      n: 5,
      p50Ms: 110,
      p95Ms: 400,
      targetMs: 300,
      verdict: "over",
      ceilingMs: 300 * TOWER_TIMING_CEILING_FACTOR,
    });
  });

  it("the report has one stable, fixed-width line per measure", () => {
    const rows = [
      summarizeTiming({ name: "ingest event", targetMs: 300, samples: [12.34, 56.78] }),
      summarizeTiming({ name: "ingest snapshot (200)", targetMs: 1_000, samples: [1_000] }),
      summarizeTiming({ name: "tree read (500)", targetMs: 500, samples: [501.25] }),
    ];
    const report = formatTimingReport(rows);
    expect(report).toBe(formatTimingReport(rows));
    expect(report.split("\n")).toEqual([
      "tower timing report (spec §11; reported against the target, gated only at 5x)",
      "measure                | n   |  p50 ms |  p95 ms | target ms | verdict",
      "ingest event           | 2   |    12.3 |    56.8 |       300 | within",
      "ingest snapshot (200)  | 1   |  1000.0 |  1000.0 |      1000 | within",
      "tree read (500)        | 1   |   501.3 |   501.3 |       500 | over",
    ]);
  });
});

describe("TC-234-03: the generated 500-issue fixture (seed 234003)", () => {
  it("windows of 200 issues cover all 500 within the first four snapshots", () => {
    expect(TOWER_TIMING_SEED).toBe(234003);
    expect(TOWER_TIMING_ISSUES).toBe(500);
    expect(TOWER_TIMING_SNAPSHOT_ISSUES).toBe(200);
    const seen = new Set<number>();
    for (let k = 0; k < 4; k += 1) {
      const w = timingWindow(k);
      expect(w).toHaveLength(200);
      expect(new Set(w).size).toBe(200);
      for (const n of w) {
        expect(n).toBeGreaterThanOrEqual(1);
        expect(n).toBeLessThanOrEqual(500);
        seen.add(n);
      }
    }
    expect(seen.size).toBe(500);
  });

  it("every snapshot and event is a valid contract-v1 push under 1 MiB", () => {
    const rng = mulberry32(TOWER_TIMING_SEED);
    for (let k = 0; k < 20; k += 1) {
      const snap = timingSnapshot({ repository: "s234/timing", rng, nowMs: NOW, window: k });
      const text = JSON.stringify(snap);
      expect(Buffer.byteLength(text)).toBeLessThan(1_048_576);
      const r = validatePush(JSON.parse(text), { now: new Date(NOW), pushRetentionDays: 30 });
      expect(r.ok, JSON.stringify(r.ok ? null : r.errors)).toBe(true);
      expect((snap.issues as unknown[]).length).toBe(200);
    }
    for (let k = 0; k < 50; k += 1) {
      const ev = timingEvent({ repository: "s234/timing", rng, nowMs: NOW });
      const r = validatePush(ev, { now: new Date(NOW), pushRetentionDays: 30 });
      expect(r.ok, JSON.stringify(r.ok ? null : r.errors)).toBe(true);
    }
  });

  it("is reproducible from the seed (same seed, same issues)", () => {
    const a = timingSnapshot({
      repository: "s234/timing",
      rng: mulberry32(TOWER_TIMING_SEED),
      nowMs: NOW,
      window: 0,
    });
    const b = timingSnapshot({
      repository: "s234/timing",
      rng: mulberry32(TOWER_TIMING_SEED),
      nowMs: NOW,
      window: 0,
    });
    expect(a.issues).toEqual(b.issues);
    expect(a.prds).toEqual(b.prds);
    expect(a.push_id).not.toBe(b.push_id);
  });

  it("holds PRDs with waves, no-wave and no-PRD issues, so the tree read has every shape", () => {
    const snap = timingSnapshot({
      repository: "s234/timing",
      rng: mulberry32(TOWER_TIMING_SEED),
      nowMs: NOW,
      window: 0,
    });
    const issues = snap.issues as Array<{ prd_slug: string | null; wave_key: string | null }>;
    expect(issues.some((i) => i.prd_slug === null)).toBe(true);
    expect(issues.some((i) => i.prd_slug !== null && i.wave_key === null)).toBe(true);
    expect(issues.some((i) => i.wave_key !== null)).toBe(true);
    expect((snap.prds as unknown[]).length).toBeGreaterThanOrEqual(5);
  });
});
