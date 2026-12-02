# Fidelity Report — S-219 (#487) Tower schema: `tower_*` tables, `tower.config`, deny-all RLS

**Fidelity: High** · **Highest drift impact: Minor** · 6 drift items (0 Critical, 0 Major, 6 Minor), all non-blocking
Scope: story S-219 / issue #487 · branch `story/S-219-tower-schema` @ `26bba8c` · PR #528 into `integration/control-tower-wave-a` · delivered scope `git diff origin/integration/control-tower-wave-a...origin/story/S-219-tower-schema` (7 files, +1862/−24, 5 commits) · first story of Wave A
Audit status: **complete**, not blocked. All eight story ACs have codebase, workstream and test evidence. TC-219-01 to TC-219-23 are implemented: 22 at Layer 2.5 in `panel/tests/integration/tower-schema.test.ts`, and TC-219-17 at Layer 1 in `panel/tests/unit/tower-migrations.test.ts`. TC-219-18 is covered by the full existing suite in CI. The auditor did not re-run the suite: the caller reports CI green on the PR. Every table, column, key and index of spec §5.1, the 16 literal keys of §5.2, `nulls not distinct` (D-77), the accepted-only partial index (D-33), `tower_events (repository_id, push_id)` (D-36), `hidden_at` with no removal columns (D-58, D-60), the five `tower.config` defaults with a fallback for non-numeric values (D-67), deny-all RLS and additive-only migrations are all delivered as specified. Nothing contradicts D-19, D-33, D-36, D-49, D-50, D-58, D-60, D-62, D-67, D-72 or D-77. The drift items are one forward-compatibility trap in a test, one partial assertion, one change outside the story's area, work built beyond the ACs, one ambiguous spec sentence, and one advisory runbook finding.

## Changelog

| Version | Date       | Change                                    | Author   |
| ------- | ---------- | ----------------------------------------- | -------- |
| 1.0     | 2026-12-01 | Initial Audit Mode report for S-219 #487. | verifier |

## 1. Human-readable summary

This story builds the storage for the Control Tower. Nothing uses it yet. It creates nine tables:

- registered repositories;
- the access tokens repositories send with their reports;
- a small "something changed" marker per repository;
- a record of every report received;
- PRDs, waves and issues;
- raw events;
- a time-ordered log of what each issue went through.

It also adds a small settings table that holds five defaults: when a repository counts as stale (24 hours), and how long to keep events (90 days), report records (30 days), shipped items in view (14 days) and events that never found their item (30 days). A setting that is not a valid number falls back to its default.

The database itself enforces the story's rules:

- A repository name must be lowercase `owner/name`.
- A repository can have only one active token.
- Only a report that was accepted counts as "already seen". A rejected one can be sent again.
- The same event, or the same log entry, is never stored twice.
- An issue's steps and a wave's stages accept only the 16 agreed names and the five agreed results.
- PRDs, waves and issues can be hidden by hand. Nothing removes them automatically.
- No one outside the server can read or write any of these tables.
- Deleting a repository deletes everything that belongs to it.
- No existing table was changed.

The developer also added checks the story did not ask for, all consistent with the spec: numbers that cannot be negative, the token format, and a helper that reads a setting safely. They also fixed one test in the code-review agent, which broke only because these new files are newer than its own.

One test that confirms these files change nothing else is written too broadly. It will fail as soon as the next stories add their own Control Tower files (S-222, S-224, Wave B), and it needs narrowing before then (DR-1).

