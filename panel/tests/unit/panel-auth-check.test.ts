import { describe, expect, it } from "vitest";

import {
  checkEnvNames,
  checkFieldGuideUnauthorized,
  checkInternalRejected,
  checkProtectedRedirect,
  checkSignupRejected,
  checkSseUnauthorized,
  checkWebhookRejected,
  evaluateAuthGate,
  extractSecretNames,
  FIELD_GUIDE_PROBE_PATHS,
  FIELD_GUIDE_PROBES_PENDING,
  REQUIRED_AUTH_ENV_NAMES,
} from "@/scripts/panel-auth-check.mjs";

/**
 * Auth-gate parser (Story S-122, SR2 inversion / PRD AC17).
 *
 * This suite REPLACES the S-115 privacy-parser suite (`fly-privacy-check.test.ts`).
 * It is the "gate observed failing" evidence at unit level: a CORRECT-deployment
 * fixture MUST pass, and EACH violation fixture — a protected path served 200, an
 * SSE path served 200, a successful signup, a missing env name, malformed/garbage
 * input — MUST make the parser report a failing verdict (which the wrapper turns
 * into a non-zero exit). Fail-closed is asserted directly: anything not positively
 * confirmed fails.
 *
 * Fixtures mirror the shape the live wrapper (`scripts/verify-panel-auth.sh`)
 * collects: env-var NAMES only, HTTP-probe status codes, and a signup outcome.
 */

// ---- Correct-deployment building blocks ----------------------------------
const ENV_OK = [...REQUIRED_AUTH_ENV_NAMES, "SUPABASE_SERVICE_ROLE_KEY", "AGENT_RUNTIME_ROLE_ARN"];
const PROTECTED_OK = { status: 302, location: "/login?redirect=/" };
const SSE_OK = { status: 401 };
const SIGNUP_OK = { rejected: true, message: "Signups not allowed for this instance" };
const INTERNAL_OK = { status: 401 };
const WEBHOOK_OK = { status: 401 };
const FIELD_GUIDE_OK = { index: { status: 401 }, image: { status: 401 } };

/** A fully correct deployment: every check passes. */
const GATE_INPUT_OK = {
  envNames: ENV_OK,
  protectedProbe: PROTECTED_OK,
  sseProbe: SSE_OK,
  signupProbe: SIGNUP_OK,
  internalProbe: INTERNAL_OK,
  webhookProbe: WEBHOOK_OK,
  fieldGuideProbes: FIELD_GUIDE_OK,
};

describe("checkEnvNames — auth env var NAMES present (names only, never values)", () => {
  it("passes when both required names are present (order/extra names irrelevant)", () => {
    expect(checkEnvNames(ENV_OK).ok).toBe(true);
  });

  it("passes with the new publishable key name (#172)", () => {
    expect(
      checkEnvNames(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]).ok,
    ).toBe(true);
  });

  it("passes with the legacy anon key name (deprecated fallback, #172)", () => {
    expect(checkEnvNames(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]).ok).toBe(
      true,
    );
  });

  it("passes when BOTH client-key names are present", () => {
    expect(
      checkEnvNames([
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      ]).ok,
    ).toBe(true);
  });

  it("is case-insensitive on the reported names", () => {
    expect(
      checkEnvNames(["next_public_supabase_url", "next_public_supabase_publishable_key"]).ok,
    ).toBe(true);
  });

  it("FAILS (missing client key) when neither publishable nor anon name is present", () => {
    const r = checkEnvNames(["NEXT_PUBLIC_SUPABASE_URL"]);
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual([
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY",
    ]);
    expect(r.reason).toMatch(/missing/i);
  });

  it("FAILS when the URL name is absent even if a client key is present", () => {
    const r = checkEnvNames(["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]);
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(["NEXT_PUBLIC_SUPABASE_URL"]);
  });

  it("FAILS when all names are absent", () => {
    expect(checkEnvNames(["SOME_OTHER_VAR"]).ok).toBe(false);
  });

  it("is fail-closed on non-array / garbage / empty input", () => {
    expect(checkEnvNames(null).ok).toBe(false);
    expect(checkEnvNames(undefined).ok).toBe(false);
    expect(checkEnvNames("NEXT_PUBLIC_SUPABASE_URL").ok).toBe(false);
    expect(checkEnvNames([]).ok).toBe(false);
  });
});

