# Fidelity Report — S-225 Read contract version 1 (#493)

**Fidelity: High** | **Highest drift impact: Minor** | Scope: S-225 (#493), PR #534 `story/S-225-read-contract` → `integration/control-tower-wave-a` at f3b1b69 (`git diff origin/integration/control-tower-wave-a...origin/story/S-225-read-contract`)

Every drift item below is advisory and **non-blocking** to PR readiness and issue completion. Findings route to `product-engineer` (`activity-drift-reconciliation`) for write-back.

## Changelog

| Version | Date       | Summary                                  | Author   |
| ------- | ---------- | ---------------------------------------- | -------- |
| 1.0     | 2026-12-01 | Audit Mode report for S-225 at f3b1b69. | verifier |

## Human-readable summary

The story adds one shared way for the panel and any later plugin to read Control Tower data: two addresses, one listing repositories and one returning a repository's full tree, both behind the panel login. One module computes everything they return, and the document `docs/reference/tower-read-contract.md` describes it, with examples that tests compare against the real output.

What was delivered matches what was asked. Each place where the developer filled a gap the spec left open fits the spec's intent. The written spec should now be updated so it says what the code does. The largest gap is that the story said no database change was needed, and one was added. The change is a small read-only function, needed because the panel cannot read the tower settings directly. Only the panel's server account can call it, and it changes no data. Token usage, models and lanes are stored but not served, as planned for Wave A.

## Per-AC results

| AC | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| AC-1 | Pure `buildRepositoryTree` / `buildRepositorySummaries`, §6.2 shapes | `panel/lib/tower/read.ts` (no I/O, no clock, input not mutated); adds `hidden` per D-73 | Task 7.7 | TC-225-01, TC-225-02, CT-R-03, RT-08 (pass locally) | Pass (shape drift D-2 is spec-side) |
| AC-2 | Step gaps over consecutive `passed`/`skipped`, null when missing/negative | `gap()`, `stepGaps()` | 7.8 | TC-225-04, -05, -29 | Pass |
| AC-3 | `in_wave`, `no_prd_issues`, `no_wave_issues` (D-39) | `place()`; issue placed once | 7.9 | TC-225-06, -07, CT-R-08 | Pass |
| AC-4 | Unreported is `null` (AC-14, FR-27) | `projectCell`, `projectIssue` (`waiting_reported` gate) | 7.10 | TC-225-08, -09 | Pass |
| AC-5 | Staleness, `rejected_since`, threshold source (AC-16, AC-17, D-29, D-35) | `summarize()`; SQL `tower_read_context` | 7.11 | TC-225-10, -11, -26, EC-01..07, EC-33 | Pass (D-4, D-5 notes) |
| AC-6 | Scope window, hidden, 400s, inclusive boundary (AC-18, D-44, D-45, D-60, D-73) | `buildRepositoryTree`, `inWindow`, `parseTowerTreeParams` | 7.12 | TC-225-12..14, -31, -32, EC-08..13, CT-R-04 | Pass (D-6 note) |
| AC-7 | Rollups ignore scope, include no-wave; ship passed / audit null (AC-10, D-57) | Rollup loop over counted rows; stages projected as stored | 7.13 | TC-225-15, -16, -17, -28 | Pass |
| AC-8 | Endpoints return module output; 404; lowercase (D-50); 401 (AC-23) | `read-handlers.ts`, two `route.ts`; class `api` in proxy | 7.14 | TC-225-18, -19, -20, -27, CT-R-05 | Pass |
| AC-9 | 1,000-row paging; 2,500 issues returned | `readAllPages`, `TOWER_READ_PAGE_SIZE` | 7.15 | TC-225-21..23, EC-14..16 | Pass (L2.5 per CI) |
| AC-10 | Reference document; fixture equality test | `docs/reference/tower-read-contract.md`; `read-*.json` | 7.16 | TC-225-24 (L2.5), TC-225-25, CT-R-07 | Pass (D-5 doc gap) |

Test runs: locally `vitest run` on `tower-read`, `tower-queries`, `tower-contract` and `proxy-gate`: 447/447 pass (Node 22 locally, which is outside the declared engine range). Layer 2.5 (`tower-read.test.ts`, `definer-grants.test.ts`) needs Postgres. It was not run locally; the caller reports CI green at f3b1b69.

## Migration review — `supabase/migrations/20261201125000_tower_read.sql`

- **Read-only:** a single `language sql stable` SELECT. No DML or DDL beyond its own creation. It does not read the clock: `p_now` is supplied by the caller.
- **Definer-safe:** `security definer`, `set search_path = pg_catalog, pg_temp`, and every object is schema-qualified (`public.tower_*`, `tower.config_int`). This matches the other `public.tower_*` functions.
- **Privileges:** `revoke execute … from public, anon, authenticated`, then `grant … to service_role`. This is pinned in `definer-grants.test.ts`.
- **Output:** counts, two settings and one timestamp. No token, secret or row content.
- **Rollback:** documented and additive.

## Drift catalog (all non-blocking)

| ID | Description | Impact | Intent | Evidence |
| --- | --- | --- | --- | --- |
| D-1 | The story and task list said "Migration: none". A migration was added (`tower_read_context`) because `tower.config` cannot be reached through PostgREST, the same reason as D-71. Spec §5.4's list of migrations and §11 ("four queries … push counts") do not mention it. Task list v1.9 records the change. | Minor | Intended | Migration file; task 7.6; spec §5.4, §11 |
| D-2 | The §6.2 TS types are out of date. They declare `Prd.title: string` and a non-null `status`, `Wave.name: string`, and `Issue.title: string`, and they omit `hidden`. The code and the reference doc use `| null` (FR-27) and add `hidden` (D-73). | Minor | Intended | `read.ts` types vs spec §6.2 |
| D-3 | Spec §11 says the list endpoint is "one aggregate query". The implementation makes four paged table reads across all repositories plus one RPC, then aggregates in the module. | Minor | Intended | `getTowerListRows` |
| D-4 | `has_open_work` and `stale` ignore hidden open work even with `show_hidden=true`, while `open_issue_count`/`issue_count` do include hidden items. As a result, a tree can show `open_issue_count > 0` with `has_open_work: false`. This matches §8.3 word for word ("any issue that is not hidden"), FR-31, D-14 and D-60 (hidden = abandoned). It also keeps the list and tree flags identical. D-73 says nothing about the two booleans. | Minor | Intended | `summarize()`; doc "Hidden items"; TC-225-11 |
| D-5 | When a repository has never had an accepted push, `rejected_since` falls back to the earliest retained rejection. D-35 requires this ("all rejected goes stale … shows pushes rejected since"). However, the reference doc describes only "first rejection after the last accepted push", and no named unit or integration case asserts a non-null `rejected_since` with `last_accepted_at: null`. RT-08 may exercise it, but only incidentally. | Minor | Intended (doc/test gap) | SQL `r.last_accepted_at is null or …`; `summarize()`; doc "Staleness" |
| D-6 | `recent` keep rules go beyond §8.3 in two ways. A wave is also kept by its own `shipped_at` (unshipped or in-window) even when it lists no issue. A PRD with no counted child is kept as an empty open container, including when all its children are hidden. | Minor | Intended | `buildRepositoryTree`; doc "Scope"; TC-225-14 |
| D-7 | The other open choices are consistent with the spec and need only optional write-back. A PR element is `{number,url,state,base}` with no `observed_at`. Token totals, models, lanes and a cell's `received_at`/`branch` are not served (story note, CT-R-06). Hidden inherits from PRD and wave (D-73). Unreported scalars are `null` (FR-27). `rejected_*` maps to `rejected`, which matches the §6.2 union exactly, and the DB check allows only those five values. The 24 h counter includes its boundary, as D-45 does. Every issue carries all eight step keys, with `merged: null` when there is no wave; this follows §6.2's `Record<StepName, Cell>`, and §5.2 should say so. Sort order: PRDs by slug, waves by position then key, issues by number. | None–Minor | Intended | `read.ts`, doc |

### Classification of the developer's ten open choices

| # | Choice | Verdict |
| --- | --- | --- |
| 1 | PR elements exclude `observed_at` | Intended. Spec write-back: define `PullRequest` in §6.2. |
| 2 | Tokens, models, lanes, cell `received_at`/`branch` not exposed | Intended. Required by the story and Wave A. |
| 3 | `hidden` inherits; with `show_hidden=true`, counts include hidden items but `has_open_work`/`stale` do not (D-4) | Intended. Matches FR-31, §8.3, D-60 and D-73. Write-back to D-73/§6.2. |
| 4 | `recent` keep rules for waves and PRDs (D-6) | Intended. Write-back to §8.3. |
| 5 | Unreported PRD/wave scalars are `null` (D-2) | Intended. Write-back to the §6.2 types. |
| 6 | `rejected_*` → `rejected` | Intended. Matches spec exactly; no drift. |
| 7 | `rejected_since` fallback with no accepted push (D-5) | Intended (D-35). The doc and a named test are missing. |
| 8 | 24 h window includes its boundary | Intended. Consistent with D-45. |
| 9 | All eight step keys on every issue | Intended. Write-back to §5.2/§6.2. |
| 10 | Sort order | Intended. Write-back to §6.2. |

No choice is a defect.

## Read path, D-12 / D-27 and token exposure

- No other tower data leaves the panel. Only `lib/tower/queries.ts` and `lib/tower/ingest.ts` read `tower_*` tables. The ingest route returns outcomes only, and `(panel)/tower/actions.ts` holds only the lifecycle actions. A tower token is refused on both read paths (TC-225-20).
- Wave A serves no token data. `ISSUE_COLUMNS` and `WAVE_COLUMNS` never select `tokens_total`/`models`, and the repository columns exclude `lanes`. CT-R-06 asserts that these fields are absent from every body.
- The reference doc matches the code. Its types equal the `read.ts` interfaces field for field. Its rules (staleness `>` threshold, inclusive window, placement, rollups, hidden) match the implementation. TC-225-25 and CT-R-07 tie its examples and fields to `read-list.json`/`read-tree.json`. The only gap is D-5.

## Edge-case and randomized outcomes

Every edge-case row that the test plan lists for S-225 has a named test: never pushed, a PRD with no waves, a wave with no issues, all issues shipped, hidden items, a no-wave issue's gaps (D-69), and the clock exactly at the threshold. RT-08 passed with a fixed seed over 500 generated row sets. A note for the record, not a drift item: the module compares `rejected_since` at millisecond precision, while SQL compares in microseconds. A rejection in the same millisecond after an accepted push would be dropped, which is negligible.

- **Documentation structure:** not run. `core/checks` (`checkDocsStructure`) is not present in this repository.
- **Vocabulary conformance:** no findings. `docs/domain/ubiquitous-language.md` is `status: unfilled` and forbids nothing.
- **Runbook coverage:** not triggered. Fewer than three setup, config or data steps, and no script or workflow changes.
- **Roadmap mismatch:** not applicable. This story does not complete a wave.

## Recommendations

| Item | Next step |
| --- | --- |
| D-1, D-2, D-3, D-6, D-7 | `product-engineer`: spec write-back (§5.4 migration list, §6.2 types with nullable title/name/status, `hidden` and `PullRequest`, §11 query description, §8.3 keep rules). No code change. |
| D-4 | `product-engineer`: add a line to D-73/§6.2 saying `has_open_work`/`stale` exclude hidden work regardless of `show_hidden`. No code change. |
| D-5 | `developer` (optional, small): add the never-accepted fallback sentence to the reference doc's Staleness section, and add a named unit or integration case asserting a non-null `rejected_since` with `last_accepted_at: null`. |
