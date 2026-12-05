import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CredentialError, TokenScopeError } from "@/lib/github/errors";
import { GRAPH_CAP_BYTES, GRAPH_REPORT_CAP_BYTES } from "@/lib/knowledge/caps";
import { createGraphRouteHandler, type GraphRouteDeps } from "@/lib/knowledge/graph";
import type { KnowledgeReader } from "@/lib/knowledge/reader";
import type { GuardRepository } from "@/lib/knowledge/route-guards";
import { jsonResponse, type Responder } from "../../helpers/github-fake";
import {
  FIXTURE_REPORT,
  commitBody,
  graphFixture,
  graphFixtureBytes,
  graphFixtureText,
  type GraphFixtureName,
} from "../../helpers/graph-fixtures";
import {
  HEAD_SHA,
  RIEL,
  TOKEN,
  UPSTREAM_SENTINEL,
  bytesResponder,
  captureLogs,
  knowledgeHarness,
  statusResponder,
  type KnowledgeHarness,
} from "../../helpers/knowledge-harness";
import type { LogCapture } from "../../helpers/log-capture";

// S-224 (#518) — `GET /api/repositories/[id]/graph/[sha]` (spec §6.2; DF-14; D-08, D-20, D-25).
// L2: the handler with a fake session and repository lookup over the real reader and the
// shared GitHub `fetch` fake. TC-224-01…07, -17, -18, -20, -22…29.

const GRAPH_URL = new RegExp(
  `/repos/llipe/riel/contents/docs/graph/graph\\.json\\?ref=${HEAD_SHA}$`,
);
const REPORT_URL = new RegExp(
  `/repos/llipe/riel/contents/docs/graph/GRAPH_REPORT\\.md\\?ref=${HEAD_SHA}$`,
);
const COMMIT_URL = new RegExp(`/repos/llipe/riel/commits/${HEAD_SHA}\\?per_page=1$`);
const COMMITTED = "2026-11-30T08:15:00Z";
const ARN = "arn:aws:secretsmanager:us-east-1:123456789012:secret:fleet-app-key";
const SUCCESS_KEYS = ["committedAt", "graph", "report", "reportOmitted", "sha"];

const ROW: GuardRepository = { ...RIEL, archived_at: null, is_enabled: true };

let logs: LogCapture;
beforeEach(() => {
  logs = captureLogs();
});
afterEach(() => {
  logs.restore();
  vi.useRealTimers();
});

interface RouteHarness {
  k: KnowledgeHarness;
  deps: GraphRouteDeps & {
    getClaims: ReturnType<typeof vi.fn>;
    findRepository: ReturnType<typeof vi.fn>;
  };
  get(id?: unknown, sha?: unknown): Promise<Response>;
}

function routeHarness(
  opts: {
    rows?: GuardRepository[];
    reader?: Pick<KnowledgeReader, "readArtifact" | "commitDate">;
    /** Wraps the harness's real reader (S-227: fail only the report read). */
    wrapReader?: (
      reader: Pick<KnowledgeReader, "readArtifact" | "commitDate">,
    ) => Pick<KnowledgeReader, "readArtifact" | "commitDate">;
  } = {},
): RouteHarness {
  const k = knowledgeHarness(logs);
  const rows = new Map((opts.rows ?? [ROW]).map((r) => [r.id, r]));
  const deps = {
    getClaims: vi.fn(async () => ({ data: { claims: { sub: "user-1" } }, error: null })),
    findRepository: vi.fn(async (id: string) => rows.get(id) ?? null),
    reader: opts.reader ?? (opts.wrapReader ? opts.wrapReader(k.reader) : k.reader),
    logger: logs.logger,
    claimsTimeoutMs: 5_000,
  };
  const handler = createGraphRouteHandler(deps);
  return {
    k,
    deps,
    get: (id = RIEL.id, sha = HEAD_SHA) =>
      handler(
        new Request(`http://panel.test/api/repositories/${String(id)}/graph/${String(sha)}`),
        {
          params: Promise.resolve({ id: id as string, sha: sha as string }),
        },
      ),
  };
}

/** Serves a graph fixture, the report (or a status) and the commit. */
function serve(
  h: RouteHarness,
  graph: GraphFixtureName | Responder = "valid-200",
  report: string | number = FIXTURE_REPORT,
  commit: Responder = async () => jsonResponse(200, commitBody(HEAD_SHA, COMMITTED)),
): void {
  h.k.gh.on(
    "GET",
    GRAPH_URL,
    typeof graph === "string" ? bytesResponder(graphFixtureBytes(graph)) : graph,
  );
  h.k.gh.on(
    "GET",
    REPORT_URL,
    typeof report === "number"
      ? statusResponder(report)
      : bytesResponder(new TextEncoder().encode(report)),
  );
  h.k.gh.on("GET", COMMIT_URL, commit);
}