describe("extractSecretNames — `fly secrets list` NAME extraction (#162 task 1.27 regression)", () => {
  // The exact defect: flyctl prints every row with a LEADING SPACE, so the old
  // start-anchored /^([A-Z]...)/ match extracted ZERO names and the gate failed
  // closed even with all secrets present. These fixtures reproduce the real
  // flyctl output shapes.

  it("extracts names from a plain drawn table with the leading-space rows flyctl emits", () => {
    // Real flyctl v0.1.x style: header, then rows each prefixed by a space.
    const raw = [
      "NAME                           DIGEST            CREATED AT ",
      " NEXT_PUBLIC_SUPABASE_URL       abc123            1h ago     ",
      " NEXT_PUBLIC_SUPABASE_ANON_KEY  def456            1h ago     ",
      " SUPABASE_SERVICE_ROLE_KEY      aaa999            1h ago     ",
      " AGENT_RUNTIME_ROLE_ARN         bbb000            1h ago     ",
    ].join("\n");
    const names = extractSecretNames(raw, { json: false });
    expect(names).toEqual([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
      "AGENT_RUNTIME_ROLE_ARN",
    ]);
    // And the whole point: the two required names are found, so the check passes.
    expect(checkEnvNames(names).ok).toBe(true);
  });

  it("extracts names from a boxed table with `│` column separators (newer flyctl)", () => {
    const raw = [
      "┌───────────────────────────────┬──────────┬────────────┐",
      "│ NAME                          │ DIGEST   │ CREATED AT │",
      "├───────────────────────────────┼──────────┼────────────┤",
      "│ NEXT_PUBLIC_SUPABASE_URL      │ abc123   │ 1h ago     │",
      "│ NEXT_PUBLIC_SUPABASE_ANON_KEY │ def456   │ 1h ago     │",
      "└───────────────────────────────┴──────────┴────────────┘",
    ].join("\n");
    const names = extractSecretNames(raw, { json: false });
    expect(names).toEqual(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]);
    expect(checkEnvNames(names).ok).toBe(true);
  });

  it("skips the NAME header row and never emits it as a name", () => {
    const raw = " NAME   DIGEST\n NEXT_PUBLIC_SUPABASE_URL   abc";
    expect(extractSecretNames(raw, { json: false })).toEqual(["NEXT_PUBLIC_SUPABASE_URL"]);
  });

  it("extracts names from `fly secrets list --json` output (stable contract)", () => {
    const raw = JSON.stringify([
      { Name: "NEXT_PUBLIC_SUPABASE_URL", Digest: "abc123", CreatedAt: "..." },
      { Name: "NEXT_PUBLIC_SUPABASE_ANON_KEY", Digest: "def456", CreatedAt: "..." },
      { Name: "SUPABASE_SERVICE_ROLE_KEY", Digest: "aaa999", CreatedAt: "..." },
    ]);
    const names = extractSecretNames(raw, { json: true });
    expect(names).toEqual([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]);
    expect(checkEnvNames(names).ok).toBe(true);
  });

  it("accepts a lower-case `name` key in --json output", () => {
    const raw = JSON.stringify([{ name: "NEXT_PUBLIC_SUPABASE_URL" }]);
    expect(extractSecretNames(raw, { json: true })).toEqual(["NEXT_PUBLIC_SUPABASE_URL"]);
  });

  it("is fail-closed (returns []) on empty, non-string, or unparseable input", () => {
    expect(extractSecretNames("", { json: false })).toEqual([]);
    expect(extractSecretNames("   ", { json: false })).toEqual([]);
    expect(extractSecretNames(null, { json: false })).toEqual([]);
    expect(extractSecretNames(undefined, { json: true })).toEqual([]);
    expect(extractSecretNames("not json", { json: true })).toEqual([]);
    expect(extractSecretNames(JSON.stringify({ not: "an array" }), { json: true })).toEqual([]);
  });

  it("demonstrates the old start-anchored assumption would have failed on real output", () => {
    // A row with a leading space: the pre-fix /^([A-Z]...)/ found nothing here.
    const rowWithLeadingSpace = " NEXT_PUBLIC_SUPABASE_URL   abc123   1h ago";
    expect(/^([A-Z][A-Z0-9_]+)\b/.test(rowWithLeadingSpace)).toBe(false); // the defect
    expect(extractSecretNames(rowWithLeadingSpace, { json: false })).toEqual([
      "NEXT_PUBLIC_SUPABASE_URL",
    ]); // the fix
  });
});

