/**
 * `GET /api/repositories/[id]/graph/[sha]` — the validated dependency graph and
 * its report at one commit (S-224 / #518; spec §6.2, D-08, D-20, D-25).
 *
 * The proxy gates every `/api/**` path (layer 1, D-22); this handler re-checks
 * the session itself with the gate's fail-closed `getClaims()` helper (layer 2).
 * All behaviour lives in `lib/knowledge/graph.ts`; this file only binds the
 * production dependencies: the cookie-backed auth client, the service-role
 * repository lookup, and the process-wide knowledge reader.
 *
 * Route-segment config is declared INLINE: Next.js ignores `dynamic` when it is
 * re-exported from another module (tech.md §12).
 */

import { cookies } from "next/headers";
import { createGraphRouteHandler } from "@/lib/knowledge/graph";
import { commitDate, readArtifact } from "@/lib/knowledge/reader";
import { createAuthServerClient } from "@/lib/supabase/auth-server";
import { getRepositoryById } from "@/lib/supabase/queries";
import { createServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const handle = createGraphRouteHandler({
  getClaims: async () => createAuthServerClient(await cookies()).auth.getClaims(),
  findRepository: (id) => getRepositoryById(createServerClient(), id),
  reader: { readArtifact, commitDate },
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; sha: string }> },
): Promise<Response> {
  return handle(request, context);
}
