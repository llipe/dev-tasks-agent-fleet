import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RepositoryTabs } from "@/components/repositories/RepositoryTabs";

/**
 * S-225 (#519) — the repository page's tab state lives in `?tab=` (FR-2, D-28).
 *
 * `RepositoryTabs` starts on the tab the server parsed from the URL, and a
 * selection writes `?tab=<id>` with `history.replaceState` (Next.js syncs it
 * with the router), so a reload keeps the tab without a server round trip on
 * every switch. Other query parameters are kept.
 */

let replaceState: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  window.history.pushState(null, "", "/repositories/3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f");
  replaceState = vi.spyOn(window.history, "replaceState");
});

afterEach(() => {
  replaceState.mockRestore();
});

function renderTabs(initialTab: "guide" | "graph" | "activity" = "guide") {
  return render(
    <RepositoryTabs
      initialTab={initialTab}
      guide={<p>guide panel</p>}
      graph={<p>graph panel</p>}
      activity={<p>activity panel</p>}
    />,
  );
}

describe("RepositoryTabs — URL state", () => {
  it("labels the three tabs and starts on the server-parsed tab", () => {
    renderTabs("activity");
    const names = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(names).toEqual(["Field guide", "Dependency graph", "Agent activity"]);
    expect(screen.getByRole("tab", { name: "Agent activity" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent("activity panel");
  });

  it("writes ?tab= on click without adding a history entry", () => {
    renderTabs();
    fireEvent.click(screen.getByRole("tab", { name: "Dependency graph" }));
    expect(replaceState).toHaveBeenCalledTimes(1);
    const url = String(replaceState.mock.calls[0]![2]);
    expect(url).toBe("/repositories/3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f?tab=graph");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("graph panel");
  });

  it("writes ?tab= on keyboard selection too", () => {
    renderTabs("graph");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Dependency graph" }), {
      key: "ArrowRight",
    });
    expect(String(replaceState.mock.calls.at(-1)![2])).toContain("tab=activity");
  });

  it("keeps other query parameters and replaces an existing tab value", () => {
    window.history.pushState(
      null,
      "",
      "/repositories/3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f?x=1&tab=foo&tab=graph",
    );
    renderTabs();
    fireEvent.click(screen.getByRole("tab", { name: "Agent activity" }));
    const url = new URL(String(replaceState.mock.calls.at(-1)![2]), "http://localhost");
    expect(url.searchParams.get("x")).toBe("1");
    expect(url.searchParams.getAll("tab")).toEqual(["activity"]);
  });

  it("does not rewrite the URL when the selected tab is clicked again", () => {
    renderTabs("guide");
    fireEvent.click(screen.getByRole("tab", { name: "Field guide" }));
    expect(replaceState).not.toHaveBeenCalled();
  });
});
