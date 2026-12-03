/**
 * The fail-closed identity check shared by the gate and the route handlers that
 * re-check the session themselves (D-15, D-22, ADR-008).
 *
 * `proxy.ts` is layer 1. The repository knowledge routes (S-223, S-224) are
 * layer 2: spec §7 requires them to call "the same `getClaims()` helper the
 * proxy uses, with the same 5 s fail-closed timeout". Both import this module,
 * so the two layers cannot drift.
 *
 * Pure: no Next.js or Supabase import, so it runs on the proxy's Node runtime,
 * in a route handler, and under Vitest's node environment.
 */

/** Default fail-closed bound for the identity check (D-15). */
export const DEFAULT_GETCLAIMS_TIMEOUT_MS = 5000;

/** The slice of `supabase.auth.getClaims()`'s result the decision reads. */
export interface ClaimsResult {
  data: { claims: Record<string, unknown> | null } | null;
  error: { message: string } | null;
}

/** A sentinel the timeout branch resolves to so a hung call fails closed. */
const TIMED_OUT = Symbol("getClaims-timeout");

/**
 * Race `getClaims()` against a bounded timeout (D-15). Returns `true` only on a
 * resolved, error-free result that carries claims; a thrown error, a resolved
 * error, missing claims, OR a timeout all return `false` (fail-closed). The
 * timer is ALWAYS cleared on settle (resolve, reject, or timeout) so no open
 * handle is left behind — critical on the Node runtime.
 */
export async function isAuthenticatedWithin(
  getClaims: () => Promise<ClaimsResult>,
  timeoutMs: number = DEFAULT_GETCLAIMS_TIMEOUT_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });
  try {
    const result = await Promise.race([getClaims(), timeout]);
    if (result === TIMED_OUT) {
      return false; // hung auth server → deny (fail-closed)
    }
    const { data, error } = result;
    return !error && data?.claims != null;
  } catch {
    return false; // thrown error → deny (fail-closed)
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
