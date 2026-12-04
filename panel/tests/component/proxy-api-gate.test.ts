import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import type { MiddlewareAuthClient, MiddlewareClientFactory } from "@/lib/supabase/auth-middleware";
import { createMiddleware } from "@/proxy";

/**
 * S-222 (#516) — what the proxy DOES on the paths the matcher now gates (D-22).
 *
 * The matcher change (tests/unit/proxy-matcher.test.ts) makes the proxy run on
 * `/api/**` image paths it used to skip. These Layer 2 cases pin the decision it
 * makes there, with an injected fake auth client:
 *
 *   TC-222-02 the public webhook route and logout keep their treatment — the
 *             proxy passes them through without a session check, including
 *             `/api/webhooks/<token>.png`, which the old matcher skipped
 *             entirely (same outcome: the handler runs and authorizes);
 *   TC-222-03 a field-guide image with a failing session check → 401 JSON, never 302;
 *   TC-222-04 a hung session check → 401 after the injected bound (fail closed).
 */

type ClaimsResult = {
  data: { claims: Record<string, unknown> | null } | null;
  error: { message: string } | null;
};

const SHA = "0123456789abcdef0123456789abcdef01234567";
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz012345_-";
const FIELD_GUIDE_IMAGE = `/api/repositories/x/field-guide/${SHA}/a.webp`;

/** A factory whose `getClaims` is the given function; records whether it was called. */
function factory(getClaims: () => Promise<ClaimsResult>): {
  make: MiddlewareClientFactory;
  calls: () => number;
} {
  let calls = 0;
  const make: MiddlewareClientFactory = () =>
    ({
      auth: {
        getClaims: () => {
          calls += 1;
          return getClaims();
        },
      } as unknown as MiddlewareAuthClient["auth"],
    }) as MiddlewareAuthClient;
  return { make, calls: () => calls };
}

function req(path: string, method = "GET"): NextRequest {
  return new NextRequest(new URL(path, "https://panel.example.com"), { method });
}

const NO_SESSION = () => Promise.resolve<ClaimsResult>({ data: { claims: null }, error: null });
const AUTH_ERROR = () => Promise.resolve<ClaimsResult>({ data: null, error: { message: "boom" } });

describe("TC-222-02 webhook and logout routes keep their public treatment", () => {
  it.each([`/api/webhooks/${TOKEN}`, `/api/webhooks/${TOKEN}.png`, "/api/auth/logout"])(
    "%s passes through with no session and no session check",
    async (path) => {
      const f = factory(NO_SESSION);
      const res = await createMiddleware(f.make)(req(path, "POST"));
      // NextResponse.next(): status 200 pass-through marker, no redirect, no 401.
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1");
      expect(res.headers.get("location")).toBeNull();
      expect(f.calls()).toBe(0);
    },
  );
});

describe("TC-222-03 a field-guide image with a failing session check", () => {
  it("returns 401 JSON (api class), not a 302 to /login", async () => {
    const f = factory(AUTH_ERROR);
    const res = await createMiddleware(f.make)(req(FIELD_GUIDE_IMAGE));
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("location")).toBeNull();
    await expect(res.json()).resolves.toEqual({ error: "UNAUTHORIZED" });
    expect(f.calls()).toBe(1);
  });
});

describe("TC-222-04 a hung session check on a field-guide image", () => {
  it("fails closed with 401 once the injected bound elapses", async () => {
    const f = factory(() => new Promise<ClaimsResult>(() => {}));
    const started = Date.now();
    const res = await createMiddleware(f.make, 25)(req(FIELD_GUIDE_IMAGE));
    expect(res.status).toBe(401);
    expect(Date.now() - started).toBeGreaterThanOrEqual(20);
    expect(f.calls()).toBe(1);
  });
});

/**
 * S-223 (#517) — TC-223-36: with no session the proxy answers the capability-less
 * field-guide paths itself (401 JSON, `api` class). The D-23 headers are not required on
 * this answer (documented exemption, spec §6.1); it carries no repository content and no
 * `FG_*` code. The capability prefix never reaches the proxy (matcher skip, TC-223-40).
 */
describe("TC-223-36 proxy 401 on the field-guide route without a capability", () => {
  const UUID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";
  it.each([
    `/api/repositories/${UUID}/field-guide/${SHA}/index.html`,
    `/api/repositories/${UUID}/field-guide/${SHA}/a.webp`,
  ])("%s → 401 JSON, no FG_ code, no repository content", async (path) => {
    const f = factory(NO_SESSION);
    const res = await createMiddleware(f.make)(req(path));
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    const text = await res.text();
    expect(text).toBe(JSON.stringify({ error: "UNAUTHORIZED" }));
    expect(text).not.toMatch(/FG_/);
    expect(f.calls()).toBe(1);
  });
});
