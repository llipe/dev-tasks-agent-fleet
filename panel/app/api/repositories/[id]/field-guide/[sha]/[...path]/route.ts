/**
 * SPIKE STUB (S-223 task 5.0a, TC-223-29, D-33) — not the field-guide route.
 *
 * Serves the fixture guide under `tests/e2e/fixtures/field-guide-spike/` with
 * the D-23 header set (CORP `same-origin`, CSP `sandbox allow-scripts
 * allow-popups`) so `tests/e2e/frame-assets.spike.spec.ts` can record whether a
 * sandboxed (opaque-origin) frame's subresource requests carry the panel
 * session cookie and pass CORP. The path sits behind the `proxy.ts` session
 * gate like the real route will.
 *
 * Disabled unless `FIELD_GUIDE_SPIKE=1` is set on the server: every request
 * gets a 404 otherwise. The real route replaces this file once the spike passes.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

const FIXTURE_ROOT = path.join(process.cwd(), "tests", "e2e", "fixtures", "field-guide-spike");

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  webp: "image/webp",
  woff2: "font/woff2",
};

const CSP = [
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

function headers(contentType: string, ok: boolean): Headers {
  return new Headers({
    "Content-Type": contentType,
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": ok ? "private, max-age=300" : "no-store",
  });
}

function notFound(): Response {
  return new Response("FG_NOT_FOUND", {
    status: 404,
    headers: headers("text/plain; charset=utf-8", false),
  });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; sha: string; path: string[] }> },
): Promise<Response> {
  if (process.env.FIELD_GUIDE_SPIKE !== "1") return notFound();
  const { path: segments } = await context.params;
  if (segments.some((s) => s === "" || s === "." || s === ".." || /[\\/%]/.test(s))) {
    return notFound();
  }
  const ext = segments[segments.length - 1]?.split(".").pop()?.toLowerCase() ?? "";
  const type = TYPES[ext];
  if (!type) return notFound();
  try {
    const bytes = await readFile(path.join(FIXTURE_ROOT, ...segments));
    return new Response(new Uint8Array(bytes), { status: 200, headers: headers(type, true) });
  } catch {
    return notFound();
  }
}
