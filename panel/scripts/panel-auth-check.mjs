#!/usr/bin/env node
/**
 * Auth-check parser for the panel release gate (Story S-122, SR2 inversion / PRD AC17).
 *
 * This REPLACES the S-115 privacy gate (`fly-privacy-check.mjs`). That gate
 * mechanized "privacy is the only boundary" (SR2/D16) and FAILED the release if
 * the app was public. This feature REVERSES that decision — the app gains a
 * login and will (in the separate Phase B / S-123) go public — so the mechanical
 * check must be REPLACED, never merely deleted: a release must never run with no
 * boundary check at all. The new boundary is asserted BY OBSERVATION on the
 * deployed app rather than by trusting configuration:
 *
 *   1. The auth env-var NAMES are present on the app (never their values).
 *   2. An unauthenticated request to a protected UI path is redirected (302) to
 *      /login — NOT served 200.
 *   3. An unauthenticated request to the SSE path returns 401 — NOT 200.
 *   4. An attempted signUp against the project's Auth endpoint is REJECTED.
 *      A SUCCESSFUL signup FAILS the release (PRD AC17 / R9): public signups on
 *      an internet-reachable panel let anyone self-register into the invoke
 *      surface. This is the single most important check.
 *   5. An unauthenticated POST to an /api/internal/** endpoint returns 401.
 *   6. An unsigned POST to /api/webhooks/<probe-token> returns 401 (S-175).
 *   7–8. Unauthenticated GETs of a field-guide `index.html` and an image
 *      (`a.webp`) under `/api/repositories/<id>/field-guide/<sha>/` return 401
 *      (S-222, D-30). Pending until the route ships in S-223: a 404 is reported,
 *      not failed (`FIELD_GUIDE_PROBES_PENDING`).
 *
 * The parsing/decision logic lives here (PURE, no I/O) so it is unit-testable
 * from fixtures; `scripts/verify-panel-auth.sh` supplies the live probe results
 * and acts on the verdict. Keeping the parser separate is what lets the test
 * suite OBSERVE the gate failing on each violation fixture and passing on a
 * correct-deployment fixture — the "gate observed failing" evidence required by
 * the story.
 *
 * FAIL-CLOSED BY CONSTRUCTION: any input that cannot be positively confirmed as
 * the required outcome — a missing field, an unexpected status code, a network
 * error/timeout, a malformed or empty probe result, an unrecognized signup
 * outcome — counts as a FAILURE. Nothing is assumed to pass.
 */

/**
 * The auth env-var names that MUST be present on the app (names only, never values).
 *
 * The URL is always required. For the client key, EITHER the new publishable
 * name (`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, preferred, #172) OR the legacy
 * anon name (`NEXT_PUBLIC_SUPABASE_ANON_KEY`, deprecated fallback) satisfies the
 * "publishable client key present" check — see `checkEnvNames`.
 */
export const REQUIRED_URL_ENV_NAME = "NEXT_PUBLIC_SUPABASE_URL";

/** The accepted client-key env names, in preference order (publishable first). */
export const CLIENT_KEY_ENV_NAMES = [
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
];

/**
 * The env-var names required for a passing gate, expressed as a checklist where
 * each entry is satisfied by ANY of its listed names. The URL is a single
 * required name; the client key is satisfied by either the publishable or the
 * legacy anon name. Kept as a flat "either-of" structure so the check stays
 * names-only and fail-closed.
 */
export const REQUIRED_AUTH_ENV_GROUPS = [[REQUIRED_URL_ENV_NAME], CLIENT_KEY_ENV_NAMES];

/**
 * Back-compat export: the flat list of names that, if ALL present, satisfy the
 * gate. Retained so existing importers keep working; the canonical check is now
 * `REQUIRED_AUTH_ENV_GROUPS` (either publishable OR anon satisfies the key).
 */
export const REQUIRED_AUTH_ENV_NAMES = [REQUIRED_URL_ENV_NAME, "NEXT_PUBLIC_SUPABASE_ANON_KEY"];

