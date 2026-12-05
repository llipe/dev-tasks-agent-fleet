import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReportPanel } from "@/components/graph/ReportPanel";

/**
 * S-228 (#522) — the graph report side panel (Layer 2, jsdom; story AC5;
 * FR-20; D-41; spec §8.5 "Report"; DF-32 pinned here).
 *
 * Pinned rules:
 *   - `GRAPH_REPORT.md` renders through react-markdown (CommonMark, no GFM:
 *     a pipe table stays paragraph text);
 *   - raw HTML in the report renders as text, never as an element;
 *   - a link keeps its `href` only for `http:`, `https:` and `mailto:`
 *     (case-insensitive) and then opens with `target="_blank"
 *     rel="noopener noreferrer"`; any other scheme or a relative link renders
 *     as inert text with no anchor;
 *   - a Markdown image never becomes an element: its alt text is shown
 *     instead, so the report cannot make the browser call another host;
 *   - `report: null` says why from `reportOmitted`, one message each.
 *
 * RKV TC-228-18, -19, -20, -21, -22, -29.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

const panel = () => screen.getByRole("region", { name: /graph report/i });

describe("RKV TC-228-18 Markdown renders", () => {
  const md = [
    "# Graph report",
    "",
    "## Hubs",
    "",
    "- one",
    "- two",
    "",
    "1. first",
    "",
    "```",
    "const x = 1;",
    "```",
    "",
    "Inline `code` and [a link](https://example.com/x).",
    "",
    "| a | b |",
    "| - | - |",
    "| 1 | 2 |",
  ].join("\n");

  it("RKV TC-228-18 headings, lists, code and links become elements", () => {
    render(<ReportPanel report={md} reportOmitted={null} />);
    expect(screen.getByRole("heading", { name: "Graph report" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Hubs" })).toBeInTheDocument();
    expect(panel().querySelectorAll("ul > li")).toHaveLength(2);
    expect(panel().querySelectorAll("ol > li")).toHaveLength(1);
    expect(panel().querySelector("pre code")?.textContent).toContain("const x = 1;");
    expect(screen.getByRole("link", { name: "a link" })).toHaveAttribute(
      "href",
      "https://example.com/x",
    );
  });

  it("RKV TC-228-18 no GFM: a pipe table is not a table element", () => {
    render(<ReportPanel report={md} reportOmitted={null} />);
    expect(panel().querySelector("table")).toBeNull();
    expect(panel().textContent).toContain("| a | b |");
  });
});

describe("RKV TC-228-19 raw HTML renders as text", () => {
  const hostile = [
    "<script>alert(1)</script>",
    "",
    '<img src=x onerror="alert(1)">',
    "",
    '<iframe src="https://evil.example"></iframe>',
    "",
    "<style>body{display:none}</style>",
    "",
    "<svg onload=alert(1)></svg>",
    "",
    'Inline <a href="javascript:alert(1)">x</a> and <b onclick="alert(1)">bold</b>.',
  ].join("\n");

  it("RKV TC-228-19 no element from raw HTML, no on* attribute, alert never called", () => {
    const alertSpy = vi.fn();
    vi.stubGlobal("alert", alertSpy);
    render(<ReportPanel report={hostile} reportOmitted={null} />);
    const root = panel();
    expect(root.querySelector("script, img, iframe, style, svg, a, b")).toBeNull();
    for (const el of root.querySelectorAll("*")) {
      for (const attr of el.getAttributeNames()) expect(attr.startsWith("on")).toBe(false);
    }
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("RKV TC-228-19 a <script> in the report is shown as its text", () => {
    render(<ReportPanel report={"<script>alert(1)</script>"} reportOmitted={null} />);
    expect(panel().textContent).toContain("<script>alert(1)</script>");
    expect(document.querySelector("script")).toBeNull();
  });
});

describe("RKV TC-228-20 report links", () => {
  const md = [
    "[a](https://x.example)",
    "[b](javascript:alert(1))",
    "[c](data:text/html,hi)",
    "[d](./other.md)",
    "<https://y.example>",
    "[e](HTTP://Z.EXAMPLE/p)",
    "[f](mailto:ops@example.com)",
    "[g](vbscript:msgbox)",
    "[h](&#106;avascript:alert(1))",
    "[i](#section)",
  ].join("\n\n");

  it("RKV TC-228-20 http(s) and mailto links open in a new tab with noopener noreferrer", () => {
    render(<ReportPanel report={md} reportOmitted={null} />);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://x.example",
      "https://y.example",
      "HTTP://Z.EXAMPLE/p",
      "mailto:ops@example.com",
    ]);
    for (const a of links) {
      expect(a).toHaveAttribute("target", "_blank");
      expect(a).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("RKV TC-228-20 javascript:, data:, vbscript:, encoded and relative links are inert text", () => {
    render(<ReportPanel report={md} reportOmitted={null} />);
    for (const text of ["b", "c", "d", "g", "h", "i"]) {
      const el = screen.getByText(text, { selector: "span" });
      expect(el.closest("a")).toBeNull();
      expect(el).not.toHaveAttribute("href");
    }
    for (const a of panel().querySelectorAll("a")) {
      expect(a.getAttribute("href")).toMatch(/^(https?|mailto):/i);
    }
  });
});

describe("RKV TC-228-21 Markdown images never load", () => {
  it("RKV TC-228-21 an image becomes its alt text, no img element", () => {
    render(
      <ReportPanel
        report={"![tracker pixel](https://tracker.example/p.png)"}
        reportOmitted={null}
      />,
    );
    expect(panel().querySelector("img")).toBeNull();
    expect(panel().textContent).toContain("tracker pixel");
    expect(panel().innerHTML).not.toContain("tracker.example");
  });
});

describe("RKV TC-228-22 / TC-228-29 report: null says why (D-41)", () => {
  it("RKV TC-228-22 reportOmitted null → no report in the repository", () => {
    render(<ReportPanel report={null} reportOmitted={null} />);
    expect(panel()).toHaveTextContent(
      "This repository has no graph report (docs/graph/GRAPH_REPORT.md).",
    );
  });

  it("RKV TC-228-22 too_large → too large to show", () => {
    render(<ReportPanel report={null} reportOmitted="too_large" />);
    expect(panel()).toHaveTextContent("The graph report is too large to show.");
  });

  it("RKV TC-228-29 upstream_error → could not be read, try again later; not an error state", () => {
    render(<ReportPanel report={null} reportOmitted="upstream_error" />);
    expect(panel()).toHaveTextContent("The graph report could not be read. Try again later.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector("[data-variant]")).toBeNull();
  });

  it("RKV TC-228-22 the three messages are distinct", () => {
    const texts = ([null, "too_large", "upstream_error"] as const).map((omitted) => {
      const { unmount } = render(<ReportPanel report={null} reportOmitted={omitted} />);
      const t = panel().textContent;
      unmount();
      return t;
    });
    expect(new Set(texts).size).toBe(3);
  });
});
