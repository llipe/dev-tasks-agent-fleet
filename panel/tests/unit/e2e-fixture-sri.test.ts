import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The field-guide frame fixture loads its CDN probe with SRI. TC-223-42
 * (`tests/e2e/frame-assets.spec.ts`) is opt-in and never runs in CI, so this
 * guard keeps the fixture's `integrity` hash and the body the E2E test serves
 * for the probe in step: if they drift, the browser blocks the probe and
 * TC-223-42 fails the next time someone runs it.
 */
const PANEL = resolve(__dirname, "../..");
const FIXTURE = resolve(PANEL, "tests/e2e/fixtures/field-guide-frame/index.html");
const SPEC = resolve(PANEL, "tests/e2e/frame-assets.spec.ts");

describe("field-guide frame fixture — CDN probe SRI", () => {
  const html = readFileSync(FIXTURE, "utf8");
  const spec = readFileSync(SPEC, "utf8");

  it("loads the probe with integrity and crossorigin=anonymous", () => {
    const script = /<script\s[^>]*fg-probe@1\/probe\.js[^>]*>/.exec(html)?.[0];
    expect(script).toBeDefined();
    expect(script).toMatch(/\bintegrity="sha384-[A-Za-z0-9+/]+={0,2}"/);
    expect(script).toMatch(/\bcrossorigin="anonymous"/);
  });

  it("pins the exact body the E2E test serves for the probe", () => {
    const integrity = /\bintegrity="(sha384-[^"]+)"/.exec(html)?.[1];
    const body = /const CDN_PROBE_BODY = "((?:[^"\\]|\\.)*)";/.exec(spec)?.[1];
    expect(body).toBeDefined();
    const expected = `sha384-${createHash("sha384")
      .update(body as string)
      .digest("base64")}`;
    expect(integrity).toBe(expected);
  });

  it("answers the probe with ACAO, as the CORS-mode SRI fetch requires", () => {
    expect(spec).toMatch(/CDN_PROBE_HEADERS = \{ "access-control-allow-origin": "\*" \}/);
    expect(spec.match(/headers: CDN_PROBE_HEADERS/g)?.length).toBe(2);
  });
});
