import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { localRestConfig, probeLocalDb, withDb } from "./db";
import { resolveRegisterTowerRepository } from "@/lib/domain/tower-repository-save";
import { resolveSetTowerHidden, type TowerHideTarget } from "@/lib/domain/tower-hide";
import { towerHideStore, towerLifecycleStore, towerReadSource } from "@/lib/tower/queries";
import { loadTowerPageData } from "@/lib/tower/page-data";
import type { Issue, RepositoryTree } from "@/lib/tower/read";
import { handleTowerRepositoryTree } from "@/lib/tower/read-handlers";
import { generateTowerToken } from "@/lib/tower/token";
import { towerRowId } from "@/lib/tower/url-state";

// Layer 2.5 — S-230 (#498): hiding a PRD, wave or issue over real Postgres and
// PostgREST, through the same domain resolver and store the `/tower` Server
// Actions call (`hideTowerItem` / `unhideTowerItem`), and the page's data
// loader against the tree endpoint. Rows come from real pushes through the
// ingest route (`valid-snapshot-hierarchy.json`, sent a minute ago).
//
// Test plan: workstream/test-plan-control-tower-wave-b.md v1.1 §3.2 (HID-I
// rows TC-230-31 to -34 and -42, RD-I row TC-230-28), §4 CT-B-07, §5 SN-19,
// SN-20, §6 EC-41, EC-42. Decisions D-58, D-60, D-73, D-85.
//
// Every repository this file creates is named `s230…/…` and is removed before
// and after each test.

const probe = await probeLocalDb();
const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/tower/", import.meta.url));
type Json = Record<string, unknown>;
const readJson = (name: string) =>
  JSON.parse(readFileSync(`${FIXTURE_DIR}${name}`, "utf8")) as Json;

const TABLES = [
  "tower_repositories",
  "tower_tokens",
  "tower_prds",
  "tower_waves",
  "tower_issues",
  "tower_events",
  "tower_observations",
  "tower_pushes",
  "tower_change_markers",
] as const;

let client: SupabaseClient;

function pushOf(name: string, repository: string, over: Json = {}): Json {
  return {
    ...readJson(`${name}.json`),
    repository,
    push_id: randomUUID(),
    sent_at: new Date(Date.now() - 60_000).toISOString(),
    ...over,
  };
}

async function post(body: Json, token: string): Promise<number> {
  const { POST } = await import("@/app/api/tower/ingest/route");
  const res = await POST(
    new Request("http://local/api/tower/ingest", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    }),
  );
  return res.status;
}

async function register(name: string): Promise<{ id: string; token: string; name: string }> {
  const r = await resolveRegisterTowerRepository(name, {
    store: towerLifecycleStore(client),
    generate: generateTowerToken,
  });
  if (!r.ok) throw new Error(`register ${name}: ${r.code}`);
  return { id: r.repositoryId, token: r.token, name };
}

/** A registered repository holding the hierarchy fixture, pushed through ingest. */
async function seeded(name: string) {
  const repo = await register(name);
  expect(await post(pushOf("valid-snapshot-hierarchy", name), repo.token)).toBe(202);
  return repo;
}

async function cleanup(): Promise<void> {
  await withDb((c) => c.query(`delete from tower_repositories where full_name like 's230%'`));
}

/** What the `/tower` actions do, minus the session gate (tested in E2E SN-18). */
const hide = (id: string, target: TowerHideTarget, hidden = true) =>
  resolveSetTowerHidden(id, target, hidden, { store: towerHideStore(client) });

/**
 * The clock the tree is read at: one minute after the fixture's own `sent_at`.
 * The fixture ships issues 917 and 940 at 2026-11-25T12:00Z, and `scope=recent`
 * keeps shipped items for `default_window_days` (14). Reading at the wall clock
 * dropped them once the fixture aged past that window (#579).
 */
const FIXTURE_NOW = new Date(
  Date.parse(readJson("valid-snapshot-hierarchy.json").sent_at as string) + 60_000,
);

async function tree(name: string, showHidden = false): Promise<RepositoryTree> {
  const [owner, repo] = name.split("/") as [string, string];
  const res = await handleTowerRepositoryTree(
    towerReadSource(client),
    owner,
    repo,
    new URLSearchParams(`scope=recent&show_hidden=${showHidden}`),
    FIXTURE_NOW,
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { repository: RepositoryTree }).repository;
}