## 2. Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| S-219-AC-1 | Nine tables exist with the columns, keys and indexes of spec §5.1 | `20261201120000_tower_schema.sql`: all nine tables. Every §5.1 column is present, including `lanes_observed_at`, `contract_version`, `is_default_branch`, wave `tokens_total`/`models`, issue `blocked`, `summary_final_at` and `workflow_agents`. The unique keys are `full_name`, `public_id`, `(repository_id, slug)`, `(prd_id, key)` and `(repository_id, number)`. All six §5.1 indexes exist, including the partial index `tower_events (repository_id) where placed = false`. Every child table cascades from `tower_repositories` (waves through PRDs, observations through issues). No foreign key points to `repositories` (D-19). | Task 1.6 ticked | TC-219-01 (columns; unique and lookup indexes by `pg_indexes` regex), TC-219-02, TC-219-03 (cascade, other repository untouched), TC-219-04 (enum checks and `stale_threshold_hours` 0/721 rejected, 1/720/null accepted), TC-219-05 (no non-tower foreign key) | Pass (DR-4, DR-5) |
| S-219-AC-2 | `full_name` unique, lowercase `owner/name` only; normalized before insert (D-50) | `uq_tower_repositories_full_name`; CHECK `^[a-z0-9_.-]+/[a-z0-9_.-]+$`. The database rejects an uppercase name rather than lowercasing it. The migration comment says the panel lowercases before insert. That normalization is S-220's `registerTowerRepository` AC ("an uppercase name is normalized to lowercase", D-50). | Task 1.7 ticked | TC-219-06 (three valid shapes), TC-219-07 (repeat rejected; `LLIPE/RIEL` and `Llipe/riel` never stored; seven malformed values rejected) | Pass |
| S-219-AC-3 | Accepted-only push uniqueness, nullable `push_id`/`kind` (D-33); `tower_events (repository_id, push_id)` unique (D-36); observation key with `nulls not distinct` (D-34, D-62, D-77); `hidden_at` and no removal columns (D-58, D-60) | `uq_tower_pushes_accepted ... where outcome = 'accepted'`; `push_id`, `kind` nullable. `uq_tower_events_repository_push`. `uq_tower_observations_key (issue_id, kind, key, value, observed_at, drift_findings) nulls not distinct`. The local stack is PostgreSQL 17 (`supabase/config.toml`). S-228 owns the hosted-version pre-check. `hidden_at timestamptz` (nullable) on PRDs, waves and issues. No `removed_at`, `seen_on_default` or `last_default_snapshot_sent_at`. | Task 1.8 ticked | TC-219-19/20 (six inserts succeed; a second accepted X fails; X accepted under another repository succeeds), TC-219-21 (duplicate event fails; null-drift duplicate observation fails; +1 ms and a different value succeed), TC-219-22 (drift is part of the key), TC-219-23 (`hidden_at` nullable and null by default; forbidden columns absent) | Pass |
| S-219-AC-4 | Second active token rejected; revoked + active allowed | `uq_tower_tokens_one_active on (repository_id) where revoked_at is null`. Also `public_id ~ '^[a-z2-7]{12}$'` and `octet_length(secret_hash) = 32` (D-55). | Task 1.9 ticked | TC-219-08, TC-219-09 (two revoked + one active; a second repository; a reused `public_id` rejected), plus a malformed `public_id` and a 31-byte hash rejected | Pass |
| S-219-AC-5 | `steps`/`stages` reject unknown keys and results; a missing key is allowed (D-49) | `tower.cells_valid(jsonb, text[])` checks the whole value is an object, each key is in the list, each cell is an object, and `result` is one of the five strings. Step keys `plan, test_design, build, quality_gates, coverage_gate, fidelity_audit, merged, shipped` and stage keys `refine, spec, stories, publish, plan, build, audit, ship` match §5.2 literally. The default is `'{}'`. | Task 1.10 ticked | TC-219-10 (empty object, one key, all eight keys × five results; default `{}`), TC-219-11 (`deploy`, cross-list `refine`/`merged`, `done`, `PASSED` rejected; `plan`/`build` accepted in both), TC-219-12 (`skipped` with no reason accepted) | Pass |
| S-219-AC-6 | `tower.config` holds the five defaults | `20261201121000_tower_config.sql`: key/value table like `webhook.config`, with exactly the five rows `24/90/30/14/30`, and service_role-only grants. `tower.config_int(text)` returns the default when a value is missing, empty, not a whole number, below 1 or longer than 5 digits. An unknown key raises `22023`. | Task 1.11 ticked | TC-219-13 (exactly five rows), `config_int` test (`abc`, empty, `-1`, `0`, `1.5`, `999999` and a deleted row each fall back; `48` is honoured; an unknown key raises), TC-219-14 (no schema, table or function privilege for anon or authenticated; PostgREST anon read returns nothing) | Pass (DR-4) |
| S-219-AC-7 | RLS on, no policy, picked up by `rls-deny-all` unedited | `enable row level security` on all nine tables; no `create policy`. `rls-deny-all.test.ts` is not in the diff and enumerates `information_schema.tables` dynamically. | Task 1.12 ticked | TC-219-15 (`relrowsecurity` true and zero policies on all nine), TC-219-16 (the same enumeration query contains the nine tables; as anon, every table reads 0 rows with every table seeded; anon insert refused on **two** tables) | Pass (DR-2) |
| S-219-AC-8 | No existing table altered | The only objects created are `tower_*` tables and indexes in `public`, plus the `tower` schema, `tower.config`, `tower.cells_valid` and `tower.config_int`. There is no `alter`, `drop`, policy, publication or cron statement. `panel/lib/supabase/types.ts` only adds code. | Task 1.13 ticked | TC-219-17 (L1 SQL scan), a test that no tower table is in `supabase_realtime`, TC-219-18 (existing suites green in CI per the caller) | Pass (DR-1, DR-3) |

