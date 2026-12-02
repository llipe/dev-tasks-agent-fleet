# Implementation Plan - Control Tower, Wave A (Ingest)

## Changelog

| Version | Date       | Summary                                                                 | Author           |
| ------- | ---------- | ----------------------------------------------------------------------- | ---------------- |
| 1.0     | 2026-11-26 | Initial plan for Wave A: stories S-216–S-225, issues #487–#496. Wave B is planned separately. | product-engineer |
| 1.1     | 2026-11-26 | Story IDs renumbered to S-219–S-228 (collision with code-review S-216–S-218 on `main`). Task numbers and content unchanged. | product-engineer |
| 1.2     | 2026-11-29 | Regenerated from stories v1.3 and spec v1.2 after the verifier Design Mode findings were resolved (D-32 to D-57). Each task now starts its tests from `workstream/test-plan-control-tower-wave-a.md`. | product-engineer |
| 1.3     | 2026-11-30 | Regenerated from stories v1.4 and spec v1.3 after the second verifier round (D-58 to D-70): no snapshot removal, frozen final summaries, explicit block observations, stale-push refusal, numeric bounds. | product-engineer |
| 1.4     | 2026-11-30 | Regenerated from stories v1.5 and spec v1.4 after the third verifier round (D-71 to D-79): retention parameter, non-owner blocks, hidden items, retention margin, number bounds, removed repository, PostgreSQL 15. | product-engineer |
| 1.5     | 2026-12-01 | Task 4.0 (S-222) gains sub-tasks 4.23–4.30 for the planner's audit of PR #531: linked pull requests made order-independent (verifier DR-1), RT-03, D-72 arrival order, helper privileges (DR-4), migration-scan hardening (DR-5), DR-3 recorded as a spec gap. | developer |
| 1.6     | 2026-12-01 | Task 5.0 (S-223): sub-task 5.4 corrected — the story needs a migration (`20261201123000_tower_ingest.sql`: `public.tower_ingest_context` for `push_retention_days` and the repository name, `public.tower_record_rejection` for atomic rejection records); Relevant Files updated. | developer |
| 1.7     | 2026-12-01 | Task 6.0 (S-224): Relevant Files name the prune migration (`20261201124000_tower_prune.sql`), its suite, and the carry-forwards closed in this story (migration-scan `execute(` and pg_cron rules; RT-03 hardening). Test plan v1.3 amends the push-retention cases for D-74. 6.5 was verified in CI (`supabase start` + `supabase db reset --local`, TC-224-09 against `cron.job`), since this environment has no Docker. | developer |
| 1.8     | 2026-12-01 | Task 6.0 (S-224) gains sub-tasks 6.17–6.24 for the planner's audit of PR #533: the four planned edge cases EC-18, EC-22, EC-23, EC-24 (qa-engineer), the quoted-schema and S-219 cron gaps in the migration scan (verifier DR-6), the test plan changelog order (DR-5), and a reader-ordering fix in TC-224-07. None deferred. | developer |
| 1.9     | 2026-12-01 | Task 7.0 (S-225): sub-task 7.6 corrected — the read needs a migration (`20261201125000_tower_read.sql`: `public.tower_read_context` returns `stale_threshold_hours`, `default_window_days` and per-repository held events, pushes of the last 24 hours and `rejected_since`, since `tower.config` is not reachable through PostgREST, as for S-223); the handlers live in `panel/lib/tower/read-handlers.ts` so the route files only wire the client and clock. Relevant Files updated. 7.18 and 7.21 were verified in CI (PR #534: `supabase start` + `supabase db reset --local`, `REQUIRE_LOCAL_DB=1`; `tower-read.test.ts` 20/20), since this environment has no Docker. | developer |
| 1.10    | 2026-12-01 | Task 8.0 (S-226): sub-tasks 8.1–8.20 done in PR #535. Relevant Files add `TokenReveal.tsx`, `TowerClient.tsx`, `lib/tower/ui.ts` and the S-226 test files. 8.16 (manual register → reveal → reload) was covered by the CI Playwright run, not by hand: `next dev` does not stay up in this environment. 8.19's E2E ran in CI (7/7 tower scenarios, 58/58 E2E). | developer |
| 1.11    | 2026-12-01 | Task 8.0 (S-226) gains sub-tasks 8.21–8.28 for the planner's audit of PR #535: true-modal tower dialogs (verifier DR-6, qa-engineer gap 2), one source for the CLI line (DR-1), and four hardened tests (SC-08 overflow, SC-02 positive control, the D-4 import guard, the SC-04 comment). DR-4 (a token-state indicator) is out of scope: a product question for the owner. | developer | Done: CI run 46741614949 on d34883d (Playwright 58/58, tower 7/7). The first CI attempt on e28fbd2 failed SC-02 (an unbounded response-body read stalled) and SC-08 (overflow measured during the sidebar collapse transition); both were test fixes in d34883d.
| 1.12    | 2026-12-01 | Planner Phase 5: parent tasks 4.0–9.0 ticked (S-222–S-227 merged into `integration/control-tower-wave-a` via PRs #531–#536). Sub-task 9.12 stays open: the live run moves to S-228 (10.19). The Wave A rollup audit found W-1, a proxy matcher auth bypass on `/api/**` paths ending in an image extension (PRD AC-23). It was fixed under S-225 (#493) in PR #537: `panel/proxy.ts`, `tests/unit/proxy-matcher.test.ts` and `tests/e2e/tower-read-auth.spec.ts`. | planner |

Source: `workstream/user-stories-control-tower.md` v1.5, `workstream/specification-control-tower.md` v1.4, `docs/requirements/prd-control-tower.md` v1.6, `workstream/test-plan-control-tower-wave-a.md`.

- **Scope:** Wave A only, selected by the owner. Existing codebase, so there is no Task 0.
- **Order:** tasks run in the order listed; it follows the dependency graph in the stories document. Task 2.0 (S-221) has no dependency and may run first or in parallel.
- **Integration branch:** `integration/control-tower-wave-a`. One PR per story into it; the owner merges the consolidated PR to `main`.
- **Test-first:** in every task, the test plan's cases for the story are written before its implementation.
- **Package tags:** `docs/tech.md` carries no package map, so the bracket names the top-level directory a sub-task changes (`panel`, `supabase`) or `repo root` for documents and scripts.
- **Seed data:** none. The fixtures of task 2.0 serve as sample data for every later task.
- **Infrastructure:** task 10.0 is an `infra-engineer` pass, approval-gated per step. `developer` does not run it.

## Relevant Files

- `supabase/migrations/20261201120000_tower_schema.sql`, `20261201121000_tower_config.sql` (S-219)
- `panel/lib/supabase/types.ts`
- `panel/tests/integration/tower-schema.test.ts`
- `panel/tests/unit/tower-migrations.test.ts` (S-219, TC-219-17 SQL scan)
- `panel/lib/tower/names.ts`, `panel/lib/tower/contract.ts`
- `panel/tests/fixtures/tower/*.json`
- `panel/tests/unit/tower-contract.test.ts`
- `docs/reference/tower-ingestion-contract.md`
- `panel/lib/tower/token.ts`, `panel/lib/tower/queries.ts`
- `panel/lib/domain/tower-repository-save.ts`
- `panel/app/(panel)/tower/actions.ts`
- `supabase/migrations/20261201121500_tower_rotate_token.sql` (S-220)
- `panel/tests/unit/tower-token.test.ts`, `panel/tests/unit/tower-repository-save.test.ts`, `panel/tests/unit/tower-actions.test.ts`, `panel/tests/unit/tower-queries.test.ts`, `panel/tests/unit/tower-migrations.test.ts` (narrowed), `panel/tests/integration/tower-repository.test.ts` (S-220)
- `supabase/migrations/20261201122000_tower_apply_push.sql` (S-222)
- `panel/lib/tower/queries.ts` (the RPC call, `applyTowerPush`), `panel/tests/unit/tower-queries.test.ts` (extended)
- `panel/tests/integration/tower-apply-push.test.ts`, `panel/tests/integration/tower-apply-push-random.test.ts` (RT-01, RT-02, RT-05, RT-09, RT-10), `panel/tests/integration/tower-apply-helpers.ts` (fixture-derived push builder)
- `panel/tests/unit/tower-migrations.test.ts` (tightened in S-222: grants, triggers, views, DML, DO-block dynamic SQL)
- `panel/lib/tower/ingest.ts`, `panel/app/api/tower/ingest/route.ts`
- `panel/lib/auth/route-policy.ts`
- `panel/tests/unit/tower-ingest.test.ts`, `panel/tests/unit/auth-route-policy.test.ts` (existing file, extended, D-56), `panel/tests/integration/tower-ingest.test.ts`
- `supabase/migrations/20261201123000_tower_ingest.sql` (S-223: `public.tower_ingest_context`, `public.tower_record_rejection`)
- `panel/lib/tower/queries.ts` (S-223: `getTowerIngestContext`, `recordTowerRejection`, `towerIngestStore`)
- `panel/tests/unit/tower-ingest-route.test.ts`, `panel/tests/component/proxy-gate.test.ts` (extended, TC-223-19), `panel/tests/integration/definer-grants.test.ts` (extended)
- `docs/reference/tower-ingestion-contract.md` (v1.2), `TESTING.md` (tower ingest security-negative coverage)
- `supabase/migrations/20261201124000_tower_prune.sql` (S-224: `tower.prune()` and the `tower-prune` cron job)
- `panel/tests/integration/tower-prune.test.ts` (S-224, TC-224-01 to TC-224-16, EC-18, EC-21 to EC-24, EC-32)
- `panel/tests/unit/tower-migrations.test.ts` (tightened in S-224: `execute(` with no space, pg_cron limited to `tower-` jobs running `tower.` functions), `panel/tests/integration/tower-apply-push-random.test.ts` (RT-03 hardened in S-224)
- `docs/reference/tower-ingestion-contract.md` (v1.3: retention)
- `panel/lib/tower/read.ts`, `panel/lib/tower/read-handlers.ts`, `panel/lib/tower/queries.ts` (S-225: `readAllPages`, `getTowerReadContext`, `getTowerListRows`, `getTowerRepositoryRows`, `towerReadSource`)
- `panel/app/api/tower/repositories/route.ts`, `panel/app/api/tower/repositories/[owner]/[name]/route.ts`
- `supabase/migrations/20261201125000_tower_read.sql` (S-225: `public.tower_read_context`)
- `panel/tests/fixtures/tower/read-rows.json`, `read-list.json`, `read-tree.json`, `panel/tests/unit/tower-read.test.ts`, `panel/tests/integration/tower-read.test.ts`
- `panel/tests/unit/tower-queries.test.ts`, `panel/tests/component/proxy-gate.test.ts` (TC-225-20), `panel/tests/integration/definer-grants.test.ts`, `panel/tests/unit/tower-contract.test.ts` (ingestion-fixture filter) (S-225)
- `docs/reference/tower-read-contract.md`, `TESTING.md` (tower read security-negative coverage)
- `panel/app/(panel)/tower/page.tsx`, `page.module.css`
- `panel/components/tower/RepositoryList.tsx`, `RegisterRepositoryDialog.tsx`, `RepositorySettings.tsx`, `TokenReveal.tsx`, `TowerClient.tsx`, `Tower.module.css` (S-226)
- `panel/lib/tower/ui.ts` (S-226: name check, threshold field, action messages, CLI line)
- `panel/components/tower/useModalFocus.ts` (S-226: focus trap, inert background, focus restore for the tower dialogs)
- `panel/components/shell/Sidebar.tsx`, `panel/components/icons.tsx` (S-226: `ControlTowerIcon`)
- `panel/tests/e2e/tower-repositories.spec.ts`, `panel/tests/e2e/fixtures/tower-seed.ts` (S-226, incl. the runtime SN-09)
- `panel/tests/unit/tower-repository-input.test.ts`, `panel/tests/component/tower-repositories.test.tsx`, `panel/tests/component/Sidebar.test.tsx`, `panel/tests/component/proxy-gate.test.ts` (SN-09), `panel/tests/unit/tower-actions.test.ts` (TC-226-13, S-220 D-4 import boundary) (S-226)
- `DESIGN.md` §5.10 (S-226)
- `scripts/verify-panel-auth.sh`, `panel/scripts/panel-auth-check.mjs`
- `panel/tests/unit/panel-auth-check.test.ts`
- `docs/runbooks/control-tower.md`, `docs/runbooks/README.md`
- `infra/changes/<date>-control-tower-wave-a/`
- `docs/tech.md`, `docs/roadmap.md`, `docs/product.md`

## Tasks

- [x] 1.0 Implement Story S-219: Tower schema: `tower_*` tables, `tower.config`, deny-all RLS — [#487](https://github.com/llipe/dev-tasks-agent-fleet/issues/487)

  > Note: As the owner, I want the Control Tower's data model in place, so that repositories, tokens, pushes, PRDs, waves, issues and raw tower events have a durable, access-controlled home.

  - [x] 1.1 [supabase, panel] Write the integration tests for constraints and deny-all (D-19, D-22, D-33, D-34, D-36, D-58, D-60, D-77)
  - [x] 1.2 [supabase, panel] Write the schema migration and the `tower.config` migration
  - [x] 1.3 [supabase, panel] Regenerate `panel/lib/supabase/types.ts`
  - [x] 1.4 [supabase, panel] Migration: record rollback and impact notes in the PR (additive; rollback is dropping the new objects. No existing data touched)
  - [x] 1.5 [supabase, panel] Migration: apply locally with `supabase db reset` and verify (integration suite green on a fresh reset). The live apply is task 10.0, after explicit owner confirmation
  - [x] 1.6 [supabase, panel] Verify Acceptance Criterion: `tower_repositories`, `tower_tokens`, `tower_change_markers`, `tower_pushes`, `tower_prds`, `tower_waves`, `tower_issues`, `tower_events`, `tower_observations` exist with the columns, keys and indexes of spec §5.1 (v1.2).
  - [x] 1.7 [supabase, panel] Verify Acceptance Criterion: `tower_repositories.full_name` is unique and holds only lowercase `owner/name`; normalization to lowercase happens before insert (D-50).
  - [x] 1.8 [supabase, panel] Verify Acceptance Criterion: `tower_pushes` uniqueness on `(repository_id, push_id)` applies to `accepted` rows only, and `push_id`/`kind` may be null on rejected rows (D-33); `tower_events` is unique on `(repository_id, push_id)` (D-36); `tower_observations` is unique on `(issue_id, kind, key, value, observed_at, drift_findings)` with `nulls not distinct` (D-34, D-62, D-77); `tower_prds`, `tower_waves` and `tower_issues` carry `hidden_at` and no removal columns (D-58, D-60).
  - [x] 1.9 [supabase, panel] Verify Acceptance Criterion: A second active token for one repository is rejected by the partial unique index; a revoked one plus an active one is allowed.
  - [x] 1.10 [supabase, panel] Verify Acceptance Criterion: `steps` and `stages` reject a key outside the keys of spec §5.2 and a `result` outside the five values; a missing key is allowed (D-49).
  - [x] 1.11 [supabase, panel] Verify Acceptance Criterion: `tower.config` exists with `stale_threshold_hours=24`, `event_retention_days=90`, `push_retention_days=30`, `default_window_days=14`, `unplaced_event_days=30`.
  - [x] 1.12 [supabase, panel] Verify Acceptance Criterion: Every new public table has RLS enabled with no policy and is picked up by `rls-deny-all` without editing that test.
  - [x] 1.13 [supabase, panel] Verify Acceptance Criterion: No existing table is altered.
  - [x] 1.14 [supabase, panel] Integration Tests: schema applies on `supabase db reset`; each constraint above has a rejecting and an accepting case; anon is denied on every table
  - [x] 1.15 [supabase, panel] Edge-Case Matrix: uppercase and malformed `full_name`; unknown step key; `skipped` with no reason is accepted by the schema (the contract enforces it, S-221); cascade on repository delete
  - [x] 1.16 [supabase, panel] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (each AC → one integration case in `tower-schema.test.ts`)
  - [x] 1.17 [supabase, panel] Run Tests: `supabase db reset`, `pnpm --filter panel run test:integration`
  - [x] 1.18 [supabase, panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)
  - [x] 1.19 [agents/code-review] Discovered: narrow `test_migration_file_name_sorts_after_existing_migrations` (code-review seed contract) to later non-seed migrations that touch `agents`; the tower migrations sort after the seed and failed it in CI

- [x] 2.0 Implement Story S-221: Ingestion contract version 1: validator, names, fixtures, contract document — [#489](https://github.com/llipe/dev-tasks-agent-fleet/issues/489)

  > Note: As the maintainer of the dev-tasks CLI, I want a versioned, documented definition of a push with example payloads, so that I can build a sender against it without reading the panel's code.

  - [x] 2.1 [panel, repo root] Write the fixtures (valid and invalid) (D-16, D-20, D-47, D-61, D-65, D-67, D-71, D-75)
  - [x] 2.2 [panel, repo root] Write the tests, then `names.ts` and `contract.ts`
  - [x] 2.3 [panel, repo root] Write the contract document from the fixtures
  - [x] 2.4 [panel, repo root] Migration: none — no data-model change
  - [x] 2.5 [panel, repo root] Verify Acceptance Criterion: `names.ts` exports the issue step keys and wave stage keys of spec §5.2, in order (D-49).
  - [x] 2.6 [panel, repo root] Verify Acceptance Criterion: `validatePush(json)` accepts every valid fixture and returns a normalized push; it rejects each invalid fixture with a path (keys and indexes, truncated to 200 characters) and a message that echoes no value from the input (D-48).
  - [x] 2.7 [panel, repo root] Verify Acceptance Criterion: It rejects: an unsupported `contract_version` (naming `[1]`), a missing `push_id`, an unknown `kind`, an unknown `event.kind`, an unknown step, stage or result, `skipped` without a reason, any timestamp (`sent_at`, `observed_at`, `blocked_on_owner.since`, `lanes.observed_at`) more than 5 minutes ahead of the supplied clock, and any field or list over its limit in spec §6.1.1, a number outside the bounds of spec §6.1 (counts ≥ 0, `done` ≤ `total`, issue `number`, event `issue_number` and pull request `number` ≥ 1, `position` ≥ 0), a missing or non-string `repository`, and a `sent_at` older than `push_retention_days`, which the validator receives as a parameter alongside the clock (D-47, D-61, D-65, D-67, D-71, D-75).
  - [x] 2.8 [panel, repo root] Verify Acceptance Criterion: It accepts and ignores unknown extra fields at every nesting level (D-47).
  - [x] 2.9 [panel, repo root] Verify Acceptance Criterion: It accepts the seven event kinds, including `pull_request_linked` with `observed_at`, `session_ended` with `usage` naming an issue or a wave, and a snapshot with a `lanes` block in both `ok` and `unreadable` states.
  - [x] 2.10 [panel, repo root] Verify Acceptance Criterion: `docs/reference/tower-ingestion-contract.md` documents the envelope, both kinds, every event kind and every response code, and its examples are the fixture files.
  - [x] 2.11 [panel, repo root] Verify Acceptance Criterion: At most 20 errors are returned.
  - [x] 2.12 [panel, repo root] Unit Tests: one case per fixture; table-driven negative cases
  - [x] 2.13 [panel, repo root] Manual/UI Testing: read the contract document end to end against the fixtures
  - [x] 2.14 [panel, repo root] Edge-Case Matrix: empty snapshot (no PRDs, no issues); issue with null `prd_slug` and `wave_key`; cell with no evidence; 1,000-issue snapshot under 1 MiB; non-GitHub pull-request `url` is accepted here and neutralized at render (S-230)
  - [x] 2.15 [panel, repo root] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (AC-7 → version case; story ACs → fixture cases)
  - [x] 2.16 [panel, repo root] Run Tests: `pnpm --filter panel run test:unit`
  - [x] 2.17 [panel, repo root] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)

- [x] 3.0 Implement Story S-220: Tower token and repository lifecycle (register, rotate, revoke, remove, threshold) — [#488](https://github.com/llipe/dev-tasks-agent-fleet/issues/488)

  > Note: As the owner, I want to register a repository and manage its token and stale threshold, so that its CLI can report and a leaked token can be stopped without touching other repositories.

  - [x] 3.1 [panel] Unit tests for `token.ts`, then the module (D-11, D-23, D-50, D-54, D-55)
  - [x] 3.2 [panel] Integration tests for the lifecycle, then `tower-repository-save.ts` and the queries
  - [x] 3.3 [panel] Server Actions returning typed results
  - [x] 3.4 [panel] Migration: none — uses S-219's tables unchanged (superseded by 3.19: one function migration for atomic rotation)
  - [x] 3.5 [panel] Verify Acceptance Criterion: `generateTowerToken()` returns `twr_<12 characters of a-z2-7>.<43 base64url>` (D-55) and the SHA-256 hash of the secret; the plain token is returned to the caller once and is not stored.
  - [x] 3.6 [panel] Verify Acceptance Criterion: `verifyTowerToken(header)` returns the repository id for a valid active token, and the same negative result for a missing header, a malformed header, an unknown id, a wrong secret and a revoked token.
  - [x] 3.7 [panel] Verify Acceptance Criterion: The comparison uses `timingSafeEqual`; for a well-formed token an unknown id still performs one comparison against a dummy hash and a revoked token is compared before it is refused; a malformed header, or a scheme other than case-sensitive `Bearer`, is refused without a database call (D-54, D-55).
  - [x] 3.8 [panel] Verify Acceptance Criterion: `registerTowerRepository` creates the repository, its token and its change marker, and returns the plain token; an uppercase name is normalized to lowercase; a duplicate (after normalization) returns `already_registered`; an invalid name returns `invalid_name` (D-50).
  - [x] 3.9 [panel] Verify Acceptance Criterion: `rotateTowerToken` revokes the old token and issues a new one atomically; the old one no longer verifies (AC-5).
  - [x] 3.10 [panel] Verify Acceptance Criterion: `revokeTowerToken` leaves the repository with no active token and is a no-op `ok` when none is active; rotating after a revoke issues a new token (D-51); `removeTowerRepository` deletes the repository and everything under it.
  - [x] 3.11 [panel] Verify Acceptance Criterion: `setTowerStaleThreshold` accepts 1–720 or null and rejects anything else.
  - [x] 3.12 [panel] Verify Acceptance Criterion: No function logs the token or the header.
  - [x] 3.13 [panel] Unit Tests: token format, parse, hash, every negative variant, the dummy-compare path (spy on `timingSafeEqual`)
  - [x] 3.14 [panel] Integration Tests: register, duplicate, rotate, revoke, remove with cascade, threshold bounds, against real Postgres
  - [x] 3.15 [panel] Edge-Case Matrix: header with extra whitespace, wrong prefix, two dots, 10 KB header; rotate twice; revoke with no active token
  - [x] 3.16 [panel] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (AC-5 → rotation integration case; each story AC → a named case)
  - [x] 3.17 [panel] Run Tests: `pnpm --filter panel run test:unit`, `pnpm --filter panel run test:integration`
  - [x] 3.18 [panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)
  - [x] 3.19 [supabase, panel] Migration `20261201121500_tower_rotate_token.sql`: `public.tower_rotate_token` (security definer, `service_role` only) revokes the active token and inserts the new one in one transaction (spec §5.1, S-220-AC-5); tests: exactly one active token after rotation, a forced insert failure (duplicate `public_id`) leaves the old token active and verifiable, concurrent rotations never leave two active tokens
  - [x] 3.20 [panel] Narrow `panel/tests/unit/tower-migrations.test.ts`: S-219's two files keep the strict rules; later tower migrations may create `public.tower_*` functions; altering or dropping a non-tower object stays forbidden (verifier S-219 DR-1); shown failing on a probe migration
  - [x] 3.21 [panel] The token lookup is not retried (`.retry(false)`), so a database outage fails fast (verifier D-2); test that a failing lookup errors after one attempt
  - [x] 3.22 [panel] The token hash (hex) never appears in a thrown error or `logDetail`; register and rotate results have exactly their documented keys (qa gap 3)
  - [x] 3.23 [panel] A failed cleanup delete after a failed register returns `rollback_failed`, not swallowed (verifier D-6)
  - [x] 3.24 [panel] Re-run tests and quality gates (`test`, `lint`, `format:check`, `typecheck`, `audit`); integration tests in CI

- [x] 4.0 Implement Story S-222: `tower_apply_push`: merge, deduplicate, place events, summarize — [#490](https://github.com/llipe/dev-tasks-agent-fleet/issues/490)

  > Note: As the owner, I want every accepted push merged into one consistent picture, so that two lanes reporting from different branches never overwrite each other and nothing moves backward.

  - [x] 4.1 [supabase, panel] Write the integration cases from the fixtures (D-21, D-34, D-37, D-58, D-59, D-62, D-72)
  - [x] 4.2 [supabase, panel] Implement dedup and snapshot upsert with the merge rule
  - [x] 4.3 [supabase, panel] Implement events, placement, summaries and the change marker
  - [x] 4.4 [supabase, panel] Add the concurrency case
  - [x] 4.5 [supabase, panel] Migration: record rollback and impact notes in the PR (additive; drop the function)
  - [x] 4.6 [supabase, panel] Migration: apply locally with `supabase db reset` and verify (integration suite green). The live apply is task 10.0, after explicit owner confirmation
  - [x] 4.7 [supabase, panel] Verify Acceptance Criterion: A push whose `push_id` was already accepted for the repository returns `duplicate`, records a `duplicate` row and changes no tower data; a `push_id` seen only on a rejected row is applied normally (AC-6, D-33, D-35).
  - [x] 4.8 [supabase, panel] Verify Acceptance Criterion: For each result cell, a newer `observed_at` replaces the stored cell; an equal or older one does not.
  - [x] 4.9 [supabase, panel] Verify Acceptance Criterion: Two snapshots from different branches that disagree on a step leave the cell with the newer observation, whichever arrived last.
  - [x] 4.10 [supabase, panel] Verify Acceptance Criterion: No snapshot removes or hides an item, whatever its branch or age; an issue whose summary is final is skipped by snapshots and changes no cell, scalar, observation or summary (D-58, D-59).
  - [x] 4.11 [supabase, panel] Verify Acceptance Criterion: An event for an unknown issue is stored with `placed = false`, and is applied when a later snapshot contains that issue (AC-8). An event for an issue whose summary is final is not stored and counts in `ignored_events` (D-37). A replayed event (same `push_id`) is not inserted twice (D-36).
  - [x] 4.12 [supabase, panel] Verify Acceptance Criterion: Rework is recomputed from the observation log in `observed_at` order: a gate failure after a non-failure, an audit counted once when any of its observations has `drift_findings > 0` (D-62), a `changes_requested` review. The same pushes in any arrival order give the same count, and re-sending a failure does not increment it (AC-13, D-34, D-46).
  - [x] 4.13 [supabase, panel] Verify Acceptance Criterion: Waiting time is recomputed from the block observations in `observed_at` order: any snapshot reporting `blocked_on_owner` logs a raise; a default-branch snapshot logs a clear for each listed issue that does not; `block_cleared` closes it; a block not on the owner is logged under key `other` from events only and walked the same way, deriving `blocked` (D-72); a clear with no open interval is ignored; the result is the same whatever the arrival order; with no block ever reported, `waiting_reported` stays false (D-34, D-43, D-62, D-63).
  - [x] 4.14 [supabase, panel] Verify Acceptance Criterion: `content_observed_at`, omitted scalars, issue moves between waves, `first_observed_at`, issue and wave `shipped_at` (set and cleared), `event_count`, `workflow_agents`, issue and wave `tokens_total` and `models` follow spec §8.2–§8.3 (D-42, D-46, D-49).
  - [x] 4.15 [supabase, panel] Verify Acceptance Criterion: Each applied push sets the repository's `last_accepted_at`, `last_received_at` and `last_push_outcome`, sets `last_activity_at` on touched PRDs, and increments its change marker by one (D-35, D-57).
  - [x] 4.16 [supabase, panel] Verify Acceptance Criterion: The function is executable by `service_role` only, and receives the repository id as an argument, never from the payload.
  - [x] 4.17 [supabase, panel] Verify Acceptance Criterion: Two pushes for one repository applied concurrently both succeed and leave the same result as applying them one after the other, in either order (D-68).
  - [x] 4.18 [supabase, panel] Integration Tests: every AC above, against real Postgres, using the S-221 fixtures
  - [x] 4.19 [supabase, panel] Edge-Case Matrix: tie on `observed_at`; event before snapshot; snapshot with zero items; issue moved from one wave to another; issue with no PRD; block raised twice; cleared with none open; `passed` then newer `failed`; concurrent pushes
  - [x] 4.20 [supabase, panel] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (AC-6, AC-8, AC-13 → named cases; story ACs → one case each in `tower-apply-push.test.ts`)
  - [x] 4.21 [supabase, panel] Run Tests: `supabase db reset`, `pnpm --filter panel run test:integration`
  - [x] 4.22 [supabase, panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)
  - [x] 4.23 [supabase, panel] Audit fixes (PR #531), test-first: write the failing cases for linked pull requests in every arrival order (verifier DR-1), non-owner blocks in every order (D-72), RT-03, helper privileges (DR-4) and the migration-scan probes (DR-5)
  - [x] 4.24 [supabase, panel] Fix DR-1: merge linked pull requests by number, newest report wins, from snapshot lists and `pull_request_linked` alike, so the list depends on the set of reports and not on arrival order; add pull-request links to RT-09
  - [x] 4.25 [panel] Implement RT-03 in `tower-apply-push-random.test.ts` (seed 222003, `TEST_SEED` overrides): ties on `observed_at` and re-deliveries; `rework_count` and `event_count` never fall, `first_observed_at` never rises, `seq` +1 per accepted push and +0 per duplicate
  - [x] 4.26 [panel] D-72: non-owner blocks in every arrival order give the same `blocked` flag and wave `blocked_count`, and write the `other` observations; RT-09 includes non-owner blocks (A-40 exclusion removed)
  - [x] 4.27 [panel] DR-4: TC-222-35 shows the `tower.apply_*` helpers are not executable by `service_role`, anon or authenticated (owner only); `definer-grants.test.ts` lists `tower_apply_push(uuid,jsonb)`
  - [x] 4.28 [panel] DR-5: `tower-migrations.test.ts` strips block comments and refuses dynamic `EXECUTE` outside DO blocks too; proven with a temporary probe migration
  - [x] 4.29 [repo root] Name DR-3 (an omitted scalar on first insert is order-dependent under spec §8.2; routed to `product-engineer`) in the PR's known limitations; no code change
  - [x] 4.30 [supabase, panel] Re-run the local gates and CI on the new head

- [x] 5.0 Implement Story S-223: `POST /api/tower/ingest`: authenticate, cap, validate, apply — [#491](https://github.com/llipe/dev-tasks-agent-fleet/issues/491)

  > Note: As the dev-tasks CLI, I want one endpoint that accepts my pushes and tells me precisely why one was refused, so that I can retry what is retryable and report what is not.

  - [x] 5.1 [panel] Tests for policy and pipeline order (D-23, D-35, D-38, D-52, D-66, D-76)
  - [x] 5.2 [panel] `ingest.ts`, then the route handler
  - [x] 5.3 [panel] Integration cases for every response
  - [x] 5.4 [supabase, panel] Migration: `20261201123000_tower_ingest.sql` — two `service_role`-only definer functions, no table change (rollback: drop both functions). Apply locally via CI `supabase db reset`; the live apply is task 10.0, after explicit owner confirmation
  - [x] 5.5 [panel] Verify Acceptance Criterion: A valid push returns 202 `accepted`; the same `push_id` again returns 200 `duplicate` (AC-2, AC-6).
  - [x] 5.6 [panel] Verify Acceptance Criterion: A missing header, a malformed header, an unknown token and a revoked token each return 401 with the identical body, and nothing is stored (AC-3).
  - [x] 5.7 [panel] Verify Acceptance Criterion: A valid token with another repository's name (compared lowercased) returns 403 (a missing or non-string `repository` returns 422 instead), stores no tower data and is counted (AC-4, D-38, D-50).
  - [x] 5.8 [panel] Verify Acceptance Criterion: A body over 1 MiB returns 413, the reader stopping within one chunk past the cap and cancelling the stream with or without `Content-Length` (D-52); invalid JSON or a contract failure returns 422 with `supported_versions` and `errors` (AC-7).
  - [x] 5.9 [panel] Verify Acceptance Criterion: Checks run in the order token, size, JSON parse, repository match, contract validation; the first failure decides the answer, and the body is not read before the token is verified (D-38). GET and other methods answer 405; `Content-Type` is not checked; a repository removed mid-request gets 401 (D-51).
  - [x] 5.10 [panel] Verify Acceptance Criterion: Authenticated rejections (403, 413, 422) are recorded in `tower_pushes` with their outcome and set `last_received_at` and `last_push_outcome` to `rejected`, never `last_accepted_at` (D-35).
  - [x] 5.11 [panel] Verify Acceptance Criterion: `/api/tower/ingest` is class `internal` in `route-policy.ts` and passes the login gate; every other `/api/tower/**` path stays class `api`.
  - [x] 5.12 [panel] Verify Acceptance Criterion: An unhandled error returns 500 and logs only the error name. The token, the header and the body are never logged.
  - [x] 5.13 [panel] Unit Tests: route policy classes; the pipeline with injected dependencies for ordering (no body read before auth)
  - [x] 5.14 [panel] Integration Tests: the HTTP pipeline end to end for 202, 200, each 401, 403, 413, 422
  - [x] 5.15 [panel] Manual/UI Testing: `curl` a fixture at the local panel — closed in S-227 (#495, PR #536) by TC-227-14: the same push against the Playwright job's production build, 202 then 200 duplicate
  - [x] 5.16 [panel] Edge-Case Matrix: wrong content type; empty body; exactly 1 MiB; 1 MiB + 1; GET on the route; token valid but repository removed mid-request (401 with the fixed body and nothing recorded, on every path including rejection recording; D-66, D-76)
  - [x] 5.17 [panel] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (AC-2, AC-3, AC-4, AC-6, AC-7 → `tower-ingest.test.ts` cases)
  - [x] 5.18 [panel] Run Tests: `pnpm --filter panel run test:unit`, `pnpm --filter panel run test:integration`
  - [x] 5.19 [panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)

- [x] 6.0 Implement Story S-224: Retention: `tower.prune()` and its daily job — [#492](https://github.com/llipe/dev-tasks-agent-fleet/issues/492)

  > Note: As the owner, I want raw tower events removed 90 days after an issue ships while its summary stays, so that the events table does not grow without limit and old waves remain comparable.

  - [x] 6.1 [supabase, panel] Write the integration tests for `tower.prune()` with rows dated by fixture (D-15, D-37, D-45, D-64, D-74)
  - [x] 6.2 [supabase, panel] Write `tower.prune()` in a new migration
  - [x] 6.3 [supabase, panel] Schedule the daily `tower-prune` job with `cron.schedule`
  - [x] 6.4 [supabase, panel] Migration: record rollback and impact notes in the PR (unschedule the job and drop the function; no data is restored by rollback)
  - [x] 6.5 [supabase, panel] Migration: apply locally with `supabase db reset` and verify (the job is listed in `cron.job`). The live apply is task 10.0, after explicit owner confirmation
  - [x] 6.6 [supabase, panel] Verify Acceptance Criterion: Events and observations of an issue shipped more than `event_retention_days` ago are deleted and its `summary_final_at` is set; its summary columns are unchanged (AC-19).
  - [x] 6.7 [supabase, panel] Verify Acceptance Criterion: Events of an open issue, and of an issue shipped inside the window, are kept whatever their age.
  - [x] 6.8 [supabase, panel] Verify Acceptance Criterion: Wave-level events are pruned by their wave's `shipped_at`.
  - [x] 6.9 [supabase, panel] Verify Acceptance Criterion: `tower_pushes` rows older than `push_retention_days` plus one day are deleted (D-74), and unplaced events received more than `unplaced_event_days` ago are deleted (D-37). Every age comparison is strict: an item exactly at a boundary is kept (D-45).
  - [x] 6.10 [supabase, panel] Verify Acceptance Criterion: The job `tower-prune` is scheduled daily and running the function twice changes nothing the second time.
  - [x] 6.11 [supabase, panel] Verify Acceptance Criterion: Changing a `tower.config` value changes the behavior without a migration.
  - [x] 6.12 [supabase, panel] Integration Tests: the five behaviors above with rows dated by fixture
  - [x] 6.13 [supabase, panel] Edge-Case Matrix: unplaced events of an issue that never appeared (kept for `unplaced_event_days`, then deleted, D-64); issue shipped exactly at the boundary; missing or non-numeric config value falls back to the default (D-67)
  - [x] 6.14 [supabase, panel] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (AC-19 → `tower-prune.test.ts`)
  - [x] 6.15 [supabase, panel] Run Tests: `pnpm --filter panel run test:integration`
  - [x] 6.16 [supabase, panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)
  - [x] 6.17 [supabase, panel] Audit fix (PR #533, qa-engineer): EC-18 in `tower-prune.test.ts` — a hidden shipped issue is pruned and frozen like any other and keeps its `hidden_at`
  - [x] 6.18 [supabase, panel] Audit fix: EC-22 — `tower.prune()` and `public.tower_apply_push` on one repository from two real connections, 20 times; no deadlock or error, and each final state equals one of the two sequential orders (references built from the same fixed pushes)
  - [x] 6.19 [supabase, panel] Audit fix: EC-23 — a repository removed while the prune waits for its lock (made deterministic by waiting on `pg_locks`): the prune completes and still prunes the others; a removal arriving after the prune holds the lock waits for it (`55P03` under `lock_timeout`), then succeeds
  - [x] 6.20 [supabase, panel] Audit fix: EC-24 — a wave shipped 91 days ago loses its wave-level events; its open issue keeps its events and observations
  - [x] 6.21 [panel] Audit fix (verifier DR-6): `tower-migrations.test.ts` recognises a quoted cron schema or function name (`"cron".schedule(`, `"cron".alter_job(`) and refuses it; S-219's two files may not reference cron at all (`unschedule`, `alter_job`, `cron.job`); shown on two temporary probe migrations, removed
  - [x] 6.22 [panel] Audit fix (verifier DR-5): test plan changelog rows in version order (v1.3 below v1.2)
  - [x] 6.23 [panel] TC-224-07's push-id reader ordered by the text alias, not the column (passed only while ids had equal digit counts); now ordered by `p.id`
  - [x] 6.24 [supabase, panel] Re-run the local gates (lint, format:check, typecheck, test, audit) and the tower integration suites on scratch PostgreSQL 16; CI result recorded in PR #533

- [x] 7.0 Implement Story S-225: Read contract version 1: module, endpoints, document — [#493](https://github.com/llipe/dev-tasks-agent-fleet/issues/493)

  > Note: As the owner, I want all Control Tower data served through one documented shape, so that the page and any later plugin read the same thing.

  - [x] 7.1 [panel, repo root] Write the read-contract fixture and the unit tests for `read.ts` (D-27, D-39, D-44, D-60, D-69, D-73)
  - [x] 7.2 [panel, repo root] Implement `panel/lib/tower/read.ts`
  - [x] 7.3 [panel, repo root] Implement the paged service-role queries
  - [x] 7.4 [panel, repo root] Implement the two route handlers
  - [x] 7.5 [panel, repo root] Write `docs/reference/tower-read-contract.md` from the fixture
  - [x] 7.6 [panel, repo root] Migration: `supabase/migrations/20261201125000_tower_read.sql` — `public.tower_read_context(repository_id, now)`, read-only, service_role only (v1.9; `tower.config` is not reachable through PostgREST)
  - [x] 7.7 [panel, repo root] Verify Acceptance Criterion: `buildRepositoryTree(rows, now, scope)` and `buildRepositorySummaries(rows, now)` are pure and return the shapes of spec §6.2.
  - [x] 7.8 [panel, repo root] Verify Acceptance Criterion: Step gaps are the difference between consecutive `passed` or `skipped` cells and are `null` when either is missing or the difference is negative.
  - [x] 7.9 [panel, repo root] Verify Acceptance Criterion: `in_wave` is false for an issue with no wave; issues with no PRD are returned under `no_prd_issues`, and issues with a PRD and no wave under that PRD's `no_wave_issues` (D-39).
  - [x] 7.10 [panel, repo root] Verify Acceptance Criterion: A value that was not reported is `null`: a missing cell, `waiting_seconds` with `waiting_reported` false, `subtasks`, `coverage_gate`, `drift_findings` (AC-14).
  - [x] 7.11 [panel, repo root] Verify Acceptance Criterion: `stale` is true only with open work and a last accepted push older than the threshold; rejected and duplicate pushes never refresh it, and `rejected_since` is set when rejections followed the last accepted push (D-35); the threshold is the repository override, else the config default, and `threshold_source` says which (AC-16, AC-17).
  - [x] 7.12 [panel, repo root] Verify Acceptance Criterion: `scope=recent` returns open items and items shipped inside `default_window_days`, keeping a wave or PRD when any child is kept; `scope=all` returns everything; hidden items, and everything under a hidden PRD or wave, are excluded from the tree and every count unless `show_hidden=true`, which includes them; `show_hidden` other than `true` or `false` answers 400; every PRD, wave and issue carries `hidden` (D-60, D-73); any other `scope` answers 400; the boundary is inclusive (AC-18, D-44, D-45).
  - [x] 7.13 [panel, repo root] Verify Acceptance Criterion: PRD and wave rollups count every child that is not hidden whatever the scope, including `no_wave_issues`; for a wave with no audit evidence and a Done roadmap row, `ship` is `passed` and `audit` is `null` (AC-10, D-44, D-57).
  - [x] 7.14 [panel, repo root] Verify Acceptance Criterion: `GET /api/tower/repositories` and `GET /api/tower/repositories/{owner}/{name}` return the module's output; an unregistered name is 404; `owner` and `name` are lowercased before lookup (D-50); an unauthenticated request is 401 (AC-23).
  - [x] 7.15 [panel, repo root] Verify Acceptance Criterion: Reads page in 1,000-row pages; a repository with 2,500 issues returns all of them.
  - [x] 7.16 [panel, repo root] Verify Acceptance Criterion: `docs/reference/tower-read-contract.md` documents the shapes; one test asserts the module's output and the endpoint's body equal the shared fixture.
  - [x] 7.17 [panel, repo root] Unit Tests: gaps, seven-node rule, staleness matrix, rollups, window, nulls
  - [x] 7.18 [panel, repo root] Integration Tests: endpoints over rows produced by real pushes; paging beyond 1,000 rows; 401 and 404
  - [x] 7.19 [panel, repo root] Edge-Case Matrix: repository that never pushed; PRD with no waves; wave with no issues; all issues shipped; hidden items; an issue with no wave (sixth gap `null`, seventh `fidelity_audit` → `shipped`, D-69); clock exactly at the threshold
  - [x] 7.20 [panel, repo root] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (AC-10, AC-12, AC-14, AC-16, AC-17, AC-18, AC-23 → named cases)
  - [x] 7.21 [panel, repo root] Run Tests: `pnpm --filter panel run test:unit`, `pnpm --filter panel run test:integration`
  - [x] 7.22 [panel, repo root] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)

- [x] 8.0 Implement Story S-226: Minimal `/tower`: repositories, registration, show-once token, settings — [#494](https://github.com/llipe/dev-tasks-agent-fleet/issues/494)

  > Note: As the owner, I want a Control Tower page where I register a repository, copy its token once and manage it, so that I can connect a repository without a script.

  - [x] 8.1 [panel] Write the E2E test for register and reveal-once (D-11, D-30, D-35)
  - [x] 8.2 [panel] Build the `/tower` page and the repository list
  - [x] 8.3 [panel] Build the register dialog, the reveal-once dialog and the repository settings
  - [x] 8.4 [panel] Add the Control Tower entry to the sidebar
  - [x] 8.5 [panel] Migration: none — UI only
  - [x] 8.6 [panel] Verify Acceptance Criterion: The sidebar has a "Control Tower" entry leading to `/tower`.
  - [x] 8.7 [panel] Verify Acceptance Criterion: The page lists tower repositories with last-reported time (last accepted push), last push outcome, "pushes rejected since" when rejections followed the last accepted push, pushes accepted and rejected in the last day, and the count of held events (D-35, D-37).
  - [x] 8.8 [panel] Verify Acceptance Criterion: Registering `owner/name` reveals the token once with the CLI line to paste; closing the dialog and reloading never shows it again (AC-1).
  - [x] 8.9 [panel] Verify Acceptance Criterion: A duplicate or invalid name shows the named error and creates nothing; an uppercase name is shown normalized; a double submit creates one repository; rotate while a reveal is open closes it first (D-50, D-51).
  - [x] 8.10 [panel] Verify Acceptance Criterion: Rotate reveals a new token once after a confirmation; revoke and remove each ask for confirmation, and remove states what is deleted.
  - [x] 8.11 [panel] Verify Acceptance Criterion: The stale threshold field shows the value in effect and whether it comes from the default or the repository; clearing it returns to the default.
  - [x] 8.12 [panel] Verify Acceptance Criterion: With no repository, and for a repository with no push yet, the page shows the empty state with the next CLI step, and says the hierarchy arrives with the next wave.
  - [x] 8.13 [panel] Verify Acceptance Criterion: A logged-out visit to `/tower` redirects to `/login` (AC-23).
  - [x] 8.14 [panel] Unit Tests: name validation; threshold field logic
  - [x] 8.15 [panel] Integration Tests: covered by S-220
  - [x] 8.16 [panel] Manual/UI Testing: the full register → reveal → reload flow at `/tower`
  - [x] 8.17 [panel] Edge-Case Matrix: name with uppercase or spaces; double submit; rotate while the reveal dialog is open; narrow viewport
  - [x] 8.18 [panel] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (AC-1, AC-23 → `tower-repositories.spec.ts`)
  - [x] 8.19 [panel] Run Tests: `pnpm --filter panel run test:unit`, `pnpm --filter panel run test:e2e`
  - [x] 8.20 [panel] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)
  - [x] 8.21 [panel] Write the focus-trap tests first: component cases for the reveal, the confirmation and the register dialog (initial focus inside, Tab/Shift+Tab wrap, inert background, focus restored to the opener); TC-226-15 and SC-08 driven by the keyboard, recording that D-51 is unreachable by design (verifier DR-6, qa gap 2)
  - [x] 8.22 [panel] Make the tower dialogs true modals (`components/tower/useModalFocus.ts`); the reveal stays closable only by its button
  - [x] 8.23 [panel] Render every `dev-tasks tower login` line from `towerLoginLine` (verifier DR-1)
  - [x] 8.24 [panel] SC-08: assert no horizontal overflow on the document, the shell's `<main>` and the page body at 390px
  - [x] 8.25 [panel] SC-02: positive control (the register response carries the token; the reloaded document is captured) before the "never again" check
  - [x] 8.26 [panel] D-4 import guard: catch dynamic `import()`, `require()` and re-exports through `lib/` and relative paths; prove it with temporary probe files, then remove them
  - [x] 8.27 [panel] Fix the double-submit comment in SC-04; correct the test plan changelog (v1.5, v1.6)
  - [x] 8.28 [panel] Quality gates (`lint`, `format:check`, `typecheck`, `test`, `audit`) and CI including Playwright on the new head

- [x] 9.0 Implement Story S-227: Release-gate probes and the Control Tower runbook — [#495](https://github.com/llipe/dev-tasks-agent-fleet/issues/495)

  > Note: As the owner, I want every release to prove that an unauthenticated push and an unauthenticated read are refused, and a runbook for operating the tower, so that the new public surface cannot regress silently.

  - [x] 9.1 [panel, repo root] Write the unit tests for the gate verdict with the two new probes (D-26, D-40)
  - [x] 9.2 [panel, repo root] Extend `evaluateAuthGate` in `panel-auth-check.mjs`
  - [x] 9.3 [panel, repo root] Add the two probes to `scripts/verify-panel-auth.sh`
  - [x] 9.4 [panel, repo root] Write `docs/runbooks/control-tower.md` and link it from the runbooks index
  - [x] 9.5 [panel, repo root] Migration: none — scripts and documentation only
  - [x] 9.6 [panel, repo root] Verify Acceptance Criterion: `scripts/verify-panel-auth.sh` sends a `POST /api/tower/ingest` with no token and requires 401 with the body `{ "status": "unauthorized" }` (D-40), and a `GET /api/tower/repositories` with no session and requires 401.
  - [x] 9.7 [panel, repo root] Verify Acceptance Criterion: `evaluateAuthGate` in `panel/scripts/panel-auth-check.mjs` fails the gate when either probe returns anything else, including 404, 302, and a 401 with the login gate's body (D-40).
  - [x] 9.8 [panel, repo root] Verify Acceptance Criterion: The parser's unit tests cover both probes passing, each failing, and both failing; CI runs them.
  - [x] 9.9 [panel, repo root] Verify Acceptance Criterion: `docs/runbooks/control-tower.md` covers: register a repository, rotate and revoke a token, send a hand-made snapshot and event with `curl`, read the push counters, and what to check when a repository shows stale.
  - [x] 9.10 [panel, repo root] Verify Acceptance Criterion: `docs/runbooks/` index links the new runbook.
  - [x] 9.11 [panel, repo root] Unit Tests: the verdict function with the new inputs
  - [ ] 9.12 [panel, repo root] Manual/UI Testing: run the script against the local panel — NOT done against a real local panel (no Docker/Supabase; `next dev` exits; a local `next build` stopped). The script ran against a local stub server (pass and four failure modes); its two tower probes ran against CI's production build in `tower-ingest-smoke.spec.ts` (TC-227-01, passed in CI run 46747000295 attempt 1). The full live script run is S-228.
  - [x] 9.13 [panel, repo root] Edge-Case Matrix: probe timeout; a 5xx from either probe fails the gate
  - [x] 9.14 [panel, repo root] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (AC-3, AC-23 → gate unit tests and a local script run)
  - [x] 9.15 [panel, repo root] Run Tests: `pnpm --filter panel run test:unit`, `scripts/verify-panel-auth.sh` — `test:unit` green locally; `scripts/verify-panel-auth.sh` ran against a local stub only (see 9.12)
  - [x] 9.16 [panel, repo root] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)
  - [x] 9.17 [panel] Carried from S-223's audit: the 1 MiB cap with an honest `Content-Length` at the boundary, at the route (TC-227-13, `tower-ingest-route.test.ts`)
  - [x] 9.18 [panel] Carried from S-223 sub-task 5.15: real-server ingest smoke in the Playwright job, 202 then 200 duplicate (TC-227-14, `tower-ingest-smoke.spec.ts`; passed in CI run 46747000295 attempt 1)
  - [x] 9.19 [panel] S-226 SC-01 flake (planner audit of PR #536): capture the register and rotate Server Action responses on the Node side (`page.route` + `route.fetch` + `route.fulfill`) in SC-01/SC-02 and SC-05, and assert the token against the stored body
  - [x] 9.20 [panel] `bodyOf` records why a body could not be read (CDP rejection or 5 s timeout) instead of `null`
  - [x] 9.21 [panel] Rename the smoke spec back to `tower-ingest-smoke.spec.ts` (runs before `tower-repositories.spec.ts`) and drop the ordering-workaround note
  - [x] 9.22 [panel] Prove the failing order: a temporary CI step runs the two specs with `--repeat-each=5` and five times in sequence; record the run id; remove the step — run 46753756261 (head ffef0d9): SC-01 passed 11 of 11 times directly after the smoke spec (main E2E step once, `--repeat-each=5`: 46/46 passed, five sequential runs: 10/10 each); step removed in the next commit
  - Deferred to S-228 (sub-task 10.19): TC-227-08's live walkthrough of `docs/runbooks/control-tower.md` against the deployed panel — rotate, revoke, the wrong-token 401, the push counters after the `curl` sequence, and the stale checklist. The shell side of gate probes 7 and 8 has run only against a local stub (S-227) and runs for real only in S-228's live gate (10.3, 10.10).

- [ ] 10.0 Implement Story S-228: Wave A live: migrations pushed, panel deployed, one real push accepted — [#496](https://github.com/llipe/dev-tasks-agent-fleet/issues/496)

  > Note: As the owner, I want Wave A running on the live panel with one repository registered and one push accepted, so that the dev-tasks CLI has a real endpoint to build against.

  - [ ] 10.1 [repo root] Run the pre-checks on the hosted project: `pg_cron` and Realtime before the push, `service_role` execute grants after it (D-30, D-41, D-53, D-77)
  - [ ] 10.2 [repo root] Push the Wave A migrations to the live database, after owner confirmation
  - [ ] 10.3 [repo root] Deploy the panel and run the release gate
  - [ ] 10.4 [repo root] Register one repository on the live panel and send the hand-made snapshot and event
  - [ ] 10.5 [repo root] Update `docs/tech.md`, `docs/product.md` and the roadmap; record the change under `infra/changes/`
  - [ ] 10.6 [repo root] Migration: request explicit owner confirmation before the live `db push`; record the revert plan first
  - [ ] 10.7 [repo root] Migration: verify the applied state on the live project
  - [ ] 10.8 [repo root] Verify Acceptance Criterion: Before the push, the hosted project is confirmed to run PostgreSQL 15 or later (D-77) and to have `pg_cron` enabled, and Realtime as an early warning for Wave B; after the push, `service_role` is confirmed able to execute the new functions (D-53).
  - [ ] 10.9 [repo root] Verify Acceptance Criterion: The Wave A migrations are applied to the live database after explicit owner confirmation, and `tower-prune` is listed in `cron.job`.
  - [ ] 10.10 [repo root] Verify Acceptance Criterion: The panel is deployed and the release gate passes, including the two new probes.
  - [ ] 10.11 [repo root] Verify Acceptance Criterion: One repository is registered on the live panel; a hand-made snapshot returns 202 and a hand-made event returns 202; a repeat returns 200; a push with a wrong token returns 401.
  - [ ] 10.12 [repo root] Verify Acceptance Criterion: `/tower` shows the repository with its last-reported time and push counts.
  - [ ] 10.13 [repo root] Verify Acceptance Criterion: `docs/tech.md` documents the ingest endpoint, the token model and the new tables; `docs/roadmap.md` Wave A row is updated; the change is recorded under `infra/changes/`.
  - [ ] 10.14 [repo root] Manual/UI Testing: the live `curl` sequence from the runbook; the `/tower` check
  - [ ] 10.15 [repo root] Edge-Case Matrix: migration push fails midway (revert plan recorded before the push)
  - [ ] 10.16 [repo root] Write the test plan cases for this story first (`workstream/test-plan-control-tower-wave-a.md`) and map each acceptance criterion to its case ids in the PR (AC-2, AC-3, AC-6 → recorded live responses)
  - [ ] 10.17 [repo root] Run Tests: `scripts/verify-panel-auth.sh`, the runbook's `curl` lines
  - [ ] 10.18 [repo root] Quality gates: `pnpm --filter panel run validate` (lint, format:check, typecheck, test, audit)
  - [ ] 10.19 [repo root] Carried from S-227 (TC-227-08): walk `docs/runbooks/control-tower.md` against the live panel — register, rotate, revoke, the `curl` sequence (202, 202, 200, wrong-token 401), the push counters, and the stale checklist — and record that probes 7 and 8 of `scripts/verify-panel-auth.sh` pass on the live host (their shell side has only run against a stub)

## Decisions Consumed

| ID   | Decision (short form) |
| ---- | --------------------- |
| D-11 | One write-only tower token per repository, shown once, stored hashed, revocable |
| D-15 | Summaries kept permanently; raw events pruned 90 days after ship; default view is open work plus 14 days |
| D-16 | Two PRDs; this one owns the contract and ships three waves; a companion PRD in `llipe/dev-tasks` owns the sending side |
| D-19 | Tower repositories get their own table, independent of `repositories` |
| D-20 | The CLI sends results with evidence; the panel computes times, rework and rollups |
| D-21 | Newest observed result per item wins; a snapshot never erases; each push names its branch |
| D-22 | One table per level, results in columns, raw events separate |
| D-23 | `POST /api/tower/ingest`, bearer token in a header, hash stored, one 401 for all authentication failures |
| D-26 | Two release-gate probes: unauthenticated push and unauthenticated read both 401 |
| D-27 | Read contract as HTTP endpoints computed by one server module the page also calls |
| D-30 | Wave A ships visible with registration and tokens; additive migrations; infra pass and runbook |
| D-33 | Every push recorded; only accepted pushes count as seen |
| D-34 | Rework and waiting recomputed from a time-ordered observation log |
| D-35 | Only accepted pushes keep a repository fresh; rejected-since shown |
| D-36 | Tower events deduplicated by `push_id` for as long as they exist |
| D-37 | Late events for final summaries ignored; unplaced events expire at 30 days |
| D-38 | Check order token, size, JSON, repository, contract; refusals counted, no tower data |
| D-39 | `Prd.no_wave_issues` group, counted in PRD rollups |
| D-40 | Gate probe requires the ingest handler's own 401 body |
| D-41 | Foundation documents renamed to `docs/product.md` and `docs/tech.md` |
| D-44 | Rollups always count every non-removed child, whatever the scope. |
| D-45 | Strictly: exactly at a boundary (14-day window, 90-day event retention, 30-day push retention, 30-day unplaced-event expiry) is still inside. |
| D-47 | One table of caps for every field and array in the ingestion contract (spec §6.1.1). |
| D-50 | Lowercased on registration, on the 403 comparison and in the read path. |
| D-52 | The reader stops within one chunk past 1 MiB and cancels the stream, with or without `Content-Length`. |
| D-53 | Extensions (`pg_cron`, Realtime) before the migration push; function execute privileges after it. |
| D-54 | Well-formed tokens only. |
| D-55 | RFC 4648 lowercase base32 alphabet (`a-z2-7`) for the public id; `Bearer` matched case-sensitively. |
| D-58 | Snapshots never remove items (supersedes D-32) |
| D-59 | Final summaries are frozen |
| D-60 | Abandoned items hidden by hand (`hidden_at`), excluded unless `show_hidden` |
| D-61 | No. |
| D-62 | A default-branch snapshot logs an explicit block observation, `raised` or `cleared`, for each issue it lists, at its `content_observed_at`. |
| D-64 | FR-10 amended: unplaced events held 30 days; ignored for final summaries |
| D-65 | 422, recorded as `rejected_payload`; it is a contract failure checked in step 4. |
| D-66 | `tower_apply_push` returns `unknown_repository`; the route answers with the fixed 401 body and records nothing. |
| D-67 | Counts and token numbers are integers ≥ 0; `subtasks.done` ≤ `subtasks.total`; issue `number` ≥ 1; wave `position` ≥ 0. |
| D-69 | The seventh gap is `fidelity_audit` → `shipped`; the sixth is `null`. |
| D-71 | The validator receives `push_retention_days` as a parameter, like the clock; the route reads it from `tower.config`. |
| D-72 | Non-owner blocks are logged in `tower_observations` with key `other`, raised and cleared only by events (`block_raised` with `on_owner` false, `block_cleared`), and walked in `observed_at` order like owner blocks. |
| D-73 | `buildRepositoryTree` and the tree endpoint take `show_hidden` (`true` or `false`, default `false`; any other value is 400). |
| D-74 | `tower_pushes` rows are pruned when `received_at` is more than `push_retention_days` + 1 day old, so a push still within the stale-push limit is always recognised as a duplicate. |
| D-75 | Yes: an event's `issue_number` and every pull request `number` are integers ≥ 1. |
| D-76 | Any path that finds the repository gone — token check, rejection recording or apply — answers the fixed 401 body and records nothing. |
| D-77 | The unique index uses `nulls not distinct` (PostgreSQL 15 or later); S-228's pre-check confirms the hosted database version. |
