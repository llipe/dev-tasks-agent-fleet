# Traceability Matrix — Repository Knowledge Views, Waves A–D (verifier, Design Mode)

## Changelog

| Version | Date       | Summary                                                                                                                                                                                                                                                         | Author   |
| ------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1.2.2   | 2026-12-31 | Write-back by `product-engineer` after issues #592, #593 and #574 (not a verifier refresh). `Observed` filled for S-227-AC6 with the TC-229-21 review (Llipe, 2026-12-27; solid edges accepted, D-51). TC-229-24 is now written (PR #595). No `Result` was set. | product-engineer |
| 1.2.1   | 2026-12-26 | Issue 574 write-back by `qa-engineer` (not a verifier refresh): `Observed` filled for S-226-AC7 with the TC-229-26 E2E run record. No `Result` was set, and the AC-5 rows that the request-level probe assertions (TC-229-08…12) bear on are left for `verifier`; the run record is in the QA rollup §4.1a. | qa-engineer |
| 1.2     | 2026-12-04 | verifier Design refresh before Wave C, companion to test plan v1.2 (402 TC + 14 RT + 9 E2E-B + 10 CT = 435; 111 story ACs). Panel rows at 1,024 px (D-35): S-225 cross row, S-226-AC4, S-228-AC6, AC-13, §F. D-33 conditionals active (D-38): `Cond.` markers removed. Wave C rows gain TC-226-26, -27, TC-229-29…32 and the G-31/G-32/G-33 pins. §G: G-6, G-13, G-14, G-16, G-17, G-24, G-31, G-32, G-33 closed with evidence; G-18, G-23, G-25, G-27 restated; G-34…G-40 added for DF-47…DF-53. | verifier |
| 1.1     | 2026-12-02 | Drift reconciliation write-back by `product-engineer` after the Waves A–B rollup audit (not a full verifier Design refresh). `Observed`/`Result` filled for S-222…S-225 from the fidelity reports only (no E2E, Layer 2.5 or WebKit row marked run). S-222-AC3 active (D-37); S-223-AC6 conditionals resolved (D-38) and a row for S-223-AC8 (capability URL, stories v1.5); S-224-AC4 `reportOmitted`; S-226 AC6–AC9, S-227 AC9–AC11 rows (stories v1.6; D-40, D-41, D-42); S-228 AC4/AC5 gain TC-228-26…29 (OI-03, D-41). AC-3 and AC-13 rows updated (D-38, D-35). §G: G-6, G-13, G-14, G-16 resolved; G-17 resolved for the page shell; G-31…G-33 added. | product-engineer |
| 1.0     | 2026-12-01 | Consolidated matrix for the whole PRD, companion to test plan v1.0 (382 TC + 14 RT + 9 E2E-B + 10 CT = 415), PRD v1.3 (FR-1–FR-34, AC-1–AC-13, BR-1–BR-5), spec v1.2, D-01–D-34 (D-33 pending), stories v1.3 (S-216–S-232: 103 story ACs). Waves A–B rows carried from matrix v1.1; S-219 gains AC7 (RF-10). Nothing is deferred except the S-232 `LIVE` parts, marked `Live — S-232`. | verifier |

> Companion to [`test-plan-prd-repo-knowledge-views.md`](test-plan-prd-repo-knowledge-views.md) v1.2 (written for v1.0). The Waves A–B
> matrix v1.1 stays unchanged as history. This matrix maps:
>
> - every PRD FR, AC and BR → story → test IDs, split into Waves A–B tests, Waves C–D tests and the `Live — S-232`
>   part (§A–§C), and the PRD user stories (§D);
> - each PRD AC to ≥ 1 positive and ≥ 1 negative/edge test (§B);
> - every story AC (111 since v1.2: 66 in Waves A–B, 31 in Wave C, 14 in Wave D) to its tests, with `Observed` and
>   `Result` columns for Audit Mode (§E);
> - the parts that cannot be tested before deploy (§F), and gaps and pinned rows (§G).
>
> Test IDs are defined in the test plan: TC §4, E2E-B §5, CT §6, SN §7, EC §8, RT §9; row tables PT/MT/ST/LR/SL in §4;
> DF-01…DF-24 and their resolutions in §10; RF-01…RF-13 in §14; DF-25…DF-46 in §15. `Observed` and `Result`
> (`Pass` / `Fail` / `Drift`) are filled in Audit Mode; c1.1 fills them for S-222…S-225 from the fidelity reports, and every other row reads "Not yet run". **v1.2:** the
> former **Cond.** cases (TC-223-38…43, TC-229-26, TC-232-19) are required evidence since D-38 resolved D-33; the
> marker is removed. Wave C test files and layers follow test plan §2.4. **Live — S-232** marks a part that only the deployed panel can show.

## A. PRD functional requirements

