/**
 * The field-guide response headers (S-223 / #517; D-23 as amended by D-34 and
 * D-38; spec §6.1, §12, §12.1).
 *
 * Every response the route handler produces carries the full set, errors
 * included (DF-09). The CSP `sandbox` directive keeps a guide sandboxed even
 * when it is opened outside the frame (full screen). Guides cannot `fetch`
 * (`connect-src 'none'`).
 *
 * `Cross-Origin-Resource-Policy` (D-38, TC-223-41): `cross-origin` when the
 * request URL carries a capability segment — the opaque-origin frame's own
 * subresources are cross-origin requests and `same-origin` blocks them (spike
 * TC-223-29) — and `same-origin` otherwise. `Referrer-Policy: no-referrer`
 * stays, so the capability never leaves in a `Referer` header.
 *
 * `Access-Control-Allow-Origin: *` (D-39, TC-223-25): a font fetch is CORS
 * mode, and from the opaque-origin frame it carries `Origin: null`. The route
 * sets `fontCors` only on a 200 that a valid capability (not a session)
 * authorised and whose file is a font (`isFieldGuideFontFile`). Nothing else
 * gets any `Access-Control-Allow-*` header, and `-Credentials` is never sent:
 * a wildcard is not a credentialed grant, so a session cookie never unlocks a
 * read; a page can read a font only if it already holds the capability URL.
 */

export const FIELD_GUIDE_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
  "sandbox allow-scripts allow-popups",
].join("; ");

export const FIELD_GUIDE_SUCCESS_CACHE_CONTROL = "private, max-age=300";
export const FIELD_GUIDE_ERROR_CACHE_CONTROL = "no-store";

export function fieldGuideHeaders(opts: {
  ok: boolean;
  contentType: string;
  /** The request URL carries a `~cap.` segment. */
  capability: boolean;
  /** D-39: a capability-authorised font. Applied only when `ok`. */
  fontCors?: boolean;
}): Headers {
  const headers = new Headers({
    "Content-Type": opts.contentType,
    "Content-Security-Policy": FIELD_GUIDE_CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": opts.capability ? "cross-origin" : "same-origin",
    "Cache-Control": opts.ok ? FIELD_GUIDE_SUCCESS_CACHE_CONTROL : FIELD_GUIDE_ERROR_CACHE_CONTROL,
  });
  if (opts.ok && opts.fontCors === true) headers.set("Access-Control-Allow-Origin", "*");
  return headers;
}

/**
 * D-39 as narrowed by D-43: the font extensions that may carry
 * `Access-Control-Allow-Origin: *`. `.ttf`/`.otf` are not here: the D-23
 * allowlist (`content-type.ts`) answers them 415 `FG_TYPE`, so they never
 * reach a 200 (pinned by RKV TC-226-27).
 */
export const FIELD_GUIDE_FONT_EXTENSIONS: readonly string[] = ["woff", "woff2"];

/** Whether a file name is a `.woff`/`.woff2` font by extension, case-insensitively (D-39, D-43). */
export function isFieldGuideFontFile(fileName: string): boolean {
  if (typeof fileName !== "string") return false;
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return false;
  return FIELD_GUIDE_FONT_EXTENSIONS.includes(fileName.slice(dot + 1).toLowerCase());
}
