import { beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { createClient } from "@supabase/supabase-js";
import { localRestConfig, probeLocalDb, withDb } from "./db";

// Layer 2.5 — S-219 (#487): the Control Tower schema and `tower.config`.
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §3.1, TC-219-01 to
// TC-219-23 (TC-219-17 is the Layer 1 file scan in
// tests/unit/tower-migrations.test.ts). Spec §5.1, §5.2, §5.3 (`tower.config`),
// §5.4. Decisions D-19, D-22, D-33, D-34, D-36, D-49, D-50, D-58, D-60, D-62,
// D-67, D-72, D-77.
//
// Every test that writes runs inside a transaction that is rolled back, so the
// shared local database is left as it was. Docker-gated via `probeLocalDb`
// (in CI, `REQUIRE_LOCAL_DB=1` turns an unreachable stack into a failure).

const probe = await probeLocalDb();
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? process.env.ANON_KEY ?? "";

const TOWER_TABLES = [
  "tower_change_markers",
  "tower_events",
  "tower_issues",
  "tower_observations",
  "tower_prds",
  "tower_pushes",
  "tower_repositories",
  "tower_tokens",
  "tower_waves",
] as const;

/** Spec §5.2, in order (D-49). */
const STEP_KEYS = [
  "plan",
  "test_design",
  "build",
  "quality_gates",
  "coverage_gate",
  "fidelity_audit",
  "merged",
  "shipped",
] as const;
const STAGE_KEYS = [
  "refine",
  "spec",
  "stories",
  "publish",
  "plan",
  "build",
  "audit",
  "ship",
] as const;
const RESULTS = ["passed", "failed", "skipped", "in_progress", "pending"] as const;
const PUSH_OUTCOMES = [
  "accepted",
  "duplicate",
  "rejected_payload",
  "rejected_size",
  "rejected_repository",
] as const;

/** Spec §5.1: every column named for each table (TC-219-01). */
const EXPECTED_COLUMNS: Record<(typeof TOWER_TABLES)[number], string[]> = {
  tower_repositories: [
    "id",
    "full_name",
    "stale_threshold_hours",
    "last_accepted_at",
    "last_received_at",
    "last_push_outcome",
    "lanes",
    "lanes_observed_at",
    "created_at",
  ],
  tower_tokens: [
    "id",
    "repository_id",
    "public_id",
    "secret_hash",
    "created_at",
    "revoked_at",
    "last_used_at",
  ],
  tower_change_markers: ["repository_id", "seq", "changed_at"],
  tower_pushes: [
    "id",
    "repository_id",
    "push_id",
    "kind",
    "outcome",
    "contract_version",
    "branch",
    "is_default_branch",
    "received_at",
  ],
  tower_prds: [
    "id",
    "repository_id",
    "slug",
    "title",
    "roadmap_status",
    "content_observed_at",
    "last_activity_at",
    "hidden_at",
  ],
  tower_waves: [
    "id",
    "prd_id",
    "key",
    "name",
    "scope",
    "position",
    "stages",
    "content_observed_at",
    "first_observed_at",
    "shipped_at",
    "tokens_total",
    "models",
    "hidden_at",
  ],
  tower_issues: [
    "id",
    "repository_id",
    "prd_id",
    "wave_id",
    "number",
    "title",
    "steps",
    "subtasks_done",
    "subtasks_total",
    "coverage_gate",
    "coverage_gate_reason",
    "drift_findings",
    "pull_requests",
    "blocked_on_owner_since",
    "blocked",
    "content_observed_at",
    "first_observed_at",
    "shipped_at",
    "rework_count",
    "rework_keys",
    "waiting_seconds",
    "waiting_reported",
    "event_count",
    "workflow_agents",
    "tokens_total",
    "models",
    "summary_final_at",
    "hidden_at",
  ],
  tower_events: [
    "id",
    "repository_id",
    "push_id",
    "kind",
    "issue_number",
    "prd_slug",
    "wave_key",
    "workflow_agent",
    "observed_at",
    "received_at",
    "payload",
    "placed",
  ],
  tower_observations: ["id", "issue_id", "kind", "key", "value", "observed_at", "drift_findings"],
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Run `fn` in a transaction that is always rolled back. */
async function inTx<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  return withDb(async (c) => {
    await c.query("begin");
    try {
      return await fn(c);
    } finally {
      await c.query("rollback");
    }
  });
}

/** Run one statement under a savepoint so an expected failure doesn't abort the tx. */
async function attempt(c: Client, sql: string, params: unknown[] = []): Promise<void> {
  await c.query("savepoint s");
  try {
    await c.query(sql, params);
    await c.query("release savepoint s");
  } catch (err) {
    await c.query("rollback to savepoint s");
    throw err;
  }
}

async function seedRepo(c: Client, fullName = "s219/alpha"): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_repositories (full_name) values ($1) returning id`,
    [fullName],
  );
  return r.rows[0]!.id;
}

async function seedPrd(c: Client, repoId: string, slug = "prd-one"): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_prds (repository_id, slug, title, roadmap_status)
     values ($1, $2, 'PRD one', 'in_progress') returning id`,
    [repoId, slug],
  );
  return r.rows[0]!.id;
}

