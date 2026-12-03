# Implementation Plan - Repository Knowledge Views, Wave B (read path)

Source: `workstream/user-stories-prd-repo-knowledge-views.md` (v1.1), S-219–S-225
PRD `docs/requirements/prd-repo-knowledge-views.md` v1.2 · spec `workstream/specification-prd-repo-knowledge-views.md` v1.0 · decisions `workstream/decisions-repo-knowledge-views.md`

> Note: Integration branch `integration/repo-knowledge-wave-b`, one PR per story into it. S-219 runs through `/infra-engineer` (one approved step at a time) and must be applied before the Wave B deploy, not before the code merges (D-30). Packages come from the `docs/tech.md` Package Map: `panel`. Infra and docs use `[repo root]`.

> Note: Refresh findings left for implementation (2026-11-30, Llipe). Settle each in the owning story's failing tests and record the choice in the PR body; the mandatory `verifier` audit checks it.
> - RF-01, RF-02, RF-06: S-223
> - RF-03, RF-04, RF-05, RF-06: S-224
> - RF-07: S-220
> - RF-12: S-221 — settled (2026-12-02): LRU total 64 MiB = 67,108,864 bytes (`caps.ts`, TC-221-34); a future committer date clamps `ageDays` to 0 (ST-10); the 1 h key-cache boundary is S-220's (`≥ 1 h` expires)
> - RF-09 applies only if D-33 is confirmed.
>
> Source: `workstream/test-plan-prd-repo-knowledge-views-waves-a-b.md` § Refresh findings.

## Relevant Files

