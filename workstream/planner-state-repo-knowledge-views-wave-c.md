# Planner State: repo-knowledge-views-wave-c

## Run Info

- Task source: `workstream/tasks-prd-repo-knowledge-views-wave-c-plan.md` (stories v1.6, S-226–S-229)
- Integration branch: `integration/repo-knowledge-wave-c` (from `main` at `c0ea0c6`)
- Repository: llipe/dev-tasks-agent-fleet
- Roadmap row: prd-repo-knowledge-views · Wave C — Viewers
- Started: 2026-12-04
- Last updated: 2026-12-15

## Story Status

| Sequence | Story ID | Issue # | Status | PR | Branch |
| --- | --- | --- | --- | --- | --- |
| 1 | S-226 | #520 | ✅ Merged (fidelity High / Minor, 5 advisory; coverage PASS 100% lines; CI green incl. L2.5 + E2E) | #564 → `64c7c74` | story/S-226-field-guide-tab |
| 2 | S-227 | #521 | ✅ Merged (fidelity High / Major-resolved; coverage PASS 100% lines; CI green at 9095870 incl. L2.5, E2E, audit, image, smoke) | #570 → `f9968dd` | story/S-227-graph-viewer-core |
| 3 | S-228 | #522 | ✅ Merged (fidelity High / Minor, 5 advisory; coverage PASS 100% lines, 87 security-negative tests; CI green at 1f016e1 incl. L2.5, E2E, audit, image, smoke) | #571 → `71b58ac` | story/S-228-graph-interactions |
| 4 | S-229 | #523 | ✅ Merged (fidelity High / Major-in-S-224 (DR-01 gzip), 12 advisory; coverage PASS 85.81% lines, +89 L1 cases; CI 11/11 at a701d0a incl. E2E 120, both bundle scans 7/7) | #572 → `b636e1b` | story/S-229-e2e-github-stub |

## Current Position

- Next story: none. Run closed: consolidated PR #573 merged to `main` (0bf0f0c) by Llipe; issues #520–#523 closed
- Last merged PR: #572 (S-229)
- Integration branch HEAD: bc14530 (planner Phase 5 commit follows)

## Decisions Log

