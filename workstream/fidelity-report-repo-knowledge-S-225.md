# Fidelity Report — S-225 Repository page, tabs and Agent activity

**Fidelity: High** · **Highest drift impact: Minor** · **Merge blocked: no** · **Evidence status: incomplete for AC10 (E2E not executed) and TC-225-09 (Layer 2.5 not executed)**

Scope: Story S-225 (llipe/dev-tasks-agent-fleet#519), branch `story/S-225-repository-page` (c3acced, 1079254, 32abbfd, 629eb46, b7ce4a8) against `claude/happy-mccarthy-xqdrco`. Audited 2026-12-02 by `verifier` (Audit Mode).

## Changelog

| Version | Date       | Summary                 | Author   |
| ------- | ---------- | ----------------------- | -------- |
| 1.0     | 2026-12-02 | Initial audit of S-225. | verifier |

## Sources

- Story S-225, `workstream/user-stories-prd-repo-knowledge-views.md` (v1.5)
- Spec `workstream/specification-prd-repo-knowledge-views.md` v1.4: §8.4, §10, §11
- PRD `docs/requirements/prd-repo-knowledge-views.md`: FR-1, FR-2, FR-3, FR-4, FR-10
- Decisions D-05, D-21, D-28, D-30, D-35, DF-17, DF-23, DF-24, DF-25
- Test plan and traceability matrix `workstream/{test-plan,traceability-matrix}-prd-repo-knowledge-views-waves-a-b.md` (TC-225-01…26, RT-08, E2E-B-03, -05…-09)
- Task list `workstream/tasks-prd-repo-knowledge-views-wave-b-plan.md` §7.0
- `/DESIGN.md` v1.15 (§3.11, §3.12, §5.6.1)

## Human-readable summary

Each repository in the panel now has its own page. From the Repositories list, clicking a repository's name opens a page with three tabs: Field guide, Dependency graph and Agent activity. The chosen tab is kept in the address bar, so a reload or a shared link opens the same tab.

Agent activity lists the most recent runs against that repository from every agent, with a link to the full list when there are more than 25. Below it sits a card saying workflow telemetry is not collected yet. The two other tabs show a "viewer not available yet" notice for now, because the guide and graph viewers arrive in the next wave. If GitHub or the panel's credentials fail, those two tabs say so and offer Retry, while Agent activity keeps working.

Unknown, malformed and archived repository addresses show "not found". A repository that is switched off but not archived still opens normally.

What was not proven here: the browser-level end-to-end checks and one database check (that the activity list never shows another repository's runs) could not run in this environment. The code was read directly and the filter is correct, but those tests first run in CI only when a pull request targets `main` or an `integration/**` branch.

## Per-AC results

| AC | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| AC1 | Name cell links `/repositories/{id}`; Sidebar active on `/repositories/*` | `RepositoryTable.tsx` (`<Link href=/repositories/${row.id}>`, Archive in own cell); `Sidebar.tsx` prefix `/repositories/` | 7.7 | TC-225-01, -02 pass (`RepositoryTable.test.tsx`, `Sidebar.test.tsx`) | Pass |
| AC2 | Non-UUID, unknown, archived → `notFound()` | `page.tsx`: `REPOSITORY_ID_RE` before `createServerClient`; `row === null \|\| archived_at !== null` → `notFound()` before any reader or runs call | 7.2, 7.11 | TC-225-03, -04, -05, -26 pass; seven injected ids rejected with no I/O | Pass |
| AC3 | Shared `Tabs`, arrow keys, `aria-selected`; `?tab=`, default/fallback `guide` | `Tabs.tsx` (ArrowLeft/Right wrap, Home/End, roving tabindex, aria-controls); `repository-tab.ts` exact-match parser; `RepositoryTabs.tsx` `history.replaceState` | 7.3, 7.12 | TC-225-06, -07 pass; RT-08 (seed 519001) pass; manual TC-225-20 developer-attested | Pass (see DR-03, DR-05) |
| AC4 | Agent activity via `getFilteredRuns({repositoryId})`, `RunHistoryRow`, `showAgentColumn` | `loadActivity`: `agentSlug: null`, `repositoryId: row.id`, page size 25; `RunHistoryTable showAgentColumn`; query `.eq("repository_id", id)` on `v_runs` | 7.6, 7.13 | TC-225-08, -10 pass; TC-225-09 (L2.5) **not executed** (skipped, no Docker); static verification below | Pass (static + L2); L2.5 unverified (see DR-04) |
| AC5 | Unlinked telemetry placeholder, exact text | `TELEMETRY_PLACEHOLDER` constant, no anchor in card | 7.6, 7.14 | TC-225-11, -25 pass | Pass |
| AC6 | `ArtifactState` variants incl. not-present link and error Retry | `ArtifactState.tsx` five FR-10 variants + `pending`; error `role=alert` + `router.refresh()`; not-present `role=status` + skill URL | 7.4, 7.6a, 7.15 | TC-225-12, -13 pass; CT-04 mapping pass (`artifact-state.test.ts`) | Pass (see DR-02) |
| AC7 | Field guide and Graph render placeholder `ArtifactState` | `loadArtifactStates` → `pending` / `not-present` / `error` | 7.16 | TC-225-14, -17 pass; TC-225-18 adapted | Pass (see DR-01) |
| AC8 | Breadcrumb; inline `force-dynamic` | `page.tsx` breadcrumb nav; inline `dynamic`, `revalidate`, `fetchCache` | 7.17 | TC-225-15, -16 pass | Pass |
| AC9 | Disabled, not archived, renders normally (DF-24) | Only `archived_at` gates `notFound()`; stat line shows `disabled` | 7.6a | TC-225-24 pass | Pass |
| AC10 | Wave B E2E (404s, tab URL state) under `test:e2e`, no GitHub stub | `tests/e2e/repository-wave-b.spec.ts`: E2E-B-03, -05…-09, F-08; picked up by `playwright.config.ts` `testMatch` | 7.8a | **Not executed** here (no Docker/Supabase CLI). Not counted as covered. | Unverified |

### Priority probe — cross-repository data exposure (QA risk #2)

- `getFilteredRuns` → `applyRunFilterClauses` applies `q.eq("repository_id", filter.repositoryId)` when non-null. PostgREST renders this as `repository_id=eq.<uuid>`, i.e. SQL `repository_id = $1`. A NULL `repository_id` never satisfies `=`, and another repository's id never equals the bound value. The view `v_runs` (initial schema, never redefined) selects `r.*` from `runs`, so the column is the run's own `repository_id`, not a joined value.
- The value bound is `row.id` from the database lookup, itself reached only after the UUID regex. User input never reaches the filter.
- Provenance: the filter is **pre-existing** (S-143, commit 10d9978, #216) and already used by `/runs?repo=` with `agentSlug: null`. Earlier Layer 2.5 tests in `filtered-runs.test.ts` exercised `repositoryId` only **combined with** an `agentSlug` (repo A vs decoy repo B). The repository-only shape with a null-`repository_id` decoy and two agents is **new** in this story (TC-225-09) and has not executed.
- Static verdict: the filter is strict. Residual risk is limited to the unexecuted L2.5 confirmation.

### Other probes

- **Non-UUID before I/O:** confirmed in code and by TC-225-03 plus seven injection vectors (newline, leading space, `%00`, traversal, SQL quote, non-hex, braces). The JS regex has no `m` flag, so a trailing newline fails.
- **Archived / disabled:** archived (including archived + disabled) → 404 with no reader or runs call; disabled-not-archived renders and performs every read (TC-225-24, -26).
- **`?tab` injection:** exact-match allowlist; the server never echoes the value; the client writes only allowlisted ids. Tests cover `"><script>`, `javascript:`, NUL, trailing space and repeated keys.
- **Error state leakage:** `artifactErrorCode` returns only the typed `code` of known error classes (union-typed codes, ADR-009), else `KNOWLEDGE_INTERNAL`; messages are never rendered. The client `ArtifactState` receives `variant`, `code`, `path`, `artifact`, `sha` only. TC-225-19 sentinel scan (token, ARN, installation id) passes over HTML and element props.
- **External links:** PR links use `target=_blank rel="noopener noreferrer"` and only well-formed `https:` URLs (pre-existing `isSafeArtifactUrl`); the skill link uses `rel="noreferrer"`, which implies `noopener` in current browsers (informational, no action).
- **Hidden panels:** all three panels are server-rendered on every request; hidden ones carry `hidden`. Same user, so no exposure. Cost: every page load performs the HEAD/staleness GitHub reads and the runs read regardless of tab (HEAD is cached 60 s, staleness per SHA). Recorded as DR-05.
- **Auth:** `/repositories/*` is a gated UI route under `classifyRoute`'s default (`ui`); the page itself adds no session check, consistent with other panel pages.
- **TC-225-23:** no new migration in the diff.
- **TC-225-22 (DESIGN.md review):** §3.11 Tabs, §3.12 ArtifactState, §5.6.1 page layout added; every `var(--…)` used in the new CSS is an existing token; no raw hex, `rgb()` or light-theme values in the diff. Pass.

## Drift catalog

All drift items are **non-blocking** to PR readiness and issue completion. They route to `product-engineer`'s `activity-drift-reconciliation`.

| ID | Drift | Impact | Intent | Evidence | Routing |
| --- | --- | --- | --- | --- | --- |
| DR-01 | TC-225-18 / spec §11 say HEAD and staleness start in parallel; S-221's `staleness(repo, headSha)` needs the HEAD SHA, so the page runs HEAD ∥ runs and staleness after HEAD. | Minor | Intended | `reader.ts` signature; `page.tsx` `loadArtifactStates`; adapted test passes | product-engineer: amend spec §11 row "Page time" and TC-225-18 to "HEAD ∥ runs; staleness after HEAD" |
| DR-02 | Sixth `ArtifactState` variant `pending` beyond FR-10's five, for the Wave B placeholder (AC7). | Minor | Intended | `artifact-state.ts`, DESIGN.md §3.12 ("S-226/S-227 remove it") | product-engineer: add an S-226/S-227 task to remove `pending` (or record it as kept) |
| DR-03 | `CadencePicker` was not migrated onto the shared `Tabs`; spec says `Tabs` is "extracted from" it. Two tablist implementations remain. DESIGN.md §3.11 records why (segmented choice control, no panels). | Minor | Intended | `Tabs.tsx`; DESIGN.md §3.11 last paragraph | product-engineer: confirm, or open a follow-up refactor issue |
| DR-04 | Activity tab shows the newest 25 runs plus "View all {n} runs in All runs" → `/runs?repo=<id>`; story says "lists that repository's runs" without a bound. | Minor | Intended | `ACTIVITY_PAGE_SIZE = 25`; `serializeRunFilter`; test pins href | product-engineer: record the cap in spec §10 |
| DR-05 | Tab switching uses `history.replaceState` with every panel server-rendered and hidden, so each load performs all reads whatever the tab. Satisfies FR-2 (URL state, reload keeps tab). | Minor | Intended | `RepositoryTabs.tsx`, `Tabs.tsx` | product-engineer: note in spec §10/§11; revisit when S-226/S-227 make artifact tabs heavier |
| DR-06 | Run table has a 980 px floor and scrolls inside its own container at 1,024 px; page does not scroll sideways (D-35). | Minor | Intended | `page.module.css`, DESIGN.md §5.6.1, commit 32abbfd | No action needed |
| DR-07 | Test plan TC-225-21 still specifies a 390 px viewport; D-35/DF-25 moved the requirement to 1,024 px (story v1.4, spec v1.3). E2E-B-05 already checks 1,024 px. | Minor | Intended | test plan row TC-225-21 | product-engineer / verifier Design refresh: update TC-225-21 to 1,024 px |
| DR-08 | Verification gap: TC-225-09 (L2.5) and AC10 E2E have not executed anywhere, and CI does not trigger on `claude/happy-mccarthy-xqdrco` (see below). The planned integration branch name `integration/repo-knowledge-wave-b` would have triggered CI on push. | Minor (behavior statically correct) | Undetermined | `.github/workflows/ci.yml` `on:` filters | developer/planner: run CI before the consolidated PR is marked ready (open the PR to `main`, or push to an `integration/**` ref) |

## Edge-case and randomized test outcomes

- EC-04 (`?tab` domain): TC-225-07 + RT-08 (seed 519001, replay via `tests/component/tab-param.property.test.ts`) pass.
- EC-18 (credential failure before S-219): TC-225-17 pass; E2E-B-06 not executed.
- EC-21 (archived/unknown/disabled): TC-225-05, -24, -26 pass; E2E-B-09 not executed.
- Zero runs: TC-225-10 pass.

### Test runs (executed by this audit)

- S-225 suites (`vitest run` over the 10 S-225 files): 9 files passed, 1 skipped; **153 passed, 16 skipped** (the skipped file is `tests/integration/filtered-runs.test.ts`, skipped for lack of a local DB).
- `pnpm run validate` (panel: lint, format:check, typecheck, test, audit): **exit 0**; 149 files passed, 42 skipped; 2,720 tests passed, 377 skipped (all Layer 2.5 suites skip without Docker); audit reports no advisory at high or above.

### CI trigger (when the unrun tests first execute)

`.github/workflows/ci.yml` runs on `push` to `main` or `integration/**`, and on `pull_request` targeting `main` or `integration/**`. The `panel-quality` job (with `REQUIRE_LOCAL_DB=1`, `supabase start`, `test:coverage` incl. Layer 2.5, and `test:e2e`) has no further branch condition. Therefore:

- pushes to `claude/happy-mccarthy-xqdrco` or `story/S-225-repository-page`: **no CI run**;
- a PR from a story branch into `claude/happy-mccarthy-xqdrco`: **no CI run** (base not matched);
- first execution of TC-225-09 and `repository-wave-b.spec.ts`: when a PR from `claude/happy-mccarthy-xqdrco` (or any branch) **targets `main`** (or an `integration/**` branch), or a push lands on an `integration/**` branch. `deploy-panel.yml` runs only on `release: published`.

### Documentation structure

`checkDocsStructure` (from `llipe/dev-tasks` `core/checks`, run against this repository): 34 failures, 0 staleness findings, all in `docs/runbooks/` (9 `index-omits-file`, 13 `runbook-filename`, 12 `runbook-frontmatter`). All are pre-existing; this story touches no file under `docs/runbooks/`, and this repository's `lint` does not run that check. Advisory, routed to `technical-writer`.

### Vocabulary conformance

`checkExportedIdentifiers` over the diff's added lines with `docs/domain/ubiquitous-language.md`: **0 hits**.

### Runbook coverage and roadmap

- Runbook coverage: §7.0 has no configuration, environment, tooling, credential or data steps. No finding.
- Roadmap: S-225 does not complete Wave B (S-219 and S-223 are open), so no formal finding. Observation: the Wave B row in `docs/roadmap.md` reads `Not started` while S-220, S-221, S-222, S-224 and S-225 are delivered on the working branch; `planner` updates it in the consolidated PR.

## Recommendations

| Item | Next step |
| --- | --- |
| DR-01, DR-04, DR-05 | product-engineer: spec §10/§11 changelog entries |
| DR-02 | product-engineer: task in S-226/S-227 to remove `pending` |
| DR-03 | product-engineer: confirm or open a refactor issue |
| DR-06 | No action needed |
| DR-07 | product-engineer: refresh TC-225-21 in the test plan |
| DR-08 | planner/developer: get CI to run Layer 2.5 and E2E before the consolidated PR to `main` is marked ready |
| Docs structure | technical-writer: pre-existing runbook index, naming and frontmatter issues (separate issue) |