- `infra/changes/<date>-panel-github-contents-read/**` - Infra change record (plan, commands, result, rollback, backup)
- `infra/agentcore-invoke-policy.json` - Panel role policy, kept in step with live
- `infra/environments.yaml` - Fix the stale OIDC comment (line 51)
- `docs/runbooks/panel-github-read.md` - New runbook (FR-49a)
- `docs/runbooks/README.md` - Runbook index
- `panel/lib/github/app-token.ts` - Read-only, single-repository token minting
- `panel/lib/github/errors.ts` - `CredentialError`, `TokenScopeError`, `Upstream`, codes
- `panel/lib/aws/secrets.ts` - `GetSecretValue` via `@aws-sdk/client-secrets-manager` behind `SecretReader` (S-220)
- `panel/tests/helpers/github-fake.ts`, `secrets-fake.ts`, `log-capture.ts` - Shared fakes for the GitHub read path (S-220)
- `panel/tests/unit/github/app-token.test.ts`, `scope.property.test.ts`, `github-static.test.ts` - S-220 tests (TC-220-01…26, RT-04)
- `panel/tests/unit/aws-secrets.test.ts`, `panel/tests/unit/installation-credentials-query.test.ts` - S-220 tests (key read, installation row)
- `panel/tests/fixtures/github/access-token-response.json` - Recorded `access_tokens` response shape (CT-03)
- `panel/lib/github/client.ts` - `fetch` wrapper (10 s timeout over response and body, API version, json/raw/sha Accept, no redirect, 401 invalidates the token) (S-221)
- `panel/lib/github/app-token.ts` - S-221 adds `invalidate(repositoryId)` / `invalidateToken()`
- `panel/lib/github/errors.ts` - S-221 adds the read `UpstreamError` codes (`HEAD_UNRESOLVED`, `UPSTREAM_*`)
- `panel/lib/knowledge/reader.ts` - `resolveHead`, `readArtifact`, `staleness` (S-221)
- `panel/lib/knowledge/lru.ts` - 64 MiB byte-bounded LRU (S-221)
- `panel/lib/knowledge/staleness.ts` - Field-guide staleness rule (S-221)
- `panel/lib/knowledge/caps.ts` - MiB caps and the HEAD window (S-221)
- `panel/lib/knowledge/errors.ts` - `NotPresentError`, `TooLargeError` (S-221)
- `panel/tests/unit/knowledge/{lru,lru.property,staleness-rule,staleness-rule.property,caps,reader,staleness}.test.ts`, `panel/tests/unit/github/client.test.ts` - S-221 tests (TC-221-01…34, ST, LR, RT-02, RT-03)
- `panel/tests/helpers/knowledge-harness.ts` - S-221 reader harness
- `panel/playwright.config.ts` - WebKit project for the frame-asset check only (`frame-assets.spec.ts`, S-223, DF-36)
- `panel/tests/e2e/frame-assets.spec.ts` - TC-223-42 frame-asset outcome check with the capability URL (was the TC-223-29 spike; runs only with `FIELD_GUIDE_E2E=1` against a server with the GitHub stub preload) (S-223)
- `panel/tests/e2e/fixtures/github-stub.preload.mjs` - Opt-in (`FIELD_GUIDE_GITHUB_STUB=1`) GitHub and Secrets Manager stub preloaded into the server under test for TC-223-42 (S-223)
- `panel/tests/e2e/fixtures/field-guide-frame/**` - Frame fixture guide (`index.html` with a CDN probe, `internals.html`, `style.css`, `screens/a.webp`, `fonts/a.woff2`, `README.md`) (S-223)
- `panel/app/api/repositories/[id]/field-guide/[sha]/[...path]/route.ts` - Field-guide route binding (S-223; spike stub removed)
- `panel/app/(panel)/repositories/[id]/field-guide/open/route.ts` - Full-screen opener: session → mint → 303 (S-223, D-38)
- `panel/lib/knowledge/field-guide.ts` - Field-guide route and opener handler factories (S-223)
- `panel/lib/knowledge/capability.ts` - D-38 capability: HKDF key, mint/verify, `~cap.` segment split (S-223)
- `panel/tests/unit/knowledge/{capability,path,path.property,csp,content-type}.test.ts`, `panel/tests/unit/api/{field-guide-route,field-guide-route.property,field-guide-open,field-guide-route-static}.test.ts` - S-223 L1/L2 tests (TC-223-01…41 except the E2E rows, RT-01, RT-07)
- `docs/adr/ADR-012-field-guide-capability-url.md` - D-38 capability URL and the one proxy exemption (S-223)
- `panel/tests/fixtures/github/{commit-sha-response.txt,commits-path-response.json,compare-response.json}` - Recorded shapes for HEAD, guide commits and compare (S-221)
- `panel/lib/knowledge/path.ts` - Path normaliser
- `panel/lib/knowledge/csp.ts` - D-23 header builder
- `panel/lib/knowledge/content-type.ts` - Extension allowlist
- `panel/lib/knowledge/graph.ts` - `graph.json` v1 check (version first, then Ajv) and the graph route handler factory (S-224)
- `panel/lib/schema/graph-v1.schema.json` - `graph.json` v1 contract (spec §5.1) (S-224)
- `panel/lib/knowledge/route-guards.ts` - Shared session/id/SHA/repository checks for the knowledge routes; reusable by S-223 (S-224)
- `panel/lib/auth/claims-check.ts` - Fail-closed `getClaims()` helper, moved out of `proxy.ts` and shared with the routes (S-224)
- `panel/lib/knowledge/reader.ts` - S-224 adds `commitDate(repo, sha)` (`GET /commits/{sha}`, cached by SHA)
- `panel/lib/github/errors.ts` - S-224 adds `COMMIT_UNRESOLVED`
- `panel/app/api/repositories/[id]/graph/[sha]/route.ts` - Graph route (S-224)
- `panel/tests/unit/knowledge/{graph-schema,graph-schema.property,route-guards,reader-commit-date}.test.ts`, `panel/tests/unit/api/{graph-route,graph-route-static}.test.ts` - S-224 tests (TC-224-01…29 except -19, RT-06)
- `panel/tests/fixtures/graph/*`, `panel/tests/fixtures/github/commit-response.json`, `panel/tests/helpers/graph-fixtures.ts` - S-224 fixtures (CT-02, CT-G01…G06)
- `panel/lib/supabase/queries.ts` - Installation-row read
- `panel/proxy.ts` - Matcher fix: `(?!api/)` on the image-extension skip; exports `PROXY_MATCHER` (S-222); skips only the `~cap.` capability prefix (S-223, D-38)
- `panel/tests/unit/proxy-matcher.test.ts` - Matcher path table MT-01…MT-27 and TC-222-05 (S-222)
- `panel/tests/unit/proxy-matcher.property.test.ts` - RT-05, seed 516001, 5,000 paths (S-222)
- `panel/tests/helpers/next-matcher.ts` - Evaluates `config.matcher` through Next's own extract → compile → match pipeline (S-222)
- `panel/tests/component/proxy-api-gate.test.ts` - TC-222-02…04, proxy decision on newly gated paths (S-222)
- `scripts/verify-panel-auth.sh` - Release-gate wrapper: check 7 probes the two field-guide paths (S-222)
- `panel/app/(panel)/repositories/[id]/page.tsx`, `page.module.css` - Repository page: tabs, HEAD/staleness/runs reads, Agent activity, telemetry card (S-225)
- `panel/components/Tabs.tsx`, `Tabs.module.css` - Shared tablist with arrow keys, Home/End, roving tabindex (S-225)
- `panel/components/ArtifactState.tsx`, `ArtifactState.module.css` - Five FR-10 variants plus Wave B `pending` (S-225)
- `panel/components/repositories/RepositoryTabs.tsx` - The page's three tabs, `?tab=` via `history.replaceState` (S-225)
- `panel/lib/domain/repository-tab.ts` - `?tab=` parser (S-225)
- `panel/lib/knowledge/artifact-state.ts` - `ArtifactState` props, error codes, graph envelope mapping CT-04 (S-225)
- `panel/components/repositories/RepositoryTable.tsx`, `.module.css` - Name links to `/repositories/{id}` (S-225)
- `panel/components/shell/Sidebar.tsx` - Repositories active on `/repositories/*` (S-225)
- `panel/tests/component/{Tabs,ArtifactState,RepositoryTabs,repository-page}.test.tsx`, `tab-param.property.test.ts`, `RepositoryTable.test.tsx`, `Sidebar.test.tsx` - S-225 component and page tests (TC-225-01…08, -10…19, -24…26, RT-08)
- `panel/tests/unit/knowledge/artifact-state.test.ts`, `panel/tests/unit/pages/repository-page-static.test.ts` - CT-04 and TC-225-16
- `panel/tests/integration/filtered-runs.test.ts` - TC-225-09 (L2.5)
- `panel/tests/e2e/repository-wave-b.spec.ts` - Wave B E2E: E2E-B-03, -05…-09 and F-08
- `DESIGN.md` - §3.15 Tabs, §3.16 ArtifactState (§3.11, §3.12 before the second main merge), §5.6.1 repository page (S-225)
- `panel/scripts/panel-auth-check.mjs` - `checkFieldGuideUnauthorized`, `FIELD_GUIDE_PROBE_PATHS`; check 7 active, no pending mechanism (planner refinement of D-30) (S-222)
- `panel/tests/unit/panel-auth-check.test.ts`, `panel-auth-check-cli.test.ts` - TC-222-06…08 (S-222)
- `docs/runbooks/panel-deployment.md` - Gate check 7 documented (S-222, FR-49a); capability exemption, key derivation and rotation (S-223)
- `panel/app/api/repositories/[id]/field-guide/[sha]/[...path]/route.ts` - Field-guide route
- `panel/app/api/repositories/[id]/graph/[sha]/route.ts` - Graph route
- `panel/app/(panel)/repositories/[id]/page.tsx`, `page.module.css` - Repository page
- `panel/components/Tabs.tsx` - Shared tabs
- `panel/components/ArtifactState.tsx` - Empty and error states
- `panel/components/repositories/RepositoryTable.tsx` - Name links to the page
- `panel/components/shell/Sidebar.tsx` - Prefix-active Repositories item
- `panel/tests/fixtures/graph/*.json` - Graph fixtures
- `DESIGN.md` - `Tabs`, `ArtifactState`, repository page layout
- Tests under `panel/tests/unit/**` (node, incl. route handlers with fakes) and `panel/tests/component/**` (jsdom). Never next to modules, which Vitest does not collect (DF-06)
- `panel/tests/e2e/repository-wave-b.spec.ts` - Wave B real-server E2E, no GitHub stub (DF-23)