function allIssues(t: RepositoryTree): Issue[] {
  return [
    ...t.no_prd_issues,
    ...t.prds.flatMap((p) => [...p.waves.flatMap((w) => w.issues), ...p.no_wave_issues]),
  ];
}
const issueOf = (t: RepositoryTree, n: number) => allIssues(t).find((i) => i.number === n);

async function hiddenAt(sql: string, params: unknown[]): Promise<(string | null)[]> {
  return withDb(async (c) =>
    (await c.query<{ hidden_at: string | null }>(sql, params)).rows.map((r) => r.hidden_at),
  );
}
const issueHiddenAt = (repoId: string, n: number) =>
  hiddenAt(`select hidden_at from tower_issues where repository_id = $1 and number = $2`, [
    repoId,
    n,
  ]);

async function rowCounts(): Promise<Record<string, number>> {
  return withDb(async (c) => {
    const out: Record<string, number> = {};
    for (const t of TABLES) {
      out[t] = Number((await c.query<{ n: string }>(`select count(*) n from ${t}`)).rows[0]!.n);
    }
    return out;
  });
}

async function markerSeq(repoId: string): Promise<number> {
  return withDb(async (c) => {
    const r = await c.query<{ seq: string }>(
      `select seq from tower_change_markers where repository_id = $1`,
      [repoId],
    );
    return r.rows.length === 0 ? 0 : Number(r.rows[0]!.seq);
  });
}

