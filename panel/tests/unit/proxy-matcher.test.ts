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

/**
 * S-223 (#517) — TC-223-40: the D-38 capability exemption (spec §12.1). The proxy
 * skips ONLY `^/api/repositories/<36 of [0-9a-f-]>/field-guide/<40 lowercase hex>/~cap\.`;
 * the route then authorises by capability or session. Every near miss stays gated, and
 * MT-09…MT-14 above are unchanged.
 */
const CAP = "1796126400.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE";
const FG = `/api/repositories/${UUID}/field-guide/${SHA}`;
const LETTER_UUID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";

const CAPABILITY_TABLE: Row[] = [
  {
    id: "CAP-01",
    paths: [`${FG}/~cap.${CAP}/index.html`],
    expected: "skipped",
    note: "frame document",
  },
  { id: "CAP-02", paths: [`${FG}/~cap.${CAP}/a.webp`], expected: "skipped", note: "image asset" },
  {
    id: "CAP-03",
    paths: [`${FG}/~cap.${CAP}/screens/s.png`, `${FG}/~cap.${CAP}/fonts/a.woff2`],
    expected: "skipped",
    note: "nested assets",
  },
  {
    id: "CAP-04",
    paths: [`${FG}/~cap.x/index.html`, `${FG}/~cap.`],
    expected: "skipped",
    note: "any token: the route verifies it",
  },
  {
    id: "CAP-05",
    paths: [`${FG}/index.html`, `${FG}/a.webp`],
    expected: "gated",
    note: "no capability (MT-13, MT-09 shape)",
  },
  {
    id: "CAP-06",
    paths: [`/api/repositories/${UUID}/graph/${SHA}`],
    expected: "gated",
    note: "graph route",
  },
  {
    id: "CAP-07",
    paths: [
      `${FG}/~CAP.${CAP}/index.html`,
      `${FG}/~capx/index.html`,
      `${FG}/cap.${CAP}/index.html`,
    ],
    expected: "gated",
    note: "prefix is exact and lower-case",
  },
  {
    id: "CAP-08",
    paths: [`${FG}/screens/~cap.${CAP}/a.webp`, `${FG}/%7Ecap.${CAP}/a.webp`],
    expected: "gated",
    note: "only the first segment; no encoded tilde",
  },
  {
    id: "CAP-09",
    paths: [
      `/api/repositories/${LETTER_UUID.toUpperCase()}/field-guide/${SHA}/~cap.${CAP}/index.html`,
      `/api/repositories/${UUID}/field-guide/${SHA.toUpperCase()}/~cap.${CAP}/index.html`,
      `/api/repositories/${UUID.slice(1)}/field-guide/${SHA}/~cap.${CAP}/index.html`,
      `/api/repositories/${UUID}/field-guide/${SHA.slice(1)}/~cap.${CAP}/index.html`,
      `/api/repositories/${UUID}x/field-guide/${SHA}/~cap.${CAP}/index.html`,
      `/api/repositories/x/field-guide/${SHA}/~cap.${CAP}/index.html`,
    ],
    expected: "gated",
    note: "id and sha shape exact (lower-case, 36/40 characters)",
  },
  {
    id: "CAP-10",
    paths: [
      `/api/repositories/${UUID}/graph/${SHA}/~cap.${CAP}/index.html`,
      `/api/repositories/${UUID}/field-guidex/${SHA}/~cap.${CAP}/index.html`,
      `/api/runs/${UUID}/field-guide/${SHA}/~cap.${CAP}/index.html`,
      `/x/api/repositories/${UUID}/field-guide/${SHA}/~cap.${CAP}/index.html`,
      `/API/repositories/${UUID}/field-guide/${SHA}/~cap.${CAP}/index.html`,
      `//api/repositories/${UUID}/field-guide/${SHA}/~cap.${CAP}/index.html`,
    ],
    expected: "gated",
    note: "other routes and prefixes keep the gate",
  },
];

