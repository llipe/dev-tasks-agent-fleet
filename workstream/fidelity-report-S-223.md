# Fidelity Report — S-223 (#491) `POST /api/tower/ingest`: authenticate, cap, validate, apply

**Fidelity: High** · **Highest drift impact: Minor** · 8 drift items (DR-1 to DR-8, all Minor). DR-1 to DR-7 are Intended (write-back); DR-8 is Undetermined. No defects. All findings are non-blocking.
Scope: story S-223 / issue #491 · branch `story/S-223-ingest-endpoint` @ `abdbe67` · PR #532 into `integration/control-tower-wave-a` · delivered scope `git diff origin/integration/control-tower-wave-a...origin/story/S-223-ingest-endpoint` (15 files, +2665/−22)
Audit status: **complete**, not blocked. All 8 story ACs pass, and so do PRD AC-2, AC-3, AC-4, AC-6, AC-7 and FR-5, FR-6, FR-7, FR-11. Every TC-223 case in test plan v1.2 appears in the test suite, and every test-suite TC-223 id is in the plan. CI is reported green at `abdbe67`. The auditor re-ran the S-223 Layer 1 and component suites locally: `tower-ingest`, `tower-ingest-route`, `auth-route-policy` and `proxy-gate`, 128 tests, all passing. The Layer 2.5 suite (`tower-ingest.test.ts`, real Postgres) was not re-run locally; its evidence is CI.

## Changelog

| Version | Date       | Change                                    | Author   |
| ------- | ---------- | ----------------------------------------- | -------- |
| 1.0     | 2026-12-01 | Initial Audit Mode report for S-223 #491. | verifier |

## 1. Summary in plain language

This story opens the single address that repositories use to send their reports to the panel. Before it does anything else, it checks the sender's key. Every bad key gets the same refusal, so an outsider cannot learn which keys exist. Reports that are too large, unreadable, sent for the wrong repository, or malformed are refused, each with a precise reason. Each of these refusals is counted against the repository, and none of them changes what the panel displays. A report that arrives twice is recognised the second time and has no further effect.

The delivered behaviour matches the request. The developer settled several points the specification left open, all reasonably. The most visible one is that the panel records the specific kind of refusal instead of a generic "rejected", because the database only accepts the specific values. The developer also added two small database functions the story said it would not need. These points should be written back into the story and specification. One file unrelated to the story was committed: an instruction file that the web framework generates for AI assistants. The owner should decide whether it stays. Nothing here blocks the PR.

