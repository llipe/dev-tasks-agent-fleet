import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import {
  applyTowerPush,
  findTowerTokenByPublicId,
  insertTowerToken,
  rotateTowerTokenAtomically,
  towerTokenVerifyDeps,
} from "@/lib/tower/queries";
import { verifyTowerToken } from "@/lib/tower/token";

// Layer 1 — S-220 (#488): the tower queries over a fake `fetch` (no network).
//  - the token lookup is never retried, so S-223 answers 500 at once during a
//    database outage (verifier D-2);
//  - the token hash never appears in a thrown error or its `logDetail`, even
//    when Postgres echoes the failing row in `details` (qa gap 3);
//  - rotation is one RPC call to `public.tower_rotate_token` (S-220-AC-5);
//  - S-222 (#490): applying a push is one RPC call to `public.tower_apply_push`
//    with the repository id as an argument (S-222-AC-10), never retried, and
//    each outcome maps to one result.

const ID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";
const HASH = createHash("sha256").update("a secret", "utf8").digest();
const HEX = HASH.toString("hex");

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

function clientWith(fetchImpl: FetchFn) {
  const fetchSpy = vi.fn(fetchImpl);
  const client = createClient("http://tower.test", "service-key", {
    auth: { persistSession: false },
    global: { fetch: fetchSpy as unknown as typeof fetch },
  });
  return { client, fetchSpy };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** A Postgres error that echoes the failing row, hash included. */
const echoingError = {
  code: "23514",
  message: 'new row for relation "tower_tokens" violates check constraint',
  details: `Failing row contains (${ID}, abcdefghijkl, \\x${HEX}, 2026-12-01).`,
  hint: `hash \\x${HEX}`,
};

describe("token lookup fails fast (no retry, verifier D-2)", () => {
  it("a rejected fetch errors after one attempt, with no retry delay", async () => {
    const { client, fetchSpy } = clientWith(async () => {
      throw new TypeError("fetch failed");
    });
    const start = performance.now();
    await expect(findTowerTokenByPublicId(client, "abcdefghijkl")).rejects.toThrow();
    expect(performance.now() - start).toBeLessThan(250);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("a 503 is not retried either", async () => {
    const { client, fetchSpy } = clientWith(async () => json(503, { message: "unavailable" }));
    const start = performance.now();
    await expect(findTowerTokenByPublicId(client, "abcdefghijkl")).rejects.toThrow();
    expect(performance.now() - start).toBeLessThan(250);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("verifyTowerToken over the real deps throws a DatabaseError at once", async () => {
    const { client, fetchSpy } = clientWith(async () => {
      throw new TypeError("fetch failed");
    });
    const token = `twr_abcdefghijkl.${"A".repeat(43)}`;
    const start = performance.now();
    const err = await verifyTowerToken(`Bearer ${token}`, towerTokenVerifyDeps(client)).catch(
      (e: unknown) => e as Error & { code?: string },
    );
    expect(performance.now() - start).toBeLessThan(250);
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toBe("DATABASE_ERROR");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("reads the stored bytea hash back as 32 bytes", async () => {
    const { client } = clientWith(async () =>
      json(200, {
        id: "tok",
        repository_id: ID,
        secret_hash: `\\x${HEX}`,
        revoked_at: null,
        last_used_at: null,
      }),
    );
    const row = await findTowerTokenByPublicId(client, "abcdefghijkl");
    expect(row).not.toBeNull();
    expect(Buffer.from(row!.secretHash).equals(HASH)).toBe(true);
  });
});

describe("the token hash never appears in an error (qa gap 3)", () => {
  const leaks = (e: unknown) => {
    const err = e as Error & { logDetail?: string };
    return `${err.message}\n${String(err.logDetail)}\n${String(err.stack)}`.toLowerCase();
  };

  it("insertTowerToken drops the echoed row from message and logDetail", async () => {
    const { client } = clientWith(async () => json(400, echoingError));
    const err = await insertTowerToken(client, ID, "abcdefghijkl", HASH).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(leaks(err)).not.toContain(HEX);
    expect((err as { logDetail: string }).logDetail).toContain("pgCode=23514");
  });

  it("rotateTowerTokenAtomically drops it too", async () => {
    const { client } = clientWith(async () => json(400, echoingError));
    const err = await rotateTowerTokenAtomically(client, ID, "abcdefghijkl", HASH).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(leaks(err)).not.toContain(HEX);
  });

  it("a lookup error is rethrown by verifyTowerToken without it", async () => {
    const { client } = clientWith(async () => json(400, echoingError));
    const err = await verifyTowerToken(
      `Bearer twr_abcdefghijkl.${"A".repeat(43)}`,
      towerTokenVerifyDeps(client),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(leaks(err)).not.toContain(HEX);
  });
});

describe("rotateTowerTokenAtomically: one RPC (S-220-AC-5)", () => {
  it("calls public.tower_rotate_token once with the id, public id and hash", async () => {
    const { client, fetchSpy } = clientWith(async () =>
      json(200, { outcome: "ok", token_id: "tok" }),
    );
    await expect(rotateTowerTokenAtomically(client, ID, "abcdefghijkl", HASH)).resolves.toBe("ok");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toMatch(/\/rest\/v1\/rpc\/tower_rotate_token$/);
    expect(JSON.parse(String(init!.body))).toEqual({
      p_repository_id: ID,
      p_public_id: "abcdefghijkl",
      p_secret_hash: `\\x${HEX}`,
    });
  });

  it.each([
    ["not_found", "not_found"],
    ["conflict", "conflict"],
  ])("maps outcome %s", async (outcome, expected) => {
    const { client } = clientWith(async () => json(200, { outcome, token_id: null }));
    await expect(rotateTowerTokenAtomically(client, ID, "abcdefghijkl", HASH)).resolves.toBe(
      expected,
    );
  });

  it("an unknown outcome is an error, not a success", async () => {
    const { client } = clientWith(async () => json(200, { outcome: "maybe" }));
    await expect(rotateTowerTokenAtomically(client, ID, "abcdefghijkl", HASH)).rejects.toThrow();
  });
});

describe("applyTowerPush: one RPC, repository id as an argument (S-222-AC-10)", () => {
  const PUSH = {
    contract_version: 1 as const,
    push_id: "6f1c2a9e-4b7d-4c3e-9a51-000000000002",
    repository: "llipe/riel",
    kind: "snapshot" as const,
    branch: "main",
    is_default_branch: true,
    sent_at: "2026-11-26T14:03:11Z",
    prds: [],
    issues: [],
  };

  it("posts the id and the push to /rpc/tower_apply_push once and maps accepted", async () => {
    const { client, fetchSpy } = clientWith(async () =>
      json(200, { outcome: "accepted", placed_events: 2, ignored_events: 1 }),
    );
    await expect(applyTowerPush(client, ID, PUSH)).resolves.toEqual({
      outcome: "accepted",
      placedEvents: 2,
      ignoredEvents: 1,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toMatch(/\/rest\/v1\/rpc\/tower_apply_push$/);
    expect(JSON.parse(String(init!.body))).toEqual({ p_repository_id: ID, p_push: PUSH });
  });

  it.each([
    ["duplicate", { outcome: "duplicate" }],
    ["unknown_repository", { outcome: "unknown_repository" }],
  ])("maps outcome %s", async (outcome, expected) => {
    const { client } = clientWith(async () =>
      json(200, { outcome, placed_events: 0, ignored_events: 0 }),
    );
    await expect(applyTowerPush(client, ID, PUSH)).resolves.toEqual(expected);
  });

  it.each([
    [{ outcome: "maybe" }],
    [{ outcome: "accepted" }],
    [{ outcome: "accepted", placed_events: "1", ignored_events: 0 }],
    [null],
  ])("an unexpected body %j is an error, not a success", async (body) => {
    const { client } = clientWith(async () => json(200, body));
    await expect(applyTowerPush(client, ID, PUSH)).rejects.toThrow();
  });

  it("a database error is thrown after one attempt, without the echoed row", async () => {
    const { client, fetchSpy } = clientWith(async () => json(503, echoingError));
    const err = await applyTowerPush(client, ID, PUSH).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String((err as { logDetail?: string }).logDetail)).not.toContain(HEX);
  });
});
