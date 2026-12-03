import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { HierarchyRow } from "@/components/tower-track/HierarchyRow";
import { NotReported } from "@/components/tower-track/NotReported";
import { ResultTrack, type TrackCell } from "@/components/tower-track/ResultTrack";
import { ISSUE_STEP_NAMES, WAVE_STAGE_NAMES } from "@/components/tower-track/track-names";
import { ISSUE_STEP_KEYS, WAVE_STAGE_KEYS } from "@/lib/tower/names";

// Layer 2 (jsdom) — S-229 (#497): the presentational track components
// (`/DESIGN.md` §3.11–§3.13). Case ids are from
// workstream/test-plan-control-tower-wave-b.md §3.1 (TRK-C). Render tests live
// in tests/component/, not tests/unit/ (verifier A-49).

const T0 = Date.parse("2026-12-02T10:00:00Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const cell = (
  result: TrackCell["result"],
  minutes = 0,
  reason: string | null = null,
): TrackCell => ({
  result,
  observed_at: at(minutes),
  reason,
});

const allPassed = Object.fromEntries(ISSUE_STEP_KEYS.map((k, i) => [k, cell("passed", i * 10)]));
const allStages = Object.fromEntries(WAVE_STAGE_KEYS.map((k, i) => [k, cell("passed", i * 10)]));

/** The focusable nodes of the rendered track, in DOM order. */
const nodes = () =>
  within(screen.getByRole("list")).getAllByRole("group", { hidden: false }) as HTMLElement[];
const names = () => nodes().map((n) => n.getAttribute("aria-label") ?? "");

describe("track names", () => {
  it("label every contract key, in contract order", () => {
    expect(ISSUE_STEP_NAMES.map((n) => n.key)).toEqual([...ISSUE_STEP_KEYS]);
    expect(WAVE_STAGE_NAMES.map((n) => n.key)).toEqual([...WAVE_STAGE_KEYS]);
    expect(ISSUE_STEP_NAMES.map((n) => n.label)).toEqual([
      "Plan",
      "Test design",
      "Build",
      "Quality gates",
      "Coverage gate",
      "Fidelity audit",
      "Merged",
      "Shipped",
    ]);
    expect(WAVE_STAGE_NAMES.map((n) => n.label)).toEqual([
      "Refine",
      "Spec",
      "Stories",
      "Publish",
      "Plan",
      "Build",
      "Audit",
      "Ship",
    ]);
  });
});

describe("ResultTrack — nodes (S-229-AC-2)", () => {
  it("TC-229-04: eight stage nodes in names-list order, each labelled with its name", () => {
    render(<ResultTrack label="Wave B stages" names={WAVE_STAGE_NAMES} cells={allStages} />);
    expect(screen.getByRole("list", { name: "Wave B stages" })).toBeInTheDocument();
    expect(nodes()).toHaveLength(8);
    expect(names().map((n) => n.split(",")[0])).toEqual(WAVE_STAGE_NAMES.map((n) => n.label));
  });

  it("TC-229-05: seven nodes with mergeLast; the seventh is Merged and Shipped showing `shipped`", () => {
    const cells = { ...allPassed, merged: null, shipped: cell("passed", 99) };
    render(<ResultTrack label="Issue #7 steps" names={ISSUE_STEP_NAMES} cells={cells} mergeLast />);
    expect(nodes()).toHaveLength(7);
    const last = nodes()[6]!;
    expect(last.getAttribute("aria-label")).toMatch(/^Merged and Shipped, passed, observed /);
    expect(within(last).getByText("Merged and Shipped")).toBeInTheDocument();
    expect(within(last).getByText("passed")).toBeInTheDocument();
  });

  it("TC-229-06 / EC-34: an empty cell map gives eight, then seven, not-reported nodes and no error", () => {
    const { unmount } = render(<ResultTrack label="t" names={ISSUE_STEP_NAMES} cells={{}} />);
    expect(nodes()).toHaveLength(8);
    for (const n of nodes()) {
      expect(n.getAttribute("aria-label")).toMatch(/, not reported$/);
      expect(within(n).queryByText(/^(passed|pending)$/)).toBeNull();
    }
    unmount();
    render(<ResultTrack label="t" names={ISSUE_STEP_NAMES} cells={{}} mergeLast />);
    expect(nodes()).toHaveLength(7);
    for (const n of nodes()) expect(n.getAttribute("aria-label")).toMatch(/, not reported$/);
  });

  it("TC-229-07: nodes follow the names list; an unknown key renders nothing", () => {
    const cells = {
      shipped: cell("pending", 70),
      bogus_step: cell("failed", 1),
      plan: cell("passed", 0),
    };
    render(<ResultTrack label="t" names={ISSUE_STEP_NAMES} cells={cells} />);
    expect(nodes()).toHaveLength(8);
    expect(names()[0]).toMatch(/^Plan, passed/);
    expect(names()[7]).toMatch(/^Shipped, pending/);
    expect(screen.queryByText(/bogus/i)).toBeNull();
    expect(screen.queryByText("failed")).toBeNull();
  });
});

