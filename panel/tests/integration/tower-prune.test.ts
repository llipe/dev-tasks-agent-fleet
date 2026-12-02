import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { localDbConfig, probeLocalDb, withDb } from "./db";
import { apply, cell, comparableState, event, snapshot, towerDigest } from "./tower-apply-helpers";

// Layer 2.5 — S-224 (#492): `tower.prune()` and its daily `tower-prune` job.
// Spec §5.3, PRD FR-13 / AC-19. Decisions D-15 (keep the summary, prune the
// raw events), D-36, D-37 (unplaced events expire), D-45 (every age comparison
// is strict: exactly at a boundary is kept), D-59 (summary_final_at freezes
// the issue), D-64, D-67 (a bad config value falls back to its default), D-74
// (push rows are kept push_retention_days + 1 day).
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §3.6, TC-224-01 to
// TC-224-16, EC-21, EC-32 (v1.3, which amends the push cases for D-74), and
// §6 EC-18, EC-22, EC-23, EC-24 (added on the planner's qa-engineer audit).
//
// Rows are dated by fixture: every `shipped_at`, `observed_at` and
// `received_at` is written relative to the database's `now()`, and every case
// runs its set-up and `tower.prune()` in ONE rolled-back transaction, so
// `now()` is the same instant for both and exact-boundary cases are exact. No
// case waits for time to pass. The prune is global, so cases assert on their
// own repositories, never on the global counts it returns (except where the
// second of two runs must find nothing at all).

const probe = await probeLocalDb();
const PREFIX = "s224";

async function inTx<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  return withDb(async (c) => {
    await c.query("begin");
    // Day arithmetic in UTC, as tower.prune() does, so "90 days" is exact.
    await c.query("set local timezone = 'UTC'");
    try {
      return await fn(c);
    } finally {
      await c.query("rollback");
    }
  });
}

interface PruneResult {
  pushes: number;
  issue_events: number;
  observations: number;
  issues_finalized: number;
  wave_events: number;
  unplaced_events: number;
}

async function prune(c: Client): Promise<PruneResult> {
  const r = await c.query<{ r: PruneResult }>(`select tower.prune() as r`);
  return r.rows[0]!.r;
}

// ---------------------------------------------------------------------------
// Fixture builders. `ago` is a PostgreSQL interval (`'91 days'`,
// `'90 days 1 millisecond'`) subtracted from now(); null means "not set".
// ---------------------------------------------------------------------------

async function repo(c: Client, name: string): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_repositories (full_name, last_accepted_at, last_received_at, last_push_outcome)
     values ($1, now() - interval '1 day', now() - interval '1 day', 'accepted') returning id`,
    [`${PREFIX}-${name}/r`],
  );
  const id = r.rows[0]!.id;
  await c.query(`insert into tower_change_markers (repository_id, seq) values ($1, 7)`, [id]);
  return id;
}

async function prd(c: Client, repoId: string, slug: string): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_prds (repository_id, slug, title, roadmap_status)
     values ($1, $2, $2, 'done') returning id`,
    [repoId, slug],
  );
  return r.rows[0]!.id;
}

/** A wave with a `ship` stage and tokens; `shippedAgo` null leaves it open. */
async function wave(
  c: Client,
  prdId: string,
  key: string,
  shippedAgo: string | null,
): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_waves (prd_id, key, name, stages, shipped_at, tokens_total, models, first_observed_at)
     values ($1, $2, $2,
             case when $3::interval is null then '{}'::jsonb
                  else jsonb_build_object('ship', jsonb_build_object(
                         'result', 'passed', 'observed_at', now() - $3::interval)) end,
             now() - $3::interval, 1234, '{m1}', now() - interval '400 days')
     returning id`,
    [prdId, key, shippedAgo],
  );
  return r.rows[0]!.id;
}

/**
 * An issue with a full summary: every summary column holds a non-default
 * value, so "unchanged" is a real check. `shippedAgo` null leaves it open.
 */
async function issue(
  c: Client,
  repoId: string,
  number: number,
  shippedAgo: string | null,
  waveId: string | null = null,
): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_issues (
       repository_id, wave_id, prd_id, number, title, steps, subtasks_done, subtasks_total,
       coverage_gate, drift_findings, pull_requests, content_observed_at,
       first_observed_at, shipped_at, rework_count, rework_keys, waiting_seconds,
       waiting_reported, event_count, workflow_agents, tokens_total, models)
     values ($1, $2, (select prd_id from tower_waves where id = $2), $3::int, 'issue ' || $3::int::text,
       case when $4::interval is null
            then jsonb_build_object('build', jsonb_build_object('result', 'in_progress',
                                    'observed_at', now() - interval '400 days'))
            else jsonb_build_object('shipped', jsonb_build_object('result', 'passed',
                                    'observed_at', now() - $4::interval)) end,
       3, 4, 'PASS', 1,
       '[{"number": 12, "url": "https://x/12", "state": "merged", "base": "main"}]'::jsonb,
       now() - interval '400 days', now() - interval '401 days', now() - $4::interval,
       2, '{quality_gates@x,review:r1}', 3600, true, 5, '{developer}', 999, '{m1,m2}')
     returning id`,
    [repoId, waveId, number, shippedAgo],
  );
  return r.rows[0]!.id;
}

