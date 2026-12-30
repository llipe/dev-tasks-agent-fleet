import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sigma", async () => (await import("../../helpers/fake-sigma")).sigmaModule);

import { GraphViewer } from "@/components/graph/GraphViewer";
import { communityKey } from "@/lib/graph/community";
import { clearPositionCache } from "@/lib/graph/layout";
import type { GraphSuccess } from "@/lib/knowledge/graph-client";

import {
  GRAPH_TOKEN_VALUES,
  lastSigma,
  reducedEdge,
  reducedNode,
  setGraphTokens,
  sigmaInstances,
} from "../../helpers/fake-sigma";
import { genSized } from "../../helpers/graph-gen";

/**
 * S-228 (#522) — the viewer's interactions end to end in jsdom (Layer 2;
 * story AC1, AC3, AC4, AC5, AC6; FR-18, FR-20; D-35, D-41, D-46). sigma is
 * faked at the module boundary (`tests/helpers/fake-sigma.ts`); graphology
 * is real; no layout worker.
 *
 * Pinned behaviour:
 *   - `/` anywhere outside an editable field moves focus to the search box;
 *   - selecting a search result (or a node on the canvas, or a neighbour in
 *     the side panel) focuses that node; a node inside a collapsed community
 *     expands that community first (DF-29);
 *   - with a node focused the canvas reducers light the node and its 1-hop
 *     neighbourhood with `--graph-focus` and dim the rest with `--graph-dim`;
 *     the side panel shows the node; the neighbourhood follows the INFERRED
 *     toggle;
 *   - Esc clears the focus, restores every reducer output, brings the report
 *     back, and moves keyboard focus to the search box;
 *   - a filter that hides the focused node clears the focus;
 *   - tab order: search → File type → Relation → INFERRED switch → Expand all
 *     / Group by community → community list → side panel.
 *
 * RKV TC-228-05, -06, -11, -12, -13, -23, -28; TC-228-18 (report only while
 * nothing is focused).
 */

const SHA = "0123456789abcdef0123456789abcdef01234567";
const FOCUS = GRAPH_TOKEN_VALUES["--graph-focus"];
const DIM = GRAPH_TOKEN_VALUES["--graph-dim"];

function node(
  id: string,
  label: string,
  extra: Partial<GraphSuccess["graph"]["nodes"][number]> = {},
) {
  return { id, label, file_type: "code", community: 0, source_file: `src/${id}.ts`, ...extra };
}

/** N is the source of 2 links and the target of 3; one neighbour only through INFERRED. */
function doc(): GraphSuccess["graph"] {
  return {
    graph: { schema_version: 1, graphify_version: "0.9.120" },
    nodes: [
      node("n", "readArtifact", { source_location: "L42" }),
      node("a", "Alpha"),
      node("b", "Beta"),
      node("c", "Gamma"),
      node("d", "Delta"),
      node("i", "Inferred friend"),
      node("z", "Lonely", { community: 1 }),
      node("ext", "react", { source_file: "", file_type: "concept" }),
      node("nul", "nullLocated", { source_location: null }),
      node("emp", "emptyLocated", { source_location: "" }),
      node("abs", "absentLocated"),
    ],
    links: [
      { source: "n", target: "a", relation: "imports", confidence: "EXTRACTED" }, // l0 out
      { source: "n", target: "b", relation: "calls", confidence: "EXTRACTED" }, // l1 out
      { source: "c", target: "n", relation: "calls", confidence: "EXTRACTED" }, // l2 in
      { source: "d", target: "n", relation: "uses", confidence: "EXTRACTED" }, // l3 in
      { source: "i", target: "n", relation: "calls", confidence: "INFERRED" }, // l4 in
      { source: "a", target: "b", relation: "uses", confidence: "EXTRACTED" }, // l5
    ],
  };
}

function data(graph = doc(), overrides: Partial<GraphSuccess> = {}): GraphSuccess {
  return {
    graph,
    report: "# Graph report\n\nHubs: readArtifact.",
    reportOmitted: null,
    sha: SHA,
    committedAt: "2026-11-30T08:15:00Z",
    ...overrides,
  };
}

function viewer(d = data()) {
  return render(
    <GraphViewer repoId="r1" fullName="llipe/riel" data={d} createWorker={() => null} />,
  );
}

const searchBox = () => screen.getByRole("combobox", { name: /search nodes/i });
const nodePanel = () => screen.queryByRole("region", { name: /node details/i });
const reportPanel = () => screen.queryByRole("region", { name: /graph report/i });

