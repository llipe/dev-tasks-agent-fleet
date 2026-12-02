/**
 * S-225 (#493) — `GET /api/tower/repositories`: every tower repository's
 * summary, read contract version 1 (spec §6.2,
 * `docs/reference/tower-read-contract.md`).
 *
 * Class `api` in the route policy: `proxy.ts` answers an unauthenticated
 * request with 401 JSON before this handler runs (D-27, PRD AC-23). This file
 * only wires the service-role queries and the clock to
 * `lib/tower/read-handlers.ts`.
 */

import { createServerClient } from "@/lib/supabase/server";
import { towerReadSource } from "@/lib/tower/queries";
import { handleTowerRepositoryList } from "@/lib/tower/read-handlers";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  return handleTowerRepositoryList(towerReadSource(createServerClient), new Date());
}
