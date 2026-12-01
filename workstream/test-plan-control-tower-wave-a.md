# Compliance Test Plan — Control Tower, Wave A (verifier, Design Mode)

## Changelog

| Version | Date       | Summary                                                                                              | Author   |
| ------- | ---------- | ---------------------------------------------------------------------------------------------------- | -------- |
| 1.0     | 2026-11-26 | Initial plan for Wave A (S-219–S-228, issues #487–#496) from stories v1.2, spec v1.1, PRD v1.4, task list v1.1. | verifier |
| 1.1     | 2026-11-29 | Re-derived from stories v1.3, spec v1.2, PRD v1.5, task list v1.2 and decisions D-32–D-57. Criteria renumbered (S-219 now has 8, total 77). The 31 cases that waited on findings A-01–A-26 now have definite expected results, each citing its decision. New and changed cases for D-32–D-40, D-45, D-47, D-50, D-51 and a seeded arrival-order property (RT-09). §8 is now a resolution table plus new findings A-27–A-38. | verifier |
| 1.2     | 2026-11-30 | Re-derived from stories v1.4, spec v1.3, PRD v1.6, task list v1.3 and decisions D-58–D-70. Criteria keep their numbers (77); nine changed text and S-223's edge-case matrix changed. 8 cases deleted (the default-branch removal cases TC-222-11–15, -44, -45 and the removal walk RT-04); 20 new cases for D-58–D-69, including RT-10 (no removal, no hiding, no thaw); 32 rewritten. The 7 sub-checks recorded in v1.1 are now asserted. RT-09 now includes explicit block observations and repeated audits. §8 is now a resolution table for A-27–A-38 plus new findings A-39–A-46. | verifier |
| 1.3     | 2026-12-01 | S-224 (#492), written before the implementation: TC-224-07, TC-224-12, TC-224-14 and EC-21 rewritten for D-74 (push rows are kept `push_retention_days` + 1 day, so the push boundary is 31 days by default); TC-224-01 compares the whole issue row, since `buildRepositoryTree` arrives with S-225; new TC-224-15 (a shipped issue's held events go with it) and TC-224-16 (the prune waits for the repository lock of an in-flight push, D-59, D-68). RT-03 also asserts that no linked pull request number disappears, that `waiting_reported` never reverts, and that the frozen-issue check is not vacuous. | developer |
| 1.4     | 2026-12-01 | S-225 (#493), written before the implementation: TC-225-31 is closed by D-73 (hiding a PRD or wave hides everything under it, so a hidden container takes its visible children with it); EC-13 amended for D-67 as S-219 implemented it (`tower.config_int` treats a value below 1 as unusable, so a `default_window_days` of 0 falls back to 14 and the 5-day-old issue is listed); TC-225-20 lives in `tests/component/proxy-gate.test.ts` (GATE-C). RT-08 no longer restricts hidden containers (A-41 decided by D-73). | developer |
| 1.5     | 2026-12-01 | S-226 (#494), written before the implementation. **SN-09** gains runtime evidence (it was REVIEW only): E2E `tower-repositories.spec.ts` replays the browser's real register Server Action POST without a session (302 to `/login`, no repository created, positive control with the session reaches the action), and `proxy-gate.test.ts` asserts the gate's 302 for a `Next-Action` POST to `/tower` with no session, an auth error, or only a tower bearer token. **SC-08** measures horizontal overflow on the page body (`data-testid="tower-page"`), not the whole document: the app shell's sidebar is outside this story and `/DESIGN.md` §9 sets no breakpoint below 1024px. **TC-226-13** lives in `tower-actions.test.ts`. A new L1 check there keeps the tower actions and `components/tower/` imported only from static `/tower` route files (S-220 verifier D-4). No expected result changed in this version; v1.6 changes the expected results of TC-226-15 and SC-08. | developer |
| 1.6     | 2026-12-01 | S-226 (#494), after the planner's audit of PR #535 (qa-engineer gap 2, verifier DR-6). **Expected results changed:** the tower dialogs are now true modals (focus trapped, background inert, focus restored to the opener), so D-51's "rotate while a reveal is open" cannot be reached by design. **TC-226-15** now expects the rotate control to be inside an inert subtree and Tab/Shift+Tab to stay in the reveal; the close-first guard keeps a separate defense-in-depth case (a click forced onto the inert control still closes the reveal first). **SC-08** now runs keyboard-only (Tab/Enter; Escape does not close the reveal), expects focus never to leave the reveal, and expects no horizontal overflow on the document, the shell's scrolling `<main>` and the page body at 390px (the shell is `100dvh; overflow: hidden`, so the document check alone could never fail). **SC-02** gains a positive control: the captured responses include the register action's response carrying the token and the reloaded `/tower` document. The S-220 D-4 import guard now resolves every static, re-export, dynamic `import()` and `require()` specifier from `app/`, `components/` and `lib/`. | developer |
| 1.7     | 2026-12-01 | S-227 (#495), written before the implementation. TC-227-04, -05, -06 and -12 name the gate-input fields `towerIngestProbe` and `towerReadProbe`; each probe carries `status` and the raw response `body`. **TC-227-05** also requires the read probe's 401 body to be a JSON object (spec §13: read endpoints answer JSON), so an HTML 401 fails it; the ingest probe still requires the exact handler body (D-40). New **TC-227-13** and **TC-227-14** close two items carried from S-223's audits: the 1 MiB cap with an honest `Content-Length` at the boundary, and a real-server push smoke (202, then 200 duplicate) in the Playwright job. | developer |
| 1.8     | 2026-12-01 | S-227 (#495), after the planner's audit of PR #536. SC-01's positive control (the register action's response carries the token) and a new rotate control in SC-05 read the Server Action response on the Node side (`page.route` + `route.fetch`), no longer from Chromium's buffer, whose copy of a streamed body React has consumed is timing-dependent. Browser-side body reads record why a body was unreadable. TC-227-08's live walkthrough (rotate, revoke, wrong-token 401, counters, stale checklist) is deferred to S-228 (task 10.19). No expected result changed. | developer |

> A test-first plan written before implementation. Companion:
> [`traceability-matrix-control-tower-wave-a`](traceability-matrix-control-tower-wave-a.md).
>
> **Status:** Design Mode, so there is no verdict. The plan adds to the existing gates
> (`test`, `lint`, `format:check`, `typecheck`, `audit`) and blocks nothing. 77 acceptance criteria are
> numbered; every one has at least one positive and one negative or edge case. 336 cases are
> specified (324 in v1.1, 8 deleted, 20 new, 32 rewritten): 109 L1, 13 L2, 190 L2.5, 8 E2E and
> 16 Manual. No case carries a recorded, unasserted sub-check. Eight new findings (A-39–A-46, §8.2)
> leave a few inputs undefined; those inputs are left out of the cases and listed in the findings.

## 1. Source input summary

- **Mode:** Design. **Input type:** stories (ten, Wave A only) with the spec and PRD as authority.
- **Sources read:** `workstream/user-stories-control-tower.md` v1.4 ("Wave A — Ingest", lines 58–680);
  `workstream/specification-control-tower.md` v1.3; `docs/requirements/prd-control-tower.md` v1.6;
  `workstream/tasks-control-tower-plan.md` v1.3; `workstream/decisions-control-tower.md` D-01–D-70;
  `/TESTING.md`. `workstream/research-control-tower.md` was not read in full; its claims are used
  only as the spec quotes them. Foundation documents are `docs/tech.md` and `docs/product.md` (D-41).
- **Decision numbers** follow the decision log: numeric bounds and config fallback D-67, concurrency
  wording D-68, no-wave gaps D-69, spec header D-70. Spec v1.3, stories v1.4 and task list v1.3 cite
  the first three one number higher in places (finding A-46).
- **Out of scope:** Wave B stories S-229–S-234, PRD FR-33–FR-39 and AC-20–AC-22, and the rendering
  half of PRD AC-9–AC-12 and AC-15–AC-18. Their data half is in scope where S-225 owns it.
- **Layers and runners (`/TESTING.md`):**

| Layer  | Runner                                                         | Used here for                                                                                   |
| ------ | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| L1     | Vitest `unit` project, `panel/tests/unit/`                     | Validator, token module, ingest pipeline with injected dependencies, read module, route policy, gate verdict |
| L2     | Vitest `component` project, `panel/tests/component/` (jsdom)   | `/tower` components, the proxy gate                                                             |
| L2.5   | Vitest `integration` project against the local Supabase stack  | Schema, `tower_apply_push`, `tower.prune()`, lifecycle, the HTTP handlers invoked directly. No data-layer mock |
| E2E    | Playwright, `panel/tests/e2e/`                                 | Register, reveal once, settings, logged-out access                                              |
| Manual | A person, with recorded evidence                               | Document read-through, the local gate run, all of S-228                                          |

- **Conventions taken from the existing webhook tests:** an integration file probes the database with
  `probeLocalDb()` and uses `describe.skipIf(!probe.available)`; CI sets `REQUIRE_LOCAL_DB=1` so a
  skip is a failure. Route handlers are imported and called with a `Request`, with no server. SQL
  set-up and assertions go through `withDb()`. Randomized cases use `mulberry32` and `testSeed` from
  `panel/tests/helpers/prng.ts`.
- **Clock control.** `validatePush` and the read module take the clock as a parameter. The SQL
  function uses the database clock for received time, so integration cases assert received times
  with a window (`before <= value <= after`, both read from the database), never with equality.
  **Exact-boundary prune cases** (D-45) insert their rows and call `tower.prune()` inside one
  transaction, where `now()` is constant, so "exactly 90 days" is the same instant for set-up and
  function.
- **Shared fixtures.** `panel/tests/fixtures/tower/*.json` (S-221) are the only push examples. Later
  stories derive pushes from them with a small builder (new `push_id`, shifted `observed_at`, chosen
  `sent_at`); a second copy of a payload in a test file is a defect under `/TESTING.md`. The builder
  always sets `sent_at` relative to the case's clock. An ingest-level case that sends a fixture with its
  literal `sent_at` starts failing with 422 once that date is more than `push_retention_days` old
  (D-61). L1 validator cases use a fixed clock near the fixture dates.
- **Step and stage keys** are the literal lists of spec §5.2 (D-49): steps `plan`, `test_design`,
  `build`, `quality_gates`, `coverage_gate`, `fidelity_audit`, `merged`, `shipped`; stages `refine`,
  `spec`, `stories`, `publish`, `plan`, `build`, `audit`, `ship`.
- **Digest** means every column of every `tower_*` row of the repository, read in a stable order.
  **Tower-data digest** is the digest of PRDs, waves, issues, events, observations and the change
  marker only; it excludes `tower_pushes` and the repository's `last_received_at` and
  `last_push_outcome`, which a duplicate or a rejection is allowed to change (D-33, D-35).
  **Frozen-issue digest** is every column of one issue row, taken when `summary_final_at` is set,
  plus the count of its event and observation rows (D-59).

### Planned test files

| Key     | File                                                                 | State                    |
| ------- | -------------------------------------------------------------------- | ------------------------ |
| SCH     | `panel/tests/integration/tower-schema.test.ts`                       | new (S-219)              |
| RLS     | `panel/tests/integration/rls-deny-all.test.ts`                       | existing, must not change |
| DEF     | `panel/tests/integration/definer-grants.test.ts`                     | existing, must not change |
| TOK     | `panel/tests/unit/tower-token.test.ts`                               | new (S-220)              |
| REP     | `panel/tests/integration/tower-repository.test.ts`                   | new (S-220)              |
| CON     | `panel/tests/unit/tower-contract.test.ts`                            | new (S-221)              |
| APP     | `panel/tests/integration/tower-apply-push.test.ts`                   | new (S-222)              |
| APR     | `panel/tests/integration/tower-apply-push-random.test.ts`            | new, proposed by this plan (S-222) |
| ING-U   | `panel/tests/unit/tower-ingest.test.ts`                              | new (S-223)              |
| POL     | `panel/tests/unit/auth-route-policy.test.ts`                         | existing, extended (D-56) |
| GATE-C  | `panel/tests/component/proxy-gate.test.ts`                           | existing, extended       |
| ING-I   | `panel/tests/integration/tower-ingest.test.ts`                       | new (S-223)              |
| PRU     | `panel/tests/integration/tower-prune.test.ts`                        | new (S-224)              |
| RD-U    | `panel/tests/unit/tower-read.test.ts`                                | new (S-225)              |
| RD-I    | `panel/tests/integration/tower-read.test.ts`                         | new (S-225)              |
| UI-U    | `panel/tests/unit/tower-repository-input.test.ts`                    | new, proposed by this plan (S-226) |
| UI-C    | `panel/tests/component/tower-repositories.test.tsx`                  | new, proposed by this plan (S-226) |
| SB-C    | `panel/tests/component/Sidebar.test.tsx`                             | existing, extended       |
| E2E     | `panel/tests/e2e/tower-repositories.spec.ts`                         | new (S-226)              |
| PAC     | `panel/tests/unit/panel-auth-check.test.ts`                          | existing, extended (S-227) |
| PAC-CLI | `panel/tests/unit/panel-auth-check-cli.test.ts`                      | existing, extended (S-227) |
| ING-R   | `panel/tests/unit/tower-ingest-route.test.ts`                        | existing, extended (S-227) |
| E2E-ING | `panel/tests/e2e/tower-ingest-smoke.spec.ts`                         | new (S-227)              |
| REVIEW  | No test file. A recorded review or script run in the story PR        | —                        |
| LIVE    | `infra/changes/<date>-control-tower-wave-a/` (recorded live evidence) | new (S-228)             |

## 2. Acceptance-criteria extraction

Criteria are numbered in the order of each story's "Acceptance Criteria" checklist in stories v1.4.
The text is shortened here; the story is the authority. **Renumbering against v1.1:** none. Every
story keeps its count (77 in total). Nine criteria changed text: S-219-AC-3, S-221-AC-3,
S-222-AC-4, S-222-AC-6, S-222-AC-7, S-222-AC-11, S-223-AC-3, S-225-AC-6 and S-225-AC-7. S-223-AC-5
keeps its text; its edge-case matrix now names `unknown_repository` (D-66). The cases below follow
the new text.

| AC ID        | Criterion (short)                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| S-219-AC-1   | The nine `tower_*` tables, including `tower_observations`, exist with the columns, keys and indexes of spec §5.1 |
| S-219-AC-2   | `full_name` is unique and holds only lowercase `owner/name`; normalized before insert (D-50)              |
| S-219-AC-3   | `tower_pushes` unique on `(repository_id, push_id)` for accepted rows only, nullable `push_id`/`kind`; `tower_events` unique on `(repository_id, push_id)`; `tower_observations` unique on six columns including `drift_findings` (D-62); `hidden_at` and no removal columns on PRDs, waves, issues (D-58, D-60) |
| S-219-AC-4   | A second active token is rejected; a revoked one plus an active one is allowed                           |
| S-219-AC-5   | `steps` and `stages` reject a key outside §5.2 and a result outside the five; a missing key is allowed    |
| S-219-AC-6   | `tower.config` exists with the five default values                                                       |
| S-219-AC-7   | Every new public table is RLS deny-all and is covered by `rls-deny-all` without editing it               |
| S-219-AC-8   | No existing table is altered                                                                             |
| S-220-AC-1   | `generateTowerToken()` format (`a-z2-7`, D-55) and hash; the plain token is returned once and not stored  |
| S-220-AC-2   | `verifyTowerToken` returns the repository id, or one identical negative for five failure kinds           |
| S-220-AC-3   | `timingSafeEqual`; dummy compare for an unknown id; revoked compared before refusal; malformed or non-`Bearer` refused without a database call |
| S-220-AC-4   | `registerTowerRepository` creates repository, token, marker; uppercase normalized; `already_registered` after normalization; `invalid_name` |
| S-220-AC-5   | `rotateTowerToken` revokes and issues atomically; the old token no longer verifies                       |
| S-220-AC-6   | Revoke leaves no active token and is a no-op `ok` when none is; rotate after revoke issues a token; remove deletes everything |
| S-220-AC-7   | `setTowerStaleThreshold` accepts 1–720 or null and rejects anything else                                 |
| S-220-AC-8   | No function logs the token or the header                                                                 |
| S-221-AC-1   | `names.ts` exports the §5.2 step keys and stage keys in order                                            |
| S-221-AC-2   | `validatePush` accepts every valid fixture (normalized); rejects every invalid one with a path (keys and indexes, ≤ 200 characters) and a value-free message |
| S-221-AC-3   | The listed rejections: every timestamp more than 5 minutes ahead, every §6.1.1 limit, numeric bounds (D-67), missing or non-string `repository` (D-65), `sent_at` older than `push_retention_days` (D-61) |
| S-221-AC-4   | Unknown extra fields are accepted and ignored at every nesting level                                     |
| S-221-AC-5   | The seven event kinds (`pull_request_linked` with `observed_at`, `session_ended` for issue or wave) and `lanes` in both states are accepted |
| S-221-AC-6   | The contract document covers envelope, kinds, event kinds, response codes; its examples are the fixtures |
| S-221-AC-7   | At most 20 errors are returned                                                                           |
| S-222-AC-1   | An already-accepted `push_id` returns `duplicate`, records a `duplicate` row, changes no tower data; one seen only on a rejected row is applied |
| S-222-AC-2   | A newer `observed_at` replaces a cell; an equal or older one does not                                    |
| S-222-AC-3   | Two branches that disagree leave the newer observation, whichever arrived last                           |
| S-222-AC-4   | No snapshot removes or hides an item, whatever its branch or age; a final issue is skipped by snapshots and changes in nothing (D-58, D-59) |
| S-222-AC-5   | Unknown-issue events stored unplaced and applied later; events for a final summary not stored, counted in `ignored_events`; replayed events not inserted twice |
| S-222-AC-6   | Rework recomputed from the observation log in time order; an audit counts once if any observation has `drift_findings > 0` (D-62); any arrival order gives the same count; re-sends do not add |
| S-222-AC-7   | Waiting recomputed from block observations in time order; any snapshot with a block logs a raise, a default snapshot logs a clear for each listed issue without one; `block_cleared` also clears `blocked`; orphan clears ignored; order-independent; `waiting_reported` false with no block (D-62, D-63) |
| S-222-AC-8   | `content_observed_at`, omitted scalars, wave moves, `first_observed_at`, issue and wave `shipped_at` set and cleared, counts, tokens follow §8.2–§8.3 |
| S-222-AC-9   | Each applied push sets `last_accepted_at`, `last_received_at`, `last_push_outcome`, PRD `last_activity_at`, and bumps the marker by one |
| S-222-AC-10  | Executable by `service_role` only; the repository id is an argument, never read from the payload         |
| S-222-AC-11  | Two concurrent pushes both succeed and leave the same result as applying them one after the other, in either order (D-68) |
| S-223-AC-1   | A valid push returns 202; the same `push_id` again returns 200                                           |
| S-223-AC-2   | Missing, malformed, unknown and revoked each return 401 with the identical body; nothing is stored       |
| S-223-AC-3   | Another repository's name (compared lowercased) returns 403, stores no tower data, is counted; a missing or non-string `repository` returns 422 (D-65) |
| S-223-AC-4   | Over 1 MiB returns 413, stopping within one chunk past the cap; invalid JSON or contract failure returns 422 |
| S-223-AC-5   | Check order token, size, JSON, repository, contract; first failure decides; no body read before the token; 405 for other methods; `Content-Type` not checked; removed mid-request is 401 (`unknown_repository`, D-66) |
| S-223-AC-6   | 403, 413, 422 recorded in `tower_pushes`; set `last_received_at` and `last_push_outcome` `rejected`, never `last_accepted_at` |
| S-223-AC-7   | `/api/tower/ingest` is class `internal`; every other `/api/tower/**` path stays `api`                    |
| S-223-AC-8   | An unhandled error returns 500 and logs only the error name; token, header, body never logged            |
| S-224-AC-1   | Events and observations of an issue shipped longer ago than the retention are deleted; `summary_final_at` set; summary unchanged |
| S-224-AC-2   | Events of an open issue, and of one shipped inside the window, are kept whatever their age               |
| S-224-AC-3   | Wave-level events are pruned by their wave's `shipped_at`                                                |
| S-224-AC-4   | Old `tower_pushes` rows and old unplaced events are deleted; every age comparison is strict              |
| S-224-AC-5   | `tower-prune` is scheduled daily; a second run changes nothing                                           |
| S-224-AC-6   | Changing a `tower.config` value changes the behavior without a migration                                 |
| S-225-AC-1   | `buildRepositoryTree` and `buildRepositorySummaries` are pure and return the §6.2 shapes                 |
| S-225-AC-2   | Step gaps: difference between consecutive `passed` or `skipped` cells; `null` when missing or negative   |
| S-225-AC-3   | `in_wave` false with no wave; no-PRD issues under `no_prd_issues`; PRD-but-no-wave issues under `no_wave_issues` |
| S-225-AC-4   | An unreported value is `null`                                                                            |
| S-225-AC-5   | `stale` only with open work and a last accepted push older than the threshold; rejections and duplicates never refresh; `rejected_since`; `threshold_source` |
| S-225-AC-6   | `scope=recent` (inclusive window, containers kept), `scope=all`; hidden items excluded unless `show_hidden=true` (D-60); any other `scope` 400 |
| S-225-AC-7   | Rollups count every child that is not hidden, whatever the scope, including `no_wave_issues`; `ship` `passed` with `audit` `null` |
| S-225-AC-8   | The two GET endpoints return the module's output; 404 unregistered; path lowercased; 401 unauthenticated |
| S-225-AC-9   | Reads page in 1,000-row pages; 2,500 issues are all returned                                             |
| S-225-AC-10  | The read-contract document; one test asserts module output, endpoint body and fixture are equal          |
| S-226-AC-1   | The sidebar has a "Control Tower" entry leading to `/tower`                                              |
| S-226-AC-2   | The list shows last accepted time, last outcome, "rejected since", accepted and rejected counts for the last day, held events |
| S-226-AC-3   | Registering reveals the token once with the CLI line; never again after close and reload                 |
| S-226-AC-4   | Duplicate or invalid name errors; uppercase shown normalized; double submit creates one; rotate while a reveal is open closes it first |
| S-226-AC-5   | Rotate reveals a new token once after confirmation; revoke and remove confirm; remove states what is deleted |
| S-226-AC-6   | The threshold field shows the value in effect and its source; clearing returns to the default            |
| S-226-AC-7   | Empty states with the next CLI step; the page says the hierarchy arrives with the next wave              |
| S-226-AC-8   | A logged-out visit to `/tower` redirects to `/login`                                                     |
| S-227-AC-1   | `verify-panel-auth.sh` probes ingest (401 and the handler's body) and read (401)                         |
| S-227-AC-2   | `evaluateAuthGate` fails on anything else, including 404, 302 and a 401 with the login gate's body       |
| S-227-AC-3   | The parser's unit tests cover pass/pass, each failing, both failing; CI runs them                        |
| S-227-AC-4   | The runbook covers its five procedures                                                                   |
| S-227-AC-5   | The runbooks index links the new runbook                                                                 |
| S-228-AC-1   | Before the push `pg_cron` (and Realtime as a warning); after it `service_role` execute                   |
| S-228-AC-2   | Migrations applied live after owner confirmation; `tower-prune` listed in `cron.job`                     |
| S-228-AC-3   | Panel deployed; the release gate passes with the two new probes                                          |
| S-228-AC-4   | One live repository; snapshot 202, event 202, repeat 200, wrong token 401                                |
| S-228-AC-5   | `/tower` shows the repository with its last-reported time and push counts                                |
| S-228-AC-6   | `docs/tech.md`, the roadmap row and the `infra/changes/` record updated                                  |

**Invariants the cases rely on** (each is stated by the spec; a case that breaks one is a defect):

- **I-1.** Nothing is read from the body, and nothing is written, before the token is verified (§7, §12).
- **I-2.** Every authentication failure produces the same status and the same body (§6.1, D-23).
- **I-3.** A push can write only under the repository its token resolves to (§7, FR-4).
- **I-4.** A cell's `observed_at` never decreases (§8.2, FR-9).
- **I-5.** Ingest never deletes, removes or hides a PRD, wave or issue, and never sets or clears `hidden_at` (§8.1 step 3, FR-8, D-58).
- **I-6.** A duplicate push changes no tower data; it adds one `duplicate` row and refreshes only `last_received_at` and `last_push_outcome` (§8.1 step 2, D-33, D-35).
- **I-7.** Received time is the database clock, never a value from the payload (§8.1).
- **I-8.** An unreported value is `null` in the read contract, never `0`, `""` or `passed` (§6.2, FR-27).
- **I-9.** `tower.prune()` never changes a summary column (§5.3, FR-13).
- **I-10.** The plain token, the header and the request body appear in no log line and no stored column (§12).
- **I-11.** A refusal after the token check changes no PRD, wave, issue, event or observation, and never `last_accepted_at` (§6.1, D-38, D-35).
- **I-12.** Rework, waiting time and `waiting_reported` depend on the set of observations, including the explicit block observations of default-branch snapshots, not on the order they arrived (§8.3, D-34, D-62). The non-owner `blocked` flag is outside this invariant until A-40 is decided.
- **I-13.** Once `summary_final_at` is set, no push changes the issue row, logs an observation for it or stores an event for it (§8.1 steps 3–4, D-59).

## 3. Test cases by story

Columns: **Type** is `pos` (positive), `neg` (negative), `edge`, `sec` (security-negative) or `prop`
(property or randomized). **File** is a key from the table in §1. A case citing `D-nn` takes its
expected result from that decision. No case in v1.2 carries a recorded, unasserted sub-check. Where a
new finding (A-39–A-46) leaves an input with no defined result, the input is left out of the case and
the case names the finding.

### 3.1 S-219 — Tower schema (#487)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-219-01 | S-219-AC-1 | L2.5 | pos | SCH | Fresh `supabase db reset` | Query `information_schema` and `pg_indexes` for the nine tables | All nine exist. Every column named in §5.1 v1.3 exists, including `last_accepted_at`, `last_received_at`, `content_observed_at` (PRDs, waves, issues), `blocked`, wave `tokens_total` and `models`, `summary_final_at`, `tower_events.push_id` and `tower_observations.drift_findings`. Unique keys: `full_name`; `public_id`; `(repository_id, slug)`; `(prd_id, key)`; `(repository_id, number)`. The six indexes of §5.1 exist, including `tower_observations (issue_id, observed_at)` and the partial one on `tower_events where placed = false` |
| TC-219-02 | S-219-AC-1 | L2.5 | neg | SCH | One repository with a PRD, a wave and an issue | Insert a second row with the same natural key in each of the three tables; insert the same issue number under a second repository | Each same-key insert fails with a unique violation. The insert under the second repository succeeds |
| TC-219-03 | S-219-AC-1 | L2.5 | edge | SCH | One repository with a row in each of the eight child tables; a second repository likewise | Delete the first repository | Zero rows remain for it in all eight tables, `tower_observations` included. The second repository's rows are untouched |
| TC-219-04 | S-219-AC-1 | L2.5 | neg | SCH | Fresh schema | Insert rows with `last_push_outcome='ok'`, push `kind='sync'`, push `outcome='failed'`, `roadmap_status='Done'`, `coverage_gate='pass'`, observation `kind='gate'`, `stale_threshold_hours` 0 and 721 | Each is rejected by a check constraint. Push outcomes `accepted`, `duplicate`, `rejected_payload`, `rejected_size`, `rejected_repository` are accepted; `stale_threshold_hours` 1, 720 and null are accepted |
| TC-219-05 | S-219-AC-1 | L2.5 | neg | SCH | Fresh schema | List foreign keys of all `tower_*` tables | None references `repositories` or any non-tower table (D-19) |
| TC-219-06 | S-219-AC-2 | L2.5 | pos | SCH | Fresh schema | Insert `llipe/riel`, `a_b.c-d/e.f`, `0/0` | All accepted |
| TC-219-07 | S-219-AC-2 | L2.5 | neg | SCH | `llipe/riel` exists | Insert `llipe/riel` again; insert `LLIPE/RIEL` and `Llipe/riel` by SQL; insert `llipe`, `llipe/riel/x`, `/riel`, `llipe/`, `llipe/ri el`, ` llipe/riel`, the empty string | The repeat fails with a unique violation. The two uppercase inserts never leave an uppercase value in the table: each is rejected, by the pattern check or as a duplicate after lowercasing (D-50). Each malformed value fails the pattern check |
| TC-219-19 | S-219-AC-3 | L2.5 | pos | SCH | One repository | Insert two `tower_pushes` rows with push id X and outcome `rejected_payload`; two with `push_id` and `kind` null and outcome `rejected_size`; then one with X and outcome `accepted`; then one with X and outcome `duplicate` | All six inserts succeed (D-33) |
| TC-219-20 | S-219-AC-3 | L2.5 | neg | SCH | TC-219-19 done; a second repository | Insert a second `accepted` row with X for the first repository; insert an `accepted` row with X for the second repository | The first fails with a unique violation. The second succeeds |
| TC-219-21 | S-219-AC-3 | L2.5 | neg | SCH | One repository with an issue and a `tower_events` row with push id Y | Insert a second event with Y; insert an event with Y under another repository. Insert a `step` observation twice with the same `(issue_id, kind, key, value, observed_at)` and `drift_findings` null; insert an audit observation twice with `drift_findings` 2; then the null one with `observed_at` 1 ms later; then with a different `value` | The second event with Y fails (D-36); the other repository's insert succeeds. Both repeated observations fail as duplicates, the one with null `drift_findings` included, because a replayed gate, block or review observation is stored once (§5.1, D-62; see A-45). The two variants succeed |
| TC-219-22 | S-219-AC-3 | L2.5 | edge | SCH | An issue with one `fidelity_audit` observation at t1 with `drift_findings` 0 | Insert the same observation with `drift_findings` 3; then insert that again | The first insert succeeds: `drift_findings` is part of the key (D-62). The second fails as a duplicate |
| TC-219-23 | S-219-AC-3 | L2.5 | pos | SCH | Fresh schema | Query `information_schema.columns` for `tower_prds`, `tower_waves`, `tower_issues` and `tower_repositories`; insert a PRD, a wave and an issue without `hidden_at` | `hidden_at` exists on the three item tables as a nullable `timestamptz` and is null on the new rows (D-60). No table has `removed_at` or `seen_on_default`, and `tower_repositories` has no `last_default_snapshot_sent_at` (D-58) |
| TC-219-08 | S-219-AC-4 | L2.5 | neg | SCH | A repository with one active token | Insert a second token with `revoked_at` null | Rejected by the partial unique index |
| TC-219-09 | S-219-AC-4 | L2.5 | pos | SCH | A repository with two revoked tokens | Insert one active token; insert an active token for a second repository; insert a token reusing an existing `public_id` | The first two succeed. The reused `public_id` is rejected |
| TC-219-10 | S-219-AC-5 | L2.5 | pos | SCH | A wave and an issue | Set `steps` and `stages` to: the empty object; one key; all eight §5.2 keys with each of the five results | All accepted. A missing key is stored as missing, not as `pending` (D-49) |
| TC-219-11 | S-219-AC-5 | L2.5 | neg | SCH | A wave and an issue | `steps` with key `deploy`; `steps` with stage-only key `refine`; `stages` with step-only key `merged`; a cell with `result` `done`; a cell with `result` `PASSED` | Each rejected by a check constraint. `plan` and `build`, in both lists (D-49), are accepted in both |
| TC-219-12 | S-219-AC-5 | L2.5 | edge | SCH | An issue | Set a cell `{ "result": "skipped" }` with no `reason` | Accepted by the schema (the contract enforces the reason, S-221) |
| TC-219-13 | S-219-AC-6 | L2.5 | pos | SCH | Fresh `supabase db reset` | Select all rows of `tower.config` | Exactly `stale_threshold_hours=24`, `event_retention_days=90`, `push_retention_days=30`, `default_window_days=14`, `unplaced_event_days=30` |
| TC-219-14 | S-219-AC-6 | L2.5 | neg | SCH | Fresh schema; the anon key | Request `tower.config` through PostgREST as anon and as authenticated | No row is returned to either role |
| TC-219-15 | S-219-AC-7 | L2.5 | pos | SCH | Fresh schema | Query `pg_class` and `pg_policies` for the nine tables | `relrowsecurity` is true and the policy count is zero for each |
| TC-219-16 | S-219-AC-7 | L2.5 | neg | RLS | Fresh schema; one row in each tower table | Run the unchanged `rls-deny-all` suite; confirm its enumerated list contains the nine names; `git diff` on the file is empty | anon select returns no row and anon insert is refused on all nine. The test file has no diff |
| TC-219-17 | S-219-AC-8 | L1 | neg | REVIEW | The story's migration files | Scan the new SQL files for `alter table`, `drop`, `create policy`, `alter publication` naming a non-tower object | No match. Every created object is `tower_*` in `public` or lives in the `tower` schema |
| TC-219-18 | S-219-AC-8 | L2.5 | pos | REVIEW | Branch with the migrations applied locally | Run the full existing integration suite; review the diff of `panel/lib/supabase/types.ts` | Every pre-existing suite is green. The types diff only adds tower entries |

### 3.2 S-220 — Token and repository lifecycle (#488)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-220-01 | S-220-AC-1 | L1 | pos | TOK | None | Call `generateTowerToken()` | The token matches `^twr_[a-z2-7]{12}\.[A-Za-z0-9_-]{43}$` (RFC 4648 lowercase base32, D-55). The returned hash is 32 bytes and equals SHA-256 of the 43-character secret |
| TC-220-02 | S-220-AC-1 | L1 | edge | TOK | None | Generate 1,000 tokens | 1,000 distinct public ids and 1,000 distinct secrets. No public id contains `0`, `1`, `8`, `9` or an uppercase letter (D-55). No returned value other than the token contains the secret |
| TC-220-03 | S-220-AC-1, S-220-AC-8 | L2.5 | sec | REP | A repository registered through `registerTowerRepository` | Read every column of every `tower_*` row as text | No column contains the plain token or the secret. `secret_hash` equals SHA-256 of the secret |
| TC-220-04 | S-220-AC-2 | L2.5 | pos | REP | A registered repository and its plain token | `verifyTowerToken("Bearer <token>")` | Returns that repository's id |
| TC-220-05 | S-220-AC-2 | L1 | sec | TOK | Injected lookup with one active row and one revoked row | Verify with: no header; empty header; malformed header; unknown public id; right id and wrong secret; revoked token with the right secret | All six return a deep-equal negative value. None throws. None returns a repository id |
| TC-220-06 | S-220-AC-2, S-220-AC-3 | L1 | edge | TOK | Injected lookup that records calls | Headers: leading and trailing whitespace; `Basic …`; `bearer …` and `BEARER …` with a valid token; prefix `twx_`; two dots; uppercase public id; a public id containing `0` or `1`; 42- and 44-character secret; trailing newline; a 10 KB header | Each returns the negative value. The lookup is not called for any of them: the scheme is matched case-sensitively and the public id only in `a-z2-7` (D-55, D-54) |
| TC-220-07 | S-220-AC-3 | L1 | pos | TOK | Spy on `timingSafeEqual`; lookup returns an active row | Verify once with the right secret and once with a wrong secret | The spy is called exactly once per verification, with two 32-byte buffers |
| TC-220-08 | S-220-AC-3 | L1 | sec | TOK | Spy on `timingSafeEqual`; lookup returns no row | Verify with a well-formed token whose public id is unknown | The lookup is called once. The spy is called exactly once against a fixed 32-byte dummy hash. The result is the negative value |
| TC-220-24 | S-220-AC-3 | L1 | sec | TOK | Spy on `timingSafeEqual`; lookup returns a revoked row | Verify the revoked token with its right secret and with a wrong secret; verify a malformed header | For both revoked variants the lookup is called once and the spy once, then the negative value (D-54). For the malformed header neither the lookup nor the spy is called (D-54) |
| TC-220-09 | S-220-AC-4 | L2.5 | pos | REP | Empty tower tables | `registerTowerRepository("llipe/riel")` | One repository row, one active token row, one change-marker row. The returned token verifies to the new repository id |
| TC-220-25 | S-220-AC-4 | L2.5 | pos | REP | Empty tower tables | Register `Llipe/Riel`; then register `llipe/riel`; then `LLIPE/RIEL` | The first returns a token and stores `full_name` `llipe/riel` (D-50). The second and third return `already_registered` and create nothing |
| TC-220-10 | S-220-AC-4 | L2.5 | neg | REP | `llipe/riel` registered | Register `llipe/riel` again | Returns `already_registered`. Row counts are unchanged. The first token still verifies |
| TC-220-11 | S-220-AC-4 | L2.5 | neg | REP | Empty tower tables | Register `llipe`, `llipe/riel/x`, `llipe/ri el`, `/riel`, the empty string, a 500-character name | Each returns `invalid_name`. No row is created. Uppercase is valid input and is covered by TC-220-25 (D-50) |
| TC-220-12 | S-220-AC-4 | L2.5 | edge | REP | Empty tower tables | Two `registerTowerRepository("llipe/riel")` calls started together | Exactly one returns a token and the other returns `already_registered`. One repository, one active token (D-51) |
| TC-220-13 | S-220-AC-5 | L2.5 | pos | REP | A registered repository with token T1 | `rotateTowerToken(id)` returns T2 | T1 no longer verifies. T2 verifies. Exactly one active token. T1's row has `revoked_at` set |
| TC-220-14 | S-220-AC-5 | L2.5 | edge | REP | A registered repository | Rotate twice in sequence; then start two rotations together | After the sequence only the last token verifies. After the concurrent pair exactly one token is active and neither call leaves zero or two active tokens |
| TC-220-15 | S-220-AC-5 | L2.5 | neg | REP | Two registered repositories A and B | Rotate A | B's token still verifies and its token row is unchanged |
| TC-220-16 | S-220-AC-6 | L2.5 | pos | REP | A registered repository with data from one applied snapshot | `revokeTowerToken(id)` | Zero active tokens. The old token does not verify. The repository row and its PRDs, waves and issues remain |
| TC-220-26 | S-220-AC-6 | L2.5 | pos | REP | A repository whose token was revoked in TC-220-16 | Revoke again; then rotate | The second revoke returns `ok` and changes no row (D-51). The rotate returns a new token that verifies; exactly one token is active (D-51) |
| TC-220-17 | S-220-AC-6 | L2.5 | pos | REP | Two repositories, each with a row in every child table | `removeTowerRepository(A)` | A and every row under it are gone, observations included. B and its rows are untouched |
| TC-220-18 | S-220-AC-6 | L2.5 | neg | REP | Repository A removed in TC-220-17 | Verify A's old token; call `removeTowerRepository`, `revokeTowerToken` and `rotateTowerToken` with an unknown id | The token does not verify. Each call returns a typed result, does not throw and creates no row |
| TC-220-19 | S-220-AC-7 | L2.5 | pos | REP | A registered repository | Set the threshold to 1, 24, 720, then null | Each is stored. Null clears the column |
| TC-220-20 | S-220-AC-7 | L2.5 | neg | REP | Threshold stored as 48 | Set 0, 721, -1, 1.5, `"24"`, `NaN` | Each is rejected with a typed error. The stored value stays 48 |
| TC-220-21 | S-220-AC-8 | L1 | sec | TOK | Spies on every `console` method and on `process.stdout.write` and `process.stderr.write` | Run generate and every verify variant of TC-220-05, TC-220-06 and TC-220-24 with a token carrying a unique marker string | No captured output contains the marker, the secret, the header or the hash in hex |
| TC-220-22 | S-220-AC-8 | L2.5 | sec | REP | The same spies; a lookup forced to fail | Run register, rotate, revoke, remove and a verification whose database call throws | No captured output and no thrown error message contains the token, the secret or the header |
| TC-220-23 | S-220-AC-8 | L2.5 | pos | REP | The same spies | Register a repository and verify its token successfully | Both succeed and the caller receives the token. Whatever is logged holds at most the repository id and the public id |

### 3.3 S-221 — Ingestion contract version 1 (#489)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-221-01 | S-221-AC-1 | L1 | pos | CON | None | Import the two name lists | Each equals the §5.2 list literally and in order (D-49) |
| TC-221-02 | S-221-AC-1 | L1 | neg | CON | A valid snapshot fixture | Put the stage-only name `refine` under `steps`; put the step-only name `merged` under `stages` | Both are rejected with a path. `plan` and `build`, which exist in both lists, are accepted in both places |
| TC-221-03 | S-221-AC-2 | L1 | pos | CON | Every `valid-*.json` fixture; a fixed clock | `validatePush(fixture, clock)` | Each returns a normalized push. Validating the normalized push again succeeds and returns an equal value |
| TC-221-04 | S-221-AC-2 | L1 | neg | CON | Every `invalid-*.json` fixture | `validatePush(fixture, clock)` | Each returns at least one error with a non-empty `path` and a non-empty `message`, and no normalized push |
| TC-221-05 | S-221-AC-2 | L1 | sec | CON | Invalid fixtures in which every string value carries a unique marker and every number is a unique large value; one invalid fixture with an unknown step key of 300 characters | Validate and collect all errors | No `message` and no `path` contains a marker value or one of the numbers. A `path` may contain keys and indexes, so `issues[0].steps.<key>` is allowed, and every `path` is at most 200 characters (D-48) |
| TC-221-06 | S-221-AC-3 | L1 | neg | CON | A valid fixture | Set `contract_version` to 2, 0, `"1"`, null; remove it | Each is rejected. The result names the supported versions as `[1]` |
| TC-221-07 | S-221-AC-3 | L1 | neg | CON | A valid fixture | Remove `push_id`; set it to the empty string and to a non-UUID string | Missing is rejected with path `push_id`. The empty and non-UUID values are rejected too (`push_id` is `uuid` in §5.1) |
| TC-221-08 | S-221-AC-3 | L1 | neg | CON | Valid snapshot and event fixtures | `kind` set to `sync`; `event.kind` set to `issue_closed`; `event` missing on an event push | Each rejected with the path of the field |
| TC-221-09 | S-221-AC-3 | L1 | neg | CON | Valid fixtures | Step `deploy`; stage `release`; `result` `done`, in a snapshot cell and in `step_result` and `stage_result` events | Each rejected with a path to the cell or field |
| TC-221-10 | S-221-AC-3 | L1 | neg | CON | Valid fixtures | `result: skipped` with no `reason`, with null and with the empty string, in a snapshot cell and in a `step_result` event | Each rejected. The same cell with a reason is accepted |
| TC-221-11 | S-221-AC-3 | L1 | sec | CON | Clock fixed at T | Set to T + 5 min + 1 s, one at a time: `sent_at`; a snapshot cell `observed_at`; a wave stage `observed_at`; the `observed_at` of each of the seven event kinds (including `pull_request_linked`); `blocked_on_owner.since`; `lanes.observed_at` | Each rejected with a path to that timestamp (D-47) |
| TC-221-12 | S-221-AC-3 | L1 | sec | CON | Valid fixtures, each string carrying a marker | One string per §6.1.1 row at limit + 1: `repository` and `branch` 201; PRD `slug`, wave `key`, `workflow_agent`, `model`, `review_id`, `sender.cli_version` 101; PRD title, issue title, wave `name` 301; wave `scope`, `reason`, `blocked_on_owner.note` 1,001; `evidence.ref` and pull-request `url` 501 | Each rejected with a path to the field (D-47). No message contains the string |
| TC-221-13 | S-221-AC-3 | L1 | pos | CON | Clock fixed at T | Every string of TC-221-12 at exactly its limit; every timestamp of TC-221-11 at exactly T + 5 min; `observed_at` ten years in the past | All accepted ("more than 5 minutes" is strict) |
| TC-221-26 | S-221-AC-3 | L1 | neg | CON | Generated snapshots | 201 `prds`; 51 `waves` in one PRD; 2,001 `issues`; 21 `pull_requests` on one issue; 21 `lanes.crew`; 51 `lanes.waiting_on_owner` | Each rejected with a path to the list (D-47) |
| TC-221-27 | S-221-AC-3 | L1 | pos | CON | Generated snapshots | Each list of TC-221-26 at exactly its limit: 200, 50, 2,000, 20, 20, 50 | All accepted by the validator (the 1 MiB body cap is the route's, S-223) |
| TC-221-28 | S-221-AC-3 | L1 | neg | CON | Valid snapshot and `session_ended` fixtures | One at a time: `drift_findings` -1 and 1.5; `subtasks` 8 of 7, -1 of 2 and 1 of 2.5; issue `number` 0, -3 and 2.5; wave `position` -1; `usage.input_tokens` -1; `usage.output_tokens` 1.5 | Each rejected with a path to the field (D-67). Event `issue_number` and pull-request `number` are left out until A-43 is decided |
| TC-221-29 | S-221-AC-3 | L1 | pos | CON | The same fixtures | `drift_findings` 0; `subtasks` 0 of 0 and 7 of 7; issue `number` 1; wave `position` 0; both token counts 0 | All accepted (D-67) |
| TC-221-30 | S-221-AC-3 | L1 | neg | CON | A valid snapshot | Remove `repository`; set it to null, 42, `true`, `[]` and `{}` | Each rejected with path `repository` (D-65). With `repository` set to any other well-formed string the validator accepts it; matching it to the token is the route's check (S-223) |
| TC-221-31 | S-221-AC-3 | L1 | edge | CON | Clock fixed at T; `push_retention_days` 30 given to the validator by whatever means A-39 settles | `sent_at` at T − 30 d − 1 s; exactly T − 30 d; T − 29 d; then with `push_retention_days` 1, `sent_at` T − 1 d − 1 s; a cell `observed_at` 400 days old with `sent_at` T | The first and the fourth are rejected with path `sent_at` (D-61). The exact boundary and T − 29 d are accepted ("more than" is strict). The old cell is accepted: only `sent_at` is checked against the retention |
| TC-221-14 | S-221-AC-4 | L1 | pos | CON | Valid snapshot and event fixtures | Add an unknown field at every nesting level: top level, `sender`, `prds[]`, `waves[]`, `issues[]`, a cell, `evidence`, `subtasks`, `coverage_gate`, `pull_requests[]`, `blocked_on_owner`, `event`, `event.pull_request`, `usage`, `lanes` | Accepted (D-47). Outside `lanes` the unknown fields are absent from the normalized push. Inside `lanes` only acceptance is asserted, since §5.1 stores the block untouched |
| TC-221-15 | S-221-AC-4 | L1 | neg | CON | An invalid fixture; a valid fixture | Add unknown fields to the invalid fixture; add keys `__proto__` and `constructor` to the valid one at the top level and in a nested object | The invalid fixture is still rejected. The prototype of the normalized push and of `Object` is unchanged |
| TC-221-16 | S-221-AC-5 | L1 | pos | CON | One fixture per event kind | Validate `step_result`, `stage_result`, `block_raised`, `block_cleared`, `pull_request_linked` with `observed_at`, `changes_requested`, `session_ended` with `usage` naming an issue, and `session_ended` naming `prd_slug` + `wave_key` | All accepted (D-46). `workflow_agent` and `evidence` are accepted on each |
| TC-221-17 | S-221-AC-5 | L1 | pos | CON | Snapshot fixtures | Snapshot with `lanes.status` `ok`; with `unreadable`; with no `lanes` | All three accepted. The `lanes` block is kept in the normalized push |
| TC-221-18 | S-221-AC-5 | L1 | neg | CON | The seven event fixtures | Remove each required field of the §6.1 table in turn, including `observed_at` of `pull_request_linked`; `session_ended` with neither `issue_number` nor `prd_slug` plus `wave_key`; with `prd_slug` only; `lanes.status` `broken` | Each rejected with a path to the missing or wrong field |
| TC-221-19 | S-221-AC-6 | L1 | pos | CON | The contract document and the fixtures directory | Parse the document | Every JSON example equals a fixture file, and every fixture is referenced. The text names both push kinds, the seven event kinds, the codes 202, 200, 401, 403, 405, 413, 422, 429, 500, the `ignored_events` field, the check order, the §6.1.1 limits, the numeric bounds, the stale-`sent_at` rule and the `repository` rule (D-61, D-65, D-67) |
| TC-221-20 | S-221-AC-6 | L1 | neg | CON | The same | Run each example of the document through `validatePush` | An example presented as valid is accepted and one presented as invalid is rejected. An example that matches no fixture fails the test |
| TC-221-21 | S-221-AC-6 | Manual | pos | REVIEW | The contract document | A person who has not read the panel code reads it against the fixtures | They can state the request, both kinds, every event kind, every limit and every response without opening the code. The read-through is recorded in the PR |
| TC-221-22 | S-221-AC-7 | L1 | neg | CON | A snapshot with 50 independent violations | Validate | Exactly 20 errors |
| TC-221-23 | S-221-AC-7 | L1 | pos | CON | Snapshots with 1, 20 and 21 violations; a valid one | Validate each | 1, 20 and 20 errors; no error for the valid one |
| TC-221-24 | S-221-AC-2 | L1 | edge | CON | Built inputs | An empty snapshot (no PRDs, no issues); an issue with null `prd_slug` and `wave_key`; a cell with no `evidence`; a pull request whose `url` is not on GitHub; `repository` `Llipe/Riel` | All accepted (D-50: uppercase is not a validation error) |
| TC-221-25 | S-221-AC-3 | L1 | edge | CON | A generated 1,000-issue snapshot | Serialize and validate | The serialized size is under 1,048,576 bytes and it is accepted. The duration is reported, not asserted |

### 3.4 S-222 — `tower_apply_push` (#490)

All cases call the function with the service-role client or through `withDb`, on a repository created
for the case. Pushes are built from the S-221 fixtures.

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-222-01 | S-222-AC-1 | L2.5 | pos | APP | A snapshot P applied once | Apply P again | Returns `duplicate`. The tower-data digest, including the marker `seq` and `last_accepted_at`, is identical. One new `tower_pushes` row with outcome `duplicate`. `last_received_at` lies inside the clock window of the call and `last_push_outcome` is `duplicate` (D-33, D-35) |
| TC-222-02 | S-222-AC-1 | L2.5 | neg | APP | An event push E applied once on a known issue | Apply E again, three times | `duplicate` each time. One `tower_events` row. `event_count` and `rework_count` unchanged. Three `duplicate` rows in `tower_pushes` |
| TC-222-03 | S-222-AC-1 | L2.5 | edge | APP | Repositories A and B; push P applied to A | Apply a push with the same `push_id` to B; apply to A a push with the same `push_id` and different content | B returns `accepted`. A returns `duplicate` and keeps the first content |
| TC-222-42 | S-222-AC-1 | L2.5 | pos | APP | A `tower_pushes` row for push id X with outcome `rejected_payload` (as a 422 leaves it) | Apply a valid push with X; then apply it again | The first returns `accepted` and its content is applied (D-33). The second returns `duplicate`. `tower_pushes` holds one `rejected_payload`, one `accepted` and one `duplicate` row for X |
| TC-222-43 | S-222-AC-1 | L2.5 | edge | APP | Rows with outcome `rejected_size` (push id null) and `rejected_repository` (push id X) | Apply a valid push with X | `accepted` (D-33). The null-id row is untouched |
| TC-222-04 | S-222-AC-2 | L2.5 | pos | APP | Cell `build` stored as `in_progress` at t1 | Apply a snapshot with `build` `passed` at t2 > t1, with a different evidence and branch | The cell holds result, `observed_at`, reason, evidence and branch of the incoming value. Its `received_at` lies between two database clock reads taken around the call |
| TC-222-05 | S-222-AC-2 | L2.5 | neg | APP | Cell `build` stored as `passed` at t2 | Apply `build` `in_progress` at t1 < t2, by snapshot and by `step_result` event | The cell is unchanged in every field. Both pushes return `accepted` |
| TC-222-06 | S-222-AC-2 | L2.5 | edge | APP | Cell stored as `passed` at t1 | Apply `failed` at exactly t1, by snapshot and by event | The stored cell is kept (a tie keeps the stored value) |
| TC-222-07 | S-222-AC-2 | L2.5 | edge | APP | Cell stored as `passed` at t1; a wave stage stored at t1 | Apply `failed` at t1 + 1 ms; apply a `stage_result` newer by 1 ms; apply a snapshot that omits the stored cell's key | The 1 ms newer values replace. The omitted key is not erased |
| TC-222-08 | S-222-AC-3 | L2.5 | pos | APP | Empty repository | Apply snapshot from branch X with `quality_gates` `failed` at t1, then from branch Y with `passed` at t2 > t1 | The cell is `passed` at t2 with branch Y |
| TC-222-09 | S-222-AC-3 | L2.5 | neg | APP | Empty repository | Apply the same two snapshots in the opposite order | The cell is `passed` at t2 with branch Y, identical to TC-222-08. `rework_count` is 1 in both orders (D-34) |
| TC-222-10 | S-222-AC-3 | L2.5 | edge | APP | Snapshot from branch X with issues 1 and 2 | Apply a snapshot from branch Y that contains only issue 2 | Issue 1 keeps its row, every cell and `hidden_at` null (D-58) |
| TC-222-54 | S-222-AC-4 | L2.5 | neg | APP | Default snapshot D1 (`sent_at` s1) with PRD P, wave W, issues 1 and 2 applied | Apply default D2 (s2 > s1) with P, W and issue 1; default D3 (s3 > s2) with no PRD and no issue; a later non-default N with none of them | Each returns `accepted`. After each push P, W, issues 1 and 2 exist with `hidden_at` null and every cell and summary they had; no row count of `tower_prds`, `tower_waves` or `tower_issues` decreased (D-58, I-5) |
| TC-222-55 | S-222-AC-4 | L2.5 | edge | APP | Issue 3 and wave W2 with `hidden_at` set by SQL to h, as the Wave B action will set it (D-60) | Apply a default and a non-default snapshot that contain both with newer cells and a new title; then a default snapshot that omits both | Cells and scalars merge as for any other item. `hidden_at` stays h after every push: no snapshot hides or un-hides an item (D-58, D-60) |
| TC-222-56 | S-222-AC-4 | L2.5 | pos | APP | Issue 5 in wave W with `summary_final_at` set and its log pruned; its row recorded as a digest | Apply a default snapshot listing 5 with newer cells, title "Z", `drift_findings` 4, `blocked_on_owner` and `wave_key` W2, plus a new issue 6; repeat with a non-default snapshot | `accepted` both times. Issue 5's row equals the digest, `wave_id` included, and it has no `tower_observations` row: no cell, audit, `raised` or `cleared` observation is logged. Issue 6 is created and W2 upserted (D-59) |
| TC-222-57 | S-222-AC-4, S-222-AC-5 | L2.5 | edge | APP | Two repositories, each with frozen issue 5 as in TC-222-56 | Deliver to the first a snapshot listing 5, then a `step_result`, `block_raised`, `block_cleared`, `pull_request_linked`, `changes_requested` and `session_ended` for 5; deliver the same pushes to the second in reverse order | Both end with issue 5 equal to its digest, no event or observation row for 5, and equal tower-data digests apart from ids and received times. Each event push answers `accepted` with `ignored_events` 1 (D-37, D-59) |
| TC-222-16 | S-222-AC-5 | L2.5 | pos | APP | A repository that has never seen issue 912 | Apply a `step_result` event for 912; then a snapshot containing 912 without that step | After the event: one `tower_events` row with `placed` false, no issue row, `placed_events` 0, `ignored_events` 0. After the snapshot: `placed` true, the step cell holds the event's result, `event_count` 1, and the response reports `placed_events` 1 |
| TC-222-17 | S-222-AC-5 | L2.5 | neg | APP | The unplaced event of TC-222-16 | Apply a snapshot without 912; apply a snapshot containing 912 to a different repository | The event stays `placed` false both times |
| TC-222-18 | S-222-AC-5 | L2.5 | edge | APP | Two unplaced `step_result` events for the same step of 912, observed t1 and t2, delivered newest first | Apply a snapshot whose own cell for that step is observed t3 > t2; repeat with a snapshot cell observed t0 < t1 | With t3 the snapshot's cell is kept. With t0 the t2 event wins. Both events end `placed` true and `event_count` is 2 |
| TC-222-19 | S-222-AC-5 | L2.5 | edge | APP | An unplaced `stage_result` for an unknown wave; an unplaced `session_ended` for it | Apply a snapshot containing the PRD and the wave | Both events are placed. The stage cell holds the event's result. The wave's `tokens_total` is the event's input plus output (D-46) |
| TC-222-46 | S-222-AC-5 | L2.5 | neg | APP | Issue 5 with `summary_final_at` set | Apply an event push with a `step_result` for 5; apply one with a `session_ended` for 5 | Each returns `accepted` with `ignored_events` 1. No `tower_events` or `tower_observations` row is added. Every column of issue 5 is unchanged (D-37) |
| TC-222-20 | S-222-AC-6 | L2.5 | pos | APP | An issue with `quality_gates` `in_progress` | Apply `quality_gates` `failed` at t1; then a snapshot with `fidelity_audit` observed t2 and `drift_findings` 2 | `rework_count` is 2: one gate failure and one snapshot audit (PRD AC-13, D-34, D-46) |
| TC-222-21 | S-222-AC-6 | L2.5 | pos | APP | The issue of TC-222-20 | Apply a `changes_requested` event with pull request 915 and `review_id` r1; apply `coverage_gate` `failed` | `rework_count` is 4 |
| TC-222-22 | S-222-AC-6 | L2.5 | neg | APP | The issue of TC-222-21 | Re-send each of the four observations with a new `push_id` and unchanged content, by snapshot and by event | `rework_count` stays 4; no observation row is added (D-34) |
| TC-222-23 | S-222-AC-6 | L2.5 | edge | APP | Two fresh issues | `quality_gates`: `failed` t1, `in_progress` t2, `failed` t3, `failed` t4. Deliver them in time order to the first issue and in the order t3, t1, t4, t2 to the second | Both counts are 2 (t1 as first observation, t3 after `in_progress`; t4 follows a failure). The two issues have equal summaries (D-34) |
| TC-222-24 | S-222-AC-6 | L2.5 | neg | APP | A fresh issue | `build` `failed`; snapshot `fidelity_audit` with `drift_findings` 0; `quality_gates` `passed` twice at different times | `rework_count` is 0 |
| TC-222-60 | S-222-AC-6 | L2.5 | pos | APP | Two fresh issues | First issue: snapshot audits at t2 (`drift_findings` 1) and t3 (0). Second issue: audits at t2 (1) and t3 (2) | `rework_count` 1 and 2: each audit, identified by its `observed_at`, counts once when any of its observations has `drift_findings > 0` (D-62) |
| TC-222-47 | S-222-AC-6 | L2.5 | neg | APP | An issue whose last snapshot set `drift_findings` 3 | Apply a `step_result` event for `fidelity_audit` `failed` at a new time | `rework_count` is unchanged: the audit rework comes from snapshots only (D-46) |
| TC-222-53 | S-222-AC-6 | L2.5 | edge | APP | Two fresh issues | Two snapshots report the same `fidelity_audit` cell (same result and `observed_at`), one with `drift_findings` 0 and one with 2. Deliver 0-then-2 to the first issue and 2-then-0 to the second | Both issues hold two audit observations and `rework_count` 1: the audit counts once because one of its observations has `drift_findings > 0` (D-62) |
| TC-222-25 | S-222-AC-7 | L2.5 | pos | APP | A known issue | `block_raised` with `on_owner` true at t1; `block_cleared` at t1 + 600 s | `waiting_seconds` 600, `waiting_reported` true, `blocked_on_owner_since` null |
| TC-222-26 | S-222-AC-7 | L2.5 | neg | APP | A known issue in wave W with events but no block | Read the issue; then apply `block_raised` with `on_owner` false | `waiting_reported` is false before and after; no interval is opened. `blocked` is true and W's `blocked_count` is 1 (D-46) |
| TC-222-27 | S-222-AC-7 | L2.5 | edge | APP | Two known issues | Raise t1, raise t2, clear t3, clear t3 + 10 s, raise t4, clear t5. Deliver in time order to the first and in reverse order to the second | Both: `waiting_seconds` = (t3 − t1) + (t5 − t4); the second raise and the second clear are ignored (D-34) |
| TC-222-28 | S-222-AC-7 | L2.5 | edge | APP | Three known issues | (a) A default snapshot reporting `blocked_on_owner` with `since` s0, the issue row's `content_observed_at` c1 > s0; then `block_cleared` at t2 > c1. (b) `block_cleared` t0, then `block_raised` t1, no later clear. (c) The pair of (b) delivered raise first | (a) `waiting_seconds` t2 − c1: a snapshot's raise is logged at the issue's `content_observed_at`, not at `since` (§8.1 step 3, D-62). (b) and (c) are equal: the clear at t0 is ignored, `waiting_seconds` is 0, `waiting_since` is t1, `waiting_reported` true. No value is negative (D-34) |
| TC-222-48 | S-222-AC-7 | L2.5 | pos | APP | Issue 9 with an open block raised by `block_raised` at t1 | Apply a non-default snapshot whose issue-9 row has `content_observed_at` t5 and omits `blocked_on_owner`; then a default snapshot whose issue-9 row has `content_observed_at` t6 and omits it | After the non-default one the block is still open (D-43). After the default one it is closed at t6: `waiting_seconds` t6 − t1, `waiting_since` null (D-62) |
| TC-222-49 | S-222-AC-7 | L2.5 | edge | APP | A fresh issue 9 | Deliver the three pushes of TC-222-48 in the order: default snapshot (t6, no block), `block_raised` at t1, non-default snapshot (t5) | Equal to TC-222-48: `waiting_seconds` t6 − t1, `waiting_since` null, `waiting_reported` true. The default snapshot logged its `cleared` observation at t6 on arrival, so the later raise is closed by it (D-62) |
| TC-222-50 | S-222-AC-7 | L2.5 | edge | APP | The issue of TC-222-26 (`blocked` true, W's `blocked_count` 1) | Apply a default snapshot that lists it with no block; then `block_cleared` | After the snapshot `blocked` is still true and `blocked_count` 1: only `block_cleared` clears it (§8.3). After the event `blocked` is false and `blocked_count` 0 (D-63). `waiting_reported` stays false throughout: a `cleared` observation is not a reported block |
| TC-222-58 | S-222-AC-7 | L2.5 | pos | APP | Issues 1, 2 and 3 known | Apply a default snapshot listing 1 with `blocked_on_owner` (row content time c1) and 2 without (c2), not listing 3; then a non-default snapshot listing 1 without a block (c3) and 2 with one (c4) | After the default snapshot: one `block` observation `raised` at c1 for issue 1, one `cleared` at c2 for issue 2, none for issue 3 (D-62). After the non-default one: one `raised` at c4 for issue 2 and nothing new for issue 1: a non-default snapshot never logs a clear (D-43, D-62) |
| TC-222-59 | S-222-AC-7 | L2.5 | edge | APP | Four fresh issues | The same four pushes for each: a non-default snapshot raising at c1; a default snapshot without a block at c2 > c1; `block_raised` (on owner) at t3 > c2; `block_cleared` at t4 > t3. Deliver them in time order, in reverse, with c2 first and with t4 first | All four: `waiting_seconds` (c2 − c1) + (t4 − t3), `waiting_since` null, `waiting_reported` true (D-62) |
| TC-222-29 | S-222-AC-8 | L2.5 | pos | APP | A fresh issue | Apply cells observed t3 and t5, then an event observed t1 | `first_observed_at` is t1 |
| TC-222-30 | S-222-AC-8 | L2.5 | pos | APP | A fresh issue | Apply `shipped` `in_progress` at t1, then `shipped` `passed` at t2 | `shipped_at` is null after the first and t2 after the second |
| TC-222-51 | S-222-AC-8 | L2.5 | pos | APP | A wave | Apply stage `ship` `passed` at t1; `ship` `in_progress` at t0 < t1; `ship` `in_progress` at t2 > t1 | Wave `shipped_at` is t1 after the first and second, and null after the third (D-49) |
| TC-222-52 | S-222-AC-8 | L2.5 | pos | APP | An issue stored with title "A", subtasks 3 of 7, `drift_findings` 2, `content_observed_at` c | (a) A push whose issue row has cells t1 < t3 and `sent_at` t2 (all > c), title "B", no `subtasks`, no `drift_findings`. (b) A push with title "C" whose cells and `sent_at` are all older than the new `content_observed_at` | After (a): `content_observed_at` t3, title "B", subtasks 3 of 7 and `drift_findings` 2 kept (D-42). With cells t1 only and `sent_at` t4, it is t4. After (b): title stays "B" |
| TC-222-31 | S-222-AC-8 | L2.5 | neg | APP | A known issue 5 and an unknown issue 6 | Apply three events for 5 from workflow agents `developer`, `verifier`, `developer`, and two events for 6 | Issue 5 has `event_count` 3 and `workflow_agents` equal to the set `developer`, `verifier`. The unplaced events are counted nowhere |
| TC-222-32 | S-222-AC-8 | L2.5 | edge | APP | A known issue in wave W with no `session_ended` | Read; apply two `session_ended` events for the issue with models m1 and m2; apply a wave-level `session_ended` for W with model m3 | `tokens_total` and `models` are null first, not 0 and not empty. Then the issue's `tokens_total` is the sum of input plus output of both, `models` is {m1, m2} (D-46). The wave-level event changes no issue; W's `tokens_total` is its input plus output and W's `models` is {m3} (D-46) |
| TC-222-33 | S-222-AC-9 | L2.5 | pos | APP | A repository with marker `seq` n and PRDs P and Q | Apply one snapshot touching P only, then one event for an issue of P | `seq` is n + 2. `last_push_outcome` is `accepted`. `last_accepted_at` and `last_received_at` lie between database clock reads around each call, even when `sent_at` is a year old. P's `last_activity_at` equals the second push's received time; Q's is unchanged (D-35, D-57) |
| TC-222-34 | S-222-AC-9 | L2.5 | neg | APP | Repositories A and B | Apply a push to A; apply a duplicate to A | B's marker and `last_*` columns never change. The duplicate leaves A's `seq`, `last_accepted_at` and P's `last_activity_at` unchanged and sets A's `last_received_at` and `last_push_outcome` `duplicate` (D-35) |
| TC-222-35 | S-222-AC-10 | L2.5 | sec | DEF | Fresh schema; anon and authenticated keys | `has_function_privilege` for the three roles; call the RPC through PostgREST as anon and as authenticated; run the unchanged `definer-grants` suite | Execute is true for `service_role` only. Both PostgREST calls are refused and write nothing. The suite lists the function and passes |
| TC-222-36 | S-222-AC-10 | L2.5 | sec | APP | Repositories A and B, both registered | Call the function with A's id and a payload whose `repository` is B's name | Every row written belongs to A. B has no new row and its marker is unchanged |
| TC-222-37 | S-222-AC-10 | L2.5 | pos | APP | Repository A | Call with A's id and a payload naming A; call with a random unknown id | The first is `accepted`. The second returns `unknown_repository` and writes no row in any tower table, `tower_pushes` included (D-66) |
| TC-222-38 | S-222-AC-11 | L2.5 | pos | APP | Repository A; two snapshots with different `push_id` and pairwise distinct observed and sent times, on two connections | Start both calls together | Both return `accepted`. `seq` rose by 2. Cells and summaries equal those of applying the two one after the other on a fresh repository, in either order (D-34, D-68) |
| TC-222-39 | S-222-AC-11 | L2.5 | edge | APP | Repository A; one push on two connections | Start both calls together, 20 repetitions | Each repetition: one `accepted`, one `duplicate`, `seq` + 1, two `tower_pushes` rows, one `accepted` and one `duplicate` (D-33) |
| TC-222-40 | S-222-AC-11 | L2.5 | edge | APP | Repositories A and B; a third connection holds `select … for update` on A's row | Apply a push to B, then to A, then release the lock | B completes while the lock is held. A's call waits and completes after the release |
| TC-222-41 | S-222-AC-11 | L2.5 | neg | APP | Repository A | Call the function directly with a payload that fails inside the merge (a cell with `result` `done`) | The call errors. No row of any tower table changed, including `tower_pushes`. The same `push_id` with a valid payload is then `accepted` (§13) |

### 3.5 S-223 — `POST /api/tower/ingest` (#491)

L2.5 cases import the route handler and call it with a `Request`, as `webhook-route.test.ts` does.
L1 cases call `ingest.ts` with injected verify, read-body, parse, validate, record and apply functions.

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-223-01 | S-223-AC-1 | L2.5 | pos | ING-I | A registered repository and its token | POST the valid snapshot fixture, then a valid event fixture | 202 each, body with exactly `status` `accepted`, numeric `placed_events` and numeric `ignored_events` (D-37). `last_accepted_at` is set and `last_push_outcome` is `accepted` |
| TC-223-02 | S-223-AC-1 | L2.5 | neg | ING-I | TC-223-01 done | POST the same snapshot again | 200, body exactly `{ "status": "duplicate" }`. The tower-data digest is unchanged; one `duplicate` row is added |
| TC-223-03 | S-223-AC-1 | L1 | edge | ING-U | Injected apply that throws once, then succeeds | Send the same push twice | 500 then 202. The first attempt left no accepted record, so the retry is applied |
| TC-223-04 | S-223-AC-2 | L2.5 | sec | ING-I | One repository with an active token, one with a revoked token; a valid body | POST with: no `Authorization`; `Bearer x`; `bearer <valid token>`; a well-formed token with an unknown id; the revoked token; the active id with a wrong secret | Six 401 responses with byte-identical bodies `{ "status": "unauthorized" }` and the same header names. No row changed in any tower table, `tower_pushes`, `last_received_at` and the marker included (D-38: 401 is not recorded) |
| TC-223-05 | S-223-AC-2 | L2.5 | pos | ING-I | The active token of TC-223-04 | POST the same body with the valid token | 202 (control: the body was acceptable, so the 401s came from the token) |
| TC-223-06 | S-223-AC-3 | L2.5 | sec | ING-I | Repositories A and B registered; A's token | POST a valid snapshot whose `repository` is B | 403, body `{ "status": "forbidden" }`. B has no new row of any kind. A has no PRD, wave, issue, event or observation row, one `rejected_repository` row, `last_push_outcome` `rejected`, and `last_accepted_at` unchanged (D-38) |
| TC-223-07 | S-223-AC-3 | L2.5 | edge | ING-I | A's token | POST with `repository` set to an unregistered name | 403. No repository row is created for that name |
| TC-223-23 | S-223-AC-3 | L2.5 | pos | ING-I | Repositories A and B registered; A's token | POST the snapshot of TC-223-06 with `repository` set to A's own name | 202. Rows exist under A only (control: the 403 came from the name, not from the body) |
| TC-223-24 | S-223-AC-3 | L2.5 | pos | ING-I | A is `llipe/riel`; A's token | POST snapshots naming `Llipe/Riel` and `LLIPE/RIEL` with new push ids | 202 both (compared lowercased, D-50) |
| TC-223-08 | S-223-AC-4 | L2.5 | neg | ING-I | A valid token | POST a body of 1,048,577 bytes; POST a valid snapshot padded with whitespace to exactly 1,048,576 bytes | 413 with `{ "status": "too_large", "limit_bytes": 1048576 }` for the first. 202 for the second |
| TC-223-09 | S-223-AC-4 | L1 | sec | ING-U | A stream of 64 KiB chunks totalling 5 MiB that counts the chunks pulled; no `Content-Length` | Run the pipeline with a valid token; repeat with a `Content-Length` of 100 on the same stream | 413 both times. At most 17 chunks are pulled (16 make the cap, one past it) and the stream is cancelled (D-52) |
| TC-223-10 | S-223-AC-4 | L2.5 | neg | ING-I | A valid token | POST: the text `{`; an empty body; `[]`; `null`; a fixture with an unknown `event.kind`; a fixture with `contract_version` 2 | 422 each. Every body has `status` `invalid`, `supported_versions` `[1]` and an `errors` array of 1 to 20 entries with `path` and `message` |
| TC-223-11 | S-223-AC-4 | L2.5 | pos | ING-I | A valid token | POST a 900 KiB valid snapshot | 202 |
| TC-223-12 | S-223-AC-5 | L1 | sec | ING-U | A request whose body stream records any read; verify returns the negative value | Run the pipeline for each 401 variant | 401. The body stream was never read and `bodyUsed` is false |
| TC-223-13 | S-223-AC-5 | L1 | pos | ING-U | Injected functions that record their call order | Run a valid push | The order is verify, read body, parse, repository match, validate, apply. Each is called once (D-38) |
| TC-223-14 | S-223-AC-5 | L1 | neg | ING-U | Verify returns the negative value | Send an oversized body; send invalid JSON | 401 both times, never 413 or 422. Read-body, validate, record and apply were not called |
| TC-223-27 | S-223-AC-5 | L1 | neg | ING-U | Injected functions recording calls | (a) Oversized body that is also not JSON. (b) Invalid JSON. (c) Valid JSON naming another repository with `contract_version` 2. (d) Valid JSON naming the right repository with `contract_version` 2 | (a) 413; parse not called. (b) 422; repository match not called. (c) 403; validate not called. (d) 422; apply not called. Each refusal calls record once (D-38) |
| TC-223-28 | S-223-AC-3, S-223-AC-5 | L1 | neg | ING-U | Injected functions recording calls | (a) A body with no `repository` and `contract_version` 2. (b) `repository` 42. (c) `repository` null and a body over 1 MiB | (a) and (b) 422, each recorded once as `rejected_payload`; never 403; apply not called (D-65). (c) 413: size is checked first (D-38) |
| TC-223-29 | S-223-AC-5, S-223-AC-2 | L1 | sec | ING-U | Injected apply that returns `unknown_repository`; spies on `console` and both process streams | Send a valid push | 401 with the body `{ "status": "unauthorized" }`, byte-identical to TC-223-04's. Record is not called. No captured output holds the token, the header or the body (D-66) |
| TC-223-25 | S-223-AC-5, S-223-AC-6 | L2.5 | sec | ING-I | Repositories A and B; A's active token; a revoked token of A | POST: (a) revoked token, 2 MiB non-JSON body naming B; (b) A's token, 2 MiB body naming B with `contract_version` 2; (c) A's token, truncated JSON under 1 MiB; (d) A's token, valid JSON naming B with `contract_version` 2, an unknown `kind` and a readable `push_id` Z; (e) A's token, JSON naming A with 30 violations | (a) 401, no row. (b) 413, `rejected_size`, `push_id` and `kind` null. (c) 422, `rejected_payload`, `push_id` null. (d) 403, `rejected_repository`, `push_id` Z. (e) 422 with 20 errors. No PRD, wave, issue, event or observation row in any case (D-38, D-33) |
| EC-27 | S-223-AC-5, S-223-AC-2 | L2.5 | edge | ING-I | A valid token | Start a POST; remove the repository after the token check and before the apply (injected pause) | 401 with the fixed body. No `tower_pushes` row, no repository row recreated and no tower row for it (D-51, D-66) |
| EC-28 | S-223-AC-5 | L2.5 | edge | ING-I | A valid token | POST a valid body with `Content-Type: text/plain` and with no content type; send GET, PUT, PATCH and DELETE to the route, with and without the token | Both POSTs are 202 (D-51). Every other method is 405; no row is written and no body is read |
| TC-223-15 | S-223-AC-6 | L2.5 | pos | ING-I | A valid token; one accepted push | Send one 403 (push id P1), one 422 with a readable `push_id` P2, one 413, one 422 that is not JSON | Four `tower_pushes` rows: `rejected_repository` with P1 and its `kind`; `rejected_payload` with P2; `rejected_size` with `push_id` and `kind` null; `rejected_payload` with `push_id` and `kind` null (D-33). After each, `last_push_outcome` is `rejected` and `last_received_at` lies in the call's clock window; `last_accepted_at` keeps the accepted push's time (D-35) |
| TC-223-16 | S-223-AC-6 | L2.5 | neg | ING-I | TC-223-15 done | Send a 401; then a valid push | The 401 adds no row and leaves `last_received_at` and `last_push_outcome` as they were. The valid push sets `last_push_outcome` `accepted` and `last_accepted_at`. None of the rejections created tower data |
| TC-223-26 | S-223-AC-6, S-223-AC-1 | L2.5 | pos | ING-I | A valid token | POST push id X with an invalid cell (422); POST X again, corrected. POST push id Y padded over 1 MiB (413); POST Y again under the cap | The corrected X and Y each return 202, not 200, and their content is applied (D-33). Sending X once more returns 200 |
| TC-223-30 | S-223-AC-4, S-223-AC-6 | L2.5 | neg | ING-I | A registered repository with one accepted push received at a | POST valid snapshots with `sent_at` now − 30 d − 1 min (push id S1) and now − 29 d (S2); set `push_retention_days` to 1 and POST one with `sent_at` now − 2 d (S3) | S1: 422 with an error at path `sent_at`, one `rejected_payload` row with push id S1, no tower data, `last_accepted_at` still a, `last_push_outcome` `rejected` (D-61, D-35). S2: 202. S3: 422 (S-224-AC-6) |
| TC-223-17 | S-223-AC-7 | L1 | pos | POL | None | `classifyRoute("/api/tower/ingest")` in the existing `auth-route-policy.test.ts` (D-56) | `internal` |
| TC-223-18 | S-223-AC-7 | L1 | sec | POL | None | Classify `/api/tower`, `/api/tower/ingest/x`, `/api/tower/ingestx`, `/api/tower/repositories`, `/api/tower/repositories/o/n`, `/api/tower/stream`, `/API/tower/ingest`, `/tower` | `api` for every `/api/tower` path listed. `ui` for the last two |
| TC-223-19 | S-223-AC-7 | L2 | pos | GATE-C | The proxy with no session cookie | POST `/api/tower/ingest`; GET `/api/tower/repositories` | The proxy lets the POST through to the handler. The GET gets 401 with `{ "error": "UNAUTHORIZED" }` |
| TC-223-20 | S-223-AC-8 | L1 | neg | ING-U | Apply throws `new TypeError("boom MARKER")`; spies on `console` | Send a valid push | 500 with body exactly `{ "status": "error" }`. The log contains `TypeError` and does not contain `boom`, `MARKER` or a stack |
| TC-223-21 | S-223-AC-8 | L1 | sec | ING-U | Spies on `console` and both process streams; a token and body strings carrying unique markers | Drive every response path: 202, 200, 401 (six variants), 403, 405, 413, 422, 500 | No captured output and no response body contains a marker, the token, the secret or the header |
| TC-223-22 | S-223-AC-8 | L1 | pos | ING-U | The same spies | Send a 403 and a 422 | The log line holds the outcome, the repository id and the `push_id`, and nothing else from the request (§12) |

### 3.6 S-224 — Retention (#492)

Rows are dated by writing `shipped_at`, `observed_at` and `received_at` relative to the database's
`now()` in set-up. No case waits for time to pass. Exact-boundary cases run set-up and
`tower.prune()` in one transaction (§1).

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-224-01 | S-224-AC-1 | L2.5 | pos | PRU | Issue 1 shipped 91 days ago with 5 placed events, 8 observations and a full summary | Record its row; run `tower.prune()` | Its events and observations are gone. `summary_final_at` is set to the run's `now()`. Every other column, summary and `steps` included, is equal to the record (PRD AC-19). The `buildRepositoryTree` comparison moves to S-225, which adds that function (v1.3) |
| TC-224-02 | S-224-AC-1 | L2.5 | neg | PRU | TC-224-01 plus a second repository with a recently shipped issue and an open issue | Run `tower.prune()` | Only issue 1's events and observations are deleted. No PRD, wave or issue row is deleted anywhere |
| TC-224-03 | S-224-AC-2 | L2.5 | pos | PRU | An open issue with placed events and observations 400 days old; an issue shipped 89 days ago with events 400 days old | Run `tower.prune()` | All events and observations are kept. `summary_final_at` stays null on both |
| TC-224-04 | S-224-AC-2, S-224-AC-4 | L2.5 | edge | PRU | In one transaction: issues shipped exactly 90 days before `now()`, 90 days minus 1 ms, and 90 days plus 1 ms | Run `tower.prune()` in the same transaction | The first two keep their events and `summary_final_at` stays null. Only the third loses them (strict comparison, D-45) |
| TC-224-05 | S-224-AC-3 | L2.5 | pos | PRU | Wave W1 shipped 91 days ago and wave W2 open, each with wave-level `session_ended` events (no `issue_number`) | Run `tower.prune()` | W1's wave-level events are deleted. W2's are kept. W1's `tokens_total` is unchanged |
| TC-224-06 | S-224-AC-4 | L2.5 | pos | PRU | In one transaction: unplaced events received 400 days, 30 days plus 1 ms, exactly 30 days and 29 days before `now()` | Run `tower.prune()` in the same transaction | The 400-day and the 30-days-plus-1-ms events are deleted. The exactly-30-day and the 29-day events are kept (D-37, D-45) |
| TC-224-07 | S-224-AC-4 | L2.5 | pos | PRU | `tower_pushes` rows received 32 days, 31 days plus 1 ms, exactly 31 days, 30 days 12 hours and 29 days ago, one of each outcome | Run `tower.prune()` in the same transaction | The 32-day and 31-days-plus-1-ms rows are deleted; the others are kept, whatever the outcome (D-74: retention + 1 day; D-45) |
| TC-224-08 | S-224-AC-4 | L2.5 | neg | PRU | TC-224-07 set-up with issues and summaries present | Run `tower.prune()` | No issue, wave, PRD or repository row changes because a push row was deleted |
| TC-224-09 | S-224-AC-5 | L2.5 | pos | PRU | Fresh `supabase db reset` | Select from `cron.job` where `jobname = 'tower-prune'` | Exactly one row, schedule `37 3 * * *`, command calling `tower.prune()` |
| TC-224-10 | S-224-AC-5 | L2.5 | neg | PRU | The set-up of TC-224-01 and TC-224-06 | Run `tower.prune()` twice and take the digest after each | The two digests are equal, including `summary_final_at` |
| TC-224-11 | S-224-AC-5 | L2.5 | sec | DEF | Fresh schema | Check execute privilege on `tower.prune()` for anon, authenticated and `service_role` | anon and authenticated cannot execute it (§12) |
| TC-224-12 | S-224-AC-6 | L2.5 | pos | PRU | An issue shipped 11 days ago; a push row 3 days old; an unplaced event received 6 days ago | Also a push row exactly 2 days old and an unplaced event exactly 5 days old. Set `event_retention_days` 10, `push_retention_days` 1, `unplaced_event_days` 5; run `tower.prune()` | The issue's events, the 3-day push row and the 6-day unplaced event are deleted; the two exactly-at-boundary rows are kept (D-74, D-45). No migration ran |
| TC-224-13 | S-224-AC-6 | L2.5 | neg | PRU | An issue shipped 50 days ago with events | Delete the `event_retention_days` key and run; set it to `abc` and run; set it to the empty string and run | The default 90 applies each time: the events are kept and `summary_final_at` stays null (D-67). No summary column changes |
| TC-224-14 | S-224-AC-6, S-224-AC-4 | L2.5 | edge | PRU | `tower_pushes` rows received 32 days and 2 days ago; unplaced events received 31 days and 2 days ago | Set `push_retention_days` and `unplaced_event_days` to `abc`; run `tower.prune()` | The defaults of 30 apply: the 32-day push row (past 30 + 1 days, D-74) and the 31-day event are deleted, the 2-day rows kept (D-67) |
| TC-224-15 | S-224-AC-1 | L2.5 | edge | PRU | An issue shipped 91 days ago with a held (`placed = false`) event received 1 day ago | Run `tower.prune()` | The held event is deleted with the issue's other events: it could never take effect once the summary is final (D-37, D-59) |
| TC-224-16 | S-224-AC-1, S-224-AC-5 | L2.5 | sec | PRU | Committed: an issue shipped 91 days ago with events. A second session holds its repository row `FOR UPDATE`, as `tower_apply_push` does | Run `tower.prune()` with `lock_timeout` 300 ms; release the lock and run again | The first run fails with `55P03` and changes nothing; the second prunes. A push in flight therefore finishes before the issue is frozen (D-59, D-68) |
| EC-21 | S-224-AC-4 | L2.5 | edge | PRU | In one transaction: push rows received exactly 31 days, 31 days minus 1 ms and 31 days plus 1 ms before `now()` | Run `tower.prune()` in the same transaction | The first two are kept and the third is deleted (D-45, D-74) |
| EC-32 | S-224-AC-4, S-224-AC-2 | L2.5 | edge | PRU | An open issue with placed events received 400 days ago | Run `tower.prune()` | Kept: the unplaced-event age limit applies to `placed = false` only (D-37) |

### 3.7 S-225 — Read contract version 1 (#493)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-225-01 | S-225-AC-1 | L1 | pos | RD-U | The row fixture and the `read-*.json` fixtures; a fixed `now` | Call both functions | The outputs deep-equal the fixtures. Every field of the §6.2 v1.2 types is present on every object, including `last_accepted_at`, `last_received_at`, `rejected_since`, `held_events` and `Prd.no_wave_issues` |
| TC-225-02 | S-225-AC-1 | L1 | neg | RD-U | Deep-frozen input rows; fake timers | Call each function twice with the same arguments while the system clock is moved between calls | Both results are deep-equal. No input was mutated. Nothing was thrown by the frozen input |
| TC-225-03 | S-225-AC-1 | L1 | edge | RD-U | No rows; one repository row that never pushed | Call both functions | An empty list for no rows. For the second: `last_accepted_at`, `last_received_at`, `last_push_outcome` and `rejected_since` null, `held_events` 0, `stale` false, counts 0, `prds` and `no_prd_issues` empty |
| TC-225-04 | S-225-AC-2 | L1 | pos | RD-U | An in-wave issue with eight cells at known times, seven `passed` and one `skipped` | Build the tree | `step_gaps_seconds` has seven entries, each the difference in seconds between neighbours, with the `skipped` cell used like a `passed` one |
| TC-225-05 | S-225-AC-2 | L1 | neg | RD-U | Issues where one neighbour is missing, `failed`, `in_progress` or `pending`; one where the later cell is older; one where both have the same time | Build the tree | `null` for the missing, non-terminal and negative pairs. `0` for the equal-time pair, not `null` |
| TC-225-29 | S-225-AC-2, S-225-AC-3 | L1 | edge | RD-U | An issue with no wave whose `fidelity_audit` (observed f) and `shipped` (observed s > f) are `passed` and `merged` is absent; a second like it with s < f | Build the tree | `step_gaps_seconds` has seven entries. The sixth is `null`; the seventh is s − f in seconds for the first issue and `null` for the second (D-69) |
| TC-225-06 | S-225-AC-3 | L1 | pos | RD-U | An issue with no wave and no PRD; an issue in a wave | Build the tree | The first has `in_wave` false and appears only under `no_prd_issues`. The second has `in_wave` true and appears only under its wave |
| TC-225-07 | S-225-AC-3 | L1 | edge | RD-U | An issue with a PRD and no wave | Build the tree | `in_wave` is false. It appears once, under its PRD's `no_wave_issues`, and nowhere else (D-39) |
| TC-225-08 | S-225-AC-4 | L1 | pos | RD-U | An issue with two cells, `waiting_reported` false, and null `subtasks_*`, `coverage_gate`, `drift_findings` | Build the tree and serialize it | The six missing step keys are present with value `null`. `waiting_seconds`, `waiting_since`, `subtasks`, `coverage_gate` and `drift_findings` are `null` in the JSON text (PRD AC-14) |
| TC-225-09 | S-225-AC-4 | L1 | neg | RD-U | An issue with `drift_findings` 0, `waiting_reported` true with `waiting_seconds` 0, subtasks 0 of 0 | Build the tree | `drift_findings` is 0, `waiting_seconds` is 0 and `subtasks` is `{ done: 0, total: 0 }`. A reported zero is not turned into `null` |
| TC-225-10 | S-225-AC-5 | L1 | pos | RD-U | Config default 24; `now` fixed | Open work with last accepted push 25 hours ago and no override; the same with override 48; the same with override 12 and last accepted push 13 hours ago | `stale` true with `threshold_source` `default` and `stale_threshold_hours` 24; false with `repository` and 48; true with `repository` and 12 (PRD AC-16) |
| TC-225-11 | S-225-AC-5 | L1 | neg | RD-U | The same config | All issues shipped and last accepted push 30 days ago; open work and last accepted push exactly 24 hours ago; open work and never accepted; the only open issue is hidden | `stale` false in all four (PRD AC-17; strict `>`; a hidden issue is not open work, §8.3). One second past 24 hours is `stale` true |
| TC-225-26 | S-225-AC-5 | L1 | pos | RD-U | Open work; last accepted push 30 hours ago; config 24 | (a) Rejections received 20 h and 1 min ago. (b) Only a duplicate 1 min ago. (c) As (a), then an accepted push 1 min ago | (a) `stale` true, `rejected_since` is the 20-hour rejection, `last_received_at` the 1-minute one. (b) `stale` true, `rejected_since` null. (c) `stale` false, `rejected_since` null (D-35) |
| TC-225-12 | S-225-AC-6 | L1 | pos | RD-U | Window 14 days; issues open, shipped 13 days ago and shipped 15 days ago, in one wave | Build with `scope` `recent` | The open and the 13-day issues are returned. The 15-day issue is not. The wave and the PRD are kept |
| TC-225-13 | S-225-AC-6 | L1 | pos | RD-U | The same rows plus a hidden issue | Build with `scope` `all` | All three issues are returned with their times and counts. The hidden one is absent (PRD AC-18, D-44, D-60) |
| TC-225-14 | S-225-AC-6 | L1 | edge | RD-U | A wave and a PRD whose every issue shipped 20 days ago; a PRD with no wave; a wave with no issue and no `shipped_at`; a hidden wave with no issue | Build with `recent` and with `all` | Under `recent` the fully old wave and PRD are absent and the two empty open containers are kept. Under `all` everything but the hidden wave is present |
| TC-225-15 | S-225-AC-7 | L1 | pos | RD-U | A PRD with two waves, one shipped, and one no-wave issue; issues with known rework, pull requests and blocks of both kinds | Build the tree | `waves_shipped`, `waves_total`, `issues_shipped`, `issues_total` (the no-wave issue included), `blocked_count`, `rework_total`, `pull_request_total` equal a hand count over the children. `oldest_open_issue_since` is the minimum `first_observed_at` of open issues |
| TC-225-16 | S-225-AC-7 | L1 | pos | RD-U | A wave with a `ship` cell `passed` and no `audit` key | Build the tree | `stages.ship` is the `passed` cell with its evidence. `stages.audit` is `null`. No other stage is filled in from the `ship` cell (PRD AC-10, D-57) |
| TC-225-17 | S-225-AC-7 | L1 | neg | RD-U | The PRD of TC-225-15 with one hidden issue and one hidden wave with no issue; a wave with no issue | Build the tree | Hidden children are in no count and no sum (D-60). The empty wave has totals 0 and `oldest_open_issue_since` null |
| TC-225-28 | S-225-AC-7, S-225-AC-6 | L1 | pos | RD-U | A PRD with a wave of 2 open and 8 issues shipped 30 days ago, and 3 no-wave issues shipped 30 days ago | Build with `recent` | The wave lists 2 issues with `issues_total` 10 and `issues_shipped` 8. The PRD's `no_wave_issues` is empty and its `issues_total` is 13 (D-44, D-39) |
| TC-225-31 | S-225-AC-6 | L1 | pos | RD-U | Beside visible siblings: a PRD P2 with no child, a wave W2 with no issue in a visible PRD, and issue 7 in a visible wave, each with `hidden_at` set | Build with `recent` and with `all`, each with and without `show_hidden` | Without it none of P2, W2 and issue 7 appears under either scope. With it each appears where it would if it were not hidden (D-60). A hidden container hides its visible children too (D-73, v1.4) |
| TC-225-18 | S-225-AC-8 | L2.5 | pos | RD-I | A repository filled by real pushes through the ingest handler | Call both GET handlers | 200. Each body equals the module's output for the same rows and the same `now` |
| TC-225-19 | S-225-AC-8 | L2.5 | neg | RD-I | One registered repository that never pushed | GET the tree for an unregistered name; GET it for the registered one | 404 with a JSON `error` for the first. 200 with empty `prds` and `no_prd_issues` for the second |
| TC-225-27 | S-225-AC-8 | L2.5 | pos | RD-I | `llipe/riel` registered with data | GET `/api/tower/repositories/Llipe/Riel` and `/api/tower/repositories/LLIPE/riel` | 200, each body equal to the lowercase request's (D-50) |
| TC-225-20 | S-225-AC-8 | L2 | sec | GATE-C | The proxy | GET both read paths with no cookie; with only `Authorization: Bearer <valid tower token>` | 401 with `{ "error": "UNAUTHORIZED" }` in both cases, and the handler is not reached (PRD AC-23, FR-4) |
| TC-225-30 | S-225-AC-8, S-225-AC-1 | L2.5 | pos | RD-I | A repository with 3 unplaced events | GET the list; apply a snapshot that places 2 of them; GET again | `held_events` 3, then 1 (D-37) |
| TC-225-32 | S-225-AC-6, S-225-AC-8 | L2.5 | neg | RD-I | A repository whose issue 7 has `hidden_at` set by SQL | GET the tree with no `show_hidden`, with `show_hidden=true` and with `show_hidden=false` | Issue 7 is absent, present and absent (D-60). 200 each time |
| TC-225-21 | S-225-AC-9 | L2.5 | pos | RD-I | 2,500 open issues inserted by SQL under one repository | GET the tree with `scope=all` | 2,500 issues, 2,500 distinct numbers, none missing |
| TC-225-22 | S-225-AC-9 | L2.5 | edge | RD-I | Repositories with 0, 999, 1,000, 1,001 and 2,000 issues | GET each tree | Each returns exactly its count with no duplicate |
| TC-225-23 | S-225-AC-9 | L1 | neg | RD-U | An injected page fetcher that returns pages of 1,000, 1,000 and 0 rows and counts calls | Run the paged read | It stops after the empty page, asks for consecutive ranges with a stable order, and returns 2,000 rows |
| TC-225-24 | S-225-AC-10 | L2.5 | pos | RD-I | The shared fixture's rows loaded into the database; `now` injected | Compare the module output, the endpoint body and the fixture file | The three are deep-equal after `generated_at` is set to the injected `now` |
| TC-225-25 | S-225-AC-10 | L1 | neg | RD-U | The read-contract document and the fixture | Parse the document | Every field name of the §6.2 types occurs in it. Its example equals the fixture. The fixture holds at least one `null` of each nullable kind and a non-empty `no_wave_issues`, so the comparison of TC-225-24 cannot pass on a shape that drops nulls |

### 3.8 S-226 — Minimal `/tower` (#494)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-226-01 | S-226-AC-1 | L2 | pos | SB-C | The sidebar rendered | Find the entry named "Control Tower" | It is a link to `/tower`. It is marked current when the path is `/tower` |
| TC-226-02 | S-226-AC-1 | L2 | edge | SB-C | The sidebar rendered collapsed | Find the entry by its accessible name | It is still reachable by name and by keyboard |
| TC-226-03 | S-226-AC-2 | L2 | pos | UI-C | `RepositoryList` with two summaries from the read fixture | Render | Each row shows the name, the last-reported time taken from `last_accepted_at`, the last push outcome, the accepted and rejected counts and the held-event count |
| TC-226-04 | S-226-AC-2 | L2 | neg | UI-C | A summary with `last_accepted_at` null; a summary whose name contains markup | Render | No time and no outcome is shown for the first, not an epoch date. The name is shown as text |
| TC-226-14 | S-226-AC-2 | L2 | pos | UI-C | One summary with `rejected_since` set and `held_events` 4; one with `rejected_since` null and `held_events` 0 | Render | The first shows "pushes rejected since" with the time and the count 4. The second shows no rejected-since text (D-35, D-37) |
| SC-01 | S-226-AC-3 | E2E | pos | E2E | Logged in; no tower repository | Open `/tower`, register `e2e/riel` | A dialog shows a token matching the `twr_` format once, with the `dev-tasks tower login` line containing it. The list shows the repository |
| SC-02 | S-226-AC-3 | E2E | sec | E2E | SC-01 with the token captured | Close the dialog; reload; go back and forward; inspect the document, the responses of the reload, the URL and web storage | The token and its secret appear in none of them (PRD AC-1) |
| SC-03 | S-226-AC-3 | E2E | pos | E2E | The token captured in SC-01 | POST a valid snapshot to `/api/tower/ingest` with it; reload `/tower` | 202. The row shows a last-reported time and 1 accepted push |
| TC-226-05 | S-226-AC-4 | L1 | neg | UI-U | The client-side name check | Check `llipe/riel`, `Llipe/Riel`, `llipe`, `a/b/c`, `a b/c`, the empty string | The first two are valid and `Llipe/Riel` normalizes to `llipe/riel` (D-50). The rest are invalid. The verdict equals the server's for every input |
| SC-04 | S-226-AC-4 | E2E | neg | E2E | `e2e/riel` registered | Register `e2e/riel` again; register `E2E/Riel`; register `not a name`; submit a new valid name twice quickly | "Already registered" for the first two, "invalid name" for the third; the list is unchanged. The double submit creates one repository (D-51) |
| TC-226-06 | S-226-AC-4 | L2 | pos | UI-C | `RegisterRepositoryDialog` with an action that returns each typed result | Submit; submit `Llipe/Riel` | `ok` opens the reveal. `already_registered` and `invalid_name` each show their own message and no reveal. The uppercase name is shown as `llipe/riel` (D-50) |
| TC-226-15 | S-226-AC-4 | L2 | edge | UI-C | `RepositorySettings` with a reveal dialog open and a spied rotate action | Trigger rotate | The reveal dialog closes before the rotate confirmation opens; the earlier token is no longer in the DOM (D-51) |
| SC-08 | S-226-AC-4, S-226-AC-2 | E2E | edge | E2E | A registered repository; a 390-pixel-wide viewport | Open `/tower`; open the register dialog; rotate while the reveal dialog is open | The list and dialogs are usable without horizontal page scroll. The reveal closes first, then the confirmation appears; after confirming, only the new token is shown (D-51) |
| TC-226-07 | S-226-AC-5 | L2 | pos | UI-C | `RepositorySettings` with spied actions | Click rotate, revoke and remove, and confirm each | Each action is called once, only after confirmation. Rotate then shows the new token once. The remove dialog lists what is deleted: the repository, its token and its reported data |
| TC-226-08 | S-226-AC-5 | L2 | neg | UI-C | The same | Click each and cancel | No action is called |
| SC-05 | S-226-AC-5 | E2E | pos | E2E | A registered repository with a captured token T1 | Rotate and confirm; push with T1, then with the new token; revoke and confirm; push again; remove and confirm | The new token is shown once. T1 gets 401 and the new token 202. After revoke the new token gets 401. After remove the row is gone |
| TC-226-09 | S-226-AC-6 | L1 | pos | UI-U | The threshold field logic | Summaries with source `default` and 24, and `repository` and 48; clear the field | "24 hours, default" and "48 hours, this repository". Clearing submits null |
| TC-226-10 | S-226-AC-6 | L1 | neg | UI-U | The same | Enter 0, 721, 1.5, `abc` | Each shows an error and submits nothing |
| SC-06 | S-226-AC-6 | E2E | edge | E2E | A registered repository | Set 48 and reload; clear it and reload | 48 with the repository source after the first reload. 24 with the default source after the second |
| TC-226-11 | S-226-AC-7 | L2 | pos | UI-C | The page body with no repository; with one repository that never pushed | Render | Both show an empty state naming the next CLI step. The page says the hierarchy arrives with the next wave |
| TC-226-12 | S-226-AC-7 | L2 | neg | UI-C | A repository with one accepted push | Render | No empty state for that repository. It is not shown as stale |
| SC-07 | S-226-AC-8 | E2E | sec | E2E | No session | Open `/tower` | The browser ends on `/login`. The response to `/tower` contains no repository name (PRD AC-23) |
| TC-226-13 | S-226-AC-8 | L1 | pos | POL | None | `classifyRoute("/tower")` and `classifyRoute("/tower/anything")` | `ui` for both |

### 3.9 S-227 — Release-gate probes and runbook (#495)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-227-01 | S-227-AC-1 | Manual | pos | REVIEW | The panel running locally with the tower routes | Run `scripts/verify-panel-auth.sh` against it | The ingest probe reports 401 with `{ "status": "unauthorized" }` and the read probe 401; the gate passes. The output is recorded in the PR (D-40) |
| TC-227-02 | S-227-AC-1 | L1 | neg | PAC-CLI | Gate-input files: ingest probe 200; read probe 302; ingest probe 401 with `{ "error": "UNAUTHORIZED" }` | Run the CLI on each | Exit code 1 each time, with a reason naming the probe (D-40) |
| TC-227-03 | S-227-AC-1 | L1 | edge | REVIEW | The script source | Read the two new probe commands; run `shellcheck` | The ingest probe is a POST with no `Authorization` header and captures status and body. The read probe is a GET with no cookie. Neither needs a secret and no probe token exists (D-40). `shellcheck` is clean |
| TC-227-04 | S-227-AC-2 | L1 | pos | PAC | A complete passing gate input: ingest probe 401 with the handler's body, read probe 401 | `evaluateAuthGate(input)` | `pass` true, no reason |
| TC-227-05 | S-227-AC-2 | L1 | sec | PAC | The passing input | For each tower probe in turn set status 200, 202, 302, 403, 404, 500, 503, null; set `{ error: "timeout" }`; remove the field | `pass` false every time, with one reason naming that probe. A missing field fails closed |
| TC-227-12 | S-227-AC-2 | L1 | sec | PAC | The passing input | Ingest probe 401 with: the login gate's `{ "error": "UNAUTHORIZED" }`; an empty body; `{ "status": "forbidden" }`; a non-JSON body | `pass` false each time, with a reason naming the ingest probe (D-40) |
| TC-227-06 | S-227-AC-3 | L1 | pos | PAC | The passing input | Evaluate four inputs: both pass; ingest fails; read fails; both fail | One pass. Three failures, with one, one and two reasons |
| TC-227-07 | S-227-AC-3 | L1 | neg | REVIEW | `.github/workflows/ci.yml` | Find the step that runs the parser suite by name | The step still matches the test file names, so CI runs the new cases |
| TC-227-08 | S-227-AC-4 | Manual | pos | REVIEW | The runbook and a local panel | Follow each of the five procedures as written | Register, rotate and revoke work. The `curl` lines return 202, 202, 200 and, with a wrong token, 401; they stamp `sent_at` at send time, so they still return 202 more than 30 days after the runbook was written (D-61). The counters match. The stale checklist names last accepted time, rejected-since, threshold and open work |
| TC-227-09 | S-227-AC-4 | L1 | sec | REVIEW | The runbook text | Search it for a string in the `twr_` token format and for a bearer value | Only placeholders are present. No real token is in the file |
| TC-227-10 | S-227-AC-5 | L1 | pos | REVIEW | `docs/runbooks/README.md` | Find the link to `control-tower.md` | The link exists and its target file exists |
| TC-227-11 | S-227-AC-5 | L1 | neg | REVIEW | The runbook and the index | Resolve every relative link in both; compare the runbook with `runbook-template.md` | No dead link. The runbook has the template's required sections |
| TC-227-13 | S-223-AC-4 (carried) | L1 | edge | ING-R | The ingest route with a valid token; a body stream that counts pulls | POST exactly 1,048,576 bytes with `Content-Length: 1048576`; POST 1,048,577 bytes with `Content-Length: 1048577` | The first is read and answered 202. The second is 413 `too_large` with zero pulls from the stream: the declared length is refused before any read (D-52) |
| TC-227-14 | S-223-AC-1 (carried, sub-task 5.15) | E2E | pos | E2E-ING | The production build the Playwright job starts; a repository and token seeded in the database | POST a fixture snapshot with the token to `/api/tower/ingest`; POST the same body again | 202 `accepted`, then 200 `{ "status": "duplicate" }`. One accepted row in `tower_pushes` |

### 3.10 S-228 — Wave A live (#496): manual verification checklist

S-228 is an approval-gated `infra-engineer` pass. Nothing here is automated. Each item is a check
the operator performs and records under `infra/changes/<date>-control-tower-wave-a/`. A step that
changes the live system needs the owner's recorded approval first. Values recorded must never
include the plain token.

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MV-228-01 | S-228-AC-1 | Manual | pos | LIVE | Read access to the hosted project; before any migration push | List extensions; check whether Realtime is enabled for the project | `pg_cron` is installed, else the pass stops before the push. Realtime's state is recorded as an early warning for Wave B and does not stop Wave A (D-53) |
| MV-228-02 | S-228-AC-1 | Manual | neg | LIVE | A written revert plan | Before any change, confirm the revert plan covers a migration push that fails midway, and that the owner has seen it | The plan is recorded before the push. If the `pg_cron` pre-check fails the pass stops and reports; nothing is pushed |
| MV-228-03 | S-228-AC-1 | Manual | edge | LIVE | Migrations applied (after MV-228-04) | Check execute privilege on `tower_apply_push` and `tower.prune()` for `service_role`, anon and authenticated | `service_role` can execute both. anon and authenticated cannot. Run after the push, as D-53 orders |
| MV-228-04 | S-228-AC-2 | Manual | pos | LIVE | The owner's explicit approval, recorded with time | Push the Wave A migrations; list applied migrations; select `tower-prune` from `cron.job` | Every Wave A migration is listed as applied. `tower-prune` is listed once with schedule `37 3 * * *` |
| MV-228-05 | S-228-AC-2 | Manual | neg | LIVE | MV-228-04 done | Compare row counts or a schema dump of the pre-existing tables with the pre-push record; query a tower table with the anon key | Pre-existing tables are unchanged. The anon query returns nothing |
| MV-228-06 | S-228-AC-3 | Manual | pos | LIVE | The owner's approval for the deploy | Deploy the panel; run `scripts/verify-panel-auth.sh` against the live URL | The gate passes. The two tower probes show 401. The output is recorded |
| MV-228-07 | S-228-AC-3 | Manual | neg | LIVE | MV-228-06 done | Read the gate output for the ingest probe's response body, or repeat it with `curl` | The body is `{ "status": "unauthorized" }`, the handler's own body, which the gate requires (D-40). A 401 with `{ "error": "UNAUTHORIZED" }` here would mean the route is misclassified and the gate must have failed |
| MV-228-08 | S-228-AC-4 | Manual | pos | LIVE | Logged in on the live panel | Register one repository; with its token send the runbook's snapshot, then its event, then the snapshot again, each with a current `sent_at` | 202, 202 and 200, each recorded with status and body. The token is not recorded |
| MV-228-09 | S-228-AC-4 | Manual | sec | LIVE | MV-228-08 done | Send the snapshot with no header, with a wrong secret, and with the right token and another repository's name | 401, 401 with the same body, and 403. Fly logs for the period contain no token and no body |
| MV-228-10 | S-228-AC-5 | Manual | pos | LIVE | MV-228-08 and MV-228-09 done | Open `/tower` | The repository is listed with a last-reported time equal to the second 202 (the duplicate and the 403 do not move it, D-35), 2 accepted and 1 rejected in the last day (the 403; 401s are not recorded and the duplicate is in neither count, D-33, D-38), last outcome rejected, and "pushes rejected since" the 403's time |
| MV-228-11 | S-228-AC-5 | Manual | neg | LIVE | A private browser window with no session | Open the live `/tower` and GET the live `/api/tower/repositories` | A redirect to `/login`, and 401 JSON |
| MV-228-12 | S-228-AC-6 | Manual | pos | LIVE | The wave's consolidated PR | Read `docs/tech.md`, `docs/roadmap.md` and the change record | `docs/tech.md` (not the old name, D-41) describes the ingest endpoint, the token model and the new tables. The Wave A roadmap row has the new status, issues and what is missing. The change record lists every live step with its approval and its revert |
| MV-228-13 | S-228-AC-6 | Manual | neg | LIVE | The same PR | Search the PR's changed files and the change record for the token format; check for files under the old foundation names | No plain token is committed. No `docs/technical-guidelines.md` or `docs/product-context.md` is created (D-41). The PR is a draft or ready PR for the owner; no agent merged to `main` |

## 4. Contract tests

Contract cases check the boundary only. Ingestion cases run over the HTTP handler against the real
database (ING-I) unless marked L1. Read cases compare against the shared fixture.

### 4.1 Ingestion contract version 1

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CT-I-01 | S-223-AC-1, S-221-AC-2 | L2.5 | pos | ING-I | A valid token | POST every `valid-*.json` fixture with the repository name and a fresh `push_id` substituted | 202 for each, with exactly the keys `status`, `placed_events` and `ignored_events` |
| CT-I-02 | S-223-AC-4, S-221-AC-2 | L2.5 | neg | ING-I | A valid token | POST every `invalid-*.json` fixture | 422 for each, with exactly the keys `status`, `supported_versions`, `errors` |
| CT-I-03 | S-221-AC-5, S-223-AC-1 | L2.5 | pos | ING-I | A snapshot applied so the items exist | POST one event of each of the seven kinds | 202 each. One `tower_events` row per kind with that `kind` and the delivering `push_id` |
| CT-I-04 | S-223-AC-1 | L2.5 | pos | ING-I | One accepted push | Repeat it | 200 with exactly `{ "status": "duplicate" }` |
| CT-I-05 | S-223-AC-2 | L2.5 | sec | ING-I | None | POST with no header | 401 with exactly `{ "status": "unauthorized" }` and `content-type: application/json` |
| CT-I-06 | S-223-AC-3 | L2.5 | sec | ING-I | Two repositories | POST with A's token and B's name | 403 with exactly `{ "status": "forbidden" }` |
| CT-I-07 | S-223-AC-4 | L2.5 | neg | ING-I | A valid token | POST 1 MiB + 1 byte | 413 with exactly `{ "status": "too_large", "limit_bytes": 1048576 }` |
| CT-I-08 | S-223-AC-4, S-221-AC-3 | L2.5 | neg | ING-I | A valid token | POST `contract_version` 2, `"1"`, 0 and a push with none | 422 each, `supported_versions` `[1]`, an error whose path is `contract_version` (PRD AC-7) |
| CT-I-09 | S-221-AC-4, S-223-AC-1 | L2.5 | pos | ING-I | A valid token | POST a snapshot and an event with unknown fields at the top level, in `event` and in nested objects | 202. Stored rows are the same as without the unknown fields (D-47) |
| CT-I-10 | S-223-AC-8 | L1 | neg | ING-U | Apply throws | POST a valid push | 500 with exactly `{ "status": "error" }` |
| CT-I-11 | S-223-AC-1 | L2.5 | edge | ING-I | A valid token | POST 50 valid pushes with distinct ids as fast as the test can | No response is 429 (reserved, D-28). All are 202 |
| CT-I-12 | S-221-AC-3, S-223-AC-4 | L2.5 | neg | ING-I | A valid token | Remove each envelope field except `repository` in turn (`contract_version`, `push_id`, `kind`, `branch`, `is_default_branch`, `sent_at`) | 422 with an error whose path names the field. The repository-match check passes first because `repository` is present, so the answer is 422, not 403 (D-38). `sender` absent is accepted or rejected as the contract document states, asserted against it |
| CT-I-15 | S-223-AC-3, S-223-AC-5, S-221-AC-3 | L2.5 | neg | ING-I | A valid token | POST valid JSON with `repository` missing; with `repository` 42; with `repository` null | 422 each, `supported_versions` `[1]`, an error at path `repository`. One `rejected_payload` row each with the readable `push_id`; no tower data; never 403 (D-65) |
| CT-I-13 | S-221-AC-7, S-223-AC-4 | L2.5 | edge | ING-I | A valid token | POST a snapshot with 50 violations | 422 with 20 errors. No error contains a value from the body |
| CT-I-14 | S-221-AC-6 | L1 | pos | CON | The contract document | Compare its response table with the bodies asserted in CT-I-01 to CT-I-10 and CT-I-16 | Every documented status and body matches the asserted one. No asserted status is undocumented |
| CT-I-16 | S-223-AC-5, S-221-AC-6 | L2.5 | neg | ING-I | None | GET and DELETE `/api/tower/ingest` | 405 both (D-51), as the contract document states |

### 4.2 Read contract version 1

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CT-R-01 | S-225-AC-1, S-225-AC-10 | L1 | pos | RD-U | The row fixture | `buildRepositorySummaries` and `buildRepositoryTree` | Deep-equal to `read-*.json` |
| CT-R-02 | S-225-AC-8, S-225-AC-10 | L2.5 | pos | RD-I | The fixture rows in the database | GET both endpoints | The list body has exactly `read_contract_version` 1, `generated_at`, `repositories`. The tree body has exactly `read_contract_version` 1, `generated_at`, `repository`. Both equal the fixture |
| CT-R-03 | S-225-AC-4 | L1 | neg | RD-U | Any tree | Compare the key set of every object with the §6.2 type | Every declared key is present on every object, with `null` where unreported. No key is `undefined` and none is dropped by serialization |
| CT-R-04 | S-225-AC-6 | L2.5 | pos | RD-I | A repository with an issue shipped 15 days ago | GET with no `scope`, with `scope=recent`, `scope=all`, `scope=x`, `scope=` and `scope=ALL` | No parameter equals `recent`. `all` includes the old issue. `x`, the empty value and `ALL` each answer 400 with a JSON `error` (D-44) |
| CT-R-05 | S-225-AC-8 | L2.5 | neg | RD-I | None | GET an unregistered repository | 404 with a JSON body holding `error`, in the shape of the panel's other API routes |
| CT-R-06 | S-225-AC-1 | L1 | sec | RD-U | Rows with issue and wave `tokens_total`, `models`, `lanes`, cell `branch` and cell `received_at` set | Build the tree | None of those values appears in the output (they are not part of version 1) |
| CT-R-07 | S-225-AC-10 | L1 | neg | RD-U | The fixture and the document | Check field parity both ways | No field in the fixture is missing from the document and none in the document is missing from the fixture |
| CT-R-08 | S-225-AC-3, S-225-AC-1 | L1 | neg | RD-U | A PRD with waves and no no-wave issue | Build the tree | `no_wave_issues` is present as an empty array, not absent and not `null` (D-39) |

## 5. Security-negative cases

`/TESTING.md` requires these on every authentication path. The first table indexes cases defined
above; the second adds cases that exist only here.

| Requirement | Cases |
| --- | --- |
| Each 401 variant, identical body | TC-223-04, TC-220-05, TC-220-06, CT-I-05, RT-06 |
| Cross-repository 403 | TC-223-06, TC-223-07, TC-222-36, CT-I-06, TC-223-25, SN-06 |
| Oversized body | TC-223-08, TC-223-09, CT-I-07, TC-223-25 |
| Future timestamps | TC-221-11, SN-01, SN-13 |
| Stale replay refused (D-61) | TC-221-31, TC-223-30, EC-20 |
| Repository removed mid-request (D-66) | EC-27, TC-223-29, TC-222-37 |
| Over-long strings and lists | TC-221-12, TC-221-26, SN-02 |
| Token never logged or stored | TC-220-03, TC-220-21, TC-220-22, TC-223-21, TC-227-09, MV-228-09 |
| No body read before authentication | TC-223-12, TC-223-14, TC-223-25 |
| Token lifecycle | TC-220-13, TC-220-16, TC-220-18, TC-220-26, SN-07, SN-08, SC-05 |
| Read side refuses a tower token | TC-225-20 |
| Gate probe cannot be satisfied by the login gate | TC-227-02, TC-227-12, MV-228-07 |

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SN-01 | S-221-AC-3, S-223-AC-4 | L2.5 | sec | ING-I | A valid token; an issue with a stored cell | POST a snapshot and a `step_result` event whose `observed_at` is one hour ahead of the database clock | 422. The stored cell is unchanged. `tower_events` and `tower_observations` have no new row |
| SN-02 | S-221-AC-3, S-223-AC-4 | L2.5 | sec | ING-I | A valid token | POST a snapshot with a 301-character title and a 501-character evidence `ref`, each carrying a marker | 422. No PRD, wave or issue row is created. The response does not contain the marker |
| SN-03 | S-223-AC-1, S-222-AC-10 | L2.5 | sec | ING-I | A valid token | POST a snapshot whose title, slug, wave key and branch are SQL fragments such as `'); drop table tower_issues; --` | 202. The strings are stored verbatim. Every tower table still exists with its rows |
| SN-04 | S-223-AC-2 | L2.5 | sec | ING-I | A valid panel session cookie | POST a valid push with the cookie and no `Authorization` header | 401. The session grants nothing on this route (§12 CSRF) |
| SN-05 | S-223-AC-2 | L2.5 | sec | ING-I | A valid token | POST with the token in the query string, and in the body as `token`, with no header | 401 both times |
| SN-06 | S-223-AC-3, S-222-AC-10 | L2.5 | sec | ING-I | Repositories A and B that both have issue 912 and PRD `ops` | With A's token and A's name, POST events and newer default- and non-default-branch snapshots that omit and change those items | Only A's rows change. B's issue 912, PRD `ops`, their cells, their `hidden_at` and B's marker are untouched |
| SN-07 | S-220-AC-5, S-223-AC-2 | L2.5 | sec | ING-I | A registered repository with token T1 | Rotate; POST with T1; POST with the new token | 401 with the fixed body, then 202 (PRD AC-5) |
| SN-08 | S-220-AC-6, S-223-AC-2 | L2.5 | sec | ING-I | A repository that was removed; its old token | POST a valid push naming it | 401 with the fixed body. No repository row is recreated |
| SN-09 | S-220-AC-4, S-220-AC-5, S-220-AC-6, S-220-AC-7 | L1 | sec | REVIEW | The five Server Actions; no session | Call each action | Each is refused before any database call (§6.3). No token is returned |
| SN-10 | S-223-AC-4 | L2.5 | sec | ING-I | A valid token | POST a body under 1 MiB made of 100,000 nested arrays; POST JSON with the `repository` key twice, the first naming another repository | 422 for the first, not 500. For the second the value the parser keeps is the one compared and the one applied, so the 403 check cannot be bypassed |
| SN-11 | S-221-AC-2, S-225-AC-1 | L2.5 | sec | RD-I | A valid token | POST a snapshot whose pull-request `url` is `javascript:alert(1)` and whose title holds `<script>`; GET the tree | 202. The tree returns both as plain strings, unchanged. Link neutralization is Wave B (S-230) |
| SN-12 | S-223-AC-8, S-223-AC-4 | L2.5 | sec | ING-I | A valid token | Collect every non-2xx response body from TC-223-04 to TC-223-10 and TC-223-25 | None contains a stack trace, an SQL fragment, a table name or a repository id |
| SN-13 | S-221-AC-3, S-223-AC-4 | L2.5 | sec | ING-I | A valid token; an issue with a stored cell | POST a default-branch snapshot that omits every other item and changes that cell, with `sent_at` one hour ahead of the clock | 422 with an error at path `sent_at` (D-47). The cell, the marker `seq` and `last_accepted_at` are unchanged |

## 6. Edge-case catalog

By category, for staleness, the default window, paging, retention and late data. Cases that
repeat a §3 case are not listed again; EC-21, EC-27, EC-28 and EC-32 are listed in §3 under their
story. EC-33 (configuration fallback on the read side, D-67) is new in v1.2.

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EC-01 | S-225-AC-5 | L1 | edge | RD-U | Staleness, data boundary. Override 1 and override 720 | Last accepted push 1 hour and 1 second ago with override 1; 719 hours ago with override 720 | `stale` true for the first and false for the second |
| EC-02 | S-225-AC-5 | L1 | edge | RD-U | Staleness, timing. `now` earlier than `last_accepted_at` by 2 minutes | Build the summary | `stale` false. No negative age is reported |
| EC-03 | S-225-AC-5 | L1 | edge | RD-U | Staleness, state. A repository whose only open issue has no PRD and no wave | Build the summary with an old last accepted push | `has_open_work` true and `stale` true |
| EC-04 | S-225-AC-5 | L1 | edge | RD-U | Staleness, state. A repository with an `in_progress` PRD, an open wave and no issue | Build the summary with an old last accepted push | `has_open_work` false and `stale` false (§8.3 defines open work by issues only) |
| EC-05 | S-225-AC-5, S-224-AC-6 | L2.5 | edge | RD-I | Staleness, configuration. Open work, last accepted push 30 hours ago, no override | GET the list; set `tower.config` `stale_threshold_hours` to 48; GET again | `stale` true with 24, then false with 48, with no migration |
| EC-06 | S-225-AC-5, S-223-AC-6 | L2.5 | edge | RD-I | Staleness, failure mode. Open work; last accepted push 30 hours ago | Send one rejected push (422) now; send one duplicate now; GET the list | `stale` true: neither refreshes `last_accepted_at` (D-35). `last_received_at` is the duplicate's time, `last_push_outcome` `duplicate`, `rejected_since` the 422's time |
| EC-07 | S-225-AC-5, S-220-AC-7 | L2.5 | edge | RD-I | Staleness, state transition. Override 48, last accepted push 30 hours ago | GET; clear the override; GET | `stale` false with source `repository`, then true with source `default` |
| EC-08 | S-225-AC-6 | L1 | edge | RD-U | Window, data boundary | Issues shipped exactly 14 days, 14 days minus 1 second and 14 days plus 1 second before `now` | The first two are kept under `recent` and the third is not (inclusive, D-45) |
| EC-09 | S-225-AC-6 | L1 | edge | RD-U | Window, timing. An issue whose `shipped_at` is 3 minutes after `now` | Build with `recent` | It is kept and counted as shipped |
| EC-10 | S-225-AC-6 | L1 | edge | RD-U | Window, state. A wave with `shipped_at` 20 days ago that still has one open issue | Build with `recent` | The wave is kept with that issue. Its old shipped issues are not listed |
| EC-11 | S-225-AC-6 | L1 | edge | RD-U | Window. `no_prd_issues` with one open, one shipped 5 days ago, one shipped 40 days ago | Build with `recent` | The first two are returned |
| EC-12 | S-225-AC-6, S-225-AC-7 | L1 | edge | RD-U | Window and rollups. A wave with 2 open and 8 old shipped issues | Build with `recent` | `issues` has 2 entries; `issues_total` is 10 (rollups ignore scope, D-44) |
| EC-13 | S-225-AC-6, S-224-AC-6 | L2.5 | edge | RD-I | Window, configuration. An issue shipped 5 days ago | Set `default_window_days` to 3 and GET with `recent`; set it to 0 and GET | Absent with 3. With 0 the setting is unusable and falls back to 14 (D-67, `tower.config_int`), so the issue is listed (v1.4). Open work is returned in both |
| EC-14 | S-225-AC-9 | L2.5 | edge | RD-I | Paging. 1,200 waves under one PRD and 1,200 PRDs under one repository, inserted by SQL | GET the tree with `scope=all` | 1,200 of each, none missing or repeated |
| EC-15 | S-225-AC-9, S-226-AC-2 | L2.5 | edge | RD-I | Paging. In the last day 1,500 `accepted`, 1,100 rejected (all three `rejected_*` outcomes) and 200 `duplicate` `tower_pushes` rows; 300 older | GET the list | `pushes_last_day` is 1,500 accepted and 1,100 rejected. Duplicates are in neither. The count is not capped at 1,000 |
| EC-16 | S-225-AC-9 | L2.5 | edge | RD-I | Paging, concurrency. 2,500 issues | Start a tree read; apply a push that adds issue 2,501 while it runs | The response has no repeated issue and does not fail. It holds 2,500 or 2,501 issues |
| EC-17 | S-225-AC-9 | L2.5 | edge | RD-I | Paging, resource. 2,500 issues with eight cells each | GET the tree | 200. Duration is reported against the 500 ms target for 500 issues, not asserted (§11) |
| EC-18 | S-224-AC-1, S-224-AC-2 | L2.5 | edge | PRU | Retention, state. An issue shipped 91 days ago with `hidden_at` set | Run `tower.prune()` | Its events and observations are pruned and `summary_final_at` is set like any other shipped issue. Its row and its `hidden_at` remain |
| EC-19 | S-224-AC-1, S-222-AC-5 | L2.5 | edge | ING-I | Retention, late data. An issue with `summary_final_at` set | POST a `step_result` event and a `session_ended` event for it | 202 each with `ignored_events` 1. Every summary column, `tokens_total` included, is unchanged; no event row is stored (D-37) |
| EC-20 | S-224-AC-4, S-222-AC-1, S-222-AC-5, S-221-AC-3 | L2.5 | edge | ING-I | Retention, idempotency. An event push E (a `session_ended` with usage for an open issue) with `sent_at` 31 days ago, applied then; its `tower_pushes` row since pruned | POST E again, unchanged | 422 with an error at path `sent_at`, recorded as `rejected_payload` (D-61). One `tower_events` row with E's `push_id`; `event_count`, `tokens_total`, the marker `seq` and `last_accepted_at` unchanged |
| EC-22 | S-224-AC-5, S-222-AC-11 | L2.5 | edge | PRU | Retention, concurrency. A repository with a prunable issue | Run `tower.prune()` and `tower_apply_push` for that repository together, 20 repetitions | Both complete every time. No deadlock error. The final state equals one of the two sequential orders |
| EC-23 | S-224-AC-1, S-220-AC-6 | L2.5 | edge | PRU | Retention, cascade. A repository with prunable events | Remove the repository; run `tower.prune()` | The function completes with no error |
| EC-24 | S-224-AC-3 | L2.5 | edge | PRU | Retention. A wave shipped 91 days ago that holds one open issue with events | Run `tower.prune()` | The wave-level events are pruned. The open issue's events are kept |
| EC-25 | S-222-AC-2, S-222-AC-8 | L2.5 | edge | APP | State transition. An issue with `shipped` `passed` at t1 | Apply `shipped` `failed` at t0 < t1; then `shipped` `failed` at t2 > t1; then `shipped` `passed` at t3 | `shipped_at` stays t1 after the older one, is null after t2, and is t3 after the last (D-49) |
| EC-26 | S-222-AC-8, S-222-AC-2 | L2.5 | edge | APP | State. Issue 5 in wave A | Apply a newer snapshot placing issue 5 in wave B; then an older snapshot placing it back in A | Issue 5 stays in wave B, once (newest `content_observed_at` wins for `wave_key`, D-42) |
| EC-29 | S-220-AC-2 | L2.5 | edge | REP | Timing. A valid token | Verify it 5 times within one second, then once after moving `last_used_at` back 2 minutes by SQL | `last_used_at` is written once in the first burst and again after the 2 minutes (S-220 technical note) |
| EC-30 | S-222-AC-4, S-222-AC-9 | L2.5 | edge | APP | Input domain. A repository with data from one snapshot | Apply a default-branch snapshot with no PRD and no issue | `accepted`. `seq` + 1. No row is created, removed or hidden (D-58) |
| EC-31 | S-224-AC-1, S-222-AC-4, S-222-AC-6 | L2.5 | edge | APP | Late data. An issue with `rework_count` 3, `waiting_seconds` 600, `summary_final_at` set and its log pruned | Apply a default-branch snapshot that lists the issue with a newer `quality_gates` `failed` cell and no block | `accepted`. Every column of the issue is unchanged, `rework_count` 3 and `waiting_seconds` 600 included, and no observation row is added (D-59) |
| EC-33 | S-225-AC-5, S-225-AC-6, S-224-AC-6 | L2.5 | edge | RD-I | Configuration fallback. Open work, last accepted push 30 hours ago, no override; an issue shipped 10 days ago | Set `stale_threshold_hours` to `abc` and `default_window_days` to `x`; GET the list and the tree with `scope=recent` | `stale` true with `stale_threshold_hours` 24 and `threshold_source` `default`. The 10-day issue is listed, under the default window of 14 days (D-67) |

## 7. Randomized tactics and seed policy

### 7.1 Seed policy

- Every tactic has a fixed default seed in the test file, so CI is deterministic. `TEST_SEED`
  overrides it: `testSeed(defaultSeed)` from `panel/tests/helpers/prng.ts`.
- The generator is `mulberry32(seed)`. No tactic calls `Math.random`, `randomUUID` or reads the wall
  clock for generated data: push ids, observed times and sent times are derived from the generator
  and a fixed base instant.
- Every assertion message includes the seed, the iteration index and the tactic id, so a failure can
  be replayed from the log alone.
- Replay: `TEST_SEED=<seed> pnpm --filter panel exec vitest run --project <unit|integration> <file> -t "<RT-id>"`.
- A weekly or pre-release run may set `TEST_SEED` from the date to explore new sequences; a failure
  found that way is added as a named regression case with its seed.
- A failure that does not reproduce with its seed is retried at most three times, then recorded as
  `inconclusive` with the environment (Node version, Postgres version, Supabase CLI version).
- Triage follows the verifier's workflow: capture, isolate, minimize, classify (spec gap to
  `product-engineer`, defect to `developer`, environmental as `inconclusive`), report.

### 7.2 Tactics

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RT-01 | S-222-AC-2, S-222-AC-3 | L2.5 | prop | APR | A generated universe of 2 PRDs, 3 waves, 6 issues; 30 pushes (snapshots from 3 non-default branches, `step_result` and `stage_result` events) with pairwise distinct observed and sent times | Apply the 30 pushes to 12 fresh repositories, each in a different shuffled order | **Order independence of cells and scalars.** Every cell (result, `observed_at`, reason, evidence, branch) and every scalar is identical across the 12 repositories and equals the oracle "the incoming value with the greatest `observed_at` (for scalars, `content_observed_at`)". Received times are excluded. Ties are excluded by construction: §8.2 keeps the stored value on a tie, which is order-dependent by design |
| RT-02 | S-222-AC-1, S-222-AC-9 | L2.5 | prop | APR | A generated sequence of 25 pushes of every kind | Apply it once to repository R1. Apply it to R2 with each push re-delivered 1 to 3 more times at random later positions | **Idempotence under replay.** Every re-delivery returns `duplicate` and leaves the tower-data digest unchanged. R2 equals R1 in every tower-data column except ids and received times. R2's marker `seq` equals the number of distinct push ids, and its `duplicate` rows equal the number of re-deliveries (D-33) |
| RT-03 | S-222-AC-2, S-222-AC-6, S-222-AC-8, S-222-AC-4 | L2.5 | prop | APR | A generated sequence of 60 pushes including ties, older and newer observations; one issue frozen by SQL (`summary_final_at` set) before the walk | Apply in order; after each push read every cell, `rework_count`, `event_count`, `first_observed_at` and the marker | **Monotonicity.** No cell's `observed_at` decreases. `rework_count` and `event_count` never decrease. `first_observed_at` never increases. `seq` rises by exactly 1 per `accepted` and 0 per `duplicate`. The frozen issue never changes (D-59); an issue was frozen and a later delivery named it, so that check is not vacuous. No linked pull request number disappears (D-58, DR-1). `waiting_reported` never reverts. `waiting_seconds` is not asserted monotonic: an earlier clear arriving late shortens an interval by design (D-34) |
| RT-05 | S-222-AC-11 | L2.5 | prop | APR | 15 generated pairs of pushes with distinct observed and sent times | Apply each pair concurrently on two connections to one repository, and in sequence to a second | **Concurrency.** Both calls return `accepted`. Cells and summaries of the two repositories are equal. `seq` rose by 2. No deadlock or serialization error surfaces (D-34) |
| RT-06 | S-220-AC-2, S-223-AC-2 | L1 | prop | TOK | 2,000 generated header strings: random bytes, near-miss tokens (wrong case of `Bearer`, characters outside `a-z2-7`), long runs of dots and underscores up to 64 KiB | `verifyTowerToken` with an injected lookup that knows one token | It never throws. Every result is the one negative value, except for the exact valid header. The lookup is called only for strings that match the anchored format (D-54, D-55). Each call returns in under 50 ms (guards against a slow regular expression; reported as `inconclusive` on a loaded runner, not as a defect) |
| RT-07 | S-221-AC-2, S-221-AC-4, S-221-AC-7 | L1 | prop | CON | The valid fixtures; 3,000 mutations per run: delete a key, swap a type, lengthen a string or a list past its §6.1.1 limit, inject an unknown key at a random depth, replace a value with a marker string, move a timestamp past the 5-minute rule | `validatePush(mutant, clock)` | It never throws. The result is either a normalized push or 1 to 20 errors. No message contains a marker and every path is at most 200 characters (D-48). Injecting an unknown key at any depth into a valid fixture keeps it valid (D-47). Normalizing twice gives an equal value |
| RT-08 | S-225-AC-1, S-225-AC-3, S-225-AC-4, S-225-AC-5, S-225-AC-6, S-225-AC-7 | L1 | prop | RD-U | 500 generated row sets (0 to 4 PRDs, 0 to 5 waves each, 0 to 30 issues with and without PRD or wave, random cells, ship times, accepted and rejected times and thresholds) and a generated `now`. `hidden_at` is set on random issues, waves and PRDs (D-73, v1.4) | Build summaries and trees with both scopes, with and without `show_hidden` | Same input gives an equal output. Inputs are not mutated. `stale` implies `has_open_work` and depends on `last_accepted_at` only. Every `step_gaps_seconds` has 7 entries, each `null` or at least 0. `issues_total` is equal under `recent` and `all` and equals the number of non-hidden child rows (D-44, D-60). Every non-hidden issue appears exactly once (wave, `no_wave_issues` or `no_prd_issues`, D-39). Every issue under `recent` is also under `all`. No hidden item appears without `show_hidden`. No unreported field is 0 |
| RT-09 | S-222-AC-6, S-222-AC-7, S-222-AC-11 | L2.5 | prop | APR | Seed 222009. 4 issues; 48 generated observations: `quality_gates` and `coverage_gate` results, `changes_requested` review ids (some repeated), `block_raised` (on owner) and `block_cleared` events including clears before any raise, snapshot raises from default and non-default branches, default-branch snapshots that list an issue without a block (an explicit `cleared`, D-62), and snapshot `fidelity_audit` cells with `drift_findings` 0 or more, some audits reported twice with different `drift_findings`. Per issue, all observed and content times pairwise distinct | Pack them into 25 pushes. Apply the pushes to 10 fresh repositories in 10 seeded permutations, and to an 11th with every push delivered twice | **Arrival-order independence of summaries** (D-34, D-62). For every issue `rework_count`, `waiting_seconds`, `waiting_since` and `waiting_reported` are identical across the 11 repositories and equal a TypeScript oracle that walks the time-sorted, de-duplicated observations (key including `drift_findings`) by the §8.3 rules. No `waiting_seconds` is negative. Nothing is excluded by construction any more. Non-owner blocks are left out of the generator because the `blocked` flag is not part of the walk (A-40) |
| RT-10 | S-222-AC-4, S-222-AC-5, S-222-AC-2 | L2.5 | prop | APR | Seed 222010. A baseline default snapshot with 2 PRDs, 4 waves and 12 issues; 40 generated pushes: default and non-default snapshots that each omit a random subset of items, and events for known and unknown issues. Between pushes a seeded step sets `hidden_at` on a random item, or `summary_final_at` on a random shipped issue, by SQL | Apply in order beside a reference model of the item set, the hidden set, the frozen set and the placed set | **No removal, no hiding, no thaw.** After each push the item set only grows; every `hidden_at` equals the value SQL set, never set or cleared by a push; every frozen issue's row equals its digest from the moment it was frozen and it gains no observation or event; `placed` matches the model (D-58, D-59, D-60, I-5, I-13) |

Shrinking, for every tactic: on failure, drop pushes (or mutations, or rows) one at a time from the
end, then from the start, re-running with the same seed-derived values, until no single removal
keeps the failure. Report the remaining list with the seed.

| Tactic | Iterations per run | Default seed | Runs against |
| --- | --- | --- | --- |
| RT-01 | 12 orders of 30 pushes | 222001 | local Postgres |
| RT-02 | 1 sequence of 25 pushes, about 75 deliveries | 222002 | local Postgres |
| RT-03 | 60 pushes | 222003 | local Postgres |
| RT-05 | 15 pairs | 222005 | local Postgres |
| RT-06 | 2,000 headers | 220006 | no I/O |
| RT-07 | 3,000 mutations | 221007 | no I/O |
| RT-08 | 500 row sets | 225008 | no I/O |
| RT-09 | 11 deliveries of 25 pushes | 222009 | local Postgres |
| RT-10 | 40 pushes after a baseline | 222010 | local Postgres |

## 8. Findings

"Stories" is `workstream/user-stories-control-tower.md` v1.4, "spec" is
`workstream/specification-control-tower.md` v1.3, "PRD" is `docs/requirements/prd-control-tower.md`
v1.6, "tasks" is `workstream/tasks-control-tower-plan.md` v1.3. No story, spec, PRD, task-list or
decision-log text was edited.

### 8.1 Resolution of v1.1 findings and the owner's simplification

All twelve v1.1 findings are resolved. "Was recorded" lists the v1.1 cases whose sub-check was logged
and not asserted; each now asserts the decision's result. A-01–A-26 were resolved in v1.1 (see that
version in git history); D-32, A-01's decision, is superseded by D-58 and its cases are deleted below.

| Finding | Decision | Was recorded | Cases added, rewritten or deleted |
| --- | --- | --- | --- |
| A-27 stale replay after push-row expiry | D-61 | EC-20 | Added TC-221-31, TC-223-30. Rewritten EC-20 (now 422 at the route, file ING-I). See new finding A-39 and A-42 |
| A-28 final summary recomputed by a later snapshot | D-59 | EC-31 | Added TC-222-56, TC-222-57, RT-10. Rewritten EC-31, RT-03 |
| A-29 residual arrival-order dependence | (a), (b) D-62; (c) D-58 | TC-222-49, TC-222-53 | Added TC-222-58, TC-222-59, TC-222-60. Rewritten TC-219-21, TC-219-22, TC-222-28, TC-222-48, RT-09. Deleted TC-222-45 (case (c)) |
| A-30 non-owner `blocked` never cleared | D-63 | TC-222-50 | Rewritten TC-222-50. See new finding A-40 for its arrival order |
| A-31 PRD FR-10 vs D-37; S-224 edge matrix | D-64 | — | None needed: TC-224-06, EC-19, EC-32 and TC-222-46 already assert the amended FR-10 |
| A-32 missing `repository`: 403 or 422 | D-65 | CT-I-15 | Added TC-221-30, TC-223-28. Rewritten CT-I-15 |
| A-33 removed mid-request: mechanism | D-66 | — | Added TC-223-29. Rewritten EC-27, TC-222-37. See new finding A-44 |
| A-34 2,000-issue cap vs default-branch removal | D-58 | — | None: removal is gone. TC-221-27 and TC-225-21 are unchanged |
| A-35 numeric ranges and config values | D-67 | TC-224-13 | Added TC-221-28, TC-221-29, TC-224-14, EC-33. Rewritten TC-224-13. See new finding A-43 |
| A-36 "in `observed_at` order" wording | D-68 | — | Rewritten TC-222-38 (cites D-68); RT-05 unchanged |
| A-37 step gaps of a no-wave issue | D-69 | — | Rewritten TC-225-29 |
| A-38 stale spec header | D-70 | — | None. Checked: spec lines 14, 18, 19 and 65 now read nine tables, PRD v1.6 and D-01 to D-70 |
| — (owner simplification) no automatic removal | D-58 | — | Deleted TC-222-11, -12, -13, -14, -15, -44, -45 and RT-04. Added TC-219-23, TC-222-54, TC-222-55, RT-10. Rewritten TC-219-01, TC-222-10, EC-30, SN-06, SN-13 |
| — (owner simplification) hide by hand | D-60 | — | Added TC-225-31, TC-225-32, TC-222-55. Rewritten TC-225-11, -13, -14, -17, RT-08, EC-18. See new finding A-41 |

Of the 7 sub-checks recorded in v1.1, 7 are asserted now and none is deleted.

### 8.2 New findings against spec v1.3, PRD v1.6 and stories v1.4

Not resolved here. Route: `product-engineer` (`activity-drift-reconciliation`). Ordered by how much a
wrong guess would cost. Only A-46 is a wording matter, and it is raised because it breaks the chain
from a criterion to its decision.

| ID | Concerns | Finding | Proposed resolution |
| --- | --- | --- | --- |
| A-39 | Spec line 55 (`contract.ts` is pure), line 182 (`tower.config`), line 268 (stale `sent_at`); stories line 204 (S-221-AC-3), line 216 (the clock is the only parameter), line 400 (S-224-AC-6) | `validatePush` must reject a `sent_at` older than `push_retention_days`, but that value lives in `tower.config` in the database, and the validator is pure, with the clock as its only parameter. Nothing says how the value reaches it. A validator that hard-codes 30 passes every default-value case but breaks S-224-AC-6: lower `push_retention_days` to 7 and push rows are pruned after 7 days while 30-day-old replays are still accepted and re-applied, which reopens A-27. | Give `validatePush` the retention value beside the clock (for example `validatePush(json, { now, pushRetentionDays })`), read by the route from `tower.config` with the D-67 fallback. Or move the check into `tower_apply_push`, which returns a named outcome that the route answers with 422 `rejected_payload` |
| A-40 | Spec §5.1 line 153 (`blocked`), line 157 (observation `key` is a step, `owner` or a review id), §6.1 line 250, §8.3 lines 428, 435, 437; stories line 270 (S-222-AC-7) | The non-owner `blocked` flag is set by `block_raised` with `on_owner` false and cleared by `block_cleared` (D-63), but it is not in the observation log, so it depends on arrival order: a clear at t2 that arrives before a raise at t1 < t2 leaves `blocked` true, while time order leaves it false. Wave `blocked_count` inherits this. S-222-AC-7 says the result is the same whatever the arrival order, and §8.3 says arrival order never changes summaries. | Log non-owner blocks as observations (for example `kind` `block`, `key` `other`) and derive `blocked` from the time-ordered walk, closed by any later `block_cleared`. Or state that `blocked` follows the newest `observed_at` of its raise or clear, and store that time |
| A-41 | Spec §6.2 lines 302 and 305–333, §8.3 lines 443–445; stories lines 455, 460, 461 (S-225-AC-1, AC-6, AC-7); PRD line 125 (FR-28) | Hidden items are under-specified for the read contract. (1) `buildRepositoryTree(rows, now, scope)` has no `show_hidden` input. (2) Whether hiding a PRD or wave hides its children that are not themselves hidden, and where they appear if not. (3) Whether `show_hidden=true` changes rollups, `prd_count`, `issue_count`, `open_issue_count` and `has_open_work`. (4) The shapes carry no hidden marker, so a `show_hidden` response cannot tell the page which items to offer to show again. (5) The answer for a `show_hidden` value other than `true` or `false`. TC-225-31, TC-225-32 and RT-08 avoid all five. | Add a `showHidden` argument; hiding a container hides its subtree; counts, rollups and `has_open_work` exclude hidden items whatever `show_hidden` says; add `hidden_at: string \| null` to `Prd`, `Wave` and `Issue`; any other `show_hidden` value answers 400, as `scope` does |
| A-42 | Spec §5.1 line 147 (push rows pruned by `received_at`), §5.3 line 183, §6.1.1 line 268 (stale check by `sent_at`, future skew up to 5 minutes) | The prune measures a push row's age by `received_at`; the stale check measures a push's age by `sent_at`, which may be up to 5 minutes later than `received_at`. A replay arriving in that gap finds no push row and a `sent_at` still inside the retention, so it is accepted again: `seq` and `last_accepted_at` move, and a snapshot is re-applied. Example: received r, `sent_at` r + 4 min, prune at r + 30 d + 1 min deletes the row, replay at r + 30 d + 2 min is accepted. D-61's rationale does not hold in that window. No case asserts it. | Reject a `sent_at` older than `push_retention_days` minus 5 minutes; or keep push rows 5 minutes longer than the retention; or document the window as accepted |
| A-43 | Spec §6.1.1 line 270; stories line 204 (S-221-AC-3) | "Every count and token number is an integer ≥ 0" and "issue `number` ≥ 1" leave out an event's `issue_number` and the pull-request `number` of `pull_request_linked`, `changes_requested` and snapshot `pull_requests[]`. Whether 0 or -1 there is a 422 is undefined, so TC-221-28 omits them. | List the fields: every `number` and `issue_number` ≥ 1, pull-request `number` ≥ 1; `drift_findings`, `subtasks.*`, `input_tokens`, `output_tokens` integers ≥ 0; `position` integer ≥ 0 |
| A-44 | Stories line 337 (S-223-AC-5, "a repository removed mid-request gets 401") and line 355; spec §6.1 lines 292–295, §8.1 line 392 | D-66 defines `unknown_repository` only inside `tower_apply_push`. A repository removed after the token check and before a 403, 413 or 422 is recorded makes the `tower_pushes` insert fail its foreign key; the spec does not say whether that answers 401 (as S-223-AC-5 reads), the refusal's own status, or 500 (§13). EC-27 covers the apply path only. | State that recording a refusal for a repository that no longer exists answers the fixed 401 and records nothing; or narrow S-223-AC-5 to the apply path |
| A-45 | Spec §5.1 line 157; stories line 76 (S-219-AC-3) | `drift_findings` joined the observation key (D-62) but is null on every non-audit observation. A Postgres unique index treats nulls as distinct, so the key as written stores a replayed gate, block or review observation twice, against §5.1's "the same observation reported twice is stored once". Summaries are unaffected by the walk rules, but row counts and digests are not. TC-219-21 asserts the stated intent. | Declare the index `unique nulls not distinct` (the local stack runs Postgres 17), or index `coalesce(drift_findings, -1)` |
| A-46 | Spec line 182 and line 270 (D-68 for numeric bounds and config fallback), line 441 (D-70 for no-wave gaps); stories line 11, line 204 and line 415 (D-68), line 274 (D-69 for concurrency), line 479 (D-70); tasks lines 86, 92, 194 (D-68), 147 (D-69), 203, 221 (D-70) | The decision log numbers these D-67 (numeric bounds and config fallback), D-68 (concurrency wording) and D-69 (no-wave gaps); D-70 is the spec header. The documents cite each one number higher, so S-222-AC-11 points at the no-wave-gap decision and S-225's edge matrix at the header fix. No case becomes untestable; the criterion-to-decision trace does. | Correct the citations to D-67, D-68 and D-69 |

## 9. Execution checklist

1. **Before each story:** the developer writes the story's cases from §3 first and sees them fail.
   Every expected result is an assertion. An input that a new finding (A-39–A-46) leaves undefined
   is not written until the finding is decided; the finding lists it.
2. **S-221 first for fixtures:** S-222, S-223 and S-225 load the S-221 fixtures; none carries its own
   copy of a payload.
3. **Per story:** `pnpm --filter panel run validate`, plus `supabase db reset` and
   `REQUIRE_LOCAL_DB=1 pnpm --filter panel run test:integration` wherever a table, function or route
   is touched. `pnpm --filter panel run test:e2e` for S-226.
4. **Randomized cases:** run with the default seeds in CI. Record the seeds in the PR. On failure
   follow §7.1.
5. **Security-negative cases (§5):** all of them green before S-223 and S-220 are called done.
   `/TESTING.md` treats a missing one as incomplete.
6. **Coverage map:** each story PR maps its acceptance criteria to case ids using the traceability
   matrix.
7. **S-228:** the operator fills in MV-228-01 to MV-228-13 in the change record, with the owner's
   approval noted before MV-228-04 and MV-228-06.
8. **Audit Mode** (after implementation) reads this plan, the matrix and the decisions on A-39 to
   A-46 if any are made, and reports each case as pass, fail or drift.

**Not covered by this plan:** performance targets of spec §11 are reported, not asserted. Wave B
rendering, live updates and the Realtime publication are out of scope. No test was written or run in
this pass, and no fixture exists yet, so every file path above is planned, not verified.
