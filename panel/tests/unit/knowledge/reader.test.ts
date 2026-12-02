import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIELD_GUIDE_FILE_CAP_BYTES, GRAPH_CAP_BYTES } from "@/lib/knowledge/caps";
import { NotPresentError, TooLargeError } from "@/lib/knowledge/errors";
import { GITHUB_TIMEOUT_MS } from "@/lib/github/client";
import { UpstreamError } from "@/lib/github/errors";
import { hangUntilAborted, type Responder } from "../../helpers/github-fake";
import {
  FLEET,
  GUIDE_SHA,
  HEAD_SHA,
  OTHER_SHA,
  RECORDED_HEAD_SHA,
  RIEL,
  T,
  TOKEN,
  UPSTREAM_SENTINEL,
  bytesResponder,
  captureLogs,
  knowledgeHarness,
  shaResponder,
  statusResponder,
} from "../../helpers/knowledge-harness";
import type { LogCapture } from "../../helpers/log-capture";

// S-221 (#515) — `resolveHead` and `readArtifact` (spec §8.2, §6.1; D-25).
// L2 with the shared GitHub `fetch` fake (D-29). TC-221-01…13, -27…30, -32.

const HEAD_URL = /\/repos\/llipe\/riel\/commits\/trunk$/;
const CONTENTS = /\/repos\/llipe\/riel\/contents\//;
const GUIDE = "docs/field-guide/index.html";
const WEBP = "docs/field-guide/screens/a.webp";
// A WebP header (RIFF....WEBPVP8 ) followed by binary bytes, including 0x00 and 0xff.
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0xff, 0xfe,
]);

let logs: LogCapture;

beforeEach(() => {
  logs = captureLogs();
});

afterEach(() => {
  logs.restore();
  vi.useRealTimers();
});

async function rejectionOf(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error("expected a rejection");
}

describe("resolveHead", () => {
  it("TC-221-01 uses the stored default_branch, returns the SHA, and caches it", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", HEAD_URL, shaResponder());

    expect(await t.reader.resolveHead(RIEL)).toBe(RECORDED_HEAD_SHA);
    expect(await t.reader.resolveHead(RIEL)).toBe(RECORDED_HEAD_SHA);

    expect(t.gh.calls).toHaveLength(1);
    expect(t.gh.calls[0].url).toBe("https://api.github.com/repos/llipe/riel/commits/trunk");
    expect(t.gh.calls[0].headers.accept).toBe("application/vnd.github.sha");
    expect(t.gh.callsTo("GET", /\/commits\/main$/)).toHaveLength(0);
  });

  it("TC-221-02 hit at +59,999 ms, miss at +60,000 ms; per-repository isolation", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", HEAD_URL, shaResponder(HEAD_SHA));
    t.gh.on(
      "GET",
      /\/repos\/llipe\/dev-tasks-agent-fleet\/commits\/main$/,
      shaResponder(OTHER_SHA),
    );

    await t.reader.resolveHead(RIEL);
    t.setNow(T + 1_000);
    expect(await t.reader.resolveHead(FLEET)).toBe(OTHER_SHA);
    expect(t.gh.calls).toHaveLength(2);

    t.setNow(T + 59_999);
    await t.reader.resolveHead(RIEL);
    expect(t.gh.callsTo("GET", HEAD_URL)).toHaveLength(1);

    t.setNow(T + 60_000);
    await t.reader.resolveHead(RIEL);
    expect(t.gh.callsTo("GET", HEAD_URL)).toHaveLength(2);
  });

  it("TC-221-03 a branch with '/' reaches GitHub intact; its 404 is Upstream HEAD_UNRESOLVED", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", /\/commits\//, statusResponder(404));
    const repo = { ...RIEL, default_branch: "release/v2" };
    const err = await rejectionOf(t.reader.resolveHead(repo));
    expect(t.gh.calls[0].url).toBe("https://api.github.com/repos/llipe/riel/commits/release/v2");
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as UpstreamError).code).toBe("HEAD_UNRESOLVED");
    expect((err as UpstreamError).status).toBe(404);
    expect(err).not.toBeInstanceOf(NotPresentError);
  });

  it("TC-221-32 a 422 on the HEAD lookup is Upstream HEAD_UNRESOLVED, not NotPresent", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", HEAD_URL, statusResponder(422));
    const err = await rejectionOf(t.reader.resolveHead(RIEL));
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as UpstreamError).code).toBe("HEAD_UNRESOLVED");
  });

  it("other HEAD failures keep their Upstream code and are not cached", async () => {
    const t = knowledgeHarness(logs);
    const cases: [number, string][] = [
      [401, "UPSTREAM_UNAUTHORIZED"],
      [403, "UPSTREAM_FORBIDDEN"],
      [429, "UPSTREAM_RATE_LIMITED"],
      [500, "UPSTREAM_SERVER"],
    ];
    for (const [status, code] of cases) {
      t.gh.on("GET", HEAD_URL, statusResponder(status));
      const err = await rejectionOf(t.reader.resolveHead(RIEL));
      expect(err).toBeInstanceOf(UpstreamError);
      expect((err as UpstreamError).code).toBe(code);
    }
    expect(t.gh.calls).toHaveLength(cases.length);
  });

  it("a body that is not a 40-hex SHA is Upstream UPSTREAM_MALFORMED", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", HEAD_URL, shaResponder(`<html>${UPSTREAM_SENTINEL}</html>`));
    const err = await rejectionOf(t.reader.resolveHead(RIEL));
    expect((err as UpstreamError).code).toBe("UPSTREAM_MALFORMED");
    expect(String(err)).not.toContain(UPSTREAM_SENTINEL);
  });

  it("a branch with a dot or empty segment is refused without a request", async () => {
    const t = knowledgeHarness(logs);
    for (const branch of ["../../app", "a/./b", "", "a//b"]) {
      const err = await rejectionOf(t.reader.resolveHead({ ...RIEL, default_branch: branch }));
      expect((err as UpstreamError).code).toBe("HEAD_UNRESOLVED");
    }
    expect(t.gh.calls).toHaveLength(0);
  });

  it("concurrent first calls share one request", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", HEAD_URL, shaResponder(HEAD_SHA));
    const [a, b] = await Promise.all([t.reader.resolveHead(RIEL), t.reader.resolveHead(RIEL)]);
    expect([a, b]).toEqual([HEAD_SHA, HEAD_SHA]);
    expect(t.gh.calls).toHaveLength(1);
  });
});

