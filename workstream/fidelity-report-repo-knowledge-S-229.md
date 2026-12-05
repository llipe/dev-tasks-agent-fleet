# Fidelity Report — S-229 E2E for repository knowledge views with a GitHub stub (#523)

**Fidelity: High** · **Highest drift impact: Major** (DR-01, an S-224 defect that this story's E2E confirmed live; not introduced by S-229) · Drift items: 12 (1 Major, 11 Minor; 4 Intended, 6 Unintended, 2 Undetermined) · Blocking gaps: none

Scope: Story S-229 / issue #523, draft PR #572 (`story/S-229-e2e-github-stub` at `a701d0a` → `integration/repo-knowledge-wave-c`). Only the diff `origin/integration/repo-knowledge-wave-c...HEAD` is in scope (12 commits, 36 files, +3,053/−56). Audit mode, grey-box. Audited 2026-12-05 by `verifier` as the planner's merge gate.

Drift is advisory. It does **not** block PR readiness or issue completion. Each item goes to `product-engineer`'s `activity-drift-reconciliation`.

## Changelog

| Version | Date       | Summary                       | Author   |
| ------- | ---------- | ----------------------------- | -------- |
| 1.0     | 2026-12-05 | Initial S-229 audit (PR #572) | verifier |

## 1. What changed and why (plain language)

This story adds automated end-to-end checks for the two new repository views, the field guide and the dependency graph. The checks run in a real browser against the real panel server.

- **A stand-in for GitHub.** The tests start a small local server that plays the part of GitHub and of the AWS secret store. It serves a set of made-up repositories: a guide shaped like riel's, a small graph and a 2,000-item graph, a graph in an unsupported format, a repository with nothing in it, and three repositories whose guides are just under or just over the "stale" limits. The panel is pointed at this stand-in by one setting. That setting is accepted only when it names the machine itself, so it can never send credentials anywhere else.
- **What the checks prove.**
  - The page shows its three tabs and only that repository's runs.
  - A missing guide says "not present".
  - A GitHub outage shows a retry button, and the retry works.
  - The guide, its second page and its two screenshots load inside the protected frame.
  - The "stale" warning appears at 31 days or 101 commits, and not at 29 days and 99 commits.
  - The graph search, focus, link filter and "view source" link work.
  - The large graph opens grouped.
  - Bad graph files are explained.
  - At the narrowest supported screen width (1,024 pixels) nothing scrolls sideways.
- **Security checks.**
  - Malformed file paths are refused.
  - A hostile script inside the guide cannot read the panel page, the login cookie or browser storage, and cannot call the panel's data.
  - "Open full screen" stays just as locked down.
  - No answer the browser receives contains the test credential.
- **CI.** Two build checks that existed but never ran in CI now run on every change: "no secret in the browser code" and "the graph library loads only on the graph page". Both passed.

**What the checks found.** The graph file is sent uncompressed. A 2,000-item graph travels as about 440 KB, where compression was expected to shrink it several times. That is a defect in earlier work (S-224). It is recorded as a known failing check that will flag when the defect is fixed. The checks also show that the panel asks GitHub for an access credential twice for one page view where once was expected. Some planned checks were not written, chiefly link expiry and reload through the stand-in, extra escape attempts, outside script blocking, and server log scanning. A few documents need small catch-up edits.

## 2. Per-AC results

Sources:

- **Code** = the scoped diff. Product code is `panel/lib/github/app-token.ts`, which adds `githubApiOrigin()` and `loopbackApiOrigin()`; `client.ts` calls them. Test code is the stub `panel/tests/e2e/github-stub.ts`, the four `repository-*.spec.ts` files, the fixtures, `global-setup`/`teardown` and `playwright.config.ts`. CI is `.github/workflows/ci.yml`. Docs are `TESTING.md`, `docs/tech.md` 1.80, ADR-017, the runbook and spec 1.7.
- **WS** = task list §4.0 (all ticked) and decisions D-29, D-35, D-38, D-40, D-44 and D-47. Also the test plan v1.2 (TC-229-01…32), traceability matrix v1.2, the story S-229 (stories v1.6), PRD AC-1…AC-9 and AC-13, and the S-224 report (F-09).
- **Tests.**
  - CI run [47564812442](https://github.com/llipe/dev-tasks-agent-fleet/actions/runs/47564812442) is on the exact head `a701d0a7f5d0`, with every job `success`. This audit read the panel job log. It shows `bundle-secrets: passed=7 skipped=0 failed=0`, `bundle-graph-split: passed=7 skipped=0 failed=0`, the line `[e2e] GitHub stub listening on http://127.0.0.1:54391`, `120 passed` and `4 skipped`.
  - This audit downloaded the `playwright-report` artifact. The only non-`expected` outcomes are the 4 skips, all in `frame-assets.spec.ts`: 2 tests × chromium and webkit. No `RKV` scenario was skipped.
  - Its attachments were read: `sec-traversal.json`, `sec-frame-probe.json`, `sec-full-screen.json`, `tc-229-01-stub-log.json` and `tc-229-30-encoding.json`, plus the four graph screenshots.
  - Locally, `vitest --project unit` was run on `api-origin.test.ts`, `e2e-github-stub.test.ts` and `graph-fixtures.test.ts`: 207 passed (180 + 24 + 3).
  - Local E2E was not run: it needs a dedicated Supabase stack, and the developer declared the same limitation.

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| AC1 | Playwright starts a local HTTP stub for `api.github.com` (token mint, commits, compare, raw contents). The panel points at it via configuration. Secrets Manager is faked at the existing E2E boundary (D-29) | `github-stub.ts`: one `node:http` server on fixed port 54391, started in `global-setup.ts` and closed in teardown. It has recorded routes for the mint, HEAD (`Accept: …sha`), guide commit, commit date, compare and raw contents, and answers 501 to anything else. It handles `secretsmanager.GetSecretValue`, and an unknown ARN gets `ResourceNotFoundException`. `playwright.config.ts` `webServer.env` sets `GITHUB_API_LOOPBACK_ORIGIN` and `AWS_ENDPOINT_URL_SECRETS_MANAGER` to `http://127.0.0.1:54391`. D-44 is in `app-token.ts`: an anchored raw-string regex, port 1–65535 with no leading zero, read on every call, no `NODE_ENV` check, used by the mint and by `client.ts`. `fly.toml`, `Dockerfile*` and `infra/` do not set the variable | Tasks 4.0a, 4.1; D-29, D-44; tech.md 1.80; ADR-017; spec 1.7 §8.1 and §9 | `api-origin.test.ts` (180 cases, incl. TC-229-28 re-pinned to D-44); `e2e-github-stub.test.ts` (24) drives the real reader and token provider against the stub. In E2E, TC-229-01's stub log shows the exact mint body and every read with `installation-token` auth and API version `2022-11-28`. TC-229-02: no 501 served | **Pass** (the second mint is DR-02; TC-229-02 is a weaker form, DR-08) |
| AC2 | Fixture repository: a riel-shaped guide (`index.html`, `internals.html`, two WebP screens), a 2,000-node and a 200-node `graph.json`, and a report | `fixtures/repo-knowledge/guide/docs/field-guide/{index,internals}.html`, `screens/{overview,graph}.webp`, `style.css`, `sec/escape.html`; `guide/docs/graph/graph.json` (200 nodes) and `GRAPH_REPORT.md`; `big/…/graph.json` (2,000 nodes, 24 communities, seed 529002); `v2/…/graph.json`. JSON and MD files are in `.prettierignore` | Task 4.2; fixture README | `graph-fixtures.test.ts`: the 2,000-node graph equals the generator's output for its seed, and the 200-node graph and report are byte-equal to the committed graphify samples. In E2E, the WebPs decode (`naturalWidth` 48 and 40) | **Pass** (no `api.html`, DR-05) |
| AC3 | Scenarios cover PRD AC-1 to AC-8 and AC-13 | `repository-page.spec.ts`, `repository-field-guide.spec.ts`, `repository-graph.spec.ts`. Every title starts with `RKV` (D-47). Each scenario seeds a fresh `fixture/{name}-{hex}` repository, so server caches start cold | Tasks 4.3, 4.6, 4.7, 4.13, 4.16; PR body has the AC table | AC-1 TC-229-03. AC-2 TC-229-04 and -05 (`UPSTREAM_SERVER`, Retry heals). AC-3 TC-229-06 and the full-screen test. AC-4 TC-229-07 and -29. AC-5 TC-229-08…10 and -12. AC-6 TC-229-14 (31 d, 101 c, and 29 d/99 c not warned). AC-7 TC-229-15 and -16. AC-8 TC-229-17 and -18. AC-13 TC-229-19 (also opens the filter popover and the no-results note, and Tabs with focus rings, closing S-228 DR-05). D-40 TC-229-31 and -20. All pass in CI | **Pass** (the AC-3 `api.html` clause is not exercised, DR-05) |
| AC4 | Security negatives: traversal → 4xx; guide script attempting `parent.document`, `document.cookie`, `fetch('/api/…')` fails; the full-screen URL opened directly is sandboxed (`window.origin === "null"`); no response body or header contains the stub's token (AC-4, AC-5, AC-9) | `repository-security.spec.ts`. The probe page `sec/escape.html` writes each outcome into its own DOM. Raw `http.request` is used for traversal, with no client normalisation | Tasks 4.4, 4.5, 4.14 | Traversal: the CI attachment shows 404 for all of PT-05, -07, -09, -10, -11, -13, -16 and -23, and the stub log shows zero contents calls. Because each answer is 404 and not 401, the session was accepted, so the check is not vacuous. Frame probe: `origin "null"`; parent, top and href → `SecurityError`; cookie, storage and IndexedDB → `SecurityError`; fetch → `TypeError`; XHR and EventSource → error; `connect-src` violation. Full screen (a) session URL and (c) capability URL in a cookie-less context: `origin "null"`, same containment, and CSP `sandbox allow-scripts allow-popups`. (b) Opener: 303 `no-store`, popup `origin "null"`, `opener null`. No token: more than 10 responses scanned for the token, ARN, `-----BEGIN` and installation id, none found. Over-scoped mint (TC-229-23): both tabs show the error, no GET follows | **Pass** (sendBeacon and IndexedDB are observed but not asserted, there is no WebSocket probe and no `eyJ` sentinel: DR-07) |
| AC5 | `/TESTING.md` documents the GitHub stub and its fixture layout | `TESTING.md` +136 lines: port 54391, `GITHUB_API_LOOPBACK_ORIGIN` (D-44), `AWS_ENDPOINT_URL_SECRETS_MANAGER`, the `/__stub/` control endpoints, faults (`commits`, `contents`, `overScopedMint`), sentinels (`STUB_TOKEN` …), the fixture layout, both bundle flags, and the Node 26 pin fix | Task 4.10; TC-229-22 | Read by this audit | **Pass** |
| DoD | E2E passing locally and in CI; TESTING.md updated | — | Task 4.17 | CI green on the exact head (above). Local E2E **NOT RUN** (declared) | **Pass** (CI) |

AC coverage: 5/5 story ACs have code, workstream and test evidence, and all pass. No AC failed.

### TC-229 coverage (test plan v1.2)

| TC | Status | Note |
| -- | ------ | ---- |
| 01 | Partial | Bound loosened to ≤ 2 mints (DR-02). The plan's "one `GetSecretValue`" is not asserted (DR-07) |
| 02 | Partial | Only "no 501 served", checked mid-suite. The "no egress to real GitHub/AWS" half is not proved (DR-08) |
| 03, 04, 05 | Covered | Bodies read: 03 asserts 3 tabs, exactly A's two runs and not B's, and the telemetry card |
| 06 | Partial | No `api.html` fixture (DR-05). Console errors asserted empty, which is stricter |
| 07 | Covered | 8 × 404, zero contents calls (verified in the attachment) |
| 08 | Covered | |
| 09 | Partial | IndexedDB is observed (`SecurityError`) but not asserted (DR-07) |
| 10 | Partial | The probe's own `sendBeacon` result is not asserted (observed `read:true`, meaning it was queued), and the server-side check records responses rather than requests. No WebSocket probe (DR-07) |
| 11 | Not covered | DR-05 |
| 12 | Covered | (a), (b) and (c) |
| 13 | Partial | Response bodies and headers only. No server-log scan and no `eyJ` sentinel (DR-05, DR-07) |
| 14–20 | Covered | |
| 21 | Partial | Four screenshots in the artifact (this audit viewed one of the four: node colours vary by type). Human review is not recorded (DR-12) |
| 22 | Covered | |
| 23 | Partial | The server-log "one error line, code only" half is not asserted (DR-05) |
| 24, 25 | Not covered | DR-05 (24 is also tied to DR-02) |
| 26 | Not covered | Marked required evidence by the matrix since D-38 (DR-06) |
| 27 | Covered | CI on the exact head. Local not run |
| 28 | Covered at L1, against D-44 | The plan row still describes production rejection (DR-04) |
| 29 | Covered | |
| 30 | Expected failure | Confirms S-224 F-09 (DR-01). Masking narrowed but not removed (DR-03) |
| 31 | Covered | |
| 32 | Covered | As separate step-level CI steps, not the coverage step (DR-04) |

## 3. Drift catalog

Every item is advisory and **non-blocking** to PR readiness and issue completion. Each routes to `product-engineer`'s `activity-drift-reconciliation`, which names the owner of the fix.

| ID | Description | Impact | Intent | Evidence | Route |
| -- | ----------- | ------ | ------ | -------- | ----- |
| DR-01 | **The graph route is not gzip-encoded under `next start` (S-224 F-09 confirmed live).** Through the same client and session, the page HTML has `content-encoding: gzip` and `Vary: …Accept-Encoding`. The graph route's 200 has neither: 447,741 bytes transferred for a 447,606-byte body (`fixture/big`). S-224 AC5 ("compression enabled"), spec §11 and `docs/tech.md` §8 ("Compression is Next's built-in gzip") do not hold for this route. The cause is not established. This is a performance defect that predates S-229; S-229 is only the evidence | Major | Unintended | `tc-229-30-encoding.json` (run 47564812442); `repository-graph.spec.ts` TC-229-30; S-224 report F-09 | `developer` (planner to schedule): find the cause and compress the route, or `product-engineer`: accept and write back S-224 AC5, spec §11 and tech.md §8. The `test.fail` turns red when the route is fixed |
| DR-02 | **Two token mints for one page view.** The stub log shows the page render minting, then HEAD and the guide-commit reads, then a second mint with the identical body right before the field-guide route's first contents read. The page render and the route handler appear to hold separate token caches, probably because they are separate server bundles; this is inferred, not established. `docs/tech.md` §8 says tokens are "cached per repository … with one mint in flight per repository", and spec §11 says "tokens cached (D-25)" with about one call per repository per minute. TC-229-01 was loosened to ≤ 2 mints. TC-229-24, which would measure the HEAD and LRU cache end to end, was not written and may show the same split | Minor | Undetermined | `tc-229-01-stub-log.json`; `repository-field-guide.spec.ts` TC-229-01 comment; PR body Finding 2 | `product-engineer`: accept the per-entry cache and reword tech.md §8 and spec §11, or ask `developer` to share the cache process-wide. Then implement TC-229-24 |
| DR-03 | **`test.fail` still wraps the seed and fetch.** The status and header assertions moved to a separate passing test (`7fd2c5e`). However, the expected-failure test still runs `seedFixtureRepo("big")` and `encodings()` inside the `test.fail` body. A seed, DB or network error there would count as the expected failure and hide a regression. The masking is narrowed, not removed | Minor | Unintended | `repository-graph.spec.ts` L272–289 | `qa-engineer`: pin the current behaviour positively, e.g. `expect(graph.status).toBe(200)` and then `expect(graph.headers["content-encoding"]).toBeUndefined()` with a link to DR-01, flipping it when DR-01 is fixed. Or keep `test.fail` and make a precondition failure throw a distinguishable error that the CI log is checked for |
| DR-04 | **Workstream rows that lag D-44 and the CI layout.** Test plan TC-229-28 and SN-16 still say the override is ignored or rejected in production. D-44 says there is no `NODE_ENV` check, and the L1 test pins the D-44 behaviour (`NODE_ENV=production`, `FLY_APP_NAME` set). Task 4.0a and TC-229-22 say "`GITHUB_API_ORIGIN` override" and "API-base variable"; the delivered name is `GITHUB_API_LOOPBACK_ORIGIN`. TC-229-32 and task 4.8 put `RUN_BUNDLE_SECRET_TEST` on the coverage step or job; the delivered setup is separate step-level steps, so the two builds do not race on `.next`, and each step asserts zero skips. That is stronger than the plan | Minor | Intended | `api-origin.test.ts` L163; spec 1.7 changelog ("left for the rollup"); `ci.yml` L214–254 | `product-engineer`: test plan v1.3 TC-229-28, SN-16, TC-229-22 and TC-229-32 at the Wave C rollup |
| DR-05 | **Declared uncovered plan rows.** These were not written: TC-229-11 (top navigation, form POST, external image, popup, `postMessage`), TC-229-24 (FR-9 cache end to end), TC-229-25 (`sec/cdn.html`, CSP `script-src`/`style-src`), the `api.html` part of TC-229-06 (PRD AC-3 names the known `api.html` fetch), the server-log half of TC-229-13 (PRD AC-9 says "log line"; webServer output is not captured), and the server-log half of TC-229-23. The story's own AC4 does not list these, and the CSP directives and token-free logging are covered at L1/L2 (S-220, S-222). The gap is end-to-end proof only | Minor | Intended | PR body Finding 5; spec files | `product-engineer`: task-list expansion for the Wave C rollup or a follow-up issue, with `qa-engineer` as owner, or accept as L1-only |
| DR-06 | **TC-229-26 (capability expiry and Reload through the tab) has no E2E evidence.** The matrix marks TC-229-26 as required evidence since D-38 resolved D-33, and lists it under S-226-AC7 and AC-3. `frame-assets.spec.ts`, which carries the `mintAt()` expiry path and TC-223-42, stays gated: 4 skipped in CI. Under the suite's own `webServer` it has not been run against the new stub (`TESTING.md` says so). Expiry and Reload are proven only at L1/L2 (TC-226-23 and -26 with an injected clock) | Minor | Intended (declared in the PR body; the matrix still requires it) | CI report (4 skips, all `frame-assets`); matrix L24, L241, L341; `TESTING.md` "has not been run" | `qa-engineer`/`developer`: run `frame-assets.spec.ts` ungated against the stub, or add an expiry and Reload scenario to `repository-field-guide.spec.ts`. Otherwise `product-engineer` downgrades the matrix row |
| DR-07 | **Some security probes are recorded but not asserted.** `expectContained` does not check the probe's own `sendBeacon` result, which CI recorded as `read:true` (the browser queued the beacon). The in-frame test does assert that no `/api/repositories` response was seen, but its recorder listens for responses, not requests, so a request that was sent but got no recorded response would not show. The top-level cases (a) and (c) have no recorder at all. It does not check `indexedDB` (observed `SecurityError`). There is no `WebSocket` attempt (TC-229-10). TC-229-13's sentinels omit the App JWT prefix `eyJ`. TC-229-01 does not assert "one `GetSecretValue`". All observed outcomes are safe; the gap is that a regression would not turn the test red | Minor | Unintended | `sec-frame-probe.json`, `sec-full-screen.json`; `repository-security.spec.ts` `expectContained`, TC-229-13 sentinels | `qa-engineer`: assert `sendBeacon` is refused or no request reaches the server, assert `indexedDB === "threw SecurityError"`, add a WebSocket attempt and the `eyJ` sentinel, and count `GetSecretValue` in TC-229-01 |
| DR-08 | **Order-dependent harness check.** TC-229-02 is an ordinary test at the end of `repository-security.spec.ts`. It reads the stub's cumulative 501 list at that moment, so it covers only spec files that sort before it (single worker, file order). `repository-wave-b.spec.ts` and the 13 later spec files run after it, and a `--grep` run checks less. The plan says "at teardown". The "no request reached real `api.github.com` or AWS" half is argued from the configuration, not proved | Minor | Unintended | `repository-security.spec.ts` L328; `playwright.config.ts` (`workers: 1`, `fullyParallel: false`); TC-229-02 | `qa-engineer`: assert the empty 501 list in `global-teardown.ts` (fail the run) or in a final dependent project |
| DR-09 | **The runbook's `last_verified: never` is stale.** `runbook-triage-ci-quality-gates.md` front matter and its `docs/runbooks/README.md` row still say `never`. Run 47564812442 exercised the procedure and printed exactly the Verification section's expected lines (`bundle-secrets: passed=7 …`, `bundle-graph-split: passed=7 …`) | Minor | Unintended | Runbook L5; README row; CI log | `technical-writer`: set `last_verified` to 2026-12-05 (run 47564812442) in both places |
| DR-10 | **Spec §18 has D-44 but not D-45 to D-48.** All four were accepted on 2026-12-04 or -05. D-45, D-46 and D-48 defer their write-back to the Wave C rollup. D-47 (`RKV` title prefix) has no write-back target named | Minor | Intended | Spec §18 L555–559; decisions L51–54 | `product-engineer`: spec v1.8 §18 rows D-45 to D-48 at the Wave C rollup, together with the D-45, D-46 and D-48 body write-backs |
| DR-11 | **Roadmap Wave C row lags merged work (roadmap mismatch).** `docs/roadmap.md` L11 has `In progress`, Issues/PRs only `#520–#523`, and "Entire wave in progress". S-226 (#564), S-227 (#570) and S-228 (#571) are merged into the integration branch. S-229 (#572) is the wave's last story, so once it merges the row's "What's missing" is wrong. `In progress` itself is correct until the consolidated PR to `main` | Minor | Unintended | `docs/roadmap.md` L11; `planner-state-repo-knowledge-views-wave-c.md` L16–19 | `planner`: update the row in the consolidated Wave C PR (PRs #564, #570, #571, #572; missing = merge to `main`, DR-01, the open rollup write-backs) |
| DR-12 | **PR #572 body and test-first evidence.** The body cites "final head `593df84`" and run 47561576007. The head is `a701d0a`, run 47564812442 (also green). The 4.0a claim "failing L1 tests came first" cannot be confirmed from history, because `51589bb` adds `api-origin.test.ts` and the implementation in one commit. The TC-229-21 manual screenshot review has no recorded reviewer outcome | Minor | Undetermined | `gh pr view 572`; `git show --stat 51589bb` | `developer`/`planner`: refresh the PR body (head, run, the QA commit `a26bcac`, the docs commit `a701d0a`) and record the TC-229-21 review |

### Observations (verified, not counted)

- **D-44 safety.** The regex accepts only `http://127.0.0.1` or `http://localhost` with an optional port. There is no `new URL()` normalisation, and no userinfo, path, IPv6, upper case or whitespace can pass. 180 L1 cases cover it. `redirect: "manual"` is unchanged. `git grep -l GITHUB_API_LOOPBACK_ORIGIN` finds only code, tests, docs and workstream files; no deploy file (`fly.toml`, `Dockerfile*`, `infra/`) sets the variable. The override cannot redirect credentials off the machine.
- **Wave B compatibility.** Under the new `AWS_ENDPOINT_URL_SECRETS_MANAGER`, the seeded `llipe/*` installations get `ResourceNotFoundException` from the stub, so E2E-B-06 still sees `INSTALLATION_KEY_UNAVAILABLE`. The `repository-wave-b.spec.ts` comment was updated, and the Wave B specs pass in CI.
- **Bundle-secret counts.** Inside `test:coverage` the file reports 8 skipped (7 real tests plus one `SKIPPED: <reason>` marker). The gated step runs the 7 real tests (`passed=7`). The step's zero-skip assertion is what makes the scan non-vacuous.
- **Next.js upgrade reminder** (PR body Finding 4). This is local only and CI is unaffected. Per the caller, this audit did not run `next build` or `next upgrade`.

## 4. Edge-case and randomized test outcomes

- **Boundaries.** Staleness is checked at 31 d/1 c (warn), 1 d/101 c (warn) and 29 d/99 c (no warn) in a real browser. The exact 30/100 boundaries stay at L1/L2 with a controlled clock (TC-221-20, TC-226-07), as the plan intends.
- **Fixture determinism.** The 2,000-node graph is regenerated from seed 529002 (`genSized`) and compared byte for byte. Rebuild with `UPDATE_GRAPH_FIXTURES=1`. No new randomized tactic is in scope for S-229.
- **Failures.** None non-reproducing. TC-229-30 fails deterministically, as declared (DR-01).

### Documentation structure

`core/checks` does not exist in this repository (`git ls-files | grep ^core/checks` → 0), so `checkDocsStructure` was **not run**. As a manual check, the changed runbook keeps its front matter (`name`, `trigger`, `owner`, `last_verified`, `related`), its index row was updated, and ADR-017 exists and is linked from tech.md 1.80. Staleness: DR-09.

### Vocabulary conformance

`checkExportedIdentifiers` is **not available** (no `core/checks`). Manual fallback: the 33 new exported identifiers in the diff (for example `githubApiOrigin`, `loopbackApiOrigin`, `GITHUB_API_ORIGIN_ENV`, `startGithubStub`, `seedFixtureRepo` and `STUB_TOKEN`) were compared with the forbidden synonyms in `docs/domain/ubiquitous-language.md`: "doc snapshot", "synced doc", "wiki", "handbook", "portal docs", "knowledge graph" and "code map". **0 hits.** This is advisory and never blocking (D-63).

### FR-49a / FR-49b runbook coverage

- **FR-49a: satisfied.** The `.github/workflows/ci.yml` change (two bundle-scan steps and the report upload) arrives in the same PR with an update to the existing `docs/runbooks/runbook-triage-ci-quality-gates.md`: an intro paragraph, three triage branches, the Verification counts and a rollback paragraph. The index row and `related` are updated too.
- **FR-49b: not a finding.** The task list has at least 3 configuration and tooling steps (4.0a override, 4.1 stub wiring, 4.8 CI, 4.10 TESTING), but an existing runbook was updated.

### Roadmap consistency

There is a mismatch on the Wave C row (DR-11, advisory). The other `prd-repo-knowledge-views` rows are outside this story's scope.

## 5. Recommendations

| Item | Next step |
| ---- | --------- |
| DR-01 | `developer` fix (planner schedules before or at the Wave C rollup), or a `product-engineer` decision to accept and write back |
| DR-02 | `product-engineer` decision, then `developer` (shared cache) or a spec §8.1 rewording; implement TC-229-24 |
| DR-03, DR-07, DR-08 | `qa-engineer` test hardening (one small follow-up) |
| DR-04, DR-10 | `product-engineer` write-back at the Wave C rollup (test plan v1.3, spec v1.8 §18) |
| DR-05, DR-06 | `product-engineer` task-list expansion or a follow-up issue (`qa-engineer` owner), or an explicit L1-only acceptance |
| DR-09 | `technical-writer` front-matter fix |
| DR-11 | `planner` roadmap row in the consolidated PR |
| DR-12 | `developer`/`planner` PR body refresh |

No change was applied by this audit. Only this report file was written. It is uncommitted, for the planner to commit and post.
