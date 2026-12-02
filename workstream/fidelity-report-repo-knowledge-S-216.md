# Fidelity Report: S-216 (llipe/dev-tasks#364)

**Fidelity: High** | **Highest drift impact: Minor** | Scope: story S-216, `git diff claude/happy-mccarthy-xqdrco..story/S-216-repo-knowledge-skill` (base `b6e875d`, head `8e19091`), no PR open yet.

All drift below is **advisory and non-blocking** to PR readiness and issue completion. It routes to `product-engineer`'s `activity-drift-reconciliation`.

| Field          | Value                                                                                                     |
| -------------- | --------------------------------------------------------------------------------------------------------- |
| Mode           | Audit                                                                                                     |
| Audited        | 2026-12-02                                                                                                |
| Story          | S-216 (user stories v1.4)                                                                                 |
| Requirements   | PRD v1.4 FR-22 to FR-25; spec v1.3 (§6.1, §6.1.1, D-27 row); decisions D-02, D-10, D-23, D-27 (and D-34) |
| Test plan      | TC-216-01 to TC-216-18 (`workstream/test-plan-prd-repo-knowledge-views.md`)                               |
| Task list      | `dev-tasks/workstream/tasks-prd-repo-knowledge-views-wave-a-plan.md` section 1.x (all 17 boxes checked)   |
| Accepted scope | Registry rows and `technical-writer` wiring (S-218), graph-workflow procedure (S-217), GHSA-ghv9-86vm-4v8m |

## Summary (plain language)

This change adds a new instruction set, "repo-knowledge", that tells the documentation agent how to write and update a repository's visual field guide. It is the same text for all three supported AI tools. It sets the rules a guide must follow so the upcoming panel can show it safely. Examples: no live data loading, nothing outside the guide's own folder, and it must read well on a phone. It also includes two fill-in templates (a guide README and a ready-to-paste update prompt) that cover the agreed twelve sections. Both procedures end in a draft pull request, after a required browser check. Every acceptance criterion is met. The few differences are minor: a handful of deliberate tightenings, one small rule from the spec that was left out, and a note for the PR description.

## Per-AC Results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| AC-1 | Skill on `.claude/`, `.github/`, `.kiro/` with identical procedure content (FR-22) | Three `SKILL.md` files, 227 lines each; `diff` shows all three are byte-identical, frontmatter included (same `name`/`description` shape as `activity-refine`) | Task 1.7, 1.10 | `skill-parity-repo-knowledge.test.ts` TC-216-01/02/03 pass, including the negative comparator and the CRLF case | Pass |
| AC-2 | Contract: required index, optional pages/assets, README (map, prompt, stamp), page rules, no `fetch`/XHR, no out-of-folder reference (FR-23, D-23) | "Field-Guide Contract" section: Files table, Page rules, Allowed external hosts (5 hosts, equal to the D-23 CSP host set plus D-34 `'self'` fonts), Panel constraints (fetch, XHR, sendBeacon, WebSocket, EventSource; `../`, root-absolute, `file:`, `<base>`), riel `api.html` named as accepted incompatibility | Task 1.2, 1.11 | TC-216-04/05/06/07 and CT-01 (extension allowlist) pass | Pass (see DR-01, DR-02, DR-03) |
| AC-3 | Templates exist with 12-section default set and sources (FR-24, D-27) | `templates/repo-knowledge/field-guide-README.md` (section-to-source map 01 to 12, stamp line, `{{update-prompt}}` slot) and `field-guide-update-prompt.md` (same 12 rows with sources); "riel" appears only in an attribution comment; no TODO/XXX | Task 1.6, 1.12 | TC-216-08/09 pass | Pass |
| AC-4 | "Create" and "Refresh (full or targeted)" each end in a draft PR, never a direct push (FR-25) | Step 1 of each branches; final step `git push -u origin HEAD` + `gh pr create --draft`; "never push to the default branch and never merge". Refresh stamps and names targeted sections. Create runs `mkdir -p` (no `docs/` edge case); refresh edits in place and keeps unrelated files (existing-guide edge case) | Task 1.3, 1.4, 1.9, 1.13 | TC-216-10/11/17 pass (the unit test asserts the edge-case wording); scan finds no `push … main`, `HEAD:main` or `--force` | Pass |
| AC-5 | Mandatory pre-PR verification: local serve + Playwright, no console errors, no 390 px sideways scroll, no `fetch`/XHR, no out-of-folder reference (D-27) | Step 7 (create) / 8 (refresh) precede the PR step; "Pre-PR Verification" section has a static scan plus a runnable Playwright script (light and dark, 390 px overflow, scripted-connection and host checks, HTTP >= 400) | Task 1.5, 1.14 | TC-216-12 passes | Pass (see DR-04) |
| AC-6 | Manifest lists skill and templates; `validate` and install-parity pass (AC-10) | Skill reaches all three platforms through the existing `.claude/skills`, `.github/skills`, `.kiro/skills` managed paths; new `templates/repo-knowledge` entry; `templates/` already ships in the package `files`; install never copies templates into the consumer | Task 1.8, 1.15 | TC-216-13 pass; install-parity TC-216-14 (empty repo, no `docs/field-guide` created) and TC-216-15 (existing guide byte-unchanged, second `update` idempotent) pass. `lint`, `format:check`, `typecheck` exit 0. `test`/`validate`: 3,450 pass, 5 fail. The same 5 fail on the base branch (run as root: unwritable-dir tests; doctor and runbook staleness depend on the environment and the date). No new failures. | Pass (environmental failures exist before and after the change) |

