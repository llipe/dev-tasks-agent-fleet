import { generateKeyPairSync, verify as cryptoVerify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAppJwt,
  checkTokenScope,
  createAppTokenProvider,
  mintRequestBody,
  type InstallationCredentials,
  type TokenRepository,
} from "@/lib/github/app-token";
import { CredentialError, TokenScopeError, UpstreamError } from "@/lib/github/errors";
import {
  createGithubFake,
  deferredResponder,
  hangUntilAborted,
  jsonResponse,
  type GithubFake,
  type RecordedCall,
} from "../../helpers/github-fake";
import { createSecretsFake, type SecretsFake } from "../../helpers/secrets-fake";
import { captureLogs, type LogCapture } from "../../helpers/log-capture";

// S-220 (#514) — read-only, single-repository installation token minting.
// Test plan §4.5 (TC-220-01…26). Story mapping T-220-01…10 → TC-220-01…24.
// L1 cases call the pure helpers; L2 cases drive `tokenFor` with a fake
// Secrets Manager reader, the shared GitHub `fetch` fake and an injected clock.

// ----------------------------------------------------------------- sentinels

const TOKEN = "ghs_FAKEtoken0000000000000000000000000000";
const PEM_HEADER = "-----BEGIN RSA PRIVATE KEY-----";
const ARN =
  "arn:aws:secretsmanager:us-east-1:000000000000:secret:test/GITHUB_APP_PRIVATE_KEY-AbCdEf";
const GITHUB_INSTALLATION_ID = 987654321;
const APP_ID = 4687256;
const UPSTREAM_SENTINEL = "UPSTREAM_SENTINEL_7f3a";
const T = Date.parse("2026-12-01T12:00:00Z");
const MIN = 60_000;
const MINT_URL = `https://api.github.com/app/installations/${GITHUB_INSTALLATION_ID}/access_tokens`;
const MINT_PATTERN = /\/app\/installations\/\d+\/access_tokens$/;

