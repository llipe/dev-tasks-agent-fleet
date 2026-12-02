import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { withDb } from "./seed";

/**
 * S-226 (#494) — Control Tower E2E fixtures. Every repository a spec registers
 * is named `e2e/…`, so the reset removes exactly those (tokens, markers, pushes
 * and reported data cascade). Nothing else in the tower tables is touched.
 */

export const TOWER_E2E_OWNER = "e2e";

export async function resetTowerRepositories(): Promise<void> {
  await withDb((c) => c.query(`delete from tower_repositories where full_name like 'e2e/%'`));
}

export async function towerRepositoryNames(): Promise<string[]> {
  return withDb((c) =>
    c
      .query<{
        full_name: string;
      }>(`select full_name from tower_repositories where full_name like 'e2e/%' order by full_name`)
      .then((r) => r.rows.map((x) => x.full_name)),
  );
}

const SNAPSHOT = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../fixtures/tower/valid-snapshot-empty.json", import.meta.url)),
    "utf8",
  ),
) as Record<string, unknown>;

/** A valid, empty snapshot for `repository`, with a fresh push id and the current time. */
export function towerSnapshot(repository: string): Record<string, unknown> {
  return {
    ...SNAPSHOT,
    repository,
    push_id: randomUUID(),
    sent_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}
