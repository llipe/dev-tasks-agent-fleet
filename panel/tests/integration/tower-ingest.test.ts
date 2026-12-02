import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { localRestConfig, probeLocalDb, withDb } from "./db";
import {
  resolveRegisterTowerRepository,
  resolveRemoveTowerRepository,
  resolveRotateTowerToken,
} from "@/lib/domain/tower-repository-save";
import { ingestTowerPush, type TowerIngestStore } from "@/lib/tower/ingest";
import { towerIngestStore, towerLifecycleStore, towerTokenVerifyDeps } from "@/lib/tower/queries";
import { generateTowerToken, verifyTowerToken } from "@/lib/tower/token";

// Layer 2.5 — S-223 (#491): `POST /api/tower/ingest` end to end. The route
// handler is invoked directly (no server, as the webhook route suite does),
// with the service-role client from the environment, so the real token
// lookup, `public.tower_ingest_context`, `public.tower_record_rejection` and
// `public.tower_apply_push` run against real Postgres.
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §3.5 (ING-I rows
// TC-223-01, -02, -04 to -08, -10, -11, -15, -16, -23 to -26, -30, EC-27,
// EC-28), §4 CT-I-01 to CT-I-09, CT-I-11, CT-I-12, CT-I-13, CT-I-15, CT-I-16,
// and §5 SN-01 to SN-08, SN-10, SN-12. Spec §6.1, §7, §12, §13. Decisions
// D-23, D-25, D-28, D-33, D-35, D-38, D-50, D-51, D-52, D-61, D-65, D-66,
// D-71, D-74, D-76.
//
// Every repository this file creates is named `s223…/…` and is removed before
// and after each test, so the shared local database is left as it was.

const probe = await probeLocalDb();
const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/tower/", import.meta.url));
const MiB = 1_048_576;

let client: SupabaseClient;
type Json = Record<string, unknown>;

function fixture(name: string): Json {
  return JSON.parse(readFileSync(`${FIXTURE_DIR}${name}.json`, "utf8")) as Json;
}
const fixtureNames = (prefix: string) =>
  readdirSync(FIXTURE_DIR)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".json"))
    .map((f) => f.slice(0, -5))
    .sort();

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

interface Posted {
  status: number;
  text: string;
  json: Json | null;
  headerNames: string;
}

async function post(
  body: string | Json | Uint8Array,
  headers: Record<string, string>,
): Promise<Posted> {
  const { POST } = await import("@/app/api/tower/ingest/route");
  const payload =
    typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body);
  const res = await POST(
    new Request("http://local/api/tower/ingest", { method: "POST", body: payload, headers }),
  );
  const text = await res.text();
  let json: Json | null = null;
  try {
    json = JSON.parse(text) as Json;
  } catch {
    json = null;
  }
  return { status: res.status, text, json, headerNames: [...res.headers.keys()].sort().join(",") };
}

const auth = (token: string) => ({
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
});

const store = () => towerLifecycleStore(client);

async function register(name: string): Promise<{ id: string; token: string; name: string }> {
  const r = await resolveRegisterTowerRepository(name, {
    store: store(),
    generate: generateTowerToken,
  });
  if (!r.ok) throw new Error(`register ${name}: ${r.code}`);
  return { id: r.repositoryId, token: r.token, name };
}

async function cleanup(): Promise<void> {
  await withDb((c) => c.query(`delete from tower_repositories where full_name like 's223%'`));
}

/** Rows of tower data under a repository (D-38 "no tower data"). */
async function towerData(repoId: string): Promise<Json> {
  return withDb((c) =>
    c
      .query(
        `select
           (select count(*) from tower_prds where repository_id = $1)::int as prds,
           (select count(*) from tower_waves w join tower_prds p on p.id = w.prd_id
             where p.repository_id = $1)::int as waves,
           (select count(*) from tower_issues where repository_id = $1)::int as issues,
           (select count(*) from tower_events where repository_id = $1)::int as events,
           (select count(*) from tower_observations o join tower_issues i on i.id = o.issue_id
             where i.repository_id = $1)::int as observations`,
        [repoId],
      )
      .then((r) => r.rows[0] as Json),
  );
}

/** Everything a request could change for a repository, as one comparable value. */
async function digest(repoId: string): Promise<Json> {
  return withDb(async (c) => {
    const repo = await c.query(
      `select full_name, last_accepted_at, last_received_at, last_push_outcome, lanes
         from tower_repositories where id = $1`,
      [repoId],
    );
    const marker = await c.query(
      `select seq::int as seq, changed_at from tower_change_markers where repository_id = $1`,
      [repoId],
    );
    const pushes = await c.query(
      `select push_id, kind, outcome from tower_pushes where repository_id = $1 order by id`,
      [repoId],
    );
    const issues = await c.query(
      `select number, title, steps, rework_count, event_count from tower_issues
        where repository_id = $1 order by number`,
      [repoId],
    );
    return {
      repo: repo.rows[0] ?? null,
      marker: marker.rows[0] ?? null,
      pushes: pushes.rows,
      issues: issues.rows,
      data: await towerData(repoId),
    };
  });
}

async function pushRows(
  repoId: string,
): Promise<Array<{ push_id: string | null; kind: string | null; outcome: string }>> {
  return withDb((c) =>
    c
      .query(
        `select push_id, kind, outcome from tower_pushes where repository_id = $1 order by id`,
        [repoId],
      )
      .then((r) => r.rows),
  );
}