/** Coerce anything to a trimmed lower-cased string ("" for non-strings). */
function s(v) {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

/**
 * Extract secret/config NAMES from the output of `fly secrets list`.
 *
 * NAMES ONLY — `flyctl` never prints secret values (only a digest), and this
 * function is written so it can only ever return upper-snake identifiers.
 *
 * Two input shapes are supported so the wrapper can prefer the stable one:
 *
 *  - `--json` output (opts.json === true): a JSON array of objects, each with a
 *    `Name` (or `name`) field. This is the stable, column-layout-independent
 *    contract and is preferred when the installed flyctl supports it.
 *  - the default drawn TABLE: `flyctl` prints a header row (`NAME  DIGEST  ...`)
 *    and then one row per secret. Critically, every row is printed with a
 *    LEADING SPACE and, on newer flyctl, boxed with `│` column separators — so
 *    a start-anchored `/^([A-Z]...)/` match (the original S-122 defect, #162
 *    task 1.27) extracts ZERO names and the gate fails closed even when all
 *    secrets are present. We therefore strip leading whitespace and any leading
 *    box-drawing/`|` separator before matching, and skip the `NAME` header.
 *
 * Total and defensive: any non-string / unparseable input yields `[]`, which
 * makes CHECK 1 fail closed rather than throw.
 */
export function extractSecretNames(raw, opts = {}) {
  if (typeof raw !== "string" || raw.trim() === "") return [];

  if (opts && opts.json) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    const names = [];
    for (const row of parsed) {
      const name = row && typeof row === "object" ? (row.Name ?? row.name) : undefined;
      if (typeof name === "string" && /^[A-Z][A-Z0-9_]*$/.test(name.trim())) {
        names.push(name.trim());
      }
    }
    return names;
  }

  // TABLE fallback. Strip a leading box separator + whitespace, then match the
  // NAME column (UPPER_SNAKE). Skip the header row.
  const names = [];
  for (const line of raw.split("\n")) {
    const cleaned = line.replace(/^[\s│|]+/, "");
    const m = cleaned.match(/^([A-Z][A-Z0-9_]+)\b/);
    if (m && m[1] !== "NAME") names.push(m[1]);
  }
  return names;
}

/** A finite integer status code, or null for anything else. */
function statusOf(probe) {
  if (!probe || typeof probe !== "object") return null;
  const raw = probe.status ?? probe.statusCode ?? probe.code;
  if (typeof raw === "number") return Number.isInteger(raw) ? raw : null;
  // A string must be a bare integer: "401x" or "4 01" is malformed, not 401 (fail-closed).
  const str = String(raw ?? "").trim();
  return /^\d{3}$/.test(str) ? Number(str) : null;
}

/**
 * CHECK 1 — the required auth env-var NAMES are present on the app.
 *
 * `presentNames` is the list of secret/config NAMES reported by
 * `fly secrets list` / `fly config show` (NAMES ONLY — the wrapper never
 * collects or passes values). The URL name must be present, AND at least one of
 * the accepted client-key names (publishable preferred, #172; legacy anon
 * accepted as a deprecated fallback). Missing/garbage input → fail (fail-closed).
 */
export function checkEnvNames(presentNames) {
  const present = new Set((Array.isArray(presentNames) ? presentNames : []).map((n) => s(n)));

  const missing = [];
  for (const group of REQUIRED_AUTH_ENV_GROUPS) {
    const satisfied = group.some((name) => present.has(name.toLowerCase()));
    if (!satisfied) {
      // Report the group as "A or B" so the operator knows either name works.
      missing.push(group.join(" or "));
    }
  }

  return {
    ok: missing.length === 0,
    missing,
    reason:
      missing.length === 0
        ? null
        : `Missing required auth env var name(s) on the app: ${missing.join(", ")}`,
  };
}

/**
 * CHECK 2 — an unauthenticated request to a protected UI path is redirected to
 * /login. It MUST return 302 AND its Location must point at /login. A 200
 * (page served to an anonymous user) is a hard failure; any other outcome
 * (network error, unexpected code, redirect to a NON-/login location) also
 * fails (fail-closed).
 */
