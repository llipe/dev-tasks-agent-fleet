/**
 * The dependency-graph read: `graph.json` v1 validation and the handler behind
 * `GET /api/repositories/[id]/graph/[sha]` (S-224 / #518; spec §5.1, §6.2;
 * D-08, D-18, D-20, D-25; DF-14).
 *
 * Order of work for one request:
 *
 *   1. The shared knowledge-route checks (`route-guards.ts`): session (401),
 *      id and SHA syntax, repository exists and is not archived (404).
 *   2. `docs/graph/graph.json` at `ref=sha`, capped at 15 MiB inclusive
 *      (absent → 404, over cap → 413 with the byte count, GitHub or
 *      credential failure → 502).
 *   3. Validation, version first: `graph.schema_version` must be the integer 1,
 *      else 422 `GRAPH_UNSUPPORTED`; then the §5.1 shape through Ajv, else 422
 *      `GRAPH_MALFORMED` with the first Ajv `instancePath`.
 *   4. In parallel: the optional `GRAPH_REPORT.md` (≤ 1 MiB, else omitted) and
 *      the commit's committer date (`GET /commits/{sha}`, cached by SHA).
 *   5. 200 `{graph, report, reportOmitted, sha, committedAt}`.
 *
 * Choices this module pins where the spec is silent (test-plan refresh
 * findings RF-03…RF-06; recorded in the S-224 closeout):
 *
 *   - RF-03: `path` is Ajv's `instancePath` exactly. Ajv runs with
 *     `allErrors: false`, so "first" is the first error Ajv meets. For a
 *     missing required property that is the parent object (`/nodes/3`).
 *   - RF-04: unparseable bytes (bad UTF-8, invalid or truncated JSON, an empty
 *     body) → 422 `GRAPH_MALFORMED` with `path: ""`. A root that is not an
 *     object (`[]`, `null`, a scalar) has no version → `GRAPH_UNSUPPORTED` with
 *     `found: "missing"`. `GET /commits/{sha}` failing — 404/422 included,
 *     because the file was just read at that SHA — → 502 `GRAPH_UPSTREAM`.
 *   - RF-05: `reportOmitted` is always present: `null` when the report is
 *     served or absent, `"too_large"` when over 1 MiB. An absent report is
 *     `report: null`; an empty one is `""`. `bytes` in 413 is the declared
 *     `Content-Length`, or, when streamed without one, the count read before
 *     the read stopped (> cap, a lower bound).
 *   - RF-06: the route's own 401 is `{code: "GRAPH_UNAUTHORIZED"}`; a bad id or
 *     SHA, an unknown or archived repository is 404 `{code: "GRAPH_NOT_FOUND"}`,
 *     never `GRAPH_NOT_PRESENT`, so the client never says "not present" for a
 *     routing error.
 *   - D-41 (S-227, superseding the S-224 rule that failed the request): a
 *     GitHub or credential failure reading the optional report
 *     (`UpstreamError`, `CredentialError`, `TokenScopeError`) serves the graph
 *     anyway, with `report: null, reportOmitted: "upstream_error"`. That
 *     answer is `Cache-Control: no-store` (G-31) and the failure is not
 *     remembered, so the next request reads the report again. A failure on
 *     `graph.json` itself or on the commit date is still 502 `GRAPH_UPSTREAM`.
 *
 * The graph text is embedded in the response as read (after one strict UTF-8
 * decode), never re-serialised: unknown fields pass through unchanged and a
 * 15 MiB graph is not stringified again. Reader bytes are never mutated
 * (DR-05). Errors and the degraded 200 are `no-store`; a full success is
 * `private, max-age=300`. Every
 * response carries `Cross-Origin-Resource-Policy: same-origin` (TC-223-41) and
 * no `Access-Control-*` header (D-39). Nothing
 * logged or returned carries a token, an upstream body or an exception message.
 */

import "server-only";
import Ajv from "ajv";
import graphV1Schema from "@/lib/schema/graph-v1.schema.json";
import { CredentialError, TokenScopeError, UpstreamError } from "@/lib/github/errors";
import { GRAPH_CAP_BYTES, GRAPH_REPORT_CAP_BYTES } from "./caps";
import { NotPresentError, TooLargeError } from "./errors";
import type { KnowledgeReader, KnowledgeRepository } from "./reader";
import {
  COMMIT_SHA_RE,
  REPOSITORY_ID_RE,
  guardKnowledgeRequest,
  type KnowledgeGuardDeps,
} from "./route-guards";

export const GRAPH_PATH = "docs/graph/graph.json";
export const GRAPH_REPORT_PATH = "docs/graph/GRAPH_REPORT.md";
/** The `graph.schema_version` values this panel renders (FR-17). */
export const SUPPORTED_GRAPH_SCHEMA_VERSIONS: readonly number[] = [1];

