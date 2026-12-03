import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import readList from "../fixtures/tower/read-list.json";
import readTree from "../fixtures/tower/read-tree.json";
import { mulberry32, testSeed } from "../helpers/prng";
import type { TowerHideTarget } from "@/lib/domain/tower-hide";
import { formatRelative } from "@/lib/format";
import { ISSUE_STEP_KEYS, WAVE_STAGE_KEYS } from "@/lib/tower/names";
import {
  buildRepositoryTree,
  type Issue,
  type Prd,
  type RepositorySummary,
  type RepositoryTree,
  type TowerIssueRow,
  type TowerPrdRow,
  type TowerReadRows,
  type TowerWaveRow,
  type Wave,
} from "@/lib/tower/read";
import { serializeTowerUrlState, towerRowId } from "@/lib/tower/url-state";
import type { TowerTreeView } from "@/lib/tower/page-data";

/**
 * Layer 2 (jsdom) — S-230 (#498): the `/tower` hierarchy rows on the read
 * contract (`docs/reference/tower-read-contract.md`): the repository block,
 * PRD, wave and issue rows, the "No PRD" and "No wave" groups, the §1 null
 * table (D-83), the pull-request link rule, hide and "show hidden" (D-85), and
 * the client controller's tree fetch and URL state. The Server Actions are
 * mocked at the module boundary; `fetch` is stubbed.
 *
 * Test plan `workstream/test-plan-control-tower-wave-b.md` v1.1 §3.2 (ROW-C):
 * TC-230-01, -02, -03, -04, -05 to -20, -23, -26, -35, -37, -39, -40; §4
 * CT-B-04; §5 SN-21; §7 RT-11, RT-16. Render tests live in tests/component/
 * (verifier A-49).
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

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { RepositoryBlock } from "@/components/tower/RepositoryBlock";
import { TowerClient } from "@/components/tower/TowerClient";
import { TowerTree } from "@/components/tower/TowerTree";

// jsdom's `import.meta.url` is not a file URL, so the fixtures are imported as JSON.
const TREE_BODY = readTree as unknown as { repository: RepositoryTree };
const LIST_BODY = readList as unknown as { repositories: RepositorySummary[] };
const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const ID1 = "22500000-0000-4000-8000-000000000001";
const ID2 = "22500000-0000-4000-8000-000000000002";

const clone = <T,>(v: T): T => structuredClone(v);
const tree = () => clone(TREE_BODY.repository);
const summaryOf = (name: string) =>
  clone(LIST_BODY.repositories.find((r) => r.full_name === name)!);
const prdOf = (t: RepositoryTree, slug: string) => t.prds.find((p) => p.slug === slug)!;
const waveOf = (t: RepositoryTree, slug: string, key: string) =>
  prdOf(t, slug).waves.find((w) => w.key === key)!;

/** Every row id of a tree, so the whole tree renders open. */
function allOpen(t: RepositoryTree): Set<string> {
  const repository = t.full_name;
  const ids = [towerRowId({ kind: "repository", repository })];
  ids.push(towerRowId({ kind: "no_prd", repository }));
  for (const p of t.prds) {
    ids.push(towerRowId({ kind: "prd", repository, prd: p.slug }));
    ids.push(towerRowId({ kind: "no_wave", repository, prd: p.slug }));
    for (const w of p.waves)
      ids.push(towerRowId({ kind: "wave", repository, prd: p.slug, wave: w.key }));
  }
  return new Set(ids);
}

/** The tree with controlled, toggleable open state. */
function Tree({
  t,
  open,
  onHide,
}: {
  t: RepositoryTree;
  open?: Iterable<string>;
  onHide?: (target: TowerHideTarget, hidden: boolean) => void;
}) {
  const [ids, setIds] = useState(() => new Set(open ?? allOpen(t)));
  return (
    <TowerTree
      tree={t}
      ctx={{
        repository: t.full_name,
        open: ids,
        nowMs: NOW,
        onHide,
        onToggle: (id, o) =>
          setIds((prev) => {
            const next = new Set(prev);
            if (o) next.add(id);
            else next.delete(id);
            return next;
          }),
      }}
    />
  );
}

const issueRow = (n: number) => screen.getByTestId(`issue-${n}`);
const trackOf = (el: HTMLElement) => within(el).getByRole("list");
const nodeOf = (el: HTMLElement, label: RegExp) => within(el).getByRole("group", { name: label });
const detailOf = (el: HTMLElement, key: string) =>
  el.querySelector(`[data-detail="${key}"]`) as HTMLElement | null;

const noop = () => {};
const blockProps = {
  origin: "https://panel.example.com",
  nowMs: NOW,
  onRotate: noop,
  onRevoke: noop,
  onRemove: noop,
  onSaveThreshold: async () => ({ ok: true as const }),
};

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

function treeWith(over: Partial<RepositoryTree>): RepositoryTree {
  return { ...tree(), prds: [], no_prd_issues: [], ...over };
}

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset();
  refresh.mockReset();
  window.history.replaceState(null, "", "/tower");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// The repository block (S-230-AC-1)
// ---------------------------------------------------------------------------

