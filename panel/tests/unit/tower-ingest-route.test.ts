import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateTowerToken, type TowerTokenLookupRow } from "@/lib/tower/token";
import type { TowerApplyResult } from "@/lib/tower/queries";

// Layer 1 — S-223 (#491): `app/api/tower/ingest/route.ts` with the database
// replaced at the query-module boundary (the real `verifyTowerToken`, the real
// body reader and the real validator run).
//
// Test plan §3.5: TC-223-04 (the six 401 variants: identical body and header
// names), TC-223-12 (no body read before the token is verified), TC-223-21
// (no marker, token, secret or header in any output), EC-28 (no
// Content-Type check; every other method 405 without reading the body),
// CT-I-16 (GET and DELETE 405). Spec §6.1, §7, §12. D-23, D-51, D-54.

const FIXTURES = fileURLToPath(new URL("../fixtures/tower/", import.meta.url));
const REPO_ID = "0c9a7f1e-2b3d-4e5f-8a9b-0c1d2e3f4a5b";
const OTHER_ID = "0c9a7f1e-2b3d-4e5f-8a9b-0c1d2e3f4a5c";

const createServerClient = vi.fn(() => ({ fake: true }));
vi.mock("@/lib/supabase/server", () => ({ createServerClient }));

const rows = new Map<string, TowerTokenLookupRow>();
const lookup = vi.fn(async (publicId: string) => rows.get(publicId) ?? null);
const context = vi.fn<(id: string) => Promise<{ fullName: string; pushRetentionDays: number }>>(
  async () => ({ fullName: "llipe/riel", pushRetentionDays: 30 }),
);
const record = vi.fn(async () => "recorded" as const);
const apply = vi.fn(
  async (): Promise<TowerApplyResult> => ({
    outcome: "accepted",
    placedEvents: 0,
    ignoredEvents: 0,
  }),
);
vi.mock("@/lib/tower/queries", () => ({
  towerTokenVerifyDeps: () => ({ lookup, touch: async () => {} }),
  towerIngestStore: () => ({ context, record, apply }),
}));

const route = await import("@/app/api/tower/ingest/route");

const active = generateTowerToken();
const revoked = generateTowerToken();
const unknown = generateTowerToken();

function setRows(): void {
  rows.clear();
  rows.set(active.publicId, {
    tokenId: "t-active",
    repositoryId: REPO_ID,
    secretHash: active.secretHash,
    revokedAt: null,
    lastUsedAt: new Date().toISOString(),
  });
  rows.set(revoked.publicId, {
    tokenId: "t-revoked",
    repositoryId: OTHER_ID,
    secretHash: revoked.secretHash,
    revokedAt: "2026-11-30T00:00:00Z",
    lastUsedAt: null,
  });
}

const MARK = "QQMARKERQQ";

function body(over: Record<string, unknown> = {}): string {
  const raw = JSON.parse(readFileSync(`${FIXTURES}valid-snapshot.json`, "utf8")) as Record<
    string,
    unknown
  >;
  return JSON.stringify({
    ...raw,
    push_id: "6f1c2a9e-4b7d-4c3e-9a51-0000000000bb",
    sent_at: new Date(Date.now() - 60_000).toISOString(),
    branch: `${MARK}-branch`,
    sender: { cli_version: MARK, platform: MARK },
    ...over,
  });
}

/** A request whose body is a stream that records every pull. */
function tracked(method: string, text: string | null, headers: Record<string, string> = {}) {
  const state = { pulled: 0 };
  const init: RequestInit & { duplex?: string } = { method, headers };
  if (text !== null) {
    const data = new TextEncoder().encode(text);
    let done = false;
    init.body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          state.pulled += 1;
          if (done) return c.close();
          done = true;
          c.enqueue(data);
        },
      },
      { highWaterMark: 0 },
    );
    init.duplex = "half";
  }
  return { request: new Request("http://panel.test/api/tower/ingest", init), state };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const wrongSecret = `twr_${active.publicId}.${"B".repeat(43)}`;

const UNAUTHORIZED_VARIANTS: Array<[string, Record<string, string>]> = [
  ["no Authorization header", {}],
  ["`Bearer x`", { authorization: "Bearer x" }],
  ["lowercase `bearer` with a valid token", { authorization: `bearer ${active.token}` }],
  ["a well-formed token with an unknown id", bearer(unknown.token)],
  ["a revoked token", bearer(revoked.token)],
  ["the active id with a wrong secret", bearer(wrongSecret)],
];

