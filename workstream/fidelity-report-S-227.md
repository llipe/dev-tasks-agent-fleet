---
title: Fidelity report — S-227 release-gate probes and the Control Tower runbook
story: S-227 (#495)
pr: "#536 (story/S-227-gate-and-runbook → integration/control-tower-wave-a), head 71874d6"
mode: verifier audit
date: 2026-12-01
---

# Fidelity report — S-227

**Fidelity: High** · **Highest drift impact: Major** (test-order dependence between two E2E specs, outside this story's ACs; non-blocking)
Scope: S-227 (#495), PR #536, `git diff origin/integration/control-tower-wave-a...origin/story/S-227-gate-and-runbook` (12 files, +905/−33).

All five story acceptance criteria pass. The two probes follow D-26 and D-40 exactly and fail closed. The runbook follows the template and matches the code. The drift is advisory and **does not block** PR readiness or issue completion.

## Changelog

| Version | Date | Summary | Author |
| --- | --- | --- | --- |
| 1.0 | 2026-12-01 | First audit of PR #536 at 71874d6 | verifier |

## 1. What changed and why

Every panel release runs a safety check script before it is allowed out. This story adds two questions to that check:

- If someone sends data to the Control Tower without a key, is it refused by the Control Tower itself, and not just by the login page in front of it?
- If someone who is not signed in asks for the list of tower repositories, is the request refused?

If either answer is wrong, or the panel does not answer, the release is blocked. The same check runs on every pull request against a fresh build of the panel.

The story also adds an operator guide. It covers registering a repository, replacing or cancelling its key, sending a test push by hand, reading the counters, finding out why a repository shows as stale, and checking the first run of the nightly clean-up job. The guide changes nothing on its own; the live rollout is the next story.

Two gaps remain:

- The full check script has not yet been run against a real panel. Its two new requests were tested in CI and against a stand-in server. The first real run is planned for S-228.
- Renaming one browser test fixed a failure in another test, and nobody yet knows why.

## 2. Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| S-227-AC-1 | Script sends `POST /api/tower/ingest` (no token), requires 401 `{"status":"unauthorized"}`; sends `GET /api/tower/repositories` (no session), requires 401 | `scripts/verify-panel-auth.sh` `tower_probe` (checks 7/8): no `Authorization`, no cookie, no `-L`, `--connect-timeout`/`--max-time`, body to a temp file capped at 4 KiB, handed to the parser, never printed | Tasks 9.3, 9.6 checked; 9.12 left open with an honest note (stub run only; live run is S-228) | CI E2E `tower-smoke-ingest.spec.ts` TC-227-01 sends the same two requests to the production build and judges them with the same functions. **Auditor run:** the script against a local stub in 5 modes. Handler 401: checks 7/8 pass. Login-gate body: check 7 fails with the D-40 reason. Extra key: fails. Read 302: fails. Connection refused: both fail. A marker string in the body never appeared in the output | Pass (shell path not yet live, see DR-3) |
| S-227-AC-2 | `evaluateAuthGate` fails on anything else, incl. 404, 302, and a 401 with the login gate's body | `checkTowerIngestRejected`: only 401 with a JSON object whose only key is `status: "unauthorized"` passes. `{"error":"UNAUTHORIZED"}` gets its own D-40 reason. `checkTowerReadRejected`: only 401 with a JSON object body. Missing, error, null-status and non-401 cases all fail. Both checks are wired into `evaluateAuthGate` | 9.2, 9.7, 9.13 checked | `panel-auth-check.test.ts`: TC-227-04/-05/-06/-12 cover the statuses 200, 202, 302, 403, 404, 500, 503 and null, timeouts, garbage input, the login-gate body, extended, empty and non-JSON bodies, and no echo of the body. `panel-auth-check-cli.test.ts` TC-227-02 covers exit 1 | Pass |
| S-227-AC-3 | Unit tests cover both pass, each fail, both fail; CI runs them | CI step "Auth-gate parser test (S-122, S-227)", `vitest run --project unit panel-auth-check`. The filter matches both test files | 9.1, 9.8, 9.11 checked | `evaluateAuthGate — the two tower probes together` has all four combinations. **Auditor run:** 103/103 pass (3 files, including `tower-ingest-route.test.ts`) | Pass |
| S-227-AC-4 | Runbook covers register, rotate/revoke, hand-made `curl` snapshot + event, push counters, stale diagnosis | `docs/runbooks/control-tower.md` §1–§5, plus §6 (prune first run) and §7 (gate checks 7/8). UI labels, response bodies, fixtures, log key `at:"tower_ingest"`, token format, D-61 `sent_at` horizon, 405 on other methods, stale rule (`read.ts:445`) and prune semantics were each checked against the code | 9.4, 9.9 checked | REVIEW (TC-227-08/-09/-11): sections match `runbook-template.md` (Preconditions, Steps, Verification, Rollback, Escalation, frontmatter keys); no real token present (see DR-5 for the synthetic one) | Pass |
| S-227-AC-5 | `docs/runbooks/` index links the runbook | `docs/runbooks/README.md` row added; the target exists; every `related:` path exists | 9.10 checked | REVIEW (TC-227-10) | Pass |
| PRD AC-3 / AC-23 (at the gate) | Unauthenticated push refused, nothing stored; logged-out read refused | Ingest returns 401 at token verification, before recording (`ingest.ts:152`); route policy classes `/api/tower/ingest` as `internal` (exact path) and the read stays `api` | — | TC-227-01 (CI E2E) and the parser tests | Pass |
| Spec §12 / §15, ADR-007, FR-49a | Two probes; runbook in the Wave A PR states it deploys nothing; same-PR runbook for a changed script/workflow | The script and `ci.yml` change together with a new runbook and a `panel-deployment.md` update. The runbook says "This runbook deploys nothing". The ADR-007 split holds: pure logic runs in CI, the live probe is run by the operator | — | `shellcheck` CI step unchanged | Pass (no runbook-coverage finding) |

## 3. Drift catalog

Every item below is **non-blocking** to PR readiness and issue completion. Each one routes to `product-engineer`'s `activity-drift-reconciliation`.

| ID | Description | Impact | Intent | Evidence |
| --- | --- | --- | --- | --- |
| DR-1 | `docs/tech.md` §6 (line 275) still lists the gate as four checks. It now has eight: 5–6 from S-175, 7–8 from S-227. The §5 prose (≈line 250) names only UI/SSE/signup. §11 (line 556) still says "30 tests — all five exported decision functions". Spec §15 says `docs/tech.md` gains the tower details when the wave merges | Minor | Unintended (doc lag) | `docs/tech.md` lines 250, 275, 556 |
| DR-2 | **Test-order dependence.** The developer renamed `tower-ingest-smoke.spec.ts` to `tower-smoke-ingest.spec.ts` so it runs after `tower-repositories.spec.ts` (Playwright runs one worker in file-name order, with `retries: 0`). When it ran first, S-226 SC-01's positive control failed twice in CI: "register action response body could not be read". The cause is unknown. **Auditor view:** a data cause is unlikely. Both files delete `e2e/%` tower repositories in `beforeEach`/`afterAll`, and the smoke uses a separate name and no session. The likeliest cause is timing. SC-01's `bodyOf` is a 5-second race over `res.text()` on a streamed Server Action response, and it returns `null` when the browser has already dropped the body. Running a request-heavy spec first may shift server or browser timing. **Risk:** the rename hides the problem without fixing it. The order rule lives only in a file name and a comment, so a later spec that sorts between the two, or a change in timing, can bring the failure back. SC-01 is the positive control for SC-02's no-token-leak check, so a flaky control weakens a security assertion. `qa-engineer` is analysing the root cause | Major | Undetermined | `panel/tests/e2e/tower-smoke-ingest.spec.ts` header; `tower-repositories.spec.ts:57-62, 129-131`; `playwright.config.ts` (`workers: 1`, `retries: 0`) |
| DR-3 | AC-1's shell code path (curl invocation, JSON assembly, exit code) has not run against a real panel. Task 9.12 is open; CI covers the same requests and verdict in TC-227-01, and the auditor ran the script against a local stub. The live run is S-228 | Minor | Intended (deferred to S-228, recorded) | `workstream/tasks-control-tower-plan.md` 9.12, 9.15 |
| DR-4 | `"${data[@]}"` on an empty array (check 8, GET) under `set -u` is an "unbound variable" error in bash older than 4.4, for example macOS `/bin/bash` 3.2 when it is first in `PATH`. Inside the `if code="$(…)"` it fails closed, so check 8 would always report a false RELEASE BLOCKED. This is not a security hole, but it is a portability bug new in this PR; no other bash-4-only construct is used in the script. Fix: `${data[@]+"${data[@]}"}` | Minor | Unintended | `scripts/verify-panel-auth.sh:350-355` |
| DR-5 | Runbook §3 `push()` puts the token in `curl`'s argv (`-H "Authorization: Bearer ${2:-$TOWER_TOKEN}"`), so it is visible in the process list of the operator's machine while curl runs. The text says "nothing is echoed or stored", which is true, but argv is not covered. A header file or `-H @-` on stdin would avoid it. The unknown-token example is built at run time (`twr_aaaaaaaaaaaa.$(printf 'A%.0s' {1..43})`): the file holds no full token literal, but the command produces a well-formed, obviously synthetic token. This is acceptable for its purpose and should be named as synthetic for TC-227-09 | Minor | Undetermined | `docs/runbooks/control-tower.md:104, 114-127` |
| DR-6 | The runbook §6 prune procedure is correct for `tower.prune()` and `tower-prune`. It checks the counts keys, the `37 3 * * *` schedule, 90/30/31-day cutoffs, freezing, the repository row locks held until `rollback`, `cron.alter_job(..., active := false/true)`, and execution as owner `postgres`. Two wording gaps: (a) the Verification step "`count(*)` is unchanged after `rollback`" does not tell the operator to record the count **before** `begin`; (b) "before the job's first scheduled run" will be vacuous in S-228. The tables are new, so the first run (within 24 h of the push) can delete nothing, because push records need 31 days and unplaced events 30. The step matters once data ages | Minor | Undetermined | `docs/runbooks/control-tower.md:217-240, 274-277`; `supabase/migrations/20261201124000_tower_prune.sql` |

### Developer's five open choices (PR body)

| Choice | Classification |
| --- | --- |
| Read probe needs a JSON object body; content not pinned | **Intended, no drift.** Stricter than the story AC's bare "401", but this is D-26's "401 JSON" and spec §13. Not pinning the content is right, because a 401 from either the login gate or the handler is a refusal |
| Ingest body compared after JSON parsing | **Intended, no drift.** Exactly one key, `status: "unauthorized"`. Whitespace is tolerated, and extra keys and case changes fail. This keeps D-40's meaning ("only the handler's body") without depending on byte-level serialization |
| Ingest probe sends `{}` (JSON content type) | **Intended, no drift.** The token is checked first (D-23), so the body is never read and nothing is recorded (PRD AC-3). Sending `{}` avoids content-type or empty-body differences |
| TC-227-14 seeds the token directly in the database | **Intended, Minor.** The test copies the token format and SHA-256 hashing because `server-only` blocks importing `token.ts`. Any change to the format fails loudly (401, not 202), never silently. The register flow is covered by SC-01 |
| TC-227-01 runs as an E2E spec in CI | **Intended, Minor.** This is good evidence on a real production build with the same verdict functions. It does not cover the script's shell code (DR-3, DR-4) |

## 4. Edge-case and randomized outcomes

- The edge-case matrix (probe timeout; a 5xx on either probe) is covered by `evaluateAuthGate` tests, and the auditor confirmed it with a stub run (connection refused, so both checks fail with a curl reason). No randomized tactics apply to this story.
- TC-227-13 (carried from S-223): a body of exactly 1 MiB is read and gets 202; 1 MiB + 1 with an honest `Content-Length` gets 413 with zero stream pulls. Pass.
- **Documentation structure:** `core/checks` is not present in this repository, so `checkDocsStructure` could not be run. Manual check: the runbook frontmatter keys and the five sections match `runbook-template.md`. `last_verified: never (…)` follows the existing convention (`ci-quality-gates.md`). No staleness finding.
- **Vocabulary conformance:** `docs/domain/ubiquitous-language.md` has `status: unfilled`, so it forbids nothing. New exports `TOWER_INGEST_UNAUTHORIZED_BODY`, `checkTowerIngestRejected` and `checkTowerReadRejected` produce no findings.
- **Roadmap:** S-227 does not complete Wave A (S-228 is still open), so no roadmap-mismatch trigger applies.

## 5. Recommendations

| ID | Next step |
| --- | --- |
| DR-1 | `technical-writer`: update `docs/tech.md` §5/§6 to the eight checks and §11's test-surface line; can land with the Wave A docs pass |
| DR-2 | `qa-engineer` (root cause, already underway), then `developer`. Make SC-01 independent of order: wait for the action response's body deterministically, or read it with `route.fetch`/`response.body()` before navigation. Then drop the rename-based ordering, or turn it into an explicit project dependency |
| DR-3 | No action in S-227; S-228 must record a full live run of the script, including checks 7 and 8 |
| DR-4 | `developer`: one-line fix, `${data[@]+"${data[@]}"}` |
| DR-5 | `developer` or `technical-writer`: pass the header through a file or stdin in `push()`, and label the unknown-token line as synthetic |
| DR-6 | `technical-writer`: add "record `select count(*) from tower_pushes` before `begin`", and note that the first live run is expected to delete nothing |