| FR    | Requirement (short)                                              | Stories                     | Waves A–B tests                                                                                                       | Waves C–D tests                                                                                    | Live — S-232                     | Findings                        |
| ----- | ---------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------- |
| FR-1  | `/repositories/[id]` for non-archived repositories, linked       | S-225, S-229, S-232         | TC-225-01, -03, -04, -05, -24, -26, TC-223-06, -37, TC-224-28, E2E-B-03, -07, -09                                     | TC-229-03                                                                                          | TC-232-01                        | DF-24 (resolved)                |
| FR-2  | Three tabs; tab in URL                                           | S-225, S-226, S-229         | TC-225-06, -07, -20, RT-08, E2E-B-03, -08                                                                             | TC-226-16, TC-229-03                                                                               | —                                | —                               |
| FR-3  | Agent activity from `runs` by `repository_id`; no new telemetry  | S-225, S-229, S-232         | TC-225-08, -09, -10, E2E-B-03                                                                                         | TC-229-03                                                                                          | TC-232-04                        | —                               |
| FR-4  | "Workflow telemetry — not yet collected" placeholder             | S-225, S-229                | TC-225-11, -25                                                                                                        | TC-229-03                                                                                          | —                                | DF-17 (resolved)                |
| FR-5  | Behind `proxy.ts` fail-closed gate; no new role                  | S-222, S-223, S-224, S-232  | TC-222-01…05, TC-223-01…04, -36, TC-224-01, MT-01…27, RT-05, E2E-B-02, TC-223-39, -40, -43                            | TC-227-22, TC-229-29                                                                               | TC-232-08, -19                   | DF-09 (resolved); RF-06, RF-09 (resolved); DF-46 (settled, graph) |
| FR-6  | Read from default branch via GitHub API at fixed paths; no Supabase copy | S-221, S-224, S-225, S-229 | TC-221-01, -04, TC-224-02, TC-225-23, CT-03                                                                          | TC-229-01, -24                                                                                     | TC-232-02                        | —                               |
| FR-7  | Down-scoped installation token; IAM one secret (+ KMS when needed) | S-219, S-220, S-229, S-232 | TC-219-01…05, -09, -10, -13, -14, -15, TC-220-03…07, -15, -22, -24…26, RT-04, CT-03                                          | TC-229-01, -23, -28                                                                                | TC-232-09, -10, -11              | DF-15, DF-16, DF-22 (resolved/by design); RF-10 (resolved); DF-35, DF-40 |
| FR-8  | Token cached in memory; never logged; never to browser           | S-220–S-226, S-229, S-232   | TC-220-08…10, -15, -21, -23, TC-221-28, -29, TC-223-15, -22, TC-224-20, -25, TC-225-19, TC-219-11                     | TC-226-17, TC-229-13, -28, -32, TC-230-08, TC-231-05                                               | TC-232-12, -13                   | DF-35                           |
| FR-9  | Cache keyed `(repo, SHA, path)`; tab shows short SHA and date     | S-221, S-224, S-226, S-227, S-229 | TC-221-12, -13, -34, LR-01…09, RT-02, TC-224-22, -23                                                          | TC-226-04, -05, -26, TC-227-23, -26, TC-229-24                                                     | —                                | DF-13, DF-14 (resolved); RF-12; DF-31, DF-34 |
| FR-10 | Not-present naming path and linking the skill vs retryable error | S-221, S-224–S-227, S-229, S-232 | TC-221-05…08, -32, TC-224-04, -07, -29, TC-225-12, -13, -17, E2E-B-06, CT-04                                   | TC-226-11…15, TC-227-21, -22, TC-229-04, -05, -18, CT-08                                           | TC-232-06                        | DF-11, DF-17 (resolved); RF-06; DF-26, DF-46 |
| FR-11 | Authenticated route `/field-guide/[sha]/[...path]`; type by extension; refuse paths outside `docs/field-guide/` | S-223, S-229, S-231 | TC-223-05…14, -21, -26, -30…35, PT-01…49, RT-01, E2E-B-01                            | TC-229-06, -07, -29, TC-231-08, CT-09                                                              | TC-232-05                        | DF-10, DF-18, DF-19 (resolved); RF-01, RF-02 |
| FR-12 | Restrictive CSP on every field-guide response                    | S-223, S-229, S-231, S-232  | TC-223-18, -19, -20, -24, -36, RT-07, CT-01, TC-223-41                                                                | TC-226-27, TC-229-10, -12, -25, TC-231-07                                                          | TC-232-15                        | DF-07 (resolved, D-38), DF-08, DF-09 (resolved); RF-01; DF-39 |
| FR-13 | Sandboxed iframe; links/assets through the route; no rewriting   | S-223, S-226, S-229, S-232  | TC-223-16, -17, -27, -29, -42                                                                                         | TC-226-01…04, -21, -23, -24, -26, TC-229-06, -08, -11, -26, -31                                    | TC-232-05, -15                   | DF-07, RF-09, DF-45 (resolved, D-38); DF-49 |
| FR-14 | Minimal chrome: banner, staleness, "Open full screen"            | S-226, S-229                | —                                                                                                                     | TC-226-05, -18, -22, -23, TC-229-12                                                                | —                                | DF-31                           |
| FR-15 | Staleness: guide commit date, commits behind; warn > 30 d or > 100 | S-221, S-226, S-229       | TC-221-20…26, -31, -33, ST-01…11, RT-03                                                                               | TC-226-06…10, -20, SL-01…08, RT-14, CT-10, TC-229-14                                               | —                                | DF-12 (resolved); RF-12; DF-44  |
| FR-16 | Panel-native viewer from `graph.json`; no `graph.html`           | S-227                       | —                                                                                                                     | TC-227-02, -24, -25, -28, -29, TC-229-31                                                           | —                                | DF-43                           |
| FR-17 | Declared `schema_version` range; unsupported-format error        | S-224, S-227, S-229         | TC-224-09, -14, -27, RT-06, CT-04                                                                                     | TC-227-21, -22, TC-229-17, CT-08                                                                   | —                                | DF-14 (resolved); RF-04         |
| FR-18 | Search, filters, INFERRED/AMBIGUOUS toggle, focus, source link   | S-228, S-229, S-232         | —                                                                                                                     | TC-228-01…17, -23, -25…28, RT-10, RT-11, RT-12, TC-229-15                                          | TC-232-03                        | DF-28, DF-30, DF-31; DF-50      |
| FR-19 | Community view above threshold; expand a community               | S-227, S-229, S-230         | —                                                                                                                     | TC-227-09…13, RT-09, TC-229-16, TC-230-13                                                          | TC-232-03                        | DF-27, DF-29                    |
| FR-20 | Sanitised `GRAPH_REPORT.md` side panel                           | S-224, S-228                | TC-224-02, -03, -06                                                                                                   | TC-228-18…22, -24, -29, RT-13, TC-227-30, -31                                                      | —                                | DF-14 (resolved); RF-05 (resolved); DF-32; DF-48 |
| FR-21 | `/DESIGN.md` tokens; dark-only; new colours as tokens            | S-225, S-226, S-227, S-229  | TC-225-22                                                                                                             | TC-226-19, TC-227-18…20, -27, TC-229-21                                                            | —                                | DF-33                           |
| FR-22 | Skill on three platforms; manifest; AGENTS.md registry           | S-216, S-218, S-230         | TC-216-01…03, -13, -14, -16, TC-218-03, -04, -07                                                                      | TC-230-01                                                                                          | —                                | DF-21; DF-38                    |
| FR-23 | Field-guide contract and page rules                              | S-216, S-231                | TC-216-04…07, -18, CT-01                                                                                              | TC-231-01, -04, -09, CT-09                                                                         | —                                | DF-08 (resolved); DF-39         |
| FR-24 | Starter kit: README template, generic update prompt              | S-216                       | TC-216-08, -09, -13                                                                                                   | —                                                                                                  | —                                | —                               |
| FR-25 | Two procedures; every change by draft PR                         | S-216, S-217, S-230, S-231  | TC-216-10, -11, -17, TC-217-21                                                                                        | TC-230-02, -03, TC-231-11                                                                          | —                                | —                               |
| FR-26 | `technical-writer` definitions name the responsibility           | S-218                       | TC-218-01, -02, -08                                                                                                   | —                                                                                                  | —                                | —                               |
| FR-27 | `templates/workflows/graph.yml` in manifest                      | S-217                       | TC-217-22                                                                                                             | —                                                                                                  | —                                | —                               |
| FR-28 | Pinned `graphifyy`, code-only, `GRAPHIFY_BACKEND=none`, outputs  | S-217, S-230                | TC-217-01…04, -09, -14, -15, -24, -25, -29, CT-02                                                                     | TC-230-07, CT-06                                                                                   | —                                | DF-03, DF-05 (resolved)         |
| FR-29 | One PR only when the graph changed; never push to default        | S-217, S-230                | TC-217-05, -06, -10…13, -16…19, -26…28, -31                                                                           | TC-230-06, -10, -11                                                                                | —                                | DF-02, DF-03, DF-04 (resolved); RF-08 |
| FR-30 | Weekly, `workflow_dispatch`, push to default with path filter    | S-217, S-230                | TC-217-07, -18                                                                                                        | TC-230-09, -11                                                                                     | —                                | RF-08                           |
| FR-31 | Runbook in the same PR as the template                           | S-217, S-230                | TC-217-19, -20, -30                                                                                                   | TC-230-02                                                                                          | —                                | DF-01 (resolved); DF-37         |
| FR-32 | This repository receives `graph.yml`; first graph merged         | S-230                       | —                                                                                                                     | TC-230-01…13, CT-06                                                                                | TC-232-03                        | DF-37, DF-38                    |
| FR-33 | This repository's own field guide                                | S-231                       | —                                                                                                                     | TC-231-01…11, CT-09                                                                                | TC-232-02                        | DF-39                           |
| FR-34 | Both repositories verified live                                  | S-232                       | —                                                                                                                     | — (pre-deploy proxies: TC-229-06, TC-230-13, TC-231-08)                                            | **Live — S-232:** TC-232-01…07, -14, -18 | DF-25                     |

## B. PRD acceptance criteria (≥ 1 positive and ≥ 1 negative/edge each)

