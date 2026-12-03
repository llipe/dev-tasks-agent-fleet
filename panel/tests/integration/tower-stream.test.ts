import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { localRestConfig, probeLocalDb, withDb } from "./db";
import { resolveRegisterTowerRepository } from "@/lib/domain/tower-repository-save";
import { resolveSetTowerHidden } from "@/lib/domain/tower-hide";
import { towerHideStore, towerLifecycleStore } from "@/lib/tower/queries";
import { generateTowerToken } from "@/lib/tower/token";

// Layer 2.5 — S-232 (#500): the Realtime publication and the stream route
// `GET /api/tower/stream` over the real local stack (Postgres, PostgREST and
// Realtime). The route handler is called directly with the service-role env,
// as the ingest route is in the other tower suites; the session gate in front
// of it is `proxy.ts` (unit: proxy-gate SN-14/SN-15; E2E: SC-17).
//
// Realtime can report SUBSCRIBED before the replication slot is streaming on
// a cold stack, so each open stream is first proven to deliver: a throwaway
// repository's marker is bumped until its frame arrives (the stream-e2e
// pattern). If it never arrives the suite fails with that reason; it never
// passes vacuously.
//
// Test plan: workstream/test-plan-control-tower-wave-b.md v1.2 §3.4 (STR-I)
// TC-232-01, -03, -10, -11, -23; §3.2 TC-230-42 (the "one changed frame
// follows" half); §5 SN-17. Decisions D-24, D-81, D-85.
//
// Every repository this file creates is named `s232…/…` and is removed before
// and after the suite.

const probe = await probeLocalDb();
const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/tower/", import.meta.url));
type Json = Record<string, unknown>;
const readJson = (name: string) =>
  JSON.parse(readFileSync(`${FIXTURE_DIR}${name}`, "utf8")) as Json;

const NAME_RE = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;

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

async function markerSeq(repoId: string): Promise<number> {
  return withDb(async (c) => {
    const r = await c.query<{ seq: string }>(
      `select seq from tower_change_markers where repository_id = $1`,
      [repoId],
    );
    return r.rows.length === 0 ? 0 : Number(r.rows[0]!.seq);
  });
}

async function cleanup(): Promise<void> {
  await withDb((c) => c.query(`delete from tower_repositories where full_name like 's232%'`));
}

type Frame = { raw: string } & (
  | { kind: "heartbeat" }
  | { kind: "changed"; data: { repository: string; seq: number } }
  | { kind: "other" }
);

function parseFrame(raw: string): Frame {
  if (raw.startsWith(":")) return { raw, kind: "heartbeat" };
  const m = /^event: changed\ndata: (.*)$/.exec(raw);
  if (m) return { raw, kind: "changed", data: JSON.parse(m[1]!) as never };
  return { raw, kind: "other" };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Open the real stream route and collect its frames until `close()`. */
async function openStream() {
  const { GET } = await import("@/app/api/tower/stream/route");
  const controller = new AbortController();
  const res = await GET(
    new Request("http://local/api/tower/stream", {
      signal: controller.signal,
    }) as unknown as NextRequest,
  );
  if (res.status !== 200) {
    throw new Error(
      `the stream answered ${res.status} (${await res.text()}): Realtime is not available`,
    );
  }
  expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
  const frames: Frame[] = [];
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const pump = (async () => {
    try {
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        buffer += decoder.decode(r.value, { stream: true });
        let i: number;
        while ((i = buffer.indexOf("\n\n")) >= 0) {
          frames.push(parseFrame(buffer.slice(0, i)));
          buffer = buffer.slice(i + 2);
        }
      }
    } catch {
      // Aborted.
    }
  })();
  const changedFor = (name: string) =>
    frames.flatMap((f) => (f.kind === "changed" && f.data.repository === name ? [f.data] : []));
  return {
    frames,
    changedFor,
    /** Wait for any frame for `name`, or, given `seq`, for that exact frame. */
    async waitFor(name: string, ms: number, seq?: number): Promise<boolean> {
      const seen = () => changedFor(name).some((d) => seq === undefined || d.seq === seq);
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        if (seen()) return true;
        await sleep(100);
      }
      return seen();
    },
    async close() {
      controller.abort();
      await pump;
    },
  };
}

