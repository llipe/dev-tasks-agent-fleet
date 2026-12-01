/**
 * S-221 (#489) — the tower ingestion contract, version 1 (spec §6.1, §6.1.1).
 *
 * `validatePush(input, { now, pushRetentionDays })` checks a parsed JSON body
 * against version 1 and returns either a normalized push or at most 20 errors.
 * It is pure: the clock and `push_retention_days` are parameters (D-71), so
 * the route (S-223) reads the retention from `tower.config` and tests fix the
 * clock. It never throws on any JSON input; it throws a `TypeError` only for
 * bad options, which is a programming error.
 *
 * Rules, each traced to the decision that set it:
 *   - `contract_version` must be 1; anything else is the only error reported,
 *     and every failure names the supported versions `[1]` (FR-7).
 *   - `push_id` is a UUID (the `uuid` column of S-219); normalized to lowercase.
 *   - `repository` is a required string (D-65); normalized to lowercase (D-50).
 *     Matching it to the token is the route's check, not this module's.
 *   - Unknown fields are ignored at every level and dropped from the
 *     normalized push; the `lanes` block is kept untouched (D-18, D-47).
 *   - Step and stage keys and results are the names of `names.ts` (D-49);
 *     `skipped` needs a non-empty `reason` (spec §5.2).
 *   - Every timestamp more than 5 minutes after `now` is refused, and
 *     `sent_at` more than `pushRetentionDays` before `now` is refused; both
 *     comparisons are strict, so a value exactly at the boundary is accepted
 *     (D-47, D-61).
 *   - The §6.1.1 lengths and list sizes (D-47) and the numeric bounds
 *     (D-67, D-75). Integers stored in `integer` columns are also capped at
 *     2,147,483,647 and token counts at 2^53 − 1, so a valid push can never
 *     overflow a column of the S-219 schema.
 *   - Every string kept in the normalized push, and every key and string in
 *     `lanes`, is free of U+0000 and unpaired UTF-16 surrogates; a timestamp
 *     has a year from 0001 to 9999 and a UTC offset within ±15:59. These are
 *     the values PostgreSQL accepts, so a valid push never fails in the apply
 *     function as a 500 (verifier DR-1). Timestamps keep the offset as sent;
 *     S-222 compares them as `timestamptz`, never as text.
 *   - A PRD slug, a wave key within its PRD and an issue number appear at most
 *     once per snapshot, since each is the natural key the apply function
 *     upserts on (S-222).
 *
 * Errors carry a `path` built only from keys and indexes, truncated to 200
 * characters, and a fixed `message`; no value from the input is ever echoed
 * (D-48). A scalar the push omits stays absent from the normalized push, so
 * the apply function can tell "omitted, keep the stored value" from an
 * explicit `null` (spec §8.2).
 */

import {
  CELL_RESULTS,
  COVERAGE_GATE_VALUES,
  EVIDENCE_KINDS,
  ISSUE_STEP_KEYS,
  LANES_STATUSES,
  PUSH_KINDS,
  ROADMAP_STATUSES,
  TOWER_EVENT_KINDS,
  WAVE_STAGE_KEYS,
  type CellResult,
  type CoverageGateValue,
  type EvidenceKind,
  type IssueStepKey,
  type LanesStatus,
  type RoadmapStatus,
  type WaveStageKey,
} from "@/lib/tower/names";

// ---------------------------------------------------------------------------
// Public constants
// ---------------------------------------------------------------------------

export const SUPPORTED_CONTRACT_VERSIONS = [1] as const;

/** At most this many errors are returned (spec §6.1). */
export const MAX_CONTRACT_ERRORS = 20;

/** A path longer than this is truncated (D-48). */
export const MAX_ERROR_PATH_LENGTH = 200;

/** A timestamp may be at most this far after the server clock (D-47). */
export const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

/** Spec §6.1.1 (D-47). Lengths are in UTF-16 code units, as `String.length`. */
export const CONTRACT_LIMITS = {
  /** `repository`, `branch`, and a pull request's `base` (a branch name). */
  repository: 200,
  branch: 200,
  /** PRD `slug`, wave `key`, `workflow_agent`, `model`, `review_id`, `sender.*`, a pull request's `state`. */
  shortName: 100,
  /** PRD `title`, issue `title`, wave `name`. */
  title: 300,
  /** Wave `scope`, every `reason`, `blocked_on_owner.note`. */
  longText: 1000,
  /** `evidence.ref`, a pull request's `url`. */
  reference: 500,
  prds: 200,
  waves: 50,
  issues: 2000,
  pullRequests: 20,
  laneCrew: 20,
  laneWaitingOnOwner: 50,
} as const;

