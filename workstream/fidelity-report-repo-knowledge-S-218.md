# Fidelity Report: S-218 (llipe/dev-tasks#366)

**Fidelity: High** | **Highest drift impact: Minor** | Scope: story S-218, `git diff claude/happy-mccarthy-xqdrco..story/S-218-technical-writer-ownership` (head `a3a8812`), no PR open yet. Includes the Wave A rollup (S-216 to S-218, `b6e875d..a3a8812`).

All drift below is **advisory and non-blocking** to PR readiness and issue completion. It routes to `product-engineer`'s `activity-drift-reconciliation`.

## Changelog

| Version | Date       | Change                                        | Author   |
| ------- | ---------- | --------------------------------------------- | -------- |
| 1.0     | 2026-12-02 | Audit Mode run for S-218 (#366) + Wave A rollup | verifier |

## What changed and why (plain language)

The documentation agent now has written responsibility for each repository's field guide and for the automation that keeps a code map current. The same paragraph appears in the agent's instructions for all three supported AI tools, and it names the three procedures the new "repo-knowledge" instructions contain. The Kiro version of the agent was also given access to its instruction library, which it previously lacked, so it can actually find those procedures. The project's registries (the agent and skill lists, the README and the change log) now list the new instructions with the documentation agent as their only user, and the system overview's count of skills was corrected to twenty-eight. The change log entry covers all three Wave A stories, but it does not mention the fixes made to the graph automation during review, the Kiro access fix, or the new internal check that tests the graph automation.

## Per-AC Results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| AC-1 | `technical-writer` on `.claude/`, `.github/`, `.kiro/` names field-guide creation and refresh and references `repo-knowledge` (FR-26, D-10) | Identical section "Field Guides and Dependency Graph (repo-knowledge)" in all three; procedure names match the skill headings verbatim ("Create a field guide", "Refresh a field guide (full or targeted)", "Install the graph workflow"); starter-kit paths `templates/workflows/graph.yml` → `.github/workflows/graph.yml`, `.graphifyignore`, `runbook-refresh-dependency-graph.md` match skill Starter Kit and procedure steps 2, 3, 5; ownership/"MAY report stale, only you edit" matches skill §Ownership and D-10. Kiro frontmatter gains `skill://.kiro/skills/**/SKILL.md`, matching the other eight Kiro agents | Tasks 3.1, 3.4 `[x]` | `technical-writer-repo-knowledge-parity.test.ts` (13 pass): TC-218-01, TC-218-02 (byte-identical section), Kiro resource | Pass (drift D-3 wording) |
| AC-2 | `AGENTS.md` + template list `repo-knowledge` with consumer `technical-writer`; `CLAUDE.md` + template mention it (FR-22) | Rows added in `AGENTS.md`, `AGENTS.md.template`, `README.md`; skills sentence in `CLAUDE.md` and `CLAUDE.md.template`. Only consumer is `technical-writer`; `deploy-ops` row unchanged (D-12) | Tasks 3.2, 3.5 `[x]` | TC-218-03/04/05 pass; `root-doc-template-parity.test.ts` (8) pass | Pass |
| AC-3 | CHANGELOG entry | `## [Unreleased]` with Added (skill, starter kit, `graph.yml` + `graphifyignore`, runbook) and Changed (agent ownership, registries). Pin `0.9.120`, code-only mode, tests/fixtures exclusion all accurate | Tasks 3.3, 3.6 `[x]` | TC-218-06 pass | Pass with drift (D-1, D-2) |
| AC-4 | `validate` passes, incl. registry consistency | typecheck, lint (eslint + `core/checks/run.ts`), format:check exit 0. `vitest`: 3563 pass / 5 fail / 9 skip; all 5 failures are outside the diff (see D-5). Story-relevant suites pass: `infra-engineer-parity` (171), `skill-parity-repo-knowledge` (60), `graph-runbook` (20), `graph-workflow-template` (41), `graph-workflow` integration (21, 7 skipped), `technical-writer-repo-knowledge-parity` (13), `root-doc-template-parity` (8) | Tasks 3.7, 3.9 `[x]` | `pnpm run validate` exit 1 on baseline-only failures | Pass (not attributable failures noted, D-5) |

**Skill count.** Distinct skill directories: `.claude/skills` 30 (includes `plan`, `implement`, `parallel-lanes`), `.github/skills` 27, `.kiro/skills` 27; union minus `plan`/`implement` = 28. `AGENTS.md` lists 18 activity + 10 operational = 28. "twenty-eight skills (twenty-seven on every platform ... plus the Claude Code-only `parallel-lanes`)" is correct. The previous "twenty-six" was already stale before Wave A (it omitted `parallel-lanes`, adopted in #345); the rewritten test now derives the number from disk, so it cannot drift silently again.

**Templates vs repo copies.** `AGENTS.md`/template rows and `CLAUDE.md`/template sentences carry the same added text. The three `repo-knowledge` SKILL.md files are byte-identical. `docs/runbooks/runbook-refresh-dependency-graph.md` differs from `templates/repo-knowledge/runbook-refresh-dependency-graph.md` only by the dev-tasks-only frontmatter, intro and "Maintaining the template in dev-tasks" section, by design (enforced by `graph-runbook.test.ts`).

## Drift Catalog

| ID | Description | Impact | Intent | Evidence | Blocking |
| -- | ----------- | ------ | ------ | -------- | -------- |
| D-1 | CHANGELOG `graph.yml` bullet says only "refreshes `docs/graph/` ... and proposes every change as a pull request". It does not describe the behaviour the S-217 rework established: builds only from the default branch; change check ignores graphify's `built_at_commit`; no push when the open PR branch already holds the same graph; write token not persisted by checkout and given only to the `guard`/`stale`/`commit`/`pr` steps; `pipefail` via `defaults.run.shell: bash`. It also omits the new dev-tasks CI workflow `.github/workflows/graph-template.yml` ("Graph template" fixture check). Not wrong, but incomplete as a record of what Wave A delivers. | Minor | Undetermined | CHANGELOG.md; `templates/workflows/graph.yml` lines 33-36, 52-56, 156-178, 199-226; merge `6391fa9` stat | Non-blocking |
| D-2 | CHANGELOG "Changed" line omits two S-218 changes: the Kiro `technical-writer` now loads `skill://.kiro/skills/**/SKILL.md` (without it the Kiro agent could not reach `repo-knowledge`), and the `docs/system-overview.md` skill count correction to twenty-eight. | Minor | Unintended | Diff of `.kiro/agents/technical-writer.md`, `docs/system-overview.md` | Non-blocking |
| D-3 | Agent section says "Every change made through the skill passes the skill's pre-PR verification". The skill's "Pre-PR Verification" section is field-guide specific (Playwright, 390 px, static scan); the graph procedure uses its own step 6 "Check before the PR" (`actionlint`, local reproduce). Read literally, the agent text over-applies the field-guide check to the graph install. | Minor | Unintended | `.claude/agents/technical-writer.md` section; SKILL.md §Pre-PR Verification vs §Install the graph workflow step 6 | Non-blocking |
| D-4 | The rewritten count test converts a number to words only for 20-49; outside that range the message would read "undefined… skills". Fine for today's 28. | Minor | Intended | `test/unit/infra-engineer-parity.test.ts` | Non-blocking |
| D-5 | `validate` exits 1: 5 failing tests, not the 3 stated as baseline. None touch S-218 files. 2 × `bootstrap-commands` doctor (exit 11; this container runs Node 22, `engines` wants ≥24), 2 × unwritable-path tests (running as root), 1 × `checks-run.test.ts` "exits 0 on a clean tree" — a date time bomb: fixture runbooks carry `last_verified: 2026-09-01`, which crossed the 90-day staleness line on 2026-11-30, so this one will fail on every branch and in CI, not just here. | Minor | Undetermined | validate log; `test/fixtures/docs-structure/*/docs/runbooks/runbook-deploy-thing.md` | Non-blocking (not attributable to S-218) |

## Edge-case and Other Outcomes

- **TC-218-08 terminology (advisory):** no D-16 forbidden synonym in the new agent section (test passes; manual read concurs).
- **Documentation structure:** `tsx core/checks/run.ts` on the delivered tree → exit 0, no failures, no staleness.
- **Vocabulary conformance:** `checkExportedIdentifiers` on the added lines of `git diff claude/happy-mccarthy-xqdrco...story/S-218-technical-writer-ownership` against `docs/domain/ubiquitous-language.md` → no hits. Advisory (D-63).
- **Runbook coverage (FR-49b):** not triggered. S-218's tasks are docs and registry edits, no configuration/tooling steps. At wave level, `graph.yml` and `graph-template.yml` shipped with `runbook-refresh-dependency-graph.md` in the same story (S-217).
- **Out-of-scope observation:** `CLAUDE.md.template` still lists `activity-contract-validation` (retired per ADR-007) while `CLAUDE.md` does not. Pre-existing; not introduced by this diff.
- No randomized tests in scope.

## Wave A Rollup (S-216 to S-218, `b6e875d..a3a8812`)

Commits read: S-216 `ed8d71a`, `8e19091`, merge `c0920a1`; S-217 `5c0bea8` .. `1cc89c7`, merge `6391fa9`; S-218 `3deb2f5`, `6574006`, `a3a8812`. Prior reports: S-216 High/Minor (DR-01..DR-04), S-217 High/Minor after rework (D-2, D-6, D-7, D-9 resolved; D-1, D-3, D-4, D-5, D-8, N-1..N-4 open, Minor).

Consistency checks that hold: skill procedure names = agent text; skill Starter Kit table = files in `templates/repo-knowledge/` and `templates/workflows/graph.yml`; skill step 5 runbook name = repo runbook = template runbook = system-overview reference; skill intro (one PR from `chore/graph-refresh`, only when `graph.json` changed) = `graph.yml` = runbook; ownership text in skill §Ownership = agent section on all three platforms; `deploy-ops` not widened (D-12); registries list one consumer everywhere.

| ID | Finding | Impact | Intent | Route |
| -- | ------- | ------ | ------ | ----- |
| R-1 | Skill "Refresh a field guide" step 4 says "split the reading across parallel workers" for a full refresh. The Claude `technical-writer` subagent cannot spawn workers (flat hierarchy, CLAUDE.md); only the `/technical-writer` main-thread command can. The S-218 agent text does not qualify this. | Minor | Undetermined | `product-engineer`: add "when running in the main thread; otherwise read sequentially" to the skill, or accept |
| R-2 | CHANGELOG under-describes S-217 as delivered (D-1) and omits the Kiro resource fix (D-2); skill, runbook and template themselves agree with each other. | Minor | Undetermined | `developer`: extend the Unreleased entry |
| R-3 | Agent text "the skill's pre-PR verification" vs the skill's two distinct check sections (D-3). | Minor | Unintended | `developer`: reword to "the procedure's pre-PR checks" |
| R-4 | Spec write-backs still pending from S-217 (D-1 `built_at_commit` comparison, D-8 default-branch-only and stale-PR close) and S-216 (DR-02 path-length limits). The skill/workflow/runbook encode the decisions; the spec does not yet. | Minor | Intended | `product-engineer`: `activity-drift-reconciliation` |
| R-5 | S-217 hardening notes N-3 (base64 token in `GIT_CONFIG_VALUE_0` not `::add-mask::`ed; no `add-mask` in `graph.yml`) and N-4 (extraheader hard-coded to github.com, breaks GHES) remain open. | Minor | Undetermined | `developer` (optional) |
| R-6 | **Roadmap mismatch** (trigger 4). Comparison: no wave issue (task list "Wave issue: none"); fallback used. #364, #365, #366 all `open`; no PR exists (none for any story branch; S-216/S-217 merged only into local integration branch `claude/happy-mccarthy-xqdrco`). The Wave A row in `/home/user/dev-tasks-agent-fleet/docs/roadmap.md` reads `Not started` with "Entire wave" missing and "milestone not yet created", which contradicts three implemented and audited stories. The row should move to **`In progress`** (not `Done`: no story PR merged, issues open, consolidated PR to `main` not opened), with "What's missing" = consolidated PR + issue closure + spec write-backs (R-4). | Minor | Unintended | `product-engineer` / `planner` (row edit in the consolidated PR) |

## Recommendations

| ID | Next step | Owner |
| -- | --------- | ----- |
| D-1 | Add one clause to the `graph.yml` bullet (default branch only; change check ignores `built_at_commit`; no-op runs push nothing; token only on gh/push steps; fails on graphify error) and a `ci(graph)` bullet for `.github/workflows/graph-template.yml` | `developer` |
| D-2 | Add "Kiro `technical-writer` loads the Kiro skills" and the skill-count correction to the Changed line | `developer` |
| D-3 | Reword the agent sentence on all three platforms (parity test will hold them together) | `developer` |
| D-4 | No action needed | — |
| D-5 | Fix the date time bomb: compute fixture `last_verified` relative to now, or inject a clock into the check; record Node ≥24 for the doctor tests | `developer` / `housekeeping` |
| R-1..R-5 | As in the rollup table | as listed |
| R-6 | Move the Wave A row to `In progress` now; `Done` only after the consolidated PR merges and #364-#366 close | `product-engineer` / `planner` |
