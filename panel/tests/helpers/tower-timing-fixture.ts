import { randomUUID } from "node:crypto";

import { ISSUE_STEP_KEYS, WAVE_STAGE_KEYS } from "@/lib/tower/names";

/**
 * S-234 (#502) — the generated 500-issue fixture for the timing report (test
 * plan TC-234-03, seed 234003). Every push is a valid contract-v1 push
 * (`tests/unit/tower-timing-report.test.ts` validates each one), built from a
 * seeded PRNG so a run can be replayed, with a fresh `push_id` and `sent_at`
 * = now (verifier A-58: a literal date ages out of the replay window).
 *
 * Shape, close to a busy real repository (spec §11, PRD A-4):
 *   - 5 PRDs × 3 waves, every wave with a few reported stages;
 *   - issues 1..500: every tenth has no PRD, every seventh of the rest no wave;
 *   - each issue reports a run of steps (some failed, skipped with a reason,
 *     in progress), sub-tasks, a coverage value, drift findings, 0–2 pull
 *     requests and sometimes a block on the owner.
 *
 * A snapshot carries a window of 200 issues; window k starts at issue
 * `(k * 100) % 500 + 1` and wraps, so windows 0–3 together cover all 500.
 */

export const TOWER_TIMING_SEED = 234003;
export const TOWER_TIMING_ISSUES = 500;
export const TOWER_TIMING_SNAPSHOT_ISSUES = 200;
const WINDOW_STEP = 100;
const PRDS = 5;
const WAVES = 3;

type Json = Record<string, unknown>;
type Rng = () => number;

const iso = (msValue: number) => new Date(msValue).toISOString().replace(/\.\d{3}Z$/, "Z");
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
const int = (rng: Rng, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));

const SENDER = { cli_version: "0.19.0", platform: "claude-code" };

/** The issue numbers of window `k`, in order. */
export function timingWindow(k: number): number[] {
  const start = (k * WINDOW_STEP) % TOWER_TIMING_ISSUES;
  return Array.from(
    { length: TOWER_TIMING_SNAPSHOT_ISSUES },
    (_, i) => ((start + i) % TOWER_TIMING_ISSUES) + 1,
  );
}

/** Where issue `n` sits: its PRD slug and wave key (either may be null). */
export function timingPlacement(n: number): { prd_slug: string | null; wave_key: string | null } {
  if (n % 10 === 0) return { prd_slug: null, wave_key: null };
  const prd = `perf-prd-${((n - 1) % PRDS) + 1}`;
  if (n % 7 === 0) return { prd_slug: prd, wave_key: null };
  return { prd_slug: prd, wave_key: `Wave ${((n - 1) % WAVES) + 1}` };
}

function cell(rng: Rng, observedMs: number): Json {
  const r = rng();
  if (r < 0.7) return { result: "passed", observed_at: iso(observedMs) };
  if (r < 0.8) return { result: "failed", observed_at: iso(observedMs) };
  if (r < 0.88) return { result: "in_progress", observed_at: iso(observedMs) };
  if (r < 0.95) return { result: "pending", observed_at: iso(observedMs) };
  return { result: "skipped", observed_at: iso(observedMs), reason: "not needed for this change" };
}

function prds(rng: Rng, baseMs: number): Json[] {
  return Array.from({ length: PRDS }, (_, p) => ({
    slug: `perf-prd-${p + 1}`,
    title: `Timing PRD ${p + 1}`,
    roadmap_status: pick(rng, ["in_progress", "not_started", "done"] as const),
    waves: Array.from({ length: WAVES }, (_, w) => {
      const stages: Json = {};
      const reported = int(rng, 1, WAVE_STAGE_KEYS.length);
      WAVE_STAGE_KEYS.slice(0, reported).forEach((key, i) => {
        stages[key] = cell(rng, baseMs - (reported - i) * 3_600_000);
      });
      return {
        key: `Wave ${w + 1}`,
        name: `Wave ${w + 1} — timing`,
        position: w + 1,
        stages,
      };
    }),
  }));
}

function issue(rng: Rng, n: number, baseMs: number): Json {
  const place = timingPlacement(n);
  const keys = ISSUE_STEP_KEYS.filter((k) => place.wave_key !== null || k !== "merged");
  const reported = int(rng, 1, keys.length);
  const steps: Json = {};
  keys.slice(0, reported).forEach((key, i) => {
    steps[key] = cell(rng, baseMs - (reported - i) * 60_000);
  });
  const total = int(rng, 0, 12);
  const prCount = int(rng, 0, 2);
  return {
    number: n,
    title: `Timing issue ${n}: generated work item`,
    ...place,
    steps,
    subtasks: { done: int(rng, 0, total), total },
    coverage_gate: pick(rng, [
      { value: "PASS", reason: null },
      { value: "FAIL", reason: "line coverage under the threshold" },
      { value: "SKIPPED", reason: "docs-only change" },
    ]),
    drift_findings: int(rng, 0, 3),
    pull_requests: Array.from({ length: prCount }, (_, i) => ({
      number: 10_000 + n * 2 + i,
      url: `https://github.com/acme/timing/pull/${10_000 + n * 2 + i}`,
      state: "open",
      base: "main",
    })),
    blocked_on_owner:
      rng() < 0.1 ? { since: iso(baseMs - 30 * 60_000), note: "Needs a decision." } : null,
  };
}

/**
 * A default-branch snapshot of window `window` for `repository`, every
 * observed time at most a few hours before `nowMs` (none in the future).
 */
export function timingSnapshot(o: {
  repository: string;
  rng: Rng;
  nowMs: number;
  window: number;
}): Json {
  const baseMs = o.nowMs - 1_000;
  return {
    contract_version: 1,
    push_id: randomUUID(),
    repository: o.repository,
    kind: "snapshot",
    branch: "main",
    is_default_branch: true,
    sent_at: iso(o.nowMs),
    sender: SENDER,
    prds: prds(o.rng, baseMs),
    issues: timingWindow(o.window).map((n) => issue(o.rng, n, baseMs)),
  };
}

/** One `step_result` event push for a random issue, observed a second before `nowMs`. */
export function timingEvent(o: { repository: string; rng: Rng; nowMs: number }): Json {
  const n = int(o.rng, 1, TOWER_TIMING_ISSUES);
  const step = pick(
    o.rng,
    ISSUE_STEP_KEYS.filter((k) => k !== "merged" && k !== "shipped"),
  );
  return {
    contract_version: 1,
    push_id: randomUUID(),
    repository: o.repository,
    kind: "event",
    branch: "main",
    is_default_branch: true,
    sent_at: iso(o.nowMs),
    sender: SENDER,
    event: {
      kind: "step_result",
      issue_number: n,
      step,
      result: pick(o.rng, ["passed", "failed"] as const),
      observed_at: iso(o.nowMs - 1_000),
      workflow_agent: "developer",
    },
  };
}
