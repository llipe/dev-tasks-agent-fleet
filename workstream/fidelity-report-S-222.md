# Fidelity Report — S-222 (#490) `tower_apply_push`: merge, deduplicate, place events, summarize

**Fidelity: High** · **Highest drift impact: Minor** · 5 drift items (DR-1 to DR-5, all Minor), all non-blocking
Scope: story S-222 / issue #490 · branch `story/S-222-apply-push` @ `ecb71df` · PR #531 into `integration/control-tower-wave-a` · delivered scope `git diff origin/integration/control-tower-wave-a...origin/story/S-222-apply-push` (8 files, +4246/−28)
Audit status: **complete**, not blocked. All 11 story ACs pass, and so do PRD AC-6, AC-8 and AC-13. Every live TC-222 case in test plan v1.2 is implemented; TC-222-11 and TC-222-45 were deleted by the plan itself. RT-01, RT-02, RT-05, RT-09 and RT-10 are seeded and replayable. CI is reported green at `ecb71df`. The auditor re-ran `tower-migrations.test.ts` and `tower-queries.test.ts` locally (58 pass). The auditor also loaded the four tower migrations into a scratch PostgreSQL 16, not the Supabase stack, to check privileges and two arrival-order scenarios. One Unintended defect was found and reproduced. The `pull_requests` list can depend on arrival order when a later snapshot omits the field (DR-1).

## Changelog

| Version | Date       | Change                                    | Author   |
| ------- | ---------- | ----------------------------------------- | -------- |
| 1.0     | 2026-12-01 | Initial Audit Mode report for S-222 #490. | verifier |

## 1. Summary in plain language

This story builds the part of the panel that takes each report a repository sends and merges it into one consistent picture. It keeps the newest result for each step. It recognises a report it has already received. It holds back an event until the item it describes appears. It recalculates rework and waiting time so the order reports arrive in does not matter. A report never deletes anything, and an item whose history has been archived is never changed again.

The delivered behaviour matches the request. One small exception: a pull request linked to an issue by an event can be kept or lost depending on arrival order. This happens only when a later snapshot leaves out the issue's pull-request list entirely. The developer also settled 14 points that the specification left open. All of them are reasonable and consistent with the decisions, and they should be written back into the specification. The test that guards the migration's boundaries accepts this migration for the right reasons. Its dynamic-SQL rule is narrower than its name suggests. Nothing here blocks the PR.

