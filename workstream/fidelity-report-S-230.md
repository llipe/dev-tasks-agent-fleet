# Fidelity Report — S-230 (#498), PR #552

**Fidelity: High** | **Highest drift impact: Minor** | Scope: S-230 / #498, `story/S-230-tower-hierarchy` @ f303318 vs `integration/control-tower-wave-b`

## Summary (plain language)

The Control Tower page now opens each repository into its plans (PRDs), their waves, and the issues inside them, with progress for each. Anything the sender did not report says "not reported" instead of showing a misleading zero, and a real zero still shows as zero. Which rows are open is kept in the page address, so a reload or a shared link opens the same tree. The owner can hide an abandoned PRD, wave or issue and bring it back later. Nothing is deleted, and a hidden item keeps receiving updates. Pull-request links appear only for GitHub addresses. Pushed text always shows as plain text. The existing repository settings (threshold, rotate, revoke, remove) are still on every card.

## Per-AC results

| AC | Description | Codebase | Workstream | Tests | Result |
|----|-------------|----------|------------|-------|--------|
| AC-1 | Collapsible block, PRD/issue counts, last reported; settings reachable | `RepositoryBlock.tsx` disclosure `aria-expanded`; `RepositorySettings` rendered outside the body (l.202) | 2.2, 2.8 [x] | TC-230-01..04, TC-230-39 | Pass |
| AC-2 | PRD row: name, status, waves/issues shipped, bar, last activity | `PrdRow.tsx` l.45-92; `pct` guarded for total 0 | 2.9 [x] | TC-230-05..07 | Pass |
| AC-3 | Wave row: 8 stages, Build "n of m", expands | `WaveRow.tsx` | 2.10 [x] | TC-230-08..11 | Pass |
| AC-4 | Issue row: 8 or 7 steps, sub-tasks, drift, gate + reason | `IssueRow.tsx` l.36-60, `mergeLast={!in_wave}` | 2.11 [x] | TC-230-12..16, -40 | Pass |
| AC-5 | No PRD / No wave groups | `TowerTree.tsx`, `PrdRow.tsx` l.112 | 2.12 [x] | TC-230-17, -18 | Pass |
| AC-6 | Nulls per D-83 table | title/status/last_activity/subtasks/drift/gate/reason, with `""` reason handled as not reported; reported 0 is 0 | 2.13 [x] | TC-230-14, -19, -20 | Pass |
| AC-7 | Expansion in URL | `url-state.ts`: escaped ids, length cap, 500-id cap, never throws, sorted output, foreign params kept | 2.4, 2.14 [x] | TC-230-21..23, -41 | Pass |
| AC-8 | Text-only; GitHub-only PR links | `links.ts` prefix + `origin === https://github.com` + no userinfo; no `dangerouslySetInnerHTML`; `rel="noopener noreferrer"` | 2.15 [x] | TC-230-24..26, SN-23 | Pass |
| AC-9 | First render via read module, endpoint shape | `page-data.ts` uses `buildRepositorySummaries`/`buildRepositoryTree` on `towerReadSource`; no HTTP | 2.16 [x] | TC-230-27 (adapted), -28 | Pass (DR-3) |
| AC-10 | Hide/unhide, show hidden, no delete, survives pushes | `actions.ts` l.66-82, `tower-hide.ts`, migration `20261203120000` | 2.5, 2.7, 2.17 [x] | TC-230-29..36, -42, SN-18, SC-14 | Pass |

Security checks: the hide actions are only on the static `/tower` route, behind `proxy.ts` (ADR-008). The repository id must be a UUID, and the target is rebuilt from allowed keys only, with extra keys dropped. The SQL function matches the item inside that repository only, so another repository's item gives `not_found`. It is `SECURITY DEFINER`, uses `search_path = pg_catalog, pg_temp` with every object schema-qualified, and its execute right is revoked from public, anon and authenticated and granted to service_role only (asserted in `definer-grants.test.ts:65`). It locks the repository row `FOR UPDATE` and bumps the marker in the same transaction (l.105-108). Error text shown to the user comes only from fixed messages in `ui.ts`, never from the server.

## Drift catalog (all non-blocking)

- DR-1 Minor, Intended (developer deviation 1): task 2.7 said no migration, but `public.tower_set_hidden` was added. The task list was updated and the function is safe. Accepted.
- DR-2 Minor, Unintended: the S-234 live plan (task 6.4, 6.6, 6.7, 6.11) names only S-232's publication migration. `tower_set_hidden` also has to be applied live, with its revert plan recorded. Without it, hide in production answers "Could not hide". Route: product-engineer.
- DR-3 Minor, Intended (deviation 2): TC-230-27 expects `page.tsx` to import the read builders. They are imported through `lib/tower/page-data.ts`, so the page still makes no HTTP call. Route: product-engineer, to amend the test-plan wording.
- DR-4 None (deviation 3): TC-230-36 v1.1 already expects the five actions plus hide and unhide. The guard is unchanged. Accepted.
- DR-5 Minor, Intended (deviation 4): an item hidden only through its parent shows a "hidden" tag with no Unhide button (`HideControl.tsx:46`). This fits D-85, because the contract's `hidden` does not say whether the item's own flag is set. An item that is hidden both on its own and through its parent can only be unhidden after its parent is. Route: product-engineer (an optional `hidden_self` field in contract v2).
- DR-6 Minor, Unintended: `TowerClient.tsx:159` skips a fetch when a fetch with the same key is already running. If that happens at the moment a hide finishes (l.232), the refetch after the hide is skipped, and the response from before the hide is shown until the next change. The window is small, and S-232's marker stream will repair the view. Route: developer, optional.
- DR-7 Minor, Undetermined: the manual walk (task 2.19) is still open. SC-09–SC-14 cover the same path in CI. Route: owner.

## Documentation structure / vocabulary

`core/checks` is absent from this repository, so neither check could run. No runbook-coverage trigger applies: there is one migration step and no script or workflow change. The read contract v1.1 and ingestion contract v1.4 changelog rows are present. DESIGN.md 1.17 updates §5.10 and records that the A-62 note was removed, and the Wave A tests now assert the note is gone. The PR changes no roadmap row, which is correct because the wave is still in progress.

## Recommendations

Nothing has to be fixed before merge. Route DR-2 (add `tower_set_hidden` to the S-234 live apply and revert plan), DR-3 and DR-5 to product-engineer through drift-reconciliation. DR-6 is optional hardening for the developer. DR-7 is the owner's manual walk.