| AC    | Positive tests                                                                                              | Negative / edge tests                                                                                                                                         | Live — S-232                          | Observed    | Result      |
| ----- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ----------- | ----------- |
| AC-1  | TC-225-06, -08, -09, -24, E2E-B-03, -09, TC-229-03                                                          | TC-225-03…05, -10, -26, E2E-B-07                                                                                                                              | TC-232-04                             | Not yet run | Not yet run |
| AC-2  | TC-221-05, TC-225-12, TC-226-11, TC-229-04                                                                  | TC-221-06, -07, -32, TC-225-13, E2E-B-06, TC-226-12…15, TC-229-05                                                                                             | TC-232-06                             | Not yet run | Not yet run |
| AC-3  | TC-223-16, -17, -27, TC-229-06; TC-223-42, TC-229-26 (active, D-38); TC-226-21, -26                         | TC-223-29 (spike failed in Chromium → D-38; WebKit not run), TC-229-25                                                                                                             | TC-232-05, -07 (riel live)            | Not yet run | Not yet run |
| AC-4  | TC-223-09, -33 (PT accept rows)                                                                             | TC-223-08, -26, -30…32, PT reject rows, RT-01, E2E-B-01, TC-229-07                                                                                            | —                                     | Not yet run | Not yet run |
| AC-5  | TC-223-19, TC-226-01                                                                                        | TC-223-20, -25, RT-07, E2E-B-04, TC-226-02, -03, -04, -22, TC-229-08…12, -25, -26                                                                             | TC-232-15                             | Not yet run | Not yet run |
| AC-6  | TC-221-20 (ST-04, -07, -08), -21, -24, TC-226-06, -07 (SL-04…06), TC-229-14                                 | TC-221-20 (ST-01…03, -05, -06, -09, -10), TC-221-33, RT-03, TC-226-07 (SL-02, SL-03), TC-226-09, RT-14                                                       | —                                     | Not yet run | Not yet run |
| AC-7  | TC-228-01, -05, -07, -11, -12, -14, -15, TC-229-15                                                          | TC-228-02, -03, -06, -13, -16, -17, -26, -27, RT-10, RT-11, RT-12                                                                                             | TC-232-03                             | Not yet run | Not yet run |
| AC-8  | TC-224-08, TC-229-15 (a valid graph renders)                                                                | TC-224-09, -14, -27, RT-06, TC-227-21, -22, TC-229-17, -18                                                                                                    | —                                     | Not yet run | Not yet run |
| AC-9  | TC-220-03, -07, -25, TC-229-01, TC-219-15 (read-only path works)                                            | TC-220-04…06, -15, -16, -21, -23, -26, TC-221-28, -29, TC-223-15, -22, TC-224-20, -25, TC-225-19, TC-226-17, TC-229-13, -23, -28, -32                         | **Live — S-232:** TC-232-09…13 (write and branch refusal; production scan) | Not yet run | Not yet run |
| AC-10 | TC-216-01, -13, -14, -16, TC-218-03, -07, TC-230-01                                                         | TC-216-02, TC-218-05                                                                                                                                          | —                                     | Not yet run | Not yet run |
| AC-11 | TC-217-11, -12, -16, -18, -29, TC-230-06, -11                                                               | TC-217-05, -06, -10, -13, -17, -19, -26, TC-230-09, -10                                                                                                       | —                                     | Not yet run | Not yet run |
| AC-12 | Pre-deploy proxies only: TC-229-06, TC-230-13, TC-231-08                                                    | Pre-deploy proxy: TC-229-04 (graph absent shows `not-present`)                                                                                               | **Live — S-232:** positive TC-232-01…05, -14; negative/edge TC-232-06, -07 | Not yet run | Not yet run |
| AC-13 | TC-225-21, E2E-B-05, TC-226-18, TC-229-19                                                                   | TC-225-21 (tabs overflow inside the container), TC-229-19 (side panel beside the canvas) — at the panel's 1,024 px minimum (D-35, PRD v1.4; c1.2: all rows at 1,024 px)                 | TC-232-14                             | Not yet run | Not yet run |

## C. Business rules

| BR   | Rule (short)                                         | Stories                                  | Waves A–B tests                                                    | Waves C–D tests                                                                  | Live — S-232        |
| ---- | ---------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------- | ------------------- |
| BR-1 | Repository wins: no edit, no rewrite, no write       | S-216, S-221, S-223, S-224, S-230, S-231 | TC-216-15, TC-221-30, TC-223-16, TC-224-26                         | TC-226-24, TC-230-08, TC-231-10                                                  | —                   |
| BR-2 | Read-only token on every code path                   | S-219, S-220, S-229, S-232               | TC-219-02, -03, -13, TC-220-04, -05, -22, -26, TC-221-30, RT-04    | TC-229-23                                                                        | TC-232-09, -10, -11 |
| BR-3 | Repository script and content untrusted              | S-216, S-223, S-226–S-229                | TC-216-06, TC-223-19, -20, -25, E2E-B-04                           | TC-226-01…04, -22, TC-227-24, TC-228-17, -19, -20, -21, RT-13, TC-229-08…12, -25, -26 | TC-232-15        |
| BR-4 | Nothing reaches a default branch without a PR        | S-216, S-217, S-230, S-231               | TC-216-11, TC-217-06, -19, -21, -27                                | TC-230-02, -03, -09, TC-231-11                                                   | —                   |
| BR-5 | Staleness is information, not a gate                 | S-221, S-226                             | TC-221-31                                                          | TC-226-10                                                                        | —                   |

## D. PRD user stories

| # | Story (short)                                   | Tests                                                                         | Live — S-232       |
| - | ----------------------------------------------- | ----------------------------------------------------------------------------- | ------------------ |
| 1 | Page per repository                             | E2E-B-03, -07, -08, TC-225-01…09, TC-229-03                                   | TC-232-01, -04     |
| 2 | Read the guide exactly as built                 | TC-223-16, -17, -27, -29, TC-226-01, TC-229-06                                | TC-232-02, -05     |
| 3 | See how old the guide is                        | TC-221-20…24, -33, TC-226-06, -07, TC-229-14                                  | TC-232-02          |
| 4 | Search graph, see imports and callers           | TC-228-01…14, TC-229-15                                                       | TC-232-03          |
| 5 | Jump from node to source at the commit          | TC-228-15, -16, -17, RT-12, TC-229-15                                         | TC-232-03          |
| 6 | Clear empty state naming the path               | TC-225-12, TC-224-04, TC-226-11, TC-227-21, TC-229-04, -18                    | TC-232-06          |
| 7 | One skill installs workflow and scaffolds guide | TC-216-10, TC-217-21, TC-230-01, -02                                          | —                  |
| 8 | Written contract and update prompt              | TC-216-04…08, TC-231-01, -04                                                  | —                  |

## E. Story acceptance criteria → tests

Waves A–B rows are carried from matrix v1.1 (story ACs in plan order; ACs added in stories v1.2 appended). S-219
gains AC7 for the live read added in stories v1.3. Waves C–D rows follow each story's bullet order. 111 rows in total
(v1.2 recount, matching stories v1.6), plus cross rows.

### S-216 (`llipe/dev-tasks#364`)

| Story AC  | Short                                                  | Test IDs                                     | Layers           | Observed    | Result      |
| --------- | ------------------------------------------------------ | -------------------------------------------- | ---------------- | ----------- | ----------- |
| S-216-AC1 | Three `SKILL.md`, identical procedure content          | TC-216-01, -02, -03                          | L1               | Not yet run | Not yet run |
| S-216-AC2 | Contract incl. no `fetch`/XHR, no out-of-folder ref    | TC-216-04, -05, -06, -07, -18, CT-01         | L1, MANUAL       | Not yet run | Not yet run |
| S-216-AC3 | Two templates, 12-section default                      | TC-216-08, -09                               | L1               | Not yet run | Not yet run |
| S-216-AC4 | Create/refresh end in a draft PR                       | TC-216-10, -11, -17                          | L1, MANUAL       | Not yet run | Not yet run |
| S-216-AC5 | Mandatory pre-PR verification                          | TC-216-12                                    | L1               | Not yet run | Not yet run |
| S-216-AC6 | Manifest; `validate`; install-parity                   | TC-216-13, -14, -15, -16                     | L1, L2, INFRA-SIM| Not yet run | Not yet run |

