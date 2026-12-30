/**
 * Read-only, single-repository GitHub installation tokens (S-220 / #514,
 * spec §8.1, D-14, D-24).
 *
 * `tokenFor(repository)`:
 *   1. reads the installation row (GitHub installation id, App id, key ARN);
 *   2. gets the App private key from a 1 h cache, or Secrets Manager;
 *   3. signs an RS256 App JWT with `node:crypto` (iat = now − 60, exp = now + 540);
 *   4. POSTs `/app/installations/{iid}/access_tokens`, asking for one repository
 *      and `contents: read` + `metadata: read` only (FR-7, BR-2);
 *   5. checks the grant exactly and discards anything broader (TokenScopeError);
 *   6. caches the token per repository, refreshing at `now ≥ expires_at − 300 s`.
 *
 * One mint per repository is in flight at a time within a module instance;
 * concurrent first calls share it, and a failure is never memoised. Two bundles
 * that race a cold cache in the same instant may each mint once; after that the
 * shared cache serves both (#592). There is no automatic retry (§9).
 *
 * Secrecy (FR-8, AC-9, ADR-009): the token, the JWT and the PEM live only in
 * this module's memory (the production cache below is held on `globalThis`,
 * still in-process memory only) and in the return value. No error message or log line
 * carries them, nor the key ARN, the installation id, or an upstream body.
 * Errors carry a code (and an HTTP status) only.
 *
 * Every dependency is injectable (`createAppTokenProvider`) so tests drive the
 * module with a fake Secrets Manager reader, a fake `fetch` and a fixed clock
 * (D-29). `tokenFor` is the production instance.
 *
 * One cache per server process (#592, WC-02): Next.js bundles a page and a
 * route handler separately, so this module can be evaluated once per bundle.
 * The production provider therefore keeps its resolved tokens and private keys
 * in an `AppTokenCache` on `globalThis` (`APP_TOKEN_CACHE_KEY`), shared by
 * every bundle in the process. Only data is shared: each bundle keeps its own
 * provider, in-flight promises and error classes, so a failure is always an
 * instance of the calling bundle's `errors.ts` classes.
 */

import "server-only";
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { describeAwsError, formatAwsErrorSuffix } from "@/lib/aws/aws-error";
import { createSecretsManagerReader, type SecretReader } from "@/lib/aws/secrets";
import {
  getInstallationCredentials,
  type InstallationCredentialsRow,
} from "@/lib/supabase/queries";
import { createServerClient } from "@/lib/supabase/server";
import type { RepositoryRow } from "@/lib/supabase/types";
import { CredentialError, TokenScopeError, UpstreamError } from "./errors";

export type InstallationCredentials = InstallationCredentialsRow;

/** The repository fields minting needs. */
export type TokenRepository = Pick<RepositoryRow, "id" | "installation_id" | "full_name">;

/** The production GitHub API origin; every call goes here unless D-44 applies. */
export const GITHUB_API_ORIGIN = "https://api.github.com";
export const GITHUB_API_VERSION = "2022-11-28";

/**
 * D-44 (S-229): the one environment variable that can move the GitHub API
 * origin, so the E2E suite can point the panel at its local stub
 * (`tests/e2e/github-stub.ts`). It is honoured only for a loopback `http`
 * origin; see `loopbackApiOrigin`.
 */
export const GITHUB_API_ORIGIN_ENV = "GITHUB_API_LOOPBACK_ORIGIN";

/**
 * Exactly `http://127.0.0.1` or `http://localhost`, with an optional port
 * written without leading zeros. Matched on the raw string, never through
 * `new URL()`, which would normalise `127.1`, upper case or a trailing `/`
 * into something that looks accepted. No userinfo, path, query, fragment,
 * IPv6 or surrounding whitespace can pass.
 */
const LOOPBACK_ORIGIN_RE = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::([1-9]\d{0,4}))?$/;

/** `value` when it is a loopback `http` origin with a port in 1…65535, else null (D-44). */
export function loopbackApiOrigin(value: string | undefined): string | null {
  if (value === undefined) return null;
  const m = LOOPBACK_ORIGIN_RE.exec(value);
  if (!m) return null;
  if (m[1] !== undefined && Number(m[1]) > 65_535) return null;
  return value;
}

/**
 * The GitHub API origin for this call: the D-44 loopback override when
 * `GITHUB_API_LOOPBACK_ORIGIN` holds an accepted value, otherwise
 * `https://api.github.com`. Any other value is ignored, so configuration can
 * never send the App JWT or an installation token to another host (DF-35).
 * There is no `NODE_ENV` check, because the E2E server runs `next start`
 * (D-44); a loopback origin only ever reaches the machine itself.
 * Read per call, so a test can change the environment.
 */
