import { readFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { FIXTURE_ROOT, healStub, setStubFaults } from "./github-stub";
import { cleanupFixtureRepos, seedFixtureRepo } from "./fixtures/repo-knowledge-seed";

/**
 * S-229 (#523) — Dependency graph tab end to end against the GitHub stub (test
 * plan §4.14; PRD AC-7, AC-8; S-224 F-09; S-227/S-228 carried browser checks).
 * Titles start with `RKV` (D-47).
 *
 *   RKV AC-7  200-node graph: sigma draws on a real WebGL canvas and the
 *             ForceAtlas2 layout worker starts; search → Enter focuses a node;
 *             side-panel relation counts equal the fixture's EXTRACTED-only
 *             numbers, then the INFERRED-inclusive numbers; source link
 *             (TC-229-15). Screenshots attached for review (TC-229-21).
 *   RKV AC-7  2,000-node graph opens in the community view (TC-229-16).
 *   RKV AC-8  schema_version 2 → unsupported, no canvas (TC-229-17).
 *   RKV AC-8  not present, too large, malformed (TC-229-18).
 *   RKV TC-229-30 the graph route through `next start`: status and cache headers
 *             (passes), and gzip encoding (expected failure today: S-224 F-09
 *             confirmed, the route is not compressed; cause not established).
 */

const GRAPH_PANEL = "#repository-panel-graph";

interface FixtureGraph {
  nodes: { id: string; label: string; source_file: string; source_location: string | null }[];
  links: { source: string; target: string; confidence: string }[];
}

function fixtureGraph(dir: string): FixtureGraph {
  return JSON.parse(
    readFileSync(join(FIXTURE_ROOT, dir, "docs", "graph", "graph.json"), "utf8"),
  ) as FixtureGraph;
}

/** Incoming/outgoing counts the side panel shows for `id` (dangling links dropped). */
function relationCounts(g: FixtureGraph, id: string, includeUncertain: boolean) {
  const ids = new Set(g.nodes.map((n) => n.id));
  const shown = g.links.filter(
    (l) =>
      ids.has(l.source) && ids.has(l.target) && (includeUncertain || l.confidence === "EXTRACTED"),
  );
  return {
    incoming: shown.filter((l) => l.target === id).length,
    outgoing: shown.filter((l) => l.source === id).length,
  };
}

async function openGraph(page: Page, repoId: string) {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`/repositories/${repoId}?tab=graph`);
  const viewer = page.locator(GRAPH_PANEL).getByRole("region", { name: "Dependency graph" });
  await expect(viewer).toBeVisible({ timeout: 20_000 });
  return viewer;
}

interface RawAnswer {
  status: number;
  headers: http.IncomingHttpHeaders;
  transferred: number;
}

function bigGraphBytes(): number {
  return readFileSync(join(FIXTURE_ROOT, "big", "docs", "graph", "graph.json")).byteLength;
}

/** The page HTML and the graph route, raw over `node:http` with `Accept-Encoding: gzip`. */
async function encodings(page: Page, baseURL: string, repoId: string, sha: string) {
  await page.goto("/");
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const { hostname, port } = new URL(baseURL);
  const get = (path: string) =>
    new Promise<RawAnswer>((resolve, reject) => {
      const req = http.request(
        { host: hostname, port, path, headers: { cookie, "accept-encoding": "gzip" } },
        (res) => {
          let transferred = 0;
          res.on("data", (c: Buffer) => (transferred += c.length));
          res.on("end", () =>
            resolve({ status: res.statusCode ?? 0, headers: res.headers, transferred }),
          );
        },
      );
      req.on("error", reject);
      req.end();
    });
  return {
    html: await get(`/repositories/${repoId}?tab=activity`),
    graph: await get(`/api/repositories/${repoId}/graph/${sha}`),
  };
}

