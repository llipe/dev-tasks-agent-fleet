# Fidelity Report — S-226 (#494) Minimal `/tower`

**Fidelity: High** · **Highest drift impact: Minor** · Re-checked at 6a6c945 (see "Re-check at 6a6c945") · Scope: story S-226 (#494), PR #535 `story/S-226-tower-page` → `integration/control-tower-wave-a` (audited at c1bbac5; CI green on 5c389d2 as reported by the caller, Playwright 58/58).

Drift is advisory and **non-blocking** to PR readiness and issue completion. Findings route to `product-engineer` (`activity-drift-reconciliation`).

## Changelog

| Version | Date       | Summary                       | Author   |
| ------- | ---------- | ----------------------------- | -------- |
| 1.0     | 2026-12-01 | Audit Mode, first run for S-226 | verifier |
| 1.1     | 2026-12-01 | Focused re-check of `c1bbac5..6a6c945` (fix round): DR-1, DR-6, DR-7 closed; DR-8, DR-9 opened (Minor) | verifier |

## Human-readable summary

The panel now has a "Control Tower" page in the sidebar. On it the owner can register a repository, copy its access token once (with the exact command to paste on their machine), and later rotate, revoke or remove it, each after a confirmation. Each repository shows when it last reported, how its last report went, how many reports were accepted or refused in the last day, and how many events are waiting. The owner can set how long before a quiet repository counts as stale, or go back to the default. Logged-out visitors are sent to the login page, and the token never appears again once its dialog is closed.

Six details were chosen by the developer where the documents left room. They are reasonable. One of them needs a product decision. After a token is revoked, the page shows a message once. After a reload, though, nothing tells a revoked repository apart from a working one. The command shown to the owner also uses option names that the companion CLI has not confirmed yet.

## Sources

- Story `workstream/user-stories-control-tower.md` v1.5 §S-226; spec `workstream/specification-control-tower.md` v1.4 §6.3, §7, §10.1–§10.2; PRD `docs/requirements/prd-control-tower.md` v1.6 (FR-1–FR-3, FR-11, FR-15, FR-32, AC-1, AC-23); decisions D-11, D-29, D-30, D-35, D-37, D-50, D-51 (`workstream/decisions-control-tower.md`); `/DESIGN.md` §5.9, §5.10 (new); task list `workstream/tasks-control-tower-plan.md` v1.10 §8.0; test plan v1.5 and traceability matrix (S-226 rows); planner carry-forwards (`planner-state-control-tower-wave-a.md`, S-220 D-4 and SN-09).
- Diff: `git diff origin/integration/control-tower-wave-a...origin/story/S-226-tower-page` (21 files, +2593/−29).
- Re-run locally: `vitest run` on `tower-repositories.test.tsx`, `tower-repository-input.test.ts`, `Sidebar.test.tsx`, `proxy-gate.test.ts`, `tower-actions.test.ts`: **5 files, 118 tests passed**. E2E not re-run here (no local stack); CI evidence taken as reported.

## Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| S-226-AC-1 | Sidebar "Control Tower" → `/tower` | `Sidebar.tsx` NavItem after Notifications, active on `/tower` and `/tower/*`; icon `Broadcast` (DESIGN §10) | 8.4, 8.6 ticked | TC-226-01, TC-226-02, "not current on /towerx" | Pass |
| S-226-AC-2 | Last reported (accepted), last outcome, rejected since, last-day counts, held events (D-35, D-37) | `RepositoryList.tsx` renders `last_accepted_at`, `last_push_outcome`, `rejected_since` (only when set), `pushes_last_day`, `held_events` from `buildRepositorySummaries` (same function as the read contract) | 8.7 | TC-226-03, -04, -14; SC-03 (real push → row) | Pass |
| S-226-AC-3 / PRD AC-1 | Token once with the CLI line; never after close + reload | `TokenReveal` reads the token from parent state only; `onDone` sets it to null; no storage, no URL | 8.8, 8.16 (via CI Playwright, not by hand) | SC-01, SC-02 (DOM, URL, local/session storage, every response body after close, reload, back/forward), component "closing drops it" | Pass (CLI flag names: DR-1) |
| S-226-AC-4 | Duplicate/invalid named errors, nothing created; uppercase shown normalized; double submit → one; rotate while reveal open closes it first (D-50, D-51) | `checkTowerRepositoryName` = server `normalizeTowerRepositoryName`; `Registers as …` hint; `inFlight` ref + disabled button; `ask()` clears `reveal` before confirming | 8.9, 8.17 | TC-226-05/-06, SC-04 (DB-checked names), TC-226-15, SC-08 | Pass (see DR-6 on how SC-08 drives it) |
| S-226-AC-5 | Rotate confirm → new token once; revoke and remove confirm; remove names what is deleted | `ConfirmDialog` (`alertdialog`, focus on Cancel); remove copy names token, PRDs, waves, issues, events, push history | 8.10 | TC-226-07, -08; SC-05 (old token 401, new 202, revoked 401, DB empty after remove) | Pass |
| S-226-AC-6 | Threshold shows value in effect and source; clearing → default (D-29) | `towerThresholdInEffect`, `parseTowerThresholdInput` (empty → null), "Use default" submits null | 8.11, 8.14 | TC-226-09, -10; SC-06 (persisted across reload) | Pass |
| S-226-AC-7 | Empty states with next CLI step; next-wave note (FR-32, D-30) | `tower-empty` panel and per-card "No accepted push yet" with login + sync lines; note rendered always | 8.12 | TC-226-11, -12; SC-01 tail | Pass |
| S-226-AC-8 / PRD AC-23 | Logged-out `/tower` → `/login` | No proxy/route-policy change; `classifyRoute("/tower")` = `ui` | 8.13 | TC-226-13; SC-07 (raw 3xx, no name leak; browser lands on `/login`) | Pass |

PRD coverage for this story: FR-1, FR-2 (show once), FR-3, FR-11 (display), FR-32, AC-1, AC-23 — met. FR-15 is met only for the list itself: the PRD/issue counts and expansion arrive with Wave B under spec §10.3 (DR-5).

## Security checks

| Check | Result | Evidence |
| --- | --- | --- |
| Plain token never persists after the dialog closes | Pass | `reveal` state nulled on "I've stored it" and on any rotate/revoke/remove request (`ask`). The token is never written to storage, the URL or a server render. SC-02 checks the DOM, URL, storage and all response bodies after close. Residual: the clipboard keeps it when the user copies it, which is user-initiated and expected. |
| Tower Server Actions imported only from static `/tower` (S-220 D-4) | Pass | Only `app/(panel)/tower/page.tsx` imports `components/tower/*`, and only `TowerClient.tsx` imports `tower/actions`. A new L1 guard in `tower-actions.test.ts` enforces this (limits: DR-7). |
| SN-09: unauthenticated Server Action POST refused, non-vacuous | Pass | The E2E captures the browser's real `Next-Action` POST. Positive control: with the session it reaches the action (200, `already_registered`). Without a session: 3xx to `/login`, no `twr_` in the body, and the substituted name `e2e/sn09` is not created (DB-checked). The gate unit test covers no session, an auth error, and a bearer token only. |
| No new route or layout widens proxy reach | Pass | No change to `proxy.ts`, `route-policy.ts` or any layout. The only new route file is the static `app/(panel)/tower/page.tsx` (no dynamic segment). `/tower/*` classifies as `ui`. |
| `/DESIGN.md` tokens only, no hard-coded colours | Pass | Every `var(--…)` used in `Tower.module.css` and `page.module.css` is defined in `styles/tokens.css`. The only literal colour is the `black` fallback inside `var(--color-neutral-900, black)`, copied from the existing `Webhooks.module.css` overlay. Icons match DESIGN §10 (`Plus`, `ArrowsClockwise`, `Trash`, `Copy`, `Broadcast`). §5.10 adds layout documentation and no new token. |

## Drift catalog

All items are non-blocking.

| ID | Description | Impact | Intent | Evidence | Route |
| --- | --- | --- | --- | --- | --- |
| DR-1 | The CLI line `dev-tasks tower login --url <origin> --token <token>` uses flag names invented here. The spec asks for "the exact `dev-tasks tower login` line", and the companion PRD in `llipe/dev-tasks` (D-16) is not written yet. The line is built by `towerLoginLine` (reveal) but repeated as JSX literals in `TowerClient.tsx` and `RepositoryList.tsx` and in DESIGN §5.10. | Minor | Intended (write-back) | `lib/tower/ui.ts`, `TowerClient.tsx`, `RepositoryList.tsx`, PRD §67 | product-engineer: record the flags in spec §10.2 / the decision log as a contract input to the companion PRD, and confirm at S-228's live proof. Optional developer tidy-up: render both empty states through `towerLoginLine`. |
| DR-2 | A new `TokenReveal` instead of reusing `SecretReveal` (story Technical Notes). `SecretReveal` is webhook-specific (`endpointName`, `url`, fixed copy), so reuse would have meant editing webhook code. `TokenReveal` follows the §5.9.2 pattern line for line (no Escape or backdrop close, explicit "I've stored it"). `Tower.module.css` likewise copies the webhook dialog shell and pill. | Minor | Intended (write-back) | `components/tower/TokenReveal.tsx` vs `components/webhooks/SecretReveal.tsx` | product-engineer: amend the story note to "the `SecretReveal` pattern". A shared reveal primitive could be a later housekeeping refactor; no action is needed now. |
| DR-3 | Cards instead of the webhook table structure, chosen so the page fits a narrow viewport (SC-08). Spec §10.2 does not fix the layout, and DESIGN §5.10 documents the cards. | Minor | Intended (write-back) | `RepositoryList.tsx`, DESIGN §5.10 | product-engineer: amend the story note ("reuse … the webhook list's structure"). |
| DR-4 | **No token-state indicator.** After a revoke the page shows a one-time `role="status"` notice. After a reload a revoked repository looks the same as an active one. The read contract (`RepositorySummary`) has no token field. A push with a revoked token is a 401 before attribution, so it is not recorded and "pushes rejected since" stays empty. The only later sign is the `stale` pill once the threshold passes, which also looks like a CLI that simply stopped. FR-3 is met (revocation takes effect, SC-05 proves 401), but the owner cannot later tell a revoked repository from an active one. This is a spec gap, not a developer defect: §10.2 and the read contract define no token state. | Minor | Undetermined | `TowerClient.tsx` `run()`, `lib/tower/read.ts` `RepositorySummary`, `lib/tower/ingest.ts` (401 not recorded), `lib/tower/queries.ts` | product-engineer: decide whether the read contract and §10.2 gain a token state (e.g. `token_active`, revoked-at) for Wave A or Wave B. Rotate always recovers a revoked repository, so the impact stays Minor. |
| DR-5 | A `stale` §3.4 pill only, with no dimmed body. The PRD/issue counts of FR-15 are not shown. Both belong to Wave B under spec §10.3, and the pill is extra to §10.2. | Minor | Intended | `RepositoryList.tsx`, spec §10.3 | No action. |
| DR-6 | **The overlay over the rotate button is not a UI defect.** The reveal is a full-screen modal (`position: fixed; inset: 0; z-index: 50`), which is the §5.9.2 design and the same as `SecretReveal`, so a pointer cannot reach the row while it is open. The D-51 path is reachable from the keyboard: no dialog in the panel traps focus, so Shift+Tab from the reveal moves onto the row controls behind it. SC-08 and TC-226-15 use `dispatchEvent("click")`. That proves the handler closes the reveal first, but not the real keyboard path. Separately, `aria-modal` without a focus trap is a gap that predates this story and is shared by every panel dialog. It is out of scope here. | Minor | Intended (test-fidelity) | `TowerClient.tsx` `ask()`, `Tower.module.css .overlay`, `tower-repositories.spec.ts` SC-08 | developer (optional): drive SC-08 with keyboard focus plus Enter instead of `dispatchEvent`. product-engineer: consider a separate issue for focus trapping in panel dialogs. |
| DR-7 | The D-4 import guard scans only `app/` and `components/`, and only static `from "…tower/actions"` imports. A re-export through `lib/` or a dynamic `import()` would get past it. Nothing does that today. | Minor | Unintended | `tests/unit/tower-actions.test.ts` `importersOf` | developer (optional hardening): also scan `lib/` and match `import(`. |

Recorded and not drift: 8.16 (the manual register → reveal → reload check) was covered by the CI Playwright run, not by hand, as stated in task list v1.10.

## Edge-case and randomized outcomes

- From the edge-case matrix, these are covered: uppercase name (SC-04, TC-226-06), name with spaces (SC-04 `not a name`), double submit (SC-04 dblclick plus DB count, component single-call test), rotate while the reveal is open (TC-226-15, SC-08 via DR-6), narrow viewport at 390px (SC-08, measured on the page body with the sidebar collapsed, as documented in test plan v1.5). The typed errors `conflict`, `not_found` and `rollback_failed` are mapped and tested (planner carry-forward).
- Randomized: none planned for S-226. `tower-repository-input.test.ts` checks that the client verdict equals the server verdict over an input table.
- **Documentation structure:** not run. `core/checks` (`checkDocsStructure`, `run.ts`) does not exist in this repository, and `tsx core/checks/run.ts` fails with `ERR_MODULE_NOT_FOUND`. S-226 changes no runbook or index. No findings.
- **Vocabulary conformance:** `checkExportedIdentifiers` is not present in this repository, and `docs/domain/ubiquitous-language.md` defines no terms, so nothing can be forbidden. No findings.
- **Runbook coverage (FR-49b):** not triggered. The work is UI only, with no configuration, environment, tooling, credential or data steps, and no script or workflow.
- **Roadmap:** not in scope, since S-226 does not complete Wave A (S-227 and S-228 are still open). For the planner's information: the Wave A row in `docs/roadmap.md` still says "Not started" and "implementation not started" while S-219–S-226 are in the integration branch. The planner updates it in the consolidated PR.

## Recommendations

1. DR-4: product-engineer decides whether to add token state to the read contract (Wave A or B). This is the one item that needs a product decision.
2. DR-1: product-engineer writes the login flag names back to spec §10.2 / the decision log and passes them to the companion PRD; S-228 confirms them live.
3. DR-2, DR-3: product-engineer amends the S-226 Technical Notes to the delivered reality. No code change.
4. DR-6, DR-7: optional developer hardening (keyboard-driven SC-08; a wider import guard). Neither blocks the PR.
5. DR-5: no action.

Publication: by instruction, this run did not touch GitHub. The caller posts the header and summary to #494 / PR #535 and links this file.

## Re-check at 6a6c945

**Fidelity: High** · **Highest drift impact: Minor** · Scope: `git diff c1bbac5..6a6c945` on PR #535 (5 commits: 15ea69b, 1af2423, e28fbd2, d34883d, 6a6c945). CI green per caller (Playwright 58/58, tower 7/7). Re-ran locally: `tower-repositories.test.tsx` 35/35, `tower-actions.test.ts` 8/8.

### What changed, in plain words

The tower's pop-up windows now behave as real modal windows: while one is open, the keyboard cannot leave it and the page behind it cannot be used; when it closes, the cursor goes back to the button that opened it. The token window still closes only when the owner presses "I've stored it". The login instruction is now written in one place. The tests are stricter: the narrow-screen test is keyboard-only, the "token never shown again" test first proves it would see the token if it leaked, and the check that keeps the tower's server actions on the tower page now catches more ways of importing them.

### Checks

| Check | Result | Evidence |
| --- | --- | --- |
| Initial focus inside; Tab/Shift+Tab wrap | Pass | `useModalFocus` focuses `[data-initial-focus]` (CLI line / name input / Cancel) else first focusable; document `keydown` wraps at edges and pulls focus back when it is outside the dialog. Component cases for all three dialogs; SC-08 presses Tab and Shift+Tab 10 times each. |
| Page not left `inert` after close or unmount | Pass | Cleanup removes exactly the attributes the hook set (pre-existing `inert` skipped) and runs on any unmount, including the whole page unmounting. Component cases assert zero `[inert]` after cancel, Escape and reveal close. |
| Two dialogs in sequence (register → reveal, confirm → reveal, reveal → confirm via `ask()`) | Pass | Both transitions happen in one commit; React runs the closing dialog's layout cleanup (mutation phase) before the opening dialog's layout effect, so inert sets never overlap and the second dialog's restore target falls back to the control re-focused by the first (register's opener is disconnected by then). Rotate: the confirmation closes before the action awaits, so no dialog is open during the call. |
| Error paths | Pass | Register failure/throw keeps the dialog open (trap intact, `finally` clears `inFlight`); a disabled submit losing focus is pulled back in on the next Tab. Rotate/revoke/remove failure: the confirmation is already closed and focus restored before the alert renders. |
| Focus stranding | Pass with DR-9 | Focus is never left on an inert control. One path ends on `<body>` (DR-9). |
| Reveal closes only on its button | Pass | The hook adds no Escape handling; `TokenReveal` has no key or backdrop handler. Component case and SC-08 press Escape and the reveal stays. |
| Show-once guarantees | Pass, strengthened | Token still only in parent state; `ask()` still clears `reveal` first (kept as a defense-in-depth case). SC-02 now has positive controls (the register action response contains the secret; the reloaded `/tower` document is captured and contains the row) and records unreadable bodies as unreadable, not clean. |
| D-4 boundary | Pass | No new importer of `tower/actions` or `components/tower/*`; `useModalFocus.ts` sits inside `components/tower/`. |
| Import guard: listed forms | Pass with DR-8 | `SPECIFIER` matches `from` (imports and `export … from`), `import "…"`, `import(…)`, `require(…)`, including template-literal specifiers; `@/` and relative paths resolved; `.ts/.tsx/.js/.jsx` and `/index` stripped; scans `app/`, `components/`, `lib/`. Positive controls assert `page.tsx` and `TowerClient.tsx` are found. No legitimate import is flagged (test passes on the real tree). A commented-out import or a type-only import is flagged too; that is a conservative false positive, acceptable. |
| DR-1 (one source for the CLI line) | **Closed** | Both empty states render `towerLoginLine(origin, TOKEN_PLACEHOLDER)`; tests assert against the same function. The flag names themselves still need the product write-back listed for DR-1 in the main catalog (contract input to the companion PRD); that part is a spec action, not code drift. |
| DR-6 (keyboard path / modal) | **Closed** | Superseded by design: the dialogs are true modals, D-51 is unreachable by keyboard and pointer, SC-08 is keyboard-only with overflow on document, `<main>` and page body. Test plan v1.5 corrected and v1.6 records the changed expected results. |
| DR-7 (import guard scope) | **Closed**, residual in DR-8 | `lib/`, dynamic `import()`, `require()` and relative re-exports now covered. |

