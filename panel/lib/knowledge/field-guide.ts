/**
 * The field-guide read: the handler behind
 * `GET /api/repositories/[id]/field-guide/[sha]/[...path]` and the full-screen
 * opener behind `GET /repositories/[id]/field-guide/open?sha=…`
 * (S-223 / #517; spec §6.1, §6.1.1, §12, §12.1, §13; D-22, D-23, D-25, D-34, D-38).
 *
 * Order of work for one field-guide request (spec §6.1, §12.1):
 *
 *   0. If the first path segment starts with `~cap.`, strip it: it is the
 *      capability, never part of the repository path (RF-09 (a)).
 *   1. Auth (`route-guards.ts`): with a capability segment, the capability must
 *      verify for this repository and SHA — else 401 `FG_CAPABILITY_INVALID`,
 *      even with a valid session; without one, the session must verify — else
 *      401 `FG_UNAUTHORIZED`.
 *   2. id is a UUID, repository exists and is not archived; SHA is 40 lowercase
 *      hex → else 404 `FG_NOT_FOUND`.
 *   3. The remaining segments pass §6.1.1 (`path.ts`) → else 404, no GitHub call.
 *   4. The extension is allowlisted, case-insensitively → else 415 `FG_TYPE`.
 *   5. `readArtifact` at `ref=sha`, capped at 5 MiB inclusive: absent (GitHub
 *      404/422) → 404; over the cap → 413 `FG_TOO_LARGE`; GitHub or credential
 *      failure → 502 `FG_UPSTREAM`; anything else → 500 `FG_INTERNAL`.
 *   6. 200 with the bytes exactly as read (no rewriting, DR-05).
 *
 * Every response this handler produces carries the D-23 header set (`csp.ts`);
 * success is `private, max-age=300`, errors `no-store` with a plain-text
 * `FG_*` code as the whole body. CORP is `cross-origin` only when the URL
 * carries a capability segment (TC-223-41). `Access-Control-Allow-Origin: *`
 * only on a 200 authorised by a capability (not a session) serving a font
 * (D-39); never on errors, never `Access-Control-Allow-Credentials`.
 *
 * Logging (spec §13, §12.1): one `[field-guide] {json}` line per request with
 * the repository id, the short SHA, `auth: "session" | "capability"`, the
 * status, the outcome code and, for GitHub failures, the upstream code. Never
 * the capability, the file path, a token, an upstream body or an exception
 * message.
 */

import "server-only";
import { CredentialError, TokenScopeError, UpstreamError } from "@/lib/github/errors";
import { FIELD_GUIDE_FILE_CAP_BYTES } from "./caps";
import {
  fieldGuideCapabilityUrl,
  splitCapabilitySegment,
  type CapabilitySigner,
} from "./capability";
import { contentTypeFor } from "./content-type";
import { FIELD_GUIDE_ERROR_CACHE_CONTROL, fieldGuideHeaders, isFieldGuideFontFile } from "./csp";
import { NotPresentError, TooLargeError } from "./errors";
import { normaliseGuidePath } from "./path";
import type { KnowledgeReader } from "./reader";
import {
  COMMIT_SHA_RE,
  REPOSITORY_ID_RE,
  guardKnowledgeRequest,
  type KnowledgeAuth,
  type KnowledgeGuardDeps,
} from "./route-guards";

export type FieldGuideErrorCode =
  | "FG_UNAUTHORIZED"
  | "FG_CAPABILITY_INVALID"
  | "FG_NOT_FOUND"
  | "FG_TYPE"
  | "FG_TOO_LARGE"
  | "FG_UPSTREAM"
  | "FG_INTERNAL";

const STATUS: Record<FieldGuideErrorCode, number> = {
  FG_UNAUTHORIZED: 401,
  FG_CAPABILITY_INVALID: 401,
  FG_NOT_FOUND: 404,
  FG_TYPE: 415,
  FG_TOO_LARGE: 413,
  FG_UPSTREAM: 502,
  FG_INTERNAL: 500,
};

const ERROR_CONTENT_TYPE = "text/plain; charset=utf-8";

