/**
 * S-225 (#493) — the two read endpoints of the tower read contract (spec
 * §6.2, §13), as functions over an injected row source and clock, so the
 * route files only wire the real queries and `new Date()`, and tests can pin
 * `now` (TC-225-24).
 *
 * Both paths are class `api` in `lib/auth/route-policy.ts`: `proxy.ts`
 * answers an unauthenticated request with 401 JSON before a handler runs
 * (D-27, PRD AC-23). Errors are JSON `{ "error": "…" }` in the shape of the
 * panel's other API routes: 400 for a bad query, 404 for an unregistered
 * repository, 500 for a database failure (only the error's name is logged).
 */

import {
  buildRepositoryListBody,
  buildRepositoryTreeBody,
  parseTowerTreeParams,
  type TowerReadRows,
  type TowerSummaryRows,
} from "@/lib/tower/read";

export interface TowerReadSource {
  /** Every repository's summary rows (the list endpoint). */
  listRows(now: Date): Promise<TowerSummaryRows>;
  /** One repository's rows by lowercase `owner/name`, or null when it is not registered. */
  repositoryRows(fullName: string, now: Date): Promise<TowerReadRows | null>;
}

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

function failed(route: string, err: unknown): Response {
  const name = err instanceof Error ? err.name : typeof err;
  console.error(JSON.stringify({ route, error: name }));
  return json({ error: "INTERNAL_ERROR" }, 500);
}

/** `GET /api/tower/repositories`. */
export async function handleTowerRepositoryList(
  source: TowerReadSource,
  now: Date,
): Promise<Response> {
  try {
    return json(buildRepositoryListBody(await source.listRows(now), now), 200);
  } catch (err) {
    return failed("tower.repositories", err);
  }
}

/**
 * `GET /api/tower/repositories/{owner}/{name}?scope=recent|all&show_hidden=true|false`.
 * The query is checked before any read; `owner` and `name` are lowercased
 * before the lookup (D-50).
 */
export async function handleTowerRepositoryTree(
  source: TowerReadSource,
  owner: string,
  name: string,
  params: URLSearchParams,
  now: Date,
): Promise<Response> {
  const parsed = parseTowerTreeParams(params);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const fullName = `${owner}/${name}`.toLowerCase();
  try {
    const rows = await source.repositoryRows(fullName, now);
    if (rows === null) return json({ error: "NOT_FOUND" }, 404);
    return json(buildRepositoryTreeBody(rows, now, parsed.scope, parsed.showHidden), 200);
  } catch (err) {
    return failed("tower.repository", err);
  }
}