### S-217 (`llipe/dev-tasks#365`)

| Story AC  | Short                                                  | Test IDs                                                   | Layers                 | Observed    | Result      |
| --------- | ------------------------------------------------------ | ---------------------------------------------------------- | ---------------------- | ----------- | ----------- |
| S-217-AC1 | Pinned install; two commands; env                      | TC-217-01, -02, -03, -09, -15                              | L1, INFRA-SIM          | Not yet run | Not yet run |
| S-217-AC2 | Outputs; `.graphifyignore` only when absent; in the graph commit | TC-217-04, -09, -14, -24, -25, -26              | L1, INFRA-SIM          | Not yet run | Not yet run |
| S-217-AC3 | One PR, only on `graph.json` change (`--intent-to-add`); no default push | TC-217-05, -06, -08, -10, -11, -12, -13, -16, -17, -18, -19, -25, -26, -27, -28, -29 | L1, INFRA-SIM, MANUAL | Not yet run | Not yet run |
| S-217-AC4 | Triggers                                               | TC-217-07, -18                                             | L1, MANUAL             | Not yet run | Not yet run |
| S-217-AC5 | Runbook `runbook-refresh-dependency-graph.md` in this PR; setting and CI on bot PRs | TC-217-19, -20, -30                   | L1, MANUAL             | Not yet run | Not yet run |
| S-217-AC6 | "Install the graph workflow" procedure                 | TC-217-21                                                  | L1                     | Not yet run | Not yet run |
| S-217-AC7 | Manifest; workflow lint                                | TC-217-22, -23                                             | L1, INFRA-SIM          | Not yet run | Not yet run |
| S-217-AC8 | Concurrency; branch reset and force-push; no `graph.json` → exit 0, no PR (v1.2) | TC-217-06, -08, -15, -27, -28, -31          | L1, INFRA-SIM, MANUAL  | Not yet run | Not yet run |
| S-217-AC9 | Consumer runbook uses the same name (v1.2)             | TC-217-21                                                  | L1                     | Not yet run | Not yet run |

### S-218 (`llipe/dev-tasks#366`)

| Story AC  | Short                                     | Test IDs                       | Layers         | Observed    | Result      |
| --------- | ----------------------------------------- | ------------------------------ | -------------- | ----------- | ----------- |
| S-218-AC1 | `technical-writer` ×3 owns field guides   | TC-218-01, -02, -08            | L1             | Not yet run | Not yet run |
| S-218-AC2 | AGENTS.md/CLAUDE.md (+ templates) list it | TC-218-03, -04, -05            | L1             | Not yet run | Not yet run |
| S-218-AC3 | CHANGELOG entry                           | TC-218-06                      | L1             | Not yet run | Not yet run |
| S-218-AC4 | `validate` passes                         | TC-218-07                      | INFRA-SIM      | Not yet run | Not yet run |

### S-219 (#513)

| Story AC  | Short                                               | Test IDs                                | Layers            | Observed    | Result      |
| --------- | --------------------------------------------------- | --------------------------------------- | ----------------- | ----------- | ----------- |
| S-219-AC1 | One `GetSecretValue` statement on the stored ARN (+ KMS only for a customer-managed key, v1.3) | TC-219-01, -03, -04, -05, -14, -15 | INFRA-SIM, MANUAL | Not yet run | Not yet run |
| S-219-AC2 | Change record structure                             | TC-219-08, -09, -11                     | MANUAL, INFRA-SIM | Not yet run | Not yet run |
| S-219-AC3 | Policy file matches live; stale comment fixed       | TC-219-06, -07                          | MANUAL            | Not yet run | Not yet run |
| S-219-AC4 | Runbook in this PR                                  | TC-219-12                               | MANUAL            | Not yet run | Not yet run |
| S-219-AC5 | Simulation allow on ARN, deny elsewhere             | TC-219-01, -02, -03                     | INFRA-SIM         | Not yet run | Not yet run |
| S-219-AC6 | KMS key recorded; customer-managed → `kms:Decrypt` with `kms:ViaService`, simulated; full ARN (v1.2) | TC-219-10, -13, -14 | INFRA-SIM, MANUAL | Not yet run | Not yet run |
| S-219-AC7 | Live `GetSecretValue` as the panel role after apply (v1.3, RF-10) | TC-219-15 | MANUAL | Not yet run | Not yet run |

### S-220 (#514) — story IDs T-220-01…10 map as noted

| Story AC  | Short                                               | Test IDs (story T-ID)                                                                 | Layers | Observed    | Result      |
| --------- | --------------------------------------------------- | ------------------------------------------------------------------------------------- | ------ | ----------- | ----------- |
| S-220-AC1 | Installation row; null ARN → `CredentialError`      | TC-220-07 (T-01), -13 (T-02), -14, -20                                                | L2     | Not yet run | Not yet run |
| S-220-AC2 | RS256 JWT claims                                    | TC-220-01 (T-03), -02                                                                 | L1     | Not yet run | Not yet run |
| S-220-AC3 | Exact request body                                  | TC-220-07 (T-04), -19, -20                                                            | L2     | Not yet run | Not yet run |
| S-220-AC4 | Scope exact: permissions; one entry, `full_name` case-insensitive → else `TokenScopeError` | TC-220-03…06 (T-05), -15 (T-06), -24, -25, -26, RT-04 | L1, L2 | Not yet run | Not yet run |
| S-220-AC5 | Token cache, refresh at `now ≥ expires_at − 300 s`; PEM 1 h | TC-220-08 (T-07), -09 (T-08), -10, -11 (T-09), -12, -17, -18                  | L2     | Not yet run | Not yet run |
| S-220-AC6 | `server-only`; no token/PEM in errors or logs       | TC-220-15, -16, -21 (T-10), -22, -23                                                  | L1, L2 | Not yet run | Not yet run |
| S-220-AC7 | Mint failures classified (v1.2)                     | TC-220-16                                                                             | L2     | Not yet run | Not yet run |

### S-221 (#515)

| Story AC  | Short                                               | Test IDs                                                       | Layers | Observed    | Result      |
| --------- | --------------------------------------------------- | -------------------------------------------------------------- | ------ | ----------- | ----------- |
| S-221-AC1 | `resolveHead` on stored branch, expired at ≥ 60 s; HEAD 404/422 → `Upstream` | TC-221-01, -02, -03, -32                  | L2     | Not yet run | Not yet run |
| S-221-AC2 | Raw contents; 404/422 → `NotPresent`; streaming cap (MiB, inclusive) | TC-221-04…11, -34                                  | L1, L2 | Not yet run | Not yet run |
| S-221-AC3 | LRU key, 64 MB, no TTL, no over-cap insert          | TC-221-09, -11…19, -34, LR-01…09, RT-02                        | L1, L2 | Not yet run | Not yet run |
| S-221-AC4 | Staleness shape, rule; only base fields cached, age per request | TC-221-20…26, -31, -33, ST-01…11, RT-03            | L1, L2 | Not yet run | Not yet run |
| S-221-AC5 | 10 s timeout; `X-GitHub-Api-Version`                | TC-221-08, -27                                                 | L2     | Not yet run | Not yet run |
| S-221-AC6 | One structured log line; no token or upstream body  | TC-221-28, -29                                                 | L2     | Not yet run | Not yet run |