const { privateKey: PEM, publicKey: PUBLIC_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const { publicKey: OTHER_PUBLIC_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const RECORDED_RESPONSE = JSON.parse(
  readFileSync(
    join(__dirname, "..", "..", "fixtures", "github", "access-token-response.json"),
    "utf8",
  ),
) as Record<string, unknown>;

const RIEL: TokenRepository = {
  id: "11111111-1111-4111-8111-111111111111",
  installation_id: "22222222-2222-4222-8222-222222222222",
  full_name: "llipe/riel",
};

function repo(id: string, fullName: string): TokenRepository {
  return { id, installation_id: RIEL.installation_id, full_name: fullName };
}

const INSTALLATION: InstallationCredentials = {
  installation_id: GITHUB_INSTALLATION_ID,
  app_id: APP_ID,
  private_key_secret_arn: ARN,
};

// --------------------------------------------------------------- JWT helpers

function decodeSegment(seg: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(seg, "base64url").toString("utf8")) as Record<string, unknown>;
}

function verifyJwt(jwt: string, publicKey: string): boolean {
  const [h, p, s] = jwt.split(".");
  return cryptoVerify(
    "RSA-SHA256",
    Buffer.from(`${h}.${p}`),
    publicKey,
    Buffer.from(s, "base64url"),
  );
}

// ------------------------------------------------------------------ harness

function tokenNumber(n: number): string {
  return n === 1 ? TOKEN : `${TOKEN.slice(0, -String(n).length)}${n}`;
}

/** A mint responder built from the recorded shape, echoing the requested repository. */
function mintResponder(
  clock: () => number,
  opts: { ttlMs?: number; mutate?: (body: Record<string, unknown>) => void } = {},
) {
  let n = 0;
  return async (call: RecordedCall) => {
    n += 1;
    const requested = (JSON.parse(call.body ?? "{}") as { repositories?: string[] })
      .repositories?.[0];
    const body = structuredClone(RECORDED_RESPONSE);
    body.token = tokenNumber(n);
    body.expires_at = new Date(clock() + (opts.ttlMs ?? 60 * MIN)).toISOString();
    const repos = body.repositories as Array<Record<string, unknown>>;
    repos[0].name = requested;
    repos[0].full_name = `llipe/${requested}`;
    opts.mutate?.(body);
    return jsonResponse(201, body);
  };
}

interface Harness {
  tokenFor: (r: TokenRepository) => Promise<string>;
  invalidate: (repositoryId: string) => void;
  gh: GithubFake;
  secrets: SecretsFake;
  logs: LogCapture;
  readInstallation: ReturnType<typeof vi.fn>;
  setNow: (ms: number) => void;
  now: () => number;
}

let logs: LogCapture;

function setup(
  opts: {
    installation?: InstallationCredentials | null;
    ttlMs?: number;
    mutate?: (body: Record<string, unknown>) => void;
    timeoutMs?: number;
  } = {},
): Harness {
  let current = T;
  const now = () => current;
  const gh = createGithubFake();
  gh.on("POST", MINT_PATTERN, mintResponder(now, { ttlMs: opts.ttlMs, mutate: opts.mutate }));
  const secrets = createSecretsFake({ [ARN]: PEM });
  const installation = opts.installation === undefined ? INSTALLATION : opts.installation;
  const readInstallation = vi.fn(async () => installation);
  const provider = createAppTokenProvider({
    readInstallation,
    secrets,
    fetch: gh.fetch,
    now,
    logger: logs.logger,
    timeoutMs: opts.timeoutMs,
  });
  return {
    tokenFor: (r) => provider.tokenFor(r),
    invalidate: (id) => provider.invalidate(id),
    gh,
    secrets,
    logs,
    readInstallation,
    setNow: (ms) => {
      current = ms;
    },
    now,
  };
}

async function rejectionOf(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected a rejection");
}

/** Every surface of an error a log line or a response could expose. */
function errorSurfaces(err: Error): string {
  const cause = (err as { cause?: unknown }).cause;
  return [
    err.message,
    err.stack ?? "",
    String(cause ?? ""),
    cause instanceof Error ? `${cause.message}\n${cause.stack ?? ""}` : "",
    JSON.stringify(err),
    JSON.stringify(Object.getOwnPropertyNames(err).map((k) => [k, String((err as never)[k])])),
  ].join("\n");
}

beforeEach(() => {
  logs = captureLogs();
});

afterEach(() => {
  logs.restore();
});

// ====================================================================== L1

describe("buildAppJwt (L1)", () => {
  it("TC-220-01 signs RS256 with iat = now−60, exp = now+540, iss = app_id", () => {
    const jwt = buildAppJwt(PEM, APP_ID, T);
    const [header, payload] = jwt.split(".").map((s, i) => (i < 2 ? decodeSegment(s) : s)) as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(payload).toEqual({ iat: T / 1000 - 60, exp: T / 1000 + 540, iss: String(APP_ID) });
    expect(verifyJwt(jwt, PUBLIC_KEY)).toBe(true);
  });

  it("TC-220-01 uses whole seconds when the clock has milliseconds", () => {
    const payload = decodeSegment(buildAppJwt(PEM, APP_ID, T + 999).split(".")[1]);
    expect(payload.iat).toBe(T / 1000 - 60);
    expect(payload.exp).toBe(T / 1000 + 540);
  });

  it("TC-220-02 does not verify under another key, and the header is never none/HS256", () => {
    const jwt = buildAppJwt(PEM, APP_ID, T);
    expect(verifyJwt(jwt, OTHER_PUBLIC_KEY)).toBe(false);
    const header = decodeSegment(jwt.split(".")[0]);
    expect(header.alg).not.toBe("none");
    expect(header.alg).not.toBe("HS256");
    expect(jwt.split(".")[2].length).toBeGreaterThan(0);
  });
});

describe("checkTokenScope (L1)", () => {
  const ok = () => ({
    permissions: { contents: "read", metadata: "read" },
    repositories: [{ name: "riel", full_name: "llipe/riel" }],
  });

  it("TC-220-03 accepts exactly contents:read + metadata:read and one matching repository", () => {
    expect(() => checkTokenScope(ok(), "llipe/riel")).not.toThrow();
  });

  it.each([
    ["issues: read", { issues: "read" }],
    ["pull_requests: write", { pull_requests: "write" }],
  ])("TC-220-04 rejects an extra permission (%s)", (_l, extra) => {
    const body = ok();
    Object.assign(body.permissions, extra);
    expect(() => checkTokenScope(body, "llipe/riel")).toThrow(TokenScopeError);
  });

  it.each([
    ["contents: write", { contents: "write", metadata: "read" }],
    ["metadata: write", { contents: "read", metadata: "write" }],
    ["administration: read", { contents: "read", metadata: "read", administration: "read" }],
  ])("TC-220-05 rejects a broader grant (%s)", (_l, permissions) => {
    expect(() => checkTokenScope({ ...ok(), permissions }, "llipe/riel")).toThrow(TokenScopeError);
  });

  it.each<[string, unknown]>([
    ["missing permissions", { repositories: ok().repositories }],
    ["missing metadata", { ...ok(), permissions: { contents: "read" } }],
    ["permissions not an object", { ...ok(), permissions: "read" }],
    ["permissions an array", { ...ok(), permissions: ["contents", "metadata"] }],
    ["missing repositories", { permissions: ok().permissions }],
    ["empty repositories", { ...ok(), repositories: [] }],
    [
      "two entries, both matching",
      {
        ...ok(),
        repositories: [
          { name: "riel", full_name: "llipe/riel" },
          { name: "riel", full_name: "llipe/riel" },
        ],
      },
    ],
    [
      "entry naming another repository",
      { ...ok(), repositories: [{ name: "x", full_name: "llipe/x" }] },
    ],
    [
      "repository_selection all without a list",
      { permissions: ok().permissions, repository_selection: "all" },
    ],
    ["null body", null],
    ["array body", []],
    ["string body", "token"],
  ])("TC-220-06 rejects %s", (_l, body) => {
    expect(() => checkTokenScope(body, "llipe/riel")).toThrow(TokenScopeError);
  });

  it("TC-220-24 accepts the recorded GitHub response shape (CT-03), reading full_name", () => {
    expect(() => checkTokenScope(structuredClone(RECORDED_RESPONSE), "llipe/riel")).not.toThrow();
  });

  it.each(["LLIPE/Riel", "llipe/RIEL"])(
    "TC-220-25 compares full_name case-insensitively (%s)",
    (fullName) => {
      const body = { ...ok(), repositories: [{ name: "riel", full_name: fullName }] };
      expect(() => checkTokenScope(body, "llipe/riel")).not.toThrow();
    },
  );

  it.each<[string, Record<string, unknown>]>([
    ["same name, other owner", { name: "riel", full_name: "other/riel" }],
    ["name only", { name: "riel" }],
    ["trailing space", { name: "riel", full_name: "llipe/riel " }],
    ["prefix match", { name: "riel2", full_name: "llipe/riel2" }],
    ["non-string full_name", { name: "riel", full_name: 7 }],
  ])("TC-220-26 rejects %s", (_l, entry) => {
    expect(() => checkTokenScope({ ...ok(), repositories: [entry] }, "llipe/riel")).toThrow(
      TokenScopeError,
    );
  });

  it("TokenScopeError carries a code only", () => {
    const err = (() => {
      try {
        checkTokenScope({ token: TOKEN, permissions: { contents: "write" } }, "llipe/riel");
      } catch (e) {
        return e as TokenScopeError;
      }
      throw new Error("expected a throw");
    })();
    expect(err.code).toBe("TOKEN_SCOPE_REJECTED");
    expect(errorSurfaces(err)).not.toContain(TOKEN);
  });
});

// ====================================================================== L2

describe("tokenFor (L2)", () => {
  // TC-220-21: across every L2 case, no log line carries the token, a JWT, a
  // PEM line or the ARN.
  let harness: Harness | null = null;

  afterEach(() => {
    const all = logs.all();
    expect(all).not.toContain(TOKEN.slice(0, 20));
    expect(all).not.toContain(PEM_HEADER);
    expect(all).not.toContain(PEM.split("\n")[1]);
    expect(all).not.toContain(ARN);
    expect(all).not.toContain(UPSTREAM_SENTINEL);
    for (const call of harness?.gh.calls ?? []) {
      const jwt = call.headers.authorization?.replace(/^Bearer /, "");
      if (jwt) expect(all).not.toContain(jwt);
    }
    harness = null;
  });

  function h(opts?: Parameters<typeof setup>[0]): Harness {
    harness = setup(opts);
    return harness;
  }

  it("TC-220-07 mints with the GitHub installation id, a Bearer JWT and the exact body", async () => {
    const t = h();
    await expect(t.tokenFor(RIEL)).resolves.toBe(TOKEN);

    expect(t.readInstallation).toHaveBeenCalledWith(RIEL.installation_id);
    expect(t.secrets.calls).toEqual([ARN]);
    expect(t.gh.calls).toHaveLength(1);
    const call = t.gh.calls[0];
    expect(call.method).toBe("POST");
    expect(call.url).toBe(MINT_URL);
    expect(call.url).not.toContain(RIEL.installation_id);
    expect(call.body).toBe(
      '{"repositories":["riel"],"permissions":{"contents":"read","metadata":"read"}}',
    );
    expect(call.headers.accept).toBe("application/vnd.github+json");
    expect(call.headers["x-github-api-version"]).toBe("2022-11-28");
    expect(call.headers["content-type"]).toBe("application/json");
    expect(call.redirect).toBe("manual");
    const jwt = call.headers.authorization.replace(/^Bearer /, "");
    expect(verifyJwt(jwt, PUBLIC_KEY)).toBe(true);
    expect(decodeSegment(jwt.split(".")[1])).toEqual({
      iat: T / 1000 - 60,
      exp: T / 1000 + 540,
      iss: String(APP_ID),
    });
  });

  it("FR-7: the request body constant is read-only and single-repository", () => {
    expect(mintRequestBody("riel")).toBe(
      '{"repositories":["riel"],"permissions":{"contents":"read","metadata":"read"}}',
    );
  });

  it("TC-220-08 a second call inside the window makes no POST and no GetSecretValue", async () => {
    const t = h();
    await t.tokenFor(RIEL);
    t.setNow(T + 30 * MIN);
    await expect(t.tokenFor(RIEL)).resolves.toBe(TOKEN);
    expect(t.gh.calls).toHaveLength(1);
    expect(t.secrets.calls).toHaveLength(1);
  });

  it("invalidate drops only that repository's token; the next call mints (S-221, 401 on a read)", async () => {
    const t = h();
    const other = repo("33333333-3333-4333-8333-333333333333", "llipe/other");
    const first = await t.tokenFor(RIEL);
    const otherToken = await t.tokenFor(other);
    expect(t.gh.calls).toHaveLength(2);

    t.invalidate(RIEL.id);
    const second = await t.tokenFor(RIEL);
    expect(second).not.toBe(first);
    await expect(t.tokenFor(other)).resolves.toBe(otherToken);
    expect(t.gh.calls).toHaveLength(3);
    // The key cache is untouched: one GetSecretValue for the whole test.
    expect(t.secrets.calls).toHaveLength(1);
  });

  it("invalidate on a repository with no cached token is a no-op", () => {
    const t = h();
    expect(() => t.invalidate("unknown")).not.toThrow();
    expect(t.gh.calls).toHaveLength(0);
  });

  it("TC-220-09 refreshes when now ≥ expires_at − 300 s (boundary pinned)", async () => {
    const t = h();
    await t.tokenFor(RIEL); // expires_at = T + 3600 s
    const expiresAt = T + 60 * MIN;
    t.setNow(expiresAt - 300_000 - 1);
    await expect(t.tokenFor(RIEL)).resolves.toBe(TOKEN);
    expect(t.gh.calls).toHaveLength(1);
    t.setNow(expiresAt - 300_000);
    await expect(t.tokenFor(RIEL)).resolves.toBe(tokenNumber(2));
    expect(t.gh.calls).toHaveLength(2);
  });

  it("TC-220-10 a token that already expires within 5 min is returned once, never reused", async () => {
    const t = h({ ttlMs: 4 * MIN });
    await expect(t.tokenFor(RIEL)).resolves.toBe(TOKEN);
    await expect(t.tokenFor(RIEL)).resolves.toBe(tokenNumber(2));
    expect(t.gh.calls).toHaveLength(2);
  });

  it("TC-220-11 the PEM cache lasts 1 h (expired at ≥ 60 min)", async () => {
    const t = h({ ttlMs: 4 * MIN }); // every call re-mints
    await t.tokenFor(RIEL);
    expect(t.secrets.calls).toHaveLength(1);
    t.setNow(T + 59 * MIN);
    await t.tokenFor(RIEL);
    expect(t.secrets.calls).toHaveLength(1);
    t.setNow(T + 60 * MIN);
    await t.tokenFor(RIEL);
    expect(t.secrets.calls).toHaveLength(2);
    expect(t.gh.calls).toHaveLength(3);
  });

  it("TC-220-12 a cached PEM keeps serving when Secrets Manager fails, until its hour ends", async () => {
    const t = h({ ttlMs: 4 * MIN });
    await t.tokenFor(RIEL);
    const awsErr = Object.assign(new Error(`denied for ${ARN}`), {
      name: "AccessDeniedException",
      $metadata: { httpStatusCode: 400, requestId: "req-1" },
    });
    t.secrets.failWith = awsErr;
    t.setNow(T + 30 * MIN);
    await expect(t.tokenFor(RIEL)).resolves.toBe(tokenNumber(2));
    t.setNow(T + 60 * MIN);
    const err = await rejectionOf(t.tokenFor(RIEL));
    expect(err).toBeInstanceOf(CredentialError);
    expect((err as CredentialError).code).toBe("INSTALLATION_KEY_UNAVAILABLE");
    expect(errorSurfaces(err)).not.toContain(ARN);
    expect(t.gh.calls).toHaveLength(2);
    // ADR-009: the allowlisted AWS fields reach the log line, the message does not.
    expect(logs.all()).toContain("aws_error=AccessDeniedException");
  });

  it("TC-220-13 a null private_key_secret_arn is a CredentialError with no AWS or GitHub call", async () => {
    const t = h({ installation: { ...INSTALLATION, private_key_secret_arn: null } });
    const err = await rejectionOf(t.tokenFor(RIEL));
    expect(err).toBeInstanceOf(CredentialError);
    expect((err as CredentialError).code).toBe("INSTALLATION_KEY_MISSING");
    expect(t.secrets.calls).toHaveLength(0);
    expect(t.gh.calls).toHaveLength(0);
  });

  it("TC-220-14 no installation row is a CredentialError with no POST", async () => {
    const t = h({ installation: null });
    const err = await rejectionOf(t.tokenFor(RIEL));
    expect(err).toBeInstanceOf(CredentialError);
    expect((err as CredentialError).code).toBe("INSTALLATION_NOT_FOUND");
    expect(t.gh.calls).toHaveLength(0);
  });

  it.each<[string, Partial<InstallationCredentials>]>([
    ["installation_id 0", { installation_id: 0 }],
    ["app_id not an integer", { app_id: 1.5 }],
    ["empty ARN", { private_key_secret_arn: "" }],
  ])("an unusable installation row (%s) is a CredentialError", async (_l, patch) => {
    const t = h({ installation: { ...INSTALLATION, ...patch } });
    const err = await rejectionOf(t.tokenFor(RIEL));
    expect(err).toBeInstanceOf(CredentialError);
    expect(t.gh.calls).toHaveLength(0);
  });

  it("an unparseable PEM is a CredentialError and is not cached", async () => {
    const t = h();
    t.secrets.getSecretString = async (id: string) => {
      t.secrets.calls.push(id);
      return "not a key";
    };
    const first = await rejectionOf(t.tokenFor(RIEL));
    expect(first).toBeInstanceOf(CredentialError);
    expect((first as CredentialError).code).toBe("INSTALLATION_KEY_INVALID");
    await rejectionOf(t.tokenFor(RIEL));
    expect(t.secrets.calls).toHaveLength(2);
    expect(t.gh.calls).toHaveLength(0);
  });

  it("TC-220-15 an over-scoped grant is discarded: TokenScopeError, never cached, logged once by code", async () => {
    const t = h({
      mutate: (b) => {
        b.token = TOKEN;
        b.permissions = { contents: "write", metadata: "read" };
      },
    });
    for (let i = 1; i <= 2; i += 1) {
      const err = await rejectionOf(t.tokenFor(RIEL));
      expect(err).toBeInstanceOf(TokenScopeError);
      expect((err as TokenScopeError).code).toBe("TOKEN_SCOPE_REJECTED");
      expect(errorSurfaces(err)).not.toContain(TOKEN);
      const errorLines = logs.lines.filter((l) => l.level === "error");
      expect(errorLines).toHaveLength(i);
      expect(errorLines[i - 1].text).toContain("TOKEN_SCOPE_REJECTED");
    }
    expect(t.gh.calls).toHaveLength(2);
  });

  it("a 2xx without a usable token or expires_at is an UpstreamError", async () => {
    const t = h({
      mutate: (b) => {
        delete b.token;
      },
    });
    const err = await rejectionOf(t.tokenFor(RIEL));
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as UpstreamError).code).toBe("TOKEN_MINT_MALFORMED");

    const t2 = h({
      mutate: (b) => {
        b.expires_at = "not a date";
      },
    });
    const err2 = await rejectionOf(t2.tokenFor(RIEL));
    expect((err2 as UpstreamError).code).toBe("TOKEN_MINT_MALFORMED");
    expect(errorSurfaces(err2)).not.toContain(TOKEN);
  });

  describe("TC-220-16 mint failure classes (spec §8.1; RF-07)", () => {
    const body = { message: `Bad credentials ${UPSTREAM_SENTINEL}` };
    const cases: Array<
      [string, () => Promise<Response>, typeof CredentialError | typeof UpstreamError, string]
    > = [
      ["401", async () => jsonResponse(401, body), CredentialError, "TOKEN_MINT_DENIED"],
      ["403", async () => jsonResponse(403, body), CredentialError, "TOKEN_MINT_DENIED"],
      ["404", async () => jsonResponse(404, body), CredentialError, "TOKEN_MINT_DENIED"],
      ["422", async () => jsonResponse(422, body), CredentialError, "TOKEN_MINT_INVALID"],
      ["500", async () => jsonResponse(500, body), UpstreamError, "TOKEN_MINT_UPSTREAM"],
      [
        "502",
        async () => new Response(UPSTREAM_SENTINEL, { status: 502 }),
        UpstreamError,
        "TOKEN_MINT_UPSTREAM",
      ],
      ["503", async () => jsonResponse(503, body), UpstreamError, "TOKEN_MINT_UPSTREAM"],
      [
        "302 (redirect not followed)",
        async () =>
          new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
        UpstreamError,
        "TOKEN_MINT_UPSTREAM",
      ],
      // RF-07: rate limits are transient, so they are Upstream, never DENIED.
      [
        "429",
        async () => jsonResponse(429, body, { "retry-after": "60" }),
        UpstreamError,
        "TOKEN_MINT_RATE_LIMITED",
      ],
      [
        "403 + retry-after (secondary limit)",
        async () => jsonResponse(403, body, { "retry-after": "30" }),
        UpstreamError,
        "TOKEN_MINT_RATE_LIMITED",
      ],
      [
        "403 + x-ratelimit-remaining: 0",
        async () => jsonResponse(403, body, { "x-ratelimit-remaining": "0" }),
        UpstreamError,
        "TOKEN_MINT_RATE_LIMITED",
      ],
      [
        "403 with a secondary-rate-limit message",
        async () =>
          jsonResponse(403, {
            message: `You have exceeded a secondary rate limit. ${UPSTREAM_SENTINEL}`,
          }),
        UpstreamError,
        "TOKEN_MINT_RATE_LIMITED",
      ],
      [
        "network error",
        async () => Promise.reject(new TypeError(`fetch failed ${UPSTREAM_SENTINEL}`)),
        UpstreamError,
        "TOKEN_MINT_NETWORK",
      ],
    ];

    it.each(cases)("%s → %o %s", async (_label, respond, klass, code) => {
      const t = h();
      t.gh.on("POST", MINT_PATTERN, respond);
      const err = await rejectionOf(t.tokenFor(RIEL));
      expect(err).toBeInstanceOf(klass);
      expect((err as CredentialError | UpstreamError).code).toBe(code);
      expect(t.gh.calls).toHaveLength(1);
      expect(errorSurfaces(err)).not.toContain(UPSTREAM_SENTINEL);
      expect(errorSurfaces(err)).not.toContain(TOKEN);
      expect(errorSurfaces(err)).not.toContain("evil.example");
    });

    it("timeout → UpstreamError TOKEN_MINT_TIMEOUT, one POST, no retry", async () => {
      const t = h({ timeoutMs: 20 });
      t.gh.on("POST", MINT_PATTERN, hangUntilAborted());
      const err = await rejectionOf(t.tokenFor(RIEL));
      expect(err).toBeInstanceOf(UpstreamError);
      expect((err as UpstreamError).code).toBe("TOKEN_MINT_TIMEOUT");
      expect(t.gh.calls).toHaveLength(1);
    });

    it("UpstreamError keeps the HTTP status as a safe field", async () => {
      const t = h();
      t.gh.on("POST", MINT_PATTERN, async () => jsonResponse(503, body));
      const err = (await rejectionOf(t.tokenFor(RIEL))) as UpstreamError;
      expect(err.status).toBe(503);
    });
  });

  it("TC-220-17 ten concurrent first calls share one mint; another repository mints separately", async () => {
    const t = h();
    const slow = deferredResponder();
    const fast = mintResponder(t.now);
    t.gh.on("POST", MINT_PATTERN, async (call, signal) =>
      call.body?.includes('"riel"') ? slow.respond(call, signal) : fast(call),
    );
    const ten = Array.from({ length: 10 }, () => t.tokenFor(RIEL));
    const other = t.tokenFor(repo("33333333-3333-4333-8333-333333333333", "llipe/other"));
    await vi.waitFor(() => expect(t.gh.calls).toHaveLength(2));
    await expect(other).resolves.toMatch(/^ghs_/);
    const riel = structuredClone(RECORDED_RESPONSE);
    riel.token = TOKEN;
    riel.expires_at = new Date(T + 60 * MIN).toISOString();
    slow.resolve(jsonResponse(201, riel));
    const tokens = await Promise.all(ten);
    expect(new Set(tokens)).toEqual(new Set([TOKEN]));
    expect(
      t.gh.callsTo("POST", MINT_PATTERN).filter((c) => c.body?.includes('"riel"')),
    ).toHaveLength(1);
  });

  it("TC-220-18 a failed in-flight mint rejects every waiter and is not memoised", async () => {
    const t = h();
    const slow = deferredResponder();
    t.gh.on("POST", MINT_PATTERN, slow.respond);
    const ten = Array.from({ length: 10 }, () => t.tokenFor(RIEL));
    await vi.waitFor(() => expect(t.gh.calls).toHaveLength(1));
    slow.reject(new TypeError("fetch failed"));
    const results = await Promise.allSettled(ten);
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    for (const r of results) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(UpstreamError);
    }
    t.gh.on("POST", MINT_PATTERN, mintResponder(t.now));
    await expect(t.tokenFor(RIEL)).resolves.toBe(TOKEN);
    expect(t.gh.calls).toHaveLength(2);
  });

  it("TC-220-19 two repositories in one installation get separate, single-repository tokens", async () => {
    const t = h();
    const a = repo("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "llipe/a");
    const b = repo("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "llipe/b");
    const tokenA = await t.tokenFor(a);
    const tokenB = await t.tokenFor(b);
    expect(tokenA).not.toBe(tokenB);
    expect(t.gh.calls.map((c) => JSON.parse(c.body ?? "{}").repositories)).toEqual([["a"], ["b"]]);
    await expect(t.tokenFor(b)).resolves.toBe(tokenB);
    await expect(t.tokenFor(a)).resolves.toBe(tokenA);
  });

  it("TC-220-20 names the repository part of full_name; a malformed full_name never mints", async () => {
    const t = h();
    await t.tokenFor(repo("44444444-4444-4444-8444-444444444444", "llipe/my.repo_x"));
    expect(JSON.parse(t.gh.calls[0].body ?? "{}").repositories).toEqual(["my.repo_x"]);

    for (const bad of ["noslash", "a/b/c", "/riel", "llipe/", "llipe/ri el", 'llipe/x"]']) {
      const t2 = h();
      const err = await rejectionOf(t2.tokenFor(repo("55555555-5555-4555-8555-555555555555", bad)));
      expect(err).toBeInstanceOf(CredentialError);
      expect((err as CredentialError).code).toBe("REPOSITORY_NAME_INVALID");
      expect(t2.gh.calls).toHaveLength(0);
    }
  });

  it("a DatabaseError reading the installation row propagates unchanged", async () => {
    const t = h();
    const dbErr = new Error("db down");
    t.readInstallation.mockRejectedValueOnce(dbErr);
    await expect(t.tokenFor(RIEL)).rejects.toBe(dbErr);
    expect(t.gh.calls).toHaveLength(0);
  });
});