/** The largest value of a PostgreSQL `integer` column. */
export const MAX_INTEGER = 2_147_483_647;

/** The largest token count (the safe-integer range of a JSON number). */
export const MAX_TOKENS = Number.MAX_SAFE_INTEGER;

// ---------------------------------------------------------------------------
// Normalized types
// ---------------------------------------------------------------------------

export interface ContractError {
  path: string;
  message: string;
}

export interface Evidence {
  kind: EvidenceKind;
  ref: string;
}

/** A result cell (spec §5.2) as sent; the apply function adds received time and branch. */
export interface Cell {
  result: CellResult;
  observed_at: string;
  reason: string | null;
  evidence: Evidence | null;
}

export interface PullRequest {
  number: number;
  url: string;
  state: string;
  base: string;
}

export interface Sender {
  cli_version?: string | null;
  platform?: string | null;
}

export interface Wave {
  key: string;
  name?: string | null;
  scope?: string | null;
  position?: number;
  stages?: Partial<Record<WaveStageKey, Cell>>;
}

export interface Prd {
  slug: string;
  title?: string | null;
  roadmap_status?: RoadmapStatus | null;
  waves?: Wave[];
}

export interface Issue {
  number: number;
  title?: string | null;
  prd_slug?: string | null;
  wave_key?: string | null;
  steps?: Partial<Record<IssueStepKey, Cell>>;
  subtasks?: { done: number; total: number } | null;
  coverage_gate?: { value: CoverageGateValue; reason: string | null } | null;
  drift_findings?: number | null;
  pull_requests?: PullRequest[];
  blocked_on_owner?: { since: string; note: string | null } | null;
}

/** The lanes block, validated on its envelope and stored untouched (D-18). */
export interface Lanes {
  status: LanesStatus;
  observed_at: string;
  crew?: unknown[];
  waiting_on_owner?: unknown[];
  [key: string]: unknown;
}

interface EventBase {
  observed_at: string;
  workflow_agent: string | null;
  evidence: Evidence | null;
}

export type TowerEvent =
  | (EventBase & {
      kind: "step_result";
      issue_number: number;
      step: IssueStepKey;
      result: CellResult;
      reason: string | null;
    })
  | (EventBase & {
      kind: "stage_result";
      prd_slug: string;
      wave_key: string;
      stage: WaveStageKey;
      result: CellResult;
      reason: string | null;
    })
  | (EventBase & { kind: "block_raised"; issue_number: number; on_owner: boolean })
  | (EventBase & { kind: "block_cleared"; issue_number: number })
  | (EventBase & { kind: "pull_request_linked"; issue_number: number; pull_request: PullRequest })
  | (EventBase & {
      kind: "changes_requested";
      issue_number: number;
      pull_request: { number: number };
      review_id: string;
    })
  | (EventBase & {
      kind: "session_ended";
      issue_number: number | null;
      prd_slug: string | null;
      wave_key: string | null;
      usage: { model: string; input_tokens: number; output_tokens: number };
    });

interface Envelope {
  contract_version: 1;
  push_id: string;
  repository: string;
  branch: string;
  is_default_branch: boolean;
  sent_at: string;
  sender?: Sender;
}

export interface SnapshotPush extends Envelope {
  kind: "snapshot";
  prds: Prd[];
  issues: Issue[];
  lanes?: Lanes;
}

export interface EventPush extends Envelope {
  kind: "event";
  event: TowerEvent;
}

export type TowerPush = SnapshotPush | EventPush;

export type ValidatePushResult =
  | { ok: true; push: TowerPush }
  | { ok: false; supported_versions: number[]; errors: ContractError[] };

export interface ValidatePushOptions {
  /** The server clock. */
  now: Date;
  /** `tower.config.push_retention_days` (D-61, D-71). */
  pushRetentionDays: number;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

type JsonObject = Record<string, unknown>;

/** Returned by a field check that failed; the error is already recorded. */
const BAD = Symbol("bad");
type Checked<V> = V | typeof BAD;

const DAY_MS = 86_400_000;

/**
 * PostgreSQL `text` and `jsonb` refuse U+0000, and a lone UTF-16 surrogate
 * cannot be encoded as UTF-8, so either would fail inside the apply function
 * (S-222) as a 500 instead of a 422 (verifier DR-1).
 */
const NUL = String.fromCharCode(0);
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const UNSAFE_TEXT_MESSAGE = "must not contain a NUL character or an unpaired UTF-16 surrogate";

/** PostgreSQL `timestamptz` input refuses a UTC offset of 16 hours or more (DR-1). */
const MAX_OFFSET_HOURS = 15;

function isStorableText(value: string): boolean {
  return !value.includes(NUL) && !LONE_SURROGATE.test(value);
}

/**
 * Every key and string anywhere inside `value` is storable. Iterative, so a
 * deeply nested block cannot overflow the stack.
 */
function isStorableJson(value: unknown): boolean {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node === "string") {
      if (!isStorableText(node)) return false;
    } else if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
    } else if (node !== null && typeof node === "object") {
      for (const [name, item] of Object.entries(node)) {
        if (!isStorableText(name)) return false;
        stack.push(item);
      }
    }
  }
  return true;
}
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-](\d{2}):(\d{2}))$/;

