# Fidelity Report — S-217 `graph.yml` workflow template, `.graphifyignore` default and graph runbook

**Fidelity: Medium** | **Highest drift impact: Major** | Scope: llipe/dev-tasks#365 (S-217), `git diff claude/happy-mccarthy-xqdrco..story/S-217-graph-workflow-template` at head `b5f6802` (no PR open yet; pre-PR-ready audit)

All nine acceptance criteria are delivered with evidence. One **Major, Unintended** drift: under GitHub Actions' default shell the extract step does not see graphify's exit code, so a graphify crash that leaves a partial `graph.json` would be proposed as a graph PR instead of failing the run (spec §9 failure handling). The test harness runs steps with `pipefail`, which GitHub does not, so the tests cannot catch it. All drift is **non-blocking** to PR readiness and issue completion; it routes to `product-engineer`'s `activity-drift-reconciliation`.

| Changelog | Date       | Summary                         | Author   |
| --------- | ---------- | ------------------------------- | -------- |
| 1.0       | 2026-12-02 | Audit Mode run for S-217 (#365) | verifier |

---

## 1. What changed and why (plain language)

dev-tasks now ships a ready-made automation that a repository can install to keep a map of how its code fits together (the "dependency graph"). Once a week, on demand, and whenever code lands on the main line, the automation rebuilds the map with a fixed version of the graphify tool, using no AI service and no secret. If the map changed, it proposes the update as a single pull request for a person to review; it never writes to the main line itself. It also closes its own proposal if that proposal has gone out of date, and it does nothing when started from any branch other than the main one.

The change also adds a step-by-step guide (runbook) for operating the automation, a default list of files to leave out of the map (tests and fixtures), a new procedure in the `repo-knowledge` skill that installs everything in another repository through a draft pull request, and a check in dev-tasks' own CI that runs the automation's steps against a small sample project.

Two things need follow-up. If graphify crashes partway through, the automation may still propose a half-built map instead of stopping with an error; this is a one-line fix. And while a map proposal waits for review, each weekly run refreshes it with a new, identical-looking commit, which is noise rather than harm.

## 2. Per-AC result table

Sources: Codebase = the diff at `b5f6802`; Workstream = `workstream/tasks-prd-repo-knowledge-views-wave-a-plan.md` (2.x, RF-08 note); Tests = `test/unit/graph-workflow-template.test.ts`, `test/integration/graph-workflow.test.ts`, `test/unit/graph-runbook.test.ts`, `test/unit/skill-parity-repo-knowledge.test.ts`, `test/unit/runbook-set.test.ts`, run by this audit.

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| AC1 | Pinned `graphifyy[sql]==0.9.120`; `extract . --code-only --no-viz` then `cluster-only . --no-viz`; `GRAPHIFY_BACKEND=none`, `GRAPHIFY_QUERY_LOG_DISABLE=1` (FR-28) | `templates/workflows/graph.yml` install step (`pipx install --python python3.12 ...`), job-level env, extract then cluster steps; only `github.token` used | 2.2, 2.11 `[x]` | TC-217-01/02/03 (unit) pass; TC-217-09 real graphify pass | Pass |
| AC2 | Writes `docs/graph/graph.json` + `GRAPH_REPORT.md`; `.graphifyignore` from template only when absent (D-20) | Copy step; ignore step guarded by `[ ! -e .graphifyignore ]`, heredoc body equal to `templates/repo-knowledge/graphifyignore` | 2.3, 2.6, 2.12 `[x]` | TC-217-04, -14a/b, -24 pass (real graphify: ignored paths absent, SQL nodes present) | Pass |
| AC3 | One PR `chore(graph): refresh dependency graph` from `chore/graph-refresh`, only when `graph.json` changed (intent-to-add, `graph.json` only); never pushes default (FR-29, AC-11) | `check` step: `git add --intent-to-add`, `git diff --quiet HEAD`, then a `jq 'del(.built_at_commit)'` comparison; push refspec only `chore/graph-refresh`; PR step reuses an open PR | 2.4, 2.13, 2.23 `[x]`; RF-08 note | TC-217-05/06/10/11/12/13/25/26/27 pass (stub + real graphify) | Pass with drift (D-1, D-6) |
| AC4 | Triggers: weekly `schedule`, `workflow_dispatch`, `push` to default with `paths-ignore: ['docs/**', '**/*.md']` (FR-30) | `on:` block; `push.branches: [main]` | 2.5, 2.14 `[x]` | TC-217-07 pass | Pass with drift (D-4, D-3) |
| AC5 | `docs/runbooks/runbook-refresh-dependency-graph.md` covers pin, ignore, >15 MiB, failed run, Actions PR setting, CI on bot PRs; same PR (FR-31, FR-49a) | Runbook present with all six topics plus RF-08 behaviour; index row in `docs/runbooks/README.md` | 2.7, 2.15 `[x]` | TC-217-20, -30 pass; `checkDocsStructure` 0 failures | Pass (minor wording drift D-7) |
| AC6 | Skill gains "Install the graph workflow" (copy `graph.yml` + `.graphifyignore`, `graphify-out/` in `.gitignore`, consumer runbook, draft PR) (FR-25) | Procedure in all three `SKILL.md`; byte-identical across `.claude`/`.github`/`.kiro` (checked with `diff`) | 2.8, 2.16 `[x]` | TC-217-21; skill parity 60/60 pass | Pass |
| AC7 | Manifest lists workflow + ignore template; workflow lint passes | `bundle-manifest.json` directory entries `templates/workflows` and `templates/repo-knowledge` (recursive `*`) with updated descriptions | 2.9, 2.17 `[x]` | TC-217-22 pass; `actionlint` 1.7.12 on both workflows: 0 findings (shellcheck not installed locally) | Pass |
| AC8 | `concurrency: {group: graph-refresh, cancel-in-progress: false}`; on change reset `chore/graph-refresh` to default HEAD and force-push; no `graph.json` → notice, exit 0, no PR (DF-04) | Concurrency block exact; `git checkout -B chore/graph-refresh HEAD` + `git push --force origin chore/graph-refresh`; extract step treats "graph is empty" as notice | 2.21 `[x]` | TC-217-08, -15b (real graphify) pass | Drift (D-2 Major, D-5) |
| AC9 | Consumer runbook uses the same `runbook-refresh-dependency-graph.md` name (DF-01) | Skill step 5; `templates/repo-knowledge/runbook-refresh-dependency-graph.md` | 2.22 `[x]` | `graph-runbook.test.ts` consumer-copy parity pass | Pass |

Manual item 2.18 (scratch-repository dispatch, TC-217-16/17/18/28/31) remains open for the user, as the task list states. It is simulated by the fixture tests; the TC-217-17 expectation is contradicted by replay (D-6).

## 3. Drift catalog

Every item below is **non-blocking** to PR readiness and issue completion.

| ID | Description | Impact | Intent | Evidence |
| -- | ----------- | ------ | ------ | -------- |
| D-2 | **Extract step loses graphify's exit code on GitHub Actions.** The step runs `graphify extract ... 2>&1 \| tee "$log" \|\| status=$?` with no `shell:` set. GitHub's default for an unspecified shell is `bash -e {0}` (no `pipefail`), so `status` is `tee`'s exit code (0). A graphify crash that leaves a `graph.json` is then treated as success and proposed in a PR; spec §9 says a failure "fails visibly in Actions. No PR is opened." The harness runs steps with `bash --noprofile --norc -eo pipefail`, so the test "fails the run when graphify exits non-zero after writing a graph" passes while production would not fail. Replay of the step with a stub graphify that writes `{}` and exits 3: `bash -e` → exit 0, `graph=true`; `bash -eo pipefail` → exit 1. (A crash with no `graph.json` and no "graph is empty" message still fails, with a wrong "exited 0" message.) | Major | Unintended | Codebase (`templates/workflows/graph.yml` extract step); Tests (`graph-workflow.test.ts` harness `spawnSync("bash", [... "-eo", "pipefail" ...])`); Spec §9 Integration table |
| D-1 | **Change check ignores `built_at_commit`** (developer deviation a). Independently confirmed: graphify 0.9.120 writes the checkout's HEAD SHA as top-level `built_at_commit`; two builds of the same code on different commits differ only in that field. A literal `git diff --quiet HEAD` (spec §9 step 7) would open a PR on every commit. The file is still committed unmodified (D-20). Spec §9 step 7 and its "Determinism" line (unchanged codebase → unchanged `graph.json`) need write-back; D-31 holds only per checkout. | Minor | Intended | Codebase (`check` step); replay on fixture; Spec §9 step 7, Determinism; D-31 |
| D-3 | **Extra no-op run after merging a graph PR that adds `.graphifyignore`** (deviation b). `.graphifyignore` is not covered by `paths-ignore`, so that merge triggers one run, which finds `graph.json` unchanged and opens nothing. Documented in the runbook. Only occurs when the workflow wrote the file; the skill's install PR adds it beforehand. | Minor | Intended | Codebase (`on.push.paths-ignore`); runbook "Run CI on a graph PR" |
| D-4 | **`on.push.branches` hard-coded to `main`** (deviation d). GitHub `on:` filters cannot reference the default branch. Skill step 2 tells the installer to edit it, and the guard step makes a wrong value safe. If not edited, the push trigger silently never fires on a non-`main` default branch (schedule and dispatch still work). | Minor | Intended | Codebase; skill step 2; template header comment |
| D-5 | **No-code detection keys on graphify's "graph is empty" message** (deviation e). Independently confirmed: exit 1, no `graph.json`, message printed. Fragile to a future graphify wording change; mitigated by the exact pin, the real-graphify test TC-217-15b, and runbook "Raise the pin" step 3. | Minor | Intended | Codebase (extract step); replay on an empty repo; runbook |
| D-8 | **RF-08 resolution** (deviation c): builds only from the default branch (other refs log a notice and do nothing) and closes an open `chore/graph-refresh` PR when `graph.json` matches the default branch again. Matches the test plan's suggested resolution and is tested. Neither behaviour is in spec §9 yet; the task list asks that the choice be recorded in the PR body (no PR exists yet). | Minor | Intended | Codebase (`guard`, `stale` steps); task list RF-08 notes; tests "RF-08: ..." |
| D-6 | **An open, unmerged graph PR is re-committed and force-pushed on every run with no code change.** The change check compares with the default branch, which lacks the PR's graph until merge, so every scheduled or dispatched run sees `changed=true`, rebuilds `chore/graph-refresh` and force-pushes a new commit (new SHA, identical graph). No second PR is opened, so AC-11 holds, but TC-217-17 expects "no new commit on `chore/graph-refresh`". Replay with real graphify, two runs, no code change, PR unmerged: `changed=true` both times, commits `986f642` then `643f295`. The behaviour follows spec §9 step 8 literally; the test plan expected otherwise. Side effect: weekly PR churn and notifications. | Minor | Undetermined | Replay; Test plan TC-217-17; Spec §9 steps 7–8; skill step 7 ("run it again and expect none" holds only as "no new PR") |
| D-7 | **Runbook says queued runs are "never cancelled".** With `cancel-in-progress: false`, GitHub keeps at most one pending run per group; a newer pending run cancels the older pending one. The outcome is still safe (latest wins, no race), but the wording is inaccurate. | Minor | Unintended | `docs/runbooks/runbook-refresh-dependency-graph.md` "How a run decides" (and consumer copy) |
| D-9 | **Write token available to third-party code.** `actions/checkout` persists the `contents: write` / `pull-requests: write` token in `.git/config`, and the job env sets `GH_TOKEN` for every step, including the graphify install and extraction (top-level pin only; transitive Python dependencies are unpinned). The workflow's own commands never target the default branch, but a compromised dependency could. Branch protection is the real control (AGENTS.md). Hardening: `persist-credentials: false` and pass the token only to the push/PR/close steps. | Minor | Undetermined | Codebase (checkout step, job `env`, `permissions`); Spec §9 Permissions ("used only on the PR branch") |

## 4. Security review (workflow)

- **Permissions:** `graph.yml` has exactly `contents: write`, `pull-requests: write` (workflow level); `graph-template.yml` has `contents: read`. No `secrets.*` beyond `github.token`; no LLM provider variables. See D-9 for token exposure to install/extract steps.
- **Default-branch push path:** none in workflow code. The only `git push` is `git push --force origin chore/graph-refresh`, reached only after the guard confirms the run is on the default branch and the branch is recreated with `checkout -B`. No `gh pr merge`.
- **Injection:** no `${{ }}` expression appears inside any `run:` script. `GITHUB_REF_NAME`, the default branch and step outputs reach scripts through `env:` and are quoted. `graph-template.yml` uses `${{ github.event.pull_request.number }}` only in the concurrency group. `pull_request` (not `pull_request_target`) means fork PRs get a read-only token.
- **Action pinning:** `uses:` are major tags (`@v4`, `@v5`), matching the repository's existing workflow templates; not SHA-pinned.

## 5. Edge-case and randomized test outcomes

Test plan `workstream/test-plan-prd-repo-knowledge-views-waves-a-b.md` v1.1, TC-217-01…31.

- Run by this audit: the six story-related test files, 261 passed / 6 skipped with stub graphify; with real graphify 0.9.120 installed in a scratch venv and `GRAPH_FIXTURE_REQUIRE_GRAPHIFY=1`, `graph-workflow.test.ts` 17/17 passed, including TC-217-29 (two clean runs, `graph.json` sha256 `e6e5a9b2…` both times). The local venv used Python 3.13; the workflow and CI job pin 3.12.
- Edge matrix: existing `.graphifyignore` preserved (pass); open PR updated, not duplicated (pass); zero code files (pass, real graphify); SQL parsed (pass); first run with no `docs/graph/` (pass); report-only churn (pass); ignore-only change (pass); non-default ref (pass); stale PR closed (pass).
- Not covered by tests: graphify non-zero exit under GitHub's real default shell (D-2); repeated run with an unmerged PR (D-6, replayed manually); TC-217-16/17/18/28/31 remain manual (task 2.18).
- No randomized tests are in scope for S-217.

**Quality gates (this environment):** `lint` 0, `typecheck` 0, `format:check` 0. `test`: 5 failures (bootstrap `doctor` ×2, `checks-run` "clean tree" staleness, two not-writable-path tests); the same 5 fail on a `git archive` snapshot of the base branch here (root user, current date), and the diff touches no `core/` or `bin/` file, so none is attributable. `audit`: only GHSA-ghv9-86vm-4v8m (baseline); no dependency changes.

**Documentation structure:** `checkDocsStructure(/home/user/dev-tasks)` → 0 failures, 0 staleness findings. The runbook name matches `^runbook-[a-z0-9]+(-[a-z0-9]+)+\.md$`, and TC-217-30 proves the check fails for `graph-workflow.md`.

**Vocabulary conformance:** `checkExportedIdentifiers` on the added lines of `git diff claude/happy-mccarthy-xqdrco...HEAD` against `docs/domain/ubiquitous-language.md` → no hits. Advisory and non-blocking (D-63).

**Runbook coverage (FR-49a / FR-49b):** both the new `templates/workflows/graph.yml` and `.github/workflows/graph-template.yml` are documented by `docs/runbooks/runbook-refresh-dependency-graph.md` in the same branch (frontmatter `related` names both; "Maintaining the template in dev-tasks" covers the fixture check). No finding.

**Roadmap mismatch:** not triggered. S-217 does not complete Wave A (S-218, #366, is still open), and this is a story audit. No wave issue was named (task list: "Wave issue: none"); the comparison was not run.

**Skill procedure vs template:** consistent. Skill names the same pin, PR title, branch, `graph.json`-only rule, default-branch-only push, `on.push.branches` edit, write-if-absent `.graphifyignore`, `graphify-out/` in `.gitignore`, consumer runbook name, and draft PR. Skill step 7's "run it again and expect none" is true only as "no new PR" (D-6).

## 6. Recommendations

| Drift | Next step |
| ----- | --------- |
| D-2 | `developer`: add `defaults: run: shell: bash` to `graph.yml` (gives `-eo pipefail`), or `set -o pipefail` in the extract step, or read `${PIPESTATUS[0]}`. Make the harness run steps the way GitHub does for the template's actual `shell` setting, and add a unit assertion that the shell setting is present. |
| D-1 | `product-engineer`: write back to spec §9 step 7 and the Determinism line (compare ignoring `built_at_commit`; D-31 is per checkout). No code change. |
| D-3 | No action needed (documented). |
| D-4 | No action needed (platform limit; skill step 2 covers it). |
| D-5 | No action needed (pin, test and runbook cover it). |
| D-8 | `product-engineer`: add the default-branch-only rule and stale-PR closing to spec §9; `developer`: record the RF-08 choice in the PR body as the task list asks. |
| D-6 | `product-engineer`: decide whether TC-217-17's "no new commit" is required. If yes, `developer` can skip the push when the open PR branch's `graph.json` equals the new one (ignoring `built_at_commit`); if no, amend TC-217-17 and skill step 7 wording. |
| D-7 | `technical-writer` / `developer`: reword to "at most one run waits; a newer waiting run replaces an older waiting one; a running run is never cancelled", in both runbook copies. |
| D-9 | `developer` (optional hardening): `persist-credentials: false` on checkout, pass `GH_TOKEN` and push credentials only to the `stale`, `commit` and `pr` steps. |

---

## Re-audit (1cc89c7)

**Fidelity: High** | **Highest drift impact: Minor** | Scope: delta `git diff b5f6802..1cc89c7` (commits `8781267` tests, `57d8648` fix, `1cc89c7` runbooks); task-list items 2.24–2.27.

| Changelog | Date       | Summary                                                 | Author   |
| --------- | ---------- | ------------------------------------------------------- | -------- |
| 1.1       | 2026-12-02 | Delta re-audit of D-2, D-6, D-7, D-9 at head `1cc89c7` | verifier |

### What changed and why (plain language)

The developer fixed the four follow-ups. The automation now stops with an error when graphify crashes, instead of possibly proposing a half-built map. While a map proposal waits for review, runs with no code change no longer add a new commit to it. The guide now describes correctly what happens when several runs are queued. The write permission the automation needs is now handed only to the steps that talk to GitHub, never to the graphify tool. Four small, non-blocking follow-ups remain, listed below.

### Status of earlier findings

| ID | Status | Evidence |
| -- | ------ | -------- |
| D-2 (Major) | **Resolved** | `defaults.run.shell: bash` at workflow level (gives `-eo pipefail`); no step sets `shell:` (grep, plus unit test "D-2"). The harness now resolves the shell the way GitHub does (step → job → workflow default; none → `bash -e`) and runs the block from a script file. Mutation check: removing the `defaults` block on an `git archive` copy of `1cc89c7` makes "fails the run when graphify exits non-zero after writing a graph" and the unit "D-2" test fail (2 failed); with the block they pass. Remaining pipes: `printf … \| base64` inside an assignment fails the step under pipefail; `gh … --jq` in `$(…)` assignments fail the step. Process substitutions in the `check`/`commit` comparisons still lose `jq`'s exit code (N-1). |
| D-6 (Minor) | **Resolved** | The `commit` step fetches `chore/graph-refresh` and, when its `graph.json` equals the new one (ignoring `built_at_commit`), sets `pushed=false` and exits before `checkout -B`/push. Tests: TC-217-17 stub and real graphify (branch ref unchanged, no PR created with `openPr: "5"`); closed-but-unmerged branch with the same graph: no push, one PR created again. Runbook step 5 and the "empty commit for CI" note updated to match. |
| D-7 (Minor) | **Resolved** | Both runbook copies now say: a running run is never cancelled, at most one run waits, a newer queued run cancels the waiting one. That matches GitHub's concurrency semantics with `cancel-in-progress: false`. The shared sections of the two copies are identical (`graph-runbook.test.ts` parity passes). |
| D-9 (Minor) | **Resolved**, with two hardening notes (N-3, N-4) | `actions/checkout` has `persist-credentials: false`; `GH_TOKEN` is gone from job env and set only on `guard`, `stale`, `commit`, `pr` (unit test asserts exactly those four); no `GITHUB_TOKEN:`; install/ignore/extract/cluster/copy/check never reference a token; the stub graphify sees no token, every `gh` call does. The push authenticates through `GIT_CONFIG_COUNT/KEY_0/VALUE_0` exported inside the `commit` step only. `printf` is a bash builtin and `base64` reads stdin, so the token is not in any process argv. No `set -x`; `git fetch` stderr goes to `/dev/null`; `git push` errors do not print the extraheader. |

### Leak assessment for `GIT_CONFIG_VALUE_0`

The variable holds `AUTHORIZATION: basic <base64(x-access-token:TOKEN)>`. GitHub masks the raw `github.token` value in logs, but **not its base64 form**. Today nothing prints it: there is no `set -x`, no `env` dump, and git redacts `Authorization` in `GIT_TRACE_CURL` output by default. The exposure is latent. A maintainer who adds `set -x` to debug the step, or runs `env`, would print the encoded token unmasked. `actions/checkout` registers the encoded value with `core.setSecret` for exactly this reason. Classified as N-3 (Minor).

### New findings introduced by the rework

All are non-blocking and route to `product-engineer`'s `activity-drift-reconciliation`.

| ID | Description | Impact | Intent | Next step |
| -- | ----------- | ------ | ------ | --------- |
| N-1 | Graph comparisons use process substitution (`cmp -s <(… \| jq …) <(jq …)`), whose exit codes `pipefail` does not see. If `jq` failed on both sides (e.g. missing), both streams are empty and compare equal: the `check` step says `changed=false`, and the new skip in `commit` says `pushed=false`. Both fail silent rather than loud. `jq` ships on `ubuntu-latest`, so the risk is low. The pattern existed in `check` and the rework copied it into `commit`. | Minor | Unintended | `developer`: normalise into temp files (`jq … > a && jq … > b && cmp -s a b`) so a `jq` failure fails the step. |
| N-2 | When the remote `chore/graph-refresh` head already carries the new graph, no PR is open, and that head is already in the default branch's history, the PR step's `gh pr create` would fail with "No commits between …". This happens when a graph PR was merged with a merge commit or fast-forward, its branch was not deleted, and the default branch's `docs/graph/graph.json` was later removed or edited by hand. The run goes red; nothing is pushed to the default branch. Narrow path, not reachable in normal operation. | Minor | Undetermined | `developer` (optional): skip reuse when `git merge-base --is-ancestor FETCH_HEAD HEAD`, or treat that case as a change. |
| N-3 | The base64-encoded token in `GIT_CONFIG_VALUE_0` is not registered as a secret, so GitHub would not mask it if a future `set -x`/`env` printed it. | Minor | Unintended | `developer`: `echo "::add-mask::$(printf 'x-access-token:%s' "$GH_TOKEN" \| base64 -w0)"` (or mask the computed value) before exporting. |
| N-4 | The extraheader key is hard-coded to `http.https://github.com/.extraheader`. On GitHub Enterprise Server (`GITHUB_SERVER_URL` ≠ `https://github.com`) the header is not sent and the fetch and push fail. The pre-rework version, which used checkout's persisted credentials, worked there. Fine for github.com, which is the stated target. | Minor | Undetermined | `developer`: key on `"http.${GITHUB_SERVER_URL}/.extraheader"`; adjust the unit regex. `product-engineer`: confirm whether GHES is in scope. |

### Evidence re-run at `1cc89c7`

- Story tests (stub graphify): 5 files, 233 passed / 7 skipped.
- `test/integration/graph-workflow.test.ts` with real graphify 0.9.120 (`/tmp/claude-0/-home-user/b8589905-ff70-5fbc-897c-45a8ca256c8e/scratchpad/gvenv`, Python 3.13) and `GRAPH_FIXTURE_REQUIRE_GRAPHIFY=1`: 21/21 passed. TC-217-29 printed identical sha256 for both runs.
- `actionlint` 1.7.12 on `templates/workflows/graph.yml` and `.github/workflows/graph-template.yml`: 0 findings.
- `core/checks/run.ts` exit 0. `lint`, `typecheck` and `format:check` exit 0.
- Mutation check for D-2 as above (fails without the fix).
- Unchanged from the first audit: D-1, D-3, D-4, D-5 and D-8 (Minor, Intended; spec §9 write-back still pending for D-1 and D-8; the RF-08 choice still to be recorded in the PR body). Docs-structure, vocabulary, runbook-coverage and roadmap results are unchanged (no new docs files; the runbook rows and names are unchanged).
