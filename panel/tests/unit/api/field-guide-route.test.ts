import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CredentialError, TokenScopeError, UpstreamError } from "@/lib/github/errors";
import { FIELD_GUIDE_FILE_CAP_BYTES } from "@/lib/knowledge/caps";
import {
  createCapabilitySigner,
  deriveCapabilityKey,
  type CapabilitySigner,
} from "@/lib/knowledge/capability";
import { FIELD_GUIDE_CSP } from "@/lib/knowledge/csp";
import { NotPresentError, TooLargeError } from "@/lib/knowledge/errors";
import {
  createFieldGuideRouteHandler,
  type FieldGuideRouteDeps,
} from "@/lib/knowledge/field-guide";
import type { KnowledgeReader } from "@/lib/knowledge/reader";
import type { GuardRepository } from "@/lib/knowledge/route-guards";
import type { Responder } from "../../helpers/github-fake";
import {
  HEAD_SHA,
  OTHER_SHA,
  RIEL,
  T,
  TOKEN,
  UPSTREAM_SENTINEL,
  bytesResponder,
  captureLogs,
  knowledgeHarness,
  statusResponder,
  type KnowledgeHarness,
} from "../../helpers/knowledge-harness";
import type { LogCapture } from "../../helpers/log-capture";

// S-223 (#517) — `GET /api/repositories/[id]/field-guide/[sha]/[...path]`
// (spec §6.1, §6.1.1, §12, §12.1; D-22, D-23, D-34, D-38). L2: the handler with a fake
// session, a fake repository lookup and either the real reader over the GitHub `fetch`
// fake or a stub reader. TC-223-01…18, -22, -25…27, -33, -35, -37, -39, -41.
//
// RF-06 (pinned): the route's own 401 body is `FG_UNAUTHORIZED`, or
// `FG_CAPABILITY_INVALID` when a capability segment is present (spec §12.1).
// RF-09 (pinned): (c) session + forged capability → 401 FG_CAPABILITY_INVALID;
// (a)/(e) the reader path never holds the `~cap.` segment.

const ROW: GuardRepository = { ...RIEL, archived_at: null, is_enabled: true };
const IKM = "service-role-key-for-route-tests";
const SIGNER = createCapabilitySigner(deriveCapabilityKey(IKM));
const ARN = "arn:aws:secretsmanager:us-east-1:123456789012:secret:fleet-app-key";
const INSTALLATION = "98765432";
const ERROR_BODY =
  /^FG_(UNAUTHORIZED|CAPABILITY_INVALID|NOT_FOUND|TYPE|TOO_LARGE|UPSTREAM|INTERNAL)$/;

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
  deps: FieldGuideRouteDeps & {
    getClaims: ReturnType<typeof vi.fn>;
    findRepository: ReturnType<typeof vi.fn>;
  };
  get(
    path: string[] | string,
    opts?: { id?: unknown; sha?: unknown; query?: string },
  ): Promise<Response>;
}

function routeHarness(
  opts: {
    rows?: GuardRepository[];
    reader?: Pick<KnowledgeReader, "readArtifact">;
    signer?: CapabilitySigner | null;
    session?: boolean;
  } = {},
): RouteHarness {
  const k = knowledgeHarness(logs);
  const rows = new Map((opts.rows ?? [ROW]).map((r) => [r.id, r]));
  const session = opts.session ?? true;
  const deps = {
    getClaims: vi.fn(async () =>
      session
        ? { data: { claims: { sub: "user-1" } }, error: null }
        : { data: { claims: null }, error: null },
    ),
    findRepository: vi.fn(async (id: string) => rows.get(id) ?? null),
    reader: opts.reader ?? k.reader,
    capabilities: () => (opts.signer === undefined ? SIGNER : opts.signer),
    now: () => k.now(),
    logger: logs.logger,
    claimsTimeoutMs: 5_000,
  };
  const handler = createFieldGuideRouteHandler(deps);
  return {
    k,
    deps,
    get: (path, o = {}) => {
      const segments = typeof path === "string" ? path.split("/") : path;
      const id = o.id ?? RIEL.id;
      const sha = o.sha ?? HEAD_SHA;
      return handler(
        new Request(
          `http://panel.test/api/repositories/${String(id)}/field-guide/${String(sha)}/${segments
            .map(encodeURIComponent)
            .join("/")}${o.query ?? ""}`,
        ),
        {
          params: Promise.resolve({
            id: id as string,
            sha: sha as string,
            path: segments,
          }),
        },
      );
    },
  };
}

const contentsUrl = (encodedPath: string, sha = HEAD_SHA) =>
  `https://api.github.com/repos/llipe/riel/contents/docs/field-guide/${encodedPath}?ref=${sha}`;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function serveFile(h: RouteHarness, encodedPath: string, responder: Responder, sha = HEAD_SHA) {
  h.k.gh.on("GET", new RegExp(`^${escapeRe(contentsUrl(encodedPath, sha))}$`), responder);
}