async function seedWave(c: Client, prdId: string, key = "Wave A"): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_waves (prd_id, key, name, position) values ($1, $2, $2, 0) returning id`,
    [prdId, key],
  );
  return r.rows[0]!.id;
}

async function seedIssue(
  c: Client,
  repoId: string,
  number = 1,
  prdId: string | null = null,
  waveId: string | null = null,
): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_issues (repository_id, prd_id, wave_id, number, title)
     values ($1, $2, $3, $4, 'Issue') returning id`,
    [repoId, prdId, waveId, number],
  );
  return r.rows[0]!.id;
}

let publicIdCounter = 0;
/** A fresh 12-character `a-z2-7` public id (D-55). */
function nextPublicId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let n = ++publicIdCounter;
  let s = "";
  for (let i = 0; i < 12; i++) {
    s = alphabet[n % 32]! + s;
    n = Math.floor(n / 32);
  }
  return s;
}

async function seedToken(
  c: Client,
  repoId: string,
  opts: { revoked?: boolean; publicId?: string } = {},
): Promise<string> {
  const publicId = opts.publicId ?? nextPublicId();
  await c.query(
    `insert into tower_tokens (repository_id, public_id, secret_hash, revoked_at)
     values ($1, $2, sha256(convert_to($2, 'UTF8')), $3)`,
    [repoId, publicId, opts.revoked ? new Date().toISOString() : null],
  );
  return publicId;
}

const PUSH_X = "11111111-1111-4111-8111-111111111111";
const PUSH_Y = "22222222-2222-4222-8222-222222222222";

async function insertPush(
  c: Client,
  repoId: string,
  pushId: string | null,
  outcome: string,
  kind: string | null = pushId ? "snapshot" : null,
): Promise<void> {
  await attempt(
    c,
    `insert into tower_pushes (repository_id, push_id, kind, outcome) values ($1, $2, $3, $4)`,
    [repoId, pushId, kind, outcome],
  );
}

async function insertEvent(c: Client, repoId: string, pushId: string): Promise<void> {
  await attempt(
    c,
    `insert into tower_events (repository_id, push_id, kind, issue_number, observed_at, payload)
     values ($1, $2, 'block_cleared', 1, now(), '{}'::jsonb)`,
    [repoId, pushId],
  );
}

async function insertObservation(
  c: Client,
  issueId: string,
  o: { kind: string; key: string; value: string; observedAt: string; drift: number | null },
): Promise<void> {
  await attempt(
    c,
    `insert into tower_observations (issue_id, kind, key, value, observed_at, drift_findings)
     values ($1, $2, $3, $4, $5, $6)`,
    [issueId, o.kind, o.key, o.value, o.observedAt, o.drift],
  );
}

function cell(result: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { result, observed_at: "2026-11-26T14:03:11Z", ...extra };
}

/** Seed one row in every tower table for a repository; returns the repository id. */
async function seedEverything(c: Client, fullName: string, pushId: string): Promise<string> {
  const repo = await seedRepo(c, fullName);
  await seedToken(c, repo);
  await c.query(`insert into tower_change_markers (repository_id) values ($1)`, [repo]);
  await insertPush(c, repo, pushId, "accepted");
  const prd = await seedPrd(c, repo);
  const wave = await seedWave(c, prd);
  const issue = await seedIssue(c, repo, 7, prd, wave);
  await insertEvent(c, repo, pushId);
  await insertObservation(c, issue, {
    kind: "step",
    key: "build",
    value: "passed",
    observedAt: "2026-11-26T14:03:11Z",
    drift: null,
  });
  return repo;
}