describe("readArtifact", () => {
  it("TC-221-04 reads raw contents at ref=sha and returns the exact bytes", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", CONTENTS, bytesResponder(WEBP_BYTES));
    const bytes = await t.reader.readArtifact(RIEL, HEAD_SHA, WEBP, FIELD_GUIDE_FILE_CAP_BYTES);
    expect(Array.from(bytes)).toEqual(Array.from(WEBP_BYTES));
    expect(t.gh.calls[0].url).toBe(
      `https://api.github.com/repos/llipe/riel/contents/docs/field-guide/screens/a.webp?ref=${HEAD_SHA}`,
    );
    expect(t.gh.calls[0].headers.accept).toBe("application/vnd.github.raw");
  });

  it("encodes each path segment; no user character reaches the query string", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", CONTENTS, bytesResponder(new Uint8Array(1)));
    await t.reader.readArtifact(RIEL, HEAD_SHA, "docs/field-guide/a b&x=1#?.html", 10);
    const url = new URL(t.gh.calls[0].url);
    expect(url.pathname).toBe(
      "/repos/llipe/riel/contents/docs/field-guide/a%20b%26x%3D1%23%3F.html",
    );
    expect(url.search).toBe(`?ref=${HEAD_SHA}`);
    expect(url.hash).toBe("");
  });

  it("TC-221-05 a 404 is NotPresent", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", CONTENTS, statusResponder(404));
    expect(await rejectionOf(t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10))).toBeInstanceOf(
      NotPresentError,
    );
  });

  it("TC-221-06 401, 403, 429, 500, 502, 503 are Upstream; 429 is UPSTREAM_RATE_LIMITED", async () => {
    for (const status of [401, 403, 429, 500, 502, 503]) {
      const t = knowledgeHarness(logs);
      t.gh.on("GET", CONTENTS, statusResponder(status));
      const err = await rejectionOf(t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10));
      expect(err, String(status)).toBeInstanceOf(UpstreamError);
      expect(err).not.toBeInstanceOf(NotPresentError);
      expect((err as UpstreamError).status).toBe(status);
      if (status === 429) expect((err as UpstreamError).code).toBe("UPSTREAM_RATE_LIMITED");
      expect(String((err as Error).message)).not.toContain(UPSTREAM_SENTINEL);
    }
  });

  it("TC-221-07 a 422 (SHA not in the repository) is NotPresent", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", CONTENTS, statusResponder(422));
    expect(await rejectionOf(t.reader.readArtifact(RIEL, OTHER_SHA, GUIDE, 10))).toBeInstanceOf(
      NotPresentError,
    );
  });

  it("TC-221-08 a network rejection and a hang are Upstream, one fetch each, hang aborted at 10 s", async () => {
    const net = knowledgeHarness(logs);
    net.gh.on("GET", CONTENTS, async () => {
      throw new TypeError("fetch failed");
    });
    const e1 = await rejectionOf(net.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10));
    expect((e1 as UpstreamError).code).toBe("UPSTREAM_NETWORK");
    expect(net.gh.calls).toHaveLength(1);

    vi.useFakeTimers();
    const hang = knowledgeHarness(logs);
    hang.gh.on("GET", CONTENTS, hangUntilAborted());
    const pending = rejectionOf(hang.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10));
    await vi.advanceTimersByTimeAsync(GITHUB_TIMEOUT_MS);
    const e2 = await pending;
    expect(e2).toBeInstanceOf(UpstreamError);
    expect((e2 as UpstreamError).code).toBe("UPSTREAM_TIMEOUT");
    expect(hang.gh.calls).toHaveLength(1);
  });

  it("TC-221-09 a streamed body of cap + 1 with no Content-Length is TooLarge, cancelled, not cached", async () => {
    const t = knowledgeHarness(logs);
    const cap = 1_000;
    let pulled = 0;
    let cancelled = false;
    t.gh.on("GET", CONTENTS, async () => {
      // An endless stream: only cancellation stops it.
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          controller.enqueue(new Uint8Array(300));
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(body, { status: 200 });
    });
    const err = await rejectionOf(t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, cap));
    expect(err).toBeInstanceOf(TooLargeError);
    expect((err as TooLargeError).capBytes).toBe(cap);
    expect((err as TooLargeError).bytes).toBeGreaterThan(cap);
    expect(cancelled).toBe(true);
    // 4 chunks of 300 cross 1,000; at most one more is pulled to refill the queue.
    expect(pulled).toBeLessThanOrEqual(5);

    await rejectionOf(t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, cap));
    expect(t.gh.calls).toHaveLength(2);
  });

  it("TC-221-10 Content-Length: cap + 1 is TooLarge without reading the body", async () => {
    const t = knowledgeHarness(logs);
    let read = false;
    t.gh.on("GET", CONTENTS, async () => {
      // highWaterMark 0: the stream pulls only when someone reads.
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            read = true;
            controller.enqueue(new Uint8Array(1));
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(body, {
        status: 200,
        headers: { "content-length": String(GRAPH_CAP_BYTES + 1) },
      });
    });
    const err = await rejectionOf(
      t.reader.readArtifact(RIEL, HEAD_SHA, "docs/graph/graph.json", GRAPH_CAP_BYTES),
    );
    expect(err).toBeInstanceOf(TooLargeError);
    expect((err as TooLargeError).bytes).toBe(GRAPH_CAP_BYTES + 1);
    expect(read).toBe(false);
  });

  it("TC-221-11 a body of exactly the cap and a 0-byte body both succeed and are cached", async () => {
    const t = knowledgeHarness(logs);
    const exact = new Uint8Array(FIELD_GUIDE_FILE_CAP_BYTES);
    exact[exact.length - 1] = 7;
    t.gh.on("GET", /\/contents\/docs\/field-guide\/big\.html/, bytesResponder(exact));
    t.gh.on(
      "GET",
      /\/contents\/docs\/field-guide\/empty\.css/,
      async () => new Response(null, { status: 200 }),
    );

    const big = await t.reader.readArtifact(
      RIEL,
      HEAD_SHA,
      "docs/field-guide/big.html",
      FIELD_GUIDE_FILE_CAP_BYTES,
    );
    const empty = await t.reader.readArtifact(
      RIEL,
      HEAD_SHA,
      "docs/field-guide/empty.css",
      FIELD_GUIDE_FILE_CAP_BYTES,
    );
    expect(big.byteLength).toBe(5_242_880);
    expect(big[big.length - 1]).toBe(7);
    expect(empty.byteLength).toBe(0);

    await t.reader.readArtifact(
      RIEL,
      HEAD_SHA,
      "docs/field-guide/big.html",
      FIELD_GUIDE_FILE_CAP_BYTES,
    );
    await t.reader.readArtifact(
      RIEL,
      HEAD_SHA,
      "docs/field-guide/empty.css",
      FIELD_GUIDE_FILE_CAP_BYTES,
    );
    expect(t.gh.calls).toHaveLength(2);
  });

  it("TC-221-12 a cache hit makes zero fetch calls and zero tokenFor calls", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", CONTENTS, bytesResponder(WEBP_BYTES));
    await t.reader.readArtifact(RIEL, HEAD_SHA, WEBP, 100);
    const fetches = t.gh.calls.length;
    const mints = t.tokens.tokenFor.mock.calls.length;
    const again = await t.reader.readArtifact(RIEL, HEAD_SHA, WEBP, 100);
    expect(Array.from(again)).toEqual(Array.from(WEBP_BYTES));
    expect(t.gh.calls.length).toBe(fetches);
    expect(t.tokens.tokenFor.mock.calls.length).toBe(mints);
  });

  it("TC-221-13 varying repository, then sha, then path is a miss each time", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", /\/contents\//, bytesResponder(new Uint8Array(3)));
    await t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10);
    await t.reader.readArtifact(FLEET, HEAD_SHA, GUIDE, 10);
    await t.reader.readArtifact(RIEL, OTHER_SHA, GUIDE, 10);
    await t.reader.readArtifact(RIEL, HEAD_SHA, "docs/field-guide/other.html", 10);
    expect(t.gh.calls).toHaveLength(4);
  });

  it("a cached body larger than a later, smaller cap is TooLarge with no fetch", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", CONTENTS, bytesResponder(new Uint8Array(50)));
    await t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 100);
    const err = await rejectionOf(t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 49));
    expect(err).toBeInstanceOf(TooLargeError);
    expect(t.gh.calls).toHaveLength(1);
  });

  it("a body within the caller cap but over the cache total is served and not cached", async () => {
    const t = knowledgeHarness(logs, { cacheCapBytes: 10 });
    t.gh.on("GET", CONTENTS, bytesResponder(new Uint8Array(11)));
    expect((await t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 100)).byteLength).toBe(11);
    await t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 100);
    expect(t.gh.calls).toHaveLength(2);
  });

  it("a malformed sha or a path outside the artifact folders is NotPresent with no request", async () => {
    const t = knowledgeHarness(logs);
    const cases: [string, string][] = [
      ["main", GUIDE],
      [HEAD_SHA.toUpperCase(), GUIDE],
      [HEAD_SHA.slice(0, 39), GUIDE],
      [HEAD_SHA, "README.md"],
      [HEAD_SHA, "docs/field-guide/../../.env"],
      [HEAD_SHA, "docs/field-guide/"],
      [HEAD_SHA, "docs/field-guide"],
      [HEAD_SHA, "docs/graphs/x.json"],
    ];
    for (const [sha, path] of cases) {
      expect(
        await rejectionOf(t.reader.readArtifact(RIEL, sha, path, 10)),
        `${sha} ${path}`,
      ).toBeInstanceOf(NotPresentError);
    }
    expect(t.gh.calls).toHaveLength(0);
    expect(t.tokens.tokenFor).not.toHaveBeenCalled();
  });
});