class Context {
  readonly errors: ContractError[] = [];
  constructor(
    readonly nowMs: number,
    readonly retentionMs: number,
  ) {}

  fail(path: string, message: string): typeof BAD {
    if (this.errors.length < MAX_CONTRACT_ERRORS) {
      this.errors.push({ path: path.slice(0, MAX_ERROR_PATH_LENGTH), message });
    }
    return BAD;
  }

  get full(): boolean {
    return this.errors.length >= MAX_CONTRACT_ERRORS;
  }
}

function key(path: string, name: string): string {
  return path ? `${path}.${name}` : name;
}

function index(path: string, i: number): string {
  return `${path}[${i}]`;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Own properties only, so `__proto__` and inherited names are never read. */
function has(obj: JsonObject, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, name) && obj[name] !== undefined;
}

function get(obj: JsonObject, name: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, name) ? obj[name] : undefined;
}

function oneOf<V extends string>(list: readonly V[], value: unknown): value is V {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// -- field checks -----------------------------------------------------------

function checkString(
  ctx: Context,
  value: unknown,
  path: string,
  max: number,
  min = 1,
): Checked<string> {
  if (typeof value !== "string") return ctx.fail(path, "must be a string");
  if (!isStorableText(value)) return ctx.fail(path, UNSAFE_TEXT_MESSAGE);
  if (value.length < min) return ctx.fail(path, "must not be empty");
  if (value.length > max) return ctx.fail(path, `must be at most ${max} characters`);
  return value;
}

function checkInteger(
  ctx: Context,
  value: unknown,
  path: string,
  min: number,
  max = MAX_INTEGER,
): Checked<number> {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return ctx.fail(path, "must be an integer");
  }
  if (value < min) return ctx.fail(path, `must be at least ${min}`);
  if (value > max) return ctx.fail(path, "is too large");
  return value;
}

function checkBoolean(ctx: Context, value: unknown, path: string): Checked<boolean> {
  return typeof value === "boolean" ? value : ctx.fail(path, "must be true or false");
}

function checkEnum<V extends string>(
  ctx: Context,
  value: unknown,
  path: string,
  list: readonly V[],
  what: string,
): Checked<V> {
  return oneOf(list, value) ? value : ctx.fail(path, `must be one of the ${what}`);
}

/** RFC 3339 date-time with a zone; refused when more than 5 minutes ahead. */
function checkTimestamp(ctx: Context, value: unknown, path: string): Checked<string> {
  if (typeof value !== "string") return ctx.fail(path, "must be an RFC 3339 timestamp string");
  const m = TIMESTAMP.exec(value);
  if (!m) return ctx.fail(path, "must be an RFC 3339 timestamp with a time zone");
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const offH = m[9] === undefined ? 0 : Number(m[9]);
  const offM = m[10] === undefined ? 0 : Number(m[10]);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    year < 1 ||
    offH > MAX_OFFSET_HOURS ||
    offM > 59
  ) {
    return ctx.fail(path, "must be a valid date and time");
  }
  const fraction = m[7] ? m[7].slice(0, 4) : "";
  const ms = Date.parse(`${value.slice(0, 19)}${fraction}${m[8]}`);
  if (!Number.isFinite(ms)) return ctx.fail(path, "must be a valid date and time");
  if (ms - ctx.nowMs > MAX_FUTURE_SKEW_MS) {
    return ctx.fail(path, "must not be more than 5 minutes after the server clock");
  }
  return value;
}

/** An optional, nullable field: absent stays absent, `null` stays `null`. */
function optional<V>(
  ctx: Context,
  obj: JsonObject,
  name: string,
  path: string,
  check: (value: unknown, path: string) => Checked<V>,
  out: JsonObject,
  nullable = true,
): void {
  if (!Object.prototype.hasOwnProperty.call(obj, name)) return;
  const value = obj[name];
  if (value === undefined) return;
  const p = key(path, name);
  if (value === null) {
    if (nullable) out[name] = null;
    else ctx.fail(p, "must not be null");
    return;
  }
  const checked = check(value, p);
  if (checked !== BAD) out[name] = checked;
}

