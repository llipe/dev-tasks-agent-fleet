import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReportPanel } from "@/components/graph/ReportPanel";

import { mulberry32, testSeed } from "../../helpers/prng";

/**
 * RT-13 (S-228, #522): the report renderer over seeded hostile Markdown (test
 * plan §9). Seed 522004; replay with
 * `TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/component/graph/report.property.test.tsx -t "RT-13"`.
 *
 * Documents mix ordinary Markdown with raw `script`, `iframe`, `object`,
 * `embed`, `style`, `svg onload`, `img onerror`, entity-encoded
 * `&#106;avascript:` links, `javascript:`/`data:`/`vbscript:` link and image
 * URLs, unclosed and nested tags and HTML comments. Properties: no `script`,
 * `iframe`, `object`, `embed`, `style`, `svg` or `img` element; no attribute
 * starting `on`; every `href` is `http:`, `https:` or `mailto:`; every anchor
 * has `target="_blank"` and `rel="noopener noreferrer"`; render never throws.
 *
 * Iterations: the plan's 2,000 (about 1.9 s locally; each is a full jsdom
 * render, unmounted before the next). `RT13_ITERATIONS` overrides.
 */

const SEED = testSeed(522_004);
const ITERATIONS = Number(process.env.RT13_ITERATIONS ?? 2_000);
const RT13_TIMEOUT_MS = 60_000;

const HOSTILE = [
  "<script>alert(1)</script>",
  "<script src=//evil.example/x.js>",
  '<iframe src="https://evil.example"></iframe>',
  '<object data="x.swf"></object>',
  '<embed src="x.swf">',
  "<style>*{display:none}</style>",
  "<svg onload=alert(1)>",
  "<img src=x onerror=alert(1)>",
  "[x](&#106;avascript:alert(1))",
  "[x](javascript:alert(1))",
  "[x](JaVaScRiPt:alert(1))",
  "[x](data:text/html;base64,PHNjcmlwdD4=)",
  "[x](vbscript:msgbox(1))",
  "![x](javascript:alert(1))",
  "![x](data:image/png;base64,AAAA)",
  "![x](https://tracker.example/p.png)",
  "<div><p><b>unclosed",
  "<a href=javascript:alert(1)>a</a>",
  "<!-- comment --><script>",
  "<details open ontoggle=alert(1)>",
  '<a href="https://ok.example" onclick="alert(1)">ok</a>',
];

const ORDINARY = [
  "# Title",
  "## Section",
  "- item",
  "1. step",
  "`code`",
  "```\nblock\n```",
  "> quote",
  "[ok](https://ok.example)",
  "<https://auto.example>",
  "[mail](mailto:a@b.example)",
  "plain text with *emphasis*",
  "",
];

function doc(rng: () => number): string {
  const lines: string[] = [];
  const n = 1 + Math.floor(rng() * 12);
  for (let i = 0; i < n; i++) {
    const pool = rng() < 0.5 ? HOSTILE : ORDINARY;
    const a = pool[Math.floor(rng() * pool.length)]!;
    lines.push(rng() < 0.3 ? `${a} ${HOSTILE[Math.floor(rng() * HOSTILE.length)]!}` : a);
  }
  return lines.join(rng() < 0.5 ? "\n" : "\n\n");
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RKV RT-13 report sanitisation (seed 522004)", () => {
  it(
    "RKV RT-13 hostile Markdown never yields active elements, handlers or unsafe URLs",
    () => {
      const alertSpy = vi.fn();
      vi.stubGlobal("alert", alertSpy);
      const rng = mulberry32(SEED);
      for (let it = 0; it < ITERATIONS; it++) {
        const md = doc(rng);
        const context = `seed ${SEED}, iteration ${it}: ${JSON.stringify(md)}`;
        const { container, unmount } = render(<ReportPanel report={md} reportOmitted={null} />);
        expect(
          container.querySelector("script, iframe, object, embed, style, svg, img"),
          context,
        ).toBeNull();
        for (const el of container.querySelectorAll("*")) {
          for (const attr of el.getAttributeNames()) {
            expect(attr.startsWith("on"), context).toBe(false);
          }
          const href = el.getAttribute("href");
          if (href !== null) expect(href, context).toMatch(/^(https?|mailto):/i);
          expect(el.hasAttribute("src"), context).toBe(false);
        }
        for (const a of container.querySelectorAll("a")) {
          expect(a.getAttribute("target"), context).toBe("_blank");
          expect(a.getAttribute("rel"), context).toBe("noopener noreferrer");
        }
        unmount();
      }
      expect(alertSpy).not.toHaveBeenCalled();
    },
    RT13_TIMEOUT_MS,
  );
});
