# Traceability Matrix — Repository Knowledge Views, Waves A–B (verifier, Design Mode)

## Changelog

| Version | Date       | Summary                                                                                                                                                                                                                  | Author   |
| ------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 1.0     | 2026-11-29 | Initial matrix from test plan v1.0 (201 TC + 8 RT + 6 E2E-B + 5 CT), PRD v1.2 (FR-1–FR-34, AC-1–AC-13, BR-1–BR-5), spec v1.0, D-01–D-30, stories v1.1 (S-216–S-225: 52 story ACs). Waves C/D parts marked Deferred. | verifier |

> Companion to [`test-plan-prd-repo-knowledge-views-waves-a-b.md`](test-plan-prd-repo-knowledge-views-waves-a-b.md) v1.0.
> It maps:
>
> - every PRD FR, AC and BR → wave scope → story → test IDs (§A–§C);
> - each in-scope PRD AC part to ≥ 1 positive and ≥ 1 negative/edge test (§B);
> - every Wave A–B story AC to its tests, with `Observed` and `Result` columns for Audit Mode (§E);
> - deferred parts and pinned or gap rows (§F, §G).
>
> **Scope legend:** **In scope** = fully delivered in Wave A or B · **Partial** = the named part is Wave A/B, the rest is
> Waves C/D · **Deferred** = entirely Waves C/D (S-226–S-232), no Wave A–B test. Test IDs are defined in the test plan:
> TC §4, E2E-B §5, CT §6, RT §9; row tables PT/MT/ST/LR in §4; DF findings in §10.
> `Observed` and `Result` (`Pass` / `Fail` / `Drift`) are filled in Audit Mode; every row reads "Not yet run".

## A. PRD functional requirements

