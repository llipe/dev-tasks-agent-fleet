import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import {
  applyTowerPush,
  getTowerListRows,
  getTowerReadContext,
  getTowerRepositoryRows,
  TOWER_READ_ID_CHUNK,
  towerReadSource,
  findTowerTokenByPublicId,
  insertTowerToken,
  rotateTowerTokenAtomically,
  setTowerHidden,
  towerHideStore,
  towerTokenVerifyDeps,
} from "@/lib/tower/queries";
import { verifyTowerToken } from "@/lib/tower/token";
import { handleTowerRepositoryList } from "@/lib/tower/read-handlers";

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

describe("setTowerHidden: one RPC, the repository id and the target's keys (S-230, D-85)", () => {
  it.each([
    [
      { kind: "prd", slug: "ops" } as const,
      { p_kind: "prd", p_prd_slug: "ops", p_wave_key: null, p_issue_number: null },
    ],
    [
      { kind: "wave", prd_slug: "ops", key: "Wave A" } as const,
      { p_kind: "wave", p_prd_slug: "ops", p_wave_key: "Wave A", p_issue_number: null },
    ],
    [
      { kind: "issue", number: 912 } as const,
      { p_kind: "issue", p_prd_slug: null, p_wave_key: null, p_issue_number: 912 },
    ],
  ])("calls public.tower_set_hidden once for %j", async (target, args) => {
    const { client, fetchSpy } = clientWith(async () => json(200, { outcome: "ok" }));
    await expect(setTowerHidden(client, ID, target, true)).resolves.toBe("ok");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toMatch(/\/rest\/v1\/rpc\/tower_set_hidden$/);
    expect(JSON.parse(String(init!.body))).toEqual({
      p_repository_id: ID,
      ...args,
      p_hidden: true,
    });
  });

  it("maps not_found, and the store passes hidden=false through", async () => {
    const { client, fetchSpy } = clientWith(async () => json(200, { outcome: "not_found" }));
    await expect(
      towerHideStore(client).setHidden(ID, { kind: "issue", number: 77 }, false),
    ).resolves.toBe("not_found");
    expect(JSON.parse(String(fetchSpy.mock.calls[0]![1]!.body)).p_hidden).toBe(false);
  });

  it.each([["invalid_target"], ["maybe"]])("outcome %s is an error, not a success", async (o) => {
    const { client } = clientWith(async () => json(200, { outcome: o }));
    await expect(setTowerHidden(client, ID, { kind: "prd", slug: "x" }, true)).rejects.toThrow();
  });

  it("a database error is thrown with the code and message only", async () => {
    const { client } = clientWith(async () => json(500, echoingError));
    const err = await setTowerHidden(client, ID, { kind: "prd", slug: "x" }, true).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(JSON.stringify(err)).not.toContain(HEX);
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

// ---------------------------------------------------------------------------
// S-225 (#493): the read queries over a fake PostgREST (spec §11). Every table
// read is paged in 1,000-row pages with a stable order; waves are read by
// chunks of PRD ids; token totals and models are never selected; the config
// and counters come from one `tower_read_context` call with the request's
// clock (TC-225-23, TC-225-21 at Layer 1, CT-R-06).
// ---------------------------------------------------------------------------

describe("S-225 read queries", () => {
  const REPO_ID = "22500000-0000-4000-8000-0000000000aa";
  const repoRow = {
    id: REPO_ID,
    full_name: "acme/console",
    stale_threshold_hours: null,
    last_accepted_at: null,
    last_received_at: null,
    last_push_outcome: null,
  };
  const prdId = (i: number) => `22500000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  const context = {
    stale_threshold_hours: 24,
    default_window_days: 14,
    repositories: [
      {
        repository_id: REPO_ID,
        held_events: 1,
        pushes_accepted_last_day: 2,
        pushes_rejected_last_day: 3,
        rejected_since: null,
      },
    ],
  };

  function fakeRest(opts: { issues: number; prds: number; repo?: boolean; ctx?: unknown }) {
    const issues = Array.from({ length: opts.issues }, (_, i) => ({
      id: `i${i + 1}`,
      number: i + 1,
    }));
    const prds = Array.from({ length: opts.prds }, (_, i) => ({ id: prdId(i + 1), slug: `p${i}` }));
    const requests: URL[] = [];
    const bodies: unknown[] = [];
    const page = <T>(rows: T[], u: URL) => {
      const offset = Number(u.searchParams.get("offset") ?? "0");
      const limit = Math.min(Number(u.searchParams.get("limit") ?? "1000"), 1000);
      return rows.slice(offset, offset + limit);
    };
    const { client, fetchSpy } = clientWith(async (url, init) => {
      const u = new URL(url);
      requests.push(u);
      const table = u.pathname.replace("/rest/v1/", "");
      if (table === "rpc/tower_read_context") {
        bodies.push(JSON.parse(String(init?.body)));
        return json(200, opts.ctx ?? context);
      }
      if (table === "tower_repositories") {
        if (u.searchParams.has("full_name")) return json(200, opts.repo === false ? [] : [repoRow]);
        return json(200, page([repoRow], u));
      }
      if (table === "tower_prds") return json(200, page(prds, u));
      if (table === "tower_waves") {
        const filter = u.searchParams.get("prd_id");
        const ids = filter ? filter.slice("in.(".length, -1).split(",") : prds.map((p) => p.id);
        return json(
          200,
          page(
            ids.map((id) => ({ id: `w-${id}`, prd_id: id })),
            u,
          ),
        );
      }
      if (table === "tower_issues") return json(200, page(issues, u));
      return json(404, { message: "unknown" });
    });
    return { client, fetchSpy, requests, bodies };
  }

  const NOW = new Date("2026-11-30T12:00:00.000Z");

  it("a tree read of 2,500 issues and 250 PRDs pages in 1,000-row ranges and returns every row once", async () => {
    const { client, requests, bodies } = fakeRest({ issues: 2500, prds: 250 });
    const rows = (await getTowerRepositoryRows(client, "acme/console", NOW))!;
    expect(rows.issues).toHaveLength(2500);
    expect(new Set(rows.issues.map((i) => i.number)).size).toBe(2500);
    expect(rows.prds).toHaveLength(250);
    expect(rows.waves).toHaveLength(250);
    expect(rows.counters).toEqual(context.repositories);
    expect(rows.config).toEqual({ stale_threshold_hours: 24, default_window_days: 14 });

    const issueReqs = requests.filter((u) => u.pathname.endsWith("/tower_issues"));
    expect(
      issueReqs.map((u) => [u.searchParams.get("offset"), u.searchParams.get("limit")]),
    ).toEqual([
      ["0", "1000"],
      ["1000", "1000"],
      ["2000", "1000"],
    ]);
    for (const u of issueReqs) {
      expect(u.searchParams.get("order")).toBe("number.asc");
      expect(u.searchParams.get("repository_id")).toBe(`eq.${REPO_ID}`);
      const select = u.searchParams.get("select")!;
      expect(select).not.toContain("tokens_total");
      expect(select).not.toContain("models");
    }
    const waveReqs = requests.filter((u) => u.pathname.endsWith("/tower_waves"));
    expect(waveReqs).toHaveLength(Math.ceil(250 / TOWER_READ_ID_CHUNK));
    for (const u of waveReqs) {
      expect(u.searchParams.get("order")).toBe("id.asc");
      expect(u.searchParams.get("prd_id")!.split(",").length).toBeLessThanOrEqual(
        TOWER_READ_ID_CHUNK,
      );
      expect(u.searchParams.get("select")).not.toContain("tokens_total");
    }
    expect(bodies).toEqual([{ p_repository_id: REPO_ID, p_now: NOW.toISOString() }]);
  });

  it("an unregistered name reads nothing else and returns null", async () => {
    const { client, requests } = fakeRest({ issues: 0, prds: 0, repo: false });
    expect(await getTowerRepositoryRows(client, "acme/none", NOW)).toBeNull();
    expect(requests.map((u) => u.pathname)).toEqual(["/rest/v1/tower_repositories"]);
    expect(requests[0]!.searchParams.get("full_name")).toBe("eq.acme/none");
  });

  it("the list read pages every table and asks for every repository's counters", async () => {
    const { client, requests, bodies } = fakeRest({ issues: 1001, prds: 3 });
    const rows = await getTowerListRows(client, NOW);
    expect(rows.issues).toHaveLength(1001);
    expect(rows.repositories).toEqual([repoRow]);
    expect(bodies).toEqual([{ p_repository_id: null, p_now: NOW.toISOString() }]);
    const tables = new Set(requests.map((u) => u.pathname.replace("/rest/v1/", "")));
    expect([...tables].sort()).toEqual([
      "rpc/tower_read_context",
      "tower_issues",
      "tower_prds",
      "tower_repositories",
      "tower_waves",
    ]);
    for (const u of requests.filter((x) => !x.pathname.includes("rpc"))) {
      expect(u.searchParams.get("limit")).toBe("1000");
      expect(u.searchParams.get("order")).toMatch(/\.asc$/);
    }
  });

  it("a malformed context result is a DatabaseError, never a guessed value", async () => {
    for (const ctx of [
      { stale_threshold_hours: "24", default_window_days: 14, repositories: [] },
      { stale_threshold_hours: 24, default_window_days: 14 },
      { ...context, repositories: [{ ...context.repositories[0], held_events: -1 }] },
      { ...context, repositories: [{ ...context.repositories[0], rejected_since: 5 }] },
    ]) {
      const { client } = fakeRest({ issues: 0, prds: 0, ctx });
      await expect(getTowerReadContext(client, null, NOW)).rejects.toMatchObject({
        name: "DatabaseError",
      });
    }
  });

  it("the route source creates its client on the first read, inside the handler's 500 path", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let made = 0;
    const source = towerReadSource(() => {
      made++;
      throw Object.assign(new Error("SUPABASE_URL is not set"), { name: "SupabaseConfigError" });
    });
    expect(made).toBe(0);
    const res = await handleTowerRepositoryList(source, NOW);
    expect(made).toBe(1);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "INTERNAL_ERROR" });
    log.mockRestore();
  });
});