describe("RepositoryBlock (S-230-AC-1)", () => {
  it("TC-230-01: heading, PRD and issue counts, last reported, and a collapsed disclosure", () => {
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: summaryOf("acme/console") }}
      />,
    );
    const block = screen.getByRole("article", { name: "acme/console" });
    expect(within(block).getByRole("heading", { name: "acme/console" })).toBeInTheDocument();
    expect(within(block).getByTestId("prd-count")).toHaveTextContent("2 PRDs");
    expect(within(block).getByTestId("issue-count")).toHaveTextContent("8 issues");
    const last = within(block).getByTestId("last-reported");
    expect(last).toHaveAttribute("title", "2026-11-29T06:00:00.000Z");
    expect(last).toHaveTextContent(formatRelative("2026-11-29T06:00:00.000Z", NOW));
    const toggle = within(block).getByRole("button", { name: "acme/console" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const body = document.getElementById(toggle.getAttribute("aria-controls")!);
    expect(body).not.toBeNull();
    expect(block).toContainElement(body);
  });

  it("TC-230-02: a repository that never pushed shows reported zeros and the next CLI step", () => {
    const { container } = render(
      <RepositoryBlock {...blockProps} repository={{ id: ID2, summary: summaryOf("acme/idle") }} />,
    );
    const block = screen.getByRole("article", { name: "acme/idle" });
    expect(within(block).getByTestId("prd-count")).toHaveTextContent("0 PRDs");
    expect(within(block).getByTestId("issue-count")).toHaveTextContent("0 issues");
    expect(within(block).queryByTestId("last-reported")).toBeNull();
    expect(container.textContent).not.toMatch(/Invalid Date|1970|NaN/);
    expect(block).toHaveTextContent(/no accepted push yet/i);
    expect(block).toHaveTextContent("dev-tasks tower sync");
    // Nothing to expand before the first accepted push.
    expect(within(block).queryByRole("button", { name: "acme/idle" })).toBeNull();
  });

  it("singular counts read 1 PRD and 1 issue", () => {
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{
          id: ID1,
          summary: { ...summaryOf("acme/console"), prd_count: 1, issue_count: 1 },
        }}
      />,
    );
    expect(screen.getByTestId("prd-count")).toHaveTextContent(/^1 PRD$/);
    expect(screen.getByTestId("issue-count")).toHaveTextContent(/^1 issue$/);
  });

  it("TC-230-03: the Wave A settings stay in each block, named with the repository", () => {
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: summaryOf("acme/console") }}
      />,
    );
    const block = screen.getByRole("article", { name: "acme/console" });
    expect(within(block).getByLabelText(/stale after/i)).toBeInTheDocument();
    expect(
      within(block).getByRole("button", { name: "Rotate token for acme/console" }),
    ).toBeInTheDocument();
    expect(
      within(block).getByRole("button", { name: "Revoke token for acme/console" }),
    ).toBeInTheDocument();
    expect(within(block).getByRole("button", { name: "Remove acme/console" })).toBeInTheDocument();
  });

  it("an open block shows its tree, the counts of the tree, and the show-hidden toggle", () => {
    const t = tree();
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: summaryOf("acme/console") }}
        open={new Set([towerRowId({ kind: "repository", repository: "acme/console" })])}
        tree={{ status: "ready", view: { tree: { ...t, issue_count: 9 }, showHidden: false } }}
      />,
    );
    const block = screen.getByRole("article", { name: "acme/console" });
    expect(within(block).getByRole("button", { name: "acme/console" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(block).getByTestId("issue-count")).toHaveTextContent("9 issues");
    expect(within(block).getByRole("button", { name: /show hidden/i })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(within(block).getByText("Ops console")).toBeInTheDocument();
  });

  it("an open block that is loading says so; a failed one offers a retry", () => {
    const onRetry = vi.fn();
    const open = new Set([towerRowId({ kind: "repository", repository: "acme/console" })]);
    const { rerender } = render(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: summaryOf("acme/console") }}
        open={open}
        tree={{ status: "loading" }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/loading/i);
    rerender(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: summaryOf("acme/console") }}
        open={open}
        tree={{ status: "error", message: "Could not load the hierarchy." }}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the hierarchy.");
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("an open block with nothing reported says so", () => {
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: summaryOf("acme/console") }}
        open={new Set([towerRowId({ kind: "repository", repository: "acme/console" })])}
        tree={{ status: "ready", view: { tree: treeWith({}), showHidden: false } }}
      />,
    );
    expect(screen.getByText(/no PRD or issue is reported yet/i)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// PRD rows (S-230-AC-2)
// ---------------------------------------------------------------------------

describe("PrdRow (S-230-AC-2)", () => {
  it("TC-230-05: title, status, waves and issues shipped, progress bar, last activity", () => {
    render(<Tree t={tree()} open={[]} />);
    const row = screen.getByTestId("prd-ops-console");
    expect(within(row).getByRole("button", { name: /^Ops console$/ })).toBeInTheDocument();
    expect(within(row).getByTestId("prd-status")).toHaveTextContent("In progress");
    expect(row).toHaveTextContent("1 of 3 waves shipped");
    expect(row).toHaveTextContent("4 of 5 issues shipped");
    const bar = within(row).getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuenow", "4");
    expect(bar).toHaveAttribute("aria-valuemax", "5");
    expect(bar).toHaveAttribute("aria-valuetext", "4 of 5 issues shipped");
    const last = within(row).getByTestId("prd-last-activity");
    expect(last).toHaveTextContent(formatRelative("2026-11-29T06:00:00.000Z", NOW));
    expect(last.querySelector("[title]")).toHaveAttribute("title", "2026-11-29T06:00:00.000Z");
  });

  it("TC-230-06: a null title, status and last activity read 'not reported'", () => {
    render(<Tree t={tree()} open={[]} />);
    const row = screen.getByTestId("prd-docs-refresh");
    expect(within(row).getByRole("button", { name: /^docs-refresh/ })).toHaveTextContent(
      "title not reported",
    );
    expect(within(row).getByTestId("prd-status")).toHaveTextContent(/^not reported$/);
    expect(within(row).getByTestId("prd-status")).not.toHaveTextContent(/not started/i);
    expect(within(row).getByTestId("prd-last-activity")).toHaveTextContent("not reported");
  });

  it("TC-230-07: a PRD with no wave and no issue: 0 of 0, an empty bar, no NaN", () => {
    const { container } = render(<Tree t={tree()} open={[]} />);
    const row = screen.getByTestId("prd-docs-refresh");
    expect(row).toHaveTextContent("0 of 0 waves shipped");
    expect(row).toHaveTextContent("0 of 0 issues shipped");
    const bar = within(row).getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "0");
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
  });

  it.each([
    ["not_started", "Not started"],
    ["done", "Done"],
  ] as const)("status %s reads %s", (status, label) => {
    render(<Tree t={treeWith({ prds: [prd({ slug: "x", status })] })} open={[]} />);
    expect(screen.getByTestId("prd-status")).toHaveTextContent(label);
  });
});

