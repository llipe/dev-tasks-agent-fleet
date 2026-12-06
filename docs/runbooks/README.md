# Runbooks

Operational procedures for this repository. One file per procedure, each
carrying preconditions, steps, verification, rollback, and escalation.

A runbook describes a procedure that is current. When the script or workflow
it documents is retired, the runbook is retired with it rather than kept as
history.

Copy `runbook-template.md` to start a new one, and add a row here.

| Runbook | Trigger | Owner | Last verified |
| ------- | ------- | ----- | ------------- |
| [bug-fix-agent](bug-fix-agent.md) | Deploying or redeploying the bug-fix runtime, running its sandbox probe, applying or rolling back its `agents` seed row, rotating its Anthropic key or Projects token, checking its permissions, or verifying a Wave A run | operator | 2026-10-30 (S-181 deploy, S-182 probe, S-184 seed row, Wave A verified live on runtime v7) |
| [webhook-deployment](webhook-deployment.md) | Enabling webhook triggers live, adding a GitHub endpoint, or rotating its secret | operator (repository owner) | 2026-10-20 (first live rollout) |
| [webhook-rules](webhook-rules.md) | Writing or debugging a webhook rule in `/webhooks` (events, conditions, repository source, payload parameters) | operator (repository owner) | 2026-10-21 (behaviour checked against the code on `main`, not an end-to-end run) |
| [runbook-triage-ci-quality-gates](runbook-triage-ci-quality-gates.md) | CI red, or CI missing, on a PR or push to `main` or `integration/**`, including the panel job's bundle scans (S-229) and E2E against the GitHub stub | operator | never (trigger change, first run on its own PR) |
| [code-review-deployment](code-review-deployment.md) | Deploying the code-review agent, moving it to Claude Sonnet 5.5 (v1.8), changing its model, creating or rotating its Anthropic API key, setting up the `/review` PR-comment trigger, rotating its secrets, or a code-review run that fails or does nothing | operator (repository owner) | 2026-11-04 (redeploy to runtime version 5; first live deploy 2026-10-24) |
| [control-tower](control-tower.md) | Registering a repository with the Control Tower, rotating or revoking its token, a hand-made `curl` push, reading the push counters, a repository shown as stale, release-gate check 7 or 8 failing, or the first live run of the `tower-prune` job | operator (repository owner) | never (written with S-227; first live run in S-228) |
| [panel-deployment](panel-deployment.md) | Deploying or redeploying the panel to Fly.io, running the auth release gate against a deployed panel, changing the panel's AWS OIDC role, or running the OIDC socket probe | operator (repository owner) | 2026-09-11 (public-host auth gate run, exit 0) |
| [panel-github-read](panel-github-read.md) | The panel's repository views fail with `INSTALLATION_KEY_UNAVAILABLE`, `INSTALLATION_KEY_MISSING` or `TOKEN_MINT_DENIED`, rotating the fleet GitHub App key, or changing or rolling back the panel role's App-key read grant | operator (repository owner) | 2026-12-04 (#513: grant applied, simulation and live read as the panel role, 1675 chars) |
| [scheduler-deployment](scheduler-deployment.md) | Enabling the Agent Scheduler on the live Supabase project and Fly panel. Partial: steps 1 to 3 only, as of S-151 | operator | never (no end-to-end run recorded; no frontmatter yet) |
| [issue-77-deployment-e2e](issue-77-deployment-e2e.md) | Historical record of the issue #77 deployment, IAM, seed and E2E validation. Its seed workflow is superseded | — | record only (no frontmatter) |
| [issue-89-live-verification](issue-89-live-verification.md) | Historical record of the issue #89 live panel-to-agent invocation check | — | record only (no frontmatter) |
| [issue-94-reaper-verification](issue-94-reaper-verification.md) | Historical record of the issue #94 pg_cron reaper scheduling and stale-run verification | — | record only (no frontmatter) |
| [issue-115-baseline-adoption](issue-115-baseline-adoption.md) | Historical record of the issue #115 Supabase CLI baseline adoption | — | record only (no frontmatter) |
| [issue-116-english-sql-surface](issue-116-english-sql-surface.md) | Historical record of the issue #116 English-only SQL surface migrations | — | record only (no frontmatter) |
| [issue-121-ac10-reaper-paused](issue-121-ac10-reaper-paused.md) | Historical record of the issue #121 check that run history shows `timed_out` while the reaper is paused | — | record only (no frontmatter) |
