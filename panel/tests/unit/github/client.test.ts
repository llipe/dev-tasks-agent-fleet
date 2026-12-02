import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GITHUB_TIMEOUT_MS,
  createGithubClient,
  encodePathSegments,
  readBodyCapped,
  repoApiPath,
  upstreamErrorFor,
  type TokenSource,
} from "@/lib/github/client";
import { CredentialError, TokenScopeError, UpstreamError } from "@/lib/github/errors";
import type { TokenRepository } from "@/lib/github/app-token";
import { createGithubFake, hangUntilAborted, jsonResponse } from "../../helpers/github-fake";

// S-221 (#515) — the GitHub `fetch` wrapper (spec §9; AC5): 10 s timeout per
// call, `X-GitHub-Api-Version: 2022-11-28`, raw/sha/json Accept, a token from
// `tokenFor()`, no retry, no redirect follow, and errors that carry a code
// only. TC-221-08, TC-221-27, TC-221-29 (client half); helper tables.

const TOKEN = "ghs_FAKEtoken0000000000000000000000000000";
const RIEL: TokenRepository = {
  id: "11111111-1111-4111-8111-111111111111",
  installation_id: "22222222-2222-4222-8222-222222222222",
  full_name: "llipe/riel",
};

function tokens(): TokenSource & {
  tokenFor: ReturnType<typeof vi.fn>;
  invalidate: ReturnType<typeof vi.fn>;
} {
  return { tokenFor: vi.fn(async () => TOKEN), invalidate: vi.fn() };
}

async function rejectionOf(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error("expected a rejection");
}

const text = (res: Response) => res.text();