| FR    | Requirement (short)                                              | Scope    | Wave A–B story (part)                                  | Test IDs                                                                                                              | Deferred to (part)                                     | Findings          |
| ----- | ---------------------------------------------------------------- | -------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------- |
| FR-1  | `/repositories/[id]` for non-archived repositories, linked       | In scope | S-225                                                  | TC-225-01, -03, -04, -05, TC-223-06, E2E-B-03                                                                         | —                                                      | DF-24             |
| FR-2  | Three tabs; tab in URL                                           | In scope | S-225                                                  | TC-225-06, -07, -20, RT-08, E2E-B-03                                                                                  | —                                                      | —                 |
| FR-3  | Agent activity from `runs` by `repository_id`; no new telemetry  | In scope | S-225                                                  | TC-225-08, -09, -10, E2E-B-03                                                                                         | E2E formal scenario (C, S-229)                         | —                 |
| FR-4  | "Workflow telemetry — not yet collected" placeholder names PRD   | In scope | S-225                                                  | TC-225-11                                                                                                             | —                                                      | DF-17             |
| FR-5  | Behind `proxy.ts` fail-closed gate; no new role                  | In scope | S-222, S-223, S-224                                    | TC-222-01…05, TC-223-01…04, TC-224-01, MT-01…26, RT-05, E2E-B-02                                                      | —                                                      | DF-09             |
| FR-6  | Read from default branch via GitHub API at fixed paths; no Supabase copy | In scope | S-221, S-224, S-225                            | TC-221-01, -04, TC-224-02, TC-225-23                                                                                  | —                                                      | —                 |
| FR-7  | Down-scoped installation token; IAM one secret, one action       | Partial  | S-219 (IAM), S-220 (mint, scope)                       | TC-219-01…05, -09, -10, TC-220-03…07, -15, -22, -24, RT-04                                                            | Live write refusal (D, S-232)                          | DF-15, DF-16, DF-22 |
| FR-8  | Token cached in memory; never logged; never to browser           | Partial  | S-220, S-221, S-223, S-224, S-225                      | TC-220-08…10, -15, -21, -23, TC-221-28, -29, TC-223-22, TC-224-20, TC-225-19, TC-219-11                               | Stub-based response scan (C, S-229)                    | —                 |
| FR-9  | Cache keyed `(repo, SHA, path)`; tab shows short SHA and date     | Partial  | S-221 (cache), S-224 (`sha`, `committedAt`)            | TC-221-12, -13, LR-01…09, RT-02, TC-224-22, -23                                                                       | Header strip display (C, S-226, S-227)                 | DF-13, DF-14      |
| FR-10 | Not-present state naming path vs distinct retryable error        | Partial  | S-221 (mapping), S-224 (envelopes), S-225 (`ArtifactState`) | TC-221-05…08, TC-224-04, -07, TC-225-12, -13, -17, E2E-B-06, CT-04                                               | Tab wiring (C, S-226, S-227)                           | DF-11, DF-17      |
| FR-11 | Authenticated route; type by extension; refuse paths outside `docs/field-guide/` | In scope | S-223                                   | TC-223-05…14, -21, -26, PT-01…32, RT-01, E2E-B-01                                                                     | Formal E2E (C, S-229)                                  | DF-10, DF-18, DF-19 |
| FR-12 | Restrictive CSP on every field-guide response                    | In scope | S-223                                                  | TC-223-18, -19, -20, -24, RT-07, CT-01                                                                                | Browser enforcement E2E (C, S-229)                     | DF-07, DF-08, DF-09 |
| FR-13 | Sandboxed iframe; links/assets through the route; no rewriting   | Partial  | S-223 (route side: no rewrite, relative resolution)    | TC-223-16, -17, -27, -29                                                                                              | Iframe element and attributes (C, S-226)               | DF-07             |
| FR-14 | Minimal chrome: banner, staleness, "Open full screen"            | Deferred | —                                                      | —                                                                                                                     | C, S-226                                               | —                 |
| FR-15 | Staleness: last guide commit, commits behind; warn > 30 d or > 100 | Partial | S-221 (computation, rule)                             | TC-221-20…26, -31, ST-01…11, RT-03                                                                                    | Label and warning token (C, S-226)                     | DF-12             |
| FR-16 | Panel-native viewer from `graph.json`; no `graph.html`           | Deferred | —                                                      | —                                                                                                                     | C, S-227                                               | —                 |
| FR-17 | Declared `schema_version` range; unsupported-format error        | Partial  | S-224 (route guard and envelope)                       | TC-224-09, -14, RT-06, CT-04                                                                                          | Viewer state (C, S-227)                                | DF-14             |
| FR-18 | Search, filters, INFERRED/AMBIGUOUS toggle, focus, source link   | Deferred | —                                                      | —                                                                                                                     | C, S-228                                               | —                 |
| FR-19 | Community view above threshold                                   | Deferred | —                                                      | —                                                                                                                     | C, S-227                                               | —                 |
| FR-20 | Sanitised `GRAPH_REPORT.md` side panel                           | Partial  | S-224 (report delivered ≤ 1 MB, raw text)              | TC-224-02, -03, -06                                                                                                   | Rendering and sanitisation (C, S-228)                  | DF-14             |
| FR-21 | `/DESIGN.md` tokens; dark-only; new colours as tokens            | Partial  | S-225 (`Tabs`, `ArtifactState`, layout; dark only)      | TC-225-22                                                                                                             | Graph tokens (C, S-227)                                | —                 |
| FR-22 | Skill on three platforms; manifest; AGENTS.md registry           | In scope | S-216, S-218                                           | TC-216-01…03, -13, -14, -16, TC-218-03, -04, -07                                                                      | —                                                      | DF-21             |
| FR-23 | Field-guide contract and page rules                              | In scope | S-216                                                  | TC-216-04…07, -18, CT-01                                                                                              | —                                                      | DF-08             |
| FR-24 | Starter kit: README template, generic update prompt              | In scope | S-216                                                  | TC-216-08, -09, -13                                                                                                   | —                                                      | —                 |
| FR-25 | Two procedures; every change by draft PR                         | In scope | S-216, S-217                                           | TC-216-10, -11, -17, TC-217-21                                                                                        | Use on this repository (D, S-230, S-231)               | —                 |
| FR-26 | `technical-writer` definitions name the responsibility           | In scope | S-218                                                  | TC-218-01, -02, -08                                                                                                   | —                                                      | —                 |
| FR-27 | `templates/workflows/graph.yml` in manifest                      | In scope | S-217                                                  | TC-217-22                                                                                                             | —                                                      | —                 |
| FR-28 | Pinned `graphifyy`, code-only, `GRAPHIFY_BACKEND=none`, outputs  | In scope | S-217                                                  | TC-217-01…04, -09, -14, -15, -24, CT-02                                                                               | —                                                      | DF-05             |
| FR-29 | One PR only when graph changed; never push to default            | In scope | S-217                                                  | TC-217-05, -06, -10…13, -16…19                                                                                        | Adoption runs (D, S-230)                               | DF-02, DF-03, DF-04 |
| FR-30 | Weekly, `workflow_dispatch`, push to default with path filter    | In scope | S-217                                                  | TC-217-07, -18                                                                                                        | —                                                      | —                 |
| FR-31 | Runbook in the same PR as the template                           | In scope | S-217                                                  | TC-217-20                                                                                                             | —                                                      | DF-01             |
| FR-32 | This repository receives `graph.yml`; first graph merged         | Deferred | —                                                      | —                                                                                                                     | D, S-230                                               | —                 |
| FR-33 | This repository's own field guide                                | Deferred | —                                                      | —                                                                                                                     | D, S-231                                               | —                 |
| FR-34 | Both repositories verified live                                  | Deferred | —                                                      | —                                                                                                                     | D, S-232                                               | —                 |