## 3. Drift catalog

Every item below is **non-blocking** to PR #528 readiness and to issue #487 completion. Each one routes to `product-engineer`'s `activity-drift-reconciliation`.

| ID | Description | Impact | Intent | Evidence |
| -- | ----------- | ------ | ------ | -------- |
| DR-1 | **The additivity scan will break on the next tower migrations.** `tower-migrations.test.ts` selects every `^\d{14}_tower_[a-z_]+\.sql$` file and applies S-219's rules to each one: functions only in the `tower` schema, and no `cron.schedule`, `alter publication` or `drop`. The task list plans `<ts>_tower_apply_push.sql`, which by spec §5.3 creates `public.tower_apply_push`, and `<ts>_tower_prune.sql`, which by §5.3 calls `cron.schedule('tower-prune', …)`. §5.4 also plans a Realtime publication migration for Wave B. S-222 and S-224 will therefore fail this test without any defect of their own, and will have to edit it. | Minor | Unintended | `panel/tests/unit/tower-migrations.test.ts` file filter and per-file assertions; spec §5.3, §5.4; `workstream/tasks-control-tower-plan.md` Relevant Files |
| DR-2 | **The anon write denial is asserted on 2 of 9 tables.** TC-219-16 expects "anon insert is refused on all nine", and the story asks that "anon is denied on every table". The test refuses anon inserts only into `tower_repositories` and `tower_change_markers`. Reads are checked on all nine, and the unedited `rls-deny-all` checks reads only. The risk is low: TC-219-15 proves RLS is on with zero policies on all nine tables, which denies writes by construction. | Minor | Unintended | `tower-schema.test.ts` "TC-219-16: the anon role reads no row and cannot insert…"; test plan TC-219-16 |
| DR-3 | **Change outside the story's area: the code-review agent's seed test.** `test_migration_file_name_sorts_after_existing_migrations` asserted that only `*_seed_*_agent.sql` files sort after the code-review seed. The tower migrations sort later and failed it in CI. The test now flags only later non-seed migrations whose SQL, with comments stripped, names `agents`. The auditor checked this: the newest seed (`20261125120000_seed_code_review_agent.sql`) writes only `agents`, so the guarantee still holds. The change is recorded as task 1.19 ("Discovered") in commit `c9af9de`. | Minor | Intended | `agents/code-review/app/codeReview/tests/unit/test_seed_contract.py`; task 1.19 |
| DR-4 | **Built beyond S-219's ACs, consistent with the spec.** (a) `tower.config_int(text)` is a named accessor, and its fallback is stricter than D-67's "not a number". A value below 1 or longer than 5 digits also falls back (mirroring `webhook.delivery_retention_days`), and an unknown key raises. (b) `tower.cells_valid()` backs the §5.2 checks. (c) The schema repeats contract bounds as CHECKs: issue `number` ≥ 1 and event `issue_number` ≥ 1 (D-75); wave `position` ≥ 0; counters and tokens ≥ 0; `subtasks_done` ≤ `subtasks_total` (D-67); `public_id` alphabet and 32-byte `secret_hash` (D-55); the seven event kinds; observation `kind`/`key`/`value` per D-72; `pull_requests` must be an array. (d) Columns and an index §5.1 does not list: `created_at` on tokens, PRDs, waves and issues; identity PKs on `tower_pushes` and `tower_observations`; `idx_tower_issues_prd`. (e) `TowerTokenRow` deliberately omits `secret_hash`. None of these conflicts with the spec. Later stories inherit (a) as the way to read a setting, and must write values that satisfy (c). | Minor | Intended | Both migrations; `panel/lib/supabase/types.ts` header comment |
| DR-5 | **`tower_events.kind` is `not null`, but §5.1 is ambiguous.** §5.1 lists "`kind`, `issue_number`, `prd_slug`, `wave_key` (all nullable)". The ER diagram marks only `issue_number` nullable, and §6.1 requires `event.kind`. The delivered `not null` plus the seven-kind CHECK matches the contract. The spec sentence reads as if `kind` may be null. | Minor | Undetermined | Spec §5.1 `tower_events` paragraph vs ER diagram; migration `tower_events` |
| DR-6 | **Runbook-coverage advisory (FR-49b).** The task list has three or more migration/data steps (1.2 write migrations, 1.4 rollback and impact notes, 1.5 local apply), and the PR adds and updates no file under `docs/runbooks/`. The live apply is S-228 (task 10.0). The operating runbook `docs/runbooks/control-tower.md` is S-227's AC, and the local `supabase db reset` is routine. A separate runbook for this schema-only story is therefore unlikely to be worth writing. Owner: `developer` (setup and migration). | Minor | Intended | `workstream/tasks-control-tower-plan.md` 1.2/1.4/1.5; story S-227 ACs |

