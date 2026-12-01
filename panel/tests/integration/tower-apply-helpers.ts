import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import { validatePush, type TowerPush } from "@/lib/tower/contract";

// Shared helpers for the S-222 (#490) Layer 2.5 suites
// (`tower-apply-push.test.ts`, `tower-apply-push-random.test.ts`).
//
// Every push is DERIVED from an S-221 fixture in `tests/fixtures/tower/` and
// passed through `validatePush`, so the function receives exactly what the
// route (S-223) will hand it: a validated, normalized push (test plan §1
// "Shared fixtures"). A second literal copy of a payload is a defect under
// /TESTING.md; cases only change the fields they are about.
//
// Times are offsets in seconds from a fixed base instant, so expected values
// are computed from the same numbers the pushes carry. `validatePush` takes
// its clock as a parameter (D-71), so the validation clock is fixed too and
// the pushes do not age out of `push_retention_days` as the calendar moves.

const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/tower/", import.meta.url));

/** The base instant every case's times are offsets from. */
export const BASE_MS = Date.parse("2026-11-01T00:00:00Z");
/**
 * The validation clock: after every generated time and every fixture date, so
 * none is "in the future". Offsets used by the suites stay under 29 days.
 */
export const VALIDATION_CLOCK = new Date("2026-11-30T00:00:00Z");

/** ISO timestamp `sec` seconds after the base instant. */
export const at = (sec: number): string => new Date(BASE_MS + sec * 1000).toISOString();
/**
 * A sent timestamp as a stored cell holds it: the same instant in UTC, written
 * the way PostgreSQL writes a timestamptz into jsonb (`…T00:01:40.001+00:00`).
 * The offset a sender used is not kept (ingestion contract document).
 */
export function stored(iso: string): string {
  const d = new Date(Date.parse(iso));
  const base = d.toISOString().slice(0, 19);
  const frac = d.getUTCMilliseconds();
  const fraction = frac === 0 ? "" : `.${String(frac).padStart(3, "0").replace(/0+$/, "")}`;
  return `${base}${fraction}+00:00`;
}

/** Milliseconds since the epoch of `at(sec)`. */
export const ms = (sec: number): number => BASE_MS + sec * 1000;

type Json = Record<string, unknown>;

export function fixture(name: string): Json {
  return JSON.parse(readFileSync(`${FIXTURE_DIR}${name}.json`, "utf8")) as Json;
}

/** A fresh push id unless the case pins one. */
export const newPushId = (): string => randomUUID();

/** Validate like the route does; a builder producing an invalid push is a test bug. */
export function validated(raw: Json): TowerPush {
  const r = validatePush(raw, { now: VALIDATION_CLOCK, pushRetentionDays: 30 });
  if (!r.ok) throw new Error(`test push is invalid: ${JSON.stringify(r.errors)}`);
  return r.push;
}

export interface EnvelopeOptions {
  pushId?: string;
  /** Seconds after the base instant. Defaults to 10 days in. */
  sentAt?: number;
  branch?: string;
  isDefault?: boolean;
}

function envelope(raw: Json, o: EnvelopeOptions): Json {
  raw.push_id = o.pushId ?? newPushId();
  raw.sent_at = at(o.sentAt ?? 10 * 86_400);
  if (o.branch !== undefined) raw.branch = o.branch;
  if (o.isDefault !== undefined) raw.is_default_branch = o.isDefault;
  return raw;
}

/** A snapshot built on `valid-snapshot-empty.json`. */
export function snapshot(
  o: EnvelopeOptions & { prds?: Json[]; issues?: Json[]; lanes?: Json } = {},
): TowerPush {
  const raw = envelope(fixture("valid-snapshot-empty"), o);
  raw.prds = o.prds ?? [];
  raw.issues = o.issues ?? [];
  if (o.lanes) raw.lanes = o.lanes;
  return validated(raw);
}

/** A result cell as a sender writes it. */
export function cell(result: string, sec: number, extra: Json = {}): Json {
  return { result, observed_at: at(sec), ...extra };
}

/** A snapshot issue entry: `number` plus only the fields a case is about. */
export function issue(number: number, fields: Json = {}): Json {
  return { number, ...fields };
}

const EVENT_FIXTURE: Record<string, string> = {
  step_result: "valid-event-step-result",
  stage_result: "valid-event-stage-result",
  block_raised: "valid-event-block-raised",
  block_cleared: "valid-event-block-cleared",
  pull_request_linked: "valid-event-pull-request-linked",
  changes_requested: "valid-event-changes-requested",
  session_ended: "valid-event-session-ended-issue",
  session_ended_wave: "valid-event-session-ended-wave",
};

