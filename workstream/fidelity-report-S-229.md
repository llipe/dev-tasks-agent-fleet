# Fidelity Report — S-229 (#497), PR #551

**Fidelity: High** | **Highest drift impact: Minor** | Scope: S-229 / #497, `story/S-229-track-components` @ 05b5145 vs `integration/control-tower-wave-b` @ e5d3081

## Summary (plain language)

The Control Tower can now draw a wave or an issue as a row of steps. Each step shows an icon and a word for its result, so a failure or a missing report is visible without relying on colour. The design document describes the new pieces. The components live in their own folder, so the dev preview page can show them without loosening the existing security check on the tower's actions. They are not yet connected to live data; that comes in later stories.

## Per-AC results

| AC | Description | Codebase | Workstream | Tests | Result |
|----|-------------|----------|------------|-------|--------|
| AC-1 | DESIGN.md track, row, stale, not-reported, changelog | §3.11–§3.14, §7.1, §7.2, §10, §11.2, changelog 1.16 | task 1.1, 1.6 [x] | tower-design-contract.test.ts (TC-229-02) | Pass |
| AC-2 | 8 nodes, or 7 merged | `ResultTrack` `mergeLast`, label "Merged and Shipped" shows `shipped` | 1.7 [x] | TC-229-04..07 | Pass |
| AC-3 | distinct icon and text for 6 states | META table: 6 Phosphor glyphs, 6 labels | 1.8 [x] | TC-229-08..10 | Pass |
| AC-4 | skipped reason; gap label or none | reason line + `aria-describedby`, `NotReported what="reason"`; null gap -> no label; D-69 seventh gap | 1.9 [x] | TC-229-11..15 | Pass |
| AC-5 | focusable, name/result/time | `tabIndex=0`, `aria-label` "<name>, <result>, observed YYYY-MM-DD HH:MM:SS UTC"; global §6.4 ring; scroller padding 4px | 1.10 [x]; 1.13 manual open | TC-229-16..18 | Pass (manual TC-229-19 open) |
| AC-6 | no new colour token | no tokens.css change; CSS uses existing tokens only | 1.11 [x] | TC-229-20 | Pass |

Contrast verified from tokens.css (`--muted` = text 55% over bg): 5.19:1 on `--color-bg`, 4.83:1 on `--color-surface`, `--faint` 3.16:1, `--muted` at 60% opacity 2.70:1. All stated figures are correct.
Gallery: `notFound()` when `NODE_ENV === "production"`; it imports only `@/components/tower-track/*`.

## Drift catalog (all non-blocking)

- DR-1 Minor, Intended: the components are in `panel/components/tower-track/`, but the story's file list names `components/tower/`. The D-4 guard regex is unchanged and its negative self-test proves it still flags gallery, dynamic-segment, nested and lib references. Task list v1.2 records the change. Route: product-engineer, to update the story's Files list.
- DR-2 Minor, Intended: the presentational allowlist test reads only the top level of `tower-track/`, so a subdirectory would not be checked. This does not affect D-4, because the main guard scans the whole tree. Route: developer (optional hardening).
- DR-3 Minor, Intended: TC-229-02 says "newest changelog row is at the top", but the DESIGN.md changelog is in ascending order. The test checks the highest version instead, which is correct for this file. Route: product-engineer, to amend the test-plan wording.
- DR-4 Minor, Intended: `ResultTrack` takes gap labels that are already formatted. The D-82 formatter belongs to S-231 task 3.5. Route: no action; check it in the S-231 audit.
- DR-5 Minor, Undetermined: the manual keyboard walk (TC-229-19, task 1.13) at 390px and 1440px is still open. Route: owner.

## Documentation structure / vocabulary

`core/checks` is absent from this repository, so neither check could run. The glossary defines no forbidden synonyms, so there are no vocabulary hits. The PR touches no `docs/` or runbook paths, so there is no runbook or roadmap finding.

## Recommendations

DR-1 and DR-3 go to product-engineer through drift-reconciliation. DR-2 is optional for the developer. DR-5 is the owner's manual walk.
