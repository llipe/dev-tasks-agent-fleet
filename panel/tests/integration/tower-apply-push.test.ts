import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { createClient } from "@supabase/supabase-js";
import { localDbConfig, localRestConfig, probeLocalDb } from "./db";
import {
  apply,
  applyAll,
  at,
  cell,
  cleanupRepos,
  comparableState,
  createRepo,
  dbNow,
  event,
  fixture,
  issue,
  issueRow,
  ms,
  newPushId,
  snapshot,
  stored,
  t,
  towerDigest,
  validated,
  waveRow,
} from "./tower-apply-helpers";
import type { TowerPush } from "@/lib/tower/contract";
import { applyTowerPush } from "@/lib/tower/queries";

// Layer 2.5 — S-222 (#490): `public.tower_apply_push` against real Postgres.
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §3.4 (TC-222-*),
// EC-25, EC-26, EC-30, EC-31. Spec §8.1 (the seven steps), §8.2 (merge rule),
// §8.3 (apply-time summaries), §5.1–§5.3. Decisions D-21, D-25, D-33–D-37,
// D-42, D-43, D-46, D-49, D-58, D-59, D-62, D-63, D-68, D-72, D-76. D-32 is
// superseded by D-58: no snapshot removes or hides anything.
//
// Story acceptance criteria → cases (S-222-AC-n):
//   AC-1 (PRD AC-6) duplicate          TC-222-01, -02, -03, -42, -43
//   AC-2 newer cell wins               TC-222-04, -05, -06, -07
//   AC-3 branches disagree             TC-222-08, -09, -10
//   AC-4 no removal; final frozen      TC-222-54, -55, -56, -57, EC-30, EC-31
//   AC-5 (PRD AC-8) unplaced events    TC-222-16, -17, -18, -19, -46
//   AC-6 (PRD AC-13) rework            TC-222-20, -21, -22, -23, -24, -60, -47, -53
//   AC-7 waiting and blocked           TC-222-25, -26, -27, -28, -48, -49, -50, -58, -59
//   AC-8 scalars and summaries         TC-222-29, -30, -51, -52, -31, -32, EC-25, EC-26
//   AC-9 repository and marker         TC-222-33, -34
//   AC-10 service_role only            TC-222-35, -36, -37
//   AC-11 concurrency (D-68)           TC-222-38, -39, -40, -41
// The arrival-order properties (RT-01, RT-02, RT-05, RT-09, RT-10) are in
// tower-apply-push-random.test.ts.
//
// Every repository is named `s222-…/r` and removed before and after the file.

const probe = await probeLocalDb();
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? process.env.ANON_KEY ?? "";
const SERVICE_KEY = localRestConfig().serviceKey;

let db: Client;
let n = 0;
const repo = () => createRepo(db, `${++n}`);

/** Rows the repository owns, per table (`tower_pushes` included). */
async function rowCounts(repoId: string): Promise<Record<string, number>> {
  const r = await db.query<Record<string, number>>(
    `select
       (select count(*) from tower_pushes where repository_id = $1)::int as pushes,
       (select count(*) from tower_prds where repository_id = $1)::int as prds,
       (select count(*) from tower_waves w join tower_prds p on p.id = w.prd_id where p.repository_id = $1)::int as waves,
       (select count(*) from tower_issues where repository_id = $1)::int as issues,
       (select count(*) from tower_events where repository_id = $1)::int as events,
       (select count(*) from tower_observations o join tower_issues i on i.id = o.issue_id where i.repository_id = $1)::int as observations`,
    [repoId],
  );
  return r.rows[0]!;
}

async function pushOutcomes(repoId: string, pushId?: string): Promise<Record<string, number>> {
  const r = await db.query<{ outcome: string; n: number }>(
    `select outcome, count(*)::int as n from tower_pushes
      where repository_id = $1 and ($2::uuid is null or push_id = $2::uuid) group by outcome`,
    [repoId, pushId ?? null],
  );
  return Object.fromEntries(r.rows.map((x) => [x.outcome, x.n]));
}

async function repoRow(repoId: string) {
  const r = await db.query<{
    last_accepted_at: Date | null;
    last_received_at: Date | null;
    last_push_outcome: string | null;
    seq: string;
  }>(
    `select r.last_accepted_at, r.last_received_at, r.last_push_outcome, m.seq
       from tower_repositories r join tower_change_markers m on m.repository_id = r.id
      where r.id = $1`,
    [repoId],
  );
  const row = r.rows[0]!;
  return { ...row, seq: Number(row.seq) };
}

async function observations(repoId: string, number: number) {
  const r = await db.query<{
    kind: string;
    key: string;
    value: string;
    observed_at: Date;
    drift_findings: number | null;
  }>(
    `select o.kind, o.key, o.value, o.observed_at, o.drift_findings
       from tower_observations o join tower_issues i on i.id = o.issue_id
      where i.repository_id = $1 and i.number = $2
      order by o.observed_at, o.kind, o.key, o.value`,
    [repoId, number],
  );
  return r.rows.map((o) => ({ ...o, observed_at: o.observed_at.getTime() }));
}

/** Freeze an issue as the prune job will (S-224): log pruned, summary final at a fixed time. */
async function freeze(repoId: string, number: number): Promise<string> {
  await db.query(
    `delete from tower_observations where issue_id =
       (select id from tower_issues where repository_id = $1 and number = $2)`,
    [repoId, number],
  );
  await db.query(`delete from tower_events where repository_id = $1 and issue_number = $2`, [
    repoId,
    number,
  ]);
  await db.query(
    `update tower_issues set summary_final_at = $3 where repository_id = $1 and number = $2`,
    [repoId, number, at(28 * 86_400)],
  );
  return frozenDigest(repoId, number);
}

async function frozenDigest(repoId: string, number: number): Promise<string> {
  const r = await db.query<{ d: unknown }>(
    `select to_jsonb(i) as d from tower_issues i where repository_id = $1 and number = $2`,
    [repoId, number],
  );
  return JSON.stringify(r.rows[0]!.d);
}

/** Open issues of a wave with a block of either kind (spec §8.3 `blocked_count`). */
async function blockedCount(repoId: string, slug: string, key: string): Promise<number> {
  const r = await db.query<{ n: number }>(
    `select count(*)::int as n from tower_issues i
       join tower_waves w on w.id = i.wave_id join tower_prds p on p.id = w.prd_id
      where p.repository_id = $1 and p.slug = $2 and w.key = $3
        and i.shipped_at is null and (i.blocked or i.blocked_on_owner_since is not null)`,
    [repoId, slug, key],
  );
  return r.rows[0]!.n;
}

/** A PRD `ops` with one wave per key, as a snapshot lists it. */
const prd = (waves: string[] = ["W"], fields: Record<string, unknown> = {}) => ({
  slug: "ops",
  title: "Ops",
  ...fields,
  waves: waves.map((key, i) => ({ key, name: key, position: i })),
});

/** Make issue numbers known with a snapshot that reports nothing about blocks. */
async function knownIssues(repoId: string, numbers: number[], wave = "W"): Promise<void> {
  await apply(
    db,
    repoId,
    snapshot({
      sentAt: 1,
      prds: [prd([wave])],
      issues: numbers.map((num) => issue(num, { prd_slug: "ops", wave_key: wave })),
    }),
  );
}

const stripped = (c: Record<string, unknown> | undefined) => {
  if (!c) return c;
  const rest = { ...c };
  delete rest.received_at;
  return rest;
};