## Tasks

- [ ] 1.0 Implement Story S-219 - https://github.com/llipe/dev-tasks-agent-fleet/issues/513: Panel role may read the App key
  - [ ] 1.1 [repo root] `/infra-engineer` plan: read `github_installations.private_key_secret_arn` and draft one statement, `secretsmanager:GetSecretValue` on that ARN only, for role `panel-agentcore-invoke` (D-14, D-30)
  - [ ] 1.2 [repo root] Back up the current inline policy to `backup/`. Write `plan.md`, `commands.sh`, `rollback.sh` in the `20261014-fly-oidc-issuer-trust` structure
  - [ ] 1.3 [repo root] **Confirmation gate:** present the plan and get explicit user approval before any apply step
  - [ ] 1.4 [repo root] Apply after approval and record `result.md`
  - [ ] 1.5 [repo root] Update `infra/agentcore-invoke-policy.json` to match live. Correct the stale OIDC comment at `infra/environments.yaml:51` to the subject in `infra/trust-policy.json:9` (D-19)
  - [ ] 1.6 [repo root] Write `docs/runbooks/panel-github-read.md` (verify, key-rotation effect with the 1 h cache, rollback) and add the index row (FR-49a)
  - [ ] 1.7 [repo root] Edge case: a wrong ARN fails closed (asserted in the simulation; the panel side is covered in 2.x)
  - [ ] 1.7a [repo root] Record the secret's KMS key. If it is customer-managed, add `kms:Decrypt` on that key with `kms:ViaService = secretsmanager.<region>.amazonaws.com` and include it in the simulation. Confirm `private_key_secret_arn` holds the full ARN (DF-16)
  - [ ] 1.8 Verify Acceptance Criterion: one new `GetSecretValue` statement (plus `kms:Decrypt` only for a customer-managed key), no wildcard resource (FR-7, RF-10)
  - [ ] 1.8a [repo root] Live check after apply: one `GetSecretValue` as the panel role succeeds; discard the value and record only success in `result.md` (RF-10)
  - [ ] 1.9 Verify Acceptance Criterion: change record complete
  - [ ] 1.10 Verify Acceptance Criterion: repo policy file matches live; comment fixed
  - [ ] 1.11 Verify Acceptance Criterion: runbook shipped in this PR
  - [ ] 1.12 Verify Acceptance Criterion: `aws iam simulate-principal-policy` allows `GetSecretValue` on the ARN and denies it on another secret. Output saved in `backup/`
  - [ ] 1.13 AC-to-test mapping: AC1, AC5 → simulation output; AC2–AC4 → review checklist
  - [ ] 1.14 Run Tests: simulation; `pnpm run validate` (docs and lint unaffected)

- [x] 2.0 Implement Story S-220 - https://github.com/llipe/dev-tasks-agent-fleet/issues/514: Read-only installation token minting
  - [x] 2.1 [panel] Write failing L1 tests: JWT claims (`iat = now−60`, `exp = now+540`, `iss = app_id`, RS256); scope checker (exact; broader permission; extra repository; missing field) (D-24)
  - [x] 2.2 [panel] Write failing L2 tests with a fake Secrets Manager client and an injected fetch (D-24, D-29):
    - mint;
    - cache hit makes no second POST;
    - refresh inside the 5-minute window;
    - null ARN → `CredentialError`;
    - scope failure discards the token;
    - the token string is absent from errors and captured logs;
    - one in-flight mint per repository under concurrent first calls
  - [x] 2.3 [panel] Add an installation-row read to `lib/supabase/queries.ts` (installation id, `app_id`, `private_key_secret_arn`)
  - [x] 2.4 [panel] Implement `lib/github/app-token.ts` (`server-only`). PEM via the existing credential module with a 1 h cache. JWT via `node:crypto` (D-24)
  - [x] 2.5 [panel] POST `/app/installations/{iid}/access_tokens` with `{"repositories":["<name>"],"permissions":{"contents":"read","metadata":"read"}}`. Check the response scope exactly: permissions keys and values exact; one repository whose `full_name` matches, case-insensitive. Else throw `TokenScopeError` (D-14, D-24, DF-15)
  - [x] 2.5a [panel] Classify mint failures: 401/403/404 → `CredentialError` `TOKEN_MINT_DENIED`; 422 → `CredentialError` `TOKEN_MINT_INVALID`; 5xx/timeout → `Upstream`. Tests in `panel/tests/unit/github/` (DF-15, DF-06)
  - [x] 2.6 [panel] Token cache per repository; refresh when `now ≥ expires_at − 300 s`. Errors carry codes only (ADR-009, DF-13)
  - [x] 2.7 Verify Acceptance Criterion: installation row read; null ARN → `CredentialError`
  - [x] 2.8 Verify Acceptance Criterion: JWT claims and algorithm
  - [x] 2.9 Verify Acceptance Criterion: exact request body (FR-7)
  - [x] 2.10 Verify Acceptance Criterion: broader grant discarded with `TokenScopeError`
  - [x] 2.11 Verify Acceptance Criterion: cache lifetimes (token, PEM)
  - [x] 2.12 Verify Acceptance Criterion: `server-only`; no token or PEM in messages or logs (FR-8, AC-9)
  - [x] 2.13 AC-to-test mapping: AC1–AC6 → `app-token.test.ts` T-220-01…T-220-10
  - [x] 2.14 Run Tests: `pnpm run test:unit`, `pnpm run validate`