## B. PRD acceptance criteria (≥ 1 positive and ≥ 1 negative/edge per in-scope part)

| AC    | Scope    | Positive tests (Wave A–B)                                   | Negative / edge tests (Wave A–B)                                        | Deferred part                                                   | Observed     | Result       |
| ----- | -------- | ----------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------- | ------------ | ------------ |
| AC-1  | Partial  | TC-225-06, TC-225-08, TC-225-09, E2E-B-03                   | TC-225-10, TC-225-03…05                                                 | Formal E2E `AC-1 …` (C, S-229)                                  | Not yet run  | Not yet run  |
| AC-2  | Partial  | TC-225-12, TC-221-05                                        | TC-221-06, TC-221-07, TC-225-13, E2E-B-06                               | Tab state wiring and E2E (C, S-226, S-229)                       | Not yet run  | Not yet run  |
| AC-3  | Partial  | TC-223-16, TC-223-17, TC-223-27                             | TC-223-29 (spike, DF-07)                                                | Frame rendering, console check (C, S-226, S-229); riel live (D, S-232) | Not yet run | Not yet run  |
| AC-4  | In scope (route); E2E deferred | TC-223-09 (PT accept rows)                    | TC-223-08, PT reject rows, RT-01, E2E-B-01                              | Formal E2E (C, S-229)                                            | Not yet run  | Not yet run  |
| AC-5  | Partial  | TC-223-19                                                   | TC-223-20, TC-223-25, RT-07, E2E-B-04                                   | Frame attributes and escape E2E (C, S-226, S-229)               | Not yet run  | Not yet run  |
| AC-6  | Partial  | TC-221-20 (ST-04, ST-07, ST-08), TC-221-21                  | TC-221-20 (ST-01…03, ST-05, ST-06, ST-09, ST-10), TC-221-24, RT-03      | Label warning class (C, S-226)                                   | Not yet run  | Not yet run  |
| AC-7  | Deferred | —                                                           | —                                                                       | C, S-228, S-229                                                  | —            | —            |
| AC-8  | Partial  | TC-224-08                                                   | TC-224-09, TC-224-14, RT-06                                             | Viewer state and E2E (C, S-227, S-229)                           | Not yet run  | Not yet run  |
| AC-9  | Partial  | TC-220-03, TC-220-07                                        | TC-220-04…06, -15, -16, -21, -23, TC-221-28, -29, TC-223-22, TC-224-20, TC-225-19 | Stub scan (C, S-229); live write refusal (D, S-232)    | Not yet run  | Not yet run  |
| AC-10 | In scope | TC-216-01, TC-216-13, TC-216-14, TC-216-16, TC-218-03, TC-218-07 | TC-216-02, TC-218-05                                               | —                                                                | Not yet run  | Not yet run  |
| AC-11 | Partial  | TC-217-11, TC-217-12, TC-217-16, TC-217-18                  | TC-217-05, TC-217-06, TC-217-10, TC-217-13, TC-217-17, TC-217-19        | Adoption dispatches in this repository (D, S-230)               | Not yet run  | Not yet run  |
| AC-12 | Deferred | —                                                           | —                                                                       | D, S-232                                                         | —            | —            |
| AC-13 | Partial  | TC-225-21, E2E-B-05                                         | TC-225-21 (tabs overflow inside container)                              | Frame and graph at 390 px (C, S-226, S-228, S-229)              | Not yet run  | Not yet run  |

