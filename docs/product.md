# Product Context — Agent Fleet Control Plane

## Changelog

| Version | Date       | Summary                                                                 | Author           |
| ------- | ---------- | ----------------------------------------------------------------------- | ---------------- |
| 1.0     | 2026-08-26 | Initial version. Reformatted from consolidated PRD (tmp) into foundation doc format. No scope or decision changes. | product-engineer |
| 1.1     | 2026-08-26 | Translated to English. Introduced two-phase delivery model (Phase 1: backend + agent; Phase 2: panel UI). | product-engineer |
| 1.2     | 2026-09-11 | §9 Key Constraints — corrected the stale "No authentication in v1 … implies not exposing the panel publicly" constraint (issue #162 / S-123). The panel now requires a Supabase password login (D16 reversed) and is deployed **public** over HTTPS with login as the security boundary, mechanically asserted by the auth release gate. Current-state correction only; the D16/R1 decision-record cleanup in the spec/PRD is tracked in the separate drift-reconciliation pass. | developer |
| 1.3     | 2026-09-17 | Full current-state sweep after the Phase 2 "UI Depth" wave (S-142–S-148, issue-241/PR-243 audit-report viewer) and the Phase 3 `security-analyst` agent's completion (S-125–S-141, verified live). §5 Current State rewritten: Phase 1 and Phase 2 are done and deployed (not pending); the medium-term "multiple agents" roadmap item is now demonstrated in production, not just schema-supported. §6 Vision & Roadmap: Phase 1/Phase 2 statuses flipped from "current"/build framing to done; added **Phase 3 — Security Analyst Agent (done)** describing the five-tool scan/fix/re-scan agent; the "multiple agents" medium-term bullet marked delivered. §12 Open Questions: removed the R1 "minimal mitigation … before or after first Fly deployment" question — resolved by the Supabase-password-login release gate (S-116–S-123), superseding it rather than answering it as originally posed. No product-strategy decision changed; this is a status-accuracy pass only. | technical-writer |
| 1.4     | 2026-10-23 | Recorded the **code-review agent Wave A** delivery (S-204–S-213, issues #406–#415; [`prd-code-review-agent.md`](requirements/prd-code-review-agent.md) v1.2). §5 Current State and §6 Vision & Roadmap gain the status line: the agent's code is in the repository, but it is **not deployed** and reviews no PR until Wave B (S-214 deploy and enable, S-215 live verification, issues #416–#417) is done. Current-state status only: no scope or decision change. | technical-writer |
| 1.5     | 2026-10-23 | **Documented Phase 5 — Bug Fix Agent scaffold** (story S-180, issue #362, PR #433). Added §6 Phase 5 description recording the scaffold status, image toolchain (Python 3.13, Node 26, Claude Code CLI), managed policy, and refusal-to-implement placeholder behavior. The full pipeline (refusal checks, claim, fix orchestration, validation, Draft PR) is deferred to Wave A–C (S-181–S-200). No product-strategy or scope change; this is a status-accuracy pass only. | technical-writer |
| 1.6     | 2026-10-24 | Merged `main` into `integration/bug-fix-agent-wave-a`: kept both the code-review (1.4) and bug-fix (1.5, renumbered from a colliding 1.4) entries. §6 Phase 5 status corrected from "scaffold, not deployed" to the current state: the `bug-fix` runtime is deployed on AgentCore (S-181), the sandbox spike passed on it (S-182), and its `agents` seed row is live (S-184), while the entrypoint is still a stub. Current-state status only: no scope or decision change. | developer |
| 1.7     | 2026-10-27 | **Bug-fix agent Wave A delivered and verified live.** §6 Phase 5 status updated from "Wave A in progress" to **delivered**: Wave A (S-180–S-190) orchestrates the full pipeline (`preflight` → `refuse` → `checkout` → `claim` → `disposition`), secures the runtime with setpriv/sandbox/no-credentials baseline, and gates the fix loop (Wave B) with `FIX_LOOP_ENABLED=0`. Verified live on runtime v7 against the fixture repository `llipe/bug-fix-smoke` issue #1 (run `a76a6c8c`). Waves B–C (S-191–S-200) ship the fix loop, validation, and Draft PR. Spec v2.1 verified against PRD v2.1. No scope or decision change; status accuracy only. | technical-writer |
| 1.8     | 2026-11-25 | **Code-review model changed to Claude Sonnet 5.5 on the Anthropic API (PRD v1.7, D-70–D-79; S-216 / issue #480).** §5 code-review status line: the one review call is made to Claude Sonnet 5.5 through the Anthropic API instead of a non-Anthropic model on Bedrock; the context-selection call still runs on Bedrock until S-217 (#481). Current-state correction only: no product scope, user-facing behavior, or decision of this document changes. Sources: `docs/requirements/prd-code-review-agent.md` v1.7, `agents/code-review/app/codeReview/model_adapter.py`, [ADR-010](adr/ADR-010-code-review-agent-constraints.md) addendum 2026-11-25. | technical-writer |
| 1.9     | 2026-11-25 | **Code-review context-selection call moved to the Anthropic API (PRD v1.7, S-217 / issue #481).** §5 code-review status line: the selection call (as well as the review call) is now made through the Anthropic API, so the code-review agent makes no Bedrock model call on the branch. Corrects the 1.8 row, which said selection still ran on Bedrock. Current-state correction only: no product scope, user-facing behavior, or decision of this document changes. The deployed runtime is unchanged until S-218 (#482). Sources: `agents/code-review/app/codeReview/context/selection.py`, `agents/code-review/app/codeReview/model_adapter.py`, [ADR-011](adr/ADR-011-code-review-selection-on-anthropic-api.md). | technical-writer |
| 1.10    | 2026-11-25 | **Code-review deployment status corrected in §5 (no scope change).** The §5 code-review status line said Wave B was pending and the agent not live; runtime `codereview_code_review-g73KtjA3MT` is deployed as version 5 (Bedrock build, `deepseek.v3.2`; first live deploy 2026-10-24, redeploy 2026-11-04). The v1.7 Anthropic change is on the branch and reaches the live runtime only in S-218 (#482). Sources: `docs/runbooks/code-review-deployment.md` (frontmatter and "What is deployed"), `agents/code-review/agentcore/agentcore.json`. | technical-writer |
| 1.11    | 2026-11-29 | Renamed from `docs/product-context.md` to `docs/product.md` (dev-tasks foundation-document names, FR-45), decided in `control-tower#D-41`. References in `/docs`, `workstream/`, `README.md`, `TESTING.md`, `DESIGN.md` and the agent READMEs updated. No content change. | product-engineer |
| 1.12    | 2026-12-03 | **Control Tower recorded (Waves A and B, S-219…S-234).** §6 gains the Control Tower: a `/tower` page where the dev-tasks CLI of each registered repository reports its work, shown as repository → PRD → wave → issue with each step's result, times and counts, live updates, staleness, a Recent / Everything scope and hide / unhide. Status: Wave A is merged to `main` and waits for its deploy (S-228, #496); Wave B is built and tested on `integration/control-tower-wave-b` and goes live through the Wave B infrastructure pass after the consolidated PR merges. No scope change: see [`prd-control-tower.md`](requirements/prd-control-tower.md). | developer |
| 1.13    | 2026-12-30 | **Control Tower and repository views live (`panel-v1.3.0`).** The owner released `panel-v1.3.0` on 2026-12-29 from `main` commit `4358aff`; it was deployed on 2026-12-30 as Fly release v21 (previous live build v20, 2026-10-20). §5 and §6: the `/tower` page (Control Tower Waves A and B) is live, with the live proof recorded in the roadmap; the repository page's field-guide and dependency-graph tabs (repo-knowledge-views Waves B and C) are deployed. §6 Control Tower status corrected from "not yet live" to live; the sending side (`dev-tasks tower`) is still not built, so real data arrives only by hand-made pushes. §5 code-review corrected from "not deployed" to live (runtime v6 on Claude Sonnet 5.5 since 2026-11-27, change record `20261125-code-review-anthropic-v18`). §6 webhook triggers corrected from "still not built" to built. No scope or decision change; status accuracy only. Sources: [`roadmap.md`](roadmap.md), [`tech.md`](tech.md) 1.82 and ADR-019. | technical-writer |

## 1. Executive Summary

Agent Fleet Control Plane is a personal panel for operating autonomous agents that run on AWS Bedrock AgentCore against the repositories of a GitHub organization. It replaces the AWS console and manual CloudWatch Logs Insights queries with a structured execution registry backed by Supabase as the system of record, with manual invocation from the panel and live log tailing.

## 2. Problem Statement

There is no way to see what the agents did without entering the AWS console and crafting CloudWatch Logs Insights queries. That does not scale to multiple agents across ~20 repos, and it does not allow triggering an execution with parameters without going through the console.

The v1 of this project was built on CloudWatch as the sole data source. Reconstructing the state of an execution by parsing log lines is fragile: an execution that dies leaves no trace of its death, and there is no way to distinguish "finished without finding vulnerabilities" from "failed." The project underwent a full reset (`chore/project-reset`, see `RESET-PLAN.md`) that tore down the previous AWS infrastructure (CDK, DynamoDB, Lambda orchestrator, EventBridge) to start from a simpler design.

## 3. Target Users/Market

**Primary user:** the project author, in their role as maintainer of the GitHub organization and operator of the agents. This is a personal, single-tenant system with no external user base in v1.

**Secondary user (future):** other members of a small team who need to trigger or audit agent executions on the same repos, once authentication exists (see Backlog in the specification).

There is no external market or intent to distribute to third parties in the current horizon. This is internal productivity infrastructure, not a commercial product.

## 4. Strategic Goals

1. **Visibility without the AWS console.** See what each agent execution did (status, duration, outcome, log) without entering CloudWatch Logs Insights.
2. **Low-friction invocation.** Trigger an agent with parameters from a form, not from `aws bedrock-agentcore invoke` by hand.
3. **Reliable execution records.** An execution that dies unreported gets registered as dead, not stuck as "running" forever.
4. **Extensible foundation without over-building.** The data model supports multiple agents, multiple repos, schedules, and webhooks in the medium term, even though v1 only covers manual invocation of one agent.
5. **Minimal cost and operational surface.** No static AWS keys, no extra infrastructure (queues, Lambdas) that does not pay for its complexity at this scale.

## 5. Current State

**Reset followed by scope restart, now three phases delivered.** The project had a prior v1 on CDK/DynamoDB/Lambda/EventBridge that was torn down entirely (`RESET-PLAN.md`, phases 1-3). Since the v2 restart: the Supabase schema, seed, agent reporting contract, and AWS credential provider are all applied/implemented (Phase 1, done); the Next.js panel is built and **deployed public** at `https://dt-agent-fleet-panel.fly.dev`, gated by a Supabase password login (Phase 2, done, including the "UI Depth" wave — Run History filtering/pagination, the Run Detail steps panel, the All Runs cross-agent feed, and the Repositories reference list, S-142–S-148); and the fleet's second agent, `security-analyst` (a five-tool scanner with `audit_only`/`fix` modes), is fully implemented and verified live against real repositories (Phase 3, done, S-125–S-141). A further agent, `code-review`, is live: a `/review` PR comment starts one run that posts one review comment. Its runtime has been deployed since 2026-10-24 and has run as version 6 on Claude Sonnet 5.5 since 2026-11-27 (S-218, #482). The panel now also renders the `security-analyst` agent's `audit_report` artifact on the Run Detail screen (issue #241/PR #243). As of `panel-v1.3.0` (deployed 2026-12-30), the panel also serves the Control Tower `/tower` page (live) and the repository page's field-guide and dependency-graph tabs.

## 6. Vision & Roadmap

**Phase 1 — Backend + Agent (done):** The database schema is deployed to Supabase; the `dependency-update` agent is built and deployed, connected to GitHub via a GitHub App; a base API layer (PostgREST via Supabase) lets the agent write its lifecycle and events back to the database when manually invoked. If the API is unreachable, the run falls back to logging in CloudWatch (the SDK dumps payloads to stderr on write failure).

**Phase 2 — Panel UI (done, deployed public):** The Next.js application on Fly.io visualizes the run information stored in the database — agent list, run list with status/duration/outcome, run detail with log tail in real time via Supabase Realtime, and the manual invocation form — behind a Supabase password login (see §9). The "UI Depth" wave (S-142–S-148) added Run History filtering/search/pagination, inline branch/PR links, a Run Detail steps panel with log-level filtering, the cross-agent All Runs feed, and a manually-managed Repositories reference list.

**Phase 3 — Security Analyst Agent (done, verified live):** The fleet's second agent, `security-analyst`, runs five scanners (Semgrep, Gitleaks, Trivy, Checkov, CodeQL), classifies findings, and in `fix` mode applies a narrow set of deterministic (plus bounded-LLM-escape-hatch) fixes, re-scanning before opening a PR. Both `audit_only` and `fix` modes are wired end-to-end and have each been exercised against a real repository. See [`docs/requirements/prd-security-analyst-agent.md`](requirements/prd-security-analyst-agent.md).

**Code Review Agent — Wave A delivered, deployed as runtime version 5; v1.7 Anthropic change pending S-218:** the `code-review` agent is invoked by a `/review` comment on a pull request, through the webhook mechanism. It assembles the expanded diff, the linked issues, the spec, the verifier's drift report when one exists, and the repository conventions; validates the findings in the wrapper; and posts one PR comment with a verdict. Wave A (the base agent, S-204–S-213) is implemented in the repository. The live runtime (version 5, redeployed 2026-11-04) still runs the Bedrock build on `deepseek.v3.2`. On the branch, the review and context-selection calls are made to Claude Sonnet 5.5 on the Anthropic API (PRD v1.7; S-216, #480, and S-217, #481); that change reaches the live runtime only in the S-218 infrastructure pass (#482). See [`docs/requirements/prd-code-review-agent.md`](requirements/prd-code-review-agent.md).

**Phase 5 — Bug Fix Agent (Wave A delivered, verified live; Waves B–C pending):** The fleet's third agent, `bug-fix`, is triggered by a `/bug-fix` comment on a GitHub issue. The agent claims the issue, runs headless Claude Code in a sandbox against the target repository, validates the change with the repository's own gates, and opens a Draft PR for human review. Wave A (S-180–S-190) is complete and verified live on runtime v7 against the fixture repository `llipe/bug-fix-smoke` issue #1 (run `a76a6c8c`), delivering the full orchestration pipeline (`preflight` → `refuse` → `checkout` → `claim` → `disposition`), the sandbox security model (setpriv drop to uid `fixer`, restricted network, no-credentials baseline), and the run lifecycle (worker thread, SIGTERM backstop, run deadline). The agent gates the fix loop with `FIX_LOOP_ENABLED=0`, so a successful claim disposes "fix loop not yet enabled" (Wave B). Waves B–C (S-191–S-200) ship the fix loop, validation step, and Draft PR opening. The agent scaffold (S-180) includes configuration, Docker image with Python, Node, Claude Code CLI, and the managed Claude Code policy. The runtime is deployed on AgentCore (S-181), the sandbox spike passed (S-182), and the `agents` seed row is live (S-184). See [`docs/requirements/prd-bug-fix-agent.md`](requirements/prd-bug-fix-agent.md).

**Control Tower (Waves A and B live in `panel-v1.3.0`, deployed 2026-12-30; Wave C not started):** a `/tower` page in the panel where the dev-tasks CLI of each registered repository reports the state of its work, so the owner sees what the agents are doing across repositories without opening them one by one. See [`prd-control-tower.md`](requirements/prd-control-tower.md) and the operator runbook [`runbooks/control-tower.md`](runbooks/control-tower.md).

- **Wave A** (S-219–S-227, merged to `main`): registering a repository with a show-once write token, rotating and revoking it, the authenticated ingest endpoint the CLI pushes snapshots and events to, the read endpoints, a per-repository stale threshold, and a list of repositories with their last report and push counts. It has been live since the `panel-v1.3.0` deploy (S-228, #496).
- **Wave B** (S-229–S-234): each repository expands into its work as **repository → PRD → wave → issue**. A wave shows its eight stages (refine to ship) and an issue its eight steps (plan to shipped; seven when the issue belongs to no wave), each step with its result (passed, failed, skipped with its reason, in progress, pending) or a distinct "not reported" when the CLI sent nothing. Issues without a wave sit in a **No wave** group under their PRD, and issues without a PRD in a **No PRD** group. Rows show times and counts (elapsed, time waiting on the owner, rework, pull requests, events); durations read `< 1m`, `12m`, `3h 5m`, `2d 4h`, and a value never reported reads "not reported", never zero.
- **Live.** An accepted push changes the open page within seconds, with no reload. If the live connection drops, the page says "Live updates paused" and checks every 30 seconds; signing out stops it.
- **Stale.** A repository with open work and no accepted push for longer than its threshold (24 hours by default) is marked stale and dimmed, still readable; a repository whose work has all shipped is never stale. Rejected pushes never count as a report.
- **Recent / Everything.** By default each repository shows open work and anything shipped in the last 14 days; **Everything** shows all of it. The choice, the open rows and **Show hidden** are kept in the page address, so a reload or a shared link shows the same view. Counts never depend on the choice.
- **Hide.** The owner can hide an abandoned PRD, wave or issue; it leaves the view and the counts but is not deleted, and **Show hidden** brings it back.

Wave B has been live since the `panel-v1.3.0` deploy on 2026-12-30. Real data needs the dev-tasks sender (`dev-tasks tower login/sync/emit`), which is not built yet; until it ships, a registered repository reports only by hand-made pushes. Cost, model and token display are Wave C.

**Medium term (data model already supported this; now demonstrated in production by the second agent):**
- Multiple agents across multiple repos of the same GitHub organization — proven out by `security-analyst` alongside `dependency-update`.
- Executions triggered by webhook, not only manually — built and live (see [`prd-webhook-triggers.md`](requirements/prd-webhook-triggers.md)). Schedule triggers are recorded as done in [`roadmap.md`](roadmap.md) (see [`prd-agent-scheduler.md`](requirements/prd-agent-scheduler.md)).
- Enable/disable an agent per repository — still not built (agents are enabled/disabled fleet-wide via the `agents.is_enabled` row today, not per-repository).

**Backlog declared, not implemented** (detail in the technical specification): Supabase Auth with allowlist, `schedules` table + EventBridge, `agent_repository_settings`, repo sync from the GitHub App, `findings` with stable fingerprint, run cancellation, `run_events` retention, heartbeat as a finer health signal, agent SDK as a pip package if the fleet grows beyond ~4 agents.

## 7. Success Metrics

These metrics are binary by design — they are the v1 acceptance criteria (see PRD §Acceptance Criteria), not indirect proxies:

1. A manual trigger of `dependency-update` on a real repo finishes with `status = succeeded` and the correct `outcome`.
2. The log of an execution is visible in the panel in real time, without page reload.
3. An agent that hangs shows up as `timed_out` within 60 seconds of exceeding its threshold, with an event explaining the reason.
4. An invocation that fails to launch shows up as `failed_to_start`, not as eternal `queued`.
5. Adding a new agent requires only inserting a row in `agents` with its `params_schema` — zero front-end deploys.
6. The front-end runs on Fly.io without any AWS keys in `fly secrets`, and runs locally with an SSO profile with no code changes.

## 8. Competitive Landscape

No competition in the commercial sense: this is internal tooling. Alternatives evaluated and discarded:

- **AWS Console + CloudWatch Logs Insights directly.** This is the status quo being replaced — it does not scale beyond 1-2 agents and does not allow invocation with parameters outside the console.
- **Reconstruct state from logs (v1 approach).** Discarded: fragile when executions die without reporting (see Problem Statement).
- **Generic AgentOps/third-party observability platforms.** Out of scope: the project is personal/small-team scale and the cost of integrating an external platform does not justify itself against a Postgres table.

Differentiator: the panel explicitly models the domain (agents, repos, runs, steps, artifacts) instead of treating an execution as a black box that only produces log text.

## 9. Key Constraints

- **Personal / small-team scale.** Minimal budget and operational footprint: Supabase (free/low tier), Fly.io, AWS pay-per-use. No dedicated infrastructure team.
- **User authentication now exists (Phase 2 auth wave), and the panel is deployed public behind it.** The original v1 decision was *no* authentication (D16), which implied not exposing the panel publicly without mitigation. That decision has been **reversed**: the panel requires a Supabase email+password login (fail-closed middleware gate, `/login`, POST logout), and as of S-123 (issue #162) it is deployed **public** over HTTPS with **login as the security boundary**, mechanically asserted by the auth release gate (see the technical guidelines §5/§6/§13). Public signups are disabled (a release blocker). The historical D16/R1 decision-record cleanup in the spec/PRD is tracked separately (drift-reconciliation).
- **AgentCore controls the container lifecycle.** The panel cannot kill or pause an execution in v1; it can only detect it as stale.
- **No static AWS keys.** Explicit design constraint (D12): the front-end authenticates via Fly OIDC + `AssumeRoleWithWebIdentity`.
- **Retrofitting historical logs is not viable.** `run_steps` must be emitted from the first agent in production, even if the v1 front-end only displays raw log, because you cannot reconstruct step structure over already-written logs.

## 10. Key Stakeholders

A single decision-maker: the project author (Llipe), who is simultaneously product, engineering, and end user. There is no decision committee or external stakeholders in this phase.

## 11. Assumptions

- A single GitHub organization and a single `github_installation` are sufficient for v1 (not a multi-tenancy requirement, but a GitHub App token flow requirement).
- Execution and log event volume in v1 is low (few agents, non-continuous executions), so `run_events` growth and per-execution write volume (risks R3/R5 in the specification) are manageable without immediate mitigation.
- AgentCore, Fly.io, and the GitHub App are (or will be) configured outside the scope of this panel; the panel consumes those pieces, it does not provision them.
- The agent fleet stays small (on the order of 2-4) long enough that copying `agent_reporter.py` per repo (D13) does not cause problematic drift.

## 12. Open Questions

- At what point (number of agents, or actual drift signal) is `agent_reporter.py` packaged as a pip package instead of copied per repo (see D13 and backlog)?
- What is the retention threshold for `run_events` before table growth hurts (R3), and who reviews it?
- When does it become worthwhile to move from "a second Supabase project for development" (R7) to a more formal staging environment?
