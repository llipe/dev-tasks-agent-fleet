import { ISSUE_STEP_KEYS, WAVE_STAGE_KEYS } from "@/lib/tower/names";
import type { Issue, Prd, RepositoryTree, Wave } from "@/lib/tower/read";
import { towerRowId } from "@/lib/tower/url-state";

/**
 * Read-contract tree builders for the `/tower` render tests (S-230, S-231):
 * an issue, a wave and a PRD with every field at its "nothing reported"
 * value (D-83), overridden per case, and the row ids that open a whole tree.
 * Shared by `tests/component/tower-rows.test.tsx` and `tower-metrics.test.tsx`.
 */

export function towerIssue(over: Partial<Issue> = {}): Issue {
  return {
    number: 1,
    title: "An issue",
    in_wave: true,
    hidden: false,
    steps: Object.fromEntries(ISSUE_STEP_KEYS.map((k) => [k, null])) as Issue["steps"],
    step_gaps_seconds: [null, null, null, null, null, null, null],
    subtasks: null,
    coverage_gate: null,
    drift_findings: null,
    first_observed_at: null,
    shipped_at: null,
    waiting_seconds: null,
    waiting_since: null,
    rework_count: 0,
    pull_requests: [],
    event_count: 0,
    workflow_agents: [],
    ...over,
  };
}

export function towerWave(over: Partial<Wave> = {}): Wave {
  return {
    key: "Wave X",
    name: "Wave X — name",
    scope: null,
    hidden: false,
    stages: Object.fromEntries(WAVE_STAGE_KEYS.map((k) => [k, null])) as Wave["stages"],
    issues_shipped: 0,
    issues_total: 0,
    blocked_count: 0,
    first_observed_at: null,
    shipped_at: null,
    oldest_open_issue_since: null,
    rework_total: 0,
    pull_request_total: 0,
    issues: [],
    ...over,
  };
}

export function towerPrd(over: Partial<Prd> = {}): Prd {
  return {
    slug: "p",
    title: "A PRD",
    status: "in_progress",
    hidden: false,
    waves_shipped: 0,
    waves_total: 0,
    issues_shipped: 0,
    issues_total: 0,
    last_activity_at: null,
    waves: [],
    no_wave_issues: [],
    ...over,
  };
}

/** Every row id of a tree (`towerRowId`), so the whole tree renders open. */
export function towerAllOpen(t: RepositoryTree): Set<string> {
  const repository = t.full_name;
  const ids = [
    towerRowId({ kind: "repository", repository }),
    towerRowId({ kind: "no_prd", repository }),
  ];
  for (const p of t.prds) {
    ids.push(towerRowId({ kind: "prd", repository, prd: p.slug }));
    ids.push(towerRowId({ kind: "no_wave", repository, prd: p.slug }));
    for (const w of p.waves)
      ids.push(towerRowId({ kind: "wave", repository, prd: p.slug, wave: w.key }));
  }
  return new Set(ids);
}