- [x] 3.0 Implement Story S-221 - https://github.com/llipe/dev-tasks-agent-fleet/issues/515: Artifact reader, cache and staleness
  - [x] 3.1 [panel] Write failing L1 tests: LRU byte accounting and eviction order; staleness boundaries at 29/30/31 days and 99/100/101 commits (AC-6, D-11)
  - [x] 3.2 [panel] Write failing L2 tests with an injected fetch (D-25):
    - 404 → `NotPresent`;
    - 401/403/429/5xx → `Upstream`;
    - a cache hit makes no fetch;
    - the HEAD cache expires at 60 s;
    - streaming stops at the cap → `TooLarge`;
    - empty file;
    - file exactly at the cap;
    - `commits?path` empty → `NotPresent`;
    - `ahead_by = 0`
  - [x] 3.3 [panel] Implement `lib/github/client.ts`: 10 s timeout, `X-GitHub-Api-Version: 2022-11-28`, raw Accept, uses `tokenFor()`
  - [x] 3.4 [panel] Implement `lib/knowledge/lru.ts`: 64 MB, key `(repoId, sha, path)`, no TTL, over-cap bodies never inserted (D-25)
  - [x] 3.5 [panel] Implement `resolveHead()` on `repositories.default_branch`, expiring at ≥ 60 s; HEAD 404/422 → `Upstream` `HEAD_UNRESOLVED`. Implement `readArtifact()` with `contents?ref=sha`; 404/422 → `NotPresent`; caps inclusive, in MiB (D-06, D-25, DF-11, DF-13)
  - [x] 3.6 [panel] Implement `staleness()`: `commits?path=docs/field-guide&sha=head&per_page=1`, then `compare/{guide}...{head}`. Cache only `guideSha`, `committedAt`, `commitsBehind` per `(repoId, headSha)`. Compute `ageDays` and `warning = ageDays > 30 || commitsBehind > 100` per request (D-11, D-25, DF-12; TC-221-24)
  - [x] 3.7 [panel] One structured log line per fetch (repo, short SHA, path class, outcome, bytes, cache hit), with no token or upstream body
  - [x] 3.8 Verify Acceptance Criterion: HEAD via the stored default branch, cached 60 s
  - [x] 3.9 Verify Acceptance Criterion: status mapping and streaming cap (FR-6, FR-10)
  - [x] 3.10 Verify Acceptance Criterion: LRU contract (FR-9)
  - [x] 3.11 Verify Acceptance Criterion: staleness shape and rule (FR-15)
  - [x] 3.12 Verify Acceptance Criterion: timeout and API version header
  - [x] 3.13 Verify Acceptance Criterion: log line shape and redaction
  - [x] 3.14 AC-to-test mapping: AC1–AC6 → `reader.test.ts`, `lru.test.ts`, `staleness.test.ts`
  - [x] 3.15 Run Tests: `pnpm run test:unit`, `pnpm run validate`

- [x] 4.0 Implement Story S-222 - https://github.com/llipe/dev-tasks-agent-fleet/issues/516: Gate every /api path; release gate
  - [x] 4.1 [panel] Write a failing matcher table test (≥ 10 rows). It covers static images (skipped), `/api/**` images (gated), uppercase extensions, query strings, trailing slash, bare `/api`, and the public webhook route unchanged (D-22)
  - [x] 4.2 [panel] Change the `proxy.ts` matcher so the image-extension skip never applies under `/api/`. The skip stays lowercase-only (uppercase static images gated). Export the pattern for the test (D-22, DF-19)
  - [x] 4.3 [repo root] Add two release-gate assertions (unauthenticated `…/field-guide/<sha>/index.html` and `…/a.webp` → 401). Mark them pending with a pointer to S-223 until that story lands (D-30). _Refined by the planner: activated in S-222, no pending path._
  - [x] 4.4 [panel] Dry-run the release gate against a local server
  - [x] 4.5 Verify Acceptance Criterion: `/api/**` is never skipped; static assets still are
  - [x] 4.6 Verify Acceptance Criterion: path-table test passes
  - [x] 4.7 Verify Acceptance Criterion: gate assertions present and active (refined from "pending until S-223")
  - [x] 4.8 AC-to-test mapping: AC1–AC2 → `proxy-matcher.test.ts` (+ `proxy-matcher.property.test.ts`, `proxy-api-gate.test.ts`); AC3 → `panel-auth-check.test.ts` / `panel-auth-check-cli.test.ts` and `scripts/verify-panel-auth.sh` check 7
  - [x] 4.9 Run Tests: `pnpm run test:unit`, `pnpm run validate`