function required<V>(
  ctx: Context,
  obj: JsonObject,
  name: string,
  path: string,
  check: (value: unknown, path: string) => Checked<V>,
): Checked<V> {
  const p = key(path, name);
  if (!has(obj, name)) return ctx.fail(p, "is required");
  return check(obj[name], p);
}

function checkList(ctx: Context, value: unknown, path: string, max: number): Checked<unknown[]> {
  if (!Array.isArray(value)) return ctx.fail(path, "must be an array");
  if (value.length > max) return ctx.fail(path, `must hold at most ${max} items`);
  return value;
}

// -- composite checks -------------------------------------------------------

function checkEvidence(ctx: Context, value: unknown, path: string): Checked<Evidence> {
  if (!isObject(value)) return ctx.fail(path, "must be an object");
  const kind = required(ctx, value, "kind", path, (v, p) =>
    checkEnum(ctx, v, p, EVIDENCE_KINDS, "evidence kinds"),
  );
  const ref = required(ctx, value, "ref", path, (v, p) =>
    checkString(ctx, v, p, CONTRACT_LIMITS.reference),
  );
  if (kind === BAD || ref === BAD) return BAD;
  return { kind, ref };
}

function checkReason(
  ctx: Context,
  obj: JsonObject,
  path: string,
  result: Checked<CellResult>,
): Checked<string | null> {
  const p = key(path, "reason");
  const value = get(obj, "reason");
  if (value === undefined || value === null || value === "") {
    if (result === "skipped") return ctx.fail(p, "is required when result is skipped");
    if (value === "") return ctx.fail(p, "must not be empty");
    return null;
  }
  return checkString(ctx, value, p, CONTRACT_LIMITS.longText);
}

function checkEvidenceField(ctx: Context, obj: JsonObject, path: string): Checked<Evidence | null> {
  const value = get(obj, "evidence");
  if (value === undefined || value === null) return null;
  return checkEvidence(ctx, value, key(path, "evidence"));
}

function checkCell(ctx: Context, value: unknown, path: string): Checked<Cell> {
  if (!isObject(value)) return ctx.fail(path, "must be an object");
  const result = required(ctx, value, "result", path, (v, p) =>
    checkEnum(ctx, v, p, CELL_RESULTS, "results"),
  );
  const observed = required(ctx, value, "observed_at", path, (v, p) => checkTimestamp(ctx, v, p));
  const reason = checkReason(ctx, value, path, result);
  const evidence = checkEvidenceField(ctx, value, path);
  if (result === BAD || observed === BAD || reason === BAD || evidence === BAD) return BAD;
  return { result, observed_at: observed, reason, evidence };
}

function checkCells<K extends string>(
  ctx: Context,
  value: unknown,
  path: string,
  keys: readonly K[],
  what: string,
): Checked<Partial<Record<K, Cell>>> {
  if (!isObject(value)) return ctx.fail(path, "must be an object");
  const out: Partial<Record<K, Cell>> = {};
  let bad = false;
  for (const name of Object.keys(value)) {
    const p = key(path, name);
    if (!oneOf(keys, name)) {
      ctx.fail(p, `is not one of the ${what}`);
      bad = true;
      continue;
    }
    const cell = checkCell(ctx, value[name], p);
    if (cell === BAD) bad = true;
    else out[name] = cell;
  }
  return bad ? BAD : out;
}

function checkPullRequest(ctx: Context, value: unknown, path: string): Checked<PullRequest> {
  if (!isObject(value)) return ctx.fail(path, "must be an object");
  const number = required(ctx, value, "number", path, (v, p) => checkInteger(ctx, v, p, 1));
  const url = required(ctx, value, "url", path, (v, p) =>
    checkString(ctx, v, p, CONTRACT_LIMITS.reference),
  );
  const state = required(ctx, value, "state", path, (v, p) =>
    checkString(ctx, v, p, CONTRACT_LIMITS.shortName),
  );
  const base = required(ctx, value, "base", path, (v, p) =>
    checkString(ctx, v, p, CONTRACT_LIMITS.branch),
  );
  if (number === BAD || url === BAD || state === BAD || base === BAD) return BAD;
  return { number, url, state, base };
}