const SIX: { key: string; cell: TrackCell | null; label: string }[] = [
  { key: "plan", cell: cell("passed"), label: "passed" },
  { key: "test_design", cell: cell("failed"), label: "failed" },
  { key: "build", cell: cell("skipped", 0, "docs-only change"), label: "skipped" },
  { key: "quality_gates", cell: cell("in_progress"), label: "in progress" },
  { key: "coverage_gate", cell: cell("pending"), label: "pending" },
  { key: "fidelity_audit", cell: null, label: "not reported" },
];

/** Render a one-node track for each of the six states. */
function renderEach() {
  return SIX.map(({ key, cell: c }) => {
    const name = ISSUE_STEP_NAMES.find((n) => n.key === key)!;
    const { container, unmount } = render(
      <ResultTrack label="one" names={[{ key: name.key, label: "Step" }]} cells={{ [key]: c }} />,
    );
    const node = container.querySelector("[tabindex]") as HTMLElement;
    const out = { node, html: node.outerHTML };
    unmount();
    return out;
  });
}

describe("ResultTrack — results (S-229-AC-3)", () => {
  it("TC-229-08: six distinct icons and six distinct text labels", () => {
    const cells = Object.fromEntries(SIX.map((s) => [s.key, s.cell]));
    render(<ResultTrack label="t" names={ISSUE_STEP_NAMES.slice(0, 6)} cells={cells} />);
    const icons = nodes().map((n) => n.querySelector("[data-icon]")?.getAttribute("data-icon"));
    expect(new Set(icons).size).toBe(6);
    expect(icons.every(Boolean)).toBe(true);
    nodes().forEach((n, i) => {
      expect(within(n).getByText(SIX[i]!.label)).toBeInTheDocument();
    });
    expect(new Set(SIX.map((s) => s.label)).size).toBe(6);
  });

  it("TC-229-09: with every class and style stripped, the six renderings are pairwise different", () => {
    const stripped = renderEach().map(({ html }) =>
      html.replace(/\s(class|style)="[^"]*"/g, "").replace(/\sdata-result="[^"]*"/g, ""),
    );
    for (let i = 0; i < stripped.length; i++) {
      for (let j = i + 1; j < stripped.length; j++) {
        expect(stripped[i], `${SIX[i]!.label} vs ${SIX[j]!.label}`).not.toBe(stripped[j]);
      }
    }
  });

  it("TC-229-10: `pending` and a missing cell differ: pending vs not reported", () => {
    render(
      <ResultTrack
        label="t"
        names={ISSUE_STEP_NAMES.slice(0, 2)}
        cells={{ plan: cell("pending"), test_design: null }}
      />,
    );
    const [pending, missing] = nodes();
    expect(within(pending!).getByText("pending")).toBeInTheDocument();
    expect(within(missing!).getByText("not reported")).toBeInTheDocument();
    expect(within(missing!).queryByText("pending")).toBeNull();
    expect(pending!.querySelector("[data-icon]")!.getAttribute("data-icon")).not.toBe(
      missing!.querySelector("[data-icon]")!.getAttribute("data-icon"),
    );
  });

  it("the icon is decorative: every icon wrapper is aria-hidden", () => {
    for (const { node } of renderEach()) {
      expect(node.querySelector("[data-icon]")!.getAttribute("aria-hidden")).toBe("true");
    }
  });
});

