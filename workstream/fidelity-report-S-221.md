# Fidelity Report — S-221 (#489) Ingestion contract version 1: validator, names, fixtures, contract document

**Fidelity: High** (re-check at `4f23a61`; was Medium at `ea14281`) · **Highest drift impact: Minor** · 4 open drift items (DR-2, DR-3, DR-4, DR-6; all Minor), all non-blocking · DR-1 closed · DR-5 resolved per developer (PR body not read)
Scope: story S-221 / issue #489 · branch `story/S-221-ingestion-contract` @ `ea14281` · PR #529 into `integration/control-tower-wave-a` · delivered scope `git diff origin/integration/control-tower-wave-a...origin/story/S-221-ingestion-contract` (36 files, +4350/−18, 4 commits) · second story of Wave A
Audit status: **complete**, not blocked. All seven story ACs and PRD AC-7 (FR-7) have codebase, workstream and test evidence, and every AC passes. TC-221-01 to TC-221-31 (except the manual TC-221-21) and RT-07 (seed 221007, 3,000 mutations) are implemented in `panel/tests/unit/tower-contract.test.ts`. The auditor re-ran the file locally: 222 tests pass. The caller reports CI green at `ea14281`. TC-221-28 predates D-75, and the test follows D-75: event `issue_number` and pull-request `number` are bounded too. The verdict is Medium rather than High for one reason. The validator accepts four kinds of value that PostgreSQL refuses, so a push can pass validation and then fail inside the S-219 schema (DR-1). Fixing DR-1 makes this audit High. The eight decisions the developer listed are all Intended drift: none contradicts the spec, PRD, D-01–D-79 or the S-219 schema. They need a spec write-back (DR-2, DR-3).

## Changelog

| Version | Date       | Change                                    | Author   |
| ------- | ---------- | ----------------------------------------- | -------- |
| 1.0     | 2026-12-01 | Initial Audit Mode report for S-221 #489. | verifier |
| 1.1     | 2026-12-01 | Re-check at `4f23a61`: DR-1 closed, verdict raised to High. | verifier |

## 0. Re-check at 4f23a61

Scope: delta `git diff ea14281..4f23a61` (46082cc, 87cd1c4, 4f23a61): `panel/lib/tower/contract.ts` (+50/−2), `panel/tests/unit/tower-contract.test.ts` (+189/−4), `docs/reference/tower-ingestion-contract.md` (+5/−1). Revised verdict: **Fidelity High, highest open drift Minor.**

**DR-1: closed.**

- **Text (a, b).** `isStorableText` refuses U+0000 and any unpaired surrogate (high not followed by low, or low not preceded by high). It is the second check in `checkString`, so it covers every kept string. Every other string the push keeps is an enum (`oneOf` exact match), a UUID or a timestamp, and each of those is a whitelist or regex that already excludes both classes. `lanes` is walked iteratively (`isStorableJson`: every key and every string at any depth, no recursion) after its structural checks. It fails at path `lanes` with the fixed message "must not contain a NUL character or an unpaired UTF-16 surrogate". Unknown fields outside `lanes` are dropped, so they are not checked; this is correct and documented.
- **Timestamps (c, d).** `checkTimestamp` adds `year < 1` and `offH > 15` (was 23), with the existing fixed message "must be a valid date and time". This applies to every timestamp, including `lanes.observed_at` and `blocked_on_owner.since`.
- **Tests.** New block "PostgreSQL-safe values": 5 bad-text forms × 15 places (including `lanes.crew[0].name`, `lanes.waiting_on_owner[0].note` and an unknown `lanes` key) assert the error path and that message and path are free of unsafe text and of the value. Also covered: unsafe `lanes` keys at depth, NUL in enum values, 6 bad timestamps × 6 places, and accept cases for year 0001, ±15:59, −08:00 and an emoji pair. Year 9999 is refused only by the 5-minute rule. RT-07 grows from 6 to 10 tactics, including NUL and lone-surrogate injection that must be invalid. Re-run: the file has 337 tests and all pass (was 222). The full panel unit project passes: 74 files and 2,048 tests, with 4 skipped.
- **Contract document** v1.1 adds a changelog row. It states the year and offset range in Timestamps and adds a "Storable text" paragraph under Limits. The doc test asserts four new phrases.
- **PostgreSQL spot-check.** Scratch PostgreSQL 16 (not the hosted database). `timestamptz` accepts `0001-01-01T00:00:00Z`, `0001-01-01T00:00:00±15:59` (+15:59 resolves to 1 BC and is still stored), `9999-12-31T23:59:59-15:59` (year 10000) and nine fractional digits with +15:59. `text` and `jsonb` accept `Ship it 🚀` and an escaped surrogate pair. `0000-01-01T00:00:00Z` and `+16:00` are still refused, which confirms the new boundaries are exact.

