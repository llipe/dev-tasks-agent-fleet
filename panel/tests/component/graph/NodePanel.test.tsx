import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NodePanel, type NodePanelProps } from "@/components/graph/NodePanel";

/**
 * S-228 (#522) — the focused node's side panel (Layer 2, jsdom; story AC4;
 * FR-18, AC-7; spec §8.5 "Focus", "Source link rule"; OI-03, G-33; DF-28).
 *
 * Pinned wording: headings "Incoming" and "Outgoing" with their counts; an
 * empty list reads "No incoming relations." / "No outgoing relations."; an
 * external node reads "This node has no source file in the repository."; the
 * source link reads "View source on GitHub". Each relation is a button
 * "{relation} {neighbour label}", with " ({confidence})" when the confidence
 * is not EXTRACTED; activating it focuses that neighbour.
 *
 * RKV TC-228-13, -14, -17, -26 (panel text), -27 (panel link).
 */

const SHA = "0123456789abcdef0123456789abcdef01234567";

function props(overrides: Partial<NodePanelProps> = {}): NodePanelProps {
  return {
    fullName: "llipe/riel",
    sha: SHA,
    node: {
      id: "n",
      label: "readArtifact",
      file_type: "code",
      source_file: "panel/lib/x.ts",
      source_location: "L42",
    },
    incoming: [],
    outgoing: [],
    onFocusNode: vi.fn(),
    onClear: vi.fn(),
    ...overrides,
  };
}

const region = () => screen.getByRole("region", { name: /node details/i });

describe("RKV TC-228-14 incoming and outgoing as text", () => {
  const incoming = [
    { edge: "l1", relation: "calls", confidence: "EXTRACTED", neighbour: "a", neighbourLabel: "A" },
    {
      edge: "l2",
      relation: "imports",
      confidence: "INFERRED",
      neighbour: "b",
      neighbourLabel: "B",
    },
    { edge: "l3", relation: "uses", confidence: "AMBIGUOUS", neighbour: "c", neighbourLabel: "C" },
  ];
  const outgoing = [
    { edge: "l4", relation: "calls", confidence: "EXTRACTED", neighbour: "d", neighbourLabel: "D" },
    {
      edge: "l5",
      relation: "imports",
      confidence: "EXTRACTED",
      neighbour: "e",
      neighbourLabel: "E",
    },
  ];

  it("RKV TC-228-14 3 incoming and 2 outgoing, relation, label and non-EXTRACTED confidence", () => {
    render(<NodePanel {...props({ incoming, outgoing })} />);
    expect(screen.getByRole("heading", { name: "readArtifact" })).toBeInTheDocument();
    const inList = screen.getByRole("list", { name: /incoming/i });
    const outList = screen.getByRole("list", { name: /outgoing/i });
    expect(
      within(inList)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["calls A", "imports B (INFERRED)", "uses C (AMBIGUOUS)"]);
    expect(
      within(outList)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["calls D", "imports E"]);
    expect(screen.getByRole("heading", { name: "Incoming (3)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Outgoing (2)" })).toBeInTheDocument();
  });

  it("RKV TC-228-14 a neighbour button focuses that neighbour", () => {
    const p = props({ incoming, outgoing });
    render(<NodePanel {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "imports E" }));
    expect(p.onFocusNode).toHaveBeenCalledWith("e");
  });

  it("RKV TC-228-14 Clear focus calls onClear", () => {
    const p = props();
    render(<NodePanel {...p} />);
    fireEvent.click(screen.getByRole("button", { name: /clear focus/i }));
    expect(p.onClear).toHaveBeenCalled();
  });
});

describe("RKV TC-228-13 a node with no neighbours", () => {
  it("RKV TC-228-13 both lists say so; the source link still renders", () => {
    render(<NodePanel {...props()} />);
    expect(region()).toHaveTextContent("No incoming relations.");
    expect(region()).toHaveTextContent("No outgoing relations.");
    expect(screen.getByRole("link", { name: /view source on github/i })).toHaveAttribute(
      "href",
      `https://github.com/llipe/riel/blob/${SHA}/panel/lib/x.ts#L42`,
    );
  });
});

describe("RKV TC-228-26 / -27 the link rule in the panel (OI-03, G-33)", () => {
  it("RKV TC-228-26 an external node: no link, the panel says why", () => {
    render(<NodePanel {...props({ node: { ...props().node, source_file: "" } })} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(region()).toHaveTextContent("This node has no source file in the repository.");
  });

  it.each([[null], [""], ["L0"], ["L12-L20"]])(
    "RKV TC-228-27 source_location %j → the link without an anchor",
    (loc) => {
      render(<NodePanel {...props({ node: { ...props().node, source_location: loc } })} />);
      expect(screen.getByRole("link", { name: /view source on github/i })).toHaveAttribute(
        "href",
        `https://github.com/llipe/riel/blob/${SHA}/panel/lib/x.ts`,
      );
    },
  );
});

describe("RKV TC-228-17 hostile source_file values stay on github.com", () => {
  it.each(["https://evil.example/x", "javascript:alert(1)", "//evil.example/x"])(
    "RKV TC-228-17 %j",
    (file) => {
      render(<NodePanel {...props({ node: { ...props().node, source_file: file } })} />);
      const a = screen.getByRole("link", { name: /view source on github/i });
      const url = new URL(a.getAttribute("href")!);
      expect(url.origin).toBe("https://github.com");
      expect(url.pathname.startsWith(`/llipe/riel/blob/${SHA}/`)).toBe(true);
      expect(a).toHaveAttribute("target", "_blank");
      expect(a.getAttribute("rel")?.split(/\s+/)).toEqual(
        expect.arrayContaining(["noopener", "noreferrer"]),
      );
    },
  );

  it.each([
    "%2e%2e/%2e%2e/x",
    "..\\..\\x",
    "\\\\evil.example\\x",
    "JaVaScRiPt:alert(1)",
    "data:text/html,hi",
    "a\r\nb#c?d",
  ])("RKV TC-228-17 %j: the parser keeps the href as built, under the blob prefix", (file) => {
    render(<NodePanel {...props({ node: { ...props().node, source_file: file } })} />);
    const href = screen.getByRole("link", { name: /view source on github/i }).getAttribute("href")!;
    const url = new URL(href);
    expect(url.href).toBe(href);
    expect(url.origin).toBe("https://github.com");
    expect(url.pathname.startsWith(`/llipe/riel/blob/${SHA}/`)).toBe(true);
    expect(url.search).toBe("");
  });

  it.each(["../x", "a/../../x"])("RKV TC-228-17 %j: no link at all", (file) => {
    render(<NodePanel {...props({ node: { ...props().node, source_file: file } })} />);
    expect(screen.queryByRole("link", { name: /view source on github/i })).toBeNull();
  });

  it("RKV TC-228-17 hostile labels render as text", () => {
    render(
      <NodePanel
        {...props({
          node: { ...props().node, label: "<img src=x onerror=alert(1)>" },
          incoming: [
            {
              edge: "l1",
              relation: "<script>",
              confidence: "EXTRACTED",
              neighbour: "a",
              neighbourLabel: "<b>x</b>",
            },
          ],
        })}
      />,
    );
    expect(region().querySelector("img, script, b")).toBeNull();
    expect(region()).toHaveTextContent("<img src=x onerror=alert(1)>");
  });
});