interface SharedDeps extends KnowledgeGuardDeps {
  /** The process capability signer, or null when the key is missing (fail closed). */
  capabilities: () => CapabilitySigner | null;
  /** Milliseconds since the epoch. */
  now?: () => number;
  logger?: Pick<Console, "info" | "warn" | "error">;
}

export interface FieldGuideRouteDeps extends SharedDeps {
  reader: Pick<KnowledgeReader, "readArtifact">;
}

export interface FieldGuideRouteContext {
  params: Promise<{ id: string; sha: string; path: string[] }>;
}

function isUpstreamFailure(err: unknown): err is UpstreamError | CredentialError | TokenScopeError {
  return (
    err instanceof UpstreamError || err instanceof CredentialError || err instanceof TokenScopeError
  );
}

function logLine(
  logger: Pick<Console, "info" | "warn" | "error">,
  tag: string,
  fields: Record<string, unknown>,
  status: number,
): void {
  const text = `${tag} ${JSON.stringify(fields)}`;
  if (status >= 500 && status !== 502) logger.error(text);
  else if (fields.cause === "TOKEN_SCOPE_REJECTED") logger.error(text);
  else if (status >= 400) logger.warn(text);
  else logger.info(text);
}

/** The repository id and short SHA a log line may carry (syntax-checked only). */
function logIds(id: unknown, sha: unknown): { repoId: string | null; sha: string | null } {
  return {
    repoId: typeof id === "string" && REPOSITORY_ID_RE.test(id) ? id.toLowerCase() : null,
    sha: typeof sha === "string" && COMMIT_SHA_RE.test(sha) ? sha.slice(0, 7) : null,
  };
}

export function createFieldGuideRouteHandler(
  deps: FieldGuideRouteDeps,
): (request: Request, context: FieldGuideRouteContext) => Promise<Response> {
  const logger = deps.logger ?? console;
  const now = deps.now ?? Date.now;

  return async function handleFieldGuideRequest(_request, context) {
    let capabilityUrl = false;
    let auth: KnowledgeAuth | null = null;
    let line: Record<string, unknown> = { event: "field_guide_request", repoId: null, sha: null };

    const finish = (res: Response, outcome: string, cause?: string): Response => {
      logLine(
        logger,
        "[field-guide]",
        { ...line, auth, status: res.status, outcome, ...(cause ? { cause } : {}) },
        res.status,
      );
      return res;
    };
    const fail = (code: FieldGuideErrorCode, cause?: string): Response =>
      finish(
        new Response(code, {
          status: STATUS[code],
          headers: fieldGuideHeaders({
            ok: false,
            contentType: ERROR_CONTENT_TYPE,
            capability: capabilityUrl,
          }),
        }),
        code,
        cause,
      );

    try {
      const { id, sha, path } = await context.params;
      line = { ...line, ...logIds(id, sha) };
      const segments = Array.isArray(path) ? path.map((s) => (typeof s === "string" ? s : "")) : [];
      const { capability, rest } = splitCapabilitySegment(segments);
      capabilityUrl = capability !== null;
      if (capabilityUrl) auth = "capability";

      let check = null;
      if (capability !== null) {
        const signer = deps.capabilities();
        check = {
          value: capability,
          // No signer (missing key) → nothing verifies: fail closed, no fallback key.
          verify: (value: string, repoId: string, s: string) =>
            signer !== null && signer.verify(value, repoId, s, now()),
        };
      }

      const guard = await guardKnowledgeRequest(deps, { id, sha }, { capability: check });
      if (!guard.ok) {
        if (guard.status === 401) {
          if (!capabilityUrl) auth = "session";
          return fail(capabilityUrl ? "FG_CAPABILITY_INVALID" : "FG_UNAUTHORIZED");
        }
        return fail("FG_NOT_FOUND", guard.reason);
      }
      auth = guard.auth;

      const normalised = normaliseGuidePath(rest);
      if (!normalised.ok) return fail("FG_NOT_FOUND", "path");
      const fileName = normalised.segments[normalised.segments.length - 1] as string;
      const contentType = contentTypeFor(fileName);
      if (contentType === null) return fail("FG_TYPE");

      let bytes: Uint8Array;
      try {
        bytes = await deps.reader.readArtifact(
          guard.repository,
          sha,
          normalised.repositoryPath,
          FIELD_GUIDE_FILE_CAP_BYTES,
        );
      } catch (err) {
        if (err instanceof NotPresentError) return fail("FG_NOT_FOUND", "not_present");
        if (err instanceof TooLargeError) return fail("FG_TOO_LARGE");
        throw err;
      }

      // A copy: the reader's bytes may be the shared LRU entry, which a
      // response body must never detach or alter (DR-05).
      const body = bytes.slice();
      line = { ...line, bytes: body.byteLength };
      return finish(
        new Response(body, {
          status: 200,
          headers: fieldGuideHeaders({
            ok: true,
            contentType,
            capability: capabilityUrl,
            // D-39: only a capability-authorised font, never a session one.
            fontCors: guard.auth === "capability" && isFieldGuideFontFile(fileName),
          }),
        }),
        "ok",
      );
    } catch (err) {
      if (isUpstreamFailure(err)) return fail("FG_UPSTREAM", err.code);
      // Never the message or stack: it may carry anything (ADR-009).
      return fail("FG_INTERNAL");
    }
  };
}