function checkWave(ctx: Context, value: unknown, path: string): Checked<Wave> {
  if (!isObject(value)) return ctx.fail(path, "must be an object");
  const waveKey = required(ctx, value, "key", path, (v, p) =>
    checkString(ctx, v, p, CONTRACT_LIMITS.shortName),
  );
  const out: JsonObject = { key: waveKey };
  const before = ctx.errors.length;
  optional(
    ctx,
    value,
    "name",
    path,
    (v, p) => checkString(ctx, v, p, CONTRACT_LIMITS.title, 0),
    out,
  );
  optional(
    ctx,
    value,
    "scope",
    path,
    (v, p) => checkString(ctx, v, p, CONTRACT_LIMITS.longText, 0),
    out,
  );
  optional(ctx, value, "position", path, (v, p) => checkInteger(ctx, v, p, 0), out, false);
  optional(
    ctx,
    value,
    "stages",
    path,
    (v, p) => checkCells(ctx, v, p, WAVE_STAGE_KEYS, "wave stage keys"),
    out,
    false,
  );
  if (waveKey === BAD || ctx.errors.length !== before) return BAD;
  return out as unknown as Wave;
}

function checkPrd(ctx: Context, value: unknown, path: string): Checked<Prd> {
  if (!isObject(value)) return ctx.fail(path, "must be an object");
  const before = ctx.errors.length;
  const slug = required(ctx, value, "slug", path, (v, p) =>
    checkString(ctx, v, p, CONTRACT_LIMITS.shortName),
  );
  const out: JsonObject = { slug };
  optional(
    ctx,
    value,
    "title",
    path,
    (v, p) => checkString(ctx, v, p, CONTRACT_LIMITS.title, 0),
    out,
  );
  optional(
    ctx,
    value,
    "roadmap_status",
    path,
    (v, p) => checkEnum(ctx, v, p, ROADMAP_STATUSES, "roadmap statuses"),
    out,
  );
  if (has(value, "waves")) {
    const wavesPath = key(path, "waves");
    const list = checkList(ctx, value.waves, wavesPath, CONTRACT_LIMITS.waves);
    if (list !== BAD) {
      const waves: Wave[] = [];
      const keys = new Set<string>();
      list.forEach((item, i) => {
        if (ctx.full) return;
        const wave = checkWave(ctx, item, index(wavesPath, i));
        if (wave === BAD) return;
        if (keys.has(wave.key)) {
          ctx.fail(key(index(wavesPath, i), "key"), "must be unique within its PRD");
          return;
        }
        keys.add(wave.key);
        waves.push(wave);
      });
      out.waves = waves;
    }
  } else if (Object.prototype.hasOwnProperty.call(value, "waves") && value.waves === null) {
    ctx.fail(key(path, "waves"), "must be an array");
  }
  if (slug === BAD || ctx.errors.length !== before) return BAD;
  return out as unknown as Prd;
}

function checkIssue(ctx: Context, value: unknown, path: string): Checked<Issue> {
  if (!isObject(value)) return ctx.fail(path, "must be an object");
  const before = ctx.errors.length;
  const number = required(ctx, value, "number", path, (v, p) => checkInteger(ctx, v, p, 1));
  const out: JsonObject = { number };
  const shortName = (v: unknown, p: string) => checkString(ctx, v, p, CONTRACT_LIMITS.shortName);
  optional(
    ctx,
    value,
    "title",
    path,
    (v, p) => checkString(ctx, v, p, CONTRACT_LIMITS.title, 0),
    out,
  );
  optional(ctx, value, "prd_slug", path, shortName, out);
  optional(ctx, value, "wave_key", path, shortName, out);
  if (typeof out.wave_key === "string" && typeof out.prd_slug !== "string" && !ctx.full) {
    if (!has(value, "prd_slug") || value.prd_slug === null) {
      ctx.fail(key(path, "wave_key"), "requires prd_slug, since a wave belongs to a PRD");
    }
  }
  optional(
    ctx,
    value,
    "steps",
    path,
    (v, p) => checkCells(ctx, v, p, ISSUE_STEP_KEYS, "issue step keys"),
    out,
    false,
  );
  optional(
    ctx,
    value,
    "subtasks",
    path,
    (v, p) => {
      if (!isObject(v)) return ctx.fail(p, "must be an object");
      const done = required(ctx, v, "done", p, (x, q) => checkInteger(ctx, x, q, 0));
      const total = required(ctx, v, "total", p, (x, q) => checkInteger(ctx, x, q, 0));
      if (done === BAD || total === BAD) return BAD;
      if (done > total) return ctx.fail(key(p, "done"), "must not be greater than total");
      return { done, total };
    },
    out,
  );
  optional(
    ctx,
    value,
    "coverage_gate",
    path,
    (v, p) => {
      if (!isObject(v)) return ctx.fail(p, "must be an object");
      const gate = required(ctx, v, "value", p, (x, q) =>
        checkEnum(ctx, x, q, COVERAGE_GATE_VALUES, "coverage gate values"),
      );
      const reasonValue = get(v, "reason");
      const reason =
        reasonValue === undefined || reasonValue === null
          ? null
          : checkString(ctx, reasonValue, key(p, "reason"), CONTRACT_LIMITS.longText, 0);
      if (gate === BAD || reason === BAD) return BAD;
      return { value: gate, reason };
    },
    out,
  );
  optional(ctx, value, "drift_findings", path, (v, p) => checkInteger(ctx, v, p, 0), out);
  optional(
    ctx,
    value,
    "pull_requests",
    path,
    (v, p) => {
      const list = checkList(ctx, v, p, CONTRACT_LIMITS.pullRequests);
      if (list === BAD) return BAD;
      const prs: PullRequest[] = [];
      let bad = false;
      list.forEach((item, i) => {
        const pr = checkPullRequest(ctx, item, index(p, i));
        if (pr === BAD) bad = true;
        else prs.push(pr);
      });
      return bad ? BAD : prs;
    },
    out,
    false,
  );
  optional(
    ctx,
    value,
    "blocked_on_owner",
    path,
    (v, p) => {
      if (!isObject(v)) return ctx.fail(p, "must be an object");
      const since = required(ctx, v, "since", p, (x, q) => checkTimestamp(ctx, x, q));
      const noteValue = get(v, "note");
      const note =
        noteValue === undefined || noteValue === null
          ? null
          : checkString(ctx, noteValue, key(p, "note"), CONTRACT_LIMITS.longText, 0);
      if (since === BAD || note === BAD) return BAD;
      return { since, note };
    },
    out,
  );
  if (number === BAD || ctx.errors.length !== before) return BAD;
  return out as unknown as Issue;
}

