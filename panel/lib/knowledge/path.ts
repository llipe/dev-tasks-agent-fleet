/**
 * Field-guide path normalisation (S-223 / #517; spec §6.1.1, DF-10).
 *
 * Next.js decodes the request path exactly once before the handler sees
 * `params.path`. This module performs NO further decoding and applies, in
 * order:
 *
 *   1. 1–16 segments; each ≤ 255 characters; all of them joined by `/` ≤ 1,024.
 *   2. Reject a segment that is empty, `.` or `..`, or contains `/`, `\`, `%`,
 *      `?`, `#`, NUL, a character below U+0020, or U+007F. Rejecting `%` after
 *      Next's single decode refuses every double-encoded form.
 *   3. The repository path is `docs/field-guide/` + the segments joined by `/`,
 *      unchanged. The reader passes each segment through `encodeURIComponent`
 *      into the GitHub URL, so no user character reaches the query string.
 *
 * RF-02 (pinned): "characters" are Unicode code points; the 1,024 total counts
 * the delivered segments and their `/` separators, not the `docs/field-guide/`
 * prefix.
 *
 * A rejection is a 404 with no GitHub call; this module never throws.
 */

export const GUIDE_PATH_PREFIX = "docs/field-guide/";
export const GUIDE_PATH_MAX_SEGMENTS = 16;
export const GUIDE_PATH_MAX_SEGMENT_CHARS = 255;
export const GUIDE_PATH_MAX_TOTAL_CHARS = 1_024;

export type GuidePathResult =
  | { ok: true; repositoryPath: string; segments: readonly string[] }
  | { ok: false };

/** Code points in one string. */
function codePoints(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    // A high surrogate followed by a low one is one code point.
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
    }
    n += 1;
  }
  return n;
}

/** Characters (code points) of the segments joined by `/` (RF-02). */
export function guidePathChars(segments: readonly string[]): number {
  let total = Math.max(segments.length - 1, 0);
  for (const s of segments) total += codePoints(s);
  return total;
}

function segmentAllowed(segment: string): boolean {
  if (segment === "" || segment === "." || segment === "..") return false;
  if (codePoints(segment) > GUIDE_PATH_MAX_SEGMENT_CHARS) return false;
  for (let i = 0; i < segment.length; i += 1) {
    const c = segment.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return false;
    // / \ % ? #
    if (c === 0x2f || c === 0x5c || c === 0x25 || c === 0x3f || c === 0x23) return false;
  }
  return true;
}

export function normaliseGuidePath(segments: unknown): GuidePathResult {
  if (!Array.isArray(segments)) return { ok: false };
  if (segments.length < 1 || segments.length > GUIDE_PATH_MAX_SEGMENTS) return { ok: false };
  const delivered: string[] = [];
  for (const segment of segments) {
    if (typeof segment !== "string" || !segmentAllowed(segment)) return { ok: false };
    delivered.push(segment);
  }
  if (guidePathChars(delivered) > GUIDE_PATH_MAX_TOTAL_CHARS) return { ok: false };
  return {
    ok: true,
    repositoryPath: `${GUIDE_PATH_PREFIX}${delivered.join("/")}`,
    segments: delivered,
  };
}