## C. Business rules

| BR   | Rule (short)                                      | Scope    | Stories                       | Test IDs                                                              | Deferred part                       |
| ---- | ------------------------------------------------- | -------- | ----------------------------- | --------------------------------------------------------------------- | ----------------------------------- |
| BR-1 | Repository wins: no edit, no rewrite, no write    | In scope | S-216, S-221, S-223           | TC-216-15, TC-221-30, TC-223-16                                       | —                                   |
| BR-2 | Read-only token on every code path                | Partial  | S-219, S-220                  | TC-219-02, -03, TC-220-04, -05, -22, TC-221-30, RT-04                 | Live write refusal (D, S-232)       |
| BR-3 | Repository script untrusted; sandbox, no same-origin | Partial | S-216, S-223                 | TC-216-06, TC-223-19, -20, -25, E2E-B-04                              | Frame and escape E2E (C, S-226, S-229) |
| BR-4 | Nothing reaches a default branch without a PR     | Partial  | S-216, S-217                  | TC-216-11, TC-217-06, TC-217-19, TC-217-21                            | Adoption (D, S-230, S-231)          |
| BR-5 | Staleness is information, not a gate              | Partial  | S-221                         | TC-221-31                                                             | Label is advisory only (C, S-226)   |

## D. PRD user stories

| # | Story (short)                                  | Scope    | Wave A–B tests                         | Deferred part         |
| - | ---------------------------------------------- | -------- | -------------------------------------- | --------------------- |
| 1 | Page per repository                            | In scope | E2E-B-03, TC-225-01…09                 | —                     |
| 2 | Read the guide exactly as built                | Partial  | TC-223-16, -17, -27                    | C, S-226              |
| 3 | See how old the guide is                       | Partial  | TC-221-20…24                           | C, S-226              |
| 4 | Search graph, see imports/callers              | Deferred | —                                      | C, S-228              |
| 5 | Jump from node to source at the commit         | Deferred | —                                      | C, S-228              |
| 6 | Clear empty state naming the path              | Partial  | TC-225-12, TC-224-04                   | C, S-226, S-227       |
| 7 | One skill installs workflow and scaffolds guide | In scope | TC-216-10, TC-217-21                  | —                     |
| 8 | Written contract and update prompt             | In scope | TC-216-04…08                           | —                     |

