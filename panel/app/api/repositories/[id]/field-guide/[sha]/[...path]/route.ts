/**
 * `GET /api/repositories/[id]/field-guide/[sha]/[...path]` — one field-guide
 * file at a pinned commit, sandboxed and locked down (S-223 / #517; spec §6.1,
 * §6.1.1, §12, §12.1; D-22, D-23, D-34, D-38).
 *
 * Two ways in:
 *   - a panel session (the proxy gates the path and this handler re-checks the
 *     session itself with the gate's fail-closed `getClaims()` helper, D-22);
 *   - a capability URL, `…/{sha}/~cap.{exp}.{mac}/{path}`, minted by the panel
 *     for the sandboxed frame, whose requests carry no session cookie. The
 *     proxy skips only that exact prefix, so this handler is the gate there.
 *
 * All behaviour lives in `lib/knowledge/field-guide.ts`; this file only binds
 * the production dependencies: the cookie-backed auth client, the service-role
 * repository lookup, the process-wide knowledge reader and the capability
 * signer derived from `SUPABASE_SERVICE_ROLE_KEY` (null when unset: fail closed).
 *
 * Route-segment config is declared INLINE: Next.js ignores `dynamic` when it is
 * re-exported from another module (tech.md §12).
 */

import { cookies } from "next/headers";
import { capabilitySignerFromEnv } from "@/lib/knowledge/capability";
import { createFieldGuideRouteHandler } from "@/lib/knowledge/field-guide";
import { readArtifact } from "@/lib/knowledge/reader";
import { createAuthServerClient } from "@/lib/supabase/auth-server";
import { getRepositoryById } from "@/lib/supabase/queries";
import { createServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const handle = createFieldGuideRouteHandler({
  getClaims: async () => createAuthServerClient(await cookies()).auth.getClaims(),
  findRepository: (id) => getRepositoryById(createServerClient(), id),
  reader: { readArtifact },
  capabilities: () => capabilitySignerFromEnv(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; sha: string; path: string[] }> },
): Promise<Response> {
  return handle(request, context);
}
