# Planner State: control-tower-wave-b

## Run Info

- Task source: `workstream/tasks-control-tower-wave-b-plan.md` (v1.1), tasks 1.0–6.0 (S-229–S-234). Task 6.0's infra pass (live migration of S-232's publication change, panel deploy) is excluded: an `infra-engineer` pass after the consolidated PR merges, blocked on S-228 (#496).
- Integration branch: `integration/control-tower-wave-b` (from `main` at 82d9a3f)
- Repository: llipe/dev-tasks-agent-fleet
- Roadmap row: `prd-control-tower` — Wave B — Tower (In progress)
- Test plan: `workstream/test-plan-control-tower-wave-b.md` (v1.1); matrix `workstream/traceability-matrix-control-tower-wave-b.md` (v1.1); decision log `workstream/decisions-control-tower.md` (D-01–D-88)
- Started: 2026-12-03
- Last updated: 2026-12-03 (Phase 5 complete; consolidated PR to main)

## Story Status

| Sequence | Story ID | Issue # | Status | PR | Branch |
| --- | --- | --- | --- | --- | --- |
| 1 | S-229 | #497 | ✅ Merged | #551 | story/S-229-track-components |
| 2 | S-230 | #498 | ✅ Merged | #552 | story/S-230-tower-hierarchy |
| 3 | S-231 | #499 | ✅ Merged | #553 | story/S-231-tower-metrics |
| 4 | S-232 | #500 | ✅ Merged | #554 | story/S-232-tower-live |
| 5 | S-233 | #501 | ✅ Merged | #555 | story/S-233-tower-stale-scope |
| 6 | S-234 | #502 | ✅ Merged (coding half) | #556 | story/S-234-wave-b-close |

## Current Position

- Next: Phase 5 (rollups, technical-writer, roadmap, consolidated PR)
- Last merged PR: #556 (merge commit e0df6d4)
- Integration branch HEAD: e0df6d4

## Decisions Log

- 2026-12-03: The owner approved the execution plan and the integration and story branches. S-234 runs its coding half only: the full E2E pass, the timing report and the docs. Its infra pass and S-232's live migration go to `infra-engineer` after the consolidated PR merges and S-228 is live. The `/ux-engineer` sketch is skipped. S-229's PR is where the owner reviews the visual contract.
- 2026-12-03: Environment constraints carried from Wave A. There is no Docker or Supabase CLI locally, so L2.5 and E2E tests run in CI only and a story merges only on green CI. GitHub access is `gh api` REST only. memo-cli is unavailable, so memo fields are `skipped(memo-unavailable)`.
- 2026-12-03: Carry-forwards into the handoffs:
  - A-58: E2E pushes use a fresh `sent_at`, because the fixture dates fail the 30-day replay window from 2026-12-26.
  - A-47: the S-226 import guard stays intact.
  - A-48: the migration guard gets a narrow exception for `alter publication`.
  - The merged read contract is the source of truth.
- 2026-12-03: S-229 merged via PR #551 at f175741 (head 7751521).
  - First round (05b5145): coverage_gate PASS; verifier High / Minor.
  - Sent back for two test-only fixes. TC-229-02 depended on which DESIGN.md changelog row is newest, so a later row would break it (qa gap 1). The `tower-track/` allowlist did not recurse (verifier DR-2). Both fixed.
  - A-47 resolved: the presentational components live in `panel/components/tower-track/`, outside the guarded `components/tower/`. The D-4 guard regex is unchanged; an allowlist and a negative self-test were added.
  - CI 11/11, no re-run. memo: skipped(memo-unavailable).
- 2026-12-03: Carry-forward from S-229:
  - To S-230/S-231/S-233: import the track components from `@/components/tower-track/`. `ResultTrack` takes preformatted gap labels; S-231's `format-duration.ts` must produce the DESIGN §7.2 form (D-82). Stale dimming recolours text to `--muted`, never `opacity` (DESIGN §3.14).
  - To product-engineer (#543): DR-1, the story file list names `components/tower/`; DR-3, TC-229-02's changelog-order wording.
  - Owner: TC-229-19 keyboard walk in `/dev/gallery`.
- 2026-12-03: S-230 merged via PR #552 at d205e1e (head e441e95).
  - First round (f303318): coverage_gate PASS; verifier High / Minor, 10/10 acceptance criteria.
  - One fix round (e441e95): DR-6, a hide that raced an in-flight tree read lost its refetch; fixed with a reproducing component test. Test-only adds from qa: cross-repository wave hide, other repository's marker unchanged, direct `tower_set_hidden` invalid_target, RT-17 rewritten without the copied oracle.
  - Accepted deviations: new migration `public.tower_set_hidden` (DR-1, applied locally and in CI only); first render through `lib/tower/page-data.ts` (DR-3); a parent-hidden child shows the tag without Unhide (DR-5).
  - Drift written back on the integration branch: DR-2, the task 6.0 infra pass now also applies `tower_set_hidden` live with its revert plan (task list v1.5); DR-3, TC-230-27 wording (test plan v1.2).
  - CI 11/11. memo: skipped(memo-unavailable).
- 2026-12-03: Carry-forward from S-230:
  - To S-231: elapsed/waiting times, the "no open issue" rollup (S-231 part of TC-230-20) and gap labels into `ResultTrack` are yours; the tree rows already exist in `components/tower/`.
  - To S-232: TC-230-42's "one changed frame follows" needs the stream; hide/unhide already bump the marker. The live migration set is now two: `tower_set_hidden` and the publication migration.
  - To S-233: scope is fixed to "recent"; the toggle must keep the `open=`/`show_hidden=` URL state.
  - To product-engineer (#543): DR-5, an optional `hidden_self` field in read contract v2.
  - Owner: task 2.19 manual walk of `/tower` (DR-7).
- 2026-12-03: S-231 merged via PR #553 at 9ec868b (head c01cbed).
  - First round (5b3bb7e): coverage_gate PASS; verifier High / Minor, 7/7 acceptance criteria.
  - One fix round: an unparsable `shipped_at` now renders "not reported" and does not tick (test-first); TC-231-10 asserts no `router.refresh` or action call while ticking; TC-231-08b shows wave times ticking; DR-3 comment, DR-5 SC-16 regex. CI 11/11 after one re-run of the panel job (Playwright `EADDRINUSE` port collision, no code change).
  - Accepted deviations: `lib/tower/metrics.ts` and `tests/helpers/tower-tree.ts`; PRs and agents in the metrics list with "none"; 15 s clock that also drives "Last reported".
  - Drift written back: DR-2, `0m` → `< 1m` in task 3.10, the matrix and the test plan.
  - memo: skipped(memo-unavailable).
- 2026-12-03: Carry-forward from S-231:
  - To S-232: the page clock lives in `TowerClient` (`useTowerClock`); a refetch triggered by the stream must not reset it. The "Last reported" time ticks client-side, but the `stale` pill is server-computed until the summary is read again.
  - To S-233: DR-4, `.metricValue` (`TowerTree.module.css`) sets `color: var(--color-text)`, so the stale body's `--muted` recolour (DESIGN §3.14) must reach the metric values explicitly.
  - Owner: task 3.13 one-minute watch (DR-6).
- 2026-12-03: S-232 merged via PR #554 at 402cb96 (head ec081bf).
  - First round (62f9fc2): coverage_gate PASS; verifier High / Minor, 7/7 acceptance criteria. CI runs the full local Supabase stack, so Layer 2.5 and E2E exercise real Realtime.
  - One fix round: DR-1 first-open catch-up; DR-5 5 s bounded name lookup, logged without names; DR-6 a 401 stops polling and retries (signed-out state); CT-B-06 contract test; SC-22 deterministic wait; SN-17 subscribed assertion; unmount cleanup test; DR-7 runbook §8. Read contract v1.3 (Stream section; no field change). CI 11/11, no re-run.
  - Accepted deviations: 503 when Realtime cannot subscribe and an initial `: open` comment; `role="status"` refresh error; `networkidle` waits replaced by `[data-tower-live]`; S-219 publication check now expects exactly `tower_change_markers`.
  - Migration `20261203130000_tower_realtime.sql` applied in CI only.
  - memo: skipped(memo-unavailable).
- 2026-12-03: Carry-forward from S-232:
  - To S-233: the page header "N repositories · M stale" is server-rendered and not live (DR-4); S-233 owns stale, so make it follow the live list or record why not. DR-4 from S-231 (`.metricValue` colour under stale dimming) still applies. Waits in E2E use `[data-tower-live]`, never `networkidle`.
  - To S-234 (infra pass): live migrations are `20261203120000_tower_set_hidden.sql` and `20261203130000_tower_realtime.sql`; revert notes are in each file and in runbook §8. Fly concurrency: one request per open tab (DR-6 note).
  - Owner: task 4.18 two-tab manual test.
- 2026-12-03: S-233 merged via PR #555 at 9001975 (head be1ef16).
  - First round (a43a924): coverage_gate PASS (rests on mapping + CI; the qa local re-run was denied by the permission system); verifier High with one Major drift (DR-1: an open page never turned a quiet repository stale).
  - One fix round: DR-1 list re-read scheduled at the earliest threshold crossing (+1 s, clamped 1 s–24 h; 30 s if already past) and every 10 minutes, stale decision stays on the server; DR-2 no old-scope tree after a scope change; DR-3 header count uses the pill's rule; `scope` capped at 500; SC-27 deterministic; two-repository and in-flight scope tests; SC-23 covers `rejected_since` contrast; hide/retry with Everything. CI 11/11, no re-run.
  - Closed carry-forwards: S-231 DR-4 (metric values dim) and S-232 DR-4 (header count live). #541's fallback has named tests; the issue stays open.
  - Drift written back: DR-4, SC-27 wording (test plan v1.4).
  - memo: skipped(memo-unavailable).
- 2026-12-03: Carry-forward to S-234:
  - Docs (6.3): `docs/tech.md`, `docs/product.md`, runbook — stream, polling fallback, signed-out stop, stale re-read timers (only while live updates are on), scope URL syntax `scope=<owner/name>~all`.
  - Infra pass (not run by the developer): live migrations `20261203120000_tower_set_hidden.sql` and `20261203130000_tower_realtime.sql`, after S-228.
  - Owner: task 5.13 manual stale check.
- 2026-12-03: S-234 coding half merged via PR #556 at e0df6d4 (head 7a8d2b1).
  - First round (c1b0a33): CI red only on `live-tail.spec.ts` Scenario 3, a pre-existing race in `panel/lib/sse/relay.ts` on `main` (events between the backlog read and the subscription are lost); filed as #557, one job re-run, not fixed in Wave B scope. coverage_gate PASS; verifier High with one Major drift.
  - DR-1 (Major) fixed: the tower stream answers 200 only after `SUBSCRIBED` and Realtime's postgres_changes confirmation; otherwise 503, so the page pauses and polls. Covers deploy-before-migration, the publication rollback and later Realtime failures. EC-62 asserts the 503 on the real stack.
  - Other fixes: runbook (migrations before deploy, Unhide error text, Fly concurrency), `docs/tech.md` corrections, publication self-heal in Layer 2.5, SC-31 scoping and Wave 1 rollup, timing ceiling comment.
  - Timings (CI p95): event 9.4 ms / 300 ms; snapshot 709 ms / 1 s; tree read 38 ms / 500 ms.
  - Drift written back: DR-6 and DR-9 (test plan v1.5).
  - Hygiene: a subagent created a detached worktree inside the repo at `origin/story/S-234-wave-b-close/`; it was clean and was removed.
  - Deferred to the infra pass: 6.4, 6.6, 6.7, 6.11, 6.12, 6.15 and `scripts/verify-panel-auth.sh` (MV-234-06). 6.5/6.13 (roadmap) in the consolidated PR.
  - memo: skipped(memo-unavailable).
- 2026-12-03: Phase 5.
  - qa-engineer PRD-scope rollup: coverage_gate PASS; all 168 automated case ids in real tests at their planned layer; no Wave A regressions; D-4 guard byte-identical to `main`.
  - verifier PRD-level rollup: fidelity High, highest drift Minor, no code blocker (`workstream/fidelity-report-control-tower-wave-b.md`). W-1 (tech.md rollout order) fixed by technical-writer; W-2 (task 6.16 note) and W-8 (roadmap) fixed by the planner.
  - technical-writer: tech.md row 1.66, read contract v1.4 (stream wording only). Its ADR-012 was removed: tech.md's precedent records current-state corrections without an ADR (same call as the Wave A pass). Unfixed, outside Wave B: `docs/README.md` missing (AGENTS.md links to it), runbook `last_verified: never` sentinel vs FR-50 date format, incomplete `docs/runbooks/README.md` index.
  - Follow-ups filed: #558 (release-gate stream probe, A-61/W-3); `hidden_self` noted on #543 (W-5). #557 (live-tail relay race) stays open; #541 stays open.
  - Roadmap Wave B row → In progress. Tasks 6.5/6.13 ticked.
  - CI on 95bdea4 failed in setup (Supabase CLI download rate limit) before any test; re-run.
  - memo_run_outcome: skipped(memo-unavailable).
