/**
 * The panel's GitHub REST `fetch` wrapper for reads (S-221 / #515; spec §9).
 *
 * Every call:
 *   - gets a read-only installation token from the token source (`tokenFor`);
 *   - sends `GET` to `https://api.github.com/repos/…` (or the D-44 loopback
 *     origin under E2E, `githubApiOrigin()`) with
 *     `X-GitHub-Api-Version: 2022-11-28` and one of three `Accept` types —
 *     `json`, `raw` (file bytes) or `sha` (a commit SHA as plain text);
 *   - never follows a redirect, so the token cannot leave api.github.com;
 *   - is bounded by one 10 s timer that covers both the response and the body
 *     (the handler reads the body under the same signal);
 *   - is never retried (spec §9). A 401 drops the cached token so the user's
 *     retry mints a fresh one; the failing request still fails.
 *
 * The caller classifies the status, because the same status means different
 * things per endpoint (a 404 is `NotPresent` for a file and `HEAD_UNRESOLVED`
 * for the HEAD lookup, spec §8.2). `upstreamErrorFor` is the shared mapping for
 * everything that is not endpoint-specific.
 *
 * Secrecy (FR-8, AC-9): errors are rebuilt from a code and a status. Nothing
 * thrown here wraps the `fetch` error, which may carry request headers, or an
 * upstream body.
 */

import "server-only";
import { GITHUB_API_VERSION, githubApiOrigin, type TokenRepository } from "./app-token";
import { CredentialError, TokenScopeError, UpstreamError } from "./errors";

/** Per-call timeout for every GitHub request (spec §9). */
export const GITHUB_TIMEOUT_MS = 10_000;

export type GithubAccept = "json" | "raw" | "sha";

const ACCEPT: Record<GithubAccept, string> = {
  json: "application/vnd.github+json",
  raw: "application/vnd.github.raw",
  sha: "application/vnd.github.sha",
};

/** Where tokens come from: `tokenFor`/`invalidateToken` in production, a fake in tests. */
export interface TokenSource {
  tokenFor(repository: TokenRepository): Promise<string>;
  invalidate?(repositoryId: string): void;
}

export interface GithubClientDeps {
  tokens: TokenSource;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Reads the response. Runs under the request's timeout signal. */
export type ResponseHandler<T> = (res: Response, signal: AbortSignal) => Promise<T>;

export interface GithubClient {
  /** `path` is the API path from `/repos/`, query included, already encoded. */
  get<T>(
    repository: TokenRepository,
    path: string,
    accept: GithubAccept,
    handle: ResponseHandler<T>,
  ): Promise<T>;
}

// ----------------------------------------------------------------- helpers

/** `owner/name` → `/repos/owner/name`, or `CredentialError` before any I/O. */
export function repoApiPath(fullName: string): string {
  const m = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/.exec(fullName);
  if (!m || m[2] === "." || m[2] === "..") throw new CredentialError("REPOSITORY_NAME_INVALID");
  return `/repos/${m[1]}/${m[2]}`;
}

/**
 * Encodes a `/`-separated path (a file path or a branch name) one segment at a
 * time with `encodeURIComponent`, keeping `/` between segments. Returns null
 * when a segment is empty, `.` or `..`: such a value could be collapsed by URL
 * parsing into a different endpoint, and is never a valid file or branch.
 */
export function encodePathSegments(value: string): string | null {
  const segments = value.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return null;
  return segments.map(encodeURIComponent).join("/");
}

/**
 * The `UpstreamError` for a non-success answer that the caller did not map
 * itself. A 403 counts as a rate limit when GitHub says so in its headers
 * (`retry-after`, or `x-ratelimit-remaining: 0`); the body is never read.
 */
export function upstreamErrorFor(res: Response): UpstreamError {
  const s = res.status;
  if (s === 401) return new UpstreamError("UPSTREAM_UNAUTHORIZED", s);
  if (s === 429) return new UpstreamError("UPSTREAM_RATE_LIMITED", s);
  if (s === 403) {
    const limited =
      res.headers.get("retry-after") !== null || res.headers.get("x-ratelimit-remaining") === "0";
    return new UpstreamError(limited ? "UPSTREAM_RATE_LIMITED" : "UPSTREAM_FORBIDDEN", s);
  }
  if (s >= 500 && s <= 599) return new UpstreamError("UPSTREAM_SERVER", s);
  // An unfollowed 3xx, or any other status the caller did not expect.
  return new UpstreamError("UPSTREAM_STATUS", s);
}

export type CappedBody =
  | { kind: "ok"; bytes: Uint8Array }
  | { kind: "too_large"; observedBytes: number };

/**
 * Reads a body up to `capBytes` inclusive. A `Content-Length` above the cap is
 * refused without reading; otherwise the bytes are counted while streaming and
 * the stream is cancelled as soon as the count passes the cap (at most one
 * chunk past it). When `signal` aborts, the read stops and throws.
 */
export async function readBodyCapped(
  res: Response,
  capBytes: number,
  signal?: AbortSignal,
): Promise<CappedBody> {
  if (!Number.isSafeInteger(capBytes) || capBytes < 0) {
    throw new RangeError("capBytes must be a non-negative integer");
  }
  const declared = res.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > capBytes) {
    await res.body?.cancel().catch(() => {});
    return { kind: "too_large", observedBytes: Number(declared) };
  }
  if (res.body === null) return { kind: "ok", bytes: new Uint8Array(0) };