describe("TC-221-27 every GitHub request carries the API version and a 10 s abort", () => {
  it("HEAD, contents, commits and compare", async () => {
    vi.useFakeTimers();
    const t = knowledgeHarness(logs);
    const signals: AbortSignal[] = [];
    const record =
      (respond: Responder): Responder =>
      (call, signal) => {
        if (signal) signals.push(signal);
        return respond(call, signal);
      };
    t.gh.on("GET", HEAD_URL, record(shaResponder(HEAD_SHA)));
    t.gh.on("GET", CONTENTS, record(bytesResponder(new Uint8Array(1))));
    t.gh.on("GET", /\/commits\?path=/, record(hangUntilAborted()));

    await t.reader.resolveHead(RIEL);
    await t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10);
    const pending = rejectionOf(t.reader.staleness(RIEL, HEAD_SHA));
    await vi.advanceTimersByTimeAsync(GITHUB_TIMEOUT_MS - 1);
    expect(signals.at(-1)?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signals.at(-1)?.aborted).toBe(true);
    await pending;

    expect(signals).toHaveLength(3);
    expect(t.gh.calls).toHaveLength(3);
    for (const call of t.gh.calls) {
      expect(call.headers["x-github-api-version"]).toBe("2022-11-28");
    }
  });
});

describe("TC-221-28 one structured log line per fetch, nothing secret", () => {
  it("hit, miss, 404, 500 and too-large", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", /\/contents\/docs\/field-guide\/index\.html/, bytesResponder(new Uint8Array(5)));
    t.gh.on("GET", /\/contents\/docs\/field-guide\/missing\.html/, statusResponder(404));
    t.gh.on("GET", /\/contents\/docs\/graph\/graph\.json/, statusResponder(500));
    t.gh.on("GET", /\/contents\/docs\/field-guide\/huge\.png/, bytesResponder(new Uint8Array(20)));

    await t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10); // miss
    await t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10); // hit
    await rejectionOf(t.reader.readArtifact(RIEL, HEAD_SHA, "docs/field-guide/missing.html", 10));
    await rejectionOf(t.reader.readArtifact(RIEL, HEAD_SHA, "docs/graph/graph.json", 10));
    await rejectionOf(t.reader.readArtifact(RIEL, HEAD_SHA, "docs/field-guide/huge.png", 10));

    const events = t.events();
    expect(events).toHaveLength(5);
    for (const e of events) {
      expect(Object.keys(e).sort()).toEqual(
        ["bytes", "cacheHit", "event", "outcome", "pathClass", "repoId", "sha"].sort(),
      );
      expect(e.event).toBe("artifact_read");
      expect(e.repoId).toBe(RIEL.id);
      expect(e.sha).toBe(HEAD_SHA.slice(0, 7));
      expect(["guide", "graph"]).toContain(e.pathClass);
    }
    expect(events.map((e) => [e.outcome, e.cacheHit, e.bytes, e.pathClass])).toEqual([
      ["ok", false, 5, "guide"],
      ["ok", true, 5, "guide"],
      ["NOT_PRESENT", false, 0, "guide"],
      ["UPSTREAM_SERVER", false, 0, "graph"],
      ["TOO_LARGE", false, 20, "guide"],
    ]);

    const all = t.logs.all();
    expect(all).not.toContain(TOKEN);
    expect(all.toLowerCase()).not.toContain("authorization");
    expect(all).not.toContain(UPSTREAM_SENTINEL);
    expect(all).not.toContain("index.html");
    expect(all).not.toContain("missing.html");
    expect(all).not.toContain(HEAD_SHA);
  });

  it("success lines are info; failures are warn, never error", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", /\/contents\/docs\/field-guide\/index\.html/, bytesResponder(new Uint8Array(1)));
    t.gh.on("GET", /\/contents\/docs\/field-guide\/x\.html/, statusResponder(503));
    await t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10);
    await rejectionOf(t.reader.readArtifact(RIEL, HEAD_SHA, "docs/field-guide/x.html", 10));
    const levels = t.logs.lines
      .filter((l) => l.text.startsWith("[knowledge] "))
      .map((l) => l.level);
    expect(levels).toEqual(["info", "warn"]);
  });

  it("HEAD resolution logs one line per call with the short SHA and cache flag", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", HEAD_URL, shaResponder(HEAD_SHA));
    await t.reader.resolveHead(RIEL);
    await t.reader.resolveHead(RIEL);
    expect(t.events()).toEqual([
      {
        event: "head_resolve",
        repoId: RIEL.id,
        sha: HEAD_SHA.slice(0, 7),
        outcome: "ok",
        cacheHit: false,
      },
      {
        event: "head_resolve",
        repoId: RIEL.id,
        sha: HEAD_SHA.slice(0, 7),
        outcome: "ok",
        cacheHit: true,
      },
    ]);
  });
});

describe("TC-221-30 only GET to api.github.com", () => {
  it("across HEAD, reads and staleness", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", HEAD_URL, shaResponder(HEAD_SHA));
    t.gh.on("GET", CONTENTS, bytesResponder(new Uint8Array(1)));
    t.gh.on("GET", /\/commits\?path=/, statusResponder(500));
    await t.reader.resolveHead(RIEL);
    await t.reader.readArtifact(RIEL, HEAD_SHA, GUIDE, 10);
    await rejectionOf(t.reader.staleness(RIEL, HEAD_SHA));
    expect(t.gh.calls.length).toBeGreaterThan(0);
    for (const call of t.gh.calls) {
      expect(call.method).toBe("GET");
      expect(new URL(call.url).origin).toBe("https://api.github.com");
    }
  });
});
