/**
 * The knowledge artifact reader (S-221 / #515; spec §8.2, D-06, D-25).
 *
 *   resolveHead(repo)                       GET /repos/{o}/{r}/commits/{default_branch}
 *                                           (Accept: application/vnd.github.sha), cached per
 *                                           repository until 60 s have elapsed. 404/422 →
 *                                           Upstream HEAD_UNRESOLVED, never NotPresent (DF-11).
 *   readArtifact(repo, sha, path, cap)      LRU on (repoId, sha, path); on a miss
 *                                           GET /contents/{path}?ref={sha} (Accept: raw), the cap
 *                                           enforced while streaming (inclusive, MiB). 404/422 →
 *                                           NotPresent; 401/403/429/5xx → Upstream; over cap →
 *                                           TooLarge. Bodies within the cap enter the 64 MiB LRU.
 *   staleness(repo, headSha)                commits?path=docs/field-guide&sha={head}&per_page=1,
 *                                           then compare/{guide}...{head} → ahead_by. Only the
 *                                           commit facts are cached per (repoId, headSha);
 *                                           ageDays and warning are computed per request (DF-12).
 *   commitDate(repo, sha)                   GET /commits/{sha}?per_page=1 → commit.committer.date,
 *                                           cached per (repoId, sha) (S-224, spec §6.2). 404/422 →
 *                                           Upstream COMMIT_UNRESOLVED; failures are not cached.
 *                                           `per_page=1` bounds the `files` list GitHub pages.
 *
 * Every GitHub call goes through `lib/github/client.ts` (10 s timeout, API
 * version header, no retry). Every operation writes one structured log line,
 * `[knowledge] {json}`, with the repository id, the short SHA, the path class,
 * the outcome code, the bytes and the cache flag — never a token, a full path
 * or an upstream body (spec §13, ADR-009).
 *
 * All caches are per process. SHA-keyed entries are immutable, so several Fly
 * machines stay correct without coordination; HEAD may differ by ≤ 60 s
 * between machines (spec §11).
 */

import "server-only";
import { invalidateToken, tokenFor } from "@/lib/github/app-token";
import {
  createGithubClient,
  encodePathSegments,
  readBodyCapped,
  repoApiPath,
  upstreamErrorFor,
  type GithubClient,
  type TokenSource,
} from "@/lib/github/client";
import { CredentialError, TokenScopeError, UpstreamError } from "@/lib/github/errors";
import type { RepositoryRow } from "@/lib/supabase/types";
import { ARTIFACT_CACHE_CAP_BYTES, HEAD_CACHE_TTL_MS } from "./caps";
import { NotPresentError, TooLargeError } from "./errors";
import { createArtifactLru } from "./lru";
import { stalenessAt, type GuideCommitFacts, type Staleness } from "./staleness";

/** The repository fields the reader needs. */
export type KnowledgeRepository = Pick<
  RepositoryRow,
  "id" | "installation_id" | "full_name" | "default_branch"
>;

export type PathClass = "guide" | "graph";

export interface KnowledgeReaderDeps {
  tokens: TokenSource;
  fetch?: typeof fetch;
  /** Milliseconds since the epoch. */
  now?: () => number;
  logger?: Pick<Console, "info" | "warn">;
  timeoutMs?: number;
  /** Total LRU bytes; defaults to 64 MiB. */
  cacheCapBytes?: number;
  /** Most `(repoId, headSha)` staleness entries kept; oldest dropped first. */
  stalenessEntries?: number;
  /** Most `(repoId, sha)` commit dates kept; oldest dropped first. */
  commitDateEntries?: number;
}

export interface KnowledgeReader {
  resolveHead(repository: KnowledgeRepository): Promise<string>;
  readArtifact(
    repository: KnowledgeRepository,
    sha: string,
    path: string,
    capBytes: number,
  ): Promise<Uint8Array>;
  staleness(repository: KnowledgeRepository, headSha: string): Promise<Staleness>;
  /** The committer date (ISO 8601, as GitHub sent it) of `sha`. */
  commitDate(repository: KnowledgeRepository, sha: string): Promise<string>;
}

export const FIELD_GUIDE_DIR = "docs/field-guide";
const GRAPH_DIR = "docs/graph";
const SHA_RE = /^[0-9a-f]{40}$/;
/** Bound on the JSON answers the reader parses (commit lists, compare). */
const JSON_CAP_BYTES = 16 * 1_048_576;
const DEFAULT_STALENESS_ENTRIES = 1_024;

