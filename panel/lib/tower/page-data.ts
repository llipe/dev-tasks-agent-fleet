/**
 * S-230 (#498) — the data of the `/tower` page's first render (spec §10.3,
 * S-230-AC-9, D-27).
 *
 * The page calls the read module directly, through the same row source as
 * the two read endpoints (`TowerReadSource`, `lib/tower/queries.ts`), so what
 * it renders has the endpoints' shape: one summary per repository, and the
 * tree of each repository the URL opens, built with that repository's
 * `show_hidden` and, since S-233 (#501), its scope (Recent unless the URL
 * says Everything), so a reload keeps the chosen scope (S-233-AC-3). A
 * collapsed repository's tree is not read; the browser fetches it from the
 * tree endpoint when the block is first expanded.
 *
 * A tree that cannot be read here is left out, and the browser loads it, so
 * one repository's failure never takes the page down. Only the error's name
 * is logged.
 */

import type { TowerReadSource } from "@/lib/tower/read-handlers";
import {
  buildRepositorySummaries,
  buildRepositoryTree,
  type RepositoryTree,
  type TowerScope,
} from "@/lib/tower/read";
import type { TowerRepositoryView } from "@/lib/tower/ui";
import { towerRowId, towerScopeOf, type TowerUrlState } from "@/lib/tower/url-state";

/** One repository's tree and the `show_hidden` and scope it was built with. */
export interface TowerTreeView {
  tree: RepositoryTree;
  showHidden: boolean;
  /** S-233: the scope it was built with; absent means `recent`. */
  scope?: TowerScope;
}

export interface TowerPageData {
  repositories: TowerRepositoryView[];
  /** By `full_name`, for the open repositories whose tree was read. */
  trees: Record<string, TowerTreeView>;
}

export async function loadTowerPageData(
  source: TowerReadSource,
  now: Date,
  state: TowerUrlState,
): Promise<TowerPageData> {
  const rows = await source.listRows(now);
  const idByName = new Map(rows.repositories.map((r) => [r.full_name, r.id]));
  const repositories: TowerRepositoryView[] = buildRepositorySummaries(rows, now).map(
    (summary) => ({ id: idByName.get(summary.full_name)!, summary }),
  );

  const open = repositories
    .map((r) => r.summary.full_name)
    .filter((name) => state.open.has(towerRowId({ kind: "repository", repository: name })));

  const trees: Record<string, TowerTreeView> = {};
  await Promise.all(
    open.map(async (name) => {
      const showHidden = state.showHidden.has(name);
      const scope = towerScopeOf(state, name);
      try {
        const repoRows = await source.repositoryRows(name, now);
        if (repoRows === null) return;
        trees[name] = {
          tree: buildRepositoryTree(repoRows, now, scope, showHidden),
          showHidden,
          scope,
        };
      } catch (err) {
        console.error(
          JSON.stringify({
            route: "tower.page",
            error: err instanceof Error ? err.name : typeof err,
          }),
        );
      }
    }),
  );
  return { repositories, trees };
}