## E. Story acceptance criteria → tests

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
| S-217-AC2 | Outputs; `.graphifyignore` only when absent            | TC-217-04, -09, -14, -24                                   | L1, INFRA-SIM          | Not yet run | Not yet run |
| S-217-AC3 | One PR, only on `graph.json` change; no default push   | TC-217-05, -06, -08, -10, -11, -12, -13, -16, -17, -18, -19 | L1, INFRA-SIM, MANUAL | Not yet run | Not yet run |
| S-217-AC4 | Triggers                                               | TC-217-07, -18                                             | L1, MANUAL             | Not yet run | Not yet run |
| S-217-AC5 | Runbook in this PR                                     | TC-217-20                                                  | L1                     | Not yet run | Not yet run |
| S-217-AC6 | "Install the graph workflow" procedure                 | TC-217-21                                                  | L1                     | Not yet run | Not yet run |
| S-217-AC7 | Manifest; workflow lint                                | TC-217-22, -23                                             | L1, INFRA-SIM          | Not yet run | Not yet run |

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
| S-219-AC1 | One statement, `GetSecretValue` on the stored ARN   | TC-219-01, -03, -04, -05, -10           | INFRA-SIM, MANUAL | Not yet run | Not yet run |
| S-219-AC2 | Change record structure                             | TC-219-08, -09, -11                     | MANUAL, INFRA-SIM | Not yet run | Not yet run |
| S-219-AC3 | Policy file matches live; stale comment fixed       | TC-219-06, -07                          | MANUAL            | Not yet run | Not yet run |
| S-219-AC4 | Runbook in this PR                                  | TC-219-12                               | MANUAL            | Not yet run | Not yet run |
| S-219-AC5 | Simulation allow on ARN, deny elsewhere             | TC-219-01, -02, -03                     | INFRA-SIM         | Not yet run | Not yet run |

### S-220 (#514) — story IDs T-220-01…10 map as noted

| Story AC  | Short                                               | Test IDs (story T-ID)                                                                 | Layers | Observed    | Result      |
| --------- | --------------------------------------------------- | ------------------------------------------------------------------------------------- | ------ | ----------- | ----------- |
| S-220-AC1 | Installation row; null ARN → `CredentialError`      | TC-220-07 (T-01), -13 (T-02), -14, -20                                                | L2     | Not yet run | Not yet run |
| S-220-AC2 | RS256 JWT claims                                    | TC-220-01 (T-03), -02                                                                 | L1     | Not yet run | Not yet run |
| S-220-AC3 | Exact request body                                  | TC-220-07 (T-04), -19, -20                                                            | L2     | Not yet run | Not yet run |
| S-220-AC4 | Broader response → `TokenScopeError`, discarded     | TC-220-03…06 (T-05), -15 (T-06), -24, RT-04                                           | L1, L2 | Not yet run | Not yet run |
| S-220-AC5 | Token cache to `expires_at − 5 min`; PEM 1 h        | TC-220-08 (T-07), -09 (T-08), -10, -11 (T-09), -12, -17, -18                          | L2     | Not yet run | Not yet run |
| S-220-AC6 | `server-only`; no token/PEM in errors or logs       | TC-220-15, -16, -21 (T-10), -22, -23                                                  | L1, L2 | Not yet run | Not yet run |

### S-221 (#515)

| Story AC  | Short                                               | Test IDs                                                       | Layers | Observed    | Result      |
| --------- | --------------------------------------------------- | -------------------------------------------------------------- | ------ | ----------- | ----------- |
| S-221-AC1 | `resolveHead` on stored branch, 60 s                | TC-221-01, -02, -03                                            | L2     | Not yet run | Not yet run |
| S-221-AC2 | Raw contents; status mapping; streaming cap         | TC-221-04…11                                                   | L2     | Not yet run | Not yet run |
| S-221-AC3 | LRU key, 64 MB, no TTL, no over-cap insert          | TC-221-09, -11…19, LR-01…09, RT-02                             | L1, L2 | Not yet run | Not yet run |
| S-221-AC4 | Staleness shape, rule, cache                        | TC-221-20…26, -31, ST-01…11, RT-03                             | L1, L2 | Not yet run | Not yet run |
| S-221-AC5 | 10 s timeout; `X-GitHub-Api-Version`                | TC-221-08, -27                                                 | L2     | Not yet run | Not yet run |
| S-221-AC6 | One structured log line; no token or upstream body  | TC-221-28, -29                                                 | L2     | Not yet run | Not yet run |

