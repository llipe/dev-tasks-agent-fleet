# Planner State: control-tower-wave-a

## Run Info

- Task source: `workstream/tasks-control-tower-plan.md` (v1.4), Wave A tasks 1.0–9.0 (S-219–S-227). Task 10.0 / S-228 (#496) excluded: `infra-engineer` pass after this run.
- Integration branch: `integration/control-tower-wave-a` (from `main` at 2916735)
- Repository: llipe/dev-tasks-agent-fleet
- Roadmap row: `prd-control-tower` — Wave A — Ingest (Not started)
- Test plan: `workstream/test-plan-control-tower-wave-a.md` (v1.2); decision log `workstream/decisions-control-tower.md` (D-01–D-79; where a test case predates D-71–D-77, the decision governs)
- Started: 2026-12-01
- Last updated: 2026-12-01 (S-226 merged)

## Story Status

| Sequence | Story ID | Issue # | Status | PR | Branch |
| --- | --- | --- | --- | --- | --- |
| 1 | S-219 | #487 | ✅ Merged | #528 | story/S-219-tower-schema |
| 2 | S-221 | #489 | ✅ Merged | #529 | story/S-221-ingestion-contract |
| 3 | S-220 | #488 | ✅ Merged | #530 | story/S-220-token-lifecycle |
| 4 | S-222 | #490 | ✅ Merged | #531 | story/S-222-apply-push |
| 5 | S-223 | #491 | ✅ Merged | #532 | story/S-223-ingest-endpoint |
| 6 | S-224 | #492 | ✅ Merged | #533 | story/S-224-retention-prune |
| 7 | S-225 | #493 | ✅ Merged | #534 | story/S-225-read-contract |
| 8 | S-226 | #494 | ✅ Merged | #535 | story/S-226-tower-page |
| 9 | S-227 | #495 | ⏳ Pending | — | — |

## Current Position

- Next story: S-227 (#495)
- Last merged PR: #535 (merge commit 2f83722)
- Integration branch HEAD: 2f83722

## Decisions Log

- 2026-12-01: Owner approved the execution plan and pushing the integration and story branches.
- 2026-12-01: Environment constraints accepted by the owner: no Docker or Supabase CLI locally, so integration (L2.5) tests run in CI only and a story merges only on green CI; GitHub access is `gh api` REST only; memo-cli unavailable, so memo fields are `skipped(memo-unavailable)`.
- 2026-12-01: S-219 merged via PR #528. Gates: CI green at 26bba8c (Panel gate with `supabase db reset`, tower-schema 37/37); local test/lint/format:check/typecheck/audit PASS; coverage_gate PASS (qa-engineer); verifier Audit Mode High / Minor, 6 findings (`workstream/fidelity-report-S-219.md`). Planner reviewed and accepted the cross-package change to the code-review `test_seed_contract.py` (task 1.19). memo_intent/memo_outcome: skipped(memo-unavailable). No GitHub approval recorded: the PR author is the repository owner's account, which cannot approve its own PR; the planner review is recorded here and on the PR.
- 2026-12-01: Carry-forward from S-219: DR-1 — narrow `panel/tests/unit/tower-migrations.test.ts` to S-219's own files before S-222 adds a function migration; S-221 validator must reject a non-UUID `push_id`; S-220 rotation revokes before insert; the route reading `push_retention_days` needs a `service_role`-only `public` wrapper. Spec write-backs DR-4 (`tower.config_int`) and DR-5 (`tower_events.kind` nullability) routed to product-engineer, non-blocking.
- 2026-12-01: S-221 merged via PR #529 at 4f23a61. First verifier audit (ea14281) found DR-1 (Major): the validator accepted NUL, lone surrogates, year 0000 and offsets ≥16h, which PostgreSQL refuses. Sent back to the developer before merge; fixed test-first in 46082cc/87cd1c4/4f23a61; verifier re-check: High / Minor. CI green (11/11) at 4f23a61; local gates PASS; coverage_gate PASS (qa-engineer). memo: skipped(memo-unavailable).
- 2026-12-01: Carry-forward from S-221: S-222 must compare `observed_at` as `timestamptz`, never text (DR-4). Open for the owner at the end of the wave: TC-221-21 independent read-through of `docs/reference/tower-ingestion-contract.md` (DR-6); product question whether a SKIPPED coverage gate needs a reason (DR-3, PRD FR-20/AC-11). Spec write-back of the developer's eight open contract decisions (DR-2) routed to product-engineer.
- 2026-12-01: S-220 merged via PR #530 at 15ec60e. First round (922bd88): qa-engineer coverage_gate FAIL on AC-5 (rotation was two requests, not atomic); verifier High/Minor accepted it as drift. Planner followed the spec and sent it back: `public.tower_rotate_token` (one transaction, service_role only), `.retry(false)` on the token lookup, hash-never-in-error tests, `rollback_failed`. Re-check: coverage_gate PASS; verifier High / Minor in scope. CI 11/11 green; integration on real Postgres green at d356548. memo: skipped(memo-unavailable).
- 2026-12-01: Carry-forward from S-220: S-222 must tighten `panel/tests/unit/tower-migrations.test.ts` to catch grants, triggers, views, DML and `do`-block SQL on non-tower objects (verifier D-7) and may add `public.tower_*` functions under the narrowed rules. S-226 must add a runtime test that an unauthenticated Server Action POST to `/tower` is refused (SN-09), map `rollback_failed` and `conflict` in the UI, and must not import tower actions into `(panel)/layout.tsx` or a dynamic-segment page (verifier D-4). OWNER DECISION PENDING: verifier S-220 D-4, pre-existing latent Major — `panel/proxy.ts` matcher skips image-extension paths, so Server Actions on dynamic pages may run without a session; not reproduced; outside this run; awaiting the owner on filing an issue.
- 2026-12-01: S-222 merged via PR #531 at 8a5f744. First round (ecb71df): verifier High/Minor with a reproduced arrival-order bug in linked PRs (DR-1); qa-engineer coverage_gate FAIL (RT-03 missing, D-72 arrival order untested, helper privileges partial). Sent back; fixed with `tower.apply_merge_pull_requests`, RT-03, a D-72 permutation case, owner-only helper checks. Re-check: coverage_gate PASS; verifier High/Minor. CI 11/11 (panel job re-run once after a Supabase CLI download rate limit). memo: skipped(memo-unavailable).
- 2026-12-01: Carry-forward from S-222 to S-224 (migration story): close the DR-5 remainder (`execute(` without a space in a function body passes `tower-migrations.test.ts`); in `tower-apply-push-random.test.ts`, RT-03 should also check the PR list only grows and assert the frozen-issue check is non-vacuous, and fix the stale `universe()` comment. To S-225: issue `models` is `[]` when no session ended (render as null); linked-PR elements carry `observed_at`. Spec write-backs for product-engineer: DR-2 (14 open decisions, note on D-62), DR-3 (omitted scalar on first insert is order-dependent), DR-6 (`pull_requests` merges by number).
- 2026-12-01: S-223 merged via PR #532 at 6000d3a. coverage_gate PASS; verifier High/Minor (DR-1–DR-7 Intended → spec write-back). Verifier DR-8: `panel/AGENTS.md`, written by `next dev` (an agent-instruction file), was committed out of scope; planner had it removed before merge (6000d3a). The dev-server log also printed an instruction for agents (`next upgrade --agent=security`); not acted on. CI 11/11 (an unrelated E2E timing failure re-run once on abdbe67). memo: skipped(memo-unavailable).
- 2026-12-01: Carry-forward from S-223 to S-227: test the 1 MiB cap with an honest `Content-Length` (1048576 read, 1048577 → 413 before any read) and run a real-server smoke test of the ingest endpoint (open sub-task 5.15); the release-gate probe requires the body `{ "status": "unauthorized" }`. OWNER DECISIONS PENDING: (1) file an issue for the proxy image-extension gap (S-220 D-4); (2) what to do with the `next dev`-generated `panel/AGENTS.md` (commit, `.gitignore`, or leave untracked).
- 2026-12-01: S-224 merged via PR #533 at b8e1e93. First round (4541bac): verifier High/Minor; qa-engineer FAIL (EC-18/22/23/24 untested). Sent back; tests added (EC-22 concurrency with both orders observed, 16/4 in CI). Re-check: coverage_gate PASS. Verifier not re-run: the fix round changed tests and workstream files only. The developer correctly declined the planner's request to assert `waiting_seconds` never falls (false by design under D-34). CI 11/11, no re-run. memo: skipped(memo-unavailable).
- 2026-12-01: Carry-forward from S-224 — to S-225: AC-19's render check (a pruned issue's summary renders the same row via `buildRepositoryTree`). To S-227 runbook and S-228: the first live run of `tower.prune()` irreversibly deletes raw data past retention; do a rolled-back dry run (`begin; select tower.prune(); rollback;`) or apply with the job paused, and document it. Spec write-backs (product-engineer): D-36/§5.3 push-retention wording vs D-74; whether `service_role` keeps execute on `tower.prune()`.
- 2026-12-01: S-225 merged via PR #534 at f3b1b69, first round. coverage_gate PASS; verifier High/Minor (ten developer choices all Intended). Added migration `20261201125000_tower_read.sql` (`public.tower_read_context`, read-only, service_role-only) although the task list said none. CI 11/11. memo: skipped(memo-unavailable).
- 2026-12-01: Advisory follow-ups from S-225 (not fixed): name-test and document the never-accepted `rejected_since` fallback (D-35); RT-08 has an always-true assertion and checks only summed `issues_total`; `held_events`/`pushes_last_day` default to 0 when a repository has no counter row. Spec write-backs (product-engineer): §5.4/§11 added migration, §6.2 nullable scalars and `hidden`, §11 "one aggregate query", D-73 hidden work never counts toward staleness, §8.3 `recent` keep rules, EC-13 window 0 → 14.
- 2026-12-01: To S-226: the page must not import tower actions into `(panel)/layout.tsx` or a dynamic-segment page (S-220 D-4); add the runtime test that an unauthenticated Server Action POST to `/tower` is refused (SN-09); map `rollback_failed`, `conflict`, `not_found` in the UI; show "pushes rejected since" and held events (D-35, D-37); reveal tokens once.
- 2026-12-01: S-226 merged via PR #535 at 6a6c945. First round (c1bbac5): coverage_gate PASS; verifier High/Minor; sent back for a focus trap on the tower dialogs (qa gap, verifier DR-6), `towerLoginLine` everywhere, and test hardening (SC-02 positive controls, SC-08 keyboard-only with document/`<main>`/page overflow checks, D-4 guard resolving dynamic imports and re-exports). Re-check: verifier High/Minor. CI 11/11, Playwright 58/58. memo: skipped(memo-unavailable).
- 2026-12-01: Follow-ups from S-226 (Wave B / product-engineer): DR-4 token-state indicator after revoke (OWNER DECISION); DR-8 import guard does not follow re-exports through other files in `app/(panel)/tower/`; DR-9 first registration from the empty state renders a non-inert list while the reveal is open; other panel dialogs share the focus-trap gap; confirm `dev-tasks tower login --url --token` flags in the dev-tasks PRD.
