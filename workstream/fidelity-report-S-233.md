# Fidelity Report — S-233 (#501), PR #555

**Fidelity: High** | **Highest drift impact: Major** | Scope: S-233 / #501, `story/S-233-tower-stale-scope` @ a43a924 vs `integration/control-tower-wave-b`

## Summary (plain language)

A repository that has gone quiet while it still has open work now shows a "stale" label next to its name. Its numbers and work tree turn a softer grey but stay easy to read, and you can still open them. A repository whose work is all finished is never called stale. A repository that has never reported shows its setup instructions, not a stale label. Each repository has a new "Recent / Everything" switch. Recent, the default, hides work that shipped more than 14 days ago. Everything shows it. The counts stay the same either way. The choice is saved in the page address, so it survives a reload and can be shared. The line at the top, "N repositories · M stale", now updates live. One gap remains. If the page stays open and nothing is pushed, a repository that crosses its quiet threshold is not marked stale until the page reads the list again.

## Per-AC results

| AC | Description | Codebase | Workstream | Tests | Result |
|----|-------------|----------|------------|-------|--------|
| AC-1 (AC-16) | Stale pill, last reported time, body dimmed but readable and expandable | `RepositoryBlock.tsx:114,151` (text pill, `data-stale` wrapper); `Tower.module.css:104-110` (tokens redefined, no opacity or filter); the disclosure button stays in the undimmed head | 5.2, 5.6 [x]; DESIGN 1.20 §3.14 | TC-233-01..03, -15; SC-23 (composited contrast ≥ 4.5:1 on every text node, no opacity or filter), SC-24, SC-25 | Pass on render; live gap (DR-1) |
| AC-2 (AC-17) | No open work means never stale | Contract flag only (D-35); the empty state wins over stale (`:114`) | 5.7 [x] | TC-233-04..06, -12; SC-26 | Pass |
| AC-3 | Recent by default, offers Everything, kept in the URL, survives reload | `url-state.ts:142-160`; `ScopeToggle.tsx` (radio group, one tab stop); `page-data.ts` server-renders with the scope | 5.3, 5.8 [x] | TC-233-07..09; SC-27 (adjusted, DR-4) | Pass |
| AC-4 (AC-18) | Recent hides issues shipped more than 14 days ago; Everything shows them with times; counts unchanged | `towerTreeUrl` sends only `recent` or `all`; the read module applies the filter (D-44) | 5.9 [x] | TC-233-10; SC-28 | Pass |
| AC-5 | A live refetch keeps the scope | `refetchLive` reads the scope from a ref; every path (the open-tree effect, signals, poll, first-open `catchUp`, `onReopen`, hide, server refresh `viewMatches`) passes `towerScopeOf` | 5.10 [x] | TC-233-11, -16; SC-29 | Pass |
| CF-1 (#541) | `rejected_since` with no accepted push | Already rendered by Wave A | 5.4 [x] | TC-233-12..14; SC-30 | Pass |

Checks:
- **Hydration.** The server and the client parse the same URL with the same parser, so the first render matches.
- **Accessibility of the dimmed body.** `display: contents` sits on a plain `div`, so no semantics are lost and the focus order does not change.
- **Token chain.** `--muted` and `--faint` resolve at `:root`, so redefining `--color-text` inside the wrapper creates no cycle.
- **URL parsing.** The repository name pattern excludes `~`, so splitting at the last `~` is safe.
- **Text-only rendering.** Nothing in the diff uses `innerHTML`.
- **Unchanged guards.** The page clock (`TowerClient.tsx:206`) and the S-220 D-4 import guard are unchanged. `ScopeToggle` imports only types and CSS.

## Drift catalog (all non-blocking)

- **DR-1 Major, Undetermined (declared limitation).** Staleness changes only when the list is read again. If the stream is healthy and nothing is pushed, an open page can show "Last reported 2 days ago" with no stale pill, indefinitely. AC-16 says "when `/tower` renders", so the criterion passes as written. The gap is against D-14 ("live, with explicit staleness") and the story's aim, "trust what is on screen". The browser must not decide staleness itself: TC-233-05 and the story's business rule forbid that. The cheap fix keeps the decision on the server. The contract already exposes `last_accepted_at`, `stale_threshold_hours` and `has_open_work`. From those, schedule one `catchUp()` (`TowerClient.tsx:427`) at the earliest crossing among repositories with `has_open_work && !stale`, plus about one second. Clamp the delay to the `setTimeout` maximum, reschedule when the list changes, and optionally add a slow periodic re-read, since threshold edits send no signal. This needs no new contract field, about 15 lines, and one fake-timer component test. Route: developer.
- **DR-2 Minor, Undetermined.** After a scope change, the tree from the old scope stays on screen under the new selection while the new tree loads, with no loading cue. If that read fails, the old tree also stays with the error (`TowerClient.tsx:321,529`). This is the same pattern "Show hidden" already has. Route: developer (optional).
- **DR-3 Minor, Undetermined.** The header count uses `summary.stale` (`TowerClient.tsx:584`). The pill uses `stale && expandable` (`RepositoryBlock.tsx:114`). The two differ only on a summary that breaks the contract. Route: developer (optional).
- **DR-4 Minor, Intended (deviations 3 and 6).** SC-27's expected text ("the tree request has `scope=all` after reload") cannot happen: the open tree is server-rendered. The test asserts the click's request, the selection after reload, and the 15-day issue being rendered (`spec.ts:325-329`), so the evidence is equal or stronger. The test plan was not edited. Route: product-engineer, to reword SC-27.
- **DR-5 Minor, Intended (deviations 2, 4, 5, 7).** The `~all` syntax is sound and only valid values reach the API (EC-60). A repository named twice reads as Recent, even when both values match. The serializer never writes duplicates, so this is harmless. Unlike `open` (500), the number of `scope` values is not capped, which is negligible. Stat labels recolored to `--muted` match §3.14 ("`--faint` is never used for dimmed text"). Moving the CSS and adding the runbook §5 notes are accurate.
- **DR-6 Minor, Intended (deviations 1 and 8).** The draft PR opened after the third commit, which is a process note. Task 5.13, the manual check with a push dated 25 hours back, is still open for the owner.

## Documentation structure / vocabulary / runbook / roadmap

`core/checks` is absent from this repository, so neither the docs-structure check nor the vocabulary check could run. By eye, the new exports (`ScopeToggle`, `towerScopeOf`, `TOWER_SCOPE_PARAM`, `towerBackdateLastAccepted`) use no glossary term's forbidden synonym. The runbook-coverage finding is not triggered: the diff has no script, workflow or infrastructure change, and the runbook was updated. No roadmap finding applies, because the wave is still in progress.

## Recommendations

No fix is required before merge. DR-1 is recommended before merge: it is cheap and closes the gap that matters most for an always-open status page. If the owner accepts it as a limitation instead, route it to product-engineer to record. Route DR-4 and DR-5 through drift-reconciliation. DR-2 and DR-3 are optional developer hardening.
