import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TokenRepository } from "@/lib/github/app-token";
import { createGithubFake, jsonResponse, type GithubFake } from "../../helpers/github-fake";
import { createSecretsFake, type SecretsFake } from "../../helpers/secrets-fake";

// #592 (WC-02): one GitHub token cache per server process. Next.js bundles a
// page and a route handler separately, so `lib/github/app-token.ts` can be
// evaluated once per bundle. `vi.resetModules()` plus a fresh dynamic import
// stands in for a second bundle: a second module instance, with its own
// `errors.ts` classes, in the same process. The production `tokenFor` of both
// instances must read one cache, kept on `globalThis` under
// `Symbol.for("dev-tasks.panel.appTokenCache")`.

const CACHE_KEY = Symbol.for("dev-tasks.panel.appTokenCache");
const TOKEN = "ghs_FAKEtoken0000000000000000000000000000";
const ARN =
  "arn:aws:secretsmanager:us-east-1:000000000000:secret:test/GITHUB_APP_PRIVATE_KEY-AbCdEf";
const MINT_PATTERN = /\/app\/installations\/\d+\/access_tokens$/;

const { privateKey: PEM } = generateKeyPairSync("rsa", {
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

let gh: GithubFake;
let secrets: SecretsFake;
let readInstallation: ReturnType<typeof vi.fn>;
let mintStatus: number;

function clearProcessCache(): void {
  delete (globalThis as Record<symbol, unknown>)[CACHE_KEY];
}

/** A fresh, separately evaluated copy of the token module and its errors. */
async function freshInstance() {
  vi.resetModules();
  const tokens = await import("@/lib/github/app-token");
  const errors = await import("@/lib/github/errors");
  return { ...tokens, errors };
}

beforeEach(() => {
  clearProcessCache();
  mintStatus = 201;
  let n = 0;
  gh = createGithubFake();
  gh.on("POST", MINT_PATTERN, async () => {
    if (mintStatus !== 201) return jsonResponse(mintStatus, { message: "denied" });
    n += 1;
    const body = structuredClone(RECORDED_RESPONSE);
    body.token = n === 1 ? TOKEN : `${TOKEN.slice(0, -1)}${n}`;
    body.expires_at = new Date(Date.now() + 60 * 60_000).toISOString();
    return jsonResponse(201, body);
  });
  secrets = createSecretsFake({ [ARN]: PEM });
  readInstallation = vi.fn(async () => ({
    installation_id: 987654321,
    app_id: 4687256,
    private_key_secret_arn: ARN,
  }));
  vi.stubGlobal("fetch", gh.fetch);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.doMock("@/lib/aws/secrets", () => ({ createSecretsManagerReader: () => secrets }));
  vi.doMock("@/lib/supabase/server", () => ({ createServerClient: () => ({}) }));
  vi.doMock("@/lib/supabase/queries", () => ({
    getInstallationCredentials: (_client: unknown, id: string) => readInstallation(id),
  }));
});

afterEach(() => {
  clearProcessCache();
  vi.doUnmock("@/lib/aws/secrets");
  vi.doUnmock("@/lib/supabase/server");
  vi.doUnmock("@/lib/supabase/queries");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("#592 one token cache per server process (WC-02)", () => {
  it("two module instances are really distinct (the premise of every case below)", async () => {
    const a = await freshInstance();
    const b = await freshInstance();
    expect(a.tokenFor).not.toBe(b.tokenFor);
    expect(a.createAppTokenProvider).not.toBe(b.createAppTokenProvider);
    expect(a.errors.CredentialError).not.toBe(b.errors.CredentialError);
  });

  it("a token minted through one instance is served from cache to the other: one mint, one key read", async () => {
    const a = await freshInstance();
    const b = await freshInstance();

    await expect(a.tokenFor(RIEL)).resolves.toBe(TOKEN);
    await expect(b.tokenFor(RIEL)).resolves.toBe(TOKEN);
    await expect(a.tokenFor(RIEL)).resolves.toBe(TOKEN);

    expect(gh.callsTo("POST", MINT_PATTERN)).toHaveLength(1);
    expect(secrets.calls).toEqual([ARN]);
    expect(readInstallation).toHaveBeenCalledTimes(1);
  });

  it("the cache lives on globalThis under the Symbol.for key, and holds data only", async () => {
    const a = await freshInstance();
    await a.tokenFor(RIEL);
    const cache = (globalThis as Record<symbol, unknown>)[CACHE_KEY] as {
      tokens: Map<string, unknown>;
      keys: Map<string, unknown>;
    };
    expect(cache).toBeDefined();
    expect(cache.tokens).toBeInstanceOf(Map);
    expect(cache.keys).toBeInstanceOf(Map);
    expect([...cache.tokens.keys()]).toEqual([RIEL.id]);
  });

  it("invalidateToken through one instance makes the other mint again (S-221 401 path)", async () => {
    const a = await freshInstance();
    const b = await freshInstance();
    await a.tokenFor(RIEL);

    b.invalidateToken(RIEL.id);
    const next = await a.tokenFor(RIEL);

    expect(next).not.toBe(TOKEN);
    expect(gh.callsTo("POST", MINT_PATTERN)).toHaveLength(2);
    // The private key is still cached process-wide: no second Secrets Manager read.
    expect(secrets.calls).toEqual([ARN]);
  });

  it("a mint failure through an instance is that instance's own error class (instanceof holds per bundle)", async () => {
    const a = await freshInstance();
    await a.tokenFor(RIEL); // warms the shared key cache from instance A
    a.invalidateToken(RIEL.id);

    const b = await freshInstance();
    mintStatus = 403;
    const err = await b.tokenFor(RIEL).then(
      () => null,
      (e: unknown) => e,
    );

    expect(err).toBeInstanceOf(b.errors.CredentialError);
    expect(err).not.toBeInstanceOf(a.errors.CredentialError);
    expect((err as { code: string }).code).toBe("TOKEN_MINT_DENIED");
  });

  it("a failure is never cached across instances: the other instance mints on its next call", async () => {
    const a = await freshInstance();
    const b = await freshInstance();
    mintStatus = 403;
    await expect(a.tokenFor(RIEL)).rejects.toBeInstanceOf(a.errors.CredentialError);

    mintStatus = 201;
    await expect(b.tokenFor(RIEL)).resolves.toBe(TOKEN);
    await expect(a.tokenFor(RIEL)).resolves.toBe(TOKEN);
    expect(gh.callsTo("POST", MINT_PATTERN)).toHaveLength(2);
  });
});