describe("ResultTrack — reason and gap label (S-229-AC-4)", () => {
  it("TC-229-11: a skipped node shows its reason, reachable as its accessible description", () => {
    render(
      <ResultTrack
        label="t"
        names={ISSUE_STEP_NAMES}
        cells={{ ...allPassed, test_design: cell("skipped", 10, "docs-only change") }}
      />,
    );
    const node = nodes()[1]!;
    expect(within(node).getByText("docs-only change")).toBeInTheDocument();
    expect(node).toHaveAccessibleDescription("docs-only change");
  });

  it("TC-229-12: a skipped node with a null reason reads `reason not reported`, never null or quotes", () => {
    render(
      <ResultTrack
        label="t"
        names={ISSUE_STEP_NAMES}
        cells={{ ...allPassed, test_design: cell("skipped", 10, null) }}
      />,
    );
    const node = nodes()[1]!;
    expect(within(node).getByText("skipped")).toBeInTheDocument();
    expect(within(node).getByText("reason not reported")).toBeInTheDocument();
    expect(node).toHaveAccessibleDescription("reason not reported");
    expect(node.textContent).not.toMatch(/null|""|''/);
  });

  it("TC-229-13 / EC-36 / EC-43: six connectors show their label; the null connector shows none", () => {
    const gaps = ["< 1m", "< 1m", "16m", null, "1h 0m", "3d 0h", "1d 0h"];
    render(<ResultTrack label="t" names={ISSUE_STEP_NAMES} cells={allPassed} gapLabels={gaps} />);
    const connectors = screen.getAllByTestId("connector");
    expect(connectors).toHaveLength(7);
    connectors.forEach((c, i) => {
      const label = c.querySelector("[data-gap]");
      if (gaps[i] === null) {
        expect(label).toBeNull();
        expect(c.textContent).toBe("");
      } else {
        expect(label!.textContent).toContain(gaps[i]!);
      }
    });
    // The fourth connector (Quality gates → Coverage gate) has no 0, —, or "not reported".
    expect(connectors[3]!.textContent).not.toMatch(/0|—|not reported/);
  });

  it("a gap label carries a visually hidden 'from to' prefix for assistive technology", () => {
    render(
      <ResultTrack label="t" names={ISSUE_STEP_NAMES} cells={allPassed} gapLabels={["16m"]} />,
    );
    const label = screen.getAllByTestId("connector")[0]!.querySelector("[data-gap]")!;
    expect(label.textContent).toBe("Plan to Test design: 16m");
  });

  it("TC-229-14: seven-node mode draws the seventh gap on the last connector and drops the sixth", () => {
    const gaps = ["1m", "2m", "3m", "4m", "5m", null, "7m"];
    render(
      <ResultTrack
        label="t"
        names={ISSUE_STEP_NAMES}
        cells={allPassed}
        gapLabels={gaps}
        mergeLast
      />,
    );
    const connectors = screen.getAllByTestId("connector");
    expect(connectors).toHaveLength(6);
    expect(connectors[5]!.textContent).toBe("Fidelity audit to Merged and Shipped: 7m");
    expect(connectors.map((c) => c.textContent).join("|")).not.toMatch(/6m/);
  });

  it("TC-229-14 (variant): a stray sixth gap value is still not drawn in seven-node mode", () => {
    const gaps = ["1m", "2m", "3m", "4m", "5m", "6m", null];
    render(
      <ResultTrack
        label="t"
        names={ISSUE_STEP_NAMES}
        cells={allPassed}
        gapLabels={gaps}
        mergeLast
      />,
    );
    const connectors = screen.getAllByTestId("connector");
    expect(connectors[5]!.textContent).toBe("");
    expect(screen.queryByText(/6m/)).toBeNull();
  });

  it("TC-229-15 / EC-35: a 1,000-character reason is whole in the accessible description and in title", () => {
    const reason = `${"long reason ".repeat(83)}end.`.slice(0, 1000);
    expect(reason).toHaveLength(1000);
    render(
      <ResultTrack
        label="t"
        names={ISSUE_STEP_NAMES}
        cells={{ ...allPassed, build: cell("skipped", 20, reason) }}
      />,
    );
    const node = nodes()[2]!;
    expect(node).toHaveAccessibleDescription(reason.replace(/\s+/g, " ").trim());
    expect(node.querySelector("[title]")!.getAttribute("title")).toBe(reason);
  });

  it("a reason holding markup renders as text, not markup", () => {
    render(
      <ResultTrack
        label="t"
        names={ISSUE_STEP_NAMES.slice(0, 1)}
        cells={{ plan: cell("skipped", 0, "<img src=x onerror=alert(1)>") }}
      />,
    );
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
  });
});

