# Compliance Test Plan — Control Tower, Wave B (verifier, Design Mode)

## Changelog

| Version | Date       | Summary                                                                                              | Author   |
| ------- | ---------- | ---------------------------------------------------------------------------------------------------- | -------- |
| 1.0     | 2026-12-02 | Initial plan for Wave B (S-229–S-234, issues #497–#502) from stories v1.5, spec v1.4, PRD v1.6, decisions D-01–D-79 and task list `tasks-control-tower-wave-b-plan.md` v1.0. Designed against the read contract as merged in Wave A (`docs/reference/tower-read-contract.md` v1.0, `panel/lib/tower/read.ts`). 41 story criteria and 4 Wave A carry-forwards are numbered; 11 PRD acceptance criteria are in scope. Case ids continue Wave A's sequences (SC-09, SN-14, EC-34, RT-11); findings continue at A-47. | verifier |
| 1.1     | 2026-12-02 | The owner accepted all nine recommendations (Q-1–Q-9) as D-80–D-88. Every conditional or proposed expected result now states the decided behaviour and cites its decision. **Retired:** TC-230-38 (D-80; carry-forward 2.6 dropped). **Rewritten:** TC-229-02, TC-229-03, TC-230-33, TC-230-35, SC-14, TC-231-02, TC-231-19, TC-231-22, TC-232-11, TC-232-21, SC-19, TC-232-17, SC-23, EC-42, EC-50, EC-51, EC-53, EC-54. **Added:** TC-230-41, TC-230-42, TC-232-25, TC-232-26, TC-232-27. The §1 null table is confirmed (D-83). §8: A-50–A-55, A-57, A-59 and A-60 resolved; A-56 and A-58 stay open (no decision needed, owners named); §8.3 is a resolution table. 197 cases. | verifier |
| 1.2     | 2026-12-03 | Drift write-back from the S-230 audit (DR-3): TC-230-27 accepts the read module reached through a server-only module (`lib/tower/page-data.ts`); still no HTTP call. | planner |
| 1.3     | 2026-12-03 | Drift write-back from the S-231 audit (DR-2): S-231-AC-6 reads `< 1m` for a reported zero wait, per D-82. | planner |
| 1.4     | 2026-12-03 | Drift write-back from the S-233 audit (DR-4): SC-27 asserts the click's `scope=all` request and the server-rendered Everything tree after reload; the open tree makes no request after reload (SC-13). | planner |
| 1.5     | 2026-12-03 | Drift write-back from the S-234 audit: TC-234-03 states the 5× ceiling (DR-6); SC-31 uses the `auth.setup.ts` session after the logged-out refusals (DR-9). EC-62 and MV-234-10 already match the fixed stream (503 → "Live updates paused" and polling). | planner |

> A test-first plan, written before the implementation. Companion:
> [`traceability-matrix-control-tower-wave-b`](traceability-matrix-control-tower-wave-b.md).
>
> **Status:** Design Mode, so there is no verdict. The plan adds to the existing gates (`test`, `lint`,
> `format:check`, `typecheck`, `audit`) and blocks nothing. Every story criterion and carry-forward has at
> least one positive case and one negative, edge or security case, except S-230-CF-1, which D-80 withdrew
> (TC-230-37 asserts the withdrawn fields are not shown). 197 cases are specified: L1 44, L2 87, L2.5 19,
> E2E 25, REV 9, Manual 1, MV 12 (TC-230-38 retired). Sixteen findings (A-47–A-62, §8) record where stories
> v1.5 or spec v1.4 disagree with the merged code or leave an input undefined. The nine open questions are
> decided (D-80–D-88, §8.3), so no case carries a conditional expected result.

## 1. Source input summary

- **Mode:** Design. **Input type:** stories (six, Wave B only), with the merged read contract, the spec and
  the PRD as authority, in that order for the read side.
- **Sources read:** `workstream/user-stories-control-tower.md` v1.5 (Wave B, lines 685–1121);
  `workstream/specification-control-tower.md` v1.4 (§6.2, §6.3, §7, §8.3, §9, §10.3, §10.4, §11, §12, §14,
  §15); `docs/requirements/prd-control-tower.md` v1.6 (FR-15–FR-32, AC-9–AC-18, AC-23);
  `workstream/decisions-control-tower.md` D-01–D-79; `workstream/tasks-control-tower-wave-b-plan.md` v1.0;
  `/DESIGN.md` v1.15 (§2.4, §3.4, §5.10, §6.4, §7); `/TESTING.md`; the Wave A plan v1.8, matrix v1.2 and
  rollup fidelity report; and the merged code: `panel/lib/tower/read.ts`, `read-handlers.ts`, `ui.ts`,
  `panel/components/tower/*`, `panel/app/(panel)/tower/*`, `panel/lib/auth/route-policy.ts`,
  `panel/proxy.ts`, the tower migrations, `panel/tests/unit/tower-actions.test.ts`,
  `panel/tests/unit/tower-migrations.test.ts` and `panel/tests/fixtures/tower/` (including `read-*.json`).
- **Authority rule.** Where stories v1.5 or spec v1.4 disagree with the merged read contract, the cases
  follow the merged contract and the disagreement is a finding routed to
  [#543](https://github.com/llipe/dev-tasks-agent-fleet/issues/543). The merged differences that matter
  here: `title`, `name`, `status` are nullable; `scope` values are `recent` and `all`; `show_hidden` exists;
  version 1 carries **no** token totals, models or pull-request `observed_at` (A-51); the stream is not in
  the contract document yet (A-56).
- **Out of scope:** Wave C (FR-33–FR-39, AC-20–AC-22), the token-state indicator
  ([#544](https://github.com/llipe/dev-tasks-agent-fleet/issues/544)), the data half of AC-9–AC-18 already
  proven by S-222 and S-225, and AC-19.
- **Layers and runners (`/TESTING.md`):**

| Layer  | Runner                                                        | Used here for                                                                                   |
| ------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| L1     | Vitest `unit` project, `panel/tests/unit/` (node)             | Duration formatter, URL state, link rule, signal grouping, fallback state machine, stream relay with a fake Realtime, hide-action cores, source scans |
| L2     | Vitest `component` project, `panel/tests/component/` (jsdom)  | Track, rows, metrics, live hook with a fake `EventSource`, stale and scope rendering, the proxy gate |
| L2.5   | Vitest `integration` project against the local Supabase stack | Publication membership, the stream relay on real Realtime, hide persistence, timing report. **CI only** here (no Docker locally; `REQUIRE_LOCAL_DB=1` turns a skip into a failure) |
| E2E    | Playwright, `panel/tests/e2e/`, production build, real stack  | Hierarchy, live update, fallback, stale and scope, auth, the consolidated Wave B scenario. **CI only** |
| REV    | A recorded review or script run in the story PR               | `/DESIGN.md`, documents, roadmap row, CI evidence                                                |
| Manual | A person, locally, with recorded evidence                     | The dev gallery (404 in a production build, so not E2E), keyboard walk, narrow widths           |
| MV     | `infra-engineer`, on the live project, recorded in `infra/changes/<date>-control-tower-wave-b/` | S-234's live migration, deploy, release gate and live proof |

- **Seeding.** E2E seeds only by pushing fixtures through `POST /api/tower/ingest` with a token stored as
  `tower-ingest-smoke.spec.ts` stores one. One SQL set-up is allowed, because the received time is the
  database's clock and no push can make it older: **backdating `tower_repositories.last_accepted_at`** for
  the staleness cases (A-58). Nothing else is written by SQL in E2E, and no E2E case asserts on a table.
- **Fixture builder.** Every pushed fixture goes through a builder that sets a fresh `push_id`, `sent_at`
  = now, and shifts every `observed_at` by a chosen offset from now. A fixture sent with its literal
  `sent_at` (2026-11-26) is refused with 422 from 2026-12-26 on (D-61), so a literal send is a defect.
- **New fixture.** `panel/tests/fixtures/tower/valid-snapshot-hierarchy.json`: two PRDs (`ops-console`
  with waves `Wave A` and `Wave B`; `docs-refresh` with one wave whose roadmap row is Done, `ship`
  `passed` and no `audit`), an issue with no wave (PRD `ops-console`), an issue with no PRD, an issue with
  coverage `SKIPPED` and a reason, an issue with a failed quality gate and a later pass plus an audit with
  drift, an issue with no block and an issue with a block, a pull request with a GitHub URL and one with a
  `javascript:` URL, and a title holding markup. Being `valid-*`, the S-221 contract suite validates it
  automatically (CT-B-01).
- **Clock control.** Components take `nowMs` from the server for the first render and one shared clock
  afterwards. L1 and L2 use fake timers; E2E uses Playwright's `page.clock` to move time forward.
- **Accessible names.** A node's name is `<step or stage label>, <result label>, observed <YYYY-MM-DD
  HH:MM:SS UTC>` (DESIGN §7.1 absolute form), with `, reason: <reason>` for a skipped node. A missing cell
  is `<label>, not reported`. Exact punctuation is set by `/DESIGN.md` in S-229; the cases assert the three
  parts, not the punctuation.

### Null semantics (confirmed by the owner, D-83)

S-230-AC-6 says any `null` renders as "not reported"; D-83 narrows it to this table. In the merged contract some `null`s mean
"not reported" and others mean "none" or "not yet". Rendering "not reported" for an open issue's
`shipped_at` would be wrong, so the cases use this table (D-83).

| Field (merged contract)                                       | `null` means                    | The page shows                                   |
| ------------------------------------------------------------- | ------------------------------- | ------------------------------------------------ |
| A step or stage cell                                          | not reported                    | A distinct "not reported" node                   |
| Cell `reason` on a `skipped` cell                             | not reported                    | "reason not reported"                            |
| PRD `title`, wave `name`, issue `title`                       | not reported                    | The key (slug, wave key, `#number`) and "title not reported" |
| PRD `status`, `last_activity_at`                              | not reported                    | "not reported"                                   |
| `subtasks`, `drift_findings`, `coverage_gate`                 | not reported                    | "not reported" on Build, Fidelity audit, Coverage gate |
| `coverage_gate.reason` with `SKIPPED` or `FAIL`               | not reported                    | The value and "reason not reported"              |
| Issue or wave `first_observed_at`                             | not reported                    | Elapsed "not reported"                           |
| `waiting_seconds` and `waiting_since` both `null`             | no block ever reported          | Waiting on you "not reported"                    |
| `waiting_since` `null`, `waiting_seconds` a number            | no open block                   | The closed total, not ticking                    |
| `shipped_at`                                                  | not shipped                     | Elapsed ticks; no ship time                      |
| Wave `oldest_open_issue_since`                                | no open issue                   | "no open issue"                                  |
| `last_accepted_at`                                            | no accepted push                | The FR-32 empty state, no time                   |
| `last_received_at`, `last_push_outcome`, `rejected_since`     | none                            | The field is not shown (Wave A behaviour)        |
| Pull request `url`                                            | not reported                    | `#number` as text, no link                       |
| `evidence`, wave `scope`, pull request `state`/`base`         | not reported                    | Nothing                                          |
| `step_gaps_seconds[i]`                                        | not computable                  | No gap label (S-229-AC-4)                        |

A reported `0` always renders as `0` (or `0/0`, or a zero duration), never as "not reported".

### Planned test files

| Key     | File                                                                 | State                    |
| ------- | -------------------------------------------------------------------- | ------------------------ |
| DSN     | `panel/tests/unit/tower-design-contract.test.ts`                     | new, proposed by this plan (S-229) |
| TRK-C   | `panel/tests/component/tower-result-track.test.tsx`                  | new (S-229); the task list names `tests/unit/`, see A-49 |
| ROW-C   | `panel/tests/component/tower-rows.test.tsx`                          | new (S-230); see A-49    |
| URL-U   | `panel/tests/unit/tower-url-state.test.ts`                           | new, proposed by this plan (S-230, S-233) |
| LNK-U   | `panel/tests/unit/tower-links.test.ts`                               | new, proposed by this plan (S-230) |
| HID-U   | `panel/tests/unit/tower-hide.test.ts`                                | new, proposed by this plan (S-230) |
| HID-I   | `panel/tests/integration/tower-hide.test.ts`                         | new, proposed by this plan (S-230) |
| ACT     | `panel/tests/unit/tower-actions.test.ts`                             | existing, extended (S-230) |
| UI-C    | `panel/tests/component/tower-repositories.test.tsx`                  | existing, must stay green except the next-wave note (A-62) |
| RD-I    | `panel/tests/integration/tower-read.test.ts`                         | existing, extended (S-230, S-233) |
| FMT-U   | `panel/tests/unit/tower-format-duration.test.ts`                     | new (S-231)              |
| MET-C   | `panel/tests/component/tower-metrics.test.tsx`                       | new (S-231); see A-49    |
| MIG     | `panel/tests/unit/tower-migrations.test.ts`                          | existing, extended (S-232, A-48) |
| STR-U   | `panel/tests/unit/tower-stream.test.ts`                              | new, proposed by this plan (S-232) |
| STR-I   | `panel/tests/integration/tower-stream.test.ts`                       | new, proposed by this plan (S-232) |
| LIVE-U  | `panel/tests/unit/tower-live.test.ts`                                | new (S-232)              |
| LIVE-C  | `panel/tests/component/tower-live.test.tsx`                          | new, proposed by this plan (S-232) |
| POL     | `panel/tests/unit/auth-route-policy.test.ts`                         | existing, extended       |
| GATE-C  | `panel/tests/component/proxy-gate.test.ts`                           | existing, extended       |
| STL-C   | `panel/tests/component/tower-stale-scope.test.tsx`                   | new, proposed by this plan (S-233) |
| E2E-H   | `panel/tests/e2e/tower-hierarchy.spec.ts`                            | new (S-230, S-231)       |
| E2E-L   | `panel/tests/e2e/tower-live.spec.ts`                                 | new (S-232)              |
| E2E-S   | `panel/tests/e2e/tower-stale-scope.spec.ts`                          | new (S-233)              |
| E2E-RA  | `panel/tests/e2e/tower-read-auth.spec.ts`                            | existing, extended (S-232, S-234) |
| E2E-W   | `panel/tests/e2e/tower-wave-b.spec.ts`                               | new (S-234), the one seeded scenario |
| TIM     | `panel/tests/integration/tower-timing.test.ts`                       | new (S-234)              |
| CON     | `panel/tests/unit/tower-contract.test.ts`                            | existing, unchanged (validates the new fixture) |
| REVIEW  | No test file. A recorded review or script run in the story PR        | —                        |
| GAL     | `panel/app/(panel)/dev/gallery/` walked by hand                      | Manual                   |
| LIVE    | `infra/changes/<date>-control-tower-wave-b/`                         | new (S-234)              |

## 2. Acceptance-criteria extraction

Criteria are numbered in the order of each story's checklist in stories v1.5. The text is shortened; the
story is the authority. Carry-forwards from Wave A are numbered `CF-n` under the story the task list
attaches them to.

| ID | Criterion (short) | PRD |
| --- | --- | --- |
| S-229-AC-1 | `/DESIGN.md` documents the track (node, connector, five results plus "not reported", gap label, overflow scroll), the hierarchy row, the stale treatment and the "not reported" value style, with a changelog row | FR-17, FR-19, FR-27 |
| S-229-AC-2 | `ResultTrack` renders eight nodes from a names list and a cell map, or seven when told to merge the last two | FR-17, FR-19, FR-21, AC-12 |
| S-229-AC-3 | Each of the five results and a missing cell has a distinct icon and text label; no state by color alone | FR-19, FR-27 |
| S-229-AC-4 | A `skipped` node shows its reason; a connector shows its gap label, or nothing when the gap is `null` | FR-19, FR-23, AC-11 |
| S-229-AC-5 | Every node is keyboard-focusable and exposes name, result and observed time | FR-19 |
| S-229-AC-6 | No new color token unless §2.4 cannot express a state, and then added there first | — |
| S-230-AC-1 | `/tower` renders each repository as a collapsible block with PRD and issue counts and last-reported time; Wave A settings stay reachable | FR-15 |
| S-230-AC-2 | A PRD row shows name, status, waves shipped of total, issues shipped of total, a progress bar, last activity | FR-16, AC-9 |
| S-230-AC-3 | A wave row shows the eight-stage track, "n of m issues shipped" on Build, and expands to its issues | FR-17, AC-9, AC-10 |
| S-230-AC-4 | An issue row shows number, title and eight steps (seven with no wave); Build sub-tasks, audit drift count, coverage value and reason | FR-19–FR-21, AC-11, AC-12 |
| S-230-AC-5 | Issues with no PRD appear in a "No PRD" group after the PRDs | FR-22 |
| S-230-AC-6 | Any `null` renders as "not reported", never 0, empty or passed (read with the table of §1, A-50) | FR-27, AC-14 |
| S-230-AC-7 | Expanded rows are kept in the URL; a reload keeps the tree open | FR-15 |
| S-230-AC-8 | Pushed text renders as text; a pull-request link only for an `https://github.com/` URL | §12 security |
| S-230-AC-9 | The first render calls the read module directly and matches the endpoint's shape | FR-14, D-27 |
| S-230-AC-10 | Hide per PRD, wave, issue; "show hidden" per repository; hidden stays hidden across pushes; hiding never deletes | FR-28, D-58, D-60 |
| S-230-CF-1 | Carry-forward 2.6: `models: []` as "not reported" and each pull request's `observed_at`. **Withdrawn by D-80**; only the absence of the fields is asserted | FR-24, FR-39 |
| S-230-CF-2 | Carry-forward 2.5: hide actions are Server Actions on the static `/tower` route only, under the S-220 D-4 import guard | §12 |
| S-231-AC-1 | Each connector shows the gap, formatted (`< 1m`, `16m`, `9h 35m`, `3d 4h`) | FR-23 |
| S-231-AC-2 | An issue row shows elapsed, waiting on you, rework, pull requests as links, event count, workflow agents as tags | FR-24, BR-5 |
| S-231-AC-3 | A wave row shows elapsed, blocked count, oldest open issue age, rework and pull-request totals | FR-18 |
| S-231-AC-4 | Elapsed on an open issue and waiting on a blocked issue advance without a refetch, at least every 30 s | FR-30 |
| S-231-AC-5 | Rework 2 for one failed gate and one audit with drift | FR-25, AC-13 |
| S-231-AC-6 | Waiting reads "not reported" with no block ever reported, a duration (may be `< 1m`, D-82) when one was | FR-26, AC-14 |
| S-231-AC-7 | A shipped issue shows its final elapsed time and does not tick | FR-24, FR-30 |
| S-232-AC-1 | `tower_change_markers` is in the Realtime publication; no other tower table is | FR-29, D-24 |
| S-232-AC-2 | `GET /api/tower/stream` is `text/event-stream`, emits `changed` `{ repository, seq }` after an accepted push and a heartbeat every 25 s; unauthenticated 401 | FR-29, AC-23 |
| S-232-AC-3 | With `/tower` open, an accepted push for a visible repository changes its block without a reload | FR-29, AC-15 |
| S-232-AC-4 | Several signals inside one second cause one refetch per repository | D-24 |
| S-232-AC-5 | A refetch failure keeps the last good data and marks the block with an error and its time | §13 |
| S-232-AC-6 | On stream error: "live updates paused", poll every 30 s, resume the stream when possible | FR-29, D-24 |
| S-232-AC-7 | The stream carries no tower content, only the repository name and a counter | §12, D-24 |
| S-232-CF-1 | Carry-forward PE-9: rejected pushes do not bump `tower_change_markers` (decided by D-81) | FR-11, D-35 |
| S-233-AC-1 | A `stale` repository shows a "stale" pill and last-reported time; its body is dimmed, readable, expandable | FR-31, AC-16 |
| S-233-AC-2 | A repository with no open work is never shown stale | FR-31, AC-17 |
| S-233-AC-3 | Scope defaults to Recent and offers Everything; the choice is in the URL and survives a reload | FR-28 |
| S-233-AC-4 | Recent hides an issue shipped more than 14 days ago; Everything shows it with times and counts | FR-28, AC-18 |
| S-233-AC-5 | A live refetch keeps the selected scope | FR-28, FR-29 |
| S-233-CF-1 | Carry-forward PE-12: render `rejected_since` for a repository that never had an accepted push | FR-11, D-35 |
| S-234-AC-1 | One seeded E2E scenario covers AC-9–AC-12, AC-14–AC-18 and AC-23 and is green in CI | AC-9–AC-18, AC-23 |
| S-234-AC-2 | The integration suite reports measured ingest and tree-read timings against spec §11 | spec §11 |
| S-234-AC-3 | `docs/tech.md`, `docs/product.md`, `docs/runbooks/control-tower.md` describe the hierarchy, the stream and the fallback | — |
| S-234-AC-4 | The publication migration is applied live after owner confirmation; the panel is deployed; the release gate passes | D-53, D-30 |
| S-234-AC-5 | On the live panel a hand-made snapshot renders as a hierarchy and a following event changes it without a reload | FR-15–FR-29 |
| S-234-AC-6 | The `docs/roadmap.md` Wave B row is updated in the consolidated PR | — |

## 3. Test cases by story

Type: `pos` positive, `neg` negative, `edge` edge, `sec` security-negative, `prop` property. Expected results that an
owner decision settled cite it (D-80–D-88, §8.3).

### 3.1 S-229 — Track components and `/DESIGN.md` (#497)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-229-01 | S-229-AC-1 | REV | pos | REVIEW | The S-229 PR | Read the `/DESIGN.md` diff | A Wave B section documents the node, the connector, the five results and "not reported", the gap label, horizontal scroll on overflow, the collapsible hierarchy row, the stale treatment and the "not reported" value style. A changelog row names S-229. It is in the same PR as the components |
| TC-229-02 | S-229-AC-1 | L1 | neg | DSN | `/DESIGN.md` | Parse it | The track section exists and names all six states (`passed`, `failed`, `skipped`, `in progress`, `pending`, `not reported`); §7.2 has the D-82 duration row (`< 1m`, `16m`, `1h 0m`, `9h 35m`, `1d 0h`, `3d 4h`, floored); the stale treatment states WCAG 2.1 AA, 4.5:1 (D-88). The newest changelog row is at the top. The test fails on a missing state, so a later edit cannot drop one silently |
| TC-229-03 | S-229-AC-1, S-233-AC-1 | REV | edge | REVIEW | The S-229 PR | Read the stale treatment | It states the dimming method and that dimmed text meets WCAG 2.1 AA, 4.5:1 against its background (D-88) |
| TC-229-04 | S-229-AC-2 | L2 | pos | TRK-C | The eight stage names and a cell map with all eight cells | Render `ResultTrack` | Eight nodes, in the order of the names list, each labelled with its stage name |
| TC-229-05 | S-229-AC-2, AC-12 | L2 | pos | TRK-C | The eight step names; `merged` `null`, `shipped` `passed` | Render with the merge option | Seven nodes. The seventh is labelled as Merged and Shipped together and shows the `shipped` cell's result |
| TC-229-06 | S-229-AC-2 | L2 | edge | TRK-C | An empty cell map | Render with eight names, then with the merge option | Eight, then seven, "not reported" nodes. No node reads passed or pending. No error |
| TC-229-07 | S-229-AC-2 | L2 | neg | TRK-C | A cell map with keys in a different order and one unknown key | Render | Nodes follow the names list. The unknown key renders nothing |
| TC-229-08 | S-229-AC-3 | L2 | pos | TRK-C | One cell each of `passed`, `failed`, `skipped`, `in_progress`, `pending`, and one missing | Render | Six distinct icons (distinct glyph identifiers) and six distinct text labels |
| TC-229-09 | S-229-AC-3 | L2 | neg | TRK-C | The six states of TC-229-08 | Render each node, strip every `class` and `style` attribute, compare the markup | The six stripped renderings are pairwise different, so no pair differs only by color |
| TC-229-10 | S-229-AC-3, S-230-AC-6 | L2 | edge | TRK-C | A `pending` cell and a missing cell | Render | They differ: "pending" and "not reported" (the contract's `null` is not `pending`) |
| TC-229-11 | S-229-AC-4, AC-11 | L2 | pos | TRK-C | A `skipped` cell with reason `docs-only change` | Render | The node shows the reason as visible text or an accessible description reachable from the node |
| TC-229-12 | S-229-AC-4 | L2 | neg | TRK-C | A `skipped` cell with reason `null` | Render | "skipped" and "reason not reported". No empty quotes, no "null" |
| TC-229-13 | S-229-AC-4 | L2 | pos | TRK-C | Gap labels for seven connectors, one `null` | Render | Six connectors show their label. The `null` connector shows no label: no `0`, `—` or "not reported" |
| TC-229-14 | S-229-AC-4 | L2 | edge | TRK-C | Seven-node mode with seven gaps whose sixth is `null` (D-69) | Render | The connector between Fidelity audit and the merged node shows the seventh gap. The sixth gap is not shown anywhere |
| TC-229-15 | S-229-AC-4 | L2 | edge | TRK-C | A `skipped` reason of 1,000 characters (the cap) | Render | The full reason is in the accessible description. The visible text may be truncated with a visible marker; no text is lost to assistive technology |
| TC-229-16 | S-229-AC-5 | L2 | pos | TRK-C | Eight cells with known `observed_at` | Tab through the rendered track | Every node receives focus in order. Each accessible name holds the label, the result label and the absolute UTC time |
| TC-229-17 | S-229-AC-5 | L2 | neg | TRK-C | A missing cell | Read the node's accessible name | Label and "not reported", with no time: no `1970`, "Invalid Date" or "undefined" |
| TC-229-18 | S-229-AC-5 | L2 | edge | TRK-C | A `skipped` cell | Read the node's accessible name or description | It includes the reason |
| TC-229-19 | S-229-AC-5 | Manual | edge | GAL | The dev gallery locally (`next dev`) | Walk every state by keyboard at 390 px and 1440 px wide; record a screen capture | Each node takes visible focus (the §6.4 ring); the track scrolls horizontally inside its container, never the page; the focused node scrolls into view |
| TC-229-20 | S-229-AC-6 | L1 | neg | DSN | Every CSS module under the track and hierarchy components | Scan for color literals | No hex, `rgb()`, `hsl()` or named color other than `transparent` and `currentColor`. Every `var(--…)` color is defined in the global CSS and listed in `/DESIGN.md` §2 |
| TC-229-21 | S-229-AC-6 | REV | pos | REVIEW | The S-229 PR | Compare the global CSS and `/DESIGN.md` §2.4 diffs | No new color token; or each new one is in §2.4 with a changelog row in the same PR, and the PR says why §2.4 could not express the state |
| TC-229-22 | S-229-AC-2, S-230-CF-2 | L1 | sec | ACT | The S-220 D-4 import guard | Run it after the gallery imports the track components | The guard stays green without being weakened for action-importing files: the presentational components live outside the guarded set or the guard is narrowed to files that reach the actions module (A-47) |

### 3.2 S-230 — The hierarchy (#498)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-230-01 | S-230-AC-1 | L2 | pos | ROW-C | `acme/console` from `read-list.json` | Render `RepositoryBlock` | Heading `acme/console`; "2 PRDs" and "8 issues"; last reported as §7.1 relative time with the exact instant in `title`; a disclosure button with `aria-expanded="false"` that controls the body |
| TC-230-02 | S-230-AC-1, S-230-AC-6 | L2 | neg | ROW-C | `acme/idle` from `read-list.json` (never pushed) | Render | "0 PRDs", "0 issues" (reported zeros). No last-reported time and no "Invalid Date". The FR-32 empty state with the next CLI step |
| TC-230-03 | S-230-AC-1 | L2 | pos | UI-C, ROW-C | Two repositories | Render the page body | Each block still offers the threshold field, rotate, revoke and remove, with the repository name in each accessible name. Every existing Wave A component case passes, except the next-wave note (A-62) |
| TC-230-04 | S-230-AC-1, S-230-AC-9 | L2 | edge | ROW-C | A block collapsed at load; a stubbed fetch | Expand it twice, collapsing in between | One tree request (`/api/tower/repositories/acme/console?scope=recent&show_hidden=false`) on first expansion; none on the second. A failing first request shows the block error with a retry |
| SC-09 | S-230-AC-1, AC-9 | E2E | pos | E2E-H | Logged in; `e2e/hier` registered and seeded with the hierarchy fixture | Open `/tower`; expand the block with Enter | The block shows its counts and last-reported time. The two PRDs appear |
| TC-230-05 | S-230-AC-2, AC-9 | L2 | pos | ROW-C | PRD `ops-console` from `read-tree.json` | Render `PrdRow` | Title; status pill "In progress"; "n of m waves" and "n of m issues" from the rollups; a progress bar with `role="progressbar"`, `aria-valuenow` = issues shipped and `aria-valuemax` = issues total and a visible text equivalent; last activity as relative time |
| TC-230-06 | S-230-AC-2, S-230-AC-6 | L2 | neg | ROW-C | A PRD with `title`, `status` and `last_activity_at` `null` | Render | The slug as the name and "title not reported"; status "not reported", not "Not started"; last activity "not reported" |
| TC-230-07 | S-230-AC-2 | L2 | edge | ROW-C | A PRD with no wave and no issue (all totals 0) | Render | "0 of 0 waves", "0 of 0 issues"; the bar is empty with no `NaN` in text, style or ARIA values |
| TC-230-08 | S-230-AC-3, AC-9 | L2 | pos | ROW-C | Wave `Wave A` from the fixture | Render `WaveRow`, then press Enter on its disclosure | An eight-stage track Refine…Ship. Build shows "n of m issues shipped". Enter expands the wave and lists its issues |
| TC-230-09 | S-230-AC-3, AC-10 | L2 | pos | ROW-C | A wave whose `ship` is `passed` and `audit` `null` | Render | Ship reads passed; Audit reads "not reported"; no other stage is filled in (D-57) |
| TC-230-10 | S-230-AC-3 | L2 | edge | ROW-C | A wave with no issue | Render and expand | Build "0 of 0 issues shipped"; the expanded body says no issue is reported; no error |
| TC-230-11 | S-230-AC-3, S-230-AC-6 | L2 | edge | ROW-C | A wave with `name` and `scope` `null` | Render | The key as its name and "title not reported"; no scope line |
| SC-10 | S-230-AC-3, AC-10 | E2E | pos | E2E-H | The seeded hierarchy | Expand `docs-refresh` and its wave | Ship reads passed and Audit "not reported" |
| TC-230-12 | S-230-AC-4, AC-11 | L2 | pos | ROW-C | Issue 912 of the fixture (in a wave) | Render `IssueRow` | `#912` and the title; eight step nodes; Build shows `3/7` (DESIGN §7.3); Fidelity audit shows the drift count; Coverage gate shows `SKIPPED` and `docs-only change` |
| TC-230-13 | S-230-AC-4, AC-12 | L2 | pos | ROW-C | Issue 917 (PRD, no wave) and an issue with no PRD | Render both | Seven nodes each, Merged and Shipped as one |
| TC-230-14 | S-230-AC-4, S-230-AC-6, AC-14 | L2 | neg | ROW-C | An issue with `subtasks`, `drift_findings`, `coverage_gate` `null`; another with drift `0` and subtasks `0/0` | Render both | The first shows "not reported" three times. The second shows `0` and `0/0` |
| TC-230-15 | S-230-AC-4, AC-11 | L2 | edge | ROW-C | Coverage `SKIPPED` with reason `null`; with reason `""` (PE-3); a skipped cell with no reason and a gate reason | Render each | `SKIPPED` and "reason not reported" for the first two; the gate's reason is shown for the third |
| TC-230-16 | S-230-AC-4, S-230-AC-6 | L2 | edge | ROW-C | An issue with `title` `null` | Render | `#917` and "title not reported" |
| SC-11 | S-230-AC-4, AC-11, AC-12 | E2E | pos | E2E-H | The seeded hierarchy | Expand to the coverage-skipped issue and the no-wave issue | The first reads skipped with its reason; the second shows seven nodes |
| TC-230-17 | S-230-AC-5 | L2 | pos | ROW-C | `read-tree.json` | Render the tree | A "No PRD" group after every PRD row (DOM order); inside `ops-console`, a "No wave" group after its waves (FR-22, D-39) |
| TC-230-18 | S-230-AC-5 | L2 | edge | ROW-C | A repository with only no-PRD issues; one with PRDs and empty `no_prd_issues`; a PRD with empty `no_wave_issues` | Render each | Only the "No PRD" group for the first. No "No PRD" group for the second. No "No wave" group for the third |
| TC-230-19 | S-230-AC-6, AC-14 | L2 | pos | ROW-C | `read-tree.json` expanded fully | Render; walk every `null` in the body | Each `null` renders as the §1 table says. No `0`, empty cell or passed node stands for an unreported value |
| TC-230-20 | S-230-AC-6 | L2 | neg | ROW-C | An open issue (`shipped_at` `null`); a wave with no open issue; a repository with no rejection | Render | The issue's elapsed ticks and shows no "not reported"; the wave shows "no open issue"; no rejected-since field. The "absent" nulls are not rendered as "not reported" (A-50) |
| TC-230-21 | S-230-AC-7 | L1 | pos | URL-U | Expansion state {repository, PRD, wave} keys including `/`, spaces, `&`, `#`, `%` and non-ASCII | Serialize to a query, parse back | Round-trip identity; a stable order, so equal states give equal URLs |
| TC-230-22 | S-230-AC-7 | L1 | neg | URL-U | Query strings with unknown parameters, duplicates, empty values, a 10,000-character value, markup | Parse | Unknown parameters ignored; duplicates collapsed; no throw; the parsed keys are plain strings |
| TC-230-23 | S-230-AC-7 | L2 | edge | ROW-C | A URL naming a wave that is hidden, out of scope or unknown | Render | It is ignored; no error; the rest of the expansion applies |
| SC-12 | S-230-AC-7 | E2E | pos | E2E-H | The seeded hierarchy | Expand the repository, a PRD and a wave; reload; go back and forward; open the URL in a new context | The same rows are open after the reload, after history moves and in the new context |
| TC-230-24 | S-230-AC-8 | L1 | pos | LNK-U | The link rule | `https://github.com/llipe/riel/pull/915` | A link |
| TC-230-25 | S-230-AC-8 | L1 | sec | LNK-U | The link rule | `http://github.com/…`, `https://github.com.evil.example/…`, `https://evil.example/https://github.com/`, `https://github.com@evil.example/`, `//github.com/…`, `javascript:alert(1)`, `data:text/html,…`, ` https://github.com/…` (leading space), `HTTPS://GITHUB.COM/…`, `https://github.com` (no slash), `null` | No link for any. The number is shown as text. Rule: the string starts with `https://github.com/` and parses to origin `https://github.com` |
| TC-230-26 | S-230-AC-8 | L2 | pos | ROW-C | A GitHub pull request | Render the issue row | `<a href>` equal to the URL; accessible name includes `#915`; if it opens a new tab it has `rel="noopener noreferrer"` |
| TC-230-27 | S-230-AC-9 | L1 | pos | REVIEW, DSN | `panel/app/(panel)/tower/page.tsx` | Scan the source | The page reaches `buildRepositorySummaries` and `buildRepositoryTree` from `@/lib/tower/read` directly or through a server-only module such as `@/lib/tower/page-data` (DR-3, S-230 audit), and issues no `fetch` to `/api/tower` |
| TC-230-28 | S-230-AC-9 | L2.5 | pos | RD-I | The `read-rows.json` rows in the database; a URL expanding `acme/console` | Call the page's data loader and the tree handler with the same `now`, scope and `show_hidden` | The tree given to the client deep-equals the handler body's `repository` |
| SC-13 | S-230-AC-9 | E2E | edge | E2E-H | The seeded hierarchy; a URL that expands it | Load the page and record network requests until idle | The issue titles are in the first HTML response. No request to `/api/tower/repositories/…` happens before user interaction or a live signal |
| TC-230-29 | S-230-AC-10 | L1 | pos | HID-U | The pure core of the hide action with a stub store | Hide and unhide a PRD (`slug`), a wave (`prd_slug`, `key`) and an issue (`number`) of a repository id | `ok` each; the store receives exactly the target and `hidden` true or false |
| TC-230-30 | S-230-AC-10 | L1 | neg | HID-U | The same | Unknown kind; non-UUID repository id; issue number 0, −1, 1.5, `"912"`; slug of 101 characters; wave without `prd_slug` | A named error each (`invalid_id`, `invalid_target`); no store call |
| TC-230-31 | S-230-AC-10 | L2.5 | pos | HID-I | A repository seeded through ingest | Hide issue 912; read the tree with and without `show_hidden`; unhide | `hidden_at` set, then `null`. Default tree: 912 absent and in no count. `show_hidden=true`: present with `hidden: true`. Row counts of every `tower_*` table, events and observations equal before and after (no delete) |
| TC-230-32 | S-230-AC-10 | L2.5 | pos | HID-I | Issue 912 hidden | Push a newer default-branch snapshot and a `step_result` event for 912 | 202 both. `hidden_at` unchanged; 912 still hidden; with `show_hidden=true` its cells carry the new results (D-58, D-60) |
| TC-230-33 | S-230-AC-10 | L2.5 | edge | HID-I | A PRD with two waves and issues; one issue hidden on its own | Hide the PRD; unhide it | While hidden, every child has `hidden: true` in a `show_hidden` read. After unhide, the separately hidden issue is still hidden (each item keeps its own `hidden_at`, D-85); the others are visible |
| TC-230-34 | S-230-AC-10 | L2.5 | edge | HID-I | A visible issue | Hide it twice; unhide a visible item | `ok` each; one hidden state; no error |
| TC-230-35 | S-230-AC-10 | L2 | pos | ROW-C | A tree with hidden and visible items; a spied hide action | Render with and without "show hidden"; activate one Hide button | Each PRD, wave and issue row has a "Hide" button named with the item (`Hide issue #912`). The block has a "Show hidden" toggle with `aria-pressed`. With it on, hidden items carry a visible "hidden" text label and an "Unhide" button. Activating Hide calls the action once with no confirmation dialog (D-85) |
| SC-14 | S-230-AC-10 | E2E | pos | E2E-H | The seeded hierarchy | Hide a wave; push a newer snapshot naming it; reload; switch "show hidden" on; reload; unhide | The wave and its issues disappear and the counts drop, with no confirmation dialog; they stay hidden after the push and the reload; "show hidden" shows them marked, is in the URL and survives the reload (D-85); unhide restores them |
| TC-230-36 | S-230-CF-2, S-230-AC-10 | L1 | pos | ACT | The S-220 D-4 guard and the export test | Run after the hide actions are added | The actions module exports exactly the five Wave A actions plus the hide and unhide actions. Every reference to it comes from a static `/tower` route file or `components/tower/` |
| TC-230-37 | S-230-CF-1 | L2 | neg | ROW-C | An issue row from `read-tree.json` | Render | No tokens, model, cost or pull-request report time is shown, and no `0 tokens` (the contract does not carry them) |
| TC-230-38 | — | — | — | — | — | — | **Retired in v1.1 (D-80).** Carry-forward 2.6 is dropped; the id is not reused |
| TC-230-39 | S-230-AC-1, BR-2, BR-5 | L2 | neg | ROW-C | The full tree | List every interactive control and every label | Controls are only expand/collapse, hide/unhide, show hidden, scope and the Wave A settings; none edits a result, status or count. The agents label reads "Workflow agents" |
| TC-230-40 | S-230-AC-4 | L2 | edge | ROW-C | A wave with 200 issues | Render and expand | 200 issue rows, 200 distinct numbers, in number order |
| TC-230-41 | S-230-AC-10, S-230-AC-7 | L1 | pos | URL-U | The URL state | Serialize and parse "show hidden" on for one of two repositories; parse `show_hidden` values `false`, `TRUE`, empty, twice | Round-trip identity, per repository (D-85). Anything but the serializer's own "on" value parses as off; the page never sends an invalid `show_hidden` to the API |
| TC-230-42 | S-230-AC-10 | L2.5 | pos | HID-I | A repository with its change marker at `seq` n; the stream relay open (STR-I harness) | Hide issue 912; unhide it | The marker's `seq` is n + 1 after hide and n + 2 after unhide, and one `changed` frame for the repository follows each (D-85), so other open pages refetch |

### 3.3 S-231 — Times and counts (#499)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-231-01 | S-231-AC-1 | L1 | pos | FMT-U | The formatter | 0, 59, 60, 960, 3,599, 34,500, 273,600 seconds | `< 1m`, `< 1m`, `1m`, `16m`, `59m`, `9h 35m`, `3d 4h` |
| TC-231-02 | S-231-AC-1 | L1 | edge | FMT-U | The formatter | 3,600; 5,999; 86,399; 86,400; 2,592,000 (30 days); 34,560,000 (400 days) | Floored, never rounded, zero component kept (D-82): `1h 0m`, `1h 39m`, `23h 59m`, `1d 0h`, `30d 0h`, `400d 0h` |
| TC-231-03 | S-231-AC-1 | L1 | neg | FMT-U | The formatter | −1, `NaN`, `Infinity`, 59.9 | No negative text: `null` for −1, `NaN`, `Infinity`; `< 1m` for 59.9 |
| TC-231-04 | S-231-AC-1 | L2 | pos | MET-C | Issue 912 with `step_gaps_seconds` from the fixture | Render the issue row | Each connector shows the formatted gap; `null` gaps show nothing |
| TC-231-05 | S-231-AC-2 | L2 | pos | MET-C | An open issue with `first_observed_at` 2 h before `now`, waiting 1,200 s closed, rework 1, two GitHub PRs, 12 events, agents `developer`, `verifier` | Render | Elapsed `2h 0m`; waiting `20m`; rework `1`; two links `#915`, `#916`; `12 ev` (DESIGN §7.3); two tags under the label "Workflow agents" |
| TC-231-06 | S-231-AC-2, S-230-AC-6 | L2 | neg | MET-C | `first_observed_at` `null`; `pull_requests` and `workflow_agents` empty; `event_count` 0 | Render | Elapsed "not reported"; "none" for pull requests and agents (an empty list is reported, not unreported); events `0 ev` |
| TC-231-07 | S-231-AC-2 | L2 | edge | MET-C | 20 pull requests (the cap), one with `url` `null`; 30 agents with 100-character names | Render | All 20 numbers and 30 tags present; the `null`-URL one is text; the row wraps (no assertion on pixels in jsdom) |
| TC-231-08 | S-231-AC-3 | L2 | pos | MET-C | A wave with `first_observed_at`, no `shipped_at`, `blocked_count` 2, `oldest_open_issue_since` 3 days ago, `rework_total` 4, `pull_request_total` 5 | Render `WaveMetrics` | Elapsed from `first_observed_at` to now; `2` blocked; oldest open `3d 0h`; rework `4`; PRs `5` |
| TC-231-09 | S-231-AC-3 | L2 | neg | MET-C | A shipped wave with `oldest_open_issue_since` `null`, `blocked_count` 0, `first_observed_at` `null` on a second wave | Render | Elapsed `shipped_at − first_observed_at`, not ticking; "no open issue"; `0` blocked; the second wave's elapsed "not reported" |
| TC-231-10 | S-231-AC-4 | L2 | pos | MET-C | An open issue; fake timers; a spied `fetch` | Read elapsed; advance 30 s; read again | The value advances by the elapsed time; `fetch` is never called |
| TC-231-11 | S-231-AC-4 | L2 | pos | MET-C | A blocked issue: `waiting_seconds` 120, `waiting_since` 10 min before `now` | Read; advance 60 s; read | `12m`, then `13m` (closed total plus the open interval) |
| TC-231-12 | S-231-AC-4 | L2 | edge | MET-C | 200 open issue rows | Count pending timers; unmount | One interval timer for the page (one shared clock); zero after unmount |
| TC-231-13 | S-231-AC-4 | L2 | edge | MET-C | An open issue; `document.visibilityState` hidden for 10 minutes, then visible | Fire `visibilitychange` | By the next tick the value is correct for the new time; missed ticks are not replayed (at most one render per tick) |
| TC-231-14 | S-231-AC-4 | L2 | edge | MET-C | The hydrate helper; server `nowMs` 90 s behind the client clock | Hydrate | No hydration mismatch warning; the first client tick shows the client-time value |
| TC-231-15 | S-231-AC-4 | L1 | edge | FMT-U | The pure ticking function | Anchor 3 min in the future (inside the 5-minute skew, D-47); anchor 30 days back | `< 1m` (clamped, never negative); `30d 0h` |
| TC-231-16 | S-231-AC-5, AC-13 | L2 | pos | MET-C | An issue with `rework_count` 2 | Render | Rework `2` |
| TC-231-17 | S-231-AC-5 | L2 | neg | MET-C | An issue with `rework_count` 0 | Render | `0`, not "not reported" |
| SC-15 | S-231-AC-5, AC-13 | E2E | pos | E2E-H | The hierarchy fixture's rework issue: `quality_gates` `failed` then `passed` (two observations) and an audit with `drift_findings` 1 | Push; open the issue | Rework `2` |
| TC-231-18 | S-231-AC-6, AC-14 | L2 | pos | MET-C | `waiting_seconds` and `waiting_since` `null` | Render | Waiting on you "not reported" |
| TC-231-19 | S-231-AC-6, AC-14 | L2 | neg | MET-C | `waiting_seconds` 0, `waiting_since` `null` | Render | `< 1m` (D-82), not "not reported" and not `0m` |
| SC-16 | S-231-AC-6, AC-14 | E2E | pos | E2E-H | One issue with no block; one with a `block_raised` and a `block_cleared` event 30 s apart | Push; open both | The first reads "not reported"; the second a duration |
| TC-231-20 | S-231-AC-6, AC-14 | L2 | edge | MET-C | Any issue | Render | No tokens field at all. AC-14's token half is not testable in Wave B (A-51) |
| TC-231-21 | S-231-AC-7 | L2 | pos | MET-C | A shipped issue: first seen 2026-11-20 10:00, shipped 2026-11-23 14:00 | Render; advance 10 minutes | `3d 4h` before and after |
| TC-231-22 | S-231-AC-7 | L2 | edge | MET-C | A shipped issue (shipped 2026-11-23 14:00) with `waiting_seconds` 600 and `waiting_since` 2026-11-23 13:00 (a block never cleared) | Render; advance 10 minutes | Waiting is frozen at `shipped_at`: `1h 10m` before and after (D-87); no timer advances it |

### 3.4 S-232 — Live updates (#500)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-232-01 | S-232-AC-1 | L2.5 | pos | STR-I | All migrations applied | `select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'tower\_%'` | Exactly `tower_change_markers` |
| TC-232-02 | S-232-AC-1 | L1 | neg | MIG | The migration guard, amended (A-48) | Feed the new migration; then variants adding `tower_issues`, adding a non-tower table, `drop table`, `set (publish = …)`, `for all tables` | The real migration passes. Every variant fails with a named violation |
| TC-232-03 | S-232-AC-1 | L2.5 | edge | STR-I | The publication's table list before and after the migration | Compare | After = before + `tower_change_markers`; `run_events` and the other existing tables are still published |
| TC-232-04 | S-232-AC-1 | REV | pos | REVIEW | The S-232 PR | Read the migration notes | Rollback (`alter publication supabase_realtime drop table public.tower_change_markers`), impact (the page polls) and the local `db reset` check are recorded |
| TC-232-05 | S-232-AC-2 | L1 | pos | STR-U | The relay with a fake Realtime and a name lookup | Deliver a marker `UPDATE` with `repository_id` of `acme/console` and `seq` 5 | Headers `Content-Type: text/event-stream` and no-store caching. One frame `event: changed` with `data: {"repository":"acme/console","seq":5}`. The route file declares its segment config inline (`dynamic`, `revalidate`, `fetchCache`, `runtime`) |
| TC-232-06 | S-232-AC-2 | L1 | pos | STR-U | Fake timers | Hold the stream open 24.9 s, 25 s, 50 s | No heartbeat, one, two. A heartbeat is an SSE comment line (starts with `:`) |
| TC-232-07 | S-232-AC-2 | L1 | edge | STR-U | A marker for a repository registered after the relay started; a marker whose repository is gone | Deliver both | The first is looked up and emitted. The second emits nothing and does not close or break the stream |
| TC-232-08 | S-232-AC-2 | L1 | edge | STR-U | An open stream | Abort the request | The Realtime channel is removed and the heartbeat timer cleared: no pending timer, no open channel |
| TC-232-09 | S-232-AC-2 | L1 | neg | STR-U | The fake Realtime reports `CHANNEL_ERROR`, then `TIMED_OUT` | Run each | The stream ends cleanly (so the client falls back), with no partial frame and one log line naming only the error |
| TC-232-10 | S-232-AC-2, S-232-CF-1 | L2.5 | pos | STR-I | The real stack with Realtime; a registered repository with a token | Open the stream handler; push an accepted snapshot through the ingest handler | A `changed` frame for that repository within 5 s whose `seq` equals the marker's `seq` |
| TC-232-11 | S-232-AC-2, S-232-CF-1 | L2.5 | neg | STR-I | As TC-232-10, marker at `seq` n | Push a duplicate (200), a cross-repository push (403) and an invalid push (422) | No `changed` frame within 5 s for any of them, and the marker is still at `seq` n: only accepted pushes bump it (D-81) |
| TC-232-12 | S-232-AC-2 | L1 | pos | POL | None | `classifyRoute("/api/tower/stream")` | `api` |
| SC-17 | S-232-AC-2, AC-23 | E2E | sec | E2E-RA | No session | GET `/api/tower/stream` on the real server | 401, `Content-Type: application/json`, body `{ "error": "UNAUTHORIZED" }`; not `text/event-stream`, not a 302 |
| SC-18 | S-232-AC-3, AC-15 | E2E | pos | E2E-L | Logged in; `e2e/live` seeded, expanded to issue 912 | Set a marker on `window`; push a `step_result` event moving `quality_gates` to `passed` | Within 10 s the node reads passed. The `window` marker survives (no reload or navigation) |
| SC-19 | S-232-AC-3 | E2E | edge | E2E-L | `e2e/live` collapsed | Push an accepted snapshot | The block's header (counts, last reported) updates; the body stays collapsed and no tree request is made (D-86, EC-50) |
| TC-232-13 | S-232-AC-4 | L1 | pos | LIVE-U | The pure grouping function, window 1 s | Signals A@0 ms, A@200, B@300, A@900, A@1,100 | Batch 1 = {A, B}; batch 2 = {A} |
| TC-232-14 | S-232-AC-4 | L1 | edge | LIVE-U | The same | 50 signals for A in 1 s; 50 across A, B, C | One refetch for A; one each for A, B, C |
| TC-232-15 | S-232-AC-4 | L2 | edge | LIVE-C | A refetch of A in flight | A signal for A arrives | No parallel request for A; one follow-up refetch after it completes; the block ends with the newer data |
| TC-232-16 | S-232-AC-5 | L2 | pos | LIVE-C | A rendered block; the next tree request answers 500 | Send a signal | The previous data stays; the block shows an error with its time (`role="status"`). The next successful refetch clears it |
| TC-232-17 | S-232-AC-5 | L2 | edge | LIVE-C | Refetch answers 404; rejects (network); returns `read_contract_version` 2; returns invalid JSON | Send a signal for each | Each keeps the last good data and shows the error with its time. 404 shows the repository as removed (D-86, EC-53) |
| SC-20 | S-232-AC-5 | E2E | neg | E2E-L | `page.route` fails the next tree request with 500 | Push an event | The block keeps its data and shows the error and time; after unrouting, the next push clears it |
| TC-232-18 | S-232-AC-6 | L1 | pos | LIVE-U | The fallback state machine with a fake `EventSource` and fake timers | Error the stream; advance 30 s; let the retry open | State `paused`, stream closed; at 30 s one poll and one stream retry; on `open`, state `live` and the poll timer cleared |
| TC-232-19 | S-232-AC-6 | L1 | edge | LIVE-U | The same | Fail 5 retries in a row | One poll every 30 s, never faster; never more than one `EventSource` open; no timer left after unmount |
| TC-232-20 | S-232-AC-6 | L2 | pos | LIVE-C | The page with a failing stream | Render | "live updates paused" in a `role="status"` region; removed when the stream resumes |
| TC-232-21 | S-232-AC-6 | L2 | edge | LIVE-C | Paused; repository A expanded and B collapsed; a poll shows both summaries changed, and C's unchanged | Run one poll | A's tree is refetched and its change shows; B's header updates with no tree request; C is not refetched (D-84) |
| SC-21 | S-232-AC-6 | E2E | pos | E2E-L | `page.route` aborts `/api/tower/stream`; `page.clock` installed | Wait for "live updates paused"; push an event; advance 30 s; unroute; advance 30 s | The banner shows; the block changes after the first advance; the banner goes after the second |
| TC-232-22 | S-232-AC-7 | L1 | sec | STR-U | A marker payload with extra columns (`changed_at`, an injected `title`) | Deliver it | `data` has exactly the keys `repository` and `seq`; no other event type is ever written |
| TC-232-23 | S-232-AC-7 | L2.5 | sec | STR-I | Every frame captured in TC-232-10 and TC-232-11 | Parse each | Heartbeats or `changed` only; each `data` is exactly `{ repository, seq }` with `repository` matching `owner/name` |
| TC-232-24 | S-232-AC-3, S-232-AC-4 | L2 | edge | LIVE-C | The stream reconnects after a drop | `open` fires again | Each expanded repository is refetched once (nothing is replayed, spec §9) |
| TC-232-25 | S-232-AC-3 | L2 | edge | LIVE-C | The page knows `acme/console`; a signal names `acme/new`, registered after page load | Send the signal | The list is refreshed once and `acme/new` is added as a collapsed block; no tree request for it until expanded (D-86, EC-51) |
| TC-232-26 | S-232-AC-6 | L2 | edge | LIVE-C | Paused; the next poll answers 401 | Run the poll | The page shows a sign-in message (`role="alert"`) with a link to `/login`; the last good data stays (D-86, EC-54) |
| TC-232-27 | S-232-CF-1 | L2 | pos | LIVE-C | A block showing `rejected_since` `null`; no signal arrives | Advance the clock 60 s; then send a signal and answer the refetch with `rejected_since` set | Nothing changes without a signal (rejections do not reach the page live, D-81); after the refetch the block shows "Pushes rejected since" |
| SC-22 | S-232-AC-4, AC-15 | E2E | edge | E2E-L | `e2e/live` expanded; request recording on | Push 20 events in 1 s | The page ends showing the last event's result; at most 3 tree requests for `e2e/live` |

### 3.5 S-233 — Stale and scope (#501)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-233-01 | S-233-AC-1, AC-16 | L2 | pos | STL-C | `acme/console` (stale) from `read-list.json` | Render the block | A "stale" text pill (not color alone); last reported; the body is marked dimmed (`data-stale`) and still expands; every text is present |
| TC-233-02 | S-233-AC-1 | L2 | neg | STL-C | The same with `stale` false | Render | No pill; not dimmed |
| TC-233-03 | S-233-AC-1 | L2 | edge | STL-C | Stale with `rejected_since` set | Render | "Pushes rejected since" beside the stale pill (D-35) |
| SC-23 | S-233-AC-1, AC-16 | E2E | pos | E2E-S | `e2e/stale` seeded with open work; `last_accepted_at` backdated 25 h by SQL | Open `/tower`; expand | "stale" pill, last reported "yesterday", the tree opens. Every dimmed text node has a computed contrast ratio of at least 4.5:1 against its effective background (WCAG 2.1 AA, D-88) |
| SC-24 | S-233-AC-1, AC-16 | E2E | edge | E2E-S | `e2e/stale` with open work | Set the threshold to 1 h in settings; backdate 61 min, reload; backdate 59 min, reload; clear the threshold, backdate 25 h, reload | Stale; not stale; stale (default 24 h) |
| SC-25 | S-233-AC-1 | E2E | neg | E2E-S | `e2e/stale`, stale (backdated 25 h) | Push a duplicate, a 403 and a 422; reload; then push an accepted snapshot; reload | Still stale after the refusals; not stale after the accepted push (D-35) |
| TC-233-04 | S-233-AC-2, AC-17 | L2 | pos | STL-C | `has_open_work` false, `stale` false, last accepted 30 days ago | Render | No pill |
| TC-233-05 | S-233-AC-2 | L2 | neg | STL-C | An inconsistent summary: `has_open_work` true, last accepted 30 days ago, `stale` false | Render | No pill: the page never computes staleness (story BR) |
| TC-233-06 | S-233-AC-2 | L2 | edge | STL-C | The only open issue hidden (`has_open_work` false) | Render | No pill |
| SC-26 | S-233-AC-2, AC-17 | E2E | pos | E2E-S | `e2e/done`: every issue shipped; backdated 30 h | Open `/tower` | No stale pill |
| TC-233-07 | S-233-AC-3 | L2 | pos | STL-C | A block | Render the scope control; use the keyboard | Two options "Recent" and "Everything"; Recent selected by default (`aria-checked` or `aria-pressed`); arrow keys or Space change it |
| TC-233-08 | S-233-AC-3 | L1 | pos | URL-U | The scope parser | Absent; `all`; per-repository values for two repositories | `recent`; `all`; each repository keeps its own value |
| TC-233-09 | S-233-AC-3 | L1 | neg | URL-U | The scope parser | `ALL`, `everything`, empty, twice, `<b>` | `recent` each; the page never sends a value other than `recent` or `all` to the API (which would answer 400) |
| SC-27 | S-233-AC-3 | E2E | pos | E2E-S | `e2e/scope` | Choose Everything; reload | The URL carries the choice; the Everything click's tree request has `scope=all`; after reload Everything is still selected, the open tree comes server-rendered with Everything (an issue shipped > 14 days ago is shown) and no tree request is made (SC-13; DR-4, S-233 audit) |
| SC-28 | S-233-AC-4, AC-18 | E2E | pos | E2E-S | `e2e/scope` with an open issue and issues shipped 13 and 15 days ago (`observed_at` shifted, `sent_at` now) | Open with Recent; switch to Everything | Recent: open and 13-day issues listed, the 15-day one absent, counts include all three (D-44). Everything: the 15-day issue appears with its elapsed and rework; counts unchanged |
| TC-233-10 | S-233-AC-4 | L2 | edge | STL-C | Expanded rows under Recent | Switch to Everything | One tree request with `scope=all`; the expansion is kept |
| TC-233-11 | S-233-AC-5 | L2 | pos | LIVE-C | Scope Everything and "show hidden" on | Send a signal | The refetch URL carries `scope=all&show_hidden=true`; the control still shows Everything |
| SC-29 | S-233-AC-5 | E2E | pos | E2E-S | Everything selected; the 15-day issue visible | Push an event for another issue | After the live update the 15-day issue is still listed |
| TC-233-12 | S-233-CF-1 | L2 | pos | STL-C | `last_accepted_at` `null`, `rejected_since` set, outcome `rejected` | Render | The FR-32 empty state and "Pushes rejected since"; no stale pill |
| TC-233-13 | S-233-CF-1 | L2.5 | pos | RD-I | A registered repository with no accepted push and two rejected pushes | GET the list | `rejected_since` is the first rejection's received time; `stale` false (PE-12, `read.ts`) |
| TC-233-14 | S-233-CF-1 | L2.5 | neg | RD-I | A registered repository that never pushed | GET the list | `rejected_since` `null` |
| SC-30 | S-233-CF-1 | E2E | edge | E2E-S | `e2e/rejected` registered | Push with the wrong repository name (403); reload | Empty state and "Pushes rejected since" |
| TC-233-15 | S-233-AC-1 | L2 | edge | STL-C | Stale; scope switched to Everything | Render | The pill and dimming stay |
| TC-233-16 | S-233-AC-5 | L2 | edge | LIVE-C | Scope Everything; the stream fails, so the page polls; later the stream reconnects | Run one poll; fire `open` | The poll's refetch and the reconnect refetch both carry `scope=all`; the control never flips back to Recent |

### 3.6 S-234 — Wave B close (#502)

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SC-31 | S-234-AC-1, AC-9–AC-12, AC-14–AC-18, AC-23 | E2E | pos | E2E-W | One repository seeded with the hierarchy fixture through ingest; a second, `e2e/wave-b-old`, backdated stale | One scenario, in order: (1) logged out, `/tower`, the read endpoints and the stream are refused (AC-23); (2) continue with the operator session `auth.setup.ts` creates (the form login is covered by the auth specs; DR-9, S-234 audit); the repository, both PRDs, both waves and every issue at the right level with correct rollups (AC-9); (3) the Done wave: Ship evidence, Audit none (AC-10); (4) coverage skipped with reason (AC-11); (5) no-wave issue has seven nodes (AC-12); (6) waiting "not reported" (AC-14); (7) push an event, the row changes without reload (AC-15); (8) the backdated repository is stale with its data (AC-16); (9) an all-shipped repository is not stale (AC-17); (10) Recent hides the 15-day issue, Everything shows it with times and counts (AC-18) | Every step passes in one test with retries 0 |
| TC-234-01 | S-234-AC-1 | REV | pos | REVIEW | The consolidated PR | Link the CI run of the final head | The E2E job ran every `tower-*.spec.ts` and is green; integration ran with `REQUIRE_LOCAL_DB=1` |
| TC-234-02 | S-234-AC-1 | L1 | neg | DSN | `panel/tests/e2e/tower-*.spec.ts` | Scan | No `test.only`, `test.skip`, `test.fixme` or `describe.skip` |
| TC-234-03 | S-234-AC-2 | L2.5 | pos | TIM | A generated 500-issue fixture (seed 234003) pushed through the ingest handler | Measure 50 event pushes, 20 snapshots of 200 issues, 20 tree reads of 500 issues | A report with p50 and p95 per measure beside its target (300 ms, 1 s, 500 ms) and "within" or "over"; the test passes when a target is missed (spec §11, reported not gated); it fails only on a broken measurement or a p95 above 5× its target, a ceiling for pathological regressions (DR-6, S-234 audit) |
| TC-234-04 | S-234-AC-2 | L2.5 | neg | TIM | The same | Read the tree used for timing | It holds 500 issues; a measure that is missing, `NaN` or zero samples fails the test |
| TC-234-05 | S-234-AC-2 | L1 | edge | TIM | The pure report formatter | Inputs over, at and under each target | "over", "within", "within"; output lines are stable for diffing |
| TC-234-06 | S-234-AC-3 | REV | pos | REVIEW | The consolidated PR | Read the three documents | `docs/tech.md`: the stream route (class `api`, 401), the publication, the fallback. `docs/product.md`: hierarchy, live, stale, scope, hide. The runbook: check the publication, read "live updates paused", recover; stale troubleshooting. Changelog rows |
| TC-234-07 | S-234-AC-3 | REV | neg | REVIEW | The same | Compare each claim with the code | No document says the stream carries content, that staleness counts rejected pushes, or that hiding deletes |
| TC-234-08 | S-234-AC-6 | REV | pos | REVIEW | The consolidated PR | Read `docs/roadmap.md` | The Wave B row has its status, issues #497–#502 and their PRs, and what is missing (the live proof if pending) |
| TC-234-09 | S-234-AC-6 | REV | neg | REVIEW | The same | Compare with merged work | The row is not `Done` while a Wave B story or the live proof is open |

#### 3.6.1 S-234 live verification (MV, `infra-engineer`)

Run on the live project, one approved step at a time, each recorded with command, output and time in
`infra/changes/<date>-control-tower-wave-b/`. `developer` does not run these.

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MV-234-01 | S-234-AC-4 | MV | pos | LIVE | None | Confirm S-228 is live (its proof recorded) and Realtime is enabled on the hosted project (D-53) | Both recorded before any step below |
| MV-234-02 | S-234-AC-4 | MV | neg | LIVE | None | Record the revert plan: drop the table from the publication; redeploy the previous `panel-v*` tag | Recorded **before** MV-234-03 |
| MV-234-03 | S-234-AC-4 | MV | sec | LIVE | MV-234-02 | Ask for and record the owner's explicit confirmation of the live `db push` | No push before the recorded confirmation |
| MV-234-04 | S-234-AC-4, S-232-AC-1 | MV | pos | LIVE | MV-234-03 | `db push`; query `pg_publication_tables` | `tower_change_markers` listed; no other `tower_*` table |
| MV-234-05 | S-234-AC-4 | MV | edge | LIVE | MV-234-04, Wave A panel still deployed | Open `/tower` | Unchanged Wave A page, no error (migration before deploy has no effect) |
| MV-234-06 | S-234-AC-4 | MV | pos | LIVE | The owner publishes a `panel-v*` release | Deploy; run `scripts/verify-panel-auth.sh` | Release gate passes, including both tower probes |
| MV-234-07 | S-234-AC-4, AC-23 | MV | sec | LIVE | Deployed | Logged out: GET `/tower`, `/api/tower/repositories`, `/api/tower/stream` | 302 to `/login`; 401 JSON; 401 JSON (not a stream) |
| MV-234-08 | S-234-AC-5 | MV | pos | LIVE | A registered live repository and its token | Send a hand-made snapshot with `curl` per the runbook; open `/tower` | 202; the repository, PRD, wave and issues render as a hierarchy |
| MV-234-09 | S-234-AC-5, AC-15 | MV | pos | LIVE | MV-234-08, `/tower` open in two tabs | Send one event with `curl` | Both tabs change the row without a reload within 10 s |
| MV-234-10 | S-234-AC-5 | MV | edge | LIVE | Only if the deploy ran before the migration | Open `/tower` before the push | "live updates paused" and an update within about 30 s of a push (acceptable) |
| MV-234-11 | S-234-AC-4 | MV | sec | LIVE | MV-234-08 and MV-234-09 done | Read the panel logs for the window | No token, `Authorization` header, request body or tower content; stream lines carry no titles |
| MV-234-12 | S-234-AC-4 | MV | neg | LIVE | All above | Review the infra record | Every step has its approval, command, output and time; the runbook's `last_verified` is updated |

## 4. Contract tests

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CT-B-01 | S-234-AC-1, S-230-AC-4 | L1 | pos | CON | `valid-snapshot-hierarchy.json` | The existing loop over `valid-*.json` | Valid against ingestion contract v1, so every E2E seed is a contract example |
| CT-B-02 | S-232-AC-2 | L1 | pos | STR-U | Frames from TC-232-05 and TC-232-06 | Parse with an SSE parser that follows the WHATWG event-stream rules | One `changed` event with the JSON data; heartbeats parse as comments and dispatch no event |
| CT-B-03 | S-230-AC-9 | L1 | neg | DSN | `panel/components/tower/` | Scan type declarations | Read-contract types come only from `@/lib/tower/read`; none is redeclared in a component |
| CT-B-04 | S-230-AC-9 | L2 | edge | ROW-C | `read-tree.json` with an unknown field added at every level | Render | Same output as without (a reader ignores unknown fields) |
| CT-B-05 | S-232-AC-5 | L2 | neg | LIVE-C | A refetch body with `read_contract_version` 2 | Send a signal | Treated as a failure: last good data kept, error shown |
| CT-B-06 | S-232-AC-2, S-232-AC-7 | L1 | pos | DSN | `docs/reference/tower-read-contract.md` after S-232 | Parse | A stream section names `GET /api/tower/stream`, event `changed`, data keys `repository` and `seq`, the 25 s heartbeat, 401 when logged out, and no content (A-56) |
| CT-B-07 | S-230-AC-9 | L2.5 | pos | RD-I | The fixture rows | GET the tree endpoint with `scope=recent` and `scope=all`, and with `show_hidden=true` | The bodies equal the module's output that the page passes to the client for the same URL state |

## 5. Security-negative cases

`/TESTING.md` requires security-negative cases on every authentication and authorization path. The new
paths are the stream route and the hide Server Actions; the new rendering surfaces are pushed text and
pull-request links.

| Requirement | Cases |
| --- | --- |
| Stream refused without a session, as JSON | TC-232-12, SC-17, SN-14, SN-15, MV-234-07 |
| Stream refuses a tower token | SN-15 |
| Stream carries no content | TC-232-22, TC-232-23, SN-16, MV-234-11 |
| Realtime does not leak to an anonymous client | SN-17 |
| Hide actions need a session and stay on the static route | TC-230-36, SN-18 |
| Hide actions cannot reach another repository | SN-19, SN-20 |
| Pushed text is text; links are GitHub only | TC-230-24, TC-230-25, SN-21, SN-22, SN-23, RT-16, RT-17 |
| A stream signal cannot steer a request | SN-24 |

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SN-14 | S-232-AC-2, AC-23 | L2 | sec | GATE-C | The proxy | GET `/api/tower/stream` with no cookie; with an expired session cookie | 401 JSON `{ "error": "UNAUTHORIZED" }` both; the handler is not reached |
| SN-15 | S-232-AC-2 | L2 | sec | GATE-C | A valid tower token | GET `/api/tower/stream` with only `Authorization: Bearer <tower token>` | 401 JSON; the handler is not reached (no read token, FR-4) |
| SN-16 | S-232-AC-7 | L1 | sec | STR-U | A relay log sink | Run TC-232-05 to TC-232-09 | Log lines carry only open, close and error names; no repository content, no session cookie |
| SN-17 | S-232-AC-1, S-232-AC-7 | L2.5 | sec | STR-I | An anon-key Realtime client and a service-role client, both subscribed to `postgres_changes` on `tower_change_markers` | Push an accepted snapshot | The service-role client receives the change (positive control); the anon client receives nothing in 10 s (RLS deny-all) |
| SN-18 | S-230-AC-10, S-230-CF-2 | E2E | sec | E2E-H | No session; the browser's recorded hide-action POST replayed | POST it to `/tower` | 302 to `/login`; `hidden_at` unchanged (checked through a logged-in tree read, not SQL); positive control with the session hides |
| SN-19 | S-230-AC-10 | L2.5 | sec | HID-I | Repositories A and B; issue 77 and PRD `ops` exist in B only | Hide `issue 77` and `prd ops` with A's repository id | `not_found` each; B's rows unchanged |
| SN-20 | S-230-AC-10 | L2.5 | sec | HID-I | A repository removed after page load | Hide one of its items with its old id | `not_found`; nothing is recreated |
| SN-21 | S-230-AC-8 | L2 | sec | ROW-C | A tree whose PRD title, wave name and scope, issue title, skipped reason, coverage reason, workflow agent, PR `state` and `base`, and evidence `ref` each hold `<img src=x onerror=alert(1)>`, `<script>…</script>` or `</div><a href=//evil>` | Render | Each string appears verbatim as text; the DOM gains no `img`, `script` or `a` element from them |
| SN-22 | S-230-AC-8 | L1 | sec | DSN | `panel/components/tower/`, `panel/app/(panel)/tower/` | Scan | No `dangerouslySetInnerHTML`, `innerHTML`, `insertAdjacentHTML` or `eval` |
| SN-23 | S-230-AC-8 | E2E | sec | E2E-H | The hierarchy fixture with an `<img src=x onerror="window.__xss=1">` title and a `javascript:` PR URL | Push; open the issue | The title shows verbatim; `window.__xss` is undefined; no dialog fires; the PR number has no link |
| SN-24 | S-232-AC-4 | L1 | sec | LIVE-U | The page knows `acme/console` only | Signals with `repository` `../../api/auth/logout`, `acme/console/../../x`, `a/b/c`, a name not on the page, non-JSON data, `seq` `"5"` | No request for the first four beyond one list refresh (D-86); the malformed ones are ignored without error; a known name is refetched with each segment URL-encoded |

## 6. Edge-case catalog

Categories follow the verifier's edge-case refinement: input domain, state transition, timing,
idempotency, failure modes, auth, data boundaries, resource exhaustion, versioning.

| ID | Category | Story | Input | Expected result | Covered by |
| --- | --- | --- | --- | --- | --- |
| EC-34 | Data boundary | S-229 | All eight cells missing | Eight "not reported" nodes | TC-229-06 |
| EC-35 | Data boundary | S-229 | A 1,000-character reason | Full text accessible | TC-229-15 |
| EC-36 | Data boundary | S-229, S-231 | Gaps 0 s, 59 s, 3 days, `null` | `< 1m`, `< 1m`, `3d 0h`, no label | TC-229-13, TC-231-01, TC-231-02 |
| EC-37 | Input domain | S-230 | A repository with no PRD; a PRD with no wave; a wave with no issue | Groups and totals as in TC-230-07, -10, -18 | TC-230-07, TC-230-10, TC-230-18 |
| EC-38 | Resource | S-230 | 200 issues in one wave | All rendered in order | TC-230-40 |
| EC-39 | Input domain | S-230 | Markup in a title | Text only | SN-21, SN-23 |
| EC-40 | State | S-230 | A URL naming a hidden or unknown item | Ignored | TC-230-23 |
| EC-41 | Idempotency | S-230 | Hide twice; unhide a visible item | `ok`, no change | TC-230-34 |
| EC-42 | State | S-230 | Unhide a PRD with a separately hidden child | The child stays hidden (D-85) | TC-230-33 |
| EC-43 | Timing | S-231 | Negative gap | Arrives as `null`, no label | TC-229-13, TC-231-03 |
| EC-44 | Timing | S-231 | Issue blocked now | Waiting ticks | TC-231-11 |
| EC-45 | Timing | S-231 | 30-day elapsed | `30d 0h` | TC-231-02, TC-231-15 |
| EC-46 | Timing | S-231 | Tab hidden, then shown | Correct by the next tick, no catch-up burst | TC-231-13 |
| EC-47 | Timing | S-231 | Server and client clocks differ | No hydration mismatch | TC-231-14 |
| EC-48 | Timing | S-231 | First seen in the future (≤ 5 min skew) | Clamped to `< 1m` | TC-231-15 |
| EC-49 | Failure | S-232 | Stream drops mid-refetch | The refetch completes; fallback starts; no duplicate request | TC-232-15, TC-232-18 |
| EC-50 | State | S-232 | Push for a collapsed repository | Header updates, body stays collapsed, no tree request (D-86) | SC-19, TC-232-21 |
| EC-51 | State | S-232 | Push for a repository registered after page load | The list is refreshed and the new block is added collapsed (D-86) | TC-232-07, TC-232-25, SN-24 |
| EC-52 | Resource | S-232 | 50 pushes in one second | One refetch per repository per window | TC-232-14, SC-22, RT-13 |
| EC-53 | State | S-232 | Repository removed while the page is open | Marker deletion emits nothing; the next refetch is 404 and the block shows as removed (D-86) | TC-232-07, TC-232-17 |
| EC-54 | Auth | S-232 | Session ends while the stream is open | The stream's reconnect gets 401; the page falls back; its polls get 401 and it shows a sign-in message (D-86) | SN-14, TC-232-19, TC-232-26 |
| EC-55 | Failure | S-232 | Realtime disabled on the host | The stream ends; "live updates paused"; polling works | TC-232-09, MV-234-10 |
| EC-56 | Versioning | S-232 | Refetch body with version 2 | Treated as a failure | CT-B-05 |
| EC-57 | State | S-233 | Stale and never pushed | The empty state; no pill | TC-233-12, TC-233-04 |
| EC-58 | State | S-233 | Stale with Everything | The pill stays | TC-233-15 |
| EC-59 | Data boundary | S-233 | Threshold override of 1 h at 59 and 61 minutes | Not stale; stale | SC-24 |
| EC-60 | Input domain | S-233 | Invalid scope in the page URL | Recent; no 400 request | TC-233-09 |
| EC-61 | State | S-233 | Repository never accepted, rejections only | Empty state plus rejected since | TC-233-12, TC-233-13, SC-30 |
| EC-62 | Order | S-234 | Deploy before the publication migration | Page polls; acceptable | MV-234-10 |
| EC-63 | Order | S-234 | Migration before the deploy | No effect | MV-234-05 |

## 7. Randomized tactics and seed policy

### 7.1 Seed policy

Wave A's policy applies unchanged: a fixed default seed per tactic, `TEST_SEED` overrides it through
`testSeed(defaultSeed)` from `panel/tests/helpers/prng.ts`, the generator is `mulberry32(seed)`, nothing
calls `Math.random` or reads the wall clock for generated data, and every assertion message carries the
seed, the iteration and the tactic id. Replay:
`TEST_SEED=<seed> pnpm --filter panel exec vitest run --project <unit|component|integration> <file> -t "<RT-id>"`.
A failure that does not reproduce is retried at most three times, then recorded as `inconclusive` with the
environment. Shrinking: drop inputs one at a time from the end, then the start, until no single removal
keeps the failure; report the remainder with the seed.

### 7.2 Tactics

| ID | ACs | Layer | Type | File | Preconditions | Steps / input | Expected result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RT-11 | S-230-AC-6, S-230-AC-4, AC-14 | L2 | prop | ROW-C | 300 trees from the RT-08 row generator through `buildRepositoryTree` | Render each fully expanded | Every "not reported" null of the §1 table renders "not reported"; no text node contains `NaN`, `Invalid Date`, `undefined` or `null`; issue-row count equals the issues in the body |
| RT-12 | S-231-AC-1 | L1 | prop | FMT-U | 10,000 integers in [0, 10⁸] | Format each | Matches `^(< 1m|\d+m|\d+h \d+m|\d+d \d+h)$`; parsing the text back is non-decreasing in the input; never longer than 9 characters below 10⁸ s |
| RT-13 | S-232-AC-4 | L1 | prop | LIVE-U | Timelines of up to 200 signals over 1–5 repositories in 0–5 s | Group | Each repository with a signal in a window is refetched exactly once for it; a repository with no signal never is |
| RT-14 | S-232-AC-6 | L1 | prop | LIVE-U | 500 random sequences of `open`, `error`, `message` and 30 s ticks | Drive the state machine | At most one `EventSource` open; the banner is shown exactly when `paused`; a poll timer exists exactly when `paused` |
| RT-15 | S-230-AC-7, S-233-AC-3 | L1 | prop | URL-U | Random expansion sets and scopes with random Unicode keys | Serialize and parse | Identity |
| RT-16 | S-230-AC-8 | L2 | prop | ROW-C | 500 strings: markup, quotes, RTL override, zero-width, 300 characters | Use each as every pushed text field | Text content equals the input; no element is added beyond the baseline render |
| RT-17 | S-230-AC-8 | L1 | prop | LNK-U | 5,000 mutations of `https://github.com/o/r/pull/1` (scheme, host, port, userinfo, case, whitespace, encoding) | Apply the link rule | A link exactly when the string starts with `https://github.com/` and parses to origin `https://github.com` |

| Tactic | Iterations per run | Default seed | Runs against |
| --- | --- | --- | --- |
| RT-11 | 300 trees | 230011 | jsdom |
| RT-12 | 10,000 values | 231012 | no I/O |
| RT-13 | 1,000 timelines | 232013 | no I/O |
| RT-14 | 500 sequences | 232014 | no I/O |
| RT-15 | 2,000 states | 230015 | no I/O |
| RT-16 | 500 strings | 230016 | jsdom |
| RT-17 | 5,000 URLs | 230017 | no I/O |

## 8. Findings

Advisory and non-blocking. Each routes to `product-engineer` (`activity-drift-reconciliation`, spec
write-back in [#543](https://github.com/llipe/dev-tasks-agent-fleet/issues/543)) unless another owner is
named.

### 8.1 Findings against the merged code and the Wave B inputs

| ID | Impact | Finding | Route |
| --- | --- | --- | --- |
| A-47 | Major | Task 1.4 adds the track components to the dev gallery, but `tower-actions.test.ts` (S-220 D-4) allows references to `components/tower/` only from static `/tower` route files. The gallery import fails `validate`. Resolve without weakening the guard: put presentational components outside the guarded set, or narrow the guard to files that reach the actions module | `developer` (S-229); #543 |
| A-48 | Minor | `tower-migrations.test.ts` refuses `alter publication` in every tower migration. S-232's migration needs an exception for exactly that one statement, written before the migration (TC-232-02) | `developer` (S-232) |
| A-49 | Minor | The task list puts render tests in `panel/tests/unit/` (node). Rendering needs the `component` project (jsdom), so the plan puts them in `panel/tests/component/` | `planner`; #543 |
| A-50 | Major | **Resolved by D-83.** S-230-AC-6 ("any `null` renders as not reported") is too broad for the merged contract, where `null` also means "not shipped", "no open issue" or "no rejection". The §1 table decides each field; it needs the owner's confirmation | #543 |
| A-51 | Major | **Resolved by D-80.** Carry-forward 2.6 (render `models: []`, show PR `observed_at`) cannot be met: read contract v1 carries neither, and S-231's rule hides tokens and models in Wave B. PRD AC-14's "tokens read not reported" is untestable in Wave B. Decide: add both fields to v1 (a minor addition) or drop 2.6 and defer AC-14's token half to Wave C | #543 (Q-1) |
| A-52 | Minor | **Resolved by D-82.** Durations are underspecified: S-231-AC-6 says `0m`, S-231-AC-1 implies `< 1m` for under a minute; the zero-component form (`1h 0m` or `1h`) and rounding are unset; `/DESIGN.md` §7.2 has no row for the new form | `ux-engineer`/`developer` (S-229, S-231); #543 (Q-3) |
| A-53 | Minor | **Resolved by D-84.** Spec §10.3's fallback polls `GET /api/tower/repositories`, which returns summaries only, so expanded trees would never change while paused. A rule is needed: refetch expanded trees whose summary changed, or every expanded tree per poll | #543 (Q-5) |
| A-54 | Minor | **Resolved by D-85.** The hide actions are not in spec §6.3 or the contract document. Undefined: their names and inputs (the contract has keys, not ids), unhiding a child of a hidden parent, whether hiding bumps the change marker so other tabs update, whether "show hidden" is kept in the URL, and whether hiding asks for confirmation | #543 (Q-6) |
| A-55 | Minor | **Resolved by D-88.** `/DESIGN.md` states no contrast level, yet S-233 requires the dimmed body to meet "the accessibility level `/DESIGN.md` states". Proposal: WCAG 2.1 AA, 4.5:1 for body text | `ux-engineer` (S-229) |
| A-56 | Minor | Open (needs no owner decision). Spec §6.2 makes the stream part of the read contract, but `docs/reference/tower-read-contract.md` documents only the two GET endpoints. S-232 should add a stream section (CT-B-06) | `developer` (S-232), `technical-writer` |
| A-57 | Minor | **Resolved by D-86.** Live edge behaviour is undefined: a signal for a repository not on the page, a removed repository, a collapsed block, a session that ends while the stream is open. EC-50, EC-51, EC-53, EC-54 state proposals | #543 (Q-7) |
| A-58 | Minor | Open (needs no owner decision). E2E cannot make a repository stale by pushing (the received time is the database clock; the threshold minimum is 1 h). The plan allows one SQL set-up in E2E (backdating `last_accepted_at`); `/TESTING.md` should record it. Literal fixture `sent_at` values are refused after 2026-12-26 (D-61), so E2E pushes go through the re-timing builder | `qa-engineer` |
| A-59 | Minor | **Resolved by D-81.** PE-9 is still open: rejected pushes do not bump `tower_change_markers`, so the rejection counters and `rejected_since` do not refresh live. TC-232-11 states both outcomes | #543 (Q-2) |
| A-60 | Minor | **Resolved by D-87.** For a shipped issue with a block never cleared, nothing says whether waiting ticks or freezes at `shipped_at` | #543 (Q-8) |
| A-61 | Minor | The release gate probes ingest and the read list but not the stream. MV-234-07 checks it live once; a third gate probe would keep checking it. A gate change needs its runbook update in the same PR (FR-49a) | #543 (optional) |
| A-62 | Minor | `/DESIGN.md` §5.10 and Wave A's TC-226-11 expect the note "the hierarchy arrives with the next wave". Wave B must remove it and update that case, or the Wave A suite turns red | `developer` (S-230) |

### 8.2 Uncovered or untestable criteria

- **PRD AC-14, token half:** deferred to Wave C with models and cost (D-80). TC-231-20 asserts that no
  token value is shown.
- **S-230-CF-1:** withdrawn by D-80; TC-230-38 is retired and TC-230-37 asserts the fields are absent.
- **S-234-AC-4 and S-234-AC-5:** live only (MV). They cannot be proven before the infra pass.
- **S-229-AC-5 at narrow widths:** the gallery is 404 in a production build, so its keyboard and width
  walk is Manual (TC-229-19); the same behaviour on `/tower` is in E2E (SC-31, SC-09).

### 8.3 Resolution of the open product questions

The owner accepted all nine recommendations as a batch on 2026-12-02.

| ID | Question | Decision | Resolves | Cases changed |
| --- | --- | --- | --- | --- |
| Q-1 | Add `models` and `pull_requests[].observed_at` to read contract v1, or drop carry-forward 2.6? | D-80: dropped; models belong with Wave C's cost display | A-51 | TC-230-38 retired; TC-230-37 stands |
| Q-2 | Should a rejected push bump `tower_change_markers` (PE-9)? | D-81: no; rejection counters update on the next refetch or reload | A-59 | TC-232-11 rewritten; TC-232-27 added |
| Q-3 | Zero and sub-minute duration text; zero components | D-82: `< 1m` for 0–59 s; `1h 0m`, `1d 0h`; floor; in `/DESIGN.md` §7.2 | A-52 | TC-229-02, TC-231-02, TC-231-19 rewritten |
| Q-4 | Confirm the null semantics table of §1 | D-83: confirmed; narrows S-230-AC-6 | A-50 | §1 retitled |
| Q-5 | What the polling fallback refetches | D-84: expanded trees whose summary changed; collapsed blocks update the header only | A-53 | TC-232-21 rewritten |
| Q-6 | Hide semantics | D-85: each item keeps its own flag; hide and unhide bump the marker; "show hidden" in the URL; no confirmation | A-54 | TC-230-33, TC-230-35, SC-14, EC-42 rewritten; TC-230-41, TC-230-42 added |
| Q-7 | Live edge cases | D-86: as EC-50, EC-51, EC-53, EC-54 | A-57 | SC-19, TC-232-17, SN-24, EC-50, EC-51, EC-53, EC-54 rewritten; TC-232-25, TC-232-26 added |
| Q-8 | Waiting on a shipped issue with an open block | D-87: frozen at `shipped_at` | A-60 | TC-231-22 rewritten |
| Q-9 | Contrast level for dimmed text | D-88: WCAG 2.1 AA, 4.5:1, recorded in `/DESIGN.md` by S-229 | A-55 | TC-229-02, TC-229-03, SC-23 rewritten |

## 9. Execution checklist

- [ ] Each story PR writes its cases before the implementation and maps each criterion to case ids.
- [ ] `valid-snapshot-hierarchy.json` and the re-timing builder land with S-230, before its E2E.
- [ ] Component tests live in `panel/tests/component/` (A-49).
- [ ] The S-220 D-4 guard stays green and is not weakened (A-47, TC-230-36).
- [ ] The migration guard is amended for the one publication statement before the migration (A-48).
- [ ] L2.5 and E2E run in CI with `REQUIRE_LOCAL_DB=1`; a skip is a failure.
- [ ] `pnpm --filter panel run validate` green per story; `test:e2e` green for S-230–S-234.
- [ ] D-80–D-88 are reflected in `/DESIGN.md` (D-82, D-88) and the contract document (D-85 hide inputs) by the stories that own them.
- [ ] S-234: SC-31 green in CI; TIM report attached; MV-234-01–12 recorded by `infra-engineer`.
- [ ] Audit Mode runs per story and at the Wave B rollup.
