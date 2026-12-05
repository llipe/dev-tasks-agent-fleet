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

/** Tags react-markdown may build from CommonMark, plus the panel's own wrappers. */
const ALLOWED_TAGS = new Set([
  "section",
  "div",
  "p",
  "span",
  "a",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "pre",
  "code",
  "em",
  "strong",
  "blockquote",
  "hr",
  "br",
]);
const ALLOWED_ATTRS = new Set(["class", "aria-label", "href", "target", "rel", "start"]);

/** Every element and attribute is allowlisted; every anchor is a safe new-tab link. */
function assertSafe(root: HTMLElement) {
  for (const el of [root, ...root.querySelectorAll("*")]) {
    expect(ALLOWED_TAGS.has(el.tagName.toLowerCase()), el.tagName).toBe(true);
    for (const attr of el.getAttributeNames()) {
      expect(ALLOWED_ATTRS.has(attr), `${el.tagName}[${attr}]`).toBe(true);
    }
  }
  for (const a of root.querySelectorAll("a")) {
    expect(a.getAttribute("href")).toMatch(/^(https?|mailto):/i);
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
  }
}

function hrefs(root: HTMLElement): string[] {
  return [...root.querySelectorAll("a")].map((a) => a.getAttribute("href")!);
}

describe("RKV TC-228-20 autolinks, references and obfuscated schemes", () => {
  it.each([
    ["<javascript:alert(1)>", "javascript:alert(1)"],
    ["<JAVASCRIPT:alert(1)>", "JAVASCRIPT:alert(1)"],
    ["<data:text/html,hi>", "data:text/html,hi"],
    ["<vbscript:msgbox>", "vbscript:msgbox"],
  ])("RKV TC-228-20 autolink %j is inert text", (md, text) => {
    render(<ReportPanel report={md} reportOmitted={null} />);
    assertSafe(panel());
    expect(hrefs(panel())).toEqual([]);
    expect(panel()).toHaveTextContent(text);
  });

  it("RKV TC-228-20 mailto and email autolinks are live, new-tab links", () => {
    render(
      <ReportPanel
        report={"<mailto:ops@example.com> and <dev@example.com>"}
        reportOmitted={null}
      />,
    );
    assertSafe(panel());
    expect(hrefs(panel())).toEqual(["mailto:ops@example.com", "mailto:dev@example.com"]);
  });

  it.each([
    "[x][r]\n\n[r]: javascript:alert(1)",
    "[x][r]\n\n[r]: data:text/html,hi",
    "[x](JaVaScRiPt:alert(1))",
    "[x](<javascript:alert(1)>)",
    "[x](java&#x09;script:alert(1))",
    "[x](&#x6A;avascript:alert(1))",
    "[x](%6Aavascript:alert(1))",
    "[x](//evil.example/p)",
    "[x](/absolute/path)",
    "[x](?q=1)",
  ])("RKV TC-228-20 %j renders x as inert text", (md) => {
    render(<ReportPanel report={md} reportOmitted={null} />);
    assertSafe(panel());
    expect(hrefs(panel())).toEqual([]);
    expect(screen.getByText("x", { selector: "span" })).toBeInTheDocument();
  });

  it("RKV TC-228-20 a reference to an https URL is live; the title is not carried over", () => {
    render(
      <ReportPanel
        report={'[x][r] and [y](https://y.example "t")\n\n[r]: https://ok.example'}
        reportOmitted={null}
      />,
    );
    assertSafe(panel());
    expect(hrefs(panel())).toEqual(["https://ok.example", "https://y.example"]);
  });
});

describe("RKV TC-228-19 raw HTML of every shape stays text", () => {
  it.each([
    '<a href="data:text/html,hi">d</a>',
    '<a href="https://ok.example" onclick="alert(1)">d</a>',
    "<div><img src=x onerror=alert(1)></div>",
    "<object data=x></object><embed src=x>",
    "<!-- <script>alert(1)</script> -->",
    '<form action="https://evil.example"><input name=p></form>',
    '<meta http-equiv="refresh" content="0;url=https://evil.example">',
    '<base href="https://evil.example/">',
    '<link rel="stylesheet" href="https://evil.example/x.css">',
    "<details open ontoggle=alert(1)>",
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    "<scr<script>ipt>alert(1)</script>",
  ])("RKV TC-228-19 %j builds no element", (md) => {
    render(<ReportPanel report={md} reportOmitted={null} />);
    assertSafe(panel());
    expect(hrefs(panel())).toEqual([]);
  });
});

describe("RKV TC-228-21 images show alt text only", () => {
  it.each([
    ["![alt](javascript:alert(1))", "alt"],
    ["![d](data:image/png;base64,AAAA)", "d"],
    ['![t](https://t.example/p.png "title")', "t"],
    ["![r][img]\n\n[img]: https://t.example/p.png", "r"],
  ])("RKV TC-228-21 %j → alt %j, no img, no URL in the DOM", (md, alt) => {
    render(<ReportPanel report={md} reportOmitted={null} />);
    assertSafe(panel());
    expect(panel().querySelector("img")).toBeNull();
    expect(panel()).toHaveTextContent(alt);
    expect(panel().innerHTML).not.toMatch(/t\.example|javascript:|data:/);
  });

  it("RKV TC-228-21 an image with an empty alt renders nothing", () => {
    render(
      <ReportPanel report={"before ![](https://t.example/p.png) after"} reportOmitted={null} />,
    );
    assertSafe(panel());
    expect(panel().querySelector("img")).toBeNull();
    expect(panel().innerHTML).not.toContain("t.example");
    expect(panel().textContent).toMatch(/before\s+after/);
  });

  it("RKV TC-228-21 an image inside a link: alt text inside a safe link, or inert", () => {
    render(
      <ReportPanel
        report={
          "[![ok](https://t.example/p.png)](https://ok.example)\n\n[![bad](https://t.example/p.png)](javascript:alert(1))"
        }
        reportOmitted={null}
      />,
    );
    assertSafe(panel());
    expect(panel().querySelector("img")).toBeNull();
    expect(hrefs(panel())).toEqual(["https://ok.example"]);
    expect(screen.getByRole("link", { name: "ok" })).toBeInTheDocument();
    expect(screen.getByText("bad").closest("a")).toBeNull();
  });
});
