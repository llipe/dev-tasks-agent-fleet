/**
 * S-223 (#491) — `POST /api/tower/ingest`, where the dev-tasks CLI pushes
 * tower snapshots and events (spec §6.1, §7). Classified `internal` by the
 * route policy, so the session gate is skipped; the bearer-token check in
 * `ingestTowerPush` is the authorization, and no cookie is taken into
 * account (spec §12 CSRF). This file only adapts HTTP to the pure pipeline
 * (`lib/tower/ingest.ts`) and wires the real queries.
 *
 * The Supabase client is created lazily, on the first database call, so a
 * malformed `Authorization` header is refused with no database call and no
 * client at all (D-54). The body is read as a capped stream with the webhook
 * route's reader, which stops within one chunk past 1 MiB and cancels the
 * stream, with or without `Content-Length` (D-52); it is read only after the
 * token verifies.
 *
 * Every method but POST answers 405 with `Allow: POST` and no body (D-51, the
 * contract document's response table). They are exported explicitly so HEAD
 * and OPTIONS do not fall through to Next's defaults.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { createServerClient } from "@/lib/supabase/server";
import { ingestTowerPush, TOWER_MAX_BODY_BYTES } from "@/lib/tower/ingest";
import { towerIngestStore, towerTokenVerifyDeps } from "@/lib/tower/queries";
import { parseTowerAuthorization, TOWER_TOKEN_REFUSED, verifyTowerToken } from "@/lib/tower/token";
import { readBodyWithLimit } from "@/lib/webhooks/read-body";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  let client: SupabaseClient | undefined;
  const db = () => (client ??= createServerClient());
  const result = await ingestTowerPush(
    {
      // A malformed header is refused before any client exists (D-54); for a
      // well-formed one the client is built here, so a configuration error
      // keeps its own name in the 500 log line.
      verify: (header) =>
        parseTowerAuthorization(header)
          ? verifyTowerToken(header, towerTokenVerifyDeps(db()))
          : Promise.resolve(TOWER_TOKEN_REFUSED),
      readBody: () => readBodyWithLimit(request, TOWER_MAX_BODY_BYTES),
      context: (id) => towerIngestStore(db()).context(id),
      record: (id, rejection) => towerIngestStore(db()).record(id, rejection),
      apply: (id, push) => towerIngestStore(db()).apply(id, push),
      log: (fields) => console.info(JSON.stringify(fields)),
    },
    request.headers.get("authorization"),
  );
  return NextResponse.json(result.body, { status: result.status });
}

function methodNotAllowed(): Response {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export async function GET(): Promise<Response> {
  return methodNotAllowed();
}
export const HEAD = GET;
export const PUT = GET;
export const PATCH = GET;
export const DELETE = GET;
export const OPTIONS = GET;
