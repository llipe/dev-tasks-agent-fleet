# Fidelity Report — S-222: Gate every `/api/**` path; release-gate assertions

**Fidelity: High** | **Highest drift impact: Minor** | Scope: story S-222 (llipe/dev-tasks-agent-fleet#516), branch `story/S-222-api-gate` @ `e87c48c`, diff `claude/happy-mccarthy-xqdrco..story/S-222-api-gate` (541397c, 5884d28, 44f7a0b, 8553bbc, ae3ff1a, 802a05b, e87c48c)

Drift is advisory. It does **not** block PR readiness or issue completion, and it routes to `product-engineer`'s `activity-drift-reconciliation`.

| Field | Value |
| ----- | ----- |
| Mode | Audit (grey-box) |
| Auditor | `verifier` |
| Date | 2026-12-02 |
| Sources | Story S-222 (`workstream/user-stories-prd-repo-knowledge-views.md` v1.4); spec v1.3 §7 (gate layer 1, DF-19), §14, §15; PRD v1.4 FR-5, FR-11; D-22, D-30; test plan TC-222-01…09, MT-01…27, RT-05; task list 4.x (`workstream/tasks-prd-repo-knowledge-views-wave-b-plan.md`) |
| Planner refinement (treated as Intended) | Release-gate check 7 is active now (a 404 fails the gate) instead of pending until S-223, because the proxy returns 401 before routing. |
| Quality gates (observed) | `pnpm --filter panel run validate` exit 0: lint, format:check, typecheck, test (135 files passed, 42 skipped; 2,397 tests passed, 376 skipped), audit OK. `shellcheck` is not installed locally, so it was not re-run (CI runs it). |

---

## 1. What changed and why (plain language)

Before this change, the panel's login check was skipped for any web address that ended in an image file name, such as `.png` or `.webp`. That made sense for public pictures like a logo. But it also applied to the panel's private data addresses (everything under `/api/`). Once the field-guide feature serves pictures from a repository, those pictures would have been readable without logging in.

This story narrows the exception. Picture files outside `/api/` are still served without a login check. Under `/api/`, every request now goes through the login check, whatever its file name ends with. The public webhook address that GitHub calls works as before. It still skips the login check and relies on its own signature check.

The pre-release safety check (the "release gate") also gained a seventh check. It asks for a field-guide page and a field-guide picture with no login and passes only if both are refused with "401 Unauthorized". Any other answer blocks the release, including "not found", "served" or a network error. The deployment runbook explains what each answer means and what to do.

The auditor started the built panel locally and tried common ways to get around the check: capital letters, encoded characters, `..` segments, double slashes, trailing slashes, query strings and Next.js data prefixes. None of them reached private data without a login.

---

## 2. Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| AC-1 | Matcher keeps skipping lowercase image extensions outside `/api/`, never skips any path under `/api/` whatever the case; uppercase static images stay gated (D-22, DF-19) | `panel/proxy.ts`: `"/((?!_next/static\|_next/image\|favicon.ico\|(?!api/).*\\.(?:svg\|png\|jpg\|jpeg\|gif\|webp\|ico)$).*)"`, which matches the spec §7 target form exactly. The compiled regexp in `.next/server/functions-config-manifest.json` (build at HEAD) is byte-identical to the one the test helper produces. | Task 4.2 `[x]`; spec §7 target form matched | `proxy-matcher.test.ts` MT-09…MT-20, MT-25 (gated), MT-01…06, MT-22…24, MT-26 (skipped), MT-21, MT-27 (uppercase gated): 38 tests pass. RT-05 (seed 516001, 5,000 paths, properties P1–P4) passes. `proxy-api-gate.test.ts` TC-222-03/04: 401 JSON and fail-closed timeout on a field-guide image. Live `next start` probe: `…/a.webp` → 401, `…/A.WEBP` → 401, `…/index.html` → 401. | **Pass** |
| AC-2 | Layer 1 test evaluates the exported matcher on a path table: `/logo.svg` skipped; `/api/repositories/x/field-guide/<sha>/a.webp` gated; public webhook route behaviour unchanged | `PROXY_MATCHER` export. `tests/helpers/next-matcher.ts` drives Next's own SWC static extraction, then `getMiddlewareMatchers`, then `getMiddlewareRouteMatcher`. | Task 4.1, 4.6, 4.8 `[x]` | 27 MT rows (requirement: ≥ 10). Static-extraction equality test. TC-222-02: `/api/webhooks/<token>`, `<token>.png` and `/api/auth/logout` pass through with `getClaims` called 0 times. TC-222-05: classification is `api`. Live: `GET /api/webhooks/abc.png` → 405 (handler reached, same as before, when the matcher skipped it). `POST /api/webhooks/<token>` reaches the handler (local 500 `SupabaseConfigError` comes from missing local env, not from the proxy). | **Pass** |
| AC-3 | Release gate asserts 401 for unauthenticated `…/field-guide/<sha>/index.html` and `…/a.webp` (D-30); "pending until S-223" | `panel-auth-check.mjs`: `FIELD_GUIDE_PROBE_PATHS`, `checkFieldGuideUnauthorized` (only 401 passes), wired into `evaluateAuthGate`. `scripts/verify-panel-auth.sh` check 7/7 reads its paths from the parser. Runbook section "Gate check 7". | Task 4.3, 4.4, 4.7 `[x]` with the planner refinement noted; 5.6 annotated | TC-222-06/07: 401 passes; 200, 404, 302, 500, network error, missing probe and malformed status each fail. CLI exits 1 on 404 and 200. A test asserts there is no pending override. Live dry run against local `next start`: check 7 passed. A run against a dead port failed closed with a reason for each probe. | **Pass**, with Intended drift D-1 (active rather than pending) |

AC coverage: 3 of 3 covered. No AC is uncovered.

---

## 3. Drift catalog

All items are **non-blocking** to PR readiness and issue completion.

| ID | Description | Impact | Intent | Evidence | Route |
| -- | ----------- | ------ | ------ | -------- | ----- |
| D-1 | Story AC3, test plan TC-222-08 ("pending (S-223)" flag), and S-223 task 5.6 still describe a pending mechanism. The delivered check 7 is active, there is no pending path, and TC-222-08 is replaced by a "no pending override" test. | Minor | **Intended** (planner refinement) | `panel-auth-check.mjs` `checkFieldGuideUnauthorized`; `panel-auth-check.test.ts` "has no pending mechanism" and "cannot be excused…"; story line 379; test plan line 392 | `product-engineer`: write back to story AC3 and test plan TC-222-08 (retire it or restate it as "no pending override"). Task 5.6 is already annotated. |
| D-2 | Check numbering is inconsistent. The parser header and JSDoc say "7–8" / "CHECKS 7 and 8". The wrapper progress line, the wrapper header and the runbook all say "check 7" (7/7). | Minor | Unintended | `panel/scripts/panel-auth-check.mjs` lines 23 and 379, against `scripts/verify-panel-auth.sh` `(7/7)` and the runbook "Gate check 7" | `developer`: align the parser comments to "check 7" (comment-only fix). |
| D-3 | The matcher helper reproduces Next's compile and match stages faithfully: its regexp equals the build manifest byte for byte. It does not model Next's request-path normalisation before matching (dot segments, percent-decoding, the 308 redirect for repeated slashes). Fed through the helper alone, `//api/x/a.webp`, `/foo/../api/x/a.webp`, `/%61pi/x/a.webp` and `/_next/static/../../api/…` all report "skipped". The live server gates or redirects every one of them (see section 4). The MT table has no rows for these classes, nor for `_next/data` prefixes or `.rsc` suffixes. | Minor | Undetermined | Helper probe plus live `next start` probe (section 4) | `developer` or `qa-engineer`: add a note to the helper header, and add live-server rows for these classes to the Wave B E2E (E2E-B, S-223). No production change is needed. |

**Observations (not drift):**

- **Uppercase `/API/`.** `/API/…/a.webp` skips the proxy, because the `(?!api/)` lookahead is case-sensitive. The App Router is also case-sensitive, so the request returns 404 with no handler. This was tested live with `/API/webhooks/abc.png` → 404, while `/api/webhooks/abc.png` → 405. DF-19's "whatever the case" refers to the extension, and `/api/x/A.PNG` is gated. Residual risk: a future case-insensitive rewrite or catch-all page would reopen this path. Worth one MT row (`/API/x/a.png` → skipped, plus a comment explaining why that is safe).
- **Pre-existing cosmetic issue.** Network-error reasons read `curl: curl: (7) …`, because the wrapper adds a `curl:` prefix to curl's own `curl:` prefix. The same pattern exists in checks 2, 3, 5 and 6.
- **Context only.** The developer reports that `next build` repeatedly printed a "run next upgrade --agent=security" prompt. It was not acted on. This audit did not evaluate it.

---

## 4. Security focus: bypass probe results

Method:

- **Matcher alone.** Each path was run through `tests/helpers/next-matcher.ts`, Next 16.4.1's own pipeline, with a temporary probe test that was removed afterwards.
- **Live server.** The same paths were sent to `next start` on the HEAD build at `127.0.0.1:3999`, with no cookie, dummy Supabase env, and `curl --path-as-is`.
- **Placeholders.** `<U>` is the zero UUID and `<S>` is 40 zeros.

| Class | Path | Matcher alone | Live result | Exposure? |
| ----- | ---- | ------------- | ----------- | --------- |
| Baseline | `/api/repositories/<U>/field-guide/<S>/a.webp` | gated (old: skipped) | 401 | No |
| Baseline | `…/index.html` | gated | 401 | No |
| Query string | `…/a.webp?x=1` | gated | 401 | No |
| Trailing slash | `…/a.webp/` | gated | 308 → no slash → 401 | No |
| Uppercase extension | `…/A.WEBP`, `/api/x/A.PNG` | gated | 401 | No |
| Uppercase prefix | `/API/…/a.webp` | skipped | 404 (no route) | No |
| Double slash | `//api/…/a.webp`, `/api//…/a.webp` | skipped / gated | 308 to the normalised path | No |
| Encoded letter | `/%61pi/…/a.webp` | skipped | 302 `/login` (proxy ran) | No |
| Encoded slash | `/api%2Fruns%2F…` | skipped | 302 `/login` | No |
| Encoded dot | `/api/x/a%2Ewebp` | gated | 401 | No |
| Dot segments | `/foo/../api/…/a.webp`, `/./api/…`, `/_next/static/../../api/…` | skipped | 401 (normalised before matching) | No |
| Encoded traversal | `/_next/static/..%2F..%2Fapi/webhooks/abc.png` | — | 404 | No |
| `_next/data` prefix | `/_next/data/BUILD/api/x/a.webp` (`.json` too) | gated | 302 | No |
| RSC suffix | `/api/x/a.webp.rsc`, `.segments/…segment.rsc` | gated | 401 | No |
| Image optimiser | `/_next/image?url=/api/…/a.webp&w=64&q=75` | skipped (`_next/image`) | 401 | No |
| Bare `/api` | `/api`, `/api/` | gated | 401; 308 → 401 | No |

**Other previously skipped static paths are still served:**

- `/_next/static/chunks/*.js` → 200, without the proxy.
- `/_next/image` is still skipped.
- `/logo.svg` and `/favicon.ico` → 404 both before and after this change, because the panel has no `public/` directory and no app icon.
- `/Logo.PNG` → 302, gated, which fails safe (MT-27).
- `/login` → 200.

**Public webhook route (TC-222-02):**

- `/api/webhooks/**` is classified `internal`. The proxy returns `NextResponse.next()` without building a Supabase client and without calling `getClaims`. The component test proves the call count is 0.
- Before S-222, `/api/webhooks/<token>.png` skipped the proxy entirely. It now passes through the proxy to the same handler, so the outcome is unchanged (live GET → 405 from the handler).
- No auth regression: the handler's HMAC check is untouched.
- No new exposure: the proxy adds no cookie side effects for the `internal` class.

**Release gate, fail-closed check:**

| Input | Expected | Evidence |
| ----- | -------- | -------- |
| 401 | Pass | Unit test; live dry run |
| 200 | Fail ("served anonymously") | Unit and CLI tests |
| 302 | Fail | Unit test |
| 404 | Fail ("matcher is skipping /api paths") | Unit and CLI tests |
| 5xx | Fail | Unit test |
| Network or timeout (curl exits non-zero) | Fail | Unit test; live run against a dead port |
| Missing probe | Fail | Unit test |
| Malformed status (`"401x"`) | Fail | Unit test |
| Parser path unreadable | Probes stay `{"error":"probe not run"}` → fail | Wrapper code |

The wrapper does not follow redirects (no `-L`), so a 302 or 308 is judged as-is.

**Matcher helper faithfulness:**

- **Faithful.** It uses Next's own static extraction (SWC `extractExportedConstValue`), `getMiddlewareMatchers` (with the `_next/data` prefix and the `.json`/`.rsc`/segment-rsc suffix wrapping) and `getMiddlewareRouteMatcher`. Its compiled regexp equals the one in the HEAD build manifest.
- **Fails loudly when internals move.** It `require`s `next/dist/...` internals directly with no fallback. If a Next upgrade moves them, the test files throw at import.
- **Not version-pinned.** It has no explicit version assertion. `next` is pinned exactly (`16.4.1`) in `panel/package.json`, and an upgrade that keeps the module paths runs the new version's own logic, which stays faithful.
- **Gap.** It does not model the server's pre-match request normalisation (D-3).

---

## 5. Edge-case and randomized test outcomes

| Plan item | Outcome |
| --------- | ------- |
| TC-222-01 (MT-01…27) | Pass: 27 rows, 38 assertions |
| TC-222-02…04 | Pass (component test) |
| TC-222-05 | Pass |
| TC-222-06, -07 | Pass |
| TC-222-08 (pending flag) | Superseded by the planner refinement. Replaced by the "no pending mechanism / no override" tests (D-1). |
| TC-222-09 (INFRA-SIM) | Both probes returned 401 against local `next start` (reproduced by this audit). The full gate exits 1 locally only because checks 4 and 6 need Supabase and `WEBHOOK_PROBE_TOKEN`, as expected. `shellcheck` was not run locally because it is not installed (evidence gap, covered by CI). |
| RT-05 | Pass. Seed 516001, 5,000 runs, all 5 property branches seen. Replay: `TEST_SEED=516001 pnpm --filter panel exec vitest run tests/unit/proxy-matcher.property.test.ts`. |
| EC-03 (uppercase) | MT-20, MT-21 and MT-27 pass |
| Edge matrix from the story (uppercase, query strings, trailing slash, bare `/api`) | All covered by MT rows and confirmed live |

### Documentation structure

`checkDocsStructure` was run from `llipe/dev-tasks` `core/checks`, because this repository has no `core/checks` and its `lint` does not run the check.

- 34 failures, 0 staleness findings. All 34 are pre-existing: runbook filenames, frontmatter, and runbooks missing from `docs/runbooks/README.md`.
- These include `docs/runbooks/panel-deployment.md`: not indexed, filename not `runbook-<verb>-<object>.md`, no frontmatter. S-222 only appended a section, so it introduced none of these.
- Advisory and non-blocking. Routes to `technical-writer`.

### Vocabulary conformance

`checkExportedIdentifiers` was run over the added lines of the diff against `docs/domain/ubiquitous-language.md`. Result: 0 hits.

### Runbook coverage (FR-49a / FR-49b)

`scripts/verify-panel-auth.sh` changed materially, and `docs/runbooks/panel-deployment.md` was updated in the same PR. The update adds a "Gate check 7" section with a result table and adds the check to the PASS comments for Phase A and Phase B.

Accuracy:

- The probe paths match the parser.
- "A local `next start` dry run returned 401 for both" was reproduced by this audit.
- The 404 explanation is correct: proxy 401 comes before routing.
- `classifyRoute` exists at `panel/lib/auth/route-policy.ts`.
- The `pnpm --filter panel exec vitest run tests/unit/proxy-matcher.test.ts` command is valid (the package name is `panel`).

No runbook-coverage finding.

### Roadmap

This is a story audit, and S-222 does not complete Wave B (S-223 onward remain). No roadmap-mismatch finding. The wave issue and its sub-issues were not read, because this is not a wave-completing scope.

---

## 6. Recommendations

| Item | Next step |
| ---- | --------- |
| D-1 | `product-engineer`: write back to story AC3 and test plan TC-222-08 to record "active from S-222" (planner refinement of D-30). |
| D-2 | `developer`: change the parser comments "7–8" / "CHECKS 7 and 8" to "check 7". |
| D-3 | `developer`/`qa-engineer`: add a helper-header note that request normalisation is out of scope. In S-223's E2E-B, add live rows for `//api/…`, `/foo/../api/…`, `/%61pi/…` and `/API/…`. Optionally add MT row `/API/x/a.png` → skipped, with a comment explaining why that is safe. |
| Observation: `curl: curl:` | No action needed (cosmetic, pre-existing). |
| Docs structure (pre-existing) | `technical-writer`, outside S-222 scope. |

## Changelog

| Version | Date | Summary | Author |
| ------- | ---- | ------- | ------ |
| 1.0 | 2026-12-02 | Initial audit of S-222 at `e87c48c`. | verifier |