## 2. Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| S-222-AC-1 | Duplicate `push_id` → `duplicate` row, no tower data; rejected-only id applied (AC-6, D-33, D-35) | `tower_apply_push` l.728–742: insert `on conflict (repository_id, push_id) where outcome='accepted' do nothing`. Otherwise a `duplicate` row is written, only `last_received_at` and `last_push_outcome` are set, and the call returns before any tower write | spec §8.1 step 2; D-25/33/35 | TC-222-01/02/03/42/43/34, RT-02 | Pass |
| S-222-AC-2 | Newer `observed_at` replaces; equal or older does not | `tower.apply_merge_cell` compares as `timestamptz`. A tie or older value keeps the stored cell | §8.2 | TC-222-04/05/06/07, offset test | Pass |
| S-222-AC-3 | Cross-branch disagreement → newer wins in either order | Same merge on every path (snapshot, held and new events) | §8.2, D-21 | TC-222-08/09, RT-01 | Pass |
| S-222-AC-4 | No removal or hiding; final issue skipped whole (D-58, D-59) | No `delete` and no `hidden_at` write anywhere in the file. The final-issue guard sits in `apply_snapshot_issue` (before parents, cells and log), the event branch (not stored), `apply_place_event` and `apply_recompute_issue` | D-58, D-59 | TC-222-10/54/55/56/57, EC-30/31, RT-10 | Pass |
| S-222-AC-5 | Held event placed later (AC-8); final-issue event ignored (D-37); replay not inserted twice (D-36) | Step 4 insert `on conflict (repository_id, push_id) do nothing`. Step 5 places held events in `observed_at, push_id` order. The `placed` flag makes placement exactly-once | FR-10, D-36/37 | TC-222-16/17/18/19/46, replay-after-prune case | Pass |
| S-222-AC-6 | Rework from the log in time order (AC-13, D-34, D-46, D-62) | `apply_recompute_issue`: gate `lag()` over distinct `(key,value,observed_at)`. An audit counts once per `observed_at` with `bool_or(drift>0)`. Each distinct review id counts. Event audits carry null drift | §8.3 | TC-222-20–24/47/53/60, RT-09 | Pass |
| S-222-AC-7 | Waiting and `blocked` from block observations (D-34, D-43, D-62, D-63, D-72) | Any snapshot with `blocked_on_owner` logs a raise. A default-branch snapshot logs a clear otherwise. Events raise under `owner` or `other`, and `block_cleared` clears both. The walk ignores an orphan clear. `waiting_reported` comes from raises | §8.3, AC-7 | TC-222-25–28/48/49/50/58/59, RT-09 | Pass (see DR-2 #1, #5) |
| S-222-AC-8 | `content_observed_at`, omitted scalars, moves, `first_observed_at`, `shipped_at`, counts, tokens/models (D-42, D-46, D-49) | `apply_prd`, `apply_wave` and `apply_snapshot_issue` apply scalars by content time. Recompute derives the counts. Wave usage is summed at placement | §8.2–§8.3 | TC-222-29–32/51/52, EC-25/26, PR-link case | Pass (DR-1 on `pull_requests`) |
| S-222-AC-9 | Repository times, PRD `last_activity_at`, marker +1 (D-35, D-57) | Steps 6–7 | §8.1 | TC-222-33/34 | Pass |
| S-222-AC-10 | `service_role` only; repository id from argument | `security definer`, `search_path = pg_catalog, pg_temp`. Revoke from `public, anon, authenticated` and grant to `service_role`. The payload's `repository` is never read | §5.3, §7 | TC-222-35/36 (DR-4); scratch PG16: helpers `svc=f`, definer `svc=t` | Pass |
| S-222-AC-11 | Concurrent pushes = sequential, either order (D-68) | `for update` on `tower_repositories` first | D-68 | TC-222-38/39/40, RT-05 | Pass |
| PRD AC-6 / AC-8 / AC-13 | Duplicate, held event, rework | as above | PRD v1.6 | named cases TC-222-01, -16, -20 | Pass |

## 3. Focus checks requested by the caller

- **Arrival-order independence (D-34).** Rework, waiting, `blocked`, `first_observed_at`, `event_count`, `workflow_agents` and issue tokens and models are recomputed from the observation log and placed events. They do not depend on arrival order. The wave `tokens_total` and `models` are a running sum and a set union, not a recomputation. Both operations are commutative. Each event is placed exactly once: `push_id` is unique, `placed` is checked and set under the repository lock, and a held event is never counted while unplaced. A wave-level replay after its event row is pruned cannot reach the function, because D-61 refuses a push older than `push_retention_days` (30 days) and wave events are pruned 90 days after ship. So the sum does not depend on order, and unlike a recomputation it survives the prune. **Exception:** `pull_requests` (DR-1).
- **Frozen-final (D-59).** The guard is present on all four write paths: snapshot issue, new event, held-event placement and recompute. PRD `last_activity_at` comes from `v_issues`, which excludes skipped final issues.
- **No removal (D-58).** The file has no `delete`, no `hidden_at` write and no membership logic. A move sets `wave_id`. It removes nothing.
- **Duplicate and freshness (D-33, D-35).** A duplicate writes only the `duplicate` row, `last_received_at` and `last_push_outcome`. It leaves `last_accepted_at` and the marker alone. An unknown repository returns before anything is recorded (D-76).
- **Definer safety.** All nine functions set `search_path = pg_catalog, pg_temp`. Every table reference is `public.`-qualified and every helper call is `tower.`-qualified. There is no `execute`, `format()` or `quote_*`, so input becomes values and casts, never SQL text. The definer pins `timezone = 'UTC'`. The eight helpers are `SECURITY INVOKER`, with EXECUTE revoked from `public, anon, authenticated, service_role`. Verified on scratch PG16 with `has_function_privilege`.
- **Tightened `tower-migrations.test.ts`.** The migration passes for legitimate reasons. Every DML, grant and revoke target is `tower.*` or `public.tower_*`. The constructs the test exempts (`on conflict … do update set`, `for update`, `perform … for update`, `revoke execute on function tower.*`) appear in its own probe case. The 20 negative probes pass. The earlier rename from `agents` to `agent_names` (5792ea4) only sidesteps a different test's word match on the `agents` seed table, so it is benign. Limits are in DR-5.
- **Runbook coverage (FR-49b).** Not triggered. One migration with apply and rollback notes; the live apply is S-228.
- **Docs structure / vocabulary.** `core/checks` is not present in this repository, so neither check could run. A manual scan of the new exported production identifiers (`TowerApplyResult`, `applyTowerPush`) against `docs/domain/ubiquitous-language.md` found no forbidden synonym.

## 4. Drift catalog (all non-blocking to PR readiness and issue completion)

### DR-1 — `pull_requests` depends on arrival order when a newer snapshot omits it

- **Impact:** Minor · **Intent:** Unintended · **Sources:** codebase (`apply_recompute_issue` l.626–643, `apply_snapshot_issue` l.383–385), contract (`pull_requests` optional), scratch PG16 reproduction.
- The recompute folds placed `pull_request_linked` events newer than `content_observed_at` into the stored list and writes the result back to `pull_requests`. That is the same column a snapshot writes. A later snapshot that omits `pull_requests` keeps the folded list but moves `content_observed_at` forward. Reproduction: S1 (T1, `[#10]`), event #11 linked at T2, then S2 at T4 with `pull_requests` omitted. Order S1, E, S2 gives `[10, 11]`; order S1, S2, E gives `[10]`. This contradicts the function's own comment ("the stored list (the newest snapshot's)") and the D-34 principle. It is narrow: the CLI normally sends the list.
- **Next step:** `developer`. Keep the snapshot-supplied list as the fold base, for example in a separate column or by re-folding from the last snapshot list. Alternatively, when a newer snapshot omits the list, fold events newer than the content time of the snapshot that last supplied the list. Add `pull_request_linked` and an omitting snapshot to the RT-09 generator.

### DR-2 — 14 spec-open decisions (all consistent; spec write-back)

- **Impact:** Minor · **Intent:** Intended · **Sources:** migration, tests, spec §8.1–§8.3, D-43, D-62. None contradicts a decision.
  1. A raise sorts before a clear at the same instant (`order by observed_at, value='cleared'`), so a tie closes with 0 s. Spec §8.3 and D-62 say "first *later* clear", so the wording needs a clarification.
  2. Issue `first_observed_at` = the earliest of the log **and placed events** (`pull_request_linked`, `session_ended` included). Spec: "earliest in the log".
  3. Wave `tokens_total` and `models` are summed when an event is placed, not recomputed. This is order-independent and survives the prune.
  4. Linked PRs are merged onto the stored list by number when events are newer than the row's content time. The rule is sound, but see DR-1.
  5. Any snapshot that reports a block logs a raise, following spec §8.1 and S-222-AC-7. D-62's text names only default-branch snapshots and should get a clarifying note.
  6. Block observations use the **incoming** row's content time, even when the row is not newer. This is required for order independence; spec "the issue's `content_observed_at`" is ambiguous.
  7. The parent PRD and wave are ensured for every listed row, newer or not. As a result, an old snapshot can leave an empty stub wave, which can be hidden by hand (D-60).
  8. `prd_slug` given without `wave_key` keeps the stored wave only while it belongs to the named PRD; otherwise `wave_id` becomes null.
  9. PRD content time is the push's `sent_at`. A wave's `position` defaults to 0 on insert.
  10. Wave `first_observed_at` = the earliest stage cell ever reported or placed wave event.
  11. An audit observation carries the incoming row's `drift_findings`, which is null when omitted.
  12. Stored cell times are normalised to UTC. `received_at` = `clock_timestamp()` after the lock.
  13. The function checks for an unknown repository before validating the payload. A missing `push_id` or invalid `kind` raises 22023 and rolls back. A duplicate does not bump the change marker.
  14. Replaying an event whose push record has expired is `accepted` with 0 placed, and the marker still bumps.
- **Next step:** `product-engineer` (`activity-drift-reconciliation`). Write items 1–14 back into spec §8.1–§8.3 and add a note to D-62 for item 5. Item 4 should be written after DR-1 is fixed.

### DR-3 — An omitted scalar on a first insert makes scalars arrival-order dependent (spec gap)

- **Impact:** Minor · **Intent:** Undetermined · **Sources:** spec §8.2, D-42, scratch PG16 reproduction.
- Rule §8.2 says an omitted scalar keeps its stored value, and an older row never overwrites. When the newer snapshot that omits a scalar arrives **first**, the older row's value is never stored. Reproduction: S_old (T1, title "old", wave W), then S_new (T3, `prd_slug` only) gives `old | W`. The reverse order gives `null | null`. The implementation follows the spec exactly, so this is not a defect of S-222.
- **Next step:** `product-engineer`. Decide whether an older row may fill a scalar that is still null and was never set, or whether the CLI must always send every scalar.

### DR-4 — TC-222-35 does not assert that `service_role` cannot run the helpers

- **Impact:** Minor · **Intent:** Unintended (test gap) · **Sources:** `tower-apply-push.test.ts` l.1571–1580.
- The SQL revokes EXECUTE from `service_role` correctly, which the auditor confirmed on scratch PG16. The test checks only `anon` and `authenticated`, so a regression that grants a helper to `service_role` would pass.
- **Next step:** `developer`. Add `has_function_privilege('service_role', p.oid, 'execute')` to the helper check.

### DR-5 — The migration boundary test is narrower than its header

- **Impact:** Minor · **Intent:** Undetermined · **Sources:** `tower-migrations.test.ts` `reachViolations`, `stripComments`.
- Dynamic SQL is refused only inside `DO` blocks. An `execute` in a plpgsql function body is not refused. Reads of non-tower relations are checked only in view bodies, and `/* */` comments are not stripped (`update/**/public.runs` would slip through). This migration uses none of these; the auditor confirmed by grep that it has no `execute`, `format(` or block comment, so the test accepts it legitimately.
- **Next step:** `developer`, optional. Extend the EXECUTE rule to function bodies and strip block comments.

## 5. Edge-case and randomized outcomes

The story's edge-case matrix is covered by named cases: tie (TC-222-06), event before snapshot (TC-222-16), zero items (EC-30), wave move (EC-26), no PRD (fixture case), double raise and orphan clear (TC-222-27/28), passed then failed (TC-222-30), concurrency (TC-222-38–40). The randomized tactics use fixed default seeds, with `TEST_SEED` as an override and replay instructions in the file header. They are RT-01 (30 pushes × 12 orders), RT-02, RT-05 (15 pairs), RT-09 (10 permutations plus a double delivery, checked against an oracle) and RT-10 (40 pushes). RT-09's generator has no `pull_request_linked`, `session_ended` or wave usage, which is why it missed DR-1. No randomized failure was reported.

## 6. Recommendations

| Item | Owner | Action |
| --- | --- | --- |
| DR-1 | `developer` | Fix the PR fold base and extend RT-09 |
| DR-2 | `product-engineer` | Spec §8.1–§8.3 write-back of items 1–14; D-62 note |
| DR-3 | `product-engineer` | Decide the first-insert rule for omitted scalars |
| DR-4 | `developer` | Add the `service_role` assertion to TC-222-35 |
| DR-5 | `developer` (optional) | Widen the dynamic-SQL rule and strip block comments |

---

## Re-check at 8a5f744

**Fidelity: High** · **Highest drift impact: Minor** · DR-1 and DR-4 closed. DR-5 mostly closed (one residual). DR-2 and DR-3 stay with `product-engineer`. One new write-back item (DR-6). All items are non-blocking.

Scope: `git diff ecb71df..8a5f744` (6 files: the apply migration, three integration tests, `tower-migrations.test.ts`, task list v1.5). CI is reported 11/11 green. The auditor re-ran `tower-migrations.test.ts` locally (44 pass) and reloaded the four tower migrations into the scratch PostgreSQL 16.

### What changed and why (plain language)

The dashboard's list of linked pull requests for an issue now comes out the same no matter what order the updates arrive in. For each pull request, the newest report wins. Nothing is ever removed from the list. The tests now also prove that the internal helper steps cannot be called directly by any outside role, and the migration safety scan was hardened.

### Closure

| Item | Status | Evidence |
| --- | --- | --- |
| DR-1 | **Closed** | New `tower.apply_merge_pull_requests(stored, incoming, observed_at)` merges by number. A strictly newer report replaces the stored element, a tie keeps the stored one, and an unseen number is added. Nothing is removed, and the output is sorted by number. Snapshots (at the row's `content_observed_at`, applied whether or not the row is newer, like cells) and `pull_request_linked` events (at their `observed_at`, during placement) both call it. The recompute fold is gone. Scratch PG16: the earlier case gives `[10 open, 11 open]` in orders 1-2-3, 1-3-2 and 3-2-1 (previously `[10,11]` vs `[10]`). An extended 5-push case (a newer snapshot reports #10 merged, an older event re-reports #10 open) gives `[10 merged, 11 open]` in three permutations, including fully reversed. Tests: the DR-1 case in `tower-apply-push.test.ts` (l.1457), and RT-09 now generates `pull_request_linked`. |
| DR-4 | **Closed** | TC-222-35 enumerates every `tower.apply_*` helper (including the new one) and asserts that anon, authenticated and service_role cannot execute them, while the owner can. `definer-grants.test.ts` lists `tower_apply_push(uuid,jsonb)`. Scratch PG16: all 9 helpers `svc=f anon=f auth=f`. `tower_apply_push`: `secdef=t`, `svc=t`, `anon=f`, `auth=f`. |
| DR-5 | **Closed, with residual** | `stripComments` removes `/* … */`. EXECUTE outside DO blocks is refused, except `execute function|procedure` and `grant/revoke execute on`. New positive and negative probes pass. **Residual:** the function-body rule requires whitespace after `execute`, so `execute('drop table public.runs')` (valid PL/pgSQL, confirmed on PG16) evades it outside a DO block. The DO-block rule uses `\b` and does catch it. No tower migration uses EXECUTE today. Minor / Unintended / advisory. Suggested fix: `\bexecute\b(?!\s+(?:function\|procedure\|on)\b)`. |

### Regression check

- **D-58 (no removal):** no `delete` and no `hidden_at` write. The merge never drops an element, and a snapshot that omits a PR or omits the list keeps it.
- **D-59 (frozen final):** the new event branch sits behind the `summary_final_at` guard in `apply_place_event`. The snapshot write sits behind the guard in `apply_snapshot_issue` (l.365). The recompute guard is unchanged.
- **D-34 (arrival order):** strengthened. `pull_requests` is no longer an exception. The only order dependence left is an exact `observed_at` tie between two reports of the same PR number with different content, where the first arrival is kept. This is the stated tie rule, the same as for cells.
- **D-33/D-35:** the duplicate and freshness paths are untouched by the diff.
- **Definer and helper safety rules:** the new helper is `language sql stable` and security invoker, runs only inside the definer, and has `search_path = pg_catalog, pg_temp`. It references only built-ins and is revoked from `public, anon, authenticated, service_role`, so it is owner-only. Its rollback line has been added to the header. `tower_apply_push` keeps `TimeZone=UTC`, so stamped `observed_at` values are UTC.
- **Observation (not a finding):** a stored element without `observed_at` would not compare, so the stored element and the incoming one would both be kept. This cannot happen: every write now goes through the helper, and no data predates it (ingest is S-223).

### New drift

**DR-6: the linked-PR rule and element shape differ from spec §8.2 (spec write-back)**
- **Impact:** Minor. **Intent:** Intended. **Next step:** `product-engineer` (`activity-drift-reconciliation`). Non-blocking.
- Spec §8.2 l.410 lists `pull_requests` among the scalars that a newer row replaces whole. The delivered rule merges by number, newest report wins, nothing removed. Stored elements also gain an `observed_at` field that is not in the §6 example (l.230) or the `PullRequest` type (l.334).
- Write this together with DR-2 item 4, which now describes the fixed rule.

### Still open

- DR-2 and DR-3: with `product-engineer`, unchanged, not re-litigated.
- DR-5 residual: `developer`, optional.
- DR-6: `product-engineer`.
