# Planner State: control-tower-wave-a

## Run Info

- Task source: `workstream/tasks-control-tower-plan.md` (v1.4), Wave A tasks 1.0–9.0 (S-219–S-227). Task 10.0 / S-228 (#496) excluded: `infra-engineer` pass after this run.
- Integration branch: `integration/control-tower-wave-a` (from `main` at 2916735)
- Repository: llipe/dev-tasks-agent-fleet
- Roadmap row: `prd-control-tower` — Wave A — Ingest (Not started)
- Test plan: `workstream/test-plan-control-tower-wave-a.md` (v1.2); decision log `workstream/decisions-control-tower.md` (D-01–D-79; where a test case predates D-71–D-77, the decision governs)
- Started: 2026-12-01
- Last updated: 2026-12-01 (S-220 merged)

## Story Status

| Sequence | Story ID | Issue # | Status | PR | Branch |
| --- | --- | --- | --- | --- | --- |
| 1 | S-219 | #487 | ✅ Merged | #528 | story/S-219-tower-schema |
| 2 | S-221 | #489 | ✅ Merged | #529 | story/S-221-ingestion-contract |
| 3 | S-220 | #488 | ✅ Merged | #530 | story/S-220-token-lifecycle |
| 4 | S-222 | #490 | ⏳ Pending | — | — |
| 5 | S-223 | #491 | ⏳ Pending | — | — |
| 6 | S-224 | #492 | ⏳ Pending | — | — |
| 7 | S-225 | #493 | ⏳ Pending | — | — |
| 8 | S-226 | #494 | ⏳ Pending | — | — |
| 9 | S-227 | #495 | ⏳ Pending | — | — |

## Current Position

- Next story: S-222 (#490)
- Last merged PR: #530 (merge commit 945716f)
- Integration branch HEAD: 945716f

## Decisions Log

- 2026-12-01: Owner approved the execution plan and pushing the integration and story branches.
- 2026-12-01: Environment constraints accepted by the owner: no Docker or Supabase CLI locally, so integration (L2.5) tests run in CI only and a story merges only on green CI; GitHub access is `gh api` REST only; memo-cli unavailable, so memo fields are `skipped(memo-unavailable)`.
- 2026-12-01: S-219 merged via PR #528. Gates: CI green at 26bba8c (Panel gate with `supabase db reset`, tower-schema 37/37); local test/lint/format:check/typecheck/audit PASS; coverage_gate PASS (qa-engineer); verifier Audit Mode High / Minor, 6 findings (`workstream/fidelity-report-S-219.md`). Planner reviewed and accepted the cross-package change to the code-review `test_seed_contract.py` (task 1.19). memo_intent/memo_outcome: skipped(memo-unavailable). No GitHub approval recorded: the PR author is the repository owner's account, which cannot approve its own PR; the planner review is recorded here and on the PR.
- 2026-12-01: Carry-forward from S-219: DR-1 — narrow `panel/tests/unit/tower-migrations.test.ts` to S-219's own files before S-222 adds a function migration; S-221 validator must reject a non-UUID `push_id`; S-220 rotation revokes before insert; the route reading `push_retention_days` needs a `service_role`-only `public` wrapper. Spec write-backs DR-4 (`tower.config_int`) and DR-5 (`tower_events.kind` nullability) routed to product-engineer, non-blocking.
- 2026-12-01: S-221 merged via PR #529 at 4f23a61. First verifier audit (ea14281) found DR-1 (Major): the validator accepted NUL, lone surrogates, year 0000 and offsets ≥16h, which PostgreSQL refuses. Sent back to the developer before merge; fixed test-first in 46082cc/87cd1c4/4f23a61; verifier re-check: High / Minor. CI green (11/11) at 4f23a61; local gates PASS; coverage_gate PASS (qa-engineer). memo: skipped(memo-unavailable).
- 2026-12-01: Carry-forward from S-221: S-222 must compare `observed_at` as `timestamptz`, never text (DR-4). Open for the owner at the end of the wave: TC-221-21 independent read-through of `docs/reference/tower-ingestion-contract.md` (DR-6); product question whether a SKIPPED coverage gate needs a reason (DR-3, PRD FR-20/AC-11). Spec write-back of the developer's eight open contract decisions (DR-2) routed to product-engineer.
- 2026-12-01: S-220 merged via PR #530 at 15ec60e. First round (922bd88): qa-engineer coverage_gate FAIL on AC-5 (rotation was two requests, not atomic); verifier High/Minor accepted it as drift. Planner followed the spec and sent it back: `public.tower_rotate_token` (one transaction, service_role only), `.retry(false)` on the token lookup, hash-never-in-error tests, `rollback_failed`. Re-check: coverage_gate PASS; verifier High / Minor in scope. CI 11/11 green; integration on real Postgres green at d356548. memo: skipped(memo-unavailable).
- 2026-12-01: Carry-forward from S-220: S-222 must tighten `panel/tests/unit/tower-migrations.test.ts` to catch grants, triggers, views, DML and `do`-block SQL on non-tower objects (verifier D-7) and may add `public.tower_*` functions under the narrowed rules. S-226 must add a runtime test that an unauthenticated Server Action POST to `/tower` is refused (SN-09), map `rollback_failed` and `conflict` in the UI, and must not import tower actions into `(panel)/layout.tsx` or a dynamic-segment page (verifier D-4). OWNER DECISION PENDING: verifier S-220 D-4, pre-existing latent Major — `panel/proxy.ts` matcher skips image-extension paths, so Server Actions on dynamic pages may run without a session; not reproduced; outside this run; awaiting the owner on filing an issue.