### S-222 (#516)

| Story AC  | Short                                               | Test IDs                                         | Layers               | Observed    | Result      |
| --------- | --------------------------------------------------- | ------------------------------------------------ | -------------------- | ----------- | ----------- |
| S-222-AC1 | Matcher never skips `/api/**`; lowercase-only skip elsewhere | TC-222-01, -03, -04, -05, MT-01…27, RT-05 | L1, L2               | L1/L2 ran (S-222 report): MT-01…27, RT-05, TC-222-03/-04/-05 | Pass |
| S-222-AC2 | Path-table test incl. webhook unchanged             | TC-222-01, -02                                   | L1, L2               | L1/L2 ran: TC-222-01, -02 | Pass |
| S-222-AC3 | Release gate 401 assertions (active from S-222, D-37) | TC-222-06, -07, -08, -09, TC-223-28, CT-05, E2E-B-02 | L1, INFRA-SIM, E2E | L1 ran: TC-222-06, -07, -08 (as restated, D-37); TC-222-09/TC-223-28 probes 401 on local `next start`; E2E-B-02 not run in CI | Pass (L1, INFRA-SIM); E2E not run |

### S-223 (#517) — story IDs T-223-01…16 map as noted

| Story AC  | Short                                               | Test IDs (story T-ID)                                                                       | Layers         | Observed    | Result      |
| --------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------- | ----------- | ----------- |
| S-223-AC1 | §6.1 checks in order and statuses, incl. §6.1.1, 422 → 404, 5 MiB, 500 `FG_INTERNAL` | TC-223-01…15 (T-01…12), -26, -27, -30…35, -37, PT-01…49, RT-01, RT-07     | L1, L2         | L1/L2 ran (S-223 report): route, path, PT table, RT-01, RT-07, TC-223-35, -37 | Pass |
| S-223-AC2 | D-23 headers on every handler response; `no-store` on errors; proxy 401 and Next 405 exempt | TC-223-18 (T-13), -19, -20, -24, -25, -36, RT-07           | L1, L2, E2E    | L1/L2 ran: TC-223-18, -19, -20, -25 (c1.1 scope), -36; TC-223-24 E2E not run in CI | Pass (L1–L2); E2E not run |
| S-223-AC3 | Content type from the D-23 map, case-insensitive    | TC-223-10, -11, -16, -17, -21 (T-14)                                                        | L1, L2         | L1/L2 ran: TC-223-10, -11, -16, -17, -21 | Pass |
| S-223-AC4 | Error bodies are `FG_*` codes only                  | TC-223-15, -22 (T-15)                                                                       | L2             | L2 ran: TC-223-15, -22 | Pass |
| S-223-AC5 | Inline `force-dynamic`                              | TC-223-23 (T-16)                                                                            | L1             | L1 ran: TC-223-23 | Pass |
| S-223-AC6 | First task: frame-asset spike; stop for D-33 on failure (v1.2) | TC-223-29; TC-223-38…43 (active, D-38)                                           | E2E (then L1, L2, E2E, INFRA-SIM) | TC-223-29 ran in Chromium only: spike failed (outcome B) → D-38; WebKit never run | Drift (environmental: WebKit not run, S-223 DR-01) |
| S-223-AC7 | Wave B E2E: unauthenticated 401s, raw-path traversal (v1.2) | E2E-B-01, E2E-B-02, E2E-B-04                                                        | E2E            | E2E-B-01, -02, -04 ran only on a scratch harness (self-reported); not run in CI | Not run (CI) |
| S-223-AC8 | Capability URL (D-38): key, HMAC, strip `~cap.`, session OR capability, exact proxy prefix, CORP on capability URLs, opener, no capability in logs (stories v1.5) | TC-223-38…43, TC-229-26 | L1, L2, E2E, INFRA-SIM | L1/L2 ran: TC-223-38…41; TC-223-43 capability-less probes 401; TC-223-42 Chromium only on a scratch harness, not in CI | Pass (L1–L2); E2E and WebKit not run |

### S-224 (#518)

| Story AC  | Short                                               | Test IDs                                                       | Layers           | Observed    | Result      |
| --------- | --------------------------------------------------- | -------------------------------------------------------------- | ---------------- | ----------- | ----------- |
| S-224-AC1 | Shared session, id, SHA checks                      | TC-224-01, -04, -07, -20, -21, -28                             | L1, L2           | L1/L2 ran (S-224 report): TC-224-01, -28, route-guards; verifier probe of `route.ts` | Pass |
| S-224-AC2 | 15 MiB / 1 MiB caps; `GRAPH_TOO_LARGE {bytes}`      | TC-224-03, -05, -06, -22                                       | L2               | L2 ran: TC-224-03, -05, -06, -22 | Pass |
| S-224-AC3 | Ajv v1 schema; unsupported; malformed               | TC-224-08…17 (CT-G01…G06), RT-06, CT-02                        | L1, L2           | L1/L2 ran: TC-224-08…17, RT-06 (seed 518001) | Pass |
| S-224-AC4 | Success envelope incl. `reportOmitted`; extra fields accepted | TC-224-02, -11, -23, -26, CT-04                                | L1, L2           | L1/L2 ran: TC-224-02, -11, -23, -26; body includes `reportOmitted` | Pass (story text written back in v1.6) |
| S-224-AC5 | Compression; `Cache-Control` on success             | TC-224-18, -19                                                 | L2, INFRA-SIM    | TC-224-18 ran (L2); TC-224-19 (live gzip) not run (F-09) | Pass for caching; compression not verified live |
| S-224-AC6 | §6.2 status table; version first; report omitted; `committedAt` source; pass-through; errors `no-store` (v1.2) | TC-224-02, -04, -06, -14, -17, -18, -23, -24…29 | L1, L2 | L1/L2 ran: TC-224-02, -04, -06, -14, -17, -18, -23…29 | Pass |

### S-225 (#519)

| Story AC   | Short                                               | Test IDs                                        | Layers                 | Observed    | Result      |
| ---------- | --------------------------------------------------- | ----------------------------------------------- | ---------------------- | ----------- | ----------- |
| S-225-AC1  | Row link; sidebar prefix-active                     | TC-225-01, -02, E2E-B-03                        | L2, E2E                | L2 ran: TC-225-01, -02; E2E-B-03 not run | Pass (L2); E2E not run |
| S-225-AC2  | Non-UUID/unknown/archived → `notFound()`            | TC-225-03, -04, -05, -26, E2E-B-07              | L2, E2E                | L2 ran: TC-225-03, -04, -05, -26; E2E-B-07 not run | Pass (L2); E2E not run |
| S-225-AC3  | `Tabs`; `?tab=`; default and fallback               | TC-225-06, -07, -20, RT-08, E2E-B-08            | L2, MANUAL, E2E        | L2 ran: TC-225-06, -07, RT-08 (seed 519001); TC-225-20 manual (developer-attested); E2E-B-08 not run | Pass (L2, manual); E2E not run |
| S-225-AC4  | Agent activity via `getFilteredRuns`, `RunHistoryRow` | TC-225-08, -09, -10, -17, E2E-B-03            | L2, L2.5, E2E          | L2 ran: TC-225-08, -10, -17; TC-225-09 (L2.5) skipped; E2E-B-03 not run | Pass (L2); L2.5 and E2E not run |
| S-225-AC5  | Placeholder card, exact wording, unlinked           | TC-225-11, -25                                  | L2                     | L2 ran: TC-225-11, -25 | Pass |
| S-225-AC6  | `ArtifactState` five variants; `not-present` links the skill | TC-225-12, -13, -17, CT-04, E2E-B-06   | L2, E2E                | L2 ran: TC-225-12, -13, -17, CT-04; E2E-B-06 not run | Pass (L2); E2E not run |
| S-225-AC7  | Placeholder states on Field guide and Graph         | TC-225-14, -18                                  | L2                     | L2 ran: TC-225-14, -18 (as adapted, c1.1) | Pass |
| S-225-AC8  | Breadcrumb; inline `force-dynamic`                  | TC-225-15, -16                                  | L1, L2                 | L1/L2 ran: TC-225-15, -16 | Pass |
| S-225-AC9  | `is_enabled = false`, not archived → renders (v1.2) | TC-225-24, -26, E2E-B-09                        | L2, E2E                | L2 ran: TC-225-24, -26; E2E-B-09 not run | Pass (L2); E2E not run |
| S-225-AC10 | Wave B E2E: page 404s and `?tab` URL state (v1.2)   | E2E-B-07, E2E-B-08                              | E2E                    | E2E-B-07, -08 authored, never run | Not run (CI) |
| (design)   | DESIGN.md `Tabs`, `ArtifactState`, layout; dark only | TC-225-22                                      | MANUAL                 | Not yet run | Not yet run |
| (cross)    | AC-9 page HTML; AC-13 1,024 px (D-35); no migration | TC-225-19, -21, -23, E2E-B-05                   | L1, L2, MANUAL, E2E    | Not yet run | Not yet run |