describe.skipIf(!probe.available)(
  "panel Layer 2.5 — S-230 hiding PRDs, waves and issues",
  { timeout: 120_000 },
  () => {
    beforeAll(() => {
      console.log(`[integration] ${probe.reason}`);
      const { url, serviceKey } = localRestConfig();
      process.env.SUPABASE_URL ||= url;
      process.env.SUPABASE_SERVICE_ROLE_KEY ||= serviceKey;
      client = createClient(url, serviceKey, { auth: { persistSession: false } });
    });
    beforeEach(cleanup);
    afterAll(cleanup);

    it("TC-230-31: hide then unhide an issue; it leaves the default tree and every count; nothing is deleted", async () => {
      const repo = await seeded("s230/hide");
      const before = await rowCounts();
      const visible = await tree(repo.name);
      expect(visible.issue_count).toBe(5);

      expect(await hide(repo.id, { kind: "issue", number: 912 })).toEqual({ ok: true });
      expect((await issueHiddenAt(repo.id, 912))[0]).not.toBeNull();
      const hidden = await tree(repo.name);
      expect(issueOf(hidden, 912)).toBeUndefined();
      expect(hidden.issue_count).toBe(4);
      const shown = await tree(repo.name, true);
      expect(issueOf(shown, 912)?.hidden).toBe(true);
      expect(shown.issue_count).toBe(5);

      expect(await hide(repo.id, { kind: "issue", number: 912 }, false)).toEqual({ ok: true });
      expect(await issueHiddenAt(repo.id, 912)).toEqual([null]);
      expect((await tree(repo.name)).issue_count).toBe(5);

      const after = await rowCounts();
      expect({ ...after, tower_change_markers: 0 }).toEqual({
        ...before,
        tower_change_markers: 0,
      });
    });

    it("TC-230-32: a newer snapshot and an event keep the issue hidden; the cells still update", async () => {
      const repo = await seeded("s230/keep");
      expect(await hide(repo.id, { kind: "issue", number: 912 })).toEqual({ ok: true });
      const [at] = await issueHiddenAt(repo.id, 912);

      expect(await post(pushOf("valid-snapshot-hierarchy", repo.name), repo.token)).toBe(202);
      const observedAt = new Date(Date.now() - 30_000).toISOString();
      const event = pushOf("valid-event-step-result", repo.name, {
        branch: "main",
        is_default_branch: true,
      });
      event.event = {
        kind: "step_result",
        issue_number: 912,
        step: "quality_gates",
        result: "failed",
        observed_at: observedAt,
      };
      expect(await post(event, repo.token)).toBe(202);

      expect(await issueHiddenAt(repo.id, 912)).toEqual([at]);
      expect(issueOf(await tree(repo.name), 912)).toBeUndefined();
      const shown = issueOf(await tree(repo.name, true), 912)!;
      expect(shown.hidden).toBe(true);
      expect(shown.steps.quality_gates?.result).toBe("failed");
    });

    it("TC-230-33 / EC-42: hiding a PRD hides its children; unhiding it leaves a separately hidden child hidden", async () => {
      const repo = await seeded("s230/prd");
      expect(await hide(repo.id, { kind: "issue", number: 913 })).toEqual({ ok: true });
      expect(await hide(repo.id, { kind: "prd", slug: "ops-console" })).toEqual({ ok: true });

      const shown = await tree(repo.name, true);
      const ops = shown.prds.find((p) => p.slug === "ops-console")!;
      expect(ops.hidden).toBe(true);
      expect(ops.waves.every((w) => w.hidden)).toBe(true);
      for (const n of [912, 913, 917]) expect(issueOf(shown, n)?.hidden).toBe(true);
      const def = await tree(repo.name);
      expect(def.prds.map((p) => p.slug)).toEqual(["docs-refresh"]);
      // Only the PRD's own flag moved; its waves' and issues' own flags did not.
      expect(
        await hiddenAt(
          `select w.hidden_at from tower_waves w join tower_prds p on p.id = w.prd_id
            where p.repository_id = $1 and p.slug = 'ops-console'`,
          [repo.id],
        ),
      ).toEqual([null, null]);

      expect(await hide(repo.id, { kind: "prd", slug: "ops-console" }, false)).toEqual({
        ok: true,
      });
      const back = await tree(repo.name);
      expect(issueOf(back, 912)?.hidden).toBe(false);
      expect(issueOf(back, 917)?.hidden).toBe(false);
      expect(issueOf(back, 913)).toBeUndefined();
      expect(issueOf(await tree(repo.name, true), 913)?.hidden).toBe(true);
    });

    it("TC-230-34 / EC-41: hiding twice and unhiding a visible item are ok and change nothing more", async () => {
      const repo = await seeded("s230/twice");
      const wave: TowerHideTarget = { kind: "wave", prd_slug: "ops-console", key: "Wave A" };
      expect(await hide(repo.id, wave)).toEqual({ ok: true });
      const waveAt = () =>
        hiddenAt(
          `select w.hidden_at from tower_waves w join tower_prds p on p.id = w.prd_id
            where p.repository_id = $1 and p.slug = 'ops-console' and w.key = 'Wave A'`,
          [repo.id],
        );
      const [first] = await waveAt();
      expect(first).not.toBeNull();
      expect(await hide(repo.id, wave)).toEqual({ ok: true });
      expect(await waveAt()).toEqual([first]);

      expect(await hide(repo.id, { kind: "issue", number: 940 }, false)).toEqual({ ok: true });
      expect(await issueHiddenAt(repo.id, 940)).toEqual([null]);
    });

    it("TC-230-42: hide and unhide each bump the repository's change marker by one", async () => {
      const repo = await seeded("s230/marker");
      const n = await markerSeq(repo.id);
      expect(await hide(repo.id, { kind: "issue", number: 912 })).toEqual({ ok: true });
      expect(await markerSeq(repo.id)).toBe(n + 1);
      expect(await hide(repo.id, { kind: "issue", number: 912 }, false)).toEqual({ ok: true });
      expect(await markerSeq(repo.id)).toBe(n + 2);
    });

    it("SN-19: an item of repository B cannot be hidden with repository A's id", async () => {
      const a = await seeded("s230/a");
      const b = await register("s230/b");
      const onlyInB = pushOf("valid-snapshot-hierarchy", b.name);
      (onlyInB.prds as Json[]).push({
        slug: "ops",
        title: "Ops",
        roadmap_status: "in_progress",
        waves: [
          {
            key: "W9",
            name: "Only in B",
            position: 1,
            stages: { refine: { result: "passed", observed_at: "2026-11-21T09:00:00Z" } },
          },
        ],
      });
      (onlyInB.issues as Json[]).push({
        number: 77,
        title: "Only in B",
        prd_slug: null,
        wave_key: null,
        steps: {},
        pull_requests: [],
      });
      expect(await post(onlyInB, b.token)).toBe(202);
      const seqA = await markerSeq(a.id);
      const seqB = await markerSeq(b.id);
      const waveW9 = () =>
        hiddenAt(
          `select w.hidden_at from tower_waves w join tower_prds p on p.id = w.prd_id
            where p.repository_id = $1 and p.slug = 'ops' and w.key = 'W9'`,
          [b.id],
        );
      expect(await waveW9()).toEqual([null]);

      expect(await hide(a.id, { kind: "issue", number: 77 })).toMatchObject({
        ok: false,
        code: "not_found",
      });
      expect(await hide(a.id, { kind: "prd", slug: "ops" })).toMatchObject({
        ok: false,
        code: "not_found",
      });
      expect(await hide(a.id, { kind: "wave", prd_slug: "ops", key: "W9" })).toMatchObject({
        ok: false,
        code: "not_found",
      });
      expect(await issueHiddenAt(b.id, 77)).toEqual([null]);
      expect(
        await hiddenAt(
          `select hidden_at from tower_prds where repository_id = $1 and slug = 'ops'`,
          [b.id],
        ),
      ).toEqual([null]);
      expect(await waveW9()).toEqual([null]);
      expect(await markerSeq(a.id)).toBe(seqA);
      expect(await markerSeq(b.id)).toBe(seqB);
    });

    it("SN-19 (function level): tower_set_hidden refuses a wave with no key and a null hidden, and bumps nothing", async () => {
      const repo = await seeded("s230/raw");
      const seq = await markerSeq(repo.id);
      const call = (
        kind: string,
        prd: string | null,
        wave: string | null,
        hidden: boolean | null,
      ) =>
        withDb(
          async (c) =>
            (
              await c.query<{ r: unknown }>(
                `select public.tower_set_hidden($1::uuid, $2, $3, $4, $5::integer, $6::boolean) as r`,
                [repo.id, kind, prd, wave, null, hidden],
              )
            ).rows[0]!.r,
        );
      expect(await call("wave", "ops-console", null, true)).toEqual({ outcome: "invalid_target" });
      expect(await call("wave", "ops-console", "Wave A", null)).toEqual({
        outcome: "invalid_target",
      });
      expect(await markerSeq(repo.id)).toBe(seq);
      expect(
        await hiddenAt(
          `select w.hidden_at from tower_waves w join tower_prds p on p.id = w.prd_id
            where p.repository_id = $1`,
          [repo.id],
        ),
      ).toEqual([null, null, null]);
    });

    it("SN-20: a removed repository's old id finds nothing and recreates nothing", async () => {
      const repo = await seeded("s230/gone");
      await withDb((c) => c.query(`delete from tower_repositories where id = $1`, [repo.id]));
      const before = await rowCounts();
      expect(await hide(repo.id, { kind: "issue", number: 912 })).toMatchObject({
        ok: false,
        code: "not_found",
      });
      expect(await rowCounts()).toEqual(before);
      expect(
        await withDb(
          async (c) =>
            (
              await c.query(`select 1 from tower_change_markers where repository_id = $1`, [
                repo.id,
              ])
            ).rowCount,
        ),
      ).toBe(0);
    });

    it("TC-230-28 / CT-B-07: the tree the page loader passes to the client equals the endpoint's body", async () => {
      const repo = await seeded("s230/page");
      expect(await hide(repo.id, { kind: "issue", number: 913 })).toEqual({ ok: true });
      const now = new Date();
      for (const showHidden of [false, true]) {
        const data = await loadTowerPageData(towerReadSource(client), now, {
          open: new Set([towerRowId({ kind: "repository", repository: repo.name })]),
          showHidden: new Set(showHidden ? [repo.name] : []),
        });
        const [owner, name] = repo.name.split("/") as [string, string];
        const res = await handleTowerRepositoryTree(
          towerReadSource(client),
          owner,
          name,
          new URLSearchParams(`scope=recent&show_hidden=${showHidden}`),
          now,
        );
        const body = (await res.json()) as { repository: RepositoryTree };
        const view = data.trees[repo.name];
        expect(view?.showHidden).toBe(showHidden);
        expect(JSON.parse(JSON.stringify(view!.tree))).toEqual(body.repository);
      }
    });
  },
);

if (!probe.available) {
  describe("panel Layer 2.5 — S-230 hiding PRDs, waves and issues (skipped)", () => {
    it.skip(`SKIPPED: ${probe.reason}`, () => {});
  });
}