**Observation, not a new drift item.** An unknown key under a fixed-key map (for example `issues[0].steps`) is echoed in the error *path*. The validator has always done this. Such a key can now carry NUL or a lone surrogate, which the probe confirmed: path `issues[0].steps.x\u0000\ud800`. That path appears only in the 422 response, which is JSON-escaped. Validation errors are not persisted (`tower_pushes` has no error column), so the database cannot fail on it, and the DR-1 harm does not apply. If a path should never carry sender bytes, the developer could escape or replace unsafe key characters in `key()`. This is optional.

**Other items.**

- **DR-5:** the developer reports the Ajv rationale is now in the PR body. This re-check did not read PR #529, because GitHub was out of scope. The item is treated as resolved on the developer's report.
- **DR-6:** still open. The developer records that the TC-221-21 independent read-through is not yet done.
- **DR-2, DR-3, DR-4:** unchanged. They are Intended or Undetermined and wait on the `product-engineer` write-back.

Open after the re-check: DR-2, DR-3, DR-4 and DR-6. All are Minor and non-blocking. DR-5 is resolved as reported.

## 1. Human-readable summary

This story defines what a report from the dev-tasks tool to the panel must look like. It delivers four things:

- the list of step and stage names the panel knows;
- a checker that accepts or refuses a report, and explains each refusal without repeating anything from the report;
- 31 example reports, 12 correct and 19 broken on purpose;
- a document a tool author can build against without reading the panel's code. Every example in it is one of the example files, and a test keeps the two in step.

The checker does what the story asks. It refuses:

- an unknown version, and names the one it supports;
- unknown names and results;
- a skipped step with no reason;
- times more than five minutes in the future;
- reports older than the 30-day replay window;
- anything over its size limit;
- numbers out of range;
- a missing repository name.

It ignores fields it does not know, and it returns at most 20 problems.

The spec left some questions open. The developer settled eight of them, and every answer fits the spec and the database:

- the largest allowed numbers;
- no repeated PRD, wave or issue within one report;
- a wave needs its PRD;
- a session-end report names exactly one target;
- limits on two pull-request fields;
- the sender block is optional;
- the PRD and issue lists are required;
- a skipped coverage gate does not need a reason.

The contract document already states all eight. The spec should now state them too.

One real gap remains. A few unusual values pass the checker but the database refuses them: an invisible "null" character, a broken text character, the year 0000, and a time-zone offset of 16 hours or more. Such a report would fail with a server error, not a clear refusal. The document tells tools to retry server errors, so the tool would retry the same report forever. The fix is small and belongs to the developer (DR-1).

