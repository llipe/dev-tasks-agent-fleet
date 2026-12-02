# Planner State: repo-knowledge-views-a-b

## Run Info

- Task sources: `workstream/tasks-prd-repo-knowledge-views-wave-a-plan.md` (Wave A, `llipe/dev-tasks`), `workstream/tasks-prd-repo-knowledge-views-wave-b-plan.md` (Wave B, this repository)
- Test plan: `workstream/test-plan-prd-repo-knowledge-views.md` (consolidated, v1.0)
- Decision log: `workstream/decisions-repo-knowledge-views.md`
- Integration branch (adapted): `claude/happy-mccarthy-xqdrco` in each repository — the only branch this session may push. Story branches are local (`story/S-NNN-<slug>`) and merge with `git merge --no-ff`; no story PRs (user-approved, 2026-12-02).
- Repositories: `llipe/dev-tasks` (Wave A, base `b6e875d`), `llipe/dev-tasks-agent-fleet` (Wave B, base `539690b`)
- Environment: Node 24 via `export PATH=/opt/node24/bin:$PATH`; no AWS/Fly access.
- Baseline: panel `validate` green. dev-tasks `validate` has 3 pre-existing failures (2 root-permission tests, 1 date-dependent fixture) and a pre-existing critical `pnpm audit` advisory (GHSA-ghv9-86vm-4v8m, `execa>cross-spawn`, present on `b6e875d`), all treated as baseline.
- memo: `skipped(memo-unavailable)` — `memo.config.json` present, binary not installed.
- Started: 2026-12-02
- Last updated: 2026-12-02

## Story Status

| Sequence | Story ID | Repo · Issue | Status | Merge commit | Branch |
| --- | --- | --- | --- | --- | --- |
| 1 | S-216 | dev-tasks #364 | ✅ Merged (fidelity High / Minor; coverage PASS) | `c0920a1` | story/S-216-repo-knowledge-skill |
| 2 | S-217 | dev-tasks #365 | ✅ Merged (fidelity High / Minor after rework; coverage PASS) | `6391fa9` | story/S-217-graph-workflow-template |
| 3 | S-218 | dev-tasks #366 | ✅ Merged (fidelity High / Minor; coverage SKIPPED(docs-only, structural mapping)) | `4457aa8` | story/S-218-technical-writer-ownership |
| 4 | S-220 | fleet #514 | ✅ Merged (fidelity High / Minor; coverage PASS measured) | `293b73b` | story/S-220-token-minting |
| 5 | S-221 | fleet #515 | ✅ Merged (fidelity High / Minor; coverage PASS measured) | `7ae8557` | story/S-221-artifact-reader |
| 6 | S-222 | fleet #516 | ✅ Merged (fidelity High / Minor; coverage PASS measured) | `c54625d` | story/S-222-api-gate |
| 7 | S-223 | fleet #517 | ⏸ Paused — D-33 resolved by D-38 (capability URL); resumes at task 5.0b after S-224/S-225 | — | story/S-223-field-guide-route (local, 49826c8) |
| 8 | S-224 | fleet #518 | ✅ Merged (fidelity High / Minor; coverage PASS measured) | `35c9799` | story/S-224-graph-route |
| 9 | S-225 | fleet #519 | ✅ Merged (fidelity High / Minor; coverage PASS L1–2; E2E + TC-225-09 not run) | `934cd00` | story/S-225-repository-page |
| — | S-219 | fleet #513 | ⛔ Excluded (needs AWS; user runs `/infra-engineer` elsewhere) | — | — |

## Current Position

- Next story: S-223 resumes at task 5.0b (D-38 capability URL)
- Last merge: S-218 → `4457aa8` (dev-tasks) — Wave A complete on the session branch
- dev-tasks session branch HEAD: 4457aa8
- fleet session branch HEAD: 293b73b (after S-220 merge; planner commits follow)

## Decisions Log

