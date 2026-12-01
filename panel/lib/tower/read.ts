/**
 * S-225 (#493) — the tower read contract, version 1 (spec §6.2, §8.3
 * read-time rules; `docs/reference/tower-read-contract.md`).
 *
 * Pure functions over rows: no I/O, no clock (the caller passes `now`), no
 * mutation of the input. The `/tower` page's first render and the two GET
 * route handlers call the same functions, so both serve one shape (D-27).
 * `lib/tower/queries.ts` reads the rows; this module decides everything that
 * depends on them:
 *
 *  - step gaps (FR-23, D-69), the seven-node rule (`in_wave`, FR-21);
 *  - placement: a wave's issues, a PRD's `no_wave_issues`, `no_prd_issues`
 *    (D-39);
 *  - staleness on `last_accepted_at` only, `rejected_since`, the threshold
 *    and its source (FR-31, D-29, D-35);
 *  - rollups over every child that is not hidden, whatever the scope (D-44);
 *  - the default window, applied here and not in the query, inclusive at the
 *    boundary (FR-28, D-44, D-45);
 *  - hidden items: hiding a PRD or wave hides everything under it; excluded
 *    from the tree and every count unless `show_hidden` (D-60, D-73).
 *
 * A value that was not reported is `null`, never `0`, `""` or `passed`
 * (FR-27). Token totals, models, lanes, a cell's `received_at` and `branch`,
 * and a linked pull request's `observed_at` are in the rows but not in
 * version 1 (spec §6.2; Wave C).
 */

import {
  ISSUE_STEP_KEYS,
  WAVE_STAGE_KEYS,
  type CellResult,
  type CoverageGateValue,
  type EvidenceKind,
  type IssueStepKey,
  type RoadmapStatus,
  type WaveStageKey,
} from "@/lib/tower/names";

export const READ_CONTRACT_VERSION = 1;

export const TOWER_SCOPES = ["recent", "all"] as const;
export type TowerScope = (typeof TOWER_SCOPES)[number];

// ---------------------------------------------------------------------------
// Rows (what `lib/tower/queries.ts` reads; timestamps as PostgREST sends them)
// ---------------------------------------------------------------------------

/** `tower.config`, through `public.tower_read_context` (D-29, D-67). */
export interface TowerReadConfig {
  stale_threshold_hours: number;
  default_window_days: number;
}

export interface TowerRepositoryRow {
  id: string;
  full_name: string;
  stale_threshold_hours: number | null;
  last_accepted_at: string | null;
  last_received_at: string | null;
  last_push_outcome: string | null;
}

/** Per-repository aggregates of `public.tower_read_context` (D-35, D-37). */
export interface TowerCounterRow {
  repository_id: string;
  held_events: number;
  pushes_accepted_last_day: number;
  pushes_rejected_last_day: number;
  /** The first rejection received after the last accepted push. */
  rejected_since: string | null;
}

export interface TowerPrdRow {
  id: string;
  repository_id: string;
  slug: string;
  title: string | null;
  roadmap_status: string | null;
  last_activity_at: string | null;
  hidden_at: string | null;
}

export interface TowerWaveRow {
  id: string;
  prd_id: string;
  key: string;
  name: string | null;
  scope: string | null;
  position: number;
  stages: Record<string, unknown>;
  first_observed_at: string | null;
  shipped_at: string | null;
  hidden_at: string | null;
}

export interface TowerIssueRow {
  id: string;
  repository_id: string;
  prd_id: string | null;
  wave_id: string | null;
  number: number;
  title: string | null;
  steps: Record<string, unknown>;
  subtasks_done: number | null;
  subtasks_total: number | null;
  coverage_gate: string | null;
  coverage_gate_reason: string | null;
  drift_findings: number | null;
  pull_requests: unknown[];
  blocked_on_owner_since: string | null;
  blocked: boolean;
  first_observed_at: string | null;
  shipped_at: string | null;
  rework_count: number;
  waiting_seconds: number;
  waiting_reported: boolean;
  event_count: number;
  workflow_agents: string[];
  hidden_at: string | null;
}

export interface TowerReadRows {
  config: TowerReadConfig;
  repositories: TowerRepositoryRow[];
  counters: TowerCounterRow[];
  prds: TowerPrdRow[];
  waves: TowerWaveRow[];
  issues: TowerIssueRow[];
}

