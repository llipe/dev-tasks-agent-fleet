# Implementation Plan - Control Tower, Wave B (Tower)

## Changelog

| Version | Date       | Summary                                                                 | Author           |
| ------- | ---------- | ----------------------------------------------------------------------- | ---------------- |
| 1.0     | 2026-12-02 | Initial plan for Wave B: stories S-229–S-234, issues #497–#502, from stories v1.5 and spec v1.4. Wave A (S-219–S-227) is merged to `main` (#538); its deploy, S-228 (#496), is pending. Open Wave A carry-forwards are attached to the stories they affect. | product-engineer |
| 1.1     | 2026-12-02 | Applied the Wave B Design Mode decisions D-80–D-88. 2.6 is removed (D-80). 4.6 is decided: a rejected push does not bump the marker (D-81). The `/DESIGN.md` duration and contrast rules are added to 1.1 (D-82, D-88). Hide rules go in 2.5 (D-85), polling and live edge cases in 4.4 (D-84, D-86), and frozen waiting and the null table in 3.3 (D-83, D-87). Verifier A-47 goes in 1.4, A-48 in 4.2, and A-49 moves render tests to `tests/component/`. | product-engineer |
| 1.2     | 2026-12-03 | Task 1.0 (S-229, #497) implemented: 1.1–1.12 and 1.14–1.17 done; 1.13's manual keyboard walk stays open for the owner. The track components live in `panel/components/tower-track/`, not `components/tower/`, so the dev gallery imports them without changing the S-220 D-4 guard (A-47); the guard test gains a negative self-test and a presentational import allowlist for the new directory. Relevant Files updated. PR #551. | developer |
| 1.3     | 2026-12-03 | S-229 fix round on PR #551, tests only. qa-engineer gap 1: the DESIGN.md contract test no longer requires the newest changelog row to name S-229 (a later story's row would break it); it checks that some row names S-229 and that the track sections exist. Verifier DR-2: the `components/tower-track/` allowlist now walks subfolders, and the throwaway-tree negative test proves a nested disallowed import, an import escaping the folder and a nested `"use server"` file are flagged. | developer |
| 1.4     | 2026-12-03 | Task 2.0 (S-230, #498) implemented: 2.1–2.5, 2.7–2.18 and 2.20–2.23 done (unit and component locally; Layer 2.5 and E2E green in CI on PR #552); 2.19's manual walk stays open for the owner. 2.7 changed: hiding needs a migration (`tower_set_hidden`, D-85), not "none". The page's first render calls the read module through `lib/tower/page-data.ts`. The Wave A next-wave note is removed (A-62). Relevant Files updated. PR #552. | developer |
| 1.5     | 2026-12-03 | Drift write-back from the S-230 audit (DR-2): the infra pass (6.4, 6.6, 6.7, 6.11) also applies S-230's `tower_set_hidden` migration live, with its revert plan recorded first; without it, hide fails in production. S-230 merged via PR #552. | planner |
| 1.6     | 2026-12-03 | Task 3.0 (S-231, #499) implemented: 3.1–3.12 and 3.14–3.17 done (unit and component locally; E2E SC-15/SC-16 green in CI on PR #553); 3.13's one-minute watch stays open for the owner. The pure time functions live in `panel/lib/tower/metrics.ts` beside `format-duration.ts`; the one page clock (`useTowerClock`, 15 s, `useSyncExternalStore`) lives in `TowerClient`, so rows read `ctx.nowMs` and the S-220 D-4 guard is unchanged. Pull requests and workflow agents moved into the issue metrics list, with "none" for an empty list (TC-231-06). No migration. Relevant Files updated. | developer |
| 1.7     | 2026-12-03 | Drift write-back from the S-231 audit: 3.10 reads `< 1m` for a reported zero wait, per D-82, not `0m` (DR-2). S-231 merged via PR #553. | planner |
| 1.8     | 2026-12-03 | Task 4.0 (S-232, #500) implemented: 4.1–4.17 and 4.19–4.22 done (unit and component locally; Layer 2.5 and E2E green in CI on PR #554); 4.18's two-tab manual test stays open for the owner. The migration (`20261203130000_tower_realtime.sql`) is idempotent and publishes only `tower_change_markers`; the migration guard allows exactly that one statement (A-48). The stream answers only once its Realtime channel is subscribed (503 JSON when it cannot), so a page that sees it open cannot miss a change, and its body starts with a `: open` comment so the headers flush at once. The pure parts live in `panel/lib/tower/live.ts` (signal parsing, grouping, the stream/poll state machine) and `panel/lib/tower/stream.ts` (the relay); the read contract gains a Stream section (v1.2, A-56) with no body change. The two tower E2E specs that waited for `networkidle` now wait for the live connection to settle. Relevant Files updated. | developer |
| 1.9     | 2026-12-03 | S-232 (#500) fix round on PR #554 (qa PASS, verifier High/Minor): DR-1 the first stream open reads the list once and refetches only expanded trees whose summary moved (SC-13 holds); DR-5 each stream name lookup is bounded at 5 s and a failure or timeout logs `tower_stream_lookup_failed` with an error name only; DR-6 a 401 stops polling and stream retries and shows the signed-out state (`data-tower-live="signed-out"`); unmount test (no open EventSource, no timers); CT-B-06 test on the read contract's Stream section (contract v1.3 wording); SC-22 waits on the delivered seq and a stable tree-request count instead of a fixed sleep; SN-17 asserts the anon channel reached `SUBSCRIBED`; DR-7 runbook `docs/runbooks/control-tower.md` section 8 (publication check, "Live updates paused", rollback). | developer |
| 1.10    | 2026-12-03 | Task 5.0 (S-233, #501) implemented: 5.1–5.12 and 5.14–5.17 done (unit and component locally; Layer 2.5 and E2E in CI on the S-233 PR); 5.13's manual check (a last push dated 25 hours back) stays open for the owner. The scope is per repository, as spec §10.3 and TC-233-08 have it, kept in the URL as `scope=<owner/name>~all` (Recent is never written; an unknown value or a repository named twice reads as Recent). The stale body is a `data-stale` wrapper (`display: contents`) that redefines `--color-text` and `--faint` as `--muted`, so `.metricValue` follows (S-231 DR-4); the head and the settings row are not dimmed; an empty state wins over a `stale` flag. The header's "N repositories · M stale" moved from `page.tsx` into `TowerClient`, so it follows live reads (S-232 DR-4). The #541 `rejected_since` fallback was already rendered by Wave A; S-233 adds its named tests (TC-233-12, -13, -14, SC-30). E2E backdates `last_accepted_at` by SQL only (A-58). No migration. `/DESIGN.md` v1.20; runbook §5 gains the live-stale note and the scope. | developer |
| 1.11    | 2026-12-03 | S-233 (#501) fix round on PR #555 (qa PASS, verifier High, one Major). DR-1: a quiet page now sees a repository go stale. `TowerClient` reads the list again one second after the earliest threshold crossing the summaries allow (`towerStaleCheckDelayMs` in `lib/tower/live.ts`; at least 1 s, at most 24 h, 30 s when the browser's clock is already past the crossing), and every 10 minutes. Both timers stop on unmount, when signed out, and without EventSource. The server's flag still decides (TC-233-05). DR-2: after a scope change the block shows the loading line or the error, never the previous scope's tree. DR-3: the header and the pill share `towerShowsStale`. `scope` values are capped at 500. Tests: SC-23 includes `rejected_since`; SC-27 waits for the Recent tree and asserts no request after the reload; two-repository, held-read, hide and Retry cases on Everything; `Tower.module.css` added to the colour allow-list. DESIGN v1.21; runbook §5 adjusted. | developer |
| 1.12    | 2026-12-03 | Task 6.0 (S-234, #502), coding half: 6.1–6.3, 6.8–6.10, 6.14 and 6.16–6.19 done (L1 locally; L2.5 and E2E in CI on PR #556). SC-31 is `panel/tests/e2e/tower-wave-b.spec.ts`, one test over three repositories. The timing report (`panel/tests/integration/tower-timing.test.ts`, seed 234003) reports p50/p95 against spec §11 and asserts only a 5x regression ceiling, since spec §11 reports and does not gate; first CI run: event p95 15.3 ms, 200-issue snapshot p95 705.4 ms, 500-issue tree read p95 56.8 ms, all within. 6.16: EC-62 is a Layer 2.5 case (`tower-rollout-order.test.ts`); it observed that without the publication the stream opens and stays silent (no "Live updates paused", no 30 s poll; the page catches up on reload and at the 10-minute re-read), which contradicts EC-62's and MV-234-10's expected "page polls"; the runbook states the observed behaviour. EC-63 is documented in runbook §10. `scripts/verify-panel-auth.sh` needs `flyctl` and a deployed panel, so it runs in the infra pass (MV-234-06); its parser tests ran. Deferred, not done: 6.4, 6.6, 6.7, 6.11, 6.12, 6.15 (infra pass, `infra-engineer`) and 6.5, 6.13 (`docs/roadmap.md`, planner). | developer |
| 1.13    | 2026-12-03 | S-234 (#502) fix round on PR #556 (qa PASS, verifier High, one Major). DR-1 (an S-232 behaviour fixed here): the stream relay (`panel/lib/tower/stream.ts`, route `panel/app/api/tower/stream/route.ts`) now answers 200 only after `SUBSCRIBED` **and** Realtime's postgres_changes `system` confirmation; a `system` error is `CHANNEL_ERROR` and no confirmation within 10 s is `SUBSCRIBE_TIMEOUT`, both the existing 503 path, so with no publication the page shows "Live updates paused" and polls (EC-62 now expects the refusal, as the test plan did). Both Layer 2.5 suites restore a publication left dropped by an interrupted run. Docs: runbook §8, §10 (migrations before the deploy; Fly concurrency, DR-10), the rollback entries and the Unhide error text (DR-5); `docs/tech.md` stream, fallback, stale and signed-out lines (DR-4); the header comment of `20261203130000_tower_realtime.sql` (no SQL change). Tests: SC-31 scopes issue 917 to the Ops console no-wave group and asserts Wave 1's "1 of 1 issues shipped"; the timing ceiling comment states the multiples of the CI baseline. The `live-tail` Scenario 3 race is #557. | developer |
| 1.14    | 2026-12-03 | Phase 5 (planner): 6.5 and 6.13 done — `docs/roadmap.md` Wave B row set to In progress in the consolidated PR. 6.16's note matches the fixed stream (W-2, PRD-level audit). The live infra items (6.4, 6.6, 6.7, 6.11, 6.12, 6.15) stay open for `infra-engineer` after S-228. | planner |

Source: `workstream/user-stories-control-tower.md` v1.5, `workstream/specification-control-tower.md` v1.4, `docs/requirements/prd-control-tower.md` v1.6, `workstream/decisions-control-tower.md` (D-01–D-79). Wave A plan: `workstream/tasks-control-tower-plan.md`.

- **Scope:** Wave B only, selected by the owner. Existing codebase, so there is no Task 0.
- **Order:** 1.0 (S-229) → 2.0 (S-230), then 3.0 (S-231), 4.0 (S-232) and 5.0 (S-233), which depend only on S-230, then 6.0 (S-234).
- **Wave A dependency:** the stories document places S-228 (the Wave A deploy) before S-229. Tasks 1.0–5.0 build and test against the contract fixtures and the local stack, so they do not need it. Task 6.0's deploy **does**: S-228 must be live first.
- **Source of truth for the read contract:** `docs/reference/tower-read-contract.md` and `panel/lib/tower/read.ts` as merged in Wave A. Stories v1.5 and spec v1.4 predate the Wave A implementation, and their write-back is open in [#543](https://github.com/llipe/dev-tasks-agent-fleet/issues/543). Where they disagree with the merged contract, the merged contract wins and the difference goes to #543.
- **Test plan:** `workstream/test-plan-control-tower-wave-b.md` and `workstream/traceability-matrix-control-tower-wave-b.md` (verifier Design Mode). Owner decisions D-80–D-88 resolved its questions Q-1–Q-9. Render tests go in `panel/tests/component/` (jsdom), not `tests/unit/` (A-49).
- **Design:** task 1.0 changes `/DESIGN.md` in the same PR as the components. A `ux-engineer` sketch is recommended before task 1.0 (S-229 dependency note).
- **Integration branch:** `integration/control-tower-wave-b`. One PR per story into it; the owner merges the consolidated PR to `main`.
- **Package tags:** `docs/tech.md` carries no package map, so the bracket names the top-level directory a sub-task changes (`panel`, `supabase`) or `repo root` for `DESIGN.md`, documents and scripts.
- **Seed data:** none. The ingestion contract fixtures (`panel/tests/fixtures/tower/`, Wave A) seed the E2E tests by pushing through the ingest endpoint.
- **Infrastructure:** task 6.0's deploy and live migration are an `infra-engineer` pass, approved per step. `developer` does not run them.

## Relevant Files

- `DESIGN.md`
- `panel/components/tower-track/ResultTrack.tsx`, `NotReported.tsx`, `HierarchyRow.tsx`, `track-names.ts` and their CSS modules (outside the S-220 D-4 guarded `components/tower/`, A-47)
- `panel/components/icons.tsx` (the six track result icons)
- `panel/app/(panel)/dev/gallery/page.tsx`, `TowerTrackDemo.tsx`
- `panel/tests/component/tower-result-track.test.tsx`, `panel/tests/unit/tower-design-contract.test.ts`, `panel/tests/unit/tower-actions.test.ts`
- `panel/app/(panel)/tower/page.tsx`
- `panel/components/tower/RepositoryBlock.tsx`, `PrdRow.tsx`, `WaveRow.tsx`, `IssueRow.tsx`, `TowerTree.tsx`, `HideControl.tsx`, `tree-context.ts`, `TowerTree.module.css`, `RepositoryList.tsx`, `TowerClient.tsx`, `Tower.module.css`
- `panel/app/(panel)/tower/actions.ts` (`hideTowerItem`, `unhideTowerItem`), `panel/lib/domain/tower-hide.ts`, `panel/lib/tower/queries.ts` (`setTowerHidden`, `towerHideStore`)
- `panel/lib/tower/url-state.ts`, `panel/lib/tower/links.ts`, `panel/lib/tower/page-data.ts`, `panel/lib/tower/ui.ts`
- `supabase/migrations/20261203120000_tower_set_hidden.sql`
- `panel/tests/fixtures/tower/valid-snapshot-hierarchy.json`, `docs/reference/tower-ingestion-contract.md`, `docs/reference/tower-read-contract.md`
- `panel/tests/component/tower-rows.test.tsx`, `panel/tests/e2e/tower-hierarchy.spec.ts`, `panel/tests/e2e/fixtures/tower-seed.ts`
- `panel/tests/unit/tower-url-state.test.ts`, `tower-links.test.ts`, `tower-hide.test.ts`, `tower-page-data.test.ts`, `tower-hierarchy-source.test.ts`, `tower-actions.test.ts`, `tower-queries.test.ts`
- `panel/tests/integration/tower-hide.test.ts`, `panel/tests/integration/definer-grants.test.ts`
- `panel/lib/tower/format-duration.ts`, `panel/lib/tower/metrics.ts`, `panel/components/tower/useTowerClock.ts`, `IssueMetrics.tsx`, `WaveMetrics.tsx` (and `IssueRow.tsx`, `WaveRow.tsx`, `TowerClient.tsx`, `TowerTree.module.css` changed by S-231)
- `panel/tests/unit/tower-format-duration.test.ts`, `panel/tests/component/tower-metrics.test.tsx`, `panel/tests/e2e/tower-hierarchy.spec.ts` (SC-15, SC-16), `panel/tests/e2e/fixtures/tower-seed.ts` (`towerEventPush`, `towerTimeAgo`)
- `supabase/migrations/20261203130000_tower_realtime.sql`, `panel/tests/unit/tower-migrations.test.ts` (the A-48 exception), `panel/tests/integration/tower-schema.test.ts` (publication check)
- `panel/app/api/tower/stream/route.ts`, `panel/lib/tower/stream.ts`, `panel/lib/tower/live.ts`, `panel/lib/tower/queries.ts` (`getTowerRepositoryName`), `panel/lib/tower/ui.ts` (live messages)
- `panel/components/tower/useTowerLive.ts` (and `TowerClient.tsx`, `RepositoryBlock.tsx`, `RepositoryList.tsx`, `Tower.module.css` changed by S-232)
- `panel/tests/unit/tower-live.test.ts`, `panel/tests/unit/tower-stream.test.ts`, `panel/tests/component/tower-live.test.tsx`, `panel/tests/component/proxy-gate.test.ts` (SN-14, SN-15), `panel/tests/integration/tower-stream.test.ts`
- `panel/tests/e2e/tower-live.spec.ts`, `panel/tests/e2e/tower-read-auth.spec.ts` (SC-17), `panel/tests/e2e/tower-hierarchy.spec.ts` and `tower-repositories.spec.ts` (no `networkidle`)
- `panel/components/tower/ScopeToggle.tsx` (and `RepositoryBlock.tsx`, `RepositoryList.tsx`, `TowerClient.tsx`, `Tower.module.css`, `TowerTree.module.css` changed by S-233), `panel/app/(panel)/tower/page.tsx`, `page.module.css` (the header stat line moved into `TowerClient`)
- `panel/lib/tower/url-state.ts` (`scope=<owner/name>~all`, `towerScopeOf`, `towerTreeUrl` scope), `panel/lib/tower/page-data.ts` (per-repository scope)
- `panel/tests/e2e/tower-stale-scope.spec.ts`, `panel/tests/e2e/fixtures/tower-seed.ts` (`towerBackdateLastAccepted`)
- `panel/tests/component/tower-stale-scope.test.tsx`, `panel/tests/component/tower-live.test.tsx` (TC-233-11, TC-233-16, live header), `panel/tests/unit/tower-stale-treatment.test.ts`, `panel/tests/unit/tower-url-state.test.ts`, `panel/tests/unit/tower-page-data.test.ts`, `panel/tests/integration/tower-read.test.ts` (TC-233-13, TC-233-14, #541)
- `panel/tests/e2e/tower-*.spec.ts`, `panel/tests/e2e/tower-wave-b.spec.ts` (SC-31), `panel/tests/integration/tower-timing.test.ts` (TC-234-03, -04), `panel/tests/integration/tower-rollout-order.test.ts` (EC-62)
- `panel/lib/tower/stream.ts`, `panel/app/api/tower/stream/route.ts`, `panel/tests/unit/tower-stream.test.ts`, `panel/tests/integration/tower-stream.test.ts` (S-234 DR-1: the postgres_changes confirmation), `supabase/migrations/20261203130000_tower_realtime.sql` (header comment)
- `panel/tests/helpers/tower-timing.ts` (report, verdict, ceiling), `panel/tests/helpers/tower-timing-fixture.ts` (the generated 500-issue fixture), `panel/tests/unit/tower-timing-report.test.ts` (TC-234-05), `panel/tests/unit/tower-e2e-specs.test.ts` (TC-234-02)
- `docs/tech.md`, `docs/product.md`, `docs/runbooks/control-tower.md`, `docs/roadmap.md`
- `infra/changes/<date>-control-tower-wave-b/`

## Tasks

- [ ] 1.0 Implement Story S-229: DESIGN.md contract and components for the stage/step track — [#497](https://github.com/llipe/dev-tasks-agent-fleet/issues/497)

  > Note: As the owner, I want each wave and issue drawn as a track of eight positions whose result I can read at a glance, so that a gap or a failure stands out.

  - [x] 1.1 [repo root, panel] Add the stage/step track section to `/DESIGN.md`: the eight-stage wave track, the eight-step issue track (seven with no wave), result colours and labels, "not reported", and the hierarchy row. Add the duration text to §7.2 (`< 1m`, `1h 0m`, floor) and WCAG 2.1 AA 4.5:1 for dimmed text (D-08, D-09, D-20, D-31, D-82, D-88)
  - [x] 1.2 [repo root, panel] Write the component tests for `ResultTrack`, `NotReported` and `HierarchyRow` before the components
  - [x] 1.3 [repo root, panel] Build `ResultTrack`, `NotReported` and `HierarchyRow` with token-only CSS modules
  - [x] 1.4 [repo root, panel] Add the three components to the dev gallery (`panel/app/(panel)/dev/gallery/`), which stays 404 in production. It must not break or weaken S-226's import guard, which keeps tower actions off dynamic-segment pages (S-220 D-4; verifier A-47): import the presentational components only, never the tower actions
  - [x] 1.5 [repo root, panel] Migration: none. UI only
  - [x] 1.6 [repo root, panel] Verify Acceptance Criterion: `/DESIGN.md` documents the track (node, connector, the five results plus "not reported", gap label, overflow scroll), the collapsible hierarchy row, the stale treatment and the "not reported" value style, with a changelog row.
  - [x] 1.7 [repo root, panel] Verify Acceptance Criterion: `ResultTrack` renders eight nodes from a names list and a cell map, or seven when told to merge the last two.
  - [x] 1.8 [repo root, panel] Verify Acceptance Criterion: Each of `passed`, `failed`, `skipped`, `in_progress`, `pending` and a missing cell renders a distinct icon and text label; no state is distinguishable by color alone.
  - [x] 1.9 [repo root, panel] Verify Acceptance Criterion: A `skipped` node shows its reason; a connector shows its gap label, or nothing when the gap is `null`.
  - [x] 1.10 [repo root, panel] Verify Acceptance Criterion: Every node is keyboard-focusable and exposes name, result and observed time to assistive technology.
  - [x] 1.11 [repo root, panel] Verify Acceptance Criterion: No new color token is added unless `/DESIGN.md` §2.4 cannot express a state, and then it is added there first.
  - [x] 1.12 [repo root, panel] Unit Tests: render each state; seven-node mode; reason and gap label; accessible names
  - [ ] 1.13 [repo root, panel] Manual/UI Testing: a dev route under `/dev` showing every state, at narrow and wide widths, keyboard only — the route is delivered (`/dev/gallery`, "Control Tower track (S-229)", PR #551); the keyboard walk at 390 px and 1440 px (TC-229-19) is open for the owner, as `next dev` does not run in the agent environment
  - [x] 1.14 [repo root, panel] Edge-Case Matrix: all eight missing; very long reason; gap of seconds, days, and `null`
  - [x] 1.15 [repo root, panel] Write this story's cases in the Wave B test plan (`workstream/test-plan-control-tower-wave-b.md`, from `/verifier-design`) before the implementation, and map each acceptance criterion to its case ids in the PR (AC-11, AC-12 (rendering half) → component tests)
  - [x] 1.16 [repo root, panel] Run Tests: `pnpm --filter panel run test:unit`
  - [x] 1.17 [repo root, panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)

- [ ] 2.0 Implement Story S-230: The hierarchy: repository → PRD → wave → issue with rollups — [#498](https://github.com/llipe/dev-tasks-agent-fleet/issues/498)

  > Note: As the owner, I want to open a repository and see its PRDs, their waves and their issues with where each stands, so that I know the state of the work without opening GitHub.

  - [x] 2.1 [panel] Write `panel/tests/e2e/tower-hierarchy.spec.ts`, seeded by pushing the contract fixtures through `POST /api/tower/ingest` (D-09, D-27, D-39, D-44, D-58, D-60, D-73)
  - [x] 2.2 [panel] Build the repository block and the PRD, wave and issue rows on the read contract
  - [x] 2.3 [panel] Add the "No PRD" group after the PRDs and the "No wave" group inside each PRD (D-39)
  - [x] 2.4 [panel] Keep the expanded rows in the URL
  - [x] 2.5 [panel] Add the "hide" action per PRD, wave and issue and the "show hidden" toggle per repository (D-85: each item keeps its own flag, hide and unhide bump the change marker, "show hidden" is kept in the URL, no confirmation). They are Server Actions on the static `/tower` route only, under S-226's import guard (S-220 D-4), and they set or clear `hidden_at` and never delete data
  - [ ] 2.6 [panel] Removed by D-80: read contract v1 carries neither issue `models` nor `pull_requests[].observed_at`, and models belong with Wave C. The token-state indicator waits on [#544](https://github.com/llipe/dev-tasks-agent-fleet/issues/544) and is not in this story unless decided there. Nothing to build
  - [x] 2.7 [panel] Migration: `supabase/migrations/20261203120000_tower_set_hidden.sql` adds `public.tower_set_hidden` (SECURITY DEFINER, service role only), which sets or clears one item's own `hidden_at` and bumps `tower_change_markers` in one transaction (D-85). Rollback: drop the function; no table changes. Applied only locally and in CI
  - [x] 2.8 [panel] Verify Acceptance Criterion: `/tower` renders each repository as a collapsible block with its PRD and issue counts and last-reported time; Wave A's settings remain reachable.
  - [x] 2.9 [panel] Verify Acceptance Criterion: A PRD row shows name, status, waves shipped of total, issues shipped of total, a progress bar and last activity (AC-9).
  - [x] 2.10 [panel] Verify Acceptance Criterion: A wave row shows the eight-stage track, "n of m issues shipped" on Build, and expands to its issues (AC-9, AC-10).
  - [x] 2.11 [panel] Verify Acceptance Criterion: An issue row shows number, title and the eight-step track, or seven when it has no wave (AC-12); Build shows sub-tasks done of total, Fidelity audit shows the drift count, Coverage gate shows its value and reason (AC-11).
  - [x] 2.12 [panel] Verify Acceptance Criterion: Issues with no PRD appear in a "No PRD" group after the PRDs.
  - [x] 2.13 [panel] Verify Acceptance Criterion: Any `null` in the contract renders as "not reported", never as 0, empty or passed (AC-14).
  - [x] 2.14 [panel] Verify Acceptance Criterion: Which rows are expanded is kept in the URL, so a reload keeps the tree open.
  - [x] 2.15 [panel] Verify Acceptance Criterion: Titles and other pushed text render as text; a pull-request link is rendered only for an `https://github.com/` URL.
  - [x] 2.16 [panel] Verify Acceptance Criterion: The first render calls the read module directly and matches the endpoint's shape.
  - [x] 2.17 [panel] Verify Acceptance Criterion: Each PRD, wave and issue row has a "hide" action, and the repository block a "show hidden" toggle; a hidden item stays hidden across pushes until shown again, and hiding never deletes data (FR-28, D-58, D-60).
  - [x] 2.18 [panel] Unit Tests: row components from contract fixtures; URL expansion state
  - [ ] 2.19 [panel] Manual/UI Testing: push the fixtures locally and walk the tree at `/tower` — open for the owner: `next dev` does not run in the implementation environment; SC-09–SC-14 cover the walk in CI
  - [x] 2.20 [panel] Edge-Case Matrix: repository with no PRD; PRD with no wave; wave with no issue; 200 issues in one wave; markup in a title
  - [x] 2.21 [panel] Write this story's cases in the Wave B test plan (`workstream/test-plan-control-tower-wave-b.md`, from `/verifier-design`) before the implementation, and map each acceptance criterion to its case ids in the PR (AC-9, AC-10, AC-11, AC-12, AC-14 → `tower-hierarchy.spec.ts` and component tests)
  - [x] 2.22 [panel] Run Tests: `pnpm --filter panel run test:unit`, `pnpm --filter panel run test:e2e`
  - [x] 2.23 [panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)

- [ ] 3.0 Implement Story S-231: Times and counts on issue and wave rows — [#499](https://github.com/llipe/dev-tasks-agent-fleet/issues/499)

  > Note: As the owner, I want each issue to show how long each step took, how long it has waited on me and how often a gate was repeated, so that I can see where the process loses time.

  - [x] 3.1 [panel] Write the formatting and clock tests (`tests/unit/tower-format-duration.test.ts`; `tests/component/tower-metrics.test.tsx`, which needs jsdom, verifier A-49) before the code (D-13, D-34, D-43, D-46)
  - [x] 3.2 [panel] Implement `panel/lib/tower/format-duration.ts` and `useTowerClock`
  - [x] 3.3 [panel] Show the metrics on issue and wave rows: time per step, elapsed, waiting on you, rework, pull requests and events, and the wave rollups. Waiting stops at `shipped_at` (D-87). Empty values render per the null table (D-83)
  - [x] 3.4 [panel] Migration: none. UI only
  - [x] 3.5 [panel] Verify Acceptance Criterion: Each connector between two steps shows the gap from the contract, formatted (`< 1m`, `16m`, `9h 35m`, `3d 4h`).
  - [x] 3.6 [panel] Verify Acceptance Criterion: An issue row shows elapsed, waiting on you, rework, pull requests as links, event count and workflow agents as tags.
  - [x] 3.7 [panel] Verify Acceptance Criterion: A wave row shows elapsed, blocked count, the age of its oldest open issue, and its rework and pull-request totals.
  - [x] 3.8 [panel] Verify Acceptance Criterion: Elapsed on an open issue, and waiting on an issue currently blocked, advance in the browser without a refetch, at least every 30 seconds.
  - [x] 3.9 [panel] Verify Acceptance Criterion: Rework 2 is shown for an issue with one failed gate and one audit with drift (AC-13).
  - [x] 3.10 [panel] Verify Acceptance Criterion: Waiting on you reads "not reported" when no block was ever reported, and a duration (which may be `< 1m`, D-82) when one was (AC-14).
  - [x] 3.11 [panel] Verify Acceptance Criterion: A shipped issue shows its final elapsed time and does not tick.
  - [x] 3.12 [panel] Unit Tests: duration formatting; ticking from an anchor with a fake clock; "not reported" versus zero
  - [ ] 3.13 [panel] Manual/UI Testing: watch an open issue for a minute — open for the owner: `next dev` does not run in the implementation environment; TC-231-10, -11, -13 cover the ticking with fake timers
  - [x] 3.14 [panel] Edge-Case Matrix: gap of 0 seconds; negative gap arrives as `null`; issue blocked now; 30-day elapsed; tab hidden then shown
  - [x] 3.15 [panel] Write this story's cases in the Wave B test plan (`workstream/test-plan-control-tower-wave-b.md`, from `/verifier-design`) before the implementation, and map each acceptance criterion to its case ids in the PR (AC-13, AC-14 → component tests and `tower-hierarchy.spec.ts`)
  - [x] 3.16 [panel] Run Tests: `pnpm --filter panel run test:unit`, `pnpm --filter panel run test:e2e`
  - [x] 3.17 [panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)

- [ ] 4.0 Implement Story S-232: Live updates: change-marker stream, refetch, polling fallback — [#500](https://github.com/llipe/dev-tasks-agent-fleet/issues/500)

  > Note: As the owner, I want the page to change when a push arrives without reloading it, so that I can leave it open while a crew works.

  - [x] 4.1 [supabase, panel] Write the unit tests for change grouping and the polling fallback (`tower-live.test.ts`) first (D-12, D-14, D-24, D-27)
  - [x] 4.2 [supabase, panel] Write the migration that adds `tower_change_markers` (and no other tower table) to the `supabase_realtime` publication. Give `tower-migrations.test.ts` a narrow exception for that one `alter publication` statement, without loosening the rest of the guard (verifier A-48)
  - [x] 4.3 [supabase, panel] Implement the stream route `GET /api/tower/stream` behind the panel login, with route segment config inline
  - [x] 4.4 [supabase, panel] Implement `useTowerLive` and wire it to the page: a marker change triggers a read-contract refetch of that repository only; without Realtime it falls back to polling, which refetches the expanded trees whose summary changed (D-84). Live edge cases as D-86
  - [x] 4.5 [supabase, panel] Write `panel/tests/e2e/tower-live.spec.ts`
  - [x] 4.6 [supabase, panel] A rejected push does not bump `tower_change_markers` (D-81, PE-9). Rejection counters and `rejected_since` update on the next refetch. Assert it in `tower-live.test.ts`
  - [x] 4.7 [supabase, panel] Migration: record rollback and impact notes in the PR (remove the table from the publication; the page falls back to polling)
  - [x] 4.8 [supabase, panel] Migration: apply locally with `supabase db reset` and verify that `pg_publication_tables` lists `tower_change_markers` only. The live apply is task 6.0, after explicit owner confirmation
  - [x] 4.9 [supabase, panel] Verify Acceptance Criterion: `tower_change_markers` is added to the Realtime publication; no other tower table is.
  - [x] 4.10 [supabase, panel] Verify Acceptance Criterion: `GET /api/tower/stream` is a `text/event-stream` that emits `changed` with `{ repository, seq }` after an accepted push and a heartbeat every 25 seconds; unauthenticated it returns 401.
  - [x] 4.11 [supabase, panel] Verify Acceptance Criterion: With `/tower` open, an accepted push for a visible repository changes its block without a reload (AC-15).
  - [x] 4.12 [supabase, panel] Verify Acceptance Criterion: Several signals inside one second cause one refetch per repository.
  - [x] 4.13 [supabase, panel] Verify Acceptance Criterion: A refetch failure keeps the last good data and marks the block with an error and its time.
  - [x] 4.14 [supabase, panel] Verify Acceptance Criterion: When the stream errors, the page shows "live updates paused", polls every 30 seconds, and resumes the stream when it can.
  - [x] 4.15 [supabase, panel] Verify Acceptance Criterion: The stream carries no tower content, only the repository name and a counter.
  - [x] 4.16 [supabase, panel] Unit Tests: signal grouping; fallback state machine with a fake `EventSource`
  - [x] 4.17 [supabase, panel] Integration Tests: an accepted push bumps the marker (already in S-222); stream 401
  - [ ] 4.18 [supabase, panel] Manual/UI Testing: two browser tabs and `curl` pushes
  - [x] 4.19 [supabase, panel] Edge-Case Matrix: stream drops mid-refetch; push for a collapsed repository; push for a repository registered after page load; 50 pushes in one second
  - [x] 4.20 [supabase, panel] Write this story's cases in the Wave B test plan (`workstream/test-plan-control-tower-wave-b.md`, from `/verifier-design`) before the implementation, and map each acceptance criterion to its case ids in the PR (AC-15 → `tower-live.spec.ts`)
  - [x] 4.21 [supabase, panel] Run Tests: `pnpm --filter panel run test:unit`, `pnpm --filter panel run test:e2e`
  - [x] 4.22 [supabase, panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)

- [ ] 5.0 Implement Story S-233: Stale repositories and the Recent / Everything scope — [#501](https://github.com/llipe/dev-tasks-agent-fleet/issues/501)

  > Note: As the owner, I want a repository that has gone quiet to be marked stale, and finished work to stay out of my way unless I ask for it, so that I trust what is on screen and it stays readable.

  - [x] 5.1 [panel] Write `panel/tests/e2e/tower-stale-scope.spec.ts` first (D-14, D-15, D-29, D-35, D-44)
  - [x] 5.2 [panel] Show the stale treatment on a repository whose last accepted push is older than its threshold (panel default, or the repository's override), driven by `last_accepted_at` only (D-35)
  - [x] 5.3 [panel] Add the Recent / Everything scope control and keep it in the URL
  - [x] 5.4 [panel] Carry-forward from Wave A (S-225 D-5, [#541](https://github.com/llipe/dev-tasks-agent-fleet/issues/541)): render the `rejected_since` fallback for a repository that never had a push accepted, as the read contract documents it
  - [x] 5.5 [panel] Migration: none. UI only
  - [x] 5.6 [panel] Verify Acceptance Criterion: A repository the contract marks `stale` shows a "stale" pill and its last-reported time, and its body is dimmed but readable and expandable (AC-16).
  - [x] 5.7 [panel] Verify Acceptance Criterion: A repository with no open work is never shown stale (AC-17).
  - [x] 5.8 [panel] Verify Acceptance Criterion: The scope control defaults to Recent and offers Everything; the choice is in the URL and survives a reload.
  - [x] 5.9 [panel] Verify Acceptance Criterion: With Recent, an issue shipped more than 14 days ago is hidden; with Everything it is shown with its times and counts (AC-18).
  - [x] 5.10 [panel] Verify Acceptance Criterion: A live refetch keeps the selected scope.
  - [x] 5.11 [panel] Unit Tests: stale rendering; scope in URL
  - [x] 5.12 [panel] Integration Tests: covered by S-225
  - [ ] 5.13 [panel] Manual/UI Testing: date a fixture's last push 25 hours back
  - [x] 5.14 [panel] Edge-Case Matrix: stale and never pushed (empty state wins); stale with Everything; override threshold of 1 hour
  - [x] 5.15 [panel] Write this story's cases in the Wave B test plan (`workstream/test-plan-control-tower-wave-b.md`, from `/verifier-design`) before the implementation, and map each acceptance criterion to its case ids in the PR (AC-16, AC-17, AC-18 → `tower-stale-scope.spec.ts`)
  - [x] 5.16 [panel] Run Tests: `pnpm --filter panel run test:unit`, `pnpm --filter panel run test:e2e`
  - [x] 5.17 [panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)

- [ ] 6.0 Implement Story S-234: Wave B close: full E2E pass, documentation, live deploy — [#502](https://github.com/llipe/dev-tasks-agent-fleet/issues/502)

  > Note: As the owner, I want Wave B verified end to end and live, with the documents current, so that the Control Tower is usable on real work as soon as the CLI can sync.

  - [x] 6.1 [panel, repo root] Write the consolidated E2E scenario across `tower-*.spec.ts` (D-30, D-53)
  - [x] 6.2 [panel, repo root] Run the timing report on a generated 500-issue fixture (`panel/tests/integration/tower-timing.test.ts`)
  - [x] 6.3 [panel, repo root] Update `docs/tech.md`, `docs/product.md` and `docs/runbooks/control-tower.md` for Wave B
  - [ ] 6.4 [panel, repo root] Infra pass with `infra-engineer`, approved per step: apply S-230's `tower_set_hidden` migration and S-232's publication migration, and deploy the panel through a `panel-v*` release that the owner publishes. `developer` does not run it — **Deferred to the infra pass** (`infra-engineer`, after the consolidated PR merges and S-228 is live); not done by `developer`
  - [x] 6.5 [panel, repo root] Update the Wave B row in `docs/roadmap.md` — **Deferred to the planner** (consolidated PR); not done
  - [ ] 6.6 [panel, repo root] Migration: request explicit owner confirmation before the live `db push` of S-230's `tower_set_hidden` migration and S-232's publication migration; record the revert plan for both first (D-53; `drop function public.tower_set_hidden(uuid, text, text, text, integer, boolean);`) — **Deferred to the infra pass**; not done
  - [ ] 6.7 [panel, repo root] Migration: verify the applied state on the live project (`pg_publication_tables`; `public.tower_set_hidden` exists and is executable by `service_role` only) — **Deferred to the infra pass**; not done (runbook §10 has the read-only checks)
  - [x] 6.8 [panel, repo root] Verify Acceptance Criterion: The E2E suite covers, in one seeded scenario, AC-9 to AC-12, AC-14 to AC-18 and AC-23, and is green in CI.
  - [x] 6.9 [panel, repo root] Verify Acceptance Criterion: The integration suite reports the measured ingest and tree-read timings against the targets of spec §11.
  - [x] 6.10 [panel, repo root] Verify Acceptance Criterion: `docs/tech.md`, `docs/product.md` and `docs/runbooks/control-tower.md` describe the hierarchy page, the stream and the fallback.
  - [ ] 6.11 [panel, repo root] Verify Acceptance Criterion: The `tower_set_hidden` and publication migrations are applied live after owner confirmation, the panel is deployed and the release gate passes. — **Deferred to the infra pass**; not done
  - [ ] 6.12 [panel, repo root] Verify Acceptance Criterion: On the live panel, a hand-made snapshot renders as a hierarchy and a following event changes it without a reload. — **Deferred to the infra pass**; not done
  - [x] 6.13 [panel, repo root] Verify Acceptance Criterion: `docs/roadmap.md` Wave B row is updated in the consolidated PR. — **Deferred to the planner** (consolidated PR); not done
  - [x] 6.14 [panel, repo root] Integration Tests: the timing report on a generated 500-issue fixture
  - [ ] 6.15 [panel, repo root] Manual/UI Testing: the live proof above — **Deferred to the infra pass**; not done
  - [x] 6.16 [panel, repo root] Edge-Case Matrix: deploy before the publication migration (page polls; acceptable); migration before deploy (no effect) — EC-62 as a Layer 2.5 case (`tower-rollout-order.test.ts`; since the S-234 DR-1 fix the stream answers 503 without the publication, so the page shows "Live updates paused" and polls); EC-63 documented in runbook §10
  - [x] 6.17 [panel, repo root] Write this story's cases in the Wave B test plan (`workstream/test-plan-control-tower-wave-b.md`, from `/verifier-design`) before the implementation, and map each acceptance criterion to its case ids in the PR (the AC list above → `tower-*.spec.ts`) — the cases were written by `/verifier-design` (test plan §3.6); the mapping is in PR #556
  - [x] 6.18 [panel, repo root] Run Tests: `pnpm --filter panel run validate`, `pnpm --filter panel run test:e2e`, `scripts/verify-panel-auth.sh` — `validate` pieces run as separate scripts locally (Node 22) and in CI; `test:e2e` in CI; `scripts/verify-panel-auth.sh` needs `flyctl` and the deployed panel, so it runs in the infra pass (MV-234-06); its parser tests (`vitest --project unit panel-auth-check`) ran
  - [x] 6.19 [panel, repo root] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)

## Decisions Consumed

| ID   | Decision (short form) |
| ---- | --------------------- |
| D-08 | Issue pipeline of eight steps with five possible results |
| D-09 | Wave ladder of eight stages recorded per stage; the PRD is a rollup; issues without a PRD group under "No PRD" |
| D-12 | Embedding is out of scope; one documented read contract is kept |
| D-13 | Metrics: time per step, elapsed, waiting on the owner, rework, PRs, events, cost; unreported is never zero |
| D-14 | Live updates, last-reported time, stale flag after 24 hours with open work |
| D-15 | Summaries kept permanently; raw events pruned 90 days after ship; default view is open work plus 14 days |
| D-20 | The CLI sends results with evidence; the panel computes times, rework and rollups |
| D-24 | Change-marker signal, then a refetch through the read contract; polling fallback |
| D-27 | Read contract as HTTP endpoints computed by one server module the page also calls |
| D-29 | Panel-wide stale threshold with an optional per-repository override |
| D-30 | Wave A ships visible with registration and tokens; additive migrations; infra pass and runbook |
| D-31 | Seven specification terms; "result", not "status"; `tower` prefix |
| D-34 | Rework and waiting recomputed from a time-ordered observation log |
| D-35 | Only accepted pushes keep a repository fresh; rejected-since shown |
| D-39 | `Prd.no_wave_issues` group, counted in PRD rollups |
| D-43 | Only a `block_cleared` event, or a default-branch snapshot newer by `content_observed_at` that no longer reports the block; the interval closes at that snapshot's `content_observed_at`. |
| D-44 | Rollups always count every non-removed child, whatever the scope. |
| D-46 | `pull_request_linked` carries `observed_at`. |
| D-53 | Extensions (`pg_cron`, Realtime) before the migration push; function execute privileges after it. |
| D-58 | Snapshots never remove items (supersedes D-32) |
| D-60 | Abandoned items hidden by hand (`hidden_at`), excluded unless `show_hidden` |
| D-73 | `buildRepositoryTree` and the tree endpoint take `show_hidden` (`true` or `false`, default `false`; any other value is 400). |
| D-80 | Dropped. |
| D-81 | No. |
| D-82 | `< 1m` for 0–59 seconds everywhere. |
| D-83 | As the per-field table in `workstream/test-plan-control-tower-wave-b.md` §1. |
| D-84 | It polls the list endpoint and refetches the tree of each expanded repository whose summary changed. |
| D-85 | Each item keeps its own `hidden_at`, so unhiding a parent does not unhide a child that was hidden separately. |
| D-86 | A push for a collapsed repository updates its header only. |
| D-87 | No. |
| D-88 | WCAG 2.1 AA, 4.5:1 for dimmed text, recorded in `/DESIGN.md` by S-229. |