test.describe("RKV Dependency graph — S-229", () => {
  test.beforeEach(async () => {
    await healStub();
  });

  test.afterAll(async () => {
    await healStub();
    await cleanupFixtureRepos();
  });

  test("RKV AC-7 search, focus, INFERRED toggle and source link on a real canvas (TC-229-15, TC-229-21)", async ({
    page,
  }, testInfo) => {
    const repo = await seedFixtureRepo("guide");
    const graph = fixtureGraph("guide");
    const target = graph.nodes.find((n) => n.label === "tokenFor()");
    if (!target) throw new Error("fixture: tokenFor() not in the 200-node graph");
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    const worker = page.waitForEvent("worker", { timeout: 20_000 });

    const viewer = await openGraph(page, repo.id);

    // sigma drew into WebGL canvases; the layout ran in a real worker.
    const canvas = page.getByTestId("graph-canvas");
    await expect(canvas.locator("canvas").first()).toBeAttached();
    const gl = await canvas.evaluate((el) =>
      [...el.querySelectorAll("canvas")].some((c) => {
        const ctx =
          (c as HTMLCanvasElement).getContext("webgl2") ??
          (c as HTMLCanvasElement).getContext("webgl");
        return ctx !== null;
      }),
    );
    expect(gl, "sigma needs a WebGL context in this Chromium").toBe(true);
    expect((await worker).url()).toMatch(/^(blob:|http)/);
    await expect(viewer.getByText(/200 nodes/)).toBeVisible();

    await testInfo.attach("graph-200-overview.png", {
      body: await canvas.screenshot(),
      contentType: "image/png",
    });

    // Search → Enter focuses the node.
    const search = viewer.getByRole("combobox", { name: "Search nodes" });
    await search.fill("tokenFor");
    await expect(viewer.getByRole("listbox", { name: "Matching nodes" })).toBeVisible();
    await search.press("Enter");
    const details = viewer.getByRole("region", { name: "Node details" });
    await expect(details.getByRole("heading", { level: 3 })).toHaveText("tokenFor()");

    const extracted = relationCounts(graph, target.id, false);
    await expect(details.getByRole("heading", { name: /^Incoming/ })).toHaveText(
      `Incoming (${extracted.incoming})`,
    );
    await expect(details.getByRole("heading", { name: /^Outgoing/ })).toHaveText(
      `Outgoing (${extracted.outgoing})`,
    );

    const source = details.getByRole("link", { name: "View source on GitHub" });
    await expect(source).toHaveAttribute(
      "href",
      `https://github.com/${repo.fullName}/blob/${repo.head}/${target.source_file}#${target.source_location}`,
    );
    await expect(source).toHaveAttribute("target", "_blank");

    await testInfo.attach("graph-200-focus.png", {
      body: await canvas.screenshot(),
      contentType: "image/png",
    });

    // INFERRED and AMBIGUOUS links on.
    await viewer.getByRole("switch", { name: "Show INFERRED and AMBIGUOUS links" }).click();
    const all = relationCounts(graph, target.id, true);
    expect(all.incoming + all.outgoing).toBeGreaterThan(extracted.incoming + extracted.outgoing);
    await expect(details.getByRole("heading", { name: /^Incoming/ })).toHaveText(
      `Incoming (${all.incoming})`,
    );
    await expect(details.getByRole("heading", { name: /^Outgoing/ })).toHaveText(
      `Outgoing (${all.outgoing})`,
    );
    await testInfo.attach("graph-200-focus-inferred.png", {
      body: await canvas.screenshot(),
      contentType: "image/png",
    });

    expect(pageErrors).toEqual([]);
  });

  test("RKV AC-7 a 2,000-node graph opens in the community view (TC-229-16)", async ({
    page,
  }, testInfo) => {
    const repo = await seedFixtureRepo("big");
    const graph = fixtureGraph("big");
    const communities = new Set(
      (graph.nodes as unknown as { community: number }[]).map((n) => n.community),
    ).size;

    const viewer = await openGraph(page, repo.id);
    const list = viewer.getByRole("list", { name: "Communities" });
    await expect(list.getByRole("listitem")).toHaveCount(communities);
    await expect(viewer.getByRole("button", { name: "Expand all" })).toBeDisabled();

    const first = list.getByRole("button").first();
    await expect(first).toHaveAttribute("aria-expanded", "false");
    await first.focus();
    await page.keyboard.press("Enter");
    await expect(first).toHaveAttribute("aria-expanded", "true");
    await testInfo.attach("graph-2000-communities.png", {
      body: await page.getByTestId("graph-canvas").screenshot(),
      contentType: "image/png",
    });
  });

  test("RKV AC-8 a schema_version 2 graph is unsupported and draws no canvas (TC-229-17)", async ({
    page,
  }) => {
    const repo = await seedFixtureRepo("v2");
    await page.goto(`/repositories/${repo.id}?tab=graph`);
    const state = page.locator(GRAPH_PANEL).getByRole("status");
    await expect(state).toContainText("Unsupported format");
    await expect(state).toContainText("Found schema version 2; this panel supports version 1.");
    await expect(page.getByTestId("graph-canvas")).toHaveCount(0);
  });

  test("RKV AC-8 not present, too large and malformed graphs (TC-229-18)", async ({ page }) => {
    const bare = await seedFixtureRepo("bare");
    await page.goto(`/repositories/${bare.id}?tab=graph`);
    const state = page.locator(GRAPH_PANEL).getByRole("status");
    await expect(state).toContainText("Not generated yet");
    await expect(state.locator("code")).toHaveText("docs/graph/graph.json");

    const big = await seedFixtureRepo("guide");
    const bad = await seedFixtureRepo("guide");
    await setStubFaults({
      [big.repo]: { graphContentLength: 15_728_641 },
      [bad.repo]: {
        graphBody: JSON.stringify({
          directed: false,
          multigraph: false,
          graph: { schema_version: 1 },
          nodes: [{ id: 1 }],
          links: [],
        }),
      },
    });

    await page.goto(`/repositories/${big.id}?tab=graph`);
    await expect(state).toContainText("Too large to show");
    await expect(state).toContainText("15,728,641 bytes");

    await page.goto(`/repositories/${bad.id}?tab=graph`);
    await expect(state).toContainText("Could not read this file");
    await expect(state.locator("code")).toHaveText(/^\/nodes\/0/);
    await expect(page.getByTestId("graph-canvas")).toHaveCount(0);
  });

  test("RKV TC-229-30 the graph route answers 200 private, max-age=300 through next start; the page HTML is gzip-encoded", async ({
    page,
    baseURL,
  }, testInfo) => {
    const repo = await seedFixtureRepo("big");
    const { html, graph } = await encodings(page, baseURL as string, repo.id, repo.head);
    await testInfo.attach("tc-229-30-encoding.json", {
      body: JSON.stringify({ decoded: bigGraphBytes(), html, graph }, null, 2),
      contentType: "application/json",
    });
    expect(html.status).toBe(200);
    expect(html.headers["content-encoding"], "the page HTML is gzip-encoded").toBe("gzip");
    expect(graph.status).toBe(200);
    expect(graph.headers["cache-control"]).toBe("private, max-age=300");
    expect(graph.headers["content-type"]).toBe("application/json; charset=utf-8");
  });

  test("RKV TC-229-30 the graph route is gzip-encoded through next start (S-224 F-09)", async ({
    page,
    baseURL,
  }) => {
    // KNOWN DEFECT found by this scenario (CI run 47559457035; S-224 F-09
    // confirmed). Through the same client and session the page HTML is gzip-
    // encoded and its `Vary` carries `Accept-Encoding`; the graph route's
    // answer carries neither, so Next's compression middleware did not reach
    // encoding negotiation for it. Cause not established. Only the encoding
    // assertions live here (the status and headers are pinned by the test
    // above), so nothing else can satisfy this expected failure. When the
    // route is compressed this test turns red: remove `test.fail`.
    test.fail(true, "S-224 F-09: the graph route is not gzip-encoded under next start");
    const repo = await seedFixtureRepo("big");
    const { graph } = await encodings(page, baseURL as string, repo.id, repo.head);
    expect(graph.headers["content-encoding"]).toBe("gzip");
    expect(graph.transferred).toBeLessThan(bigGraphBytes() / 3);
  });
});
