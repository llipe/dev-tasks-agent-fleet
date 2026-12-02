/**
 * The field-guide extension allowlist (S-223 / #517; D-23, DF-19).
 *
 * The extension is the text after the last `.` of the file name, matched
 * case-insensitively (`.PNG` is `image/png`). A name with no `.`, a dotfile
 * (`.env`), or an empty extension has no type. Anything outside the list is a
 * 415. Values left open by the test plan are pinned here: `md` →
 * `text/markdown`, `yaml`/`yml` → `text/yaml` (shown as text), `ico` →
 * `image/x-icon`. Every text type carries `charset=utf-8`.
 */

export const FIELD_GUIDE_CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  yaml: "text/yaml; charset=utf-8",
  yml: "text/yaml; charset=utf-8",
});

/** The content type for a file name, or null when its extension is not allowlisted. */
export function contentTypeFor(fileName: string): string | null {
  if (typeof fileName !== "string") return null;
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return null; // no extension, or a dotfile such as `.env`
  const ext = fileName.slice(dot + 1).toLowerCase();
  return Object.hasOwn(FIELD_GUIDE_CONTENT_TYPES, ext)
    ? (FIELD_GUIDE_CONTENT_TYPES[ext] ?? null)
    : null;
}