- [x] 5.0 Implement Story S-223 - https://github.com/llipe/dev-tasks-agent-fleet/issues/517: Field-guide route with sandbox CSP
  - [x] 5.0a [panel] **Spike first (DF-07, D-33).** Add a WebKit project to `panel/playwright.config.ts` (DF-36). Serve a fixture guide with an image, a stylesheet and a font through a stub route. In Chromium and WebKit via Playwright, record whether the sandboxed frame's requests carry the session cookie and pass `CORP: same-origin` (TC-223-29). If not, **stop and ask Llipe** to confirm the spec §12.1 contingency before 5.1
    - _Result (2026-12-02): **outcome B, story stopped for D-33.** Chromium (Chrome for Testing 158): the sandboxed frame's `index.html` (navigated by the panel page) carries the session cookie, but `style.css` and `screens/a.webp` are sent without it, so `proxy.ts` answers 401 and ORB blocks them; the font is never requested; the in-frame link to `internals.html` is also sent without the cookie (401). With the session gate bypassed (uncommitted diagnostic), `CORP: same-origin` itself blocks the stylesheet and image (`ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`). WebKit not run: its build cannot be downloaded in this environment (host blocked). Tasks 5.1–5.13 not started; TC-223-38…43 wait for D-33._
  - [x] 5.0b [panel] **D-38 capability URL (resolves D-33).** Failing tests first, then implement per spec §12.1:
    - `lib/knowledge/capability.ts`: HKDF key from `SUPABASE_SERVICE_ROLE_KEY` (info `field-guide-cap-v1`), `mint(repoId, sha, now)`, `verify(cap, repoId, sha, now)` with constant-time compare, 60-min expiry and +60 s skew bound (TC-223-38…41);
    - route: strip `~cap.` first, then §6.1.1; session OR valid capability; invalid/expired capability → 401 `FG_CAPABILITY_INVALID` even with a session; CORP `cross-origin` on this route;
    - proxy matcher: skip only `^/api/repositories/[0-9a-f-]{36}/field-guide/[0-9a-f]{40}/~cap\.`; extend the S-222 matcher table and RT-05 so every other `/api/**` path stays gated;
    - full-screen page `/repositories/[id]/field-guide/open?sha=` (session required → mint → 303);
    - no capability in logs (`auth: session|capability` only);
    - turn the spike spec TC-223-29 into the passing outcome check (TC-223-42) with the capability URL; remove the `FIELD_GUIDE_SPIKE` stub gating once the real route lands.
  - [x] 5.1 [panel] Write failing L1 tests (D-23):
    - path normaliser: `..`, `%2e%2e`, `..%2f`, double-encoded, `\`, NUL, absolute, empty segments;
    - CSP builder snapshot;
    - extension map, including uppercase
  - [x] 5.2 [panel] Write failing L2 route tests with a fake reader and session (D-22, D-23):
    - every status in spec §6.1, in order;
    - the D-23 headers on the 200 and on every error;
    - traversal makes no reader call;
    - file exactly 5 MB;
    - nested pages
  - [x] 5.3 [panel] Implement `lib/knowledge/path.ts` per spec §6.1.1 (no second decode; 1–16 segments, ≤ 255 chars each, ≤ 1,024 total; reject empty/`.`/`..` and `/ \ % ? #` NUL and control characters; per-segment `encodeURIComponent` into the GitHub URL). Implement `csp.ts` (with `font-src 'self' https://fonts.gstatic.com`) and `content-type.ts` (case-insensitive) (DF-08, DF-10, DF-19, D-34)
  - [x] 5.4 [panel] Implement the route with inline `dynamic = "force-dynamic"`. Re-check `getClaims()` (5 s fail-closed, ADR-008), validate the UUID and non-archived repository, the SHA format, path, extension and size, then call `readArtifact()` with a 5 MB cap (D-22, D-25)
  - [x] 5.5 [panel] Apply the D-23 headers on every handler response; errors use `Cache-Control: no-store`; an unexpected exception → 500 `FG_INTERNAL`. Error bodies are `FG_*` codes only (D-23, DF-09, DF-20)
  - [x] 5.5a [panel] Wave B E2E (no GitHub stub): unauthenticated 401 on the HTML and image paths; raw-path traversal → 404 (send raw paths, DF-18). Add to `tests/e2e/repository-wave-b.spec.ts` (DF-23)
  - [x] 5.6 [repo root] Switch the S-222 release-gate assertions from pending to active. _Note (S-222 follow-up, planner refinement of D-30/TC-222-08): already active and the pending mechanism removed; nothing to flip. Re-run the gate against `next start` with the route present to confirm both probes still return 401._
  - [x] 5.7 Verify Acceptance Criterion: check order and statuses (FR-11)
  - [x] 5.8 Verify Acceptance Criterion: exact header set on all responses (FR-12)
  - [x] 5.9 Verify Acceptance Criterion: content type from the allowlist
  - [x] 5.10 Verify Acceptance Criterion: error bodies carry no upstream body, token, ARN or installation id
  - [x] 5.11 Verify Acceptance Criterion: inline route-segment config
  - [x] 5.12 AC-to-test mapping: AC1 → T-223-01…12; AC2 → T-223-13; AC3–AC5 → T-223-14…16
  - [x] 5.13 Run Tests: `pnpm run test:unit`, `pnpm run validate`
  - Notes (S-223): RF-01 observed on Next 16.4.1 (`next start`, raw `node:http` paths): Next resolves `.`/`..` and `%2e%2e` segments before the proxy matcher and routing (so `screens/../index.html` and `./index.html` serve `index.html`, inside the guide, and `…/~cap.x/../…` is matched after normalisation and stays gated); `\` and `//` answer 308; a malformed percent-escape (`%`, `%zz`, truncated or overlong UTF-8) answers Next's own 500 before any handler, unlogged, and on a capability path without a session, but with no content; encoded-prefix forms (`/%61pi/…`, `/API/…`, `field-guid%65`, `%7Ecap`) never reach content (404/401/302). RF-02 characters are code points; the 1,024 total counts the delivered segments and separators, not `docs/field-guide/`. RF-06 401 codes: `FG_UNAUTHORIZED` (no capability, no session), `FG_CAPABILITY_INVALID` (bad or expired capability, also with a session); 404 `FG_NOT_FOUND` for id/SHA/archived/path/absent. RF-09 (test plan gaps, closed per D-38): (a) only a first segment starting with `~cap.` is the capability and is stripped before §6.1.1, so the reader path never contains it (a later `~cap.` segment is an ordinary file name); (b) the proxy skips only the `~cap.` prefix, never the whole field-guide route; (c) a session plus a forged, expired or other-repo/SHA capability → 401 `FG_CAPABILITY_INVALID`; (d) after expiry the frame's next request or relative navigation gets 401 and the frame shows the plain-text `FG_CAPABILITY_INVALID` body (observed in TC-223-42); recovery is a reload, and the Reload control is S-226; (e) "Open full screen" goes through the session-gated opener (exactly one `sha`, else 404), which mints a fresh capability and answers 303 `no-store`; no capability URL is rendered for copying, though the redirected tab's address bar shows it until it expires. Also pinned: `exp` is 1–12 decimal digits with no leading zero, accepted while `now < exp ≤ now + 3,660`; the MAC is compared as base64url text with `timingSafeEqual` after a length check, for the lowercased repository id; a missing or blank `SUPABASE_SERVICE_ROLE_KEY` → no signer: capability paths 401, the opener 500 `FG_INTERNAL` (cause `CAPABILITY_KEY_MISSING`); CORP `cross-origin` only when the URL carries the capability segment, `same-origin` otherwise (TC-223-41). Content types pinned per extension (`md` → `text/markdown`, `yaml`/`yml` → `text/yaml`, `ico` → `image/x-icon`, all text types `charset=utf-8`), never from GitHub. TC-223-38 says "10 min"; D-38's 60 min is implemented. Repository page tab not changed: S-223's ACs do not require it; S-226 owns the Field guide tab, its "Open full screen" link and the expiry Reload control. **Open finding (needs Llipe):** the guide's own font does not load: a font fetch from the opaque-origin frame is CORS with `Origin: null`, and the route sends no `Access-Control-Allow-Origin`; adding `ACAO: *` in an uncommitted experiment made it load, but D-23/TC-223-25 do not allow that header, so TC-223-42's font check is `test.fail`. Live run (Chromium, Chrome for Testing 158, `next start` with the GitHub stub preload and a local Supabase HTTP stand-in): TC-223-42 passed (index, style, image, CDN probe with a null Referer, internals link, full screen; an expiring capability shows `FG_CAPABILITY_INVALID`; no MAC in the server or stub logs), and the six S-223 rows of `repository-wave-b.spec.ts` passed; 5.6 re-run: release-gate check 7 still 401 on both probes with the route present. WebKit not run (its build cannot be downloaded here); no Supabase CLI or Docker, so the L2.5 suites stayed skipped.
  - Notes (S-223, rework before the verifier audit, 2026-12-02): **D-39 resolves the open font finding above.** The field-guide route adds `Access-Control-Allow-Origin: *` only on a 200 authorised by a valid capability (not a session) serving a font; never `Access-Control-Allow-Credentials`, never on errors, session paths, other types or the graph route (TC-223-25 tests, the CSP/header tests and RT-07 updated). `.ttf`/`.otf` are named by D-39 but stay outside the D-23 allowlist (415), so only `.woff`/`.woff2` reach that 200; widening the allowlist was not in scope. TC-223-42's font check is now a normal assertion. QA gaps closed: the graph route sends `Cross-Origin-Resource-Policy: same-origin` on every response it produces (TC-223-41; the proxy's own 401 for a sessionless graph request is outside the route and carries none); TC-223-42 fails when `FIELD_GUIDE_SERVER_LOG` or `FIELD_GUIDE_GITHUB_LOG` is missing or lacks the lines it covers, instead of skipping silently; the opener route binding has a static-read test (`field-guide-open-route-static.test.ts`). Live re-run (Chromium, Chrome for Testing build in the local Playwright cache, production `next start` with the GitHub stub preload and a local Supabase HTTP stand-in kept out of the repo): both TC-223-42 tests passed, `SpikeFont:loaded`, every `a.woff2` row 200 with ACAO `*` and no ACAC, every other row 200 with no ACAO, expiry 401 `FG_CAPABILITY_INVALID`, no capability in the server or GitHub logs; a run without `FIELD_GUIDE_SERVER_LOG` failed as intended. WebKit still not run. docs/tech.md 1.65 and ADR-012 (decision 5) updated for D-39.