function serveAll(h: RouteHarness, bytes: Uint8Array = new TextEncoder().encode("<p>hi</p>")) {
  h.k.gh.on("GET", /\/contents\/docs\/field-guide\//, bytesResponder(bytes));
}

/** H-1…H-4 plus H-5 or H-5e, and the CORP value for the path kind. */
function expectHeaders(res: Response, opts: { ok: boolean; capability?: boolean }) {
  expect(res.headers.get("content-security-policy")).toBe(FIELD_GUIDE_CSP);
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("cross-origin-resource-policy")).toBe(
    opts.capability ? "cross-origin" : "same-origin",
  );
  expect(res.headers.get("cache-control")).toBe(opts.ok ? "private, max-age=300" : "no-store");
  expect(res.headers.get("set-cookie")).toBeNull();
  expectNoCors(res);
}

/** TC-223-25 as refined by D-39: no `Access-Control-Allow-*` header at all. */
function expectNoCors(res: Response) {
  for (const [name] of res.headers) expect(name).not.toMatch(/^access-control-/);
}

/** D-39: exactly `Access-Control-Allow-Origin: *`, never `-Credentials`. */
function expectFontCors(res: Response) {
  expect(res.headers.get("access-control-allow-origin")).toBe("*");
  expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  expect([...res.headers.keys()].filter((n) => n.startsWith("access-control-"))).toEqual([
    "access-control-allow-origin",
  ]);
}

async function expectError(
  res: Response,
  status: number,
  code: string,
  opts: { capability?: boolean } = {},
) {
  expect(res.status).toBe(status);
  expectHeaders(res, { ok: false, capability: opts.capability });
  expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  const text = await res.text();
  expect(text).toBe(code);
  expect(text).toMatch(ERROR_BODY);
}

const stubReader = (impl: KnowledgeReader["readArtifact"]) => ({
  readArtifact: vi.fn(impl),
});

/** A fresh capability for (RIEL, HEAD_SHA) at the harness clock. */
const cap = (at = T, repo = RIEL.id, sha = HEAD_SHA) => `~cap.${SIGNER.mint(repo, sha, at)}`;

// ---------------------------------------------------------------- session

