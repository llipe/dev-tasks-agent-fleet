import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { UpstreamError } from "@/lib/github/errors";
import {
  capabilitySignerFromEnv,
  createCapabilitySigner,
  deriveCapabilityKey,
  type CapabilitySigner,
} from "@/lib/knowledge/capability";
import { FIELD_GUIDE_CSP } from "@/lib/knowledge/csp";
import { NotPresentError, TooLargeError } from "@/lib/knowledge/errors";
import {
  createFieldGuideOpenHandler,
  createFieldGuideRouteHandler,
  type FieldGuideOpenDeps,
} from "@/lib/knowledge/field-guide";
import type { KnowledgeReader } from "@/lib/knowledge/reader";
import { guardKnowledgeRequest, type GuardRepository } from "@/lib/knowledge/route-guards";
import { compileProxyMatcher, extractProxyMatcher } from "../../helpers/next-matcher";
import {
  HEAD_SHA,
  OTHER_SHA,
  RIEL,
  T,
  bytesResponder,
  captureLogs,
  knowledgeHarness,
} from "../../helpers/knowledge-harness";
import type { LogCapture } from "../../helpers/log-capture";

// S-223 (#517) — qa-engineer completion-gate additions: security-negative cases for the
// D-38 capability URL that the developer suites leave implicit (spec §12.1, D-38).
//
//   QA-223-01 upstream response headers never reach the client: the type comes from the
//             extension allowlist only; no upstream CORS, cookie, CSP or disposition.
//   QA-223-02 a valid capability never appears in a response body, header or log line on
//             any handler outcome (200, 404, 413, 415, 500, 502, and 401 once expired).
//   QA-223-03 the skew bound at the route: exp = now + 3,660 accepted, + 3,661 rejected.
//   QA-223-04 a capability is bound to (repoId, sha) at the route: replay onto another
//             EXISTING repository or another sha of the same repository → 401, no lookup.
//   QA-223-05 missing key + valid session + capability segment → 401 FG_CAPABILITY_INVALID
//             (no silent fallback to the session).
//   QA-223-06 a verifier that throws is a 401 capability_invalid (guard never rethrows).
//   QA-223-07 the opener fails closed on an unexpected error (500, no Location) and only
//             ever redirects to a same-origin path for the stored id and the given sha.
//   QA-223-08 the env signer: a key removed after first use yields null (fail closed).
//   QA-223-09 the opener path stays behind the proxy matcher (it mints with a session).

const ROW: GuardRepository = { ...RIEL, archived_at: null, is_enabled: true };
const OTHER_ROW: GuardRepository = {
  id: "44444444-4444-4444-8444-444444444444",
  installation_id: RIEL.installation_id,
  full_name: "llipe/other",
  default_branch: "main",
  archived_at: null,
  is_enabled: true,
};
const SIGNER = createCapabilitySigner(deriveCapabilityKey("qa-negative-ikm"));

let logs: LogCapture;
beforeEach(() => {
  logs = captureLogs();
});
afterEach(() => {
  logs.restore();
});