export function githubApiOrigin(env: Record<string, string | undefined> = process.env): string {
  return loopbackApiOrigin(env[GITHUB_API_ORIGIN_ENV]) ?? GITHUB_API_ORIGIN;
}
/** Refresh a cached token when `now ≥ expires_at − 300 s` (DF-13). */
export const TOKEN_REFRESH_MARGIN_MS = 300_000;
/** The key cache expires at `now − fetchedAt ≥ 1 h` (RF-12 boundary for S-220). */
export const KEY_CACHE_TTL_MS = 3_600_000;
/** Per-call timeout for the mint (§9); the same 10 s as every other GitHub call. */
export const MINT_TIMEOUT_MS = 10_000;

export interface AppTokenDeps {
  /** The installation row by `github_installations.id`, or null when absent. */
  readInstallation(installationId: string): Promise<InstallationCredentials | null>;
  secrets: SecretReader;
  fetch?: typeof fetch;
  /** Milliseconds since the epoch. */
  now?: () => number;
  logger?: Pick<Console, "error">;
  timeoutMs?: number;
  /**
   * Where resolved tokens and keys are kept. Defaults to a private cache; the
   * production instance passes the process-wide one (#592).
   */
  cache?: AppTokenCache;
}

export interface AppTokenProvider {
  tokenFor(repository: TokenRepository): Promise<string>;
  /**
   * Drops the cached token for a repository, so the next `tokenFor` mints. The
   * reader calls it when GitHub answers 401 to a read (S-221): the request
   * itself still fails (no automatic retry, spec §9); the user's retry mints.
   */
  invalidate(repositoryId: string): void;
}

// ----------------------------------------------------------------- JWT

/**
 * The App JWT: RS256, `iat = now − 60` (clock skew), `exp = now + 540` (under
 * GitHub's 10-minute cap), `iss` = the App id as a string, like the agents'
 * Python minting.
 */
export function buildAppJwt(
  key: KeyObject | string,
  appId: number | string,
  nowMs: number,
): string {
  const nowS = Math.floor(nowMs / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ iat: nowS - 60, exp: nowS + 540, iss: String(appId) }),
  ).toString("base64url");
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), key).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

// --------------------------------------------------------------- request

/**
 * The only token request the panel ever makes: one repository, read-only
 * (FR-7, BR-2). Key order is fixed so the body is byte-for-byte stable.
 */
export function mintRequestBody(repositoryName: string): string {
  return JSON.stringify({
    repositories: [repositoryName],
    permissions: { contents: "read", metadata: "read" },
  });
}

/** `owner/name` → `name`; anything else is a CredentialError, before any I/O. */
function repositoryName(fullName: string): string {
  const m = /^[A-Za-z0-9-]{1,39}\/([A-Za-z0-9._-]{1,100})$/.exec(fullName);
  if (!m || m[1] === "." || m[1] === "..") throw new CredentialError("REPOSITORY_NAME_INVALID");
  return m[1];
}

// ----------------------------------------------------------- scope check

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Throws `TokenScopeError` unless the mint response grants exactly
 * `contents: read` and `metadata: read`, for exactly one repository whose
 * `full_name` equals `fullName` case-insensitively (spec §8.1 step 5, DF-15).
 * Total: any input shape yields either a return or a `TokenScopeError`.
 */
export function checkTokenScope(response: unknown, fullName: string): void {
  if (!isPlainObject(response)) throw new TokenScopeError();

  const permissions = response.permissions;
  if (
    !isPlainObject(permissions) ||
    Object.keys(permissions).length !== 2 ||
    !Object.hasOwn(permissions, "contents") ||
    !Object.hasOwn(permissions, "metadata") ||
    permissions.contents !== "read" ||
    permissions.metadata !== "read"
  ) {
    throw new TokenScopeError();
  }

  const repositories = response.repositories;
  if (!Array.isArray(repositories) || repositories.length !== 1) throw new TokenScopeError();
  const entry: unknown = repositories[0];
  if (!isPlainObject(entry)) throw new TokenScopeError();
  const granted = entry.full_name;
  if (typeof granted !== "string" || granted.toLowerCase() !== fullName.toLowerCase()) {
    throw new TokenScopeError();
  }
}

// ---------------------------------------------------------- classification