function checkLanes(ctx: Context, value: unknown, path: string): Checked<Lanes> {
  if (!isObject(value)) return ctx.fail(path, "must be an object");
  const before = ctx.errors.length;
  required(ctx, value, "status", path, (v, p) =>
    checkEnum(ctx, v, p, LANES_STATUSES, "lanes statuses"),
  );
  required(ctx, value, "observed_at", path, (v, p) => checkTimestamp(ctx, v, p));
  if (has(value, "crew")) checkList(ctx, value.crew, key(path, "crew"), CONTRACT_LIMITS.laneCrew);
  if (has(value, "waiting_on_owner")) {
    checkList(
      ctx,
      value.waiting_on_owner,
      key(path, "waiting_on_owner"),
      CONTRACT_LIMITS.laneWaitingOnOwner,
    );
  }
  if (ctx.errors.length !== before) return BAD;
  // The block is stored untouched, so every key and string in it must be storable.
  if (!isStorableJson(value)) return ctx.fail(path, UNSAFE_TEXT_MESSAGE);
  try {
    // A deep copy, so the stored block cannot alias the caller's object.
    return JSON.parse(JSON.stringify(value)) as Lanes;
  } catch {
    return ctx.fail(path, "must be JSON");
  }
}

function checkSnapshot(ctx: Context, body: JsonObject, out: JsonObject): void {
  const prdsList = required(ctx, body, "prds", "", (v, p) =>
    checkList(ctx, v, p, CONTRACT_LIMITS.prds),
  );
  const prds: Prd[] = [];
  if (prdsList !== BAD) {
    const slugs = new Set<string>();
    prdsList.forEach((item, i) => {
      if (ctx.full) return;
      const prd = checkPrd(ctx, item, index("prds", i));
      if (prd === BAD) return;
      if (slugs.has(prd.slug)) {
        ctx.fail(key(index("prds", i), "slug"), "must be unique within the snapshot");
        return;
      }
      slugs.add(prd.slug);
      prds.push(prd);
    });
  }
  const issuesList = required(ctx, body, "issues", "", (v, p) =>
    checkList(ctx, v, p, CONTRACT_LIMITS.issues),
  );
  const issues: Issue[] = [];
  if (issuesList !== BAD) {
    const numbers = new Set<number>();
    issuesList.forEach((item, i) => {
      if (ctx.full) return;
      const issue = checkIssue(ctx, item, index("issues", i));
      if (issue === BAD) return;
      if (numbers.has(issue.number)) {
        ctx.fail(key(index("issues", i), "number"), "must be unique within the snapshot");
        return;
      }
      numbers.add(issue.number);
      issues.push(issue);
    });
  }
  out.prds = prds;
  out.issues = issues;
  if (has(body, "lanes")) {
    const lanes = checkLanes(ctx, body.lanes, "lanes");
    if (lanes !== BAD) out.lanes = lanes;
  } else if (get(body, "lanes") === null) {
    ctx.fail("lanes", "must be an object");
  }
}

