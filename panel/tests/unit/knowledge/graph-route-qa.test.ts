import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpstreamError } from "@/lib/github/errors";
import { NotPresentError, TooLargeError } from "@/lib/knowledge/errors";
import { GRAPH_PATH, GRAPH_REPORT_PATH, createGraphRouteHandler } from "@/lib/knowledge/graph";
import { createKnowledgeReader, type KnowledgeRepository } from "@/lib/knowledge/reader";
import type { GuardRepository } from "@/lib/knowledge/route-guards";
import { createGithubFake, jsonResponse } from "../../helpers/github-fake";
import { commitBody, graphFixtureBytes } from "../../helpers/graph-fixtures";
import {
  HEAD_SHA,
  OTHER_SHA,
  RIEL,
  TOKEN,
  captureLogs,
  statusResponder,
} from "../../helpers/knowledge-harness";
import type { LogCapture } from "../../helpers/log-capture";

// S-224 (#518) — qa-engineer completion-gate additions. Covers what the story's own
// suites leave open: bounded-cache eviction (report outcomes in the route, commit dates
// in the reader), commit-date failures not being memoised, and the security-negative
// category for the route (session-result edge cases, log injection through the raw id
// and SHA, newline/encoded traversal forms of the path parameters).

const COMMITTED = "2026-11-30T08:15:00Z";
const ROW: GuardRepository = { ...RIEL, archived_at: null, is_enabled: true };

let logs: LogCapture;
beforeEach(() => {
  logs = captureLogs();
});
afterEach(() => {
  logs.restore();
});

type ReadArtifact = (
  repository: KnowledgeRepository,
  sha: string,
  path: string,
  capBytes: number,
) => Promise<Uint8Array>;

/** A route over a stub reader: the graph is always valid, the report as `report` says. */
function stubRoute(
  opts: {
    report?: "absent" | "too_large";
    reportOutcomeEntries?: number;
    getClaims?: () => Promise<{
      data: { claims: Record<string, unknown> | null } | null;
      error: { message: string } | null;
    }>;
  } = {},
) {
  const readArtifact = vi.fn<ReadArtifact>(async (_repo, _sha, path) => {
    if (path === GRAPH_PATH) return graphFixtureBytes("valid-200");
    if (path === GRAPH_REPORT_PATH) {
      if (opts.report === "too_large") throw new TooLargeError(2_000_000, 1_048_576);
      throw new NotPresentError();
    }
    throw new Error(`unexpected path ${path}`);
  });
  const commitDate = vi.fn(async () => COMMITTED);
  const findRepository = vi.fn(async (id: string) => (id === ROW.id ? ROW : null));
  const handler = createGraphRouteHandler({
    getClaims:
      opts.getClaims ?? (async () => ({ data: { claims: { sub: "user-1" } }, error: null })),
    findRepository,
    reader: { readArtifact, commitDate },
    logger: logs.logger,
    reportOutcomeEntries: opts.reportOutcomeEntries,
  });
  const get = (id: string, sha: string) =>
    handler(new Request("http://panel.test/api/x"), { params: Promise.resolve({ id, sha }) });
  const reportReads = () =>
    readArtifact.mock.calls.filter(([, , path]) => path === GRAPH_REPORT_PATH).map(([, s]) => s);
  return { get, readArtifact, commitDate, findRepository, reportReads };
}

function graphEvents(): Record<string, unknown>[] {
  return logs.lines
    .filter((l) => l.text.startsWith("[graph] "))
    .map((l) => JSON.parse(l.text.slice("[graph] ".length)) as Record<string, unknown>);
}

// ------------------------------------------------- bounded report-outcome memo

describe("route report-outcome memo is bounded (graph.ts reportOutcomeEntries)", () => {
  it.each(["absent", "too_large"] as const)(
    "with room for one entry, a %s report at SHA A is re-read after SHA B evicts it",
    async (report) => {
      const r = stubRoute({ report, reportOutcomeEntries: 1 });
      expect((await r.get(RIEL.id, HEAD_SHA)).status).toBe(200);
      expect((await r.get(RIEL.id, OTHER_SHA)).status).toBe(200);
      // OTHER_SHA is the only entry left, so it is still memoised...
      await r.get(RIEL.id, OTHER_SHA);
      expect(r.reportReads()).toEqual([HEAD_SHA, OTHER_SHA]);
      // ...and HEAD_SHA was evicted, so it is read again.
      const res = await r.get(RIEL.id, HEAD_SHA);
      expect(res.status).toBe(200);
      expect(r.reportReads()).toEqual([HEAD_SHA, OTHER_SHA, HEAD_SHA]);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.report).toBeNull();
      expect(body.reportOmitted).toBe(report === "too_large" ? "too_large" : null);
    },
  );

  it("with room for two entries, neither SHA is re-read", async () => {
    const r = stubRoute({ reportOutcomeEntries: 2 });
    for (const sha of [HEAD_SHA, OTHER_SHA, HEAD_SHA, OTHER_SHA]) await r.get(RIEL.id, sha);
    expect(r.reportReads()).toEqual([HEAD_SHA, OTHER_SHA]);
  });
});

// ------------------------------------------------------ reader commit dates