### New drift (non-blocking)

| ID | Description | Impact | Intent | Evidence | Recommendation |
| --- | --- | --- | --- | --- | --- |
| DR-8 | The import guard is one hop deep. Any file under the static `app/(panel)/tower/` directory is allowed to import the actions, but a reference *to* such a file is not checked. A non-page helper there (for example `app/(panel)/tower/helpers.ts` with `export * from "./actions"`) could be imported from the shared layout or a dynamic-segment route without the guard noticing. Root-level files (`proxy.ts`, `scripts/`) are not scanned either. Nothing does this today (the directory holds only `actions.ts`, `page.tsx` and `page.module.css`). | Minor | Unintended | `tests/unit/tower-actions.test.ts` `towerReferences`, `allowed` | developer (optional): also flag any reference from outside the allowed set to *any* file under `app/(panel)/tower/`, or restrict the allowed `app/` importers to `page.tsx`. |
| DR-9 | Registering the **first** repository from the empty state: `onRegistered` calls `router.refresh()` while the reveal is open, and the empty-state block is replaced by a newly mounted `<ul aria-label="Tower repositories">`. That new sibling was not present when the hook ran, so it is **not** `inert`. The pointer is still blocked by the overlay and Tab is still trapped by the keydown handler, and `ask()` still closes the reveal first if rotate were reached, so the show-once guarantee holds. But a screen reader's browse mode can reach the new list behind an `aria-modal` dialog. Second, if the owner opened the dialog with the empty state's own "Register repository" button, that button is gone after the refresh and closing the reveal leaves focus on `<body>` instead of a page control. No test starts from the empty state with the reveal open (SC-08 and the component cases use a non-empty list or the action-bar button). | Minor | Unintended | `useModalFocus.ts` (inert applied once at mount), `TowerClient.tsx` empty-state/list switch and `onRegistered` | developer (optional): render the overlays in a stable container (or a portal) and make the page content one stable sibling, or re-apply `inert` with a `MutationObserver` while open; fall back to the action-bar "Register repository" button when the restore target is gone. Add a component case starting from `repositories=[]` that rerenders with one repository while the reveal is open. |

Cosmetic, not drift: changelog row 1.11 in `workstream/tasks-control-tower-plan.md` has six cells under a five-column header, and records CI on d34883d (6a6c945 only ticks checkboxes).

### Still open from the first run

DR-2, DR-3 (story-note write-back), DR-4 (token-state product decision), DR-5 (no action), plus the DR-1 flag-name write-back to the spec/companion PRD. All Minor and non-blocking.

### PR-comment summary

> **Verifier re-check at 6a6c945 — Fidelity: High · Highest drift: Minor (non-blocking).** Tower dialogs are now true modals (trap, inert background, focus restore), the reveal still closes only on its button, show-once and the D-4 boundary hold; DR-1, DR-6, DR-7 closed.
> New Minor findings: DR-8 (import guard does not follow re-exports through other files in `app/(panel)/tower/`) and DR-9 (first registration from the empty state mounts the list after `inert` was applied, and focus can fall to `<body>` on close).
> Open for product-engineer: DR-4 token-state decision; DR-1 flag names, DR-2, DR-3 write-backs.
