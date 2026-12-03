import { act, render, screen, within } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import readList from "../fixtures/tower/read-list.json";
import readTree from "../fixtures/tower/read-tree.json";
import { ISSUE_STEP_KEYS, WAVE_STAGE_KEYS } from "@/lib/tower/names";
import type { Issue, Prd, RepositorySummary, RepositoryTree, Wave } from "@/lib/tower/read";
import { serializeTowerUrlState, towerRowId } from "@/lib/tower/url-state";

/**
 * Layer 2 (jsdom) — S-231 (#499): times and counts on the `/tower` issue and
 * wave rows (spec §10.3 right-hand column, §8.3; FR-18, FR-23–FR-26, FR-30).
 * Gap labels on the step connectors, elapsed, waiting on you, rework, pull
 * requests, events and workflow agents on an issue; elapsed, blocked, oldest
 * open issue, rework and pull-request totals on a wave. One shared clock for
 * the page ticks them from their anchors, with no refetch (fake timers).
 * Empty values follow the D-83 null table; waiting freezes at `shipped_at`
 * (D-87); durations use the D-82 form.
 *
 * Test plan `workstream/test-plan-control-tower-wave-b.md` v1.2 §3.3 (MET-C):
 * TC-231-04 to -14, -16 to -22, and the S-231 half of TC-230-20; §6 EC-36,
 * EC-43, EC-44, EC-46, EC-47. Render tests live in tests/component/ (A-49).
 */