/** The columns `buildRepositorySummaries` needs; the list endpoint reads only these. */
export type TowerSummaryPrdRow = Pick<TowerPrdRow, "id" | "repository_id" | "hidden_at">;
export type TowerSummaryWaveRow = Pick<TowerWaveRow, "id" | "prd_id" | "hidden_at">;
export type TowerSummaryIssueRow = Pick<
  TowerIssueRow,
  "id" | "repository_id" | "prd_id" | "wave_id" | "shipped_at" | "hidden_at"
>;
export interface TowerSummaryRows {
  config: TowerReadConfig;
  repositories: TowerRepositoryRow[];
  counters: TowerCounterRow[];
  prds: TowerSummaryPrdRow[];
  waves: TowerSummaryWaveRow[];
  issues: TowerSummaryIssueRow[];
}

// ---------------------------------------------------------------------------
// The contract shapes (spec §6.2, plus `hidden` from D-73)
// ---------------------------------------------------------------------------

export interface Evidence {
  kind: EvidenceKind;
  ref: string;
}
export type Cell = {
  result: CellResult;
  observed_at: string;
  reason: string | null;
  evidence: Evidence | null;
} | null;

export interface PullRequest {
  number: number;
  url: string | null;
  state: string | null;
  base: string | null;
}

export interface RepositorySummary {
  full_name: string;
  prd_count: number;
  open_issue_count: number;
  issue_count: number;
  last_accepted_at: string | null;
  last_received_at: string | null;
  last_push_outcome: "accepted" | "duplicate" | "rejected" | null;
  rejected_since: string | null;
  held_events: number;
  has_open_work: boolean;
  stale: boolean;
  stale_threshold_hours: number;
  threshold_source: "default" | "repository";
  pushes_last_day: { accepted: number; rejected: number };
}

export interface Issue {
  number: number;
  title: string | null;
  in_wave: boolean;
  hidden: boolean;
  steps: Record<IssueStepKey, Cell>;
  step_gaps_seconds: (number | null)[];
  subtasks: { done: number; total: number } | null;
  coverage_gate: { value: CoverageGateValue; reason: string | null } | null;
  drift_findings: number | null;
  first_observed_at: string | null;
  shipped_at: string | null;
  waiting_seconds: number | null;
  waiting_since: string | null;
  rework_count: number;
  pull_requests: PullRequest[];
  event_count: number;
  workflow_agents: string[];
}

export interface Wave {
  key: string;
  name: string | null;
  scope: string | null;
  hidden: boolean;
  stages: Record<WaveStageKey, Cell>;
  issues_shipped: number;
  issues_total: number;
  blocked_count: number;
  first_observed_at: string | null;
  shipped_at: string | null;
  oldest_open_issue_since: string | null;
  rework_total: number;
  pull_request_total: number;
  issues: Issue[];
}

export interface Prd {
  slug: string;
  title: string | null;
  status: RoadmapStatus | null;
  hidden: boolean;
  waves_shipped: number;
  waves_total: number;
  issues_shipped: number;
  issues_total: number;
  last_activity_at: string | null;
  waves: Wave[];
  no_wave_issues: Issue[];
}

export type RepositoryTree = RepositorySummary & { prds: Prd[]; no_prd_issues: Issue[] };

