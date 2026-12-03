import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { localRestConfig, probeLocalDb, withDb } from "./db";
import { mulberry32, testSeed } from "../helpers/prng";
import {
  TOWER_TIMING_TARGETS_MS,
  formatTimingReport,
  summarizeTiming,
  type TimingRow,
} from "../helpers/tower-timing";
import {
  TOWER_TIMING_ISSUES,
  TOWER_TIMING_SEED,
  timingEvent,
  timingSnapshot,
} from "../helpers/tower-timing-fixture";
import { resolveRegisterTowerRepository } from "@/lib/domain/tower-repository-save";
import { towerLifecycleStore, towerReadSource } from "@/lib/tower/queries";
import type { Issue, RepositoryTree } from "@/lib/tower/read";
import { handleTowerRepositoryTree } from "@/lib/tower/read-handlers";
import { generateTowerToken } from "@/lib/tower/token";

// Layer 2.5 — S-234 (#502): the Control Tower timing report (spec §11, task
// 6.2 / 6.9 / 6.14). A generated 500-issue repository (seed 234003,
// `tests/helpers/tower-timing-fixture.ts`) is pushed through the real ingest
// route and read through the real tree handler, over real Postgres and
// PostgREST, and three measures are reported beside their spec §11 targets:
//
//   | measure               | samples | target (p95) |
//   | --------------------- | ------- | ------------ |
//   | ingest event          | 50      | 300 ms       |
//   | ingest snapshot (200) | 20      | 1 s          |
//   | tree read (500)       | 20      | 500 ms       |
//
// Spec §11: "reported, not gated". The verdict ("within" / "over") is printed
// and never fails the suite (TC-234-03). The suite fails only on a broken
// measurement (TC-234-04: a tree that does not hold 500 issues, a measure with
// no samples or a NaN) or on a p95 over `TOWER_TIMING_CEILING_FACTOR` (5)
// times its target: a guard against pathological regressions only, explained in
// `tests/helpers/tower-timing.ts`.
//
// Each measure starts with untimed warm-up calls (module load, the first
// PostgREST connection, the first plan of each query), so p95 is not the cold
// start. Requests run one at a time: this measures latency, not throughput.
//
// Test plan: workstream/test-plan-control-tower-wave-b.md §3.6 TC-234-03,
// TC-234-04. Every repository this file creates is named `s234…/…` and is
// removed before and after the suite.

const probe = await probeLocalDb();
const REPOSITORY = "s234/timing";
const WARM_UP = 3;
const EVENT_SAMPLES = 50;
const SNAPSHOT_SAMPLES = 20;
const READ_SAMPLES = 20;

let client: SupabaseClient;

async function cleanup(): Promise<void> {
  await withDb((c) => c.query(`delete from tower_repositories where full_name like 's234%'`));
}

async function register(name: string): Promise<{ id: string; token: string }> {
  const r = await resolveRegisterTowerRepository(name, {
    store: towerLifecycleStore(client),
    generate: generateTowerToken,
  });
  if (!r.ok) throw new Error(`register ${name}: ${r.code}`);
  return { id: r.repositoryId, token: r.token };
}

/** POST one push through the real route; returns the status and the elapsed ms. */
async function ingest(body: Record<string, unknown>, token: string): Promise<[number, number]> {
  const { POST } = await import("@/app/api/tower/ingest/route");
  const text = JSON.stringify(body);
  const t0 = performance.now();
  const res = await POST(
    new Request("http://local/api/tower/ingest", {
      method: "POST",
      body: text,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    }),
  );
  await res.text();
  return [res.status, performance.now() - t0];
}

/** One tree read, as the endpoint serves it, body serialized; returns the tree and ms. */
async function readTree(): Promise<[RepositoryTree, number]> {
  const [owner, name] = REPOSITORY.split("/") as [string, string];
  const t0 = performance.now();
  const res = await handleTowerRepositoryTree(
    towerReadSource(client),
    owner,
    name,
    new URLSearchParams("scope=all"),
    new Date(),
  );
  const text = await res.text();
  const elapsed = performance.now() - t0;
  expect(res.status, text.slice(0, 200)).toBe(200);
  return [(JSON.parse(text) as { repository: RepositoryTree }).repository, elapsed];
}

function issuesOf(t: RepositoryTree): Issue[] {
  return [
    ...t.no_prd_issues,
    ...t.prds.flatMap((p) => [...p.waves.flatMap((w) => w.issues), ...p.no_wave_issues]),
  ];
}