const SUCCESS_CACHE_CONTROL = "private, max-age=300";
const ERROR_CACHE_CONTROL = "no-store";
const DEFAULT_REPORT_OUTCOME_ENTRIES = 1_024;

// --------------------------------------------------------------- validation

export type GraphRejection =
  | { ok: false; code: "GRAPH_UNSUPPORTED"; found: unknown; supported: number[] }
  | { ok: false; code: "GRAPH_MALFORMED"; path: string };

export type GraphCheck = { ok: true } | GraphRejection;
export type GraphBytesCheck = { ok: true; text: string } | GraphRejection;

// Strict schema compile (TC-224-21); stop at the first error so "first" is
// deterministic (RF-03); never coerce, default or strip, so the document is
// never mutated and unknown fields survive.
const ajv = new Ajv({
  strict: true,
  allowUnionTypes: true,
  allErrors: false,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
});
const validateV1 = ajv.compile(graphV1Schema);
const utf8 = new TextDecoder("utf-8", { fatal: true });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const malformed = (path: string): GraphRejection => ({ ok: false, code: "GRAPH_MALFORMED", path });

/** Version first (missing, `null`, non-integer or ≠ 1 → unsupported), then the §5.1 shape. */
export function checkGraphDocument(doc: unknown): GraphCheck {
  const graph = isRecord(doc) ? doc.graph : undefined;
  const hasVersion = isRecord(graph) && Object.hasOwn(graph, "schema_version");
  const version = hasVersion ? graph.schema_version : undefined;
  if (
    typeof version !== "number" ||
    !Number.isInteger(version) ||
    !SUPPORTED_GRAPH_SCHEMA_VERSIONS.includes(version)
  ) {
    return {
      ok: false,
      code: "GRAPH_UNSUPPORTED",
      found: hasVersion ? version : "missing",
      supported: [...SUPPORTED_GRAPH_SCHEMA_VERSIONS],
    };
  }
  if (validateV1(doc)) return { ok: true };
  return malformed(validateV1.errors?.[0]?.instancePath ?? "");
}

/** Strict UTF-8 decode and JSON parse, then `checkGraphDocument`. Never mutates `bytes`. */
export function checkGraphBytes(bytes: Uint8Array): GraphBytesCheck {
  let text: string;
  let doc: unknown;
  try {
    text = utf8.decode(bytes);
    doc = JSON.parse(text);
  } catch {
    return malformed("");
  }
  const check = checkGraphDocument(doc);
  return check.ok ? { ok: true, text } : check;
}

// -------------------------------------------------------------------- route

export interface GraphRouteDeps extends KnowledgeGuardDeps {
  reader: Pick<KnowledgeReader, "readArtifact" | "commitDate">;
  logger?: Pick<Console, "info" | "warn" | "error">;
  /** Most `(repoId, sha)` absent/too-large report outcomes kept. */
  reportOutcomeEntries?: number;
}

export interface GraphRouteContext {
  params: Promise<{ id: string; sha: string }>;
}

type ErrorEnvelope =
  | { code: "GRAPH_UNAUTHORIZED" | "GRAPH_NOT_FOUND" | "GRAPH_NOT_PRESENT" }
  | { code: "GRAPH_TOO_LARGE"; bytes: number }
  | { code: "GRAPH_UNSUPPORTED"; found: unknown; supported: number[] }
  | { code: "GRAPH_MALFORMED"; path: string }
  | { code: "GRAPH_UPSTREAM" | "GRAPH_INTERNAL" };

interface ReportRead {
  report: string | null;
  reportOmitted: "too_large" | "upstream_error" | null;
}

function respond(status: number, body: string, cacheControl: string): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
      // TC-223-41: never readable cross-origin, success and errors alike.
      "cross-origin-resource-policy": "same-origin",
    },
  });
}

function errorResponse(status: number, envelope: ErrorEnvelope): Response {
  return respond(status, JSON.stringify(envelope), ERROR_CACHE_CONTROL);
}

function isUpstreamFailure(err: unknown): err is UpstreamError | CredentialError | TokenScopeError {
  return (
    err instanceof UpstreamError || err instanceof CredentialError || err instanceof TokenScopeError
  );
}

