# Fidelity Report — S-227 Graph viewer core (#521)

**Fidelity: High** · **Highest drift impact: Major** (CI red at HEAD: RT-09 timeout, test-harness only) · Drift items: 8 (1 Major, 7 Minor; 4 Intended, 2 Unintended, 2 Undetermined) · Blocking gaps: none for the audit

Scope: Story S-227 / issue #521, draft PR #570 (`story/S-227-graph-viewer-core` at `2868bcb` → `integration/repo-knowledge-wave-c`). Audit mode, grey-box. Audited 2026-12-05 by `verifier`.

Drift is advisory. It does **not** block PR readiness or issue completion. It routes to `product-engineer`'s `activity-drift-reconciliation`. DR-01 is different in kind: it is a red **existing** quality gate (`test`), which the audit reports but does not own or replace.

## Changelog

| Version | Date       | Summary                       | Author   |
| ------- | ---------- | ----------------------------- | -------- |
| 1.0     | 2026-12-05 | Initial S-227 audit (PR #570) | verifier |
| 1.1     | 2026-12-05 | Corrections: Layer 2.5 ran and passed at HEAD (only E2E, audit, image build and smoke were skipped); the local `next build` exit status is stated; AC6 result follows the AC text (Pass, spec drift in DR-03), as AC10 does; DR-02 and tech.md claims scoped to what was read | verifier |

## 1. What changed and why (plain language)

The repository page's **Dependency graph** tab now works. Before, it showed a "viewer not available yet" placeholder. Now it draws the repository's code map as dots and lines.

- **It loads only when you open the tab.** Opening the page does not fetch the graph. Leaving the tab and coming back does not fetch it again.
- **Large graphs start grouped.** A graph with more than 1,500 items opens as groups ("communities"). Each group is sized by how many items it holds and named after its best-connected member. You open a group by clicking it, or from a keyboard-friendly list beside the drawing. Smaller graphs open in full.
- **The drawing settles quickly.** The arrangement is computed in the background, stops within 3 seconds, and is remembered while you stay on the page.
- **Colours come from the design system.** Items are coloured by kind. Lines are coloured and sized by how certain the link is.
- **Problems are explained.** A missing, too large, unreadable or unsupported graph shows the panel's standard message. A routing or sign-in problem shows "could not load" with its code, never "not present".
- **A missing summary no longer breaks the graph.** If GitHub fails while reading the optional summary report, the graph is still shown. The next visit tries the report again.
- **The old placeholder is gone** from the code, the tests and the design document.

Three things differ from the original wording:

- "Uncertain" links are told apart by colour and thickness, not by dashed or dotted lines. The drawing library cannot draw dashes.
- The server's log line for a failed summary read says only "report upstream failure", not the exact GitHub error. The exact error is still logged one line earlier.
- The automated test run on the pull request is currently **red**. One randomized test takes about 5–6 seconds in CI, and the limit is 5. The product works; the test needs a longer time limit or fewer rounds.

## 2. Per-AC results

Sources:

- **Code** = the diff `origin/integration/repo-knowledge-wave-c...HEAD` (44 files, +4,229/−119).
- **WS** = task list §2.0 with the G-31 pin; decisions D-20, D-21, D-26, D-40, D-41, D-42, D-46, D-47; test plan and matrix v1.2.
- **Tests**:
  - Run locally at `2868bcb`: the 17 S-227 files, 322 passed, 8 skipped (the build-gated scan). RT-09 with `RT09_ITERATIONS=500` passed in 4.08 s. `RUN_BUNDLE_GRAPH_SPLIT_TEST=1` passed 7/7 against a fresh build output. `next build` compiled every route and wrote the output, then exited 1 at Next's own security-advisory check. `next` is unchanged by this diff.
  - CI: green at `619d40b`; red at `099b96a`, `d49a683` and `2868bcb` (DR-01).

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| AC1 | `GraphViewer` is client-only, loaded by a dynamic import on the Graph tab only; no sigma/graphology in other pages' bundles (D-26) | `GraphTab.tsx`: `next/dynamic(() => import("@/components/graph/GraphViewer"), {ssr: false})`. sigma and graphology are imported only under `components/graph/**` and `lib/graph/**`. The worker is `new Worker(new URL("./layout.worker.ts", import.meta.url))`. `graph-client.ts` imports no graph library | Task 2.13 checked. CI wiring of the build scan is S-229 task 4.8 | TC-227-02 static scan (4 tests, CI). TC-227-15 (worker only). TC-227-01 `bundle-graph-split.test.ts` reproduced locally by this audit: `next build` compiled every route (then exited 1 at Next's own security-advisory check, unrelated to the diff), and `RUN_BUNDLE_GRAPH_SPLIT_TEST=1` passed 7/7, including "every app route was read". Not in CI yet (DR-06) | **Pass** (CI evidence for the bundle half deferred, DR-06) |
| AC2 | `sigma`, `graphology`, `graphology-layout-forceatlas2` exact-pinned; `pnpm audit` clean | `panel/package.json`: `sigma` 4.0.6, `graphology` 0.26.0, `graphology-layout-forceatlas2` 0.10.1 (runtime); `graphology-types` 0.24.8 (dev). No `^` or `~` | Tasks 2.1, 2.14. Pins arrived first (`440e5cf`) | `graph-deps.test.ts` (TC-227-03, 8 tests). `pnpm run audit` → "OK — no advisories at severity >= high". `pnpm audit --prod` lists only pre-existing `next` and `ajv>fast-uri` moderate/low advisories; none in the new packages (TC-227-04) | **Pass** |
| AC3 | Undirected graphology graph; links with missing endpoints dropped and counted in the footer | `model.ts`: `MultiUndirectedGraph({allowSelfLoops: true})` (D-46), edge keys `l{index}`, original `source`/`target` kept as attributes. Dangling links counted in `droppedLinks`. Duplicate node id keeps the first (`duplicateNodes`, DF-27 pin). Footer: `{k} links dropped (missing endpoint)` | D-46 accepted 2026-12-04. Spec §8.5 still says "`Graph`" (DR-04) | TC-227-05/06/07/09 (`graph-model.test.ts`, 16 tests), TC-227-08 footer (3 tests), RT-09 P1/P2 | **Pass** (spec text lags D-46, DR-04) |
| AC4 | Above 1,500 nodes: community view with super-nodes sized by member count, labelled by the highest-degree member, aggregated weighted edges; Enter/click expands; ≤ 1,500 → full graph (FR-19, D-20) | `community.ts`: `defaultsToCommunityView` is `order > 1_500`. Super-node `size` = member count; label = max graphology `degree` over the full model, ties to the smallest id (DF-29 pin). One aggregated edge per view pair, each link counted once (D-46), no super-node self-loop. `GraphViewer`: click on a super-node, or Enter/click in the "Communities" list, toggles it. "Expand all" is disabled above 1,500 | Tasks 2.6, 2.16 | TC-227-10/11/12 (`community.test.ts`, 14 tests), TC-227-13 (n1500 vs n1501, click, Enter), RT-09 P3–P7 | **Pass** |
| AC5 | ForceAtlas2 in a web worker, stopping on settle or at 3 s; positions cached per `(repoId, sha)` for the session | `layout.worker.ts` runs FA2 in batches of 10 iterations under `runLayout`, which stops at mean relative displacement < 0.001 or `LAYOUT_MAX_MS = 3_000`, then posts once. `layout.ts` keeps a module cache keyed `JSON.stringify([repoId, sha])`. Known nodes are sent `fixed`. With no worker, or a failing one, the seed positions stay | Task 2.7 | TC-227-14 (injected clock: settles at 1.2 s; stops at the first step ≥ 3,000 ms; publishes once). TC-227-16 (second `(r1,s1)` mount starts no worker). TC-227-17 (no worker, factory throws, worker error). `layout-worker.test.ts` runs the real worker module | **Pass** |
| AC6 | Node colour by `file_type` and edge style by `confidence` from the nine new tokens (dark values) in `tokens.css` and DESIGN.md (FR-21, D-21) | `tokens.css` adds the nine tokens as plain hex (sigma parses no `var()`). `color.ts` maps three exact lower-case types, else `other`. EXTRACTED/INFERRED/AMBIGUOUS map to their tokens at widths 1 / 0.7 / 0.45; unknown → AMBIGUOUS. `GraphCanvas` reads the tokens with `getComputedStyle`. Aggregated edges use the EXTRACTED token. No colour literal in the graph code | DESIGN.md 1.26 §2.10. DF-33 is "open, pinned at implementation" in the test plan; spec §10 says "dashed" and "dotted" | TC-227-18 (`design-tokens.test.ts`, 20), TC-227-19 (`color.test.ts`, 10), TC-227-20 (no colour literal). Visual check TC-229-21 is in S-229 | **Pass** (spec §10 dash style drift, DR-03) |
| AC7 | S-224 error states via `ArtifactState` (`too-large` with size, `unsupported` with versions, `malformed` with path); 404 `GRAPH_NOT_FOUND` and 401 `GRAPH_UNAUTHORIZED` → `error` with code, never `not-present` | `graph-client.ts` maps every non-200 through the shipped CT-04 `graphEnvelopeToArtifactState`. A body with no `code` → `HTTP_{status}` (already in spec §8.4). New: `GRAPH_NETWORK` for a rejected fetch and `GRAPH_RESPONSE_INVALID` for a 200 that is not an envelope. Retry refetches in the browser through the new `onRetry` prop | Task 2.4. DF-46 settled for the graph tab (401 → `error`) | TC-227-21 (all route codes; 413 size; 422 found/supported; 422 path; no canvas on error; Retry refetches and recovers). TC-227-22 (handler 401 and proxy 401 → `error`, never `not-present`/`unsupported`) | **Pass** (two new codes need spec write-back, DR-04) |
| AC8 | Header strip: short SHA, commit date, `graphify_version` | `GraphViewer` strip: 7-char SHA linked to `github.com/{full_name}/commit/{sha}` (`noopener noreferrer`), `committed {UTC date}` from `committedAt`, `graphify {version}` only when it is a non-empty string | Task 2.8; DF-34 settled by the task list (spec §5.1 still says "footer", DF-52) | TC-227-23 (with and without version) | **Pass** |
| AC9 | On-demand load (D-40): no server graph read; the browser fetches the route with the server-resolved HEAD on first open, or on mount for `?tab=graph`; no second request on switching back | `page.tsx` passes only `{state:"ready", repoId, fullName, sha: head}`. `GraphTab` sets `opened` on the first show, fires one `fetchGraph` guarded by a ref, keeps `answer` in state, and unmounts the viewer while hidden. No `readArtifact`/`commitDate` on the page path | Tasks 2.5, 2.21 | TC-227-28: 8 `?tab=` variants (incl. `GRAPH`, array, empty); `readArtifact`/`commitDate`/`fetch` never called on the server; HTML has no `/graph/`; the tab requests exactly `/api/repositories/{id}/graph/{HEAD}`; a HEAD failure makes no request. TC-227-29 (a)(b)(c), TC-227-26 (switch away/back: one request; canvas torn down and rebuilt) | **Pass** |
| AC10 | Report upstream failure (D-41): 200 with `report: null, reportOmitted: "upstream_error"`; not remembered; `graph.json` and commit-date failures still 502 | `graph.ts readReport`: `UpstreamError`/`CredentialError`/`TokenScopeError` → `upstream_error`, not passed to `remember()`. The 200 is sent with `ERROR_CACHE_CONTROL` (`no-store`, G-31) and logs `[graph]` at info with `cause: "REPORT_UPSTREAM"`. Any other error on the report → 500. `graph.json` and `commitDate` failures reach the outer catch → 502 `GRAPH_UPSTREAM`. Body is still built from `check.text` (no re-serialisation) | Tasks 2.3, 2.10, 2.22; G-31 pin | TC-227-30 (503, `CredentialError`, `TokenScopeError` → 200 `no-store`; the envelope carries no upstream body; absent/too-large keep `max-age=300`; `graph.json` 502; commit date 502 even when the report also fails; non-upstream → 500; one log line). TC-227-31 (fail then succeed re-reads; repeated failures each `no-store`). `graph-route.test.ts` 80 tests | **Pass** (log-field drift DR-02) |
| AC11 | No `pending` (D-42): removed from `ArtifactStateProps`, `ArtifactState.tsx`, tests and DESIGN.md §3.12 (now §3.16) | Union narrowed to five variants; `InfoBody` case removed; page no longer builds one. DESIGN.md §3.16 row removed, with a note. §11.2 props table updated | Tasks 2.11, 2.12, 2.23 | TC-227-32 `no-pending-variant.test.ts` (no source or test names it; exactly five variants; no DESIGN row) and a page test that no tab renders `pending` | **Pass** |

