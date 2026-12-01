/**
 * S-225 (#493) — `GET /api/tower/repositories/{owner}/{name}?scope=recent|all&show_hidden=true|false`:
 * one tower repository's tree, read contract version 1 (spec §6.2,
 * `docs/reference/tower-read-contract.md`).
 *
 * Class `api` in the route policy: `proxy.ts` answers an unauthenticated
 * request with 401 JSON before this handler runs (D-27, PRD AC-23). `owner`
 * and `name` are lowercased before the lookup (D-50); a bad `scope` or
 * `show_hidden` is 400 and an unregistered repository 404 (D-44, D-73). This
 * file only wires the service-role queries and the clock to
 * `lib/tower/read-handlers.ts`.
 */

import type { NextRequest } from "next/server";

import { createServerClient } from "@/lib/supabase/server";
import { towerReadSource } from "@/lib/tower/queries";
import { handleTowerRepositoryTree } from "@/lib/tower/read-handlers";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ owner: string; name: string }> },
): Promise<Response> {
  const { owner, name } = await ctx.params;
  return handleTowerRepositoryTree(
    towerReadSource(createServerClient),
    owner,
    name,
    request.nextUrl.searchParams,
    new Date(),
  );
}
