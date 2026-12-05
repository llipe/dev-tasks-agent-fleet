import { createRef } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { GraphToolbar, type GraphToolbarProps } from "@/components/graph/GraphToolbar";
import type { FilterState } from "@/lib/graph/filter";
import { createSearchIndex } from "@/lib/graph/search";

/**
 * S-228 (#522) — the graph toolbar (Layer 2, jsdom; story AC1, AC2, AC6;
 * FR-18; spec §8.5, §10).
 *
 *   - Search is a combobox (`aria-expanded`, `aria-controls`,
 *     `aria-activedescendant`) over a listbox of at most 20 options;
 *     ArrowDown/ArrowUp move the active option, Enter selects it (the first
 *     one when none is active), a click selects; the list then closes. No
 *     hit shows "No matching nodes." (pinned wording). Esc with the list
 *     open closes it and goes no further.
 *   - `file_type` and `relation` are multi-selects: one checkbox per value
 *     present, sorted, each with an accessible name (`""` reads "(no file
 *     type)"), inside a disclosure whose summary shows how many are selected.
 *   - "Show INFERRED and AMBIGUOUS links" is a switch (`aria-checked`).
 *
 * RKV TC-228-03 (UI message), -05 (toolbar part), -10.
 */

const LABELS = ["Reader", "readArtifact", "createReader", "LRU", "thread"];
const index = createSearchIndex(LABELS.map((label, i) => ({ key: `n${i}`, label })));

function filter(overrides: Partial<FilterState> = {}): FilterState {
  return {
    fileTypes: new Set(["", "code", "concept", "module", "rationale"]),
    relations: new Set(["calls", "imports", "uses"]),
    showUncertain: false,
    ...overrides,
  };
}

function setup(overrides: Partial<GraphToolbarProps> = {}) {
  const p: GraphToolbarProps = {
    searchInputRef: createRef<HTMLInputElement>(),
    search: (q) => index.search(q),
    onSelectNode: vi.fn(),
    options: {
      fileTypes: ["", "code", "concept", "module", "rationale"],
      relations: ["calls", "imports", "uses"],
    },
    filter: filter(),
    onFilterChange: vi.fn(),
    ...overrides,
  };
  render(<GraphToolbar {...p} />);
  return p;
}

const searchBox = () => screen.getByRole("combobox", { name: /search nodes/i });

