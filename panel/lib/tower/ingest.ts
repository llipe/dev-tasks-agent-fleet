/**
 * S-223 (#491) — the tower ingest pipeline (spec §6.1, §7, §12, §13).
 *
 * Pure over injected dependencies, so the route stays thin and the order of
 * checks is unit tested. The order is fixed and security-relevant (D-38); the
 * first failing check decides the answer:
 *
 *   1. token            → 401 `unauthorized`, one fixed body for every failure
 *                         (D-23). Nothing else runs: the body is not read.
 *   2. body size        → 413 `too_large`. The reader stops within one chunk
 *                         past 1 MiB, with or without `Content-Length` (D-52).
 *   3. JSON parse       → 422 `invalid` (UTF-8, then JSON).
 *   4. repository match → 403 `forbidden` when the payload names another
 *                         repository, both sides lowercased (D-50). A body that
 *                         is not an object, or whose `repository` is missing or
 *                         not a string, is 422 here (D-65).
 *   5. contract         → 422 `invalid`, from `validatePush` with the clock and
 *                         `push_retention_days` (D-61, D-71).
 *   6. apply            → 202 `accepted` or 200 `duplicate` (D-25).
 *
 * Every refusal after the token check is recorded through `record` with its
 * outcome and, when readable, the push's `push_id` and `kind` (D-33, D-35);
 * it changes no tower data. A repository found gone on any path — the context
 * lookup, a rejection record or the apply — is answered with the fixed 401 and
 * nothing is recorded (D-66, D-76).
 *
 * Logging (spec §12, §13): one JSON line per answer with the status, the
 * outcome, the repository id once known and the `push_id` when it is a UUID.
 * The token, the `Authorization` header and the body are never logged; an
 * unhandled error logs its name only.
 */

import {
  SUPPORTED_CONTRACT_VERSIONS,
  validatePush,
  type ContractError,
  type TowerPush,
} from "@/lib/tower/contract";
import type { TowerApplyResult } from "@/lib/tower/queries";
import type { TowerTokenVerification } from "@/lib/tower/token";

/** 1 MiB (spec §6.1.1). */
export const TOWER_MAX_BODY_BYTES = 1_048_576;

export type TowerRejectionOutcome = "rejected_payload" | "rejected_size" | "rejected_repository";

/** What a refusal after the token check records in `tower_pushes` (D-33). */
export interface TowerRejection {
  outcome: TowerRejectionOutcome;
  /** The push's `push_id` when it is a UUID (lowercased), else null. */
  pushId: string | null;
  /** `snapshot` or `event` when the body says so, else null. */
  kind: "snapshot" | "event" | null;
}

/** The repository facts the pipeline needs after the token check. */
export interface TowerIngestContext {
  /** `tower_repositories.full_name`, lowercase. */
  fullName: string;
  /** `tower.config` `push_retention_days`, at least 1 (D-67, D-71). */
  pushRetentionDays: number;
}

/** The database side of the pipeline. Implemented in `lib/tower/queries.ts`. */
export interface TowerIngestStore {
  /** The repository's name and retention, or null when it is gone (D-76). */
  context(repositoryId: string): Promise<TowerIngestContext | null>;
  /** Record a refusal atomically; `unknown_repository` when it is gone (D-76). */
  record(
    repositoryId: string,
    rejection: TowerRejection,
  ): Promise<"recorded" | "unknown_repository">;
  apply(repositoryId: string, push: TowerPush): Promise<TowerApplyResult>;
}

export interface IngestDeps extends TowerIngestStore {
  /** `verifyTowerToken` over the real lookup. Throws on a database failure (→ 500). */
  verify(authorization: string | null): Promise<TowerTokenVerification>;
  /** The body bytes, or null when it is over 1 MiB. Called only after `verify` succeeds. */
  readBody(): Promise<Uint8Array | null>;
  log(fields: Record<string, unknown>): void;
  /** Defaults to `validatePush`; injectable so tests can record the call. */
  validate?: typeof validatePush;
  now?: () => Date;
}

export interface IngestResult {
  status: number;
  body: Record<string, unknown>;
}

/** The fixed bodies (spec §6.1 responses). Frozen: every 401 shares one value. */
export const TOWER_INGEST_BODIES = Object.freeze({
  duplicate: Object.freeze({ status: "duplicate" }),
  unauthorized: Object.freeze({ status: "unauthorized" }),
  forbidden: Object.freeze({ status: "forbidden" }),
  tooLarge: Object.freeze({ status: "too_large", limit_bytes: TOWER_MAX_BODY_BYTES }),
  error: Object.freeze({ status: "error" }),
});

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
/** An error name is logged only when it looks like one (`TypeError`, `DatabaseError`). */
const ERROR_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;

type JsonObject = Record<string, unknown>;

const isObject = (v: unknown): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function invalid(errors: ContractError[]): JsonObject {
  return { status: "invalid", supported_versions: [...SUPPORTED_CONTRACT_VERSIONS], errors };
}