async function ready() {
  await waitFor(() => expect(sigmaInstances.length).toBeGreaterThan(0));
}

function searchAndPick(query: string) {
  fireEvent.change(searchBox(), { target: { value: query } });
  fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
  fireEvent.keyDown(searchBox(), { key: "Enter" });
}

beforeEach(() => {
  sigmaInstances.length = 0;
  clearPositionCache();
  setGraphTokens();
});

describe("RKV TC-228-05 `/` and search select a node", () => {
  it("RKV TC-228-05 `/` from the page moves focus to search; Enter on a result focuses the node", async () => {
    viewer();
    await ready();
    const notCancelled = fireEvent.keyDown(document.body, { key: "/" });
    expect(notCancelled).toBe(false);
    expect(document.activeElement).toBe(searchBox());
    searchAndPick("read");
    expect(nodePanel()).not.toBeNull();
    expect(within(nodePanel()!).getByRole("heading", { name: "readArtifact" })).toBeInTheDocument();
    expect(reportPanel()).toBeNull();
  });

  it("RKV TC-228-05 `/` inside another field is left alone", async () => {
    viewer();
    const other = document.createElement("textarea");
    document.body.appendChild(other);
    other.focus();
    expect(fireEvent.keyDown(other, { key: "/" })).toBe(true);
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

describe("RKV TC-228-11 focus highlights the neighbourhood; Esc clears", () => {
  it("RKV TC-228-11 node and 1-hop neighbours take --graph-focus, the rest --graph-dim", async () => {
    viewer();
    await ready();
    searchAndPick("readArtifact");
    for (const k of ["n", "a", "b", "c", "d"]) expect(reducedNode(k).color, k).toBe(FOCUS);
    for (const k of ["i", "z", "ext"]) expect(reducedNode(k).color, k).toBe(DIM);
    expect(reducedNode("n").highlighted).toBe(true);
    expect(reducedEdge("l0").color).toBe(FOCUS);
    expect(reducedEdge("l5").color).toBe(DIM);
    expect(lastSigma().refresh).toHaveBeenCalled();
  });

  it("RKV TC-228-11 Esc restores every reducer output, empties the panel, focuses search", async () => {
    viewer();
    await ready();
    const before = Object.fromEntries(
      lastSigma()
        .graph.nodes()
        .map((k) => [k, reducedNode(k)]),
    );
    searchAndPick("readArtifact");
    fireEvent.keyDown(document.body, { key: "Escape" });
    for (const k of lastSigma().graph.nodes()) expect(reducedNode(k)).toEqual(before[k]);
    expect(nodePanel()).toBeNull();
    expect(reportPanel()).not.toBeNull();
    expect(document.activeElement).toBe(searchBox());
  });

  it("RKV TC-228-11 clicking a node on the canvas focuses it", async () => {
    viewer();
    await ready();
    act(() => lastSigma().handlers.clickNode!({ node: "c" }));
    expect(within(nodePanel()!).getByRole("heading", { name: "Gamma" })).toBeInTheDocument();
  });
});

describe("RKV TC-228-12 the neighbourhood follows the INFERRED toggle", () => {
  it("RKV TC-228-12 4 neighbours → 5 with the toggle on → 4 again; panel lists follow", async () => {
    viewer();
    await ready();
    searchAndPick("readArtifact");
    const toggle = screen.getByRole("switch", { name: /show inferred and ambiguous links/i });
    const incoming = () =>
      within(screen.getByRole("list", { name: /incoming/i })).getAllByRole("button").length;
    expect(incoming()).toBe(2);
    expect(reducedNode("i").color).toBe(DIM);
    fireEvent.click(toggle);
    await ready();
    expect(incoming()).toBe(3);
    expect(reducedNode("i").color).toBe(FOCUS);
    fireEvent.click(toggle);
    expect(incoming()).toBe(2);
  });
});

describe("RKV TC-228-13 an isolated node", () => {
  it("RKV TC-228-13 only the node is lit; both lists empty; the link renders", async () => {
    viewer();
    await ready();
    searchAndPick("Lonely");
    expect(reducedNode("z").color).toBe(FOCUS);
    for (const k of ["n", "a", "b"]) expect(reducedNode(k).color).toBe(DIM);
    expect(nodePanel()).toHaveTextContent("No incoming relations.");
    expect(nodePanel()).toHaveTextContent("No outgoing relations.");
    expect(within(nodePanel()!).getByRole("link", { name: /view source/i })).toHaveAttribute(
      "href",
      `https://github.com/llipe/riel/blob/${SHA}/src/z.ts`,
    );
  });
});

describe("RKV TC-228-14 direction in the full viewer (D-46)", () => {
  it("RKV TC-228-14 readArtifact: 2 outgoing, 2 incoming (EXTRACTED only by default)", async () => {
    viewer();
    await ready();
    searchAndPick("readArtifact");
    const names = (label: RegExp) =>
      within(screen.getByRole("list", { name: label }))
        .getAllByRole("button")
        .map((b) => b.textContent);
    expect(names(/outgoing/i)).toEqual(["imports Alpha", "calls Beta"]);
    expect(names(/incoming/i)).toEqual(["calls Gamma", "uses Delta"]);
    fireEvent.click(screen.getByRole("button", { name: "calls Gamma" }));
    expect(within(nodePanel()!).getByRole("heading", { name: "Gamma" })).toBeInTheDocument();
  });
});

describe("RKV TC-228-28 real-shaped nodes: external and unlocated", () => {
  it.each([
    ["react", null],
    ["nullLocated", `https://github.com/llipe/riel/blob/${SHA}/src/nul.ts`],
    ["emptyLocated", `https://github.com/llipe/riel/blob/${SHA}/src/emp.ts`],
    ["absentLocated", `https://github.com/llipe/riel/blob/${SHA}/src/abs.ts`],
  ])("RKV TC-228-28 %s renders and follows the link rule", async (label, href) => {
    viewer();
    await ready();
    searchAndPick(label);
    const panel = nodePanel()!;
    expect(within(panel).getByRole("heading", { name: label })).toBeInTheDocument();
    const link = within(panel).queryByRole("link");
    if (href === null) {
      expect(link).toBeNull();
      expect(panel).toHaveTextContent("This node has no source file in the repository.");
    } else {
      expect(link).toHaveAttribute("href", href);
    }
  });
});

describe("RKV TC-228-06 a search hit inside a collapsed community", () => {
  it("RKV TC-228-06 n1501: the community expands and the node is focused", async () => {
    const big = genSized(521_501, 1_501);
    const target = big.nodes[1_400]!;
    target.label = "needle-target-label";
    viewer(data(big as GraphSuccess["graph"]));
    await ready();
    expect(lastSigma().graph.hasNode(target.id)).toBe(false);
    searchAndPick("needle-target");
    await waitFor(() => expect(lastSigma().graph.hasNode(target.id)).toBe(true));
    expect(lastSigma().graph.hasNode(communityKey(target.community))).toBe(false);
    expect(reducedNode(target.id).color).toBe(FOCUS);
    expect(
      within(nodePanel()!).getByRole("heading", { name: "needle-target-label" }),
    ).toBeInTheDocument();
  });
});

describe("RKV TC-228-08 a filter that hides the focused node clears the focus", () => {
  it("RKV TC-228-08 deselecting concept while `react` is focused brings the report back", async () => {
    viewer();
    await ready();
    searchAndPick("react");
    expect(nodePanel()).not.toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "concept" }));
    expect(nodePanel()).toBeNull();
    expect(reportPanel()).not.toBeNull();
    await waitFor(() => expect(lastSigma().graph.hasNode("ext")).toBe(false));
  });

  it("RKV TC-228-08 the default canvas has no INFERRED link; the toggle adds it", async () => {
    viewer();
    await ready();
    expect(lastSigma().graph.hasEdge("l4")).toBe(false);
    fireEvent.click(screen.getByRole("switch", { name: /show inferred and ambiguous links/i }));
    await waitFor(() => expect(lastSigma().graph.hasEdge("l4")).toBe(true));
  });
});

describe("RKV TC-228-18 the report shows only while nothing is focused", () => {
  it("RKV TC-228-18 report → node → Esc → report", async () => {
    viewer();
    await ready();
    expect(
      within(reportPanel()!).getByRole("heading", { name: "Graph report" }),
    ).toBeInTheDocument();
    searchAndPick("Alpha");
    expect(reportPanel()).toBeNull();
    fireEvent.keyDown(searchBox(), { key: "Escape" });
    expect(reportPanel()).not.toBeNull();
  });

  it.each([
    [null, "This repository has no graph report"],
    ["too_large", "The graph report is too large to show."],
    ["upstream_error", "The graph report could not be read. Try again later."],
  ] as const)(
    "RKV TC-228-22 reportOmitted %s → its message, the graph still renders",
    async (omitted, text) => {
      viewer(data(doc(), { report: null, reportOmitted: omitted }));
      await ready();
      expect(reportPanel()).toHaveTextContent(text);
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );
});

describe("RKV TC-228-23 keyboard order and names", () => {
  it("RKV TC-228-23 search → File type → Relation → switch → Group by community → side panel", async () => {
    viewer();
    await ready();
    searchAndPick("readArtifact");
    const order = [
      searchBox(),
      screen.getByText(/^File type/, { selector: "summary" }),
      screen.getByText(/^Relation/, { selector: "summary" }),
      screen.getByRole("switch", { name: /show inferred and ambiguous links/i }),
      screen.getByRole("button", { name: /group by community/i }),
      within(nodePanel()!).getByRole("link", { name: /view source/i }),
      within(nodePanel()!).getByRole("button", { name: "imports Alpha" }),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(
        order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING,
        `stop ${i}`,
      ).toBeTruthy();
    }
    for (const el of order) expect(el.getAttribute("tabindex")).not.toBe("-1");
  });

  it("RKV TC-228-23 the community list sits between the controls and the side panel", async () => {
    viewer(data(genSized(521_501, 1_501) as GraphSuccess["graph"]));
    await ready();
    const expandAll = screen.getByRole("button", { name: /expand all/i });
    const list = screen.getByRole("list", { name: /communities/i });
    const report = reportPanel()!;
    expect(expandAll.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("RKV TC-228-23 layout at the 1,024 px minimum (D-35, static CSS)", () => {
  const css = readFileSync(
    join(__dirname, "..", "..", "..", "components", "graph", "GraphViewer.module.css"),
    "utf8",
  );
  const rule = (selector: string) =>
    new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";

  it("RKV TC-228-23 the side column sits beside the canvas in a shrinkable grid", () => {
    expect(rule("body")).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s+\d+px/);
    expect(rule("side")).toMatch(/min-width:\s*0/);
    expect(rule("panel")).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule("panel")).toMatch(/overflow-y:\s*auto/);
  });
});

describe("RKV TC-228-08 focus and filter interplay", () => {
  const names = (label: RegExp) =>
    within(screen.getByRole("list", { name: label }))
      .queryAllByRole("button")
      .map((b) => b.textContent);

  it("RKV TC-228-08 deselecting a relation keeps the focus and shrinks both lists", async () => {
    viewer();
    await ready();
    searchAndPick("readArtifact");
    fireEvent.click(screen.getByRole("checkbox", { name: "calls" }));
    expect(within(nodePanel()!).getByRole("heading", { name: "readArtifact" })).toBeInTheDocument();
    expect(names(/outgoing/i)).toEqual(["imports Alpha"]);
    expect(names(/incoming/i)).toEqual(["uses Delta"]);
    await waitFor(() => expect(lastSigma().graph.hasEdge("l1")).toBe(false));
    for (const k of ["n", "a", "d"]) expect(reducedNode(k).color, k).toBe(FOCUS);
    for (const k of ["b", "c"]) expect(reducedNode(k).color, k).toBe(DIM);
  });

  it("RKV TC-228-08 hiding a neighbour's file_type keeps the focus and drops that neighbour", async () => {
    const g = doc();
    g.nodes[1] = { ...g.nodes[1]!, file_type: "rationale" }; // Alpha
    viewer(data(g));
    await ready();
    searchAndPick("readArtifact");
    expect(names(/outgoing/i)).toEqual(["imports Alpha", "calls Beta"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "rationale" }));
    expect(nodePanel()).not.toBeNull();
    expect(names(/outgoing/i)).toEqual(["calls Beta"]);
    await waitFor(() => expect(lastSigma().graph.hasNode("a")).toBe(false));
    expect(reducedNode("n").color).toBe(FOCUS);
  });

  it("RKV TC-228-08 a filter that clears the focus restores every reducer; re-selecting does not refocus", async () => {
    viewer();
    await ready();
    const before = Object.fromEntries(
      lastSigma()
        .graph.nodes()
        .filter((k) => k !== "ext")
        .map((k) => [k, reducedNode(k)]),
    );
    searchAndPick("react");
    expect(reducedNode("n").color).toBe(DIM);
    const concept = screen.getByRole("checkbox", { name: "concept" });
    fireEvent.click(concept);
    await waitFor(() => expect(lastSigma().graph.hasNode("ext")).toBe(false));
    for (const k of Object.keys(before)) expect(reducedNode(k), k).toEqual(before[k]);
    fireEvent.click(concept);
    await waitFor(() => expect(lastSigma().graph.hasNode("ext")).toBe(true));
    expect(nodePanel()).toBeNull();
    expect(reportPanel()).not.toBeNull();
    expect(reducedNode("ext").color).not.toBe(FOCUS);
  });

  it("RKV TC-228-08 a hidden node is not offered by search", async () => {
    viewer();
    await ready();
    fireEvent.click(screen.getByRole("checkbox", { name: "concept" }));
    fireEvent.change(searchBox(), { target: { value: "react" } });
    expect(screen.queryByRole("option", { name: "react" })).toBeNull();
    fireEvent.keyDown(searchBox(), { key: "ArrowDown" });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    expect(nodePanel()).toBeNull();
  });
});

describe("RKV TC-228-11 the Clear focus button", () => {
  it("RKV TC-228-11 Clear focus empties the panel, restores the reducers and focuses search", async () => {
    viewer();
    await ready();
    const before = reducedNode("z");
    searchAndPick("readArtifact");
    expect(reducedNode("z").color).toBe(DIM);
    fireEvent.click(within(nodePanel()!).getByRole("button", { name: "Clear focus" }));
    expect(nodePanel()).toBeNull();
    expect(reportPanel()).not.toBeNull();
    expect(reducedNode("z")).toEqual(before);
    expect(document.activeElement).toBe(searchBox());
  });
});

describe("RKV WC-03 collapsing the focused node's community moves focus to it (#593)", () => {
  /** Group the small graph, then focus Alpha (community 0), which expands community 0. */
  async function grouped() {
    viewer();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /group by community/i }));
    searchAndPick("Alpha");
    expect(within(nodePanel()!).getByRole("heading", { name: "Alpha" })).toBeInTheDocument();
  }
  const communityControl = (label: string) =>
    within(screen.getByRole("list", { name: /communities/i })).getByRole("button", {
      name: new RegExp(`^(Collapse|Expand) ${label} `),
    });

  it("RKV WC-03 clicking Collapse clears the node focus and keyboard focus lands on the community control", async () => {
    await grouped();
    const control = communityControl("readArtifact");
    expect(control).toHaveAttribute("aria-expanded", "true");
    searchBox().focus();
    fireEvent.click(control);
    expect(control).toHaveAttribute("aria-expanded", "false");
    expect(nodePanel()).toBeNull();
    expect(reportPanel()).not.toBeNull();
    expect(document.activeElement).toBe(control);
    await waitFor(() => expect(lastSigma().graph.hasNode(communityKey(0))).toBe(true));
    expect(reducedNode(communityKey(0)).color).not.toBe(FOCUS);
    expect(reducedNode(communityKey(0)).color).not.toBe(DIM);
  });

  it("RKV WC-03 Enter on the community control collapses it and keeps keyboard focus there", async () => {
    await grouped();
    const control = communityControl("readArtifact");
    searchBox().focus();
    fireEvent.keyDown(control, { key: "Enter" });
    expect(control).toHaveAttribute("aria-expanded", "false");
    expect(nodePanel()).toBeNull();
    expect(reportPanel()).not.toBeNull();
    expect(document.activeElement).toBe(control);
  });

  it("RKV WC-03 collapsing a different community leaves the focus unchanged", async () => {
    await grouped();
    const other = communityControl("Lonely");
    fireEvent.click(other);
    expect(other).toHaveAttribute("aria-expanded", "true");
    searchBox().focus();
    fireEvent.click(other);
    expect(other).toHaveAttribute("aria-expanded", "false");
    expect(within(nodePanel()!).getByRole("heading", { name: "Alpha" })).toBeInTheDocument();
    expect(document.activeElement).toBe(searchBox());
  });

  it("RKV WC-03 expanding again does not restore the old node focus", async () => {
    await grouped();
    const control = communityControl("readArtifact");
    searchBox().focus();
    fireEvent.click(control);
    expect(nodePanel()).toBeNull();
    fireEvent.click(control);
    expect(control).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(lastSigma().graph.hasNode("a")).toBe(true));
    expect(nodePanel()).toBeNull();
    expect(reportPanel()).not.toBeNull();
    expect(document.activeElement).toBe(control);
    expect(reducedNode("a").color).not.toBe(FOCUS);
  });
});