let output: string[] = [];

beforeEach(() => {
  setRows();
  vi.clearAllMocks();
  output = [];
  const capture =
    () =>
    (...args: unknown[]) => {
      output.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
      return true;
    };
  for (const m of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, m).mockImplementation(capture());
  }
  vi.spyOn(process.stdout, "write").mockImplementation(capture() as never);
  vi.spyOn(process.stderr, "write").mockImplementation(capture() as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("S-223 route: authentication (D-23, D-54)", () => {
  it("TC-223-04 / TC-223-12: six 401 variants, identical bytes and header names, body never read", async () => {
    const seen: Array<{ text: string; headers: string[] }> = [];
    for (const [label, headers] of UNAUTHORIZED_VARIANTS) {
      const { request, state } = tracked("POST", body(), headers);
      const res = await route.POST(request);
      expect(res.status, label).toBe(401);
      expect(state.pulled, label).toBe(0);
      expect(request.bodyUsed, label).toBe(false);
      seen.push({ text: await res.text(), headers: [...res.headers.keys()].sort() });
    }
    expect(new Set(seen.map((s) => s.text))).toEqual(new Set(['{"status":"unauthorized"}']));
    expect(new Set(seen.map((s) => s.headers.join(",")))).toHaveProperty("size", 1);
    expect(context).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });

  it("CT-I-05 (unit): no header is 401 with content-type application/json", async () => {
    const res = await route.POST(tracked("POST", body()).request);
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("a malformed header makes no database call and creates no client (D-54)", async () => {
    await route.POST(tracked("POST", body(), { authorization: "Bearer x" }).request);
    expect(createServerClient).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("SN-05 (unit): a token in the query string or in the body grants nothing", async () => {
    const inQuery = new Request(`http://panel.test/api/tower/ingest?token=${active.token}`, {
      method: "POST",
      body: body(),
    });
    expect((await route.POST(inQuery)).status).toBe(401);
    const inBody = tracked("POST", body({ token: active.token }));
    expect((await route.POST(inBody.request)).status).toBe(401);
  });

  it("a valid token reaches the store with the token's repository id", async () => {
    const res = await route.POST(tracked("POST", body(), bearer(active.token)).request);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: "accepted", placed_events: 0, ignored_events: 0 });
    expect(context).toHaveBeenCalledWith(REPO_ID);
    expect(apply).toHaveBeenCalledWith(
      REPO_ID,
      expect.objectContaining({ repository: "llipe/riel" }),
    );
  });

  it("a configuration error after a well-formed header is 500 with the error name only", async () => {
    createServerClient.mockImplementationOnce(() => {
      throw Object.assign(new Error(`SUPABASE_URL ${MARK}`), { name: "SupabaseConfigError" });
    });
    const res = await route.POST(tracked("POST", body(), bearer(active.token)).request);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "error" });
    const all = output.join("\n");
    expect(all).toContain("SupabaseConfigError");
    expect(all).not.toContain(MARK);
  });
});

describe("S-223 route: methods and content type (D-51)", () => {
  it.each(["GET", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const)(
    "EC-28 / CT-I-16: %s is 405 with Allow: POST, with or without the token, body unread",
    async (method) => {
      // Next passes the request; the handler must not touch it.
      const handler = route[method] as (request: Request) => Promise<Response>;
      expect(typeof handler).toBe("function");
      for (const headers of [{}, bearer(active.token)]) {
        const withBody = method !== "GET" && method !== "HEAD";
        const { request, state } = tracked(method, withBody ? body() : null, headers);
        const res = await handler(request);
        expect(res.status).toBe(405);
        expect(res.headers.get("allow")).toBe("POST");
        expect(await res.text()).toBe("");
        expect(state.pulled).toBe(0);
      }
      expect(createServerClient).not.toHaveBeenCalled();
      expect(record).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["text/plain", { "content-type": "text/plain" }],
    ["no content type", {}],
    ["application/xml", { "content-type": "application/xml" }],
  ])("EC-28 (unit): a valid POST with %s is 202", async (_l, ct) => {
    const res = await route.POST(
      tracked("POST", body(), { ...bearer(active.token), ...ct }).request,
    );
    expect(res.status).toBe(202);
  });

  it("the route is never cached and runs on Node.js", () => {
    expect(route.dynamic).toBe("force-dynamic");
    expect(route.runtime).toBe("nodejs");
  });
});

describe("S-227 route: the 1 MiB cap with an honest Content-Length (TC-227-13, D-52)", () => {
  // Carried from S-223's audit: `new Request(url, { body })` sets no
  // Content-Length, so the boundary was only ever tested on the streamed path.
  // Here the header is set explicitly and is TRUE at both sizes.
  const MIB = 1_048_576;

  function padded(bytes: number): string {
    const text = body();
    const pad = bytes - Buffer.byteLength(text);
    expect(pad).toBeGreaterThan(0);
    return text + " ".repeat(pad);
  }

  it("exactly 1,048,576 bytes with Content-Length: 1048576 is read and accepted", async () => {
    const text = padded(MIB);
    expect(Buffer.byteLength(text)).toBe(MIB);
    const { request, state } = tracked("POST", text, {
      ...bearer(active.token),
      "content-length": String(MIB),
    });
    expect(request.headers.get("content-length")).toBe("1048576");
    const res = await route.POST(request);
    expect(res.status).toBe(202);
    expect(state.pulled).toBeGreaterThan(0);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("1,048,577 bytes with Content-Length: 1048577 is 413 before any read", async () => {
    const text = padded(MIB + 1);
    expect(Buffer.byteLength(text)).toBe(MIB + 1);
    const { request, state } = tracked("POST", text, {
      ...bearer(active.token),
      "content-length": String(MIB + 1),
    });
    expect(request.headers.get("content-length")).toBe("1048577");
    const res = await route.POST(request);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ status: "too_large", limit_bytes: MIB });
    // Refused on the declared length: the stream was never pulled.
    expect(state.pulled).toBe(0);
    expect(request.bodyUsed).toBe(false);
    expect(record).toHaveBeenCalledWith(REPO_ID, {
      outcome: "rejected_size",
      pushId: null,
      kind: null,
    });
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("S-223 route: nothing secret in any output (TC-223-21)", () => {
  it("drives 202, 200, six 401s, 403, 405, 413, 422 and 500 without leaking", async () => {
    const responses: string[] = [];
    const run = async (r: Response) => {
      responses.push(`${r.status} ${await r.text()}`);
    };
    await run(await route.POST(tracked("POST", body(), bearer(active.token)).request));
    apply.mockResolvedValueOnce({ outcome: "duplicate" });
    await run(await route.POST(tracked("POST", body(), bearer(active.token)).request));
    for (const [, headers] of UNAUTHORIZED_VARIANTS) {
      await run(await route.POST(tracked("POST", body(), headers).request));
    }
    await run(
      await route.POST(
        tracked("POST", body({ repository: "llipe/other" }), bearer(active.token)).request,
      ),
    );
    await run(await route.GET());
    await run(
      await route.POST(
        tracked("POST", body({ pad: MARK.repeat(120_000) }), bearer(active.token)).request,
      ),
    );
    await run(
      await route.POST(
        tracked("POST", body({ contract_version: 2 }), bearer(active.token)).request,
      ),
    );
    await run(await route.POST(tracked("POST", `{"x":"${MARK}"`, bearer(active.token)).request));
    apply.mockRejectedValueOnce(new Error(`${MARK} ${active.token}`));
    await run(await route.POST(tracked("POST", body(), bearer(active.token)).request));

    expect(responses.map((r) => Number(r.slice(0, 3)))).toEqual([
      202, 200, 401, 401, 401, 401, 401, 401, 403, 405, 413, 422, 422, 500,
    ]);
    const secret = active.token.split(".")[1]!;
    const everything = [...responses, ...output].join("\n");
    for (const needle of [
      MARK,
      active.token,
      secret,
      "Bearer",
      "twr_",
      revoked.token,
      wrongSecret,
    ]) {
      expect(everything).not.toContain(needle);
    }
    // One log line per POST, each a JSON object tagged `tower_ingest`.
    const lines = output.filter((l) => l.includes("tower_ingest"));
    expect(lines).toHaveLength(13);
  });
});