const textResponder =
  (text: string): Responder =>
  async () =>
    new Response(new TextEncoder().encode(text), { status: 200 });

async function body(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function expectError(res: Response, status: number): void {
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
}

// ------------------------------------------------------------------ AC1

describe("AC1 shared checks (TC-224-01, RF-06)", () => {
  it("no session → 401 {code: GRAPH_UNAUTHORIZED}; no lookup; no GitHub call; no-store", async () => {
    const h = routeHarness();
    serve(h);
    h.deps.getClaims.mockResolvedValue({ data: null, error: { message: "expired" } });
    const res = await h.get();
    expectError(res, 401);
    expect(await body(res)).toEqual({ code: "GRAPH_UNAUTHORIZED" });
    expect(h.deps.findRepository).not.toHaveBeenCalled();
    expect(h.k.gh.calls).toHaveLength(0);
  });

  it("getClaims hanging past 5 s → 401 (fail closed)", async () => {
    vi.useFakeTimers();
    const h = routeHarness();
    h.deps.getClaims.mockImplementation(() => new Promise(() => {}));
    const pending = h.get();
    await vi.advanceTimersByTimeAsync(5_000);
    const res = await pending;
    expectError(res, 401);
    expect(h.k.gh.calls).toHaveLength(0);
  });

  it.each(["abc", "../x", "00000000-0000-0000-0000-00000000000g", ""])(
    "id %j → 404 {code: GRAPH_NOT_FOUND}, never GRAPH_NOT_PRESENT",
    async (id) => {
      const h = routeHarness();
      serve(h);
      const res = await h.get(id);
      expectError(res, 404);
      expect(await body(res)).toEqual({ code: "GRAPH_NOT_FOUND" });
      expect(h.deps.findRepository).not.toHaveBeenCalled();
      expect(h.k.gh.calls).toHaveLength(0);
    },
  );

  it("unknown UUID, archived, archived and disabled → 404 GRAPH_NOT_FOUND; zero reader calls", async () => {
    const cases: [string, GuardRepository[]][] = [
      ["99999999-9999-4999-8999-999999999999", [ROW]],
      [RIEL.id, [{ ...ROW, archived_at: "2026-11-01T00:00:00Z" }]],
      [RIEL.id, [{ ...ROW, archived_at: "2026-11-01T00:00:00Z", is_enabled: false }]],
    ];
    for (const [id, rows] of cases) {
      const h = routeHarness({ rows });
      serve(h);
      const res = await h.get(id);
      expectError(res, 404);
      expect(await body(res)).toEqual({ code: "GRAPH_NOT_FOUND" });
      expect(h.k.gh.calls).toHaveLength(0);
    }
  });

  it.each([
    HEAD_SHA.slice(0, 39),
    `${HEAD_SHA}0`,
    HEAD_SHA.toUpperCase(),
    "HEAD",
    "main",
    "z".repeat(40),
    `${HEAD_SHA.slice(0, 39)}\u0000`,
  ])("SHA %j → 404 GRAPH_NOT_FOUND; zero reader calls", async (sha) => {
    const h = routeHarness();
    serve(h);
    const res = await h.get(RIEL.id, sha);
    expectError(res, 404);
    expect(await body(res)).toEqual({ code: "GRAPH_NOT_FOUND" });
    expect(h.k.gh.calls).toHaveLength(0);
  });

  it("session first: no session with a bad id and a bad SHA is a 401", async () => {
    const h = routeHarness();
    h.deps.getClaims.mockResolvedValue({ data: null, error: { message: "x" } });
    expectError(await h.get("../x", "HEAD"), 401);
  });

  it("TC-224-28: a disabled, non-archived repository is served as an enabled one (DF-24)", async () => {
    const h = routeHarness({ rows: [{ ...ROW, is_enabled: false }] });
    serve(h);
    const res = await h.get();
    expect(res.status).toBe(200);
  });
});

// ------------------------------------------------------------- AC4 / success

describe("success envelope (TC-224-02, -03, -23, -26; RF-05)", () => {
  it("TC-224-02: 200 {graph, report, reportOmitted: null, sha, committedAt} from the three reads", async () => {
    const h = routeHarness();
    serve(h);
    const res = await h.get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, max-age=300");
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    const b = await body(res);
    expect(Object.keys(b).sort()).toEqual(SUCCESS_KEYS);
    expect(b.graph).toEqual(graphFixture("valid-200"));
    expect(b.report).toBe(FIXTURE_REPORT);
    expect(b.reportOmitted).toBeNull();
    expect(b.sha).toBe(HEAD_SHA);
    expect(b.committedAt).toBe(COMMITTED);

    const urls = h.k.gh.calls.map((c) => c.url);
    expect(urls.some((u) => GRAPH_URL.test(u))).toBe(true);
    expect(urls.some((u) => REPORT_URL.test(u))).toBe(true);
    expect(urls.some((u) => COMMIT_URL.test(u))).toBe(true);
    const graphCall = h.k.gh.calls.find((c) => GRAPH_URL.test(c.url));
    expect(graphCall?.headers.accept).toBe("application/vnd.github.raw");
  });

  it("TC-224-03: an absent report → report: null, reportOmitted: null (pinned, RF-05)", async () => {
    const h = routeHarness();
    serve(h, "valid-200", 404);
    const res = await h.get();
    expect(res.status).toBe(200);
    const b = await body(res);
    expect(b.report).toBeNull();
    expect(b.reportOmitted).toBeNull();
    expect(b.graph).toEqual(graphFixture("valid-200"));
  });

  it("an empty report is served as '' (distinct from absent)", async () => {
    const h = routeHarness();
    serve(h, "valid-200", "");
    const b = await body(await h.get());
    expect(b.report).toBe("");
    expect(b.reportOmitted).toBeNull();
  });

  it("TC-224-26: unknown fields at every level and hyperedges are passed through unchanged", async () => {
    const h = routeHarness();
    serve(h, "extra-fields");
    const res = await h.get();
    expect(res.status).toBe(200);
    const b = await body(res);
    expect(b.graph).toEqual(graphFixture("extra-fields"));
  });

  it("the graph text is embedded byte for byte (no re-serialisation)", async () => {
    const h = routeHarness();
    serve(h, "graphify-0.9.120-fixture");
    const text = await (await h.get()).text();
    expect(text.startsWith(`{"graph":${graphFixtureText("graphify-0.9.120-fixture")},`)).toBe(true);
  });

  it("empty graph and dangling links are 200", async () => {
    for (const name of ["empty", "dangling-links"] as const) {
      const h = routeHarness();
      serve(h, name);
      const res = await h.get();
      expect(res.status).toBe(200);
      expect((await body(res)).graph).toEqual(graphFixture(name));
    }
  });

  it("TC-224-23: committedAt is commit.committer.date, the commit call is made once per SHA", async () => {
    const h = routeHarness();
    serve(h);
    const first = await body(await h.get());
    const second = await body(await h.get());
    expect(first.committedAt).toBe(COMMITTED);
    expect(second.committedAt).toBe(COMMITTED);
    expect(second.sha).toBe(HEAD_SHA);
    expect(h.k.gh.callsTo("GET", COMMIT_URL)).toHaveLength(1);
  });
});

// ------------------------------------------------------------ AC2 caps

describe("caps (TC-224-05, -06)", () => {
  it("TC-224-05: Content-Length 15,728,641 → 413 {code, bytes: 15728641}, no-store", async () => {
    const h = routeHarness();
    serve(h, async () => {
      const stream = new ReadableStream<Uint8Array>(
        { pull: (c) => c.enqueue(new Uint8Array(1)) },
        { highWaterMark: 0 },
      );
      return new Response(stream, {
        status: 200,
        headers: { "content-length": String(GRAPH_CAP_BYTES + 1) },
      });
    });
    const res = await h.get();
    expectError(res, 413);
    expect(await body(res)).toEqual({ code: "GRAPH_TOO_LARGE", bytes: 15_728_641 });
    expect(h.k.gh.callsTo("GET", COMMIT_URL)).toHaveLength(0);
  });

  it("TC-224-05: streamed past the cap without Content-Length → 413 with the bytes read (> cap, RF-05)", async () => {
    const h = routeHarness();
    serve(h, async () => {
      const chunk = new Uint8Array(1_048_576).fill(0x20);
      const stream = new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(chunk) });
      return new Response(stream, { status: 200 });
    });
    const res = await h.get();
    expectError(res, 413);
    const b = await body(res);
    expect(Object.keys(b).sort()).toEqual(["bytes", "code"]);
    expect(b.code).toBe("GRAPH_TOO_LARGE");
    expect(b.bytes as number).toBeGreaterThan(GRAPH_CAP_BYTES);
    expect(b.bytes as number).toBeLessThanOrEqual(GRAPH_CAP_BYTES + 1_048_576);
  });

  it("TC-224-05: a graph of exactly 15,728,640 bytes passes the size check (inclusive)", async () => {
    const h = routeHarness();
    const text = graphFixtureText("graphify-0.9.120-fixture");
    const padded = text + " ".repeat(GRAPH_CAP_BYTES - new TextEncoder().encode(text).length);
    const bytes = new TextEncoder().encode(padded);
    expect(bytes.byteLength).toBe(GRAPH_CAP_BYTES);
    serve(h, bytesResponder(bytes));
    const res = await h.get();
    expect(res.status).toBe(200);
    expect((await body(res)).graph).toEqual(graphFixture("graphify-0.9.120-fixture"));
  });

  it("TC-224-06: a report of 1,048,577 bytes is omitted; the graph is still served", async () => {
    const h = routeHarness();
    serve(h, "valid-200", "a".repeat(GRAPH_REPORT_CAP_BYTES + 1));
    const res = await h.get();
    expect(res.status).toBe(200);
    const b = await body(res);
    expect(b.report).toBeNull();
    expect(b.reportOmitted).toBe("too_large");
    expect(b.graph).toEqual(graphFixture("valid-200"));
  });

  it("TC-224-06: a report of exactly 1,048,576 bytes is served", async () => {
    const h = routeHarness();
    const report = "a".repeat(GRAPH_REPORT_CAP_BYTES);
    serve(h, "valid-200", report);
    const b = await body(await h.get());
    expect(b.report).toBe(report);
    expect(b.reportOmitted).toBeNull();
  });
});

