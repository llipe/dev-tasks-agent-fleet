# Fidelity Report — S-220 (#514): Read-only installation token minting

**Fidelity: High** · **Highest drift impact: Minor** · Scope: story S-220 / `llipe/dev-tasks-agent-fleet#514`, diff `claude/happy-mccarthy-xqdrco..story/S-220-token-minting` (commits 3d730eb, 8c73d7a, 2af5e3b; no PR open yet).

All 7 acceptance criteria pass. There are 6 drift items, all Minor, and none blocks PR readiness or issue completion. Drift routes to `product-engineer` (`activity-drift-reconciliation`).

## Changelog

| Version | Date       | Summary                    | Author   |
| ------- | ---------- | -------------------------- | -------- |
| 1.0     | 2026-12-02 | Initial Audit Mode report. | verifier |

---

## Human-readable summary

The panel can now get its own short-lived GitHub pass for a single repository. The pass only lets it read files. To get one, the panel reads the fleet App's private key from AWS, signs a request, and asks GitHub for read access to that one repository. If GitHub grants anything more (any other permission, write access, or more than one repository), the panel throws the pass away and refuses to continue. A pass is reused until five minutes before it expires. The key is kept in memory for one hour. When several requests for the same repository arrive together, only one pass is requested. Failures are reported as short codes. In tests, no pass, key, key location or GitHub reply ever appeared in an error or a log line.

The first version signed the AWS request by hand. The rework replaced that code with Amazon's official Secrets Manager library and updated the technical guidelines to describe it. GitHub rate limits are now reported as a temporary "try again" condition, not as "access denied" (the RF-07 decision). Nothing calls this code yet: the pages that use it arrive in S-221 and later stories.

## Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| AC1 | Reads the installation row (installation id, `app_id`, ARN). A null ARN is a `CredentialError`. | `queries.ts` `getInstallationCredentials` selects only those 3 columns by `github_installations.id`. `app-token.ts` `mint`: no row → `INSTALLATION_NOT_FOUND`; non-positive or unsafe ids → `INSTALLATION_INVALID`; null or blank ARN → `INSTALLATION_KEY_MISSING`, checked before any AWS or GitHub call. | Tasks 2.3 and 2.7 checked | TC-220-07, -13, -14; `installation-credentials-query.test.ts` (3) | Pass |
| AC2 | RS256 JWT via `node:crypto`, `iat = now−60`, `exp = now+540`, `iss = app_id` | `buildAppJwt`: `alg: RS256`, whole seconds, `iss = String(appId)` (same as the agents' `str(app_id)`). The key must be RSA (`asymmetricKeyType === "rsa"`). | Task 2.8 | TC-220-01, -02 | Pass |
| AC3 | Request body is exactly `{"repositories":["<name>"],"permissions":{"contents":"read","metadata":"read"}}` | `mintRequestBody` has fixed key order. `repositoryName` validates `owner/name` and rejects `.` and `..` before any I/O. The installation id in the URL is the GitHub bigint, not the uuid. | Task 2.9 | TC-220-07 (byte-exact body), -19, -20; TC-220-22 (the only permissions literal) | Pass |
| AC4 | Response not exactly `contents:read` + `metadata:read`, or not exactly one entry whose `full_name` matches case-insensitively → `TokenScopeError`, token discarded | `checkTokenScope` is total and fail-closed: exactly 2 own keys, both `=== "read"`; `Array.isArray` with length 1; the entry's `full_name` must be a string that equals the expected one case-insensitively. The check runs before the token is read and before it is cached. | Task 2.5, 2.10 | TC-220-03…06, -15, -24, -25, -26; RT-04 (seed 514001, 5,000 iterations, only `TokenScopeError` is ever thrown); verifier probes (`__proto__` key, `"READ"`, an extra `undefined` key, a non-object entry, a non-string `full_name`): all rejected | Pass |
| AC5 | Failure classes: 401/403/404 → `TOKEN_MINT_DENIED`; 422 → `TOKEN_MINT_INVALID`; 5xx/timeout → Upstream | `classifyFailure` follows this mapping, with the RF-07 exceptions: 429 and a rate-limited 403 → `UpstreamError TOKEN_MINT_RATE_LIMITED`; network error → `TOKEN_MINT_NETWORK`; 3xx or another status → `TOKEN_MINT_UPSTREAM`. There is no retry, and the timeout is 10 s. | Task 2.5a; RF-07 note | TC-220-16 (14 cases, exactly one POST each, no upstream sentinel in any error surface) | Pass (RF-07 refinement, see DR-02) |
| AC6 | Token cached per repository until `expires_at − 5 min`; PEM cached 1 h | Token cache keyed by `repository.id`, hit only while `now < expires_at − 300 000 ms`; an expired entry is deleted first. Key cache keyed by ARN, expires at `now − fetchedAt ≥ 1 h`. Single-flight maps exist for both; failures are not memoised. | Task 2.6, 2.11 | TC-220-08…12, -17, -18 | Pass |
| AC7 | `server-only`; no token or PEM in any thrown message or log line (FR-8, AC-9) | `import "server-only"` is the first import in `app-token.ts` and `secrets.ts`. Error classes carry only a code and a numeric status, with no `cause`. `SecretReadError` has a fixed message and allowlisted `$metadata`. The single log line contains the repository uuid, the code, the status and the ADR-009 suffix. | Task 2.12 | TC-220-21 (`afterEach` over every L2 case: no token, JWT, PEM line, ARN or upstream body), -22 (static), -23 (bundle; see DR-05); `aws-secrets.test.ts` (12) | Pass |

BR-2 holds. No code path requests write access: TC-220-22 rejects any `"write"` or `"admin"` literal under `lib/github`, and no other module calls `access_tokens`. A live write refusal (AC-9, second half) belongs to S-232.

### Security review (focus items)

- **Scope check.** Matches spec §8.1 step 5 exactly and fails closed. `repository_selection` is not inspected, and the spec does not require it. A response with `repository_selection: "all"` and exactly one matching entry is accepted. That is consistent with the spec.
- **Secrets in errors, logs and responses.** Token, JWT, PEM, ARN, installation id and upstream body: none was found in any error surface (`message`, `stack`, `JSON.stringify`, own properties) or log line. The verifier probe threw an AWS error whose message held the ARN and a PEM fragment; neither reached the log. The 403 body is read only for a `rate limit` regex match and is never kept. Response exposure is not reachable yet, because no route imports the module.
- **Remaining gap.** The ARN and the installation id are kept out only by convention when they arrive inside an AWS error `name`; see DR-03.
- **Client bundle.** A production build (Next 16.4.1) was grepped by hand. `.next/static` contains no `access_tokens`, `BEGIN RSA PRIVATE KEY`, `app-token`, `secretsmanager`, `SecretsManager` or `TOKEN_MINT`. That result is vacuous until a route imports the module (DR-05).
- **JWT.** RS256 only. Claims are correct. The total lifetime is 600 s, which is GitHub's maximum.
- **Single-flight and cache boundaries.** One mint per repository id; another repository mints separately (TC-220-19). A rejected mint is not cached, and the next call mints again. The token cache is keyed by repository id, while the scope check uses the `full_name` the caller passes. If a repository were renamed within the token's lifetime, the old token would be served until it expires. That is harmless, because it is still read-only and still one repository.
- **Redirects.** `redirect: "manual"` is asserted (TC-220-07). A 3xx becomes `UpstreamError TOKEN_MINT_UPSTREAM`, and the `location` value is never surfaced (TC-220-16 checks for `evil.example`).
- **`server-only`.** Present in both new server modules. `errors.ts` holds no secrets and is safe for a client to import.
- **ADR-009.** The AWS failure is logged through `describeAwsError` / `formatAwsErrorSuffix`, which carry only the name, the HTTP status and the request id. `SecretReadError` is added to `GENERIC_NAMES`, so a bare transport failure logs `aws_error=unknown`. The message is never read. Compliant.
- **docs/tech.md accuracy.** §5, §8 ("Panel GitHub read path") and §16 describe the delivered behaviour correctly: the SDK client with the panel's credential provider, the exact scope check, the per-repository cache, single-flight, no retry, the failure classes including RF-07, and codes-only errors. Two small gaps are DR-04 and DR-06.

## Drift catalog

Every item below is **non-blocking to PR readiness and to issue completion**.

| ID | Description | Impact | Intent | Evidence | Owner / route |
| --- | --- | --- | --- | --- | --- |
| DR-01 | A new server dependency, `@aws-sdk/client-secrets-manager@3.1126.0`, was added. Spec §16 says "No new server dependencies", and the planner's handoff said the same. The rework chose the official SDK over a hand-written SigV4 signer, and `docs/tech.md` §16 and changelog 1.61 record it. The spec was not updated. | Minor | Intended | `panel/package.json`, `pnpm-lock.yaml`, spec §16, tech.md 1.61 | `product-engineer`: spec §16 changelog write-back |
| DR-02 | RF-07 resolution: 429 and a rate-limited 403 (`retry-after`, `x-ratelimit-remaining: 0`, or a "rate limit" message) → `UpstreamError TOKEN_MINT_RATE_LIMITED`; a network error → `TOKEN_MINT_NETWORK`. This narrows the AC literal "403 → `TOKEN_MINT_DENIED`". The code name also differs from spec §9's `UPSTREAM_RATE_LIMITED`, which is used for artifact reads. Further codes were added beyond the spec: `INSTALLATION_NOT_FOUND`, `INSTALLATION_INVALID`, `INSTALLATION_KEY_UNAVAILABLE`, `INSTALLATION_KEY_INVALID`, `REPOSITORY_NAME_INVALID`, `TOKEN_MINT_MALFORMED`, and `TOKEN_MINT_UPSTREAM` for a 3xx. | Minor | Intended | `app-token.ts` `classifyFailure`, `errors.ts`, TC-220-16, task list RF-07 note | `product-engineer`: record RF-07 and the code list in spec §8.1 and the story AC. The PR body must record RF-07 per the task-list note. |
| DR-03 | ADR-009's charset (`[A-Za-z0-9_.:-]`) admits an ARN-shaped string. If an AWS error `name` (or `requestId`) were ever ARN-shaped, it would be logged verbatim. The verifier probe confirmed this: `aws_error=arn:aws:secretsmanager:…:secret:…`. Real SDK error names are exception types, so this is not exploitable today. But "no ARN in a log line" (spec §13) currently holds by AWS convention, not by construction. | Minor | Undetermined | Verifier probe against `createAppTokenProvider`; `secrets.ts` `SAFE`; `aws-error.ts` | `developer`: optional hardening, e.g. drop names that contain `arn:` or require an exception-type shape, plus a test |
| DR-04 | The rework's lockfile update now records `@smithy/core@3.33.3`, shared by every panel AWS client including the new one that carries the PEM, as **deprecated** ("bug in custom logger data redaction … rotate any credentials", aws-sdk-js-v3#8393). The panel configures no SDK `logger`, so the bug is not reachable today. No test pins that, and `docs/tech.md` §16 says "No new advisory" without mentioning the deprecation. | Minor | Undetermined | `pnpm-lock.yaml` hunk `@@ -1355` (`deprecated:` added), `secrets.ts` `defaultClientFactory` | `developer`: plan a coordinated `@aws-sdk/*` / `@smithy/core` upgrade (pre-existing dependency, so possibly a follow-up issue) and add a test that `SecretsManagerClient` is built without a `logger`. `technical-writer`: note it in tech.md §16. |
| DR-05 | TC-220-23 (bundle grep) is vacuous for now: no page or route imports `app-token.ts` until S-221/S-223. In this environment the vitest bundle harness also skips, because `pnpm run build` exits 1 after a successful build when spawned from vitest. That is environmental and pre-existing. A manual build plus grep was clean. | Minor | Undetermined | `bundle-secrets.test.ts`, verifier build log | `developer`/`qa-engineer`: re-run with `RUN_BUNDLE_SECRET_TEST=1` in CI once S-221/S-223 wire the module into routes |
| DR-06 | `docs/tech.md` §16 still says "a byte-identical minor across all **four** is not achievable", but the list now includes `client-secrets-manager` (and `client-ses` before it). §5 says `secrets.ts` "caches it in memory for 1 h", but the cache lives in `app-token.ts` and holds the parsed key, not the secret. | Minor | Unintended | `docs/tech.md` §5, §16 | `technical-writer`: wording fix |

**Runbook-coverage finding:** none. Task list 2.x contains code changes only; no script, workflow or infra change kind is involved. The panel GitHub read runbook (`docs/runbooks/panel-github-read.md`) is owned by S-219.

**Roadmap-mismatch finding:** none. S-220 does not complete Wave B (S-219, S-221–S-225 are still open), so the trigger does not apply.

**Not S-220 drift:** the spec §12 log-redaction helper (drop `Authorization` and `token` fields) is scheduled for S-221 (task 3.7 / 3.13). An over-scoped token is dropped but not revoked (`DELETE /installation/token`). The spec only asks for it to be dropped, so revoking it would be an optional hardening.

## Edge-case and randomized test outcomes

- TC-220-01…26 are all present and pass. TC-220-09 pins the token boundary (cached at `expires_at − 300 s − 1 ms`, refreshed at `expires_at − 300 s`). TC-220-11 pins the key boundary (1 h). TC-220-10 covers skew: a token that already expires within 5 min is returned once and never reused. TC-220-17 checks that 10 concurrent first calls produce 1 POST, and TC-220-18 checks that failures are not memoised.
- RT-04 (`tests/unit/github/scope.property.test.ts`) uses seed 514001 and 5,000 iterations, and passes. Replay with `TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/github/scope.property.test.ts -t "RT-04"`.
- Gates run by the verifier (Node 24, pnpm 10.11):

  | Gate | Result |
  | --- | --- |
  | `vitest --project unit` | 77 files, 1,770 passed, 8 skipped (the bundle harness) |
  | Story files | 104 passed |
  | `tsc --noEmit` | clean |
  | `eslint` on changed paths | clean |
  | `prettier --check lib tests` | clean |
  | `scripts/audit.mjs` | OK (no advisory at high or above) |

- **Documentation structure** (`checkDocsStructure`, run from dev-tasks `core/checks`, since this repository has none): 34 failures and 0 staleness findings. All 34 are pre-existing runbook index and filename items; S-220 changes no runbook, so they are not attributable to this story.
- **Vocabulary conformance** (`checkExportedIdentifiers` on the diff's added lines against `docs/domain/ubiquitous-language.md`): no hits. Advisory, and never blocking (D-63).

## Recommendations

| Drift | Next step |
| --- | --- |
| DR-01 | `product-engineer`: spec §16 write-back (new server dependency accepted on rework) |
| DR-02 | `product-engineer`: write RF-07 and the full code list into spec §8.1 / §9 and the S-220 AC. `developer`: state RF-07 in the PR body. |
| DR-03 | `developer`: optional hardening and test. No action needed for this PR. |
| DR-04 | `developer`: follow-up issue for the `@smithy/core` / `@aws-sdk/*` upgrade and a "no SDK logger" guard test. `technical-writer`: tech.md §16 note. |
| DR-05 | `qa-engineer` / `developer`: run TC-220-23 in CI once S-221/S-223 import the module |
| DR-06 | `technical-writer`: tech.md §5 / §16 wording |