describe("reader.commitDate cache bounds and failure memoisation", () => {
  function reader(commitDateEntries?: number) {
    const gh = createGithubFake();
    const r = createKnowledgeReader({
      tokens: { tokenFor: vi.fn(async () => TOKEN), invalidate: vi.fn() },
      fetch: gh.fetch,
      now: () => Date.parse("2026-12-01T12:00:00Z"),
      logger: logs.logger,
      commitDateEntries,
    });
    for (const sha of [HEAD_SHA, OTHER_SHA]) {
      gh.on("GET", new RegExp(`/commits/${sha}\\?per_page=1$`), async () =>
        jsonResponse(200, commitBody(sha, COMMITTED)),
      );
    }
    return { r, gh };
  }

  it("with room for one entry, the oldest SHA is evicted and fetched again", async () => {
    const { r, gh } = reader(1);
    await r.commitDate(RIEL, HEAD_SHA);
    await r.commitDate(RIEL, OTHER_SHA);
    await r.commitDate(RIEL, OTHER_SHA); // still cached
    expect(gh.calls).toHaveLength(2);
    await r.commitDate(RIEL, HEAD_SHA); // evicted
    expect(gh.calls).toHaveLength(3);
  });

  it("the cache key includes the repository: same SHA in another repository is fetched", async () => {
    const { r, gh } = reader();
    const other: KnowledgeRepository = { ...RIEL, id: "33333333-3333-4333-8333-333333333333" };
    await r.commitDate(RIEL, HEAD_SHA);
    await r.commitDate(other, HEAD_SHA);
    expect(gh.calls).toHaveLength(2);
  });

  it("a 503 is not memoised: the next call fetches and succeeds", async () => {
    const gh = createGithubFake();
    const r = createKnowledgeReader({
      tokens: { tokenFor: vi.fn(async () => TOKEN), invalidate: vi.fn() },
      fetch: gh.fetch,
      now: () => Date.parse("2026-12-01T12:00:00Z"),
      logger: logs.logger,
    });
    let n = 0;
    const fail = statusResponder(503);
    gh.on("GET", new RegExp(`/commits/${HEAD_SHA}\\?per_page=1$`), async (call, signal) =>
      n++ === 0 ? fail(call, signal) : jsonResponse(200, commitBody(HEAD_SHA, COMMITTED)),
    );
    await expect(r.commitDate(RIEL, HEAD_SHA)).rejects.toBeInstanceOf(UpstreamError);
    expect(await r.commitDate(RIEL, HEAD_SHA)).toBe(COMMITTED);
    expect(gh.calls).toHaveLength(2);
  });
});

// ------------------------------------------------------- security negatives

describe("security negatives: session result edge cases", () => {
  it.each([
    [
      "claims present but an error also returned",
      async () => ({ data: { claims: { sub: "user-1" } }, error: { message: "expired" } }),
    ],
    ["data present, claims undefined", async () => ({ data: {} as never, error: null })],
    ["resolves undefined", async () => undefined as never],
    [
      "rejects with a token-bearing error",
      async () => {
        throw new Error(`jwt ${TOKEN}`);
      },
    ],
  ])("%s → 401 GRAPH_UNAUTHORIZED, no lookup, no read", async (_label, getClaims) => {
    const r = stubRoute({ getClaims });
    const res = await r.get(RIEL.id, HEAD_SHA);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ code: "GRAPH_UNAUTHORIZED" });
    expect(r.findRepository).not.toHaveBeenCalled();
    expect(r.readArtifact).not.toHaveBeenCalled();
    expect(r.commitDate).not.toHaveBeenCalled();
    expect(logs.all()).not.toContain(TOKEN);
  });
});

describe("security negatives: path parameter injection", () => {
  it.each([
    `${HEAD_SHA}\n`,
    `\n${HEAD_SHA}`,
    `${HEAD_SHA.slice(0, 34)}%2e%2e%2f`,
    `../../${HEAD_SHA.slice(0, 34)}`,
    `${HEAD_SHA.slice(0, 39)} `,
    `${HEAD_SHA.slice(0, 20)}/${HEAD_SHA.slice(0, 19)}`,
    // Fullwidth digits: not ASCII hex.
    "０".repeat(40),
  ])("SHA %j → 404 GRAPH_NOT_FOUND before any lookup or read", async (sha) => {
    const r = stubRoute();
    const res = await r.get(RIEL.id, sha);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ code: "GRAPH_NOT_FOUND" });
    expect(r.findRepository).not.toHaveBeenCalled();
    expect(r.readArtifact).not.toHaveBeenCalled();
  });

  it.each([`${RIEL.id}\n`, `${RIEL.id}%00`, `${RIEL.id}/..`, `'${RIEL.id}' OR 1=1`])(
    "id %j → 404 GRAPH_NOT_FOUND before any lookup",
    async (id) => {
      const r = stubRoute();
      const res = await r.get(id, HEAD_SHA);
      expect(res.status).toBe(404);
      expect(r.findRepository).not.toHaveBeenCalled();
      expect(r.readArtifact).not.toHaveBeenCalled();
    },
  );

  it("a hostile id or SHA is never echoed into the log (log injection)", async () => {
    const forged = `\n[graph] {"event":"graph_request","status":200,"outcome":"ok"} ${TOKEN}`;
    const r = stubRoute();
    await r.get(forged, HEAD_SHA);
    await r.get(RIEL.id, forged);
    const all = logs.all();
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain('"status":200');
    // Exactly one structured line per request, each one line long.
    expect(logs.lines.filter((l) => l.text.startsWith("[graph] "))).toHaveLength(2);
    for (const l of logs.lines) expect(l.text).not.toContain("\n");
    expect(graphEvents()).toEqual([
      expect.objectContaining({ repoId: null, sha: HEAD_SHA.slice(0, 7), status: 404 }),
      expect.objectContaining({ repoId: RIEL.id, sha: null, status: 404 }),
    ]);
  });

  it("a successful request logs only the short SHA, never the full one or the installation id", async () => {
    const r = stubRoute();
    expect((await r.get(RIEL.id, HEAD_SHA)).status).toBe(200);
    expect(logs.all()).not.toContain(HEAD_SHA);
    expect(logs.all()).not.toContain(RIEL.installation_id);
  });
});
