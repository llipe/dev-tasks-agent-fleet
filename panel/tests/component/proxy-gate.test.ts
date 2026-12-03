import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { createMiddleware, config } from "@/proxy";
import type { MiddlewareAuthClient, MiddlewareClientFactory } from "@/lib/supabase/auth-middleware";

/**
 * S-117 proxy gate (issue 217: renamed from middleware.ts to proxy.ts, Node runtime)
 * — Layer 2 behavior with an INJECTED fake auth client (spec §7.2, §14.2). No live Supabase: the gate accepts an injectable client
 * factory (the same dependency-injection posture as `lib/sse/relay.ts`), so the
 * 302-vs-401 split, cookie preservation, and fail-closed behavior are all
 * exercised deterministically.
 *
 * The fake models `getClaims()` only — the one call the authorization decision
 * is allowed to make (AC8). A fake whose factory also writes a refreshed cookie
 * onto the response lets us prove the success path returns the cookie-carrying
 * response (AC7).
 */

type ClaimsResult = {
  data: { claims: Record<string, unknown> | null } | null;
  error: { message: string } | null;
};

/** Build a fake client factory returning the given getClaims() result. */
function fakeFactory(
  result: ClaimsResult | (() => Promise<ClaimsResult>),
  opts: { refreshCookie?: { name: string; value: string } } = {},
): MiddlewareClientFactory {
  return (_request, response) => {
    // Simulate a token refresh writing a cookie onto the threaded response.
    if (opts.refreshCookie) {
      response.cookies.set(opts.refreshCookie.name, opts.refreshCookie.value);
    }
    const getClaims = typeof result === "function" ? result : () => Promise.resolve(result);
    const client: Pick<MiddlewareAuthClient, "auth"> = {
      // Only getClaims is modeled — the gate must never call anything else.
      auth: { getClaims } as unknown as MiddlewareAuthClient["auth"],
    };
    return client as MiddlewareAuthClient;
  };
}

const NO_SESSION: ClaimsResult = { data: { claims: null }, error: null };
const VALID_SESSION: ClaimsResult = {
  data: { claims: { sub: "user-1", role: "authenticated" } },
  error: null,
};
const AUTH_ERROR: ClaimsResult = { data: null, error: { message: "boom" } };

function req(path: string): NextRequest {
  return new NextRequest(new URL(path, "https://panel.example.com"));
}

/**
 * Parse a redirect `Location` header. The gate emits a RELATIVE location
 * The gate redirects with `NextResponse.redirect(request.nextUrl.clone())`, so
 * the `Location` is an ABSOLUTE same-origin URL. (A middleware redirect is
 * re-parsed by Next as an absolute URL, so a bare relative Location throws
 * `Invalid URL` — the relative-Location form is only correct in the logout
 * *route handler*, not here.) `nextUrl` is Next's proxy-normalized request URL,
 * so it carries the real forwarded host rather than the internal 0.0.0.0
 * listener. Parsing with a dummy base tolerates either shape.
 */
function parseLocation(res: Response): URL {
  const loc = res.headers.get("location");
  if (loc === null) throw new Error("no Location header");
  return new URL(loc, "http://relative.invalid");
}