// ------------------------------------------------- AC3 / AC6 statuses

describe("statuses (TC-224-04, -07, -17, -24, -27, -29)", () => {
  it.each([404, 422])(
    "TC-224-04: graph.json %i → 404 exactly {code: GRAPH_NOT_PRESENT}",
    async (status) => {
      const h = routeHarness();
      serve(h, statusResponder(status));
      const res = await h.get();
      expectError(res, 404);
      expect(await res.text()).toBe('{"code":"GRAPH_NOT_PRESENT"}');
    },
  );

  it.each([401, 403, 429, 500, 503])(
    "TC-224-07: graph read GitHub %i → 502 exactly {code: GRAPH_UPSTREAM}",
    async (status) => {
      const h = routeHarness();
      serve(h, statusResponder(status));
      const res = await h.get();
      expectError(res, 502);
      expect(await res.text()).toBe('{"code":"GRAPH_UPSTREAM"}');
    },
  );

  it.each([
    ["CredentialError TOKEN_MINT_DENIED", () => new CredentialError("TOKEN_MINT_DENIED", 403)],
    ["CredentialError TOKEN_MINT_INVALID", () => new CredentialError("TOKEN_MINT_INVALID", 422)],
    ["TokenScopeError", () => new TokenScopeError()],
  ])("TC-224-07: %s → 502 GRAPH_UPSTREAM", async (_label, make) => {
    const h = routeHarness();
    serve(h);
    h.k.tokens.tokenFor.mockRejectedValue(make());
    const res = await h.get();
    expectError(res, 502);
    expect(await body(res)).toEqual({ code: "GRAPH_UPSTREAM" });
  });

  it("RKV TC-227-30 superseded TC-224-07 (D-41): a report read failing upstream is a 200 without the report", async () => {
    const h = routeHarness();
    serve(h, "valid-200", 503);
    const res = await h.get();
    expect(res.status).toBe(200);
    expect(await body(res)).toMatchObject({ report: null, reportOmitted: "upstream_error" });
  });

  it("TC-224-09 via the route: schema_version 2 → 422 {code, found: 2, supported: [1]}", async () => {
    const h = routeHarness();
    serve(h, "v2");
    const res = await h.get();
    expectError(res, 422);
    expect(await body(res)).toEqual({ code: "GRAPH_UNSUPPORTED", found: 2, supported: [1] });
  });

  it("TC-224-10 via the route: node 3 without community → 422 {code, path: '/nodes/3'}", async () => {
    const h = routeHarness();
    serve(h, "no-community");
    const res = await h.get();
    expectError(res, 422);
    expect(await body(res)).toEqual({ code: "GRAPH_MALFORMED", path: "/nodes/3" });
  });

  it.each([
    ["no-version", "missing"],
    ["version-null", null],
    ["version-string", "1"],
    ["version-float", 1.5],
    ["no-graph-object", "missing"],
  ] as const)("version fixture %s → 422 GRAPH_UNSUPPORTED found %j", async (name, found) => {
    const h = routeHarness();
    serve(h, name);
    const res = await h.get();
    expectError(res, 422);
    expect(await body(res)).toEqual({ code: "GRAPH_UNSUPPORTED", found, supported: [1] });
  });

  it("TC-224-27: schema_version 2 with nodes and links absent → GRAPH_UNSUPPORTED, never MALFORMED", async () => {
    const h = routeHarness();
    serve(h, textResponder('{"graph":{"schema_version":2}}'));
    const res = await h.get();
    expectError(res, 422);
    expect(await body(res)).toEqual({ code: "GRAPH_UNSUPPORTED", found: 2, supported: [1] });
  });

  it.each([
    [
      "truncated JSON",
      '{"graph":{"schema_version":1},"nodes":[',
      { code: "GRAPH_MALFORMED", path: "" },
    ],
    ["root []", "[]", { code: "GRAPH_UNSUPPORTED", found: "missing", supported: [1] }],
    ["root null", "null", { code: "GRAPH_UNSUPPORTED", found: "missing", supported: [1] }],
  ])("TC-224-17 (RF-04): %s → 422 %j", async (_label, text, expected) => {
    const h = routeHarness();
    serve(h, textResponder(text));
    const res = await h.get();
    expectError(res, 422);
    expect(await body(res)).toEqual(expected);
  });

  it("a rejected graph makes no report or commit call", async () => {
    const h = routeHarness();
    serve(h, "v2");
    await h.get();
    expect(h.k.gh.callsTo("GET", REPORT_URL)).toHaveLength(0);
    expect(h.k.gh.callsTo("GET", COMMIT_URL)).toHaveLength(0);
  });

  it.each([
    ["503", async () => jsonResponse(503, { message: UPSTREAM_SENTINEL })],
    ["422 (RF-04)", async () => jsonResponse(422, { message: UPSTREAM_SENTINEL })],
    ["404", async () => jsonResponse(404, { message: UPSTREAM_SENTINEL })],
    ["a malformed date", async () => jsonResponse(200, commitBody(HEAD_SHA, "yesterday"))],
  ] as [string, Responder][])(
    "TC-224-29: GET /commits/<sha> %s → 502 GRAPH_UPSTREAM; never 200 without committedAt",
    async (_label, commit) => {
      const h = routeHarness();
      serve(h, "valid-200", FIXTURE_REPORT, commit);
      const res = await h.get();
      expectError(res, 502);
      expect(await body(res)).toEqual({ code: "GRAPH_UPSTREAM" });
    },
  );

  it("TC-224-24: one request per §6.2 row — status and exact body keys", async () => {
    const rows: [string, (h: RouteHarness) => void, number, string[]][] = [
      ["success", (h) => serve(h), 200, SUCCESS_KEYS],
      ["absent", (h) => serve(h, async () => jsonResponse(404, {})), 404, ["code"]],
      [
        "too large",
        (h) =>
          serve(
            h,
            async () =>
              new Response(
                new ReadableStream(
                  { pull: (c) => c.enqueue(new Uint8Array(1)) },
                  { highWaterMark: 0 },
                ),
                {
                  status: 200,
                  headers: { "content-length": String(GRAPH_CAP_BYTES + 1) },
                },
              ),
          ),
        413,
        ["bytes", "code"],
      ],
      ["unsupported", (h) => serve(h, "v2"), 422, ["code", "found", "supported"]],
      ["malformed", (h) => serve(h, "no-community"), 422, ["code", "path"]],
      ["upstream", (h) => serve(h, async () => jsonResponse(503, {})), 502, ["code"]],
    ];
    for (const [label, arrange, status, keys] of rows) {
      const h = routeHarness();
      arrange(h);
      const res = await h.get();
      expect(res.status, label).toBe(status);
      expect(Object.keys(await body(res)).sort(), label).toEqual(keys);
    }
    const failing = routeHarness({ reader: throwingReader(new Error("boom")) });
    const res = await failing.get();
    expect(res.status).toBe(500);
    expect(Object.keys(await body(res))).toEqual(["code"]);
  });
});