  const reader = res.body.getReader();
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      if (signal?.aborted) throw new Error("aborted");
      const { done, value } = await reader.read();
      if (signal?.aborted) throw new Error("aborted");
      if (done) break;
      total += value.byteLength;
      if (total > capBytes) {
        await reader.cancel().catch(() => {});
        return { kind: "too_large", observedBytes: total };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { kind: "ok", bytes };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}

/**
 * Errors a handler throws on purpose. They already carry a safe code and are
 * rethrown unchanged. The two knowledge outcomes are matched by name so this
 * module does not depend on `lib/knowledge`.
 */
const CLASSIFIED_NAMES = new Set(["NotPresentError", "TooLargeError"]);

function isClassified(err: unknown): boolean {
  if (err instanceof UpstreamError || err instanceof CredentialError) return true;
  if (err instanceof TokenScopeError) return true;
  return (
    err instanceof Error &&
    CLASSIFIED_NAMES.has(err.name) &&
    typeof (err as { code?: unknown }).code === "string"
  );
}

// ------------------------------------------------------------------ client

export function createGithubClient(deps: GithubClientDeps): GithubClient {
  const doFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? GITHUB_TIMEOUT_MS;

  return {
    async get(repository, path, accept, handle) {
      if (!path.startsWith("/repos/"))
        throw new TypeError("GitHub read path must start with /repos/");
      const token = await deps.tokens.tokenFor(repository);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const failure = () =>
        new UpstreamError(controller.signal.aborted ? "UPSTREAM_TIMEOUT" : "UPSTREAM_NETWORK");
      let res: Response | undefined;
      try {
        try {
          res = await doFetch(`${githubApiOrigin()}${path}`, {
            method: "GET",
            headers: {
              Accept: ACCEPT[accept],
              Authorization: `Bearer ${token}`,
              "X-GitHub-Api-Version": GITHUB_API_VERSION,
            },
            redirect: "manual",
            signal: controller.signal,
          });
        } catch {
          throw failure();
        }
        if (res.status === 401) deps.tokens.invalidate?.(repository.id);
        try {
          return await handle(res, controller.signal);
        } catch (err) {
          if (isClassified(err)) throw err;
          // A body stream that broke or was aborted mid-read.
          throw failure();
        }
      } finally {
        clearTimeout(timer);
        if (res && !res.bodyUsed && res.body && !res.body.locked) {
          res.body.cancel().catch(() => {});
        }
      }
    },
  };
}
