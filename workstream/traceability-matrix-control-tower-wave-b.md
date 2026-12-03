# Traceability Matrix — Control Tower, Wave B (verifier, Design Mode)

## Changelog

| Version | Date       | Summary                                                                                     | Author   |
| ------- | ---------- | ------------------------------------------------------------------------------------------- | -------- |
| 1.0     | 2026-12-02 | Initial matrix for Wave B (S-229–S-234, issues #497–#502), built from test plan v1.0. 41 story criteria plus 4 Wave A carry-forwards, 11 PRD acceptance criteria, 193 cases. Rows of §2 are generated from the plan's case tables, so every id here is defined there with the same criteria. | verifier |
| 1.1     | 2026-12-02 | Rebuilt from test plan v1.1 after the owner's decisions D-80–D-88 (Q-1–Q-9). 197 cases: TC-230-38 retired (D-80); TC-230-41, TC-230-42, TC-232-25, TC-232-26, TC-232-27 added; 18 cases rewritten to the decided behaviour. S-230-CF-1 is withdrawn (D-80). §5 marks A-50–A-55, A-57, A-59, A-60 resolved and adds the decisions. | verifier |
| 1.2     | 2026-12-03 | Drift write-back from the S-231 audit (DR-2): S-231-AC-6 reads `< 1m` for a reported zero wait, per D-82. | planner |
| 1.3     | 2026-12-03 | Audit status (planner, Phase 5): every automated case passed in CI on its story head; the qa PRD-scope rollup found all 168 automated case ids in real tests at their planned layer. Manual and live (MV) cases stay open. | planner |

> Companion to [`test-plan-control-tower-wave-b`](test-plan-control-tower-wave-b.md), which defines every case id used here.
> Sources: `workstream/user-stories-control-tower.md` v1.5, `workstream/specification-control-tower.md` v1.4,
> `docs/requirements/prd-control-tower.md` v1.6, `workstream/tasks-control-tower-wave-b-plan.md` v1.0,
> `workstream/decisions-control-tower.md` D-01–D-88, and the read contract as merged in Wave A
> (`docs/reference/tower-read-contract.md` v1.0, `panel/lib/tower/read.ts`).
>
> **Status:** Audit complete (2026-12-03). Every automated case id in §2 is implemented and passed in CI on its story head
> (PRs #551–#556); the per-story verdicts are in `workstream/fidelity-report-S-229.md` … `S-234.md` and the rollup in
> `workstream/fidelity-report-control-tower-wave-b.md`. Row-level "pending" cells are kept from Design Mode; MV-234-xx and
> the owner's manual checks remain open until the live infra pass. The chain is
> `story AC → PRD FR/AC → case ids → observed result → pass / fail / drift`.

## 1. Coverage summary

- Criteria numbered: **45** — 41 story acceptance criteria and 4 Wave A carry-forwards (S-230-CF-1,
  S-230-CF-2, S-232-CF-1, S-233-CF-1).
- Test cases: **197** — L1 44, L2 87, L2.5 19, E2E 25, REV 9, Manual 1, MV 12. Retired: TC-230-38 (D-80).
- Criteria with no test case: **0**. With no positive case: **1**, S-230-CF-1, withdrawn by D-80; TC-230-37
  asserts the withdrawn fields are not shown. With no negative, edge or security case: **0**.
- Conditional cases: **none**. Every expected result that waited on Q-1–Q-9 now cites D-80–D-88.
- Layers: L1 unit (node), L2 component (jsdom), L2.5 integration against real Postgres and Realtime
  (CI only), E2E Playwright on the production build (CI only), REV recorded review, Manual (local,
  recorded), MV live verification by `infra-engineer`.
- A case listed under several criteria is counted once in the totals; the per-story rows count it in
  each story it serves, so they add up to more than 197.

| Story | Issue | Criteria | Cases | L1 | L2 | L2.5 | E2E | REV | Manual | MV |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-229 — Track components and `/DESIGN.md` | #497 | 6 | 22 | 3 | 15 | 0 | 0 | 3 | 1 | 0 |
| S-230 — The hierarchy | #498 | 12 | 64 | 15 | 32 | 9 | 8 | 0 | 0 | 0 |
| S-231 — Times and counts | #499 | 7 | 25 | 5 | 18 | 0 | 2 | 0 | 0 | 0 |
| S-232 — Live updates | #500 | 8 | 44 | 18 | 12 | 6 | 6 | 1 | 0 | 1 |
| S-233 — Stale and scope | #501 | 6 | 26 | 3 | 12 | 2 | 8 | 1 | 0 | 0 |
| S-234 — Wave B close | #502 | 6 | 23 | 3 | 0 | 2 | 1 | 5 | 0 | 12 |

## 2. Story acceptance criteria to test cases

"Positive" lists cases of type `pos`. "Negative, edge, security, property" lists every other type. File
keys are resolved in the plan's "Planned test files" table.

### S-229 — Track components and `/DESIGN.md` (#497)

| Story AC | Criterion (short) | PRD | Positive | Negative, edge, security, property | Layers | Planned test files | Observed result | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-229-AC-1 | `/DESIGN.md` documents the track (node, connector, five results plus "not reported", gap label, overflow scroll), the hierarchy row, the stale treatment and the "not reported" value style, with a changelog row | FR-17, FR-19, FR-27 | TC-229-01 | TC-229-02, TC-229-03 | L1, REV | REVIEW, DSN | pending | — |
| S-229-AC-2 | `ResultTrack` renders eight nodes from a names list and a cell map, or seven when told to merge the last two | FR-17, FR-19, FR-21, AC-12 | TC-229-04, TC-229-05 | TC-229-06, TC-229-07, TC-229-22 | L1, L2 | TRK-C, ACT | pending | — |
| S-229-AC-3 | Each of the five results and a missing cell has a distinct icon and text label; no state by color alone | FR-19, FR-27 | TC-229-08 | TC-229-09, TC-229-10 | L2 | TRK-C | pending | — |
| S-229-AC-4 | A `skipped` node shows its reason; a connector shows its gap label, or nothing when the gap is `null` | FR-19, FR-23, AC-11 | TC-229-11, TC-229-13 | TC-229-12, TC-229-14, TC-229-15 | L2 | TRK-C | pending | — |
| S-229-AC-5 | Every node is keyboard-focusable and exposes name, result and observed time | FR-19 | TC-229-16 | TC-229-17, TC-229-18, TC-229-19 | L2, Manual | TRK-C, GAL | pending | — |
| S-229-AC-6 | No new color token unless §2.4 cannot express a state, and then added there first | — | TC-229-21 | TC-229-20 | L1, REV | DSN, REVIEW | pending | — |

### S-230 — The hierarchy (#498)

| Story AC | Criterion (short) | PRD | Positive | Negative, edge, security, property | Layers | Planned test files | Observed result | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-230-AC-1 | `/tower` renders each repository as a collapsible block with PRD and issue counts and last-reported time; Wave A settings stay reachable | FR-15 | TC-230-01, TC-230-03, SC-09 | TC-230-02, TC-230-04, TC-230-39 | L2, E2E | ROW-C, UI-C, E2E-H | pending | — |
| S-230-AC-2 | A PRD row shows name, status, waves shipped of total, issues shipped of total, a progress bar, last activity | FR-16, AC-9 | TC-230-05 | TC-230-06, TC-230-07 | L2 | ROW-C | pending | — |
| S-230-AC-3 | A wave row shows the eight-stage track, "n of m issues shipped" on Build, and expands to its issues | FR-17, AC-9, AC-10 | TC-230-08, TC-230-09, SC-10 | TC-230-10, TC-230-11 | L2, E2E | ROW-C, E2E-H | pending | — |
| S-230-AC-4 | An issue row shows number, title and eight steps (seven with no wave); Build sub-tasks, audit drift count, coverage value and reason | FR-19–FR-21, AC-11, AC-12 | TC-230-12, TC-230-13, SC-11, CT-B-01 | TC-230-14, TC-230-15, TC-230-16, TC-230-40, RT-11 | L1, L2, E2E | ROW-C, E2E-H, CON | pending | — |
| S-230-AC-5 | Issues with no PRD appear in a "No PRD" group after the PRDs | FR-22 | TC-230-17 | TC-230-18 | L2 | ROW-C | pending | — |
| S-230-AC-6 | Any `null` renders as "not reported", never 0, empty or passed (read with the table of §1, A-50) | FR-27, AC-14 | TC-230-19 | TC-229-10, TC-230-02, TC-230-06, TC-230-11, TC-230-14, TC-230-16, TC-230-20, TC-231-06, RT-11 | L2 | TRK-C, ROW-C, MET-C | pending | — |
| S-230-AC-7 | Expanded rows are kept in the URL; a reload keeps the tree open | FR-15 | TC-230-21, SC-12, TC-230-41 | TC-230-22, TC-230-23, RT-15 | L1, L2, E2E | URL-U, ROW-C, E2E-H | pending | — |
| S-230-AC-8 | Pushed text renders as text; a pull-request link only for an `https://github.com/` URL | §12 security | TC-230-24, TC-230-26 | TC-230-25, SN-21, SN-22, SN-23, RT-16, RT-17 | L1, L2, E2E | LNK-U, ROW-C, DSN, E2E-H | pending | — |
| S-230-AC-9 | The first render calls the read module directly and matches the endpoint's shape | FR-14, D-27 | TC-230-27, TC-230-28, CT-B-07 | TC-230-04, SC-13, CT-B-03, CT-B-04 | L1, L2, L2.5, E2E | ROW-C, REVIEW, DSN, RD-I, E2E-H | pending | — |
| S-230-AC-10 | Hide per PRD, wave, issue; "show hidden" per repository; hidden stays hidden across pushes; hiding never deletes | FR-28, D-58, D-60 | TC-230-29, TC-230-31, TC-230-32, TC-230-35, SC-14, TC-230-36, TC-230-41, TC-230-42 | TC-230-30, TC-230-33, TC-230-34, SN-18, SN-19, SN-20 | L1, L2, L2.5, E2E | HID-U, HID-I, ROW-C, E2E-H, ACT, URL-U | pending | — |
| S-230-CF-1 | Carry-forward 2.6: `models: []` as "not reported" and each pull request's `observed_at`. **Withdrawn by D-80**; only the absence of the fields is asserted | FR-24, FR-39 |  | TC-230-37 | L2 | ROW-C | pending | — |
| S-230-CF-2 | Carry-forward 2.5: hide actions are Server Actions on the static `/tower` route only, under the S-220 D-4 import guard | §12 | TC-230-36 | TC-229-22, SN-18 | L1, E2E | ACT, E2E-H | pending | — |

### S-231 — Times and counts (#499)

| Story AC | Criterion (short) | PRD | Positive | Negative, edge, security, property | Layers | Planned test files | Observed result | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-231-AC-1 | Each connector shows the gap, formatted (`< 1m`, `16m`, `9h 35m`, `3d 4h`) | FR-23 | TC-231-01, TC-231-04 | TC-231-02, TC-231-03, RT-12 | L1, L2 | FMT-U, MET-C | pending | — |
| S-231-AC-2 | An issue row shows elapsed, waiting on you, rework, pull requests as links, event count, workflow agents as tags | FR-24, BR-5 | TC-231-05 | TC-231-06, TC-231-07 | L2 | MET-C | pending | — |
| S-231-AC-3 | A wave row shows elapsed, blocked count, oldest open issue age, rework and pull-request totals | FR-18 | TC-231-08 | TC-231-09 | L2 | MET-C | pending | — |
| S-231-AC-4 | Elapsed on an open issue and waiting on a blocked issue advance without a refetch, at least every 30 s | FR-30 | TC-231-10, TC-231-11 | TC-231-12, TC-231-13, TC-231-14, TC-231-15 | L1, L2 | MET-C, FMT-U | pending | — |
| S-231-AC-5 | Rework 2 for one failed gate and one audit with drift | FR-25, AC-13 | TC-231-16, SC-15 | TC-231-17 | L2, E2E | MET-C, E2E-H | pending | — |
| S-231-AC-6 | Waiting reads "not reported" with no block ever reported, a duration (may be `< 1m`, D-82) when one was | FR-26, AC-14 | TC-231-18, SC-16 | TC-231-19, TC-231-20 | L2, E2E | MET-C, E2E-H | pending | — |
| S-231-AC-7 | A shipped issue shows its final elapsed time and does not tick | FR-24, FR-30 | TC-231-21 | TC-231-22 | L2 | MET-C | pending | — |

### S-232 — Live updates (#500)

| Story AC | Criterion (short) | PRD | Positive | Negative, edge, security, property | Layers | Planned test files | Observed result | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-232-AC-1 | `tower_change_markers` is in the Realtime publication; no other tower table is | FR-29, D-24 | TC-232-01, TC-232-04, MV-234-04 | TC-232-02, TC-232-03, SN-17 | L1, L2.5, REV, MV | STR-I, MIG, REVIEW, LIVE | pending | — |
| S-232-AC-2 | `GET /api/tower/stream` is `text/event-stream`, emits `changed` `{ repository, seq }` after an accepted push and a heartbeat every 25 s; unauthenticated 401 | FR-29, AC-23 | TC-232-05, TC-232-06, TC-232-10, TC-232-12, CT-B-02, CT-B-06 | TC-232-07, TC-232-08, TC-232-09, TC-232-11, SC-17, SN-14, SN-15 | L1, L2, L2.5, E2E | STR-U, STR-I, POL, E2E-RA, DSN, GATE-C | pending | — |
| S-232-AC-3 | With `/tower` open, an accepted push for a visible repository changes its block without a reload | FR-29, AC-15 | SC-18 | SC-19, TC-232-24, TC-232-25 | L2, E2E | E2E-L, LIVE-C | pending | — |
| S-232-AC-4 | Several signals inside one second cause one refetch per repository | D-24 | TC-232-13 | TC-232-14, TC-232-15, TC-232-24, SC-22, SN-24, RT-13 | L1, L2, E2E | LIVE-U, LIVE-C, E2E-L | pending | — |
| S-232-AC-5 | A refetch failure keeps the last good data and marks the block with an error and its time | §13 | TC-232-16 | TC-232-17, SC-20, CT-B-05 | L2, E2E | LIVE-C, E2E-L | pending | — |
| S-232-AC-6 | On stream error: "live updates paused", poll every 30 s, resume the stream when possible | FR-29, D-24 | TC-232-18, TC-232-20, SC-21 | TC-232-19, TC-232-21, TC-232-26, RT-14 | L1, L2, E2E | LIVE-U, LIVE-C, E2E-L | pending | — |
| S-232-AC-7 | The stream carries no tower content, only the repository name and a counter | §12, D-24 | CT-B-06 | TC-232-22, TC-232-23, SN-16, SN-17 | L1, L2.5 | STR-U, STR-I, DSN | pending | — |
| S-232-CF-1 | Carry-forward PE-9: rejected pushes do not bump `tower_change_markers` (decided by D-81) | FR-11, D-35 | TC-232-10, TC-232-27 | TC-232-11 | L2, L2.5 | STR-I, LIVE-C | pending | — |

### S-233 — Stale and scope (#501)

| Story AC | Criterion (short) | PRD | Positive | Negative, edge, security, property | Layers | Planned test files | Observed result | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-233-AC-1 | A `stale` repository shows a "stale" pill and last-reported time; its body is dimmed, readable, expandable | FR-31, AC-16 | TC-233-01, SC-23 | TC-229-03, TC-233-02, TC-233-03, SC-24, SC-25, TC-233-15 | L2, E2E, REV | REVIEW, STL-C, E2E-S | pending | — |
| S-233-AC-2 | A repository with no open work is never shown stale | FR-31, AC-17 | TC-233-04, SC-26 | TC-233-05, TC-233-06 | L2, E2E | STL-C, E2E-S | pending | — |
| S-233-AC-3 | Scope defaults to Recent and offers Everything; the choice is in the URL and survives a reload | FR-28 | TC-233-07, TC-233-08, SC-27 | TC-233-09, RT-15 | L1, L2, E2E | STL-C, URL-U, E2E-S | pending | — |
| S-233-AC-4 | Recent hides an issue shipped more than 14 days ago; Everything shows it with times and counts | FR-28, AC-18 | SC-28 | TC-233-10 | L2, E2E | E2E-S, STL-C | pending | — |
| S-233-AC-5 | A live refetch keeps the selected scope | FR-28, FR-29 | TC-233-11, SC-29 | TC-233-16 | L2, E2E | LIVE-C, E2E-S | pending | — |
| S-233-CF-1 | Carry-forward PE-12: render `rejected_since` for a repository that never had an accepted push | FR-11, D-35 | TC-233-12, TC-233-13 | TC-233-14, SC-30 | L2, L2.5, E2E | STL-C, RD-I, E2E-S | pending | — |

### S-234 — Wave B close (#502)

| Story AC | Criterion (short) | PRD | Positive | Negative, edge, security, property | Layers | Planned test files | Observed result | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-234-AC-1 | One seeded E2E scenario covers AC-9–AC-12, AC-14–AC-18 and AC-23 and is green in CI | AC-9–AC-18, AC-23 | SC-31, TC-234-01, CT-B-01 | TC-234-02 | L1, E2E, REV | E2E-W, REVIEW, DSN, CON | pending | — |
| S-234-AC-2 | The integration suite reports measured ingest and tree-read timings against spec §11 | spec §11 | TC-234-03 | TC-234-04, TC-234-05 | L1, L2.5 | TIM | pending | — |
| S-234-AC-3 | `docs/tech.md`, `docs/product.md`, `docs/runbooks/control-tower.md` describe the hierarchy, the stream and the fallback | — | TC-234-06 | TC-234-07 | REV | REVIEW | pending | — |
| S-234-AC-4 | The publication migration is applied live after owner confirmation; the panel is deployed; the release gate passes | D-53, D-30 | MV-234-01, MV-234-04, MV-234-06 | MV-234-02, MV-234-03, MV-234-05, MV-234-07, MV-234-11, MV-234-12 | MV | LIVE | pending | — |
| S-234-AC-5 | On the live panel a hand-made snapshot renders as a hierarchy and a following event changes it without a reload | FR-15–FR-29 | MV-234-08, MV-234-09 | MV-234-10 | MV | LIVE | pending | — |
| S-234-AC-6 | The `docs/roadmap.md` Wave B row is updated in the consolidated PR | — | TC-234-08 | TC-234-09 | REV | REVIEW | pending | — |
## 3. PRD acceptance criteria in Wave B scope

The data half of AC-9–AC-18 is proven by S-222 and S-225 (Wave A matrix). These rows cover the page.

| PRD AC | Validation (PRD) | Story criteria | Cases | Layers | Note |
| --- | --- | --- | --- | --- | --- |
| AC-9 | E2E | S-230-AC-2, S-230-AC-3, S-234-AC-1 | SC-09, TC-230-05, TC-230-08, SC-31 | L2, E2E | — |
| AC-10 | Unit, E2E | S-230-AC-3, S-234-AC-1 | TC-230-09, SC-10, SC-31 | L2, E2E | — |
| AC-11 | Unit, E2E | S-229-AC-4, S-230-AC-4, S-234-AC-1 | TC-229-11, TC-230-12, TC-230-15, SC-11, SC-31 | L2, E2E | — |
| AC-12 | Unit | S-229-AC-2, S-230-AC-4, S-234-AC-1 | TC-229-05, TC-230-13, SC-11, SC-31 | L2, E2E | — |
| AC-13 | Integration, Unit | S-231-AC-5 | TC-231-16, SC-15 | L2, E2E | Integration half in Wave A (S-222) |
| AC-14 | Unit, E2E | S-230-AC-6, S-231-AC-6, S-234-AC-1 | TC-230-14, TC-230-19, TC-231-18, TC-231-19, TC-231-20, SC-16, SC-31, RT-11 | L2, E2E | **Token half deferred to Wave C** (D-80); TC-231-20 asserts no token value is shown |
| AC-15 | E2E | S-232-AC-3, S-234-AC-5 | SC-18, SC-22, SC-31, MV-234-09 | E2E, MV | — |
| AC-16 | Unit, E2E | S-233-AC-1, S-234-AC-1 | TC-233-01, SC-23, SC-24, SC-31 | L2, E2E | Staleness itself is decided by `read.ts` (Wave A TC-225-10) |
| AC-17 | Unit | S-233-AC-2, S-234-AC-1 | TC-233-04, SC-26, SC-31 | L2, E2E | — |
| AC-18 | E2E | S-233-AC-4, S-234-AC-1 | SC-28, SC-31 | E2E | Window boundary in Wave A (TC-225-12) |
| AC-23 | Release gate | S-232-AC-2, S-234-AC-1, S-234-AC-4 | SN-14, SC-17, SC-31, MV-234-07 | L2, E2E, MV | The stream joins `/tower` and the read endpoints |

## 4. PRD functional requirements in Wave B scope

| PRD FR | Cases |
| --- | --- |
| FR-15 repository list and expansion | TC-230-01, TC-230-04, SC-09, TC-230-21, TC-230-22, SC-12 |
| FR-16 PRD row | TC-230-05, TC-230-06, TC-230-07 |
| FR-17 wave stages | TC-229-04, TC-230-08, TC-230-09, SC-10 |
| FR-18 wave metrics | TC-231-08, TC-231-09 |
| FR-19 issue steps and results | TC-229-08 to TC-229-18, TC-230-12 |
| FR-20 Build, audit and coverage detail | TC-230-12, TC-230-14, TC-230-15, SC-11 |
| FR-21 Merged and Shipped as one | TC-229-05, TC-229-14, TC-230-13 |
| FR-22 "No PRD" and "No wave" groups | TC-230-17, TC-230-18 |
| FR-23 time between steps | TC-229-13, TC-229-14, TC-231-01 to TC-231-04, RT-12 |
| FR-24 issue metrics | TC-231-05 to TC-231-07, TC-230-37 (TC-230-38 retired, D-80) |
| FR-25 rework | TC-231-16, TC-231-17, SC-15 |
| FR-26 waiting on the owner | TC-231-11, TC-231-18, TC-231-19, SC-16 |
| FR-27 "not reported", never zero | TC-229-10, TC-230-14, TC-230-19, TC-230-20, RT-11 |
| FR-28 window, filter, hide by hand | TC-230-29 to TC-230-36, TC-230-41, TC-230-42, SC-14, TC-233-07 to TC-233-11, SC-27, SC-28 |
| FR-29 live without reload | TC-232-01 to TC-232-27, SC-18 to SC-22, RT-13, RT-14 |
| FR-30 ticking elapsed time | TC-231-10 to TC-231-15 |
| FR-31 stale flag | TC-233-01 to TC-233-06, SC-23 to SC-26 |
| FR-32 never-pushed empty state | TC-230-02, TC-233-12, SC-30 |
| BR-2 no manual status; BR-5 "workflow agent" | TC-230-39, TC-231-05 |
| Spec §12 text-only rendering, GitHub-only links | TC-230-24 to TC-230-26, SN-21 to SN-23, RT-16, RT-17 |

## 5. Findings

Defined in the plan's §8. All are advisory and non-blocking.

| ID | Impact | Short form | Route | Status |
| --- | --- | --- | --- | --- |
| A-47 | Major | Dev gallery import of `components/tower/` breaks the S-220 D-4 guard | `developer` (S-229); #543 | Open |
| A-48 | Minor | Migration guard refuses `alter publication`; S-232 needs a one-statement exception | `developer` (S-232) | Open |
| A-49 | Minor | Render tests planned under `tests/unit/` (node) belong in `tests/component/` | `planner`; #543 | Open |
| A-50 | Major | "Any null renders not reported" is too broad for the merged contract; the plan's null table needs confirmation | #543 | Resolved by D-83 |
| A-51 | Major | Carry-forward 2.6 (models, PR `observed_at`) is not in read contract v1; AC-14's token half untestable | #543 | Resolved by D-80 |
| A-52 | Minor | Duration text underspecified (`0m` vs `< 1m`, zero components, rounding); no `/DESIGN.md` §7.2 row | `ux-engineer`/`developer`; #543 | Resolved by D-82 |
| A-53 | Minor | Polling the list endpoint cannot update expanded trees | #543 | Resolved by D-84 |
| A-54 | Minor | Hide actions undefined in spec §6.3 and the contract document | #543 | Resolved by D-85 |
| A-55 | Minor | `/DESIGN.md` states no contrast level for the dimmed body | `ux-engineer` (S-229) | Resolved by D-88 |
| A-56 | Minor | The stream is missing from `docs/reference/tower-read-contract.md` | `developer` (S-232), `technical-writer` | Open |
| A-57 | Minor | Live edge behaviour undefined (unknown, removed, collapsed repository; session end) | #543 | Resolved by D-86 |
| A-58 | Minor | E2E staleness needs one SQL backdate; literal fixture `sent_at` fails after 2026-12-26 | `qa-engineer` | Open |
| A-59 | Minor | PE-9 still open: rejections do not bump the change marker | #543 | Resolved by D-81 |
| A-60 | Minor | Waiting on a shipped issue with an open block: tick or freeze | #543 | Resolved by D-87 |
| A-61 | Minor | No release-gate probe for the stream | #543 (optional) | Open |
| A-62 | Minor | Wave A's "hierarchy arrives with the next wave" note and TC-226-11 must change | `developer` (S-230) | Open |