describe.skipIf(!probe.available)("panel Layer 2.5 — S-219 tower schema", () => {
  beforeAll(() => {
    console.log(`[integration] ${probe.reason}`);
  });

  // -------------------------------------------------------------------------
  // S-219-AC-1: tables, columns, keys, indexes, foreign keys
  // -------------------------------------------------------------------------
  describe("S-219-AC-1 tables, columns, keys and indexes", () => {
    it("TC-219-01: the nine tables exist with every column of spec §5.1", async () => {
      const rows = await withDb((c) =>
        c
          .query<{ table_name: string; column_name: string }>(
            `select table_name, column_name from information_schema.columns
              where table_schema = 'public' and table_name like 'tower\\_%'`,
          )
          .then((r) => r.rows),
      );
      const tables = [...new Set(rows.map((r) => r.table_name))].sort();
      expect(tables).toEqual([...TOWER_TABLES]);
      for (const [table, columns] of Object.entries(EXPECTED_COLUMNS)) {
        const have = rows.filter((r) => r.table_name === table).map((r) => r.column_name);
        for (const col of columns) {
          expect(have, `${table}.${col} missing`).toContain(col);
        }
      }
    });

    it("TC-219-01: the unique keys and the six indexes of spec §5.1 exist", async () => {
      const defs = await withDb((c) =>
        c
          .query<{ indexdef: string }>(
            `select indexdef from pg_indexes
              where schemaname = 'public' and tablename like 'tower\\_%'`,
          )
          .then((r) => r.rows.map((x) => x.indexdef)),
      );
      const has = (re: RegExp) => defs.some((d) => re.test(d));
      // Unique keys.
      expect(has(/UNIQUE INDEX .* ON public\.tower_repositories .*\(full_name\)/)).toBe(true);
      expect(has(/UNIQUE INDEX .* ON public\.tower_tokens .*\(public_id\)/)).toBe(true);
      expect(has(/UNIQUE INDEX .* ON public\.tower_prds .*\(repository_id, slug\)/)).toBe(true);
      expect(has(/UNIQUE INDEX .* ON public\.tower_waves .*\(prd_id, key\)/)).toBe(true);
      expect(has(/UNIQUE INDEX .* ON public\.tower_issues .*\(repository_id, number\)/)).toBe(true);
      expect(
        has(
          /UNIQUE INDEX .* ON public\.tower_tokens .*\(repository_id\) WHERE \(revoked_at IS NULL\)/,
        ),
      ).toBe(true);
      expect(
        has(
          /UNIQUE INDEX .* ON public\.tower_pushes .*\(repository_id, push_id\) WHERE \(outcome = 'accepted'/,
        ),
      ).toBe(true);
      expect(has(/UNIQUE INDEX .* ON public\.tower_events .*\(repository_id, push_id\)/)).toBe(
        true,
      );
      expect(
        has(
          /UNIQUE INDEX .* ON public\.tower_observations .*\(issue_id, kind, key, value, observed_at, drift_findings\) NULLS NOT DISTINCT/,
        ),
      ).toBe(true);
      // The six lookup indexes.
      expect(has(/ON public\.tower_observations .*\(issue_id, observed_at\)/)).toBe(true);
      expect(has(/ON public\.tower_issues .*\(repository_id, shipped_at\)/)).toBe(true);
      expect(has(/ON public\.tower_issues .*\(wave_id\)/)).toBe(true);
      expect(has(/ON public\.tower_events .*\(repository_id, issue_number\)/)).toBe(true);
      expect(has(/ON public\.tower_events .*\(repository_id\) WHERE \(placed = false\)/)).toBe(
        true,
      );
      expect(has(/ON public\.tower_pushes .*\(repository_id, received_at\)/)).toBe(true);
    });

    it("TC-219-02: natural keys are unique per parent, not globally", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        const prd = await seedPrd(c, repo, "same");
        await seedWave(c, prd, "Wave A");
        await seedIssue(c, repo, 42);
        await expect(
          attempt(c, `insert into tower_prds (repository_id, slug) values ($1, 'same')`, [repo]),
        ).rejects.toThrow(/duplicate key/);
        await expect(
          attempt(c, `insert into tower_waves (prd_id, key) values ($1, 'Wave A')`, [prd]),
        ).rejects.toThrow(/duplicate key/);
        await expect(
          attempt(c, `insert into tower_issues (repository_id, number) values ($1, 42)`, [repo]),
        ).rejects.toThrow(/duplicate key/);

        const other = await seedRepo(c, "s219/beta");
        await expect(seedIssue(c, other, 42)).resolves.toBeTruthy();
        await expect(seedPrd(c, other, "same")).resolves.toBeTruthy();
      });
    });

    it("TC-219-03: deleting a repository cascades to all eight child tables, and only its own", async () => {
      await inTx(async (c) => {
        const first = await seedEverything(c, "s219/first", PUSH_X);
        const second = await seedEverything(c, "s219/second", PUSH_Y);
        const counts = async (repo: string) =>
          (
            await c.query<Record<string, number>>(
              `select
                 (select count(*)::int from tower_tokens where repository_id = $1)         as tokens,
                 (select count(*)::int from tower_change_markers where repository_id = $1) as markers,
                 (select count(*)::int from tower_pushes where repository_id = $1)         as pushes,
                 (select count(*)::int from tower_prds where repository_id = $1)           as prds,
                 (select count(*)::int from tower_waves w join tower_prds p on p.id = w.prd_id
                   where p.repository_id = $1)                                             as waves,
                 (select count(*)::int from tower_issues where repository_id = $1)         as issues,
                 (select count(*)::int from tower_events where repository_id = $1)         as events,
                 (select count(*)::int from tower_observations o join tower_issues i on i.id = o.issue_id
                   where i.repository_id = $1)                                             as observations`,
              [repo],
            )
          ).rows[0]!;
        const one = {
          tokens: 1,
          markers: 1,
          pushes: 1,
          prds: 1,
          waves: 1,
          issues: 1,
          events: 1,
          observations: 1,
        };
        expect(await counts(first)).toEqual(one);

        // Count orphans directly (waves and observations hang off a deleted parent).
        const totals = async () =>
          (
            await c.query<{ waves: number; observations: number }>(
              `select (select count(*)::int from tower_waves) as waves,
                      (select count(*)::int from tower_observations) as observations`,
            )
          ).rows[0]!;
        const before = await totals();

        await c.query(`delete from tower_repositories where id = $1`, [first]);

        const zero = {
          tokens: 0,
          markers: 0,
          pushes: 0,
          prds: 0,
          waves: 0,
          issues: 0,
          events: 0,
          observations: 0,
        };
        expect(await counts(first)).toEqual(zero);
        expect(await totals()).toEqual({
          waves: before.waves - 1,
          observations: before.observations - 1,
        });
        expect(await counts(second)).toEqual(one);
      });
    });

    it.each([
      [
        "last_push_outcome 'ok'",
        `insert into tower_repositories (full_name, last_push_outcome) values ('s219/x', 'ok')`,
      ],
      [
        "stale_threshold_hours 0",
        `insert into tower_repositories (full_name, stale_threshold_hours) values ('s219/x', 0)`,
      ],
      [
        "stale_threshold_hours 721",
        `insert into tower_repositories (full_name, stale_threshold_hours) values ('s219/x', 721)`,
      ],
    ])("TC-219-04: rejects %s", async (_label, sql) => {
      await inTx(async (c) => {
        await expect(attempt(c, sql)).rejects.toThrow(/check constraint/);
      });
    });

    it.each([
      [
        "a push kind 'sync'",
        `insert into tower_pushes (repository_id, kind, outcome) values ($1, 'sync', 'rejected_payload')`,
      ],
      [
        "a push outcome 'failed'",
        `insert into tower_pushes (repository_id, outcome) values ($1, 'failed')`,
      ],
      [
        "a roadmap_status 'Done'",
        `insert into tower_prds (repository_id, slug, roadmap_status) values ($1, 'p', 'Done')`,
      ],
      [
        "a coverage_gate 'pass'",
        `insert into tower_issues (repository_id, number, coverage_gate) values ($1, 1, 'pass')`,
      ],
      ["an issue number 0", `insert into tower_issues (repository_id, number) values ($1, 0)`],
      [
        "an event kind 'deploy'",
        `insert into tower_events (repository_id, push_id, kind, observed_at, payload) values ($1, '${PUSH_X}', 'deploy', now(), '{}')`,
      ],
    ])("TC-219-04: rejects %s", async (_label, sql) => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        await expect(attempt(c, sql, [repo])).rejects.toThrow(/check constraint/);
      });
    });

    it("TC-219-04: rejects an observation kind 'gate', a step observation with an unknown key or value, and a block key other than owner/other", async () => {
      await inTx(async (c) => {
        const issue = await seedIssue(c, await seedRepo(c));
        const at = "2026-11-26T14:03:11Z";
        for (const o of [
          { kind: "gate", key: "build", value: "passed" },
          { kind: "step", key: "deploy", value: "passed" },
          { kind: "step", key: "build", value: "done" },
          { kind: "block", key: "someone", value: "raised" },
          { kind: "block", key: "owner", value: "opened" },
          { kind: "review", key: "r-1", value: "approved" },
        ]) {
          await expect(
            insertObservation(c, issue, { ...o, observedAt: at, drift: null }),
            JSON.stringify(o),
          ).rejects.toThrow(/check constraint/);
        }
        for (const o of [
          { kind: "step", key: "fidelity_audit", value: "passed" },
          { kind: "block", key: "owner", value: "raised" },
          { kind: "block", key: "other", value: "cleared" },
          { kind: "review", key: "r-1", value: "changes_requested" },
        ]) {
          await expect(
            insertObservation(c, issue, { ...o, observedAt: at, drift: null }),
          ).resolves.toBeUndefined();
        }
      });
    });

    it("TC-219-04: accepts the five push outcomes, the stale threshold bounds and null", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        for (const outcome of PUSH_OUTCOMES) {
          await expect(insertPush(c, repo, null, outcome, null)).resolves.toBeUndefined();
          await expect(
            attempt(c, `update tower_repositories set last_push_outcome = $2 where id = $1`, [
              repo,
              outcome,
            ]),
          ).resolves.toBeUndefined();
        }
        for (const hours of [1, 720, null]) {
          await expect(
            attempt(c, `update tower_repositories set stale_threshold_hours = $2 where id = $1`, [
              repo,
              hours,
            ]),
          ).resolves.toBeUndefined();
        }
      });
    });

    it("TC-219-05: no tower foreign key references a non-tower table (D-19)", async () => {
      const fks = await withDb((c) =>
        c
          .query<{ src: string; dst: string }>(
            `select conrelid::regclass::text as src, confrelid::regclass::text as dst
               from pg_constraint
              where contype = 'f' and conrelid::regclass::text like 'tower\\_%'`,
          )
          .then((r) => r.rows),
      );
      expect(fks.length).toBeGreaterThan(0);
      for (const fk of fks) {
        expect(fk.dst, `${fk.src} references ${fk.dst}`).toMatch(/^tower_/);
      }
    });
  });

  // -------------------------------------------------------------------------
  // S-219-AC-2: full_name is unique and lowercase owner/name (D-50)
  // -------------------------------------------------------------------------
  describe("S-219-AC-2 full_name", () => {
    it("TC-219-06: accepts well-formed lowercase names", async () => {
      await inTx(async (c) => {
        for (const name of ["llipe/riel", "a_b.c-d/e.f", "0/0"]) {
          await expect(seedRepo(c, name)).resolves.toBeTruthy();
        }
      });
    });

    it("TC-219-07: rejects a repeat, never stores uppercase, rejects malformed names", async () => {
      await inTx(async (c) => {
        await seedRepo(c, "llipe/riel");
        await expect(
          attempt(c, `insert into tower_repositories (full_name) values ('llipe/riel')`),
        ).rejects.toThrow(/duplicate key/);
        for (const upper of ["LLIPE/RIEL", "Llipe/riel"]) {
          await expect(
            attempt(c, `insert into tower_repositories (full_name) values ($1)`, [upper]),
          ).rejects.toThrow(/check constraint|duplicate key/);
        }
        const stored = await c.query<{ n: number }>(
          `select count(*)::int as n from tower_repositories where full_name <> lower(full_name)`,
        );
        expect(stored.rows[0]!.n).toBe(0);
        for (const bad of [
          "llipe",
          "llipe/riel/x",
          "/riel",
          "llipe/",
          "llipe/ri el",
          " llipe/riel",
          "",
        ]) {
          await expect(
            attempt(c, `insert into tower_repositories (full_name) values ($1)`, [bad]),
            JSON.stringify(bad),
          ).rejects.toThrow(/check constraint/);
        }
      });
    });
  });

  // -------------------------------------------------------------------------
  // S-219-AC-3: push, event and observation uniqueness; hidden_at (D-33, D-36,
  // D-58, D-60, D-62, D-77)
  // -------------------------------------------------------------------------
  describe("S-219-AC-3 uniqueness and hidden_at", () => {
    it("TC-219-19 / TC-219-20: only accepted pushes are unique per repository (D-33)", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        // TC-219-19: all six succeed.
        await insertPush(c, repo, PUSH_X, "rejected_payload");
        await insertPush(c, repo, PUSH_X, "rejected_payload");
        await insertPush(c, repo, null, "rejected_size", null);
        await insertPush(c, repo, null, "rejected_size", null);
        await insertPush(c, repo, PUSH_X, "accepted");
        await insertPush(c, repo, PUSH_X, "duplicate");
        const n = await c.query<{ n: number }>(
          `select count(*)::int as n from tower_pushes where repository_id = $1`,
          [repo],
        );
        expect(n.rows[0]!.n).toBe(6);

        // TC-219-20: a second accepted X fails; X accepted elsewhere succeeds.
        await expect(insertPush(c, repo, PUSH_X, "accepted")).rejects.toThrow(/duplicate key/);
        const other = await seedRepo(c, "s219/beta");
        await expect(insertPush(c, other, PUSH_X, "accepted")).resolves.toBeUndefined();
      });
    });

    it("TC-219-21: events are unique per (repository, push_id); observations are stored once, null drift included (D-36, D-77)", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        const issue = await seedIssue(c, repo);
        await insertEvent(c, repo, PUSH_Y);
        await expect(insertEvent(c, repo, PUSH_Y)).rejects.toThrow(/duplicate key/);
        await expect(
          insertEvent(c, await seedRepo(c, "s219/beta"), PUSH_Y),
        ).resolves.toBeUndefined();

        const t = "2026-11-26T14:03:11.000Z";
        const step = {
          kind: "step",
          key: "quality_gates",
          value: "failed",
          observedAt: t,
          drift: null,
        };
        await insertObservation(c, issue, step);
        await expect(insertObservation(c, issue, step)).rejects.toThrow(/duplicate key/);

        const audit = {
          kind: "step",
          key: "fidelity_audit",
          value: "passed",
          observedAt: t,
          drift: 2,
        };
        await insertObservation(c, issue, audit);
        await expect(insertObservation(c, issue, audit)).rejects.toThrow(/duplicate key/);

        await expect(
          insertObservation(c, issue, { ...step, observedAt: "2026-11-26T14:03:11.001Z" }),
        ).resolves.toBeUndefined();
        await expect(
          insertObservation(c, issue, { ...step, value: "passed" }),
        ).resolves.toBeUndefined();
      });
    });

    it("TC-219-22: drift_findings is part of the observation key (D-62)", async () => {
      await inTx(async (c) => {
        const issue = await seedIssue(c, await seedRepo(c));
        const base = {
          kind: "step",
          key: "fidelity_audit",
          value: "passed",
          observedAt: "2026-11-26T14:03:11Z",
        };
        await insertObservation(c, issue, { ...base, drift: 0 });
        await expect(insertObservation(c, issue, { ...base, drift: 3 })).resolves.toBeUndefined();
        await expect(insertObservation(c, issue, { ...base, drift: 3 })).rejects.toThrow(
          /duplicate key/,
        );
      });
    });

    it("TC-219-23: hidden_at is a nullable timestamptz on PRDs, waves and issues; no removal columns (D-58, D-60)", async () => {
      const cols = await withDb((c) =>
        c
          .query<{
            table_name: string;
            column_name: string;
            data_type: string;
            is_nullable: string;
          }>(
            `select table_name, column_name, data_type, is_nullable from information_schema.columns
              where table_schema = 'public' and table_name like 'tower\\_%'`,
          )
          .then((r) => r.rows),
      );
      for (const table of ["tower_prds", "tower_waves", "tower_issues"]) {
        const hidden = cols.find((x) => x.table_name === table && x.column_name === "hidden_at");
        expect(hidden, `${table}.hidden_at`).toMatchObject({
          data_type: "timestamp with time zone",
          is_nullable: "YES",
        });
      }
      const forbidden = cols.filter((x) =>
        ["removed_at", "seen_on_default", "last_default_snapshot_sent_at"].includes(x.column_name),
      );
      expect(forbidden).toEqual([]);

      await inTx(async (c) => {
        const repo = await seedRepo(c);
        const prd = await seedPrd(c, repo);
        const wave = await seedWave(c, prd);
        const issue = await seedIssue(c, repo, 1, prd, wave);
        const r = await c.query<{ p: string | null; w: string | null; i: string | null }>(
          `select (select hidden_at from tower_prds where id = $1)   as p,
                  (select hidden_at from tower_waves where id = $2)  as w,
                  (select hidden_at from tower_issues where id = $3) as i`,
          [prd, wave, issue],
        );
        expect(r.rows[0]).toEqual({ p: null, w: null, i: null });
      });
    });
  });

  // -------------------------------------------------------------------------
  // S-219-AC-4: one active token per repository (D-11)
  // -------------------------------------------------------------------------
  describe("S-219-AC-4 tokens", () => {
    it("TC-219-08: a second active token for one repository is rejected", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        await seedToken(c, repo);
        await c.query("savepoint s");
        await expect(seedToken(c, repo)).rejects.toThrow(/duplicate key/);
        await c.query("rollback to savepoint s");
      });
    });

    it("TC-219-09: revoked tokens plus one active are allowed; a reused public_id is not", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        const reused = await seedToken(c, repo, { revoked: true });
        await seedToken(c, repo, { revoked: true });
        await expect(seedToken(c, repo)).resolves.toBeTruthy();
        await expect(seedToken(c, await seedRepo(c, "s219/beta"))).resolves.toBeTruthy();
        await c.query("savepoint s");
        await expect(
          seedToken(c, await seedRepo(c, "s219/gamma"), { publicId: reused }),
        ).rejects.toThrow(/duplicate key/);
        await c.query("rollback to savepoint s");
      });
    });

    it("rejects a malformed public_id and a secret_hash that is not 32 bytes (D-55)", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        for (const pid of ["ABCDEFGHIJKL", "abcdefghijk", "abcdefghijk1", "abcdefghijklm"]) {
          await expect(
            attempt(
              c,
              `insert into tower_tokens (repository_id, public_id, secret_hash) values ($1, $2, sha256('x'))`,
              [repo, pid],
            ),
            pid,
          ).rejects.toThrow(/check constraint/);
        }
        await expect(
          attempt(
            c,
            `insert into tower_tokens (repository_id, public_id, secret_hash) values ($1, 'abcdefghijkl', '\\x00'::bytea)`,
            [repo],
          ),
        ).rejects.toThrow(/check constraint/);
      });
    });
  });

  // -------------------------------------------------------------------------
  // S-219-AC-5: steps and stages keys and results (D-49)
  // -------------------------------------------------------------------------
  describe("S-219-AC-5 result cells", () => {
    async function setSteps(c: Client, issue: string, steps: unknown) {
      await attempt(c, `update tower_issues set steps = $2::jsonb where id = $1`, [
        issue,
        JSON.stringify(steps),
      ]);
    }
    async function setStages(c: Client, wave: string, stages: unknown) {
      await attempt(c, `update tower_waves set stages = $2::jsonb where id = $1`, [
        wave,
        JSON.stringify(stages),
      ]);
    }

    it("TC-219-10: accepts the empty object, one key, and all eight keys with each result", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        const wave = await seedWave(c, await seedPrd(c, repo));
        const issue = await seedIssue(c, repo);
        await expect(setSteps(c, issue, {})).resolves.toBeUndefined();
        await expect(setStages(c, wave, {})).resolves.toBeUndefined();
        await expect(setSteps(c, issue, { build: cell("in_progress") })).resolves.toBeUndefined();
        await expect(setStages(c, wave, { refine: cell("passed") })).resolves.toBeUndefined();
        for (const result of RESULTS) {
          const extra = result === "skipped" ? { reason: "n/a" } : {};
          await expect(
            setSteps(c, issue, Object.fromEntries(STEP_KEYS.map((k) => [k, cell(result, extra)]))),
            `steps ${result}`,
          ).resolves.toBeUndefined();
          await expect(
            setStages(c, wave, Object.fromEntries(STAGE_KEYS.map((k) => [k, cell(result, extra)]))),
            `stages ${result}`,
          ).resolves.toBeUndefined();
        }
        // A missing key stays missing; it is not stored as `pending`.
        await setSteps(c, issue, { build: cell("passed") });
        const r = await c.query<{ has_plan: boolean }>(
          `select steps ? 'plan' as has_plan from tower_issues where id = $1`,
          [issue],
        );
        expect(r.rows[0]!.has_plan).toBe(false);
      });
    });

    it("TC-219-10: new rows default to an empty object", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        const wave = await seedWave(c, await seedPrd(c, repo));
        const issue = await seedIssue(c, repo);
        const r = await c.query<{ steps: unknown; stages: unknown }>(
          `select (select steps from tower_issues where id = $1) as steps,
                  (select stages from tower_waves where id = $2) as stages`,
          [issue, wave],
        );
        expect(r.rows[0]).toEqual({ steps: {}, stages: {} });
      });
    });

    it("TC-219-11: rejects unknown keys, keys of the other list, and unknown results", async () => {
      await inTx(async (c) => {
        const repo = await seedRepo(c);
        const wave = await seedWave(c, await seedPrd(c, repo));
        const issue = await seedIssue(c, repo);
        const bad: [string, () => Promise<void>][] = [
          ["steps.deploy", () => setSteps(c, issue, { deploy: cell("passed") })],
          ["steps.refine (stage-only)", () => setSteps(c, issue, { refine: cell("passed") })],
          ["stages.merged (step-only)", () => setStages(c, wave, { merged: cell("passed") })],
          ["result done", () => setSteps(c, issue, { build: cell("done") })],
          ["result PASSED", () => setStages(c, wave, { build: cell("PASSED") })],
          ["cell without result", () => setSteps(c, issue, { build: { observed_at: "x" } })],
          ["result as array", () => setSteps(c, issue, { build: { result: ["passed"] } })],
          ["cell not an object", () => setSteps(c, issue, { build: "passed" })],
          ["steps not an object", () => setSteps(c, issue, [cell("passed")])],
        ];
        for (const [label, run] of bad) {
          await expect(run(), label).rejects.toThrow(/check constraint/);
        }
        // `plan` and `build` are in both lists (D-49).
        for (const k of ["plan", "build"]) {
          await expect(setSteps(c, issue, { [k]: cell("passed") })).resolves.toBeUndefined();
          await expect(setStages(c, wave, { [k]: cell("passed") })).resolves.toBeUndefined();
        }
      });
    });

    it("TC-219-12: a skipped cell with no reason is accepted by the schema (S-221 enforces it)", async () => {
      await inTx(async (c) => {
        const issue = await seedIssue(c, await seedRepo(c));
        await expect(setSteps(c, issue, { build: { result: "skipped" } })).resolves.toBeUndefined();
      });
    });
  });

  // -------------------------------------------------------------------------
  // S-219-AC-6: tower.config (D-14, D-15, D-29, D-37, D-67)
  // -------------------------------------------------------------------------
  describe("S-219-AC-6 tower.config", () => {
    it("TC-219-13: holds exactly the five defaults", async () => {
      const rows = await withDb((c) =>
        c
          .query<{ key: string; value: string }>(`select key, value from tower.config order by key`)
          .then((r) => r.rows),
      );
      expect(rows).toEqual([
        { key: "default_window_days", value: "14" },
        { key: "event_retention_days", value: "90" },
        { key: "push_retention_days", value: "30" },
        { key: "stale_threshold_hours", value: "24" },
        { key: "unplaced_event_days", value: "30" },
      ]);
    });

    it("tower.config_int returns each default, and falls back when a value is not a number (D-67)", async () => {
      await inTx(async (c) => {
        const read = async (key: string) =>
          (await c.query<{ v: number }>(`select tower.config_int($1) as v`, [key])).rows[0]!.v;
        expect(await read("stale_threshold_hours")).toBe(24);
        expect(await read("event_retention_days")).toBe(90);
        expect(await read("push_retention_days")).toBe(30);
        expect(await read("default_window_days")).toBe(14);
        expect(await read("unplaced_event_days")).toBe(30);

        await c.query(`update tower.config set value = '48' where key = 'stale_threshold_hours'`);
        expect(await read("stale_threshold_hours")).toBe(48);
        for (const v of ["abc", "", "-1", "0", "1.5", "999999"]) {
          await c.query(`update tower.config set value = $1 where key = 'push_retention_days'`, [
            v,
          ]);
          expect(await read("push_retention_days"), JSON.stringify(v)).toBe(30);
        }
        await c.query(`delete from tower.config where key = 'event_retention_days'`);
        expect(await read("event_retention_days")).toBe(90);
        await expect(attempt(c, `select tower.config_int('no_such_key')`)).rejects.toThrow(
          /unknown tower setting/,
        );
      });
    });

    it("TC-219-14: anon and authenticated have no privilege on the tower schema", async () => {
      const privs = await withDb((c) =>
        c
          .query<Record<string, boolean>>(
            `select has_schema_privilege('anon', 'tower', 'usage')                           as anon_usage,
                    has_schema_privilege('authenticated', 'tower', 'usage')                  as authed_usage,
                    has_table_privilege('anon', 'tower.config', 'select')                    as anon_select,
                    has_table_privilege('authenticated', 'tower.config', 'select')           as authed_select,
                    has_function_privilege('anon', 'tower.config_int(text)', 'execute')      as anon_exec,
                    has_function_privilege('authenticated', 'tower.config_int(text)', 'execute') as authed_exec,
                    has_table_privilege('service_role', 'tower.config', 'select')            as svc_select,
                    has_function_privilege('service_role', 'tower.config_int(text)', 'execute') as svc_exec`,
          )
          .then((r) => r.rows[0]!),
      );
      expect(privs).toEqual({
        anon_usage: false,
        authed_usage: false,
        anon_select: false,
        authed_select: false,
        anon_exec: false,
        authed_exec: false,
        svc_select: true,
        svc_exec: true,
      });
    });

    it.skipIf(!ANON_KEY)(
      "TC-219-14: the anon key reads no tower.config row through PostgREST",
      async () => {
        const { url } = localRestConfig();
        const anon = createClient(url, ANON_KEY, { auth: { persistSession: false } });
        const { data, error } = await anon.schema("tower").from("config").select("*");
        if (!error) expect(data ?? []).toHaveLength(0);
        else expect(error).toBeTruthy();
      },
    );
  });

  // -------------------------------------------------------------------------
  // S-219-AC-7: deny-all RLS on every tower table
  // -------------------------------------------------------------------------
  describe("S-219-AC-7 deny-all RLS", () => {
    it("TC-219-15: RLS is enabled with zero policies on all nine tables", async () => {
      const rows = await withDb((c) =>
        c
          .query<{ relname: string; rls: boolean; policies: number }>(
            `select c.relname, c.relrowsecurity as rls,
                    (select count(*)::int from pg_policies p
                      where p.schemaname = 'public' and p.tablename = c.relname) as policies
               from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'tower\\_%'
              order by c.relname`,
          )
          .then((r) => r.rows),
      );
      expect(rows.map((r) => r.relname)).toEqual([...TOWER_TABLES]);
      for (const r of rows) expect(r, r.relname).toMatchObject({ rls: true, policies: 0 });
    });

    it("TC-219-16: rls-deny-all's enumeration covers the nine tables without an edit", async () => {
      // The same query rls-deny-all.test.ts runs (it is not edited by S-219).
      const names = await withDb((c) =>
        c
          .query<{ table_name: string }>(
            `select table_name from information_schema.tables
              where table_schema = 'public' and table_type = 'BASE TABLE'`,
          )
          .then((r) => r.rows.map((x) => x.table_name)),
      );
      for (const t of TOWER_TABLES) expect(names).toContain(t);
    });

    it("TC-219-16: the anon role reads no row and cannot insert while rows exist (non-vacuous)", async () => {
      await inTx(async (c) => {
        const repo = await seedEverything(c, "s219/rls", PUSH_X);
        for (const t of TOWER_TABLES) {
          const n = await c.query<{ n: number }>(`select count(*)::int as n from ${t}`);
          expect(n.rows[0]!.n, `${t} seeded`).toBeGreaterThan(0);
        }
        await c.query(`set local role anon`);
        for (const t of TOWER_TABLES) {
          const seen = await c
            .query("savepoint s")
            .then(() => c.query<{ n: number }>(`select count(*)::int as n from ${t}`))
            .then(
              async (r) => {
                await c.query("release savepoint s");
                return r.rows[0]!.n;
              },
              async () => {
                await c.query("rollback to savepoint s");
                return 0; // a permission error is also a deny
              },
            );
          expect(seen, t).toBe(0);
        }
        await expect(
          attempt(c, `insert into tower_repositories (full_name) values ('s219/anon')`),
        ).rejects.toThrow(/row-level security|permission denied/);
        await expect(
          attempt(c, `insert into tower_change_markers (repository_id) values ($1)`, [repo]),
        ).rejects.toThrow(/row-level security|permission denied/);
      });
    });
  });

  // -------------------------------------------------------------------------
  // S-219-AC-8: no existing object is touched. TC-219-17 is the L1 SQL scan
  // (tests/unit/tower-migrations.test.ts); TC-219-18 is the full existing
  // integration suite staying green, which CI runs on the story PR.
  // -------------------------------------------------------------------------
  describe("S-219-AC-8 additive only", () => {
    // S-232 (#500, D-24): Wave B publishes the change marker, and only it.
    it("publishes no tower table for Realtime but the change marker (S-232, spec §5.4)", async () => {
      const rows = await withDb((c) =>
        c
          .query<{ tablename: string }>(
            `select tablename from pg_publication_tables
              where pubname = 'supabase_realtime' and tablename like 'tower\\_%'`,
          )
          .then((r) => r.rows),
      );
      expect(rows).toEqual([{ tablename: "tower_change_markers" }]);
    });
  });
});

if (!probe.available) {
  describe("panel Layer 2.5 — S-219 tower schema (skipped)", () => {
    it.skip(`SKIPPED: ${probe.reason}`, () => {});
  });
}