const actions = vi.hoisted(() => ({
  registerTowerRepository: vi.fn(),
  rotateTowerToken: vi.fn(),
  revokeTowerToken: vi.fn(),
  removeTowerRepository: vi.fn(),
  setTowerStaleThreshold: vi.fn(),
  hideTowerItem: vi.fn(),
  unhideTowerItem: vi.fn(),
}));
vi.mock("@/app/(panel)/tower/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { IssueMetrics } from "@/components/tower/IssueMetrics";
import { TowerClient } from "@/components/tower/TowerClient";
import { TowerTree } from "@/components/tower/TowerTree";
import { TOWER_CLOCK_INTERVAL_MS, useTowerClock } from "@/components/tower/useTowerClock";
import { WaveMetrics } from "@/components/tower/WaveMetrics";

const TREE_BODY = readTree as unknown as { repository: RepositoryTree };
const LIST_BODY = readList as unknown as { repositories: RepositorySummary[] };
const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const REPO = "acme/console";
const ID1 = "22500000-0000-4000-8000-000000000001";

const clone = <T,>(v: T): T => structuredClone(v);
const ago = (seconds: number, from = NOW) => new Date(from - seconds * 1000).toISOString();

function issue(over: Partial<Issue> = {}): Issue {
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

function wave(over: Partial<Wave> = {}): Wave {
  return {
    key: "W",
    name: "Wave W",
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

function prd(over: Partial<Prd> = {}): Prd {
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

const fixtureTree = () => clone(TREE_BODY.repository);
const treeWith = (over: Partial<RepositoryTree>): RepositoryTree => ({
  ...fixtureTree(),
  prds: [],
  no_prd_issues: [],
  ...over,
});
/** One PRD `p` with one wave `W` holding `issues`. */
const waveTree = (issues: Issue[], w: Partial<Wave> = {}) =>
  treeWith({ prds: [prd({ waves: [wave({ issues, ...w })] })] });

/** Every row id of a tree, so the whole tree renders open. */
function allOpen(t: RepositoryTree): Set<string> {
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

/** The tree at a fixed clock (no ticking), as the rows draw it. */
function renderTree(t: RepositoryTree, nowMs = NOW) {
  return render(
    <TowerTree
      tree={t}
      ctx={{ repository: t.full_name, open: allOpen(t), nowMs, onToggle: () => {} }}
    />,
  );
}

/** The page's client controller with `t` served and fully open, as after a reload. */
function renderClient(t: RepositoryTree) {
  const open = [...allOpen(t)];
  const q = serializeTowerUrlState({ open: new Set(open), showHidden: new Set() });
  window.history.replaceState(null, "", `/tower?${q}`);
  const summary = clone(LIST_BODY.repositories.find((r) => r.full_name === REPO)!);
  return render(
    <TowerClient
      repositories={[{ id: ID1, summary }]}
      origin="https://panel.example.com"
      nowMs={NOW}
      urlState={{ open, showHidden: [] }}
      trees={{ [REPO]: { tree: t, showHidden: false } }}
    />,
  );
}

const issueRow = (n: number) => screen.getByTestId(`issue-${n}`);
const waveRow = (key = "W", slug = "p") => screen.getByTestId(`wave-${slug}-${key}`);
/** The value of one metric of a row (`data-metric`), or null when it is absent. */
const metric = (row: HTMLElement, name: string) =>
  row.querySelector<HTMLElement>(`[data-metric="${name}"] dd`);
const metricText = (row: HTMLElement, name: string) => metric(row, name)?.textContent ?? null;
/** The visible gap label of each connector of a row's track (null: no label). */
const gapLabels = (row: HTMLElement) =>
  [...row.querySelectorAll<HTMLElement>('[data-testid="connector"]')].map((c) => {
    const g = c.querySelector<HTMLElement>("[data-gap]");
    if (!g) return null;
    const prefix = g.firstElementChild?.textContent ?? "";
    return (g.textContent ?? "").slice(prefix.length);
  });

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset();
  window.history.replaceState(null, "", "/tower");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// S-231-AC-1 — gap labels on the connectors (FR-23, D-82)
// ---------------------------------------------------------------------------

describe("S-231-AC-1: each connector shows its gap", () => {
  it("TC-231-04 / EC-36: the fixture's gaps, formatted; `null` gaps show nothing", () => {
    renderTree(fixtureTree());
    expect(gapLabels(issueRow(913))).toEqual([
      "2h 0m",
      "1d 22h",
      "1h 0m",
      "< 1m",
      "22h 0m",
      "1d 0h",
      "4d 3h",
    ]);
    expect(gapLabels(issueRow(912))).toEqual(["2h 28m", null, null, null, null, null, null]);
    // With no wave the seventh gap sits on the merged node's connector (D-69).
    expect(gapLabels(issueRow(917))).toEqual([null, null, null, null, null, "2h 0m"]);
    // The label carries its context for assistive technology.
    const first = issueRow(913).querySelector("[data-gap]")!;
    expect(first.textContent).toBe("Plan to Test design: 2h 0m");
  });

  it("EC-43: a negative gap arrives as `null` and shows no label, not `0` or a dash", () => {
    renderTree(waveTree([issue({ step_gaps_seconds: [null, 960, null, 34_500, null, null, 0] })]));
    const row = issueRow(1);
    expect(gapLabels(row)).toEqual([null, "16m", null, "9h 35m", null, null, "< 1m"]);
    for (const c of row.querySelectorAll('[data-testid="connector"]')) {
      expect(c.textContent).not.toMatch(/—|not reported|^0$/);
    }
  });
});

// ---------------------------------------------------------------------------
// S-231-AC-2 — issue metrics (FR-24, BR-5)
// ---------------------------------------------------------------------------

describe("S-231-AC-2: an issue row's times and counts", () => {
  it("TC-231-05: elapsed, waiting, rework, pull requests as links, events, agents as tags", () => {
    renderTree(
      waveTree([
        issue({
          first_observed_at: ago(7_200),
          waiting_seconds: 1_200,
          rework_count: 1,
          pull_requests: [
            { number: 915, url: "https://github.com/llipe/riel/pull/915", state: null, base: null },
            { number: 916, url: "https://github.com/llipe/riel/pull/916", state: null, base: null },
          ],
          event_count: 12,
          workflow_agents: ["developer", "verifier"],
        }),
      ]),
    );
    const row = issueRow(1);
    expect(metricText(row, "elapsed")).toBe("2h 0m");
    expect(metricText(row, "waiting")).toBe("20m");
    expect(metricText(row, "rework")).toBe("1");
    const prs = metric(row, "pull-requests")!;
    expect(within(prs).getByRole("link", { name: "#915" })).toHaveAttribute(
      "href",
      "https://github.com/llipe/riel/pull/915",
    );
    expect(within(prs).getByRole("link", { name: "#916" })).toBeInTheDocument();
    expect(metricText(row, "events")).toBe("12 ev");
    const agents = row.querySelector('[data-metric="workflow-agents"]')!;
    expect(within(agents as HTMLElement).getByText("Workflow agents").tagName).toBe("DT");
    expect([...agents.querySelectorAll("[data-tag]")].map((t) => t.textContent)).toEqual([
      "developer",
      "verifier",
    ]);
    // Labels are visible text, so each value reads with its name.
    for (const label of ["Elapsed", "Waiting on you", "Rework", "Pull requests", "Events"]) {
      expect(within(row).getByText(label).tagName).toBe("DT");
    }
  });

  it("TC-231-06: unreported elapsed is 'not reported'; empty lists are 'none'; 0 events is `0 ev`", () => {
    renderTree(waveTree([issue()]));
    const row = issueRow(1);
    expect(metricText(row, "elapsed")).toBe("not reported");
    expect(metricText(row, "pull-requests")).toBe("none");
    expect(metricText(row, "workflow-agents")).toBe("none");
    expect(metricText(row, "events")).toBe("0 ev");
  });

  it("TC-231-07: 20 pull requests (one with no URL) and 30 long agent names all render", () => {
    const pull_requests = Array.from({ length: 20 }, (_, i) => ({
      number: 100 + i,
      url: i === 7 ? null : `https://github.com/o/r/pull/${100 + i}`,
      state: null,
      base: null,
    }));
    const workflow_agents = Array.from({ length: 30 }, (_, i) =>
      `agent-${String(i).padStart(2, "0")}-`.padEnd(100, "x"),
    );
    renderTree(waveTree([issue({ pull_requests, workflow_agents })]));
    const row = issueRow(1);
    const prs = metric(row, "pull-requests")!;
    for (const pr of pull_requests) expect(prs).toHaveTextContent(`#${pr.number}`);
    expect(within(prs).getAllByRole("link")).toHaveLength(19);
    expect(within(prs).queryByRole("link", { name: "#107" })).toBeNull();
    const tags = row.querySelectorAll('[data-metric="workflow-agents"] [data-tag]');
    expect([...tags].map((t) => t.textContent)).toEqual(workflow_agents);
  });

  it("TC-231-20: no tokens, model or cost value anywhere (AC-14's token half is Wave C, D-80)", () => {
    renderTree(fixtureTree());
    for (const n of [912, 913, 916, 917, 930, 932]) {
      expect(issueRow(n).textContent ?? "").not.toMatch(/token|model|cost|\$/i);
    }
  });

  it("pushed metric text is text: a markup agent name adds no element", () => {
    const evil = "<img src=x onerror=alert(1)>";
    const { container } = renderTree(waveTree([issue({ workflow_agents: [evil] })]));
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(evil)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// S-231-AC-3 — wave rollups (FR-18)
// ---------------------------------------------------------------------------

describe("S-231-AC-3: a wave row's rollups", () => {
  it("TC-231-08: elapsed to now, blocked, oldest open issue, rework and pull-request totals", () => {
    renderTree(
      waveTree([], {
        first_observed_at: ago(5 * 86_400 + 3_600),
        blocked_count: 2,
        oldest_open_issue_since: ago(3 * 86_400),
        rework_total: 4,
        pull_request_total: 5,
      }),
    );
    const row = waveRow();
    expect(metricText(row, "elapsed")).toBe("5d 1h");
    expect(metricText(row, "blocked")).toBe("2");
    expect(metricText(row, "oldest-open")).toBe("3d 0h");
    expect(metricText(row, "rework")).toBe("4");
    expect(metricText(row, "pull-requests")).toBe("5");
  });

  it("TC-231-09: a shipped wave stops at shipped_at; no open issue; 0 blocked; unreported elapsed", () => {
    const t = treeWith({
      prds: [
        prd({
          waves: [
            wave({
              key: "S",
              first_observed_at: "2026-11-01T09:00:00.000Z",
              shipped_at: "2026-11-25T12:00:00.000Z",
            }),
            wave({ key: "N" }),
          ],
        }),
      ],
    });
    renderTree(t);
    const shipped = waveRow("S");
    expect(metricText(shipped, "elapsed")).toBe("24d 3h");
    expect(metric(shipped, "elapsed")).not.toHaveAttribute("data-ticking");
    expect(metricText(shipped, "oldest-open")).toBe("no open issue");
    expect(metricText(shipped, "blocked")).toBe("0");
    expect(metricText(waveRow("N"), "elapsed")).toBe("not reported");
  });

  it("TC-230-20 (S-231 half): an open issue's elapsed shows no 'not reported'; the wave 'no open issue'", () => {
    renderTree(fixtureTree());
    // 912 is open (shipped_at null): its elapsed is a duration that ticks.
    const i912 = issueRow(912);
    expect(metricText(i912, "elapsed")).toBe("6d 2h");
    expect(metric(i912, "elapsed")).toHaveAttribute("data-ticking");
    expect(metric(i912, "elapsed")!.textContent).not.toMatch(/not reported/);
    expect(metricText(waveRow("Wave 0", "ops-console"), "oldest-open")).toBe("no open issue");
    expect(metricText(waveRow("Wave A", "ops-console"), "oldest-open")).toBe("6d 2h");
  });
});

// ---------------------------------------------------------------------------
// S-231-AC-4 — ticking without a refetch (FR-30), one shared clock
// ---------------------------------------------------------------------------

describe("S-231-AC-4: elapsed and waiting advance in the browser", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it("TC-231-10: elapsed on an open issue advances within 30 s, with no fetch", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    renderClient(waveTree([issue({ first_observed_at: ago(7_200 + 45) })]));
    expect(metricText(issueRow(1), "elapsed")).toBe("2h 0m");
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(metricText(issueRow(1), "elapsed")).toBe("2h 1m");
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(metricText(issueRow(1), "elapsed")).toBe("2h 2m");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(TOWER_CLOCK_INTERVAL_MS).toBeLessThanOrEqual(30_000);
  });

  it("TC-231-11 / EC-44: waiting on a blocked issue is the closed total plus the open interval", () => {
    renderClient(waveTree([issue({ waiting_seconds: 120, waiting_since: ago(600) })]));
    expect(metricText(issueRow(1), "waiting")).toBe("12m");
    expect(metric(issueRow(1), "waiting")).toHaveAttribute("data-ticking");
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(metricText(issueRow(1), "waiting")).toBe("13m");
  });

  it("TC-231-12: 200 open issue rows share one interval timer; none is left after unmount", () => {
    const issues = Array.from({ length: 200 }, (_, i) =>
      issue({ number: i + 1, first_observed_at: ago(3_600 + i) }),
    );
    const { unmount } = renderClient(waveTree(issues, { issues_total: 200 }));
    expect(screen.getAllByTestId(/^issue-\d+$/)).toHaveLength(200);
    expect(vi.getTimerCount()).toBe(1);
    act(() => {
      vi.advanceTimersByTime(TOWER_CLOCK_INTERVAL_MS);
    });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("TC-231-13 / EC-46: a hidden tab does not tick; shown again, it is right at once", () => {
    let state: DocumentVisibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
    let renders = 0;
    const one = issue({ first_observed_at: ago(7_200) });
    function Clocked() {
      const now = useTowerClock(NOW);
      renders++;
      return <IssueMetrics issue={one} nowMs={now} />;
    }
    const { container } = render(<Clocked />);
    const elapsed = () => container.querySelector('[data-metric="elapsed"] dd')!.textContent;
    expect(elapsed()).toBe("2h 0m");
    state = "hidden";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const before = renders;
    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    // No render while hidden, so missed ticks are not replayed later.
    expect(renders).toBe(before);
    expect(elapsed()).toBe("2h 0m");
    state = "visible";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(renders).toBe(before + 1);
    expect(elapsed()).toBe("2h 10m");
  });

  it("TC-231-14 / EC-47: the server's clock 90 s behind hydrates cleanly, then shows client time", () => {
    const one = issue({ first_observed_at: ago(7_200) });
    const serverNow = NOW - 90_000;
    function Clocked() {
      const now = useTowerClock(serverNow);
      return <IssueMetrics issue={one} nowMs={now} />;
    }
    const html = renderToString(<Clocked />);
    expect(html).toContain("1h 58m");
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    act(() => {
      root = hydrateRoot(container, <Clocked />);
    });
    expect(errors).not.toHaveBeenCalled();
    expect(container.querySelector('[data-metric="elapsed"] dd')!.textContent).toBe("2h 0m");
    act(() => root!.unmount());
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// S-231-AC-5 — rework (FR-25, AC-13)
// ---------------------------------------------------------------------------

describe("S-231-AC-5: rework", () => {
  it("TC-231-16: rework 2 reads 2", () => {
    renderTree(waveTree([issue({ rework_count: 2 })]));
    expect(metricText(issueRow(1), "rework")).toBe("2");
  });

  it("TC-231-17: rework 0 reads 0, not 'not reported'", () => {
    renderTree(waveTree([issue({ rework_count: 0 })]));
    expect(metricText(issueRow(1), "rework")).toBe("0");
  });
});

// ---------------------------------------------------------------------------
// S-231-AC-6 — waiting: not reported versus zero (FR-26, AC-14)
// ---------------------------------------------------------------------------

describe("S-231-AC-6: waiting on you", () => {
  it("TC-231-18: no block ever reported reads 'not reported'", () => {
    renderTree(waveTree([issue({ waiting_seconds: null, waiting_since: null })]));
    expect(metricText(issueRow(1), "waiting")).toBe("not reported");
  });

  it("TC-231-19: a reported 0 with no open block is `< 1m` (D-82), not 'not reported' or `0m`", () => {
    renderTree(waveTree([issue({ waiting_seconds: 0, waiting_since: null })]));
    expect(metricText(issueRow(1), "waiting")).toBe("< 1m");
    expect(metric(issueRow(1), "waiting")).not.toHaveAttribute("data-ticking");
  });
});

// ---------------------------------------------------------------------------
// S-231-AC-7 — a shipped issue is final and does not tick (FR-24, FR-30, D-87)
// ---------------------------------------------------------------------------

describe("S-231-AC-7: a shipped issue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it("TC-231-21: shows its final elapsed time before and after 10 minutes", () => {
    renderClient(
      waveTree([
        issue({
          first_observed_at: "2026-11-20T10:00:00.000Z",
          shipped_at: "2026-11-23T14:00:00.000Z",
        }),
      ]),
    );
    expect(metricText(issueRow(1), "elapsed")).toBe("3d 4h");
    expect(metric(issueRow(1), "elapsed")).not.toHaveAttribute("data-ticking");
    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(metricText(issueRow(1), "elapsed")).toBe("3d 4h");
  });

  it("TC-231-22: waiting with a block never cleared is frozen at shipped_at (D-87)", () => {
    renderClient(
      waveTree([
        issue({
          first_observed_at: "2026-11-20T10:00:00.000Z",
          shipped_at: "2026-11-23T14:00:00.000Z",
          waiting_seconds: 600,
          waiting_since: "2026-11-23T13:00:00.000Z",
        }),
      ]),
    );
    expect(metricText(issueRow(1), "waiting")).toBe("1h 10m");
    expect(metric(issueRow(1), "waiting")).not.toHaveAttribute("data-ticking");
    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(metricText(issueRow(1), "waiting")).toBe("1h 10m");
  });
});

describe("WaveMetrics and IssueMetrics stand alone", () => {
  it("draw from the props they are given, as a description list", () => {
    const { container } = render(
      <>
        <IssueMetrics issue={issue({ rework_count: 3 })} nowMs={NOW} />
        <WaveMetrics wave={wave({ blocked_count: 1 })} nowMs={NOW} />
      </>,
    );
    expect(container.querySelectorAll("dl")).toHaveLength(2);
    expect(container.textContent).not.toMatch(/NaN|Invalid Date|undefined|\bnull\b/);
  });
});