/** `guide` under `docs/field-guide/`, `graph` under `docs/graph/`, else null. */
export function pathClassOf(path: string): PathClass | null {
  if (path.startsWith(`${FIELD_GUIDE_DIR}/`)) return "guide";
  if (path.startsWith(`${GRAPH_DIR}/`)) return "graph";
  return null;
}

function outcomeOf(err: unknown): string {
  if (
    err instanceof NotPresentError ||
    err instanceof TooLargeError ||
    err instanceof UpstreamError ||
    err instanceof CredentialError ||
    err instanceof TokenScopeError
  ) {
    return err.code;
  }
  return "INTERNAL";
}

/** Shares one in-flight promise per key; failures are not memoised. */
function singleFlight<T>(inFlight: Map<string, Promise<T>>, key: string, run: () => Promise<T>) {
  let pending = inFlight.get(key);
  if (!pending) {
    pending = run().finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}

async function readJson(res: Response, signal: AbortSignal): Promise<unknown> {
  const body = await readBodyCapped(res, JSON_CAP_BYTES, signal);
  if (body.kind !== "ok") throw new UpstreamError("UPSTREAM_MALFORMED", res.status);
  try {
    return JSON.parse(new TextDecoder().decode(body.bytes)) as unknown;
  } catch {
    throw new UpstreamError("UPSTREAM_MALFORMED", res.status);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The newest guide commit from a `commits?path=` answer, or null for an empty list. */
function parseGuideCommit(
  body: unknown,
  status: number,
): { sha: string; committedAt: string } | null {
  if (!Array.isArray(body)) throw new UpstreamError("UPSTREAM_MALFORMED", status);
  if (body.length === 0) return null;
  const first: unknown = body[0];
  const sha = isRecord(first) ? first.sha : undefined;
  const commit = isRecord(first) ? first.commit : undefined;
  const committer = isRecord(commit) ? commit.committer : undefined;
  const date = isRecord(committer) ? committer.date : undefined;
  if (typeof sha !== "string" || !SHA_RE.test(sha)) {
    throw new UpstreamError("UPSTREAM_MALFORMED", status);
  }
  if (typeof date !== "string" || !Number.isFinite(Date.parse(date))) {
    throw new UpstreamError("UPSTREAM_MALFORMED", status);
  }
  return { sha, committedAt: date };
}

/** `commit.committer.date` from a `GET /commits/{sha}` answer. */
function parseCommitDate(body: unknown, status: number): string {
  const commit = isRecord(body) ? body.commit : undefined;
  const committer = isRecord(commit) ? commit.committer : undefined;
  const date = isRecord(committer) ? committer.date : undefined;
  if (typeof date !== "string" || !Number.isFinite(Date.parse(date))) {
    throw new UpstreamError("UPSTREAM_MALFORMED", status);
  }
  return date;
}

/** Inserts into a bounded map, dropping the oldest entries first. */
function setBounded<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function parseAheadBy(body: unknown, status: number): number {
  const ahead = isRecord(body) ? body.ahead_by : undefined;
  if (typeof ahead !== "number" || !Number.isSafeInteger(ahead) || ahead < 0) {
    throw new UpstreamError("UPSTREAM_MALFORMED", status);
  }
  return ahead;
}

export function createKnowledgeReader(deps: KnowledgeReaderDeps): KnowledgeReader {
  const client: GithubClient = createGithubClient({
    tokens: deps.tokens,
    fetch: deps.fetch,
    timeoutMs: deps.timeoutMs,
  });
  const now = deps.now ?? Date.now;
  const logger = deps.logger ?? console;
  const lru = createArtifactLru(deps.cacheCapBytes ?? ARTIFACT_CACHE_CAP_BYTES);
  const maxStaleness = deps.stalenessEntries ?? DEFAULT_STALENESS_ENTRIES;
  const maxCommitDates = deps.commitDateEntries ?? DEFAULT_STALENESS_ENTRIES;

  const heads = new Map<string, { sha: string; fetchedAtMs: number }>();
  const headInFlight = new Map<string, Promise<string>>();
  const facts = new Map<string, GuideCommitFacts>();
  const factsInFlight = new Map<string, Promise<GuideCommitFacts>>();
  const readInFlight = new Map<string, Promise<Uint8Array>>();
  const commitDates = new Map<string, string>();
  const commitDateInFlight = new Map<string, Promise<string>>();

  function log(fields: Record<string, unknown>, failed: boolean): void {
    const line = `[knowledge] ${JSON.stringify(fields)}`;
    if (failed) logger.warn(line);
    else logger.info(line);
  }

  // ------------------------------------------------------------ HEAD

  async function fetchHead(repository: KnowledgeRepository): Promise<string> {
    const base = repoApiPath(repository.full_name);
    const ref = encodePathSegments(repository.default_branch);
    if (ref === null) throw new UpstreamError("HEAD_UNRESOLVED");
    return client.get(repository, `${base}/commits/${ref}`, "sha", async (res, signal) => {
      if (res.status === 404 || res.status === 422) {
        throw new UpstreamError("HEAD_UNRESOLVED", res.status);
      }
      if (res.status !== 200) throw upstreamErrorFor(res);
      const body = await readBodyCapped(res, 1_024, signal);
      const sha = body.kind === "ok" ? new TextDecoder().decode(body.bytes).trim() : "";
      if (!SHA_RE.test(sha)) throw new UpstreamError("UPSTREAM_MALFORMED", res.status);
      return sha;
    });
  }

  async function resolveHead(repository: KnowledgeRepository): Promise<string> {
    const base = { event: "head_resolve", repoId: repository.id };
    const hit = heads.get(repository.id);
    if (hit && now() - hit.fetchedAtMs < HEAD_CACHE_TTL_MS) {
      log({ ...base, sha: hit.sha.slice(0, 7), outcome: "ok", cacheHit: true }, false);
      return hit.sha;
    }
    heads.delete(repository.id);
    try {
      const sha = await singleFlight(headInFlight, repository.id, async () => {
        const fresh = await fetchHead(repository);
        heads.set(repository.id, { sha: fresh, fetchedAtMs: now() });
        return fresh;
      });
      log({ ...base, sha: sha.slice(0, 7), outcome: "ok", cacheHit: false }, false);
      return sha;
    } catch (err) {
      log({ ...base, sha: null, outcome: outcomeOf(err), cacheHit: false }, true);
      throw err;
    }
  }

  // -------------------------------------------------------- artifacts

  async function fetchArtifact(
    repository: KnowledgeRepository,
    sha: string,
    encodedPath: string,
    capBytes: number,
  ): Promise<Uint8Array> {
    const base = repoApiPath(repository.full_name);
    return client.get(
      repository,
      `${base}/contents/${encodedPath}?ref=${sha}`,
      "raw",
      async (res, signal) => {
        if (res.status === 404 || res.status === 422) throw new NotPresentError();
        if (res.status !== 200) throw upstreamErrorFor(res);
        const body = await readBodyCapped(res, capBytes, signal);
        if (body.kind === "too_large") throw new TooLargeError(body.observedBytes, capBytes);
        return body.bytes;
      },
    );
  }

  async function readArtifact(
    repository: KnowledgeRepository,
    sha: string,
    path: string,
    capBytes: number,
  ): Promise<Uint8Array> {
    if (!Number.isSafeInteger(capBytes) || capBytes < 0) {
      throw new RangeError("capBytes must be a non-negative integer");
    }
    const pathClass = pathClassOf(path);
    const base = {
      event: "artifact_read",
      repoId: repository.id,
      sha: SHA_RE.test(sha) ? sha.slice(0, 7) : null,
      pathClass,
    };
    let cacheHit = false;
    try {
      // Refused before any I/O: a SHA or path that can never name an artifact.
      const encodedPath = encodePathSegments(path);
      if (!SHA_RE.test(sha) || pathClass === null || encodedPath === null) {
        throw new NotPresentError();
      }
      const key = { repoId: repository.id, sha, path };
      let bytes = lru.get(key);
      if (bytes) {
        cacheHit = true;
      } else {
        const flightKey = `${JSON.stringify([repository.id, sha, path])}|${capBytes}`;
        bytes = await singleFlight(readInFlight, flightKey, async () => {
          const fetched = await fetchArtifact(repository, sha, encodedPath, capBytes);
          lru.set(key, fetched);
          return fetched;
        });
      }
      if (bytes.byteLength > capBytes) throw new TooLargeError(bytes.byteLength, capBytes);
      log({ ...base, outcome: "ok", bytes: bytes.byteLength, cacheHit }, false);
      return bytes;
    } catch (err) {
      const bytes = err instanceof TooLargeError ? err.bytes : 0;
      log({ ...base, outcome: outcomeOf(err), bytes, cacheHit }, outcomeOf(err) !== "NOT_PRESENT");
      throw err;
    }
  }

  // -------------------------------------------------------- staleness

  async function fetchFacts(
    repository: KnowledgeRepository,
    headSha: string,
  ): Promise<GuideCommitFacts> {
    const base = repoApiPath(repository.full_name);
    const guide = await client.get(
      repository,
      `${base}/commits?path=${FIELD_GUIDE_DIR}&sha=${headSha}&per_page=1`,
      "json",
      async (res, signal) => {
        if (res.status !== 200) throw upstreamErrorFor(res);
        return parseGuideCommit(await readJson(res, signal), res.status);
      },
    );
    if (guide === null) throw new NotPresentError();
    if (guide.sha === headSha) {
      return { guideSha: guide.sha, committedAt: guide.committedAt, commitsBehind: 0 };
    }
    const commitsBehind = await client.get(
      repository,
      `${base}/compare/${guide.sha}...${headSha}?per_page=1`,
      "json",
      async (res, signal) => {
        if (res.status !== 200) throw upstreamErrorFor(res);
        return parseAheadBy(await readJson(res, signal), res.status);
      },
    );
    return { guideSha: guide.sha, committedAt: guide.committedAt, commitsBehind };
  }

  async function staleness(repository: KnowledgeRepository, headSha: string): Promise<Staleness> {
    const valid = SHA_RE.test(headSha);
    const base = {
      event: "staleness",
      repoId: repository.id,
      sha: valid ? headSha.slice(0, 7) : null,
    };
    const key = JSON.stringify([repository.id, headSha]);
    let cacheHit = false;
    try {
      if (!valid) throw new NotPresentError();
      let known = facts.get(key);
      if (known) {
        cacheHit = true;
      } else {
        known = await singleFlight(factsInFlight, key, async () => {
          const fresh = await fetchFacts(repository, headSha);
          setBounded(facts, key, fresh, maxStaleness);
          return fresh;
        });
      }
      // Age and warning are derived per request, never cached (DF-12).
      const result = stalenessAt(known, now());
      log({ ...base, outcome: "ok", cacheHit }, false);
      return result;
    } catch (err) {
      log({ ...base, outcome: outcomeOf(err), cacheHit }, outcomeOf(err) !== "NOT_PRESENT");
      throw err;
    }
  }

  // ------------------------------------------------------ commit date

  async function fetchCommitDate(repository: KnowledgeRepository, sha: string): Promise<string> {
    const base = repoApiPath(repository.full_name);
    return client.get(
      repository,
      `${base}/commits/${sha}?per_page=1`,
      "json",
      async (res, signal) => {
        if (res.status === 404 || res.status === 422) {
          throw new UpstreamError("COMMIT_UNRESOLVED", res.status);
        }
        if (res.status !== 200) throw upstreamErrorFor(res);
        return parseCommitDate(await readJson(res, signal), res.status);
      },
    );
  }

  async function commitDate(repository: KnowledgeRepository, sha: string): Promise<string> {
    const valid = SHA_RE.test(sha);
    const base = {
      event: "commit_date",
      repoId: repository.id,
      sha: valid ? sha.slice(0, 7) : null,
    };
    const key = JSON.stringify([repository.id, sha]);
    let cacheHit = false;
    try {
      // Refused before any I/O: a value that can never name a commit.
      if (!valid) throw new UpstreamError("COMMIT_UNRESOLVED");
      let date = commitDates.get(key);
      if (date !== undefined) {
        cacheHit = true;
      } else {
        date = await singleFlight(commitDateInFlight, key, async () => {
          const fresh = await fetchCommitDate(repository, sha);
          setBounded(commitDates, key, fresh, maxCommitDates);
          return fresh;
        });
      }
      log({ ...base, outcome: "ok", cacheHit }, false);
      return date;
    } catch (err) {
      log({ ...base, outcome: outcomeOf(err), cacheHit }, true);
      throw err;
    }
  }

  return { resolveHead, readArtifact, staleness, commitDate };
}

// ------------------------------------------------------------- production

let productionReader: KnowledgeReader | null = null;

function production(): KnowledgeReader {
  productionReader ??= createKnowledgeReader({
    tokens: { tokenFor, invalidate: invalidateToken },
  });
  return productionReader;
}

/** The default branch's HEAD commit SHA, cached 60 s per repository. */
export function resolveHead(repository: KnowledgeRepository): Promise<string> {
  return production().resolveHead(repository);
}

/** The bytes of `path` at `sha`, through the 64 MiB LRU. */
export function readArtifact(
  repository: KnowledgeRepository,
  sha: string,
  path: string,
  capBytes: number,
): Promise<Uint8Array> {
  return production().readArtifact(repository, sha, path, capBytes);
}

/** Field-guide staleness at `headSha`, with age and warning as of now. */
export function staleness(repository: KnowledgeRepository, headSha: string): Promise<Staleness> {
  return production().staleness(repository, headSha);
}

/** The committer date of `sha`, cached per (repository, sha). */
export function commitDate(repository: KnowledgeRepository, sha: string): Promise<string> {
  return production().commitDate(repository, sha);
}