/** `push_id` and `kind` when they can be read from a parsed body (D-33). */
function readable(parsed: unknown): Pick<TowerRejection, "pushId" | "kind"> {
  if (!isObject(parsed)) return { pushId: null, kind: null };
  const id = parsed.push_id;
  const kind = parsed.kind;
  return {
    pushId: typeof id === "string" && UUID.test(id) ? id.toLowerCase() : null,
    kind: kind === "snapshot" || kind === "event" ? kind : null,
  };
}

function decode(raw: Uint8Array): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)) };
  } catch {
    return { ok: false };
  }
}

export async function ingestTowerPush(
  deps: IngestDeps,
  authorization: string | null,
): Promise<IngestResult> {
  let repositoryId: string | undefined;
  let pushId: string | null = null;

  const finish = (status: number, body: JsonObject, outcome: string): IngestResult => {
    const fields: JsonObject = { at: "tower_ingest", status, outcome };
    if (repositoryId !== undefined) fields.repository_id = repositoryId;
    if (pushId !== null) fields.push_id = pushId;
    deps.log(fields);
    return { status, body };
  };
  const unauthorized = () => finish(401, TOWER_INGEST_BODIES.unauthorized, "unauthorized");

  try {
    // 1. Token. Nothing is read before it verifies (D-23, spec §12).
    const verdict = await deps.verify(authorization);
    if (!verdict.ok) return unauthorized();
    const repoId = verdict.repositoryId;
    repositoryId = repoId;

    const reject = async (
      rejection: TowerRejection,
      status: number,
      body: JsonObject,
    ): Promise<IngestResult> => {
      pushId = rejection.pushId;
      const recorded = await deps.record(repoId, rejection);
      if (recorded === "unknown_repository") return unauthorized();
      return finish(status, body, rejection.outcome);
    };

    // 2. Size, read as a capped stream (D-52).
    const raw = await deps.readBody();
    if (raw === null) {
      return reject(
        { outcome: "rejected_size", pushId: null, kind: null },
        413,
        TOWER_INGEST_BODIES.tooLarge,
      );
    }

    // 3. JSON.
    const decoded = decode(raw);
    if (!decoded.ok) {
      return reject(
        { outcome: "rejected_payload", pushId: null, kind: null },
        422,
        invalid([{ path: "$", message: "the body is not valid JSON" }]),
      );
    }
    const parsed = decoded.value;
    const ids = readable(parsed);
    const payloadRejection: TowerRejection = { outcome: "rejected_payload", ...ids };

    // 4. Repository match. A missing or non-string name is a contract failure (D-65).
    if (!isObject(parsed)) {
      return reject(
        payloadRejection,
        422,
        invalid([{ path: "$", message: "the body must be a JSON object" }]),
      );
    }
    if (!Object.prototype.hasOwnProperty.call(parsed, "repository")) {
      return reject(
        payloadRejection,
        422,
        invalid([{ path: "repository", message: "is required" }]),
      );
    }
    if (typeof parsed.repository !== "string") {
      return reject(
        payloadRejection,
        422,
        invalid([{ path: "repository", message: "must be a string" }]),
      );
    }
    const context = await deps.context(repoId);
    if (context === null) return unauthorized();
    if (parsed.repository.toLowerCase() !== context.fullName.toLowerCase()) {
      return reject({ outcome: "rejected_repository", ...ids }, 403, TOWER_INGEST_BODIES.forbidden);
    }

    // 5. Contract version 1, with the clock and the retention as parameters (D-71).
    const validate = deps.validate ?? validatePush;
    const result = validate(parsed, {
      now: deps.now?.() ?? new Date(),
      pushRetentionDays: context.pushRetentionDays,
    });
    if (!result.ok) {
      return reject(payloadRejection, 422, invalid(result.errors));
    }

    // 6. Apply. The repository id is the token's, never the payload's (spec §7).
    pushId = result.push.push_id;
    const applied = await deps.apply(repoId, result.push);
    switch (applied.outcome) {
      case "accepted":
        return finish(
          202,
          {
            status: "accepted",
            placed_events: applied.placedEvents,
            ignored_events: applied.ignoredEvents,
          },
          "accepted",
        );
      case "duplicate":
        return finish(200, TOWER_INGEST_BODIES.duplicate, "duplicate");
      case "unknown_repository":
        return unauthorized();
    }
  } catch (err) {
    // Only the name: a message can carry Postgres detail or request content.
    const name = err instanceof Error && ERROR_NAME.test(err.name) ? err.name : "unknown";
    const fields: JsonObject = {
      at: "tower_ingest",
      status: 500,
      outcome: "error",
      error_name: name,
    };
    if (repositoryId !== undefined) fields.repository_id = repositoryId;
    deps.log(fields);
    return { status: 500, body: TOWER_INGEST_BODIES.error };
  }
}
