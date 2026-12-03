import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { withDb } from "./seed";

/**
 * S-226 (#494) — Control Tower E2E fixtures. Every repository a spec registers
 * is named `e2e/…`, so the reset removes exactly those (tokens, markers, pushes
 * and reported data cascade). Nothing else in the tower tables is touched.
 */

export const TOWER_E2E_OWNER = "e2e";

export async function resetTowerRepositories(): Promise<void> {
  await withDb((c) => c.query(`delete from tower_repositories where full_name like 'e2e/%'`));
}

export async function towerRepositoryNames(): Promise<string[]> {
  return withDb((c) =>
    c
      .query<{
        full_name: string;
      }>(`select full_name from tower_repositories where full_name like 'e2e/%' order by full_name`)
      .then((r) => r.rows.map((x) => x.full_name)),
  );
}

const SNAPSHOT = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../fixtures/tower/valid-snapshot-empty.json", import.meta.url)),
    "utf8",
  ),
) as Record<string, unknown>;

/** A valid, empty snapshot for `repository`, with a fresh push id and the current time. */
export function towerSnapshot(repository: string): Record<string, unknown> {
  return {
    ...SNAPSHOT,
    repository,
    push_id: randomUUID(),
    sent_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

// ---------------------------------------------------------------------------
// S-230 (#498) — seeding the hierarchy through the real ingest endpoint
// ---------------------------------------------------------------------------

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/**
 * Register `fullName` and give it a disposable tower token, stored as the
 * panel stores one (the pattern of `tower-ingest-smoke.spec.ts`): `twr_` + 12
 * lowercase base32 characters + `.` + 32 random bytes in base64url; only the
 * SHA-256 of the secret is kept. Returns the repository id and the token.
 */
export async function seedTowerToken(fullName: string): Promise<{ id: string; token: string }> {
  const publicId = Array.from(randomBytes(12), (b) => BASE32[b & 31]).join("");
  const secret = randomBytes(32).toString("base64url");
  const secretHash = createHash("sha256").update(secret, "utf8").digest();
  const id = await withDb(async (c) => {
    const repo = await c.query<{ id: string }>(
      `insert into tower_repositories (full_name) values ($1) returning id`,
      [fullName],
    );
    await c.query(
      `insert into tower_tokens (repository_id, public_id, secret_hash) values ($1, $2, $3)`,
      [repo.rows[0]!.id, publicId, secretHash],
    );
    return repo.rows[0]!.id;
  });
  return { id, token: `twr_${publicId}.${secret}` };
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const TIME_KEYS = new Set(["observed_at", "since"]);

/** Every `observed_at` and `blocked_on_owner.since` in `v`, as epoch milliseconds. */
function times(v: Json, out: number[] = []): number[] {
  if (Array.isArray(v)) v.forEach((x) => times(x, out));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (TIME_KEYS.has(k) && typeof x === "string") out.push(Date.parse(x));
      else times(x, out);
    }
  }
  return out;
}

function shift(v: Json, byMs: number): Json {
  if (Array.isArray(v)) return v.map((x) => shift(x, byMs));
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [
        k,
        TIME_KEYS.has(k) && typeof x === "string"
          ? new Date(Date.parse(x) + byMs).toISOString().replace(/\.\d{3}Z$/, "Z")
          : shift(x, byMs),
      ]),
    );
  }
  return v;
}

/**
 * The re-timing builder (test plan v1.1 §1, verifier A-58): a fixture
 * addressed to `repository`, with a fresh `push_id`, `sent_at` = now, and every
 * observed time shifted so the newest is `newestAgoMs` before now. A fixture
 * sent with its literal `sent_at` (2026-11-26) is refused with 422 once it is
 * older than the 30-day replay window (D-61), so E2E never sends one as is.
 */
export function retimedPush(
  fixtureName: string,
  repository: string,
  newestAgoMs: number = 10 * 60_000,
): Record<string, unknown> {
  const raw = JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../fixtures/tower/${fixtureName}`, import.meta.url)),
      "utf8",
    ),
  ) as Json;
  const now = Date.now();
  const newest = Math.max(...times(raw));
  const shifted = shift(raw, now - newestAgoMs - newest) as Record<string, unknown>;
  return {
    ...shifted,
    repository,
    push_id: randomUUID(),
    sent_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

// ---------------------------------------------------------------------------
// S-233 (#501) — the one SQL set-up the staleness cases need
// ---------------------------------------------------------------------------

/**
 * Move `fullName`'s last accepted push `agoMs` into the past, by the
 * database's clock. The test plan allows this one write (verifier A-58): the
 * received time is the database's own clock and no push can make it older, so
 * waiting out a 24-hour threshold is the only other way. Nothing else changes:
 * staleness is computed on read from `last_accepted_at` (D-35).
 */
export async function towerBackdateLastAccepted(fullName: string, agoMs: number): Promise<void> {
  await withDb(async (c) => {
    const r = await c.query(
      `update tower_repositories
          set last_accepted_at = now() - make_interval(secs => $2::double precision / 1000)
        where full_name = $1 and last_accepted_at is not null`,
      [fullName, agoMs],
    );
    if (r.rowCount !== 1) throw new Error(`no accepted push to backdate for ${fullName}`);
  });
}

// ---------------------------------------------------------------------------
// S-231 (#499) — event pushes for the times and counts cases
// ---------------------------------------------------------------------------

const EVENT = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../fixtures/tower/valid-event-step-result.json", import.meta.url)),
    "utf8",
  ),
) as Record<string, unknown>;

/** A UTC instant `agoMs` before now, in the contract's second-precision form. */
export function towerTimeAgo(agoMs: number): string {
  return new Date(Date.now() - agoMs).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * An `event` push for `repository` carrying `event`, with a fresh `push_id`
 * and `sent_at` = now (verifier A-58: never a fixture's literal date). The
 * envelope is `valid-event-step-result.json`'s; only the event is replaced.
 */
export function towerEventPush(
  repository: string,
  event: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...EVENT,
    repository,
    push_id: randomUUID(),
    sent_at: towerTimeAgo(0),
    event,
  };
}