describe("middleware auth gate — denial paths", () => {
  it("unauthenticated UI route → 302 to /login with the original path as redirect (AC1)", async () => {
    const mw = createMiddleware(fakeFactory(NO_SESSION));
    const res = await mw(req("/"));

    expect(res.status).toBe(302); // NextResponse.redirect with explicit 302 (spec §6.2)
    const location = res.headers.get("location");
    expect(location).not.toBeNull();
    // Regression: the redirect must be SAME-ORIGIN as the request and must never
    // leak the internal 0.0.0.0 bind address (built from nextUrl, not the raw
    // request.url). req() builds against https://panel.example.com.
    expect(location as string).not.toContain("0.0.0.0");
    const url = parseLocation(res);
    expect(url.origin).toBe("https://panel.example.com");
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("redirect")).toBe("/");
    // Never an HTML/JSON body swap — it is a redirect, not a 401.
    expect(res.headers.get("content-type")).not.toBe("application/json");
  });

  it("unauthenticated deeply-nested UI route preserves the full path in redirect", async () => {
    const mw = createMiddleware(fakeFactory(NO_SESSION));
    const res = await mw(req("/agents/dependency-update/history"));
    const url = parseLocation(res);
    expect(url.searchParams.get("redirect")).toBe("/agents/dependency-update/history");
  });

  it("redirect param round-trips a UI path WITH query (AC1)", async () => {
    const mw = createMiddleware(fakeFactory(NO_SESSION));
    const res = await mw(req("/runs/abc?tab=logs&level=error"));
    const url = parseLocation(res);
    // The query is preserved on the captured original target.
    expect(url.searchParams.get("redirect")).toBe("/runs/abc?tab=logs&level=error");
  });

  it("unauthenticated /api route → 401 JSON with content-type application/json (AC2)", async () => {
    const mw = createMiddleware(fakeFactory(NO_SESSION));
    const res = await mw(req("/api/runs/x/events/stream"));

    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("location")).toBeNull(); // never an HTML redirect
    await expect(res.json()).resolves.toEqual({ error: "UNAUTHORIZED" });
  });

  it("unauthenticated SSE stream path is treated as api → 401 JSON (AC2)", async () => {
    const mw = createMiddleware(fakeFactory(NO_SESSION));
    const res = await mw(req("/api/runs/11111111-1111-1111-1111-111111111111/events/stream"));
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("`/api` exactly is classified api → 401 JSON", async () => {
    const mw = createMiddleware(fakeFactory(NO_SESSION));
    const res = await mw(req("/api"));
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
  });
});