## 2. Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| S-221-AC-1 | `names.ts` exports the §5.2 step and stage keys in order (D-49) | `ISSUE_STEP_KEYS` and `WAVE_STAGE_KEYS` equal §5.2 literally. They match `tower.cells_valid` in `20261201120000_tower_schema.sql`. `names.ts` also exports the results, evidence kinds, push kinds, seven event kinds, roadmap statuses, coverage-gate values and lanes statuses. | Task 2.5 ticked | TC-221-01; TC-221-02 (cross-list `refine`/`merged` rejected; `plan`/`build` accepted in both) | Pass |
| S-221-AC-2 | Accepts every valid fixture (normalized); rejects every invalid one with a value-free message and a path of keys and indexes, at most 200 characters (D-48) | `validatePush(input, { now, pushRetentionDays })`. Unknown fields are dropped. An omitted scalar stays absent, so it differs from `null` (§8.2). `push_id` and `repository` are lowercased. Messages are fixed strings. Paths are built from keys and indexes and sliced to 200. | Task 2.6 ticked | TC-221-03 (12 valid fixtures; re-validating the normalized push gives an equal value), TC-221-04 (19 invalid fixtures, each mapped to its field), TC-221-05 (markers and large numbers never echoed; 300-character key path ≤ 200), TC-221-24 | Pass (DR-1, DR-5) |
| S-221-AC-3 | Every listed rejection: version naming `[1]`, missing `push_id`, unknown kinds/step/stage/result, `skipped` with no reason, timestamps more than 5 min ahead, §6.1.1 limits, numeric bounds (D-67, D-75), missing/non-string `repository` (D-65), `sent_at` older than `push_retention_days`, which is a parameter (D-61, D-71) | All present. The future rule and the stale rule are strict, so the boundary is kept. `pushRetentionDays` is a required option next to `now`; a bad option throws `TypeError` (a programming error, not a contract error). An unsupported or missing version is the only error reported. | Task 2.7 ticked | TC-221-06 to -13, -26 to -31, plus a D-71 options test. TC-221-28 adds event `issue_number` and pull-request `number` per D-75. | Pass (DR-1, DR-2) |
| S-221-AC-4 | Unknown fields accepted and ignored at every level (D-47) | `required`/`optional` read own properties only. Unknown keys are never copied. `lanes` is deep-copied untouched (D-18). | Task 2.8 ticked | TC-221-14 (15 nesting levels; lanes kept), TC-221-15 (`__proto__`/`constructor` pollute nothing), RT-07 (unknown key at a random depth keeps the fixture valid) | Pass |
| S-221-AC-5 | Seven event kinds; `pull_request_linked` with `observed_at`; `session_ended` naming an issue or a wave; `lanes` `ok` and `unreadable` | Seven-branch `checkEvent` switch. `session_ended` takes exactly one target (DR-2). `checkLanes` checks `status`, `observed_at` and the two list caps. | Task 2.9 ticked | TC-221-16 (nine event fixtures, including both `session_ended` targets), TC-221-17, TC-221-18 (each required field removed; neither or only one target; `lanes.status` `broken`) | Pass |
| S-221-AC-6 | Contract document covers envelope, both kinds, every event kind and every response code; its examples are the fixtures | `docs/reference/tower-ingestion-contract.md` v1.0: envelope, timestamps, cells, both kinds, seven event kinds, limits, numeric bounds, responses (202/200/401/403/405/413/422/429/500), order of checks, invalid examples. It also states all eight open decisions. | Tasks 2.10, 2.13 ticked | TC-221-19 (every JSON block is a fixture and every fixture is in the document; all codes and rules named), TC-221-20, CT-I-14 (response bodies). TC-221-21 (manual read-through recorded in the PR) was not checked: this audit did not read GitHub. | Pass |
| S-221-AC-7 | At most 20 errors | `MAX_CONTRACT_ERRORS = 20`. `Context.fail` stops adding at 20, and list walks stop early once 20 errors are recorded. | Task 2.11 ticked | TC-221-22 (50 violations → 20), TC-221-23 (1/20/21 → 1/20/20), RT-07 (1 to 20 errors on every rejection) | Pass |
| PRD AC-7 (FR-7) | Unsupported contract version rejected, naming the supported versions | Every failure result carries `supported_versions: [1]`. An unsupported version gives the single message "…supported versions: [1]". | — | TC-221-06 (2, 0, `"1"`, null, missing). The route-level CT-I-08 belongs to S-223. | Pass |

## 3. Drift catalog

Every item below is **non-blocking** to PR #529 readiness and to issue #489 completion. Each one routes to `product-engineer`'s `activity-drift-reconciliation`.