// ------------------------------------------------------- 500 and secrecy

function throwingReader(err: unknown): Pick<KnowledgeReader, "readArtifact" | "commitDate"> {
  return {
    readArtifact: vi.fn(async () => {
      throw err;
    }),
    commitDate: vi.fn(async () => COMMITTED),
  };
}

describe("unexpected failures and secrecy (TC-224-20, -25)", () => {
  it("TC-224-25: the reader throwing a plain Error → 500 {code: GRAPH_INTERNAL}; one log line, code only", async () => {
    const sentinel = `boom ${TOKEN} ${ARN}`;
    const h = routeHarness({ reader: throwingReader(new Error(sentinel)) });
    const res = await h.get();
    expectError(res, 500);
    const text = await res.text();
    expect(text).toBe('{"code":"GRAPH_INTERNAL"}');
    const internal = logs.lines.filter((l) => l.text.includes("GRAPH_INTERNAL"));
    expect(internal).toHaveLength(1);
    expect(logs.all()).not.toContain("boom");
    expect(logs.all()).not.toContain(TOKEN);
    expect(logs.all()).not.toContain(ARN);
    expect(logs.all()).not.toMatch(/\bat .*\.ts:\d+/);
  });

  it("a repository lookup failure → 500 GRAPH_INTERNAL", async () => {
    const h = routeHarness();
    h.deps.findRepository.mockRejectedValue(new Error(`db ${ARN}`));
    const res = await h.get();
    expectError(res, 500);
    expect(await body(res)).toEqual({ code: "GRAPH_INTERNAL" });
    expect(logs.all()).not.toContain(ARN);
  });

  it("TC-224-20: no envelope, header or log line carries a token, ARN, installation id or upstream body", async () => {
    const arrangements: ((h: RouteHarness) => void)[] = [
      (h) => serve(h),
      (h) => serve(h, async () => jsonResponse(404, { message: UPSTREAM_SENTINEL })),
      (h) => serve(h, async () => jsonResponse(503, { message: UPSTREAM_SENTINEL })),
      (h) => serve(h, "v2"),
      (h) => serve(h, "no-community"),
      (h) => serve(h, "valid-200", 500),
      (h) => {
        serve(h);
        h.k.tokens.tokenFor.mockRejectedValue(new CredentialError("TOKEN_MINT_DENIED", 403));
      },
      (h) =>
        serve(h, "valid-200", FIXTURE_REPORT, async () =>
          jsonResponse(422, { message: UPSTREAM_SENTINEL }),
        ),
    ];
    for (const arrange of arrangements) {
      const h = routeHarness();
      arrange(h);
      const res = await h.get();
      const text = await res.text();
      const headers = JSON.stringify([...res.headers.entries()]);
      for (const secret of [TOKEN, UPSTREAM_SENTINEL, ARN, RIEL.installation_id]) {
        expect(text).not.toContain(secret);
        expect(headers).not.toContain(secret);
      }
      if (res.status !== 200) {
        const allowed = new Set(["code", "found", "supported", "path", "bytes"]);
        for (const key of Object.keys(JSON.parse(text) as object))
          expect(allowed.has(key)).toBe(true);
      }
    }
    for (const secret of [TOKEN, UPSTREAM_SENTINEL, ARN]) {
      expect(logs.all()).not.toContain(secret);
    }
  });
});