interface EventSpec {
  issue?: number;
  prdSlug?: string;
  waveKey?: string;
  placed?: boolean;
  /** Received this long before now(); observed a minute earlier. */
  receivedAgo?: string;
  kind?: string;
}

async function ev(c: Client, repoId: string, e: EventSpec = {}): Promise<string> {
  const kind = e.kind ?? (e.issue === undefined ? "session_ended" : "step_result");
  const r = await c.query<{ id: string }>(
    `insert into tower_events (repository_id, push_id, kind, issue_number, prd_slug, wave_key,
                               observed_at, received_at, payload, placed)
     values ($1, $2, $3, $4, $5, $6, now() - $7::interval - interval '1 minute',
             now() - $7::interval, '{"event": {}}'::jsonb, $8)
     returning id`,
    [
      repoId,
      randomUUID(),
      kind,
      e.issue ?? null,
      e.prdSlug ?? null,
      e.waveKey ?? null,
      e.receivedAgo ?? "1 day",
      e.placed ?? true,
    ],
  );
  return r.rows[0]!.id;
}

/** `n` distinct step observations, `ago` before now(). */
async function observations(c: Client, issueId: string, n: number, ago = "100 days") {
  for (let i = 0; i < n; i++) {
    await c.query(
      `insert into tower_observations (issue_id, kind, key, value, observed_at)
       values ($1, 'step', 'build', 'passed', now() - $2::interval + make_interval(secs => $3))`,
      [issueId, ago, i],
    );
  }
}