// ------------------------------------------------------------- full screen

export type FieldGuideOpenDeps = SharedDeps;

export interface FieldGuideOpenContext {
  params: Promise<{ id: string }>;
}

/**
 * `GET /repositories/[id]/field-guide/open?sha=…` (spec §12.1 "Full screen").
 * Requires a session, mints a fresh capability for the stored repository id
 * and the SHA, and answers 303 to the capability URL. No raw capability URL is
 * rendered for copying; the redirect is `no-store`. A missing key mints
 * nothing (500 `FG_INTERNAL`, cause `CAPABILITY_KEY_MISSING`).
 */
export function createFieldGuideOpenHandler(
  deps: FieldGuideOpenDeps,
): (request: Request, context: FieldGuideOpenContext) => Promise<Response> {
  const logger = deps.logger ?? console;
  const now = deps.now ?? Date.now;

  return async function handleFieldGuideOpen(request, context) {
    let line: Record<string, unknown> = { event: "field_guide_open", repoId: null, sha: null };
    const finish = (res: Response, outcome: string, cause?: string): Response => {
      logLine(
        logger,
        "[field-guide]",
        { ...line, auth: "session", status: res.status, outcome, ...(cause ? { cause } : {}) },
        res.status,
      );
      return res;
    };
    const fail = (code: FieldGuideErrorCode, cause?: string): Response =>
      finish(
        new Response(code, {
          status: STATUS[code],
          headers: {
            "Content-Type": ERROR_CONTENT_TYPE,
            "Cache-Control": FIELD_GUIDE_ERROR_CACHE_CONTROL,
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
          },
        }),
        code,
        cause,
      );

    try {
      const { id } = await context.params;
      const shas = new URL(request.url).searchParams.getAll("sha");
      const sha = shas.length === 1 ? shas[0] : undefined;
      line = { ...line, ...logIds(id, sha) };

      const guard = await guardKnowledgeRequest(deps, { id, sha });
      if (!guard.ok) {
        return guard.status === 401 ? fail("FG_UNAUTHORIZED") : fail("FG_NOT_FOUND", guard.reason);
      }
      const signer = deps.capabilities();
      if (signer === null) return fail("FG_INTERNAL", "CAPABILITY_KEY_MISSING");

      const repoId = guard.repository.id;
      const location = fieldGuideCapabilityUrl(
        repoId,
        sha as string,
        signer.mint(repoId, sha as string, now()),
      );
      return finish(
        new Response(null, {
          status: 303,
          headers: {
            Location: location,
            "Cache-Control": FIELD_GUIDE_ERROR_CACHE_CONTROL,
            "Referrer-Policy": "no-referrer",
          },
        }),
        "redirect",
      );
    } catch {
      return fail("FG_INTERNAL");
    }
  };
}