### S-222 (#516)

| Story AC  | Short                                               | Test IDs                                         | Layers               | Observed    | Result      |
| --------- | --------------------------------------------------- | ------------------------------------------------ | -------------------- | ----------- | ----------- |
| S-222-AC1 | Matcher never skips `/api/**`                       | TC-222-01, -03, -04, -05, MT-01…26, RT-05         | L1, L2               | Not yet run | Not yet run |
| S-222-AC2 | Path-table test incl. webhook unchanged             | TC-222-01, -02                                   | L1, L2               | Not yet run | Not yet run |
| S-222-AC3 | Release gate 401 assertions (pending until S-223)   | TC-222-06, -07, -08, -09, TC-223-28, CT-05, E2E-B-02 | L1, INFRA-SIM, E2E | Not yet run | Not yet run |

### S-223 (#517) — story IDs T-223-01…16 map as noted

| Story AC  | Short                                               | Test IDs (story T-ID)                                                                       | Layers         | Observed    | Result      |
| --------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------- | ----------- | ----------- |
| S-223-AC1 | §6.1 checks in order and statuses                   | TC-223-01…14 (T-01…12), -26, -27, PT-01…32, RT-01, RT-07, E2E-B-01                           | L1, L2, E2E    | Not yet run | Not yet run |
| S-223-AC2 | D-23 header set on every response                   | TC-223-18 (T-13), -19, -20, -24, -25, RT-07                                                 | L1, L2         | Not yet run | Not yet run |
| S-223-AC3 | Content type from the D-23 map                      | TC-223-10, -11, -16, -17, -21 (T-14)                                                        | L1, L2         | Not yet run | Not yet run |
| S-223-AC4 | Error bodies are `FG_*` codes only                  | TC-223-15, -22 (T-15)                                                                       | L2             | Not yet run | Not yet run |
| S-223-AC5 | Inline `force-dynamic`                              | TC-223-23 (T-16)                                                                            | L1             | Not yet run | Not yet run |
| (spike)   | Frame subresources load with the session (DF-07)    | TC-223-29                                                                                   | E2E            | Not yet run | Not yet run |

### S-224 (#518)

| Story AC  | Short                                               | Test IDs                                                       | Layers           | Observed    | Result      |
| --------- | --------------------------------------------------- | -------------------------------------------------------------- | ---------------- | ----------- | ----------- |
| S-224-AC1 | Shared session, id, SHA checks                      | TC-224-01, -04, -07, -20, -21                                  | L1, L2           | Not yet run | Not yet run |
| S-224-AC2 | 15 MB / 1 MB caps; `GRAPH_TOO_LARGE {bytes}`         | TC-224-03, -05, -06, -22                                       | L2               | Not yet run | Not yet run |
| S-224-AC3 | Ajv v1 schema; unsupported; malformed               | TC-224-08…17 (CT-G01…G06), RT-06, CT-02                        | L1, L2           | Not yet run | Not yet run |
| S-224-AC4 | Success envelope; extra fields accepted             | TC-224-02, -11, -23, CT-04                                     | L1, L2           | Not yet run | Not yet run |
| S-224-AC5 | Compression; `Cache-Control`                        | TC-224-18, -19                                                 | L2, INFRA-SIM    | Not yet run | Not yet run |

### S-225 (#519)

