import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "pg";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { localRestConfig, probeLocalDb, withDb } from "./db";
import {
  resolveRegisterTowerRepository,
  resolveRemoveTowerRepository,
  resolveRevokeTowerToken,
  resolveRotateTowerToken,
  resolveSetTowerStaleThreshold,
} from "@/lib/domain/tower-repository-save";
import { towerLifecycleStore, towerTokenVerifyDeps } from "@/lib/tower/queries";
import { TOWER_TOKEN_REFUSED, generateTowerToken, verifyTowerToken } from "@/lib/tower/token";

// Layer 2.5 — S-220 (#488): the tower token and repository lifecycle through
// the real queries (PostgREST, service role) against real Postgres.
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §3.2, TC-220-03,
// TC-220-04, TC-220-09 to TC-220-20, TC-220-22, TC-220-23, TC-220-25,
// TC-220-26 and EC-29. Spec §5.1, §6.3, §7. Decisions D-11, D-29, D-50, D-51,
// D-54, D-55, D-76.
//
// Every repository this file creates is named `s220…/…` and is removed before
// and after each test, so the shared local database is left as it was.

const probe = await probeLocalDb();
let client: SupabaseClient;

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest();
const secretOf = (token: string) => token.split(".")[1]!;

const store = () => towerLifecycleStore(client);
const generate = generateTowerToken;
const verify = (token: string) => verifyTowerToken(`Bearer ${token}`, towerTokenVerifyDeps(client));

async function cleanup(): Promise<void> {
  await withDb((c) => c.query(`delete from tower_repositories where full_name like 's220%'`));
}

async function register(name: string): Promise<{ id: string; token: string }> {
  const r = await resolveRegisterTowerRepository(name, { store: store(), generate });
  if (!r.ok) throw new Error(`register ${name}: ${r.code}`);
  return { id: r.repositoryId, token: r.token };
}

async function count(c: Client, sql: string, params: unknown[] = []): Promise<number> {
  const r = await c.query<{ n: number }>(`select count(*)::int as n from (${sql}) q`, params);
  return r.rows[0]!.n;
}

const activeTokens = (repoId: string) =>
  withDb((c) =>
    count(c, `select 1 from tower_tokens where repository_id = $1 and revoked_at is null`, [
      repoId,
    ]),
  );

/** One row in every table under a repository (TC-220-17). */
async function seedChildren(c: Client, repoId: string): Promise<void> {
  const prd = await c.query<{ id: string }>(
    `insert into tower_prds (repository_id, slug, title, roadmap_status)
     values ($1, 'prd-one', 'PRD one', 'in_progress') returning id`,
    [repoId],
  );
  const wave = await c.query<{ id: string }>(
    `insert into tower_waves (prd_id, key, name, position) values ($1, 'Wave A', 'Wave A', 0) returning id`,
    [prd.rows[0]!.id],
  );
  const issue = await c.query<{ id: string }>(
    `insert into tower_issues (repository_id, prd_id, wave_id, number, title)
     values ($1, $2, $3, 7, 'Issue') returning id`,
    [repoId, prd.rows[0]!.id, wave.rows[0]!.id],
  );
  await c.query(
    `insert into tower_pushes (repository_id, push_id, kind, outcome) values ($1, $2, 'snapshot', 'accepted')`,
    [repoId, randomUUID()],
  );
  await c.query(
    `insert into tower_events (repository_id, push_id, kind, issue_number, observed_at, payload)
     values ($1, $2, 'block_cleared', 7, now(), '{}'::jsonb)`,
    [repoId, randomUUID()],
  );
  await c.query(
    `insert into tower_observations (issue_id, kind, key, value, observed_at)
     values ($1, 'step', 'build', 'passed', now())`,
    [issue.rows[0]!.id],
  );
}

