/**
 * S-226 (#494) — the Control Tower page `/tower`, Wave A (spec §10.1, §10.2,
 * D-30): the list of tower repositories, registration, the show-once token
 * and each repository's settings. Wave B replaces the list body with the
 * hierarchy; the settings stay.
 *
 * Async server component. The first render calls the read module directly
 * (`buildRepositorySummaries`, D-27), the same function behind
 * `GET /api/tower/repositories`, and pairs each summary with its repository id
 * for the Server Actions. No token, hash or secret is read here. The origin is
 * the host the operator is using, for the display-only CLI line. Never cached.
 *
 * `/tower` is a `ui` route: `proxy.ts` sends a request with no session to
 * `/login` before this renders or any of its Server Actions runs (AC-23, SN-09).
 * This static route is the only importer of the tower actions (S-220 D-4).
 */

import { headers } from "next/headers";

import { TowerClient } from "@/components/tower/TowerClient";
import { createServerClient } from "@/lib/supabase/server";
import { getTowerListRows } from "@/lib/tower/queries";
import { buildRepositorySummaries } from "@/lib/tower/read";
import type { TowerRepositoryView } from "@/lib/tower/ui";
import { requestOrigin } from "@/lib/webhooks/request-origin";

import styles from "./page.module.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function TowerPage() {
  const now = new Date();
  const [rows, h] = await Promise.all([getTowerListRows(createServerClient(), now), headers()]);
  const idByName = new Map(rows.repositories.map((r) => [r.full_name, r.id]));
  const repositories: TowerRepositoryView[] = buildRepositorySummaries(rows, now).map(
    (summary) => ({
      id: idByName.get(summary.full_name)!,
      summary,
    }),
  );
  const stale = repositories.filter((r) => r.summary.stale).length;

  return (
    <div className={styles.page} data-testid="tower-page">
      <h1 className={styles.heading}>Control Tower</h1>
      <p className={styles.stat}>
        {repositories.length} repositor{repositories.length === 1 ? "y" : "ies"} · {stale} stale
      </p>
      <TowerClient repositories={repositories} origin={requestOrigin(h)} nowMs={now.getTime()} />
    </div>
  );
}
