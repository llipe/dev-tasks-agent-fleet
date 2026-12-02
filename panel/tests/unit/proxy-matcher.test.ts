import { beforeAll, describe, expect, it } from "vitest";

import { classifyRoute } from "@/lib/auth/route-policy";
import { config, PROXY_MATCHER } from "@/proxy";

import { compileProxyMatcher, extractProxyMatcher } from "../helpers/next-matcher";

/**
 * S-222 (#516) — the proxy matcher never skips `/api/**` (D-22, spec §7 gate layer 1).
 *
 * TC-222-01: the matcher table MT-01…MT-27 (test plan §4.7.1). "gated" means the
 * proxy RUNS for that path; "skipped" means Next serves it without the proxy.
 *
 * How the matcher is evaluated (and why it is faithful): `tests/helpers/next-matcher.ts`
 * reads `config` out of `proxy.ts` with Next's own SWC static extraction (what
 * `next build` reads — it never imports the file), compiles it with Next's
 * `getMiddlewareMatchers`, and evaluates it with Next's runtime
 * `getMiddlewareRouteMatcher`. No hand-written regex wrapping.
 *
 * The image-extension skip stays lowercase-only outside `/api/` (spec §7,
 * DF-19): an uppercase static image is gated, which fails safe.
 */

const SHA = "0123456789abcdef0123456789abcdef01234567";
const UUID = "11111111-2222-4333-8444-555555555555";
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz012345_-";

type Row = { id: string; paths: string[]; expected: "gated" | "skipped"; note: string };

const MATCHER_TABLE: Row[] = [
  { id: "MT-01", paths: ["/logo.svg"], expected: "skipped", note: "story AC" },
  { id: "MT-02", paths: ["/images/a.png"], expected: "skipped", note: "nested static image" },
  {
    id: "MT-03",
    paths: ["/a.jpg", "/a.jpeg", "/a.gif", "/a.webp", "/a.ico"],
    expected: "skipped",
    note: "every listed extension",
  },
  { id: "MT-04", paths: ["/_next/static/chunks/x.js"], expected: "skipped", note: "_next/static" },
  { id: "MT-05", paths: ["/_next/image"], expected: "skipped", note: "_next/image" },
  { id: "MT-06", paths: ["/favicon.ico"], expected: "skipped", note: "favicon" },
  { id: "MT-07", paths: ["/"], expected: "gated", note: "root page" },
  {
    id: "MT-08",
    paths: ["/repositories", `/repositories/${UUID}`],
    expected: "gated",
    note: "pages",
  },
  {
    id: "MT-09",
    paths: [`/api/repositories/x/field-guide/${SHA}/a.webp`],
    expected: "gated",
    note: "story AC",
  },
  {
    id: "MT-10",
    paths: [`/api/repositories/x/field-guide/${SHA}/arch.svg`],
    expected: "gated",
    note: "research risk 1",
  },
  {
    id: "MT-11",
    paths: [`/api/repositories/x/field-guide/${SHA}/screens/s.png`],
    expected: "gated",
    note: "nested",
  },
  {
    id: "MT-12",
    paths: [`/api/repositories/x/field-guide/${SHA}/favicon.ico`],
    expected: "gated",
    note: "favicon.ico skip is root-only",
  },
  {
    id: "MT-13",
    paths: [`/api/repositories/x/field-guide/${SHA}/index.html`],
    expected: "gated",
    note: "html",
  },
  { id: "MT-14", paths: [`/api/repositories/x/graph/${SHA}`], expected: "gated", note: "graph" },
  { id: "MT-15", paths: ["/api/a.png"], expected: "gated", note: "image directly under /api/" },
  {
    id: "MT-16",
    paths: [`/api/webhooks/${TOKEN}`],
    expected: "gated",
    note: "then `internal` class → handler (TC-222-02)",
  },
  {
    id: "MT-17",
    paths: [`/api/webhooks/${TOKEN}.png`],
    expected: "gated",
    note: "was skipped; outcome unchanged (TC-222-02)",
  },
  { id: "MT-18", paths: ["/api"], expected: "gated", note: "bare /api" },
  { id: "MT-19", paths: ["/api/"], expected: "gated", note: "trailing slash" },
  { id: "MT-20", paths: ["/api/x/A.PNG"], expected: "gated", note: "uppercase under /api/" },
  { id: "MT-21", paths: ["/logo.SVG"], expected: "gated", note: "lowercase-only skip, fails safe" },
  { id: "MT-22", paths: ["/apix/a.png"], expected: "skipped", note: "not under /api/" },
  { id: "MT-23", paths: ["/api.png"], expected: "skipped", note: "not under /api/" },
  { id: "MT-24", paths: ["/docs/api/a.png"], expected: "skipped", note: "`api` not at root" },
  {
    id: "MT-25",
    paths: ["/api/_next/static/x.png"],
    expected: "gated",
    note: "_next skip is root-only",
  },
  // MT-26 is expressed as a URL: Next hands the matcher the PATHNAME, never the
  // query, so the row resolves the URL the same way before matching.
  { id: "MT-26", paths: ["/logo.svg?v=1"], expected: "skipped", note: "matcher sees the pathname" },
  { id: "MT-27", paths: ["/Logo.PNG"], expected: "gated", note: "uppercase static image gated" },
];

/** The pathname Next matches against: the query string and fragment are dropped. */
function pathnameOf(pathOrUrl: string): string {
  return new URL(pathOrUrl, "https://panel.example.com").pathname;
}

let staticMatcher: unknown;
let isGated: (pathname: string) => boolean;

beforeAll(async () => {
  staticMatcher = await extractProxyMatcher();
  isGated = compileProxyMatcher(staticMatcher).isGated;
});

describe("proxy matcher — Next can read and compile it", () => {
  it("is statically extractable from proxy.ts and equals the imported config.matcher", () => {
    // If `config.matcher` referenced a variable, Next's static analysis would not
    // see it and the matcher would silently stop applying. Equality with the
    // runtime import proves the literal Next reads is the one the code exports.
    expect(staticMatcher).toEqual(config.matcher);
    expect(PROXY_MATCHER).toBe(config.matcher[0]);
  });

  it("compiles with Next's own compiler (SourceSchema + path-to-regexp)", () => {
    const { matchers } = compileProxyMatcher(staticMatcher);
    expect(matchers).toHaveLength(1);
    expect(typeof matchers[0]?.regexp).toBe("string");
  });
});

describe("proxy matcher — path table MT-01…MT-27 (TC-222-01, AC1, AC2)", () => {
  it("has at least ten rows (AC2)", () => {
    expect(MATCHER_TABLE.length).toBeGreaterThanOrEqual(10);
  });

  for (const row of MATCHER_TABLE) {
    for (const path of row.paths) {
      it(`${row.id} ${path} → ${row.expected} (${row.note})`, () => {
        expect(isGated(pathnameOf(path))).toBe(row.expected === "gated");
      });
    }
  }
});

describe("TC-222-05 the new routes classify as `api` (401 on denial, never a redirect)", () => {
  it.each([
    `/api/repositories/${UUID}/field-guide/${SHA}/a.webp`,
    `/api/repositories/${UUID}/field-guide/${SHA}/index.html`,
    `/api/repositories/${UUID}/graph/${SHA}`,
  ])("%s → api", (path) => {
    expect(classifyRoute(path)).toBe("api");
  });
});
