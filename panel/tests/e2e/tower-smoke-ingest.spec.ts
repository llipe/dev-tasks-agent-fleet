import { createHash, randomBytes } from "node:crypto";

import { expect, test } from "@playwright/test";

import {
  checkTowerIngestRejected,
  checkTowerReadRejected,
} from "../../scripts/panel-auth-check.mjs";
import { withDb } from "./fixtures/seed";
import { resetTowerRepositories, towerSnapshot } from "./fixtures/tower-seed";

/**
 * S-227 (#495) — the ingest endpoint and the release-gate probes against the
 * REAL server: the production build (`next build && next start`) this job
 * already starts, over HTTP, with the local Supabase stack behind it.
 *
 * | Case      | What                                                             | Origin                  |
 * | --------- | ---------------------------------------------------------------- | ----------------------- |
 * | TC-227-14 | a fixture snapshot with a test token: 202, then 200 duplicate    | S-223 sub-task 5.15     |
 * | TC-227-01 | probes 7 and 8 of `verify-panel-auth.sh`, judged by the parser   | S-227-AC-1 (CI's server) |
 *
 * The full gate script also needs Fly secrets, a hosted Supabase Auth with
 * signups off and a webhook probe token, none of which exist here, so this
 * spec sends the script's two tower requests itself and hands the observed
 * `{ status, body }` to the same pure verdict functions the script uses.
 *
 * Named to run AFTER `tower-repositories.spec.ts` (Playwright runs files in
 * name order with one worker). Run first, under the name
 * `tower-ingest-smoke.spec.ts`, it was followed twice in CI by S-226 SC-01
 * failing its positive control (the register action's response body could
 * not be read), which passes on the base branch. The cause is not
 * established; see PR #536.
 *
 * The repository and its token are seeded in the database (the register flow
 * is SC-01's job). The token is built here with the format of
 * `lib/tower/token.ts`, which cannot be imported outside the server
 * (`server-only`): `twr_` + 12 lowercase base32 characters + `.` + 32 random
 * bytes in base64url; the database keeps the SHA-256 of the secret only.
 */

const NAME = "e2e/ingest-smoke";
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** Register `NAME` and give it a disposable test token, stored as the panel stores one. */
async function seedToken(): Promise<string> {
  const publicId = Array.from(randomBytes(12), (b) => BASE32[b & 31]).join("");
  const secret = randomBytes(32).toString("base64url");
  const secretHash = createHash("sha256").update(secret, "utf8").digest();
  await withDb(async (c) => {
    const repo = await c.query<{ id: string }>(
      `insert into tower_repositories (full_name) values ($1) returning id`,
      [NAME],
    );
    await c.query(
      `insert into tower_tokens (repository_id, public_id, secret_hash) values ($1, $2, $3)`,
      [repo.rows[0]!.id, publicId, secretHash],
    );
  });
  return `twr_${publicId}.${secret}`;
}

// No session anywhere in this file: the ingest route ignores cookies, and the
// probes must be made without one.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("tower ingest on the real server (S-227)", () => {
  test.beforeEach(async () => {
    await resetTowerRepositories();
  });
  test.afterAll(async () => {
    await resetTowerRepositories();
  });

  test("TC-227-14: a fixture snapshot is 202, and the same push again is 200 duplicate", async ({
    request,
  }) => {
    const token = await seedToken();
    const push = towerSnapshot(NAME);
    const send = () =>
      request.post("/api/tower/ingest", {
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        data: push,
      });

    const first = await send();
    expect(first.status()).toBe(202);
    expect(await first.json()).toEqual({ status: "accepted", placed_events: 0, ignored_events: 0 });

    const second = await send();
    expect(second.status()).toBe(200);
    expect(await second.json()).toEqual({ status: "duplicate" });

    const outcomes = await withDb((c) =>
      c
        .query<{ outcome: string; n: number }>(
          `select p.outcome, count(*)::int as n
             from tower_pushes p join tower_repositories r on r.id = p.repository_id
            where r.full_name = $1 group by p.outcome order by p.outcome`,
          [NAME],
        )
        .then((r) => r.rows),
    );
    expect(outcomes).toEqual([
      { outcome: "accepted", n: 1 },
      { outcome: "duplicate", n: 1 },
    ]);
  });

  test("TC-227-01: the gate's two tower probes pass on the real server", async ({ request }) => {
    // Probe 7: POST with no Authorization header, as the script sends it.
    const ingest = await request.post("/api/tower/ingest", {
      headers: { "Content-Type": "application/json" },
      data: {},
      maxRedirects: 0,
    });
    const ingestProbe = { status: ingest.status(), body: await ingest.text() };
    expect(ingestProbe.status).toBe(401);
    expect(JSON.parse(ingestProbe.body)).toEqual({ status: "unauthorized" });
    expect(checkTowerIngestRejected(ingestProbe)).toEqual({ ok: true, reason: null });

    // Probe 8: GET with no session cookie, no redirect following.
    const read = await request.get("/api/tower/repositories", { maxRedirects: 0 });
    const readProbe = { status: read.status(), body: await read.text() };
    expect(readProbe.status).toBe(401);
    expect(checkTowerReadRejected(readProbe)).toEqual({ ok: true, reason: null });
  });
});
