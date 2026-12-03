import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { localRestConfig, probeLocalDb, withDb } from "./db";
import { resolveRegisterTowerRepository } from "@/lib/domain/tower-repository-save";
import { towerLifecycleStore } from "@/lib/tower/queries";
import { generateTowerToken } from "@/lib/tower/token";

// Layer 2.5 — S-234 (#502), task 6.16: the Wave B rollout order, edge case
// EC-62 of the Wave B test plan ("deploy before the publication migration").
//
// The panel with the stream route can be deployed before
// `20261203130000_tower_realtime.sql` is applied live. This suite reproduces
// that state on the local stack: it takes `tower_change_markers` out of the
// `supabase_realtime` publication, opens the real stream route, pushes, and
// records what the route does. Either outcome keeps `/tower` correct:
//
//   - `refused`: the route answers 503 `STREAM_UNAVAILABLE`; the page shows
//     "Live updates paused" and polls every 30 s (E2E SC-21 covers the page).
//   - `open-silent`: Realtime accepts the join, so the route answers 200, but
//     no `changed` frame ever comes; the page reads the list again every 10
//     minutes (the S-233 re-read) and on reload.
//
// Observed on the CI stack (S-234 PR #556, first run): `open-silent`. The
// join reply is `ok` and realtime-js reports SUBSCRIBED; the server's later
// "unable to subscribe" system message is not a channel error. The case pins
// that outcome, so a Realtime upgrade that changes it fails here and the
// runbook (docs/runbooks/control-tower.md §8, §10) is corrected with it.
//
// What must never happen: a `changed` frame without the publication, or a
// route that hangs past its 10 s subscribe timeout.
//
// The publication is restored in `afterAll` even when a case fails, and the
// last case proves a new stream delivers again, so the suites after this one
// find Realtime as they expect it. EC-63 (the migration before the deploy) has
// no panel-side behaviour to test: Wave A code never reads the publication or
// calls `tower_set_hidden`; it is recorded in the runbook.
//
// Every repository this file creates is named `s234r…/…`.

const probe = await probeLocalDb();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let client: SupabaseClient;

async function cleanup(): Promise<void> {
  await withDb((c) => c.query(`delete from tower_repositories where full_name like 's234r%'`));
}

async function published(): Promise<boolean> {
  return withDb((c) =>
    c
      .query(
        `select 1 from pg_publication_tables
          where pubname = 'supabase_realtime' and schemaname = 'public'
            and tablename = 'tower_change_markers'`,
      )
      .then((r) => r.rowCount === 1),
  );
}

async function setPublished(on: boolean): Promise<void> {
  if ((await published()) === on) return;
  await withDb((c) =>
    c.query(
      on
        ? `alter publication supabase_realtime add table public.tower_change_markers`
        : `alter publication supabase_realtime drop table public.tower_change_markers`,
    ),
  );
}

async function register(name: string): Promise<{ id: string; name: string }> {
  const r = await resolveRegisterTowerRepository(name, {
    store: towerLifecycleStore(client),
    generate: generateTowerToken,
  });
  if (!r.ok) throw new Error(`register ${name}: ${r.code}`);
  return { id: r.repositoryId, name };
}

async function bump(id: string): Promise<void> {
  await withDb((c) =>
    c.query(`update tower_change_markers set seq = seq + 1 where repository_id = $1`, [id]),
  );
}

/** Open the real stream route; collect the repositories of its `changed` frames. */
async function openStream(): Promise<{
  status: number;
  elapsedMs: number;
  changed: string[];
  close: () => Promise<void>;
}> {
  const { GET } = await import("@/app/api/tower/stream/route");
  const controller = new AbortController();
  const t0 = Date.now();
  const res = await GET(
    new Request("http://local/api/tower/stream", {
      signal: controller.signal,
    }) as unknown as NextRequest,
  );
  const elapsedMs = Date.now() - t0;
  const changed: string[] = [];
  if (res.status !== 200) {
    await res.text();
    return { status: res.status, elapsedMs, changed, close: async () => {} };
  }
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
          const m = /^event: changed\ndata: (.*)$/.exec(buffer.slice(0, i));
          if (m) changed.push((JSON.parse(m[1]!) as { repository: string }).repository);
          buffer = buffer.slice(i + 2);
        }
      }
    } catch {
      // Aborted.
    }
  })();
  return {
    status: 200,
    elapsedMs,
    changed,
    close: async () => {
      controller.abort();
      await pump;
    },
  };
}

describe.skipIf(!probe.available)(
  "panel Layer 2.5 — S-234 rollout order: the stream before the publication migration (EC-62)",
  { timeout: 120_000 },
  () => {
    beforeAll(async () => {
      console.log(`[integration] ${probe.reason}`);
      const { url, serviceKey } = localRestConfig();
      process.env.SUPABASE_URL ||= url;
      process.env.SUPABASE_SERVICE_ROLE_KEY ||= serviceKey;
      client = createClient(url, serviceKey, { auth: { persistSession: false } });
      await cleanup();
      expect(await published()).toBe(true);
    });
    afterAll(async () => {
      await setPublished(true);
      await cleanup();
      await client.removeAllChannels();
    });

    it("EC-62: without the publication the route opens (200) and stays silent; never a changed frame", async () => {
      const repo = await register(`s234r/${randomUUID().slice(0, 8)}`);
      await setPublished(false);
      expect(await published()).toBe(false);

      const stream = await openStream();
      try {
        // The route answers within its 10 s subscribe timeout either way.
        expect(stream.elapsedMs).toBeLessThan(15_000);
        // Pinned to the observed outcome (see the header): open, then silent.
        expect(stream.status).toBe(200);
        // Ten marker moves over five seconds: none may reach the stream.
        for (let i = 0; i < 10; i += 1) {
          await bump(repo.id);
          await sleep(500);
        }
        expect(stream.changed).toEqual([]);
        console.log(`[EC-62] stream without the publication: open-silent (HTTP ${stream.status})`);
      } finally {
        await stream.close();
        await setPublished(true);
      }
    });

    it("EC-62 recovery: with the publication restored, a new stream delivers again", async () => {
      expect(await published()).toBe(true);
      const repo = await register(`s234r/${randomUUID().slice(0, 8)}`);
      const stream = await openStream();
      try {
        expect(stream.status).toBe(200);
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline && !stream.changed.includes(repo.name)) {
          await bump(repo.id);
          await sleep(500);
        }
        expect(stream.changed).toContain(repo.name);
      } finally {
        await stream.close();
      }
    });
  },
);

if (!probe.available) {
  describe("panel Layer 2.5 — S-234 rollout order (skipped)", () => {
    it.skip(`skipped: ${probe.reason}`, () => {});
  });
}