describe.skipIf(!probe.available)(
  "panel Layer 2.5 — S-234 timing report (spec §11, 500 issues)",
  { timeout: 300_000 },
  () => {
    const rng = mulberry32(testSeed(TOWER_TIMING_SEED));
    const rows: TimingRow[] = [];
    let token = "";
    let window = 0;
    const nextSnapshot = () =>
      timingSnapshot({ repository: REPOSITORY, rng, nowMs: Date.now(), window: window++ });

    beforeAll(async () => {
      console.log(`[integration] ${probe.reason}`);
      const { url, serviceKey } = localRestConfig();
      process.env.SUPABASE_URL ||= url;
      process.env.SUPABASE_SERVICE_ROLE_KEY ||= serviceKey;
      client = createClient(url, serviceKey, { auth: { persistSession: false } });
      await cleanup();
      ({ token } = await register(REPOSITORY));
    });
    afterAll(async () => {
      if (rows.length > 0) console.log(`\n${formatTimingReport(rows)}\n`);
      await cleanup();
    });

    it("TC-234-03: ingest p95 of a 200-issue snapshot, 20 samples (target 1 s)", async () => {
      // Windows 0–3 cover issues 1–500; the warm-up and the first samples
      // build the repository the tree read measures below.
      for (let i = 0; i < WARM_UP; i += 1) {
        const [status] = await ingest(nextSnapshot(), token);
        expect(status).toBe(202);
      }
      const samples: number[] = [];
      for (let i = 0; i < SNAPSHOT_SAMPLES; i += 1) {
        const [status, elapsed] = await ingest(nextSnapshot(), token);
        expect(status).toBe(202);
        samples.push(elapsed);
      }
      const row = summarizeTiming({
        name: "ingest snapshot (200)",
        targetMs: TOWER_TIMING_TARGETS_MS.ingestSnapshot,
        samples,
      });
      rows.push(row);
      expect(row.n).toBe(SNAPSHOT_SAMPLES);
      expect(row.p95Ms).toBeLessThanOrEqual(row.ceilingMs);
    });

    it("TC-234-03: ingest p95 of one event, 50 samples (target 300 ms)", async () => {
      for (let i = 0; i < WARM_UP; i += 1) {
        const [status] = await ingest(
          timingEvent({ repository: REPOSITORY, rng, nowMs: Date.now() }),
          token,
        );
        expect(status).toBe(202);
      }
      const samples: number[] = [];
      for (let i = 0; i < EVENT_SAMPLES; i += 1) {
        const [status, elapsed] = await ingest(
          timingEvent({ repository: REPOSITORY, rng, nowMs: Date.now() }),
          token,
        );
        expect(status).toBe(202);
        samples.push(elapsed);
      }
      const row = summarizeTiming({
        name: "ingest event",
        targetMs: TOWER_TIMING_TARGETS_MS.ingestEvent,
        samples,
      });
      rows.push(row);
      expect(row.n).toBe(EVENT_SAMPLES);
      expect(row.p95Ms).toBeLessThanOrEqual(row.ceilingMs);
    });

    it("TC-234-03 / TC-234-04: tree read p95 of the 500-issue repository, 20 samples (target 500 ms)", async () => {
      // TC-234-04: the read being timed really holds 500 distinct issues.
      const [tree] = await readTree();
      const numbers = issuesOf(tree).map((i) => i.number);
      expect(numbers).toHaveLength(TOWER_TIMING_ISSUES);
      expect(new Set(numbers).size).toBe(TOWER_TIMING_ISSUES);
      expect(tree.issue_count).toBe(TOWER_TIMING_ISSUES);

      for (let i = 1; i < WARM_UP; i += 1) await readTree();
      const samples: number[] = [];
      for (let i = 0; i < READ_SAMPLES; i += 1) {
        const [t, elapsed] = await readTree();
        expect(issuesOf(t)).toHaveLength(TOWER_TIMING_ISSUES);
        samples.push(elapsed);
      }
      const row = summarizeTiming({
        name: "tree read (500)",
        targetMs: TOWER_TIMING_TARGETS_MS.treeRead,
        samples,
      });
      rows.push(row);
      expect(row.n).toBe(READ_SAMPLES);
      expect(row.p95Ms).toBeLessThanOrEqual(row.ceilingMs);
    });

    it("TC-234-04: the report holds all three measures, each with finite samples", () => {
      expect(rows.map((r) => r.name).sort()).toEqual([
        "ingest event",
        "ingest snapshot (200)",
        "tree read (500)",
      ]);
      for (const r of rows) {
        expect(Number.isFinite(r.p50Ms) && Number.isFinite(r.p95Ms)).toBe(true);
        expect(r.p95Ms).toBeGreaterThan(0);
      }
      // Reported, not gated (spec §11): the verdict is printed by afterAll,
      // never asserted.
    });
  },
);

if (!probe.available) {
  describe("panel Layer 2.5 — S-234 timing report (skipped)", () => {
    it.skip(`skipped: ${probe.reason}`, () => {});
  });
}
