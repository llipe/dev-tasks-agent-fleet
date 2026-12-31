# QA Rollup — Repository Knowledge Views, Wave C (S-226–S-229)

PRD-level QA rollup for Wave C of `docs/requirements/prd-repo-knowledge-views.md`: stories S-226 (#520), S-227 (#521),
S-228 (#522), S-229 (#523), on `integration/repo-knowledge-wave-c` at `23f44c3`. Author: `qa-engineer`, 2026-12-05.
This is a report-only pass. No test, config or `/TESTING.md` edit was made. Fidelity judgement stays with `verifier`.

## Changelog

| Version | Date       | Summary                          | Author      |
| ------- | ---------- | -------------------------------- | ----------- |
| 1.0     | 2026-12-05 | Initial Wave C PRD-level rollup  | qa-engineer |
| 1.1     | 2026-12-26 | Issue 574: status of G-01, G-02, G-03 after the E2E hardening pass (§4.1a), with two new findings (§4.1b). Sections 1–8 are otherwise unchanged and describe `23f44c3` | qa-engineer |

## 1. Summary

| Field | Value |
| ----- | ----- |
| `/TESTING.md` status | `present`. It is filled for every layer. 7 of the 11 defects in §5 are in `/TESTING.md` itself (H-01–H-05, H-10, H-11) |
| `coverage_gate` | **PASS**. The basis and its limits are in §2 |
| Harness and `/TESTING.md` defects | 11 (§5) |
| Script reachability | `panel` is fully reached by CI. The deploy gate runs no tests (§5, H-10) |
| Tests written or updated | None. This is a report-only task |
| Open test gaps | 19: **4 must-fix-before-release**, **11 follow-up**, **4 accept** (§4) |
| Product defects surfaced by tests | 2. These are not counted as test gaps (§4.4) |

The gate is PASS, but that does not mean there are no gaps. The gate measures line and branch coverage of the code. The gap
list measures missing evidence against the test plan. Two security-relevant E2E proofs are missing, and WebKit has never
run. Those findings are in §4, not in the gate.

## 2. Coverage gate

**`coverage_gate: PASS`**

### Evidence

- **Primary CI run: [47566693514](https://github.com/llipe/dev-tasks-agent-fleet/actions/runs/47566693514).**
  - It ran on the integration branch at HEAD `23f44c3`. Status `completed success`, all 9 jobs.
- **Corroborating run: [47564812442](https://github.com/llipe/dev-tasks-agent-fleet/actions/runs/47564812442).**
  - It ran at `a701d0a`, the S-229 head merged by `b636e1b`.
  - Its figures are identical, as expected: `a701d0a..23f44c3` touches two workstream Markdown files only.
  - The per-module table below and the E2E title list in §3 were read from its log.
- **`test:coverage` step** (`vitest run --coverage`, v8, unit + component + integration projects, Node v26.13.1):
  - 274 files passed and 2 were skipped. 5,798 tests passed and 16 were skipped.
  - `All files`: **85.81% statements, 91.9% branches, 94.04% functions, 85.81% lines**.
- **Comparison with the start of the wave.** Run [47419155045](https://github.com/llipe/dev-tasks-agent-fleet/actions/runs/47419155045)
  at `c00be97`, before S-226 merged, measured 84.69 / 91.36 / 93.52 / 84.69 over 5,063 tests. Wave C raised every
  aggregate figure. Nothing regressed.
- **Wave C source modules** (from the CI coverage table at `a701d0a`):

  | Module | Lines | Branches | Note |
  | ------ | ----- | -------- | ---- |
  | `panel/lib/graph/*` (10 files) | 100 | 98 | `filter.ts` branches 87.5 (L55, 89, 104, 119) |
  | `panel/components/graph/*` (5 files) | 100 | 94.34 | `GraphCanvas.tsx` branches 84.37 |
  | `FieldGuideTab.tsx`, `GraphTab.tsx`, `StalenessLabel.tsx` | 100 | 100 | |
  | `RepositoryTabs.tsx` | 100 | 75 | L42 |
  | `lib/knowledge/graph.ts`, `graph-client.ts`, `staleness-label.ts`, `csp.ts`, `artifact-state.ts` | 100 | 90.9–100 | `staleness-label.ts` (new) branches 92.3 (L31) |
  | `components/ArtifactState.tsx` | 100 | 100 | |
  | `lib/github/app-token.ts` | 94.19 | 96.94 | The uncovered lines (301–303, 397–412) are outside the Wave C hunks; `production()` binding, exercised only by E2E. The D-44 hunk (L47–85) is fully covered (local check below) |
  | *Context only, not changed in Wave C:* `app/api/repositories/[id]/graph/[sha]/route.ts`, `field-guide/[sha]/[...path]/route.ts`, `field-guide/open/route.ts` | 0 | 0 | These are thin Wave B Next bindings that no Vitest test imports. Wave C E2E exercises them (TC-229-29), but E2E is not instrumented. See G-19 |

- **Other CI evidence.**
  - Layer 2.5 ran for real inside the coverage step: the integration suites logged against local Supabase.
  - The bundle scans ran as their own steps and printed `bundle-secrets: passed=7 skipped=0 failed=0` and
    `bundle-graph-split: passed=7 skipped=0 failed=0`.
  - E2E: `120 passed`, `4 skipped`. The 4 skips are all `frame-assets.spec.ts`, 2 under chromium and 2 under webkit.
    TC-229-30 counted as passed through its `test.fail`.
- **Local sanity check** on Node **v24.21.0**, not the CI Node 26. `pnpm exec vitest run --project unit --project component`
  gave 221 files passed and 2 skipped, and 5,242 tests passed and 16 skipped. Exit code 0.
- **Local D-44 coverage check.** `vitest --project unit --coverage` on `tests/unit/github`: 282 tests passed. The uncovered
  lines of `app-token.ts` are 301–303 and 397–412, and none of them is in the Wave C hunks of
  `git diff origin/main...HEAD -- panel/lib/github/app-token.ts`.

### What PASS means here

- The `panel` package has **no coverage floor**: there is no `coverage.thresholds` in `panel/vitest.config.ts`, and no
  aggregate baseline is recorded in `/TESTING.md` (H-04).
- PASS therefore means all four of the following:
  1. Coverage was measured in CI by v8 on the integration HEAD (`23f44c3`).
  2. Every test passed.
  3. Each aggregate figure rose against the wave-start run.
  4. No changed Wave C product line is uncovered.
     - The changed files under `panel/lib/graph`, `panel/lib/knowledge`, `panel/components` and
       `app/(panel)/repositories/[id]/page.tsx` are all at 100% lines, as is `lib/github/client.ts`.
     - The only changed product file below 100% is `lib/github/app-token.ts`, and its uncovered lines are outside the
       Wave C hunks.
- PASS is not a comparison against an agreed floor. None exists.

## 3. PRD acceptance criteria × layer

The table maps all 13 PRD acceptance criteria. AC-10 and AC-11 are Wave A (`llipe/dev-tasks`) and Wave D. AC-12 can only
be shown by the deployed panel (S-232). They are listed so that the absence of evidence is visible.

- **E2E names** are the `RKV` scenario titles that passed in CI run 47564812442, all under chromium.
- **L1 and L2 names** come from the test file paths and their `RKV TC-…` titles.
- **Wave C added no Layer 2.5 test.** The read path is GitHub, not Supabase. The only database-backed surface in this
  table is the AC-1 runs query, which is a Wave B Layer 2.5 test and was not re-verified here.

| AC | Wave C scope | L1 (unit) | L2 (component) | L2.5 | E2E (chromium) | E2E evidence |
| -- | ------------ | --------- | -------------- | ---- | -------------- | ------------ |
| AC-1 three tabs, only this repository's runs | Yes (S-229) | — | Wave B `repository-page.test.tsx` (TC-225-07, -08, -24); Wave C adds none for AC-1 | Wave B only: `tests/integration/filtered-runs.test.ts` carries the TC-225-09 ID (found by grep; the assertions were not re-read) | `repository-page.spec.ts` "AC-1 three tabs and this repository's runs only" (TC-229-03); Wave B `repository-wave-b.spec.ts` | **Full** |
| AC-2 not present names the path; 5xx is retryable | Yes (S-226, S-227, S-229) | `field-guide-route.test.ts` TC-226-12 | `FieldGuideTab.test.tsx` TC-226-11, -13, -14; `repository-page.test.tsx` TC-226-11, -12, -13, -15; `ArtifactState.test.tsx` TC-227-21 | n/a (no DB surface) | `repository-field-guide.spec.ts` TC-229-04, TC-229-05 (Retry heals) | **Full**. Under D-45, a folder without `index.html` shows `FG_NOT_FOUND` in the frame, and PRD AC-2 has not been written back yet (S-226 DR-02) |
| AC-3 riel-shaped guide loads through the proxy; no console errors except `api.html` | Yes (S-226, S-229) | `no-same-origin.test.ts` (TC-226-02, -03, -20, SN-15); `csp.test.ts` TC-226-27 | `FieldGuideTab.test.tsx` TC-226-01, -21, -23 (expiry/Reload, injected clock); `repository-page.test.tsx` TC-226-26 | n/a | `repository-field-guide.spec.ts` "AC-3 riel-shaped guide renders … through capability URLs" (TC-229-06) and "Open full screen … still sandboxed" (TC-229-12) | **Partial**. The `api.html` clause has no fixture (G-11). Capability expiry and Reload have no E2E (TC-229-26, G-01) |
| AC-4 raw traversal → 4xx, reads nothing | Yes (S-229 re-proof; core is Wave B) | Wave B `PT-*`, RT-01 (route) | — | n/a | `repository-security.spec.ts` "SEC traversal URLs answer 4xx and never reach GitHub contents" (TC-229-07); Wave B E2E-B-01 | **Full**: 8 × 404 and zero contents calls, per the verifier's reading of the CI attachment |
| AC-5 guide script cannot reach `parent.document`, cookie, `/api` | Yes (S-226, S-229) | `no-same-origin.test.ts`; `csp.test.ts` (CSP string) | `FieldGuideTab.test.tsx` TC-226-01, -02, -22 | n/a | `repository-security.spec.ts` "SEC a guide script … cannot reach the panel" (TC-229-08, -09, -10) and "full-screen URLs opened directly are still sandboxed" (TC-229-12 a, c) | **Partial**. `sendBeacon` and request-level absence are not asserted (G-03). TC-229-11 (other escapes) and TC-229-25 (external script and style) are unwritten (G-06, G-07) |
| AC-6 staleness warns at 31 d / 101 commits, not at 29 / 99 | Yes (S-226) | `staleness-label.property.test.ts` RT-14 | `StalenessLabel.test.tsx` TC-226-06…09 | n/a | `repository-field-guide.spec.ts` "AC-6 the staleness label warns over 30 days or 100 commits" (TC-229-14) | **Full** at 31/101/29-99. The exact 30/100 boundaries are L1/L2 only, by design |
| AC-7 search, focus, INFERRED toggle, source link at SHA | Yes (S-228, S-229) | `search.test.ts`, `filter.test.ts`, `focus.test.ts`, `links.test.ts`, property RT-10/-11/-12 | `GraphToolbar.test.tsx`, `NodePanel.test.tsx`, `keyboard-flow.test.tsx` (TC-228-*) | n/a | `repository-graph.spec.ts` "AC-7 search, focus, INFERRED toggle and source link on a real canvas" (TC-229-15) and "a 2,000-node graph opens in the community view" (TC-229-16) | **Full** (chromium). The TC-229-21 visual review is not recorded (G-04) |
| AC-8 unsupported `schema_version` names both versions | Yes (S-227, S-229) | `graph-route.test.ts` (TC-224-09 via the route) | `GraphViewer.test.tsx` TC-227-21, -22; `ArtifactState.test.tsx` | n/a | `repository-graph.spec.ts` "AC-8 a schema_version 2 graph is unsupported" (TC-229-17) and "not present, too large and malformed graphs" (TC-229-18) | **Full** |
| AC-9 no token in any body, header, log line or HTML; a panel token cannot write | Yes for the panel-side clauses (S-229); the write refusal is Live — S-232 | `api-origin.test.ts` (180 cases, D-44); `app-token.test.ts`; `e2e-github-stub.test.ts`; `graph-route-qa.test.ts` (no token in `[graph]` lines) | `repository-page.test.tsx` TC-226-17 | n/a | `repository-security.spec.ts` "SEC no browser-visible response holds the token, key ARN, PEM or installation id" (TC-229-13) and "an over-scoped mint is discarded and no read follows" (TC-229-23) | **Partial**. The "log line" clause has no E2E: webServer output is not scanned and there is no `eyJ` sentinel (G-05). "Cannot create a branch or file" is live only (G-18) |
| AC-10 skill on three platforms, manifest, registry | **No** (Wave A, `llipe/dev-tasks`) | out of scope | — | — | — | **None** (out of scope) |
| AC-11 `graph.yml` opens at most one PR, never pushes to default | **No** (Wave A template, Wave D adoption) | out of scope | — | — | — | **None** (out of scope) |
| AC-12 both repositories render in the deployed panel | **No** (Live — S-232, Wave D). Pre-deploy proxies TC-229-06 and -04 only | — | — | — | proxies only: TC-229-06, TC-229-04 | **None** (live only, G-18) |
| AC-13 no sideways scroll at 1,024 px | Yes (S-226, S-228, S-229) | — | `keyboard-flow.test.tsx` "RKV TC-228-23 layout at the 1,024 px minimum (D-35, static CSS)" and DOM order | n/a | `repository-page.spec.ts` "AC-13 at 1,024 px: no sideways scroll, frame width, side column, popovers, focus" (TC-229-19) | **Full** (chromium only; no WebKit, G-02) |

Notes on the table:

- **ACs with no E2E evidence:** AC-10, AC-11 and AC-12, all out of Wave C scope.
- **ACs with partial E2E evidence:** AC-3, AC-5 and AC-9.
- **Every E2E row is chromium-only.**
- **Closed since the per-story audits:**
  - S-226 DR-04 and S-228 DR-05 (1,024 px runtime, popovers, Tab focus) are closed by TC-229-19.
  - S-227 DR-06 (bundle-split scan not in CI) is closed by the CI step at 7/7.
  - S-227 DR-01 (RT-09 timeout) is closed by `8ef82d6`.
  - TC-229-32 is closed by step-level CI steps that assert zero skips.

## 4. Open test gaps — deduplicated and risk-ranked

### Classification criterion

"Release" means tagging and deploying **`panel-v1.3.0`**, the first deploy that carries Wave C. It does not mean merging
the consolidated PR into `main`: drift and test gaps never block PR readiness.

- **must-fix-before-release:** close the gap before the tag, or have Llipe record an explicit acceptance. A gap qualifies
  when it is (a) security containment evidence that would not go red on a regression, (b) a row the matrix marks as
  required evidence, or (c) a required human sign-off.
- **follow-up issue:** a real gap that has a lower layer of cover, or that waits on a product decision. Owner: `qa-engineer`
  unless stated otherwise.
- **accept:** deferred by design, or negligible.

### 4.1 Must-fix-before-release (4)

| # | Gap | Risk | Evidence at HEAD | Expected state | Owner |
| - | --- | ---- | ---------------- | -------------- | ----- |
| G-01 | **Capability expiry and Reload have no E2E (TC-229-26), and `frame-assets.spec.ts` has never run against the S-229 stub.** The matrix marks TC-229-26 as required evidence since D-38. The expired-capability refusal on the frame route (an "expired credential" security-negative) is proven only at L1/L2 with an injected clock (TC-226-23, -26). | High: auth path, browser-only behaviour | `frame-assets.spec.ts:115` `test.skip(!ENABLED, …FIELD_GUIDE_E2E=1…)`. CI shows chromium and webkit skipped (tests 16, 17, 123, 124). `/TESTING.md` says the stub path "has **not been run**" | Either an expiry + Reload scenario in `repository-field-guide.spec.ts` against the stub (a capability minted past `exp`, a relative link gets 401 or the in-frame code, and Reload restores), or `frame-assets.spec.ts` ungated in CI. Otherwise `product-engineer` downgrades the matrix row with Llipe's acceptance | `qa-engineer` |
| G-02 | **WebKit has never run (OI-11).** The containment model (D-38) was chosen after a Chromium-only spike. Sandboxed opaque-origin frames, CSP `sandbox` on the full-screen URL and the 1,024 px layout are unproven in Safari. | High: security containment on a second engine | `playwright.config.ts:103-106`: the `webkit` project matches only `frame-assets.spec.ts`, which is skipped. CI runs `playwright install --with-deps chromium` only | Run `repository-security.spec.ts` and `repository-field-guide.spec.ts` under webkit at least once before the tag (locally or in a manual CI job), with the result recorded. Otherwise Llipe records acceptance in the `panel-v1.3.0` release note (already flagged 2026-12-04) | `qa-engineer`; acceptance by Llipe |
| G-03 | **The frame escape probe does not assert request-level absence.** CI recorded the probe's `sendBeacon` as `read:true` (queued). The in-frame recorder listens for **responses**, not requests, and the top-level cases (a) and (c) have no recorder. A beacon or fetch that reached the server without a recorded response would not turn the test red. | High: AC-5 security-negative that cannot fail | `repository-security.spec.ts` `expectContained`; S-229 fidelity DR-07, which cites `sec-frame-probe.json` and `sec-full-screen.json` (attachments read by the verifier, not by this pass) | Record `page.on("request")` and the stub/server side for every case, and assert that no request to `/api/**` left the frame. Assert that `sendBeacon` either returns false or produces a CSP `connect-src` violation with no request | `qa-engineer` |
| G-04 | **The TC-229-21 visual review is unrecorded.** The four graph screenshots are in the `playwright-report` artifact of run 47564812442. No reviewer outcome exists. The S-227 DR-03 decision on DF-33 (solid edges by colour and width) waits on it. | Medium: FR-21 human gate (Layer 4) | `planner-state-…-wave-c.md` last line: "human review pending (Llipe)" | Llipe reviews and the outcome is recorded in the matrix (AC-7 / FR-21 rows), including the DF-33 accept-or-reject | Llipe; `product-engineer` records it |

### 4.1a Status after issue 574 (2026-12-26)

Tests were written and run by `qa-engineer` on branch `test/574-wave-c-e2e-hardening`. Whether they prove what they
claim is for `verifier` to judge; the rows above are left as written. All runs were local (macOS, Node 24.24.0,
Playwright 1.64.1, the committed `global-setup.ts`, local Supabase stack, S-229 GitHub stub). CI had not run them when
this was written.

| # | Status | What now exists | Evidence |
| - | ------ | --------------- | -------- |
| G-01 | **Test written; green; shown to go red** | `repository-field-guide.spec.ts`: "RKV SEC an expired capability is refused on the frame route; a live one still serves (TC-229-26)" and "RKV AC-3 when the capability expires the tab offers Reload, and Reload restores the guide (TC-229-26)". Real time on server and browser; the short-lived capability is signed in the spec with the D-38 formula. `frame-assets.spec.ts` stays gated off and is no longer the only expiry path | Chromium 156.0.8078.4: both pass. With `exp > now` removed from `lib/knowledge/capability.ts` in a local, uncommitted build, both fail (`Expected: 401, Received: 200`); restored, both pass. WebKit 27.2: both pass |
| G-03 | **Test written; green; shown to go red** | `repository-security.spec.ts`, the frame case (TC-229-08, -09, -10) and both top-level cases (TC-229-12 a, c): a request recorder on every context, attached before the probe document is requested, and the server's own record of received requests (`tests/e2e/fixtures/access-log.preload.mjs`, loaded into `next start`). No probe request may reach the server, get a response, or start without failing; `sendBeacon` must return false or be followed by a `connect-src` violation | Chromium: pass; `sendBeacon` returns true and one `connect-src` violation follows. With `connect-src 'none'` changed to `connect-src *` in a local, uncommitted build, both scenarios fail on "probe requests the server received": five requests, including `POST /api/repositories?rkv-probe=beacon`, while the probe still reported `rejected TypeError` / `error` for fetch, XHR and EventSource. Restored: pass |
| G-02 | **Run once, locally; recorded** | `PW_WEBKIT_RKV=1` widens the `webkit` project to the two specs. Not added to CI | **The run surfaced finding WK-01 (§4.1b), which is open.** WebKit 27.2 (Playwright build v2370). Run 1 (`812733b`) 14 of 16: the two probe scenarios failed on a Chromium-shaped expectation (`EventSource` throws `SecurityError` in WebKit instead of firing `error`); the request-level assertions had already passed. The expectation now also accepts exactly `rejected SecurityError` for EventSource. Run 3 (`c055435`, 2026-12-26T03:15Z, server built and started by Playwright's `webServer`): 16 of 16. Runs 1 and 2 reused a hand-started server with the same environment. Acceptance of "one local run, not in CI" is Llipe's |
| G-04 | Unchanged (human review) | `repository-graph.spec.ts` re-run under Chromium, 7 of 7; the four screenshots were handed to the owner | — |

H-07 and H-11 (§5) change with these rows: the `webkit` project can now run the containment specs on request, and the
expiry path no longer depends on `frame-assets.spec.ts`. Neither is in CI.

### 4.1b Findings from that pass

| # | Finding | Evidence | Owner |
| - | ------- | -------- | ----- |
| WK-01 | **Under WebKit, requests from the sandboxed frame reach the panel with the session cookie.** D-38 rests on the Chromium spike result that an opaque-origin frame's subresource requests carry no `SameSite=Lax` session cookie. In the WebKit run the server-side record shows `cookie: true` for the frame's `style.css`, both `screens/*.webp` and the in-frame navigation to `sec/escape.html`; in Chromium the same requests show `cookie: false`. Every escape attempt of the probe still failed in WebKit (opaque origin, `document.cookie` throws, all `connect-src` attempts blocked, nothing reached the server). What it means for a guide that points an `<img>` or a navigation at a session-gated `GET` is not assessed here and no test asserts either behaviour | `sec-frame-probe-network.json` attachments of the two runs (server entries for the field-guide path) | `product-engineer` / `verifier` to assess against D-38; Playwright WebKit is not Safari, so a Safari check is part of that |
| H-12 | **A local `pnpm test:e2e` fails at login unless the Supabase variables are exported first.** The config comment says the spawned server inherits what `global-setup.ts` resolves; on Playwright 1.64.1 it does not (`AuthConfigError: NEXT_PUBLIC_SUPABASE_URL is not set`) | Reproduced 2026-12-26 UTC; `/TESTING.md` harness defect 10 | `qa-engineer` (test-only config) |
| H-13 | **The local Supabase stack used for this pass was 11 migrations behind `origin/main`** (28 applied, latest `20261024130000`; 39 in `supabase/migrations/`). The RKV specs do not touch the missing tables and passed; `pnpm test` failed in 26 integration files (`relation "tower_repositories" does not exist`). The stack is shared with other worktrees and was not reset | `pnpm test` output of this pass | Owner of the local stack; CI is the full-suite evidence |

### 4.2 Follow-up issue (11)

| # | Gap | Risk | Evidence at HEAD | Expected state |
| - | --- | ---- | ---------------- | -------------- |
| G-05 | **AC-9 "log line" clause: no E2E scan of server output.** TC-229-13 checks only browser-visible responses and has no `eyJ` (App JWT) sentinel. TC-229-23's "one `error` line, code only" half is also unasserted. L1 covers token-free logging (S-220, `graph-route-qa.test.ts`). | High (G3 headline), but with L1 cover | `repository-security.spec.ts:281` sentinels; webServer stdout is not captured | Capture webServer stdout/stderr to a file (`FIELD_GUIDE_SERVER_LOG` exists for `frame-assets`). Scan it at teardown for `STUB_TOKEN`, `eyJ`, PEM, ARN and installation id. Assert the TC-229-23 error line |
| G-06 | **TC-229-11 (other escapes) is unwritten:** `top.location`, form `POST`, external `<img>`, `window.open` + document read, `postMessage`, `serviceWorker.register`. The sandbox attribute is pinned at L1 (`no-same-origin.test.ts`), and the browser enforces it. | Medium | No RKV test. The only grep hit for `TC-229-11` is the unrelated Control Tower `tower-result-track.test.tsx:181` (H-09) | Add the probe actions to `sec/escape.html` and assert them in `repository-security.spec.ts` |
| G-07 | **TC-229-25 is unwritten:** `sec/cdn.html` with a foreign script and stylesheet, expecting `securitypolicyviolation` for `script-src`/`style-src` and no request. The CSP string is pinned at L1 (`csp.test.ts`). | Medium | No fixture or test | Add the fixture page and an assertion on the violation events and on the absence of requests |
| G-08 | **The rest of DR-07 is unasserted.** IndexedDB (`SecurityError` observed but not asserted), no WebSocket attempt, and TC-229-01 does not count `GetSecretValue`. | Medium | `repository-security.spec.ts` `expectContained`; `repository-field-guide.spec.ts:231` | Assert `indexedDB === "threw SecurityError"`, add a `new WebSocket(…)` probe, and assert one `GetSecretValue` per cold page view (or ≤ 2 until DR-02 is decided) |
| G-09 | **TC-229-02 depends on test order.** It is an ordinary test at the end of `repository-security.spec.ts`, so it reads the stub's 501 list after only the files that sort before it. `repository-wave-b.spec.ts` and 13 later files run after it, and a `--grep` run skips it entirely. Its "no egress to real GitHub or AWS" half is argued from configuration, not proved (S-229 DR-08). | Medium: false green on harness drift | `repository-security.spec.ts:328`; `workers: 1`, `fullyParallel: false` | Assert the empty unrecorded list in `global-teardown.ts` and fail the run when it is non-empty (H-08) |
| G-10 | **The TC-229-30 `test.fail` still wraps `seedFixtureRepo("big")` and `encodings()`.** A seed or network error would count as the expected failure. The sibling test at L255 seeds the same fixture and would go red, which lowers the masking risk. | Low to medium | `repository-graph.spec.ts:272-289` | Pin the current behaviour positively (`expect(graph.headers["content-encoding"]).toBeUndefined()`, with a link to DR-01) and flip it when DR-01 is fixed. Or have preconditions throw a distinguishable error |
| G-11 | **The `api.html` clause of TC-229-06 (PRD AC-3) is missing.** There is no fixture that fetches `../api/openapi.yaml`. The test asserts zero console errors, which is stricter, but the known-exception path is never exercised. | Low | `fixtures/repo-knowledge/guide/docs/field-guide/` has no `api.html` | Add `api.html` and assert that only the known fetch error appears |
| G-12 | **TC-229-24 (FR-9 cache end to end) is unwritten.** It is tied to product defect P-02 (two mints per view). | Low to medium: performance and rate-limit | No test. TC-229-01 relaxed to ≤ 2 mints | After the P-02 decision: open the guide twice within 60 s and assert one HEAD lookup and one contents read per file |
| G-13 | **The `[graph]` error-level line on the 502 `TOKEN_SCOPE_REJECTED` path is never asserted.** `graph.ts:246` routes it to `logger.error`, and the branch executes (it is not in the uncovered list). Every TokenScopeError case asserts only the status and body. | Low: observability | `graph-route.test.ts` TC-224-07 `it.each` (L397-408) and TC-227-31 (L857-893); no level assertion anywhere in `graph-route*.test.ts` | One assertion: a TokenScopeError from `tokenFor` gives exactly one `[graph]` line at `error` with `cause: "TOKEN_SCOPE_REJECTED"` and no secret |
| G-14 | **TC-228-28 does not use the real graphify fixtures.** `keyboard-flow.test.tsx` uses four hand-built nodes. `tests/fixtures/graph/valid-200.json` (graphify 0.9.120, `source_file: ""`, `source_location: null`) is not rendered by any S-228 test. | Low | `keyboard-flow.test.tsx` L60-87; S-228 DR-03 | One `NodePanel`/viewer case over the external and null-location nodes of `valid-200.json` |
| G-15 | **Collapsing a community while one of its nodes is focused keeps the focus.** The behaviour is not pinned by any requirement or test. | Low | `GraphViewer.tsx` `toggleCommunity`; S-228 DR-02 | After the `product-engineer` decision, one viewer test that pins the chosen behaviour |

### 4.3 Accept (4)

| # | Gap | Reason |
| - | --- | ------ |
| G-16 | TC-227-27: manual check that a 5,482-node graph is interactive in under 2 s | This repository has no real `docs/graph/graph.json` until Wave D (S-230). Node-side evidence: model 19 ms and community view 12.7 ms at 5,500 nodes. Carry it to S-230/S-232 |
| G-17 | RT-09 runs 120 iterations by default, not 500 (`RT09_ITERATIONS=500` runs all) | A run budget kept the coverage step under its timeout. The verifier ran 500 and they passed (S-227 DR-05). Test plan v1.3 note |
| G-18 | AC-9 "a token minted by the panel cannot create a branch or file", and AC-12 | Live — S-232 only (TC-232-09…13, TC-232-01…07). They cannot be proven before deploy, so they are out of Wave C by design |
| G-19 | The three Wave B route binding files (not changed in Wave C) show 0% in Vitest coverage | No Vitest test imports them. Each is fewer than 45 lines binding production dependencies to `create*Handler`, whose logic is at 100%. They are exercised by E2E TC-229-29 (anonymous 401, signed-in 200). E2E is not coverage-instrumented |

### 4.4 Product defects surfaced by tests (not counted above)

| # | Defect | Severity | Decision owner |
| - | ------ | -------- | -------------- |
| P-01 | The graph route is not gzip-encoded under `next start` (S-224 F-09 / AC5, spec §11, tech.md §8). It transfers 447,741 bytes for a 447,606-byte body. The TC-229-30 `test.fail` confirms it in CI (✘ 40, expected). | Major, performance | Llipe: fix (`developer`) or accept with write-back before `panel-v1.3.0` |
| P-02 | Two token mints for one page view. The page render and the field-guide route appear to hold separate `production()` provider singletons (`app-token.ts:397-403`, inferred). | Minor | `product-engineer` decision, then G-12 |

## 5. Harness and `/TESTING.md` defects

| # | File / location | Defect | Expected state |
| - | --------------- | ------ | -------------- |
| H-01 | `TESTING.md:360` (Runtime parity, `panel` row) | The row says the install "**hard-rejects** an ambient Node outside that range (`ERR_PNPM_UNSUPPORTED_ENGINE` reproduced live against Node 26)". Node 26 is **inside** `engines.node: ">=24 <27"` (`package.json:8`, `panel/package.json:7`). CI runs v26.13.1, and this pass ran locally on v24.21.0 without issue | "`>=24 <27`, enforced by `engine-strict=true` (`.npmrc`). `.nvmrc` pins 26 (root and `panel/`). CI runs Node 26." Drop the Node 26 reproduction claim. Cite an out-of-range example (for example 22 or 27) if one is kept |
| H-02 | `TESTING.md:740` (Harness defects #1) | It repeats the same false Node 26 claim. Its expected state (a repo-root `.nvmrc` pin) is already met: `.nvmrc` = `26` at the root and in `panel/`, and `engine-strict=true` | Mark it resolved, citing `.nvmrc` and `.npmrc` |
| H-03 | `TESTING.md:743-744` | The harness-defects list has two items numbered "4." (`security-analyst` and `panel` E2E) | Renumber 1–10 |
| H-04 | `TESTING.md:453` (Coverage, `panel`) and defect #5; `panel/vitest.config.ts:21-25` | No aggregate `panel` baseline is recorded and there is no `coverage.thresholds`, so the gate has no comparator | Record the baseline: 85.81 / 91.9 / 94.04 / 85.81 at `a701d0a` (run 47564812442), wave start 84.69 lines (run 47419155045). Add a `coverage.thresholds` floor (for example lines 85, branches 90) in `vitest.config.ts`. This is test-only config, which `qa-engineer` may edit; it was not done here because the task is report-only |
| H-05 | `TESTING.md:456-468` (Ground-truth run) | It cites Node 22.23.2, now outside `engines`, and 100 files / 1,205 tests from 2026-09-15 | Replace with the current CI ground truth: Node 26.13.1, 276 files, 5,814 tests, E2E 120 + 4 skipped |
| H-06 | `panel/tests/unit/e2e-github-stub.test.ts:51` | It runs in the `unit` project (Layer 1) but starts a real HTTP server (`startGithubStub(0)`) and makes `fetch` calls over loopback. `/TESTING.md` Layer boundaries: "Layer 1 must not open sockets" | Move it to `tests/component/` (Layer 2, fixtures and stubs), or record the loopback exception in Layer boundaries |
| H-07 | `panel/playwright.config.ts:103-106`, `.github/workflows/ci.yml` (`playwright install --with-deps chromium`) | The `webkit` project matches only `frame-assets.spec.ts`, which `FIELD_GUIDE_E2E` gates off in CI. The project runs 0 tests and CI never installs WebKit | Either a `webkit` project over the RKV security and field-guide specs (run at least before each `panel-v*` tag), or `/TESTING.md` stating "WebKit: never run", with owner and decision (G-02) |
| H-08 | `panel/tests/e2e/global-teardown.ts` | The suite-wide "no unrecorded stub route" check lives in a spec file (G-09), not in teardown | Teardown reads `stubUnrecorded()` and fails the run when it is non-empty |
| H-09 | `tests/component/tower-result-track.test.tsx:181`, `tests/unit/tower-actions.test.ts`, `tests/unit/tower-design-contract.test.ts` | **TC ID namespace collision.** The Control Tower S-229 (#497) uses `TC-229-NN` IDs, as RKV S-229 does. The `RKV` title prefix (D-47) separates them only when tools filter on it. A plain grep over-counts: TC-229-11 looks covered | Traceability tooling and the matrix filter on the `RKV` prefix, or the Wave C plan qualifies IDs (`RKV-TC-229-NN`). The planner already noted the fidelity-report filename collision |
| H-10 | `TESTING.md:443` (Gate reachability, deploy gate) | It says "Deploy gate: none … operator runbook", but `.github/workflows/deploy-panel.yml` deploys on a published `panel-v*` release. It runs no test aggregate and relies on CI-on-`main` plus branch protection and the `production` environment reviewer | Name `deploy-panel.yml` and state that it relies on `ci.yml` gating `main`, or add a test or `validate` step before `scripts/deploy-panel.sh` |
| H-11 | `TESTING.md` "Repository-knowledge E2E: GitHub stub" section (≈ L249-337) | `frame-assets.spec.ts` (TC-223-42) is documented as "not been run" against the stub, and it carries the only `mintAt()` expiry path | Covered by G-01: run it, retire it in favour of a stub-based scenario, or record the decision |

### Workstream defects (owner `product-engineer`, listed for completeness)

- Test plan v1.2 rows lag D-44 and the CI layout. TC-229-28 and SN-16 still describe a production rejection. TC-229-22 and
  task 4.0a name `GITHUB_API_ORIGIN`, but the delivered name is `GITHUB_API_LOOPBACK_ORIGIN`. TC-229-32 puts the bundle
  flag on the coverage step (S-229 DR-04).
- The traceability matrix §B and §E `Observed`/`Result` columns still read "Not yet run" for every Wave C row.

## 6. Script reachability

| Package / gate | Reached by | Status |
| -------------- | ---------- | ------ |
| `panel` Vitest unit + component + integration | `pnpm --filter panel run test:coverage` (`ci.yml:212`). Layer 2.5 is live against `supabase start` | Reached; ran in 47564812442 |
| `panel` bundle scans (`RUN_BUNDLE_SECRET_TEST`, `RUN_BUNDLE_GRAPH_SPLIT_TEST`) | Step-level env (`ci.yml:226`, `:242`), each with a zero-skip assertion | Reached; 7/7 and 7/7 |
| `panel` E2E | `pnpm --filter panel run test:e2e` (`ci.yml:263`) | Reached. `frame-assets.spec.ts` is skipped by design (G-01, H-07, H-11) |
| Python agents | `python-quality` matrix | Reached. Out of Wave C scope |
| `agents/*/agentcore/cdk` | Not in CI | Missed. Pre-existing `/TESTING.md` defect 9, not Wave C |
| Deploy gate | `deploy-panel.yml` | Runs no tests (H-10) |

## 7. Top 5 risks

1. **G-01.** Capability expiry and Reload, the expired-credential negative on the frame route, have no browser evidence,
   and `frame-assets` has never run against the stub.
2. **G-02.** WebKit has never run. The containment model is proven in Chromium only.
3. **G-03.** The frame escape probe cannot fail on a request-level leak: `sendBeacon` was queued and is unasserted, and the
   recorder watches responses, not requests.
4. **P-01.** The graph route is uncompressed (about 440 KB per 2,000-node graph). This is a product defect that the tests
   pinned, and a release decision for Llipe.
5. **G-05.** AC-9's "log line" clause has no end-to-end scan of server output and no `eyJ` sentinel.

## 8. Not analyzed, and why

- **Procedure steps 2, 2.5 and 3 were not executed.** No tests were authored or filled, because the caller made this pass
  report-only. Layer 2.5 is configured but Wave C has no database surface. E2E is configured, and the gaps are reported
  rather than written.
- **No local E2E or Layer 2.5 run.** Both need a dedicated Supabase stack, and the caller excluded `next build` and
  `next upgrade`. E2E and L2.5 evidence comes from CI only.
- **The `playwright-report` artifact was not downloaded.** The attachment-level claims (8 × 404, probe outcomes,
  `sendBeacon read:true`, transfer sizes) are cited from the S-229 fidelity report.
- **Per-module coverage rows and the E2E title list were read from run 47564812442 only.** For the integration-HEAD run
  47566693514, this pass checked the aggregate lines only: `All files` 85.81, 5,798 tests passed and 16 skipped, both
  bundle scans 7/7, and E2E 120 passed and 4 skipped, with the TC-229-30 ✘ expected. All of them match.
- **Local sanity on Node 24.21.0, not 26.** Node 26 parity rests on CI.
- **Per-test verification of Wave B L2.5 coverage for AC-1** was not re-done.
- **TC-226-19** (DESIGN.md review) and the Wave C `DESIGN.md` token diff were not re-reviewed.
- **Branch-level uncovered lines** in `filter.ts`, `GraphCanvas.tsx` and `RepositoryTabs.tsx` were read from the coverage
  table but not traced to behaviours.

## Resolution log

| Date       | Item | Resolution |
| ---------- | ---- | ---------- |
| 2026-12-31 | P-02, G-12 | Resolved by D-49 (issue #592, PR #595): the token and key caches are shared on `globalThis` across server bundles. TC-229-01 asserts exactly one mint again; TC-229-24 is written. |
| 2026-12-31 | G-15 | Resolved by D-50 (issue #593, PR #594): collapsing the focused node's community clears the focus and moves keyboard focus to the community button; four `RKV WC-03` component tests. |