describe.skipIf(!probe.available)("panel Layer 2.5 — S-222 tower_apply_push", () => {
  beforeAll(async () => {
    console.log(`[integration] ${probe.reason}`);
    db = new Client(localDbConfig());
    await db.connect();
    await cleanupRepos(db);
  });
  afterAll(async () => {
    await cleanupRepos(db);
    await db.end();
  });

  // ---- The fixtures land as the spec describes -----------------------------

  it("applies the full valid-snapshot fixture: PRD, two waves, two issues, cells and scalars", async () => {
    const r = await repo();
    const raw = fixture("valid-snapshot");
    raw.push_id = newPushId();
    expect(await apply(db, r, validated(raw))).toEqual({
      outcome: "accepted",
      placed_events: 0,
      ignored_events: 0,
    });
    const i912 = (await issueRow(db, r, 912))!;
    expect(i912).toMatchObject({
      title: "Run list with filters",
      prd_slug: "ops-console",
      wave_key: "Wave A",
      subtasks_done: 3,
      subtasks_total: 7,
      coverage_gate: "SKIPPED",
      coverage_gate_reason: "docs-only change",
      drift_findings: 2,
      rework_count: 1, // quality_gates `failed` as its first observation
      waiting_reported: true,
    });
    expect(i912.steps.build).toMatchObject({
      result: "in_progress",
      observed_at: stored("2026-11-26T13:50:00Z"),
      reason: null,
      evidence: { kind: "pull_request", ref: "915" },
      branch: "main",
    });
    // Content time: the greatest of the row's cells and sent_at (D-42).
    expect(t(i912.content_observed_at)).toBe(Date.parse("2026-11-26T14:03:11Z"));
    // A snapshot's raise is logged at the row's content time (D-62).
    expect(t(i912.blocked_on_owner_since)).toBe(Date.parse("2026-11-26T14:03:11Z"));
    const i913 = (await issueRow(db, r, 913))!;
    expect(i913).toMatchObject({ coverage_gate: null, drift_findings: null, pull_requests: [] });
    const waveA = (await waveRow(db, r, "ops-console", "Wave A"))!;
    expect(waveA).toMatchObject({ name: "Wave A — Read-only", position: 1, shipped_at: null });
    expect(t(waveA.first_observed_at)).toBe(Date.parse("2026-11-20T09:00:00Z"));
    const lanes = await db.query(`select lanes from tower_repositories where id = $1`, [r]);
    expect(lanes.rows[0].lanes).toMatchObject({ status: "ok" });
  });

  it("applies the no-PRD fixture: an issue with no PRD and no wave, shipped", async () => {
    const r = await repo();
    const raw = fixture("valid-snapshot-no-prd");
    raw.push_id = newPushId();
    expect((await apply(db, r, validated(raw))).outcome).toBe("accepted");
    const i1 = (await issueRow(db, r, 1))!;
    expect(i1).toMatchObject({ prd_slug: null, wave_key: null });
    expect(t(i1.shipped_at)).toBe(Date.parse("2026-11-25T18:00:00Z"));
    expect(t(i1.first_observed_at)).toBe(Date.parse("2026-11-25T16:00:00Z"));
  });

  // ---- S-222-AC-1 (PRD AC-6): duplicates ----------------------------------

  it("TC-222-01: a repeated snapshot returns duplicate, records a duplicate row and changes no tower data", async () => {
    const r = await repo();
    const raw = fixture("valid-snapshot");
    raw.push_id = newPushId();
    const P = validated(raw);
    expect((await apply(db, r, P)).outcome).toBe("accepted");
    const before = await towerDigest(db, r);
    const t0 = await dbNow(db);
    expect(await apply(db, r, P)).toEqual({
      outcome: "duplicate",
      placed_events: 0,
      ignored_events: 0,
    });
    const t1 = await dbNow(db);
    expect(await towerDigest(db, r)).toBe(before);
    expect(await pushOutcomes(r)).toEqual({ accepted: 1, duplicate: 1 });
    const row = await repoRow(r);
    expect(row.last_push_outcome).toBe("duplicate");
    expect(row.last_received_at!.getTime()).toBeGreaterThanOrEqual(t0);
    expect(row.last_received_at!.getTime()).toBeLessThanOrEqual(t1);
  });

  it("TC-222-02: a repeated event push is stored once and counted once", async () => {
    const r = await repo();
    await knownIssues(r, [912]);
    const E = event("changes_requested", 100);
    expect(await apply(db, r, E)).toEqual({
      outcome: "accepted",
      placed_events: 1,
      ignored_events: 0,
    });
    const once = (await issueRow(db, r, 912))!;
    expect(once).toMatchObject({ event_count: 1, rework_count: 1 });
    for (let i = 0; i < 3; i++) expect((await apply(db, r, E)).outcome).toBe("duplicate");
    const ev = await db.query(`select 1 from tower_events where repository_id = $1`, [r]);
    expect(ev.rowCount).toBe(1);
    expect(await issueRow(db, r, 912)).toMatchObject({ event_count: 1, rework_count: 1 });
    expect((await pushOutcomes(r, E.push_id)).duplicate).toBe(3);
  });

  it("TC-222-03: the same push_id is per repository; a duplicate keeps the first content", async () => {
    const [a, b] = [await repo(), await repo()];
    const id = newPushId();
    await apply(db, a, snapshot({ pushId: id, issues: [issue(1, { title: "First" })] }));
    expect(
      (await apply(db, b, snapshot({ pushId: id, issues: [issue(1, { title: "First" })] })))
        .outcome,
    ).toBe("accepted");
    expect(
      (
        await apply(
          db,
          a,
          snapshot({ pushId: id, sentAt: 11 * 86_400, issues: [issue(1, { title: "Other" })] }),
        )
      ).outcome,
    ).toBe("duplicate");
    expect((await issueRow(db, a, 1))!.title).toBe("First");
  });

  it("TC-222-42: a push_id seen only on a rejected row is applied, then recognised (D-33)", async () => {
    const r = await repo();
    const X = newPushId();
    await db.query(
      `insert into tower_pushes (repository_id, push_id, kind, outcome) values ($1, $2, 'snapshot', 'rejected_payload')`,
      [r, X],
    );
    const P = snapshot({ pushId: X, issues: [issue(7, { title: "Applied" })] });
    expect((await apply(db, r, P)).outcome).toBe("accepted");
    expect((await issueRow(db, r, 7))!.title).toBe("Applied");
    expect((await apply(db, r, P)).outcome).toBe("duplicate");
    expect(await pushOutcomes(r, X)).toEqual({ rejected_payload: 1, accepted: 1, duplicate: 1 });
  });

  it("TC-222-43: rejected_size (no push_id) and rejected_repository rows do not block a push", async () => {
    const r = await repo();
    const X = newPushId();
    await db.query(
      `insert into tower_pushes (repository_id, push_id, kind, outcome)
       values ($1, null, null, 'rejected_size'), ($1, $2, 'snapshot', 'rejected_repository')`,
      [r, X],
    );
    expect((await apply(db, r, snapshot({ pushId: X }))).outcome).toBe("accepted");
    const nullRow = await db.query(
      `select kind, outcome from tower_pushes where repository_id = $1 and push_id is null`,
      [r],
    );
    expect(nullRow.rows).toEqual([{ kind: null, outcome: "rejected_size" }]);
  });

  // ---- S-222-AC-2: newer observed_at wins --------------------------------

  it("TC-222-04: a newer cell replaces every field; received_at is the database clock", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({ branch: "a", issues: [issue(1, { steps: { build: cell("in_progress", 100) } })] }),
    );
    const evidence = { kind: "pull_request", ref: "916" };
    const t0 = await dbNow(db);
    await apply(
      db,
      r,
      snapshot({
        branch: "b",
        issues: [issue(1, { steps: { build: cell("passed", 200, { evidence }) } })],
      }),
    );
    const t1 = await dbNow(db);
    const build = (await issueRow(db, r, 1))!.steps.build!;
    expect(stripped(build)).toEqual({
      result: "passed",
      observed_at: stored(at(200)),
      reason: null,
      evidence,
      branch: "b",
    });
    expect(t(build.received_at)).toBeGreaterThanOrEqual(t0);
    expect(t(build.received_at)).toBeLessThanOrEqual(t1);
  });

  it("TC-222-05: an older cell, by snapshot or by event, changes nothing", async () => {
    const r = await repo();
    await apply(db, r, snapshot({ issues: [issue(1, { steps: { build: cell("passed", 200) } })] }));
    const stored = (await issueRow(db, r, 1))!.steps.build;
    const viaSnapshot = await apply(
      db,
      r,
      snapshot({ issues: [issue(1, { steps: { build: cell("in_progress", 100) } })] }),
    );
    const viaEvent = await apply(
      db,
      r,
      event("step_result", 100, { issue_number: 1, step: "build", result: "in_progress" }),
    );
    expect([viaSnapshot.outcome, viaEvent.outcome]).toEqual(["accepted", "accepted"]);
    expect((await issueRow(db, r, 1))!.steps.build).toEqual(stored);
  });

  it("TC-222-06: a tie on observed_at keeps the stored cell", async () => {
    const r = await repo();
    await apply(db, r, snapshot({ issues: [issue(1, { steps: { build: cell("passed", 100) } })] }));
    const stored = (await issueRow(db, r, 1))!.steps.build;
    await apply(db, r, snapshot({ issues: [issue(1, { steps: { build: cell("failed", 100) } })] }));
    await apply(
      db,
      r,
      event("step_result", 100, { issue_number: 1, step: "build", result: "failed" }),
    );
    expect((await issueRow(db, r, 1))!.steps.build).toEqual(stored);
  });

  it("TC-222-07: 1 ms newer replaces, for steps and stages; an omitted key is not erased", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({
        prds: [{ slug: "ops", waves: [{ key: "W", stages: { build: cell("passed", 100) } }] }],
        issues: [issue(1, { steps: { build: cell("passed", 100), plan: cell("passed", 50) } })],
      }),
    );
    await apply(
      db,
      r,
      event("step_result", 100.001, { issue_number: 1, step: "build", result: "failed" }),
    );
    await apply(
      db,
      r,
      event("stage_result", 100.001, {
        prd_slug: "ops",
        wave_key: "W",
        stage: "build",
        result: "failed",
      }),
    );
    await apply(db, r, snapshot({ issues: [issue(1, { steps: { plan: cell("passed", 60) } })] }));
    const row = (await issueRow(db, r, 1))!;
    expect(row.steps.build).toMatchObject({ result: "failed", observed_at: stored(at(100.001)) });
    expect(row.steps.plan).toMatchObject({ observed_at: stored(at(60)) });
    const wave = (await waveRow(db, r, "ops", "W"))!;
    expect((wave.stages as Record<string, unknown>).build).toMatchObject({
      result: "failed",
      observed_at: stored(at(100.001)),
    });
  });

  it("compares observed_at as timestamptz, not as text: an earlier instant in a later-looking offset loses", async () => {
    const r = await repo();
    // 10:00Z stored; then "11:30+02:00" (09:30Z, older) — later as text, older as time.
    await apply(
      db,
      r,
      snapshot({
        issues: [
          issue(1, { steps: { build: { result: "passed", observed_at: "2026-11-05T10:00:00Z" } } }),
        ],
      }),
    );
    await apply(
      db,
      r,
      snapshot({
        issues: [
          issue(1, {
            steps: { build: { result: "failed", observed_at: "2026-11-05T11:30:00+02:00" } },
          }),
        ],
      }),
    );
    expect((await issueRow(db, r, 1))!.steps.build).toMatchObject({ result: "passed" });
    // And "09:30-02:00" (11:30Z, newer) wins although it sorts first as text.
    await apply(
      db,
      r,
      snapshot({
        issues: [
          issue(1, {
            steps: {
              build: { result: "skipped", reason: "x", observed_at: "2026-11-05T09:30:00-02:00" },
            },
          }),
        ],
      }),
    );
    // Stored as the instant in UTC; the sender's offset is not kept as text.
    expect((await issueRow(db, r, 1))!.steps.build).toMatchObject({
      result: "skipped",
      observed_at: "2026-11-05T11:30:00+00:00",
    });
  });

  // ---- S-222-AC-3: branches that disagree --------------------------------

  const qgFailedX = () =>
    snapshot({
      branch: "x",
      issues: [issue(1, { steps: { quality_gates: cell("failed", 100) } })],
    });
  const qgPassedY = () =>
    snapshot({
      branch: "y",
      issues: [issue(1, { steps: { quality_gates: cell("passed", 200) } })],
    });

  it("TC-222-08: X then Y leaves the newer observation from Y", async () => {
    const r = await repo();
    await applyAll(db, r, [qgFailedX(), qgPassedY()]);
    const row = (await issueRow(db, r, 1))!;
    expect(stripped(row.steps.quality_gates)).toMatchObject({
      result: "passed",
      observed_at: stored(at(200)),
      branch: "y",
    });
    expect(row.rework_count).toBe(1);
  });

  it("TC-222-09: Y then X gives the same cell and the same rework count (D-34)", async () => {
    const [r1, r2] = [await repo(), await repo()];
    await applyAll(db, r1, [qgFailedX(), qgPassedY()]);
    await applyAll(db, r2, [qgPassedY(), qgFailedX()]);
    const [a, b] = [(await issueRow(db, r1, 1))!, (await issueRow(db, r2, 1))!];
    expect(stripped(b.steps.quality_gates)).toEqual(stripped(a.steps.quality_gates));
    expect(b.rework_count).toBe(1);
  });

  it("TC-222-10: a snapshot from another branch that omits an issue leaves it whole (D-58)", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({
        branch: "x",
        issues: [
          issue(1, { title: "One", steps: { build: cell("passed", 100) } }),
          issue(2, { title: "Two" }),
        ],
      }),
    );
    const before = (await issueRow(db, r, 1))!;
    await apply(db, r, snapshot({ branch: "y", issues: [issue(2, { title: "Two" })] }));
    const after = (await issueRow(db, r, 1))!;
    expect(after).toEqual(before);
    expect(after.hidden_at).toBeNull();
  });

  // ---- S-222-AC-4: no removal, no hiding; a final issue is frozen ----------

  it("TC-222-54: default and non-default snapshots that omit items never remove them (D-58)", async () => {
    const r = await repo();
    const full = [
      issue(1, { prd_slug: "ops", wave_key: "W", steps: { build: cell("passed", 100) } }),
      issue(2, { prd_slug: "ops", wave_key: "W", steps: { plan: cell("passed", 90) } }),
    ];
    await apply(
      db,
      r,
      snapshot({ isDefault: true, branch: "main", sentAt: 1000, prds: [prd()], issues: full }),
    );
    const two = (await issueRow(db, r, 2))!;
    const counts = await rowCounts(r);
    const pushes = [
      snapshot({
        isDefault: true,
        branch: "main",
        sentAt: 2000,
        prds: [prd()],
        issues: [issue(1, { prd_slug: "ops", wave_key: "W" })],
      }),
      snapshot({ isDefault: true, branch: "main", sentAt: 3000 }),
      snapshot({ isDefault: false, branch: "feature", sentAt: 4000 }),
    ];
    for (const p of pushes) {
      expect((await apply(db, r, p)).outcome).toBe("accepted");
      const now = await rowCounts(r);
      expect(now.prds).toBe(counts.prds);
      expect(now.waves).toBe(counts.waves);
      expect(now.issues).toBe(counts.issues);
      expect(await issueRow(db, r, 2)).toEqual(two);
      const one = (await issueRow(db, r, 1))!;
      expect(one.hidden_at).toBeNull();
      expect(one.steps.build).toMatchObject({ result: "passed" });
    }
    const hidden = await db.query(
      `select count(*)::int as n from tower_prds where repository_id = $1 and hidden_at is not null`,
      [r],
    );
    expect(hidden.rows[0].n).toBe(0);
  });

  it("TC-222-55: hidden_at set by hand is never set or cleared by a push (D-58, D-60)", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({
        prds: [prd(["W", "W2"])],
        issues: [issue(3, { title: "Old", prd_slug: "ops", wave_key: "W2" })],
      }),
    );
    const h = at(5 * 86_400);
    await db.query(
      `update tower_issues set hidden_at = $2 where repository_id = $1 and number = 3`,
      [r, h],
    );
    await db.query(
      `update tower_waves set hidden_at = $2 where key = 'W2' and prd_id = (select id from tower_prds where repository_id = $1)`,
      [r, h],
    );
    const withBoth = (sentAt: number, isDefault: boolean, title: string) =>
      snapshot({
        sentAt,
        isDefault,
        branch: isDefault ? "main" : "f",
        prds: [
          {
            slug: "ops",
            waves: [{ key: "W2", name: title, stages: { build: cell("passed", sentAt) } }],
          },
        ],
        issues: [issue(3, { title, steps: { build: cell("passed", sentAt) } })],
      });
    await apply(db, r, withBoth(11 * 86_400, true, "New"));
    await apply(db, r, withBoth(12 * 86_400, false, "Newer"));
    await apply(
      db,
      r,
      snapshot({ isDefault: true, branch: "main", sentAt: 13 * 86_400, prds: [prd(["W"])] }),
    );
    const i3 = (await issueRow(db, r, 3))!;
    expect(i3.title).toBe("Newer");
    expect(i3.steps.build).toMatchObject({ observed_at: stored(at(12 * 86_400)) });
    expect(t(i3.hidden_at)).toBe(Date.parse(h));
    const w2 = (await waveRow(db, r, "ops", "W2"))!;
    expect(w2.name).toBe("Newer");
    expect(t(w2.hidden_at)).toBe(Date.parse(h));
  });

  it("TC-222-56: a snapshot skips a final issue entirely and still applies the rest (D-59)", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({
        prds: [prd()],
        issues: [
          issue(5, {
            title: "Five",
            prd_slug: "ops",
            wave_key: "W",
            steps: { shipped: cell("passed", 100) },
          }),
        ],
      }),
    );
    const digest = await freeze(r, 5);
    for (const [isDefault, sentAt] of [
      [true, 20_000],
      [false, 30_000],
    ] as const) {
      const res = await apply(
        db,
        r,
        snapshot({
          isDefault,
          branch: isDefault ? "main" : "f",
          sentAt,
          prds: [prd(["W", "W2"])],
          issues: [
            issue(5, {
              title: "Z",
              prd_slug: "ops",
              wave_key: "W2",
              drift_findings: 4,
              steps: { shipped: cell("failed", sentAt), fidelity_audit: cell("passed", sentAt) },
              blocked_on_owner: { since: at(sentAt), note: null },
            }),
            issue(6, { title: "Six", prd_slug: "ops", wave_key: "W2" }),
          ],
        }),
      );
      expect(res.outcome).toBe("accepted");
      expect(await frozenDigest(r, 5)).toBe(digest);
      expect(await observations(r, 5)).toEqual([]);
    }
    expect((await issueRow(db, r, 6))!.wave_key).toBe("W2");
    expect(await waveRow(db, r, "ops", "W2")).not.toBeNull();
  });

  it("TC-222-57: every push kind leaves a final issue frozen, in either order (D-37, D-59)", async () => {
    const [a, b] = [await repo(), await repo()];
    const setup = snapshot({
      sentAt: 1,
      prds: [prd()],
      issues: [
        issue(5, { prd_slug: "ops", wave_key: "W", steps: { shipped: cell("passed", 50) } }),
      ],
    });
    const digests: string[] = [];
    for (const r of [a, b]) {
      await apply(db, r, setup);
      digests.push(await freeze(r, 5));
    }
    const pushes: TowerPush[] = [
      snapshot({
        sentAt: 20_000,
        prds: [prd()],
        issues: [issue(5, { title: "Late", steps: { build: cell("failed", 20_000) } })],
      }),
      event("step_result", 20_100, { issue_number: 5 }),
      event("block_raised", 20_200, { issue_number: 5 }),
      event("block_cleared", 20_300, { issue_number: 5 }),
      event("pull_request_linked", 20_400, { issue_number: 5 }),
      event("changes_requested", 20_500, { issue_number: 5 }),
      event("session_ended", 20_600, { issue_number: 5 }),
    ];
    const forward = await applyAll(db, a, pushes);
    const backward = await applyAll(db, b, [...pushes].reverse());
    for (const res of [...forward.slice(1), ...backward.slice(0, -1)]) {
      expect(res).toEqual({ outcome: "accepted", placed_events: 0, ignored_events: 1 });
    }
    for (const [i, r] of [a, b].entries()) {
      expect(await frozenDigest(r, 5)).toBe(digests[i]);
      expect(await observations(r, 5)).toEqual([]);
      expect((await rowCounts(r)).events).toBe(0);
    }
    const [sa, sb] = [await comparableState(db, a), await comparableState(db, b)];
    for (const s of [sa, sb]) {
      for (const i of s.issues as Record<string, unknown>[]) delete i.summary_final_at;
    }
    expect(sb).toEqual(sa);
  });

  it("EC-30: a default-branch snapshot with no PRD and no issue is accepted and changes no item", async () => {
    const r = await repo();
    await knownIssues(r, [1, 2]);
    const before = await comparableState(db, r);
    const seq = (await repoRow(r)).seq;
    const empty = fixture("valid-snapshot-empty");
    Object.assign(empty, { push_id: newPushId(), is_default_branch: true, branch: "main" });
    expect((await apply(db, r, validated(empty))).outcome).toBe("accepted");
    expect((await repoRow(r)).seq).toBe(seq + 1);
    expect(await comparableState(db, r)).toEqual(before);
  });

  it("EC-31: a final issue keeps rework 3 and waiting 600 when a default snapshot reports a newer failure", async () => {
    const r = await repo();
    await knownIssues(r, [4]);
    await db.query(
      `update tower_issues set rework_count = 3, waiting_seconds = 600, waiting_reported = true
        where repository_id = $1 and number = 4`,
      [r],
    );
    const digest = await freeze(r, 4);
    expect(
      (
        await apply(
          db,
          r,
          snapshot({
            isDefault: true,
            branch: "main",
            sentAt: 50_000,
            issues: [issue(4, { steps: { quality_gates: cell("failed", 50_000) } })],
          }),
        )
      ).outcome,
    ).toBe("accepted");
    expect(await frozenDigest(r, 4)).toBe(digest);
    expect(await observations(r, 4)).toEqual([]);
  });

  // ---- S-222-AC-5 (PRD AC-8): events, placement, final issues --------------

  it("TC-222-16: an event for an unknown issue is held, then placed by the snapshot that adds the issue", async () => {
    const r = await repo();
    const E = event("step_result", 100, {
      issue_number: 912,
      step: "quality_gates",
      result: "passed",
    });
    expect(await apply(db, r, E)).toEqual({
      outcome: "accepted",
      placed_events: 0,
      ignored_events: 0,
    });
    let ev = await db.query(`select placed from tower_events where repository_id = $1`, [r]);
    expect(ev.rows).toEqual([{ placed: false }]);
    expect(await issueRow(db, r, 912)).toBeNull();
    expect(
      await apply(
        db,
        r,
        snapshot({ issues: [issue(912, { steps: { build: cell("passed", 90) } })] }),
      ),
    ).toEqual({ outcome: "accepted", placed_events: 1, ignored_events: 0 });
    ev = await db.query(`select placed from tower_events where repository_id = $1`, [r]);
    expect(ev.rows).toEqual([{ placed: true }]);
    const row = (await issueRow(db, r, 912))!;
    expect(row.steps.quality_gates).toMatchObject({
      result: "passed",
      observed_at: stored(at(100)),
    });
    expect(row.event_count).toBe(1);
  });

  it("TC-222-17: a snapshot without the issue, or for another repository, does not place it", async () => {
    const [r, other] = [await repo(), await repo()];
    await apply(db, r, event("step_result", 100, { issue_number: 912 }));
    await apply(db, r, snapshot({ issues: [issue(1)] }));
    await apply(db, other, snapshot({ issues: [issue(912)] }));
    const ev = await db.query(`select placed from tower_events where repository_id = $1`, [r]);
    expect(ev.rows).toEqual([{ placed: false }]);
  });

  it("TC-222-18: held events for one step are placed in observed order against the snapshot's own cell", async () => {
    for (const [snapAt, expected] of [
      [300, 300],
      [10, 200],
    ] as const) {
      const r = await repo();
      await apply(
        db,
        r,
        event("step_result", 200, { issue_number: 912, step: "build", result: "failed" }),
      );
      await apply(
        db,
        r,
        event("step_result", 100, { issue_number: 912, step: "build", result: "in_progress" }),
      );
      await apply(
        db,
        r,
        snapshot({ issues: [issue(912, { steps: { build: cell("passed", snapAt) } })] }),
      );
      const row = (await issueRow(db, r, 912))!;
      expect(t(row.steps.build!.observed_at)).toBe(ms(expected));
      expect(row.event_count).toBe(2);
      const ev = await db.query(
        `select bool_and(placed) as all from tower_events where repository_id = $1`,
        [r],
      );
      expect(ev.rows[0].all).toBe(true);
    }
  });

  it("TC-222-19: a held stage result and a held wave session end are placed when the wave appears (D-46)", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      event("stage_result", 100, {
        prd_slug: "ops",
        wave_key: "W",
        stage: "audit",
        result: "passed",
      }),
    );
    const usage = { model: "m", input_tokens: 40, output_tokens: 2 };
    await apply(db, r, event("session_ended_wave", 110, { prd_slug: "ops", wave_key: "W", usage }));
    expect((await apply(db, r, snapshot({ prds: [prd()] }))).placed_events).toBe(2);
    const w = (await waveRow(db, r, "ops", "W"))!;
    expect((w.stages as Record<string, unknown>).audit).toMatchObject({ result: "passed" });
    expect(w.tokens_total).toBe(42);
    expect(w.models).toEqual(["m"]);
  });

  it("TC-222-46: an event for a final issue is not stored and counts in ignored_events (D-37)", async () => {
    const r = await repo();
    await knownIssues(r, [5]);
    const digest = await freeze(r, 5);
    const before = await rowCounts(r);
    expect(await apply(db, r, event("step_result", 100, { issue_number: 5 }))).toEqual({
      outcome: "accepted",
      placed_events: 0,
      ignored_events: 1,
    });
    expect(
      (await apply(db, r, event("session_ended", 110, { issue_number: 5 }))).ignored_events,
    ).toBe(1);
    const after = await rowCounts(r);
    expect([after.events, after.observations]).toEqual([before.events, before.observations]);
    expect(await frozenDigest(r, 5)).toBe(digest);
  });

  it("a replayed event whose push record is gone is not stored or applied twice (D-36)", async () => {
    const r = await repo();
    await knownIssues(r, [912]);
    const E = event("changes_requested", 100);
    await apply(db, r, E);
    // The push record is pruned (D-74); the event row still identifies the push.
    await db.query(`delete from tower_pushes where repository_id = $1 and push_id = $2`, [
      r,
      E.push_id,
    ]);
    expect(await apply(db, r, E)).toEqual({
      outcome: "accepted",
      placed_events: 0,
      ignored_events: 0,
    });
    expect((await rowCounts(r)).events).toBe(1);
    expect(await issueRow(db, r, 912)).toMatchObject({ event_count: 1, rework_count: 1 });
  });

  // ---- S-222-AC-6 (PRD AC-13): rework ------------------------------------

  async function reworkIssue(r: string) {
    await apply(
      db,
      r,
      snapshot({
        sentAt: 10,
        issues: [issue(1, { steps: { quality_gates: cell("in_progress", 10) } })],
      }),
    );
    await apply(
      db,
      r,
      event("step_result", 100, { issue_number: 1, step: "quality_gates", result: "failed" }),
    );
    await apply(
      db,
      r,
      snapshot({
        sentAt: 200,
        issues: [issue(1, { drift_findings: 2, steps: { fidelity_audit: cell("passed", 200) } })],
      }),
    );
  }

  it("TC-222-20: one gate failure and one snapshot audit with drift make 2 (PRD AC-13)", async () => {
    const r = await repo();
    await reworkIssue(r);
    expect((await issueRow(db, r, 1))!.rework_count).toBe(2);
  });

  it("TC-222-21 and TC-222-22: a review and a coverage failure make 4; re-sending any of them adds nothing", async () => {
    const r = await repo();
    await reworkIssue(r);
    await apply(db, r, event("changes_requested", 300, { issue_number: 1, review_id: "r1" }));
    await apply(
      db,
      r,
      event("step_result", 400, { issue_number: 1, step: "coverage_gate", result: "failed" }),
    );
    expect((await issueRow(db, r, 1))!.rework_count).toBe(4);
    const obs = (await rowCounts(r)).observations;
    await applyAll(db, r, [
      event("step_result", 100, { issue_number: 1, step: "quality_gates", result: "failed" }),
      snapshot({
        sentAt: 100,
        issues: [issue(1, { steps: { quality_gates: cell("failed", 100) } })],
      }),
      snapshot({
        sentAt: 200,
        issues: [issue(1, { drift_findings: 2, steps: { fidelity_audit: cell("passed", 200) } })],
      }),
      event("changes_requested", 300, { issue_number: 1, review_id: "r1" }),
      event("step_result", 400, { issue_number: 1, step: "coverage_gate", result: "failed" }),
      snapshot({
        sentAt: 400,
        issues: [issue(1, { steps: { coverage_gate: cell("failed", 400) } })],
      }),
    ]);
    const row = (await issueRow(db, r, 1))!;
    expect(row.rework_count).toBe(4);
    expect(row.rework_keys).toHaveLength(4);
    expect((await rowCounts(r)).observations).toBe(obs);
  });

  it("TC-222-23: failures counted after a non-failure, whatever the arrival order (D-34)", async () => {
    const [r1, r2] = [await repo(), await repo()];
    const gate = (sec: number, result: string) =>
      event("step_result", sec, { issue_number: 1, step: "quality_gates", result });
    const [f1, p2, f3, f4] = [
      gate(100, "failed"),
      gate(200, "in_progress"),
      gate(300, "failed"),
      gate(400, "failed"),
    ];
    for (const r of [r1, r2]) await knownIssues(r, [1]);
    await applyAll(db, r1, [f1, p2, f3, f4]);
    await applyAll(db, r2, [f3, f1, f4, p2]);
    const [a, b] = [(await issueRow(db, r1, 1))!, (await issueRow(db, r2, 1))!];
    expect(a.rework_count).toBe(2);
    expect(b.rework_count).toBe(2);
    expect(b.rework_keys).toEqual(a.rework_keys);
  });

  it("TC-222-24: a build failure, an audit with no drift and passing gates are not rework", async () => {
    const r = await repo();
    await knownIssues(r, [1]);
    await applyAll(db, r, [
      event("step_result", 100, { issue_number: 1, step: "build", result: "failed" }),
      snapshot({
        sentAt: 200,
        issues: [issue(1, { drift_findings: 0, steps: { fidelity_audit: cell("passed", 200) } })],
      }),
      event("step_result", 300, { issue_number: 1, step: "quality_gates", result: "passed" }),
      event("step_result", 400, { issue_number: 1, step: "quality_gates", result: "passed" }),
    ]);
    expect((await issueRow(db, r, 1))!.rework_count).toBe(0);
  });

  it("TC-222-60: each audit, by its observed_at, counts once when any of its observations has drift (D-62)", async () => {
    const r = await repo();
    const audit = (num: number, sec: number, drift: number) =>
      snapshot({
        sentAt: sec,
        issues: [
          issue(num, { drift_findings: drift, steps: { fidelity_audit: cell("passed", sec) } }),
        ],
      });
    await applyAll(db, r, [audit(1, 200, 1), audit(1, 300, 0), audit(2, 200, 1), audit(2, 300, 2)]);
    expect((await issueRow(db, r, 1))!.rework_count).toBe(1);
    expect((await issueRow(db, r, 2))!.rework_count).toBe(2);
  });

  it("TC-222-47: an audit failure reported by event is not audit rework (D-46)", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({
        sentAt: 100,
        issues: [issue(1, { drift_findings: 3, steps: { fidelity_audit: cell("passed", 100) } })],
      }),
    );
    const before = (await issueRow(db, r, 1))!.rework_count;
    await apply(
      db,
      r,
      event("step_result", 500, { issue_number: 1, step: "fidelity_audit", result: "failed" }),
    );
    expect((await issueRow(db, r, 1))!.rework_count).toBe(before);
  });

  it("TC-222-53: one audit reported with drift 0 and 2 is two observations and one rework, in either order", async () => {
    const r = await repo();
    const audit = (num: number, drift: number, sentAt: number) =>
      snapshot({
        sentAt,
        issues: [
          issue(num, { drift_findings: drift, steps: { fidelity_audit: cell("passed", 200) } }),
        ],
      });
    await applyAll(db, r, [audit(1, 0, 300), audit(1, 2, 400), audit(2, 2, 300), audit(2, 0, 400)]);
    for (const num of [1, 2]) {
      expect((await observations(r, num)).filter((o) => o.key === "fidelity_audit")).toHaveLength(
        2,
      );
      expect((await issueRow(db, r, num))!.rework_count).toBe(1);
    }
  });

  // ---- S-222-AC-7: waiting on the owner and the blocked flag --------------

  it("TC-222-25: a raise and a clear 600 s later wait 600 s", async () => {
    const r = await repo();
    await knownIssues(r, [912]);
    await apply(db, r, event("block_raised", 1000));
    await apply(db, r, event("block_cleared", 1600));
    expect(await issueRow(db, r, 912)).toMatchObject({
      waiting_seconds: 600,
      waiting_reported: true,
      blocked_on_owner_since: null,
    });
  });

  it("TC-222-26: a block not on the owner sets blocked only, never waiting (D-46)", async () => {
    const r = await repo();
    await knownIssues(r, [912]);
    await apply(db, r, event("pull_request_linked", 500));
    expect((await issueRow(db, r, 912))!.waiting_reported).toBe(false);
    await apply(db, r, event("block_raised", 1000, { on_owner: false }));
    expect(await issueRow(db, r, 912)).toMatchObject({
      waiting_reported: false,
      waiting_seconds: 0,
      blocked_on_owner_since: null,
      blocked: true,
    });
    expect(await blockedCount(r, "ops", "W")).toBe(1);
  });

  it("TC-222-27: a second raise and a clear with nothing open are ignored, in either order (D-34)", async () => {
    const [r1, r2] = [await repo(), await repo()];
    const seq = [
      event("block_raised", 1000),
      event("block_raised", 2000),
      event("block_cleared", 3000),
      event("block_cleared", 3010),
      event("block_raised", 4000),
      event("block_cleared", 5000),
    ];
    for (const r of [r1, r2]) await knownIssues(r, [912]);
    await applyAll(db, r1, seq);
    await applyAll(db, r2, [...seq].reverse());
    for (const r of [r1, r2]) {
      expect((await issueRow(db, r, 912))!.waiting_seconds).toBe(2000 + 1000);
    }
  });

  it("TC-222-28: a snapshot raises at the row's content time; an orphan clear is ignored, in either order", async () => {
    // (a)
    const ra = await repo();
    await apply(
      db,
      ra,
      snapshot({
        isDefault: true,
        branch: "main",
        sentAt: 900,
        issues: [
          issue(912, {
            steps: { build: cell("passed", 1000) },
            blocked_on_owner: { since: at(500), note: null },
          }),
        ],
      }),
    );
    await apply(db, ra, event("block_cleared", 1300));
    expect((await issueRow(db, ra, 912))!.waiting_seconds).toBe(300);
    // (b) and (c)
    const [rb, rc] = [await repo(), await repo()];
    for (const r of [rb, rc]) await knownIssues(r, [912]);
    await applyAll(db, rb, [event("block_cleared", 100), event("block_raised", 200)]);
    await applyAll(db, rc, [event("block_raised", 200), event("block_cleared", 100)]);
    for (const r of [rb, rc]) {
      const row = (await issueRow(db, r, 912))!;
      expect(row).toMatchObject({ waiting_seconds: 0, waiting_reported: true });
      expect(t(row.blocked_on_owner_since)).toBe(ms(200));
    }
  });

  const tc48 = () => ({
    raise: event("block_raised", 100, { issue_number: 9 }),
    nonDefault: snapshot({ isDefault: false, branch: "f", sentAt: 500, issues: [issue(9)] }),
    defaultSnap: snapshot({ isDefault: true, branch: "main", sentAt: 600, issues: [issue(9)] }),
  });

  it("TC-222-48: only a default-branch snapshot that omits the block closes it, at its content time (D-43, D-62)", async () => {
    const r = await repo();
    const p = tc48();
    await apply(db, r, snapshot({ sentAt: 1, issues: [issue(9)] }));
    await apply(db, r, p.raise);
    await apply(db, r, p.nonDefault);
    expect(t((await issueRow(db, r, 9))!.blocked_on_owner_since)).toBe(ms(100));
    await apply(db, r, p.defaultSnap);
    expect(await issueRow(db, r, 9)).toMatchObject({
      waiting_seconds: 500,
      blocked_on_owner_since: null,
    });
  });

  it("TC-222-49: the same three pushes, the default snapshot first, give the same answer (D-62)", async () => {
    const r = await repo();
    const p = tc48();
    await applyAll(db, r, [p.defaultSnap, p.raise, p.nonDefault]);
    expect(await issueRow(db, r, 9)).toMatchObject({
      waiting_seconds: 500,
      blocked_on_owner_since: null,
      waiting_reported: true,
    });
  });

  it("TC-222-50: only block_cleared clears the blocked flag; a cleared observation is not a reported block (D-63)", async () => {
    const r = await repo();
    await knownIssues(r, [912]);
    await apply(db, r, event("block_raised", 1000, { on_owner: false }));
    await apply(
      db,
      r,
      snapshot({ isDefault: true, branch: "main", sentAt: 2000, issues: [issue(912)] }),
    );
    expect(await issueRow(db, r, 912)).toMatchObject({ blocked: true, waiting_reported: false });
    expect(await blockedCount(r, "ops", "W")).toBe(1);
    await apply(db, r, event("block_cleared", 3000));
    expect(await issueRow(db, r, 912)).toMatchObject({ blocked: false, waiting_reported: false });
    expect(await blockedCount(r, "ops", "W")).toBe(0);
  });

  it("TC-222-58: a default snapshot logs a raise or a clear per listed issue; a non-default one never a clear (D-62)", async () => {
    const r = await repo();
    await apply(db, r, snapshot({ sentAt: 1, issues: [issue(1), issue(2), issue(3)] }));
    const blocked = { since: at(1), note: null };
    await apply(
      db,
      r,
      snapshot({
        isDefault: true,
        branch: "main",
        sentAt: 100,
        issues: [
          issue(1, { blocked_on_owner: blocked, steps: { plan: cell("passed", 110) } }),
          issue(2, { steps: { plan: cell("passed", 120) } }),
        ],
      }),
    );
    const blocks = async (num: number) =>
      (await observations(r, num))
        .filter((o) => o.kind === "block")
        .map((o) => [o.value, o.observed_at]);
    expect(await blocks(1)).toEqual([["raised", ms(110)]]);
    expect(await blocks(2)).toEqual([["cleared", ms(120)]]);
    expect(await blocks(3)).toEqual([]);
    await apply(
      db,
      r,
      snapshot({
        isDefault: false,
        branch: "f",
        sentAt: 200,
        issues: [
          issue(1, { steps: { plan: cell("passed", 210) } }),
          issue(2, { blocked_on_owner: blocked, steps: { plan: cell("passed", 220) } }),
        ],
      }),
    );
    expect(await blocks(1)).toEqual([["raised", ms(110)]]);
    expect(await blocks(2)).toEqual([
      ["cleared", ms(120)],
      ["raised", ms(220)],
    ]);
  });

  it("TC-222-59: snapshot and event raises and clears give one answer in four arrival orders (D-62)", async () => {
    const pushes = () => {
      const blocked = { since: at(1), note: null };
      return [
        snapshot({
          isDefault: false,
          branch: "f",
          sentAt: 100,
          issues: [issue(9, { blocked_on_owner: blocked })],
        }),
        snapshot({ isDefault: true, branch: "main", sentAt: 200, issues: [issue(9)] }),
        event("block_raised", 300, { issue_number: 9 }),
        event("block_cleared", 450, { issue_number: 9 }),
      ];
    };
    const orders = [
      [0, 1, 2, 3],
      [3, 2, 1, 0],
      [1, 0, 2, 3],
      [3, 0, 1, 2],
    ];
    for (const order of orders) {
      const r = await repo();
      const p = pushes();
      await applyAll(
        db,
        r,
        order.map((i) => p[i]!),
      );
      expect(await issueRow(db, r, 9), `order ${order.join(",")}`).toMatchObject({
        waiting_seconds: 100 + 150,
        blocked_on_owner_since: null,
        waiting_reported: true,
      });
    }
  });

  // ---- S-222-AC-8: content time, scalars, ship times, counts, tokens -------

  it("TC-222-29: first_observed_at is the earliest observation, even from a late event", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({
        sentAt: 10,
        issues: [issue(1, { steps: { plan: cell("passed", 300), build: cell("passed", 500) } })],
      }),
    );
    expect(t((await issueRow(db, r, 1))!.first_observed_at)).toBe(ms(300));
    await apply(
      db,
      r,
      event("step_result", 100, { issue_number: 1, step: "test_design", result: "passed" }),
    );
    expect(t((await issueRow(db, r, 1))!.first_observed_at)).toBe(ms(100));
  });

  it("TC-222-30 and EC-25: an issue's shipped_at follows its shipped cell, set and cleared (D-49)", async () => {
    const r = await repo();
    await knownIssues(r, [1]);
    const shipped = (sec: number, result: string) =>
      event("step_result", sec, { issue_number: 1, step: "shipped", result });
    const shippedAt = async () => t((await issueRow(db, r, 1))!.shipped_at);
    await apply(db, r, shipped(100, "in_progress"));
    expect(await shippedAt()).toBeNull();
    await apply(db, r, shipped(200, "passed"));
    expect(await shippedAt()).toBe(ms(200));
    await apply(db, r, shipped(150, "failed")); // older: ignored
    expect(await shippedAt()).toBe(ms(200));
    await apply(db, r, shipped(300, "failed"));
    expect(await shippedAt()).toBeNull();
    await apply(db, r, shipped(400, "passed"));
    expect(await shippedAt()).toBe(ms(400));
  });

  it("TC-222-51: a wave's shipped_at follows its ship stage (D-49)", async () => {
    const r = await repo();
    await apply(db, r, snapshot({ sentAt: 1, prds: [prd()] }));
    const ship = (sec: number, result: string) =>
      event("stage_result", sec, { prd_slug: "ops", wave_key: "W", stage: "ship", result });
    const shippedAt = async () => t((await waveRow(db, r, "ops", "W"))!.shipped_at);
    await apply(db, r, ship(200, "passed"));
    expect(await shippedAt()).toBe(ms(200));
    await apply(db, r, ship(100, "in_progress"));
    expect(await shippedAt()).toBe(ms(200));
    await apply(db, r, ship(300, "in_progress"));
    expect(await shippedAt()).toBeNull();
  });

  it("TC-222-52: content_observed_at decides scalars; an omitted scalar keeps its value (D-42)", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({
        sentAt: 1000,
        issues: [issue(1, { title: "A", subtasks: { done: 3, total: 7 }, drift_findings: 2 })],
      }),
    );
    // (a) cells 1100 and 1300, sent_at 1200: content time 1300.
    await apply(
      db,
      r,
      snapshot({
        sentAt: 1200,
        issues: [
          issue(1, {
            title: "B",
            steps: { plan: cell("passed", 1100), build: cell("passed", 1300) },
          }),
        ],
      }),
    );
    let row = (await issueRow(db, r, 1))!;
    expect(t(row.content_observed_at)).toBe(ms(1300));
    expect(row).toMatchObject({
      title: "B",
      subtasks_done: 3,
      subtasks_total: 7,
      drift_findings: 2,
    });
    // Cells 1100 only, sent_at 1400: content time 1400.
    await apply(
      db,
      r,
      snapshot({ sentAt: 1400, issues: [issue(1, { steps: { plan: cell("passed", 1100) } })] }),
    );
    expect(t((await issueRow(db, r, 1))!.content_observed_at)).toBe(ms(1400));
    // (b) everything older than the stored content time: title stays.
    await apply(
      db,
      r,
      snapshot({
        sentAt: 1350,
        issues: [issue(1, { title: "C", steps: { plan: cell("passed", 1050) } })],
      }),
    );
    row = (await issueRow(db, r, 1))!;
    expect(row.title).toBe("B");
    expect(t(row.content_observed_at)).toBe(ms(1400));
    // An explicit null clears; it is not "omitted".
    await apply(
      db,
      r,
      snapshot({ sentAt: 1500, issues: [issue(1, { subtasks: null, drift_findings: null })] }),
    );
    expect(await issueRow(db, r, 1)).toMatchObject({
      subtasks_done: null,
      subtasks_total: null,
      drift_findings: null,
      title: "B",
    });
  });

  it("EC-26: an issue moved by a newer snapshot stays moved when an older one arrives (D-42)", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({
        sentAt: 100,
        prds: [prd(["A", "B"])],
        issues: [issue(5, { prd_slug: "ops", wave_key: "A" })],
      }),
    );
    await apply(
      db,
      r,
      snapshot({ sentAt: 300, issues: [issue(5, { prd_slug: "ops", wave_key: "B" })] }),
    );
    await apply(
      db,
      r,
      snapshot({ sentAt: 200, issues: [issue(5, { prd_slug: "ops", wave_key: "A" })] }),
    );
    expect((await issueRow(db, r, 5))!.wave_key).toBe("B");
    expect((await rowCounts(r)).issues).toBe(1);
    // Moving to no PRD and no wave is a scalar change like any other.
    await apply(
      db,
      r,
      snapshot({ sentAt: 400, issues: [issue(5, { prd_slug: null, wave_key: null })] }),
    );
    expect(await issueRow(db, r, 5)).toMatchObject({ prd_slug: null, wave_key: null });
  });

  it("TC-222-31: event_count and workflow_agents count placed events only", async () => {
    const r = await repo();
    await knownIssues(r, [5]);
    await applyAll(db, r, [
      event("step_result", 100, { issue_number: 5, workflow_agent: "developer" }),
      event("pull_request_linked", 110, { issue_number: 5, workflow_agent: "verifier" }),
      event("step_result", 120, { issue_number: 5, step: "build", workflow_agent: "developer" }),
      event("step_result", 130, { issue_number: 6, workflow_agent: "qa-engineer" }),
      event("block_raised", 140, { issue_number: 6, workflow_agent: "qa-engineer" }),
    ]);
    expect(await issueRow(db, r, 5)).toMatchObject({
      event_count: 3,
      workflow_agents: ["developer", "verifier"],
    });
    expect(await issueRow(db, r, 6)).toBeNull();
  });

  it("TC-222-32: tokens and models stay unset until a session ends; wave usage stays on the wave (D-46)", async () => {
    const r = await repo();
    await knownIssues(r, [912], "Wave A");
    expect(await issueRow(db, r, 912)).toMatchObject({ tokens_total: null, models: [] });
    const use = (model: string, i: number, o: number) => ({
      model,
      input_tokens: i,
      output_tokens: o,
    });
    await apply(db, r, event("session_ended", 100, { usage: use("m1", 10, 1) }));
    await apply(db, r, event("session_ended", 200, { usage: use("m2", 20, 2) }));
    const before = (await issueRow(db, r, 912))!;
    expect(before).toMatchObject({ tokens_total: 33, models: ["m1", "m2"] });
    await apply(
      db,
      r,
      event("session_ended_wave", 300, {
        prd_slug: "ops",
        wave_key: "Wave A",
        usage: use("m3", 7, 3),
      }),
    );
    expect(await issueRow(db, r, 912)).toEqual(before);
    expect(await waveRow(db, r, "ops", "Wave A")).toMatchObject({
      tokens_total: 10,
      models: ["m3"],
    });
  });

  it("linked pull requests: each number keeps its newest report, the list is the same in every arrival order (verifier DR-1)", async () => {
    const pr = (number: number, state: string) => ({
      number,
      url: `https://x/${number}`,
      state,
      base: "main",
    });
    const pushes = [
      snapshot({ sentAt: 100, issues: [issue(1, { pull_requests: [pr(10, "open")] })] }),
      event("pull_request_linked", 200, { issue_number: 1, pull_request: pr(10, "merged") }),
      event("pull_request_linked", 210, { issue_number: 1, pull_request: pr(11, "open") }),
      // A newer snapshot that omits pull_requests: keeps everything.
      snapshot({ sentAt: 300, issues: [issue(1, { title: "newer" })] }),
      // An older snapshot list arriving late: number 10 keeps the newer link.
      snapshot({ sentAt: 150, issues: [issue(1, { pull_requests: [pr(10, "draft")] })] }),
      // A newer snapshot list updates 11 and adds 12; it never removes 10.
      snapshot({
        sentAt: 400,
        issues: [issue(1, { pull_requests: [pr(12, "open"), pr(11, "closed")] })],
      }),
    ];
    const want = [
      { ...pr(10, "merged"), observed_at: stored(at(200)) },
      { ...pr(11, "closed"), observed_at: stored(at(400)) },
      { ...pr(12, "open"), observed_at: stored(at(400)) },
    ];
    const orders = [
      [0, 1, 2, 3, 4, 5],
      [5, 4, 3, 2, 1, 0],
      [3, 0, 2, 1, 5, 4],
      [1, 2, 3, 4, 5, 0], // links held until the snapshot that creates the issue
    ];
    for (const order of orders) {
      const r = await repo();
      await applyAll(
        db,
        r,
        order.map((k) => pushes[k]!),
      );
      expect((await issueRow(db, r, 1))!.pull_requests, `order ${order.join(",")}`).toEqual(want);
    }
    // The verifier's reproduction: a newer snapshot that omits the list, both orders.
    const [a, b] = [await repo(), await repo()];
    await applyAll(db, a, [pushes[0]!, pushes[2]!, pushes[3]!]);
    await applyAll(db, b, [pushes[3]!, pushes[0]!, pushes[2]!]);
    const numbers = async (r: string) =>
      (await issueRow(db, r, 1))!.pull_requests.map((x) => x.number);
    expect(await numbers(a)).toEqual([10, 11]);
    expect(await numbers(b)).toEqual([10, 11]);
  });

  it("D-72: non-owner blocks give the same blocked flag and blocked_count in every arrival order", async () => {
    const perms = <T>(xs: T[]): T[][] =>
      xs.length <= 1
        ? [xs]
        : xs.flatMap((x, i) =>
            perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]),
          );
    const cases: { name: string; pushes: () => TowerPush[]; blocked: boolean }[] = [
      {
        name: "raise, clear, raise",
        pushes: () => [
          event("block_raised", 100, { on_owner: false }),
          event("block_cleared", 200),
          event("block_raised", 300, { on_owner: false }),
        ],
        blocked: true,
      },
      {
        name: "raise, raise, clear",
        pushes: () => [
          event("block_raised", 100, { on_owner: false }),
          event("block_raised", 200, { on_owner: false }),
          event("block_cleared", 300),
        ],
        blocked: false,
      },
      {
        name: "orphan clear, raise",
        pushes: () => [
          event("block_cleared", 100),
          event("block_raised", 200, { on_owner: false }),
        ],
        blocked: true,
      },
    ];
    for (const c of cases) {
      const pushes = c.pushes();
      for (const order of perms(pushes.map((_, i) => i))) {
        const r = await repo();
        await knownIssues(r, [912]);
        await applyAll(
          db,
          r,
          order.map((k) => pushes[k]!),
        );
        const label = `${c.name}, order ${order.join(",")}`;
        expect(await issueRow(db, r, 912), label).toMatchObject({
          blocked: c.blocked,
          waiting_reported: false,
          waiting_seconds: 0,
        });
        expect(await blockedCount(r, "ops", "W"), label).toBe(c.blocked ? 1 : 0);
        const other = (await observations(r, 912)).filter(
          (o) => o.kind === "block" && o.key === "other",
        );
        expect(other.filter((o) => o.value === "raised").length, label).toBe(
          pushes.filter((p) => p.kind === "event" && p.event.kind === "block_raised").length,
        );
        expect(other.filter((o) => o.value === "cleared").length, label).toBe(
          pushes.filter((p) => p.kind === "event" && p.event.kind === "block_cleared").length,
        );
      }
    }
  });

  // ---- S-222-AC-9: repository times and the change marker -----------------

  it("TC-222-33: each accepted push sets the repository times, touches its PRDs and bumps the marker once (D-35, D-57)", async () => {
    const r = await repo();
    await apply(
      db,
      r,
      snapshot({
        sentAt: 1,
        prds: [prd(), { slug: "q" }],
        issues: [issue(1, { prd_slug: "ops", wave_key: "W" })],
      }),
    );
    const q = async (slug: string) =>
      (
        await db.query(
          `select last_activity_at from tower_prds where repository_id = $1 and slug = $2`,
          [r, slug],
        )
      ).rows[0].last_activity_at as Date;
    const qBefore = await q("q");
    const seq = (await repoRow(r)).seq;
    // A year-old sent_at: received times are still the database clock.
    const old = snapshot({ prds: [{ slug: "ops" }] });
    (old as { sent_at: string }).sent_at = "2025-11-01T00:00:00Z";
    for (const p of [old, event("pull_request_linked", 100, { issue_number: 1 })]) {
      const t0 = await dbNow(db);
      expect((await apply(db, r, p)).outcome).toBe("accepted");
      const t1 = await dbNow(db);
      const row = await repoRow(r);
      expect(row.last_push_outcome).toBe("accepted");
      for (const v of [row.last_accepted_at!, row.last_received_at!]) {
        expect(v.getTime()).toBeGreaterThanOrEqual(t0);
        expect(v.getTime()).toBeLessThanOrEqual(t1);
      }
      expect((await q("ops")).getTime()).toBe(row.last_accepted_at!.getTime());
    }
    expect((await repoRow(r)).seq).toBe(seq + 2);
    expect((await q("q")).getTime()).toBe(qBefore.getTime());
  });

  it("TC-222-34: a duplicate moves only last_received_at and last_push_outcome; another repository never changes", async () => {
    const [a, b] = [await repo(), await repo()];
    const bBefore = await repoRow(b);
    const P = snapshot({ prds: [prd()] });
    await apply(db, a, P);
    const aAfter = await repoRow(a);
    const activity = async () =>
      (await db.query(`select last_activity_at from tower_prds where repository_id = $1`, [a]))
        .rows[0].last_activity_at as Date;
    const act = await activity();
    await apply(db, a, P);
    const aDup = await repoRow(a);
    expect(aDup.seq).toBe(aAfter.seq);
    expect(aDup.last_accepted_at).toEqual(aAfter.last_accepted_at);
    expect(aDup.last_received_at!.getTime()).toBeGreaterThan(aAfter.last_received_at!.getTime());
    expect(aDup.last_push_outcome).toBe("duplicate");
    expect(await activity()).toEqual(act);
    expect(await repoRow(b)).toEqual(bBefore);
  });

  // ---- S-222-AC-10: service_role only; the id is an argument --------------

  it("TC-222-35: only service_role may execute the function; the helpers are not executable by the API roles", async () => {
    const r = await db.query(
      `select has_function_privilege('anon', 'public.tower_apply_push(uuid, jsonb)', 'execute') as anon,
              has_function_privilege('authenticated', 'public.tower_apply_push(uuid, jsonb)', 'execute') as authed,
              has_function_privilege('service_role', 'public.tower_apply_push(uuid, jsonb)', 'execute') as svc,
              (select prosecdef from pg_proc where oid = 'public.tower_apply_push(uuid, jsonb)'::regprocedure) as definer`,
    );
    expect(r.rows[0]).toEqual({ anon: false, authed: false, svc: true, definer: true });
    // The nine tower.apply_* helpers run inside the definer call as its
    // owner; no API role, service_role included, may call one directly (DR-4).
    const helpers = await db.query<{
      fn: string;
      anon: boolean;
      authed: boolean;
      svc: boolean;
      owner: boolean;
    }>(
      `select p.oid::regprocedure::text as fn,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authed,
              has_function_privilege('service_role', p.oid, 'execute') as svc,
              has_function_privilege(p.proowner, p.oid, 'execute') as owner
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'tower' and p.proname like 'apply\\_%'
        order by 1`,
    );
    expect(helpers.rows.map((h) => h.fn.replace(/\(.*$/, ""))).toEqual([
      "tower.apply_ensure_parent",
      "tower.apply_log",
      "tower.apply_merge_cell",
      "tower.apply_merge_pull_requests",
      "tower.apply_place_event",
      "tower.apply_prd",
      "tower.apply_recompute_issue",
      "tower.apply_snapshot_issue",
      "tower.apply_wave",
    ]);
    for (const h of helpers.rows) {
      expect({ fn: h.fn, anon: h.anon, authed: h.authed, svc: h.svc, owner: h.owner }).toEqual({
        fn: h.fn,
        anon: false,
        authed: false,
        svc: false,
        owner: true,
      });
    }
  });

  it.skipIf(!ANON_KEY)(
    "TC-222-35: the anon key is refused through PostgREST and writes nothing",
    async () => {
      const r = await repo();
      const anon = createClient(localRestConfig().url, ANON_KEY, {
        auth: { persistSession: false },
      });
      const { error } = await anon.rpc("tower_apply_push", {
        p_repository_id: r,
        p_push: snapshot(),
      });
      expect(error).not.toBeNull();
      expect((await rowCounts(r)).pushes).toBe(0);
    },
  );

  it("TC-222-36: everything is written under the id argument, whatever the payload names", async () => {
    const [a, b] = [await repo(), await repo()];
    const bName = (await db.query(`select full_name from tower_repositories where id = $1`, [b]))
      .rows[0].full_name;
    const bBefore = await repoRow(b);
    const p = snapshot({ prds: [prd()], issues: [issue(1, { prd_slug: "ops", wave_key: "W" })] });
    (p as { repository: string }).repository = bName;
    expect((await apply(db, a, p)).outcome).toBe("accepted");
    expect(await rowCounts(b)).toEqual({
      pushes: 0,
      prds: 0,
      waves: 0,
      issues: 0,
      events: 0,
      observations: 0,
    });
    expect(await repoRow(b)).toEqual(bBefore);
    expect((await rowCounts(a)).issues).toBe(1);
  });

  it("TC-222-37: an unknown repository id returns unknown_repository and writes nothing (D-76)", async () => {
    const ghost = randomUUID();
    expect(await apply(db, ghost, snapshot({ issues: [issue(1)] }))).toEqual({
      outcome: "unknown_repository",
      placed_events: 0,
      ignored_events: 0,
    });
    expect(await rowCounts(ghost)).toEqual({
      pushes: 0,
      prds: 0,
      waves: 0,
      issues: 0,
      events: 0,
      observations: 0,
    });
  });

  it.skipIf(!SERVICE_KEY)(
    "applyTowerPush calls the RPC as service_role and maps each outcome",
    async () => {
      const client = createClient(localRestConfig().url, SERVICE_KEY, {
        auth: { persistSession: false },
      });
      const r = await repo();
      const p = snapshot({ issues: [issue(1)] });
      expect(await applyTowerPush(client, r, p)).toEqual({
        outcome: "accepted",
        placedEvents: 0,
        ignoredEvents: 0,
      });
      expect(await applyTowerPush(client, r, p)).toEqual({ outcome: "duplicate" });
      expect(await applyTowerPush(client, randomUUID(), p)).toEqual({
        outcome: "unknown_repository",
      });
    },
  );

  // ---- Spec §11 targets: measured and reported, not gated ------------------

  it("reports apply time for a 200-issue snapshot and for an event (spec §11, not gated)", async () => {
    const r = await repo();
    const issues = Array.from({ length: 200 }, (_, i) =>
      issue(i + 1, {
        title: `Issue ${i + 1}`,
        prd_slug: "ops",
        wave_key: "W",
        subtasks: { done: 1, total: 3 },
        drift_findings: i % 3,
        steps: {
          plan: cell("passed", 100 + i),
          build: cell("in_progress", 200 + i),
          quality_gates: cell(i % 2 ? "failed" : "passed", 300 + i),
          fidelity_audit: cell("passed", 400 + i),
        },
        ...(i % 4 === 0 ? { blocked_on_owner: { since: at(1), note: null } } : {}),
      }),
    );
    const timings: Record<string, number[]> = { snapshot: [], event: [] };
    for (let k = 0; k < 5; k++) {
      const start = performance.now();
      await apply(
        db,
        r,
        snapshot({ isDefault: true, branch: "main", sentAt: 1000 + k, prds: [prd()], issues }),
      );
      timings.snapshot!.push(performance.now() - start);
    }
    for (let k = 0; k < 20; k++) {
      const start = performance.now();
      await apply(db, r, event("step_result", 2000 + k, { issue_number: 1 + k }));
      timings.event!.push(performance.now() - start);
    }
    const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;
    console.log(
      `[S-222 §11] 200-issue snapshot p95 ${p95(timings.snapshot!).toFixed(0)} ms (target < 1000); ` +
        `event p95 ${p95(timings.event!).toFixed(0)} ms (target < 300)`,
    );
    expect((await rowCounts(r)).issues).toBe(200);
  });

  // ---- S-222-AC-11: concurrency (D-68) ------------------------------------

  async function withClients<T>(count: number, fn: (cs: Client[]) => Promise<T>): Promise<T> {
    const cs = Array.from({ length: count }, () => new Client(localDbConfig()));
    await Promise.all(cs.map((c) => c.connect()));
    try {
      return await fn(cs);
    } finally {
      await Promise.all(cs.map((c) => c.end().catch(() => {})));
    }
  }

  it("TC-222-38: two snapshots applied together equal the two applied one after the other, in either order", async () => {
    const p1 = snapshot({
      sentAt: 100,
      prds: [prd()],
      issues: [
        issue(1, {
          title: "one",
          prd_slug: "ops",
          wave_key: "W",
          steps: { quality_gates: cell("failed", 90), build: cell("passed", 95) },
        }),
      ],
    });
    const p2 = snapshot({
      sentAt: 200,
      branch: "other",
      issues: [
        issue(1, {
          title: "two",
          prd_slug: "ops",
          wave_key: "W",
          steps: { quality_gates: cell("passed", 150), build: cell("failed", 80) },
          blocked_on_owner: { since: at(150), note: null },
        }),
      ],
    });
    const r = await repo();
    const seq = (await repoRow(r)).seq;
    const results = await withClients(2, ([c1, c2]) =>
      Promise.all([apply(c1!, r, p1), apply(c2!, r, p2)]),
    );
    expect(results.map((x) => x.outcome)).toEqual(["accepted", "accepted"]);
    expect((await repoRow(r)).seq).toBe(seq + 2);
    const [s1, s2] = [await repo(), await repo()];
    await applyAll(db, s1, [p1, p2]);
    await applyAll(db, s2, [p2, p1]);
    const concurrent = await comparableState(db, r);
    expect(concurrent).toEqual(await comparableState(db, s1));
    expect(concurrent).toEqual(await comparableState(db, s2));
  });

  it("TC-222-39: one push on two connections at once is accepted once and recorded as a duplicate once (20 times)", async () => {
    await withClients(2, async ([c1, c2]) => {
      for (let i = 0; i < 20; i++) {
        const r = await repo();
        const p = snapshot({ issues: [issue(1)] });
        const out = await Promise.all([apply(c1!, r, p), apply(c2!, r, p)]);
        expect(out.map((x) => x.outcome).sort(), `repetition ${i}`).toEqual([
          "accepted",
          "duplicate",
        ]);
        expect((await repoRow(r)).seq).toBe(1);
        expect(await pushOutcomes(r)).toEqual({ accepted: 1, duplicate: 1 });
      }
    });
  });

  it("TC-222-40: the repository row lock serializes one repository and leaves another free", async () => {
    const [a, b] = [await repo(), await repo()];
    await withClients(3, async ([holder, ca, cb]) => {
      await holder!.query("begin");
      await holder!.query(`select 1 from tower_repositories where id = $1 for update`, [a]);
      let aDone = false;
      const aCall = apply(ca!, a, snapshot({ issues: [issue(1)] })).then((x) => {
        aDone = true;
        return x;
      });
      expect((await apply(cb!, b, snapshot({ issues: [issue(1)] }))).outcome).toBe("accepted");
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(aDone).toBe(false);
      await holder!.query("commit");
      expect((await aCall).outcome).toBe("accepted");
    });
  });

  it("TC-222-41: a payload that fails inside the merge changes nothing, and its push_id stays usable", async () => {
    const r = await repo();
    await knownIssues(r, [1]);
    const before = await towerDigest(db, r);
    const pushesBefore = await pushOutcomes(r);
    const good = snapshot({ issues: [issue(1, { steps: { build: cell("passed", 100) } })] });
    const bad = JSON.parse(JSON.stringify(good)) as TowerPush & {
      issues: { steps: { build: { result: string } } }[];
    };
    bad.issues[0]!.steps.build.result = "done";
    await expect(apply(db, r, bad)).rejects.toThrow();
    expect(await towerDigest(db, r)).toBe(before);
    expect(await pushOutcomes(r)).toEqual(pushesBefore);
    expect((await apply(db, r, good)).outcome).toBe("accepted");
  });
});