describe("createGithubClient", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends GET with the token, API version, the requested Accept and no redirect follow", async () => {
    const gh = createGithubFake();
    gh.on("GET", /./, async () => new Response("ok"));
    const client = createGithubClient({ tokens: tokens(), fetch: gh.fetch });

    await client.get(RIEL, "/repos/llipe/riel/contents/x?ref=1", "raw", text);
    await client.get(RIEL, "/repos/llipe/riel/commits/main", "sha", text);
    await client.get(RIEL, "/repos/llipe/riel/compare/a...b", "json", text);

    expect(gh.calls.map((c) => c.headers.accept)).toEqual([
      "application/vnd.github.raw",
      "application/vnd.github.sha",
      "application/vnd.github+json",
    ]);
    for (const call of gh.calls) {
      expect(call.method).toBe("GET");
      expect(call.url.startsWith("https://api.github.com/repos/llipe/riel/")).toBe(true);
      expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(call.headers["x-github-api-version"]).toBe("2022-11-28");
      expect(call.redirect).toBe("manual");
      expect(call.body).toBeUndefined();
    }
  });

  it("refuses a path outside /repos/ before any I/O", async () => {
    const gh = createGithubFake();
    const t = tokens();
    const client = createGithubClient({ tokens: t, fetch: gh.fetch });
    await expect(client.get(RIEL, "/app/installations", "json", text)).rejects.toThrow(TypeError);
    await expect(client.get(RIEL, "https://evil.test/repos/x", "json", text)).rejects.toThrow(
      TypeError,
    );
    expect(gh.calls).toHaveLength(0);
    expect(t.tokenFor).not.toHaveBeenCalled();
  });

  it("passes token errors through unchanged and makes no request", async () => {
    for (const err of [new CredentialError("TOKEN_MINT_DENIED", 401), new TokenScopeError()]) {
      const gh = createGithubFake();
      const client = createGithubClient({
        tokens: { tokenFor: async () => Promise.reject(err) },
        fetch: gh.fetch,
      });
      expect(await rejectionOf(client.get(RIEL, "/repos/llipe/riel/x", "json", text))).toBe(err);
      expect(gh.calls).toHaveLength(0);
    }
  });

  it("TC-221-08 a network rejection → Upstream UPSTREAM_NETWORK, exactly one fetch", async () => {
    const gh = createGithubFake();
    gh.on("GET", /./, async () => {
      throw new TypeError("fetch failed");
    });
    const client = createGithubClient({ tokens: tokens(), fetch: gh.fetch });
    const err = await rejectionOf(client.get(RIEL, "/repos/llipe/riel/x", "json", text));
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as UpstreamError).code).toBe("UPSTREAM_NETWORK");
    expect(gh.calls).toHaveLength(1);
  });

  it("TC-221-08 / TC-221-27 a hang is aborted at exactly 10 s → UPSTREAM_TIMEOUT, no retry", async () => {
    vi.useFakeTimers();
    const gh = createGithubFake();
    let signal: AbortSignal | undefined;
    gh.on("GET", /./, (call, s) => {
      signal = s;
      return hangUntilAborted()(call, s);
    });
    const client = createGithubClient({ tokens: tokens(), fetch: gh.fetch });
    const pending = rejectionOf(client.get(RIEL, "/repos/llipe/riel/x", "json", text));

    await vi.advanceTimersByTimeAsync(GITHUB_TIMEOUT_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);

    const err = await pending;
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as UpstreamError).code).toBe("UPSTREAM_TIMEOUT");
    expect(gh.calls).toHaveLength(1);
  });

  it("the timeout also covers reading the body", async () => {
    vi.useFakeTimers();
    const gh = createGithubFake();
    gh.on("GET", /./, async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(3));
          // never closes
        },
      });
      return new Response(body);
    });
    const client = createGithubClient({ tokens: tokens(), fetch: gh.fetch });
    const pending = rejectionOf(
      client.get(RIEL, "/repos/llipe/riel/x", "raw", (res, signal) =>
        readBodyCapped(res, 100, signal),
      ),
    );
    await vi.advanceTimersByTimeAsync(GITHUB_TIMEOUT_MS);
    const err = await pending;
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as UpstreamError).code).toBe("UPSTREAM_TIMEOUT");
  });

  it("clears its timer after a normal answer", async () => {
    vi.useFakeTimers();
    const gh = createGithubFake();
    gh.on("GET", /./, async () => new Response("ok"));
    const client = createGithubClient({ tokens: tokens(), fetch: gh.fetch });
    await client.get(RIEL, "/repos/llipe/riel/x", "json", text);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("TC-221-29 a fetch error carrying the request headers leaks no token", async () => {
    const gh = createGithubFake();
    gh.on("GET", /./, async (call) => {
      const err = new Error(`boom ${JSON.stringify(call.headers)}`);
      Object.assign(err, { headers: call.headers });
      throw err;
    });
    const client = createGithubClient({ tokens: tokens(), fetch: gh.fetch });
    const err = (await rejectionOf(client.get(RIEL, "/repos/llipe/riel/x", "json", text))) as Error;
    const dump = `${err.message} ${err.stack ?? ""} ${JSON.stringify(err)} ${String(Object.keys(err))}`;
    expect(dump).not.toContain(TOKEN);
    expect(dump.toLowerCase()).not.toContain("authorization");
    expect("cause" in err).toBe(false);
  });

  it("a handler's own Upstream or token error is rethrown unchanged", async () => {
    const gh = createGithubFake();
    gh.on("GET", /./, async () => new Response("x"));
    const client = createGithubClient({ tokens: tokens(), fetch: gh.fetch });
    const own = new UpstreamError("UPSTREAM_MALFORMED", 200);
    expect(
      await rejectionOf(
        client.get(RIEL, "/repos/llipe/riel/x", "json", async () => {
          throw own;
        }),
      ),
    ).toBe(own);
  });

  it("a 401 invalidates the cached token for that repository (no retry)", async () => {
    const gh = createGithubFake();
    gh.on("GET", /./, async () => jsonResponse(401, { message: "Bad credentials" }));
    const t = tokens();
    const client = createGithubClient({ tokens: t, fetch: gh.fetch });
    const status = await client.get(RIEL, "/repos/llipe/riel/x", "json", async (res) => res.status);
    expect(status).toBe(401);
    expect(t.invalidate).toHaveBeenCalledWith(RIEL.id);
    expect(gh.calls).toHaveLength(1);
  });

  it("a non-401 answer leaves the token alone", async () => {
    const gh = createGithubFake();
    gh.on("GET", /./, async () => jsonResponse(403, { message: "Forbidden" }));
    const t = tokens();
    const client = createGithubClient({ tokens: t, fetch: gh.fetch });
    await client.get(RIEL, "/repos/llipe/riel/x", "json", async (res) => res.status);
    expect(t.invalidate).not.toHaveBeenCalled();
  });
});

