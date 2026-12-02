# Fidelity Report: Repository Knowledge Views, Waves A and B (PRD-level rollup)

**Fidelity: High** (delivered scope) | **Highest drift impact: Major** (environmental: verification never run, not a code defect) | **Critical: none** | **Security defects found: none** | **Evidence status: incomplete for release** (WebKit, Layer 2.5, E2E in CI, live `graph.yml` check 2.18, S-219 not applied)

Scope: `prd-repo-knowledge-views` Waves A and B. Wave A in `llipe/dev-tasks` on `claude/happy-mccarthy-xqdrco` (`b6e875d..4457aa8`; S-216 #364, S-217 #365, S-218 #366). Wave B in `llipe/dev-tasks-agent-fleet` on `claude/happy-mccarthy-xqdrco` (`539690b..d5498f4`; S-220 #514 to S-225 #519). S-219 (#513, AWS IAM) is excluded by the caller and treated as a deploy prerequisite, not a code gap. No PR is open in either repository; every story issue reads `open`.

All drift below is **advisory and non-blocking** to PR readiness and issue completion. It routes to `product-engineer`'s `activity-drift-reconciliation`. The "Gate" column says *when* an item should be closed (before Wave C, before release, or later); it does not hold any PR.

## Changelog

| Version | Date       | Change                                                    | Author   |
| ------- | ---------- | --------------------------------------------------------- | -------- |
| 1.0     | 2026-12-02 | Audit Mode PRD-level rollup for Waves A and B (S-219 excluded) | verifier |

## 1. What changed and why (plain language)

Two pieces of the "repository knowledge" feature are built and checked, but not yet released.

- **In the dev-tasks toolkit (Wave A):** there is now a written rule book for a repository's illustrated guide (the "field guide"), a starter kit for writing one, and a ready-made automation that rebuilds a map of how a repository's code fits together (the "dependency graph") and proposes it as a pull request for a person to review. The documentation agent is now named as the owner of both.
- **In the panel (Wave B):** the panel can now fetch these two files from GitHub on its own, with a read-only credential that never leaves the server. It has a page per repository with three tabs, and the third tab lists that repository's agent runs. The two other tabs show only a "coming soon" state, because the actual guide viewer and graph viewer are the next wave (Wave C). The plumbing behind them exists and is tested: a locked-down address that serves guide files so the guide's own scripts cannot reach the panel, and an address that serves the graph after checking its format.

The pieces fit together. A graph produced today by the toolkit's automation on this very repository is accepted by the panel's format check, and the toolkit's rule book allows exactly the file types the panel serves.

What is **not** done yet: the AWS permission that lets the panel read its GitHub key (S-219) has not been applied, so in a deployment today both artifact tabs would show an error. Several checks have never run anywhere: the browser test in Safari's engine, the database-backed test suite, and the browser tests in CI (CI only starts on `main` or `integration/**` branches, and these branches are neither). The live trial of the graph automation on a real GitHub repository (check 2.18) is the user's.

## 2. PRD requirement coverage (Waves A and B)

Legend: **Delivered** (code and tests present, evidence read), **Partial** (Wave B part delivered, the rest assigned to a later wave by the stories), **Deferred** (assigned to Wave C or D by D-17/stories), **Blocked-env** (code delivered, a required live check not possible here).

| FR | Requirement (short) | Status | Evidence |
| -- | ------------------- | ------ | -------- |
| FR-1 | `/repositories/[id]` per non-archived repo, linked from list | Delivered | `app/(panel)/repositories/[id]/page.tsx` (`notFound()` on bad id / archived); `RepositoryTable.tsx:89` link; `Sidebar.tsx:53` prefix rule; S-225 report |
| FR-2 | Three tabs, URL-addressable | Delivered | `Tabs.tsx`, `RepositoryTabs.tsx`, `lib/domain/repository-tab.ts` (`?tab=`) |
| FR-3 | Agent activity from `runs` filtered by repo, reuse row component | Delivered (25-run cap, S-225 DR-04) | `getFilteredRuns`, `RunHistoryTable`; cross-repo filter verified by reading only; Layer 2.5 TC-225-09 not run |
| FR-4 | "Workflow telemetry — not yet collected" placeholder | Delivered | `page.tsx:74` exact text |
| FR-5 | Behind `proxy.ts` gate, no new role | Delivered | proxy matcher; S-222 live probes; S-223 25-path probe, no bypass |
| FR-6 | Read from default branch at fixed paths, no Supabase copy | Delivered | `lib/knowledge/reader.ts` (`resolveHead`, `readArtifact`, `staleness`, `commitDate`); no migration in diff |
| FR-7 | Down-scoped installation token; key via Secrets Manager; IAM one statement | Partial (Blocked-env) | `lib/github/app-token.ts` scope check (DF-15) delivered and tested; IAM statement is S-219, not applied |
| FR-8 | Token cached in memory, never logged, never to browser | Delivered (CI test not wired) | S-220 tests; this rollup grepped the current `.next/static` (built 15:39 after last code commit `80e8dc8`): `access_tokens`, `BEGIN RSA PRIVATE KEY`, `app-token`, `secretsmanager`, `SUPABASE_SERVICE_ROLE`, `field-guide-cap-v1`, `vnd.github` → 0 client files; the same needles are present in `.next/server` (grep is not vacuous). `RUN_BUNDLE_SECRET_TEST` still unset in CI (OI-12) |
| FR-9 | Cache keyed `(repo, sha, path)`; each tab shows short SHA and date | Partial | LRU keyed and tested (S-221); header strip with SHA and date is S-226 (Wave C). Wave B `pending` state carries the SHA only |
| FR-10 | "Not present" names path, links skill; distinct retryable error | Partial | `ArtifactState` `not-present` and `error` variants; guide not-present derived from staleness at page render; graph tab is `pending` until S-227. Skill link 404s until Wave A reaches `main` (OI-20) |
| FR-11 | Commit-pinned authenticated route; traversal refused | Delivered | `field-guide/[sha]/[...path]/route.ts` → `lib/knowledge/field-guide.ts`, `path.ts` (§6.1.1); raw-path tests; E2E-B traversal rows not run in CI |
| FR-12 | Restrictive CSP per response | Delivered | `csp.ts`; D-23/D-34/D-38/D-39 header tests |
| FR-13 | Sandboxed iframe, relative links through the route | Partial | Route side delivered with capability URL (D-38); the iframe itself is S-226. Chromium TC-223-42 passed on a scratch harness; WebKit never run |
| FR-14 | Chrome limited to banner, staleness, "Open full screen" | Partial | Opener route `/repositories/[id]/field-guide/open` (303 to a fresh capability) delivered; nothing links to it yet (S-226) |
| FR-15 | Staleness date + commits behind; warn > 30 days or > 100 commits | Partial | Rule and computation in `staleness.ts` (29/30/31, 99/100/101 tested); UI label is S-226 |
| FR-16 – FR-21 | Graph viewer | Deferred (Wave C) | Server side ready: graph route, v1 schema (S-224). See §3.3 |
| FR-22 | Skill on three platforms, manifest, registry | Delivered | Three identical `SKILL.md` (md5 `912d05b9…`); `bundle-manifest.json:122,139`; `AGENTS.md:78` |
| FR-23 | Field-guide contract | Delivered (DR-02 length caps unstated) | SKILL.md "Files"; extension allowlist identical to panel `content-type.ts` (18 types) |
| FR-24 | Starter kit | Delivered | `templates/repo-knowledge/` |
| FR-25 | Two procedures, draft PR only | Delivered | SKILL.md procedures; S-216/S-217 reports |
| FR-26 | `technical-writer` owns field guides on three platforms | Delivered | `.claude/agents/technical-writer.md`, `.github/agents/technical-writer.agent.md`, `.kiro/agents/technical-writer.md` |
| FR-27 | `templates/workflows/graph.yml` in manifest | Delivered | file + manifest row |
| FR-28 | Pinned `graphifyy`, code-only, `GRAPHIFY_BACKEND=none`, writes both files | Delivered | `graph.yml:50,94`; real-graphify integration test 21/21 (S-217 re-audit) |
| FR-29 | One `chore(graph): refresh dependency graph` PR only on change; never pushes default | Delivered (Blocked-env live) | `graph.yml:224,246`; change check ignores `built_at_commit` (D-36); live GitHub run is manual check 2.18 (user) |
| FR-30 | Weekly, dispatch, push filtered to code | Delivered | `graph.yml:20-27`; `branches: [main]` hard-coded (S-217 D-4, Intended) |
| FR-31 | Runbook in same PR | Delivered | `docs/runbooks/runbook-refresh-dependency-graph.md` |
| FR-32 – FR-34 | Adoption and live verification | Deferred (Wave D) | — |

| AC | Status after Waves A–B | Notes |
| -- | ---------------------- | ----- |
| AC-1 | Pass at Layer 1–2; E2E not run | `repository-wave-b.spec.ts` exists, never executed in CI |
| AC-2 | Partial | Guide not-present and error states render on the page; tab-level rendering is S-226 |
| AC-3 | Deferred | Needs S-226 frame and riel (Wave D) |
| AC-4 | Pass at Layer 2 (raw paths) | Live E2E-B rows (`//api/…`, `/foo/../api/…`, `/%61pi/…`, `/API/…`) written, not run in CI |
| AC-5 | Partial | CSP and sandbox headers tested; in-frame script attempts verified only in Chromium on a scratch harness |
| AC-6 | Partial | Thresholds pass at Layer 1; label UI is S-226 |
| AC-7 | Deferred | S-228 |
| AC-8 | Partial | Route returns `GRAPH_UNSUPPORTED` naming found and supported; viewer error state is S-227 |
| AC-9 | Partial | No-token tests and client-bundle grep clean; live write refusal is S-232 (G-9) |
| AC-10 | Pass | dev-tasks `validate` shows only the 3 baseline failures (see §6) |
| AC-11 | Pass (automated); live pending | Stub and real-graphify tests; check 2.18 is the user's |
| AC-12 | Deferred | Wave D |
| AC-13 | Pass (manual, S-225 check 7.9); E2E-B-05 not run in CI | 1,024 px per D-35 |

**Coverage verdict:** every FR and AC assigned to Waves A and B has delivered code and Layer 1–2 evidence. Nothing assigned to A or B is missing. The gaps are live and cross-browser evidence, plus the S-219 prerequisite.

## 3. Cross-story integration

### 3.1 Reader → routes → page

- Both routes and the page share one process-wide reader (`lib/knowledge/reader.ts`): the field-guide route binds `readArtifact`, the graph route binds `readArtifact` and `commitDate`, and the page calls `resolveHead` then `staleness`. One LRU and one token cache serve all three. Pass.
- The page computes HEAD on the server and passes the SHA into the `pending` state. Staleness runs after HEAD, not in parallel (S-225 DR-01). This is correct, because `staleness` needs the SHA; only the spec wording is wrong.
- The page performs every read for every tab, whatever tab is selected (S-225 DR-05). Today that is only HEAD and staleness. Once S-227 adds the graph read (the live graph of this repository is 5.98 MB, see §3.3), every page view would also read and validate `graph.json`. This needs a decision before S-227 (OI-05).
- Reader bytes are returned by reference (S-221 DR-05). S-223 and S-224 do not mutate them, and S-224 passes the graph text through without re-serialising it. The rule must carry into the S-226 to S-228 handoffs.

### 3.2 Proxy gate, capability exemption, graph session-only

- Proxy matcher (`proxy.ts:186`) skips only `_next/static`, `_next/image`, `favicon.ico`, the exact prefix `api/repositories/<36 [0-9a-f-]>/field-guide/<40 hex>/~cap\.`, and image extensions **outside** `/api/`. Every other `/api/**` path is gated, so the graph route is always session-gated at layer 1. Pass.
- Layer 2: both routes go through `lib/knowledge/route-guards.ts`, which uses the gate's own fail-closed `getClaims` helper (`lib/auth/claims-check.ts`, 5 s). The capability is accepted only by the field-guide handler. It is an HMAC over `repoId|sha|exp`, so it cannot authorise the graph route or another repository or commit. Pass.
- Headers: the field-guide route sends CORP `cross-origin` on capability URLs only and `same-origin` on session URLs; the graph route sends CORP `same-origin` on every response (S-223 DR-06). The graph viewer is panel-native and same-origin, so this is compatible with S-227.
- Release-gate check 7 (D-37) probes capability-less field-guide paths and expects 401. That is consistent with the capability exemption.
- The opener route is a UI path (`/repositories/[id]/field-guide/open`), gated as `ui`, and mints a fresh capability. Nothing links to it yet (S-226).

### 3.3 `graph.yml` output vs the graph-v1 schema

Live check by this rollup: the Wave A pipeline (`graphify extract . --code-only --no-viz` with `GRAPHIFY_BACKEND=none`, then `cluster-only`, graphifyy 0.9.120, the template `.graphifyignore`) ran on a `git archive` of fleet `d5498f4`. The resulting `graph.json` was validated with Ajv against `panel/lib/schema/graph-v1.schema.json`, after the route's version-first check:

| Measure | Result |
| ------- | ------ |
| `graph.schema_version` | 1 → passes the version check |
| Ajv v1 schema | **valid** |
| Size / gzip | 5,982,512 B (≤ 15 MiB cap) / 389,094 B on the wire |
| Nodes / links / communities | 5,973 / 12,500 / 270. Above the 1,500-node threshold, so the community view is the default (S-227) |
| `file_type` | code 4,696, rationale 1,012, concept 265 |
| `confidence` | EXTRACTED 11,976, INFERRED 524 (none AMBIGUOUS) |
| Dangling links | 0 |
| `source_file: ""` (external nodes) | **389** (6.5 %) |
| `source_location: null` | 32. The schema allows it (S-224 F-03) |
| `source_location` absent | 207 (optional, allowed) |
| `source_location: ""` | **184**. The schema allows it as a string; spec §5.1 says `L<n>` |

`built_at_commit` is absent here because `git archive` has no `.git`; the committed CT-02 fixture carries it and validates (extra fields pass through). The contract composes: graph.yml output is accepted by the panel unmodified, and there is no Critical or Major integration gap.

**New finding (OI-03):** S-224 F-04 recorded empty `source_file` and `null` location. The live graph also has **empty-string** `source_location` (184 nodes) and absent ones (207). S-228's link builder must emit no link for `source_file: ""` and no `#L` anchor unless `source_location` matches `^L\d+$`. Spec §5.1 should say so.

### 3.4 Field-guide contract (Wave A) vs field-guide route (Wave B)

The contract's extension allowlist (SKILL.md line 36: 18 extensions, case-insensitive), the 5 MiB per-file cap and the 16-segment depth match `content-type.ts`, `caps.ts` and §6.1.1. The per-segment 255 and total 1,024 character limits are not stated in the contract (S-216 DR-02, Minor). D-39 names `.ttf`/`.otf`, which the allowlist refuses with 415 (S-223 DR-03). The code is fail-safe; only the text is inconsistent.

## 4. Consolidated open items (de-duplicated)

Sources: per-story reports `workstream/fidelity-report-repo-knowledge-S-216.md` … `S-225.md` (S-216 to S-218 copies live in the fleet `workstream/`), the planner state file, and this rollup. Items already closed by the Wave B docs pass (`6b788d8`, `1616f9a`, `7e0b3bb`) are listed in §4.4, not here. Impact is Minor unless stated.

**Gate legend:** **C** = fix before Wave C starts (S-226/S-227/S-228 build on it); **R** = before the Wave B release or deploy, or before the consolidated PR is marked ready; **L** = later or optional.

### 4.1 Wave C blockers

| ID | Item (merged sources) | Impact | Intent | Route | Gate |
| -- | --------------------- | ------ | ------ | ----- | ---- |
| OI-01 | Spec still describes the pre-D-38 field guide: §6 route table auth column, §6.1 row 1 and error-code list (no `FG_UNAUTHORIZED` / `FG_CAPABILITY_INVALID`), §8.6 (`iframe src` without capability; "Open full screen" as a plain link). §12.1 says CORP `cross-origin` on "this route", but the code sends it on capability URLs only. D-39 names ttf/otf, which the allowlist refuses. §18 has no D-36, D-37 or D-39 rows, and the decision log still shows D-33 as `pending`. (S-223 DR-03, DR-04, DR-05; rollup) | Minor | Unintended | Spec write-back (`product-engineer`); D-39 narrowing needs Llipe's confirmation | **C (before S-226)** |
| OI-02 | Spec graph contract out of date: §5.1 `source_location` should be `string \| null` (F-03); §6.2/§8.4 lack `GRAPH_UNAUTHORIZED`, `GRAPH_NOT_FOUND`, the always-present `reportOmitted`, unparseable → `GRAPH_MALFORMED ""`, non-object root → `GRAPH_UNSUPPORTED "missing"` (F-05, RF-03 to RF-06); §8.2 lacks `commitDate` / `COMMIT_UNRESOLVED` (F-02). Story S-224 AC4 text. | Minor | Intended | Spec write-back | **C (before S-227/S-228)** |
| OI-03 | Link builder for external and unlocated nodes: `source_file: ""` (F-04; 389 nodes live) and `source_location` `null` / `""` / absent (rollup: 32 / 184 / 207 live). | Minor | Undetermined | Task-list expansion for S-228 + spec §5.1/§8.5 write-back | **C (before S-228)** |
| OI-04 | Remove the sixth `ArtifactState` variant `pending`, or record it as kept (S-225 DR-02; DESIGN.md §3.12 says S-226/S-227 remove it). | Minor | Intended | Task-list expansion S-226/S-227 | **C** |
| OI-05 | Every tab's reads run on every page view (S-225 DR-05). With the graph added, every view would read and validate a graph of up to 15 MiB (5.98 MB here). Decide lazy per-tab loading or accept, and record it in spec §10/§11. | Minor | Undetermined | Spec decision (`product-engineer`) then S-227 task | **C (before S-227)** |
| OI-06 | A failed `GRAPH_REPORT.md` read fails the whole graph request with 502 instead of serving the graph with no report (S-224 F-06). The S-228 side panel depends on this. | Minor | Undetermined | Spec clarification (keep, or `reportOmitted: "unavailable"`) | **C (before S-228)** |
| OI-07 | Test plan and matrix are stale for Wave C design: TC-222-08 still "pending"; TC-225-21 and the consolidated plan's AC-13 row still say 390 px (D-35); matrix v1.1 still has G-6 "Open (D-33)" and G-13/G-14/G-16 open although RF-03 to RF-08 are settled; TC-225-18 parallel wording. (S-222 D-1, S-225 DR-01/DR-07, rollup) | Minor | Unintended | `verifier` Design Mode refresh + `product-engineer` story AC3 write-back | **C (before Wave C test design)** |
| OI-08 | S-226 must deliver the Field guide tab frame, the "Open full screen" link to the opener and the expiry Reload control (S-223 DR-08). Already assigned by stories v1.5; listed so the Wave C handoff names it, along with "never mutate reader bytes" (S-221 DR-05). | Minor | Intended | Handoff note (planner) | **C** |

### 4.2 Release blockers (Wave B deploy / consolidated PR ready)

| ID | Item | Impact | Intent | Route | Gate |
| -- | ---- | ------ | ------ | ----- | ---- |
| OI-09 | **S-219 not applied**: panel role has no `GetSecretValue`; both artifact tabs would show `CredentialError` in a deployment. Excluded from this run by design. | Major (deploy prerequisite) | Intended | User action: `/infra-engineer` (S-219 tasks 1.1 to 1.14, runbook `panel-github-read.md`) | **R** |
| OI-10 | **CI has never run on this work**: `ci.yml` triggers only on `main` and `integration/**`. Never executed: Layer 2.5 (377 tests skipped in local validate, incl. TC-225-09), all Playwright E2E (`repository-wave-b.spec.ts` with the E2E-B rows and live traversal and matcher rows, AC-1, AC-13 E2E-B-05), the graph `route.ts` wiring test (S-224 F-08), and TC-224-19 live gzip (F-09). (S-223 DR-09, S-224 F-08/F-09, S-225 DR-08) | Major (evidence) | Undetermined | User/planner: open the consolidated PR to `main` or push an `integration/**` ref; must be green before ready. F-08: task expansion (commit a wiring test) | **R** |
| OI-11 | **WebKit never run** (TC-223-29/-42; AC2 requires Chromium and WebKit). A failure would be fail-closed (assets do not load), not a leak. TC-223-42 is opt-in (`FIELD_GUIDE_E2E=1`), never in CI, and its one Chromium run used a scratch harness. (S-223 DR-01, DR-09) | Major (env) | Unintended (environmental) | `qa-engineer`: run `frame-assets.spec.ts` in `webkit` and Chromium against a real local Supabase; consider a CI job with the GitHub stub | **R** |
| OI-12 | Bundle-secret test `RUN_BUNDLE_SECRET_TEST` is never set in CI (S-220 DR-05). The rollup's grep of the current client bundle is clean (§2, FR-8), but no automated gate holds it. | Minor | Unintended | Task expansion: set it in the panel CI job | **R** |
| OI-13 | Manual check 2.18: `graph.yml` on a scratch repository with live GitHub (dispatch, unchanged-code no-PR, one PR on change, no default-branch push). Also gates Wave D (S-230). | Minor | Intended | User action | **R (Wave A release)** |
| OI-14 | dev-tasks `test` has a date time bomb: `checks-run.test.ts` "exits 0 on a clean tree" fails because fixture runbooks' `last_verified: 2026-09-01` passed 90 days on 2026-11-30. It fails on every branch and in CI, so the dev-tasks consolidated PR's CI will be red. It predates Wave A. (S-218 D-5) | Minor | Undetermined (pre-existing) | New issue / `developer` in dev-tasks (pin the clock or use relative fixture dates) | **R (dev-tasks PR)** |
| OI-15 | Next.js 16.4.1 carries 7 moderate production advisories (e.g. GHSA-pc58-hwjq-p385, cross-client response injection in self-hosted Next.js; GHSA-f3mh-rxg3-f5g2), below the `--audit-level=high` gate. `next build` prints a SecurityFatalError recommending `next upgrade --agent=security`. This predates the waves (`next` unchanged since `539690b`); the dependency task is already queued. | Minor | Undetermined | User: prioritise the queued dependency task before deploy | **R (recommended)** |
| OI-16 | Playwright `webkit` project is part of `playwright test`, but CI installs only Chromium. TC-223-42 is skipped without `FIELD_GUIDE_E2E`, so the project is expected to launch no browser. Unverified until the first CI run. | Minor | Undetermined | Watch the first CI run (OI-10) | **R** |
| OI-17 | Roadmap mismatch (see §5). | Minor | Unintended | `product-engineer` / planner rollup | **R** |

### 4.3 Later or optional

| ID | Item (merged sources) | Impact | Intent | Route |
| -- | --------------------- | ------ | ------ | ----- |
| OI-18 | `graph.yml` hardening: N-1 `cmp <(jq …)` hides a `jq` failure; N-2 a reused branch already in the default branch makes `gh pr create` fail; N-3 the base64 token is not `::add-mask::`ed; N-4 extraheader hard-coded to github.com (GHES). (S-217; S-218 R-5) | Minor | Unintended / Undetermined | `developer` (dev-tasks); `product-engineer` confirms GHES scope |
| OI-19 | Spec §9 write-back for Wave A: change check ignores `built_at_commit` (D-36); the "Determinism" line; default-branch-only builds and stale-PR close (RF-08, D-8); no-op push skip. Record the RF-08 choice, DR-03 riel differences and TC-216-18 in the dev-tasks PR body. (S-216, S-217, S-218 R-4) | Minor | Intended | Spec write-back + PR body |
| OI-20 | The not-present skill link targets `llipe/dev-tasks/blob/main/…/repo-knowledge/SKILL.md`, which 404s until Wave A merges to `main`. Release ordering: Wave A to `main` before the Wave B deploy. Also add `noopener` to the link's `rel` (`ArtifactState.tsx:74` has `noreferrer` only; harmless in modern browsers). (S-225) | Minor | Intended | User (merge order); `developer` (rel) |
| OI-21 | Field-guide contract: no per-segment 255 / total 1,024 character limits (S-216 DR-02); static scan misses root-absolute refs in unquoted attributes, `srcset`, `poster`, `@import` (DR-04). QA gaps TC-216-14 (template presence, not consumer result) and TC-216-11 (narrow push scan). | Minor | Undetermined / Unintended | `product-engineer` / `developer` (dev-tasks) |
| OI-22 | dev-tasks text: CHANGELOG under-describes the S-217 rework and omits the Kiro resource fix (S-218 D-1, D-2, R-2); agent text over-applies "pre-PR verification" to the graph install (D-3, R-3); skill "parallel workers" only possible from the main-thread command (R-1). | Minor | Unintended / Undetermined | `developer` / `product-engineer` |
| OI-23 | Spec write-back for S-220 and S-221: §16 "no new server dependencies" vs `@aws-sdk/client-secrets-manager` (S-220 DR-01); RF-07 codes `TOKEN_MINT_RATE_LIMITED` / `TOKEN_MINT_NETWORK` and extra codes (DR-02); HEAD `Accept: …sha`, branch encoding, staleness 404/422 → Upstream, `invalidate()`, per-call logging, 1,024 FIFO staleness cap, 64 MiB (S-221 DR-01 to DR-04, DR-07 to DR-09). | Minor | Intended | Spec write-back |
| OI-24 | S-221 DR-06: "guide not present" is not cached, so every page view of a repository without a guide costs one `commits?path` call (most repositories until Wave D). Spec §11 targets about one call per repository per minute. | Minor | Intended (decision pending) | `product-engineer` decision; task if accepted |
| OI-25 | Hardening: ARN-shaped AWS error names would pass ADR-009's log charset (S-220 DR-03); deprecated `@smithy/core@3.33.3` and no "no SDK logger" guard test (DR-04); `claims: {}` treated as signed in on both layers (S-224 F-10). | Minor | Undetermined | `developer` (queued dependency task); optional issue for F-10 |
| OI-26 | Docs wording still open after the docs pass: `docs/tech.md` §16 "across all four" (now five AWS clients) and §5 says `secrets.ts` caches the key for 1 h (the cache is in `app-token.ts`) (S-220 DR-06); parser comments say "checks 7–8" (`panel-auth-check.mjs:23,379`; S-222 D-2). | Minor | Unintended | `technical-writer` / `developer` |
| OI-27 | Spec §10 records neither the 25-run cap (S-225 DR-04) nor `CadencePicker` staying off `Tabs` (DR-03); `RunHistoryRow` long-branch overflow; TC-223-25 should be scoped to handler responses (S-223 DR-12). | Minor | Intended / Undetermined | Spec write-back; optional refactor issue |
| OI-28 | QA gaps: mint 2xx non-JSON → `TOKEN_MINT_MALFORMED` untested (S-220); reader credential/scope outcomes, `readJson` malformed/over-cap, staleness eviction, `capBytes` RangeError, exported wrappers (S-221); TC-222-09 wrapper only manual; S-221 test-first not visible in history (DR-10, process). | Minor | Undetermined | `qa-engineer` |
| OI-29 | Fleet docs-structure (dev-tasks `checkDocsStructure` run against the fleet, which does not lint with it): 20 legacy failures (12 runbook-filename, 8 runbook-frontmatter), down from 56 at `539690b`. `runbook-triage-ci-quality-gates.md` was renamed by the docs pass but still lacks valid frontmatter. None introduced by Waves A–B. | Minor | Intended (legacy) | `technical-writer` (optional) |

### 4.4 Closed since the per-story reports (verified)

- S-217 D-2 (Major), D-6, D-7, D-9: resolved in rework `57d8648` / `1cc89c7`; re-audit High / Minor.
- S-223 DR-02 (test plan expiry 60 min): fixed in `7350878`.
- S-223 DR-10 (`next dev` logs capability URLs; unlogged 500 on malformed escapes) and DR-11 (ADR-008 → ADR-012 pointer): fixed in `6b788d8`.
- S-222 note "tech.md §6 lists checks 1–4": fixed in `6b788d8` (checks 1–7).
- S-221 "no reader paragraph in tech.md": fixed in `6b788d8` (§8).
- S-225 "TESTING.md E2E row says `next dev`": fixed in `6b788d8`.
- S-222 D-3 live matcher rows (`//api/…`, `/foo/../api/…`, `/%61pi/…`, `/API/…`): written in `repository-wave-b.spec.ts`; still unexecuted (OI-10).

## 5. Roadmap check

Comparison target: no wave issue exists. A REST search for `is:issue label:"level: wave" "PRD-repo-knowledge-views"` returns 0 in both repositories, so the fallback was used. No story PRs exist (story branches merged locally into `claude/happy-mccarthy-xqdrco`). Story issue states read by REST: dev-tasks #364, #365, #366 `open`; fleet #513 to #519 `open`.

| Row | Current | Finding |
| --- | ------- | ------- |
| Wave A | `In progress`; "Merged on `claude/happy-mccarthy-xqdrco` (`4457aa8`); no PR to `main` yet. Open: consolidated PR, check 2.18, Minor follow-ups" | **No finding.** Matches: issues open, no PR to `main`. |
| Wave B | `Not started`; "Entire wave. Spec v1.0 and stories v1.1 written; milestone not yet created" | **Mismatch (trigger 4).** S-220 to S-225 are delivered and audited on the integration branch. Should read `In progress` (not `Done`: S-219 not applied, issues open, no PR). What's missing: S-219 (#513) infra pass; consolidated PR to `main`; CI (L2.5, E2E), WebKit run. Previously reported as S-223 DR-13 and S-224 note; still not corrected after the docs pass. |
| Waves C, D | `Not started`; "Spec v1.0 and stories v1.1 written" | Status correct. Text is stale (spec v1.5, stories v1.5). Minor. |

Advisory, non-blocking; routes to `product-engineer`'s `activity-drift-reconciliation` (OI-17).

## 6. Quality gates run by this rollup

| Repository | Command | Result |
| ---------- | ------- | ------ |
| fleet `panel/` @ `d5498f4` | `pnpm run validate` (lint, format:check, typecheck, test, audit) | **Exit 0.** 160 files passed / 42 skipped; 3,131 tests passed / 377 skipped (all `tests/integration/**`, i.e. Layer 2.5, which needs a local Supabase). Audit: `[audit] OK — no advisories at severity >= high` (prod; 9 moderate and 2 low remain, see OI-15). |
| dev-tasks @ `4457aa8` | `pnpm run validate` (typecheck, lint, format:check, test) | **Exit 1 with exactly the 3 baseline failures**: `checks-run.test.ts` clean tree (date fixture, OI-14); `distribution-update` unwritable backup dir (root); `doctor checkCacheDir` not writable (root). 98 files passed; 3,565 tests passed / 9 skipped. Under Node 24 the two `bootstrap doctor` failures that S-218 saw under Node 22 do not occur. |
| dev-tasks | `pnpm run audit` (`pnpm audit --prod`) | **1 critical, the baseline GHSA-ghv9-86vm-4v8m** (`execa>cross-spawn`). No dependency change in Wave A (`package.json` and `pnpm-lock.yaml` unchanged since `b6e875d`). |

**Documentation structure.** `checkDocsStructure`: dev-tasks 0 failures, 0 staleness. Fleet: 20 legacy failures, 0 staleness, none introduced (OI-29).

**Vocabulary conformance.** `checkExportedIdentifiers` on the added lines of `539690b...HEAD` (fleet) and `b6e875d...HEAD` (dev-tasks) against each repository's `docs/domain/ubiquitous-language.md`: no hits. Advisory (D-63).

**Runbook coverage (FR-49a/b).** No finding. `graph.yml` and `graph-template.yml` shipped with `runbook-refresh-dependency-graph.md` (S-217). S-222's release-gate change updated `panel-deployment.md` (check 7 and capability sections marked not yet run against a deployed panel). The S-219 runbook `panel-github-read.md` is part of the excluded story.

**Randomized tests.** RT-02 and RT-05 (S-221, S-222) pass inside the validate run; no randomized failure to triage.

## 7. Recommendations

1. **Before Wave C (S-226 to S-228) starts:** `product-engineer` runs drift reconciliation for OI-01, OI-02, OI-05 and OI-06 (spec v1.6) and confirms the D-39 ttf/otf narrowing with Llipe. Planner expands the S-226/S-227/S-228 task lists with OI-03, OI-04 and OI-08. `verifier` Design Mode refreshes the test plan and matrix (OI-07).
2. **Before the Wave B release:** user runs S-219 via `/infra-engineer` (OI-09); a CI run on a PR to `main` or an `integration/**` ref, green including Layer 2.5 and E2E (OI-10, OI-16), with `RUN_BUNDLE_SECRET_TEST=1` wired (OI-12) and the F-08 wiring test committed; a WebKit and Chromium run of `frame-assets.spec.ts` against a real local Supabase (OI-11); merge Wave A to `main` first (OI-20); prioritise the Next.js upgrade (OI-15); correct the roadmap Wave B row (OI-17).
3. **Before the dev-tasks consolidated PR is ready:** fix the date-dependent `checks-run` fixture (OI-14) or CI will be red; user runs check 2.18 (OI-13); PR body records RF-08, DR-03 riel differences and TC-216-18 (OI-19).
4. Everything in §4.3 can follow through normal reconciliation; none affects Wave C design.

No change was applied by this audit. Findings only.