describe("checkProtectedRedirect — unauthenticated protected UI path → 302 /login", () => {
  it("passes on a 302 whose Location is /login", () => {
    expect(checkProtectedRedirect({ status: 302, location: "/login" }).ok).toBe(true);
  });

  it("passes on a 302 to /login carrying a redirect query", () => {
    expect(checkProtectedRedirect(PROTECTED_OK).ok).toBe(true);
  });

  it("FAILS when the protected path returns 200 (gate not enforcing)", () => {
    const r = checkProtectedRedirect({ status: 200 });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/200/);
  });

  it("FAILS (edge) when redirecting to a NON-/login location", () => {
    const r = checkProtectedRedirect({ status: 302, location: "/somewhere-else" });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not \/login/i);
  });

  it("FAILS on an unexpected status (e.g. 500)", () => {
    expect(checkProtectedRedirect({ status: 500 }).ok).toBe(false);
  });

  it("is fail-closed (edge) on a network error/timeout", () => {
    const r = checkProtectedRedirect({ error: "connect ETIMEDOUT" });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/timedout|failed to complete/i);
  });

  it("is fail-closed on a missing/garbage probe", () => {
    expect(checkProtectedRedirect(null).ok).toBe(false);
    expect(checkProtectedRedirect({}).ok).toBe(false);
    expect(checkProtectedRedirect({ status: "not-a-number" }).ok).toBe(false);
  });
});

describe("checkSseUnauthorized — unauthenticated SSE path → 401", () => {
  it("passes on a 401", () => {
    expect(checkSseUnauthorized({ status: 401 }).ok).toBe(true);
  });

  it("passes on a 401 even when the body is HTML (status is authoritative) — edge", () => {
    expect(checkSseUnauthorized({ status: 401, contentType: "text/html", body: "<html>" }).ok).toBe(
      true,
    );
  });

  it("FAILS when the SSE path returns 200 (reachable anonymously)", () => {
    const r = checkSseUnauthorized({ status: 200 });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/200/);
  });

  it("FAILS on any other status (e.g. 302)", () => {
    expect(checkSseUnauthorized({ status: 302 }).ok).toBe(false);
  });

  it("is fail-closed (edge) on a network timeout and on garbage", () => {
    expect(checkSseUnauthorized({ error: "ETIMEDOUT" }).ok).toBe(false);
    expect(checkSseUnauthorized(null).ok).toBe(false);
    expect(checkSseUnauthorized({}).ok).toBe(false);
  });
});

describe("checkSignupRejected — attempted signUp is rejected (PRD AC17 / R9)", () => {
  it("passes when the signup was rejected (signups disabled)", () => {
    expect(checkSignupRejected(SIGNUP_OK).ok).toBe(true);
  });

  it("FAILS the release when a signup SUCCEEDS (a user was created)", () => {
    const r = checkSignupRejected({ rejected: false, createdUserId: "abc-123" });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/succeeded|enabled|self-register/i);
  });

  it("FAILS when rejected is explicitly false even without a captured id", () => {
    expect(checkSignupRejected({ rejected: false }).ok).toBe(false);
  });

  it("is fail-closed (edge) on an unexpected Supabase error shape it cannot classify", () => {
    const r = checkSignupRejected({ weird: "shape", status: 418 });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/could not be confirmed|fail-closed/i);
  });

  it("is fail-closed on a missing/garbage probe", () => {
    expect(checkSignupRejected(null).ok).toBe(false);
    expect(checkSignupRejected(undefined).ok).toBe(false);
    expect(checkSignupRejected("nope").ok).toBe(false);
  });
});