function checkEvent(ctx: Context, value: unknown, path: string): Checked<TowerEvent> {
  if (!isObject(value)) return ctx.fail(path, "must be an object");
  const kind = required(ctx, value, "kind", path, (v, p) =>
    checkEnum(ctx, v, p, TOWER_EVENT_KINDS, "event kinds"),
  );
  if (kind === BAD) return BAD;
  const before = ctx.errors.length;
  const observed = required(ctx, value, "observed_at", path, (v, p) => checkTimestamp(ctx, v, p));
  const agentValue = get(value, "workflow_agent");
  const workflowAgent =
    agentValue === undefined || agentValue === null
      ? null
      : checkString(ctx, agentValue, key(path, "workflow_agent"), CONTRACT_LIMITS.shortName);
  const evidence = checkEvidenceField(ctx, value, path);
  const issueNumber = (): Checked<number> =>
    required(ctx, value, "issue_number", path, (v, p) => checkInteger(ctx, v, p, 1));
  const shortName = (name: string): Checked<string> =>
    required(ctx, value, name, path, (v, p) => checkString(ctx, v, p, CONTRACT_LIMITS.shortName));

  const common = { kind, observed_at: observed, workflow_agent: workflowAgent, evidence };
  let event: JsonObject;
  switch (kind) {
    case "step_result": {
      const issue_number = issueNumber();
      const step = required(ctx, value, "step", path, (v, p) =>
        checkEnum(ctx, v, p, ISSUE_STEP_KEYS, "issue step keys"),
      );
      const result = required(ctx, value, "result", path, (v, p) =>
        checkEnum(ctx, v, p, CELL_RESULTS, "results"),
      );
      const reason = checkReason(ctx, value, path, result);
      event = { ...common, issue_number, step, result, reason };
      break;
    }
    case "stage_result": {
      const prd_slug = shortName("prd_slug");
      const wave_key = shortName("wave_key");
      const stage = required(ctx, value, "stage", path, (v, p) =>
        checkEnum(ctx, v, p, WAVE_STAGE_KEYS, "wave stage keys"),
      );
      const result = required(ctx, value, "result", path, (v, p) =>
        checkEnum(ctx, v, p, CELL_RESULTS, "results"),
      );
      const reason = checkReason(ctx, value, path, result);
      event = { ...common, prd_slug, wave_key, stage, result, reason };
      break;
    }
    case "block_raised": {
      const issue_number = issueNumber();
      const on_owner = required(ctx, value, "on_owner", path, (v, p) => checkBoolean(ctx, v, p));
      event = { ...common, issue_number, on_owner };
      break;
    }
    case "block_cleared": {
      event = { ...common, issue_number: issueNumber() };
      break;
    }
    case "pull_request_linked": {
      const issue_number = issueNumber();
      const pull_request = required(ctx, value, "pull_request", path, (v, p) =>
        checkPullRequest(ctx, v, p),
      );
      event = { ...common, issue_number, pull_request };
      break;
    }
    case "changes_requested": {
      const issue_number = issueNumber();
      const pull_request = required(ctx, value, "pull_request", path, (v, p) => {
        if (!isObject(v)) return ctx.fail(p, "must be an object");
        const number = required(ctx, v, "number", p, (x, q) => checkInteger(ctx, x, q, 1));
        return number === BAD ? BAD : { number };
      });
      const review_id = shortName("review_id");
      event = { ...common, issue_number, pull_request, review_id };
      break;
    }
    case "session_ended": {
      const usage = required(ctx, value, "usage", path, (v, p) => {
        if (!isObject(v)) return ctx.fail(p, "must be an object");
        const model = required(ctx, v, "model", p, (x, q) =>
          checkString(ctx, x, q, CONTRACT_LIMITS.shortName),
        );
        const tokens = (name: string) =>
          required(ctx, v, name, p, (x, q) => checkInteger(ctx, x, q, 0, MAX_TOKENS));
        const input_tokens = tokens("input_tokens");
        const output_tokens = tokens("output_tokens");
        if (model === BAD || input_tokens === BAD || output_tokens === BAD) return BAD;
        return { model, input_tokens, output_tokens };
      });
      const namesIssue =
        get(value, "issue_number") !== undefined && get(value, "issue_number") !== null;
      const namesWave =
        (get(value, "prd_slug") ?? null) !== null || (get(value, "wave_key") ?? null) !== null;
      const targetPath = key(path, "issue_number");
      let target: JsonObject;
      if (namesIssue && namesWave) {
        ctx.fail(targetPath, "must not be combined with prd_slug and wave_key");
        target = {};
      } else if (namesIssue) {
        target = { issue_number: issueNumber(), prd_slug: null, wave_key: null };
      } else if (has(value, "prd_slug") && has(value, "wave_key")) {
        target = {
          issue_number: null,
          prd_slug: shortName("prd_slug"),
          wave_key: shortName("wave_key"),
        };
      } else {
        ctx.fail(targetPath, "is required, or prd_slug and wave_key together");
        target = {};
      }
      event = { ...common, ...target, usage };
      break;
    }
  }
  if (ctx.errors.length !== before || Object.values(event).includes(BAD)) return BAD;
  return event as unknown as TowerEvent;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Validates a parsed JSON body against ingestion contract version 1.
 * See the module comment for the rules and `docs/reference/tower-ingestion-contract.md`.
 */
export function validatePush(input: unknown, options: ValidatePushOptions): ValidatePushResult {
  const nowMs = options?.now instanceof Date ? options.now.getTime() : Number.NaN;
  const days = options?.pushRetentionDays;
  if (!Number.isFinite(nowMs)) throw new TypeError("validatePush: now must be a valid Date");
  if (typeof days !== "number" || !Number.isFinite(days) || days <= 0) {
    throw new TypeError("validatePush: pushRetentionDays must be a positive number");
  }
  const ctx = new Context(nowMs, days * DAY_MS);
  const invalid = (): ValidatePushResult => ({
    ok: false,
    supported_versions: [...SUPPORTED_CONTRACT_VERSIONS],
    errors: ctx.errors,
  });

  if (!isObject(input)) {
    ctx.fail("$", "the body must be a JSON object");
    return invalid();
  }

  // An unsupported version is the only error reported: the rest of the body
  // follows a contract this receiver does not know (FR-7).
  if (!has(input, "contract_version")) {
    ctx.fail("contract_version", "is required; supported versions: [1]");
    return invalid();
  }
  if (input.contract_version !== 1) {
    ctx.fail("contract_version", "is not supported; supported versions: [1]");
    return invalid();
  }

  const out: JsonObject = { contract_version: 1 };
  const pushId = required(ctx, input, "push_id", "", (v, p) => {
    if (typeof v !== "string" || !UUID.test(v)) return ctx.fail(p, "must be a UUID");
    return v.toLowerCase();
  });
  const repository = required(ctx, input, "repository", "", (v, p) =>
    checkString(ctx, v, p, CONTRACT_LIMITS.repository),
  );
  const kind = required(ctx, input, "kind", "", (v, p) =>
    checkEnum(ctx, v, p, PUSH_KINDS, "push kinds"),
  );
  const branch = required(ctx, input, "branch", "", (v, p) =>
    checkString(ctx, v, p, CONTRACT_LIMITS.branch),
  );
  const isDefault = required(ctx, input, "is_default_branch", "", (v, p) =>
    checkBoolean(ctx, v, p),
  );
  const sentAt = required(ctx, input, "sent_at", "", (v, p) => {
    const checked = checkTimestamp(ctx, v, p);
    if (checked === BAD) return BAD;
    if (ctx.nowMs - Date.parse(checked) > ctx.retentionMs) {
      return ctx.fail(p, "is older than push_retention_days, so the push could be a replay");
    }
    return checked;
  });
  out.push_id = pushId;
  out.repository = repository === BAD ? BAD : repository.toLowerCase();
  out.kind = kind;
  out.branch = branch;
  out.is_default_branch = isDefault;
  out.sent_at = sentAt;
  optional(
    ctx,
    input,
    "sender",
    "",
    (v, p) => {
      if (!isObject(v)) return ctx.fail(p, "must be an object");
      const sender: JsonObject = {};
      const before = ctx.errors.length;
      const short = (x: unknown, q: string) => checkString(ctx, x, q, CONTRACT_LIMITS.shortName, 0);
      optional(ctx, v, "cli_version", p, short, sender);
      optional(ctx, v, "platform", p, short, sender);
      return ctx.errors.length === before ? sender : BAD;
    },
    out,
    false,
  );

  if (kind === "snapshot") {
    checkSnapshot(ctx, input, out);
  } else if (kind === "event") {
    const event = required(ctx, input, "event", "", (v, p) => checkEvent(ctx, v, p));
    if (event !== BAD) out.event = event;
  }

  if (ctx.errors.length > 0) return invalid();
  return { ok: true, push: out as unknown as TowerPush };
}