### S-226 (#520)

| Story AC  | Short                                                         | Test IDs                                                                | Layers          | Observed    | Result      |
| --------- | ------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------- | ----------- | ----------- |
| S-226-AC1 | Capability `src` minted at page render (G-32), sandbox, referrer policy, title; never same-origin | TC-226-01, -02, -03, -04, -26, TC-229-08, -12                     | L1, L2, E2E     | Not yet run | Not yet run |
| S-226-AC2 | Header strip: short SHA, date, staleness label, full screen via the opener; no raw capability URL | TC-226-05…10, -20, -22, SL-01…08, RT-14, CT-10, TC-229-12, -14 | L2, E2E         | Not yet run | Not yet run |
| S-226-AC3 | `not-present` naming `index.html`; `error` with Retry (spec v1.6 §8.4) | TC-226-11…15, TC-229-04, -05                                            | L2, E2E         | Not yet run | Not yet run |
| S-226-AC4 | Frame fills region, scrolls inside; no sideways scroll at 1,024 px (D-35) | TC-226-18, TC-229-19                                                 | MANUAL, E2E     | Not yet run | Not yet run |
| S-226-AC5 | DESIGN.md staleness label (normal, warning)                   | TC-226-19                                                               | MANUAL          | Not yet run | Not yet run |
| S-226-AC6 | Frame mounts only when the tab is shown; page reads HEAD, staleness, runs only (D-40) | TC-226-16, -21, -26, TC-227-28, TC-229-31                 | L2, E2E         | Not yet run | Not yet run |
| S-226-AC7 | Reload once `exp ≤ now`, via `router.refresh()`, fresh capability (D-38, G-32) | TC-226-23, -26, TC-229-26, TC-223-42                            | L2, E2E         | E2E TC-229-26 written and run by `qa-engineer` (issue 574): two `RKV … (TC-229-26)` scenarios in `repository-field-guide.spec.ts`, local runs on Chromium 156 and WebKit 27.2, 2026-12-26 UTC (QA rollup §4.1a). TC-223-42 still not run. L2 rows not re-run here | Not yet audited (`verifier`) |
| S-226-AC8 | Reader bytes never mutated (S-221 DR-05)                     | TC-226-24, TC-223-16                                                     | L2              | Not yet run | Not yet run |
| S-226-AC9 | No `pending` placeholder on the Field guide tab (D-42)        | TC-226-25, TC-227-32                                                     | L1, L2          | Not yet run | Not yet run |
| (cross)   | AC-9 page HTML with the real tab                              | TC-226-17                                                               | L2              | Not yet run | Not yet run |
| (cross)   | D-43: `FIELD_GUIDE_FONT_EXTENSIONS` = woff/woff2; ttf/otf 415 (task 1.7) | TC-226-27                                                   | L2              | Not yet run | Not yet run |

### S-227 (#521)

| Story AC  | Short                                                         | Test IDs                                                                | Layers                   | Observed    | Result      |
| --------- | ------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------ | ----------- | ----------- |
| S-227-AC1 | Dynamic import; no sigma/graphology in other bundles          | TC-227-01, -02, TC-229-20                                               | INFRA-SIM, L1, E2E       | Not yet run | Not yet run |
| S-227-AC2 | Exact pins; `pnpm audit` clean                                | TC-227-03, -04                                                          | L1, INFRA-SIM            | Not yet run | Not yet run |
| S-227-AC3 | Undirected graph; dangling links dropped and counted          | TC-227-05…08, RT-09                                                     | L1, L2                   | Not yet run | Not yet run |
| S-227-AC4 | Community view above 1,500; sizes, labels, weights; expand    | TC-227-09…13, -27, RT-09, TC-229-16                                     | L1, L2, MANUAL, E2E      | Not yet run | Not yet run |
| S-227-AC5 | ForceAtlas2 in a worker; settle or 3 s; position cache        | TC-227-14…17                                                            | L1, L2                   | Not yet run | Not yet run |
| S-227-AC6 | Graph tokens in `tokens.css` and DESIGN.md                    | TC-227-18…20, -27, TC-229-21                                            | L1, MANUAL               | TC-229-21 screenshots reviewed by Llipe 2026-12-27; solid uncertain edges accepted (D-51) | Not yet run |
| S-227-AC7 | S-224 error states via `ArtifactState`; `GRAPH_NOT_FOUND`/`GRAPH_UNAUTHORIZED` → `error` | TC-227-21, -22, CT-08, TC-229-17, -18              | L2, E2E                  | Not yet run | Not yet run |
| S-227-AC8 | Header strip: short SHA, date, `graphify_version` (DF-34/DF-52) | TC-227-23, -26                                                     | L2                       | Not yet run | Not yet run |
| S-227-AC9 | Graph fetched on demand; no server graph read (D-40)          | TC-227-26, -28, -29, TC-229-20, -31                                      | L2, E2E                  | Not yet run | Not yet run |
| S-227-AC10 | Report upstream failure → 200 `reportOmitted: "upstream_error"`, `no-store` (D-41, G-31); not remembered | TC-227-30, -31, TC-228-29             | L2                       | Not yet run | Not yet run |
| S-227-AC11 | `pending` variant removed (D-42; variant scan, not the bare word) | TC-227-32, TC-226-25                                                | L1, L2                   | Not yet run | Not yet run |
| (cross)   | FR-16 no `graph.html`; BR-3 graph strings as text             | TC-227-24, -25                                                          | L1, L2                   | Not yet run | Not yet run |

### S-228 (#522)

