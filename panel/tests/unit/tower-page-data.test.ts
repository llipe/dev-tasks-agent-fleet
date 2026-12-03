import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import { loadTowerPageData } from "@/lib/tower/page-data";
import { rowsForRepository, type RepositoryTree, type TowerReadRows } from "@/lib/tower/read";
import { handleTowerRepositoryTree, type TowerReadSource } from "@/lib/tower/read-handlers";
import { towerRowId, type TowerUrlState } from "@/lib/tower/url-state";

// Layer 1 — S-230 (#498): the `/tower` page's data loader (S-230-AC-9, D-27).
// The first render calls the read module directly, through the same row
// source as the read endpoints, and builds a tree only for the repositories
// the URL opens. Its trees equal the tree endpoint's `repository` for the same
// URL state. The Layer 2.5 twin (TC-230-28, CT-B-07) runs against Postgres in
// CI; this one uses the read fixture rows.
//
// Test plan v1.1 §3.2: TC-230-28 and §4 CT-B-07 (here with fixture rows), and
// the loader half of TC-230-04 and SC-13 (a collapsed block is not read).

const FIXTURE = fileURLToPath(new URL("../fixtures/tower/read-rows.json", import.meta.url));
const { now: NOW_ISO, rows } = JSON.parse(readFileSync(FIXTURE, "utf8")) as {
  now: string;
  rows: TowerReadRows;
};
const NOW = new Date(NOW_ISO);

function source(over: Partial<TowerReadSource> = {}) {
  const listRows = vi.fn(async () => rows);
  const repositoryRows = vi.fn(async (name: string) => rowsForRepository(rows, name));
  return { listRows, repositoryRows, ...over };
}

const state = (
  open: string[],
  showHidden: string[] = [],
  scopeAll: string[] = [],
): TowerUrlState => ({
  open: new Set(open),
  showHidden: new Set(showHidden),
  scopeAll: new Set(scopeAll),
});
const repo = (name: string) => towerRowId({ kind: "repository", repository: name });

async function endpointTree(src: TowerReadSource, query: string): Promise<RepositoryTree> {
  const res = await handleTowerRepositoryTree(
    src,
    "acme",
    "console",
    new URLSearchParams(query),
    NOW,
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { repository: RepositoryTree }).repository;
}

describe("loadTowerPageData", () => {
  it("pairs each summary with its repository id, in full_name order", async () => {
    const data = await loadTowerPageData(source(), NOW, state([]));
    expect(data.repositories.map((r) => [r.summary.full_name, r.id])).toEqual([
      ["acme/console", "22500000-0000-4000-8000-000000000001"],
      ["acme/idle", "22500000-0000-4000-8000-000000000002"],
    ]);
  });

  it("reads no tree for a collapsed repository", async () => {
    const src = source();
    const data = await loadTowerPageData(src, NOW, state([]));
    expect(src.repositoryRows).not.toHaveBeenCalled();
    expect(data.trees).toEqual({});
  });

  it("TC-230-28 / CT-B-07: an open repository's tree equals the endpoint's, scope recent", async () => {
    const src = source();
    const data = await loadTowerPageData(src, NOW, state([repo("acme/console")]));
    expect(src.repositoryRows).toHaveBeenCalledTimes(1);
    expect(data.trees["acme/console"]).toEqual({
      tree: await endpointTree(src, "scope=recent&show_hidden=false"),
      showHidden: false,
      scope: "recent",
    });
  });

  it("S-233 / CT-B-07: a repository the URL scopes to Everything is built with scope all", async () => {
    const src = source();
    const data = await loadTowerPageData(
      src,
      NOW,
      state([repo("acme/console")], ["acme/console"], ["acme/console"]),
    );
    const tree = data.trees["acme/console"]!;
    expect(tree.scope).toBe("all");
    expect(tree.showHidden).toBe(true);
    expect(tree.tree).toEqual(await endpointTree(src, "scope=all&show_hidden=true"));
    // Issue 914 (shipped 20 days ago) is listed only with Everything.
    const recent = await endpointTree(src, "scope=recent&show_hidden=true");
    const has914 = (t: RepositoryTree) =>
      [
        ...t.no_prd_issues,
        ...t.prds.flatMap((p) => [...p.waves.flatMap((w) => w.issues), ...p.no_wave_issues]),
      ].some((i) => i.number === 914);
    expect([has914(tree.tree), has914(recent)]).toEqual([true, false]);
  });

  it("S-233: Everything for one repository does not change another's scope", async () => {
    const data = await loadTowerPageData(
      source(),
      NOW,
      state([repo("acme/console")], [], ["acme/idle"]),
    );
    expect(data.trees["acme/console"]?.scope).toBe("recent");
  });

  it("TC-230-28 / CT-B-07: with show hidden on, it equals the endpoint's show_hidden=true body", async () => {
    const src = source();
    const data = await loadTowerPageData(src, NOW, state([repo("acme/console")], ["acme/console"]));
    const tree = data.trees["acme/console"]!;
    expect(tree.showHidden).toBe(true);
    expect(tree.tree).toEqual(await endpointTree(src, "scope=recent&show_hidden=true"));
    // The hidden PRD `billing` is listed and marked.
    expect(tree.tree.prds.find((p) => p.slug === "billing")?.hidden).toBe(true);
  });

  it("ignores an open id for a repository that is not registered", async () => {
    const src = source();
    const data = await loadTowerPageData(src, NOW, state([repo("ghost/none")]));
    expect(src.repositoryRows).not.toHaveBeenCalled();
    expect(Object.keys(data.trees)).toEqual([]);
  });

  it("a failing tree read leaves that block to load in the browser; the page still renders", async () => {
    const src = source({
      repositoryRows: vi.fn(async () => {
        throw new Error("db down");
      }),
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const data = await loadTowerPageData(src, NOW, state([repo("acme/console")]));
      expect(data.repositories).toHaveLength(2);
      expect(data.trees).toEqual({});
      // Only the error's name is logged, never its text.
      expect(JSON.stringify(errors.mock.calls)).not.toContain("db down");
    } finally {
      errors.mockRestore();
    }
  });

  it("a repository removed between the two reads has no tree", async () => {
    const src = source({ repositoryRows: vi.fn(async () => null) });
    const data = await loadTowerPageData(src, NOW, state([repo("acme/console")]));
    expect(data.trees).toEqual({});
  });
});