Traceability: AC-1 to TC-216-01/02/03; AC-2 to TC-216-04/05/06/07/18; AC-3 to TC-216-08/09; AC-4 to TC-216-10/11/17; AC-5 to TC-216-12; AC-6 to TC-216-13/14/15/16. Every AC has at least one passing test. TC-216-18 (differences from riel listed in the PR body) is pending because no PR is open yet (DR-03).

## Drift Catalog

All items are non-blocking to completion.

| ID | Description | Impact | Intent | Evidence |
| -- | ----------- | ------ | ------ | -------- |
| DR-01 | The contract is stricter than FR-23 in ways that come from spec §6.1 and D-23: an extension allowlist, forbidden name characters, 5 MiB per file, 16-segment depth, no storage or cookies, no submitting forms, and serving the guide folder itself (riel serves `docs/`). It also forbids a space in names, which the route would accept. | Minor | Intended | SKILL.md "Files", "Panel constraints"; spec §6.1 table, §6.1.1 |
| DR-02 | Spec §6.1.1 limits each path segment to 255 characters and the joined path to 1,024 characters. The contract and the static scan do not state these limits, so a guide that exceeds them would get a 404 in the panel with no warning beforehand. This is unlikely in practice. | Minor | Undetermined | spec §6.1.1 step 1; SKILL.md "Files" |
| DR-03 | Differences from riel's rules are deliberate but not yet written down for review. `[data-theme="dark"]` is required only when the page has a toggle. riel's light-only `api.html` exception is not carried over. riel's 13 sections become the D-27 set of 12. TC-216-18 requires these differences in the PR body, and no PR exists yet. | Minor | Intended | riel `docs/field-guide/README.md` lines 109 to 117; D-02; D-27 |
| DR-04 | The static out-of-folder scan has gaps. It misses root-absolute references in unquoted attributes and in `srcset`, `poster` and `@import`. Because the Playwright check serves the folder as the server root, a `/x` reference to a file that happens to exist in the folder would also pass. The panel's CSP still blocks these loads, so the risk is a broken page, not an escape. | Minor | Unintended | SKILL.md "Pre-PR Verification" step 1 regex |

No roadmap-mismatch finding: S-216 does not complete Wave A (S-217 and S-218 are still open). No runbook-coverage finding: the task list has no configuration, environment, tooling, credential or data steps, and the diff touches nothing under `templates/scripts/` or `templates/workflows/`.

## Documentation Structure and Vocabulary

- **Documentation structure:** `tsx core/checks/run.ts` exits 0 with no output. `checkDocsStructure` reports no failures and no staleness on the delivered tree.
- **Vocabulary conformance:** `checkExportedIdentifiers` over the added lines of `git diff claude/happy-mccarthy-xqdrco...HEAD` against `docs/domain/ubiquitous-language.md` returns no hits. The diff adds no exported identifiers.
- **Edge-case outcomes (TC-216-14/15/17):** a consumer with no `docs/` gets no `docs/field-guide/` on install. An existing guide stays byte-unchanged through `install` and `update`, and a second `update` is idempotent. The procedure text covers both edge cases. No randomized tactics apply to this story.

## Recommendations

| ID | Next step | Owner |
| -- | --------- | ----- |
| DR-01 | No action needed. Optionally, state in the PR body that the space ban is deliberately stricter than the route. | no action needed |
| DR-02 | Add one line to the "Files" rules (segment ≤ 255 characters, joined path ≤ 1,024), or confirm that it is not needed and record that. | `product-engineer` (clarify), then `developer` |
| DR-03 | List the differences from riel in the S-216 PR body to close TC-216-18. | `developer` |
| DR-04 | Optionally widen the root-absolute regex (unquoted attributes, `srcset`, `@import`), or note that the CSP is the backstop. | `developer` (optional) |
| Environment | The 5 failures in `test`/`validate` exist on base too (root user, date-dependent staleness). Track them separately from this story. | `housekeeping` / `qa-engineer` |
