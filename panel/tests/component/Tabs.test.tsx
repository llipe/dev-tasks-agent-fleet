import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Tabs, type TabItem } from "@/components/Tabs";

/**
 * S-225 (#519) — the shared `Tabs` component (Layer 2, jsdom; D-28, FR-2).
 *
 * Extracted from the `CadencePicker` tablist pattern (`role="tablist"`,
 * `role="tab"`, `aria-selected`) and extended with the WAI-ARIA tabs keyboard
 * model: ArrowRight/ArrowLeft move focus and selection with wrap-around,
 * Home/End jump to the first/last tab, the selected tab is the only one in the
 * tab order (roving `tabindex`), and each tab `aria-controls` its tabpanel.
 *
 * TC-225-06.
 */

const ITEMS: TabItem[] = [
  { id: "guide", label: "Field guide", panel: <p>guide panel</p> },
  { id: "graph", label: "Dependency graph", panel: <p>graph panel</p> },
  { id: "activity", label: "Agent activity", panel: <p>activity panel</p> },
];

function Harness({ initial = "guide" }: { initial?: string }) {
  const [selected, setSelected] = useState(initial);
  return (
    <Tabs
      label="Repository views"
      idPrefix="repo"
      items={ITEMS}
      selected={selected}
      onSelect={setSelected}
    />
  );
}

function tab(name: RegExp) {
  return screen.getByRole("tab", { name });
}

describe("Tabs — structure (TC-225-06)", () => {
  it("renders one tablist with three tabs and exactly one selected", () => {
    render(<Harness />);
    const list = screen.getByRole("tablist", { name: "Repository views" });
    expect(list).toBeInTheDocument();
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(tabs.filter((t) => t.getAttribute("aria-selected") === "true")).toHaveLength(1);
    expect(tab(/field guide/i)).toHaveAttribute("aria-selected", "true");
    expect(tab(/dependency graph/i)).toHaveAttribute("aria-selected", "false");
  });

  it("links each tab to its tabpanel with aria-controls / aria-labelledby", () => {
    render(<Harness />);
    for (const t of screen.getAllByRole("tab")) {
      const panelId = t.getAttribute("aria-controls");
      expect(panelId).toBeTruthy();
      const panel = document.getElementById(panelId!);
      expect(panel).not.toBeNull();
      expect(panel).toHaveAttribute("role", "tabpanel");
      expect(panel).toHaveAttribute("aria-labelledby", t.id);
    }
  });

  it("shows only the selected panel; the others are hidden", () => {
    render(<Harness />);
    expect(screen.getByRole("tabpanel")).toHaveTextContent("guide panel");
    expect(screen.getByText("graph panel").closest("[role=tabpanel]")).toHaveAttribute("hidden");
  });

  it("uses a roving tabindex: only the selected tab is in the tab order", () => {
    render(<Harness initial="graph" />);
    expect(tab(/dependency graph/i)).toHaveAttribute("tabindex", "0");
    expect(tab(/field guide/i)).toHaveAttribute("tabindex", "-1");
    expect(tab(/agent activity/i)).toHaveAttribute("tabindex", "-1");
  });

  it("selects a tab on click", () => {
    render(<Harness />);
    fireEvent.click(tab(/agent activity/i));
    expect(tab(/agent activity/i)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("activity panel");
  });
});

describe("Tabs — keyboard (TC-225-06)", () => {
  it("ArrowRight moves focus and selection to the next tab", () => {
    render(<Harness />);
    tab(/field guide/i).focus();
    fireEvent.keyDown(tab(/field guide/i), { key: "ArrowRight" });
    expect(tab(/dependency graph/i)).toHaveAttribute("aria-selected", "true");
    expect(tab(/dependency graph/i)).toHaveFocus();
  });

  it("ArrowRight on the last tab wraps to the first", () => {
    render(<Harness initial="activity" />);
    fireEvent.keyDown(tab(/agent activity/i), { key: "ArrowRight" });
    expect(tab(/field guide/i)).toHaveAttribute("aria-selected", "true");
    expect(tab(/field guide/i)).toHaveFocus();
  });

  it("ArrowLeft on the first tab wraps to the last", () => {
    render(<Harness />);
    fireEvent.keyDown(tab(/field guide/i), { key: "ArrowLeft" });
    expect(tab(/agent activity/i)).toHaveAttribute("aria-selected", "true");
    expect(tab(/agent activity/i)).toHaveFocus();
  });

  it("ArrowLeft moves to the previous tab", () => {
    render(<Harness initial="activity" />);
    fireEvent.keyDown(tab(/agent activity/i), { key: "ArrowLeft" });
    expect(tab(/dependency graph/i)).toHaveAttribute("aria-selected", "true");
    expect(tab(/dependency graph/i)).toHaveFocus();
  });

  it("Home and End jump to the first and last tab", () => {
    render(<Harness initial="graph" />);
    fireEvent.keyDown(tab(/dependency graph/i), { key: "End" });
    expect(tab(/agent activity/i)).toHaveAttribute("aria-selected", "true");
    expect(tab(/agent activity/i)).toHaveFocus();
    fireEvent.keyDown(tab(/agent activity/i), { key: "Home" });
    expect(tab(/field guide/i)).toHaveAttribute("aria-selected", "true");
    expect(tab(/field guide/i)).toHaveFocus();
  });

  it("ignores other keys", () => {
    render(<Harness />);
    fireEvent.keyDown(tab(/field guide/i), { key: "a" });
    fireEvent.keyDown(tab(/field guide/i), { key: "ArrowDown" });
    expect(tab(/field guide/i)).toHaveAttribute("aria-selected", "true");
  });
});