| ID | Description | Impact | Intent | Evidence |
| -- | ----------- | ------ | ------ | -------- |
| DR-1 | **The validator accepts values the S-219 schema cannot store.** The caller asked that nothing `validatePush` accepts may violate the schema. The auditor confirmed four exceptions with a probe of `validatePush`, and checked PostgreSQL's response on a scratch PostgreSQL 16.15 instance. That instance is not the hosted database, but this behaviour is the same in versions 15 to 17. **(a)** `\u0000` in any string, including inside `lanes`: `jsonb` raises "\u0000 cannot be converted to text", and `text` refuses it too. **(b)** An unpaired UTF-16 surrogate (for example `\ud800`): `jsonb` raises "Unicode low surrogate must follow a high surrogate". **(c)** Year `0000` in any timestamp other than `sent_at`. The future rule has no lower bound, and `0000-01-01T00:00:00Z` raises "date/time field value out of range" when cast to `timestamptz` (`tower_events.observed_at`, `tower_observations.observed_at`). **(d)** A UTC offset from ±16:00 to ±23:59. `TIMESTAMP` allows offset hours up to 23, and PostgreSQL raises "time zone displacement out of range" (±15:59 casts fine). Each one reaches `tower_apply_push` (S-222) and fails there with a 500, not a 422. It is never recorded as `rejected_payload`. The contract document says "Retry a 500 … with the same `push_id`", so a sender would retry that push forever. `sent_at` itself is safe, because the stale rule refuses year 0000. | Major | Unintended | `panel/lib/tower/contract.ts` `checkString`, `TIMESTAMP`/`checkTimestamp`, `checkLanes`; schema `tower_events.observed_at timestamptz`, `payload jsonb`, `tower_repositories.lanes jsonb`; contract doc "Responses" retry note |
| DR-2 | **Seven of the developer's eight open decisions: spec silent, delivered as documented.** (1) Integer caps of 2,147,483,647 on `number`, `issue_number`, `position`, `subtasks.*` and `drift_findings`, with tokens at most 2^53 − 1. These match the `integer` columns of S-219 and JSON's safe-integer range. Spec §6.1.1 sets only lower bounds. (2) PRD `slug`, wave `key` within its PRD, and issue `number` are unique per snapshot. These are the natural keys of `uq_tower_prds_repository_slug`, `uq_tower_waves_prd_key` and `uq_tower_issues_repository_number`. A duplicate would make one upsert hit the same row twice ("ON CONFLICT DO UPDATE command cannot affect row a second time"). (3) `wave_key` requires `prd_slug`. A wave is unique only within its PRD (§5.1), and `session_ended`/`stage_result` already pair the two. (4) `session_ended` names exactly one target. §6.1 says "`issue_number` or `prd_slug` + `wave_key`", and D-46 says a wave session counts "rather than an issue". (5) Pull-request `state` ≤ 100 and `base` ≤ 200 characters. §6.1.1 lists only `url`; `base` is a branch (200), and `state` is a short name. (6) `sender` is optional. §6.1 shows it but never says it is required, and CT-I-12 already defers to the contract document. (7) `prds` and `issues` are required arrays. §6.1 shows both, and the empty-snapshot edge case uses `[]`. None of these conflicts with the PRD, D-01–D-79 or the schema. All are stated in the contract document, and the spec should say them too. The developer also made three smaller tightenings beyond the eight, all documented: identifiers must not be empty, `waves`/`lanes` sent as `null` are refused, and fractions of up to nine digits are accepted. | Minor | Intended | `contract.ts` `MAX_INTEGER`, `MAX_TOKENS`, `checkSnapshot`, `checkPrd`, `checkIssue`, `checkPullRequest`, `checkEvent` `session_ended`; contract doc lines 48, 93, 102, 112, 115, 120, 394, 656–670 |
| DR-3 | **Decision 8: a coverage gate `SKIPPED` needs no reason.** This is not a defect. The §5.2 rule "`reason` is required when `result` is `skipped`" governs cells, and the validator does enforce it for the `coverage_gate` *step* cell (fixture `invalid-skipped-without-reason.json`). The §6.2 read contract types `coverage_gate.reason` as `string \| null`, and D-20 keeps the CLI's rules out of the panel. The PRD does presume a reason, though: FR-20 says "`SKIPPED` with the recorded reason", AC-11 says "skipped for a reason", and the workflow's own `coverage_gate: SKIPPED(<reason>)` rule agrees. A product confirmation is therefore due. One inconsistency: `coverage_gate.reason` accepts `""`, while a cell refuses an empty reason. | Minor | Intended | `contract.ts` `checkIssue` `coverage_gate` branch (`checkString(..., 0)`); spec §5.2, §6.2; PRD FR-20, AC-11 |
| DR-4 | **The normalized push keeps timestamps as sent.** A timestamp keeps its offset and up to nine fractional digits; nothing converts it to UTC. The AC asks for "a normalized push", and the spec does not define timestamp normalization. S-222's merge rule (§8.2: newer `observed_at` wins, ties keep the stored cell) must therefore compare cast `timestamptz` values, never text. A text comparison misorders `…+02:00` against `…Z`, and since cells are stored in `jsonb`, a text comparison is the easy mistake. | Minor | Undetermined | `contract.ts` `checkTimestamp` returns `value` verbatim; spec §5.2 cell, §8.2 |
| DR-5 | **The validator is hand-written, not Ajv.** The story's technical note says "use the validation approach the panel already uses for request bodies". That approach is Ajv (`panel/lib/schema/ajv.ts`, `validate.ts`). No dependency was added, so the note's second half holds. The rules (strict boundaries, `done` ≤ `total`, per-snapshot uniqueness, a retention parameter, value-free messages, paths truncated to 200, a 20-error cap with early stop, dropping unknown fields while keeping `lanes`) are awkward to express in JSON Schema. Ajv's default messages can also include values. Neither the code nor the task list records the reason. | Minor | Undetermined | `panel/lib/tower/contract.ts`; `panel/lib/schema/ajv.ts`; story S-221 Technical Notes |
| DR-6 | **TC-221-21, the manual read-through, is not verified.** Task 2.13 is ticked, and the plan says the read-through "is recorded in the PR". This audit did not read PR #529, by instruction. This is an evidence gap, not a defect. | Minor | Undetermined | Test plan TC-221-21; task 2.13 |

