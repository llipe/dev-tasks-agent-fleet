/**
 * S-234 (#502) — the pure half of the Control Tower timing report (spec §11,
 * test plan `workstream/test-plan-control-tower-wave-b.md` TC-234-03..05).
 *
 * `tests/integration/tower-timing.test.ts` collects samples; this module turns
 * them into p50/p95 rows, a verdict against the spec §11 target, and a stable
 * text report. Pure: no I/O, no clock.
 *
 * Spec §11 says the targets are "measured in the integration suite with a
 * generated fixture, reported, not gated". So the verdict ("within" or
 * "over") is reported and never fails the suite. What the suite does assert is
 * a ceiling of `TOWER_TIMING_CEILING_FACTOR` times the target, which only a
 * pathological regression reaches (see the factor's comment).
 */

/** Spec §11 targets, p95, in milliseconds. */
export const TOWER_TIMING_TARGETS_MS = {
  /** Ingest of one event push. */
  ingestEvent: 300,
  /** Ingest of one 200-issue snapshot. */
  ingestSnapshot: 1_000,
  /** One tree read of a 500-issue repository. */
  treeRead: 500,
} as const;

/**
 * The asserted ceiling is this many times the spec §11 target. It is a guard
 * against pathological regressions only, not a performance gate: measured on
 * the CI runner (S-234, PR #556: p95 10.3 ms event, 458 ms snapshot, 33.5 ms
 * tree read), it trips at roughly 145× the event baseline, 11× the snapshot
 * baseline and 75× the tree-read baseline. A miss of the target itself shows
 * as "over" on the report's verdict line and never fails the suite (spec §11:
 * reported, not gated). The factor is generous because the CI job runs this
 * suite under V8 coverage on a shared runner with the whole Supabase stack in
 * Docker on the same machine.
 */
export const TOWER_TIMING_CEILING_FACTOR = 5;

export type TimingVerdict = "within" | "over";

export interface TimingMeasure {
  name: string;
  targetMs: number;
  samples: readonly number[];
}

export interface TimingRow {
  name: string;
  n: number;
  p50Ms: number;
  p95Ms: number;
  targetMs: number;
  verdict: TimingVerdict;
  ceilingMs: number;
}

/** Nearest-rank percentile of `samples` (not sorted in place). */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) throw new Error("percentile of no samples");
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1]!;
}

/** "within" when the p95 is at or under the target, else "over". */
export function timingVerdict(p95Ms: number, targetMs: number): TimingVerdict {
  return p95Ms <= targetMs ? "within" : "over";
}

/**
 * One report row. A measure with no samples, or any sample that is not a
 * finite, non-negative number, is a broken measurement and throws (TC-234-04):
 * a report built on it would claim a timing nobody measured.
 */
export function summarizeTiming(m: TimingMeasure): TimingRow {
  if (m.samples.length === 0) throw new Error(`${m.name}: no samples`);
  for (const s of m.samples) {
    if (!Number.isFinite(s) || s < 0) {
      throw new Error(`${m.name}: sample ${String(s)} is not a finite, non-negative duration`);
    }
  }
  const p95Ms = percentile(m.samples, 95);
  return {
    name: m.name,
    n: m.samples.length,
    p50Ms: percentile(m.samples, 50),
    p95Ms,
    targetMs: m.targetMs,
    verdict: timingVerdict(p95Ms, m.targetMs),
    ceilingMs: m.targetMs * TOWER_TIMING_CEILING_FACTOR,
  };
}

const ms = (v: number) => v.toFixed(1).padStart(7);

/** The report, one fixed-width line per row, stable for diffing. */
export function formatTimingReport(rows: readonly TimingRow[]): string {
  const lines = [
    `tower timing report (spec §11; reported against the target, gated only at ${TOWER_TIMING_CEILING_FACTOR}x)`,
    `${"measure".padEnd(22)} | ${"n".padEnd(3)} |  p50 ms |  p95 ms | target ms | verdict`,
  ];
  for (const r of rows) {
    lines.push(
      `${r.name.padEnd(22)} | ${String(r.n).padEnd(3)} | ${ms(r.p50Ms)} | ${ms(r.p95Ms)} | ${String(r.targetMs).padStart(9)} | ${r.verdict}`,
    );
  }
  return lines.join("\n");
}
