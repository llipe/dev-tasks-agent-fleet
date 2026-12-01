import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

import { config } from "@/proxy";

/**
 * S-225 (#493) — the proxy matcher, evaluated the way Next 16 evaluates it
 * (PRD AC-23, ADR-008, D-27; verifier Wave A rollup W-1).
 *
 * The matcher decides whether `proxy.ts` — the panel's ONLY authorization
 * chokepoint — runs at all. A path the matcher skips is never gated, so a
 * route handler without its own session check is served to anyone.
 *
 * No hand-rolled regex here: the test loads Next's own compilation
 * (`getMiddlewareMatchers` from `next/dist/build/analysis/get-page-static-info`,
 * which turns each `config.matcher` source into the regexp Next ships in the
 * middleware manifest, via its bundled path-to-regexp) and Next's own runtime
 * check (`getMiddlewareRouteMatcher`), so the assertions see exactly what the
 * server sees, including the `/_next/data` prefix and `.rsc` suffix Next adds.
 * These are Next internals; if a Next upgrade moves them this test fails to
 * load, which is the signal to re-point it, not to drop it.
 */

type CompiledMatcher = { regexp: string; originalSource: string };

const require = createRequire(import.meta.url);
const { getMiddlewareMatchers } = require("next/dist/build/analysis/get-page-static-info") as {
  getMiddlewareMatchers: (
    matchers: string | string[],
    nextConfig: Record<string, unknown>,
  ) => CompiledMatcher[];
};
const { getMiddlewareRouteMatcher } =
  require("next/dist/shared/lib/router/utils/middleware-route-matcher") as {
    getMiddlewareRouteMatcher: (
      matchers: CompiledMatcher[],
    ) => (pathname: string, req: { headers: Record<string, string> }, query: object) => boolean;
  };

// The panel's next.config.ts sets neither `basePath` nor `i18n`, the two
// settings that change how Next compiles a matcher.
const compiled = getMiddlewareMatchers(config.matcher, {});
const routeMatcher = getMiddlewareRouteMatcher(compiled);

/** True when Next would run the proxy (the auth gate) for `pathname`. */
function gated(pathname: string): boolean {
  return routeMatcher(pathname, { headers: {} }, {});
}

describe("proxy matcher — every /api/** path is gated whatever its suffix (S-225, PRD AC-23)", () => {
  it.each([
    // The W-1 case: a registered repository whose name ends in an image extension.
    "/api/tower/repositories/acme/icons.svg",
    "/api/tower/repositories/acme/x.png",
    "/api/tower/repositories/acme/x.jpg",
    "/api/tower/repositories/acme/x.jpeg",
    "/api/tower/repositories/acme/x.gif",
    "/api/tower/repositories/acme/x.webp",
    "/api/tower/repositories/acme/x.ico",
    "/api/tower/repositories/e2e/icons.svg",
    "/api/tower/repositories/icons.svg/console",
    "/api/runs/a.ico",
    "/api/runs/a.svg/events/stream",
    "/api/favicon.ico",
    "/api/_next/static/x.png",
    "/api/x.png",
  ])("gates %s", (pathname) => {
    expect(gated(pathname)).toBe(true);
  });

  it.each([
    "/api",
    "/api/tower/repositories",
    "/api/tower/repositories/acme/console",
    "/api/tower/ingest",
    "/api/runs/z/events/stream",
    "/api/internal/fire-due-schedules",
  ])("still gates %s", (pathname) => {
    expect(gated(pathname)).toBe(true);
  });

  it("still gates pages", () => {
    expect(gated("/")).toBe(true);
    expect(gated("/tower")).toBe(true);
    expect(gated("/agents/x")).toBe(true);
    expect(gated("/runs/y")).toBe(true);
    expect(gated("/login")).toBe(true); // matched, then short-circuited as public
  });
});

describe("proxy matcher — static assets outside /api are still not gated", () => {
  it.each([
    "/_next/static/chunks/main.js",
    "/_next/static/media/logo.svg",
    "/_next/image",
    "/favicon.ico",
    "/logo.svg",
    "/brand.png",
    "/photo.jpg",
    "/photo.jpeg",
    "/anim.gif",
    "/icon.webp",
    "/icons/sprite.svg",
  ])("does not gate %s", (pathname) => {
    expect(gated(pathname)).toBe(false);
  });

  it("does not gate a path that only starts with the letters 'api' but is not under /api/", () => {
    expect(gated("/apidocs.png")).toBe(false);
    expect(gated("/api-logo.svg")).toBe(false);
  });
});