// ---------------------------------------------------------------------------
// Wave rows (S-230-AC-3)
// ---------------------------------------------------------------------------

describe("WaveRow (S-230-AC-3)", () => {
  const prdOpen = [towerRowId({ kind: "prd", repository: "acme/console", prd: "ops-console" })];

  it("TC-230-08: eight stages, Build shows n of m issues shipped, and it expands to its issues", () => {
    render(<Tree t={tree()} open={prdOpen} />);
    const row = screen.getByTestId("wave-ops-console-Wave A");
    const track = within(row).getByRole("list", { name: "Wave A stages" });
    expect(within(track).getAllByRole("group")).toHaveLength(8);
    expect(
      within(track)
        .getAllByRole("group")
        .map((n) => n.getAttribute("aria-label")!.split(",")[0]),
    ).toEqual(["Refine", "Spec", "Stories", "Publish", "Plan", "Build", "Audit", "Ship"]);
    expect(nodeOf(row, /^Build,/)).toHaveTextContent("2 of 3 issues shipped"); // 914 is counted, not listed (D-44)
    expect(screen.queryByTestId("issue-912")).toBeNull();
    const toggle = within(row).getByRole("button", { name: /^Wave A — Read-only$/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(issueRow(912)).toBeInTheDocument();
    expect(issueRow(913)).toBeInTheDocument();
  });

  it("TC-230-09: Ship passed and Audit not reported; no stage is invented", () => {
    render(<Tree t={tree()} open={prdOpen} />);
    const row = screen.getByTestId("wave-ops-console-Wave 0");
    expect(nodeOf(row, /^Ship,/).getAttribute("aria-label")).toMatch(
      /^Ship, passed, observed 2026-11-25 12:00:00 UTC$/,
    );
    expect(nodeOf(row, /^Audit,/).getAttribute("aria-label")).toBe("Audit, not reported");
    for (const s of ["Spec", "Stories", "Publish", "Plan", "Build"]) {
      expect(nodeOf(row, new RegExp(`^${s},`)).getAttribute("aria-label")).toBe(
        `${s}, not reported`,
      );
    }
  });

  it("TC-230-10: a wave with no issue reads 0 of 0 and says so when expanded", () => {
    render(<Tree t={tree()} />);
    const row = screen.getByTestId("wave-ops-console-Wave B");
    expect(nodeOf(row, /^Build,/)).toHaveTextContent("0 of 0 issues shipped");
    expect(row).toHaveTextContent(/no issue is reported in this wave/i);
  });

  it("TC-230-11: a null name shows the key and 'title not reported'; a null scope shows nothing", () => {
    const t = tree();
    const w = waveOf(t, "ops-console", "Wave B");
    w.name = null;
    w.scope = null;
    render(<Tree t={t} open={prdOpen} />);
    const row = screen.getByTestId("wave-ops-console-Wave B");
    expect(within(row).getByRole("button", { name: /^Wave B/ })).toHaveTextContent(
      "title not reported",
    );
    expect(within(row).queryByTestId("wave-scope")).toBeNull();
    // A reported scope is shown as text.
    expect(
      within(screen.getByTestId("wave-ops-console-Wave A")).getByTestId("wave-scope"),
    ).toHaveTextContent("Read-only views of runs and schedules.");
  });
});

// ---------------------------------------------------------------------------
// Issue rows (S-230-AC-4)
// ---------------------------------------------------------------------------

describe("IssueRow (S-230-AC-4)", () => {
  it("TC-230-12: number, title, eight steps, Build 3/7, drift count, coverage value and reason", () => {
    render(<Tree t={tree()} />);
    const row = issueRow(912);
    expect(row).toHaveTextContent("#912");
    expect(row).toHaveTextContent("Run list with filters");
    const track = within(row).getByRole("list", { name: "Issue #912 steps" });
    expect(within(track).getAllByRole("group")).toHaveLength(8);
    expect(detailOf(row, "build")).toHaveTextContent(/^3\/7$/);
    expect(detailOf(row, "fidelity_audit")).toHaveTextContent("2 drift findings");
    expect(detailOf(row, "coverage_gate")).toHaveTextContent("SKIPPED");
    expect(detailOf(row, "coverage_gate")).toHaveTextContent("docs-only change");
  });

  it("TC-230-13: an issue with a PRD and no wave, and one with no PRD, show seven steps", () => {
    render(<Tree t={tree()} />);
    for (const n of [917, 930]) {
      const nodes = within(trackOf(issueRow(n))).getAllByRole("group");
      expect(nodes).toHaveLength(7);
      expect(nodes[6]!.getAttribute("aria-label")).toMatch(/^Merged and Shipped,/);
    }
  });

  it("TC-230-14: null sub-tasks, drift and coverage read 'not reported'; reported zeros read 0", () => {
    const t = treeWith({
      no_prd_issues: [
        issue({ number: 1, in_wave: false }),
        issue({ number: 2, in_wave: false, subtasks: { done: 0, total: 0 }, drift_findings: 0 }),
      ],
    });
    render(<Tree t={t} />);
    const a = issueRow(1);
    expect(detailOf(a, "build")).toHaveTextContent("not reported");
    expect(detailOf(a, "fidelity_audit")).toHaveTextContent("not reported");
    expect(detailOf(a, "coverage_gate")).toHaveTextContent("not reported");
    const b = issueRow(2);
    expect(detailOf(b, "build")).toHaveTextContent(/^0\/0$/);
    expect(detailOf(b, "fidelity_audit")).toHaveTextContent("0 drift findings");
    expect(detailOf(b, "build")).not.toHaveTextContent("not reported");
  });

  it("TC-230-15: a SKIPPED or FAIL gate with no reason reads 'reason not reported'; a gate reason shows for a reason-less skipped cell", () => {
    const skippedCell = {
      result: "skipped" as const,
      observed_at: "2026-11-29T10:00:00.000Z",
      reason: null,
      evidence: null,
    };
    const t = treeWith({
      no_prd_issues: [
        issue({ number: 1, coverage_gate: { value: "SKIPPED", reason: null } }),
        issue({ number: 2, coverage_gate: { value: "SKIPPED", reason: "" } }),
        issue({
          number: 3,
          coverage_gate: { value: "SKIPPED", reason: "gate reason" },
          steps: { ...issue().steps, coverage_gate: skippedCell },
        }),
        issue({ number: 4, coverage_gate: { value: "FAIL", reason: null } }),
        issue({ number: 5, coverage_gate: { value: "PASS", reason: null } }),
      ],
    });
    render(<Tree t={t} />);
    for (const n of [1, 2]) {
      expect(detailOf(issueRow(n), "coverage_gate")).toHaveTextContent("SKIPPED");
      expect(detailOf(issueRow(n), "coverage_gate")).toHaveTextContent("reason not reported");
    }
    expect(detailOf(issueRow(3), "coverage_gate")).toHaveTextContent("gate reason");
    expect(detailOf(issueRow(4), "coverage_gate")).toHaveTextContent("FAIL");
    expect(detailOf(issueRow(4), "coverage_gate")).toHaveTextContent("reason not reported");
    expect(detailOf(issueRow(5), "coverage_gate")).toHaveTextContent(/^PASS$/);
  });

  it("TC-230-16: a null title shows the number and 'title not reported'", () => {
    const t = treeWith({ no_prd_issues: [issue({ number: 917, title: null, in_wave: false })] });
    render(<Tree t={t} />);
    const name = within(issueRow(917)).getByTestId("issue-name");
    expect(name).toHaveTextContent("#917");
    expect(name).toHaveTextContent("title not reported");
  });

  it("TC-230-26: a GitHub pull request is a link; any other URL is the number as text", () => {
    const t = treeWith({
      no_prd_issues: [
        issue({
          number: 1,
          pull_requests: [
            {
              number: 915,
              url: "https://github.com/llipe/riel/pull/915",
              state: "open",
              base: "main",
            },
            { number: 916, url: "javascript:alert(1)", state: null, base: null },
            { number: 917, url: null, state: null, base: null },
          ],
        }),
      ],
    });
    render(<Tree t={t} />);
    const row = issueRow(1);
    const link = within(row).getByRole("link", { name: /#915/ });
    expect(link).toHaveAttribute("href", "https://github.com/llipe/riel/pull/915");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(row).getAllByRole("link")).toHaveLength(1);
    expect(row).toHaveTextContent("#916");
    expect(row).toHaveTextContent("#917");
    expect(row.innerHTML).not.toContain("javascript:");
  });

  it("TC-230-37: no tokens, model, cost or pull-request report time is shown", () => {
    render(<Tree t={tree()} />);
    for (const n of [912, 913, 916, 917, 930, 932]) {
      const text = issueRow(n).textContent ?? "";
      expect(text).not.toMatch(/token|model|cost|\$/i);
    }
  });

  it("TC-230-40: a wave with 200 issues lists 200 rows in number order", () => {
    const issues = Array.from({ length: 200 }, (_, i) =>
      issue({ number: i + 1, title: `Issue ${i + 1}` }),
    );
    const t = treeWith({
      prds: [prd({ slug: "big", waves: [wave({ key: "W", issues, issues_total: 200 })] })],
    });
    render(<Tree t={t} />);
    const rows = screen.getAllByTestId(/^issue-\d+$/);
    expect(rows).toHaveLength(200);
    expect(rows.map((r) => Number(r.dataset.testid!.slice(6)))).toEqual(
      Array.from({ length: 200 }, (_, i) => i + 1),
    );
  });
});

// ---------------------------------------------------------------------------
// Groups (S-230-AC-5, D-39)
// ---------------------------------------------------------------------------

describe("No PRD and No wave groups (S-230-AC-5)", () => {
  const follows = (a: HTMLElement, b: HTMLElement) =>
    Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it("TC-230-17: 'No PRD' comes after every PRD; 'No wave' after the PRD's waves", () => {
    render(<Tree t={tree()} />);
    const noPrd = screen.getByTestId("group-no-prd");
    for (const slug of ["docs-refresh", "ops-console"]) {
      expect(follows(screen.getByTestId(`prd-${slug}`), noPrd)).toBe(true);
    }
    expect(within(noPrd).getByRole("button", { name: /^No PRD/ })).toBeInTheDocument();
    const ops = screen.getByTestId("prd-ops-console");
    const noWave = within(ops).getByTestId("group-no-wave");
    for (const key of ["Wave 0", "Wave A", "Wave B"]) {
      expect(follows(screen.getByTestId(`wave-ops-console-${key}`), noWave)).toBe(true);
    }
    expect(within(noWave).getByTestId("issue-917")).toBeInTheDocument();
    expect(within(noPrd).getByTestId("issue-930")).toBeInTheDocument();
    expect(within(noPrd).getByTestId("issue-932")).toBeInTheDocument();
  });

  it("TC-230-18: groups appear only when they have issues", () => {
    const { unmount } = render(
      <Tree t={treeWith({ no_prd_issues: [issue({ number: 5, in_wave: false })] })} />,
    );
    expect(screen.getByTestId("group-no-prd")).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^prd-/)).toHaveLength(0);
    unmount();

    const { unmount: u2 } = render(<Tree t={treeWith({ prds: [prd()] })} />);
    expect(screen.queryByTestId("group-no-prd")).toBeNull();
    u2();

    render(<Tree t={treeWith({ prds: [prd({ waves: [wave()] })] })} />);
    expect(screen.queryByTestId("group-no-wave")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Null semantics (S-230-AC-6, D-83, §1 table)
// ---------------------------------------------------------------------------

describe("Null semantics (S-230-AC-6, D-83)", () => {
  it("TC-230-19: the full fixture tree has no NaN, Invalid Date, undefined or null text", () => {
    const { container } = render(<Tree t={tree()} />);
    expect(container.textContent).not.toMatch(/NaN|Invalid Date|undefined|\bnull\b/);
    // Every missing track cell is a "not reported" node, never pending or passed.
    for (const n of container.querySelectorAll('[data-result="not_reported"]')) {
      expect(n.getAttribute("aria-label")).toMatch(/, not reported$/);
    }
  });

  it("TC-230-20: 'absent' nulls are not rendered as 'not reported'", () => {
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: { ...summaryOf("acme/console"), rejected_since: null } }}
        open={new Set([towerRowId({ kind: "repository", repository: "acme/console" })])}
        tree={{ status: "ready", view: { tree: tree(), showHidden: false } }}
      />,
    );
    // An open issue's null shipped_at is "not shipped", not "not reported".
    expect(screen.queryByText(/shipped not reported/i)).toBeNull();
    // No rejection: no rejected-since field at all.
    expect(screen.queryByTestId("rejected-since")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Pushed text (S-230-AC-8)
// ---------------------------------------------------------------------------

const EVIL = [
  "<img src=x onerror=alert(1)>",
  "<script>window.__xss=1</script>",
  "</div><a href=//evil>x</a>",
];

/** A tree whose every pushed text field holds `s`. */
function taintedTree(s: string): RepositoryTree {
  const cell = (result: "skipped" | "passed") => ({
    result,
    observed_at: "2026-11-29T10:00:00.000Z",
    reason: result === "skipped" ? s : null,
    evidence: { kind: "file" as const, ref: s },
  });
  const i = issue({
    number: 7,
    title: s,
    steps: { ...issue().steps, plan: cell("skipped"), build: cell("passed") },
    coverage_gate: { value: "SKIPPED", reason: s },
    workflow_agents: [s],
    pull_requests: [{ number: 8, url: null, state: s, base: s }],
  });
  return treeWith({
    prds: [
      prd({
        slug: "p",
        title: s,
        waves: [
          wave({
            key: "k",
            name: s,
            scope: s,
            stages: { ...wave().stages, refine: cell("skipped") },
            issues: [i],
          }),
        ],
      }),
    ],
    no_prd_issues: [{ ...i, number: 9, in_wave: false }],
  });
}

describe("Pushed text renders as text (S-230-AC-8)", () => {
  it.each(EVIL)("SN-21: %s appears verbatim and adds no element", (s) => {
    const baseline = render(<Tree t={taintedTree("plain")} />);
    const count = baseline.container.querySelectorAll("*").length;
    const links = baseline.container.querySelectorAll("a").length;
    baseline.unmount();
    const { container } = render(<Tree t={taintedTree(s)} />);
    expect(container.querySelectorAll("img, script")).toHaveLength(0);
    expect(container.querySelectorAll("a")).toHaveLength(links);
    expect(container.querySelectorAll("*").length).toBe(count);
    expect(container.textContent).toContain(s);
  });

  it("RT-16: 500 hostile strings in every pushed text field (seed 230016)", () => {
    const seed = testSeed(230016);
    const rand = mulberry32(seed);
    const int = (n: number) => Math.floor(rand() * n);
    const parts = [
      "<b>",
      "</div>",
      "'",
      '"',
      "&amp;",
      "\u202E",
      "\u200B",
      "<img src=x>",
      "a",
      "é",
      "波",
      " ",
    ];
    const small = (s: string): RepositoryTree => {
      const t = taintedTree(s);
      return { ...t, prds: [{ ...t.prds[0]!, waves: [t.prds[0]!.waves[0]!] }], no_prd_issues: [] };
    };
    const baseline = render(<Tree t={small("plain")} />);
    const count = baseline.container.querySelectorAll("*").length;
    baseline.unmount();
    for (let k = 0; k < 500; k++) {
      let s = "";
      const len = 1 + int(300);
      while (s.length < len) s += parts[int(parts.length)];
      s = s.slice(0, 300).trim() || "x";
      const { container, unmount } = render(<Tree t={small(s)} />);
      const msg = `RT-16 seed=${seed} iteration=${k}`;
      expect(container.querySelectorAll("*").length, msg).toBe(count);
      expect(container.textContent, msg).toContain(s);
      unmount();
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Unknown fields (CT-B-04)
// ---------------------------------------------------------------------------

describe("CT-B-04: unknown fields are ignored", () => {
  it("the same output with an unknown field at every level", () => {
    const plain = render(<Tree t={tree()} />);
    const text = plain.container.textContent;
    const count = plain.container.querySelectorAll("*").length;
    plain.unmount();
    const t = tree() as unknown as Record<string, unknown>;
    const add = (o: unknown) => {
      if (Array.isArray(o)) o.forEach(add);
      else if (o && typeof o === "object") {
        for (const v of Object.values(o)) add(v);
        (o as Record<string, unknown>).future_field = "<b>new</b>";
      }
    };
    add(t);
    const { container } = render(<Tree t={t as unknown as RepositoryTree} />);
    expect(container.textContent).toBe(text);
    expect(container.querySelectorAll("*").length).toBe(count);
  });
});

// ---------------------------------------------------------------------------
// Hide and show hidden (S-230-AC-10, D-85)
// ---------------------------------------------------------------------------

describe("Hide and show hidden (S-230-AC-10, D-85)", () => {
  it("TC-230-35: every PRD, wave and issue row has a Hide button named with the item", () => {
    const onHide = vi.fn();
    render(<Tree t={tree()} onHide={onHide} />);
    expect(screen.getByRole("button", { name: "Hide PRD ops-console" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide PRD docs-refresh" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Hide wave Wave A of PRD ops-console" }),
    ).toBeInTheDocument();
    for (const n of [912, 913, 916, 917, 930, 932]) {
      expect(screen.getByRole("button", { name: `Hide issue #${n}` })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Hide issue #912" }));
    expect(onHide).toHaveBeenCalledTimes(1);
    expect(onHide).toHaveBeenCalledWith({ kind: "issue", number: 912 }, true);
    fireEvent.click(screen.getByRole("button", { name: "Hide wave Wave A of PRD ops-console" }));
    expect(onHide).toHaveBeenLastCalledWith(
      { kind: "wave", prd_slug: "ops-console", key: "Wave A" },
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide PRD docs-refresh" }));
    expect(onHide).toHaveBeenLastCalledWith({ kind: "prd", slug: "docs-refresh" }, true);
    // No confirmation dialog (D-85).
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("TC-230-35: hidden items carry a 'hidden' label and an Unhide button; a child hidden through its parent has none", () => {
    const onHide = vi.fn();
    const t = tree();
    const ops = prdOf(t, "ops-console");
    ops.hidden = true;
    for (const w of ops.waves) {
      w.hidden = true;
      for (const i of w.issues) i.hidden = true;
    }
    for (const i of ops.no_wave_issues) i.hidden = true;
    t.no_prd_issues[0]!.hidden = true;
    render(<Tree t={t} onHide={onHide} />);
    const opsRow = screen.getByTestId("prd-ops-console");
    expect(within(opsRow).getAllByText(/^hidden$/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Unhide PRD ops-console" }));
    expect(onHide).toHaveBeenCalledWith({ kind: "prd", slug: "ops-console" }, false);
    // Children hidden with the PRD: labelled, but no Unhide (their own flag is unknown).
    expect(screen.queryByRole("button", { name: /Unhide wave Wave A/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unhide issue #912" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hide issue #912" })).toBeNull();
    // A no-PRD issue hidden on its own can be unhidden.
    fireEvent.click(screen.getByRole("button", { name: "Unhide issue #930" }));
    expect(onHide).toHaveBeenLastCalledWith({ kind: "issue", number: 930 }, false);
  });

  it("without a hide handler there is no hide control", () => {
    render(<Tree t={tree()} />);
    expect(screen.queryByRole("button", { name: /^(Un)?hide / })).toBeNull();
  });

  it("the show-hidden toggle reports its state", () => {
    const onShowHidden = vi.fn();
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: summaryOf("acme/console") }}
        open={new Set([towerRowId({ kind: "repository", repository: "acme/console" })])}
        tree={{ status: "ready", view: { tree: tree(), showHidden: true } }}
        showHidden
        onShowHidden={onShowHidden}
      />,
    );
    const toggle = screen.getByRole("button", { name: /show hidden/i });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle);
    expect(onShowHidden).toHaveBeenCalledWith(false);
  });
});

// ---------------------------------------------------------------------------
// Only read and hide controls (BR-2, BR-5)
// ---------------------------------------------------------------------------

describe("TC-230-39: the tree only reads, hides and expands", () => {
  it("lists every control; none edits a result, status or count", () => {
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: summaryOf("acme/console") }}
        open={allOpen(tree())}
        tree={{ status: "ready", view: { tree: tree(), showHidden: false } }}
        onHide={noop}
        onShowHidden={noop}
      />,
    );
    const allowed =
      /^(acme\/console|Ops console|docs-refresh title not reported|Wave .*|No PRD.*|No wave.*|(Hide|Unhide) (PRD|wave|issue) .+|Show hidden|Save threshold|Use default|(Rotate|Revoke) token for acme\/console|Remove acme\/console)$/;
    for (const b of screen.getAllByRole("button")) {
      expect(
        b.textContent === ""
          ? b.getAttribute("aria-label")
          : (b.getAttribute("aria-label") ?? b.textContent),
      ).toMatch(allowed);
    }
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    // The only text inputs are the threshold field.
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getAllByText("Workflow agents").length).toBeGreaterThan(0);
    expect(screen.queryByText(/^agents$/i)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The controller: tree fetch, URL state, hide (TC-230-04, -23, -35)
// ---------------------------------------------------------------------------

function okTree(t: RepositoryTree = tree()) {
  return new Response(
    JSON.stringify({ read_contract_version: 1, generated_at: "x", repository: t }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );
}

const repos = () => [
  { id: ID1, summary: summaryOf("acme/console") },
  { id: ID2, summary: summaryOf("acme/idle") },
];

/**
 * Render the controller as the page does: the URL and the server's parsed
 * state agree, and the server passes the trees it read.
 */
function renderClient(
  open: Iterable<string> = [],
  showHidden: string[] = [],
  trees: Record<string, TowerTreeView> = {},
) {
  const o = [...open];
  const q = serializeTowerUrlState({ open: new Set(o), showHidden: new Set(showHidden) });
  window.history.replaceState(null, "", q ? `/tower?${q}` : "/tower");
  return render(
    <TowerClient
      repositories={repos()}
      origin="https://panel.example.com"
      nowMs={NOW}
      urlState={{ open: o, showHidden }}
      trees={trees}
    />,
  );
}
const served = () => ({ "acme/console": { tree: tree(), showHidden: false } });

describe("TowerClient — tree fetch and URL state", () => {
  it("TC-230-04: a collapsed block fetches its tree once, on first expansion", async () => {
    const fetchSpy = vi.fn(async () => okTree());
    vi.stubGlobal("fetch", fetchSpy);
    render(<TowerClient repositories={repos()} origin="https://panel.example.com" nowMs={NOW} />);
    expect(fetchSpy).not.toHaveBeenCalled();
    const toggle = screen.getByRole("button", { name: "acme/console" });
    fireEvent.click(toggle);
    await screen.findByText("Ops console");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String((fetchSpy.mock.calls[0] as unknown[])[0])).toBe(
      "/api/tower/repositories/acme/console?scope=recent&show_hidden=false",
    );
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(screen.getByText("Ops console")).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(window.location.search).getAll("open")).toEqual([
      towerRowId({ kind: "repository", repository: "acme/console" }),
    ]);
  });

  it("TC-230-04: a failing first request shows the block error with a retry", async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 500 }))
      .mockResolvedValueOnce(okTree());
    vi.stubGlobal("fetch", fetchSpy);
    render(<TowerClient repositories={repos()} origin="https://panel.example.com" nowMs={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: "acme/console" }));
    const block = screen.getByRole("article", { name: "acme/console" });
    expect(await within(block).findByRole("alert")).toHaveTextContent(/could not load/i);
    fireEvent.click(within(block).getByRole("button", { name: /retry/i }));
    await within(block).findByText("Ops console");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("a body that is not read contract version 1 is a failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ read_contract_version: 2, repository: tree() })),
      ),
    );
    render(<TowerClient repositories={repos()} origin="https://panel.example.com" nowMs={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: "acme/console" }));
    const block = screen.getByRole("article", { name: "acme/console" });
    expect(await within(block).findByRole("alert")).toHaveTextContent(/could not load/i);
  });

  it("SC-13 (component half): a tree the server rendered is not fetched again", () => {
    const fetchSpy = vi.fn(async () => okTree());
    vi.stubGlobal("fetch", fetchSpy);
    renderClient([towerRowId({ kind: "repository", repository: "acme/console" })], [], served());
    expect(screen.getByText("Ops console")).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("TC-230-23: a URL naming a hidden, out-of-scope or unknown row is ignored; the rest applies", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okTree()),
    );
    const open = [
      towerRowId({ kind: "repository", repository: "acme/console" }),
      towerRowId({ kind: "prd", repository: "acme/console", prd: "ops-console" }),
      towerRowId({ kind: "wave", repository: "acme/console", prd: "ops-console", wave: "Ghost" }),
      towerRowId({ kind: "prd", repository: "acme/console", prd: "billing" }),
      towerRowId({ kind: "repository", repository: "ghost/none" }),
    ];
    renderClient(open, [], served());
    expect(screen.getByRole("button", { name: /^Ops console$/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByTestId("wave-ops-console-Wave A")).toBeInTheDocument();
    expect(screen.queryByText("Ghost")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("expanding a PRD and a wave writes them to the URL, in a stable order", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okTree()),
    );
    const repoId = towerRowId({ kind: "repository", repository: "acme/console" });
    renderClient([repoId], [], served());
    fireEvent.click(screen.getByRole("button", { name: /^Ops console$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Wave A — Read-only$/ }));
    const open = new URLSearchParams(window.location.search).getAll("open");
    expect(open).toEqual(
      [
        repoId,
        towerRowId({ kind: "prd", repository: "acme/console", prd: "ops-console" }),
        towerRowId({
          kind: "wave",
          repository: "acme/console",
          prd: "ops-console",
          wave: "Wave A",
        }),
      ].sort(),
    );
  });

  it("show hidden refetches with show_hidden=true and keeps it in the URL", async () => {
    const fetchSpy = vi.fn(async () => okTree());
    vi.stubGlobal("fetch", fetchSpy);
    renderClient([towerRowId({ kind: "repository", repository: "acme/console" })], [], served());
    fireEvent.click(screen.getByRole("button", { name: /show hidden/i }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(String((fetchSpy.mock.calls[0] as unknown[])[0])).toBe(
      "/api/tower/repositories/acme/console?scope=recent&show_hidden=true",
    );
    expect(new URLSearchParams(window.location.search).getAll("show_hidden")).toEqual([
      "acme/console",
    ]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /show hidden/i })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  it("TC-230-35: Hide calls the action once, with no confirmation, then refetches the tree", async () => {
    const fetchSpy = vi.fn(async () => {
      const t = tree();
      const w = waveOf(t, "ops-console", "Wave A");
      w.issues = w.issues.filter((i) => i.number !== 912);
      return okTree(t);
    });
    vi.stubGlobal("fetch", fetchSpy);
    actions.hideTowerItem.mockResolvedValue({ ok: true });
    renderClient(allOpen(tree()), [], served());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Hide issue #912" }));
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(actions.hideTowerItem).toHaveBeenCalledTimes(1);
    expect(actions.hideTowerItem).toHaveBeenCalledWith(ID1, { kind: "issue", number: 912 });
    await waitFor(() => expect(screen.queryByTestId("issue-912")).toBeNull());
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("DR-6: a hide that completes while the same tree read is in flight still refetches after it", async () => {
    // The show-hidden read is held open; the hide completes meanwhile. The
    // held answer predates the hide, so it must not be the last word.
    let release!: (r: Response) => void;
    const held = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const afterHide = () => {
      const t = tree();
      const i = waveOf(t, "ops-console", "Wave A").issues.find((x) => x.number === 912)!;
      i.hidden = true;
      return okTree(t);
    };
    const fetchSpy = vi
      .fn()
      .mockImplementationOnce(() => held)
      .mockImplementation(async () => afterHide());
    vi.stubGlobal("fetch", fetchSpy);
    actions.hideTowerItem.mockResolvedValue({ ok: true });
    renderClient(allOpen(tree()), [], served());
    fireEvent.click(screen.getByRole("button", { name: /show hidden/i }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Hide issue #912" }));
    });
    expect(actions.hideTowerItem).toHaveBeenCalledTimes(1);
    await act(async () => {
      release(okTree());
    });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    const row = await screen.findByTestId("issue-912");
    await waitFor(() =>
      expect(within(row).getByRole("button", { name: "Unhide issue #912" })).toBeInTheDocument(),
    );
    expect(String((fetchSpy.mock.calls[1] as unknown[])[0])).toContain("show_hidden=true");
  });

  it("a failed hide shows the alert banner and keeps the row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okTree()),
    );
    actions.hideTowerItem.mockResolvedValue({ ok: false, code: "not_found", message: "x" });
    renderClient(allOpen(tree()), [], served());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Hide issue #912" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/no longer reported/i);
    expect(screen.getByTestId("issue-912")).toBeInTheDocument();
  });

  it("A-62: the next-wave placeholder note is gone", () => {
    render(<TowerClient repositories={repos()} origin="https://panel.example.com" nowMs={NOW} />);
    expect(screen.queryByText(/arrives with the next wave/i)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// RT-11 — properties over 300 generated trees (seed 230011)
// ---------------------------------------------------------------------------

describe("RT-11: generated trees render every null per the §1 table", () => {
  it("300 trees from generated rows through buildRepositoryTree", () => {
    const seed = testSeed(230011);
    const rand = mulberry32(seed);
    const int = (n: number) => Math.floor(rand() * n);
    const maybe = <T,>(v: T): T | null => (rand() < 0.35 ? null : v);
    const results = ["passed", "failed", "skipped", "in_progress", "pending"] as const;
    const DAY = 86_400_000;
    const t = (days: number) => new Date(NOW - int(days * DAY)).toISOString();
    const REPO = "33300000-0000-4000-8000-000000000001";
    let uid = 0;
    const id = () => `33300000-0000-4000-8000-${String(++uid).padStart(12, "0")}`;
    const cells = (keys: readonly string[]) =>
      Object.fromEntries(
        keys
          .filter(() => rand() < 0.5)
          .map((k) => [k, { result: results[int(5)], observed_at: t(30), reason: maybe("why") }]),
      );
    for (let iter = 0; iter < 300; iter++) {
      const prds: TowerPrdRow[] = [];
      const waves: TowerWaveRow[] = [];
      const issues: TowerIssueRow[] = [];
      for (let i = 0; i < int(3); i++) {
        const p: TowerPrdRow = {
          id: id(),
          repository_id: REPO,
          slug: `p${i}`,
          title: maybe(`PRD ${i}`),
          roadmap_status: maybe(["not_started", "in_progress", "done"][int(3)]!),
          last_activity_at: maybe(t(5)),
          hidden_at: null,
        };
        prds.push(p);
        for (let j = 0; j < int(3); j++) {
          waves.push({
            id: id(),
            prd_id: p.id,
            key: `w${j}`,
            name: maybe(`Wave ${j}`),
            scope: maybe("scope"),
            position: j,
            stages: cells(WAVE_STAGE_KEYS),
            first_observed_at: maybe(t(20)),
            shipped_at: rand() < 0.3 ? t(10) : null,
            hidden_at: null,
          });
        }
      }
      for (let n = 1; n <= int(12); n++) {
        const w = waves.length && rand() < 0.5 ? waves[int(waves.length)]! : null;
        const p = w ? w.prd_id : prds.length && rand() < 0.5 ? prds[int(prds.length)]!.id : null;
        const total = maybe(int(5));
        issues.push({
          id: id(),
          repository_id: REPO,
          prd_id: p,
          wave_id: w?.id ?? null,
          number: n,
          title: maybe(`Issue ${n}`),
          steps: cells(ISSUE_STEP_KEYS),
          subtasks_done: total === null ? null : int(total + 1),
          subtasks_total: total,
          coverage_gate: maybe(["PASS", "FAIL", "SKIPPED"][int(3)]!),
          coverage_gate_reason: maybe("because"),
          drift_findings: maybe(int(3)),
          pull_requests:
            rand() < 0.5
              ? [
                  {
                    number: n + 100,
                    url: maybe("https://github.com/a/b/pull/1"),
                    state: maybe("open"),
                    base: maybe("main"),
                  },
                ]
              : [],
          blocked_on_owner_since: null,
          blocked: false,
          first_observed_at: maybe(t(20)),
          shipped_at: rand() < 0.3 ? t(5) : null,
          rework_count: int(3),
          waiting_seconds: 0,
          waiting_reported: false,
          event_count: int(5),
          workflow_agents: rand() < 0.5 ? ["developer"] : [],
          hidden_at: null,
        });
      }
      const rows: TowerReadRows = {
        config: { stale_threshold_hours: 24, default_window_days: 14 },
        repositories: [
          {
            id: REPO,
            full_name: "gen/repo",
            stale_threshold_hours: null,
            last_accepted_at: t(2),
            last_received_at: null,
            last_push_outcome: "accepted",
          },
        ],
        counters: [],
        prds,
        waves,
        issues,
      };
      const built = buildRepositoryTree(rows, new Date(NOW), "all");
      const { container, unmount } = render(<Tree t={built} />);
      const msg = `RT-11 seed=${seed} iteration=${iter}`;
      expect(container.textContent, msg).not.toMatch(/NaN|Invalid Date|undefined|\bnull\b/);
      const listed =
        built.no_prd_issues.length +
        built.prds.reduce(
          (s, p) => s + p.no_wave_issues.length + p.waves.reduce((x, w) => x + w.issues.length, 0),
          0,
        );
      const rowsShown = [...container.querySelectorAll('[data-testid^="issue-"]')].filter((e) =>
        /^issue-\d+$/.test(e.getAttribute("data-testid") ?? ""),
      );
      expect(rowsShown.length, msg).toBe(listed);
      for (const p of built.prds) {
        const status = container.querySelector(
          `[data-testid="prd-${p.slug}"] [data-testid="prd-status"]`,
        );
        if (p.status === null) expect(status?.textContent, msg).toBe("not reported");
      }
      unmount();
    }
  }, 90_000);
});
