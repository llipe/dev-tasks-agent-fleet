# Fidelity Report — S-231 (#499), PR #553

**Fidelity: High** | **Highest drift impact: Minor** | Scope: S-231 / #499, `story/S-231-tower-metrics` @ 5b3bb7e vs `integration/control-tower-wave-b`

## Summary (plain language)

Each issue on the Control Tower page now shows how long it has been open, how long it has waited on the owner, how often a gate had to be repeated, its pull requests, how many events it has, and which workflow agents worked on it. Each step-to-step connector shows the time between the two steps. Each wave shows how long it has been running, how many of its issues are blocked, how old its oldest open issue is, and its rework and pull-request totals. These times update in the browser every 15 seconds without reloading. Once an issue ships, its times stop. Anything the sender never reported reads "not reported". An empty list reads "none". A real zero still reads as zero.

## Per-AC results

| AC | Description | Codebase | Workstream | Tests | Result |
|----|-------------|----------|------------|-------|--------|
| AC-1 | Connector gaps, D-82 form | `format-duration.ts:21-28` (floored; `< 1m`; zero second unit kept; null for negative, NaN or Infinity); `IssueRow.tsx` `gapLabels` | 3.5 [x] | TC-231-01..04, EC-36, EC-43, RT-12 (seed 231012) | Pass |
| AC-2 | Issue metrics | `IssueMetrics.tsx:34-93`; PR links via `towerPullRequestHref`, new tab, `noopener noreferrer`; agents as tags | 3.6 [x] | TC-231-05..07, -20 | Pass (DR-1) |
| AC-3 | Wave rollups | `WaveMetrics.tsx:14-35`; `no open issue` for null (D-83) | 3.7 [x] | TC-231-08, -09, TC-230-20 | Pass |
| AC-4 | Ticks within 30 s, no refetch | `useTowerClock.ts:35-81`: one interval, 15 s; hidden tab skipped, re-synced on show; interval and listener removed with the last subscriber; `getServerSnapshot` = server `nowMs` | 3.8 [x] | TC-231-10..15 (200 rows share one timer, none left after unmount; hydration with a 90 s skew shows no warnings) | Pass |
| AC-5 | Rework 2 (AC-13) | Contract `rework_count`, rendered as given | 3.9 [x] | TC-231-16, -17, SC-15 | Pass |
| AC-6 | Waiting "not reported" vs a duration | `metrics.ts:46-51`: null only when both fields are null; a reported 0 reads `< 1m` | 3.10 [x] | TC-231-18, -19, SC-16 | Pass (DR-2) |
| AC-7 | Shipped issue final, no tick | `endMs` stops at `shipped_at` (D-87); `towerIssueTicks` false once shipped | 3.11 [x] | TC-231-21, -22 | Pass |

Checks: local runs pass (format-duration, metrics and rows: 90/90; the actions guard, hierarchy-source and eslint-import tests: 56/56; `tsc` and eslint are clean). The S-220 D-4 guard is unchanged, because `useTowerClock` is imported only by `TowerClient`. No `dangerouslySetInnerHTML` is used. A markup agent name renders as text (tested). No token, model or cost text appears (TC-231-20, D-80). Only read-contract v1.1 fields are used. No migration (3.4).

## Drift catalog (all non-blocking)

- DR-1 None, Intended (deviations 1–2): `metrics.ts` and the shared test builders are sound. No `tower-rows` assertion changed (the diff adds or removes no `expect`). Pull requests and agents moved into the metrics list, and an empty list reads `none`, which matches TC-231-06 and DESIGN 1.18. Accepted.
- DR-2 Minor, Intended: task 3.10 and the matrix row for S-231-AC-6 (`traceability-matrix-…:85`) still say "may be `0m`". D-82 superseded that with `< 1m`, and the code follows D-82. Route: product-engineer, to update the wording.
- DR-3 Minor, Intended (deviation 3): the repository block's "Last reported" and "rejected since" times now tick too. The doc comment at `RepositoryList.tsx:18` still says they are "relative to the server's clock". The stale pill is still computed on the server, so it can lag behind the ticking time until the next refetch. Route: developer, to fix the comment (optional).
- DR-4 Minor, Undetermined: `.metricValue` sets `color: var(--color-text)` (`TowerTree.module.css:237`). A future §3.14 dimmed body that recolors at the block level would not reach the metric values. Today no tree recolor exists, and `--color-text` passes D-88. Route: developer, when S-234 adds the stale body.
- DR-5 Minor, Intended (deviation 4): SC-15 and SC-16 seed through event pushes with a fresh `sent_at` (A-58). That is sound. The last regex in SC-16 does not allow the `Nd Hh` form. Route: optional.
- DR-6 Minor, Undetermined: the one-minute manual watch (task 3.13) is still open. TC-231-10, -11 and -13 cover the same behavior. Route: owner.

## Documentation structure / vocabulary

`core/checks` is absent from this repository, so neither check could run. The glossary defines no terms, so there would be no vocabulary findings. No runbook-coverage trigger applies (no script, workflow or infrastructure change). DESIGN 1.18 updates §5.10 to match the delivered metrics and ticking. The PR changes no roadmap row, which is correct because the wave is still in progress.

## Recommendations

Nothing has to be fixed before merge. Route DR-2 to product-engineer through drift-reconciliation. DR-3 and DR-4 are optional for the developer (DR-4 belongs with S-234). DR-6 is the owner's manual watch.