## 2. Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| S-223-AC-1 | Valid push 202 `accepted`; same `push_id` 200 `duplicate` (AC-2, AC-6) | `ingest.ts` step 6 maps `applyTowerPush` → 202 `{status, placed_events, ignored_events}` / 200 frozen `{status:"duplicate"}` | spec §6.1 responses, D-25 | TC-223-01/02/03 (L1 + L2.5), CT-I-01/03/04, TC-223-26 | Pass |
| S-223-AC-2 | Missing, malformed, unknown and revoked tokens → one identical 401; nothing stored (AC-3) | The route refuses a malformed header with no client (`parseTowerAuthorization`, D-54). `verifyTowerToken` handles the rest. One frozen `{status:"unauthorized"}` body; a 401 is never recorded | spec §7, §12, D-23, D-54 | TC-223-04/05/12 (6 variants, byte-identical body and header names, digest unchanged), SN-04/05/07/08, RT-06 (S-220, seed 220006) | Pass |
| S-223-AC-3 | Another repository's name (lowercased) → 403, no tower data, counted; missing or non-string `repository` → 422 (AC-4, D-38, D-50, D-65) | Step 4: `isObject` / `hasOwnProperty` / `typeof` → 422 recorded as `rejected_payload`; `toLowerCase()` on both sides → 403 recorded as `rejected_repository` | spec §6.1 order step 4 | TC-223-06/07/23/24, CT-I-06/12/15, SN-06/10 | Pass |
| S-223-AC-4 | Over 1 MiB → 413, reader stops within one chunk and cancels, with or without `Content-Length`; invalid JSON or contract failure → 422 with `supported_versions` and `errors` (AC-7) | `readBodyWithLimit` (declared length short-circuit; streaming count, then `reader.cancel()`); 413 `{status:"too_large", limit_bytes:1048576}`; strict UTF-8 then `JSON.parse` → 422 `$`; `validatePush` errors | spec §6.1.1, D-52 | TC-223-08/10/11, CT-I-02/07/08/13, live-stream cap tests (L1), exactly 1 MiB → 202 | Pass |
| S-223-AC-5 | Order token → size → JSON → repository → contract; first failure decides; no body before token; 405 for other methods; no `Content-Type` check; removed repository → 401 (D-38, D-51, D-66, D-76) | Linear pipeline; `readBody` called only after `verify` ok; 405 on GET/HEAD/PUT/PATCH/DELETE/OPTIONS; a removed repository returns the fixed 401 from `context`, `record` and `apply` (`unknown_repository`) | spec §6.1 order, §8.1 step 2 | TC-223-12/13/14/25/27/28/29, EC-27 (every path, nothing recorded), EC-28, CT-I-16 | Pass |
| S-223-AC-6 | 403/413/422 recorded in `tower_pushes`; `last_received_at` and `last_push_outcome` set, never `last_accepted_at` (D-35) | `public.tower_record_rejection`: a row-locked insert plus update, all in one transaction; `last_accepted_at` untouched | spec §5.1, D-33, D-35 | TC-223-15/16 (rows asserted exactly, `last_accepted_at` unchanged, B's tower data zero), TC-223-26 | Pass with drift (DR-1, DR-2) |
| S-223-AC-7 | `/api/tower/ingest` class `internal` and passes the login gate; every other `/api/tower/**` stays `api` | `route-policy.ts`: `pathname === "/api/tower/ingest"` (exact), placed before the `/api/` branch | spec §7 table | TC-223-17/18 (trailing slash, sub-path, `ingestx`, `repositories`, `stream` → `api`; `/API/...` → `ui`), TC-223-19 (proxy passes through with no session lookup; `GET /api/tower/repositories` → 401 `{error:"UNAUTHORIZED"}`) | Pass |
| S-223-AC-8 | Unhandled error → 500, only the error name logged; token, header, body never logged | `catch` logs `{at, status:500, outcome:"error", error_name}`, where the name must match an identifier regex or is logged as `unknown`. Log lines carry only status, outcome, repository id and UUID `push_id` | spec §12, §13 | CT-I-10, TC-223-20/21/22 (console and both process streams scanned), SN-12 | Pass |

**PRD trace.** AC-2 maps to S-223-AC-1. AC-3 maps to S-223-AC-2, and the release-gate probe is checked in §5 below. AC-4 maps to S-223-AC-3 and S-223-AC-6. AC-6 maps to S-223-AC-1. AC-7 maps to S-223-AC-4 (unsupported `contract_version` → 422 with `supported_versions: [1]`). FR-11 maps to S-223-AC-6: the specific outcome stored satisfies "that push's outcome" more precisely than the story's generic word.

## 3. SQL review — `supabase/migrations/20261201123000_tower_ingest.sql`

| Check | `tower_ingest_context(uuid)` | `tower_record_rejection(uuid, text, uuid, text)` |
| --- | --- | --- |
| `security definer` with a fixed `search_path` | yes, `pg_catalog, pg_temp`, with `pg_temp` last | yes, `pg_catalog, pg_temp` |
| Every name schema-qualified | `public.tower_repositories`, `tower.config_int` | `public.tower_repositories` (both statements), `public.tower_pushes` |
| No dynamic SQL | no `execute`, no `format` | none |
| `service_role` only | revoked from `public, anon, authenticated`; granted to `service_role`; listed in `definer-grants.test.ts`; integration test "both functions are executable by service_role only" | same |
| Atomic | read-only, `stable` | one plpgsql call: `for update` lock, then insert, then update |
| Touches only `tower_pushes` and `last_received_at` / `last_push_outcome` | n/a | yes. No write to PRDs, waves, issues, events, observations, the change marker or `last_accepted_at` |
| `unknown_repository` | returns `{outcome:"unknown_repository"}` | returns it before any write, so nothing is recorded (D-76) |
| Guards | — | an outcome outside the three `rejected_*` values raises `22023`, so a caller can never write an `accepted` row that would claim a `push_id`; a `kind` outside `snapshot`/`event` is stored as null |

`tower.config_int` is invoker-rights with its own `search_path = tower, pg_temp`. Called from inside a definer function, it runs with the owner's rights, so it needs no extra grant. Rollback (dropping both functions) is documented and additive.

## 4. Drift catalog

Every item below is **non-blocking** to PR readiness and to issue completion. Each one routes to `product-engineer`'s `activity-drift-reconciliation`.

| ID | Description | Impact | Intent | Evidence | Recommendation |
| --- | --- | --- | --- | --- | --- |
| DR-1 | `last_push_outcome` stores the specific `rejected_payload` / `rejected_size` / `rejected_repository`. Story AC-6, task 5.10 and test plan S-223-AC-6 say `rejected`, but the S-219 check `chk_tower_repositories_last_push_outcome` does not allow a generic `rejected`. Spec §5.1 ("the outcome of that last push") and PRD FR-11 already support the specific value | Minor | Intended | `tower_schema.sql` check; `tower_ingest.sql` l.98; TC-223-15 `toMatch(/^rejected_/)` | Write-back: reword story S-223 AC-6, task 5.10 and test plan S-223-AC-6 to "the rejection's `rejected_*` outcome" |
| DR-2 | A rejected `tower_pushes` row keeps only `push_id` and `kind`. `contract_version`, `branch` and `is_default_branch` stay null even when readable. This follows D-33 literally; spec §5.1 lists those columns without saying when they are filled | Minor | Intended | `tower_record_rejection` insert column list | Write-back to spec §5.1: those three columns are filled on `accepted`/`duplicate` rows only |
| DR-3 | A migration was added although the story's Migration Requirements say "none — no data-model change". It adds two functions and no table change. They exist because `tower.config` is not reachable through PostgREST (D-71) and because recording a rejection must be atomic. Spec §5.3/§5.4 and the §12 least-privilege list name only `tower_apply_push` and `tower.prune`. Task list v1.6 already records the correction (5.4) | Minor | Intended | migration file; tasks v1.6 changelog | Write-back to story S-223 Migration Requirements, spec §5.3, §5.4 and §12 |
| DR-4 | 405 is answered with `Allow: POST` and **no body**, and HEAD and OPTIONS also get 405. Spec §6.1 says "every body is JSON `{status}`" but has no 405 row. The contract document (v1.2) was updated to match | Minor | Intended | `route.ts` `methodNotAllowed`; CT-I-16, route tests | Write-back to spec §6.1: add a 405 row (`Allow: POST`, empty body) |
| DR-5 | `push_id` is recorded and logged only when it is a well-formed UUID, lowercased; otherwise null (the column is `uuid`). `kind` is recorded only when it is `snapshot` or `event`. Both are read from any parsed JSON object, including one that later fails validation | Minor | Intended | `readable()` in `ingest.ts`; unit tests on non-UUID and case | Write-back to spec §5.1 / §12: define "could be read" |
| DR-6 | When the store fails while recording a rejection, or token verification fails because the database is down, the answer is 500 `{status:"error"}`, not the 4xx or a 401. This is consistent with §13 ("an RPC failure is a 500"), but the spec does not address a failure while recording | Minor | Intended | `ingest.ts` `catch`; test "a verification that throws … is 500, not 401" | Write-back to spec §13: one sentence |
| DR-7 | A rejection locks the repository row `for update` (serialized with `tower_apply_push`), stamps `clock_timestamp()` and does not bump `tower_change_markers`, so counters do not trigger a live refresh | Minor | Intended | migration header and body | Write-back to spec §8.1 / §5.3; confirm with S-226/S-232 that counters refresh without a marker bump |
| DR-8 | `panel/AGENTS.md` was committed. It is a Next.js-generated agent-instruction block ("This is NOT the Next.js you know"). It is unrelated to S-223, is not among the task list's Relevant Files, and would be loaded by agent tooling working in `panel/` | Minor | Undetermined | diff, new file | Owner decision. Keep it as a deliberate repo convention (record it in the task list or `docs/tech.md`), or drop it in a separate housekeeping change |

**Decisions the spec left open (PR body not visible to the auditor).** DR-1 to DR-7 are the open points that can be inferred from the code. All seven are classified Intended and suitable for write-back; none is a defect.

**Evidence gap (not drift).** Task 5.15 (manual `curl` of a fixture at the local panel) is still unchecked. The Layer 2.5 HTTP tests cover the same responses, so this is non-blocking. Either tick it once it is done or record why it was waived.

## 5. Read path and release-gate checks

- `GET /api/tower/repositories` (S-225, not implemented): class `api` (TC-223-18). Unauthenticated, the proxy answers 401 `{ "error": "UNAUTHORIZED" }` (TC-223-19). That meets spec §7 and the second probe in §12.
- `/api/tower/ingest` is `internal` by **exact** path only. `/api/tower/ingest/`, `/api/tower/ingest/x` and `/api/tower/ingestx` stay `api`, so they fail closed.
- The ingest handler's 401 body is exactly `{"status":"unauthorized"}`. The integration test compares the bytes against `'{"status":"unauthorized"}'` for all six variants, including no header at all. Content type is `application/json`. This is the body S-227's probe requires (D-40), and it differs from the gate's `{"error":"UNAUTHORIZED"}`.

## 6. Edge-case, randomized, documentation and vocabulary outcomes

- Every item in the edge-case matrix is covered. Wrong content type: EC-28. Empty body: 422. Exactly 1 MiB: 202. 1 MiB + 1: 413. GET: 405. Repository removed mid-request: fixed 401 with nothing recorded, on the context, record and apply paths (EC-27, TC-223-29).
- Randomized: RT-06 (S-220-AC-2, S-223-AC-2; seed 220006; `panel/tests/unit/tower-token.test.ts`) is in place. No randomized failures to triage.
- **Documentation structure:** not run. This repository has no `core/checks` (`checkDocsStructure` unavailable), and the PR touches no `docs/runbooks/`. No findings.
- **Vocabulary conformance:** not run (`checkExportedIdentifiers` unavailable). `docs/domain/ubiquitous-language.md` defines no terms, so it forbids nothing. No findings (advisory class, D-63).
- **Runbook coverage (FR-49b):** below the threshold. The task list has one data/config step (5.4 migration), and the PR touches no script or workflow (FR-49a). No finding.
- **Roadmap:** not applicable. S-223 does not complete Wave A.

## 7. Recommendations

- DR-1 to DR-7: `product-engineer`, through `activity-drift-reconciliation`. Write back to story S-223 (AC-6 wording, Migration Requirements), test plan S-223-AC-6, and spec §5.1, §5.3, §5.4, §6.1 (405 row), §8.1, §12 and §13. No code change needed.
- DR-8: owner or `product-engineer` decides whether `panel/AGENTS.md` stays; `housekeeping` removes it if not.
- Task 5.15: `developer` runs the manual `curl` check, or records the waiver.
