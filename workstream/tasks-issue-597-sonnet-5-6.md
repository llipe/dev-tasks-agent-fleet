# Implementation Plan - Issue #597: Move code-review and bug-fix agents to claude-sonnet-5-6

## Relevant Files

- `agents/code-review/agentcore/agentcore.json` - Runtime env `MODEL_ID`
- `agents/code-review/agentcore/cdk/test/code-review-runtime.test.ts` - CDK test pinning `MODEL_ID`
- `agents/code-review/app/codeReview/config.py` - `MODEL_PRICES` key (price unchanged `(2.0, 10.0)`)
- `agents/code-review/app/codeReview/tests/**` - Model-id fixtures and assertions (`anthropic_fake.py`, `pipeline_run.py`, `test_pipeline_e2e.py`, `test_anthropic_fake_contract.py`, `test_config.py`, `test_model_adapter.py`, `test_model_adapter_sdk.py`, `test_properties_model.py`, `test_render.py`, `test_selection.py`, `test_selection_hostile.py`)
- `agents/bug-fix/agentcore/agentcore.json` - Runtime env `MODEL_ID`
- `agents/bug-fix/README.md` - `MODEL_ID` default
- `agents/bug-fix/app/bugFix/tests/**` - Model-id fixtures (`test_claim_gaps.py`, `test_main.py`, `test_config.py`, `test_probe.py`, `test_run_link.py`)
- `infra/environments.yaml` - code-review `model_id`
- `docs/runbooks/code-review-deployment.md` - Live model, ITPM check, smoke curl (verification-log rows unchanged)
- `docs/tech.md` - §9 code-review row: default model, deployment status; changelog
- `README.md`, `docs/roadmap.md`, `docs/product.md` - Model and deployment status
- `agents/code-review/app/codeReview/model_adapter.py` - Docstring model name

## Tasks

- [x] 1.0 Implement Issue #597 - https://github.com/llipe/dev-tasks-agent-fleet/issues/597: Move code-review and bug-fix agents to claude-sonnet-5-6
  - [x] 1.1 [code-review] Test first: change every `claude-sonnet-5-5` in code-review tests and the CDK test to `claude-sonnet-5-6` (dated variants to `claude-sonnet-5-6-<date>`); run pytest and `npm test`, record the failures (price table, CDK `MODEL_ID`)
  - [x] 1.2 [code-review] Set `MODEL_ID` in `agentcore.json` and the `MODEL_PRICES` key in `config.py` to `claude-sonnet-5-6`, price `(2.0, 10.0)`; tests pass (D-70, D-87)
  - [x] 1.3 [bug-fix] Test first: change `claude-sonnet-5-5` in bug-fix tests to `claude-sonnet-5-6`; run pytest
  - [x] 1.4 [bug-fix] Set `MODEL_ID` in `agentcore.json` and the README default to `claude-sonnet-5-6`; tests pass (bug-fix-agent#D-43)
  - [x] 1.5 [repo root] Docs: `infra/environments.yaml`, the runbook's live sections, `docs/tech.md` §9 code-review row. Recorded history (`infra/changes/**`, verification-log rows, changelogs, decision logs, PRD/spec/ADR) keeps `claude-sonnet-5-5`
  - [x] 1.6 Verify Acceptance Criterion: no live config, default, or price table on the branch names `claude-sonnet-5-5` (`git grep` over `agents/`, `infra/environments.yaml`, runbook live sections)
  - [x] 1.7 Verify Acceptance Criterion: cost for a `claude-sonnet-5-6` response is computed at `(2.0, 10.0)` (`test_config.py`, `test_model_adapter.py` price tests)
  - [x] 1.8 Verify Acceptance Criterion: per-model tests and CDK tests pass for both agents
  - [x] 1.9 Run Tests: quality gates for code-review and bug-fix (`test`, `lint`, `format:check`, `typecheck`, `audit`) and code-review CDK `npm test`
  - [x] 1.10 Completion gate: technical-writer drift check, qa-engineer `coverage_gate`, verifier audit, memo outcome

> Note: the runtime redeploys are platform writes and route to `/infra-engineer` after merge.

## Decisions Consumed

| ID | Decision (short form) |
| -- | --------------------- |
| D-70 | code-review reviewer is Claude Sonnet 5.5 on the Anthropic API (model version superseded by the operator, 2026-12-30: Sonnet 5.6) |
| D-71 | Selection call uses the same model (`SELECTION_MODEL_ID` unset) |
| D-87 | `cost_usd` from a price table in code at $2 / $10 per MTok |
| bug-fix-agent#D-43 | bug-fix `MODEL_ID` default `claude-sonnet-5-5` (superseded by the operator, 2026-12-30: `claude-sonnet-5-6`) |

> D-70, D-71, D-87 and bug-fix-agent#D-43 name Sonnet 5.5. The decision-log write-back is product-engineer's (drift reconciliation), not this task list's.