describe("checkInternalRejected — unauthenticated /api/internal/** → 401 (S-160, FR5/FR6)", () => {
  it("passes on a 401 (the secret gate rejected before any handler logic)", () => {
    expect(checkInternalRejected({ status: 401 }).ok).toBe(true);
  });

  it("FAILS on 200/202 — the call was ACCEPTED without the secret (open invoke hole)", () => {
    const r200 = checkInternalRejected({ status: 200 });
    expect(r200.ok).toBe(false);
    expect(r200.reason).toMatch(/open invoke hole|not enforcing/i);
    expect(checkInternalRejected({ status: 202 }).ok).toBe(false);
  });

  it("FAILS on 404/409 — the request got PAST auth into handler logic", () => {
    const r404 = checkInternalRejected({ status: 404 });
    expect(r404.ok).toBe(false);
    expect(r404.reason).toMatch(/past the secret check|expected 401/i);
    expect(checkInternalRejected({ status: 409 }).ok).toBe(false);
  });

  it("is fail-closed on an error / missing / garbage probe", () => {
    expect(checkInternalRejected({ error: "ETIMEDOUT" }).ok).toBe(false);
    expect(checkInternalRejected(null).ok).toBe(false);
    expect(checkInternalRejected({}).ok).toBe(false);
  });
});

describe("checkWebhookRejected — unsigned POST /api/webhooks/<probe-token> → 401 (S-175, FR24/AC8)", () => {
  it("passes on a 401 (the signature check rejected the unsigned delivery)", () => {
    expect(checkWebhookRejected({ status: 401 })).toEqual({ ok: true, reason: null });
  });

  it("FAILS on 200/202 — an unsigned delivery was ACCEPTED (signature gate not enforcing)", () => {
    for (const status of [200, 202]) {
      const r = checkWebhookRejected({ status });
      expect(r.ok, String(status)).toBe(false);
      expect(r.reason).toMatch(/unsigned|not enforcing/i);
    }
  });

  it("FAILS on 404 — the probe token is unknown or disabled, so the signature check never ran", () => {
    const r = checkWebhookRejected({ status: 404 });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/WEBHOOK_PROBE_TOKEN|enabled/);
  });

  it("FAILS on 413/5xx and any other code", () => {
    for (const status of [400, 413, 500, 502, 503]) {
      expect(checkWebhookRejected({ status }).ok, String(status)).toBe(false);
    }
  });

  it("FAILS when the probe token is not configured (the gate refuses to skip the check)", () => {
    const r = checkWebhookRejected({ unset: true });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/WEBHOOK_PROBE_TOKEN/);
  });

  it("is fail-closed on an error / missing / garbage probe", () => {
    expect(checkWebhookRejected({ error: "ETIMEDOUT" }).ok).toBe(false);
    expect(checkWebhookRejected(null).ok).toBe(false);
    expect(checkWebhookRejected({}).ok).toBe(false);
    expect(checkWebhookRejected({ status: "401x" }).ok).toBe(false);
  });

  it("never echoes the probe token, even if the wrapper passed one by mistake", () => {
    const r = checkWebhookRejected({ status: 404, token: "whk_secret_value" });
    expect(JSON.stringify(r)).not.toContain("whk_secret_value");
  });
});

