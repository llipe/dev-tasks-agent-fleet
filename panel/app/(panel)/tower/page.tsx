/**
 * S-226 (#494) — the Control Tower page `/tower` (spec §10.1, §10.2, D-30): the
 * list of tower repositories, registration, the show-once token and each
 * repository's settings. S-230 (#498) adds each repository's PRD → wave →
 * issue hierarchy (spec §10.3); the settings stay.
 *
 * Async server component. The first render calls the read module directly
 * (`loadTowerPageData` → `buildRepositorySummaries`, `buildRepositoryTree`,
 * D-27), through the same row source as the list and tree read endpoints, so
 * it serves their shape. The URL says which rows are open
 * and which repositories show hidden items (S-230-AC-7, D-85); the trees of
 * the open repositories are read here, so a reload or a shared link renders
 * them in the first HTML, and the client fetches a tree only when a block
 * collapsed at load is expanded. Since S-233 (#501) the URL also holds each
 * repository's scope, and the header's "N repositories · M stale" is drawn by
 * `TowerClient` from its list, so it follows live updates (S-232 DR-4). No token, hash or secret is read here. The
 * origin is the host the operator is using, for the display-only CLI line.
 * Never cached.
 *
 * `/tower` is a `ui` route: `proxy.ts` sends a request with no session to
 * `/login` before this renders or any of its Server Actions runs (AC-23, SN-09).
 * This static route is the only importer of the tower actions (S-220 D-4).
 */

import { headers } from "next/headers";

import { TowerClient } from "@/components/tower/TowerClient";
import { createServerClient } from "@/lib/supabase/server";
import { loadTowerPageData } from "@/lib/tower/page-data";
import { towerReadSource } from "@/lib/tower/queries";
import { parseTowerUrlState, searchParamsFrom } from "@/lib/tower/url-state";
import { requestOrigin } from "@/lib/webhooks/request-origin";

import styles from "./page.module.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function TowerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const now = new Date();
  const state = parseTowerUrlState(searchParamsFrom(await searchParams));
  const [{ repositories, trees }, h] = await Promise.all([
    loadTowerPageData(towerReadSource(createServerClient()), now, state),
    headers(),
  ]);

  return (
    <div className={styles.page} data-testid="tower-page">
      <h1 className={styles.heading}>Control Tower</h1>
      <TowerClient
        repositories={repositories}
        origin={requestOrigin(h)}
        nowMs={now.getTime()}
        urlState={{
          open: [...state.open],
          showHidden: [...state.showHidden],
          scopeAll: [...(state.scopeAll ?? [])],
        }}
        trees={trees}
      />
    </div>
  );
}