export function createGraphRouteHandler(
  deps: GraphRouteDeps,
): (request: Request, context: GraphRouteContext) => Promise<Response> {
  const logger = deps.logger ?? console;
  const maxReportOutcomes = deps.reportOutcomeEntries ?? DEFAULT_REPORT_OUTCOME_ENTRIES;
  // SHA-keyed, so immutable: an absent or over-cap report stays so at that commit.
  // The reader's LRU caches only bodies it served, so without this a second
  // request would ask GitHub again (TC-224-22).
  const reportOutcomes = new Map<string, "absent" | "too_large">();

  function remember(key: string, outcome: "absent" | "too_large"): void {
    reportOutcomes.set(key, outcome);
    while (reportOutcomes.size > maxReportOutcomes) {
      const oldest = reportOutcomes.keys().next().value;
      if (oldest === undefined) break;
      reportOutcomes.delete(oldest);
    }
  }

  async function readReport(repository: KnowledgeRepository, sha: string): Promise<ReportRead> {
    const key = JSON.stringify([repository.id, sha]);
    const known = reportOutcomes.get(key);
    if (known === "absent") return { report: null, reportOmitted: null };
    if (known === "too_large") return { report: null, reportOmitted: "too_large" };
    try {
      const bytes = await deps.reader.readArtifact(
        repository,
        sha,
        GRAPH_REPORT_PATH,
        GRAPH_REPORT_CAP_BYTES,
      );
      return { report: new TextDecoder().decode(bytes), reportOmitted: null };
    } catch (err) {
      if (err instanceof NotPresentError) {
        remember(key, "absent");
        return { report: null, reportOmitted: null };
      }
      if (err instanceof TooLargeError) {
        remember(key, "too_large");
        return { report: null, reportOmitted: "too_large" };
      }
      // D-41: the report is optional; never remembered, so the next request retries.
      if (isUpstreamFailure(err)) return { report: null, reportOmitted: "upstream_error" };
      throw err;
    }
  }

  return async function handleGraphRequest(_request, context) {
    const line: Record<string, unknown> = { event: "graph_request", repoId: null, sha: null };
    const finish = (res: Response, outcome: string, cause?: string): Response => {
      const fields = { ...line, status: res.status, outcome, ...(cause ? { cause } : {}) };
      const text = `[graph] ${JSON.stringify(fields)}`;
      if (res.status >= 500 && res.status !== 502) logger.error(text);
      else if (cause === "TOKEN_SCOPE_REJECTED") logger.error(text);
      else if (res.status >= 400) logger.warn(text);
      else logger.info(text);
      return res;
    };

    try {
      const { id, sha } = await context.params;
      if (typeof id === "string" && REPOSITORY_ID_RE.test(id)) line.repoId = id.toLowerCase();
      if (typeof sha === "string" && COMMIT_SHA_RE.test(sha)) line.sha = sha.slice(0, 7);

      const guard = await guardKnowledgeRequest(deps, { id, sha });
      if (!guard.ok) {
        if (guard.status === 401) {
          return finish(errorResponse(401, { code: "GRAPH_UNAUTHORIZED" }), "GRAPH_UNAUTHORIZED");
        }
        return finish(
          errorResponse(404, { code: "GRAPH_NOT_FOUND" }),
          "GRAPH_NOT_FOUND",
          guard.reason,
        );
      }
      const repository = guard.repository;

      let bytes: Uint8Array;
      try {
        bytes = await deps.reader.readArtifact(repository, sha, GRAPH_PATH, GRAPH_CAP_BYTES);
      } catch (err) {
        if (err instanceof NotPresentError) {
          return finish(errorResponse(404, { code: "GRAPH_NOT_PRESENT" }), "GRAPH_NOT_PRESENT");
        }
        if (err instanceof TooLargeError) {
          return finish(
            errorResponse(413, { code: "GRAPH_TOO_LARGE", bytes: err.bytes }),
            "GRAPH_TOO_LARGE",
          );
        }
        throw err;
      }

      const check = checkGraphBytes(bytes);
      if (!check.ok) {
        const envelope: ErrorEnvelope =
          check.code === "GRAPH_UNSUPPORTED"
            ? { code: check.code, found: check.found, supported: check.supported }
            : { code: check.code, path: check.path };
        return finish(errorResponse(422, envelope), check.code);
      }

      const [report, committedAt] = await Promise.all([
        readReport(repository, sha),
        deps.reader.commitDate(repository, sha),
      ]);
      const body =
        `{"graph":${check.text},` +
        `"report":${JSON.stringify(report.report)},` +
        `"reportOmitted":${JSON.stringify(report.reportOmitted)},` +
        `"sha":${JSON.stringify(sha)},` +
        `"committedAt":${JSON.stringify(committedAt)}}`;
      if (report.reportOmitted === "upstream_error") {
        // G-31: neither the browser nor anything between may keep the degraded answer.
        return finish(respond(200, body, ERROR_CACHE_CONTROL), "ok", "REPORT_UPSTREAM");
      }
      return finish(respond(200, body, SUCCESS_CACHE_CONTROL), "ok");
    } catch (err) {
      if (isUpstreamFailure(err)) {
        return finish(errorResponse(502, { code: "GRAPH_UPSTREAM" }), "GRAPH_UPSTREAM", err.code);
      }
      // Never the message or stack: it may carry anything (ADR-009).
      return finish(errorResponse(500, { code: "GRAPH_INTERNAL" }), "GRAPH_INTERNAL");
    }
  };
}