- [x] 6.0 Implement Story S-224 - https://github.com/llipe/dev-tasks-agent-fleet/issues/518: Graph route and graph.json validation
  - [x] 6.1 [panel] Add fixtures: the D-18 sample trimmed to 200 nodes (valid), `schema_version: 2`, a node without `community`, extra fields, empty `nodes`, and links to missing nodes (D-18)
  - [x] 6.2 [panel] Write failing schema tests and L2 route tests for each envelope (`GRAPH_NOT_PRESENT`, `GRAPH_TOO_LARGE` with bytes, `GRAPH_UNSUPPORTED {found, supported}`, `GRAPH_MALFORMED {path}`, `GRAPH_UPSTREAM`, success) (D-08, D-20)
  - [x] 6.3 [panel] Write `lib/schema/graph-v1.schema.json` per spec §5.1 (Ajv, unknown fields allowed) (D-18)
  - [x] 6.4 [panel] Implement `lib/knowledge/graph.ts` and the route: same session/id/SHA checks as S-223; `graph.json` ≤ 15 MiB; compression on (D-20, D-25)
  - [x] 6.4a [panel] Statuses per spec §6.2 (DF-14):
    - 200; 404 `GRAPH_NOT_PRESENT`; 413 `GRAPH_TOO_LARGE`;
    - 422 `GRAPH_UNSUPPORTED` (version checked first; missing, `null` or non-integer included) or `GRAPH_MALFORMED {path}` (Ajv `instancePath`);
    - 502 `GRAPH_UPSTREAM`; 500 `GRAPH_INTERNAL`;
    - report > 1 MiB → `report: null, reportOmitted: "too_large"`;
    - `committedAt` from `GET /commits/{sha}`;
    - unknown fields passed through;
    - success `private, max-age=300`, errors `no-store`
  - [x] 6.5 Verify Acceptance Criterion: shared checks
  - [x] 6.6 Verify Acceptance Criterion: caps and the too-large envelope
  - [x] 6.7 Verify Acceptance Criterion: version and shape validation (FR-17, AC-8)
  - [x] 6.8 Verify Acceptance Criterion: success envelope; extra fields accepted
  - [x] 6.9 Verify Acceptance Criterion: compression and cache header
  - [x] 6.10 AC-to-test mapping: AC1–AC5 → `graph-route.test.ts`, `graph-schema.test.ts`
  - [x] 6.11 Run Tests: `pnpm run test:unit`, `pnpm run validate`
  - Notes (S-224): RF-03 `path` is Ajv's `instancePath` with `allErrors: false` (`/nodes/3` for a missing field). RF-04 unparseable bytes → 422 `GRAPH_MALFORMED` `path: ""`; non-object root → `GRAPH_UNSUPPORTED` `found: "missing"`; `GET /commits/{sha}` 404/422/5xx → 502 `GRAPH_UPSTREAM`. RF-05 `reportOmitted` always present (`null` served or absent, `"too_large"` over 1 MiB); streamed 413 `bytes` is the count read (> cap). RF-06 route 401 `GRAPH_UNAUTHORIZED`, bad id/SHA/unknown/archived 404 `GRAPH_NOT_FOUND`. `source_location` may be `null` (real graphify output). TC-224-19 (live gzip under `next start`) not run: pinned statically (compression not disabled).