- 2026-12-02: Sequence 1–9 approved by Llipe, with the environment adaptations above.
- S-223 stops after its frame-asset spike if the spike fails (D-33 pending).
- 2026-12-02 S-216: `audit` FAIL accepted as baseline (advisory verified on `b6e875d`). `docs_drift_status: drift-pending` accepted: the missing README/AGENTS/CLAUDE registry rows are S-218's scope.
- S-216 open items: DR-02 (Minor, Undetermined — §6.1.1 length caps not stated in the contract) and DR-04 (Minor, Unintended — static scan misses root-absolute paths in unquoted attributes, `srcset`, `poster`, `@import`) route to drift reconciliation at the Wave A rollup. DR-03 (riel differences) and TC-216-18 go into the consolidated PR body. QA gaps: TC-216-14 asserts template presence in the package, not the consumer result; TC-216-11 push-pattern scan is narrow.
- 2026-12-02 S-217: developer closeout b5f6802; QA coverage PASS (structural; 25 automated cases green incl. real graphify). Verifier audit Medium / Major: D-2 graphify exit code lost under GitHub's default shell (no pipefail). Not merged: Unintended drift on an open story routed to task-list expansion 2.24–2.27 (D-2, D-6, D-7, D-9) and sent back to the developer. D-36 records the `built_at_commit` correction to D-31. Spec §9 write-back pending (D-1 `built_at_commit`, D-8 RF-08 default-branch-only and stale-PR close).
- 2026-12-02 S-217: rework 8781267, 57d8648, 1cc89c7 resolved D-2, D-6, D-7, D-9; delta re-audit High / Minor; merged `6391fa9`; validate shows only the 3 baseline failures (3,552 passed).
- S-217 open items for the Wave A rollup: N-1 (jq failure inside `cmp <(…)` compares equal), N-2 (reused branch already in the default branch makes `gh pr create` fail), N-3 (mask the base64 token with `::add-mask::`), N-4 (auth header hard-coded to github.com; use `GITHUB_SERVER_URL`) — all Minor. Spec §9 write-back for D-1/D-36 (`built_at_commit`), the no-op push skip, and RF-08 (D-8). RF-08 choice and manual check 2.18 go into the consolidated PR body; 2.18 is the user's.
- 2026-12-02 S-218: interrupted by a container restart; resumed from the uncommitted working tree; merged `4457aa8`. Wave A complete on `claude/happy-mccarthy-xqdrco` (dev-tasks); no PR to `main` yet (user's call).
- Wave A open items for reconciliation (all Minor): S-218 D-1/D-2 (CHANGELOG under-describes the S-217 rework, graph-template CI and the Kiro fix), D-3/R-3 (agent text says every change passes the field-guide pre-PR verification), R-1 (skill's 'parallel workers' only possible from the main-thread command); S-217 N-1–N-4; S-216 DR-02, DR-04; spec §9 write-back (D-1/D-36, D-8, no-op push skip). Manual check 2.18 is the user's.
- 2026-12-02 S-220: first closeout used a hand-written SigV4 signer because the planner's handoff forbade new runtime dependencies; planner withdrew that and the rework (2af5e3b) uses `@aws-sdk/client-secrets-manager@3.1126.0` and fixes docs/tech.md. QA PASS (95.9/100/95.7% statements), audit High / Minor; merged `293b73b`; panel validate green (2,218 tests). RF-07 settled: 429 and rate-limit 403 → `TOKEN_MINT_RATE_LIMITED`, network → `TOKEN_MINT_NETWORK`.
- S-220 open items: spec §16 (new SDK dependency) and §8.1/§9 (RF-07 codes) write-back (DR-01, DR-02); DR-03 ARN-shaped error-name hardening; DR-04 deprecated `@smithy/core` (follow-up task queued for the user, plus a 'no SDK logger' guard test); DR-05/QA defect: bundle-secret test `RUN_BUNDLE_SECRET_TEST` is never set in CI — wire it in (natural home: S-222's release-gate work or a follow-up); DR-06 tech.md §5/§16 wording; QA gap: 2xx non-JSON body → `TOKEN_MINT_MALFORMED` untested.
- 2026-12-02 S-221: QA PASS (client 100%, reader 89.7%, lru/staleness/caps 100%); audit High / Minor (10 Minor: 9 Intended, 1 process — test-first not visible in history, code+tests in one commit); merged `7ae8557`; panel validate green (2,328 tests). RF-12 settled: LRU 64 MiB (67,108,864 B), ageDays clamped ≥ 0.
- S-221 open items: spec write-back for DR-01 (`Accept: application/vnd.github.sha`), DR-02 (branch per-segment encoding), DR-03 (404/422 on commits?path/compare → UPSTREAM_STATUS), DR-04 (`invalidate(repoId)` on read 401), DR-07 (one log line per reader call), DR-08 (staleness cache 1,024 FIFO), DR-09 (64 MiB); DR-06 decision: cache 'guide not present' to meet spec §11's ~1 call/repo/min; DR-05 carried to S-223/S-224 handoffs (never mutate reader bytes); docs/tech.md has no reader paragraph (drift-pending → Wave B docs pass). QA gaps: reader outcome for credential/scope errors, readJson malformed/over-cap, staleness eviction, capBytes RangeError, exported wrappers untested.
- 2026-12-02 S-222: test-first visible in history; dry run against `next start` showed 401 on both probe paths; planner activated check 7 now (D-37, refines D-30) instead of leaving it pending; QA PASS (panel-auth-check.mjs 93.7%), audit High / Minor with live bypass probes (none found); merged; panel validate green.
- S-222 open items: AC3/TC-222-08 write-back to 'active' (D-37); parser comments say 'checks 7–8'; matcher helper doesn't model server path normalisation — add live E2E-B rows (`//api/…`, `/foo/../api/…`, `/%61pi/…`, `/API/…`) in S-223; docs/tech.md §6 lists gate checks 1–4 only (stale before this story); TC-222-09 wrapper exercised only manually; `next build` repeatedly prints a 'next upgrade --agent=security' prompt (not acted on; covered by the queued dependency task).
- 2026-12-02 S-223: spike TC-223-29 FAILED in Chromium (Chrome 158; WebKit download blocked by egress proxy). From the opaque-origin sandboxed frame: stylesheet and image requests carry no session cookie (SameSite=Lax) → proxy 401 → ERR_BLOCKED_BY_ORB; a relative link inside the frame → 401; separately, with no auth involved, CORP same-origin blocks stylesheet and image (ERR_BLOCKED_BY_RESPONSE.NotSameOrigin). Developer stopped as instructed; spike committed locally (634be3c, 1ea9bd4, 49826c8), spike spec gated by FIELD_GUIDE_SPIKE=1, stub route returns 404 unless that is set. Run blocked pending D-33.
- 2026-12-02: Llipe chose the capability URL for D-33 and to continue with S-224/S-225. Recorded D-38; spec v1.4 §12.1, stories v1.5, task 5.0b (commit c2ebe59).
- 2026-12-02 S-224: test-first visible (441ef1c before c876a5c); QA PASS (graph.ts/route-guards.ts 100% statements; +23 security-negative tests 0449369); audit High / Minor (ec49294, workstream/fidelity-report-S-224.md); merged `35c9799`; panel validate green (2,577 tests). getClaims helper moved to lib/auth/claims-check.ts (spec §7; gate tests unchanged). RF-03–RF-06 settled in the task list.
- S-224 open items: spec write-back F-02 (§8.2 commitDate, COMMIT_UNRESOLVED), F-03 (§5.1 source_location nullable), F-05 (§6/§6.2/§8.4 GRAPH_UNAUTHORIZED, GRAPH_NOT_FOUND, reportOmitted, RF-04 rows; S-224 AC4 text) — before S-227/S-228; F-04 (external nodes have source_file "" → S-228 link rule); F-06 (report upstream failure fails whole request — clarify); F-08 commit a route.ts wiring test (fold into S-229 E2E: anon 401 / signed-in served); F-09 TC-224-19 live gzip in S-229 or rollup; F-10 optional issue: `{}` claims treated as signed in on proxy and route. Roadmap Wave B row still 'Not started' → update at rollup. Issue #518 audit comment not posted: permission denied to the verifier; text at scratchpad/comment.md, awaiting Llipe.
- 2026-12-02 S-225: test-first visible; manual check 7.9 on next build + scratch Supabase stub found and fixed two run-table layout defects (32abbfd); QA PASS L1–2 (+security-negative b7ce4a8); audit High / Minor (441a17d); merged `934cd00`; panel validate green (2,720 tests). Cross-repo filter verified by reading only (`.eq("repository_id")`, pre-existing from S-143).
- S-225 open items: DR-01 spec §11/TC-225-18 (staleness after HEAD); DR-02 remove `pending` ArtifactState variant in S-226/S-227; DR-03 CadencePicker not on Tabs (confirm or refactor issue); DR-04 25-run cap → spec §10; DR-05 hidden panels do every read — revisit in S-226/S-227; DR-07 TC-225-21 390 px → 1,024 px; skill link `rel` add noopener; RunHistoryRow long branch overflow; TESTING.md E2E row says next dev; not-present skill link 404s until dev-tasks Wave A reaches main.
- **CI gap (DR-08):** ci.yml runs only on push/PR to `main` or `integration/**`. Nothing on `claude/happy-mccarthy-xqdrco` has run Layer 2.5 or E2E (S-224 F-08, S-225 E2E-B, TC-225-09). First real run = the consolidated PR to `main` (Llipe's call). Must be green before that PR is marked ready.