// ----------------------------------------------- AC5 headers and caching

describe("headers and caching (TC-224-18, -22)", () => {
  it("TC-224-18: Cache-Control is private, max-age=300 on 200 and exactly no-store on every error", async () => {
    const cases: [
      number,
      (h: RouteHarness) => void,
      Partial<{ id: string; sha: string; noSession: boolean }>,
    ][] = [
      [200, (h) => serve(h), {}],
      [401, (h) => serve(h), { noSession: true }],
      [404, (h) => serve(h), { sha: "HEAD" }],
      [404, (h) => serve(h, async () => jsonResponse(404, {})), {}],
      [
        413,
        (h) =>
          serve(
            h,
            async () =>
              new Response(null, {
                status: 200,
                headers: { "content-length": String(GRAPH_CAP_BYTES + 1) },
              }),
          ),
        {},
      ],
      [422, (h) => serve(h, "v2"), {}],
      [422, (h) => serve(h, "no-community"), {}],
      [502, (h) => serve(h, async () => jsonResponse(500, {})), {}],
    ];
    for (const [status, arrange, opts] of cases) {
      const h = routeHarness();
      arrange(h);
      if (opts.noSession)
        h.deps.getClaims.mockResolvedValue({ data: null, error: { message: "x" } });
      const res = await h.get(opts.id ?? RIEL.id, opts.sha ?? HEAD_SHA);
      expect(res.status).toBe(status);
      expect(res.headers.get("cache-control")).toBe(
        status === 200 ? "private, max-age=300" : "no-store",
      );
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      // TC-223-41: the graph route is same-origin on every response.
      expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
      // D-39: never any CORS grant on the graph route.
      for (const [name] of res.headers) expect(name).not.toMatch(/^access-control-/);
    }
    const failing = routeHarness({ reader: throwingReader(new Error("x")) });
    const res = await failing.get();
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    for (const [name] of res.headers) expect(name).not.toMatch(/^access-control-/);
  });

  it("TC-224-22: a second request for the same SHA makes no fetch (LRU hit, cached commit date)", async () => {
    const h = routeHarness();
    serve(h);
    await h.get();
    const before = h.k.gh.calls.length;
    const res = await h.get();
    expect(res.status).toBe(200);
    expect(h.k.gh.calls.length).toBe(before);
  });

  it.each([
    ["absent", 404],
    ["too large", "a".repeat(GRAPH_REPORT_CAP_BYTES + 1)],
  ] as const)(
    "TC-224-22: with the report %s, the second request also makes no fetch",
    async (_label, report) => {
      const h = routeHarness();
      serve(h, "valid-200", report);
      const first = await body(await h.get());
      const before = h.k.gh.calls.length;
      const second = await body(await h.get());
      expect(h.k.gh.calls.length).toBe(before);
      expect(second.reportOmitted).toEqual(first.reportOmitted);
      expect(second.report).toBeNull();
    },
  );
});