/**
 * A 403 is a rate limit, not a refusal, when GitHub says so: a `retry-after`
 * header (secondary limit), `x-ratelimit-remaining: 0` (primary limit), or a
 * "rate limit" message (RF-07). The body is read only for this test and never
 * kept.
 */
async function isRateLimited403(res: Response): Promise<boolean> {
  if (res.headers.get("retry-after") !== null) return true;
  if (res.headers.get("x-ratelimit-remaining") === "0") return true;
  const text = await res.text().catch(() => "");
  return /rate limit/i.test(text.slice(0, 4096));
}

async function classifyFailure(res: Response): Promise<CredentialError | UpstreamError> {
  const s = res.status;
  if (s === 401 || s === 404) return new CredentialError("TOKEN_MINT_DENIED", s);
  if (s === 403) {
    return (await isRateLimited403(res))
      ? new UpstreamError("TOKEN_MINT_RATE_LIMITED", s)
      : new CredentialError("TOKEN_MINT_DENIED", s);
  }
  if (s === 422) return new CredentialError("TOKEN_MINT_INVALID", s);
  if (s === 429) return new UpstreamError("TOKEN_MINT_RATE_LIMITED", s);
  // 5xx, an unfollowed 3xx, or any other unexpected status.
  return new UpstreamError("TOKEN_MINT_UPSTREAM", s);
}

// --------------------------------------------------------------- provider

export interface CachedToken {
  token: string;
  expiresAtMs: number;
}

export interface CachedKey {
  key: KeyObject;
  fetchedAtMs: number;
}

/**
 * Resolved values only: a token per repository id and a private key per
 * secret ARN. No promise and no error is ever stored here, so the cache can be
 * shared by module instances that do not share error classes (#592).
 */
export interface AppTokenCache {
  readonly tokens: Map<string, CachedToken>;
  readonly keys: Map<string, CachedKey>;
}

export function createAppTokenCache(): AppTokenCache {
  return { tokens: new Map(), keys: new Map() };
}