describe("upstreamErrorFor", () => {
  const cases: [number, Record<string, string>, string][] = [
    [401, {}, "UPSTREAM_UNAUTHORIZED"],
    [403, {}, "UPSTREAM_FORBIDDEN"],
    [403, { "retry-after": "60" }, "UPSTREAM_RATE_LIMITED"],
    [403, { "x-ratelimit-remaining": "0" }, "UPSTREAM_RATE_LIMITED"],
    [429, {}, "UPSTREAM_RATE_LIMITED"],
    [500, {}, "UPSTREAM_SERVER"],
    [502, {}, "UPSTREAM_SERVER"],
    [503, {}, "UPSTREAM_SERVER"],
    [302, { location: "https://elsewhere.test/" }, "UPSTREAM_STATUS"],
    [409, {}, "UPSTREAM_STATUS"],
  ];
  for (const [status, headers, code] of cases) {
    it(`${status} ${JSON.stringify(headers)} → ${code}`, () => {
      const err = upstreamErrorFor(new Response(null, { status, headers }));
      expect(err).toBeInstanceOf(UpstreamError);
      expect(err.code).toBe(code);
      expect(err.status).toBe(status);
    });
  }
});

describe("readBodyCapped", () => {
  it("returns a body exactly at the cap (inclusive)", async () => {
    const out = await readBodyCapped(new Response(new Uint8Array(10)), 10);
    expect(out).toEqual({ kind: "ok", bytes: new Uint8Array(10) });
  });

  it("returns an empty body as 0 bytes", async () => {
    const out = await readBodyCapped(new Response(null, { status: 200 }), 10);
    expect(out.kind).toBe("ok");
    expect(out.kind === "ok" && out.bytes.byteLength).toBe(0);
  });

  it("refuses on Content-Length > cap without reading the body", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += 1;
          controller.enqueue(new Uint8Array(1));
        },
      },
      { highWaterMark: 0 },
    );
    const res = new Response(body, { headers: { "content-length": "11" } });
    const out = await readBodyCapped(res, 10);
    expect(out).toEqual({ kind: "too_large", observedBytes: 11 });
    expect(pulled).toBe(0);
  });

  it("stops a stream at most one chunk past the cap and cancels it", async () => {
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(4));
      },
      cancel() {
        cancelled = true;
      },
    });
    const out = await readBodyCapped(new Response(body), 10);
    expect(out).toEqual({ kind: "too_large", observedBytes: 12 });
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(4);
  });

  it("rejects a non-integer or negative cap", async () => {
    await expect(readBodyCapped(new Response("x"), -1)).rejects.toThrow(RangeError);
    await expect(readBodyCapped(new Response("x"), 1.5)).rejects.toThrow(RangeError);
  });
});

describe("repoApiPath and encodePathSegments", () => {
  it("builds /repos/{owner}/{name} from full_name", () => {
    expect(repoApiPath("llipe/riel")).toBe("/repos/llipe/riel");
    expect(repoApiPath("llipe/dev-tasks.agent_fleet")).toBe("/repos/llipe/dev-tasks.agent_fleet");
  });

  it("refuses a malformed full_name with CredentialError REPOSITORY_NAME_INVALID", () => {
    for (const bad of [
      "riel",
      "a/b/c",
      "llipe/..",
      "llipe/.",
      "../riel",
      "llipe/ri el",
      "llipe/r?x",
    ]) {
      expect(() => repoApiPath(bad), bad).toThrow(CredentialError);
    }
  });

  it("encodes each segment, keeps '/', refuses dot and empty segments", () => {
    expect(encodePathSegments("release/v2")).toBe("release/v2");
    expect(encodePathSegments("docs/field-guide/a b#?%.html")).toBe(
      "docs/field-guide/a%20b%23%3F%25.html",
    );
    expect(encodePathSegments("feat/é")).toBe("feat/%C3%A9");
    for (const bad of ["", "a//b", "/a", "a/", "../x", "a/./b", "a/.."]) {
      expect(encodePathSegments(bad), bad).toBeNull();
    }
  });
});