describe("session (TC-223-01…04; D-22)", () => {
  it("TC-223-01 getClaims error → 401 FG_UNAUTHORIZED; no lookup; no reader call", async () => {
    const reader = stubReader(async () => new Uint8Array());
    const h = routeHarness({ reader });
    h.deps.getClaims.mockResolvedValue({ data: null, error: { message: "expired" } });
    await expectError(await h.get("index.html"), 401, "FG_UNAUTHORIZED");
    expect(h.deps.findRepository).not.toHaveBeenCalled();
    expect(reader.readArtifact).not.toHaveBeenCalled();
  });

  it("TC-223-02 getClaims hanging 5 s → 401 (fail closed)", async () => {
    vi.useFakeTimers();
    const h = routeHarness();
    h.deps.getClaims.mockImplementation(() => new Promise(() => {}));
    const pending = h.get("index.html");
    await vi.advanceTimersByTimeAsync(5_000);
    await expectError(await pending, 401, "FG_UNAUTHORIZED");
    expect(h.k.gh.calls).toHaveLength(0);
  });

  it("TC-223-03 handler called directly with no session → 401 (layer 2)", async () => {
    const h = routeHarness({ session: false });
    serveAll(h);
    await expectError(await h.get("index.html"), 401, "FG_UNAUTHORIZED");
    expect(h.k.gh.calls).toHaveLength(0);
  });

  it("TC-223-04 no session + non-UUID id + traversal → 401 (session first)", async () => {
    const h = routeHarness({ session: false });
    await expectError(await h.get(["..", "README.md"], { id: "abc" }), 401, "FG_UNAUTHORIZED");
    expect(h.deps.findRepository).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------- id and sha

describe("repository and SHA (TC-223-05…07, -37)", () => {
  it.each(["abc", "../x", "00000000-0000-0000-0000-00000000000g", ""])(
    "TC-223-05 id %j → 404 FG_NOT_FOUND; no repository query",
    async (id) => {
      const h = routeHarness();
      serveAll(h);
      await expectError(await h.get("index.html", { id }), 404, "FG_NOT_FOUND");
      expect(h.deps.findRepository).not.toHaveBeenCalled();
      expect(h.k.gh.calls).toHaveLength(0);
    },
  );

  it("TC-223-06 unknown, archived, archived and disabled → 404; zero reader calls", async () => {
    const cases: [string, GuardRepository[]][] = [
      ["99999999-9999-4999-8999-999999999999", [ROW]],
      [RIEL.id, [{ ...ROW, archived_at: "2026-11-01T00:00:00Z" }]],
      [RIEL.id, [{ ...ROW, archived_at: "2026-11-01T00:00:00Z", is_enabled: false }]],
    ];
    for (const [id, rows] of cases) {
      const reader = stubReader(async () => new Uint8Array());
      const h = routeHarness({ rows, reader });
      await expectError(await h.get("index.html", { id }), 404, "FG_NOT_FOUND");
      expect(reader.readArtifact).not.toHaveBeenCalled();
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
  ])("TC-223-07 SHA %j → 404; zero reader calls", async (sha) => {
    const reader = stubReader(async () => new Uint8Array());
    const h = routeHarness({ reader });
    await expectError(await h.get("index.html", { sha }), 404, "FG_NOT_FOUND");
    expect(reader.readArtifact).not.toHaveBeenCalled();
  });

  it("TC-223-37 a disabled, non-archived repository is served", async () => {
    const h = routeHarness({ rows: [{ ...ROW, is_enabled: false }] });
    serveAll(h);
    const res = await h.get("index.html");
    expect(res.status).toBe(200);
    expectHeaders(res, { ok: true });
  });
});

// ------------------------------------------------------------------- path

const REJECT_ROWS: [string, string[]][] = [
  ["PT-04", ["..", "README.md"]],
  ["PT-06", ["screens", "..", "index.html"]],
  ["PT-09", ["../README.md"]],
  ["PT-11", ["%2e%2e", "README.md"]],
  ["PT-13", ["..\\README.md"]],
  ["PT-15", ["screens\\home.webp"]],
  ["PT-16", ["index.html\u0000.png"]],
  ["PT-18", ["index.html%00"]],
  ["PT-19", ["", "etc", "passwd"]],
  ["PT-20", ["a", "", "b.html"]],
  ["PT-21", [".", "index.html"]],
  ["PT-22", ["a/b.html"]],
  ["PT-30", ["a?ref=main.html"]],
  ["PT-31", ["a#b.html"]],
  ["PT-32", Array.from({ length: 16 }, () => "a".repeat(255))],
  ["PT-34", Array.from({ length: 17 }, () => "s")],
  ["PT-36", [`${"a".repeat(251)}.html`]],
  ["PT-39", ["100%.html"]],
  ["PT-42", ["a\u0001.html"]],
  ["PT-43", ["a\r\nSet-Cookie:x.html"]],
  ["PT-44", ["a\u007f.html"]],
];

describe("TC-223-08 every PT reject row → 404, no reader or fetch call", () => {
  it.each(REJECT_ROWS)("%s", async (_id, segments) => {
    const reader = stubReader(async () => new Uint8Array());
    const h = routeHarness({ reader });
    await expectError(await h.get(segments), 404, "FG_NOT_FOUND");
    expect(reader.readArtifact).not.toHaveBeenCalled();
    expect(h.k.gh.calls).toHaveLength(0);
  });
});

const ACCEPT_ROWS: [string, string[], string][] = [
  ["PT-01", ["index.html"], "index.html"],
  ["PT-02", ["screens", "home.webp"], "screens/home.webp"],
  ["PT-03", ["a", "b", "c", "page.html"], "a/b/c/page.html"],
  ["PT-26", ["．．", "README.md"], "%EF%BC%8E%EF%BC%8E/README.md"],
  ["PT-27", ["..;", "README.md"], "..%3B/README.md"],
  ["PT-28", ["...", "index.html"], ".../index.html"],
  ["PT-29", ["my page.html"], "my%20page.html"],
  ["PT-45", ["é.html"], "%C3%A9.html"],
  ["PT-46", ["a&ref=main.html"], "a%26ref%3Dmain.html"],
  ["PT-46b", ["a=b.html"], "a%3Db.html"],
  ["PT-46c", ["a+b.html"], "a%2Bb.html"],
  ["PT-46d", ["a;b.html"], "a%3Bb.html"],
  ["PT-46e", ["~x.html"], "~x.html"],
  ["PT-48", ["\u0085.html"], "%C2%85.html"],
  ["PT-49", ["x", "~cap.abc", "index.html"], "x/~cap.abc/index.html"],
];

describe("TC-223-09 / TC-223-33 every PT accept row reaches GitHub with the exact URL", () => {
  it.each(ACCEPT_ROWS)("%s", async (_id, segments, encoded) => {
    const h = routeHarness();
    serveAll(h);
    const res = await h.get(segments);
    expect(res.status).toBe(200);
    expect(h.k.gh.calls).toHaveLength(1);
    const call = h.k.gh.calls[0];
    expect(call?.url).toBe(contentsUrl(encoded));
    const url = new URL(call?.url as string);
    expect(url.search).toBe(`?ref=${HEAD_SHA}`);
    expect([...url.searchParams.keys()]).toEqual(["ref"]);
    expect(url.hash).toBe("");
    expect(url.pathname.split("/").slice(7).map(decodeURIComponent)).toEqual(segments);
  });

  it("reader called once with docs/field-guide/<joined>, the route SHA and 5 MiB", async () => {
    const reader = stubReader(async () => new TextEncoder().encode("x"));
    const h = routeHarness({ reader });
    await h.get(["screens", "home.webp"]);
    expect(reader.readArtifact).toHaveBeenCalledTimes(1);
    expect(reader.readArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: RIEL.id, full_name: "llipe/riel" }),
      HEAD_SHA,
      "docs/field-guide/screens/home.webp",
      FIELD_GUIDE_FILE_CAP_BYTES,
    );
    expect(FIELD_GUIDE_FILE_CAP_BYTES).toBe(5_242_880);
  });
});

// -------------------------------------------------------------- extension

describe("TC-223-10 / -11 extension allowlist", () => {
  it.each([
    "a.exe",
    "a.EXE",
    "a.php",
    "a.htm",
    "a.xhtml",
    "a.svgz",
    "a.wasm",
    "a.map",
    "README",
    ".env",
  ])("%s → 415 FG_TYPE; zero reader calls", async (name) => {
    const reader = stubReader(async () => new Uint8Array());
    const h = routeHarness({ reader });
    await expectError(await h.get(name), 415, "FG_TYPE");
    expect(reader.readArtifact).not.toHaveBeenCalled();
  });

  it.each([
    [["INDEX.HTML"], "text/html; charset=utf-8"],
    [["Index.Html"], "text/html; charset=utf-8"],
    [["screens", "A.WEBP"], "image/webp"],
    [["fonts", "x.WOFF2"], "font/woff2"],
    [["arch.SVG"], "image/svg+xml"],
  ])("%j → 200 %s; the reader path keeps the original case", async (segments, type) => {
    const reader = stubReader(async () => new TextEncoder().encode("x"));
    const h = routeHarness({ reader });
    const res = await h.get(segments);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(type);
    expect(reader.readArtifact.mock.calls[0]?.[2]).toBe(`docs/field-guide/${segments.join("/")}`);
  });

  it("path rules run before the extension rule: `../x.exe` → 404, not 415", async () => {
    const h = routeHarness();
    await expectError(await h.get(["..", "x.exe"]), 404, "FG_NOT_FOUND");
  });
});

// ------------------------------------------------------------ read errors

describe("reader outcomes (TC-223-12…15, -35)", () => {
  it("TC-223-12 NotPresent → 404", async () => {
    const h = routeHarness({
      reader: stubReader(async () => Promise.reject(new NotPresentError())),
    });
    await expectError(await h.get("index.html"), 404, "FG_NOT_FOUND");
  });

  it("RKV TC-226-12 capability index.html absent at the SHA → plain-text 404 FG_NOT_FOUND, no CORS", async () => {
    const h = routeHarness({
      reader: stubReader(async () => Promise.reject(new NotPresentError())),
      session: false,
    });
    const res = await h.get([cap(), "index.html"]);
    expectNoCors(res);
    await expectError(res, 404, "FG_NOT_FOUND", { capability: true });
  });

  it("TC-223-35 GitHub 422 (SHA not in the repository) → 404, exactly one fetch", async () => {
    const h = routeHarness();
    serveFile(h, "index.html", statusResponder(422));
    await expectError(await h.get("index.html"), 404, "FG_NOT_FOUND");
    expect(h.k.gh.calls).toHaveLength(1);
  });

  it("GitHub 404 → 404", async () => {
    const h = routeHarness();
    serveFile(h, "index.html", statusResponder(404));
    await expectError(await h.get("index.html"), 404, "FG_NOT_FOUND");
  });

  describe("TC-223-13 the 5 MiB cap is inclusive, with and without Content-Length", () => {
    for (const withLength of [true, false]) {
      it(`${withLength ? "with" : "without"} Content-Length`, async () => {
        const h = routeHarness();
        const at = new Uint8Array(5_242_880).fill(0x61);
        const over = new Uint8Array(5_242_881).fill(0x61);
        const respond =
          (bytes: Uint8Array): Responder =>
          async () => {
            const body = withLength
              ? bytes
              : new ReadableStream<Uint8Array>({
                  start(controller) {
                    for (let i = 0; i < bytes.byteLength; i += 1_048_576) {
                      controller.enqueue(bytes.slice(i, i + 1_048_576));
                    }
                    controller.close();
                  },
                });
            return new Response(body, {
              status: 200,
              headers: withLength ? { "content-length": String(bytes.byteLength) } : {},
            });
          };
        serveFile(h, "at.txt", respond(at));
        serveFile(h, "over.txt", respond(over));
        const ok = await h.get("at.txt");
        expect(ok.status).toBe(200);
        expect((await ok.arrayBuffer()).byteLength).toBe(5_242_880);
        await expectError(await h.get("over.txt"), 413, "FG_TOO_LARGE");
      });
    }
  });

  it("TooLargeError from the reader → 413", async () => {
    const h = routeHarness({
      reader: stubReader(async () => Promise.reject(new TooLargeError(6_000_000, 5_242_880))),
    });
    await expectError(await h.get("index.html"), 413, "FG_TOO_LARGE");
  });

  it.each([401, 403, 429, 500, 503])("TC-223-14 GitHub %i → 502 FG_UPSTREAM", async (status) => {
    const h = routeHarness();
    serveFile(h, "index.html", statusResponder(status));
    await expectError(await h.get("index.html"), 502, "FG_UPSTREAM");
  });

  it.each([
    ["CredentialError TOKEN_MINT_DENIED", new CredentialError("TOKEN_MINT_DENIED")],
    ["CredentialError TOKEN_MINT_INVALID", new CredentialError("TOKEN_MINT_INVALID")],
    ["CredentialError null ARN", new CredentialError("INSTALLATION_KEY_MISSING")],
    ["TokenScopeError", new TokenScopeError()],
    ["UpstreamError", new UpstreamError("UPSTREAM_SERVER", 503)],
  ])("TC-223-14 %s → 502 FG_UPSTREAM", async (_label, err) => {
    const h = routeHarness({ reader: stubReader(async () => Promise.reject(err)) });
    await expectError(await h.get("index.html"), 502, "FG_UPSTREAM");
  });

  it("TC-223-15 a plain exception → 500 FG_INTERNAL; one log line with the code only", async () => {
    const sentinel = `boom ${TOKEN} ${ARN} ${INSTALLATION} ${UPSTREAM_SENTINEL}`;
    const h = routeHarness({ reader: stubReader(async () => Promise.reject(new Error(sentinel))) });
    const res = await h.get("index.html");
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).toBe("FG_INTERNAL");
    for (const [, value] of res.headers) expect(value).not.toContain("boom");
    const routeLines = logs.lines.filter((l) => l.text.startsWith("[field-guide] "));
    expect(routeLines).toHaveLength(1);
    expect(routeLines[0]?.text).toContain('"outcome":"FG_INTERNAL"');
    expect(logs.all()).not.toContain("boom");
    expect(logs.all()).not.toContain("at ");
  });

  it("a repository lookup failure → 500 FG_INTERNAL", async () => {
    const h = routeHarness();
    h.deps.findRepository.mockRejectedValue(new Error("db down"));
    await expectError(await h.get("index.html"), 500, "FG_INTERNAL");
  });
});

// ---------------------------------------------------------------- success

describe("success (TC-223-16, -17, -27; DR-05)", () => {
  const html = new TextEncoder().encode(
    '<!doctype html><html><head><script>parent.document</script></head><body><a href="internals.html">i</a><img src="screens/home.webp"></body></html>',
  );
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

  it("TC-223-16 riel-shaped index.html is byte-identical, text/html", async () => {
    const h = routeHarness();
    serveFile(h, "index.html", bytesResponder(html));
    const res = await h.get("index.html");
    expect(res.status).toBe(200);
    expectHeaders(res, { ok: true });
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(html);
  });

  it("TC-223-17 webp, nested html and svg keep their bytes and types", async () => {
    const h = routeHarness();
    serveFile(h, "screens/home.webp", bytesResponder(webp));
    serveFile(h, "internals.html", bytesResponder(html));
    serveFile(h, "arch.svg", bytesResponder(svg));
    const cases: [string[], string, Uint8Array][] = [
      [["screens", "home.webp"], "image/webp", webp],
      [["internals.html"], "text/html; charset=utf-8", html],
      [["arch.svg"], "image/svg+xml", svg],
    ];
    for (const [segments, type, bytes] of cases) {
      const res = await h.get(segments);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(type);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    }
  });

  it("RKV TC-226-24 index.html twice through the real reader: overwriting the first body leaves the second and the cache intact", async () => {
    const upstream = new TextEncoder().encode("<!doctype html><title>riel</title><p>guide</p>");
    const expected = upstream.slice();
    const h = routeHarness();
    serveFile(h, "index.html", bytesResponder(upstream));
    const first = new Uint8Array(await (await h.get("index.html")).arrayBuffer());
    expect(first).toEqual(expected);
    first.fill(0x41);
    const second = new Uint8Array(await (await h.get("index.html")).arrayBuffer());
    expect(second).toEqual(expected);
    // The reader's cached entry (served again here) is unchanged.
    const cached = await h.k.reader.readArtifact(
      RIEL,
      HEAD_SHA,
      "docs/field-guide/index.html",
      FIELD_GUIDE_FILE_CAP_BYTES,
    );
    expect(cached).toEqual(expected);
  });

  it("DR-05 serving never mutates or detaches the reader's (cached) bytes", async () => {
    const original = new TextEncoder().encode("cached guide bytes");
    const copy = original.slice();
    const h = routeHarness({ reader: stubReader(async () => original) });
    for (let i = 0; i < 2; i += 1) {
      const res = await h.get("index.html");
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(copy);
    }
    expect(original.byteLength).toBe(copy.byteLength);
    expect(original).toEqual(copy);
  });

  it("TC-223-27 relative links resolve under the same <sha>/ (and capability) prefix", () => {
    for (const base of [
      `http://panel.test/api/repositories/${RIEL.id}/field-guide/${HEAD_SHA}/index.html`,
      `http://panel.test/api/repositories/${RIEL.id}/field-guide/${HEAD_SHA}/${cap()}/index.html`,
    ]) {
      const prefix = base.slice(0, base.lastIndexOf("/") + 1);
      expect(new URL("internals.html", base).href).toBe(`${prefix}internals.html`);
      expect(new URL("screens/a.webp", base).href).toBe(`${prefix}screens/a.webp`);
    }
  });

  it("TC-223-26 an incoming query is ignored; ref is always the route SHA", async () => {
    const h = routeHarness();
    serveAll(h);
    const res = await h.get("index.html", { query: "?ref=main" });
    expect(res.status).toBe(200);
    expect(h.k.gh.calls[0]?.url).toBe(contentsUrl("index.html"));
  });
});

// ----------------------------------------------------------- header matrix

describe("TC-223-18 / TC-223-22 / TC-223-25 headers and bodies on every status", () => {
  it("each handler status carries H; bodies are FG_* codes with no sentinel", async () => {
    const sentinels = [TOKEN, ARN, INSTALLATION, UPSTREAM_SENTINEL];
    const failWith = (err: unknown) => stubReader(async () => Promise.reject(err));
    const cases: { name: string; h: RouteHarness; path: string[]; o?: object; status: number }[] = [
      {
        name: "200",
        h: routeHarness({ reader: stubReader(async () => new Uint8Array([1])) }),
        path: ["index.html"],
        status: 200,
      },
      { name: "401", h: routeHarness({ session: false }), path: ["index.html"], status: 401 },
      { name: "404 id", h: routeHarness(), path: ["index.html"], o: { id: "abc" }, status: 404 },
      { name: "404 sha", h: routeHarness(), path: ["index.html"], o: { sha: "HEAD" }, status: 404 },
      { name: "404 path", h: routeHarness(), path: ["..", "x.html"], status: 404 },
      {
        name: "404 absent",
        h: routeHarness({ reader: failWith(new NotPresentError()) }),
        path: ["index.html"],
        status: 404,
      },
      {
        name: "413",
        h: routeHarness({ reader: failWith(new TooLargeError(9, 1)) }),
        path: ["index.html"],
        status: 413,
      },
      { name: "415", h: routeHarness(), path: ["a.exe"], status: 415 },
      {
        name: "500",
        h: routeHarness({ reader: failWith(new Error(`x ${TOKEN} ${ARN}`)) }),
        path: ["index.html"],
        status: 500,
      },
      {
        name: "502",
        h: routeHarness({ reader: failWith(new UpstreamError("UPSTREAM_SERVER", 500)) }),
        path: ["index.html"],
        status: 502,
      },
    ];
    for (const c of cases) {
      const res = await c.h.get(c.path, c.o);
      expect(res.status, c.name).toBe(c.status);
      expectHeaders(res, { ok: c.status === 200 });
      if (c.status !== 200) {
        const text = await res.text();
        expect(text, c.name).toMatch(ERROR_BODY);
        expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
        for (const s of sentinels) {
          expect(text).not.toContain(s);
          for (const [, v] of res.headers) expect(v).not.toContain(s);
        }
      }
    }
    for (const s of sentinels) expect(logs.all()).not.toContain(s);
  });

  it("GitHub 404 via the 422 path also carries H with no-store (TC-223-18 GitHub 422)", async () => {
    const h = routeHarness();
    serveFile(h, "index.html", statusResponder(422));
    const res = await h.get("index.html");
    expect(res.status).toBe(404);
    expectHeaders(res, { ok: false });
  });
});

// ------------------------------------------------------ D-39 font CORS

describe("TC-223-25 / D-39 Access-Control-Allow-Origin on capability font responses only", () => {
  const fontBytes = () => stubReader(async () => new Uint8Array([0x77, 0x4f, 0x46, 0x32]));

  it.each([
    ["fonts/a.woff2", "font/woff2"],
    ["fonts/a.woff", "font/woff"],
    ["fonts/A.WOFF2", "font/woff2"],
  ])("capability-authorised 200 for %s → ACAO * only, no credentials", async (file, type) => {
    const h = routeHarness({ reader: fontBytes(), session: false });
    const res = await h.get([cap(), ...file.split("/")]);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(type);
    expectFontCors(res);
    expect(res.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(res.headers.get("content-security-policy")).toBe(FIELD_GUIDE_CSP);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("capability-authorised 200 with a session cookie present still sends ACAO * (auth is the capability)", async () => {
    const h = routeHarness({ reader: fontBytes(), session: true });
    const res = await h.get([cap(), "fonts", "a.woff2"]);
    expect(res.status).toBe(200);
    expectFontCors(res);
  });

  it.each([
    "index.html",
    "style.css",
    "app.js",
    "a.mjs",
    "screens/a.webp",
    "a.png",
    "a.svg",
    "a.json",
    "a.md",
  ])("capability-authorised 200 for a non-font (%s) → no Access-Control-Allow-*", async (file) => {
    const h = routeHarness({ reader: fontBytes(), session: false });
    const res = await h.get([cap(), ...file.split("/")]);
    expect(res.status).toBe(200);
    expectNoCors(res);
  });

  it("session-authorised 200 for a font → no Access-Control-Allow-*", async () => {
    for (const file of ["a.woff2", "a.woff"]) {
      const h = routeHarness({ reader: fontBytes(), session: true });
      const res = await h.get(["fonts", file]);
      expect(res.status).toBe(200);
      expectNoCors(res);
    }
  });

  it.each(["a.ttf", "a.otf"])(
    "RKV TC-226-27 %s is outside the D-23 allowlist → 415 FG_TYPE with no Access-Control-Allow-*",
    async (file) => {
      const h = routeHarness({ reader: fontBytes(), session: false });
      const res = await h.get([cap(), "fonts", file]);
      expect(res.status).toBe(415);
      expectNoCors(res);
      expect(await res.text()).toBe("FG_TYPE");
    },
  );

  it("errors on a capability font path never carry Access-Control-Allow-*", async () => {
    const failWith = (err: unknown) => stubReader(async () => Promise.reject(err));
    const cases: [string, RouteHarness, string[], number][] = [
      ["401 expired", routeHarness({ session: false }), [cap(T - 7_200_000), "a.woff2"], 401],
      ["401 forged", routeHarness({ session: true }), ["~cap.forged", "a.woff2"], 401],
      ["404 path", routeHarness({ session: false }), [cap(), "..", "a.woff2"], 404],
      [
        "404 absent",
        routeHarness({ reader: failWith(new NotPresentError()), session: false }),
        [cap(), "a.woff2"],
        404,
      ],
      [
        "413",
        routeHarness({ reader: failWith(new TooLargeError(9, 1)), session: false }),
        [cap(), "a.woff2"],
        413,
      ],
      [
        "502",
        routeHarness({
          reader: failWith(new UpstreamError("UPSTREAM_SERVER", 500)),
          session: false,
        }),
        [cap(), "a.woff2"],
        502,
      ],
      [
        "500",
        routeHarness({ reader: failWith(new Error("boom")), session: false }),
        [cap(), "a.woff2"],
        500,
      ],
    ];
    for (const [name, h, path, status] of cases) {
      const res = await h.get(path);
      expect(res.status, name).toBe(status);
      expectNoCors(res);
    }
    // A valid capability, but the repository row is gone → 404.
    const gone = routeHarness({ session: false, rows: [] });
    const res = await gone.get([cap(), "a.woff2"]);
    expect(res.status).toBe(404);
    expectNoCors(res);
  });

  it("a hostile upstream ACAO / credentials header never passes through", async () => {
    const h = routeHarness({ session: false });
    h.k.gh.on(
      "GET",
      /\/contents\/docs\/field-guide\//,
      bytesResponder(new Uint8Array([1]), {
        "access-control-allow-origin": "https://evil.test",
        "access-control-allow-credentials": "true",
      }),
    );
    const res = await h.get([cap(), "fonts", "a.woff2"]);
    expect(res.status).toBe(200);
    expectFontCors(res);
  });
});

// -------------------------------------------------------------- capability

describe("TC-223-39 capability authorisation (spec §12.1, D-38, RF-09)", () => {
  it("(a) no session + valid capability → 200; no getClaims call; reader path has no ~cap.", async () => {
    const reader = stubReader(async () => new TextEncoder().encode("x"));
    const h = routeHarness({ reader, session: false });
    const res = await h.get([cap(), "screens", "a.webp"]);
    expect(res.status).toBe(200);
    expectHeaders(res, { ok: true, capability: true });
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(h.deps.getClaims).not.toHaveBeenCalled();
    expect(reader.readArtifact.mock.calls[0]?.[2]).toBe("docs/field-guide/screens/a.webp");
  });

  it("(a) through the real reader the GitHub URL never holds the capability", async () => {
    const h = routeHarness({ session: false });
    serveAll(h);
    const res = await h.get([cap(), "index.html"]);
    expect(res.status).toBe(200);
    expect(h.k.gh.calls[0]?.url).toBe(contentsUrl("index.html"));
    expect(h.k.gh.calls[0]?.url).not.toContain("cap");
  });

  it("(a) valid until the expiry instant, 401 from it on (exp > now)", async () => {
    const h = routeHarness({ session: false });
    serveAll(h);
    const c = cap(T);
    h.k.setNow(T + 3_599_999);
    expect((await h.get([c, "index.html"])).status).toBe(200);
    h.k.setNow(T + 3_600_000);
    await expectError(await h.get([c, "index.html"]), 401, "FG_CAPABILITY_INVALID", {
      capability: true,
    });
  });

  it.each([
    ["expired", () => cap(T - 3_600_000)],
    ["forged MAC", () => cap().slice(0, -2) + (cap().endsWith("AA") ? "BB" : "AA")],
    ["other repository", () => cap(T, "33333333-3333-4333-8333-333333333333")],
    ["other SHA", () => cap(T, RIEL.id, OTHER_SHA)],
    ["empty", () => "~cap."],
    ["garbage", () => "~cap.not-a-capability"],
    ["exp beyond the skew bound", () => `~cap.${SIGNER.mint(RIEL.id, HEAD_SHA, T + 61_000)}`],
  ])(
    "(b) no session + %s capability → 401 FG_CAPABILITY_INVALID, no reader call",
    async (_l, make) => {
      const reader = stubReader(async () => new Uint8Array());
      const h = routeHarness({ reader, session: false });
      await expectError(await h.get([make(), "index.html"]), 401, "FG_CAPABILITY_INVALID", {
        capability: true,
      });
      expect(reader.readArtifact).not.toHaveBeenCalled();
      expect(h.deps.findRepository).not.toHaveBeenCalled();
    },
  );

  it("(c) session, no capability → 200 with CORP same-origin", async () => {
    const h = routeHarness();
    serveAll(h);
    const res = await h.get("index.html");
    expect(res.status).toBe(200);
    expectHeaders(res, { ok: true, capability: false });
  });

  it("(d) session + forged or expired capability → 401 FG_CAPABILITY_INVALID (RF-09 pinned)", async () => {
    for (const c of ["~cap.forged", cap(T - 7_200_000)]) {
      const h = routeHarness();
      serveAll(h);
      await expectError(await h.get([c, "index.html"]), 401, "FG_CAPABILITY_INVALID", {
        capability: true,
      });
      expect(h.k.gh.calls).toHaveLength(0);
    }
  });

  it("(e) capability followed by `..` → 404 per §6.1.1; nothing read", async () => {
    const reader = stubReader(async () => new Uint8Array());
    const h = routeHarness({ reader, session: false });
    await expectError(await h.get([cap(), "..", "x"]), 404, "FG_NOT_FOUND", { capability: true });
    await expectError(await h.get([cap(), "%2e%2e", "x.html"]), 404, "FG_NOT_FOUND", {
      capability: true,
    });
    await expectError(await h.get([cap()]), 404, "FG_NOT_FOUND", { capability: true });
    expect(reader.readArtifact).not.toHaveBeenCalled();
  });

  it("a capability for the repository does not unlock an archived repository", async () => {
    const h = routeHarness({
      rows: [{ ...ROW, archived_at: "2026-11-01T00:00:00Z" }],
      session: false,
    });
    await expectError(await h.get([cap(), "index.html"]), 404, "FG_NOT_FOUND", {
      capability: true,
    });
  });

  it("a capability on a non-UUID id or bad SHA is invalid (it cannot verify)", async () => {
    const h = routeHarness({ session: false });
    await expectError(
      await h.get([cap(), "index.html"], { id: "abc" }),
      401,
      "FG_CAPABILITY_INVALID",
      {
        capability: true,
      },
    );
    await expectError(
      await h.get([cap(), "index.html"], { sha: "HEAD" }),
      401,
      "FG_CAPABILITY_INVALID",
      { capability: true },
    );
  });

  it("an upper-case repository id verifies against its lower-case form", async () => {
    const h = routeHarness({ session: false });
    serveAll(h);
    const res = await h.get([cap(), "index.html"], { id: RIEL.id.toUpperCase() });
    expect(res.status).toBe(200);
  });

  it("a `~cap.` segment after the first is a literal folder, not a capability", async () => {
    const reader = stubReader(async () => new TextEncoder().encode("x"));
    const h = routeHarness({ reader });
    const res = await h.get(["x", cap(), "index.html"]);
    expect(res.status).toBe(200);
    expectHeaders(res, { ok: true, capability: false });
    expect(reader.readArtifact.mock.calls[0]?.[2]).toBe(`docs/field-guide/x/${cap()}/index.html`);
  });

  it("missing key fails closed: a capability is never accepted; sessions still work", async () => {
    const h = routeHarness({ signer: null, session: false });
    serveAll(h);
    await expectError(await h.get([cap(), "index.html"]), 401, "FG_CAPABILITY_INVALID", {
      capability: true,
    });
    const withSession = routeHarness({ signer: null });
    serveAll(withSession);
    expect((await withSession.get("index.html")).status).toBe(200);
  });
});

describe("logging (spec §12.1, §13)", () => {
  it("records auth: capability | session and never the capability or the path", async () => {
    const h = routeHarness({ session: false });
    serveAll(h);
    const c = cap();
    await h.get([c, "secret-name.html"]);
    await h.get(["~cap.forged-token-value", "index.html"]);
    const withSession = routeHarness();
    serveAll(withSession);
    await withSession.get("index.html");
    const lines = logs.lines
      .filter((l) => l.text.startsWith("[field-guide] "))
      .map((l) => JSON.parse(l.text.slice("[field-guide] ".length)) as Record<string, unknown>);
    expect(lines.map((l) => l.auth)).toEqual(["capability", "capability", "session"]);
    expect(lines.map((l) => l.status)).toEqual([200, 401, 200]);
    const all = logs.all();
    expect(all).not.toContain(c.slice("~cap.".length));
    expect(all).not.toContain(c.split(".").pop() as string);
    expect(all).not.toContain("forged-token-value");
    expect(all).not.toContain("secret-name");
    for (const l of lines) expect(Object.keys(l)).not.toContain("capability");
  });
});
