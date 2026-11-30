# Drift Reconciliation Summary — Repository Knowledge Views, Waves A–B (Design Mode)

Source report: `workstream/test-plan-prd-repo-knowledge-views-waves-a-b.md` (Findings DF-01–DF-24), Design Mode, 2026-11-29.
Confirmation: Llipe, 2026-11-30 ("proceed with the reconciliation"), recorded as D-32. Undetermined findings were resolved with the recommendations proposed before that confirmation.

Documents changed:
- `docs/requirements/prd-repo-knowledge-views.md` v1.3
- `workstream/specification-prd-repo-knowledge-views.md` v1.1
- `workstream/user-stories-prd-repo-knowledge-views.md` v1.2
- `workstream/tasks-prd-repo-knowledge-views-wave-a-plan.md`
- `workstream/tasks-prd-repo-knowledge-views-wave-b-plan.md`
- `workstream/decisions-repo-knowledge-views.md` (D-31–D-34)

## Routed Items

| Drift ID | Impact | Intent (resolved) | Route | Destination |
| --- | --- | --- | --- | --- |
| DF-01 | Major | Unintended | Spec update + active task list | Spec §9 runbook name `runbook-refresh-dependency-graph.md`; S-217 AC; Wave A 2.7, 2.22; llipe/dev-tasks#365 checklist |
| DF-02 | Major | Unintended | Spec update + active task list | Spec §9 step 7 (`graph.json`-only check, `--intent-to-add`); S-217 AC; Wave A 2.3, 2.23; llipe/dev-tasks#365 |
| DF-03 | Major | Resolved by evidence | Decision | D-31: two clean runs byte-identical (same pin and input); spec §9 "Determinism" |
| DF-04 | Minor | Unintended | Spec update + active task list | Spec §9 steps 8–9, concurrency, prerequisite; S-217 AC; Wave A 2.4, 2.7, 2.21 |
| DF-05 | Minor | Intended (clarified) | Spec update | Spec §9 step 7: `.graphifyignore` travels in the graph commit; S-217 AC |
| DF-06 | Major | Unintended | Spec update + active task list | Spec §14 test placement; stories Legend; Wave B Relevant Files, 2.5a; issues #514–#519 |
| DF-07 | Major | Undetermined → spike | Active task list + pending decision | Spec §12.1; S-223 first AC; Wave B 5.0a; **D-33 pending Llipe's confirmation if the spike fails** |
| DF-08 | Minor | Unintended | Decision + spec + task | D-34 `font-src 'self'`; spec §12.1; S-223 AC; Wave B 5.3 |
| DF-09 | Major | Intended (clarified) | Spec update + task | Spec §6.1: errors `no-store`; proxy 401 and Next 405 exempt; S-223 AC; Wave B 5.5 |
| DF-10 | Major | Unintended (security) | Spec update + task | Spec §6.1.1 normalisation algorithm; S-223 AC; Wave B 5.3 |
| DF-11 | Minor | Unintended | Spec update + task | Spec §8.2: 422 → `NotPresent`; HEAD 404/422 → `Upstream`; S-221 AC; Wave B 3.5 |
| DF-12 | Major | Unintended | Spec update + task | Spec §8.2: age computed per request; S-221 AC; Wave B 3.6 |
| DF-13 | Minor | Intended (clarified) | Spec update | MiB units, inclusive caps, ≥ 60 s expiry, refresh at `expires_at − 300 s`; spec §6.1, §6.2, §8.1, §8.2 |
| DF-14 | Minor | Intended (clarified) | Spec update + task | Spec §6.2 status table; S-224 AC; Wave B 6.4a |
| DF-15 | Minor | Unintended | Spec update + task | Spec §8.1 step 5 comparison and mint-failure classes; S-220 AC; Wave B 2.5, 2.5a |
| DF-16 | Minor | Undetermined → task | Active task list | S-219 AC; Wave B 1.7a (KMS check, full ARN) |
| DF-17 | Minor | Intended (PRD wording) | PRD + spec update | PRD v1.3 FR-4, FR-10; spec §10; S-225 AC; Wave B 7.6, 7.6a |
| DF-18 | Minor | Intended | PRD update | PRD v1.3 FR-11 (`[sha]`), AC-4 raw paths; spec §6.1.1 |
| DF-19 | Minor | Intended (clarified) | Spec update + task | Spec §7 (matcher lowercase-only, `/api/**` always gated), §6.1 (route case-insensitive); S-222/S-223 AC; Wave B 4.2, 5.3 |
| DF-20 | Minor | Unintended | Spec update + task | Spec §6.1 `FG_INTERNAL` 500; S-223 AC; Wave B 5.5 |
| DF-21 | Minor | Process note | None | Wave A audit must read the merged dev-tasks branch, not `main` |
| DF-22 | Minor | Intended | None | AC-9 "cannot write" stays Partial in Wave B; live check in S-232 |
| DF-23 | Minor | Intended (scope move) | Spec + active task list | Spec §14; S-223/S-225 AC; Wave B 5.5a, 7.8a |
| DF-24 | Minor | Intended (clarified) | Spec + task | Spec §10: disabled, non-archived repository renders normally; S-225 AC; Wave B 7.6a |

## Escalations

- **D-33 (DF-07) is the only open item.** It is resolved by the S-223 spike. If the spike fails, the contingency (spec §12.1) changes D-22 and D-23. Implementation of S-223 then stops until Llipe confirms it.
- No other Undetermined items remain.

## Expected test-plan updates

The test cases pinned to findings that the plan marked expected-to-fail against spec v1.0 now pass against v1.1: TC-217-05, -12, -13 (DF-02) and TC-221-24 (DF-12). A `verifier` Design Mode refresh should:
- update those expected results;
- add the §6.1.1 rows (`%`, `?`, `#`, length caps) and the §6.2 status rows;
- add the KMS simulation row (DF-16).

## Non-Blocking Confirmation

This reconciliation ran before implementation, against active task lists. No completion gate existed yet, so none was blocked or reopened.