## 4. Edge-case and randomized test outcomes

- **Edge-case matrix (story):** all covered by TC-221-24/25: an empty snapshot, an issue with null `prd_slug` and `wave_key`, a cell with no evidence, a non-GitHub `url`, uppercase `repository` (D-50), and a 1,000-issue snapshot under 1 MiB (about 20 ms locally).
- **Plan cases:** 30 of 31 TC-221 cases are automated; TC-221-21 is manual (DR-6). CT-I-14 is implemented early at L1. TC-221-28 follows D-75, which postdates it.
- **Randomized tactics:** RT-07 runs 3,000 mutations with seed `221007` (`testSeed(221007)`, which can be overridden for replay). It passed in the auditor's run. It does not generate `\u0000`, lone surrogates, year-0000 timestamps or offsets ≥ 16 h (DR-1), and it should gain those mutations alongside the fix.
- **Auditor probes (scratch, not committed):** these were accepted, and are correct: tokens of 2^53 − 1, `issue_number` 2^31 − 1 (2^31 is refused), whitespace-only skip reason, `prd_slug` naming a PRD absent from the snapshot (S-222 holds or places it), `T + 5 min + 0.9 ms` (milliseconds truncated). `sent_at` with nine fractional digits and an offset is still refused when stale. A missing `prds` is refused at path `prds`.
- **Documentation structure:** not run. `core/checks` (`checkDocsStructure`) does not exist in this repository. The new `docs/reference/tower-ingestion-contract.md` has a changelog and a version, and `docs/reference/` has no index to update.
- **Vocabulary conformance:** no findings. `docs/domain/ubiquitous-language.md` is `status: unfilled` and forbids nothing, and `checkExportedIdentifiers` is unavailable. A manual read of the exports (`TowerPush`, `TowerEvent`, `validatePush`, `ROADMAP_STATUSES`, `CELL_RESULTS`) is consistent with D-17/D-31: "result" for cells, and "status" only for the roadmap and lanes.
- **Runbook coverage (FR-49b):** no finding. Tasks 2.1–2.17 have no configuration, environment, credential or data steps, and migration step 2.4 is "none".
- **Roadmap:** no finding. S-221 does not complete Wave A.

## 5. Recommendations

| Item | Next step | Owner |
| ---- | --------- | ----- |
| DR-1 | **Closed at `4f23a61`** (see §0). Original recommendation: In `checkString`, and in a recursive walk of `lanes`, refuse strings that contain U+0000 or an unpaired surrogate, with a fixed message. In `checkTimestamp`, refuse offset hours above 15 and year `0000`. A lower bound such as year ≥ 1970 is also worth considering. Add negative cases for each, add the four mutations to RT-07, and state the rules in the contract document's Timestamps and Limits sections. | `developer` fix |
| DR-2 | Write the seven decisions and the three smaller tightenings back into spec §6.1/§6.1.1, and add a changelog row. The contract document needs no change. | `product-engineer` spec write-back |
| DR-3 | Confirm with the owner whether a `SKIPPED` coverage gate needs a reason in the contract (PRD FR-20/AC-11). If no, write "reason optional" into §6.1. If yes, the developer requires a non-empty reason. In either case, decide whether `""` is allowed. | `product-engineer` spec clarification |
| DR-4 | Add to S-222's notes, or to spec §8.2, that `observed_at` comparisons cast to `timestamptz`. Optionally, have `validatePush` normalize timestamps to UTC `Z`. | `product-engineer` spec clarification |
| DR-5 | Record why Ajv was not used, in the module comment or the PR body. No code change. | `developer` (optional) |
| DR-6 | Confirm that PR #529's body records the TC-221-21 read-through. | `developer` |
