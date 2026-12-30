# ADR-019: Panel panel-v1.3.0 live state and the production webhook-probe secret requirement (tech.md 1.82)

## Status

Accepted. Records the `docs/tech.md` 1.82 change, a current-state sync after the `panel-v1.3.0` release and deploy. It makes no new technical decision: the `WEBHOOK_PROBE_TOKEN` requirement is already enforced by `.github/workflows/deploy-panel.yml` and `scripts/deploy-panel.sh` (PR #585).

## Context

The owner tagged and released `panel-v1.3.0` on 2026-12-29 (21:13Z) from `main` commit `4358aff`. `.github/workflows/deploy-panel.yml` deployed it on 2026-12-30 (13:22Z) as Fly release v21 of `dt-agent-fleet-panel`. The previous live build was Fly v20 (2026-10-20), and the previous release was `panel-v1.2.0` (2026-10-15).

Until this release, `docs/tech.md` described the Control Tower Waves A and B and the repo-knowledge Waves B and C as merged or built but not deployed. The release is the first recorded deploy of those waves and of the webhook system as part of a tagged panel release. The deploy workflow now requires the `production` environment secret `WEBHOOK_PROBE_TOKEN` (PR #585). The release gate passed 9 of 9 checks and the OIDC probe passed.

`docs/tech.md` §6 and §13 are the enforceable release contract, so the deployment state and the secret requirement have to be stated there. The repository rule requires an ADR for every `docs/tech.md` change.

## Decision

1. `docs/tech.md` §13 records the `panel-v1.3.0` release: the tag and its source commit, the deploy date and Fly release v21, the previous live build and release, the release gate result (9 of 9), and the OIDC probe result.
2. `docs/tech.md` §13 states that the deploy workflow requires the `production` environment secret `WEBHOOK_PROBE_TOKEN`, and that `scripts/deploy-panel.sh` exits 2 before deploying when it is missing. The secret's value is not recorded in any document.
3. `docs/tech.md` §6 records that the auth release gate was run at the `panel-v1.3.0` deploy and passed 9 of 9 checks.
4. `docs/tech.md` §3 records the `tower-prune` cron job as active (verified 2026-12-30). `docs/tech.md` §7 records that the nine tower migrations were found already applied on the live Supabase project on 2026-12-27, with the applying party and date not recorded.
5. `docs/roadmap.md` records the repo-knowledge IAM checks in `docs/runbooks/panel-github-read.md` as run and passed on 2026-12-30 (checks 1 to 3).

## Alternatives Considered

- **Record the release only in `docs/roadmap.md` and `docs/product.md`.** Rejected: `docs/tech.md` §6 and §13 are the deploy and release contract. A reader following the release procedure would not learn that `WEBHOOK_PROBE_TOKEN` is required.
- **Record the secret requirement only in the deploy runbook.** Rejected for the same reason: the requirement is a release-gate rule, and `docs/tech.md` is the canonical place for enforceable rules.
- **Skip the ADR because the change is status only.** Rejected: the repository rule requires an ADR for every `docs/tech.md` change, with no exception for status-only edits.

## Consequences

- Positive: `docs/tech.md` matches the live panel and the current deploy gate. Future release work starts from a recorded baseline (`panel-v1.3.0`, Fly v21).
- Negative: none at runtime. This is documentation only.
- Follow-up (not in this change):
  - The sending side of the Control Tower (`dev-tasks tower login/sync/emit`) is not built. Real data arrives only by hand-made pushes (`docs/runbooks/control-tower.md` §3).
  - The owner's manual checks for Control Tower Wave B (tasks 1.13, 2.19, 3.13, 4.18, 5.13) have no record, so the roadmap keeps Wave B `In progress`.
  - Issues #574 to #576 are still open. The #574 work (WebKit run OI-11, expiry and Reload tests, frame probe) merged in #586 before the release.

## Related

- Requirements: [`docs/requirements/prd-control-tower.md`](../requirements/prd-control-tower.md), [`docs/requirements/prd-repo-knowledge-views.md`](../requirements/prd-repo-knowledge-views.md), [`docs/requirements/prd-webhook-triggers.md`](../requirements/prd-webhook-triggers.md)
- Workstream: [`workstream/fidelity-report-control-tower-wave-a.md`](../../workstream/fidelity-report-control-tower-wave-a.md)
- Change record: `infra/changes/20261227-tower-live-panel-v130/` (PR #588, status `verified`)
- Docs updated: [`docs/tech.md`](../tech.md) (1.82), [`docs/product.md`](../product.md) (1.13), [`docs/roadmap.md`](../roadmap.md)
- Code and workflows: `.github/workflows/deploy-panel.yml`, `scripts/deploy-panel.sh`, `scripts/verify-panel-auth.sh`