AC coverage: 11/11 have code, workstream and test evidence. All eleven pass as worded. AC3, AC6, AC7 and AC10 carry spec-level drift (DR-02…DR-04). The manual 2 s performance case (TC-227-27, spec §11) is not run (DR-07).

## 3. Drift catalog

Every item is advisory and **non-blocking** to PR readiness and issue completion. Each routes to `product-engineer`'s `activity-drift-reconciliation`, with the fix owner named.

| ID | Description | Impact | Intent | Evidence | Route |
| -- | ----------- | ------ | ------ | -------- | ----- |
| DR-01 | **CI red at HEAD.** "Panel quality gate (JS/TS)" fails in `test:coverage`. Only `RKV RT-09 P1–P8` fails: it hits Vitest's 5,000 ms default timeout (5.16 s at `d49a683`, 6.01 s at `099b96a`, 6.17 s at `2868bcb`; 258 files and 5,330 tests otherwise pass). The QA P7 expanded-view checks in `099b96a` pushed the 120-iteration run past the limit under coverage. `d49a683` (Set lookup) was not enough. Last green is `619d40b`. Layer 2.5 runs inside that same step and passed (261 files, only RT-09 failed). The later steps were skipped at HEAD: Playwright E2E, the dependency audit, the image build and the smoke test. So "CI green incl. E2E" holds only for `619d40b`. Locally the file passes in 1.3 s without coverage. No product defect | Major | Unintended | `gh run view 47544103117`, `47543447138`, `47542986430`; `graph-model.property.test.ts` `it(...)` has no timeout argument | `developer` (or `qa-engineer`, author of P7): give the test an explicit timeout (e.g. 20 s) or lower the CI iteration count, then re-run CI. This is the existing `test` gate, not an audit gate |
| DR-02 | The `[graph]` line for the degraded 200 logs `cause: "REPORT_UPSTREAM"`, not the upstream code. Spec §6.2 Logging says that for an upstream failure the line carries the upstream code. So the route's own `TOKEN_SCOPE_REJECTED` → error-level branch cannot fire on this path. Spec §13 ("a `TokenScopeError` is logged at `error`") **is** met: every `new TokenScopeError` in `panel/lib` is in `app-token.ts` mint-response validation (L128–148), and `app-token.ts mintAndLog` logs `[github-token] token scope rejected` at error for every one (tested `app-token.test.ts:526`). The reader's `[knowledge]` warn line also carries the specific code. Observability only | Minor | Undetermined | `graph.ts` L303–307, L246; ADR-015 decision 2 records the choice, but the spec is unchanged | `product-engineer`: accept and write back to §6.2, or `developer`: carry `err.code` from `readReport` into `cause` |
| DR-03 | INFERRED and AMBIGUOUS edges are solid lines, told apart by token colour and width (0.7, 0.45), not dashed/dotted as spec §10 states. sigma 4 has no dashed edge program. Aggregated community edges always take the EXTRACTED token, whatever their links' confidence. Documented in DESIGN.md §2.10 and `color.ts`. The plan let implementation pin DF-33, but the spec text is explicit and no owner decision accepts the substitute | Minor | Undetermined | `color.ts`, `GraphCanvas.tsx` `buildCanvasGraph`; test plan §17.1 "DF-33 open, pinned at implementation"; TC-229-21 allows "the DF-33 alternative" | `product-engineer`: decide (accept for spec §10, or a custom edge program later); visual check in S-229 TC-229-21 |
| DR-04 | Spec write-backs pending for behaviour pinned at implementation: §8.5 "`Graph` (undirected)" → `MultiUndirectedGraph` (D-46); duplicate node id keeps the first (DF-27 pin); self-loops kept in the model but not drawn; §8.4 client codes `GRAPH_NETWORK` and `GRAPH_RESPONSE_INVALID` (`HTTP_{status}` is already in §8.4); "Group by community" and the accessible community list at ≤ 1,500 nodes (DF-29 pins; §10 names only "Expand all"); §5.1 `graphify_version` in the header strip, not the footer (DF-52) | Minor | Intended | D-46; test plan §17.1 (DF-27, DF-29 pinned at implementation; DF-34 settled); DESIGN.md 1.26/1.27 §5.6.1; ADR-015 | `product-engineer`: spec v1.7 write-back at the Wave C rollup |
| DR-05 | RT-09 runs 120 seeded graphs by default, not the plan's 500 (`RT09_ITERATIONS=500` runs all; this audit ran 500: pass, 4.08 s). The file is `graph-model.property.test.ts`, not the plan's `model.property.test.ts`. Seed 521001 and replay command are recorded in the file header | Minor | Intended | Test header rationale (plan's 2 s per-tactic budget) | `product-engineer`: test plan v1.3 note; see DR-01 for the CI timeout |
| DR-06 | TC-227-01 bundle-split scan is gated by `RUN_BUNDLE_GRAPH_SPLIT_TEST` and not run in CI. CI wiring is S-229 task 4.8. This audit reproduced it locally: build compiled every route, scan 7/7 pass | Minor | Intended | Task 4.8 (open); `bundle-graph-split.test.ts` | `developer` in S-229 (task 4.8) |
| DR-07 | Manual TC-227-27 (5,482-node graph interactive < 2 s, spec §11) not run: no `docs/graph/graph.json` here yet, and no Supabase session or GitHub stub. Node-side evidence only: model 19 ms, community view 12.7 ms at 5,500 nodes. Task 2.24 is open while parent 2.0 is checked | Minor | Intended | Task list 2.24 | `developer`/planner in S-229/S-230; parent checkbox to reflect the open child |
| DR-08 | ADR-015 Consequences says "The Graph tab's header strip and report side panel (S-228) are not yet built". The header strip shipped in this PR (AC8, DESIGN.md §5.6.1, TC-227-23); only the report side panel is S-228. The Related list cites D-48, a Field guide decision with no bearing on the graph | Minor | Unintended | `docs/adr/ADR-015-dependency-graph-doc-amendments.md` Consequences, Related | `technical-writer`: one-line correction |

### Process note (not a counted finding)

git-guard blocked the developer twice, both false positives: a `-m "$C"` trailer, and `push` plus a memo `--tags` in one command string. The developer re-issued each in another form. That is the pattern the "blocked guard is a decision" rule forbids. Llipe reviewed and accepted it on 2026-12-05. Recorded here only; not routed.

## 4. Edge-case, randomized and cross-cutting outcomes

- **Edge cases (plan TC-227-11):** zero nodes renders "This graph has no nodes." with no canvas. Single community and one huge community collapse as pinned. 1,500 vs 1,501 is covered by TC-227-13 and RT-09 P3 (30% of draws in 1,495…1,505).
- **RT-09:** seed 521001. Replay: `TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/graph/graph-model.property.test.ts -t "RT-09"`. 120 iterations pass locally (1.3 s); 500 pass (4.08 s). CI under coverage times out (DR-01). No property failure was observed, so no failure triage was needed.
- **Security / correctness:**
  - No server graph read on any `?tab=` (TC-227-28).
  - Graph code reaches the client only through the dynamic import (TC-227-02, and the local TC-227-01).
  - D-41 is limited to the three upstream classes. Other report errors → 500, never a degraded 200. The degraded 200 is `no-store` and not remembered. The response body is never re-serialised (DR-05 of S-221 kept).
  - Labels render as React text or sigma canvas paint, never as markup (TC-227-24).
  - The commit link uses `rel="noopener noreferrer"`.
  - No token, ARN or upstream body reaches the client or the envelope (TC-227-30 envelope test).
- **Test-first:**
  - `5df60c5` (12:37) adds 17 files under `panel/tests` (tests, two fixtures and a generator helper). At that commit `panel/lib/graph`, `panel/components/graph`, `GraphTab.tsx` and `graph-client.ts` do not exist (`git ls-tree` empty), so the new tests could not pass.
  - Implementation followed in `48e5e3f`, `0d2d09a` and `2095aee`.
  - `f54c89d` (harness adjustments, same commit time as the feat commits) is formatting, mock shape and a closure fix in the bundle scan. No assertion was weakened.
  - `graph-deps.test.ts` (exact pins) and `layout-worker.test.ts` (real worker) arrived after the implementation, in `619d40b`.
- **Scope:** nothing outside S-227's files and docs, apart from the DR-04 pins.
  - `ArtifactState` gained an optional `onRetry`, needed for the browser Retry.
  - `graphology-types` was added as a dev dependency.
  - No new runtime dependency beyond the three allowed.
- **Quality gates (this audit, local, `2868bcb`):**
  - `lint`, `format:check` and `typecheck` passed; `validate` reached `test`.
  - `test`: 89 failures in 26 files, all under `tests/integration/**`. They come from this machine's local Supabase (`SupabaseConfigError`, pg client) and none of those files is in the diff.
  - `audit`: OK.
  - CI is the reference run: red at HEAD for DR-01 only.
- **Documentation structure:** not run. This repository has no `core/checks` module (`git grep checkDocsStructure` finds only agent prompts and old reports). No `docs/runbooks/` file changed.
- **Vocabulary conformance:** the canonical `checkExportedIdentifiers` is not available here (no `core/checks`). As a non-canonical substitute, this audit checked the 58 new exported identifiers by hand against the glossary's forbidden synonyms ("doc snapshot", "synced doc", "wiki", "handbook", "portal docs", "knowledge graph", "code map"). 0 hits. Advisory; never blocking (D-63).
- **Runbook coverage (FR-49b):** not triggered. There are no configuration, environment, tooling, credential or data steps, and no script or workflow change.
- **Roadmap:** no mismatch. The Wave C row is `In progress`, and S-228 and S-229 are still open.
- **Docs accuracy:**
  - The tech.md 1.78 additions match the code: D-41/G-31, the log-level sentence (`[graph]` info with `REPORT_UPSTREAM`; error-level `[github-token]` from `app-token.ts`), the on-demand tab, `MultiUndirectedGraph` and self-loops. Older §16 front-end pins (`next`, `react`, `ajv`, `playwright`) still disagree with `panel/package.json`; that predates S-227 and ADR-015 flags it.
  - DESIGN.md 1.27 matches `tokens.css` and the component behaviour.
  - ADR-015 has one false statement (DR-08).
- **GitHub publication:** skipped per caller instruction (do not post). The report is in this branch at `workstream/fidelity-report-repo-knowledge-S-227.md`, which PR #570's Files tab shows.

## 5. Recommendations

| ID | Next step |
| -- | --------- |
| DR-01 | `developer`/`qa-engineer` fix: explicit per-test timeout on RT-09 (or a lower CI iteration count). Re-run CI and confirm E2E, audit, image build and smoke at the new HEAD before marking the PR ready. The image build may then meet the same Next security-advisory stop seen locally (observation only) |
| DR-02 | `product-engineer` decision: write back to spec §6.2, or `developer` passes the upstream code into `cause` |
| DR-03 | `product-engineer` decision on spec §10 (accept colour + width); confirm visually in S-229 TC-229-21 |
| DR-04 | `product-engineer` spec v1.7 write-back at the Wave C rollup |
| DR-05 | `product-engineer` test plan v1.3 note (iteration count, file name) |
| DR-06 | No action now; S-229 task 4.8 |
| DR-07 | No action now; S-229/S-230. Untick 2.0 or note the open 2.24 child |
| DR-08 | `technical-writer` corrects ADR-015 Consequences and Related |