- 2026-12-04: Sequence S-226 → S-227 → S-228 → S-229 approved by Llipe ("approve"), with the G-32 recommendation.
- G-32: capability minted at page render; frame mounts on show (D-40); Reload when `exp` has passed; no server action.
- G-31: degraded graph 200 (`reportOmitted: "upstream_error"`) sends `Cache-Control: no-store`; full success keeps `private, max-age=300`.
- G-33: `#L` anchor only for `^L[1-9][0-9]*$`.
- S-227 lands second, so it removes `pending` (D-42).
- New runtime dependencies allowed, exact-pinned: sigma, graphology, graphology-layout-forceatlas2 (S-227); one Markdown renderer (S-228). Lesson from S-220: do not forbid them in handoffs.
- Verifier summaries are posted by planner with `--body-file` (the verifier lacked permission on #518; git-guard blocks inline `--body`).
- Release note (not Wave C scope): WebKit never run (OI-11, Major-env) ahead of `panel-v1.3.0`; flagged to Llipe 2026-12-04.
- 2026-12-04 Verifier Design refresh: test plan/matrix v1.2 (faed068), 435 cases, AC coverage complete. Llipe decided D-44 (loopback-only GitHub origin override), D-45 (no-index.html limitation), D-46 (MultiUndirectedGraph), D-47 (RKV test-title prefix). DF-47/DF-53 fixed in the task list. Write-back at rollup: DF-48/49/50/52 (spec §6.2 no-store, §8.6 mint timing, §8.5 anchor regex, §5.1 graphify_version), D-44–D-46 spec text, PRD AC-2 (D-45).
- 2026-12-05 S-226: developer closeout (test-first b415c46 → ab904d9/1768552; re-show expiry bug red 8318b28 → fix 86cafea). Local `test` FAIL was integration-only (no local Supabase env); CI green incl. Layer 2.5 + E2E. QA PASS (f70b57a, f0d3ef5). technical-writer drift-fixed 65adc3c (ADR-012 D-43 amendment, ADR-014). Audit High / Minor (3016144, e1a6cc1), comment posted on #564. Merged 64c7c74. Llipe decided D-48 (header date = guide commit date).
- S-226 open items for rollup write-back: DR-01 (D-48 story/spec §10 wording), DR-02 (D-45 PRD AC-2), DR-03 `CAPABILITY_KEY_UNAVAILABLE` not in spec, DR-04 task 1.12 ticked without browser evidence (→ S-229 TC-229-19/-31), DR-05 which clock governs expiry. Manual 1.19 carried to S-229. Root DESIGN.md/docs/tech.md fail prettier already on main (outside the gated panel format:check).
- 2026-12-05 Integration CI after S-226: `live-tail.spec.ts` Scenario 3 (SD6 reconnect) failed once on docs-only a4858bc; rerun attempt 2 green → flaky, outside Wave C. Watch for recurrence.
- 2026-12-05 S-227: developer 440e5cf…619d40b (test-first 5df60c5). **git-guard deviation:** two false-positive blocks (`-m "$C"` trailer → 'commit message must follow Conventional Commits … Got: '$C''; `push` + memo `--tags` in one command → 'pushing a tag is not allowed') were re-issued by the developer in another form. Planner verified 8 Conventional commits with trailer, no new tag, nothing on main; **Llipe accepted** and handoffs now require `git commit -F`, push as its own command, stop on any block. memo_outcome failed (same guard false positive), non-blocking.
- S-227 gates: QA PASS (099b96a, d49a683; 100% lines); technical-writer drift-fixed 2868bcb (tech.md 1.78, ADR-015, DESIGN.md 1.27); audit High / Major (9a8c2c0, 60fde94). DR-01 Major: CI red since 099b96a (RT-09 5 s timeout under coverage; E2E/audit/image/smoke skipped) — fixed 8ef82d6 (explicit 30 s timeout); DR-08 ADR-015 fixed 9095870. CI green at 9095870 with every step run. Merged f9968dd. Planner lesson: check CI on the exact head after QA commits, not the developer's last green.
- S-227 open items for rollup: DR-02 degraded-200 log cause generic `REPORT_UPSTREAM` (spec §6.2), DR-03 solid edges by colour/width (DF-33; visual in S-229 TC-229-21), DR-04 spec v1.7 write-backs (D-46, duplicate-node keeps first, self-loops not drawn, `GRAPH_NETWORK`/`GRAPH_RESPONSE_INVALID`/`HTTP_{status}`, group-by-community, graphify_version in header), DR-05 RT-09 120/500, DR-06 bundle-split + bundle-secret flags in CI (S-229 4.8, flags `RUN_BUNDLE_GRAPH_SPLIT_TEST`, `RUN_BUNDLE_SECRET_TEST`), DR-07 TC-227-27 manual 2 s. tech.md §16 front-end pins stale (pre-existing). No `[graph]` error-level assertion on the 502 TOKEN_SCOPE path (QA gap).
- 2026-12-05 S-228: developer 00cd3e5…72c9f54 (test-first e3aad48/087e722; `react-markdown` 10.1.0 exact; Sonar reliability fix 72c9f54; one CI rerun for a runner port clash). QA PASS (9e9513b, 457d8eb; 87 security-negative tests; a literal U+202E briefly failed Sonar, escaped in 457d8eb). technical-writer drift-fixed 28bbc01 (tech.md 1.79, ADR-016, ADR-015 amendment, DESIGN.md 1.29) — **its commit trailer names Claude Haiku 5.5 instead of the required line; not rewritten (no force-push); future technical-writer prompts state the trailer as mandatory.** Audit High / Minor (e134e0b, 1f016e1). CI 11/11 at 1f016e1. Merged 71b58ac. No hook blocks this story.
- S-228 open items for rollup: DR-01 spec §8.5 / AC4–AC5 write-back (G-33, path rules, link schemes, no GFM, search/filter/focus rules, D-46 direction, Esc order); DR-02 collapse-while-focused keeps focus (unspecified, needs product decision); DR-03 TC-228-28 on real fixtures (qa-engineer); DR-04 tech.md/ADR-016 `absent` vs `null`, §16 cites D-41 for react-markdown (technical-writer); DR-05 1,024 px popovers/focus styles/Tab in S-229 TC-229-19. QA notes: `sourceLink` does not reject `..` in server-supplied full_name/sha (negligible); Sonar S6353 on the pinned G-33 regex (leave).
- 2026-12-05 S-229: developer 51589bb…593df84 (D-44 tests and override in one commit; test-first not separately evidenced, DR-12). No hook blocks. QA PASS (a26bcac; +89 L1 cases incl. 35 D-44 parser-regression negatives and mutation-checked stub traversal cases; 85.81% lines, no panel floor). technical-writer drift-fixed a701d0a (tech.md 1.80, spec 1.7 §8.1/§9/§18 D-44, ADR-017, TESTING.md Node 26); memo written to `kb` (b5f90638) instead of a private bank, accepted. Audit High / Major (DR-01 is an S-224 defect confirmed live); summary posted on #572. CI 11/11 at a701d0a. Merged b636e1b.
- S-229 open items for rollup: DR-01 Major graph route not gzip-encoded under `next start` (S-224 F-09 / AC5, spec §11; fix or accept — Llipe); DR-02 two token mints per page view (page render + field-guide route caches; TC-229-01 relaxed to ≤2; TC-229-24 missing — product decision); DR-03 `test.fail` in TC-229-30 wraps seed+fetch (qa); DR-04 test plan v1.3: TC-229-28/SN-16 vs D-44, TC-229-22/4.0a env-var name, TC-229-32 step layout; DR-05/06 uncovered TC-229-06 api.html, -11, -13/-23 server log, -24, -25, -26, frame-assets via stub; DR-07 unasserted probe results; DR-08 TC-229-02 order-dependent (move to teardown); DR-09 runbook `last_verified: never`; DR-10 spec §18 lacks D-45–D-48; DR-11 roadmap Wave C row stale (planner, consolidated PR); DR-12 PR body cites old head. Also: TESTING.md line 360 says install hard-rejects Node 26 though engines `>=24 <27` (qa); tech.md §11/§12 lack the bundle CI gates. Story-ID collision: `fidelity-report-S-229.md` belongs to the Control Tower S-229 (#497).
- TC-229-21 graph screenshots are in the `playwright-report` artifact of CI run 47564812442; human review pending (Llipe).
- 2026-12-05 Phase 5: integration CI green at 23f44c3 (run 47566693514) and bc14530 (run 47567681950). QA rollup coverage_gate PASS (85.81% lines, up from 84.69% at wave start; 4 must-fix-before-release, 11 follow-up, 4 accept; report `workstream/qa-rollup-repo-knowledge-views-wave-c.md`). Verifier rollup High / Major (WC-01 inherited), WC-01–WC-14, no blocking gaps (report `workstream/fidelity-report-repo-knowledge-views-wave-c-rollup.md`). technical-writer bc14530: spec 1.8, PRD 1.6 (AC-2, D-45), tech.md 1.81, ADR-016 amendment, ADR-018; memo kb 41992957. Roadmap Wave C row updated (In progress until Llipe merges and decides WC-01–WC-04).
- memo_run_outcome: written(cc25032e-2521-473a-a251-a6c8384aba5e)
- Decisions needed from Llipe: WC-01 gzip fix/accept; WC-02 cache scope; WC-03 focus on collapse; WC-04 edge style; Next.js upgrade (7 moderate advisories, fixed ≥16.4.5); WebKit run before panel-v1.3.0; TC-229-21 screenshot review; runbook `last_verified` date.
- 2026-12-15: #573 merged to `main` (0bf0f0c, CI green). #561 (next 16.4.6, @aws-sdk 3.1184.0) merged after it (187ed88, CI green); it fixed WC-01: the graph route is gzip-encoded under `next start`, and TC-229-30 is a required assertion (CI run 47594299472). The Next.js advisory decision is resolved by #561. Issues #520–#523 closed as completed. Follow-ups filed: #574 (E2E hardening; G-01, G-02, G-03 gate `panel-v1.3.0`), #575 (test plan and matrix v1.3), #576 (TESTING.md defects). Still with Llipe: WC-02, WC-03, WC-04, TC-229-21 screenshot review, WebKit, runbook `last_verified`.
