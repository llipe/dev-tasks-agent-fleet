/**
 * Evaluate the `proxy.ts` matcher exactly the way Next 16 does (S-222, TC-222-01, RT-05).
 *
 * A hand-rolled `new RegExp("^" + source + "$")` is NOT how Next applies
 * `config.matcher`: the source is a path-to-regexp pattern, which Next wraps
 * with an optional `/_next/data/<build-id>` prefix and a transport suffix
 * (`.json`, `.rsc`, segment `.rsc`) before compiling it. So this helper drives
 * Next's own code, end to end, in three stages:
 *
 *   1. Static extraction. At build time Next does NOT import `proxy.ts`; it parses
 *      the source with SWC and reads the exported `config` object literal
 *      (`extractExportedConstValue`). An identifier or computed value there is
 *      silently unsupported. Reading the source the same way proves the matcher
 *      Next will actually see.
 *   2. Compilation — `getMiddlewareMatchers` (build/analysis/get-page-static-info):
 *      the prefix/suffix wrapping, the zod `SourceSchema` check, and
 *      `tryToParsePath` → `regexStr`.
 *   3. Evaluation — `getMiddlewareRouteMatcher` (shared/lib/router/utils): the
 *      runtime predicate, `new RegExp(regexp).exec(pathname)`, no flags (so it is
 *      case-sensitive). It receives the PATHNAME only; the query string is not
 *      part of the match.
 *
 * These are Next internals (`next/dist/...`), pinned by the exact `next` version
 * in package.json. If an upgrade moves them, this helper fails loudly rather
 * than falling back to an approximation.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

type CompiledMatcher = { regexp: string; originalSource: string };

const swc = require("next/dist/build/swc") as {
  loadBindings: () => Promise<unknown>;
  parse: (src: string, options: { isModule: string; filename: string }) => Promise<unknown>;
};
const { extractExportedConstValue } = require("next/dist/build/analysis/extract-const-value") as {
  extractExportedConstValue: (ast: unknown, name: string) => { value: unknown } | null;
};
const { getMiddlewareMatchers } = require("next/dist/build/analysis/get-page-static-info") as {
  getMiddlewareMatchers: (
    matcher: unknown,
    nextConfig: Record<string, unknown>,
  ) => CompiledMatcher[];
};
const { getMiddlewareRouteMatcher } =
  require("next/dist/shared/lib/router/utils/middleware-route-matcher") as {
    getMiddlewareRouteMatcher: (
      matchers: CompiledMatcher[],
    ) => (pathname: string, req?: unknown, query?: unknown) => boolean;
  };

export const PROXY_SOURCE_PATH = fileURLToPath(new URL("../../proxy.ts", import.meta.url));

/** Read `config.matcher` from `proxy.ts` the way `next build` does (SWC static analysis). */
export async function extractProxyMatcher(): Promise<unknown> {
  await swc.loadBindings();
  const source = readFileSync(PROXY_SOURCE_PATH, "utf8");
  const ast = await swc.parse(source, { isModule: "unknown", filename: PROXY_SOURCE_PATH });
  const extracted = extractExportedConstValue(ast, "config");
  if (!extracted || typeof extracted.value !== "object" || extracted.value === null) {
    throw new Error("Next could not statically extract `config` from proxy.ts");
  }
  return (extracted.value as { matcher?: unknown }).matcher;
}

/**
 * Compile a matcher with Next's build-time compiler (no basePath, no i18n — the
 * panel's `next.config.ts` sets neither) and return the runtime predicate.
 */
export function compileProxyMatcher(matcher: unknown): {
  matchers: CompiledMatcher[];
  isGated: (pathname: string) => boolean;
} {
  const matchers = getMiddlewareMatchers(matcher, {});
  const predicate = getMiddlewareRouteMatcher(matchers);
  return { matchers, isGated: (pathname) => predicate(pathname) };
}