// ------------------------------------------------------------- S-227 (#521)

/** Fails only the `GRAPH_REPORT.md` read with `err`; everything else is the real reader. */
function failReport(err: () => unknown) {
  return (reader: Pick<KnowledgeReader, "readArtifact" | "commitDate">) => ({
    commitDate: reader.commitDate.bind(reader),
    readArtifact: (async (...args: Parameters<KnowledgeReader["readArtifact"]>) => {
      if (args[2].endsWith("GRAPH_REPORT.md")) throw err();
      return reader.readArtifact(...args);
    }) as KnowledgeReader["readArtifact"],
  });
}

describe("RKV TC-227-30 a report read failing upstream → 200 without the report (D-41, G-31)", () => {
  it.each([401, 429, 503])(
    "RKV TC-227-30 GitHub %i on the report → 200, report null, reportOmitted upstream_error, no-store",
    async (status) => {
      const h = routeHarness();
      serve(h, "valid-200", status);
      const res = await h.get();
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
      const b = await body(res);
      expect(Object.keys(b).sort()).toEqual(SUCCESS_KEYS);
      expect(b.graph).toEqual(graphFixture("valid-200"));
      expect(b.report).toBeNull();
      expect(b.reportOmitted).toBe("upstream_error");
      expect(b.committedAt).toBe(COMMITTED);
      expect(b.sha).toBe(HEAD_SHA);
    },
  );

  it.each([
    ["CredentialError", () => new CredentialError("TOKEN_MINT_DENIED", 403)],
    ["TokenScopeError", () => new TokenScopeError()],
  ])("RKV TC-227-30 %s on the report → 200 upstream_error, no-store", async (_label, make) => {
    const h = routeHarness({ wrapReader: failReport(make) });
    serve(h);
    const res = await h.get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await body(res)).toMatchObject({ report: null, reportOmitted: "upstream_error" });
  });

  it("RKV TC-227-30 the envelope carries no upstream body or code", async () => {
    const h = routeHarness();
    serve(h, "valid-200", 503);
    h.k.gh.on("GET", REPORT_URL, async () => jsonResponse(503, { message: UPSTREAM_SENTINEL }));
    const res = await h.get();
    const text = await res.text();
    expect(text).not.toContain(UPSTREAM_SENTINEL);
    expect(text).not.toContain("UPSTREAM_SERVER");
    for (const [, value] of res.headers) expect(value).not.toContain(UPSTREAM_SENTINEL);
  });

  it.each([
    ["absent", 404, null],
    ["too large", "a".repeat(GRAPH_REPORT_CAP_BYTES + 1), "too_large"],
    ["served", FIXTURE_REPORT, null],
  ] as const)(
    "RKV TC-227-30 negative: the report %s keeps private, max-age=300",
    async (_label, report, omitted) => {
      const h = routeHarness();
      serve(h, "valid-200", report);
      const res = await h.get();
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, max-age=300");
      expect((await body(res)).reportOmitted).toBe(omitted);
    },
  );

  it("RKV TC-227-30 graph.json failing upstream is still 502 GRAPH_UPSTREAM", async () => {
    const h = routeHarness();
    serve(h, async () => jsonResponse(503, {}));
    const res = await h.get();
    expectError(res, 502);
    expect(await body(res)).toEqual({ code: "GRAPH_UPSTREAM" });
  });

  it("RKV TC-227-30 the commit date failing is still 502 GRAPH_UPSTREAM, even when the report fails too", async () => {
    for (const report of [FIXTURE_REPORT, 503] as const) {
      const h = routeHarness();
      serve(h, "valid-200", report, async () => jsonResponse(503, {}));
      const res = await h.get();
      expectError(res, 502);
      expect(await body(res)).toEqual({ code: "GRAPH_UPSTREAM" });
    }
  });
});