/**
 * An event push built on the fixture of its kind; `fields` replace the
 * fixture's event fields (a value of `undefined` deletes one). `observedAt` is
 * required: every case states its time.
 */
export function event(
  kind: keyof typeof EVENT_FIXTURE,
  observedAt: number,
  fields: Json = {},
  o: EnvelopeOptions = {},
): TowerPush {
  const raw = envelope(fixture(EVENT_FIXTURE[kind]!), o);
  const ev: Json = { ...(raw.event as Json), observed_at: at(observedAt), ...fields };
  for (const k of Object.keys(ev)) if (ev[k] === undefined) delete ev[k];
  raw.event = ev;
  return validated(raw);
}

// ---------------------------------------------------------------------------
// Database helpers (pg, as `postgres`, the way pg_cron and the suites reach
// SECURITY DEFINER functions; the service-role PostgREST path is covered by the
// `applyTowerPush` case).
// ---------------------------------------------------------------------------

export const PREFIX = "s222";

export async function createRepo(c: Client, name: string): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into tower_repositories (full_name) values ($1) returning id`,
    [`${PREFIX}-${name}/r`],
  );
  const id = r.rows[0]!.id;
  await c.query(`insert into tower_change_markers (repository_id) values ($1)`, [id]);
  return id;
}

export async function cleanupRepos(c: Client): Promise<void> {
  await c.query(`delete from tower_repositories where full_name like '${PREFIX}-%'`);
}

export interface ApplyResult {
  outcome: string;
  placed_events: number;
  ignored_events: number;
}

export async function apply(c: Client, repoId: string, push: TowerPush): Promise<ApplyResult> {
  const r = await c.query<{ r: ApplyResult }>(
    `select public.tower_apply_push($1::uuid, $2::jsonb) as r`,
    [repoId, JSON.stringify(push)],
  );
  return r.rows[0]!.r;
}

/** Apply each push in order; returns the results. */
export async function applyAll(
  c: Client,
  repoId: string,
  pushes: TowerPush[],
): Promise<ApplyResult[]> {
  const out: ApplyResult[] = [];
  for (const p of pushes) out.push(await apply(c, repoId, p));
  return out;
}

export interface IssueRow {
  id: string;
  number: number;
  title: string | null;
  prd_slug: string | null;
  wave_key: string | null;
  steps: Record<string, Json>;
  subtasks_done: number | null;
  subtasks_total: number | null;
  coverage_gate: string | null;
  coverage_gate_reason: string | null;
  drift_findings: number | null;
  pull_requests: Json[];
  blocked_on_owner_since: string | null;
  blocked: boolean;
  content_observed_at: string | null;
  first_observed_at: string | null;
  shipped_at: string | null;
  rework_count: number;
  rework_keys: string[];
  waiting_seconds: number;
  waiting_reported: boolean;
  event_count: number;
  workflow_agents: string[];
  tokens_total: number | null;
  models: string[];
  summary_final_at: string | null;
  hidden_at: string | null;
}

/** One issue, timestamps as ISO strings in UTC (from `to_jsonb`), or null. */
export async function issueRow(
  c: Client,
  repoId: string,
  number: number,
): Promise<IssueRow | null> {
  const r = await c.query<{ j: IssueRow }>(
    `select to_jsonb(i) || jsonb_build_object('prd_slug', p.slug, 'wave_key', w.key) as j
       from tower_issues i
       left join tower_prds p on p.id = i.prd_id
       left join tower_waves w on w.id = i.wave_id
      where i.repository_id = $1 and i.number = $2`,
    [repoId, number],
  );
  const row = r.rows[0]?.j ?? null;
  if (row) row.waiting_seconds = Number(row.waiting_seconds);
  if (row && row.tokens_total !== null) row.tokens_total = Number(row.tokens_total);
  return row;
}

export async function waveRow(
  c: Client,
  repoId: string,
  slug: string,
  key: string,
): Promise<Json | null> {
  const r = await c.query<{ j: Json }>(
    `select to_jsonb(w) as j from tower_waves w join tower_prds p on p.id = w.prd_id
      where p.repository_id = $1 and p.slug = $2 and w.key = $3`,
    [repoId, slug, key],
  );
  const row = r.rows[0]?.j ?? null;
  if (row && row.tokens_total !== null) row.tokens_total = Number(row.tokens_total);
  return row;
}

/** Epoch milliseconds of an ISO timestamp, or null. */
export const t = (v: unknown): number | null => (typeof v === "string" ? Date.parse(v) : null);

/** The database clock, read on the server. */
export async function dbNow(c: Client): Promise<number> {
  const r = await c.query<{ n: Date }>(`select clock_timestamp() as n`);
  return r.rows[0]!.n.getTime();
}

/**
 * Tower-data digest (test plan §1): every column of the repository's PRDs,
 * waves, issues, events, observations and change marker, plus its
 * `last_accepted_at`. Excludes `tower_pushes`, `last_received_at` and
 * `last_push_outcome`, which a duplicate may change (D-33, D-35).
 */
export async function towerDigest(c: Client, repoId: string): Promise<string> {
  const r = await c.query<{ d: unknown }>(
    `select jsonb_build_object(
       'repo', (select jsonb_build_object('last_accepted_at', last_accepted_at, 'lanes', lanes)
                  from tower_repositories where id = $1),
       'marker', (select to_jsonb(m) from tower_change_markers m where repository_id = $1),
       'prds', (select coalesce(jsonb_agg(to_jsonb(p) order by p.slug), '[]')
                  from tower_prds p where repository_id = $1),
       'waves', (select coalesce(jsonb_agg(to_jsonb(w) order by w.id), '[]')
                   from tower_waves w join tower_prds p on p.id = w.prd_id
                  where p.repository_id = $1),
       'issues', (select coalesce(jsonb_agg(to_jsonb(i) order by i.number), '[]')
                    from tower_issues i where repository_id = $1),
       'events', (select coalesce(jsonb_agg(to_jsonb(e) order by e.push_id), '[]')
                    from tower_events e where repository_id = $1),
       'observations', (select coalesce(jsonb_agg(to_jsonb(o) order by o.id), '[]')
                          from tower_observations o join tower_issues i on i.id = o.issue_id
                         where i.repository_id = $1)
     ) as d`,
    [repoId],
  );
  return JSON.stringify(r.rows[0]!.d);
}

/**
 * The repository's tower state with ids, foreign keys, created and received
 * times removed, so two repositories fed the same pushes compare equal (RT-01,
 * RT-09, TC-222-38, TC-222-57). Parents are named by slug and key.
 */
export async function comparableState(c: Client, repoId: string): Promise<Json> {
  const r = await c.query<{ d: Json }>(
    `select jsonb_build_object(
       'lanes', (select lanes from tower_repositories where id = $1),
       'prds', (select coalesce(jsonb_agg(to_jsonb(p) - '{id,repository_id,created_at,last_activity_at}'::text[]
                                          order by p.slug), '[]')
                  from tower_prds p where repository_id = $1),
       'waves', (select coalesce(jsonb_agg((to_jsonb(w) - '{id,prd_id,created_at}'::text[])
                                           || jsonb_build_object('prd', p.slug)
                                           order by p.slug, w.key), '[]')
                   from tower_waves w join tower_prds p on p.id = w.prd_id
                  where p.repository_id = $1),
       'issues', (select coalesce(jsonb_agg((to_jsonb(i) - '{id,repository_id,prd_id,wave_id,created_at}'::text[])
                                            || jsonb_build_object('prd', p.slug, 'wave', w.key)
                                            order by i.number), '[]')
                    from tower_issues i
                    left join tower_prds p on p.id = i.prd_id
                    left join tower_waves w on w.id = i.wave_id
                   where i.repository_id = $1),
       'events', (select coalesce(jsonb_agg(to_jsonb(e) - '{id,repository_id,received_at}'::text[]
                                            order by e.push_id), '[]')
                    from tower_events e where repository_id = $1),
       'observations', (select coalesce(jsonb_agg(jsonb_build_object(
                                  'issue', i.number, 'kind', o.kind, 'key', o.key, 'value', o.value,
                                  'observed_at', o.observed_at, 'drift_findings', o.drift_findings)
                                  order by i.number, o.observed_at, o.kind, o.key, o.value, o.drift_findings), '[]')
                          from tower_observations o join tower_issues i on i.id = o.issue_id
                         where i.repository_id = $1)
     ) as d`,
    [repoId],
  );
  const d = r.rows[0]!.d;
  for (const w of d.waves as Json[]) w.stages = stripReceived(w.stages as Json);
  for (const i of d.issues as Json[]) i.steps = stripReceived(i.steps as Json);
  return d;
}

/** Cells without their `received_at`, which is the database clock. */
function stripReceived(cells: Json): Json {
  const out: Json = {};
  for (const [k, v] of Object.entries(cells)) {
    const rest = { ...(v as Json) };
    delete rest.received_at;
    out[k] = rest;
  }
  return out;
}
