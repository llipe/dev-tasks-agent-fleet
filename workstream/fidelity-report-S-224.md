# Fidelity Report — S-224 (#492) Retention: `tower.prune()` and its daily job

**Fidelity: High** | **Highest drift impact: Minor** | Scope: S-224 (#492), PR #533 `story/S-224-retention-prune` → `integration/control-tower-wave-a`, head `4541bac` (CI 11/11 green)

Drift is non-blocking to PR readiness and issue completion. Findings route to `product-engineer` (`activity-drift-reconciliation`) or `developer` as noted.

## Changelog

| Version | Date | Summary | Author |
| --- | --- | --- | --- |
| 1.0 | 2026-12-01 | Audit Mode, grey-box, against stories v1.5, spec v1.4 §5.1/§5.3, PRD v1.6 (FR-12, FR-13, AC-19), decisions D-15, D-36, D-37, D-45, D-59, D-64, D-67, D-68, D-74, test plan v1.3. | verifier |

## Human-readable summary

The control tower now has a nightly clean-up job. Ninety days after a piece of work ships, the detailed activity history behind it is deleted, while the summary shown on the page (results, times, rework, pull requests, token totals) is kept and locked so it can no longer change. Activity that never matched any known work item is deleted after thirty days, and the record of incoming deliveries is kept for thirty-one days so that a re-sent delivery is still recognised. Nothing at an exact cut-off is deleted. The job never deletes a repository, a PRD, a wave or an issue, and running it a second time does nothing more.

What it does matches what was asked. The gaps are paperwork and test depth: the spec contradicts itself on how long delivery records are kept (the code follows the later decision, correctly); four planned edge-case tests were not written; and one acceptance check ("the summary still renders the same row") waits for the next story, which builds the rendering. Because the first real run deletes data that cannot be recovered, the go-live story should do a dry run first.

## Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| S-224-AC-1 / AC-19 | Events + observations of an issue shipped > `event_retention_days` ago deleted; `summary_final_at` set; summary unchanged | Step 1: `i.shipped_at < v_event_cutoff` (ship time, not `created_at`); observations by `issue_id`, events by `(repository_id, issue_number)` placed or held; `update … set summary_final_at = now() … where summary_final_at is null`; no other column written | Spec §5.1 (`summary_final_at` "set when its events are pruned"), §5.3; D-15, D-59 | TC-224-01 (whole row equal except `summary_final_at` = run's `now()`), -02, -15, -16 | Pass (tree-render half of AC-19 deferred to S-225, DR-3) |
| S-224-AC-2 | Open issues and issues shipped inside the window kept whatever their age | `shipped_at` null never matches `<`; strict `<` keeps exactly-90-days | D-45 | TC-224-03, -04 (exact, −1 ms kept; +1 ms pruned), EC-32 | Pass |
| S-224-AC-3 | Wave-level events pruned by their wave's `shipped_at` | Step 2: `issue_number is null`, joined via `prd_slug` → `tower_prds.slug` (same repository) → `tower_waves.key`, `w.shipped_at < cutoff`; wave rows never written | Spec §5.3 "pruned by their wave's `shipped_at`" | TC-224-05 (exact boundary kept, same key under another PRD kept, wave row incl. `tokens_total` unchanged) | Pass |
| S-224-AC-4 | Push rows > `push_retention_days` + 1 day deleted; unplaced events > `unplaced_event_days` by `received_at` deleted; strict | Step 3: `not placed and received_at < now() − unplaced_event_days`, independent of whether the item ever appeared (D-64); step 4: `received_at < now() − (push_retention_days + 1) days`, any outcome | D-37, D-45, D-64, D-74; spec §5.3 self-contradictory (DR-1) | TC-224-06, -07, -08, -14, EC-21, EC-32 | Pass |
| S-224-AC-5 | `tower-prune` scheduled daily; second run changes nothing | `cron.schedule('tower-prune', '37 3 * * *', $$select tower.prune()$$)` after guarded unschedule (webhook-prune style); idempotent: all deletes re-evaluate to empty, finalize only where null | Spec §5.3 schedule string matches exactly | TC-224-09 (real pg_cron in CI), -10 (digest + global zero counts), -11 | Pass |
| S-224-AC-6 | `tower.config` change takes effect without a migration | Reads `tower.config_int()` per run; bad/missing/≤0 values fall back to defaults (D-67) | D-67 | TC-224-12, -13 (missing, `abc`, empty, `0`, `-5`), -14 | Pass |

## Specific checks requested

- **Predicates.** Ship time, not `created_at`: yes. Strict `<` on all four cutoffs: yes (mutation `<`→`<=` killed per PR). +1 day on push rows: yes (`push_retention_days + 1`). Observations deleted with events: yes. Held events of shipped issues: deleted (choice 2). Wave-level events by wave ship time: yes. Unplaced expiry by `received_at`: yes. One instant per run (`now()` = transaction start), UTC day arithmetic.
- **Summaries untouched.** Only `summary_final_at` is written, only where null; no delete on `tower_issues`, `tower_waves`, `tower_prds`, `tower_repositories`. Wave `tokens_total` is accumulated incrementally in `apply_place_event`, never recomputed from events, so deleting wave-level events cannot change it. Issue recompute (which reads events) never runs on a final issue (D-59).
- **Idempotence.** Holds by construction and by TC-224-10.
- **Definer safety.** `security definer`, `set search_path = pg_catalog, pg_temp` (pg_temp explicit and last), `set timezone = 'UTC'`; every relation schema-qualified (`public.tower_*`, `tower.config_int`); no `execute`/dynamic SQL; `tower.config_int` is invoker and runs as the owner. Grants: `revoke … from public, anon, authenticated; grant … to service_role` (DR-4 on whether `service_role` is needed).
- **Lock order vs `tower_apply_push`: no deadlock path found.** `tower_apply_push` locks exactly one `tower_repositories` row first, then writes only that repository's rows. `tower.prune()` locks every candidate repository row first, in `id` order (LockRows above Sort), then writes only rows of those repositories, so there is no cycle. Two concurrent prunes take the locks in the same order. The step-4 `tower_pushes` delete runs without repository locks. The only wait it can cause is one-way: an `ON CONFLICT` insert of a push_id more than 31 days old waits on the prune, which never waits on that push. A repository deleted concurrently waits at the repository row or, for a repository the run did not lock, makes the prune wait one way on the cascaded `tower_pushes` rows. A candidate that appears after the lock waits for the next run. One cost: pushes to locked repositories block for the whole run (small tables; acceptable). TC-224-16 proves the lock is taken. The planned EC-22 concurrency property (20 interleavings, no deadlock, final state equals a serial order) is not implemented (DR-2).
- **Cron call.** Matches spec §5.3 and the webhook precedent. The job is active as soon as the migration is applied (see Irreversibility).
- **Migration scan (`tower-migrations.test.ts`).** In non-S-219 files it allows exactly `cron.schedule('tower-…', '<digits * / , - space>', $$select tower.<fn>()$$)` and `cron.unschedule('tower-…')`, and refuses everything else (other job names, commands, other cron functions, unschedule by id, DML on `cron.job`). `execute(` and `execute'…'` are now caught. The unit suite passes locally (61/61). Residual gaps are in DR-6.

## Developer's "choices the spec left open"

The PR body lists six. The seventh is inferred from the code, the PR "How" section and test plan v1.3 (TC-224-16).

| # | Choice | Classification |
| --- | --- | --- |
| 1 | Push rows kept `push_retention_days` + 1 day; D-74 governs over spec §5.3's second "older than `push_retention_days`" | Intended. Write-back needed: spec §5.3 and D-36 (DR-1) |
| 2 | A shipped issue's held events are deleted with it, even inside the unplaced window | Intended. Consistent with D-37/D-59 (could never take effect). In practice almost unreachable, because a held event for an existing issue is placed by the next snapshot |
| 3 | Not batched (unlike the webhook prune) | Intended. Supports "twice changes nothing"; revisit if volume grows |
| 4 | Returns jsonb counts | Intended. Also enables a rolled-back dry run (see Irreversibility) |
| 5 | `summary_final_at` set only where null, to the run's `now()` | Intended. Required for AC-5 idempotence and D-59 |
| 6 | TC-224-01's `buildRepositoryTree` comparison moved to S-225 | Intended, with an open obligation: no S-225 case or task names it yet (DR-3) |
| 7 | Lock every candidate repository `FOR UPDATE` in id order before any change; late candidates wait for the next run | Intended. Correct application of D-59/D-68; no deadlock (above) |

None is a defect.

## Drift catalog

All items are **non-blocking** to PR readiness and to issue completion.

| ID | Description | Impact | Intent | Evidence | Route |
| --- | --- | --- | --- | --- | --- |
| DR-1 | Spec §5.3's `tower.prune()` bullet states push retention twice ("`push_retention_days` + 1 day" and "older than `push_retention_days`"), and D-36 still says push rows "expire at 30 days"; D-74 (Supersedes "—") governs. Code, test plan v1.3 and contract v1.3 follow D-74 | Minor | Intended | Spec §5.3; decision log D-36/D-74; migration header lines 16–19 | `product-engineer`: drop the second clause in spec §5.3; mark D-36's push-row sentence superseded by D-74 |
| DR-2 | Planned PRU edge cases not implemented and not declared deferred: EC-18 (hidden shipped issue pruned), EC-22 (prune ∥ apply_push, 20×, no deadlock, serial-equivalent), EC-23 (removed repository), EC-24 (shipped wave with an open issue). The traceability matrix lists them as the edge evidence for S-224-AC-1/2/3/5 and AC-19; the PR's AC→cases table omits them. Behaviour is correct by inspection (no `hidden_at` predicate, repository-scoped deletes, no deadlock path) | Minor | Unintended | `traceability-matrix-control-tower-wave-a.md` rows 120–125, 198; `tower-prune.test.ts` cites EC-21/EC-32 only | `developer`: add the four cases (EC-22 first) in this PR or a tracked follow-up |
| DR-3 | AC-19's "summary still renders the same row" is verified at row level only; the `buildRepositoryTree` comparison moved to S-225, but no S-225 task or test case carries it | Minor | Intended | Test plan v1.3 TC-224-01; tasks 7.x | `product-engineer`: add the AC-19 render check to S-225's task list and test plan |
| DR-4 | `service_role` EXECUTE on `tower.prune()` is not needed by the job (pg_cron runs it as the owner). It follows the `webhook.prune_deliveries` precedent and #357; the `tower` schema is not exposed through PostgREST, so only a direct SQL session as `service_role` can call it. The spec and story are silent; TC-224-11 asserts it | Minor | Undetermined | Migration lines 172–173; `supabase/config.toml` schemas; webhook_prune.sql lines 44–45 | `product-engineer`: confirm keeping it (manual or dry-run use) or revoke for least privilege |
| DR-5 | Test plan changelog row v1.3 is inserted above v1.2 (out of order). The traceability matrix (verifier-owned) does not yet list TC-224-15/16. Content of the v1.3 edits is faithful to D-37, D-45, D-59, D-68, D-74 | Minor | Unintended | `test-plan-control-tower-wave-a.md` lines 9–10 | `developer`: move the row; verifier updates the matrix in its next Design pass |
| DR-6 | Migration-scan residual gaps: S-219 (strict) mode refuses only `cron.schedule`, although the new comment says S-219 files "may not touch cron at all" (`cron.unschedule`/`alter_job` pass there); a quoted `"cron".schedule(` or an unqualified call after `set search_path` evades the cron matcher. No current migration exploits either | Minor | Unintended | `tower-migrations.test.ts` `violations()` strict branch, `cronViolations()` regex | `developer` |
| DR-7 | Runbook coverage (FR-49b): four migration/data steps (6.2–6.5) that schedule an irreversible deleting job, with no runbook added or updated under `docs/runbooks/` | Minor | Undetermined | Task list 6.2–6.5; no `docs/runbooks/` change in diff | Owner `developer` (setup/migration); may land with the S-228 live apply. Advisory |
| DR-8 | Freezing is driven by sender-reported ship times. A first `tower sync` that backfills issues whose `shipped` cell is more than 90 days old gets them frozen and their raw data deleted at the first 03:37 UTC after apply. This matches the spec, but the PR's "nothing qualifies at go-live" holds only without backfill | Minor | Undetermined | Step 1 predicate; spec §8.3 `shipped_at` = cell `observed_at` | `product-engineer` / S-228 (see Irreversibility) |

## Irreversibility (advisory)

The PR helps in three ways. The jsonb counts make a dry run possible: `begin; select tower.prune(); rollback;` reports what a real run would delete. Bad config cannot widen the cutoffs (D-67 fallback, values < 1 refused). The rollback and impact notes are in the PR. What it does not do: the job is registered **active** in the same migration, so the first deletion happens at the next 03:37 UTC after apply, with no human step in between. Recommended for S-228 (live apply):

1. Before applying, or right after with the job paused, run the rolled-back dry run, or count queries for each of the four predicates, and record the counts.
2. Consider applying with `cron.alter_job(<id>, active => false)` until the owner has seen the counts, then enable. Or confirm that no backfilled history older than 90 days or 30 days exists.
3. Record the first real run's returned counts in the S-228 evidence.

## Edge-case and randomized outcomes

- TC-224-01..16, EC-21 and EC-32 are implemented (18/18 green in CI against real Supabase/pg_cron per the PR). EC-18, EC-22, EC-23 and EC-24 are missing (DR-2).
- RT-03 hardening (tests only): seed 222003 kept. The `waiting_seconds` non-monotonic deviation matches the test plan RT-03 row and D-34, so it is not a finding.
- **Documentation structure:** `core/checks` is not present in this checkout, so `checkDocsStructure` was not run. The diff touches one doc (`docs/reference/tower-ingestion-contract.md` v1.3). Its additions are faithful: held events expire after `unplaced_event_days`, raw events of an issue or wave go 90 days after ship, and duplicates are recognised for `push_retention_days` + 1 day (D-37, D-64, D-15, D-74).
- **Vocabulary conformance:** the diff adds no `export` lines, so there are no findings.
- **Roadmap mismatch:** not applicable. S-224 does not complete Wave A (S-225 to S-228 remain).

## Recommendations

| Item | Next step |
| --- | --- |
| DR-1 | `product-engineer` spec/decision-log write-back |
| DR-2 | `developer` adds EC-18, EC-22, EC-23, EC-24 (or opens a tracked follow-up) |
| DR-3 | `product-engineer` adds the AC-19 render check to S-225 |
| DR-4 | `product-engineer` confirms or revokes the `service_role` grant |
| DR-5 | `developer` reorders the changelog row; verifier updates the matrix |
| DR-6 | `developer` tightens the strict cron rule and the quoted-identifier case |
| DR-7, DR-8 | S-228 runbook with a dry-run or count step before the job is enabled |