/** Prove the stream delivers: bump a throwaway marker until its frame arrives. */
async function warmUp(
  stream: Awaited<ReturnType<typeof openStream>>,
  probeId: string,
  name: string,
) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    await withDb((c) =>
      c.query(`update tower_change_markers set seq = seq + 1 where repository_id = $1`, [probeId]),
    );
    if (await stream.waitFor(name, 500)) return;
  }
  throw new Error("Realtime never delivered a tower_change_markers change within 20 s");
}

describe.skipIf(!probe.available)(
  "panel Layer 2.5 — S-232 the change-marker publication and the stream",
  { timeout: 120_000 },
  () => {
    beforeAll(async () => {
      console.log(`[integration] ${probe.reason}`);
      const { url, serviceKey } = localRestConfig();
      process.env.SUPABASE_URL ||= url;
      process.env.SUPABASE_SERVICE_ROLE_KEY ||= serviceKey;
      client = createClient(url, serviceKey, { auth: { persistSession: false } });
      await cleanup();
      // Self-heal: an interrupted run of tower-rollout-order.test.ts (EC-62)
      // can leave the marker table out of the publication.
      const isPublished = () =>
        withDb((c) =>
          c
            .query(
              `select 1 from pg_publication_tables
                where pubname = 'supabase_realtime' and schemaname = 'public'
                  and tablename = 'tower_change_markers'`,
            )
            .then((r) => r.rowCount === 1),
        );
      if (!(await isPublished())) {
        await withDb((c) =>
          c.query(`alter publication supabase_realtime add table public.tower_change_markers`),
        );
        console.log("[EC-62] publication was left dropped by an interrupted run; restored");
      }
      expect(await isPublished()).toBe(true);
    });
    afterAll(async () => {
      await cleanup();
      await client.removeAllChannels();
    });

    it("TC-232-01: the only tower table in supabase_realtime is tower_change_markers", async () => {
      const rows = await withDb((c) =>
        c
          .query<{ schemaname: string; tablename: string }>(
            `select schemaname, tablename from pg_publication_tables
              where pubname = 'supabase_realtime' and tablename like 'tower\\_%'`,
          )
          .then((r) => r.rows),
      );
      expect(rows).toEqual([{ schemaname: "public", tablename: "tower_change_markers" }]);
    });

    it("TC-232-03: the tables published before are still published", async () => {
      const names = await withDb((c) =>
        c
          .query<{
            tablename: string;
          }>(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)
          .then((r) => r.rows.map((x) => x.tablename)),
      );
      expect(names).toEqual(expect.arrayContaining(["run_events", "runs", "tower_change_markers"]));
    });

    describe("the stream relay on real Realtime", () => {
      let stream: Awaited<ReturnType<typeof openStream>>;
      let live: { id: string; token: string; name: string };
      let other: { id: string; token: string; name: string };

      beforeAll(async () => {
        const probeRepo = await register("s232/probe");
        live = await register("s232/live");
        other = await register("s232/other");
        stream = await openStream();
        await warmUp(stream, probeRepo.id, probeRepo.name);
      });
      afterAll(async () => {
        await stream?.close();
      });

      it("TC-232-10: an accepted push emits changed for that repository with the marker's seq within 5 s", async () => {
        const before = await markerSeq(live.id);
        expect(await post(pushOf("valid-snapshot-hierarchy", live.name), live.token)).toBe(202);
        const seq = await markerSeq(live.id);
        expect(seq).toBe(before + 1);
        // Realtime may deliver a change made just before the subscription (the
        // registration's seq 0 INSERT), so the wait is for this push's seq.
        expect(await stream.waitFor(live.name, 5_000, seq)).toBe(true);
      });

      it("TC-232-11 (D-81): a duplicate, a cross-repository push and an invalid push emit nothing and leave the marker", async () => {
        const body = pushOf("valid-snapshot-hierarchy", live.name);
        expect(await post(body, live.token)).toBe(202);
        const n = await markerSeq(live.id);
        expect(await stream.waitFor(live.name, 5_000, n)).toBe(true);
        const frames = stream.changedFor(live.name).length;
        const others = stream.changedFor(other.name).length;

        expect(await post(body, live.token)).toBe(200);
        expect(await post(pushOf("valid-snapshot-empty", other.name), live.token)).toBe(403);
        expect(await post(pushOf("invalid-result", live.name), live.token)).toBe(422);

        await sleep(5_000);
        expect(stream.changedFor(live.name)).toHaveLength(frames);
        expect(stream.changedFor(other.name)).toHaveLength(others);
        expect(await markerSeq(live.id)).toBe(n);
      });

      it("TC-230-42: hide and unhide each move the marker by one and one changed frame follows each", async () => {
        const n = await markerSeq(live.id);
        const before = stream.changedFor(live.name).length;
        const hide = (hidden: boolean) =>
          resolveSetTowerHidden(live.id, { kind: "issue", number: 912 }, hidden, {
            store: towerHideStore(client),
          });
        expect(await hide(true)).toEqual({ ok: true });
        expect(await markerSeq(live.id)).toBe(n + 1);
        expect(await stream.waitFor(live.name, 5_000, n + 1)).toBe(true);
        expect(await hide(false)).toEqual({ ok: true });
        expect(await markerSeq(live.id)).toBe(n + 2);
        expect(await stream.waitFor(live.name, 5_000, n + 2)).toBe(true);
        // One frame each, nothing else for this repository.
        expect(stream.changedFor(live.name).slice(before)).toEqual([
          { repository: live.name, seq: n + 1 },
          { repository: live.name, seq: n + 2 },
        ]);
      });

      it("TC-232-23: every frame is a heartbeat or changed with exactly { repository, seq }", () => {
        expect(stream.frames.length).toBeGreaterThan(0);
        for (const f of stream.frames) {
          expect(f.kind, f.raw).not.toBe("other");
          if (f.kind !== "changed") continue;
          expect(Object.keys(f.data).sort()).toEqual(["repository", "seq"]);
          expect(f.data.repository).toMatch(NAME_RE);
          expect(Number.isSafeInteger(f.data.seq)).toBe(true);
        }
      });
    });

    it("SN-17: an anon-key Realtime client receives no marker change; the service role does (control)", async () => {
      const { url, serviceKey } = localRestConfig();
      const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.ANON_KEY ?? "";
      expect(anonKey, "SUPABASE_ANON_KEY for the anon client").not.toBe("");
      const repo = await register("s232/anon");
      const anon = createClient(url, anonKey, { auth: { persistSession: false } });
      const service = createClient(url, serviceKey, { auth: { persistSession: false } });
      const got = { anon: 0, service: 0 };
      const subscribed = (c: SupabaseClient, who: keyof typeof got) =>
        new Promise<string>((resolve) => {
          c.channel(`sn17-${who}-${randomUUID()}`)
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "tower_change_markers" },
              () => {
                got[who] += 1;
              },
            )
            .subscribe((status: string) => {
              if (status !== "SUBSCRIBED" && status !== "CHANNEL_ERROR" && status !== "TIMED_OUT")
                return;
              resolve(status);
            });
        });
      try {
        expect(await subscribed(service, "service")).toBe("SUBSCRIBED");
        // The anon channel must really be listening, or zero frames proves nothing.
        expect(await subscribed(anon, "anon")).toBe("SUBSCRIBED");
        const deadline = Date.now() + 20_000;
        while (got.service === 0 && Date.now() < deadline) {
          expect(await post(pushOf("valid-snapshot-empty", repo.name), repo.token)).toBe(202);
          await sleep(1_000);
        }
        expect(got.service, "the service-role control received the change").toBeGreaterThan(0);
        await sleep(10_000);
        expect(got.anon).toBe(0);
      } finally {
        await anon.removeAllChannels();
        await service.removeAllChannels();
      }
    });
  },
);

if (!probe.available) {
  describe("panel Layer 2.5 — S-232 the stream (skipped)", () => {
    it.skip(`SKIPPED: ${probe.reason}`, () => {});
  });
}