## 4. Edge-case and randomized test outcomes

- **Edge-case matrix (story):** all covered. Uppercase and malformed `full_name` (TC-219-07); unknown step key and cross-list keys (TC-219-11); `skipped` with no reason accepted (TC-219-12); cascade on repository delete, with the other repository untouched (TC-219-03).
- **Plan cases:** 23 of 23 TC-219 cases are implemented. TC-219-21 and TC-219-22 follow the D-62/D-77 rewrites. TC-219-23 follows D-58/D-60. TC-219-16's insert half is partial (DR-2).
- **Randomized tactics:** none are planned for S-219. There are no seeds to record.
- **Test isolation:** every writing test runs in a transaction that is rolled back. The Layer 2.5 suite is gated by `probeLocalDb`, and in CI `REQUIRE_LOCAL_DB=1` turns an unreachable stack into a failure, so a skip cannot pass as green.
- **Documentation structure:** not run. `core/checks` (`checkDocsStructure`) does not exist in this repository. S-219 adds and changes no documentation.
- **Vocabulary conformance:** no findings. `docs/domain/ubiquitous-language.md` is `status: unfilled` and defines no terms, so it forbids nothing. `checkExportedIdentifiers` is unavailable for the same reason as above. A manual read of the new `Tower*` exports found nothing that conflicts with D-31: `TowerResult` uses "result", and "status" appears only in `TowerRoadmapStatus`, which D-31 allows.
- **Roadmap:** no finding. `docs/roadmap.md` shows Control Tower Wave A as `Not started`. S-219 does not complete the wave, and `planner` updates the row in the consolidated PR.

## 5. Recommendations

| Item | Next step | Owner |
| ---- | --------- | ----- |
| DR-1 | Restrict the per-file additivity rules to the two S-219 files, or allow `public.tower_*` functions and the `tower-prune` `cron.schedule`/`supabase_realtime` statements the spec plans. Do this before S-222 opens, so S-222 is not made to edit S-219's test. | `developer` fix |
| DR-2 | Extend the anon insert loop to all nine tables (one row shape per table), or record in the test plan that TC-219-15 covers the write half. | `developer` fix (optional) |
| DR-3 | Mention the relaxed seed-ordering test in PR #528's body so the code-review owner sees it. No code change. | `no action needed` (write-back: task 1.19 already records it) |
| DR-4 | Write back to spec §5.3: `tower.config_int(key)` is the accessor, and the fallback covers values that are missing, non-numeric, < 1, or longer than 5 digits. Optionally note in §5.1 that the schema repeats the D-55/D-67/D-75 bounds as CHECKs. | `product-engineer` spec write-back |
| DR-5 | Reword §5.1 to "`kind`; `issue_number`, `prd_slug`, `wave_key` (nullable)". | `product-engineer` spec clarification |
| DR-6 | Confirm S-227's runbook covers migration apply and rollback for the tower schema. Nothing to write in S-219. | `no action needed` |