async function repoState(repoId: string): Promise<{
  last_accepted_at: Date | null;
  last_received_at: Date | null;
  last_push_outcome: string | null;
}> {
  return withDb((c) =>
    c
      .query(
        `select last_accepted_at, last_received_at, last_push_outcome
           from tower_repositories where id = $1`,
        [repoId],
      )
      .then((r) => r.rows[0]),
  );
}

async function setRetentionDays(c: Client, value: string | null): Promise<void> {
  if (value === null) {
    await c.query(`update tower.config set value = '30' where key = 'push_retention_days'`);
  } else {
    await c.query(`update tower.config set value = $1 where key = 'push_retention_days'`, [value]);
  }
}

/** A valid snapshot padded with trailing whitespace to exactly `size` bytes. */
function padded(body: Json, size: number): string {
  const text = JSON.stringify(body);
  return text + " ".repeat(size - Buffer.byteLength(text));
}

const UNAUTHORIZED = '{"status":"unauthorized"}';

// The heavy cases (a 1,500-issue snapshot, 50 concurrent pushes, every fixture)
// apply through PostgREST and Postgres; 60 s per case keeps CI from flaking.
describe.skipIf(!probe.available)(
  "panel Layer 2.5 — S-223 POST /api/tower/ingest",
  { timeout: 60_000 },
  () => {
    beforeAll(() => {
      console.log(`[integration] ${probe.reason}`);
      const { url, serviceKey } = localRestConfig();
      // The route builds its own client from the server environment.
      process.env.SUPABASE_URL ||= url;
      process.env.SUPABASE_SERVICE_ROLE_KEY ||= serviceKey;
      client = createClient(url, serviceKey, { auth: { persistSession: false } });
    });
    beforeEach(cleanup);
    afterEach(async () => {
      await withDb((c) => setRetentionDays(c, null));
      await cleanup();
    });
    afterAll(cleanup);

    // ---- S-223-AC-1 (PRD AC-2, AC-6) ----------------------------------------

    it("TC-223-01 / TC-223-02 / CT-I-04: 202 accepted, then 200 duplicate with tower data unchanged", async () => {
      const a = await register("s223/riel");
      const snapshot = pushOf("valid-snapshot", a.name);
      const first = await post(snapshot, auth(a.token));
      expect(first.status).toBe(202);
      expect(Object.keys(first.json!).sort()).toEqual([
        "ignored_events",
        "placed_events",
        "status",
      ]);
      expect(first.json).toMatchObject({ status: "accepted" });
      expect(typeof first.json!.placed_events).toBe("number");
      expect(typeof first.json!.ignored_events).toBe("number");

      const event = await post(pushOf("valid-event-step-result", a.name), auth(a.token));
      expect(event.status).toBe(202);
      const after = await repoState(a.id);
      expect(after.last_accepted_at).not.toBeNull();
      expect(after.last_push_outcome).toBe("accepted");

      const before = await digest(a.id);
      const again = await post(snapshot, auth(a.token));
      expect(again.status).toBe(200);
      expect(again.text).toBe('{"status":"duplicate"}');
      const now = await digest(a.id);
      expect(now.data).toEqual(before.data);
      expect(now.issues).toEqual(before.issues);
      expect(now.marker).toEqual(before.marker);
      expect((now.pushes as unknown[]).length).toBe((before.pushes as unknown[]).length + 1);
      expect((now.pushes as Array<{ outcome: string }>).at(-1)!.outcome).toBe("duplicate");
    });

    // ---- S-223-AC-2 (PRD AC-3) ----------------------------------------------

    it("TC-223-04 / TC-223-05 / CT-I-05: six 401s, byte-identical, same headers, nothing changed", async () => {
      const a = await register("s223/riel");
      const old = await register("s223/old");
      const rotated = await resolveRotateTowerToken(old.id, {
        store: store(),
        generate: generateTowerToken,
      });
      if (!rotated.ok) throw new Error("rotate");
      const body = pushOf("valid-snapshot", a.name);
      const unknownId = generateTowerToken().token;
      const wrongSecret = `${a.token.split(".")[0]}.${"B".repeat(43)}`;
      const before = [await digest(a.id), await digest(old.id)];

      const variants: Array<Record<string, string>> = [
        {},
        { authorization: "Bearer x" },
        { authorization: `bearer ${a.token}` },
        { authorization: `Bearer ${unknownId}` },
        { authorization: `Bearer ${old.token}` },
        { authorization: `Bearer ${wrongSecret}` },
      ];
      const answers = [];
      for (const headers of variants) answers.push(await post(body, headers));
      expect(answers.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401]);
      expect(new Set(answers.map((r) => r.text))).toEqual(new Set([UNAUTHORIZED]));
      expect(new Set(answers.map((r) => r.headerNames)).size).toBe(1);
      expect(answers[0]!.headerNames).toContain("content-type");
      // D-38: a 401 is not recorded; nothing moved, the marker included.
      expect([await digest(a.id), await digest(old.id)]).toEqual(before);

      // TC-223-05 control: the same body with the active token is accepted.
      expect((await post(body, auth(a.token))).status).toBe(202);
    });

    it("SN-07: after a rotation the old token is 401 and the new one 202", async () => {
      const a = await register("s223/riel");
      const rotated = await resolveRotateTowerToken(a.id, {
        store: store(),
        generate: generateTowerToken,
      });
      if (!rotated.ok) throw new Error("rotate");
      expect((await post(pushOf("valid-snapshot", a.name), auth(a.token))).text).toBe(UNAUTHORIZED);
      expect((await post(pushOf("valid-snapshot", a.name), auth(rotated.token))).status).toBe(202);
    });

    it("SN-08: a removed repository's token is 401 and no repository row is recreated", async () => {
      const a = await register("s223/riel");
      const removed = await resolveRemoveTowerRepository(a.id, {
        store: store(),
        generate: generateTowerToken,
      });
      expect(removed.ok).toBe(true);
      const r = await post(pushOf("valid-snapshot", a.name), auth(a.token));
      expect(r.text).toBe(UNAUTHORIZED);
      const n = await withDb((c) =>
        c.query(`select count(*)::int as n from tower_repositories where full_name = $1`, [a.name]),
      );
      expect(n.rows[0].n).toBe(0);
    });

    it("SN-04 / SN-05: a session cookie, a token in the query string or in the body grant nothing", async () => {
      const a = await register("s223/riel");
      const body = pushOf("valid-snapshot", a.name);
      const cookie = await post(body, { cookie: "sb-access-token=anything; sb-refresh-token=x" });
      const { POST } = await import("@/app/api/tower/ingest/route");
      const inQuery = await POST(
        new Request(`http://local/api/tower/ingest?token=${encodeURIComponent(a.token)}`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
      );
      const inBody = await post({ ...body, token: a.token }, {});
      expect([cookie.status, inQuery.status, inBody.status]).toEqual([401, 401, 401]);
      expect(await pushRows(a.id)).toEqual([]);
    });

    // ---- S-223-AC-3 (PRD AC-4, D-38, D-50, D-65) ----------------------------

    it("TC-223-06 / CT-I-06: another repository's name is 403, counted, and stores no tower data", async () => {
      const a = await register("s223/riel");
      const b = await register("s223/other");
      const bBefore = await digest(b.id);
      const body = pushOf("valid-snapshot", b.name);
      const r = await post(body, auth(a.token));
      expect(r.status).toBe(403);
      expect(r.text).toBe('{"status":"forbidden"}');
      expect(await digest(b.id)).toEqual(bBefore);
      expect(await towerData(a.id)).toEqual({
        prds: 0,
        waves: 0,
        issues: 0,
        events: 0,
        observations: 0,
      });
      expect(await pushRows(a.id)).toEqual([
        { push_id: body.push_id, kind: "snapshot", outcome: "rejected_repository" },
      ]);
      const state = await repoState(a.id);
      expect(state.last_push_outcome).toBe("rejected_repository");
      expect(state.last_accepted_at).toBeNull();
    });

    it("TC-223-07: an unregistered name is 403 and creates no repository row for it", async () => {
      const a = await register("s223/riel");
      const r = await post(pushOf("valid-snapshot", "s223/nobody"), auth(a.token));
      expect(r.status).toBe(403);
      const n = await withDb((c) =>
        c.query(
          `select count(*)::int as n from tower_repositories where full_name = 's223/nobody'`,
        ),
      );
      expect(n.rows[0].n).toBe(0);
    });

    it("TC-223-23 / TC-223-24: the token's own name, in any case, is 202 and lands under A only", async () => {
      const a = await register("s223/riel");
      const b = await register("s223/other");
      for (const name of ["s223/riel", "S223/Riel", "S223/RIEL"]) {
        expect((await post(pushOf("valid-snapshot", name), auth(a.token))).status).toBe(202);
      }
      expect((await towerData(a.id)).issues).toBeGreaterThan(0);
      expect(await towerData(b.id)).toEqual({
        prds: 0,
        waves: 0,
        issues: 0,
        events: 0,
        observations: 0,
      });
    });

    it("CT-I-15: `repository` missing, 42 or null is 422 at path `repository`, recorded, never 403", async () => {
      const a = await register("s223/riel");
      const ids: string[] = [];
      for (const value of [undefined, 42, null]) {
        const body = pushOf("valid-snapshot", a.name);
        ids.push(body.push_id as string);
        if (value === undefined) delete body.repository;
        else body.repository = value;
        const r = await post(body, auth(a.token));
        expect(r.status).toBe(422);
        expect(r.json).toMatchObject({ status: "invalid", supported_versions: [1] });
        expect((r.json!.errors as Array<{ path: string }>).map((e) => e.path)).toContain(
          "repository",
        );
      }
      expect(await pushRows(a.id)).toEqual(
        ids.map((id) => ({ push_id: id, kind: "snapshot", outcome: "rejected_payload" })),
      );
      expect(await towerData(a.id)).toEqual({
        prds: 0,
        waves: 0,
        issues: 0,
        events: 0,
        observations: 0,
      });
    });

    // ---- S-223-AC-4 (PRD AC-7, D-52) ----------------------------------------

    it("TC-223-08 / CT-I-07: 1 MiB + 1 is 413; exactly 1 MiB of valid JSON is 202", async () => {
      const a = await register("s223/riel");
      const over = await post("x".repeat(MiB + 1), auth(a.token));
      expect(over.status).toBe(413);
      expect(over.text).toBe('{"status":"too_large","limit_bytes":1048576}');
      const exact = await post(padded(pushOf("valid-snapshot", a.name), MiB), auth(a.token));
      expect(exact.status).toBe(202);
    });

    it("TC-223-11: a 900 KiB valid snapshot is 202", async () => {
      const a = await register("s223/riel");
      const body = pushOf("valid-snapshot-empty", a.name);
      body.issues = Array.from({ length: 1500 }, (_, i) => ({
        number: i + 1,
        title: `Issue ${i + 1} `.padEnd(290, "t"),
        prd_slug: null,
        wave_key: null,
      }));
      const text = padded(body, 900 * 1024);
      expect(Buffer.byteLength(text)).toBe(900 * 1024);
      const r = await post(text, auth(a.token));
      expect(r.status).toBe(202);
      expect((await towerData(a.id)).issues).toBe(1500);
    });

    it("TC-223-10 / CT-I-08: not JSON, empty, [], null, unknown event kind, unsupported versions are 422", async () => {
      const a = await register("s223/riel");
      const bodies: string[] = ["{", "", "[]", "null"];
      bodies.push(JSON.stringify({ ...fixture("invalid-event-kind"), repository: a.name }));
      for (const v of [2, "1", 0, undefined]) {
        const b = pushOf("valid-snapshot", a.name);
        if (v === undefined) delete b.contract_version;
        else b.contract_version = v;
        bodies.push(JSON.stringify(b));
      }
      for (const [i, text] of bodies.entries()) {
        const r = await post(text, auth(a.token));
        expect(r.status, `body ${i}`).toBe(422);
        expect(Object.keys(r.json!).sort()).toEqual(["errors", "status", "supported_versions"]);
        expect(r.json!.status).toBe("invalid");
        expect(r.json!.supported_versions).toEqual([1]);
        const errors = r.json!.errors as Array<{ path: string; message: string }>;
        expect(errors.length).toBeGreaterThanOrEqual(1);
        expect(errors.length).toBeLessThanOrEqual(20);
        for (const e of errors) expect(Object.keys(e).sort()).toEqual(["message", "path"]);
        if (i >= 5) expect(errors.map((e) => e.path)).toEqual(["contract_version"]);
      }
      expect(await towerData(a.id)).toEqual({
        prds: 0,
        waves: 0,
        issues: 0,
        events: 0,
        observations: 0,
      });
    });

    it("CT-I-12: removing each envelope field but `repository` is 422 naming the field, not 403", async () => {
      const a = await register("s223/riel");
      for (const field of [
        "contract_version",
        "push_id",
        "kind",
        "branch",
        "is_default_branch",
        "sent_at",
      ]) {
        const body = pushOf("valid-snapshot", a.name);
        delete body[field];
        const r = await post(body, auth(a.token));
        expect(r.status, field).toBe(422);
        expect(
          (r.json!.errors as Array<{ path: string }>).map((e) => e.path),
          field,
        ).toContain(field);
      }
      // `sender` is optional in the contract document's envelope.
      const noSender = pushOf("valid-snapshot", a.name);
      delete noSender.sender;
      expect((await post(noSender, auth(a.token))).status).toBe(202);
    });

    it("CT-I-13: 50 violations answer 422 with 20 errors and no value from the body", async () => {
      const a = await register("s223/riel");
      const body = pushOf("valid-snapshot-empty", a.name);
      body.issues = Array.from({ length: 50 }, (_, i) => ({ number: -1, title: `MARK${i}-s223` }));
      const r = await post(body, auth(a.token));
      expect(r.status).toBe(422);
      expect((r.json!.errors as unknown[]).length).toBe(20);
      expect(r.text).not.toContain("MARK");
    });

    // ---- S-223-AC-5 (D-38, D-51, D-66) --------------------------------------

    it("TC-223-25: the first failing check decides, and each refusal is recorded as its outcome", async () => {
      const a = await register("s223/riel");
      const b = await register("s223/other");
      const old = await register("s223/old");
      const rotated = await resolveRotateTowerToken(old.id, {
        store: store(),
        generate: generateTowerToken,
      });
      if (!rotated.ok) throw new Error("rotate");
      const big = (o: Json) =>
        padded({ ...pushOf("valid-snapshot", b.name), ...o }, 2 * MiB).replace(/^\{/, "!");
      const z = randomUUID();

      const ra = await post(big({}), auth(old.token));
      const rb = await post(
        padded({ ...pushOf("valid-snapshot", b.name), contract_version: 2 }, 2 * MiB),
        auth(a.token),
      );
      const rc = await post(
        JSON.stringify(pushOf("valid-snapshot", a.name)).slice(0, -10),
        auth(a.token),
      );
      const rd = await post(
        { ...pushOf("valid-snapshot", b.name), contract_version: 2, kind: "batch", push_id: z },
        auth(a.token),
      );
      const e = pushOf("valid-snapshot-empty", a.name);
      e.issues = Array.from({ length: 30 }, () => ({ number: 0 }));
      const re = await post(e, auth(a.token));

      expect([ra.status, rb.status, rc.status, rd.status, re.status]).toEqual([
        401, 413, 422, 403, 422,
      ]);
      expect((re.json!.errors as unknown[]).length).toBe(20);
      expect(await pushRows(old.id)).toEqual([]);
      expect(await pushRows(b.id)).toEqual([]);
      expect(await pushRows(a.id)).toEqual([
        { push_id: null, kind: null, outcome: "rejected_size" },
        { push_id: null, kind: null, outcome: "rejected_payload" },
        { push_id: z, kind: null, outcome: "rejected_repository" },
        { push_id: e.push_id, kind: "snapshot", outcome: "rejected_payload" },
      ]);
      for (const id of [a.id, b.id, old.id]) {
        expect(await towerData(id)).toEqual({
          prds: 0,
          waves: 0,
          issues: 0,
          events: 0,
          observations: 0,
        });
      }
    });

    it("EC-27: a repository removed mid-request is the fixed 401 on every path, and nothing is recorded", async () => {
      const paths: Array<[string, keyof TowerIngestStore, Json | null]> = [
        ["before the context lookup", "context", {}],
        ["before a 422 is recorded", "record", { contract_version: 2 }],
        ["before a 403 is recorded", "record", { repository: "s223/other" }],
        ["before a 413 is recorded", "record", null],
        ["before the apply", "apply", {}],
      ];
      for (const [label, step, over] of paths) {
        const a = await register("s223/gone");
        const real = towerIngestStore(client);
        const body =
          over === null ? null : JSON.stringify({ ...pushOf("valid-snapshot", a.name), ...over });
        const removeFirst = async () => {
          await withDb((c) => c.query(`delete from tower_repositories where id = $1`, [a.id]));
        };
        const wrapped: TowerIngestStore = {
          context: async (id) => {
            if (step === "context") await removeFirst();
            return real.context(id);
          },
          record: async (id, rejection) => {
            if (step === "record") await removeFirst();
            return real.record(id, rejection);
          },
          apply: async (id, p) => {
            if (step === "apply") await removeFirst();
            return real.apply(id, p);
          },
        };
        const r = await ingestTowerPush(
          {
            ...wrapped,
            verify: (h) => verifyTowerToken(h, towerTokenVerifyDeps(client)),
            // null is what the capped reader returns for a body over 1 MiB.
            readBody: async () => (body === null ? null : new TextEncoder().encode(body)),
            log: () => {},
          },
          `Bearer ${a.token}`,
        );
        expect(r, label).toEqual({ status: 401, body: { status: "unauthorized" } });
        const left = await withDb((c) =>
          c.query(
            `select (select count(*) from tower_pushes where repository_id = $1)::int as pushes,
                  (select count(*) from tower_repositories where full_name = 's223/gone')::int as repos`,
            [a.id],
          ),
        );
        expect(left.rows[0], label).toEqual({ pushes: 0, repos: 0 });
      }
    });

    it("EC-28 / CT-I-16: no Content-Type check; GET, PUT, PATCH, DELETE are 405 and write nothing", async () => {
      const a = await register("s223/riel");
      const plain = await post(pushOf("valid-snapshot", a.name), {
        authorization: `Bearer ${a.token}`,
        "content-type": "text/plain",
      });
      const none = await post(pushOf("valid-snapshot", a.name), {
        authorization: `Bearer ${a.token}`,
      });
      expect([plain.status, none.status]).toEqual([202, 202]);

      const before = await digest(a.id);
      const route = await import("@/app/api/tower/ingest/route");
      for (const method of ["GET", "PUT", "PATCH", "DELETE"] as const) {
        const variants: Array<Record<string, string>> = [
          {},
          { authorization: `Bearer ${a.token}` },
        ];
        for (const headers of variants) {
          const init: RequestInit = { method, headers };
          if (method !== "GET") init.body = JSON.stringify(pushOf("valid-snapshot", a.name));
          const handler = route[method] as (request: Request) => Promise<Response>;
          const res = await handler(new Request("http://local/api/tower/ingest", init));
          expect(res.status, method).toBe(405);
        }
      }
      expect(await digest(a.id)).toEqual(before);
    });

    // ---- S-223-AC-6 (D-33, D-35) --------------------------------------------

    it("TC-223-15 / TC-223-16: rejections are recorded and move last_received_at, never last_accepted_at", async () => {
      const a = await register("s223/riel");
      const b = await register("s223/other");
      expect((await post(pushOf("valid-snapshot", a.name), auth(a.token))).status).toBe(202);
      const accepted = (await repoState(a.id)).last_accepted_at;

      const p1 = randomUUID();
      const p2 = randomUUID();
      const sends: Array<[string | Json, number]> = [
        [pushOf("valid-snapshot", b.name, { push_id: p1 }), 403],
        [pushOf("valid-snapshot", a.name, { push_id: p2, contract_version: 2 }), 422],
        ["y".repeat(MiB + 1), 413],
        ["not json", 422],
      ];
      for (const [body, status] of sends) {
        const t0 = Date.now() - 5_000;
        const r = await post(body, auth(a.token));
        const t1 = Date.now() + 5_000;
        expect(r.status).toBe(status);
        const s = await repoState(a.id);
        expect(s.last_push_outcome).toMatch(/^rejected_/);
        expect(s.last_received_at!.getTime()).toBeGreaterThanOrEqual(t0);
        expect(s.last_received_at!.getTime()).toBeLessThanOrEqual(t1);
        expect(s.last_accepted_at).toEqual(accepted);
      }
      expect((await pushRows(a.id)).slice(1)).toEqual([
        { push_id: p1, kind: "snapshot", outcome: "rejected_repository" },
        { push_id: p2, kind: "snapshot", outcome: "rejected_payload" },
        { push_id: null, kind: null, outcome: "rejected_size" },
        { push_id: null, kind: null, outcome: "rejected_payload" },
      ]);

      // TC-223-16: a 401 changes nothing; a valid push sets accepted again.
      const before = await repoState(a.id);
      expect(
        (
          await post(
            pushOf("valid-snapshot", a.name),
            auth(`${b.token.split(".")[0]}.${"C".repeat(43)}`),
          )
        ).status,
      ).toBe(401);
      expect(await repoState(a.id)).toEqual(before);
      expect((await post(pushOf("valid-snapshot", a.name), auth(a.token))).status).toBe(202);
      const after = await repoState(a.id);
      expect(after.last_push_outcome).toBe("accepted");
      expect(after.last_accepted_at!.getTime()).toBeGreaterThan(accepted!.getTime());
      expect(await towerData(b.id)).toEqual({
        prds: 0,
        waves: 0,
        issues: 0,
        events: 0,
        observations: 0,
      });
    });

    it("TC-223-26: a push_id refused with 422 or 413 is applied when resent corrected; then 200", async () => {
      const a = await register("s223/riel");
      const x = randomUUID();
      const bad = pushOf("valid-snapshot", a.name, { push_id: x });
      (bad.issues as Json[])[0]!.steps = {
        build: { result: "nonsense", observed_at: bad.sent_at },
      };
      expect((await post(bad, auth(a.token))).status).toBe(422);
      const goodX = pushOf("valid-snapshot", a.name, { push_id: x });
      expect((await post(goodX, auth(a.token))).status).toBe(202);

      const y = randomUUID();
      const bigY = padded(pushOf("valid-snapshot", a.name, { push_id: y }), MiB + 10);
      expect((await post(bigY, auth(a.token))).status).toBe(413);
      expect(
        (await post(pushOf("valid-snapshot", a.name, { push_id: y }), auth(a.token))).status,
      ).toBe(202);

      expect((await post(goodX, auth(a.token))).status).toBe(200);
      expect((await towerData(a.id)).issues).toBeGreaterThan(0);
    });

    it("TC-223-30: sent_at past push_retention_days is 422 (D-61); the route reads the setting (D-71)", async () => {
      const a = await register("s223/riel");
      expect((await post(pushOf("valid-snapshot", a.name), auth(a.token))).status).toBe(202);
      const accepted = (await repoState(a.id)).last_accepted_at;
      const day = 86_400_000;

      const s1 = pushOf("valid-snapshot", a.name, {
        sent_at: new Date(Date.now() - 30 * day - 60_000).toISOString(),
      });
      const r1 = await post(s1, auth(a.token));
      expect(r1.status).toBe(422);
      expect((r1.json!.errors as Array<{ path: string }>).map((e) => e.path)).toContain("sent_at");
      expect((await pushRows(a.id)).at(-1)).toEqual({
        push_id: s1.push_id,
        kind: "snapshot",
        outcome: "rejected_payload",
      });
      const s = await repoState(a.id);
      expect(s.last_accepted_at).toEqual(accepted);
      expect(s.last_push_outcome).toBe("rejected_payload");

      const s2 = pushOf("valid-snapshot", a.name, {
        sent_at: new Date(Date.now() - 29 * day).toISOString(),
      });
      expect((await post(s2, auth(a.token))).status).toBe(202);

      await withDb((c) => setRetentionDays(c, "1"));
      const s3 = pushOf("valid-snapshot", a.name, {
        sent_at: new Date(Date.now() - 2 * day).toISOString(),
      });
      expect((await post(s3, auth(a.token))).status).toBe(422);
    });

    // ---- The contract at the HTTP layer (§4) --------------------------------

    it("CT-I-01 / CT-I-03: every valid fixture is 202; each event kind is stored once with its push_id", async () => {
      const a = await register("s223/riel");
      const sent: Array<{ pushId: string; kind: string | null }> = [];
      // Snapshots first, so the items the events name exist (CT-I-03).
      const names = fixtureNames("valid-");
      const ordered = [
        ...names.filter((n) => n.includes("snapshot")),
        ...names.filter((n) => !n.includes("snapshot")),
      ];
      for (const name of ordered) {
        const body = pushOf(name, a.name);
        const r = await post(body, auth(a.token));
        expect(r.status, name).toBe(202);
        expect(Object.keys(r.json!).sort(), name).toEqual([
          "ignored_events",
          "placed_events",
          "status",
        ]);
        if (body.kind === "event") {
          sent.push({ pushId: body.push_id as string, kind: (body.event as Json).kind as string });
        }
      }
      const kinds = new Set(sent.map((s) => s.kind));
      expect(kinds.size).toBe(7);
      const stored = await withDb((c) =>
        c
          .query(`select push_id, kind from tower_events where repository_id = $1`, [a.id])
          .then((r) => r.rows as Array<{ push_id: string; kind: string }>),
      );
      for (const s of sent) {
        expect(stored.filter((r) => r.push_id === s.pushId)).toEqual([
          { push_id: s.pushId, kind: s.kind },
        ]);
      }
    });

    it("CT-I-02: every invalid fixture is 422 with exactly status, supported_versions and errors", async () => {
      const a = await register("s223/riel");
      for (const name of fixtureNames("invalid-")) {
        const raw = fixture(name);
        if (typeof raw.repository === "string") raw.repository = a.name;
        if (name !== "invalid-stale-sent-at" && typeof raw.sent_at === "string") {
          raw.sent_at = new Date(Date.now() - 60_000).toISOString();
        }
        const r = await post(raw, auth(a.token));
        expect(r.status, name).toBe(422);
        expect(Object.keys(r.json!).sort(), name).toEqual([
          "errors",
          "status",
          "supported_versions",
        ]);
      }
      expect(await towerData(a.id)).toEqual({
        prds: 0,
        waves: 0,
        issues: 0,
        events: 0,
        observations: 0,
      });
    });

    it("CT-I-09: unknown fields at every level are ignored; stored rows match the plain push", async () => {
      const a = await register("s223/with");
      const b = await register("s223/without");
      const base = pushOf("valid-snapshot", a.name);
      const extra = JSON.parse(JSON.stringify(base)) as Json;
      extra.future_field = { x: 1 };
      (extra.sender as Json).os = "linux";
      for (const issue of extra.issues as Json[]) {
        issue.unknown = true;
        for (const cell of Object.values((issue.steps ?? {}) as Record<string, Json>))
          cell.confidence = 0.5;
      }
      for (const prd of extra.prds as Json[]) prd.owner = "someone";
      expect((await post(extra, auth(a.token))).status).toBe(202);
      expect((await post({ ...base, repository: b.name }, auth(b.token))).status).toBe(202);

      const ev = pushOf("valid-event-step-result", a.name);
      (ev.event as Json).hint = "ignored";
      (ev as Json).trace = "ignored";
      expect((await post(ev, auth(a.token))).status).toBe(202);
      expect(
        (await post({ ...ev, push_id: randomUUID(), repository: b.name }, auth(b.token))).status,
      ).toBe(202);

      const shape = (id: string) =>
        withDb((c) =>
          c
            .query(
              `select number, title, subtasks_done, subtasks_total, coverage_gate, drift_findings,
                    (select jsonb_object_agg(k, v - 'received_at') from jsonb_each(steps) as e(k, v)) as steps
               from tower_issues where repository_id = $1 order by number`,
              [id],
            )
            .then((r) => r.rows),
        );
      expect(await shape(a.id)).toEqual(await shape(b.id));
    });

    it("CT-I-11: 50 pushes as fast as possible are all 202 — no 429 in version 1 (D-28)", async () => {
      const a = await register("s223/riel");
      const results = await Promise.all(
        Array.from({ length: 50 }, () =>
          post(pushOf("valid-event-step-result", a.name), auth(a.token)),
        ),
      );
      expect(results.map((r) => r.status)).toEqual(Array(50).fill(202));
    });

    // ---- Security-negative (§5) ---------------------------------------------

    it("SN-01: an observed_at an hour ahead is 422 and changes no stored cell, event or observation", async () => {
      const a = await register("s223/riel");
      expect((await post(pushOf("valid-snapshot", a.name), auth(a.token))).status).toBe(202);
      const before = await digest(a.id);
      const ahead = new Date(Date.now() + 3_600_000).toISOString();
      const snap = pushOf("valid-snapshot", a.name);
      const issue = (snap.issues as Json[])[0]!;
      issue.steps = { build: { result: "failed", observed_at: ahead } };
      const ev = pushOf("valid-event-step-result", a.name);
      (ev.event as Json).observed_at = ahead;
      expect((await post(snap, auth(a.token))).status).toBe(422);
      expect((await post(ev, auth(a.token))).status).toBe(422);
      const after = await digest(a.id);
      expect(after.issues).toEqual(before.issues);
      expect(after.data).toEqual(before.data);
    });

    it("SN-02: an over-long title and ref are 422; nothing created; the marker is not echoed", async () => {
      const a = await register("s223/riel");
      const body = pushOf("valid-snapshot", a.name);
      (body.prds as Json[])[0]!.title = "SN02MARK".padEnd(301, "x");
      const issue = (body.issues as Json[])[0]!;
      issue.steps = {
        build: {
          result: "passed",
          observed_at: body.sent_at,
          evidence: { kind: "file", ref: "SN02MARK".padEnd(501, "r") },
        },
      };
      const r = await post(body, auth(a.token));
      expect(r.status).toBe(422);
      expect(r.text).not.toContain("SN02MARK");
      expect(await towerData(a.id)).toEqual({
        prds: 0,
        waves: 0,
        issues: 0,
        events: 0,
        observations: 0,
      });
    });

    it("SN-03: SQL fragments are stored verbatim and every tower table survives", async () => {
      const a = await register("s223/riel");
      const evil = "'); drop table tower_issues; --";
      const body = pushOf("valid-snapshot", a.name, { branch: evil });
      (body.prds as Json[])[0]!.title = evil;
      const issue = (body.issues as Json[])[0]!;
      issue.title = evil;
      expect((await post(body, auth(a.token))).status).toBe(202);
      const titles = await withDb((c) =>
        c.query(`select title from tower_issues where repository_id = $1 and number = $2`, [
          a.id,
          issue.number,
        ]),
      );
      expect(titles.rows[0].title).toBe(evil);
      const tables = await withDb((c) =>
        c.query(
          `select count(*)::int as n from pg_tables where schemaname = 'public' and tablename like 'tower\\_%'`,
        ),
      );
      expect(tables.rows[0].n).toBeGreaterThanOrEqual(9);
    });

    it("SN-06: A's token changes only A's rows, though B has the same issue and PRD", async () => {
      const a = await register("s223/riel");
      const b = await register("s223/other");
      expect((await post(pushOf("valid-snapshot", b.name), auth(b.token))).status).toBe(202);
      const bBefore = await digest(b.id);
      const newer = pushOf("valid-snapshot", a.name, {
        is_default_branch: true,
        prds: [],
        issues: [],
      });
      expect((await post(newer, auth(a.token))).status).toBe(202);
      expect((await post(pushOf("valid-snapshot", a.name), auth(a.token))).status).toBe(202);
      expect((await post(pushOf("valid-event-block-raised", a.name), auth(a.token))).status).toBe(
        202,
      );
      expect(await digest(b.id)).toEqual(bBefore);
    });

    it("SN-10: deep nesting is 422 not 500; a duplicated `repository` key cannot bypass the 403", async () => {
      const a = await register("s223/riel");
      const b = await register("s223/other");
      const deep = "[".repeat(100_000) + "]".repeat(100_000);
      expect((await post(deep, auth(a.token))).status).toBe(422);

      const text = JSON.stringify(pushOf("valid-snapshot", a.name));
      const lastWins = text.replace(
        `"repository":"${a.name}"`,
        `"repository":"${b.name}","repository":"${a.name}"`,
      );
      expect((await post(lastWins, auth(a.token))).status).toBe(202);
      const firstWins = JSON.stringify(pushOf("valid-snapshot", a.name)).replace(
        `"repository":"${a.name}"`,
        `"repository":"${a.name}","repository":"${b.name}"`,
      );
      expect((await post(firstWins, auth(a.token))).status).toBe(403);
      expect(await towerData(b.id)).toEqual({
        prds: 0,
        waves: 0,
        issues: 0,
        events: 0,
        observations: 0,
      });
    });

    it("SN-12: no refusal body carries a stack, SQL, a table name or a repository id", async () => {
      const a = await register("s223/riel");
      const b = await register("s223/other");
      const bodies = [
        await post(pushOf("valid-snapshot", a.name), {}),
        await post(pushOf("valid-snapshot", b.name), auth(a.token)),
        await post("z".repeat(MiB + 1), auth(a.token)),
        await post("{", auth(a.token)),
        await post({ ...pushOf("valid-snapshot", a.name), contract_version: 2 }, auth(a.token)),
      ].map((r) => r.text);
      for (const t of bodies) {
        expect(t).not.toMatch(/\bat .+:\d+|select |insert |tower_|public\.|Error/);
        expect(t).not.toContain(a.id);
        expect(t).not.toContain(b.id);
      }
    });

    // ---- The two SQL functions this story adds ------------------------------

    it("tower_record_rejection refuses a non-rejection outcome and nulls an unknown kind", async () => {
      const a = await register("s223/riel");
      await withDb(async (c) => {
        await expect(
          c.query(`select public.tower_record_rejection($1, 'accepted', null, null)`, [a.id]),
        ).rejects.toMatchObject({ code: "22023" });
        const r = await c.query(
          `select public.tower_record_rejection($1, 'rejected_size', null, 'batch') as o`,
          [a.id],
        );
        expect(r.rows[0].o).toEqual({ outcome: "recorded" });
        const gone = await c.query(
          `select public.tower_record_rejection(gen_random_uuid(), 'rejected_size', null, null) as o`,
        );
        expect(gone.rows[0].o).toEqual({ outcome: "unknown_repository" });
      });
      expect(await pushRows(a.id)).toEqual([
        { push_id: null, kind: null, outcome: "rejected_size" },
      ]);
    });

    it("tower_ingest_context returns the name and push_retention_days, or unknown_repository", async () => {
      const a = await register("s223/riel");
      await withDb(async (c) => {
        const r = await c.query(`select public.tower_ingest_context($1) as o`, [a.id]);
        expect(r.rows[0].o).toEqual({ outcome: "ok", full_name: a.name, push_retention_days: 30 });
        await c.query(
          `update tower.config set value = 'garbage' where key = 'push_retention_days'`,
        );
        const fallback = await c.query(`select public.tower_ingest_context($1) as o`, [a.id]);
        expect(fallback.rows[0].o.push_retention_days).toBe(30); // D-67 default
        const gone = await c.query(`select public.tower_ingest_context(gen_random_uuid()) as o`);
        expect(gone.rows[0].o).toEqual({ outcome: "unknown_repository" });
      });
    });

    it("both functions are executable by service_role only", async () => {
      const privs = await withDb((c) =>
        c
          .query(
            `select p.proname as fn,
                  has_function_privilege('anon', p.oid, 'execute') as anon,
                  has_function_privilege('authenticated', p.oid, 'execute') as authed,
                  has_function_privilege('service_role', p.oid, 'execute') as svc,
                  p.prosecdef as definer
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('tower_ingest_context', 'tower_record_rejection')
            order by 1`,
          )
          .then((r) => r.rows),
      );
      expect(privs).toEqual([
        { fn: "tower_ingest_context", anon: false, authed: false, svc: true, definer: true },
        { fn: "tower_record_rejection", anon: false, authed: false, svc: true, definer: true },
      ]);
    });
  },
);