describe("ResultTrack — keyboard and assistive technology (S-229-AC-5)", () => {
  it("TC-229-16: every node is a tab stop, in order, named by label, result and absolute UTC time", () => {
    render(<ResultTrack label="t" names={ISSUE_STEP_NAMES} cells={allPassed} />);
    const ns = nodes();
    expect(ns).toHaveLength(8);
    ns.forEach((n, i) => {
      expect(n.tabIndex).toBe(0);
      n.focus();
      expect(document.activeElement).toBe(n);
      const minutes = String(i * 10).padStart(2, "0");
      const time =
        i * 10 >= 60 ? `11:${String(i * 10 - 60).padStart(2, "0")}:00` : `10:${minutes}:00`;
      expect(n).toHaveAccessibleName(
        `${ISSUE_STEP_NAMES[i]!.label}, passed, observed 2026-12-02 ${time} UTC`,
      );
    });
    // DOM order is the tab order: no positive tabindex anywhere.
    expect(document.querySelectorAll("[tabindex]:not([tabindex='0'])")).toHaveLength(0);
  });

  it("TC-229-17: a missing cell's name is label and not reported, with no time", () => {
    render(<ResultTrack label="t" names={ISSUE_STEP_NAMES} cells={{}} />);
    const n = nodes()[4]!;
    expect(n).toHaveAccessibleName("Coverage gate, not reported");
    expect(n.getAttribute("aria-label")).not.toMatch(/1970|Invalid Date|undefined|observed/);
  });

  it("an unparseable observed time is dropped from the name, never 'Invalid Date'", () => {
    render(
      <ResultTrack
        label="t"
        names={ISSUE_STEP_NAMES.slice(0, 1)}
        cells={{ plan: { result: "passed", observed_at: "not a time", reason: null } }}
      />,
    );
    expect(nodes()[0]).toHaveAccessibleName("Plan, passed");
  });

  it("TC-229-18: a skipped node's accessible name or description includes the reason", () => {
    render(
      <ResultTrack
        label="t"
        names={ISSUE_STEP_NAMES}
        cells={{ ...allPassed, coverage_gate: cell("skipped", 40, "no testable change") }}
      />,
    );
    const n = nodes()[4]!;
    expect(n).toHaveAccessibleName(/^Coverage gate, skipped, observed 2026-12-02 10:40:00 UTC$/);
    expect(n).toHaveAccessibleDescription("no testable change");
  });

  it("the track scrolls inside its own container", () => {
    render(<ResultTrack label="t" names={ISSUE_STEP_NAMES} cells={allPassed} />);
    expect(screen.getByRole("list").parentElement).toHaveAttribute("data-track-scroller");
  });
});

describe("NotReported (DESIGN §3.13)", () => {
  it("renders `not reported`, or a qualified form", () => {
    const { rerender } = render(<NotReported />);
    expect(screen.getByText("not reported")).toBeInTheDocument();
    rerender(<NotReported what="title" />);
    expect(screen.getByText("title not reported")).toBeInTheDocument();
  });
});