| Story AC  | Short                                                         | Test IDs                                                                | Layers          | Observed    | Result      |
| --------- | ------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------- | ----------- | ----------- |
| S-228-AC1 | Search: case-insensitive prefix and substring, top 20, `/`    | TC-228-01…06, -25, RT-10                                                | L1, L2          | Not yet run | Not yet run |
| S-228-AC2 | Filters; INFERRED/AMBIGUOUS hidden by default with a toggle   | TC-228-07…10, RT-11                                                     | L1, L2          | Not yet run | Not yet run |
| S-228-AC3 | Focus 1-hop, dim the rest; Esc clears                         | TC-228-11, -12, -13                                                     | L2              | Not yet run | Not yet run |
| S-228-AC4 | Incoming/outgoing as text; GitHub link at the SHA; no link for `source_file: ""`; anchor only for `^L[1-9][0-9]*$` (OI-03, G-33) | TC-228-13…17, -26…28, RT-12, TC-229-15 | L1, L2, E2E     | Not yet run | Not yet run |
| S-228-AC5 | Report Markdown, raw HTML off, links new tab; `reportOmitted` messages (D-41) | TC-228-18…22, -24, -29, RT-13                           | L1, L2          | Not yet run | Not yet run |
| S-228-AC6 | Keyboard-operable; side panel beside the canvas at 1,024 px (D-35) | TC-228-05, -10, -23, TC-229-19                                    | L2, E2E         | Not yet run | Not yet run |

### S-229 (#523)

| Story AC  | Short                                                         | Test IDs                                                                | Layers               | Observed    | Result      |
| --------- | ------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------- | ----------- | ----------- |
| S-229-AC1 | GitHub HTTP stub; panel configured (DF-35 open); Secrets Manager fake | TC-229-01, -02, -28, CT-07                                      | E2E, L1              | Not yet run | Not yet run |
| S-229-AC2 | Fixture repository: riel-shaped guide, 2,000/200-node graphs, report | TC-229-06, -15, -16                                              | E2E                  | Not yet run | Not yet run |
| S-229-AC3 | Scenarios for AC-1…AC-8 and AC-13                             | TC-229-03…07, -14…19, -24, -31                                          | E2E                  | Not yet run | Not yet run |
| S-229-AC4 | Security-negative: traversal, escapes, full screen (`window.origin === "null"`), no token | TC-229-07…13, -23, -25, -26, -29                    | E2E                  | Not yet run | Not yet run |
| S-229-AC5 | `/TESTING.md` documents the stub and fixtures                 | TC-229-22                                                               | L1                   | Not yet run | Not yet run |
| (DoD)     | Passing locally and in CI (with L2.5); S-227 bundle and visual checks; S-224 F-09 live gzip; OI-12 bundle-secret test in CI | TC-229-27, -20, -21, -30, -32                  | INFRA-SIM, E2E, MANUAL | Not yet run | Not yet run |

### S-230 (#524)

| Story AC  | Short                                                         | Test IDs                                                                | Layers                   | Observed    | Result      |
| --------- | ------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------ | ----------- | ----------- |
| S-230-AC1 | Skill install → draft PR with workflow, ignore file, `.gitignore`, runbook | TC-230-01…05                                               | MANUAL, L1, INFRA-SIM    | Not yet run | Not yet run |
| S-230-AC2 | Dispatch opens `chore(graph)` PR; merged graph v1, ≤ 15 MiB   | TC-230-06…09, -12, -13, CT-06                                           | MANUAL, L1, INFRA-SIM    | Not yet run | Not yet run |
| S-230-AC3 | Second dispatch, no change → no PR                            | TC-230-10, -11                                                          | MANUAL                   | Not yet run | Not yet run |

### S-231 (#525)

| Story AC  | Short                                                         | Test IDs                                                                | Layers                   | Observed    | Result      |
| --------- | ------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------ | ----------- | ----------- |
| S-231-AC1 | `index.html` + README with map, prompt, stamp                 | TC-231-01                                                               | L1                       | Not yet run | Not yet run |
| S-231-AC2 | 12 default sections from this repository's sources            | TC-231-02, -03, -10                                                     | L1, MANUAL               | Not yet run | Not yet run |
| S-231-AC3 | Contract conformance                                          | TC-231-04, -05, -07, -08, -09, CT-09                                    | INFRA-SIM, E2E, MANUAL   | Not yet run | Not yet run |
| S-231-AC4 | Skill verification passes, evidence in the PR                 | TC-231-06, -07                                                          | E2E                      | Not yet run | Not yet run |
| S-231-AC5 | Delivered by draft PR                                         | TC-231-11                                                               | MANUAL                   | Not yet run | Not yet run |

### S-232 (#526)

| Story AC  | Short                                                         | Test IDs                                                                | Layers          | Observed    | Result      |
| --------- | ------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------- | ----------- | ----------- |
| S-232-AC1 | riel registered                                               | TC-232-01 — Live — S-232                                                | LIVE            | Not yet run | Not yet run |
| S-232-AC2 | Both repositories render their artifacts                      | TC-232-02…06, -14 — Live — S-232                                        | LIVE            | Not yet run | Not yet run |
| S-232-AC3 | Release gate with D-30 assertions live                        | TC-232-08, -19 — Live — S-232                                           | LIVE            | Not yet run | Not yet run |
| S-232-AC4 | Operator script: write refused 403; status only; not committed | TC-232-09, -10, -11 (Live — S-232), TC-232-12                          | LIVE, MANUAL    | Not yet run | Not yet run |
| S-232-AC5 | riel `api.html` accepted                                      | TC-232-07 — Live — S-232                                                | LIVE            | Not yet run | Not yet run |
| S-232-AC6 | Roadmap Waves B–D `Done`                                      | TC-232-17                                                               | L1              | Not yet run | Not yet run |
| (cross)   | Production response scan, headers, p95, verification record   | TC-232-13, -15, -16 (Live — S-232), TC-232-18                           | LIVE, MANUAL    | Not yet run | Not yet run |

## F. Live — S-232 (cannot be tested before deploy)

Everything else in this matrix runs before deploy (L1, L2, L2.5, E2E against a local server with the GitHub stub,
INFRA-SIM, MANUAL on real GitHub). These parts need the deployed panel, real GitHub and real AWS:

| PRD item                                   | Why only live                                                                                       | Tests                                 | Pre-deploy evidence that narrows it                     |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------- |
| AC-12, FR-34                               | The PRD asks for the deployed panel rendering both real repositories                                | TC-232-01…07, -14, -18                | TC-229-06, TC-230-13, TC-231-08                         |
| AC-9 (token cannot create a branch or file) | Only real GitHub enforces the down-scoped permissions; the stub cannot prove refusal               | TC-232-09, -10, -11                   | TC-220-03…07, -15, -22, -24…26, RT-04, TC-229-01, -23   |
| AC-9 (no token in production responses and logs) | Production builds, Fly logs and real tokens                                                   | TC-232-12, -13                        | TC-229-13, TC-226-17, TC-225-19                         |
| AC-3 (riel itself)                         | riel's real guide at its real HEAD                                                                  | TC-232-05, -07                        | TC-229-06 (riel-shaped fixture)                         |
| AC-5, FR-12 (production headers)           | The deployed route behind Fly's proxy                                                               | TC-232-15                             | TC-223-18…20, TC-229-08…12                              |
| AC-13 (deployed)                           | Real guides and graphs at the panel's 1,024 px minimum (D-35)                                       | TC-232-14                             | TC-229-19                                               |
| D-30 release gate (live)                   | The gate targets the deployed panel                                                                 | TC-232-08, -19                        | TC-222-06…09, TC-223-28                                 |
| PRD §14 p95 targets                        | Real network, real GitHub latency                                                                   | TC-232-16                             | TC-227-27 (manual, local)                               |

## G. Gaps and pinned rows