export function checkProtectedRedirect(probe) {
  if (probe && probe.error) {
    return { ok: false, reason: `Protected-path probe failed to complete: ${String(probe.error)}` };
  }
  const status = statusOf(probe);
  if (status === null) {
    return { ok: false, reason: "Protected-path probe returned no usable status code." };
  }
  if (status === 200) {
    return {
      ok: false,
      reason: "Protected UI path returned 200 to an unauthenticated request (gate NOT enforcing).",
    };
  }
  if (status !== 302 && status !== 307) {
    return {
      ok: false,
      reason: `Protected UI path returned ${status}; expected a 302 redirect to /login.`,
    };
  }
  // A redirect — confirm it lands on /login, not somewhere else.
  const location = s(probe.location ?? probe.Location ?? "");
  const points =
    location === "/login" ||
    location.startsWith("/login?") ||
    location.startsWith("/login#") ||
    location.includes("/login?") ||
    location.endsWith("/login") ||
    /\/login(\?|#|$)/.test(location);
  if (!points) {
    return {
      ok: false,
      reason: `Protected UI path redirected to "${probe.location ?? probe.Location ?? "(none)"}", not /login.`,
    };
  }
  return { ok: true, reason: null };
}

/**
 * CHECK 3 — an unauthenticated request to the SSE path returns 401. A 200 is a
 * hard failure (the stream is reachable anonymously). Anything else, including
 * a 401 whose body happens to be HTML (still a 401 — status is authoritative),
 * is judged on the STATUS CODE only; a non-401/non-200 or an error fails
 * (fail-closed).
 */
export function checkSseUnauthorized(probe) {
  if (probe && probe.error) {
    return { ok: false, reason: `SSE probe failed to complete: ${String(probe.error)}` };
  }
  const status = statusOf(probe);
  if (status === null) {
    return { ok: false, reason: "SSE probe returned no usable status code." };
  }
  if (status === 200) {
    return {
      ok: false,
      reason: "SSE path returned 200 to an unauthenticated request (stream reachable anonymously).",
    };
  }
  if (status !== 401) {
    return { ok: false, reason: `SSE path returned ${status}; expected 401.` };
  }
  return { ok: true, reason: null };
}

/**
 * CHECK 4 — the signup-disabled release blocker (PRD AC17 / R9).
 *
 * The wrapper POSTs a `signUp` for a clearly-marked disposable address to the
 * project's Auth endpoint with the anon key. Supabase returns an ERROR when
 * public signups are disabled — that error is the PASS condition. A SUCCESSFUL
 * signup FAILS the release. Fail-closed on an unrecognized/missing outcome.
 *
 * `probe` shape (all optional; the parser is total):
 *   { rejected: boolean, error, message, createdUserId? }
 * `rejected: true`  → signups are off (PASS).
 * `rejected: false` (a user was created / no error) → signups are ON (FAIL).
 * anything else / missing → cannot confirm rejection → FAIL (fail-closed).
 */
export function checkSignupRejected(probe) {
  if (!probe || typeof probe !== "object") {
    return {
      ok: false,
      reason: "Signup probe produced no result — cannot confirm signups are off.",
    };
  }
  if (probe.rejected === true) {
    return { ok: true, reason: null };
  }
  if (probe.rejected === false || probe.createdUserId || probe.userId) {
    return {
      ok: false,
      reason:
        "A signUp SUCCEEDED — public signups are ENABLED. Release BLOCKED (anyone could self-register). Delete the created account.",
    };
  }
  // Unrecognized shape: an unexpected Supabase error object, a partial result,
  // etc. We cannot POSITIVELY confirm the signup was rejected, so fail closed.
  return {
    ok: false,
    reason: "Signup probe outcome could not be confirmed as a rejection (fail-closed).",
  };
}

/**
 * CHECK 5 — an unauthenticated request to an `/api/internal/**` endpoint returns
 * 401 (S-160, FR5/FR6 / SD-A1). The scheduler's internal endpoints (the fire
 * endpoint, the digest endpoint) are called by `pg_cron`/`pg_net` with a shared
 * secret, NOT a session — so the middleware lets `/api/internal/**` through
 * without the login gate, and the HANDLER's constant-time secret check is the
 * authorization. This probe proves externally that an unauthenticated call is
 * rejected at 401 — i.e. the internal path is NOT an open invoke hole.
 *
 * Only 401 passes. A 200/202 would mean the call was ACCEPTED without the secret
 * (a critical hole). A 404 or 409 would mean the request got PAST the auth check
 * into handler logic (route-not-found / stale-schedule) — i.e. auth did not run
 * first — which also fails. Any error / unexpected code fails (fail-closed).
 */
export function checkInternalRejected(probe) {
  if (probe && probe.error) {
    return {
      ok: false,
      reason: `Internal-endpoint probe failed to complete: ${String(probe.error)}`,
    };
  }
  const status = statusOf(probe);
  if (status === null) {
    return { ok: false, reason: "Internal-endpoint probe returned no usable status code." };
  }
  if (status === 200 || status === 202) {
    return {
      ok: false,
      reason: `Internal endpoint returned ${status} to an unauthenticated request (secret gate NOT enforcing — open invoke hole).`,
    };
  }
  if (status !== 401) {
    return {
      ok: false,
      reason: `Internal endpoint returned ${status}; expected 401 before any handler logic (got past the secret check).`,
    };
  }
  return { ok: true, reason: null };
}

/**
 * CHECK 6 — an UNSIGNED POST to `/api/webhooks/<probe-token>` returns 401
 * (S-175, FR24/AC8). The webhook route is public by design: the URL token
 * selects an endpoint and the HMAC signature is the authorization. This probe
 * proves the signature check is enforcing on the deployed app.
 *
 * The route answers 404 for an unknown or disabled token BEFORE it checks the
 * signature, so the probe needs a real, ENABLED endpoint's token
 * (`WEBHOOK_PROBE_TOKEN`). Without one, nothing about the signature gate is
 * proven, so the wrapper reports `{ unset: true }` and the check FAILS rather
 * than being skipped.
 *
 * Only 401 passes. 200/202 means an unsigned delivery was accepted (critical).
 * 404 means the token is wrong or the endpoint is disabled. Anything else,
 * an error, or a missing result fails (fail-closed). The token is never part
 * of the result.
 */
export function checkWebhookRejected(probe) {
  if (probe && probe.unset === true) {
    return {
      ok: false,
      reason:
        "WEBHOOK_PROBE_TOKEN is not set — cannot prove the webhook signature gate (set it to an enabled probe endpoint's token).",
    };
  }
  if (probe && probe.error) {
    return { ok: false, reason: `Webhook probe failed to complete: ${String(probe.error)}` };
  }
  const status = statusOf(probe);
  if (status === null) {
    return { ok: false, reason: "Webhook probe returned no usable status code." };
  }
  if (status === 200 || status === 202) {
    return {
      ok: false,
      reason: `Webhook endpoint returned ${status} to an unsigned delivery (signature gate NOT enforcing).`,
    };
  }
  if (status === 404) {
    return {
      ok: false,
      reason:
        "Webhook endpoint returned 404 — WEBHOOK_PROBE_TOKEN is unknown or its endpoint is not enabled, so the signature check never ran.",
    };
  }
  if (status !== 401) {
    return {
      ok: false,
      reason: `Webhook endpoint returned ${status}; expected 401 for an unsigned delivery.`,
    };
  }
  return { ok: true, reason: null };
}

/**
 * CHECKS 7 and 8 — unauthenticated GETs of a field-guide file return 401
 * (S-222, D-22/D-30). The two probe paths below are the release-gate evidence
 * that the proxy matcher gates every `/api/**` path, including images
 * (`a.webp`), which the matcher used to skip.
 *
 * The repository id and SHA are fixed placeholders: the proxy decides 401 from
 * the missing session alone, before any routing, so no real repository is
 * needed and nothing is read.
 */
export const FIELD_GUIDE_PROBE_PATHS = Object.freeze({
  index:
    "/api/repositories/00000000-0000-0000-0000-000000000000/field-guide/0000000000000000000000000000000000000000/index.html",
  image:
    "/api/repositories/00000000-0000-0000-0000-000000000000/field-guide/0000000000000000000000000000000000000000/a.webp",
});

/**
 * PENDING until the field-guide route exists (S-223). While true, a 404 from
 * either probe is reported as "pending (S-223)" instead of failing the gate.
 * Nothing else is excused: 200, 302, 5xx, a network error, or a missing probe
 * fails even while pending. S-223 task 5.6 sets this to `false`, after which
 * only 401 passes.
 */
export const FIELD_GUIDE_PROBES_PENDING = true;

/**
 * Judge one field-guide probe. Only 401 passes. A 200 means a file was served
 * to an anonymous request; a 404 means the request reached routing without an
 * auth decision (or, while pending, that the route is not deployed yet).
 *
 * @param {unknown} probe `{ status }` or `{ error }` from the wrapper.
 * @param {{ which?: "index" | "image", pending?: boolean }} [opts]
 * @returns {{ ok: boolean, pending: boolean, reason: string | null, note: string | null }}
 */
export function checkFieldGuideUnauthorized(probe, opts = {}) {
  const which = opts.which === "image" ? "image" : "index";
  const pending = opts.pending ?? FIELD_GUIDE_PROBES_PENDING;
  const label = `Field-guide ${which} probe (${FIELD_GUIDE_PROBE_PATHS[which]})`;
  const fail = (reason) => ({ ok: false, pending: false, reason, note: null });

  if (probe && typeof probe === "object" && "error" in probe && probe.error) {
    return fail(`${label} failed to complete: ${String(probe.error)}`);
  }
  const status = statusOf(probe);
  if (status === null) {
    return fail(`${label} returned no usable status code.`);
  }
  if (status === 401) {
    return { ok: true, pending: false, reason: null, note: null };
  }
  if (status === 200) {
    return fail(`${label} returned 200 to an unauthenticated request (file served anonymously).`);
  }
  if (status === 404 && pending) {
    return {
      ok: true,
      pending: true,
      reason: null,
      note: `${label} returned 404 — pending (S-223): the route is not deployed yet; expected 401 once it is.`,
    };
  }
  if (status === 404) {
    return fail(`${label} returned 404; expected 401 (the request reached routing before auth).`);
  }
  return fail(`${label} returned ${status}; expected 401.`);
}

/**
 * The gate verdict. Runs all checks over the collected inputs and returns
 * `{ pass: boolean, checks: {...}, reasons: string[], pending: string[] }`.
 * `pass` is true only when EVERY check is ok; `pending` lists the notes for
 * checks that passed only because they are pending (S-222 → S-223).
 *
 * `input` shape (each field is optional; every missing/garbage field fails its
 * check, which is exactly the fail-closed behavior):
 *   {
 *     envNames:         string[]          // names from `fly secrets list` (names only)
 *     protectedProbe:   { status, location } | { error }
 *     sseProbe:         { status }         | { error }
 *     signupProbe:      { rejected, ... }
 *     internalProbe:    { status }         | { error }
 *     webhookProbe:     { status }         | { error } | { unset: true }
 *     fieldGuideProbes: { index: { status } | { error }, image: { status } | { error } }
 *   }
 *
 * @param {unknown} input
 * @param {{ fieldGuidePending?: boolean }} [opts] override for tests; defaults
 *   to `FIELD_GUIDE_PROBES_PENDING`.
 */
export function evaluateAuthGate(input, opts = {}) {
  const src = input && typeof input === "object" ? input : {};
  const fieldGuidePending = opts.fieldGuidePending ?? FIELD_GUIDE_PROBES_PENDING;
  const fieldGuide =
    src.fieldGuideProbes && typeof src.fieldGuideProbes === "object" ? src.fieldGuideProbes : {};
  const checks = {
    envNames: checkEnvNames(src.envNames),
    protectedRedirect: checkProtectedRedirect(src.protectedProbe),
    sseUnauthorized: checkSseUnauthorized(src.sseProbe),
    signupRejected: checkSignupRejected(src.signupProbe),
    internalRejected: checkInternalRejected(src.internalProbe),
    webhookRejected: checkWebhookRejected(src.webhookProbe),
    fieldGuideIndexUnauthorized: checkFieldGuideUnauthorized(fieldGuide.index, {
      which: "index",
      pending: fieldGuidePending,
    }),
    fieldGuideImageUnauthorized: checkFieldGuideUnauthorized(fieldGuide.image, {
      which: "image",
      pending: fieldGuidePending,
    }),
  };
  const reasons = [];
  const pending = [];
  for (const [, result] of Object.entries(checks)) {
    if (!result.ok && result.reason) reasons.push(result.reason);
    if (result.ok && "note" in result && result.note) pending.push(result.note);
  }
  return {
    pass: reasons.length === 0,
    checks,
    reasons,
    pending,
  };
}

// --- CLI ------------------------------------------------------------------
// Usage: node panel-auth-check.mjs <gate-input.json>
// Exits 0 if the auth boundary holds, 1 if any check fails or the input cannot
// be read/parsed. The shell wrapper (verify-panel-auth.sh) collects the live
// probe results into the JSON file and acts on this exit code.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function readJsonOrNull(path) {
  if (!path) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function mainCli() {
  const [, , inputPath] = process.argv;
  const parsed = readJsonOrNull(inputPath);
  if (parsed === null) {
    // Unreadable/unparseable input is itself a fail-closed failure.
    console.error(
      "[panel-auth] FAIL — could not read/parse the gate input JSON (fail-closed). The release is BLOCKED.",
    );
    process.exit(1);
  }
  const verdict = evaluateAuthGate(parsed);
  for (const note of verdict.pending) console.log(`[panel-auth] PENDING — ${note}`);
  if (verdict.pass) {
    console.log(
      "[panel-auth] OK — auth boundary holds: env names present, protected UI → /login, SSE → 401, signups rejected, internal endpoint → 401, unsigned webhook → 401, field-guide files → 401 (or pending S-223).",
    );
    process.exit(0);
  }
  console.error("[panel-auth] FAIL — the auth boundary is NOT proven. The release is BLOCKED.");
  for (const r of verdict.reasons) console.error(`  - ${r}`);
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  mainCli();
}