describe("RKV TC-227-31 the report failure is not remembered (D-41)", () => {
  it("RKV TC-227-31 fails once, then succeeds: the second request reads GitHub again and serves it", async () => {
    const h = routeHarness();
    serve(h);
    let reportCalls = 0;
    h.k.gh.on("GET", REPORT_URL, async () => {
      reportCalls++;
      return reportCalls === 1
        ? jsonResponse(503, {})
        : new Response(new TextEncoder().encode(FIXTURE_REPORT), { status: 200 });
    });
    const first = await h.get();
    expect((await body(first)).reportOmitted).toBe("upstream_error");
    const second = await h.get();
    expect(second.status).toBe(200);
    expect(second.headers.get("cache-control")).toBe("private, max-age=300");
    const b = await body(second);
    expect(b.report).toBe(FIXTURE_REPORT);
    expect(b.reportOmitted).toBeNull();
    expect(reportCalls).toBeGreaterThanOrEqual(2);
  });
});

// ------------------------------------------------- S-227 QA (#521, D-41)

/** Fails the report read with `err` on the first `failures` calls; counts every report read. */
function failReportTimes(err: () => unknown, failures: number) {
  const counter = { reportReads: 0 };
  const wrap = (reader: Pick<KnowledgeReader, "readArtifact" | "commitDate">) => ({
    commitDate: reader.commitDate.bind(reader),
    readArtifact: (async (...args: Parameters<KnowledgeReader["readArtifact"]>) => {
      if (args[2].endsWith("GRAPH_REPORT.md")) {
        counter.reportReads++;
        if (counter.reportReads <= failures) throw err();
      }
      return reader.readArtifact(...args);
    }) as KnowledgeReader["readArtifact"],
  });
  return { counter, wrap };
}