function routeHarness(
  opts: {
    reader?: Pick<KnowledgeReader, "readArtifact">;
    signer?: CapabilitySigner | null;
    session?: boolean;
    now?: number;
  } = {},
) {
  const k = knowledgeHarness(logs);
  if (opts.now !== undefined) k.setNow(opts.now);
  const rows = new Map([ROW, OTHER_ROW].map((r) => [r.id, r]));
  const session = opts.session ?? false;
  const deps = {
    getClaims: vi.fn(async () =>
      session
        ? { data: { claims: { sub: "u" } }, error: null }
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
    get: (segments: string[], o: { id?: string; sha?: string } = {}) => {
      const id = o.id ?? RIEL.id;
      const sha = o.sha ?? HEAD_SHA;
      return handler(
        new Request(
          `http://panel.test/api/repositories/${id}/field-guide/${sha}/${segments
            .map(encodeURIComponent)
            .join("/")}`,
        ),
        { params: Promise.resolve({ id, sha, path: segments }) },
      );
    },
  };
}

const capOf = (at = T, repo = RIEL.id, sha = HEAD_SHA) => SIGNER.mint(repo, sha, at);

async function dump(res: Response): Promise<string> {
  const headers = [...res.headers].map(([k, v]) => `${k}: ${v}`).join("\n");
  return `${res.status}\n${headers}\n${await res.text()}`;
}

describe("QA-223-01 upstream headers never reach the client", () => {
  const HOSTILE = {
    "content-type": "text/html; charset=utf-8",
    "access-control-allow-origin": "*",
    "set-cookie": "sb-access-token=stolen; Path=/",
    "content-security-policy": "default-src *",
    "content-disposition": "attachment; filename=evil.html",
    "x-github-request-id": "UPSTREAM-REQ-ID-7f3a",
  };

  it.each([
    ["a.png", "image/png"],
    ["arch.svg", "image/svg+xml"],
    ["style.css", "text/css; charset=utf-8"],
    ["data.json", "application/json; charset=utf-8"],
  ])("%s with a hostile upstream answer → %s and only the D-23 set", async (file, type) => {
    for (const capability of [true, false]) {
      const h = routeHarness({ session: !capability });
      h.k.gh.on(
        "GET",
        /\/contents\/docs\/field-guide\//,
        bytesResponder(new Uint8Array([1, 2, 3]), HOSTILE),
      );
      const segments = capability ? [`~cap.${capOf()}`, file] : [file];
      const res = await h.get(segments);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(type);
      expect(res.headers.get("content-security-policy")).toBe(FIELD_GUIDE_CSP);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(res.headers.get("content-disposition")).toBeNull();
      expect(res.headers.get("x-github-request-id")).toBeNull();
      for (const [name] of res.headers) expect(name).not.toMatch(/^access-control-/);
      expect(res.headers.get("cross-origin-resource-policy")).toBe(
        capability ? "cross-origin" : "same-origin",
      );
    }
  });
});

describe("QA-223-02 a capability never leaks on any outcome", () => {
  const c = capOf();
  const mac = c.split(".")[1] as string;
  const outcomes: [string, string[], Pick<KnowledgeReader, "readArtifact">, number][] = [
    ["200", ["index.html"], { readArtifact: async () => new TextEncoder().encode("ok") }, 200],
    ["404 path", ["..", "x.html"], { readArtifact: async () => new Uint8Array() }, 404],
    ["415 type", ["x.exe"], { readArtifact: async () => new Uint8Array() }, 415],
    [
      "404 not present",
      ["index.html"],
      {
        readArtifact: async () => {
          throw new NotPresentError();
        },
      },
      404,
    ],
    [
      "413",
      ["index.html"],
      {
        readArtifact: async () => {
          throw new TooLargeError(6_000_000, 5_242_880);
        },
      },
      413,
    ],
    [
      "502",
      ["index.html"],
      {
        readArtifact: async () => {
          throw new UpstreamError("UPSTREAM_SERVER", 503);
        },
      },
      502,
    ],
    [
      "500",
      ["index.html"],
      {
        readArtifact: async () => {
          throw new Error(`boom ${c}`);
        },
      },
      500,
    ],
  ];

  it.each(outcomes)("%s", async (_label, rest, reader, status) => {
    const h = routeHarness({ reader });
    const res = await h.get([`~cap.${c}`, ...rest]);
    expect(res.status).toBe(status);
    const text = await dump(res);
    expect(text).not.toContain(mac);
    expect(logs.all()).not.toContain(mac);
    expect(logs.all()).toContain('"auth":"capability"');
  });

  it("401 once expired: neither the stale MAC nor its exp is echoed", async () => {
    const h = routeHarness({ now: T + 3_600_000 });
    const res = await h.get([`~cap.${c}`, "index.html"]);
    expect(res.status).toBe(401);
    const text = await dump(res);
    expect(text).not.toContain(mac);
    expect(logs.all()).not.toContain(mac);
    expect(logs.all()).not.toContain(c.split(".")[0] as string);
  });
});

describe("QA-223-03 clock-skew bound at the route", () => {
  it("exp = now + 3,660 is accepted; now + 3,661 is rejected", async () => {
    const reader = { readArtifact: vi.fn(async () => new TextEncoder().encode("x")) };
    // A capability minted 60 s / 61 s "in the future" (a fast peer machine).
    const atBound = SIGNER.mint(RIEL.id, HEAD_SHA, T + 60_000);
    const beyond = SIGNER.mint(RIEL.id, HEAD_SHA, T + 61_000);
    expect((await routeHarness({ reader }).get([`~cap.${atBound}`, "index.html"])).status).toBe(
      200,
    );
    expect((await routeHarness({ reader }).get([`~cap.${beyond}`, "index.html"])).status).toBe(401);
  });
});

describe("QA-223-04 replay across repositories and commits", () => {
  it("a capability for repo A on an existing repo B → 401, no lookup, no read", async () => {
    const reader = { readArtifact: vi.fn(async () => new Uint8Array()) };
    const h = routeHarness({ reader });
    const res = await h.get([`~cap.${capOf()}`, "index.html"], { id: OTHER_ROW.id });
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("FG_CAPABILITY_INVALID");
    expect(h.deps.findRepository).not.toHaveBeenCalled();
    expect(reader.readArtifact).not.toHaveBeenCalled();
  });

  it("a capability for sha X on sha Y of the same repository → 401", async () => {
    const reader = { readArtifact: vi.fn(async () => new Uint8Array()) };
    const h = routeHarness({ reader });
    const res = await h.get([`~cap.${capOf()}`, "index.html"], { sha: OTHER_SHA });
    expect(res.status).toBe(401);
    expect(reader.readArtifact).not.toHaveBeenCalled();
  });

  it("the MAC of repo A grafted onto repo B's exp → 401", async () => {
    const a = capOf(T, RIEL.id);
    const b = capOf(T + 1_000, OTHER_ROW.id);
    const grafted = `${b.split(".")[0]}.${a.split(".")[1]}`;
    const h = routeHarness();
    expect((await h.get([`~cap.${grafted}`, "index.html"], { id: OTHER_ROW.id })).status).toBe(401);
  });
});

describe("QA-223-05 missing key never falls back to the session", () => {
  it("session + capability segment + no signer → 401 FG_CAPABILITY_INVALID, nothing read", async () => {
    const reader = { readArtifact: vi.fn(async () => new Uint8Array()) };
    const h = routeHarness({ reader, signer: null, session: true });
    const res = await h.get([`~cap.${capOf()}`, "index.html"]);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("FG_CAPABILITY_INVALID");
    expect(h.deps.getClaims).not.toHaveBeenCalled();
    expect(reader.readArtifact).not.toHaveBeenCalled();
  });
});

describe("QA-223-06 a throwing verifier is a 401, never a 500 or a pass", () => {
  it("guardKnowledgeRequest maps a verifier exception to capability_invalid", async () => {
    const findRepository = vi.fn(async () => ROW);
    const getClaims = vi.fn(async () => ({ data: { claims: { sub: "u" } }, error: null }));
    const result = await guardKnowledgeRequest(
      { getClaims, findRepository },
      { id: RIEL.id, sha: HEAD_SHA },
      {
        capability: {
          value: "x",
          verify: () => {
            throw new Error("verifier exploded");
          },
        },
      },
    );
    expect(result).toEqual({ ok: false, status: 401, reason: "capability_invalid" });
    expect(findRepository).not.toHaveBeenCalled();
    expect(getClaims).not.toHaveBeenCalled();
  });
});

describe("QA-223-07 the opener fails closed and stays same-origin", () => {
  function opener(over: Partial<FieldGuideOpenDeps> = {}) {
    const deps: FieldGuideOpenDeps = {
      getClaims: async () => ({ data: { claims: { sub: "u" } }, error: null }),
      findRepository: async (id: string) => (id === RIEL.id ? ROW : null),
      capabilities: () => SIGNER,
      now: () => T,
      logger: logs.logger,
      ...over,
    };
    const handler = createFieldGuideOpenHandler(deps);
    return (query: string, id: string = RIEL.id, host = "panel.test") =>
      handler(new Request(`http://${host}/repositories/${id}/field-guide/open${query}`), {
        params: Promise.resolve({ id }),
      });
  }

  it("a repository lookup failure → 500 FG_INTERNAL, no Location, no-store", async () => {
    const open = opener({
      findRepository: async () => {
        throw new Error("db down");
      },
    });
    const res = await open(`?sha=${HEAD_SHA}`);
    expect(res.status).toBe(500);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("FG_INTERNAL");
    expect(logs.all()).not.toContain("db down");
  });

  it("a signer that throws on mint → 500, no Location", async () => {
    const open = opener({
      capabilities: () => ({
        mint: () => {
          throw new Error("mint exploded");
        },
        verify: () => false,
      }),
    });
    const res = await open(`?sha=${HEAD_SHA}`);
    expect(res.status).toBe(500);
    expect(res.headers.get("location")).toBeNull();
  });

  it("the Location is a same-origin path for the stored id and the given sha only", async () => {
    const open = opener();
    const res = await open(`?sha=${HEAD_SHA}`, RIEL.id, "evil.example");
    const location = res.headers.get("location") as string;
    expect(location.startsWith(`/api/repositories/${RIEL.id}/field-guide/${HEAD_SHA}/~cap.`)).toBe(
      true,
    );
    expect(location).not.toMatch(/^\/\/|^[a-z]+:/i);
    const c = (location.split("/").at(-2) as string).slice("~cap.".length);
    expect(SIGNER.verify(c, RIEL.id, HEAD_SHA, T)).toBe(true);
    expect(SIGNER.verify(c, RIEL.id, OTHER_SHA, T)).toBe(false);
    expect(SIGNER.verify(c, OTHER_ROW.id, HEAD_SHA, T)).toBe(false);
  });

  it.each([
    ["open redirect via sha", "?sha=//evil.example"],
    ["sha with a path", `?sha=${HEAD_SHA}/../../x`],
    ["sha with a trailing newline", `?sha=${HEAD_SHA}%0A`],
  ])("%s → 404, no Location", async (_l, query) => {
    const res = await opener()(query);
    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
  });
});

describe("QA-223-08 env signer fails closed after the key is removed", () => {
  it("a previously memoised signer is not returned once the key is unset or blank", () => {
    expect(capabilitySignerFromEnv({ SUPABASE_SERVICE_ROLE_KEY: "qa-ikm" })).not.toBeNull();
    expect(capabilitySignerFromEnv({})).toBeNull();
    expect(capabilitySignerFromEnv({ SUPABASE_SERVICE_ROLE_KEY: "\t\n" })).toBeNull();
  });
});

describe("QA-223-09 the opener path stays behind the proxy", () => {
  let isGated: (pathname: string) => boolean;
  beforeAll(async () => {
    isGated = compileProxyMatcher(await extractProxyMatcher()).isGated;
  });

  it.each([
    `/repositories/${RIEL.id}/field-guide/open`,
    `/repositories/${RIEL.id.toUpperCase()}/field-guide/open`,
    `/repositories/${RIEL.id}/field-guide/open/~cap.x`,
  ])("%s is gated", (path) => {
    expect(isGated(path)).toBe(true);
  });
});