describe("evaluateAuthGate — the release-gate verdict (both directions)", () => {
  it("PASSES on a fully correct deployment fixture", () => {
    const v = evaluateAuthGate(GATE_INPUT_OK);
    expect(v.pass).toBe(true);
    expect(v.reasons).toEqual([]);
  });

  it("FAILS the release when a protected path returns 200 (gate observed failing)", () => {
    const v = evaluateAuthGate({ ...GATE_INPUT_OK, protectedProbe: { status: 200 } });
    expect(v.pass).toBe(false);
    expect(v.reasons.join(" ")).toMatch(/200/);
  });

  it("FAILS the release when the SSE path returns 200 (gate observed failing)", () => {
    const v = evaluateAuthGate({ ...GATE_INPUT_OK, sseProbe: { status: 200 } });
    expect(v.pass).toBe(false);
    expect(v.reasons.join(" ")).toMatch(/anonymously|200/i);
  });

  it("FAILS the release when a signup SUCCEEDS (AC17, the highest-value check)", () => {
    const v = evaluateAuthGate({
      ...GATE_INPUT_OK,
      signupProbe: { rejected: false, createdUserId: "u-1" },
    });
    expect(v.pass).toBe(false);
    expect(v.reasons.join(" ")).toMatch(/self-register|enabled|succeeded/i);
  });

  it("FAILS the release when the internal endpoint returns 200 (S-160, open invoke hole)", () => {
    const v = evaluateAuthGate({ ...GATE_INPUT_OK, internalProbe: { status: 200 } });
    expect(v.pass).toBe(false);
    expect(v.reasons.join(" ")).toMatch(/open invoke hole|not enforcing/i);
  });

  it("FAILS the release when the internal endpoint 401 cannot be confirmed (fail-closed)", () => {
    const v = evaluateAuthGate({ ...GATE_INPUT_OK, internalProbe: { error: "ECONNREFUSED" } });
    expect(v.pass).toBe(false);
  });

  it("FAILS the release when the webhook probe is not 401 (S-175)", () => {
    for (const webhookProbe of [
      { status: 202 },
      { status: 404 },
      { unset: true },
      { error: "x" },
    ]) {
      const v = evaluateAuthGate({ ...GATE_INPUT_OK, webhookProbe });
      expect(v.pass, JSON.stringify(webhookProbe)).toBe(false);
      expect(v.checks.webhookRejected.ok).toBe(false);
    }
  });

  it("FAILS the release when a required env name is missing", () => {
    const v = evaluateAuthGate({ ...GATE_INPUT_OK, envNames: ["NEXT_PUBLIC_SUPABASE_URL"] });
    expect(v.pass).toBe(false);
    expect(v.reasons.join(" ")).toMatch(/missing/i);
  });

  it("is fail-closed on entirely malformed/garbage input", () => {
    expect(evaluateAuthGate(null).pass).toBe(false);
    expect(evaluateAuthGate("garbage").pass).toBe(false);
    expect(evaluateAuthGate(42).pass).toBe(false);
  });

  it("is fail-closed on an EMPTY object (no probes collected at all)", () => {
    const v = evaluateAuthGate({});
    expect(v.pass).toBe(false);
    // All eight checks should contribute a reason (six + the two S-222 field-guide
    // probes: a MISSING probe fails even while they are pending).
    expect(v.reasons.length).toBe(8);
  });

  it("reports EVERY failing reason, not just the first (multiple violations)", () => {
    const v = evaluateAuthGate({
      envNames: [],
      protectedProbe: { status: 200 },
      sseProbe: { status: 200 },
      signupProbe: { rejected: false },
      internalProbe: { status: 200 },
      webhookProbe: { status: 202 },
      fieldGuideProbes: { index: { status: 200 }, image: { status: 200 } },
    });
    expect(v.pass).toBe(false);
    expect(v.reasons.length).toBe(8);
  });
});

/**
 * S-222 (#516, D-30) — the two field-guide assertions: an unauthenticated GET of
 * `/api/repositories/<id>/field-guide/<sha>/index.html` and `…/a.webp` must be 401.
 *
 * Only 401 passes. A 404 means the request reached routing before any auth
 * decision; a 200 means the file was served anonymously. While the route does
 * not exist yet (S-223), the assertions are PENDING: a 404 is reported as
 * "pending (S-223)" and does not fail the gate. Every other outcome — 200, 302,
 * 500, a network error, a missing probe — fails even while pending. S-223 task
 * 5.6 sets `FIELD_GUIDE_PROBES_PENDING = false`, which makes the same 404 fail.
 */