describe("RKV TC-227-30 QA: only the three upstream classes degrade (D-41)", () => {
  it("RKV TC-227-30 a non-upstream error on the report read → 500 GRAPH_INTERNAL, never a degraded 200", async () => {
    const h = routeHarness({ wrapReader: failReport(() => new Error(`boom ${TOKEN}`)) });
    serve(h);
    const res = await h.get();
    expectError(res, 500);
    expect(await body(res)).toEqual({ code: "GRAPH_INTERNAL" });
    expect(logs.all()).not.toContain("boom");
    expect(logs.all()).not.toContain(TOKEN);
  });

  it("RKV TC-227-30 the degraded 200 logs one [graph] line, status 200, cause REPORT_UPSTREAM, no secret", async () => {
    const h = routeHarness();
    serve(h, "valid-200", 503);
    h.k.gh.on("GET", REPORT_URL, async () => jsonResponse(503, { message: UPSTREAM_SENTINEL }));
    const res = await h.get();
    expect(res.status).toBe(200);
    const graphLines = logs.lines.filter((l) => l.text.startsWith("[graph] "));
    expect(graphLines).toHaveLength(1);
    const fields = JSON.parse(graphLines[0]!.text.slice("[graph] ".length)) as Record<
      string,
      unknown
    >;
    expect(fields).toMatchObject({ status: 200, outcome: "ok", cause: "REPORT_UPSTREAM" });
    expect(logs.all()).not.toContain(UPSTREAM_SENTINEL);
    expect(logs.all()).not.toContain(TOKEN);
  });
});

describe("RKV TC-227-31 QA: no failure class is remembered (D-41)", () => {
  it.each([
    ["CredentialError", () => new CredentialError("TOKEN_MINT_DENIED", 403)],
    ["TokenScopeError", () => new TokenScopeError()],
  ])(
    "RKV TC-227-31 %s once, then success: the second request reads the report again and caches normally",
    async (_label, make) => {
      const f = failReportTimes(make, 1);
      const h = routeHarness({ wrapReader: f.wrap });
      serve(h);
      const first = await h.get();
      expect(first.status).toBe(200);
      expect(first.headers.get("cache-control")).toBe("no-store");
      expect((await body(first)).reportOmitted).toBe("upstream_error");
      const second = await h.get();
      expect(second.status).toBe(200);
      expect(second.headers.get("cache-control")).toBe("private, max-age=300");
      const b = await body(second);
      expect(b.report).toBe(FIXTURE_REPORT);
      expect(b.reportOmitted).toBeNull();
      expect(f.counter.reportReads).toBe(2);
    },
  );

  it("RKV TC-227-31 repeated failures are each re-read and each answered no-store", async () => {
    const f = failReportTimes(() => new TokenScopeError(), 3);
    const h = routeHarness({ wrapReader: f.wrap });
    serve(h);
    for (let i = 0; i < 3; i++) {
      const res = await h.get();
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(f.counter.reportReads).toBe(3);
  });
});
