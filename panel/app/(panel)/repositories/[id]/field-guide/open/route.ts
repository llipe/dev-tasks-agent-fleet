/**
 * `GET /repositories/[id]/field-guide/open?sha=…` — "Open full screen"
 * (S-223 / #517; spec §12.1, D-38 (7)).
 *
 * A panel page path, so the proxy treats it as `ui` (no session → login). The
 * handler re-checks the session, validates the repository and the SHA, mints a
 * fresh capability and answers 303 to the capability URL. The panel never
 * renders a raw capability URL for copying; the guide opened this way stays
 * sandboxed by the route's CSP `sandbox` directive.
 *
 * Route-segment config is declared INLINE (tech.md §12).
 */

import { cookies } from "next/headers";
import { capabilitySignerFromEnv } from "@/lib/knowledge/capability";
import { createFieldGuideOpenHandler } from "@/lib/knowledge/field-guide";
import { createAuthServerClient } from "@/lib/supabase/auth-server";
import { getRepositoryById } from "@/lib/supabase/queries";
import { createServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const handle = createFieldGuideOpenHandler({
  getClaims: async () => createAuthServerClient(await cookies()).auth.getClaims(),
  findRepository: (id) => getRepositoryById(createServerClient(), id),
  capabilities: () => capabilitySignerFromEnv(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return handle(request, context);
}