const CHILD_COUNTS = `
  select
    (select count(*) from tower_tokens where repository_id = $1)::int as tokens,
    (select count(*) from tower_change_markers where repository_id = $1)::int as markers,
    (select count(*) from tower_pushes where repository_id = $1)::int as pushes,
    (select count(*) from tower_prds where repository_id = $1)::int as prds,
    (select count(*) from tower_waves w join tower_prds p on p.id = w.prd_id where p.repository_id = $1)::int as waves,
    (select count(*) from tower_issues where repository_id = $1)::int as issues,
    (select count(*) from tower_events where repository_id = $1)::int as events,
    (select count(*) from tower_observations o join tower_issues i on i.id = o.issue_id where i.repository_id = $1)::int as observations`;

describe.skipIf(!probe.available)(
  "panel Layer 2.5 — S-220 tower token and repository lifecycle",
  () => {
    beforeAll(() => {
      console.log(`[integration] ${probe.reason}`);
      const { url, serviceKey } = localRestConfig();
      client = createClient(url, serviceKey, { auth: { persistSession: false } });
    });
    beforeEach(cleanup);
    afterEach(cleanup);
    afterAll(cleanup);

    // ---- S-220-AC-1, S-220-AC-2, S-220-AC-4 ---------------------------------

    it("TC-220-09: register creates one repository, one active token and one change marker", async () => {
      const { id, token } = await register("s220/riel");
      const counts = await withDb((c) => c.query(CHILD_COUNTS, [id]).then((r) => r.rows[0]));
      expect(counts).toMatchObject({ tokens: 1, markers: 1 });
      expect(await activeTokens(id)).toBe(1);
      const marker = await withDb((c) =>
        c
          .query(`select seq::int as seq from tower_change_markers where repository_id = $1`, [id])
          .then((r) => r.rows[0]),
      );
      expect(marker).toEqual({ seq: 0 });
      // TC-220-04: the returned token verifies to the new repository id.
      await expect(verify(token)).resolves.toMatchObject({ ok: true, repositoryId: id });
    });

    it("TC-220-03: no column of any tower row holds the plain token or the secret", async () => {
      const { id, token } = await register("s220/riel");
      const rows = await withDb((c) =>
        c
          .query<{ t: string }>(
            `select row_to_json(r)::text as t from tower_repositories r where id = $1
           union all select row_to_json(t)::text from tower_tokens t where repository_id = $1
           union all select row_to_json(m)::text from tower_change_markers m where repository_id = $1`,
            [id],
          )
          .then((r) => r.rows.map((x) => x.t)),
      );
      expect(rows).toHaveLength(3);
      for (const text of rows) {
        expect(text).not.toContain(token);
        expect(text).not.toContain(secretOf(token));
      }
      const stored = await withDb((c) =>
        c
          .query<{
            h: Buffer;
          }>(`select secret_hash as h from tower_tokens where repository_id = $1`, [id])
          .then((r) => r.rows[0]!.h),
      );
      expect(stored.equals(sha(secretOf(token)))).toBe(true);
    });

    it("TC-220-25: uppercase is normalized; later case variants are already_registered (D-50)", async () => {
      const first = await resolveRegisterTowerRepository("S220/Riel", { store: store(), generate });
      expect(first).toMatchObject({ ok: true, fullName: "s220/riel" });
      const stored = await withDb((c) =>
        c
          .query(`select full_name from tower_repositories where full_name like 's220%'`)
          .then((r) => r.rows),
      );
      expect(stored).toEqual([{ full_name: "s220/riel" }]);
      for (const again of ["s220/riel", "S220/RIEL"]) {
        await expect(
          resolveRegisterTowerRepository(again, { store: store(), generate }),
        ).resolves.toMatchObject({ ok: false, code: "already_registered" });
      }
      expect(
        await withDb((c) =>
          count(c, `select 1 from tower_repositories where full_name like 's220%'`),
        ),
      ).toBe(1);
    });

    it("TC-220-10: a duplicate changes no row and the first token still verifies", async () => {
      const { id, token } = await register("s220/riel");
      const before = await withDb((c) => c.query(CHILD_COUNTS, [id]).then((r) => r.rows[0]));
      await expect(
        resolveRegisterTowerRepository("s220/riel", { store: store(), generate }),
      ).resolves.toMatchObject({ ok: false, code: "already_registered" });
      expect(await withDb((c) => c.query(CHILD_COUNTS, [id]).then((r) => r.rows[0]))).toEqual(
        before,
      );
      await expect(verify(token)).resolves.toMatchObject({ ok: true, repositoryId: id });
    });

    it("TC-220-11: invalid names return invalid_name and create nothing", async () => {
      for (const name of ["s220", "s220/riel/x", "s220/ri el", "/riel", "", "s".repeat(500)]) {
        await expect(
          resolveRegisterTowerRepository(name, { store: store(), generate }),
        ).resolves.toMatchObject({ ok: false, code: "invalid_name" });
      }
      expect(
        await withDb((c) =>
          count(c, `select 1 from tower_repositories where full_name like 's220%'`),
        ),
      ).toBe(0);
    });

    it("TC-220-12: two registrations started together create one repository (D-51)", async () => {
      const results = await Promise.all([
        resolveRegisterTowerRepository("s220/riel", { store: store(), generate }),
        resolveRegisterTowerRepository("s220/riel", { store: store(), generate }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok && r.code === "already_registered")).toHaveLength(1);
      const winner = results.find((r) => r.ok)!;
      if (!winner.ok) throw new Error("unreachable");
      expect(await activeTokens(winner.repositoryId)).toBe(1);
      expect(
        await withDb((c) =>
          count(c, `select 1 from tower_repositories where full_name = 's220/riel'`),
        ),
      ).toBe(1);
    });

    // ---- S-220-AC-5 (PRD AC-5) ------------------------------------------------

    it("TC-220-13 (AC-5): rotate revokes T1 and issues T2; only T2 verifies", async () => {
      const { id, token: t1 } = await register("s220/riel");
      const r = await resolveRotateTowerToken(id, { store: store(), generate });
      expect(r).toMatchObject({ ok: true });
      if (!r.ok) throw new Error("expected ok");
      const t2 = r.token;
      expect(t2).not.toBe(t1);
      await expect(verify(t1)).resolves.toEqual(TOWER_TOKEN_REFUSED);
      await expect(verify(t2)).resolves.toMatchObject({ ok: true, repositoryId: id });
      expect(await activeTokens(id)).toBe(1);
      const old = await withDb((c) =>
        c
          .query(`select revoked_at from tower_tokens where public_id = $1`, [t1.slice(4, 16)])
          .then((x) => x.rows[0]),
      );
      expect(old.revoked_at).not.toBeNull();
    });

    it("TC-220-14: rotate twice, then five rotations together, always exactly one active token", async () => {
      const { id } = await register("s220/riel");
      const a = await resolveRotateTowerToken(id, { store: store(), generate });
      const b = await resolveRotateTowerToken(id, { store: store(), generate });
      if (!a.ok || !b.ok) throw new Error("expected ok");
      await expect(verify(a.token)).resolves.toEqual(TOWER_TOKEN_REFUSED);
      await expect(verify(b.token)).resolves.toMatchObject({ ok: true, repositoryId: id });
      expect(await activeTokens(id)).toBe(1);

      // Five rotations started together: the repository row lock in
      // public.tower_rotate_token runs them one after the other.
      const many = await Promise.all(
        Array.from({ length: 5 }, () => resolveRotateTowerToken(id, { store: store(), generate })),
      );
      expect(await activeTokens(id)).toBe(1);
      for (const r of many) {
        if (!r.ok) expect(r.code).toBe("conflict");
      }
      const issuedTokens = many.flatMap((r) => (r.ok ? [r.token] : []));
      expect(issuedTokens.length).toBeGreaterThanOrEqual(1);
      const verified = await Promise.all(issuedTokens.map((t) => verify(t)));
      expect(verified.filter((v) => v.ok)).toHaveLength(1);
      await expect(verify(b.token)).resolves.toEqual(TOWER_TOKEN_REFUSED);
    });

    it("S-220-AC-5: a rotation whose insert fails leaves the OLD token active and verifiable", async () => {
      const { id, token: t1 } = await register("s220/riel");
      const other = await register("s220/other");
      const rows = () => withDb((c) => count(c, `select 1 from tower_tokens`));
      const before = await rows();
      // Force the insert to fail inside the transaction: reuse a public id that
      // already exists (this repository's own, and another repository's).
      for (const taken of [t1, other.token]) {
        const clash = () => {
          const g = generateTowerToken();
          return { ...g, publicId: taken.slice(4, 16) };
        };
        const r = await resolveRotateTowerToken(id, { store: store(), generate: clash });
        expect(Object.keys(r).sort()).toEqual(["code", "message", "ok"]);
        expect(r).toMatchObject({ ok: false, code: "database_error" });
        expect(await activeTokens(id)).toBe(1);
        await expect(verify(t1)).resolves.toMatchObject({ ok: true, repositoryId: id });
      }
      expect(await rows()).toBe(before);
      await expect(verify(other.token)).resolves.toMatchObject({
        ok: true,
        repositoryId: other.id,
      });
    });

    it("S-220-AC-5: rotation is the service_role-only public.tower_rotate_token function", async () => {
      const privs = await withDb((c) =>
        c
          .query(
            `select p.prosecdef as definer,
                    has_function_privilege('anon', p.oid, 'execute') as anon,
                    has_function_privilege('authenticated', p.oid, 'execute') as authed,
                    has_function_privilege('service_role', p.oid, 'execute') as svc
               from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'tower_rotate_token'`,
          )
          .then((r) => r.rows),
      );
      expect(privs).toEqual([{ definer: true, anon: false, authed: false, svc: true }]);
    });

    it("TC-220-15: rotating A leaves B's token and token row unchanged", async () => {
      const a = await register("s220/alpha");
      const b = await register("s220/beta");
      const rowOf = () =>
        withDb((c) =>
          c
            .query(`select * from tower_tokens where repository_id = $1 order by created_at`, [
              b.id,
            ])
            .then((r) => r.rows),
        );
      const before = await rowOf();
      await expect(
        resolveRotateTowerToken(a.id, { store: store(), generate }),
      ).resolves.toMatchObject({
        ok: true,
      });
      expect(await rowOf()).toEqual(before);
      await expect(verify(b.token)).resolves.toMatchObject({ ok: true, repositoryId: b.id });
    });

    // ---- S-220-AC-6 -------------------------------------------------------------

    it("TC-220-16 + TC-220-26: revoke leaves zero active tokens and keeps data; again is a no-op; rotate issues one", async () => {
      const { id, token } = await register("s220/riel");
      await withDb((c) => seedChildren(c, id));
      await expect(resolveRevokeTowerToken(id, { store: store(), generate })).resolves.toEqual({
        ok: true,
      });
      expect(await activeTokens(id)).toBe(0);
      await expect(verify(token)).resolves.toEqual(TOWER_TOKEN_REFUSED);
      const kept = await withDb((c) => c.query(CHILD_COUNTS, [id]).then((r) => r.rows[0]));
      expect(kept).toMatchObject({ prds: 1, waves: 1, issues: 1 });

      const snapshot = () =>
        withDb((c) =>
          c
            .query(`select * from tower_tokens where repository_id = $1 order by created_at`, [id])
            .then((r) => r.rows),
        );
      const before = await snapshot();
      await expect(resolveRevokeTowerToken(id, { store: store(), generate })).resolves.toEqual({
        ok: true,
      });
      expect(await snapshot()).toEqual(before);

      const r = await resolveRotateTowerToken(id, { store: store(), generate });
      if (!r.ok) throw new Error(`rotate after revoke: ${r.code}`);
      await expect(verify(r.token)).resolves.toMatchObject({ ok: true, repositoryId: id });
      expect(await activeTokens(id)).toBe(1);
    });

    it("TC-220-17 + TC-220-18: remove deletes A and everything under it; B is untouched; A's token and id are gone", async () => {
      const a = await register("s220/alpha");
      const b = await register("s220/beta");
      await withDb(async (c) => {
        await seedChildren(c, a.id);
        await seedChildren(c, b.id);
      });
      const bBefore = await withDb((c) => c.query(CHILD_COUNTS, [b.id]).then((r) => r.rows[0]));

      await expect(
        resolveRemoveTowerRepository(a.id, { store: store(), generate }),
      ).resolves.toEqual({
        ok: true,
      });
      expect(
        await withDb((c) => count(c, `select 1 from tower_repositories where id = $1`, [a.id])),
      ).toBe(0);
      expect(await withDb((c) => c.query(CHILD_COUNTS, [a.id]).then((r) => r.rows[0]))).toEqual({
        tokens: 0,
        markers: 0,
        pushes: 0,
        prds: 0,
        waves: 0,
        issues: 0,
        events: 0,
        observations: 0,
      });
      expect(await withDb((c) => c.query(CHILD_COUNTS, [b.id]).then((r) => r.rows[0]))).toEqual(
        bBefore,
      );
      await expect(verify(b.token)).resolves.toMatchObject({ ok: true, repositoryId: b.id });

      // TC-220-18: the removed repository's token, and every call on an unknown id.
      await expect(verify(a.token)).resolves.toEqual(TOWER_TOKEN_REFUSED);
      const total = () => withDb((c) => count(c, `select 1 from tower_tokens`));
      const before = await total();
      for (const id of [a.id, randomUUID()]) {
        await expect(
          resolveRemoveTowerRepository(id, { store: store(), generate }),
        ).resolves.toMatchObject({
          ok: false,
          code: "not_found",
        });
        await expect(
          resolveRevokeTowerToken(id, { store: store(), generate }),
        ).resolves.toMatchObject({
          ok: false,
          code: "not_found",
        });
        await expect(
          resolveRotateTowerToken(id, { store: store(), generate }),
        ).resolves.toMatchObject({
          ok: false,
          code: "not_found",
        });
      }
      expect(await total()).toBe(before);
      expect(
        await withDb((c) => count(c, `select 1 from tower_repositories where id = $1`, [a.id])),
      ).toBe(0);
    });

    // ---- S-220-AC-7 -------------------------------------------------------------

    it("TC-220-19: thresholds 1, 24, 720 are stored and null clears the column", async () => {
      const { id } = await register("s220/riel");
      const stored = () =>
        withDb((c) =>
          c
            .query(`select stale_threshold_hours as h from tower_repositories where id = $1`, [id])
            .then((r) => r.rows[0]!.h as number | null),
        );
      for (const v of [1, 24, 720, null]) {
        await expect(
          resolveSetTowerStaleThreshold(id, v, { store: store(), generate }),
        ).resolves.toEqual({
          ok: true,
        });
        expect(await stored()).toBe(v);
      }
    });

    it("TC-220-20: out-of-range and non-integer thresholds are rejected; 48 stays", async () => {
      const { id } = await register("s220/riel");
      await resolveSetTowerStaleThreshold(id, 48, { store: store(), generate });
      for (const v of [0, 721, -1, 1.5, "24", Number.NaN]) {
        await expect(
          resolveSetTowerStaleThreshold(id, v, { store: store(), generate }),
        ).resolves.toMatchObject({ ok: false, code: "invalid_threshold" });
      }
      const h = await withDb((c) =>
        c
          .query(`select stale_threshold_hours as h from tower_repositories where id = $1`, [id])
          .then((r) => r.rows[0]!.h),
      );
      expect(h).toBe(48);
      await expect(
        resolveSetTowerStaleThreshold(randomUUID(), 24, { store: store(), generate }),
      ).resolves.toMatchObject({ ok: false, code: "not_found" });
    });

    // ---- spec §7: last_used_at at most once a minute ----------------------------

    it("EC-29: last_used_at is written once in a burst and again after two minutes", async () => {
      const { id, token } = await register("s220/riel");
      const lastUsed = () =>
        withDb((c) =>
          c
            .query(
              `select last_used_at from tower_tokens where repository_id = $1 and revoked_at is null`,
              [id],
            )
            .then((r) => r.rows[0]!.last_used_at as Date | null),
        );
      expect(await lastUsed()).toBeNull();
      await verify(token);
      const first = await lastUsed();
      expect(first).not.toBeNull();
      for (let i = 0; i < 4; i++) await verify(token);
      expect((await lastUsed())!.getTime()).toBe(first!.getTime());

      await withDb((c) =>
        c.query(
          `update tower_tokens set last_used_at = last_used_at - interval '2 minutes'
          where repository_id = $1 and revoked_at is null`,
          [id],
        ),
      );
      const moved = await lastUsed();
      await verify(token);
      expect((await lastUsed())!.getTime()).toBeGreaterThan(moved!.getTime());
    });

    // ---- S-220-AC-8 -------------------------------------------------------------

    describe("TC-220-22, TC-220-23: nothing logged holds the token", () => {
      const captured: string[] = [];
      const spies: Array<{ mockRestore(): void }> = [];

      beforeEach(() => {
        captured.length = 0;
        for (const m of ["log", "info", "warn", "error", "debug", "trace"] as const) {
          spies.push(
            vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
              captured.push(a.map(String).join(" "));
            }),
          );
        }
        for (const stream of [process.stdout, process.stderr]) {
          spies.push(
            vi.spyOn(stream, "write").mockImplementation((chunk: unknown) => {
              captured.push(String(chunk));
              return true;
            }),
          );
        }
      });
      afterEach(() => {
        for (const s of spies.splice(0)) s.mockRestore();
      });

      it("TC-220-23: register and a successful verification log at most ids", async () => {
        const { id, token } = await register("s220/riel");
        await expect(verify(token)).resolves.toMatchObject({ ok: true, repositoryId: id });
        const all = captured.join("\n");
        expect(all).not.toContain(token);
        expect(all).not.toContain(secretOf(token));
      });

      it("TC-220-22: with the database unreachable, every call is typed and leaks nothing", async () => {
        const { id, token } = await register("s220/riel");
        // Every request fails at once, as with the database down: a closed port
        // can take longer than the test timeout to give up.
        const { url, serviceKey } = localRestConfig();
        const dead = createClient(url, serviceKey || "x", {
          auth: { persistSession: false },
          global: {
            fetch: async () => {
              throw new TypeError("fetch failed");
            },
          },
        });
        const deadStore = towerLifecycleStore(dead);
        const results = [
          await resolveRegisterTowerRepository("s220/other", { store: deadStore, generate }),
          await resolveRotateTowerToken(id, { store: deadStore, generate }),
          await resolveRevokeTowerToken(id, { store: deadStore, generate }),
          await resolveRemoveTowerRepository(id, { store: deadStore, generate }),
        ];
        for (const r of results) expect(r).toMatchObject({ ok: false, code: "database_error" });
        const err = await verifyTowerToken(`Bearer ${token}`, towerTokenVerifyDeps(dead)).catch(
          (e: unknown) => e as Error & { logDetail?: string },
        );
        expect(err).toBeInstanceOf(Error);
        const all = [
          captured.join("\n"),
          JSON.stringify(results),
          String((err as Error).message),
          String((err as { logDetail?: string }).logDetail),
        ].join("\n");
        expect(all).not.toContain(token);
        expect(all).not.toContain(secretOf(token));
        // The real database was not changed by the failed calls.
        await expect(verify(token)).resolves.toMatchObject({ ok: true, repositoryId: id });
      }, 30_000);
    });
  },
);