describe("S-222 field-guide release-gate assertions (TC-222-06…08)", () => {
  const PATHS = ["index", "image"] as const;

  it("probes the two paths the decision names, with a 40-hex SHA", () => {
    expect(FIELD_GUIDE_PROBE_PATHS.index).toMatch(
      /^\/api\/repositories\/[0-9a-f-]{36}\/field-guide\/[0-9a-f]{40}\/index\.html$/,
    );
    expect(FIELD_GUIDE_PROBE_PATHS.image).toMatch(
      /^\/api\/repositories\/[0-9a-f-]{36}\/field-guide\/[0-9a-f]{40}\/a\.webp$/,
    );
  });

  it("is pending until S-223 lands (S-223 task 5.6 flips this to false)", () => {
    expect(FIELD_GUIDE_PROBES_PENDING).toBe(true);
  });

  describe("TC-222-06 a 401 passes, pending or not", () => {
    for (const pending of [true, false]) {
      for (const which of PATHS) {
        it(`${which}: 401 → ok (pending=${pending})`, () => {
          const r = checkFieldGuideUnauthorized({ status: 401 }, { which, pending });
          expect(r.ok).toBe(true);
          expect(r.pending).toBe(false);
        });
      }
    }

    it("the gate verdict passes with both probes at 401 (active)", () => {
      const v = evaluateAuthGate(GATE_INPUT_OK, { fieldGuidePending: false });
      expect(v.pass).toBe(true);
      expect(v.pending).toEqual([]);
    });
  });

  describe("TC-222-07 anything but 401 fails once active", () => {
    const BAD: Array<[string, unknown]> = [
      ["200", { status: 200 }],
      ["404", { status: 404 }],
      ["302", { status: 302, location: "/login" }],
      ["500", { status: 500 }],
      ["network error", { error: "curl: (7) Failed to connect" }],
      ["missing probe", undefined],
      ["malformed status", { status: "401x" }],
    ];
    for (const which of PATHS) {
      for (const [label, probe] of BAD) {
        it(`${which}: ${label} → fail`, () => {
          const r = checkFieldGuideUnauthorized(probe, { which, pending: false });
          expect(r.ok).toBe(false);
          expect(r.reason).toMatch(/field-guide/i);
        });
      }
    }

    it("a 200 is reported as served anonymously", () => {
      const r = checkFieldGuideUnauthorized({ status: 200 }, { which: "image", pending: false });
      expect(r.reason).toMatch(/anonymous|unauthenticated/i);
    });

    it("the gate verdict fails when either probe is not 401", () => {
      for (const which of PATHS) {
        const v = evaluateAuthGate(
          { ...GATE_INPUT_OK, fieldGuideProbes: { ...FIELD_GUIDE_OK, [which]: { status: 404 } } },
          { fieldGuidePending: false },
        );
        expect(v.pass, which).toBe(false);
      }
    });

    it("while pending, every outcome except 404 still fails (pending excuses only the missing route)", () => {
      for (const which of PATHS) {
        for (const [label, probe] of BAD.filter(([l]) => l !== "404")) {
          const r = checkFieldGuideUnauthorized(probe, { which, pending: true });
          expect(r.ok, `${which} ${label}`).toBe(false);
        }
      }
    });
  });

  describe("TC-222-08 pending: a 404 is reported, not failed", () => {
    const INPUT_404 = {
      ...GATE_INPUT_OK,
      fieldGuideProbes: { index: { status: 404 }, image: { status: 404 } },
    };

    it("reports both as pending (S-223) and leaves the verdict passing", () => {
      const v = evaluateAuthGate(INPUT_404, { fieldGuidePending: true });
      expect(v.pass).toBe(true);
      expect(v.reasons).toEqual([]);
      expect(v.pending).toHaveLength(2);
      for (const note of v.pending) expect(note).toMatch(/pending \(S-223\)/);
    });

    it("the default (no override) uses FIELD_GUIDE_PROBES_PENDING", () => {
      const v = evaluateAuthGate(INPUT_404);
      expect(v.pass).toBe(FIELD_GUIDE_PROBES_PENDING);
    });

    it("the same input FAILS once the pending flag is removed", () => {
      const v = evaluateAuthGate(INPUT_404, { fieldGuidePending: false });
      expect(v.pass).toBe(false);
      expect(v.reasons).toHaveLength(2);
      expect(v.pending).toEqual([]);
    });
  });
});
