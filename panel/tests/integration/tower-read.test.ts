import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "pg";
import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { localRestConfig, probeLocalDb, withDb } from "./db";
import { apply, cell, event, issue, snapshot } from "./tower-apply-helpers";
import { resolveRegisterTowerRepository } from "@/lib/domain/tower-repository-save";
import {
  getTowerListRows,
  getTowerRepositoryRows,
  towerLifecycleStore,
  towerReadSource,
} from "@/lib/tower/queries";
import {
  buildRepositoryListBody,
  buildRepositoryTree,
  buildRepositoryTreeBody,
  type Issue,
  type RepositorySummary,
  type RepositoryTree,
  type TowerReadRows,
} from "@/lib/tower/read";
import { handleTowerRepositoryList, handleTowerRepositoryTree } from "@/lib/tower/read-handlers";
import { generateTowerToken } from "@/lib/tower/token";

// Layer 2.5 — S-225 (#493): the read contract's endpoints over real Postgres
// and PostgREST. The route handlers are invoked directly (no server), as the
// ingest suite does; rows come from real pushes through the ingest route, or
// from SQL where a case needs volume (thousands of rows) or a state no push
// can make (`hidden_at`, an old `last_accepted_at`).
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §3.7 (RD-I rows
// TC-225-18, -19, -21, -22, -24, -27, -30, -32), §4 CT-R-02, CT-R-04,
// CT-R-05, §5 SN-11, §6 EC-05 to EC-07, EC-13 to EC-17, EC-33, and the AC-19
// render check carried forward from S-224's audit (DR-3). Spec §6.2, §8.3,
// §11. Decisions D-27, D-29, D-35, D-37, D-44, D-45, D-50, D-60, D-67, D-73.
//
// Every repository this file creates is named `s225…/…` or is one of the two
// shared-fixture names (`acme/console`, `acme/idle`), and is removed before
// and after each test. `tower.config` is restored after each test.

const probe = await probeLocalDb();
const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/tower/", import.meta.url));
const FIXTURE_REPOS = ["acme/console", "acme/idle"];
const DAY = 86_400_000;

type Json = Record<string, unknown>;
const readJson = (name: string) =>
  JSON.parse(readFileSync(`${FIXTURE_DIR}${name}`, "utf8")) as Json;

let client: SupabaseClient;

function fixture(name: string): Json {
  return readJson(`${name}.json`);
}

/** A fixture addressed to `repository`, with a fresh push id, sent a minute ago. */
function pushOf(name: string, repository: string, over: Json = {}): Json {
  return {
    ...fixture(name),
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

async function cleanup(): Promise<void> {
  await withDb((c) =>
    c.query(`delete from tower_repositories where full_name like 's225%' or full_name = any($1)`, [
      FIXTURE_REPOS,
    ]),
  );
}

async function setConfig(key: string, value: string): Promise<void> {
  await withDb((c) => c.query(`update tower.config set value = $2 where key = $1`, [key, value]));
}

async function restoreConfig(): Promise<void> {
  await setConfig("stale_threshold_hours", "24");
  await setConfig("default_window_days", "14");
}

interface Got {
  status: number;
  body: Json;
}

async function asGot(res: Response): Promise<Got> {
  return { status: res.status, body: JSON.parse(await res.text()) as Json };
}

/** The list endpoint's handler, with an injected clock. */
async function getList(now: Date = new Date()): Promise<Got> {
  return asGot(await handleTowerRepositoryList(towerReadSource(client), now));
}

/** The tree endpoint's handler, with an injected clock. */
async function getTree(
  owner: string,
  name: string,
  query = "",
  now: Date = new Date(),
): Promise<Got> {
  return asGot(
    await handleTowerRepositoryTree(
      towerReadSource(client),
      owner,
      name,
      new URLSearchParams(query),
      now,
    ),
  );
}

/** The real route files, with `Date` pinned so the body is reproducible. */
async function routeBodies(
  now: Date,
  owner: string,
  name: string,
  query = "",
): Promise<[Got, Got]> {
  const list = await import("@/app/api/tower/repositories/route");
  const tree = await import("@/app/api/tower/repositories/[owner]/[name]/route");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  try {
    const a = await asGot(await list.GET());
    const b = await asGot(
      await tree.GET(
        new NextRequest(
          new URL(`/api/tower/repositories/${owner}/${name}?${query}`, "http://local"),
        ),
        { params: Promise.resolve({ owner, name }) },
      ),
    );
    return [a, b];
  } finally {
    vi.useRealTimers();
  }
}

const summaryOf = (got: Got, fullName: string) =>
  (got.body.repositories as RepositorySummary[]).find((r) => r.full_name === fullName)!;
const treeOf = (got: Got) => got.body.repository as RepositoryTree;
function allIssues(t: RepositoryTree): Issue[] {
  return [
    ...t.no_prd_issues,
    ...t.prds.flatMap((p) => [...p.waves.flatMap((w) => w.issues), ...p.no_wave_issues]),
  ];
}
const numbers = (t: RepositoryTree) => allIssues(t).map((i) => i.number);
const jsonOf = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** A repository with open work (the valid snapshot) whose last accepted push is 30 hours old. */
async function openRepo(name: string): Promise<{ id: string; token: string; name: string }> {
  const a = await register(name);
  expect(await post(pushOf("valid-snapshot", name), a.token)).toBe(202);
  await withDb((c) =>
    c.query(
      `update tower_repositories set last_accepted_at = now() - interval '30 hours' where id = $1`,
      [a.id],
    ),
  );
  return a;
}

async function insertIssues(c: Client, repoId: string, count: number, from = 1): Promise<void> {
  await c.query(
    `insert into tower_issues (repository_id, number, title)
     select $1, g, 'Issue ' || g from generate_series($2::int, $3::int) g`,
    [repoId, from, from + count - 1],
  );
}

// ---------------------------------------------------------------------------
// The shared fixture loaded into the database (TC-225-24, CT-R-02)
// ---------------------------------------------------------------------------

async function insertRow(c: Client, table: string, row: Json): Promise<void> {
  const cols = Object.keys(row)
    .map((k) => `"${k}"`)
    .join(", ");
  await c.query(
    `insert into ${table} (${cols}) select ${cols} from jsonb_populate_record(null::${table}, $1::jsonb)`,
    [JSON.stringify(row)],
  );
}

/**
 * Load `read-rows.json` as rows. The counters are aggregates, so the pushes
 * and held events that produce them are written: the first rejection after
 * the last accepted push at `rejected_since`, the rest of the day's
 * rejections a minute before `now`, the last accepted push at
 * `last_accepted_at`, and each held event as an unplaced event.
 */
async function loadFixture(): Promise<{ now: Date; rows: TowerReadRows }> {
  const f = readJson("read-rows.json") as { now: string; rows: TowerReadRows };
  const nowMs = Date.parse(f.now);
  await withDb(async (c) => {
    for (const r of f.rows.repositories) await insertRow(c, "tower_repositories", { ...r });
    for (const p of f.rows.prds) await insertRow(c, "tower_prds", { ...p });
    for (const w of f.rows.waves) await insertRow(c, "tower_waves", { ...w });
    for (const i of f.rows.issues) await insertRow(c, "tower_issues", { ...i });
    for (const k of f.rows.counters) {
      const repo = f.rows.repositories.find((r) => r.id === k.repository_id)!;
      const push = (outcome: string, at: number) =>
        c.query(
          `insert into tower_pushes (repository_id, push_id, kind, outcome, received_at)
           values ($1, $2, 'snapshot', $3, $4)`,
          [k.repository_id, randomUUID(), outcome, new Date(at).toISOString()],
        );
      let rejected = k.pushes_rejected_last_day;
      if (k.rejected_since !== null) {
        const at = Date.parse(k.rejected_since);
        await push("rejected_payload", at);
        if (nowMs - at <= DAY) rejected--;
      }
      for (let n = 0; n < rejected; n++) await push("rejected_size", nowMs - 60_000 - n * 1000);
      let accepted = k.pushes_accepted_last_day;
      if (repo.last_accepted_at !== null) {
        const at = Date.parse(repo.last_accepted_at);
        await push("accepted", at);
        if (nowMs - at <= DAY) accepted--;
        for (let n = 0; n < accepted; n++) await push("accepted", at - (n + 1) * 1000);
      }
      for (let n = 0; n < k.held_events; n++) {
        await c.query(
          `insert into tower_events (repository_id, push_id, kind, issue_number, observed_at, payload, placed)
           values ($1, $2, 'step_result', 999, $3, '{}'::jsonb, false)`,
          [k.repository_id, randomUUID(), f.now],
        );
      }
    }
  });
  return { now: new Date(f.now), rows: f.rows };
}

describe.skipIf(!probe.available)(
  "panel Layer 2.5 — S-225 the tower read contract",
  { timeout: 120_000 },
  () => {
    beforeAll(() => {
      console.log(`[integration] ${probe.reason}`);
      const { url, serviceKey } = localRestConfig();
      // The route files build their own client from the server environment.
      process.env.SUPABASE_URL ||= url;
      process.env.SUPABASE_SERVICE_ROLE_KEY ||= serviceKey;
      client = createClient(url, serviceKey, { auth: { persistSession: false } });
    });
    beforeEach(cleanup);
    afterEach(async () => {
      vi.useRealTimers();
      await restoreConfig();
      await cleanup();
    });
    afterAll(cleanup);

    // ---- S-225-AC-10: the shared fixture --------------------------------------

    it("TC-225-24 / CT-R-02: over the fixture's rows, the module, both endpoints and the fixture files are equal", async () => {
      const { now } = await loadFixture();
      const listFixture = readJson("read-list.json");
      const treeFixture = readJson("read-tree.json");

      // The module over rows read back from the database.
      const listRows = await getTowerListRows(client, now);
      const moduleList = jsonOf(buildRepositoryListBody(listRows, now)) as unknown as Json;
      const onlyFixture = (body: Json) => ({
        ...body,
        repositories: (body.repositories as RepositorySummary[]).filter((r) =>
          FIXTURE_REPOS.includes(r.full_name),
        ),
      });
      expect(onlyFixture(moduleList)).toEqual(listFixture);
      const treeRows = (await getTowerRepositoryRows(client, "acme/console", now))!;
      expect(jsonOf(buildRepositoryTreeBody(treeRows, now, "recent", false))).toEqual(treeFixture);

      // The handlers with the same clock.
      const list = await getList(now);
      expect(list.status).toBe(200);
      expect(Object.keys(list.body).sort()).toEqual([
        "generated_at",
        "read_contract_version",
        "repositories",
      ]);
      expect(onlyFixture(list.body)).toEqual(listFixture);
      const tree = await getTree("acme", "console", "", now);
      expect(tree.status).toBe(200);
      expect(Object.keys(tree.body).sort()).toEqual([
        "generated_at",
        "read_contract_version",
        "repository",
      ]);
      expect(tree.body).toEqual(treeFixture);

      // The route files themselves, with Date pinned to the fixture's clock.
      const [routeList, routeTree] = await routeBodies(now, "acme", "console");
      expect(routeList.status).toBe(200);
      expect(onlyFixture(routeList.body)).toEqual(listFixture);
      expect(routeTree.status).toBe(200);
      expect(routeTree.body).toEqual(treeFixture);
    });

    // ---- S-225-AC-8: endpoints over real pushes ---------------------------------

    it("TC-225-18: over rows from real pushes, both handlers answer 200 with the module's output for the same now", async () => {
      const a = await register("s225/riel");
      expect(await post(pushOf("valid-snapshot", a.name), a.token)).toBe(202);
      expect(await post(pushOf("valid-event-step-result", a.name), a.token)).toBe(202);
      expect(await post(pushOf("valid-event-block-raised", a.name), a.token)).toBe(202);
      const now = new Date();

      const list = await getList(now);
      expect(list.status).toBe(200);
      expect(list.body).toEqual(
        jsonOf(buildRepositoryListBody(await getTowerListRows(client, now), now)),
      );

      for (const query of ["", "scope=all", "scope=all&show_hidden=true"]) {
        const tree = await getTree("s225", "riel", query, now);
        expect(tree.status, query).toBe(200);
        const rows = (await getTowerRepositoryRows(client, "s225/riel", now))!;
        const scope = query.includes("all") ? "all" : "recent";
        expect(tree.body, query).toEqual(
          jsonOf(buildRepositoryTreeBody(rows, now, scope, query.includes("show_hidden=true"))),
        );
      }
      const t = treeOf(await getTree("s225", "riel", "scope=all", now));
      expect(numbers(t).sort()).toEqual([912, 913]);
      const i912 = allIssues(t).find((i) => i.number === 912)!;
      expect(i912.steps.quality_gates!.result).toBe("passed");
      expect(i912.waiting_since).not.toBeNull();
      expect(t.last_push_outcome).toBe("accepted");
      expect(t.has_open_work).toBe(true);
      expect(t.stale).toBe(false);
    });

    it("TC-225-19 / CT-R-05: an unregistered name is 404 JSON; a registered repository that never pushed is 200 and empty", async () => {
      await register("s225/quiet");
      const missing = await getTree("s225", "nobody");
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({ error: "NOT_FOUND" });
      const quiet = await getTree("s225", "quiet");
      expect(quiet.status).toBe(200);
      const t = treeOf(quiet);
      expect(t.prds).toEqual([]);
      expect(t.no_prd_issues).toEqual([]);
      expect([
        t.last_accepted_at,
        t.last_received_at,
        t.last_push_outcome,
        t.rejected_since,
      ]).toEqual([null, null, null, null]);
      expect([t.stale, t.has_open_work, t.held_events]).toEqual([false, false, 0]);
      const s = summaryOf(await getList(), "s225/quiet");
      expect(s.pushes_last_day).toEqual({ accepted: 0, rejected: 0 });
    });

    it("TC-225-27: owner and name are lowercased before the lookup (D-50)", async () => {
      const a = await register("s225x/riel");
      expect(await post(pushOf("valid-snapshot", a.name), a.token)).toBe(202);
      const now = new Date();
      const lower = await getTree("s225x", "riel", "", now);
      expect(lower.status).toBe(200);
      for (const [owner, name] of [
        ["S225X", "Riel"],
        ["S225x", "riel"],
      ]) {
        const got = await getTree(owner!, name!, "", now);
        expect(got.status, `${owner}/${name}`).toBe(200);
        expect(got.body).toEqual(lower.body);
      }
      const [, viaRoute] = await routeBodies(now, "S225X", "Riel");
      expect(viaRoute.status).toBe(200);
      expect(viaRoute.body).toEqual(lower.body);
    });

    it("TC-225-30: held_events counts unplaced events — 3, then 1 after a snapshot places 2 (D-37)", async () => {
      const a = await register("s225/held");
      for (const n of [50, 51, 52]) {
        const ev = fixture("valid-event-step-result");
        expect(
          await post(
            pushOf("valid-event-step-result", a.name, {
              event: { ...(ev.event as Json), issue_number: n },
            }),
            a.token,
          ),
        ).toBe(202);
      }
      expect(summaryOf(await getList(), "s225/held").held_events).toBe(3);
      expect(
        await post(
          pushOf("valid-snapshot-empty", a.name, {
            issues: [
              { number: 50, title: "Fifty" },
              { number: 51, title: "Fifty-one" },
            ],
          }),
          a.token,
        ),
      ).toBe(202);
      expect(summaryOf(await getList(), "s225/held").held_events).toBe(1);
      expect(treeOf(await getTree("s225", "held")).held_events).toBe(1);
    });

    it("TC-225-32: an issue hidden by SQL is absent by default and with show_hidden=false, present with true (D-60)", async () => {
      const a = await register("s225/hide");
      expect(
        await post(
          pushOf("valid-snapshot-empty", a.name, {
            issues: [
              { number: 6, title: "Six" },
              { number: 7, title: "Seven" },
            ],
          }),
          a.token,
        ),
      ).toBe(202);
      await withDb((c) =>
        c.query(
          `update tower_issues set hidden_at = now() where repository_id = $1 and number = 7`,
          [a.id],
        ),
      );
      const plain = await getTree("s225", "hide");
      const off = await getTree("s225", "hide", "show_hidden=false");
      const on = await getTree("s225", "hide", "show_hidden=true");
      for (const g of [plain, off, on]) expect(g.status).toBe(200);
      expect(numbers(treeOf(plain))).toEqual([6]);
      expect(numbers(treeOf(off))).toEqual([6]);
      expect(numbers(treeOf(on))).toEqual([6, 7]);
      expect(treeOf(on).no_prd_issues.find((i) => i.number === 7)!.hidden).toBe(true);
      expect([treeOf(plain).issue_count, treeOf(on).issue_count]).toEqual([1, 2]);
      expect(summaryOf(await getList(), "s225/hide").issue_count).toBe(1);
      const bad = await getTree("s225", "hide", "show_hidden=yes");
      expect(bad.status).toBe(400);
      expect(bad.body).toEqual({ error: "INVALID_SHOW_HIDDEN" });
    });

    it("CT-R-04: scope — none is recent, all includes the old issue, x / empty / ALL answer 400 (D-44)", async () => {
      const a = await register("s225/scope");
      expect(
        await post(
          pushOf("valid-snapshot-empty", a.name, { issues: [{ number: 1, title: "Open" }] }),
          a.token,
        ),
      ).toBe(202);
      await withDb((c) =>
        c.query(
          `insert into tower_issues (repository_id, number, title, shipped_at)
           values ($1, 2, 'Old', now() - interval '15 days')`,
          [a.id],
        ),
      );
      const now = new Date();
      const none = await getTree("s225", "scope", "", now);
      const recent = await getTree("s225", "scope", "scope=recent", now);
      const all = await getTree("s225", "scope", "scope=all", now);
      expect(none.body).toEqual(recent.body);
      expect(numbers(treeOf(recent))).toEqual([1]);
      expect(numbers(treeOf(all))).toEqual([1, 2]);
      for (const q of ["scope=x", "scope=", "scope=ALL"]) {
        const bad = await getTree("s225", "scope", q, now);
        expect(bad.status, q).toBe(400);
        expect(bad.body).toEqual({ error: "INVALID_SCOPE" });
      }
    });

    it("SN-11: a javascript: pull-request url and a <script> title come back as plain, unchanged strings", async () => {
      const a = await register("s225/sn");
      const title = "<script>alert(1)</script>";
      const url = "javascript:alert(1)";
      expect(
        await post(
          pushOf("valid-snapshot-empty", a.name, {
            issues: [
              {
                number: 3,
                title,
                pull_requests: [{ number: 4, url, state: "open", base: "main" }],
              },
            ],
          }),
          a.token,
        ),
      ).toBe(202);
      const i = treeOf(await getTree("s225", "sn")).no_prd_issues[0]!;
      expect(i.title).toBe(title);
      expect(i.pull_requests).toEqual([{ number: 4, url, state: "open", base: "main" }]);
    });

    // ---- S-225-AC-5: staleness against the real counters ------------------------

    it("EC-06: a 422 and a duplicate after a 30-hour-old accepted push leave it stale, with rejected_since set (D-35)", async () => {
      const a = await register("s225/ec06");
      const snap = pushOf("valid-snapshot", a.name);
      expect(await post(snap, a.token)).toBe(202);
      await withDb(async (c) => {
        await c.query(
          `update tower_repositories set last_accepted_at = now() - interval '30 hours' where id = $1`,
          [a.id],
        );
        await c.query(
          `update tower_pushes set received_at = now() - interval '30 hours' where repository_id = $1`,
          [a.id],
        );
      });
      expect(await post(pushOf("invalid-result", a.name), a.token)).toBe(422);
      expect(await post(snap, a.token)).toBe(200);
      const times = await withDb((c) =>
        c
          .query<{
            outcome: string;
            received_at: Date;
          }>(`select outcome, received_at from tower_pushes where repository_id = $1 order by id`, [
            a.id,
          ])
          .then((r) => r.rows),
      );
      const s = summaryOf(await getList(), "s225/ec06");
      expect(s.stale).toBe(true);
      expect(s.last_push_outcome).toBe("duplicate");
      expect(s.last_received_at).toBe(
        times.find((t) => t.outcome === "duplicate")!.received_at.toISOString(),
      );
      expect(s.rejected_since).toBe(
        times.find((t) => t.outcome === "rejected_payload")!.received_at.toISOString(),
      );
      expect(s.pushes_last_day).toEqual({ accepted: 0, rejected: 1 });

      // TC-225-26 (c): an accepted push afterwards clears both.
      expect(await post(pushOf("valid-event-step-result", a.name), a.token)).toBe(202);
      const after = summaryOf(await getList(), "s225/ec06");
      expect([after.stale, after.rejected_since]).toEqual([false, null]);
    });

    // ---- S-233 (#501) carry-forward from #541 (S-225 D-5): rejected_since with
    // no accepted push at all. Test plan v1.x §3.5 TC-233-13, TC-233-14, EC-61.

    it("TC-233-13 / #541: never accepted, two rejections — rejected_since is the first rejection's received time; not stale (D-35)", async () => {
      const a = await register("s225/s233-rejected");
      expect(await post(pushOf("valid-snapshot", "s225/someone-else"), a.token)).toBe(403);
      expect(await post(pushOf("invalid-result", a.name), a.token)).toBe(422);
      const times = await withDb((c) =>
        c
          .query<{
            outcome: string;
            received_at: Date;
          }>(`select outcome, received_at from tower_pushes where repository_id = $1 order by id`, [
            a.id,
          ])
          .then((r) => r.rows),
      );
      expect(times.map((t) => t.outcome)).toEqual(["rejected_repository", "rejected_payload"]);
      const s = summaryOf(await getList(), a.name);
      expect(s.last_accepted_at).toBeNull();
      expect(s.rejected_since).toBe(times[0]!.received_at.toISOString());
      expect(s.last_received_at).toBe(times[1]!.received_at.toISOString());
      expect(s.last_push_outcome).toBe("rejected");
      expect(s.pushes_last_day).toEqual({ accepted: 0, rejected: 2 });
      expect(s.stale).toBe(false);
    });

    it("TC-233-14: a registered repository that never pushed has rejected_since null and is not stale", async () => {
      const a = await register("s225/s233-silent");
      const s = summaryOf(await getList(), a.name);
      expect(s).toMatchObject({
        last_accepted_at: null,
        last_received_at: null,
        last_push_outcome: null,
        rejected_since: null,
        stale: false,
      });
    });

    it("EC-05: stale with the default 24, not stale after tower.config is set to 48 — no migration", async () => {
      await openRepo("s225/ec05");
      expect(summaryOf(await getList(), "s225/ec05")).toMatchObject({
        stale: true,
        stale_threshold_hours: 24,
        threshold_source: "default",
      });
      await setConfig("stale_threshold_hours", "48");
      expect(summaryOf(await getList(), "s225/ec05")).toMatchObject({
        stale: false,
        stale_threshold_hours: 48,
        threshold_source: "default",
      });
    });

    it("EC-07: override 48 is not stale with source repository; clearing it is stale with source default", async () => {
      const a = await openRepo("s225/ec07");
      await withDb((c) =>
        c.query(`update tower_repositories set stale_threshold_hours = 48 where id = $1`, [a.id]),
      );
      expect(summaryOf(await getList(), "s225/ec07")).toMatchObject({
        stale: false,
        threshold_source: "repository",
        stale_threshold_hours: 48,
      });
      await towerLifecycleStore(client).setStaleThreshold(a.id, null);
      expect(summaryOf(await getList(), "s225/ec07")).toMatchObject({
        stale: true,
        threshold_source: "default",
        stale_threshold_hours: 24,
      });
    });

    it("EC-33: settings that are not numbers fall back — stale at 24, a 10-day-old issue inside the 14-day window (D-67)", async () => {
      const a = await openRepo("s225/ec33");
      await withDb((c) =>
        c.query(
          `insert into tower_issues (repository_id, number, title, shipped_at)
           values ($1, 77, 'Ten days', now() - interval '10 days')`,
          [a.id],
        ),
      );
      await setConfig("stale_threshold_hours", "abc");
      await setConfig("default_window_days", "x");
      expect(summaryOf(await getList(), "s225/ec33")).toMatchObject({
        stale: true,
        stale_threshold_hours: 24,
        threshold_source: "default",
      });
      expect(numbers(treeOf(await getTree("s225", "ec33", "scope=recent")))).toContain(77);
    });

    it("EC-13: a 3-day window drops an issue shipped 5 days ago and keeps open work; 0 is not a usable window and falls back to 14 (D-67)", async () => {
      const a = await openRepo("s225/ec13");
      await withDb((c) =>
        c.query(
          `insert into tower_issues (repository_id, number, title, shipped_at)
           values ($1, 55, 'Five days', now() - interval '5 days')`,
          [a.id],
        ),
      );
      await setConfig("default_window_days", "3");
      const three = numbers(treeOf(await getTree("s225", "ec13")));
      expect(three).not.toContain(55);
      expect(three).toEqual(expect.arrayContaining([912, 913]));
      // tower.config_int treats a value below 1 as unusable and returns the
      // default (S-219, D-67), so a 0 window cannot empty the default view.
      await setConfig("default_window_days", "0");
      const zero = numbers(treeOf(await getTree("s225", "ec13")));
      expect(zero).toContain(55);
      expect(zero).toEqual(expect.arrayContaining([912, 913]));
    });

    // ---- S-225-AC-9: paging -------------------------------------------------------

    it("TC-225-21: 2,500 open issues are all returned, each once", async () => {
      const a = await register("s225/big");
      await withDb((c) => insertIssues(c, a.id, 2500));
      const t = treeOf(await getTree("s225", "big", "scope=all"));
      const nums = numbers(t);
      expect(nums).toHaveLength(2500);
      expect(new Set(nums).size).toBe(2500);
      expect(Math.min(...nums)).toBe(1);
      expect(Math.max(...nums)).toBe(2500);
      expect([t.issue_count, t.open_issue_count]).toEqual([2500, 2500]);
      expect(summaryOf(await getList(), "s225/big").issue_count).toBe(2500);
    });

    it("TC-225-22: 0, 999, 1,000, 1,001 and 2,000 issues each come back exactly, with no duplicate", async () => {
      for (const n of [0, 999, 1000, 1001, 2000]) {
        const a = await register(`s225/n${n}`);
        await withDb((c) => insertIssues(c, a.id, n));
        const nums = numbers(treeOf(await getTree("s225", `n${n}`, "scope=all")));
        expect(nums.length, String(n)).toBe(n);
        expect(new Set(nums).size, String(n)).toBe(n);
      }
    });

    it("EC-14: 1,200 PRDs, and 1,200 waves under one of them, are all returned once", async () => {
      const a = await register("s225/wide");
      await withDb(async (c) => {
        await c.query(
          `insert into tower_prds (repository_id, slug, title)
           select $1, 'p' || lpad(g::text, 4, '0'), 'PRD ' || g from generate_series(1, 1200) g`,
          [a.id],
        );
        await c.query(
          `insert into tower_waves (prd_id, key, position)
           select p.id, 'w' || g, g from generate_series(1, 1200) g,
                  (select id from tower_prds where repository_id = $1 and slug = 'p0001') p`,
          [a.id],
        );
      });
      const t = treeOf(await getTree("s225", "wide", "scope=all"));
      expect(t.prds).toHaveLength(1200);
      expect(new Set(t.prds.map((p) => p.slug)).size).toBe(1200);
      const first = t.prds.find((p) => p.slug === "p0001")!;
      expect(first.waves).toHaveLength(1200);
      expect(new Set(first.waves.map((w) => w.key)).size).toBe(1200);
      expect(first.waves_total).toBe(1200);
      expect(summaryOf(await getList(), "s225/wide").prd_count).toBe(1200);
    });

    it("EC-15: pushes_last_day counts 1,500 accepted and 1,100 rejected; duplicates and older pushes are in neither", async () => {
      const a = await register("s225/busy");
      await withDb(async (c) => {
        const rows = (outcome: string, count: number, maxAge: string, minAge = "1 minute") =>
          c.query(
            `insert into tower_pushes (repository_id, push_id, kind, outcome, received_at)
             select $1, gen_random_uuid(), 'event', $2,
                    now() - $4::interval - (random() * ($3::interval - $4::interval))
               from generate_series(1, $5::int)`,
            [a.id, outcome, maxAge, minAge, count],
          );
        await rows("accepted", 1500, "23 hours");
        await rows("rejected_payload", 500, "23 hours");
        await rows("rejected_size", 400, "23 hours");
        await rows("rejected_repository", 200, "23 hours");
        await rows("duplicate", 200, "23 hours");
        await rows("accepted", 300, "30 days", "25 hours");
      });
      expect(summaryOf(await getList(), "s225/busy").pushes_last_day).toEqual({
        accepted: 1500,
        rejected: 1100,
      });
      expect(treeOf(await getTree("s225", "busy")).pushes_last_day).toEqual({
        accepted: 1500,
        rejected: 1100,
      });
    });

    it("EC-16: a push that adds issue 2,501 during a tree read never makes it fail or repeat an issue", async () => {
      const a = await register("s225/race");
      await withDb((c) => insertIssues(c, a.id, 2500));
      const [got] = await Promise.all([
        getTree("s225", "race", "scope=all"),
        (async () => {
          await new Promise((r) => setTimeout(r, 5));
          await withDb((c) => insertIssues(c, a.id, 1, 2501));
        })(),
      ]);
      expect(got.status).toBe(200);
      const nums = numbers(treeOf(got));
      expect(new Set(nums).size).toBe(nums.length);
      expect([2500, 2501]).toContain(nums.length);
    });

    it("EC-17: a tree of 2,500 issues with eight cells each is served; the duration is reported, not asserted (spec §11)", async () => {
      const a = await register("s225/heavy");
      const steps = Object.fromEntries(
        [
          "plan",
          "test_design",
          "build",
          "quality_gates",
          "coverage_gate",
          "fidelity_audit",
          "merged",
          "shipped",
        ].map((k, i) => [
          k,
          {
            result: "passed",
            observed_at: new Date(Date.UTC(2026, 10, 1, i)).toISOString(),
            reason: null,
            evidence: null,
          },
        ]),
      );
      await withDb((c) =>
        c.query(
          `insert into tower_issues (repository_id, number, title, steps)
           select $1, g, 'Issue ' || g, $2::jsonb from generate_series(1, 2500) g`,
          [a.id, JSON.stringify(steps)],
        ),
      );
      const start = performance.now();
      const got = await getTree("s225", "heavy", "scope=all");
      const ms = performance.now() - start;
      expect(got.status).toBe(200);
      expect(numbers(treeOf(got))).toHaveLength(2500);
      console.log(
        `[EC-17] tree read of 2,500 issues x 8 cells: ${ms.toFixed(0)} ms (target: p95 < 500 ms for 500 issues)`,
      );
    });

    // ---- AC-19 render check (S-224 audit, DR-3) ---------------------------------

    it("AC-19: an issue whose events and observations were pruned renders the same Issue through buildRepositoryTree", async () => {
      await withDb(async (c) => {
        await c.query("begin");
        await c.query("set local timezone = 'UTC'");
        try {
          const r = await c.query<{ id: string }>(
            `insert into tower_repositories (full_name) values ('s225-prune/r') returning id`,
          );
          const repoId = r.rows[0]!.id;
          await c.query(`insert into tower_change_markers (repository_id) values ($1)`, [repoId]);
          const applied = await apply(
            c,
            repoId,
            snapshot({
              prds: [
                {
                  slug: "p",
                  title: "P",
                  roadmap_status: "done",
                  waves: [{ key: "W", stages: { ship: cell("passed", 900) } }],
                },
              ],
              issues: [
                issue(1, {
                  title: "Shipped long ago",
                  prd_slug: "p",
                  wave_key: "W",
                  steps: {
                    plan: cell("passed", 100),
                    test_design: cell("passed", 200),
                    build: cell("passed", 300),
                    quality_gates: cell("failed", 350),
                    coverage_gate: cell("skipped", 450, { reason: "docs" }),
                    fidelity_audit: cell("passed", 500),
                    merged: cell("passed", 600),
                    shipped: cell("passed", 700),
                  },
                  subtasks: { done: 2, total: 2 },
                  coverage_gate: { value: "SKIPPED", reason: "docs" },
                  drift_findings: 1,
                  pull_requests: [
                    {
                      number: 9,
                      url: "https://github.com/a/b/pull/9",
                      state: "merged",
                      base: "main",
                    },
                  ],
                }),
              ],
            }),
          );
          expect(applied.outcome).toBe("accepted");
          expect(
            (
              await apply(
                c,
                repoId,
                event("step_result", 400, {
                  issue_number: 1,
                  step: "quality_gates",
                  result: "passed",
                }),
              )
            ).outcome,
          ).toBe("accepted");
          expect(
            (await apply(c, repoId, event("block_raised", 410, { issue_number: 1 }))).outcome,
          ).toBe("accepted");
          expect(
            (await apply(c, repoId, event("block_cleared", 420, { issue_number: 1 }))).outcome,
          ).toBe("accepted");
          // Ship it 91 days ago so the prune finalizes it.
          await c.query(
            `update tower_issues set shipped_at = now() - interval '91 days' where repository_id = $1`,
            [repoId],
          );

          const render = async (): Promise<Issue> => {
            const q = async (sql: string) =>
              (await c.query<{ j: unknown }>(sql, [repoId])).rows[0]!.j;
            const nowRow = await c.query<{ n: string }>(`select to_jsonb(now()) #>> '{}' as n`);
            const now = new Date(nowRow.rows[0]!.n);
            const ctx = (
              await c.query<{
                j: {
                  stale_threshold_hours: number;
                  default_window_days: number;
                  repositories: TowerReadRows["counters"];
                };
              }>(`select public.tower_read_context($1, now()) as j`, [repoId])
            ).rows[0]!.j;
            const rows: TowerReadRows = {
              config: {
                stale_threshold_hours: ctx.stale_threshold_hours,
                default_window_days: ctx.default_window_days,
              },
              counters: ctx.repositories,
              repositories: (await q(
                `select coalesce(jsonb_agg(to_jsonb(x)), '[]') as j from (select id, full_name, stale_threshold_hours, last_accepted_at, last_received_at, last_push_outcome from tower_repositories where id = $1) x`,
              )) as TowerReadRows["repositories"],
              prds: (await q(
                `select coalesce(jsonb_agg(to_jsonb(x)), '[]') as j from (select id, repository_id, slug, title, roadmap_status, last_activity_at, hidden_at from tower_prds where repository_id = $1) x`,
              )) as TowerReadRows["prds"],
              waves: (await q(
                `select coalesce(jsonb_agg(to_jsonb(x)), '[]') as j from (select w.id, w.prd_id, w.key, w.name, w.scope, w.position, w.stages, w.first_observed_at, w.shipped_at, w.hidden_at from tower_waves w join tower_prds p on p.id = w.prd_id where p.repository_id = $1) x`,
              )) as TowerReadRows["waves"],
              issues: (await q(
                `select coalesce(jsonb_agg(to_jsonb(x)), '[]') as j from (select id, repository_id, prd_id, wave_id, number, title, steps, subtasks_done, subtasks_total, coverage_gate, coverage_gate_reason, drift_findings, pull_requests, blocked_on_owner_since, blocked, first_observed_at, shipped_at, rework_count, waiting_seconds, waiting_reported, event_count, workflow_agents, hidden_at from tower_issues where repository_id = $1) x`,
              )) as TowerReadRows["issues"],
            };
            const t = buildRepositoryTree(rows, now, "all", false);
            return allIssues(t).find((i) => i.number === 1)!;
          };

          const before = await render();
          // Not vacuous: there is something to prune, and a summary to keep.
          const counts = async () =>
            (
              await c.query<{ e: number; o: number; f: string | null }>(
                `select (select count(*) from tower_events where repository_id = $1)::int as e,
                        (select count(*) from tower_observations o join tower_issues i on i.id = o.issue_id where i.repository_id = $1)::int as o,
                        (select summary_final_at::text from tower_issues where repository_id = $1) as f`,
                [repoId],
              )
            ).rows[0]!;
          const pre = await counts();
          expect(pre.e).toBeGreaterThan(0);
          expect(pre.o).toBeGreaterThan(0);
          expect(pre.f).toBeNull();
          expect(before.rework_count).toBeGreaterThan(0);
          expect(before.event_count).toBeGreaterThan(0);
          expect(before.waiting_seconds).not.toBeNull();

          await c.query(`select tower.prune()`);
          const post = await counts();
          expect([post.e, post.o]).toEqual([0, 0]);
          expect(post.f).not.toBeNull();
          expect(await render()).toEqual(before);
        } finally {
          await c.query("rollback");
        }
      });
    });
  },
);

if (!probe.available) {
  describe("panel Layer 2.5 — S-225 the tower read contract (skipped)", () => {
    it.skip(`SKIPPED: ${probe.reason}`, () => {});
  });
}