export function createAppTokenProvider(deps: AppTokenDeps): AppTokenProvider {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const logger = deps.logger ?? console;
  const timeoutMs = deps.timeoutMs ?? MINT_TIMEOUT_MS;

  const { tokens, keys } = deps.cache ?? createAppTokenCache();
  const tokenInFlight = new Map<string, Promise<string>>();
  const keyInFlight = new Map<string, Promise<KeyObject>>();
  /** Allowlisted AWS fields (ADR-009) for the one log line of a failure. */
  const logSuffix = new WeakMap<Error, string>();

  async function readKey(arn: string): Promise<KeyObject> {
    let pem: string;
    try {
      pem = await deps.secrets.getSecretString(arn);
    } catch (err) {
      const fail = new CredentialError("INSTALLATION_KEY_UNAVAILABLE");
      logSuffix.set(fail, formatAwsErrorSuffix(describeAwsError(err)));
      throw fail;
    }
    let key: KeyObject;
    try {
      key = createPrivateKey(pem);
    } catch {
      throw new CredentialError("INSTALLATION_KEY_INVALID");
    }
    if (key.asymmetricKeyType !== "rsa") throw new CredentialError("INSTALLATION_KEY_INVALID");
    keys.set(arn, { key, fetchedAtMs: now() });
    return key;
  }

  function keyFor(arn: string): Promise<KeyObject> {
    const hit = keys.get(arn);
    if (hit && now() - hit.fetchedAtMs < KEY_CACHE_TTL_MS) return Promise.resolve(hit.key);
    keys.delete(arn);
    let pending = keyInFlight.get(arn);
    if (!pending) {
      pending = readKey(arn).finally(() => keyInFlight.delete(arn));
      keyInFlight.set(arn, pending);
    }
    return pending;
  }

  /** POSTs the mint and returns the parsed 2xx body, or throws a classified error. */
  async function post(url: string, jwt: string, body: string): Promise<unknown> {
    const signal = AbortSignal.timeout(timeoutMs);
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${jwt}`,
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
        },
        body,
        // Never follow a redirect: the JWT must not leave the API origin.
        redirect: "manual",
        signal,
      });
      if (!res.ok) throw await classifyFailure(res);
      let parsed: unknown;
      try {
        parsed = await res.json();
      } catch (err) {
        if (signal.aborted) throw err;
        throw new UpstreamError("TOKEN_MINT_MALFORMED", res.status);
      }
      return parsed;
    } catch (err) {
      if (err instanceof CredentialError || err instanceof UpstreamError) throw err;
      throw new UpstreamError(signal.aborted ? "TOKEN_MINT_TIMEOUT" : "TOKEN_MINT_NETWORK");
    }
  }

  async function mint(repository: TokenRepository): Promise<CachedToken> {
    const name = repositoryName(repository.full_name);

    const installation = await deps.readInstallation(repository.installation_id);
    if (!installation) throw new CredentialError("INSTALLATION_NOT_FOUND");
    const { installation_id: iid, app_id: appId, private_key_secret_arn: arn } = installation;
    if (!Number.isSafeInteger(iid) || iid <= 0 || !Number.isSafeInteger(appId) || appId <= 0) {
      throw new CredentialError("INSTALLATION_INVALID");
    }
    if (arn === null || arn.trim() === "") throw new CredentialError("INSTALLATION_KEY_MISSING");

    const key = await keyFor(arn);
    const jwt = buildAppJwt(key, appId, now());
    const raw = await post(
      `${githubApiOrigin()}/app/installations/${iid}/access_tokens`,
      jwt,
      mintRequestBody(name),
    );

    // Scope first: an over-scoped grant is discarded whatever else it holds.
    checkTokenScope(raw, repository.full_name);
    const { token, expires_at: expiresAt } = raw as { token?: unknown; expires_at?: unknown };
    const expiresAtMs = typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
    if (typeof token !== "string" || token === "" || !Number.isFinite(expiresAtMs)) {
      throw new UpstreamError("TOKEN_MINT_MALFORMED");
    }
    return { token, expiresAtMs };
  }

  async function mintAndLog(repository: TokenRepository): Promise<CachedToken> {
    try {
      return await mint(repository);
    } catch (err) {
      if (
        err instanceof CredentialError ||
        err instanceof UpstreamError ||
        err instanceof TokenScopeError
      ) {
        const status = "status" in err && err.status !== undefined ? ` status=${err.status}` : "";
        const what = err instanceof TokenScopeError ? "token scope rejected" : "token mint failed";
        logger.error(
          `[github-token] ${what} repository=${repository.id} code=${err.code}${status}${logSuffix.get(err) ?? ""}`,
        );
      }
      throw err;
    }
  }

  return {
    tokenFor(repository: TokenRepository): Promise<string> {
      const hit = tokens.get(repository.id);
      if (hit && now() < hit.expiresAtMs - TOKEN_REFRESH_MARGIN_MS) {
        return Promise.resolve(hit.token);
      }
      // Drop an expired token from memory before minting its replacement.
      tokens.delete(repository.id);

      let pending = tokenInFlight.get(repository.id);
      if (!pending) {
        pending = mintAndLog(repository)
          .then((minted) => {
            tokens.set(repository.id, minted);
            return minted.token;
          })
          .finally(() => tokenInFlight.delete(repository.id));
        tokenInFlight.set(repository.id, pending);
      }
      return pending;
    },

    invalidate(repositoryId: string): void {
      tokens.delete(repositoryId);
    },
  };
}

// ------------------------------------------------------------- production

/**
 * The `globalThis` key of the process-wide production cache (#592). A
 * registered symbol, so every bundle's copy of this module resolves the same
 * key; no string property can collide with it.
 */
export const APP_TOKEN_CACHE_KEY: unique symbol = Symbol.for("dev-tasks.panel.appTokenCache");

type ProcessGlobal = typeof globalThis & { [APP_TOKEN_CACHE_KEY]?: AppTokenCache };

/** The one token and key cache of this server process, created on first use. */
function processCache(): AppTokenCache {
  const g = globalThis as ProcessGlobal;
  g[APP_TOKEN_CACHE_KEY] ??= createAppTokenCache();
  return g[APP_TOKEN_CACHE_KEY];
}

let productionProvider: AppTokenProvider | null = null;

/**
 * A read-only installation token for `repository`, minted on first use and
 * cached process-wide (every bundle shares one cache, #592) until five minutes
 * before it expires. Throws `CredentialError`,
 * `TokenScopeError` or `UpstreamError` (codes only), or a `DatabaseError` when
 * the installation row cannot be read.
 */
function production(): AppTokenProvider {
  productionProvider ??= createAppTokenProvider({
    readInstallation: (id) => getInstallationCredentials(createServerClient(), id),
    secrets: createSecretsManagerReader(),
    cache: processCache(),
  });
  return productionProvider;
}

export function tokenFor(repository: TokenRepository): Promise<string> {
  return production().tokenFor(repository);
}

/** Drops the cached token for `repositoryId` (after a 401 on a read, S-221). */
export function invalidateToken(repositoryId: string): void {
  production().invalidate(repositoryId);
}
