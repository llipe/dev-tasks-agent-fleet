import { describe, expect, it } from "vitest";
import { classifyRoute } from "@/lib/auth/route-policy";

// Layer 1 unit coverage for the pure route classifier (S-116, spec §7.3). The
// redirect-vs-401 split is security-relevant and must be testable without a
// server. Unknown paths are fail-closed to `ui`.

describe("classifyRoute (spec §7.3)", () => {
  it("classifies /login as public", () => {
    expect(classifyRoute("/login")).toBe("public");
  });

  // S-120: logout is a session-ENDING action and MUST reach its handler even
  // when the session is expiring/invalid — otherwise the gate would 401 the
  // POST before it could clear cookies, and logout would be self-defeating. It
  // is POST-only (a GET is not a route), so classifying it `public` does not
  // widen any read surface.
  it("classifies /api/auth/logout as public (S-120 — session-ending, must be reachable)", () => {
    expect(classifyRoute("/api/auth/logout")).toBe("public");
  });

  it.each(["/", "/agents/x", "/agents/foo-bar", "/runs/01J8XQ2F", "/dev/gallery"])(
    "classifies UI page %s as ui",
    (p) => {
      expect(classifyRoute(p)).toBe("ui");
    },
  );

  it.each(["/api", "/api/", "/api/agents/x/invoke", "/api/runs/abc/events/stream"])(
    "classifies API path %s as api",
    (p) => {
      expect(classifyRoute(p)).toBe("api");
    },
  );

  it("still gates other /api/auth/* paths as api (only the exact logout path is public)", () => {
    expect(classifyRoute("/api/auth")).toBe("api");
    expect(classifyRoute("/api/auth/logout/extra")).toBe("api");
    expect(classifyRoute("/api/auth/whoami")).toBe("api");
  });

  // S-153: the scheduler internal surface is NOT session-gated (the caller is
  // pg_cron via pg_net, which holds no cookie) but is NEVER public — each
  // handler enforces a shared-secret check. The middleware uses `internal` to
  // skip the session gate and let the request reach that check.
  it.each([
    "/api/internal",
    "/api/internal/schedules/abc/fire",
    "/api/internal/notifications/digest",
  ])("classifies internal scheduler path %s as internal", (p) => {
    expect(classifyRoute(p)).toBe("internal");
  });

  it("does not treat a sibling like /api/internalish as internal (stays api)", () => {
    expect(classifyRoute("/api/internalish")).toBe("api");
  });

  // S-169 (#314, D-W2): inbound webhooks come from GitHub, which holds no
  // session. Same class as the scheduler surface: the gate declines the session
  // check and the handler's HMAC verification is the authorization.
  it.each(["/api/webhooks", "/api/webhooks/abc", "/api/webhooks/abc/extra"])(
    "classifies inbound webhook path %s as internal",
    (p) => {
      expect(classifyRoute(p)).toBe("internal");
    },
  );

  it.each(["/api/webhooksx", "/api/webhook", "/webhooks", "/webhooks/abc"])(
    "keeps %s session-gated (sibling API path or the UI page)",
    (p) => {
      expect(classifyRoute(p)).not.toBe("internal");
    },
  );

  // S-223 (#491, D-56, TC-223-17): the tower ingest endpoint is called by the
  // dev-tasks CLI, which holds no session; its handler's bearer-token check is
  // the authorization. Matched EXACTLY: every other `/api/tower/**` path is a
  // session-gated read (class `api`, spec §7).
  it("TC-223-17: classifies /api/tower/ingest as internal", () => {
    expect(classifyRoute("/api/tower/ingest")).toBe("internal");
  });

  it.each([
    "/api/tower",
    "/api/tower/",
    "/api/tower/ingest/",
    "/api/tower/ingest/x",
    "/api/tower/ingestx",
    "/api/tower/repositories",
    "/api/tower/repositories/o/n",
    "/api/tower/stream",
  ])("TC-223-18: keeps %s class api (session-gated)", (p) => {
    expect(classifyRoute(p)).toBe("api");
  });

  it.each(["/API/tower/ingest", "/tower"])("TC-223-18: classifies %s as ui", (p) => {
    expect(classifyRoute(p)).toBe("ui");
  });

  it("fails closed: an unknown path defaults to ui", () => {
    expect(classifyRoute("/some/future/route")).toBe("ui");
  });

  it("fails closed: empty or non-string input defaults to ui", () => {
    expect(classifyRoute("")).toBe("ui");
    // @ts-expect-error — exercising the defensive non-string branch
    expect(classifyRoute(undefined)).toBe("ui");
  });

  it("does not treat a path merely containing 'login' as public", () => {
    expect(classifyRoute("/agents/login-service")).toBe("ui");
    expect(classifyRoute("/login/extra")).toBe("ui");
  });

  it("does not treat a path merely starting with 'api' (no slash) as api", () => {
    expect(classifyRoute("/apiary")).toBe("ui");
  });
});
