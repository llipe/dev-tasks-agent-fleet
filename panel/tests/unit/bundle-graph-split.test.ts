import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * S-227 (#521) — sigma and graphology stay out of every route's initial
 * JavaScript (INFRA-SIM over a real `next build`; story AC1, spec §11, D-26).
 * RKV TC-227-01, task 2.13.
 *
 * Scan only: this file never builds. It reads an existing `.next` (from
 * `pnpm run build`, or the build `bundle-secrets.test.ts` leaves behind), so
 * it can run after the bundle-secret test without two builds racing on one
 * `.next` (DF-53). It runs only with `RUN_BUNDLE_GRAPH_SPLIT_TEST=1`; with the
 * flag set and no build it fails rather than passing on nothing.
 *
 *   1. Marker strings that survive minification find the chunks holding
 *      sigma, graphology and ForceAtlas2; each must be found, so the scan can
 *      fail.
 *   2. A route's initial JS is the build manifest's `rootMainFiles` plus its
 *      client reference manifest's `entryJSFiles`. No marker chunk is in any
 *      route's initial JS, the repository page's included.
 *   3. The graph chunks, closed over the chunks they load themselves (the
 *      layout worker's bootstrap), are referenced only from the repository
 *      page's own chunks, never from another route's.
 */

const ENABLED = process.env.RUN_BUNDLE_GRAPH_SPLIT_TEST === "1";
const panel = join(__dirname, "..", "..");
const nextDir = join(panel, ".next");
const REPOSITORY_ROUTE = "/(panel)/repositories/[id]/page";

const MARKERS = {
  sigma: "Sigma: Container has no",
  graphology: "Graph.addNode: the",
  forceatlas2: "graphology-layout-forceatlas2: ",
} as const;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

interface RouteManifest {
  entryJSFiles: Record<string, string[]>;
}

/** Each app route's initial client JS, as `static/chunks/…` paths. */
function routeInitialChunks(): Map<string, Set<string>> {
  const build = JSON.parse(readFileSync(join(nextDir, "build-manifest.json"), "utf8")) as {
    rootMainFiles: string[];
  };
  const routes = new Map<string, Set<string>>();
  const manifests = walk(join(nextDir, "server", "app")).filter(
    (p) => basename(p) === "page_client-reference-manifest.js",
  );
  for (const file of manifests) {
    const scope: { __RSC_MANIFEST: Record<string, RouteManifest> } = { __RSC_MANIFEST: {} };
    new Function("globalThis", "self", readFileSync(file, "utf8"))(scope, scope);
    for (const [route, manifest] of Object.entries(scope.__RSC_MANIFEST)) {
      const files = new Set(build.rootMainFiles);
      for (const list of Object.values(manifest.entryJSFiles)) for (const f of list) files.add(f);
      routes.set(route, files);
    }
  }
  return routes;
}

describe.skipIf(!ENABLED)("RKV TC-227-01 graph libraries only in the Graph tab's chunks", () => {
  it("RKV TC-227-01 a build exists", () => {
    expect(existsSync(join(nextDir, "build-manifest.json")), "run `pnpm run build` first").toBe(
      true,
    );
  });

  const chunksDir = join(nextDir, "static", "chunks");
  const chunks = existsSync(chunksDir) ? walk(chunksDir).filter((p) => p.endsWith(".js")) : [];
  const text = new Map(chunks.map((p) => [p, readFileSync(p, "utf8")]));
  const rel = (p: string) => `static/chunks/${p.slice(chunksDir.length + 1)}`;
  const markerChunks = new Map<string, Set<string>>();
  for (const [name, marker] of Object.entries(MARKERS)) {
    markerChunks.set(name, new Set(chunks.filter((p) => text.get(p)!.includes(marker)).map(rel)));
  }
  const markerSet = new Set([...markerChunks.values()].flatMap((s) => [...s]));
  const routes = existsSync(nextDir) ? routeInitialChunks() : new Map<string, Set<string>>();
  const initial = new Set([...routes.values()].flatMap((s) => [...s]));
  // Close the set over chunks a graph chunk loads (e.g. the layout worker's
  // bootstrap chunk, which only lists the worker's own chunks). A chunk that is
  // some route's initial JS is never pulled in this way, so test 2 still bites.
  const graphChunks = new Set(markerSet);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of chunks) {
      const r = rel(p);
      if (graphChunks.has(r) || initial.has(r)) continue;
      const name = basename(p);
      if (
        [...graphChunks].some((g) =>
          text.get(join(chunksDir, g.slice("static/chunks/".length)))?.includes(name),
        )
      ) {
        graphChunks.add(r);
        grew = true;
      }
    }
  }

  it.each(Object.keys(MARKERS))(
    "RKV TC-227-01 the %s marker is found in at least one chunk",
    (name) => {
      expect(markerChunks.get(name)!.size).toBeGreaterThan(0);
    },
  );

  it("RKV TC-227-01 every app route was read, the repository page among them", () => {
    expect(routes.size).toBeGreaterThan(5);
    expect(routes.has(REPOSITORY_ROUTE)).toBe(true);
  });

  it("RKV TC-227-01 no route's initial JS holds a graph chunk", () => {
    const offenders = [...routes].flatMap(([route, files]) =>
      [...files].filter((f) => markerSet.has(f)).map((f) => `${route}: ${f}`),
    );
    expect(offenders).toEqual([]);
  });

  it("RKV TC-227-01 only the repository page's chunks reference the graph chunks", () => {
    const referencing = (chunk: string) => {
      const name = basename(chunk);
      return chunks.filter((p) => !graphChunks.has(rel(p)) && text.get(p)!.includes(name)).map(rel);
    };
    const referrers = new Set([...graphChunks].flatMap(referencing));
    expect(referrers.size).toBeGreaterThan(0);
    const repositoryChunks = routes.get(REPOSITORY_ROUTE) ?? new Set<string>();
    const rootMain = new Set(
      (
        JSON.parse(readFileSync(join(nextDir, "build-manifest.json"), "utf8")) as {
          rootMainFiles: string[];
        }
      ).rootMainFiles,
    );
    for (const r of referrers) {
      expect(repositoryChunks.has(r) && !rootMain.has(r), `${r} references a graph chunk`).toBe(
        true,
      );
      for (const [route, files] of routes) {
        if (route !== REPOSITORY_ROUTE) expect(files.has(r), `${route} loads ${r}`).toBe(false);
      }
    }
  });
});

if (!ENABLED) {
  describe("RKV TC-227-01 graph libraries only in the Graph tab's chunks (skipped)", () => {
    it.skip("SKIPPED: set RUN_BUNDLE_GRAPH_SPLIT_TEST=1 after `pnpm run build` to scan .next", () => {});
  });
}