export interface RepositoryListBody {
  read_contract_version: 1;
  generated_at: string;
  repositories: RepositorySummary[];
}
export interface RepositoryTreeBody {
  read_contract_version: 1;
  generated_at: string;
  repository: RepositoryTree;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const CELL_RESULT_SET = new Set<string>(["passed", "failed", "skipped", "in_progress", "pending"]);
const GAP_RESULTS = new Set<string>(["passed", "skipped"]);
const EVIDENCE_KIND_SET = new Set<string>(["file", "pull_request", "gate", "issue"]);
const ROADMAP_SET = new Set<string>(["not_started", "in_progress", "done"]);
const GATE_SET = new Set<string>(["PASS", "FAIL", "SKIPPED"]);

/** A timestamp as UTC ISO with milliseconds, or null when absent or unreadable. */
function iso(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function ms(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const n = Date.parse(value);
  return Number.isNaN(n) ? null : n;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

function projectCell(raw: unknown): Cell {
  if (!isObject(raw) || typeof raw.result !== "string" || !CELL_RESULT_SET.has(raw.result)) {
    return null;
  }
  const observed = iso(raw.observed_at);
  if (observed === null) return null;
  const ev = raw.evidence;
  const evidence =
    isObject(ev) && typeof ev.kind === "string" && EVIDENCE_KIND_SET.has(ev.kind)
      ? { kind: ev.kind as EvidenceKind, ref: typeof ev.ref === "string" ? ev.ref : String(ev.ref) }
      : null;
  return {
    result: raw.result as CellResult,
    observed_at: observed,
    reason: strOrNull(raw.reason),
    evidence,
  };
}

function projectCells<K extends string>(
  raw: Record<string, unknown> | null | undefined,
  keys: readonly K[],
): Record<K, Cell> {
  const out = {} as Record<K, Cell>;
  const src = isObject(raw) ? raw : {};
  for (const k of keys) out[k] = projectCell(src[k]);
  return out;
}

function gap(a: Cell, b: Cell): number | null {
  if (!a || !b || !GAP_RESULTS.has(a.result) || !GAP_RESULTS.has(b.result)) return null;
  const d = (Date.parse(b.observed_at) - Date.parse(a.observed_at)) / 1000;
  return d >= 0 ? d : null;
}

/**
 * Seven gaps between consecutive steps (FR-23). An issue with no wave has no
 * `merged` node: its sixth gap is null and its seventh is `fidelity_audit` →
 * `shipped` (D-69).
 */
function stepGaps(steps: Record<IssueStepKey, Cell>, inWave: boolean): (number | null)[] {
  const out: (number | null)[] = [];
  for (let i = 0; i < 7; i++) {
    out.push(gap(steps[ISSUE_STEP_KEYS[i]!], steps[ISSUE_STEP_KEYS[i + 1]!]));
  }
  if (!inWave) {
    out[5] = null;
    out[6] = gap(steps.fidelity_audit, steps.shipped);
  }
  return out;
}

function projectPullRequests(raw: unknown): PullRequest[] {
  if (!Array.isArray(raw)) return [];
  const out: PullRequest[] = [];
  for (const pr of raw) {
    if (!isObject(pr) || typeof pr.number !== "number") continue;
    out.push({
      number: pr.number,
      url: strOrNull(pr.url),
      state: strOrNull(pr.state),
      base: strOrNull(pr.base),
    });
  }
  return out;
}

const isShipped = (i: { shipped_at: string | null }) => ms(i.shipped_at) !== null;

/** Inside the default window: no `shipped_at`, or shipped at most `days` ago (inclusive, D-45). */
function inWindow(shippedAt: string | null, nowMs: number, days: number): boolean {
  const t = ms(shippedAt);
  return t === null || nowMs - t <= days * DAY_MS;
}

function outcome(v: string | null): RepositorySummary["last_push_outcome"] {
  if (v === "accepted" || v === "duplicate") return v;
  if (typeof v === "string" && v.startsWith("rejected_")) return "rejected";
  return null;
}

const byNumber = <T extends { number: number }>(a: T, b: T) => a.number - b.number;
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------
// Hidden propagation and placement (D-39, D-60, D-73)
// ---------------------------------------------------------------------------

interface Placement<P, W, I> {
  prdHidden: Map<string, boolean>;
  waveHidden: Map<string, boolean>;
  /** Issue id → where it is placed and whether it is (effectively) hidden. */
  issue: Map<string, { waveId: string | null; prdId: string | null; hidden: boolean }>;
  prds: P[];
  waves: W[];
  issues: I[];
}

function place<
  P extends TowerSummaryPrdRow,
  W extends TowerSummaryWaveRow,
  I extends TowerSummaryIssueRow,
>(repositoryId: string, prdRows: P[], waveRows: W[], issueRows: I[]): Placement<P, W, I> {
  const prds = prdRows.filter((p) => p.repository_id === repositoryId);
  const prdHidden = new Map(prds.map((p) => [p.id, p.hidden_at !== null]));
  const waves = waveRows.filter((w) => prdHidden.has(w.prd_id));
  const waveHidden = new Map(
    waves.map((w) => [w.id, w.hidden_at !== null || prdHidden.get(w.prd_id) === true]),
  );
  const wavePrd = new Map(waves.map((w) => [w.id, w.prd_id]));
  const issues = issueRows.filter((i) => i.repository_id === repositoryId);
  const issue = new Map<string, { waveId: string | null; prdId: string | null; hidden: boolean }>();
  for (const i of issues) {
    if (i.wave_id !== null && wavePrd.has(i.wave_id)) {
      issue.set(i.id, {
        waveId: i.wave_id,
        prdId: wavePrd.get(i.wave_id)!,
        hidden: i.hidden_at !== null || waveHidden.get(i.wave_id) === true,
      });
    } else if (i.prd_id !== null && prdHidden.has(i.prd_id)) {
      issue.set(i.id, {
        waveId: null,
        prdId: i.prd_id,
        hidden: i.hidden_at !== null || prdHidden.get(i.prd_id) === true,
      });
    } else {
      issue.set(i.id, { waveId: null, prdId: null, hidden: i.hidden_at !== null });
    }
  }
  return { prdHidden, waveHidden, issue, prds, waves, issues };
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

function summarize(
  repo: TowerRepositoryRow,
  rows: TowerSummaryRows,
  now: Date,
  showHidden: boolean,
): RepositorySummary {
  const nowMs = now.getTime();
  const pl = place(repo.id, rows.prds, rows.waves, rows.issues);
  const counted = (hidden: boolean) => showHidden || !hidden;

  const prdCount = pl.prds.filter((p) => counted(pl.prdHidden.get(p.id)!)).length;
  let issueCount = 0;
  let openCount = 0;
  let openVisible = 0;
  for (const i of pl.issues) {
    const hidden = pl.issue.get(i.id)!.hidden;
    const open = !isShipped(i);
    if (counted(hidden)) {
      issueCount++;
      if (open) openCount++;
    }
    // Open work never counts hidden issues, whatever `show_hidden` is (§8.3).
    if (!hidden && open) openVisible++;
  }
  const hasOpenWork = openVisible > 0;

  const override = repo.stale_threshold_hours;
  const threshold = override ?? rows.config.stale_threshold_hours;
  const acceptedMs = ms(repo.last_accepted_at);
  const stale = hasOpenWork && acceptedMs !== null && nowMs - acceptedMs > threshold * HOUR_MS;

  const c = rows.counters.find((x) => x.repository_id === repo.id);
  const rejectedMs = ms(c?.rejected_since ?? null);
  const rejectedSince =
    rejectedMs !== null && (acceptedMs === null || rejectedMs > acceptedMs)
      ? iso(c!.rejected_since)
      : null;

  return {
    full_name: repo.full_name,
    prd_count: prdCount,
    open_issue_count: openCount,
    issue_count: issueCount,
    last_accepted_at: iso(repo.last_accepted_at),
    last_received_at: iso(repo.last_received_at),
    last_push_outcome: outcome(repo.last_push_outcome),
    rejected_since: rejectedSince,
    held_events: c?.held_events ?? 0,
    has_open_work: hasOpenWork,
    stale,
    stale_threshold_hours: threshold,
    threshold_source: override === null ? "default" : "repository",
    pushes_last_day: {
      accepted: c?.pushes_accepted_last_day ?? 0,
      rejected: c?.pushes_rejected_last_day ?? 0,
    },
  };
}

/** One summary per repository, ordered by `full_name` (FR-14). Hidden items never count. */
export function buildRepositorySummaries(rows: TowerSummaryRows, now: Date): RepositorySummary[] {
  return [...rows.repositories]
    .sort((a, b) => compareText(a.full_name, b.full_name))
    .map((r) => summarize(r, rows, now, false));
}

// ---------------------------------------------------------------------------
// Tree
// ---------------------------------------------------------------------------

function projectIssue(row: TowerIssueRow, inWave: boolean, hidden: boolean): Issue {
  const steps = projectCells(row.steps, ISSUE_STEP_KEYS);
  const gate =
    typeof row.coverage_gate === "string" && GATE_SET.has(row.coverage_gate)
      ? { value: row.coverage_gate as CoverageGateValue, reason: row.coverage_gate_reason ?? null }
      : null;
  return {
    number: row.number,
    title: row.title ?? null,
    in_wave: inWave,
    hidden,
    steps,
    step_gaps_seconds: stepGaps(steps, inWave),
    subtasks:
      row.subtasks_done !== null && row.subtasks_total !== null
        ? { done: row.subtasks_done, total: row.subtasks_total }
        : null,
    coverage_gate: gate,
    drift_findings: row.drift_findings ?? null,
    first_observed_at: iso(row.first_observed_at),
    shipped_at: iso(row.shipped_at),
    waiting_seconds: row.waiting_reported ? row.waiting_seconds : null,
    waiting_since: row.waiting_reported ? iso(row.blocked_on_owner_since) : null,
    rework_count: row.rework_count,
    pull_requests: projectPullRequests(row.pull_requests),
    event_count: row.event_count,
    workflow_agents: [...(row.workflow_agents ?? [])],
  };
}

/** The rows of one repository, by lowercase `full_name`, or null when it is not in `rows`. */
export function rowsForRepository(rows: TowerReadRows, fullName: string): TowerReadRows | null {
  const repo = rows.repositories.find((r) => r.full_name === fullName);
  if (!repo) return null;
  const prds = rows.prds.filter((p) => p.repository_id === repo.id);
  const prdIds = new Set(prds.map((p) => p.id));
  return {
    config: rows.config,
    repositories: [repo],
    counters: rows.counters.filter((c) => c.repository_id === repo.id),
    prds,
    waves: rows.waves.filter((w) => prdIds.has(w.prd_id)),
    issues: rows.issues.filter((i) => i.repository_id === repo.id),
  };
}

/**
 * The tree of the one repository in `rows` (spec §6.2). `scope` and
 * `showHidden` decide which items are listed; rollups count every child that
 * is counted at all (not hidden, or `showHidden`), whatever the scope (D-44).
 */
export function buildRepositoryTree(
  rows: TowerReadRows,
  now: Date,
  scope: TowerScope,
  showHidden: boolean = false,
): RepositoryTree {
  if (rows.repositories.length !== 1) {
    throw new TypeError("buildRepositoryTree: rows must hold exactly one repository");
  }
  const repo = rows.repositories[0]!;
  const nowMs = now.getTime();
  const windowDays = rows.config.default_window_days;
  const listed = (shippedAt: string | null) =>
    scope === "all" || inWindow(shippedAt, nowMs, windowDays);

  const pl = place(repo.id, rows.prds, rows.waves, rows.issues);
  const counted = (hidden: boolean) => showHidden || !hidden;

  // Counted issues, grouped by where they are placed.
  const byWave = new Map<string, TowerIssueRow[]>();
  const noWave = new Map<string, TowerIssueRow[]>();
  const noPrd: TowerIssueRow[] = [];
  for (const i of pl.issues) {
    const where = pl.issue.get(i.id)!;
    if (!counted(where.hidden)) continue;
    if (where.waveId !== null) {
      byWave.set(where.waveId, [...(byWave.get(where.waveId) ?? []), i]);
    } else if (where.prdId !== null) {
      noWave.set(where.prdId, [...(noWave.get(where.prdId) ?? []), i]);
    } else {
      noPrd.push(i);
    }
  }
  const issueOut = (i: TowerIssueRow) => {
    const where = pl.issue.get(i.id)!;
    return projectIssue(i, where.waveId !== null, where.hidden);
  };

  const prds: Prd[] = [];
  const sortedPrds = [...pl.prds].sort((a, b) => compareText(a.slug, b.slug));
  for (const p of sortedPrds) {
    const pHidden = pl.prdHidden.get(p.id)!;
    if (!counted(pHidden)) continue;

    const waveRows = pl.waves
      .filter((w) => w.prd_id === p.id && counted(pl.waveHidden.get(w.id)!))
      .sort((a, b) => a.position - b.position || compareText(a.key, b.key));

    const waves: Wave[] = [];
    let prdIssuesTotal = 0;
    let prdIssuesShipped = 0;
    let wavesShipped = 0;
    let anyChildListed = false;

    for (const w of waveRows) {
      const issues = [...(byWave.get(w.id) ?? [])].sort(byNumber);
      const listedIssues = issues.filter((i) => listed(i.shipped_at));
      const open = issues.filter((i) => !isShipped(i));
      const shippedCount = issues.length - open.length;
      prdIssuesTotal += issues.length;
      prdIssuesShipped += shippedCount;
      if (isShipped(w)) wavesShipped++;

      const firstOpen = open
        .map((i) => ms(i.first_observed_at))
        .filter((t): t is number => t !== null);
      const keep = listed(w.shipped_at) || listedIssues.length > 0;
      if (!keep) continue;
      anyChildListed = true;
      waves.push({
        key: w.key,
        name: w.name ?? null,
        scope: w.scope ?? null,
        hidden: pl.waveHidden.get(w.id)!,
        stages: projectCells(w.stages, WAVE_STAGE_KEYS),
        issues_shipped: shippedCount,
        issues_total: issues.length,
        blocked_count: open.filter((i) => i.blocked || i.blocked_on_owner_since !== null).length,
        first_observed_at: iso(w.first_observed_at),
        shipped_at: iso(w.shipped_at),
        oldest_open_issue_since: firstOpen.length
          ? new Date(Math.min(...firstOpen)).toISOString()
          : null,
        rework_total: issues.reduce((s, i) => s + i.rework_count, 0),
        pull_request_total: issues.reduce(
          (s, i) => s + projectPullRequests(i.pull_requests).length,
          0,
        ),
        issues: listedIssues.map(issueOut),
      });
    }

    const noWaveRows = [...(noWave.get(p.id) ?? [])].sort(byNumber);
    prdIssuesTotal += noWaveRows.length;
    prdIssuesShipped += noWaveRows.filter(isShipped).length;
    const noWaveListed = noWaveRows.filter((i) => listed(i.shipped_at));
    if (noWaveListed.length > 0) anyChildListed = true;

    // A PRD has no ship time of its own: it is kept when any child is kept,
    // or when it has no counted child at all (an empty open container).
    const hasChildren = waveRows.length > 0 || noWaveRows.length > 0;
    if (scope === "recent" && hasChildren && !anyChildListed) continue;

    prds.push({
      slug: p.slug,
      title: p.title ?? null,
      status:
        typeof p.roadmap_status === "string" && ROADMAP_SET.has(p.roadmap_status)
          ? (p.roadmap_status as RoadmapStatus)
          : null,
      hidden: pHidden,
      waves_shipped: wavesShipped,
      waves_total: waveRows.length,
      issues_shipped: prdIssuesShipped,
      issues_total: prdIssuesTotal,
      last_activity_at: iso(p.last_activity_at),
      waves,
      no_wave_issues: noWaveListed.map(issueOut),
    });
  }

  const noPrdListed = [...noPrd].sort(byNumber).filter((i) => listed(i.shipped_at));
  return {
    ...summarize(repo, rows, now, showHidden),
    prds,
    no_prd_issues: noPrdListed.map(issueOut),
  };
}

/** `GET /api/tower/repositories` body. */
export function buildRepositoryListBody(rows: TowerSummaryRows, now: Date): RepositoryListBody {
  return {
    read_contract_version: READ_CONTRACT_VERSION,
    generated_at: now.toISOString(),
    repositories: buildRepositorySummaries(rows, now),
  };
}

/** `GET /api/tower/repositories/{owner}/{name}` body. */
export function buildRepositoryTreeBody(
  rows: TowerReadRows,
  now: Date,
  scope: TowerScope,
  showHidden: boolean = false,
): RepositoryTreeBody {
  return {
    read_contract_version: READ_CONTRACT_VERSION,
    generated_at: now.toISOString(),
    repository: buildRepositoryTree(rows, now, scope, showHidden),
  };
}

export type TowerTreeParams =
  | { ok: true; scope: TowerScope; showHidden: boolean }
  | { ok: false; error: "INVALID_SCOPE" | "INVALID_SHOW_HIDDEN" };

/**
 * The tree endpoint's query: `scope` is `recent` (default) or `all`;
 * `show_hidden` is `true` or `false` (default `false`). Any other value, an
 * empty one, another case, or the parameter given twice is refused (D-44,
 * D-73).
 */
export function parseTowerTreeParams(params: URLSearchParams): TowerTreeParams {
  const scopes = params.getAll("scope");
  if (
    scopes.length > 1 ||
    (scopes.length === 1 && !TOWER_SCOPES.includes(scopes[0] as TowerScope))
  ) {
    return { ok: false, error: "INVALID_SCOPE" };
  }
  const hidden = params.getAll("show_hidden");
  if (hidden.length > 1 || (hidden.length === 1 && hidden[0] !== "true" && hidden[0] !== "false")) {
    return { ok: false, error: "INVALID_SHOW_HIDDEN" };
  }
  return {
    ok: true,
    scope: (scopes[0] as TowerScope | undefined) ?? "recent",
    showHidden: hidden[0] === "true",
  };
}