async function push(c: Client, repoId: string, outcome: string, ago: string): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_pushes (repository_id, push_id, kind, outcome, received_at)
     values ($1, $2, $3, $4, now() - $5::interval) returning id::text`,
    [
      repoId,
      outcome.startsWith("rejected") ? null : randomUUID(),
      outcome.startsWith("rejected") ? null : "event",
      outcome,
      ago,
    ],
  );
  return r.rows[0]!.id;
}

const OUTCOMES = [
  "accepted",
  "duplicate",
  "rejected_payload",
  "rejected_size",
  "rejected_repository",
] as const;

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

async function eventIds(c: Client, repoId: string): Promise<string[]> {
  const r = await c.query<{ id: string }>(
    `select id from tower_events where repository_id = $1 order by id`,
    [repoId],
  );
  return r.rows.map((x) => x.id);
}

async function countEvents(c: Client, repoId: string, number: number): Promise<number> {
  const r = await c.query<{ n: number }>(
    `select count(*)::int as n from tower_events where repository_id = $1 and issue_number = $2`,
    [repoId, number],
  );
  return r.rows[0]!.n;
}

async function countObservations(c: Client, issueId: string): Promise<number> {
  const r = await c.query<{ n: number }>(
    `select count(*)::int as n from tower_observations where issue_id = $1`,
    [issueId],
  );
  return r.rows[0]!.n;
}

/** The issue row as jsonb, or null. */
async function issueJson(c: Client, issueId: string): Promise<Record<string, unknown> | null> {
  const r = await c.query<{ j: Record<string, unknown> }>(
    `select to_jsonb(i) as j from tower_issues i where id = $1`,
    [issueId],
  );
  return r.rows[0]?.j ?? null;
}

async function pushIds(c: Client, repoId: string): Promise<string[]> {
  const r = await c.query<{ id: string }>(
    `select p.id::text as id from tower_pushes p where p.repository_id = $1 order by p.id`,
    [repoId],
  );
  return r.rows.map((x) => x.id);
}

/**
 * Every PRD, wave, issue and repository row of the repository, plus its change
 * marker: what a push-row prune must never touch (TC-224-08).
 */
async function itemDigest(c: Client, repoId: string): Promise<string> {
  const r = await c.query<{ d: unknown }>(
    `select jsonb_build_object(
       'repo', (select to_jsonb(r) from tower_repositories r where id = $1),
       'marker', (select to_jsonb(m) from tower_change_markers m where repository_id = $1),
       'prds', (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]')
                  from tower_prds p where repository_id = $1),
       'waves', (select coalesce(jsonb_agg(to_jsonb(w) order by w.id), '[]')
                   from tower_waves w join tower_prds p on p.id = w.prd_id where p.repository_id = $1),
       'issues', (select coalesce(jsonb_agg(to_jsonb(i) order by i.id), '[]')
                    from tower_issues i where repository_id = $1)) as d`,
    [repoId],
  );
  return JSON.stringify(r.rows[0]!.d);
}

const ZERO: PruneResult = {
  pushes: 0,
  issue_events: 0,
  observations: 0,
  issues_finalized: 0,
  wave_events: 0,
  unplaced_events: 0,
};

describe.skipIf(!probe.available)("panel Layer 2.5 — S-224 tower.prune()", () => {
  beforeAll(() => {
    console.log(`[integration] ${probe.reason}`);
  });

  // ---- S-224-AC-1: a shipped issue's raw data goes, its summary stays ------

  it("TC-224-01: deletes the events and observations of an issue shipped 91 days ago, sets summary_final_at and keeps every summary column (AC-19)", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const id = await issue(c, r, 1, "91 days");
      for (let i = 0; i < 5; i++) await ev(c, r, { issue: 1, receivedAgo: "95 days" });
      await observations(c, id, 8);
      const before = (await issueJson(c, id))!;
      expect(before.summary_final_at).toBeNull();

      await prune(c);

      expect(await countEvents(c, r, 1)).toBe(0);
      expect(await countObservations(c, id)).toBe(0);
      const after = (await issueJson(c, id))!;
      expect(after.summary_final_at).not.toBeNull();
      // Set at the run's instant (now()), so it is reproducible inside the run.
      const now = await c.query<{ n: string }>(`select to_jsonb(now()) #>> '{}' as n`);
      expect(Date.parse(after.summary_final_at as string)).toBe(Date.parse(now.rows[0]!.n));
      // Every other column, the summary and `steps` included, is unchanged.
      expect({ ...after, summary_final_at: null }).toEqual(before);
    });
  });

  it("TC-224-02: only the old shipped issue loses data; no PRD, wave or issue row is deleted anywhere", async () => {
    await inTx(async (c) => {
      const a = await repo(c, "a");
      const old = await issue(c, a, 1, "91 days");
      await ev(c, a, { issue: 1, receivedAgo: "95 days" });
      await observations(c, old, 3);

      const b = await repo(c, "b");
      const p = await prd(c, b, "p");
      const w = await wave(c, p, "W1", null);
      const recent = await issue(c, b, 1, "10 days", w);
      const open = await issue(c, b, 2, null, w);
      await ev(c, b, { issue: 1, receivedAgo: "200 days" });
      await ev(c, b, { issue: 2, receivedAgo: "200 days" });
      await observations(c, recent, 2, "200 days");
      await observations(c, open, 2, "200 days");

      const rows = async () =>
        c
          .query<{ n: number }>(
            `select (select count(*) from tower_prds where repository_id in ($1, $2))
                  + (select count(*) from tower_waves w join tower_prds p on p.id = w.prd_id
                      where p.repository_id in ($1, $2))
                  + (select count(*) from tower_issues where repository_id in ($1, $2)) as n`,
            [a, b],
          )
          .then((x) => Number(x.rows[0]!.n));
      const itemsBefore = await rows();
      const bBefore = await towerDigest(c, b);

      await prune(c);

      expect(await countEvents(c, a, 1)).toBe(0);
      expect(await countObservations(c, old)).toBe(0);
      expect(await rows()).toBe(itemsBefore);
      expect(await towerDigest(c, b)).toBe(bBefore);
    });
  });

  // ---- S-224-AC-2: open and in-window issues keep everything ---------------

  it("TC-224-03: keeps the events and observations of an open issue and of one shipped 89 days ago, whatever their age", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const open = await issue(c, r, 1, null);
      const inside = await issue(c, r, 2, "89 days");
      for (const n of [1, 2]) {
        await ev(c, r, { issue: n, receivedAgo: "400 days" });
        await ev(c, r, { issue: n, receivedAgo: "400 days" });
      }
      await observations(c, open, 3, "400 days");
      await observations(c, inside, 3, "400 days");
      const before = await towerDigest(c, r);

      await prune(c);

      expect(await towerDigest(c, r)).toBe(before);
      expect((await issueJson(c, open))!.summary_final_at).toBeNull();
      expect((await issueJson(c, inside))!.summary_final_at).toBeNull();
    });
  });

  it("TC-224-04: an issue shipped exactly 90 days ago, or 1 ms less, is kept; 1 ms more is pruned (D-45)", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const exact = await issue(c, r, 1, "90 days");
      const under = await issue(c, r, 2, "89 days 23:59:59.999");
      const over = await issue(c, r, 3, "90 days 00:00:00.001");
      for (const n of [1, 2, 3]) await ev(c, r, { issue: n, receivedAgo: "120 days" });
      for (const id of [exact, under, over]) await observations(c, id, 2);

      await prune(c);

      expect(await countEvents(c, r, 1)).toBe(1);
      expect(await countEvents(c, r, 2)).toBe(1);
      expect(await countEvents(c, r, 3)).toBe(0);
      expect(await countObservations(c, exact)).toBe(2);
      expect(await countObservations(c, under)).toBe(2);
      expect(await countObservations(c, over)).toBe(0);
      expect((await issueJson(c, exact))!.summary_final_at).toBeNull();
      expect((await issueJson(c, under))!.summary_final_at).toBeNull();
      expect((await issueJson(c, over))!.summary_final_at).not.toBeNull();
    });
  });

  it("TC-224-15: an old shipped issue's held (unplaced) events go with it, even inside the unplaced-event window", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      await issue(c, r, 1, "91 days");
      await ev(c, r, { issue: 1, placed: false, receivedAgo: "1 day" });

      await prune(c);

      expect(await countEvents(c, r, 1)).toBe(0);
    });
  });

  // ---- S-224-AC-3: wave-level events follow their wave's shipped_at --------

  it("TC-224-05: prunes the wave-level events of a wave shipped 91 days ago and keeps an open wave's; tokens_total is unchanged", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const p = await prd(c, r, "p");
      const w1 = await wave(c, p, "W1", "91 days");
      await wave(c, p, "W2", null);
      const w3 = await wave(c, p, "W3", "90 days"); // exactly at the boundary: kept (D-45)
      await ev(c, r, { prdSlug: "p", waveKey: "W1", receivedAgo: "100 days" });
      await ev(c, r, {
        prdSlug: "p",
        waveKey: "W1",
        receivedAgo: "100 days",
        kind: "stage_result",
      });
      const keepW2 = await ev(c, r, { prdSlug: "p", waveKey: "W2", receivedAgo: "400 days" });
      const keepW3 = await ev(c, r, { prdSlug: "p", waveKey: "W3", receivedAgo: "400 days" });
      // Same wave key under another PRD of the same repository: not W1's.
      const p2 = await prd(c, r, "q");
      await wave(c, p2, "W1", null);
      const keepQ = await ev(c, r, { prdSlug: "q", waveKey: "W1", receivedAgo: "400 days" });
      const waveRow = async (id: string) =>
        (await c.query(`select to_jsonb(w) as j from tower_waves w where id = $1`, [id])).rows[0].j;
      const w1Before = await waveRow(w1);
      const w3Before = await waveRow(w3);

      await prune(c);

      expect((await eventIds(c, r)).sort()).toEqual([keepW2, keepW3, keepQ].sort());
      expect(await waveRow(w1)).toEqual(w1Before);
      expect((await waveRow(w1)).tokens_total).toBe(1234);
      expect(await waveRow(w3)).toEqual(w3Before);
    });
  });

  // ---- S-224-AC-4: unplaced events and push rows, strict boundaries --------

  it("TC-224-06: deletes unplaced events received 400 days and 30 days + 1 ms ago; keeps exactly 30 days and 29 days (D-37, D-45, D-64)", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      // Issue 50 never appeared in any snapshot (D-64); a wave event too.
      await ev(c, r, { issue: 50, placed: false, receivedAgo: "400 days" });
      await ev(c, r, { issue: 50, placed: false, receivedAgo: "30 days 00:00:00.001" });
      await ev(c, r, { prdSlug: "nope", waveKey: "W9", placed: false, receivedAgo: "31 days" });
      const exact = await ev(c, r, { issue: 50, placed: false, receivedAgo: "30 days" });
      const young = await ev(c, r, { issue: 50, placed: false, receivedAgo: "29 days" });

      await prune(c);

      expect((await eventIds(c, r)).sort()).toEqual([exact, young].sort());
    });
  });

  it("EC-32: the unplaced-event age limit applies to placed = false only", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      await issue(c, r, 1, null);
      const placed = await ev(c, r, { issue: 1, placed: true, receivedAgo: "400 days" });

      await prune(c);

      expect(await eventIds(c, r)).toEqual([placed]);
    });
  });

  it("TC-224-07: deletes push rows older than push_retention_days + 1 day (31 days) of every outcome, keeps the rest (D-74)", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const keep: string[] = [];
      for (const o of OUTCOMES) {
        await push(c, r, o, "32 days");
        await push(c, r, o, "31 days 00:00:00.001");
        keep.push(await push(c, r, o, "31 days")); // exactly at the boundary (D-45)
        keep.push(await push(c, r, o, "30 days 12:00:00")); // past 30 days, inside the + 1 day (D-74)
        keep.push(await push(c, r, o, "29 days"));
      }

      await prune(c);

      expect(await pushIds(c, r)).toEqual(keep.sort((x, y) => Number(x) - Number(y)));
    });
  });

  it("EC-21: push rows exactly 31 days and 31 days - 1 ms old are kept; 31 days + 1 ms is deleted (D-45, D-74)", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const exact = await push(c, r, "accepted", "31 days");
      const under = await push(c, r, "accepted", "30 days 23:59:59.999");
      await push(c, r, "accepted", "31 days 00:00:00.001");

      await prune(c);

      expect(await pushIds(c, r)).toEqual([exact, under]);
    });
  });

  it("TC-224-08: deleting push rows changes no issue, wave, PRD or repository row", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const p = await prd(c, r, "p");
      const w = await wave(c, p, "W1", "10 days");
      const id = await issue(c, r, 1, "10 days", w);
      await issue(c, r, 2, null, w);
      await observations(c, id, 2);
      for (const o of OUTCOMES) await push(c, r, o, "40 days");
      const before = await itemDigest(c, r);
      const events = await towerDigest(c, r);

      await prune(c);

      expect(await pushIds(c, r)).toEqual([]);
      expect(await itemDigest(c, r)).toBe(before);
      expect(await towerDigest(c, r)).toBe(events);
    });
  });

  // ---- S-224-AC-5: the daily job, idempotence, privileges ------------------

  it("TC-224-09: the tower-prune job runs tower.prune() daily at 03:37", async () => {
    const job = await withDb((c) =>
      c
        .query<{
          schedule: string;
          command: string;
          active: boolean;
        }>(`select schedule, command, active from cron.job where jobname = 'tower-prune'`)
        .then((r) => r.rows),
    );
    expect(job).toHaveLength(1);
    expect(job[0]!.schedule).toBe("37 3 * * *");
    expect(job[0]!.command).toMatch(/^\s*select\s+tower\.prune\(\)\s*$/);
    expect(job[0]!.active).toBe(true);
  });

  it("TC-224-10: a second run changes nothing, summary_final_at included", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const p = await prd(c, r, "p");
      const w = await wave(c, p, "W1", "91 days");
      const id = await issue(c, r, 1, "91 days", w);
      await issue(c, r, 2, null, w);
      for (let i = 0; i < 3; i++) await ev(c, r, { issue: 1, receivedAgo: "95 days" });
      await ev(c, r, { issue: 2, receivedAgo: "95 days" });
      await ev(c, r, { prdSlug: "p", waveKey: "W1", receivedAgo: "95 days" });
      await observations(c, id, 4);
      for (const age of ["400 days", "30 days 00:00:00.001", "30 days", "29 days"]) {
        await ev(c, r, { issue: 50, placed: false, receivedAgo: age });
      }
      for (const o of OUTCOMES) await push(c, r, o, "40 days");

      const first = await prune(c);
      const d1 = await towerDigest(c, r);
      const p1 = await pushIds(c, r);
      // The first run did real work in this repository.
      expect(first.issues_finalized).toBeGreaterThanOrEqual(1);
      expect(first.issue_events).toBeGreaterThanOrEqual(3);
      expect(first.wave_events).toBeGreaterThanOrEqual(1);
      expect(first.unplaced_events).toBeGreaterThanOrEqual(2);
      expect(first.pushes).toBeGreaterThanOrEqual(5);

      const second = await prune(c);
      expect(await towerDigest(c, r)).toBe(d1);
      expect(await pushIds(c, r)).toEqual(p1);
      // Same transaction, same now(): the second run finds nothing anywhere.
      expect(second).toEqual(ZERO);
    });
  });

  it("TC-224-11: anon and authenticated cannot execute tower.prune(); service_role can", async () => {
    const p = await withDb((c) =>
      c
        .query<{ anon: boolean; authed: boolean; svc: boolean; definer: boolean; path: string[] }>(
          `select has_function_privilege('anon', 'tower.prune()', 'execute') as anon,
                  has_function_privilege('authenticated', 'tower.prune()', 'execute') as authed,
                  has_function_privilege('service_role', 'tower.prune()', 'execute') as svc,
                  p.prosecdef as definer, p.proconfig as path
             from pg_proc p where p.oid = 'tower.prune()'::regprocedure`,
        )
        .then((r) => r.rows[0]!),
    );
    expect(p).toMatchObject({ anon: false, authed: false, svc: true, definer: true });
    expect(p.path).toEqual(["search_path=pg_catalog, pg_temp", "TimeZone=UTC"]);
  });

  // ---- S-224-AC-6: tower.config drives it, with defaults on bad values -----

  it("TC-224-12: a config change takes effect on the next run, with no migration", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const id = await issue(c, r, 1, "11 days");
      await ev(c, r, { issue: 1, receivedAgo: "12 days" });
      await observations(c, id, 2);
      await push(c, r, "accepted", "3 days");
      const keepPush = await push(c, r, "accepted", "2 days"); // exactly 1 + 1 days: kept
      await ev(c, r, { issue: 50, placed: false, receivedAgo: "6 days" });
      const keepUnplaced = await ev(c, r, { issue: 50, placed: false, receivedAgo: "5 days" });

      // With the defaults nothing here is old enough.
      await prune(c);
      expect(await countEvents(c, r, 1)).toBe(1);
      expect(await pushIds(c, r)).toHaveLength(2);
      expect(await countEvents(c, r, 50)).toBe(2);

      await c.query(
        `update tower.config set value = case key
           when 'event_retention_days' then '10'
           when 'push_retention_days'  then '1'
           when 'unplaced_event_days'  then '5' else value end`,
      );
      await prune(c);

      expect(await countEvents(c, r, 1)).toBe(0);
      expect(await countObservations(c, id)).toBe(0);
      expect((await issueJson(c, id))!.summary_final_at).not.toBeNull();
      expect(await pushIds(c, r)).toEqual([keepPush]);
      expect(await eventIds(c, r)).toEqual([keepUnplaced]);
    });
  });

  it("TC-224-13: a missing, non-numeric or empty event_retention_days falls back to 90 (D-67)", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const id = await issue(c, r, 1, "50 days");
      await ev(c, r, { issue: 1, receivedAgo: "60 days" });
      await observations(c, id, 2);
      const before = await towerDigest(c, r);

      for (const step of [
        `delete from tower.config where key = 'event_retention_days'`,
        `insert into tower.config (key, value) values ('event_retention_days', 'abc')`,
        `update tower.config set value = '' where key = 'event_retention_days'`,
        `update tower.config set value = '0' where key = 'event_retention_days'`,
        `update tower.config set value = '-5' where key = 'event_retention_days'`,
      ]) {
        await c.query(step);
        await prune(c);
        expect(await towerDigest(c, r), step).toBe(before);
        expect((await issueJson(c, id))!.summary_final_at, step).toBeNull();
      }
    });
  });

  it("TC-224-14: non-numeric push_retention_days and unplaced_event_days fall back to 30 (D-67, D-74)", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      await push(c, r, "accepted", "32 days");
      const keepPush = await push(c, r, "accepted", "2 days");
      await ev(c, r, { issue: 50, placed: false, receivedAgo: "31 days" });
      const keepEvent = await ev(c, r, { issue: 50, placed: false, receivedAgo: "2 days" });
      await c.query(
        `update tower.config set value = 'abc'
          where key in ('push_retention_days', 'unplaced_event_days')`,
      );

      await prune(c);

      expect(await pushIds(c, r)).toEqual([keepPush]);
      expect(await eventIds(c, r)).toEqual([keepEvent]);
    });
  });

  // ---- Edge cases (test plan §6) --------------------------------------------

  it("EC-18: a hidden shipped issue is pruned and frozen like any other and keeps its hidden_at", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const id = await issue(c, r, 1, "91 days");
      await c.query(`update tower_issues set hidden_at = now() - interval '5 days' where id = $1`, [
        id,
      ]);
      await ev(c, r, { issue: 1, receivedAgo: "95 days" });
      await observations(c, id, 3);
      const before = (await issueJson(c, id))!;
      expect(before.hidden_at).not.toBeNull();

      await prune(c);

      expect(await countEvents(c, r, 1)).toBe(0);
      expect(await countObservations(c, id)).toBe(0);
      const after = (await issueJson(c, id))!;
      expect(after.summary_final_at).not.toBeNull();
      expect(after.hidden_at).toBe(before.hidden_at);
      expect({ ...after, summary_final_at: null }).toEqual(before);
    });
  });

  it("EC-24: a wave shipped 91 days ago loses its wave-level events; its open issue keeps its events and observations", async () => {
    await inTx(async (c) => {
      const r = await repo(c, "a");
      const p = await prd(c, r, "p");
      const w = await wave(c, p, "W1", "91 days");
      const open = await issue(c, r, 1, null, w);
      const keep = [
        await ev(c, r, { issue: 1, receivedAgo: "200 days" }),
        await ev(c, r, { issue: 1, receivedAgo: "100 days", kind: "session_ended" }),
      ];
      await observations(c, open, 3, "200 days");
      await ev(c, r, { prdSlug: "p", waveKey: "W1", receivedAgo: "100 days" });
      await ev(c, r, {
        prdSlug: "p",
        waveKey: "W1",
        receivedAgo: "100 days",
        kind: "stage_result",
      });
      const before = (await issueJson(c, open))!;

      await prune(c);

      expect((await eventIds(c, r)).sort()).toEqual([...keep].sort());
      expect(await countObservations(c, open)).toBe(3);
      expect(await issueJson(c, open)).toEqual(before);
    });
  });

  describe("EC-22: tower.prune() and tower_apply_push run together on one repository (D-59, D-68)", () => {
    // Fixed pushes, reused for every repository (push ids are unique per
    // repository only), at fixed instants: the issue shipped 150 days before
    // the helpers' base instant, so it is prunable whenever the suite runs.
    const DAY = 86_400;
    const setup = [
      snapshot({
        pushId: randomUUID(),
        issues: [
          {
            number: 1,
            title: "race",
            steps: { build: cell("passed", -160 * DAY), shipped: cell("passed", -150 * DAY) },
          },
        ],
      }),
      event(
        "step_result",
        -155 * DAY,
        { issue_number: 1, step: "plan", result: "passed" },
        { pushId: randomUUID() },
      ),
    ];
    const racer = event(
      "step_result",
      20 * DAY,
      { issue_number: 1, step: "quality_gates", result: "failed" },
      { pushId: randomUUID() },
    );

    /** Comparable state without summary_final_at, which is each run's own now(). */
    async function state(c: Client, repoId: string): Promise<string> {
      const d = await comparableState(c, repoId);
      for (const i of d.issues as Record<string, unknown>[]) {
        expect(i.summary_final_at, "the prune froze the issue").not.toBeNull();
        delete i.summary_final_at;
      }
      return JSON.stringify(d);
    }

    async function seeded(c: Client, name: string): Promise<string> {
      const id = await repo(c, `race-${name}`);
      for (const p of setup) expect((await apply(c, id, p)).outcome).toBe("accepted");
      return id;
    }

    it("20 concurrent runs: no deadlock or error, and every final state is one of the two sequential orders", async () => {
      const a = new Client(localDbConfig());
      const b = new Client(localDbConfig());
      await a.connect();
      await b.connect();
      try {
        // The two sequential orders, as references.
        const pushFirst = await seeded(a, "ref-push-first");
        await apply(a, pushFirst, racer);
        await prune(a);
        const pruneFirst = await seeded(a, "ref-prune-first");
        await prune(a);
        expect((await apply(a, pruneFirst, racer)).ignored_events).toBe(1);
        const refs = [await state(a, pushFirst), await state(a, pruneFirst)];
        expect(refs[0], "the two orders are distinguishable").not.toBe(refs[1]);

        const seen = [0, 0];
        for (let i = 0; i < 20; i++) {
          const r = await seeded(a, `run${i}`);
          // Two real connections, both autocommit, started together.
          const [, pushed] = await Promise.all([prune(a), apply(b, r, racer)]);
          expect(pushed.outcome, `run ${i}`).toBe("accepted");
          const got = await state(a, r);
          expect(refs, `run ${i}: a sequential order`).toContain(got);
          seen[refs.indexOf(got)]!++;
        }
        console.log(`[EC-22] push-first ${seen[0]}, prune-first ${seen[1]} of 20`);
      } finally {
        await a.query(`delete from tower_repositories where full_name like '${PREFIX}-race-%'`);
        await a.end();
        await b.end();
      }
    });
  });

  describe("EC-23: a repository removed while the prune runs (S-220-AC-6)", () => {
    async function prunable(c: Client, name: string): Promise<string> {
      const id = await repo(c, `gone-${name}-${randomUUID().slice(0, 8)}`);
      await issue(c, id, 1, "91 days");
      await ev(c, id, { issue: 1, receivedAgo: "95 days" });
      return id;
    }
    const cleanup = (c: Client) =>
      c.query(`delete from tower_repositories where full_name like '${PREFIX}-gone-%'`);

    /** Waits until `pid` is blocked on a lock; fails after 5 s. */
    async function waitUntilBlocked(observer: Client, pid: number): Promise<void> {
      for (let i = 0; i < 100; i++) {
        const r = await observer.query(
          `select 1 from pg_locks where pid = $1 and not granted limit 1`,
          [pid],
        );
        if (r.rowCount) return;
        await new Promise((res) => setTimeout(res, 50));
      }
      throw new Error(`backend ${pid} never blocked on a lock`);
    }

    it("a removal committed while the prune waits for the repository lock: the prune completes and still prunes the others", async () => {
      const remover = new Client(localDbConfig());
      const pruner = new Client(localDbConfig());
      const observer = new Client(localDbConfig());
      await Promise.all([remover.connect(), pruner.connect(), observer.connect()]);
      try {
        const gone = await prunable(observer, "x");
        const other = await prunable(observer, "y");
        const pid = (await pruner.query<{ p: number }>(`select pg_backend_pid() as p`)).rows[0]!.p;

        // The removal takes the repository row lock first and holds it.
        await remover.query("begin");
        await remover.query(`delete from tower_repositories where id = $1`, [gone]);

        const run = prune(pruner);
        await waitUntilBlocked(observer, pid);
        await remover.query("commit");

        const result = await run;
        expect(result.issues_finalized).toBeGreaterThanOrEqual(1);
        expect(await countEvents(observer, other, 1)).toBe(0);
        const g = await observer.query(`select 1 from tower_repositories where id = $1`, [gone]);
        expect(g.rowCount).toBe(0);
        // And with the repository already gone, a further run completes too.
        await expect(prune(pruner)).resolves.toBeDefined();
      } finally {
        await remover.query("rollback").catch(() => {});
        await cleanup(observer);
        await Promise.all([remover.end(), pruner.end(), observer.end()]);
      }
    });

    it("a removal that arrives after the prune holds the lock waits for the prune, then succeeds", async () => {
      const remover = new Client(localDbConfig());
      const pruner = new Client(localDbConfig());
      await Promise.all([remover.connect(), pruner.connect()]);
      try {
        const gone = await prunable(remover, "z");
        await pruner.query("begin");
        await prune(pruner); // holds the repository lock until commit

        await remover.query(`set lock_timeout = '300ms'`);
        await expect(
          remover.query(`delete from tower_repositories where id = $1`, [gone]),
        ).rejects.toMatchObject({ code: "55P03" });

        await pruner.query("commit");
        await remover.query(`set lock_timeout = 0`);
        const d = await remover.query(`delete from tower_repositories where id = $1`, [gone]);
        expect(d.rowCount).toBe(1);
      } finally {
        await pruner.query("rollback").catch(() => {});
        await cleanup(remover);
        await Promise.all([remover.end(), pruner.end()]);
      }
    });
  });

  // ---- Serialization with tower_apply_push (D-59, D-68) --------------------

  it("TC-224-16: waits for a repository lock held by an in-flight push before freezing its issues (D-59, D-68)", async () => {
    // Committed set-up: the lock holder must see the rows. Cleaned up below.
    const holder = new Client(localDbConfig());
    await holder.connect();
    let repoId = "";
    try {
      repoId = await repo(holder, `lock-${randomUUID().slice(0, 8)}`);
      await issue(holder, repoId, 1, "91 days");
      await ev(holder, repoId, { issue: 1, receivedAgo: "95 days" });

      // tower_apply_push holds the repository row FOR UPDATE for its whole call.
      await holder.query("begin");
      await holder.query(`select 1 from tower_repositories where id = $1 for update`, [repoId]);

      await inTx(async (c) => {
        await c.query(`set local lock_timeout = '300ms'`);
        await expect(prune(c)).rejects.toMatchObject({ code: "55P03" });
      });
      await holder.query("rollback");

      // With the lock released the same run goes through.
      await inTx(async (c) => {
        await prune(c);
        expect(await countEvents(c, repoId, 1)).toBe(0);
      });
    } finally {
      await holder.query("rollback").catch(() => {});
      await holder.query(`delete from tower_repositories where full_name like '${PREFIX}-lock-%'`);
      await holder.end();
    }
  });
});

if (!probe.available) {
  describe("panel Layer 2.5 — S-224 tower.prune() (skipped)", () => {
    it.skip(`SKIPPED: ${probe.reason}`, () => {});
  });
}
