import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ISSUE_STEP_KEYS, WAVE_STAGE_KEYS } from "@/lib/tower/names";
import {
  buildRepositoryListBody,
  buildRepositorySummaries,
  buildRepositoryTree,
  buildRepositoryTreeBody,
  parseTowerTreeParams,
  READ_CONTRACT_VERSION,
  rowsForRepository,
  type Issue,
  type Prd,
  type RepositoryTree,
  type TowerIssueRow,
  type TowerPrdRow,
  type TowerReadRows,
  type TowerRepositoryRow,
  type TowerWaveRow,
  type Wave,
} from "@/lib/tower/read";
import {
  handleTowerRepositoryList,
  handleTowerRepositoryTree,
  type TowerReadSource,
} from "@/lib/tower/read-handlers";
import { readAllPages } from "@/lib/tower/queries";
import { mulberry32, testSeed } from "../helpers/prng";

// Layer 1 — S-225 (#493): the read contract, version 1 (spec §6.2, §8.3
// read-time rules, §11 paging). Pure functions over rows; no I/O.
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §3.7 (RD-U rows
// TC-225-01 to -17, -23, -25, -26, -28, -29, -31), §4 CT-R-01, CT-R-03,
// CT-R-06 to CT-R-08, §6 EC-01 to EC-04, EC-08 to EC-12, §7 RT-08. Where a case
// predates D-71 to D-77 the decision governs: hiding a PRD or wave hides
// everything under it (D-73), so TC-225-31's "until A-41 is decided" note is
// closed by D-73 and hidden containers take their children with them.

const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/tower/", import.meta.url));
const DOC_PATH = fileURLToPath(
  new URL("../../../docs/reference/tower-read-contract.md", import.meta.url),
);
type Json = Record<string, unknown>;
const readJson = (name: string) =>
  JSON.parse(readFileSync(`${FIXTURE_DIR}${name}`, "utf8")) as Json;

const rowFixture = readJson("read-rows.json") as { now: string; rows: TowerReadRows };
const FIXTURE_NOW = new Date(rowFixture.now);

// ---------------------------------------------------------------------------
// Row builders. Times are offsets from a fixed `NOW`.
// ---------------------------------------------------------------------------

const NOW = new Date("2026-11-30T12:00:00.000Z");
const SEC = 1000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const iso = (s: string) => new Date(s).toISOString();

const REPO = "00000000-0000-4000-8000-0000000000aa";
let seq = 0;
const uid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

function cell(result: string, at: string, extra: Json = {}): Json {
  return {
    result,
    observed_at: at,
    received_at: at,
    reason: result === "skipped" ? "not needed" : null,
    evidence: null,
    branch: "main",
    ...extra,
  };
}

function repoRow(over: Partial<TowerRepositoryRow> = {}): TowerRepositoryRow {
  return {
    id: REPO,
    full_name: "acme/unit",
    stale_threshold_hours: null,
    last_accepted_at: ago(HOUR),
    last_received_at: ago(HOUR),
    last_push_outcome: "accepted",
    ...over,
  };
}

function prdRow(over: Partial<TowerPrdRow> = {}): TowerPrdRow {
  return {
    id: uid(),
    repository_id: REPO,
    slug: `prd-${seq}`,
    title: "A PRD",
    roadmap_status: "in_progress",
    last_activity_at: null,
    hidden_at: null,
    ...over,
  };
}

function waveRow(prdId: string, over: Partial<TowerWaveRow> = {}): TowerWaveRow {
  return {
    id: uid(),
    prd_id: prdId,
    key: `Wave ${seq}`,
    name: null,
    scope: null,
    position: seq,
    stages: {},
    first_observed_at: null,
    shipped_at: null,
    hidden_at: null,
    ...over,
  };
}

function issueRow(number: number, over: Partial<TowerIssueRow> = {}): TowerIssueRow {
  return {
    id: uid(),
    repository_id: REPO,
    prd_id: null,
    wave_id: null,
    number,
    title: `Issue ${number}`,
    steps: {},
    subtasks_done: null,
    subtasks_total: null,
    coverage_gate: null,
    coverage_gate_reason: null,
    drift_findings: null,
    pull_requests: [],
    blocked_on_owner_since: null,
    blocked: false,
    first_observed_at: null,
    shipped_at: null,
    rework_count: 0,
    waiting_seconds: 0,
    waiting_reported: false,
    event_count: 0,
    workflow_agents: [],
    hidden_at: null,
    ...over,
  };
}

function rowsOf(
  parts: {
    repository?: TowerRepositoryRow;
    prds?: TowerPrdRow[];
    waves?: TowerWaveRow[];
    issues?: TowerIssueRow[];
    staleDefault?: number;
    windowDays?: number;
    counters?: Partial<TowerReadRows["counters"][number]>;
  } = {},
): TowerReadRows {
  const repository = parts.repository ?? repoRow();
  return {
    config: {
      stale_threshold_hours: parts.staleDefault ?? 24,
      default_window_days: parts.windowDays ?? 14,
    },
    repositories: [repository],
    counters: [
      {
        repository_id: repository.id,
        held_events: 0,
        pushes_accepted_last_day: 0,
        pushes_rejected_last_day: 0,
        rejected_since: null,
        ...parts.counters,
      },
    ],
    prds: parts.prds ?? [],
    waves: parts.waves ?? [],
    issues: parts.issues ?? [],
  };
}

const tree = (rows: TowerReadRows, scope: "recent" | "all" = "all", showHidden = false) =>
  buildRepositoryTree(rows, NOW, scope, showHidden);

/** Every issue of a tree, wherever it is placed. */
function allIssues(t: RepositoryTree): Issue[] {
  return [
    ...t.no_prd_issues,
    ...t.prds.flatMap((p) => [...p.waves.flatMap((w) => w.issues), ...p.no_wave_issues]),
  ];
}
const numbers = (t: RepositoryTree) => allIssues(t).map((i) => i.number);
const issueOf = (t: RepositoryTree, n: number) => allIssues(t).find((i) => i.number === n)!;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

// The §6.2 key sets (plus `hidden`, D-73). CT-R-03.
const SUMMARY_KEYS = [
  "full_name",
  "prd_count",
  "open_issue_count",
  "issue_count",
  "last_accepted_at",
  "last_received_at",
  "last_push_outcome",
  "rejected_since",
  "held_events",
  "has_open_work",
  "stale",
  "stale_threshold_hours",
  "threshold_source",
  "pushes_last_day",
];
const TREE_KEYS = [...SUMMARY_KEYS, "prds", "no_prd_issues"];
const PRD_KEYS = [
  "slug",
  "title",
  "status",
  "hidden",
  "waves_shipped",
  "waves_total",
  "issues_shipped",
  "issues_total",
  "last_activity_at",
  "waves",
  "no_wave_issues",
];
const WAVE_KEYS = [
  "key",
  "name",
  "scope",
  "hidden",
  "stages",
  "issues_shipped",
  "issues_total",
  "blocked_count",
  "first_observed_at",
  "shipped_at",
  "oldest_open_issue_since",
  "rework_total",
  "pull_request_total",
  "issues",
];
const ISSUE_KEYS = [
  "number",
  "title",
  "in_wave",
  "hidden",
  "steps",
  "step_gaps_seconds",
  "subtasks",
  "coverage_gate",
  "drift_findings",
  "first_observed_at",
  "shipped_at",
  "waiting_seconds",
  "waiting_since",
  "rework_count",
  "pull_requests",
  "event_count",
  "workflow_agents",
];
const CELL_KEYS = ["result", "observed_at", "reason", "evidence"];
const PR_KEYS = ["number", "url", "state", "base"];

const sorted = (o: object) => Object.keys(o).sort();

function assertIssueKeys(issue: Issue): void {
  expect(sorted(issue)).toEqual([...ISSUE_KEYS].sort());
  expect(Object.keys(issue.steps)).toEqual([...ISSUE_STEP_KEYS]);
  for (const c of Object.values(issue.steps))
    if (c) expect(sorted(c)).toEqual([...CELL_KEYS].sort());
  for (const pr of issue.pull_requests) expect(sorted(pr)).toEqual([...PR_KEYS].sort());
  expect(issue.step_gaps_seconds).toHaveLength(7);
}

function assertTreeKeys(t: RepositoryTree): void {
  expect(sorted(t)).toEqual([...TREE_KEYS].sort());
  expect(sorted(t.pushes_last_day)).toEqual(["accepted", "rejected"]);
  for (const p of t.prds) {
    expect(sorted(p)).toEqual([...PRD_KEYS].sort());
    for (const w of p.waves) {
      expect(sorted(w)).toEqual([...WAVE_KEYS].sort());
      expect(Object.keys(w.stages)).toEqual([...WAVE_STAGE_KEYS]);
      for (const c of Object.values(w.stages))
        if (c) expect(sorted(c)).toEqual([...CELL_KEYS].sort());
      w.issues.forEach(assertIssueKeys);
    }
    p.no_wave_issues.forEach(assertIssueKeys);
  }
  t.no_prd_issues.forEach(assertIssueKeys);
}

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// S-225-AC-1 — pure functions returning the §6.2 shapes
// ---------------------------------------------------------------------------

describe("S-225-AC-1 the shapes of spec §6.2", () => {
  it("TC-225-01 / CT-R-01: the module's output deep-equals the read-*.json fixtures, every field present", () => {
    const list = buildRepositoryListBody(rowFixture.rows, FIXTURE_NOW);
    expect(list).toEqual(readJson("read-list.json"));
    const console_ = rowsForRepository(rowFixture.rows, "acme/console")!;
    const treeBody = buildRepositoryTreeBody(console_, FIXTURE_NOW, "recent", false);
    expect(treeBody).toEqual(readJson("read-tree.json"));

    expect(sorted(list)).toEqual(["generated_at", "read_contract_version", "repositories"]);
    expect(list.read_contract_version).toBe(1);
    expect(READ_CONTRACT_VERSION).toBe(1);
    for (const s of list.repositories) expect(sorted(s)).toEqual([...SUMMARY_KEYS].sort());
    expect(sorted(treeBody)).toEqual(["generated_at", "read_contract_version", "repository"]);
    assertTreeKeys(treeBody.repository);
    // The fields the plan names, present by name.
    const r = treeBody.repository as unknown as Json;
    for (const k of ["last_accepted_at", "last_received_at", "rejected_since", "held_events"]) {
      expect(k in r).toBe(true);
    }
    expect(treeBody.repository.prds.every((p) => Array.isArray(p.no_wave_issues))).toBe(true);
  });

  it("TC-225-02: same arguments give equal results whatever the system clock; frozen input is not mutated", () => {
    const rows = deepFreeze(structuredClone(rowFixture.rows));
    const copy = structuredClone(rowFixture.rows);
    const one = rowsForRepository(rows, "acme/console")!;
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2020-01-01T00:00:00Z"));
    const a = buildRepositorySummaries(rows, FIXTURE_NOW);
    const t1 = buildRepositoryTree(one, FIXTURE_NOW, "recent", false);
    const t3 = buildRepositoryTree(one, FIXTURE_NOW, "all", true);
    vi.setSystemTime(new Date("2031-06-01T00:00:00Z"));
    const b = buildRepositorySummaries(rows, FIXTURE_NOW);
    const t2 = buildRepositoryTree(one, FIXTURE_NOW, "recent", false);
    const t4 = buildRepositoryTree(one, FIXTURE_NOW, "all", true);
    expect(b).toEqual(a);
    expect(t2).toEqual(t1);
    expect(t4).toEqual(t3);
    expect(rows).toEqual(copy);
  });

  it("TC-225-03: no rows gives an empty list; a repository that never pushed is empty, not stale, all null", () => {
    expect(
      buildRepositorySummaries(
        {
          config: { stale_threshold_hours: 24, default_window_days: 14 },
          repositories: [],
          counters: [],
          prds: [],
          waves: [],
          issues: [],
        },
        NOW,
      ),
    ).toEqual([]);
    const rows = rowsOf({
      repository: repoRow({
        last_accepted_at: null,
        last_received_at: null,
        last_push_outcome: null,
      }),
    });
    const [s] = buildRepositorySummaries(rows, NOW);
    const t = tree(rows, "recent");
    for (const x of [s!, t]) {
      expect(x.last_accepted_at).toBeNull();
      expect(x.last_received_at).toBeNull();
      expect(x.last_push_outcome).toBeNull();
      expect(x.rejected_since).toBeNull();
      expect(x.held_events).toBe(0);
      expect(x.stale).toBe(false);
      expect(x.has_open_work).toBe(false);
      expect([x.prd_count, x.issue_count, x.open_issue_count]).toEqual([0, 0, 0]);
      expect(x.pushes_last_day).toEqual({ accepted: 0, rejected: 0 });
    }
    expect(t.prds).toEqual([]);
    expect(t.no_prd_issues).toEqual([]);
  });

  it("CT-R-06: token totals, models, lanes, a cell's received_at and branch, and a pull request's observed_at are not in version 1", () => {
    const one = rowsForRepository(rowFixture.rows, "acme/console")!;
    const withLanes = {
      ...one,
      repositories: one.repositories.map((r) => ({
        ...r,
        lanes: { status: "ok", crew: [{ name: "lane-secret" }] },
      })),
    } as TowerReadRows;
    for (const t of [
      buildRepositoryTree(withLanes, FIXTURE_NOW, "all", true),
      buildRepositorySummaries(withLanes, FIXTURE_NOW),
    ]) {
      const text = JSON.stringify(t);
      for (const word of [
        "tokens_total",
        "models",
        "model-a",
        "lanes",
        "crew",
        "lane-secret",
        "received_at",
        "branch",
        "story/912-run-list",
      ]) {
        expect(text, word).not.toContain(`"${word}"`);
      }
    }
    const pr = issueOf(buildRepositoryTree(one, FIXTURE_NOW, "all", false), 912).pull_requests[0]!;
    expect(pr).toEqual({
      number: 915,
      url: "https://github.com/acme/console/pull/915",
      state: "open",
      base: "integration/ops-console",
    });
  });

  it("CT-R-03: every declared key is present on every object, after JSON serialization too", () => {
    const one = rowsForRepository(rowFixture.rows, "acme/console")!;
    for (const scope of ["recent", "all"] as const) {
      for (const show of [false, true]) {
        const t = buildRepositoryTree(one, FIXTURE_NOW, scope, show);
        assertTreeKeys(t);
        assertTreeKeys(JSON.parse(JSON.stringify(t)) as RepositoryTree);
      }
    }
  });

  it("timestamps are normalized to UTC ISO strings with milliseconds", () => {
    const rows = rowsOf({
      repository: repoRow({ last_accepted_at: "2026-11-30T13:00:00+02:00" }),
      issues: [
        issueRow(1, {
          first_observed_at: "2026-11-29T10:00:00.5+00:00",
          steps: { plan: cell("passed", "2026-11-29T10:00:00+00:00") },
        }),
      ],
    });
    const t = tree(rows);
    expect(t.last_accepted_at).toBe("2026-11-30T11:00:00.000Z");
    expect(issueOf(t, 1).first_observed_at).toBe("2026-11-29T10:00:00.500Z");
    expect(issueOf(t, 1).steps.plan!.observed_at).toBe("2026-11-29T10:00:00.000Z");
  });

  it("buildRepositoryTree refuses rows that do not hold exactly one repository", () => {
    expect(() => buildRepositoryTree(rowFixture.rows, NOW, "all", false)).toThrow(TypeError);
    expect(rowsForRepository(rowFixture.rows, "acme/none")).toBeNull();
    expect(rowsForRepository(rowFixture.rows, "acme/idle")!.repositories).toHaveLength(1);
  });

  it("last_push_outcome is accepted, duplicate, rejected (any rejected_* outcome) or null", () => {
    const outcome = (o: string | null) =>
      buildRepositorySummaries(rowsOf({ repository: repoRow({ last_push_outcome: o }) }), NOW)[0]!
        .last_push_outcome;
    expect(outcome("accepted")).toBe("accepted");
    expect(outcome("duplicate")).toBe("duplicate");
    expect(outcome("rejected_payload")).toBe("rejected");
    expect(outcome("rejected_size")).toBe("rejected");
    expect(outcome("rejected_repository")).toBe("rejected");
    expect(outcome(null)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// S-225-AC-2 — step gaps
// ---------------------------------------------------------------------------

describe("S-225-AC-2 step gaps", () => {
  it("TC-225-04: seven gaps between neighbours, a skipped cell used like a passed one", () => {
    const p = prdRow();
    const w = waveRow(p.id);
    const offsets = [0, 60, 180, 600, 1200, 1300, 5000, 9000]; // seconds
    const steps: Json = {};
    ISSUE_STEP_KEYS.forEach((k, i) => {
      steps[k] = cell(k === "coverage_gate" ? "skipped" : "passed", ago(DAY - offsets[i]! * SEC));
    });
    const t = tree(
      rowsOf({
        prds: [p],
        waves: [w],
        issues: [issueRow(1, { prd_id: p.id, wave_id: w.id, steps })],
      }),
    );
    expect(issueOf(t, 1).step_gaps_seconds).toEqual([60, 120, 420, 600, 100, 3700, 4000]);
  });

  it("TC-225-05: null for missing, non-terminal and negative pairs; 0 for an equal-time pair", () => {
    const p = prdRow();
    const w = waveRow(p.id);
    const inWave = (n: number, steps: Json) => issueRow(n, { prd_id: p.id, wave_id: w.id, steps });
    const t0 = ago(DAY);
    const t1 = ago(DAY - 100 * SEC);
    const issues = [
      inWave(1, { plan: cell("passed", t0) }), // test_design missing
      inWave(2, { plan: cell("passed", t0), test_design: cell("failed", t1) }),
      inWave(3, { plan: cell("passed", t0), test_design: cell("in_progress", t1) }),
      inWave(4, { plan: cell("pending", t0), test_design: cell("passed", t1) }),
      inWave(5, { plan: cell("passed", t1), test_design: cell("passed", t0) }), // negative
      inWave(6, { plan: cell("passed", t0), test_design: cell("skipped", t0) }), // equal
      inWave(7, { plan: cell("passed", t0), test_design: cell("passed", t1) }),
    ];
    const t = tree(rowsOf({ prds: [p], waves: [w], issues }));
    expect(issueOf(t, 1).step_gaps_seconds[0]).toBeNull();
    expect(issueOf(t, 2).step_gaps_seconds[0]).toBeNull();
    expect(issueOf(t, 3).step_gaps_seconds[0]).toBeNull();
    expect(issueOf(t, 4).step_gaps_seconds[0]).toBeNull();
    expect(issueOf(t, 5).step_gaps_seconds[0]).toBeNull();
    expect(issueOf(t, 6).step_gaps_seconds[0]).toBe(0);
    expect(issueOf(t, 7).step_gaps_seconds[0]).toBe(100);
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      expect(issueOf(t, n).step_gaps_seconds.slice(1)).toEqual([
        null,
        null,
        null,
        null,
        null,
        null,
      ]);
    }
  });

  it("TC-225-29: an issue with no wave — sixth gap null, seventh fidelity_audit → shipped (D-69)", () => {
    const f = ago(2 * DAY);
    const s = ago(2 * DAY - 7200 * SEC);
    const before = ago(3 * DAY);
    const issues = [
      issueRow(1, { steps: { fidelity_audit: cell("passed", f), shipped: cell("passed", s) } }),
      issueRow(2, {
        steps: { fidelity_audit: cell("passed", f), shipped: cell("passed", before) },
      }),
      // A stray merged cell on a no-wave issue does not create a sixth gap.
      issueRow(3, {
        steps: {
          fidelity_audit: cell("passed", f),
          merged: cell("passed", s),
          shipped: cell("passed", s),
        },
      }),
    ];
    const t = tree(rowsOf({ issues }));
    expect(issueOf(t, 1).in_wave).toBe(false);
    expect(issueOf(t, 1).step_gaps_seconds).toEqual([null, null, null, null, null, null, 7200]);
    expect(issueOf(t, 2).step_gaps_seconds).toEqual([null, null, null, null, null, null, null]);
    expect(issueOf(t, 3).step_gaps_seconds[5]).toBeNull();
    expect(issueOf(t, 3).step_gaps_seconds[6]).toBe(7200);
  });

  it("the fixture's issues: 913 has all seven in-wave gaps; 912 stops at the in-progress build; 917 gets the no-wave seventh", () => {
    const t = buildRepositoryTree(
      rowsForRepository(rowFixture.rows, "acme/console")!,
      FIXTURE_NOW,
      "all",
      false,
    );
    expect(issueOf(t, 913).step_gaps_seconds).toEqual([
      7200, 165600, 3600, 0, 79200, 86400, 356400,
    ]);
    expect(issueOf(t, 912).step_gaps_seconds).toEqual([8880, null, null, null, null, null, null]);
    expect(issueOf(t, 917).step_gaps_seconds).toEqual([null, null, null, null, null, null, 7200]);
  });
});

// ---------------------------------------------------------------------------
// S-225-AC-3 — placement
// ---------------------------------------------------------------------------

describe("S-225-AC-3 placement of issues (D-39)", () => {
  it("TC-225-06: no PRD and no wave → only under no_prd_issues; in a wave → only under it, in_wave true", () => {
    const p = prdRow();
    const w = waveRow(p.id);
    const t = tree(
      rowsOf({
        prds: [p],
        waves: [w],
        issues: [issueRow(1), issueRow(2, { prd_id: p.id, wave_id: w.id })],
      }),
    );
    expect(t.no_prd_issues.map((i) => i.number)).toEqual([1]);
    expect(t.no_prd_issues[0]!.in_wave).toBe(false);
    expect(t.prds[0]!.waves[0]!.issues.map((i) => i.number)).toEqual([2]);
    expect(t.prds[0]!.waves[0]!.issues[0]!.in_wave).toBe(true);
    expect(t.prds[0]!.no_wave_issues).toEqual([]);
    expect(numbers(t).sort()).toEqual([1, 2]);
  });

  it("TC-225-07: a PRD but no wave → once, under the PRD's no_wave_issues, in_wave false", () => {
    const p = prdRow();
    const w = waveRow(p.id);
    const t = tree(rowsOf({ prds: [p], waves: [w], issues: [issueRow(5, { prd_id: p.id })] }));
    expect(t.prds[0]!.no_wave_issues.map((i) => i.number)).toEqual([5]);
    expect(t.prds[0]!.no_wave_issues[0]!.in_wave).toBe(false);
    expect(numbers(t)).toEqual([5]);
    expect(t.no_prd_issues).toEqual([]);
  });

  it("CT-R-08: a PRD with waves and no no-wave issue carries no_wave_issues as an empty array", () => {
    const p = prdRow();
    const w = waveRow(p.id);
    const t = tree(
      rowsOf({ prds: [p], waves: [w], issues: [issueRow(1, { prd_id: p.id, wave_id: w.id })] }),
    );
    const json = JSON.parse(JSON.stringify(t)) as { prds: Json[] };
    expect(json.prds[0]!.no_wave_issues).toEqual([]);
  });

  it("issues are ordered by number; waves by position then key; PRDs by slug", () => {
    const a = prdRow({ slug: "b-prd" });
    const b = prdRow({ slug: "a-prd" });
    const w1 = waveRow(a.id, { key: "Z", position: 1 });
    const w2 = waveRow(a.id, { key: "Y", position: 0 });
    const w3 = waveRow(a.id, { key: "X", position: 1 });
    const t = tree(
      rowsOf({
        prds: [a, b],
        waves: [w1, w2, w3],
        issues: [
          issueRow(9),
          issueRow(3),
          issueRow(7, { prd_id: a.id, wave_id: w1.id }),
          issueRow(4, { prd_id: a.id, wave_id: w1.id }),
        ],
      }),
    );
    expect(t.prds.map((p) => p.slug)).toEqual(["a-prd", "b-prd"]);
    expect(t.prds[1]!.waves.map((w) => w.key)).toEqual(["Y", "X", "Z"]);
    expect(t.prds[1]!.waves[2]!.issues.map((i) => i.number)).toEqual([4, 7]);
    expect(t.no_prd_issues.map((i) => i.number)).toEqual([3, 9]);
  });
});

// ---------------------------------------------------------------------------
// S-225-AC-4 — null, never zero (FR-27, PRD AC-14)
// ---------------------------------------------------------------------------

describe("S-225-AC-4 a value that was not reported is null", () => {
  it("TC-225-08: missing cells, waiting, subtasks, coverage_gate and drift_findings are null in the JSON text", () => {
    const p = prdRow();
    const w = waveRow(p.id);
    const t = tree(
      rowsOf({
        prds: [p],
        waves: [w],
        issues: [
          issueRow(1, {
            prd_id: p.id,
            wave_id: w.id,
            steps: { plan: cell("passed", ago(DAY)), build: cell("in_progress", ago(HOUR)) },
            waiting_reported: false,
            waiting_seconds: 0,
          }),
        ],
      }),
    );
    const issue = issueOf(t, 1);
    const missing = ISSUE_STEP_KEYS.filter((k) => k !== "plan" && k !== "build");
    expect(missing).toHaveLength(6);
    for (const k of missing) {
      expect(k in issue.steps).toBe(true);
      expect(issue.steps[k]).toBeNull();
    }
    const text = JSON.stringify(issue);
    for (const k of [
      "waiting_seconds",
      "waiting_since",
      "subtasks",
      "coverage_gate",
      "drift_findings",
    ]) {
      expect(text).toContain(`"${k}":null`);
    }
    // A wave stage that was not reported is null too, distinct from pending.
    expect(t.prds[0]!.waves[0]!.stages.refine).toBeNull();
  });

  it("TC-225-09: a reported zero stays zero", () => {
    const t = tree(
      rowsOf({
        issues: [
          issueRow(1, {
            drift_findings: 0,
            waiting_reported: true,
            waiting_seconds: 0,
            subtasks_done: 0,
            subtasks_total: 0,
          }),
        ],
      }),
    );
    const issue = issueOf(t, 1);
    expect(issue.drift_findings).toBe(0);
    expect(issue.waiting_seconds).toBe(0);
    expect(issue.subtasks).toEqual({ done: 0, total: 0 });
  });

  it("an open block is sent as its anchor timestamp, waiting_since; coverage_gate keeps its reason", () => {
    const since = ago(3 * HOUR);
    const t = tree(
      rowsOf({
        issues: [
          issueRow(1, {
            waiting_reported: true,
            waiting_seconds: 120,
            blocked_on_owner_since: since,
            coverage_gate: "SKIPPED",
            coverage_gate_reason: "docs only",
          }),
          issueRow(2, { coverage_gate: "FAIL" }),
        ],
      }),
    );
    expect(issueOf(t, 1).waiting_since).toBe(iso(since));
    expect(issueOf(t, 1).waiting_seconds).toBe(120);
    expect(issueOf(t, 1).coverage_gate).toEqual({ value: "SKIPPED", reason: "docs only" });
    expect(issueOf(t, 2).coverage_gate).toEqual({ value: "FAIL", reason: null });
  });

  it("a cell's reason and evidence are null when absent, and kept when present", () => {
    const t = tree(
      rowsOf({
        issues: [
          issueRow(1, {
            steps: {
              plan: { result: "passed", observed_at: ago(DAY) },
              build: cell("skipped", ago(HOUR), {
                reason: "no code",
                evidence: { kind: "file", ref: "a.md" },
              }),
            },
          }),
        ],
      }),
    );
    expect(issueOf(t, 1).steps.plan).toEqual({
      result: "passed",
      observed_at: iso(ago(DAY)),
      reason: null,
      evidence: null,
    });
    expect(issueOf(t, 1).steps.build).toEqual({
      result: "skipped",
      observed_at: iso(ago(HOUR)),
      reason: "no code",
      evidence: { kind: "file", ref: "a.md" },
    });
  });
});

// ---------------------------------------------------------------------------
// S-225-AC-5 — staleness (PRD AC-16, AC-17, D-29, D-35)
// ---------------------------------------------------------------------------

describe("S-225-AC-5 staleness", () => {
  const open = () => [issueRow(1)];
  const summary = (repo: Partial<TowerRepositoryRow>, issues = open(), extra = {}) =>
    buildRepositorySummaries(rowsOf({ repository: repoRow(repo), issues, ...extra }), NOW)[0]!;

  it("TC-225-10: default 24 → stale at 25 h; override 48 → not stale; override 12 → stale at 13 h", () => {
    const a = summary({ last_accepted_at: ago(25 * HOUR) });
    expect([a.stale, a.threshold_source, a.stale_threshold_hours]).toEqual([true, "default", 24]);
    const b = summary({ last_accepted_at: ago(25 * HOUR), stale_threshold_hours: 48 });
    expect([b.stale, b.threshold_source, b.stale_threshold_hours]).toEqual([
      false,
      "repository",
      48,
    ]);
    const c = summary({ last_accepted_at: ago(13 * HOUR), stale_threshold_hours: 12 });
    expect([c.stale, c.threshold_source, c.stale_threshold_hours]).toEqual([
      true,
      "repository",
      12,
    ]);
  });

  it("TC-225-11: not stale with no open work, exactly at the threshold, never accepted, or only a hidden open issue", () => {
    expect(
      summary({ last_accepted_at: ago(30 * DAY) }, [issueRow(1, { shipped_at: ago(31 * DAY) })])
        .stale,
    ).toBe(false);
    expect(summary({ last_accepted_at: ago(24 * HOUR) }).stale).toBe(false);
    expect(summary({ last_accepted_at: ago(24 * HOUR + SEC) }).stale).toBe(true);
    const never = summary({
      last_accepted_at: null,
      last_received_at: ago(HOUR),
      last_push_outcome: "rejected_payload",
    });
    expect(never.stale).toBe(false);
    const hidden = summary({ last_accepted_at: ago(30 * DAY) }, [
      issueRow(1, { hidden_at: ago(DAY) }),
    ]);
    expect([hidden.has_open_work, hidden.stale]).toEqual([false, false]);
  });

  it("TC-225-26: rejections and duplicates never refresh; rejected_since only when rejections follow the last accepted push (D-35)", () => {
    // (a) rejections 20 h and 1 min ago
    const a = summary(
      {
        last_accepted_at: ago(30 * HOUR),
        last_received_at: ago(60 * SEC),
        last_push_outcome: "rejected_payload",
      },
      open(),
      { counters: { rejected_since: ago(20 * HOUR), pushes_rejected_last_day: 2 } },
    );
    expect(a.stale).toBe(true);
    expect(a.rejected_since).toBe(iso(ago(20 * HOUR)));
    expect(a.last_received_at).toBe(iso(ago(60 * SEC)));
    expect(a.last_push_outcome).toBe("rejected");
    // (b) only a duplicate 1 min ago
    const b = summary({
      last_accepted_at: ago(30 * HOUR),
      last_received_at: ago(60 * SEC),
      last_push_outcome: "duplicate",
    });
    expect([b.stale, b.rejected_since]).toEqual([true, null]);
    // (c) as (a), then an accepted push 1 min ago: the counter source finds no
    // rejection after it; a stale value from a racing read is ignored too.
    const c = summary(
      {
        last_accepted_at: ago(60 * SEC),
        last_received_at: ago(60 * SEC),
        last_push_outcome: "accepted",
      },
      open(),
      {
        counters: {
          rejected_since: ago(20 * HOUR),
          pushes_rejected_last_day: 2,
          pushes_accepted_last_day: 1,
        },
      },
    );
    expect([c.stale, c.rejected_since]).toEqual([false, null]);
    expect(c.pushes_last_day).toEqual({ accepted: 1, rejected: 2 });
  });

  it("EC-01: override 1 at 1 h 1 s is stale; override 720 at 719 h is not", () => {
    expect(summary({ last_accepted_at: ago(HOUR + SEC), stale_threshold_hours: 1 }).stale).toBe(
      true,
    );
    expect(summary({ last_accepted_at: ago(719 * HOUR), stale_threshold_hours: 720 }).stale).toBe(
      false,
    );
  });

  it("EC-02: a last accepted push 2 minutes after now is not stale", () => {
    const s = summary({ last_accepted_at: new Date(NOW.getTime() + 120 * SEC).toISOString() });
    expect(s.stale).toBe(false);
    expect(s.has_open_work).toBe(true);
  });

  it("EC-03: the only open issue has no PRD and no wave — open work, stale", () => {
    const s = summary({ last_accepted_at: ago(2 * DAY) });
    expect([s.has_open_work, s.stale]).toEqual([true, true]);
  });

  it("EC-04: an in-progress PRD with an open wave and no issue is not open work", () => {
    const p = prdRow({ roadmap_status: "in_progress" });
    const w = waveRow(p.id);
    const s = summary({ last_accepted_at: ago(2 * DAY) }, [], { prds: [p], waves: [w] });
    expect([s.has_open_work, s.stale]).toEqual([false, false]);
  });

  it("held events and push counts come from the counters; a repository without counters reports zeros", () => {
    const rows = rowsOf({
      counters: { held_events: 3, pushes_accepted_last_day: 4, pushes_rejected_last_day: 5 },
    });
    const [s] = buildRepositorySummaries(rows, NOW);
    expect(s!.held_events).toBe(3);
    expect(s!.pushes_last_day).toEqual({ accepted: 4, rejected: 5 });
    const [z] = buildRepositorySummaries({ ...rows, counters: [] }, NOW);
    expect(z!.held_events).toBe(0);
    expect(z!.pushes_last_day).toEqual({ accepted: 0, rejected: 0 });
    expect(z!.rejected_since).toBeNull();
  });

  it("the fixture: acme/console is stale with rejections since; acme/idle never pushed and uses its override", () => {
    const [consoleRepo, idle] = buildRepositorySummaries(rowFixture.rows, FIXTURE_NOW);
    expect(consoleRepo!.full_name).toBe("acme/console");
    expect([consoleRepo!.stale, consoleRepo!.has_open_work]).toEqual([true, true]);
    expect(consoleRepo!.rejected_since).toBe("2026-11-29T16:00:00.000Z");
    expect([
      consoleRepo!.prd_count,
      consoleRepo!.issue_count,
      consoleRepo!.open_issue_count,
    ]).toEqual([2, 8, 3]);
    expect(idle!.full_name).toBe("acme/idle");
    expect([idle!.stale, idle!.threshold_source, idle!.stale_threshold_hours]).toEqual([
      false,
      "repository",
      48,
    ]);
  });
});

// ---------------------------------------------------------------------------
// S-225-AC-6 — scope, window, hidden (PRD AC-18, D-44, D-45, D-60, D-73)
// ---------------------------------------------------------------------------

describe("S-225-AC-6 scope and hidden items", () => {
  function oneWave(issues: Array<Partial<TowerIssueRow> & { number: number }>, waveOver = {}) {
    const p = prdRow();
    const w = waveRow(p.id, waveOver);
    return {
      p,
      w,
      rows: rowsOf({
        prds: [p],
        waves: [w],
        issues: issues.map(({ number, ...o }) =>
          issueRow(number, { prd_id: p.id, wave_id: w.id, ...o }),
        ),
      }),
    };
  }

  it("TC-225-12: recent keeps open and 13-day-old issues, drops the 15-day one, keeps the wave and PRD", () => {
    const { rows } = oneWave([
      { number: 1 },
      { number: 2, shipped_at: ago(13 * DAY) },
      { number: 3, shipped_at: ago(15 * DAY) },
    ]);
    const t = tree(rows, "recent");
    expect(numbers(t)).toEqual([1, 2]);
    expect(t.prds).toHaveLength(1);
    expect(t.prds[0]!.waves).toHaveLength(1);
  });

  it("TC-225-13: all returns every issue with its times, but not the hidden one", () => {
    const { rows } = oneWave([
      { number: 1 },
      { number: 2, shipped_at: ago(13 * DAY) },
      { number: 3, shipped_at: ago(15 * DAY) },
      { number: 4, hidden_at: ago(DAY) },
    ]);
    const t = tree(rows, "all");
    expect(numbers(t)).toEqual([1, 2, 3]);
    expect(issueOf(t, 3).shipped_at).toBe(iso(ago(15 * DAY)));
    expect(t.prds[0]!.waves[0]!.issues_total).toBe(3);
  });

  it("TC-225-14: old containers drop under recent; empty open containers stay; a hidden empty wave never shows", () => {
    const old = prdRow({ slug: "old" });
    const oldWave = waveRow(old.id, { shipped_at: ago(20 * DAY) });
    const bare = prdRow({ slug: "bare" });
    const live = prdRow({ slug: "live" });
    const emptyWave = waveRow(live.id, { key: "empty" });
    const hiddenWave = waveRow(live.id, { key: "hidden", hidden_at: ago(DAY) });
    const rows = rowsOf({
      prds: [old, bare, live],
      waves: [oldWave, emptyWave, hiddenWave],
      issues: [
        issueRow(1, { prd_id: old.id, wave_id: oldWave.id, shipped_at: ago(20 * DAY) }),
        issueRow(2, { prd_id: old.id, wave_id: oldWave.id, shipped_at: ago(20 * DAY) }),
      ],
    });
    const recent = tree(rows, "recent");
    expect(recent.prds.map((p) => p.slug)).toEqual(["bare", "live"]);
    expect(recent.prds[1]!.waves.map((w) => w.key)).toEqual(["empty"]);
    const all = tree(rows, "all");
    expect(all.prds.map((p) => p.slug)).toEqual(["bare", "live", "old"]);
    expect(all.prds[1]!.waves.map((w) => w.key)).toEqual(["empty"]);
    expect(numbers(all)).toEqual([1, 2]);
  });

  it("TC-225-31: a hidden PRD, wave and issue are absent under both scopes without show_hidden, and where they belong with it (D-60, D-73)", () => {
    const p1 = prdRow({ slug: "p1" });
    const p2 = prdRow({ slug: "p2", hidden_at: ago(DAY) });
    const w1 = waveRow(p1.id, { key: "W1" });
    const w2 = waveRow(p1.id, { key: "W2", hidden_at: ago(DAY) });
    const rows = rowsOf({
      prds: [p1, p2],
      waves: [w1, w2],
      issues: [
        issueRow(6, { prd_id: p1.id, wave_id: w1.id }),
        issueRow(7, { prd_id: p1.id, wave_id: w1.id, hidden_at: ago(DAY) }),
      ],
    });
    for (const scope of ["recent", "all"] as const) {
      const hidden = tree(rows, scope, false);
      expect(hidden.prds.map((p) => p.slug)).toEqual(["p1"]);
      expect(hidden.prds[0]!.waves.map((w) => w.key)).toEqual(["W1"]);
      expect(numbers(hidden)).toEqual([6]);
      const shown = tree(rows, scope, true);
      expect(shown.prds.map((p) => [p.slug, p.hidden])).toEqual([
        ["p1", false],
        ["p2", true],
      ]);
      expect(shown.prds[0]!.waves.map((w) => [w.key, w.hidden])).toEqual([
        ["W1", false],
        ["W2", true],
      ]);
      expect(shown.prds[0]!.waves[0]!.issues.map((i) => [i.number, i.hidden])).toEqual([
        [6, false],
        [7, true],
      ]);
    }
  });

  it("D-73: hiding a PRD or a wave hides everything under it, visible children included", () => {
    const p = prdRow({ slug: "gone", hidden_at: ago(DAY) });
    const w = waveRow(p.id);
    const q = prdRow({ slug: "kept" });
    const hw = waveRow(q.id, { hidden_at: ago(DAY) });
    const rows = rowsOf({
      prds: [p, q],
      waves: [w, hw],
      issues: [
        issueRow(1, { prd_id: p.id, wave_id: w.id }),
        issueRow(2, { prd_id: p.id }),
        issueRow(3, { prd_id: q.id, wave_id: hw.id }),
        issueRow(4, { prd_id: q.id }),
      ],
    });
    const t = tree(rows, "all");
    expect(numbers(t)).toEqual([4]);
    expect([t.prd_count, t.issue_count, t.open_issue_count]).toEqual([1, 1, 1]);
    const s = tree(rows, "all", true);
    expect(numbers(s).sort()).toEqual([1, 2, 3, 4]);
    expect(
      allIssues(s)
        .filter((i) => i.hidden)
        .map((i) => i.number)
        .sort(),
    ).toEqual([1, 2, 3]);
    expect([s.prd_count, s.issue_count, s.open_issue_count]).toEqual([2, 4, 4]);
    // has_open_work and stale never count hidden work (§8.3).
    const onlyHidden = rowsOf({
      repository: repoRow({ last_accepted_at: ago(5 * DAY) }),
      prds: [p],
      waves: [w],
      issues: [issueRow(1, { prd_id: p.id, wave_id: w.id })],
    });
    const shownTree = tree(onlyHidden, "all", true);
    expect([shownTree.has_open_work, shownTree.stale, shownTree.open_issue_count]).toEqual([
      false,
      false,
      1,
    ]);
  });

  it("EC-08: shipped exactly 14 days and 14 days minus 1 s ago are kept; 14 days plus 1 s is not (D-45)", () => {
    const { rows } = oneWave([
      { number: 1, shipped_at: ago(14 * DAY) },
      { number: 2, shipped_at: ago(14 * DAY - SEC) },
      { number: 3, shipped_at: ago(14 * DAY + SEC) },
    ]);
    expect(numbers(tree(rows, "recent"))).toEqual([1, 2]);
  });

  it("EC-09: shipped 3 minutes after now is kept and counted as shipped", () => {
    const { rows } = oneWave([
      { number: 1, shipped_at: new Date(NOW.getTime() + 180 * SEC).toISOString() },
    ]);
    const t = tree(rows, "recent");
    expect(numbers(t)).toEqual([1]);
    expect(t.prds[0]!.waves[0]!.issues_shipped).toBe(1);
  });

  it("EC-10: a wave shipped 20 days ago that still has an open issue is kept with that issue only", () => {
    const { rows } = oneWave([{ number: 1 }, { number: 2, shipped_at: ago(20 * DAY) }], {
      shipped_at: ago(20 * DAY),
    });
    const t = tree(rows, "recent");
    expect(t.prds[0]!.waves).toHaveLength(1);
    expect(numbers(t)).toEqual([1]);
  });

  it("EC-11: no_prd_issues under recent keep the open one and the one shipped 5 days ago", () => {
    const rows = rowsOf({
      issues: [
        issueRow(1),
        issueRow(2, { shipped_at: ago(5 * DAY) }),
        issueRow(3, { shipped_at: ago(40 * DAY) }),
      ],
    });
    expect(tree(rows, "recent").no_prd_issues.map((i) => i.number)).toEqual([1, 2]);
  });

  it("EC-12: a wave with 2 open and 8 old shipped issues lists 2 and counts 10", () => {
    const { rows } = oneWave([
      { number: 1 },
      { number: 2 },
      ...Array.from({ length: 8 }, (_, i) => ({ number: 10 + i, shipped_at: ago(30 * DAY) })),
    ]);
    const w = tree(rows, "recent").prds[0]!.waves[0]!;
    expect(w.issues).toHaveLength(2);
    expect([w.issues_total, w.issues_shipped]).toEqual([10, 8]);
  });

  it("the window comes from config: a 3-day window drops an issue shipped 5 days ago", () => {
    const rows = rowsOf({
      windowDays: 3,
      issues: [issueRow(1), issueRow(2, { shipped_at: ago(5 * DAY) })],
    });
    expect(numbers(tree(rows, "recent"))).toEqual([1]);
  });

  it("parseTowerTreeParams: scope recent (default) or all; show_hidden true or false (default false); anything else is refused", () => {
    const p = (q: string) => parseTowerTreeParams(new URLSearchParams(q));
    expect(p("")).toEqual({ ok: true, scope: "recent", showHidden: false });
    expect(p("scope=recent")).toEqual({ ok: true, scope: "recent", showHidden: false });
    expect(p("scope=all&show_hidden=true")).toEqual({ ok: true, scope: "all", showHidden: true });
    expect(p("show_hidden=false")).toEqual({ ok: true, scope: "recent", showHidden: false });
    for (const q of ["scope=x", "scope=", "scope=ALL", "scope=all&scope=recent", "scope=%20all"]) {
      expect(p(q), q).toEqual({ ok: false, error: "INVALID_SCOPE" });
    }
    for (const q of [
      "show_hidden=1",
      "show_hidden=",
      "show_hidden=TRUE",
      "show_hidden=yes",
      "show_hidden=true&show_hidden=true",
    ]) {
      expect(p(q), q).toEqual({ ok: false, error: "INVALID_SHOW_HIDDEN" });
    }
  });
});

// ---------------------------------------------------------------------------
// S-225-AC-7 — rollups (PRD AC-10, D-39, D-44, D-57, D-60)
// ---------------------------------------------------------------------------

describe("S-225-AC-7 rollups", () => {
  function tc15() {
    const p = prdRow();
    const shipped = waveRow(p.id, { key: "A", position: 0, shipped_at: ago(2 * DAY) });
    const open = waveRow(p.id, { key: "B", position: 1, first_observed_at: ago(9 * DAY) });
    const pr = (n: number) => ({
      number: n,
      url: `https://github.com/a/b/pull/${n}`,
      state: "open",
      base: "main",
      observed_at: ago(DAY),
    });
    const issues = [
      issueRow(1, {
        prd_id: p.id,
        wave_id: shipped.id,
        shipped_at: ago(2 * DAY),
        rework_count: 2,
        pull_requests: [pr(101)],
      }),
      issueRow(2, {
        prd_id: p.id,
        wave_id: open.id,
        first_observed_at: ago(5 * DAY),
        blocked_on_owner_since: ago(HOUR),
        waiting_reported: true,
        rework_count: 1,
        pull_requests: [pr(102), pr(103)],
      }),
      issueRow(3, {
        prd_id: p.id,
        wave_id: open.id,
        first_observed_at: ago(7 * DAY),
        blocked: true,
      }),
      issueRow(4, {
        prd_id: p.id,
        wave_id: open.id,
        first_observed_at: ago(8 * DAY),
        shipped_at: ago(DAY),
        blocked: true,
        rework_count: 3,
      }),
      issueRow(5, { prd_id: p.id, first_observed_at: ago(4 * DAY), rework_count: 1 }),
    ];
    return { p, shipped, open, issues };
  }

  it("TC-225-15: PRD and wave counts and sums equal a hand count over the children", () => {
    const { p, shipped, open, issues } = tc15();
    const t = tree(rowsOf({ prds: [p], waves: [shipped, open], issues }));
    const prd = t.prds[0]!;
    expect([prd.waves_shipped, prd.waves_total, prd.issues_shipped, prd.issues_total]).toEqual([
      1, 2, 2, 5,
    ]);
    const [a, b] = prd.waves as [Wave, Wave];
    expect([
      a.issues_shipped,
      a.issues_total,
      a.blocked_count,
      a.rework_total,
      a.pull_request_total,
    ]).toEqual([1, 1, 0, 2, 1]);
    // Wave B: issues 2 (open, blocked on owner), 3 (open, blocked other), 4 (shipped, blocked flag ignored)
    expect([
      b.issues_shipped,
      b.issues_total,
      b.blocked_count,
      b.rework_total,
      b.pull_request_total,
    ]).toEqual([1, 3, 2, 4, 2]);
    expect(b.oldest_open_issue_since).toBe(iso(ago(7 * DAY)));
    expect(a.oldest_open_issue_since).toBeNull();
    expect(b.first_observed_at).toBe(iso(ago(9 * DAY)));
    expect(a.shipped_at).toBe(iso(ago(2 * DAY)));
  });

  it("TC-225-16: ship passed with no audit key → stages.ship is the cell, stages.audit null, nothing else filled (D-57)", () => {
    const p = prdRow();
    const ship = cell("passed", ago(DAY), { evidence: { kind: "file", ref: "docs/roadmap.md" } });
    const w = waveRow(p.id, { stages: { ship }, shipped_at: ago(DAY) });
    const wave = tree(rowsOf({ prds: [p], waves: [w] })).prds[0]!.waves[0]!;
    expect(wave.stages.ship).toEqual({
      result: "passed",
      observed_at: iso(ago(DAY)),
      reason: null,
      evidence: { kind: "file", ref: "docs/roadmap.md" },
    });
    expect(wave.stages.audit).toBeNull();
    for (const k of WAVE_STAGE_KEYS.filter((k) => k !== "ship")) expect(wave.stages[k]).toBeNull();
  });

  it("TC-225-17: hidden children are in no count; an empty wave has zero totals and no oldest open issue", () => {
    const { p, shipped, open, issues } = tc15();
    const hiddenWave = waveRow(p.id, {
      key: "H",
      position: 5,
      hidden_at: ago(DAY),
      shipped_at: ago(DAY),
    });
    const empty = waveRow(p.id, { key: "E", position: 6 });
    const t = tree(
      rowsOf({
        prds: [p],
        waves: [shipped, open, hiddenWave, empty],
        issues: [
          ...issues,
          issueRow(9, {
            prd_id: p.id,
            wave_id: open.id,
            hidden_at: ago(DAY),
            shipped_at: ago(DAY),
            rework_count: 50,
            pull_requests: [{ number: 1 }],
          }),
        ],
      }),
    );
    const prd = t.prds[0]!;
    expect([prd.waves_shipped, prd.waves_total, prd.issues_shipped, prd.issues_total]).toEqual([
      1, 3, 2, 5,
    ]);
    const b = prd.waves.find((w) => w.key === "B")!;
    expect([b.issues_total, b.rework_total, b.pull_request_total]).toEqual([3, 4, 2]);
    const e = prd.waves.find((w) => w.key === "E")!;
    expect([
      e.issues_total,
      e.issues_shipped,
      e.blocked_count,
      e.rework_total,
      e.pull_request_total,
    ]).toEqual([0, 0, 0, 0, 0]);
    expect(e.oldest_open_issue_since).toBeNull();
    // With show_hidden the hidden ones count.
    const shown = tree(
      rowsOf({
        prds: [p],
        waves: [shipped, open, hiddenWave, empty],
        issues: [
          ...issues,
          issueRow(9, {
            prd_id: p.id,
            wave_id: open.id,
            hidden_at: ago(DAY),
            shipped_at: ago(DAY),
          }),
        ],
      }),
      "all",
      true,
    );
    expect([
      shown.prds[0]!.waves_total,
      shown.prds[0]!.waves_shipped,
      shown.prds[0]!.issues_total,
    ]).toEqual([4, 2, 6]);
  });

  it("TC-225-28: rollups ignore scope — a wave lists 2 of 10, the PRD's no-wave list is empty and it counts 13", () => {
    const p = prdRow();
    const w = waveRow(p.id);
    const issues = [
      issueRow(1, { prd_id: p.id, wave_id: w.id }),
      issueRow(2, { prd_id: p.id, wave_id: w.id }),
      ...Array.from({ length: 8 }, (_, i) =>
        issueRow(10 + i, { prd_id: p.id, wave_id: w.id, shipped_at: ago(30 * DAY) }),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        issueRow(30 + i, { prd_id: p.id, shipped_at: ago(30 * DAY) }),
      ),
    ];
    const prd = tree(rowsOf({ prds: [p], waves: [w], issues }), "recent").prds[0]!;
    expect(prd.waves[0]!.issues).toHaveLength(2);
    expect([prd.waves[0]!.issues_total, prd.waves[0]!.issues_shipped]).toEqual([10, 8]);
    expect(prd.no_wave_issues).toEqual([]);
    expect([prd.issues_total, prd.issues_shipped]).toEqual([13, 11]);
  });

  it("the fixture's PRD: 3 waves (1 shipped), 5 issues (4 shipped); the hidden PRD and issue are nowhere", () => {
    const t = buildRepositoryTree(
      rowsForRepository(rowFixture.rows, "acme/console")!,
      FIXTURE_NOW,
      "recent",
      false,
    );
    expect(t.prds.map((p) => p.slug)).toEqual(["docs-refresh", "ops-console"]);
    const ops = t.prds[1]!;
    expect([ops.waves_shipped, ops.waves_total, ops.issues_shipped, ops.issues_total]).toEqual([
      1, 3, 4, 5,
    ]);
    expect(ops.waves.map((w) => w.key)).toEqual(["Wave 0", "Wave A", "Wave B"]);
    expect(ops.waves[1]!.issues.map((i) => i.number)).toEqual([912, 913]);
    expect([
      ops.waves[1]!.issues_total,
      ops.waves[1]!.rework_total,
      ops.waves[1]!.pull_request_total,
    ]).toEqual([3, 3, 2]);
    expect(ops.no_wave_issues.map((i) => i.number)).toEqual([917]);
    expect(t.no_prd_issues.map((i) => i.number)).toEqual([930, 932]);
    expect(numbers(t)).not.toContain(918);
    expect(numbers(t)).not.toContain(920);
    expect(ops.waves[0]!.stages.audit).toBeNull();
    expect(ops.waves[0]!.stages.ship!.result).toBe("passed");
    expect(t.prds[0]!.title).toBeNull();
    expect(t.prds[0]!.status).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// S-225-AC-9 — paging (TC-225-23)
// ---------------------------------------------------------------------------

describe("S-225-AC-9 paging", () => {
  it("TC-225-23: pages of 1,000, 1,000 and 0 rows → stops after the empty page, consecutive ranges, 2,000 rows", async () => {
    const ranges: Array<[number, number]> = [];
    const sizes = [1000, 1000, 0];
    const rows = await readAllPages(async (from, to) => {
      ranges.push([from, to]);
      const n = sizes[ranges.length - 1] ?? 0;
      return Array.from({ length: n }, (_, i) => ({ id: `r${from + i}` }));
    });
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
    expect(rows).toHaveLength(2000);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2000);
  });

  it("a short page ends the read; a row repeated across pages is kept once (concurrent insert, EC-16)", async () => {
    const calls: number[] = [];
    const rows = await readAllPages(async (from) => {
      calls.push(from);
      if (from === 0) return Array.from({ length: 1000 }, (_, i) => ({ id: `r${i}` }));
      // An insert ahead of the cursor shifted every row by one: r999 again.
      return Array.from({ length: 501 }, (_, i) => ({ id: `r${999 + i}` }));
    });
    expect(calls).toEqual([0, 1000]);
    expect(rows).toHaveLength(1500);
    expect(new Set(rows.map((r) => r.id)).size).toBe(1500);
  });
});

// ---------------------------------------------------------------------------
// S-225-AC-8 — the handlers over an injected source (the routes wire them)
// ---------------------------------------------------------------------------

describe("S-225-AC-8 the read handlers", () => {
  const one = rowsForRepository(rowFixture.rows, "acme/console")!;
  function source(over: Partial<TowerReadSource> = {}) {
    const calls: string[] = [];
    const s: TowerReadSource = {
      listRows: async () => {
        calls.push("list");
        return rowFixture.rows;
      },
      repositoryRows: async (fullName) => {
        calls.push(`repo:${fullName}`);
        return fullName === "acme/console" ? one : null;
      },
      ...over,
    };
    return { s, calls };
  }
  const body = async (r: Response) => JSON.parse(await r.text()) as Json;

  it("the list handler answers 200 with the module's body, uncached", async () => {
    const { s } = source();
    const res = await handleTowerRepositoryList(s, FIXTURE_NOW);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await body(res)).toEqual(readJson("read-list.json"));
  });

  it("the tree handler answers the module's body; owner and name are lowercased before lookup (D-50)", async () => {
    const { s, calls } = source();
    const res = await handleTowerRepositoryTree(
      s,
      "ACME",
      "Console",
      new URLSearchParams(),
      FIXTURE_NOW,
    );
    expect(res.status).toBe(200);
    expect(await body(res)).toEqual(readJson("read-tree.json"));
    expect(calls).toEqual(["repo:acme/console"]);
    const all = await handleTowerRepositoryTree(
      s,
      "acme",
      "console",
      new URLSearchParams("scope=all&show_hidden=true"),
      FIXTURE_NOW,
    );
    expect(await body(all)).toEqual(
      JSON.parse(JSON.stringify(buildRepositoryTreeBody(one, FIXTURE_NOW, "all", true))),
    );
  });

  it("CT-R-05: an unregistered repository is 404 with a JSON error", async () => {
    const { s } = source();
    const res = await handleTowerRepositoryTree(
      s,
      "acme",
      "none",
      new URLSearchParams(),
      FIXTURE_NOW,
    );
    expect(res.status).toBe(404);
    expect(await body(res)).toEqual({ error: "NOT_FOUND" });
  });

  it("CT-R-04: a bad scope or show_hidden is 400 with a JSON error, before any database read", async () => {
    const { s, calls } = source();
    for (const q of ["scope=x", "scope=", "scope=ALL"]) {
      const res = await handleTowerRepositoryTree(
        s,
        "acme",
        "console",
        new URLSearchParams(q),
        FIXTURE_NOW,
      );
      expect(res.status, q).toBe(400);
      expect(await body(res)).toEqual({ error: "INVALID_SCOPE" });
    }
    const res = await handleTowerRepositoryTree(
      s,
      "acme",
      "console",
      new URLSearchParams("show_hidden=1"),
      FIXTURE_NOW,
    );
    expect(res.status).toBe(400);
    expect(await body(res)).toEqual({ error: "INVALID_SHOW_HIDDEN" });
    expect(calls).toEqual([]);
  });

  it("a database failure is 500 with a fixed JSON error; only the error name is logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = Object.assign(new Error("secret detail row (x)"), { name: "DatabaseError" });
    const { s } = source({
      listRows: async () => {
        throw boom;
      },
      repositoryRows: async () => {
        throw boom;
      },
    });
    for (const res of [
      await handleTowerRepositoryList(s, NOW),
      await handleTowerRepositoryTree(s, "acme", "console", new URLSearchParams(), NOW),
    ]) {
      expect(res.status).toBe(500);
      expect(await body(res)).toEqual({ error: "INTERNAL_ERROR" });
    }
    const logged = log.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("DatabaseError");
    expect(logged).not.toContain("secret detail");
    log.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// S-225-AC-10 — the document (TC-225-25, CT-R-07)
// ---------------------------------------------------------------------------

describe("S-225-AC-10 the read-contract document", () => {
  const doc = readFileSync(DOC_PATH, "utf8");
  const examples = [
    ...doc.matchAll(/<!-- fixture: ([a-z0-9-]+\.json) -->\s*```json\n([\s\S]*?)```/g),
  ].map((m) => ({ name: m[1]!, json: m[2]! }));

  it("TC-225-25: every §6.2 field name occurs in the document; its examples equal the fixtures", () => {
    for (const k of [
      ...TREE_KEYS,
      ...PRD_KEYS,
      ...WAVE_KEYS,
      ...ISSUE_KEYS,
      ...CELL_KEYS,
      ...PR_KEYS,
      "read_contract_version",
      "generated_at",
      "repositories",
      "repository",
      "accepted",
      "rejected",
      "scope",
      "show_hidden",
    ]) {
      expect(doc, k).toContain(`\`${k}\``);
    }
    expect(examples.map((e) => e.name).sort()).toEqual(["read-list.json", "read-tree.json"]);
    expect([...doc.matchAll(/```json\n/g)]).toHaveLength(examples.length);
    for (const e of examples) expect(JSON.parse(e.json), e.name).toEqual(readJson(e.name));
    for (const code of ["200", "400", "401", "404", "500"])
      expect(doc).toMatch(new RegExp(`\\| ${code} `));
  });

  it("TC-225-25: the fixture holds a null of each nullable kind and a non-empty no_wave_issues", () => {
    const t = (readJson("read-tree.json") as { repository: RepositoryTree }).repository;
    const list = (readJson("read-list.json") as { repositories: Json[] }).repositories;
    const issues = allIssues(t);
    const waves = t.prds.flatMap((p) => p.waves);
    const has = (xs: unknown[], pred: (x: never) => boolean) => xs.some((x) => pred(x as never));
    expect(t.prds.some((p) => p.no_wave_issues.length > 0)).toBe(true);
    for (const k of [
      "subtasks",
      "coverage_gate",
      "drift_findings",
      "waiting_seconds",
      "waiting_since",
      "shipped_at",
      "first_observed_at",
    ] as const) {
      expect(
        has(issues, (i: Issue) => i[k] === null),
        `issue.${k}`,
      ).toBe(true);
    }
    expect(has(issues, (i: Issue) => Object.values(i.steps).some((c) => c === null))).toBe(true);
    expect(has(issues, (i: Issue) => i.step_gaps_seconds.includes(null))).toBe(true);
    expect(
      has(issues, (i: Issue) =>
        Object.values(i.steps).some((c) => c !== null && c.evidence === null),
      ),
    ).toBe(true);
    expect(
      has(issues, (i: Issue) =>
        Object.values(i.steps).some((c) => c !== null && c.reason === null),
      ),
    ).toBe(true);
    for (const k of [
      "scope",
      "first_observed_at",
      "shipped_at",
      "oldest_open_issue_since",
    ] as const) {
      expect(
        has(waves, (w: Wave) => w[k] === null),
        `wave.${k}`,
      ).toBe(true);
    }
    expect(has(waves, (w: Wave) => w.stages.audit === null)).toBe(true);
    for (const k of ["title", "status", "last_activity_at"] as const) {
      expect(
        has(t.prds, (p: Prd) => p[k] === null),
        `prd.${k}`,
      ).toBe(true);
    }
    for (const k of [
      "last_accepted_at",
      "last_received_at",
      "last_push_outcome",
      "rejected_since",
    ]) {
      expect(
        list.some((r) => r[k] === null),
        `summary.${k}`,
      ).toBe(true);
    }
  });

  it("CT-R-07: field parity both ways between the fixture and the document", () => {
    const keys = new Set<string>();
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) {
          keys.add(k);
          walk(x);
        }
      }
    };
    walk(readJson("read-list.json"));
    walk(readJson("read-tree.json"));
    // The type blocks of the document declare `name:` fields.
    const typeBlock = [...doc.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]!).join("\n");
    const declared = new Set([...typeBlock.matchAll(/\b([a-z_]+)\??:/g)].map((m) => m[1]!));
    for (const k of keys) {
      // Record keys (step and stage names) are declared through the name lists.
      if (
        (ISSUE_STEP_KEYS as readonly string[]).includes(k) ||
        (WAVE_STAGE_KEYS as readonly string[]).includes(k)
      )
        continue;
      expect(declared.has(k), `fixture key ${k} missing from the document`).toBe(true);
    }
    for (const k of declared)
      expect(keys.has(k), `document key ${k} missing from the fixture`).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// RT-08 — properties over 500 generated row sets (seed 225008)
// ---------------------------------------------------------------------------

describe("RT-08 read-module properties", () => {
  const SEED = testSeed(225008);

  function generate(rand: () => number): { rows: TowerReadRows; now: Date } {
    const int = (n: number) => Math.floor(rand() * n);
    const pick = <T>(xs: readonly T[]) => xs[int(xs.length)]!;
    const now = new Date(Date.parse("2026-11-30T12:00:00Z") + int(10 * DAY));
    const t = (maxDaysAgo: number) =>
      new Date(now.getTime() - int(maxDaysAgo * DAY) + int(3) * 60_000).toISOString();
    const maybe = <T>(v: T) => (rand() < 0.3 ? null : v);
    const results = ["passed", "failed", "skipped", "in_progress", "pending"] as const;
    const repository = repoRow({
      last_accepted_at: maybe(t(5)),
      stale_threshold_hours: maybe(1 + int(720)),
    });
    const prds: TowerPrdRow[] = [];
    const waves: TowerWaveRow[] = [];
    const issues: TowerIssueRow[] = [];
    for (let i = 0; i < int(5); i++) {
      const p = prdRow({ slug: `p${i}`, hidden_at: rand() < 0.1 ? t(1) : null });
      prds.push(p);
      for (let j = 0; j < int(6); j++) {
        waves.push(
          waveRow(p.id, {
            key: `w${i}-${j}`,
            position: int(3),
            shipped_at: maybe(t(40)),
            hidden_at: rand() < 0.1 ? t(1) : null,
          }),
        );
      }
    }
    for (let n = 1; n <= int(31); n++) {
      const w = waves.length && rand() < 0.5 ? pick(waves) : null;
      const p = w
        ? prds.find((x) => x.id === w.prd_id)!
        : prds.length && rand() < 0.5
          ? pick(prds)
          : null;
      const steps: Json = {};
      for (const k of ISSUE_STEP_KEYS) if (rand() < 0.5) steps[k] = cell(pick(results), t(30));
      issues.push(
        issueRow(n, {
          prd_id: p?.id ?? null,
          wave_id: w?.id ?? null,
          steps,
          shipped_at: rand() < 0.5 ? t(40) : null,
          hidden_at: rand() < 0.1 ? t(1) : null,
          drift_findings: maybe(int(3)),
          subtasks_done: maybe(0),
          subtasks_total: maybe(int(3)),
          waiting_reported: rand() < 0.5,
          waiting_seconds: int(100),
          rework_count: int(4),
        }),
      );
    }
    const rows = rowsOf({
      repository,
      prds,
      waves,
      issues,
      staleDefault: 1 + int(48),
      windowDays: 1 + int(30),
      counters: { rejected_since: maybe(t(3)) },
    });
    return { rows, now };
  }

  const isHidden = (rows: TowerReadRows, i: TowerIssueRow) => {
    const w = rows.waves.find((x) => x.id === i.wave_id);
    const p = rows.prds.find((x) => x.id === (w ? w.prd_id : i.prd_id));
    return (
      i.hidden_at !== null || (w?.hidden_at ?? null) !== null || (p?.hidden_at ?? null) !== null
    );
  };

  it("RT-08: determinism, no mutation, staleness, gaps, rollups, placement and nulls hold on every generated row set", () => {
    const rand = mulberry32(SEED);
    for (let k = 0; k < 500; k++) {
      const { rows, now } = generate(rand);
      const copy = structuredClone(rows);
      const ctx = `seed ${SEED} case ${k}`;
      const visible = rows.issues.filter((i) => !isHidden(rows, i));
      for (const show of [false, true]) {
        const recent = buildRepositoryTree(rows, now, "recent", show);
        const all = buildRepositoryTree(rows, now, "all", show);
        expect(buildRepositoryTree(rows, now, "recent", show), ctx).toEqual(recent);
        // stale implies open work, and depends on last_accepted_at only.
        if (all.stale) expect(all.has_open_work, ctx).toBe(true);
        const refreshed = buildRepositoryTree(
          {
            ...rows,
            repositories: [
              {
                ...rows.repositories[0]!,
                last_received_at: now.toISOString(),
                last_push_outcome: "rejected_payload",
              },
            ],
          },
          now,
          "all",
          show,
        );
        expect(refreshed.stale, ctx).toBe(all.stale);
        for (const i of allIssues(all)) {
          expect(i.step_gaps_seconds, ctx).toHaveLength(7);
          for (const g of i.step_gaps_seconds)
            if (g !== null) expect(g, ctx).toBeGreaterThanOrEqual(0);
          if (i.subtasks === null) expect(i.subtasks, ctx).toBeNull();
          const row = rows.issues.find((r) => r.number === i.number)!;
          if (!row.waiting_reported) expect(i.waiting_seconds, ctx).toBeNull();
          if (row.drift_findings === null) expect(i.drift_findings, ctx).toBeNull();
        }
        // Rollups ignore scope.
        expect(
          recent.prds.map((p) => [p.slug, p.issues_total]),
          ctx,
        ).toEqual(
          all.prds
            .filter((p) => recent.prds.some((r) => r.slug === p.slug))
            .map((p) => [p.slug, p.issues_total]),
        );
        const expectedCount = show ? rows.issues.length : visible.length;
        expect(all.issue_count, ctx).toBe(expectedCount);
        // Every counted issue appears exactly once under `all`.
        const nums = numbers(all);
        expect(nums.length, ctx).toBe(expectedCount);
        expect(new Set(nums).size, ctx).toBe(nums.length);
        // Every issue under recent is also under all.
        for (const n of numbers(recent)) expect(nums, ctx).toContain(n);
        if (!show) {
          for (const i of allIssues(all)) expect(i.hidden, ctx).toBe(false);
          for (const p of all.prds) {
            expect(p.hidden, ctx).toBe(false);
            for (const w of p.waves) expect(w.hidden, ctx).toBe(false);
          }
        }
        const sumTotals =
          all.prds.reduce((s, p) => s + p.issues_total, 0) + all.no_prd_issues.length;
        expect(sumTotals, ctx).toBe(expectedCount);
      }
      expect(rows, ctx).toEqual(copy);
    }
  });
});

// ---------------------------------------------------------------------------
// S-232 — the Stream section of the read contract (CT-B-06)
// ---------------------------------------------------------------------------

describe("CT-B-06: the read contract's Stream section", () => {
  const doc = readFileSync(DOC_PATH, "utf8");
  const section = /^## Stream\n([\s\S]*?)^## /m.exec(doc)?.[1] ?? "";

  it("exists between Requests and Bodies", () => {
    expect(section.length).toBeGreaterThan(0);
    const at = (h: string) => doc.search(new RegExp(`^## ${h}$`, "m"));
    expect(at("Requests")).toBeGreaterThanOrEqual(0);
    expect(at("Requests")).toBeLessThan(at("Stream"));
    expect(at("Stream")).toBeLessThan(at("Bodies"));
  });

  it("names the endpoint, the changed event and its two data keys, and nothing more in the data", () => {
    expect(section).toContain("GET /api/tower/stream");
    expect(section).toContain("event: changed");
    const data = [...section.matchAll(/^\s*data: (.+)$/gm)].map((m) => JSON.parse(m[1]!) as Json);
    expect(data.length).toBeGreaterThan(0);
    for (const d of data) expect(Object.keys(d).sort()).toEqual(["repository", "seq"]);
    expect(section).toContain("`repository`");
    expect(section).toContain("`seq`");
    expect(section).toMatch(/exactly these two keys/);
  });

  it("states the 25-second heartbeat, 401 without a session, and that no tower content is carried", () => {
    expect(section).toMatch(/`: heartbeat` comment follows every 25 seconds/);
    expect(section).toMatch(/401 `\{ "error": "UNAUTHORIZED" \}`/);
    expect(section).toMatch(/carries no tower content/);
  });
});
