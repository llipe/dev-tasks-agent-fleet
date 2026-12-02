/**
 * The field-guide capability (S-223 / #517; spec §12.1, D-38).
 *
 * A guide is shown in an opaque-origin sandboxed frame, whose subresource and
 * link requests carry no `SameSite=Lax` session cookie (spike TC-223-29). The
 * repository page therefore mints a short-lived capability bound to one
 * repository and one commit, and the frame URL carries it as its first path
 * segment, so relative links and assets inherit it:
 *
 *   /api/repositories/{id}/field-guide/{sha}/~cap.{exp}.{mac}/{path}
 *
 *   exp = Unix seconds, now + 3,600
 *   mac = base64url(HMAC-SHA256(K, `${repoId}|${sha}|${exp}`))
 *   K   = HKDF-SHA256(ikm = SUPABASE_SERVICE_ROLE_KEY, salt = "",
 *                     info = "field-guide-cap-v1", 32 bytes), once per process
 *
 * No new secret: every Fly machine derives the same key, so any machine
 * verifies any machine's capability. Rotating `SUPABASE_SERVICE_ROLE_KEY`
 * invalidates every open capability (the frames get 401 and re-mint on reload).
 *
 * Verification accepts only `exp > now` and `exp ≤ now + 3,600 + 60` (clock
 * skew bound), a canonical decimal `exp`, and a MAC equal to the expected one
 * under a constant-time compare (`timingSafeEqual`, after a length check). It
 * never throws on input. A missing key fails closed: no signer, so nothing is
 * minted and nothing is accepted — there is no fallback key.
 *
 * The capability is a bearer credential: it is never logged (callers record
 * `auth: "session" | "capability"` only) and never rendered for copying.
 */

import "server-only";
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

export const CAPABILITY_SEGMENT_PREFIX = "~cap.";
export const CAPABILITY_TTL_SECONDS = 3_600;
export const CAPABILITY_SKEW_SECONDS = 60;
export const CAPABILITY_HKDF_INFO = "field-guide-cap-v1";
const KEY_BYTES = 32;
/** Canonical decimal seconds: no sign, no leading zero, at most 12 digits. */
const EXP_RE = /^[1-9][0-9]{0,11}$/;

export interface CapabilitySigner {
  /** A capability for `(repoId, sha)` that expires one hour after `nowMs`. */
  mint(repoId: string, sha: string, nowMs: number): string;
  /** True only for an unexpired capability minted by this key for exactly `(repoId, sha)`. */
  verify(capability: string, repoId: string, sha: string, nowMs: number): boolean;
}

/** HKDF-SHA256 of the input key material, empty salt, D-38 info, 32 bytes. */
export function deriveCapabilityKey(ikm: string): Uint8Array {
  if (typeof ikm !== "string" || ikm.trim() === "") {
    throw new Error("capability key material is missing");
  }
  return new Uint8Array(hkdfSync("sha256", ikm, "", CAPABILITY_HKDF_INFO, KEY_BYTES));
}

export function createCapabilitySigner(key: Uint8Array): CapabilitySigner {
  if (!(key instanceof Uint8Array) || key.byteLength !== KEY_BYTES) {
    throw new Error("capability key must be 32 bytes");
  }
  const k = Buffer.from(key);
  const macOf = (repoId: string, sha: string, exp: number): string =>
    createHmac("sha256", k).update(`${repoId}|${sha}|${exp}`).digest("base64url");

  return {
    mint(repoId, sha, nowMs) {
      const exp = Math.floor(nowMs / 1000) + CAPABILITY_TTL_SECONDS;
      return `${exp}.${macOf(repoId, sha, exp)}`;
    },
    verify(capability, repoId, sha, nowMs) {
      if (typeof capability !== "string" || typeof repoId !== "string" || typeof sha !== "string") {
        return false;
      }
      const dot = capability.indexOf(".");
      if (dot < 0) return false;
      const expText = capability.slice(0, dot);
      const mac = capability.slice(dot + 1);
      if (!EXP_RE.test(expText)) return false;
      const exp = Number(expText);
      const now = Math.floor(nowMs / 1000);
      if (!(exp > now) || exp > now + CAPABILITY_TTL_SECONDS + CAPABILITY_SKEW_SECONDS) {
        return false;
      }
      const expected = Buffer.from(macOf(repoId, sha, exp), "utf8");
      const given = Buffer.from(mac, "utf8");
      if (given.length !== expected.length) return false;
      return timingSafeEqual(given, expected);
    },
  };
}

let memo: { ikm: string; signer: CapabilitySigner } | null = null;

/**
 * The process signer, derived from `SUPABASE_SERVICE_ROLE_KEY` once per key
 * material. Null when the variable is missing or blank (fail closed).
 */
export function capabilitySignerFromEnv(
  env: Record<string, string | undefined> = process.env,
): CapabilitySigner | null {
  const ikm = env.SUPABASE_SERVICE_ROLE_KEY;
  if (typeof ikm !== "string" || ikm.trim() === "") return null;
  if (memo?.ikm !== ikm) {
    memo = { ikm, signer: createCapabilitySigner(deriveCapabilityKey(ikm)) };
  }
  return memo.signer;
}

/**
 * Splits a FIRST path segment that starts with `~cap.` off the delivered
 * segments. Only one segment is ever stripped; a `~cap.` segment anywhere else
 * is a literal folder name and goes through the path rules unchanged.
 */
export function splitCapabilitySegment(segments: readonly string[]): {
  capability: string | null;
  rest: string[];
} {
  const first = segments[0];
  if (typeof first === "string" && first.startsWith(CAPABILITY_SEGMENT_PREFIX)) {
    return { capability: first.slice(CAPABILITY_SEGMENT_PREFIX.length), rest: segments.slice(1) };
  }
  return { capability: null, rest: [...segments] };
}

/** The frame URL for a capability (spec §12.1). `id` and `sha` are already validated. */
export function fieldGuideCapabilityUrl(
  repoId: string,
  sha: string,
  capability: string,
  file = "index.html",
): string {
  return `/api/repositories/${repoId}/field-guide/${sha}/${CAPABILITY_SEGMENT_PREFIX}${capability}/${file}`;
}