describe("RKV TC-228-05 search as a combobox", () => {
  it("RKV TC-228-05 typing shows matches in a listbox, prefix first", () => {
    setup();
    fireEvent.change(searchBox(), { target: { value: "read" } });
    expect(searchBox()).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("listbox");
    expect(searchBox()).toHaveAttribute("aria-controls", list.id);
    expect(
      within(list)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Reader", "readArtifact", "createReader", "thread"]);
  });

  it("RKV TC-228-05 ArrowDown sets aria-activedescendant; Enter selects that option", () => {
    const p = setup();
    fireEvent.change(searchBox(), { target: { value: "read" } });
    fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
    fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
    const active = searchBox().getAttribute("aria-activedescendant")!;
    expect(document.getElementById(active)).toHaveTextContent("readArtifact");
    expect(document.getElementById(active)).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(searchBox(), { key: "ArrowUp" });
    fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    expect(p.onSelectNode).toHaveBeenCalledWith("n1");
    expect(searchBox()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("RKV TC-228-05 Enter with no active option selects the first result", () => {
    const p = setup();
    fireEvent.change(searchBox(), { target: { value: "thr" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    expect(p.onSelectNode).toHaveBeenCalledWith("n4");
  });

  it("RKV TC-228-05 clicking an option selects it", () => {
    const p = setup();
    fireEvent.change(searchBox(), { target: { value: "lru" } });
    fireEvent.click(screen.getByRole("option", { name: "LRU" }));
    expect(p.onSelectNode).toHaveBeenCalledWith("n3");
  });

  it("RKV TC-228-05 Esc with the list open closes it and stops there", () => {
    setup();
    fireEvent.change(searchBox(), { target: { value: "read" } });
    const notCancelled = fireEvent.keyDown(searchBox(), { key: "Escape" });
    expect(notCancelled).toBe(false);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("RKV TC-228-05 `/` typed inside the search box is not taken over", () => {
    setup();
    expect(fireEvent.keyDown(searchBox(), { key: "/" })).toBe(true);
  });

  it("RKV TC-228-03 no hits → 'No matching nodes.'", () => {
    setup();
    fireEvent.change(searchBox(), { target: { value: "zzz" } });
    expect(screen.getByRole("status")).toHaveTextContent("No matching nodes.");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("RKV TC-228-03 regex characters in the query do not throw and show no hits here", () => {
    setup();
    fireEvent.change(searchBox(), { target: { value: ".*(" } });
    expect(screen.getByRole("status")).toHaveTextContent("No matching nodes.");
  });

  it("RKV TC-228-02 a whitespace query shows neither a list nor the no-match message", () => {
    setup();
    fireEvent.change(searchBox(), { target: { value: "   " } });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByText("No matching nodes.")).toBeNull();
  });
});

describe("RKV TC-228-10 filter controls", () => {
  it("RKV TC-228-10 one named checkbox per file_type present, sorted; '' reads (no file type)", () => {
    setup();
    const group = screen.getByRole("group", { name: "File type" });
    const boxes = within(group).getAllByRole("checkbox");
    expect(boxes.map((c) => c.closest("label")?.textContent)).toEqual([
      "(no file type)",
      "code",
      "concept",
      "module",
      "rationale",
    ]);
    expect(within(group).getByRole("checkbox", { name: "(no file type)" })).toBe(boxes[0]);
    for (const c of boxes) expect(c).toBeChecked();
  });

  it("RKV TC-228-10 relation checkboxes; toggling one reports the new selection", () => {
    const p = setup();
    const group = screen.getByRole("group", { name: "Relation" });
    fireEvent.click(within(group).getByRole("checkbox", { name: "calls" }));
    const next = (p.onFilterChange as ReturnType<typeof vi.fn>).mock.calls[0]![0] as FilterState;
    expect([...next.relations].sort()).toEqual(["imports", "uses"]);
    expect([...next.fileTypes].sort()).toEqual(["", "code", "concept", "module", "rationale"]);
  });

  it("RKV TC-228-10 a deselected value shows unchecked; the summary counts the selection", () => {
    setup({ filter: filter({ fileTypes: new Set(["code", "concept"]) }) });
    expect(screen.getByRole("checkbox", { name: "module" })).not.toBeChecked();
    expect(screen.getByText("File type · 2 of 5")).toBeInTheDocument();
  });

  it("RKV TC-228-10 the INFERRED/AMBIGUOUS switch exposes its state and toggles", () => {
    const p = setup();
    const toggle = screen.getByRole("switch", { name: /show inferred and ambiguous links/i });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    const next = (p.onFilterChange as ReturnType<typeof vi.fn>).mock.calls[0]![0] as FilterState;
    expect(next.showUncertain).toBe(true);
  });
});

describe("RKV TC-228-05 option activation and hostile labels", () => {
  it.each(["Enter", " "])("RKV TC-228-05 %j on an option selects it", (key) => {
    const p = setup();
    fireEvent.change(searchBox(), { target: { value: "read" } });
    const option = screen.getByRole("option", { name: "readArtifact" });
    fireEvent.keyDown(option, { key });
    expect(p.onSelectNode).toHaveBeenCalledWith("n1");
  });

  it("RKV TC-228-05 any other key on an option does nothing", () => {
    const p = setup();
    fireEvent.change(searchBox(), { target: { value: "read" } });
    fireEvent.keyDown(screen.getByRole("option", { name: "readArtifact" }), { key: "a" });
    expect(p.onSelectNode).not.toHaveBeenCalled();
  });

  it("RKV TC-228-03 a hostile label is a result as text, never markup", () => {
    const hostile = createSearchIndex([
      { key: "h", label: '<img src=x onerror="alert(1)"><script>alert(1)</script>' },
    ]);
    setup({ search: (q) => hostile.search(q) });
    fireEvent.change(searchBox(), { target: { value: "<img" } });
    const listbox = screen.getByRole("listbox");
    expect(listbox.querySelector("img, script")).toBeNull();
    expect(within(listbox).getByRole("option")).toHaveTextContent("<script>alert(1)</script>");
  });

  it("RKV TC-228-03 a 100,000-character query renders the no-match message", () => {
    setup();
    fireEvent.change(searchBox(), { target: { value: "x".repeat(100_000) } });
    expect(screen.getByText("No matching nodes.")).toBeInTheDocument();
  });
});
