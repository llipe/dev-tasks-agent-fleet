/**
 * Pure route classification for the auth gate (S-116, spec §7.2/§7.3).
 *
 * The middleware (S-117) is the single authorization decision point. The
 * redirect-vs-401 split is security-relevant, so the decision is factored into
 * this **pure** function — no `NextRequest`, no I/O — so it can be exhaustively
 * unit-tested without a running server (spec §7.2 requirement 3).
 *
 * Fail-closed: an unrecognized path is treated as `ui`, i.e. gated behind a
 * redirect to login. A new route added later without touching this file is
 * therefore protected by default rather than exposed by default.
 */

export type RoutePolicy = "public" | "ui" | "api" | "internal";

/**
 * Classifies a request pathname into a gate policy.
 *
 * | Pathname            | Policy     |
 * | ------------------- | ---------- |
 * | `/login`            | `public`   |
 * | `/api/auth/logout`  | `public`   | (S-120 — session-ending, must be reachable)
 * | `/api/internal/**`  | `internal` | (S-153 — shared-secret, NOT session-gated)
 * | `/api/webhooks/**`  | `internal` | (S-169 — HMAC-signed, NOT session-gated)
 * | `/api/tower/ingest` | `internal` | (S-223 — bearer tower token, NOT session-gated; exact path)
 * | `/api/**`           | `api`      |
 * | everything else     | `ui`       | (incl. `/dev/**`, unknown paths — fail-closed)
 *
 * @param pathname the URL pathname (no query/hash), e.g. `request.nextUrl.pathname`.
 */
export function classifyRoute(pathname: string): RoutePolicy {
  // Defensive: a non-string or empty input is treated as a gated UI route.
  if (typeof pathname !== "string" || pathname.length === 0) {
    return "ui";
  }

  // Exact public routes. `/login` is the only public page; `/api/auth/logout`
  // is the only public API path (S-120). Logout ENDS a session, so it must be
  // reachable even when the session is expiring/invalid — a gate that 401s the
  // POST before the handler runs would make logout self-defeating. It is
  // POST-only (a GET is not a route, see the handler), so treating the exact
  // path as public does not widen any read surface. Matched EXACTLY so
  // `/api/auth/logout/extra` and `/api/auth/whoami` stay gated `api` below.
  if (pathname === "/login" || pathname === "/api/auth/logout") {
    return "public";
  }

  // Scheduler internal surface (S-153). Called by the pg_cron jobs via pg_net,
  // not by a logged-in human, so it CANNOT present a session cookie. The gate
  // therefore does not run the session check for these — but they are NEVER
  // public: each handler enforces a fail-closed, constant-time shared-secret
  // check itself (SD-A1). Classifying them `internal` tells the middleware to
  // skip the session gate and let the request reach the handler; the middleware
  // MUST NOT itself return 200 for this class. A prefix match (`/api/internal`
  // or `/api/internal/...`) so every internal endpoint is covered, while a
  // sibling like `/api/internalish` stays `api`.
  if (pathname === "/api/internal" || pathname.startsWith("/api/internal/")) {
    return "internal";
  }

  // Inbound webhooks (S-169, D-W2). GitHub (or another HMAC-signing sender)
  // holds no session, so the same rule applies as for the scheduler surface:
  // the gate skips the session check and the handler's fail-closed HMAC
  // signature verification is the authorization. Prefix-matched so
  // `/api/webhooksx` stays `api`; the `/webhooks` UI page stays `ui`.
  if (pathname === "/api/webhooks" || pathname.startsWith("/api/webhooks/")) {
    return "internal";
  }

  // Tower ingest (S-223, spec §7). The dev-tasks CLI holds no session; the
  // handler's fail-closed bearer-token check is the authorization, as the HMAC
  // check is for webhooks. Matched EXACTLY, not by prefix: every other
  // `/api/tower/**` path is a session-gated read and stays `api` below. A
  // misclassified ingest route fails the release-gate probe (D-40).
  if (pathname === "/api/tower/ingest") {
    return "internal";
  }

  // API surface (route handlers + the SSE stream). These must receive a JSON
  // 401 on denial, never an HTML redirect.
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return "api";
  }

  // Everything else — pages, and any unknown path — is a gated UI route.
  return "ui";
}