describe("TC-223-40 capability exemption (D-38, spec §12.1)", () => {
  for (const row of CAPABILITY_TABLE) {
    for (const path of row.paths) {
      it(`${row.id} ${path.replace(UUID, "<uuid>").replace(SHA, "<sha>").replace(CAP, "<cap>")} → ${row.expected} (${row.note})`, () => {
        expect(isGated(path)).toBe(row.expected === "gated");
      });
    }
  }

  it("the source carries the exact D-38 exemption pattern", () => {
    expect(PROXY_MATCHER).toContain(
      "api/repositories/[0-9a-f-]{36}/field-guide/[0-9a-f]{40}/~cap\\.",
    );
  });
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

/**
 * Control-tower S-225 (#493) — the proxy matcher, evaluated the way Next 16
 * evaluates it (PRD AC-23, ADR-008, D-27; verifier Wave A rollup W-1).
 *
 * The matcher decides whether `proxy.ts` — the panel's ONLY authorization
 * chokepoint — runs at all. A path the matcher skips is never gated, so a route
 * handler without its own session check is served to anyone. These rows came
 * from the control-tower line of work (merged from `main`); they run against the
 * same Next-compiled matcher as the tables above (`isGated`).
 */
function gated(pathname: string): boolean {
  return isGated(pathname);
}

describe("proxy matcher — every /api/** path is gated whatever its suffix (control-tower S-225, PRD AC-23)", () => {
  it.each([
    // The W-1 case: a registered repository whose name ends in an image extension.
    "/api/tower/repositories/acme/icons.svg",
    "/api/tower/repositories/acme/x.png",
    "/api/tower/repositories/acme/x.jpg",
    "/api/tower/repositories/acme/x.jpeg",
    "/api/tower/repositories/acme/x.gif",
    "/api/tower/repositories/acme/x.webp",
    "/api/tower/repositories/acme/x.ico",
    "/api/tower/repositories/e2e/icons.svg",
    "/api/tower/repositories/icons.svg/console",
    "/api/runs/a.ico",
    "/api/runs/a.svg/events/stream",
    "/api/favicon.ico",
    "/api/_next/static/x.png",
    "/api/x.png",
  ])("gates %s", (pathname) => {
    expect(gated(pathname)).toBe(true);
  });

  it.each([
    "/api",
    "/api/tower/repositories",
    "/api/tower/repositories/acme/console",
    "/api/tower/ingest",
    "/api/runs/z/events/stream",
    "/api/internal/fire-due-schedules",
  ])("still gates %s", (pathname) => {
    expect(gated(pathname)).toBe(true);
  });

  it("still gates pages", () => {
    expect(gated("/")).toBe(true);
    expect(gated("/tower")).toBe(true);
    expect(gated("/agents/x")).toBe(true);
    expect(gated("/runs/y")).toBe(true);
    expect(gated("/login")).toBe(true); // matched, then short-circuited as public
  });
});

describe("proxy matcher — static assets outside /api are still not gated (control-tower S-225)", () => {
  it.each([
    "/_next/static/chunks/main.js",
    "/_next/static/media/logo.svg",
    "/_next/image",
    "/favicon.ico",
    "/logo.svg",
    "/brand.png",
    "/photo.jpg",
    "/photo.jpeg",
    "/anim.gif",
    "/icon.webp",
    "/icons/sprite.svg",
  ])("does not gate %s", (pathname) => {
    expect(gated(pathname)).toBe(false);
  });

  it("does not gate a path that only starts with the letters 'api' but is not under /api/", () => {
    expect(gated("/apidocs.png")).toBe(false);
    expect(gated("/api-logo.svg")).toBe(false);
  });
});

describe("proxy matcher — the capability prefix is the only /api/** path skipped (merge of S-222/D-38 and control-tower S-225)", () => {
  it("has no catch-all `/api/:path*` entry, which would re-gate the D-38 capability prefix", () => {
    expect(config.matcher).toHaveLength(1);
    expect(config.matcher).not.toContain("/api/:path*");
  });

  it("a tower path with a capability-looking segment stays gated", () => {
    expect(gated(`/api/tower/repositories/acme/~cap.${CAP}/index.html`)).toBe(true);
  });
});