| ID   | Row(s)                                          | Status (c1.2)          | Note                                                                                                                 |
| ---- | ----------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| G-1  | TC-217-05, -12, -13                             | Resolved               | DF-02 (as v1.1).                                                                                                     |
| G-2  | TC-221-24                                       | Resolved               | DF-12 (as v1.1).                                                                                                     |
| G-3  | TC-221-07, TC-221-03                            | Resolved               | DF-11 (as v1.1).                                                                                                     |
| G-4  | TC-223-11, -15, -21, -24; PT-21, -22, -32       | Resolved               | As v1.1; `md`/`yaml`/`ico` types still pinned at implementation (TC-223-21).                                         |
| G-5  | TC-224-04, -06, -10, -14, -18, -23              | Resolved               | DF-14 (as v1.1); TC-224-10/-15 depend on RF-03.                                                                      |
| G-6  | TC-223-29; TC-223-38…43; TC-229-26; TC-232-19   | Closed (D-38)          | Spike outcome B (Chromium, 2026-12-02); D-33 resolved by D-38. The rows are required evidence; TC-232-19 says 60 min (checked c1.2). |
| G-7  | TC-217-20, -30                                  | Resolved               | DF-01 (as v1.1). The consumer side is G-21.                                                                          |
| G-8  | All `P/` test files                             | Resolved               | DF-06 (as v1.1); Waves C–D placement in plan §2.4.                                                                   |
| G-9  | AC-9, FR-7                                      | Live — S-232           | DF-22: live write refusal is TC-232-09…11, now with a branch create and a control read (DF-40).                      |
| G-10 | Wave A rows                                     | Open (process)         | DF-21: the audit reads the merged `llipe/dev-tasks` branch.                                                          |
| G-11 | PT-19, -20, -24, -25; TC-223-08, -24; E2E-B-01; TC-229-07 | Open (RF-01)  | Framework answers recorded, not asserted to one value.                                                               |
| G-12 | TC-223-34; PT-37                                | Open (RF-02)           | Length unit pinned at implementation.                                                                                |
| G-13 | TC-224-01, -03, -05, -17, -29; CT-04; TC-228-22 | Closed (spec v1.6)     | RF-03…RF-06 in spec v1.6 §5.1, §6.2, §8.4: `instancePath` with `allErrors: false`; `COMMIT_UNRESOLVED` → 502; `reportOmitted` always present; `GRAPH_UNAUTHORIZED`. D-41 adds `"upstream_error"` (TC-227-30, TC-228-29). |
| G-14 | TC-220-16                                       | Closed (spec v1.6)     | RF-07: spec v1.6 §8.1 "Mint failures (RF-07, as shipped in S-220)" incl. `TOKEN_MINT_RATE_LIMITED`, `TOKEN_MINT_NETWORK`. |
| G-15 | TC-219-04, -10, -14, -15                        | Resolved (RF-10)       | Spec v1.2 §7, §12 and S-219 v1.3 allow the conditional KMS statement and add the live read (TC-219-15).              |
| G-16 | TC-217-27, -28; TC-230-06                       | Closed (spec v1.6)     | RF-08: spec v1.6 §9 step 7a closes an outdated `chore/graph-refresh` PR; non-default refs build nothing. |
| G-17 | E2E-B-05; TC-225-21; TC-229-19; TC-232-14       | Closed (D-35)          | All four rows at the panel's 1,024 px minimum (c1.1 and c1.2); TC-226-18 and EC-39 too. |
| G-18 | TC-226-12, -15                                  | Settled (spec v1.6); residual open (DF-26) | Spec §8.4 pins both; PRD AC-2 is unmet for a folder without `index.html` (test plan §17.3). |
| G-19 | TC-227-07; RT-09                                | Open (DF-27)           | Duplicate, reversed and self-loop links in a graphology graph.                                                       |
| G-20 | TC-227-10…12; TC-228-01, -02, -06, -09, -14, -16; RT-10, RT-12 | Open (DF-28–DF-31) | Direction, community, search order and link-encoding rules pinned at implementation.                        |
| G-21 | TC-230-01, -02                                  | Open (DF-37, DF-38)    | Consumer runbook name; templates reachable after `dev-tasks update` from 0.16.4.                                     |
| G-22 | TC-228-19…21; TC-227-24; RT-13                  | Open (DF-32, DF-43)    | Report URL schemes and images; graph strings as text only.                                                           |
| G-23 | TC-229-01, -02, -28                             | Open (DF-35)           | `GITHUB_API_ORIGIN` is a hard-coded constant; S-229 needs an override refused outside loopback (test plan §17.3). |
| G-24 | TC-223-29; E2E-B-06; TC-229-27                  | Closed except E2E-B-06 (DF-36) | `webkit` project in `playwright.config.ts`; `next start`; `/TESTING.md` fixed in `6b788d8`. E2E-B-06's precondition with the Secrets Manager fake is pinned at S-229. |
| G-25 | TC-227-08, -19, -23; TC-229-21                  | Open (DF-33); DF-34 settled | Dashed/dotted edges in sigma open; `graphify_version` in the header strip (story AC8, task 2.8), spec §5.1 write-back (DF-52). |
| G-26 | TC-226-08, -09; SL-07, SL-08; RT-14             | Open (DF-44)           | Label singular/zero forms and non-colour warning cue.                                                                |
| G-27 | TC-227-22                                       | Settled (spec v1.6 §8.4) | Graph 401 → `error` (`GRAPH_UNAUTHORIZED` or `HTTP_401`), no redirect. |
| G-28 | TC-232-16; TC-227-01, -27                       | Open (DF-42)           | Performance targets measured manually only.                                                                          |
| G-29 | TC-232-17                                       | Open (DF-41)           | Wave A roadmap row has no closing owner in this repository.                                                          |
| G-30 | TC-231-07                                       | Open (DF-39)           | Skill verification without the D-23 headers.                                                                         |
| G-31 | TC-227-30; TC-224-18                            | Closed (pinned 2026-12-04) | Degraded 200 (`reportOmitted: "upstream_error"`) sends `Cache-Control: no-store`; every other 200 keeps `private, max-age=300`. Spec §6.2 write-back (DF-48). |
| G-32 | TC-226-21, -22, -23, -26                        | Closed (pinned 2026-12-04) | Capability minted at page render for the server-resolved HEAD SHA; frame mounts on show; Reload when `exp ≤ now` calls `router.refresh()`; no server action. Spec §8.6 / S-226 AC1 write-back (DF-49). |
| G-33 | TC-228-16, -27; RT-12                           | Closed (pinned 2026-12-04) | `#L` anchor only for `^L[1-9][0-9]*$`; `L0`, `L01`, `L12-L20`, `null`, `""`, absent → no anchor. Spec §8.5 / S-228 AC4 write-back (DF-50). |
| G-34 | All Wave C jsdom cases                          | Open (DF-47)           | Task list lists `.tsx` tests under `tests/unit/**` (node); plan §2.4 places them under `tests/component/**`. |
| G-35 | TC-227-30; TC-224-18                            | Open (DF-48)           | Spec §6.2 headers lack the G-31 `no-store` for the degraded 200. |
| G-36 | TC-226-21, -22, -23, -26                        | Open (DF-49)           | Spec §8.6 and S-226 AC1 still leave mint timing open; the capability travels in the client props. |
| G-37 | TC-228-16, -27; RT-12; S-228-AC4                | Open (DF-50)           | Spec §8.5 and story S-228 AC4 still say `^L\d+$`. |
| G-38 | All Wave C cases                                | Open (DF-51)           | `prd-control-tower` reuses S-226…S-234 and `TC-226/227-*`; recommended `RKV` prefix in Wave C test titles (planner decision). |
| G-39 | TC-227-23                                       | Open (DF-52)           | Spec §5.1 puts `graphify_version` in the footer. |
| G-40 | TC-227-01                                       | Open (DF-53)           | Bundle split check has no CI wiring; share the flag (serialised builds) or add its own flag in the same job. |