- [x] 7.0 Implement Story S-225 - https://github.com/llipe/dev-tasks-agent-fleet/issues/519: Repository page, tabs, agent activity
  - [x] 7.1 [panel] Write failing jsdom tests (D-28):
    - `Tabs`: arrow keys, `aria-selected`, Home/End;
    - `ArtifactState`: all five variants, `not-present` naming the path;
    - `RepositoryTable`: the name is a link;
    - `Sidebar`: active on `/repositories/*`
  - [x] 7.2 [panel] Write failing page tests with fake queries: non-UUID, unknown and archived ids → 404; `?tab` fallback to `guide`; a repository with zero runs shows an empty state (D-28)
  - [x] 7.3 [panel] Extract `components/Tabs.tsx` from the `CadencePicker` tablist pattern. State lives in `?tab=guide|graph|activity` (D-28)
  - [x] 7.4 [panel] Build `components/ArtifactState.tsx` with variants `not-present`, `too-large`, `unsupported`, `malformed`, `error` (Retry) (FR-10)
  - [x] 7.5 [panel] Build `app/(panel)/repositories/[id]/page.tsx` (D-05, D-28):
    - inline `force-dynamic`;
    - breadcrumb;
    - server-side `resolveHead` and `staleness` in parallel;
    - Field guide and Graph tabs render a placeholder `ArtifactState` until Wave C
  - [x] 7.6 [panel] Agent activity: `getFilteredRuns({repositoryId})` with `RunHistoryRow` and `showAgentColumn`, plus the unlinked card "Workflow telemetry — not yet collected. Planned in a separate PRD." (D-05, D-28, DF-17)
  - [x] 7.6a [panel] `not-present` links the `repo-knowledge` skill in `llipe/dev-tasks`. A repository with `is_enabled = false` that is not archived renders normally (DF-17, DF-24)
  - [x] 7.7 [panel] Make the `RepositoryTable` name a link. The Sidebar Repositories item is active by prefix (D-28)
  - [x] 7.8 [repo root] DESIGN.md: add `Tabs`, `ArtifactState` (dark tokens only) and the repository page layout section (D-21)
  - [x] 7.8a [panel] Wave B E2E (no GitHub stub): page 404s (non-UUID, unknown, archived) and `?tab` URL state in `tests/e2e/repository-wave-b.spec.ts` (DF-23)
  - [x] 7.9 Manual check: navigate from Repositories to a repository, switch tabs, and reload to keep the tab. At the panel's 1,024 px minimum the tabs scroll inside their container and the page doesn't scroll sideways (D-35)
  - [x] 7.10 Verify Acceptance Criterion: row link and sidebar (FR-1)
  - [x] 7.11 Verify Acceptance Criterion: 404 cases
  - [x] 7.12 Verify Acceptance Criterion: tabs and URL state (FR-2)
  - [x] 7.13 Verify Acceptance Criterion: Agent activity lists only that repository's runs (FR-3, AC-1)
  - [x] 7.14 Verify Acceptance Criterion: telemetry placeholder (FR-4)
  - [x] 7.15 Verify Acceptance Criterion: `ArtifactState` variants (FR-10)
  - [x] 7.16 Verify Acceptance Criterion: placeholder states on Field guide and Graph
  - [x] 7.17 Verify Acceptance Criterion: breadcrumb; inline route config
  - [x] 7.18 AC-to-test mapping: AC1–AC8 → component and page tests; PRD AC-1 end-to-end in S-229 (Wave C)
  - [x] 7.19 Run Tests: `pnpm run test:unit`, `pnpm run validate`
  - Notes (S-225): TC-225-18 adapted: `staleness(repo, headSha)` needs the HEAD SHA, so the page starts `resolveHead` and the runs read in parallel and staleness follows HEAD (the test pins that both of the first two start before either resolves and that staleness starts only after HEAD). Wave B placeholder: `ArtifactState` adds a sixth variant, `pending` ("{Artifact} viewer not available yet" + short HEAD SHA), shown once HEAD resolves; a guide folder with no commit (staleness `NotPresentError`) already shows `not-present`; a HEAD or staleness failure shows `error` with the stable code (`KNOWLEDGE_INTERNAL` for unknown errors). Skill link pinned: `https://github.com/llipe/dev-tasks/blob/main/.claude/skills/repo-knowledge/SKILL.md` (not on `llipe/dev-tasks` main until its Wave A merges). Repeated `?tab=` key pinned: not one exact value, so `guide` (TC-225-07, RT-08 seed 519001). `CadencePicker` keeps its own segmented look; `Tabs` takes its tablist pattern rather than replacing it. Agent activity lists the newest 25 runs and links the rest to `/runs?repo=<id>`. CT-04 mapping lives in `lib/knowledge/artifact-state.ts` for S-227. 7.8a: `tests/e2e/repository-wave-b.spec.ts` (E2E-B-03, -05 at 1,024 px per D-35, -06…-09, F-08) authored, **not run** here (no Supabase CLI or Docker daemon in the build environment). TC-225-09 (L2.5) authored, skipped here for the same reason. 7.9 done against a production build (`next build && next start`) with a throwaway Supabase HTTP stub: row link, sidebar active, tab switching writes `?tab=`, reload keeps the tab, ArrowRight wraps, `?tab=foo` → guide, `abc` and unknown UUID → 404; at 1,024 px `document.documentElement` and the content region never scroll sideways on any tab, and forced tab overflow scrolls inside the tablist. The check found two layout defects, fixed in `page.module.css`: with the agent column the run table's fixed tracks (818px) exceeded the 778px content column, collapsing the Repository column; and the table's absolutely positioned hidden header cell widened the document to 1,164px once the table scrolled. Open: a long branch name in `RunHistoryRow`'s repository cell has no ellipsis and overlaps Duration (shared component, also on `/runs` and `/agents/[slug]`; not changed here). F-08 also checked by hand against the same build: signed-in unknown repository → 404 `{code:"GRAPH_NOT_FOUND"}` with `Cache-Control: no-store`; anonymous → 401.