describe("HierarchyRow (DESIGN §3.12)", () => {
  it("is collapsed by default; the disclosure button toggles the body and aria-expanded", () => {
    render(
      <HierarchyRow name="ops-console" header={<span>2 of 3 waves</span>}>
        <p>child rows</p>
      </HierarchyRow>,
    );
    const button = screen.getByRole("button", { name: "ops-console" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("child rows")).toBeNull();
    const body = document.getElementById(button.getAttribute("aria-controls")!);
    expect(body).not.toBeNull();
    expect(body).not.toBeVisible();
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("child rows")).toBeVisible();
    fireEvent.click(button);
    expect(screen.queryByText("child rows")).toBeNull();
  });

  it("keeps header content (such as a track) outside the button", () => {
    render(
      <HierarchyRow
        name="Wave B"
        header={<ResultTrack label="Wave B stages" names={WAVE_STAGE_NAMES} cells={allStages} />}
      >
        <p>issues</p>
      </HierarchyRow>,
    );
    const button = screen.getByRole("button", { name: "Wave B" });
    expect(button.querySelector("[tabindex]")).toBeNull();
    expect(
      within(screen.getByRole("list", { name: "Wave B stages" })).getAllByRole("group"),
    ).toHaveLength(8);
  });

  it("a leaf row (no children) has no disclosure button", () => {
    render(<HierarchyRow name="#42 Fix the thing" header={<span>meta</span>} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("#42 Fix the thing")).toBeInTheDocument();
  });

  it("defaultOpen starts expanded", () => {
    render(
      <HierarchyRow name="Repo" defaultOpen>
        <p>body</p>
      </HierarchyRow>,
    );
    expect(screen.getByRole("button", { name: "Repo" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("body")).toBeVisible();
  });

  it("can be controlled: open + onOpenChange", () => {
    const onOpenChange = vi.fn();
    function Controlled() {
      const [open, setOpen] = useState(false);
      return (
        <HierarchyRow
          name="PRD"
          open={open}
          onOpenChange={(next) => {
            onOpenChange(next);
            setOpen(next);
          }}
        >
          <p>waves</p>
        </HierarchyRow>
      );
    }
    render(<Controlled />);
    fireEvent.click(screen.getByRole("button", { name: "PRD" }));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.getByText("waves")).toBeVisible();
  });

  it("a controlled row without onOpenChange does not change on click", () => {
    render(
      <HierarchyRow name="Fixed" open={false}>
        <p>never</p>
      </HierarchyRow>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fixed" }));
    expect(screen.getByRole("button", { name: "Fixed" })).toHaveAttribute("aria-expanded", "false");
  });
});

describe("ResultTrack details (S-230: Build, Fidelity audit and Coverage gate values)", () => {
  it("renders a node's detail in the node and in its accessible description", () => {
    render(
      <ResultTrack
        label="Issue #912 steps"
        names={ISSUE_STEP_NAMES}
        cells={{ build: cell("in_progress", 5) }}
        details={{ build: "3/7", fidelity_audit: <span>2 drift findings</span> }}
      />,
    );
    const build = screen.getByRole("group", { name: /^Build,/ });
    expect(build).toHaveTextContent("3/7");
    expect(build).toHaveAccessibleDescription("3/7");
    // A detail on a missing cell is still shown, beside "not reported".
    const audit = screen.getByRole("group", { name: /^Fidelity audit,/ });
    expect(audit).toHaveTextContent("2 drift findings");
    expect(audit).toHaveAccessibleDescription("2 drift findings");
    // A node with no detail has no description.
    expect(screen.getByRole("group", { name: /^Plan,/ })).not.toHaveAttribute("aria-describedby");
  });

  it("a skipped node describes both its reason and its detail", () => {
    render(
      <ResultTrack
        label="Issue #1 steps"
        names={ISSUE_STEP_NAMES}
        cells={{ coverage_gate: cell("skipped", 0, "docs-only change") }}
        details={{ coverage_gate: "SKIPPED" }}
      />,
    );
    expect(screen.getByRole("group", { name: /^Coverage gate,/ })).toHaveAccessibleDescription(
      "docs-only change SKIPPED",
    );
  });

  it("the merged node takes the detail of the last position", () => {
    render(
      <ResultTrack
        label="Issue #917 steps"
        names={ISSUE_STEP_NAMES}
        cells={{}}
        mergeLast
        details={{ merged: "never shown", shipped: "shipped detail" }}
      />,
    );
    const merged = screen.getByRole("group", { name: /^Merged and Shipped,/ });
    expect(merged).toHaveTextContent("shipped detail");
    expect(document.body).not.toHaveTextContent("never shown");
  });

  it("ignores a detail whose key is not in the names list", () => {
    render(
      <ResultTrack
        label="Wave A stages"
        names={WAVE_STAGE_NAMES}
        cells={{}}
        details={{ nope: "ghost" }}
      />,
    );
    expect(document.body).not.toHaveTextContent("ghost");
  });
});