describe("middleware auth gate — success path", () => {
  it("valid session on a UI route passes through (AC7)", async () => {
    const mw = createMiddleware(fakeFactory(VALID_SESSION));
    const res = await mw(req("/"));
    // Pass-through NextResponse.next() carries the x-middleware-next marker and
    // is neither a redirect nor a 401.
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("valid session preserves refreshed auth cookies on the returned response (AC7)", async () => {
    const mw = createMiddleware(
      fakeFactory(VALID_SESSION, { refreshCookie: { name: "sb-access-token", value: "fresh" } }),
    );
    const res = await mw(req("/runs/abc"));
    // The gate MUST return the cookie-handler response, so the refresh survives.
    const cookie = res.cookies.get("sb-access-token");
    expect(cookie?.value).toBe("fresh");
  });

  it("valid session on an API route passes through (no 401)", async () => {
    const mw = createMiddleware(fakeFactory(VALID_SESSION));
    const res = await mw(req("/api/runs/x/events/stream"));
    expect(res.status).toBe(200);
  });
});

describe("middleware auth gate — public short-circuit", () => {
  it("/login is public — passes through without calling getClaims", async () => {
    const getClaims = vi.fn();
    const factory: MiddlewareClientFactory = () =>
      ({ auth: { getClaims } }) as unknown as MiddlewareAuthClient;
    const mw = createMiddleware(factory);
    const res = await mw(req("/login"));
    expect(res.status).toBe(200);
    expect(getClaims).not.toHaveBeenCalled();
  });

  it("/login with a redirect query is still public", async () => {
    const getClaims = vi.fn();
    const factory: MiddlewareClientFactory = () =>
      ({ auth: { getClaims } }) as unknown as MiddlewareAuthClient;
    const mw = createMiddleware(factory);
    const res = await mw(req("/login?redirect=/"));
    expect(res.status).toBe(200);
    expect(getClaims).not.toHaveBeenCalled();
  });
});

describe("middleware auth gate — fail-closed", () => {
  it("auth error on a UI route is treated as unauthenticated → 302", async () => {
    const mw = createMiddleware(fakeFactory(AUTH_ERROR));
    const res = await mw(req("/"));
    expect(res.status).toBe(302);
    expect(parseLocation(res).pathname).toBe("/login");
  });

  it("auth error on an API route is treated as unauthenticated → 401", async () => {
    const mw = createMiddleware(fakeFactory(AUTH_ERROR));
    const res = await mw(req("/api/anything"));
    expect(res.status).toBe(401);
  });

  it("a thrown error from getClaims is caught and treated as unauthenticated (fail-closed)", async () => {
    const factory: MiddlewareClientFactory = () =>
      ({
        auth: {
          getClaims: () => Promise.reject(new Error("network down")),
        },
      }) as unknown as MiddlewareAuthClient;
    const mw = createMiddleware(factory);
    const res = await mw(req("/"));
    expect(res.status).toBe(302);
    expect(parseLocation(res).pathname).toBe("/login");
  });
});

describe("middleware auth gate — expired / invalid session (AC14 consequence)", () => {
  // 12h inactivity is a Supabase project setting, not panel code. The testable
  // surface is the CONSEQUENCE: an expired/invalid cookie yields no claims, so
  // the request is denied exactly like no session at all.
  const EXPIRED: ClaimsResult = { data: { claims: null }, error: { message: "jwt expired" } };

  it("expired session on a UI route is denied → 302 (AC14)", async () => {
    const mw = createMiddleware(fakeFactory(EXPIRED));
    const res = await mw(req("/"));
    expect(res.status).toBe(302);
    expect(parseLocation(res).pathname).toBe("/login");
  });

  it("expired session on the SSE path is denied → 401 (AC14)", async () => {
    const mw = createMiddleware(fakeFactory(EXPIRED));
    const res = await mw(req("/api/runs/x/events/stream"));
    expect(res.status).toBe(401);
  });

  it("malformed / garbage cookie yielding no claims is denied", async () => {
    const garbage: ClaimsResult = { data: null, error: { message: "invalid JWT structure" } };
    const mw = createMiddleware(fakeFactory(garbage));
    const res = await mw(req("/"));
    expect(res.status).toBe(302);
  });
});

describe("middleware matcher — static assets are not gated (edge case)", () => {
  // The matcher decides whether the middleware runs AT ALL. A static asset must
  // be excluded so the gate never fires on it. We assert the exported matcher
  // regex directly (the runtime uses it to decide invocation).
  // S-225: the static-asset entry is the LAST one (the first gates `/api/**`
  // whatever its suffix). The full matcher set, compiled the way Next compiles
  // it, is pinned by tests/unit/proxy-matcher.test.ts.
  const pattern = config.matcher[config.matcher.length - 1];
  const re = new RegExp(`^${pattern}$`);

  it("excludes _next/static, _next/image, favicon, and image assets", () => {
    expect(re.test("/_next/static/chunks/main.js")).toBe(false);
    expect(re.test("/_next/image")).toBe(false);
    expect(re.test("/favicon.ico")).toBe(false);
    expect(re.test("/logo.svg")).toBe(false);
    expect(re.test("/brand.png")).toBe(false);
    expect(re.test("/photo.jpeg")).toBe(false);
    expect(re.test("/icon.webp")).toBe(false);
  });

  it("still matches (gates) pages, api, and the SSE path", () => {
    expect(re.test("/")).toBe(true);
    expect(re.test("/agents/x")).toBe(true);
    expect(re.test("/runs/y")).toBe(true);
    expect(re.test("/api/runs/z/events/stream")).toBe(true);
    expect(re.test("/login")).toBe(true); // matched, then short-circuited as public
  });
});

describe("middleware auth gate — concurrent near-expiry refresh (no thrash)", () => {
  it("concurrent requests sharing a near-expiry token each get one getClaims call", async () => {
    let calls = 0;
    const factory: MiddlewareClientFactory = (_req, response) => {
      response.cookies.set("sb-access-token", `refreshed-${calls}`);
      return {
        auth: {
          getClaims: () => {
            calls += 1;
            return Promise.resolve(VALID_SESSION);
          },
        },
      } as unknown as MiddlewareAuthClient;
    };
    const mw = createMiddleware(factory);
    const results = await Promise.all([mw(req("/")), mw(req("/agents/x")), mw(req("/runs/y"))]);
    // Each request independently verifies once — no shared mutable retry loop
    // that could thrash. Three requests → three verifications, all succeed.
    expect(calls).toBe(3);
    for (const res of results) {
      expect(res.status).toBe(200);
      expect(res.cookies.get("sb-access-token")).toBeTruthy();
    }
  });
});

describe("proxy auth gate — fail-closed getClaims() timeout (issue 217 D-15)", () => {
  // The Edge → Node runtime move (ADR-008) removes the platform's implicit
  // per-request time budget. A hung getClaims() must therefore be raced against
  // a bounded timeout and fail CLOSED — deny exactly like an auth error. The
  // timeout is injectable (2nd arg to createMiddleware) so these are fast and
  // deterministic with a tiny bound; production uses 5000ms.

  /** A factory whose getClaims() never settles — models a hung Auth server. */
  function hungFactory(onCall?: () => void): MiddlewareClientFactory {
    return () =>
      ({
        auth: {
          getClaims: () => {
            onCall?.();
            return new Promise(() => {
              /* never resolves */
            });
          },
        },
      }) as unknown as MiddlewareAuthClient;
  }

  it("a never-resolving getClaims on a UI route fails closed → 302 /login within the bound", async () => {
    const mw = createMiddleware(hungFactory(), 20);
    const res = await mw(req("/"));
    expect(res.status).toBe(302);
    expect(parseLocation(res).pathname).toBe("/login");
  });

  it("a never-resolving getClaims on an API route fails closed → 401 JSON within the bound", async () => {
    const mw = createMiddleware(hungFactory(), 20);
    const res = await mw(req("/api/runs/x/events/stream"));
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("a never-resolving getClaims on the SSE path fails closed → 401", async () => {
    const mw = createMiddleware(hungFactory(), 20);
    const res = await mw(req("/api/runs/11111111-1111-1111-1111-111111111111/events/stream"));
    expect(res.status).toBe(401);
  });

  it("the internal route branch is unaffected by the timeout (never calls getClaims)", async () => {
    let called = false;
    const mw = createMiddleware(
      hungFactory(() => {
        called = true;
      }),
      20,
    );
    const res = await mw(req("/api/internal/schedules/abc/fire"));
    // Internal class is a pass-through (NextResponse.next), never a 401/302 and
    // never a session check — the handler enforces the shared secret.
    expect(res.status).toBe(200);
    expect(called).toBe(false);
  });

  it("clears the timer on a fast resolve (no open handle, no deny)", async () => {
    // A healthy getClaims resolving well within the bound must pass through, and
    // the timeout timer must be cleared so no handle leaks. We assert the
    // success behavior; a leaked timer would otherwise keep the event loop
    // alive and surface as an unhandled-timeout warning under Vitest.
    const mw = createMiddleware(fakeFactory(VALID_SESSION), 10_000);
    const res = await mw(req("/"));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("clears the timer on a settled error (fail-closed, no open handle)", async () => {
    const mw = createMiddleware(fakeFactory(AUTH_ERROR), 10_000);
    const res = await mw(req("/"));
    expect(res.status).toBe(302);
  });
});

describe("proxy auth gate — the tower routes (S-223, TC-223-19)", () => {
  it("lets an unauthenticated POST /api/tower/ingest through to the handler, with no session check", async () => {
    let called = false;
    const mw = createMiddleware(
      fakeFactory(() => {
        called = true;
        return Promise.resolve(NO_SESSION);
      }),
    );
    const res = await mw(
      new NextRequest(new URL("/api/tower/ingest", "https://panel.example.com"), {
        method: "POST",
      }),
    );
    // A pass-through, never a 401/302: the handler's bearer-token check decides.
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(called).toBe(false);
  });

  it("answers an unauthenticated GET /api/tower/repositories with 401 JSON", async () => {
    const mw = createMiddleware(fakeFactory(NO_SESSION));
    const res = await mw(req("/api/tower/repositories"));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: "UNAUTHORIZED" });
  });
  // S-225 (#493), TC-225-20 (PRD AC-23, FR-4): both read paths refuse a
  // request with no session, and a tower token is not a read credential. The
  // gate answers itself: a pass-through would be a 200 from `NextResponse.next()`.
  it("TC-225-20: both read paths answer 401 JSON with no cookie, and with only a tower bearer token", async () => {
    const mw = createMiddleware(fakeFactory(NO_SESSION));
    const token = `twr_abcdefghijkl.${"s".repeat(43)}`;
    for (const path of [
      "/api/tower/repositories",
      "/api/tower/repositories/llipe/riel",
      "/api/tower/repositories/Llipe/Riel?scope=all&show_hidden=true",
    ]) {
      const variants: Record<string, string>[] = [{}, { authorization: `Bearer ${token}` }];
      for (const headers of variants) {
        const res = await mw(
          new NextRequest(new URL(path, "https://panel.example.com"), { headers }),
        );
        expect(res.status, path).toBe(401);
        expect(res.headers.get("location")).toBeNull();
        await expect(res.json()).resolves.toEqual({ error: "UNAUTHORIZED" });
      }
    }
  });

  // S-232 (#500), SN-14, SN-15 (S-232-AC-2, PRD AC-23, ADR-008): the tower
  // stream is gated by the proxy like the read paths. No cookie, an expired
  // session and a tower bearer token alone are all 401 JSON, never a 302 and
  // never a pass-through to the handler (which would open a stream).
  it("SN-14, SN-15: GET /api/tower/stream answers 401 JSON with no cookie, an expired session or only a tower token", async () => {
    const token = `twr_abcdefghijkl.${"s".repeat(43)}`;
    const EXPIRED: ClaimsResult = { data: { claims: null }, error: { message: "jwt expired" } };
    for (const result of [NO_SESSION, EXPIRED]) {
      for (const headers of [
        { accept: "text/event-stream" },
        { accept: "text/event-stream", authorization: `Bearer ${token}` },
      ] as Record<string, string>[]) {
        const mw = createMiddleware(fakeFactory(result));
        const res = await mw(
          new NextRequest(new URL("/api/tower/stream", "https://panel.example.com"), { headers }),
        );
        expect(res.status).toBe(401);
        expect(res.headers.get("location")).toBeNull();
        expect(res.headers.get("x-middleware-next")).toBeNull();
        expect(res.headers.get("content-type")).toMatch(/^application\/json/);
        await expect(res.json()).resolves.toEqual({ error: "UNAUTHORIZED" });
      }
    }
  });

  it("SN-14 positive control: with a session, GET /api/tower/stream passes through to the handler", async () => {
    const mw = createMiddleware(fakeFactory(VALID_SESSION));
    const res = await mw(req("/api/tower/stream"));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  // S-226 (#494), SN-09: a Server Action is a POST to its page's path with a
  // `Next-Action` header. The gate refuses it before any render or action runs:
  // 302 to /login, with no session, an auth error, or a tower bearer token.
  it("SN-09: an unauthenticated Server Action POST to /tower is redirected to /login", async () => {
    const token = `twr_abcdefghijkl.${"s".repeat(43)}`;
    for (const result of [NO_SESSION, AUTH_ERROR]) {
      for (const extra of [{}, { authorization: `Bearer ${token}` }] as Record<string, string>[]) {
        const mw = createMiddleware(fakeFactory(result));
        const res = await mw(
          new NextRequest(new URL("/tower", "https://panel.example.com"), {
            method: "POST",
            headers: {
              "next-action": "7f00000000000000000000000000000000000000",
              "content-type": "text/plain;charset=UTF-8",
              accept: "text/x-component",
              ...extra,
            },
            body: JSON.stringify(["e2e/sn09"]),
          }),
        );
        expect(res.status).toBe(302);
        expect(parseLocation(res).pathname).toBe("/login");
        expect(res.headers.get("x-middleware-next")).toBeNull();
      }
    }
  });

  it("SN-09: with a session, the Server Action POST to /tower passes through", async () => {
    const mw = createMiddleware(fakeFactory(VALID_SESSION));
    const res = await mw(
      new NextRequest(new URL("/tower", "https://panel.example.com"), {
        method: "POST",
        headers: { "next-action": "7f00000000000000000000000000000000000000" },
        body: "[]",
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });
});