## Decisions Consumed

| ID   | Decision (short form)                                                                           |
| ---- | ----------------------------------------------------------------------------------------------- |
| D-05 | Three tabs; Agent activity reuses `runs`; workflow telemetry is a separate PRD                  |
| D-06 | Repository-owned artifacts read live from GitHub; SHA-keyed cache                               |
| D-08 | Native viewer over `graph.json`; schema-version guard                                           |
| D-11 | Advisory staleness: >30 days or >100 commits                                                     |
| D-14 | Reuse the fleet App; down-scoped tokens; IAM via infra pass                                     |
| D-18 | graphify 0.9.120 output measured                                                                |
| D-19 | Panel constraints from research (role, matcher, no CSP, stale comment)                          |
| D-20 | 15 MB graph cap; tests excluded                                                                 |
| D-21 | Dark-only tokens                                                                                |
| D-22 | Matcher never skips `/api/**`; routes re-check the session                                      |
| D-23 | Per-response CSP with `sandbox`; extension allowlist; security headers                          |
| D-24 | Server-only, single-repository, read-only token; fail closed on broader grants                  |
| D-25 | SHA-pinned route; HEAD 60 s; 64 MB LRU; raw contents; 5 MB guide-file cap                       |
| D-28 | UI conventions: `?tab=`, `Tabs`, 404s, row link, sidebar prefix, `getFilteredRuns`              |
| D-29 | Testing layers; injected fetch and fake Secrets Manager                                         |
| D-30 | Infra first, no flag, release-gate assertions                                                   |
| D-32 | Design Mode findings resolved (DF-06–DF-24 here)                                                                |
| D-33 | Frame-asset contingency — pending spike and confirmation                                                        |
| D-34 | `font-src` adds `'self'`                                                                                        |
