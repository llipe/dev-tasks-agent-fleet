import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * S-227 (#521) — static scans of the graph viewer's source (L1; D-26, FR-16,
 * FR-21).
 *
 *   TC-227-02  `GraphViewer` is reached only through `next/dynamic(…, {ssr:
 *              false})` from the Graph tab; `sigma` and `graphology*` are
 *              imported only under `components/graph/**` and `lib/graph/**`;
 *              nothing outside those folders imports `lib/graph/**`.
 *   TC-227-15  the layout runs in `new Worker(new URL("…/layout.worker.ts",
 *              import.meta.url))`; no main-thread module calls ForceAtlas2's
 *              synchronous `assign` or iterates it.
 *   TC-227-20  no hex, `rgb(`, `hsl(` or named-colour literal in the graph
 *              folders: colours come from the tokens at runtime.
 *   TC-227-25  no reference to `graph.html` outside tests; the viewer's only
 *              data source is the graph route.
 */

const panel = join(__dirname, "..", "..", "..");
const GRAPH_DIRS = [join(panel, "components", "graph"), join(panel, "lib", "graph")];
const SOURCE_ROOTS = ["app", "components", "lib", "proxy.ts"].map((p) => join(panel, p));

function walk(path: string, out: string[] = []): string[] {
  if (!existsSync(path)) return out;
  if (statSync(path).isFile()) {
    if (/\.(ts|tsx|mjs|js|css)$/.test(path)) out.push(path);
    return out;
  }
  for (const entry of readdirSync(path)) walk(join(path, entry), out);
  return out;
}

const sources = SOURCE_ROOTS.flatMap((r) => walk(r));
const rel = (p: string) => relative(panel, p).split(sep).join("/");
const inGraphDirs = (p: string) => GRAPH_DIRS.some((d) => p.startsWith(d + sep));
const read = (p: string) => readFileSync(p, "utf8");
/** Code without comments, so prose may name what code must not do. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

const IMPORT_RE =
  /(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
function imports(p: string): string[] {
  const out: string[] = [];
  for (const m of code(p).matchAll(IMPORT_RE)) out.push((m[1] ?? m[2])!);
  return out;
}

describe("RKV TC-227-02 graph code stays behind the dynamic import (D-26)", () => {
  it("RKV TC-227-02 the graph folders exist and hold the viewer", () => {
    expect(existsSync(join(panel, "components", "graph", "GraphViewer.tsx"))).toBe(true);
    expect(existsSync(join(panel, "components", "graph", "GraphCanvas.tsx"))).toBe(true);
    expect(existsSync(join(panel, "lib", "graph", "layout.worker.ts"))).toBe(true);
  });

  it("RKV TC-227-02 sigma and graphology* are imported only under the graph folders", () => {
    const offenders = sources
      .filter((p) => !inGraphDirs(p))
      .filter((p) =>
        imports(p).some(
          (s) => s === "sigma" || s.startsWith("sigma/") || s.startsWith("graphology"),
        ),
      )
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it("RKV TC-227-02 nothing outside the graph folders imports lib/graph/**", () => {
    const offenders = sources
      .filter((p) => !inGraphDirs(p))
      .filter((p) =>
        imports(p).some((s) => s.startsWith("@/lib/graph") || /(^|\/)lib\/graph(\/|$)/.test(s)),
      )
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it("RKV TC-227-02 GraphViewer is loaded only via next/dynamic with ssr: false, from the Graph tab", () => {
    const static_ = sources
      .filter((p) => !inGraphDirs(p))
      .filter((p) =>
        [...code(p).matchAll(/import\s[^;]*?from\s*["']([^"']+)["']/g)].some((m) =>
          /components\/graph(\/|$)/.test(m[1]!),
        ),
      )
      .map(rel);
    expect(static_).toEqual([]);

    const dynamicUsers = sources
      .filter((p) => /import\(\s*["']@\/components\/graph\/GraphViewer["']\s*\)/.test(code(p)))
      .map(rel);
    expect(dynamicUsers).toEqual(["components/repositories/GraphTab.tsx"]);
    const tab = code(join(panel, "components", "repositories", "GraphTab.tsx"));
    expect(tab).toMatch(/from\s*["']next\/dynamic["']/);
    expect(tab).toMatch(
      /dynamic\(\s*\(\)\s*=>\s*import\(\s*["']@\/components\/graph\/GraphViewer["']\s*\)[\s\S]*?ssr:\s*false/,
    );
  });
});

describe("RKV TC-227-15 ForceAtlas2 runs in a web worker only", () => {
  it("RKV TC-227-15 the worker is created from new URL(…/layout.worker.ts, import.meta.url)", () => {
    const creators = sources.filter((p) =>
      /new\s+Worker\(\s*new\s+URL\(\s*["'][^"']*layout\.worker\.ts["']\s*,\s*import\.meta\.url\s*\)/.test(
        code(p),
      ),
    );
    expect(creators.map(rel)).toHaveLength(1);
  });

  it("RKV TC-227-15 only the worker imports graphology-layout-forceatlas2 or calls assign", () => {
    const fa2 = sources
      .filter((p) => imports(p).some((s) => s.startsWith("graphology-layout-forceatlas2")))
      .map(rel);
    expect(fa2).toEqual(["lib/graph/layout.worker.ts"]);
    const assigns = sources
      .filter((p) => !p.endsWith("layout.worker.ts"))
      .filter((p) => /forceAtlas2\.assign|\.assign\(\s*graph/.test(code(p)))
      .map(rel);
    expect(assigns).toEqual([]);
  });
});

const NAMED_COLOURS =
  /["'`](?:black|white|red|green|blue|yellow|orange|purple|gray|grey|pink|brown|cyan|magenta|transparent)["'`]/i;

describe("RKV TC-227-20 no colour literal in the graph folders (FR-21)", () => {
  const files = GRAPH_DIRS.flatMap((d) => walk(d));

  it("RKV TC-227-20 no hex, rgb(, hsl( or named colour", () => {
    const offenders: string[] = [];
    for (const p of files) {
      const c = code(p);
      if (/#[0-9a-fA-F]{3,8}\b/.test(c)) offenders.push(`${rel(p)}: hex`);
      if (/\b(?:rgba?|hsla?)\(/.test(c)) offenders.push(`${rel(p)}: rgb/hsl`);
      if (NAMED_COLOURS.test(c)) offenders.push(`${rel(p)}: named colour`);
    }
    expect(files.length).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});

describe("RKV TC-227-25 no graph.html; the graph route is the only data source (FR-16)", () => {
  it("RKV TC-227-25 no source file names graph.html", () => {
    expect(sources.filter((p) => code(p).includes("graph.html")).map(rel)).toEqual([]);
  });

  it("RKV TC-227-25 the graph folders make no fetch; the tab fetches only the graph route", () => {
    const files = GRAPH_DIRS.flatMap((d) => walk(d));
    expect(files.filter((p) => /\bfetch\(/.test(code(p))).map(rel)).toEqual([]);
    const client = code(join(panel, "lib", "knowledge", "graph-client.ts"));
    const urls = [...client.matchAll(/`([^`]*)`/g)]
      .map((m) => m[1]!)
      .filter((u) => u.startsWith("/"));
    expect(urls).toEqual([
      "/api/repositories/${encodeURIComponent(repoId)}/graph/${encodeURIComponent(sha)}",
    ]);
  });
});