| Story AC  | Short                                               | Test IDs                                        | Layers                 | Observed    | Result      |
| --------- | --------------------------------------------------- | ----------------------------------------------- | ---------------------- | ----------- | ----------- |
| S-225-AC1 | Row link; sidebar prefix-active                     | TC-225-01, -02, E2E-B-03                        | L2, E2E                | Not yet run | Not yet run |
| S-225-AC2 | Non-UUID/unknown/archived → `notFound()`            | TC-225-03, -04, -05                             | L2                     | Not yet run | Not yet run |
| S-225-AC3 | `Tabs`; `?tab=`; default and fallback               | TC-225-06, -07, -20, RT-08                      | L2, MANUAL             | Not yet run | Not yet run |
| S-225-AC4 | Agent activity via `getFilteredRuns`, `RunHistoryRow` | TC-225-08, -09, -10, -17, E2E-B-03            | L2, L2.5, E2E          | Not yet run | Not yet run |
| S-225-AC5 | Telemetry placeholder card                          | TC-225-11                                       | L2                     | Not yet run | Not yet run |
| S-225-AC6 | `ArtifactState` five variants                       | TC-225-12, -13, -17, CT-04, E2E-B-06            | L2, E2E                | Not yet run | Not yet run |
| S-225-AC7 | Placeholder states on Field guide and Graph         | TC-225-14, -18                                  | L2                     | Not yet run | Not yet run |
| S-225-AC8 | Breadcrumb; inline `force-dynamic`                  | TC-225-15, -16                                  | L1, L2                 | Not yet run | Not yet run |
| (design)  | DESIGN.md `Tabs`, `ArtifactState`, layout; dark only | TC-225-22                                      | MANUAL                 | Not yet run | Not yet run |
| (cross)   | AC-9 page HTML; AC-13 390 px; no migration          | TC-225-19, -21, -23, E2E-B-05                   | L1, L2, MANUAL, E2E    | Not yet run | Not yet run |

## F. Deferred to Waves C and D (no Wave A–B test)

| Story  | Wave | PRD items it owns (whole or remaining part)                                                    |
| ------ | ---- | ---------------------------------------------------------------------------------------------- |
| S-226  | C    | FR-9 banner, FR-10 tab wiring, FR-13 iframe, FR-14, FR-15 label, BR-5 label; AC-2, AC-6, AC-13 (frame) |
| S-227  | C    | FR-16, FR-17 viewer state, FR-19, FR-21 graph tokens; AC-8 viewer                              |
| S-228  | C    | FR-18, FR-20 rendering; AC-7; AC-13 (graph side panel)                                         |
| S-229  | C    | Formal E2E for AC-1–AC-8, AC-13; FR-8 stub scan; AC-5 escape; AC-9 response scan                |
| S-230  | D    | FR-32; AC-11 (adoption); BR-4 (adoption)                                                       |
| S-231  | D    | FR-33                                                                                          |
| S-232  | D    | FR-34; AC-9 live write refusal; AC-12; AC-3 live (riel)                                        |

## G. Gaps and pinned rows

| ID  | Row(s)                                  | Note                                                                                                                 |
| --- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| G-1 | TC-217-05, -12, -13                     | Pinned to DF-02: expected red against spec §9 step 7 as written; green against S-217 AC3 intent.                     |
| G-2 | TC-221-24                               | Pinned to DF-12: expected red if staleness caches `ageDays`.                                                         |
| G-3 | TC-221-07, TC-221-03                    | Pinned to DF-11: 422 and HEAD-404 mapping not in the story ACs.                                                      |
| G-4 | TC-223-11, -15, -21, -24; PT-21, -22, -32 | Expected results pinned at implementation (DF-10, DF-19, DF-20); the audit checks they were pinned, not left open.  |
| G-5 | TC-224-04, -06, -10, -14, -18, -23      | Pinned to DF-14 (graph route under-specified).                                                                       |
| G-6 | TC-223-29                               | DF-07 spike. If it fails, AC-3 cannot pass in Wave C without a design change (cookie or CORP).                        |
| G-7 | TC-217-20                               | DF-01: runbook name must satisfy dev-tasks docs-structure, or `validate` fails.                                      |
| G-8 | All `P/` test files                     | DF-06: paths are under `P/tests/**`; a colocated file is evidence of a test that never ran.                          |
| G-9 | AC-9, FR-7                              | Partial by design (DF-22): live write refusal is S-232.                                                              |
| G-10| Wave A rows                             | DF-21: no local evidence; audit reads the merged `llipe/dev-tasks` branch.                                           |
