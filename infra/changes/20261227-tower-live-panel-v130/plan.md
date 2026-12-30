# Change plan — 20261227-tower-live-panel-v130

- **ChangeId:** `infra/changes/20261227-tower-live-panel-v130/`
- **Issues:** #496 (S-228, Control Tower Wave A live), #502 (S-234, Wave B live), #581 (release-gate probe token), #574 (before `panel-v1.3.0`)
- **Environment:** `prod` (`production: true`)
- **Resolved identity (2026-12-27):**
  - Supabase: project `hegxeycmbmjfgzqpdiik` ("dev-tasks-agent-fleet"), CLI linked (`supabase/.temp/project-ref`). Re-checked before every command.
  - GitHub: `llipe`.
  - AWS: account `755641879575`. The caller is the account **root** user; see "Identity note".
  - Fly: `ok` since 2026-12-29 (the account that owns `dt-agent-fleet-panel`; org shown as `personal`). It was `wrong-identity` on 2026-12-26 to 2026-12-28 (another account of the operator, which cannot see the app).
- **Cost:** no new recurring cost. The nine migrations add tables and one daily `pg_cron` job inside the existing Supabase project; the probe endpoint is one row; the release redeploys the existing Fly app (same Machines, same size). Below `cost_approval_threshold_usd` only because the delta is USD 0.
- **Approval status:** plan **APPROVED** by Llipe, 2026-12-26. Each live step still needs its own approval. Recording Step 1 retroactively instead of pushing: approved by Llipe, 2026-12-27.
- **Tool versions:** Supabase CLI 3.6.0, flyctl 0.5.35, aws-cli 2.44.1, gh 2.107.0, yq 4.55.1.

## Discovery (read-only, 2026-12-26 and re-run 2026-12-27T20:27Z)

| Fact | Value | Source |
| --- | --- | --- |
| PostgreSQL | 17.6 (15 or later required) | `select current_setting('server_version')` |
| Extensions | `pg_cron 1.6.4`, `pg_net 0.20.4` | `pg_extension` |
| Realtime | publication `supabase_realtime` exists | `pg_publication_tables` |
| Migration head | `20261203130000` | `supabase_migrations.schema_migrations` |
| Tower migrations | **all nine already applied**: `20261201120000`, `20261201121000`, `20261201121500`, `20261201122000`, `20261201123000`, `20261201124000`, `20261201125000`, `20261203120000`, `20261203130000` | same |
| `supabase db push --dry-run --linked` | `"upToDate": true, "migrations": []` | CLI, 2026-12-27 |
| `tower-prune` | active, `37 3 * * *`; 22 runs, first 2026-12-06T03:37Z, last 2026-12-27T03:37Z, 0 not succeeded | `cron.job`, `cron.job_run_details` |
| Publication tables | `public.runs`, `public.run_events`, `public.tower_change_markers` | `pg_publication_tables` |
| Tower data | 0 rows in all nine `tower_*` tables; `tower.config` has its 5 seed rows | `count(*)` |
| `webhook_endpoints` | two rows, both real and enabled; **no** release-gate probe endpoint | `select id, name, is_enabled` |
| `production` environment secrets | `FLY_API_TOKEN`, `PANEL_SUPABASE_PUBLISHABLE_KEY`, `PANEL_SUPABASE_SERVICE_ROLE_KEY`, `PANEL_SUPABASE_URL`; `WEBHOOK_PROBE_TOKEN` **not set** | `gh secret list --env production` (names only) |
| Last panel release | `panel-v1.2.0`, 2026-10-15; later hand deploy Fly v20, 2026-10-20 | tags, request context |
| Live Fly release and image | v20, `registry.fly.io/dt-agent-fleet-panel:deployment-01M5DMC5H4Y8V9MXCP1YESTV6Y`. This is the rollback target for Step 3 | `flyctl releases --image`, `flyctl image show`, 2026-12-29 |

### What the dry run means

The request expected the dry run to list exactly the nine tower migrations and said to stop if the list differed. It listed none, because someone had already pushed them. From the evidence, the push happened between 2026-12-04T19:44Z (the last recorded change before it) and 2026-12-06T03:37Z (the first `tower-prune` run). There is no change record and no pre-push backup. Who ran it is not known.

Step 1 therefore records the state as found. It does not claim that this change applied the migrations, and it does not invent a backup id.

### Identity note

The AWS caller is **root**, as in `20261204-panel-github-contents-read`. No step in this plan writes to AWS. The recommendation from that record stands: use an admin role or an IAM Identity Center session for routine work.

## Steps

### Step 1 — Record the already-applied tower migrations (#496, #502)

- **Kind:** database migration (retroactive record; no forward command is run)
- **Tool:** supabase
- **Touches state:** no (read-only verification only)
- **Backup:** none exists. The push predates this record. Stated plainly in `result.md`.
- **Forward:** none. `supabase db push` is **not** run.
- **Verify:** `service_role` can execute the six `public.tower_*` functions and `tower.prune()`; `anon` and `authenticated` cannot; `tower-prune` is in `cron.job`; of the tower tables only `public.tower_change_markers` is in `supabase_realtime` (`docs/runbooks/control-tower.md`, section 8).
- **Revert:** `rollback.sh --from 1` runs `rollback-step-1.sql` (unschedule `tower-prune`, remove the publication entry, drop the six public functions, the nine tables and the `tower` schema), then marks the nine versions `reverted`. **Lossless only while the tower tables are empty.** Once Step 4 registers a repository, export the tables first.

### Step 2 — Create the release-gate probe endpoint and set `WEBHOOK_PROBE_TOKEN` (#581)

- **Kind:** set secret (Supabase row and GitHub Actions environment secret)
- **Tool:** supabase, gh
- **Touches state:** yes
- **Backup:** pre-state is absence: `webhook_endpoints` has two rows, neither named `release-gate probe (no rules)`; the `production` environment has no `WEBHOOK_PROBE_TOKEN`. Recorded in `result.md` before apply.
- **Forward:** `step-2-probe-endpoint.sh`. The database generates the token; the script pipes it from a read-only query straight into `gh secret set`, so the value never reaches the terminal, this record or a command line. The insert needs the Supabase CLI's hosted-change consent (`--yes`); approving this step approves that flag for this one command.
- **Expected result:** one new enabled endpoint with no rules and a throwaway signing secret; one new environment secret.
- **Verify:** `gh secret list --env production` lists the name; an unsigned POST to `/api/webhooks/<token>` returns `401` (status code printed, nothing else). If the build now live predates the webhook route it answers `404`; the release gate's check 6 then decides at Step 3.
- **Revert:** `delete from webhook_endpoints where id = '<probe endpoint id>'` and `gh secret delete WEBHOOK_PROBE_TOKEN --env production` (`rollback.sh --from 2`).
- **Depends on:** PR #585 merged before Step 3, not before this step.

### Step 3 — Release `panel-v1.3.0` (operator cuts the tag; this change watches)

- **Kind:** deploy app
- **Tool:** deploy script through `.github/workflows/deploy-panel.yml`
- **Touches state:** yes (Fly release)
- **Backup:** the Fly release number and image reference live before the deploy. Recorded in `result.md` on 2026-12-29: v20 and its image reference.
- **Forward (operator only):** on `main`, `scripts/release-panel.sh --dry-run` (must suggest `1.3.0`), then `scripts/release-panel.sh`, then approve the `production` environment. No agent creates the tag or the release.
- **Preconditions:** PR #585 and PR #586 merged by Llipe; CI and SonarCloud green on that `main` commit; Step 2 verified; the WK-01 acceptance recorded.
- **Verify:** all 9 checks of `scripts/verify-panel-auth.sh` pass and the OIDC probe passes on every started Machine.
- **Revert:** `fly deploy -a dt-agent-fleet-panel --image <prior image ref>`; containment while deciding: `fly ips release <address> -a dt-agent-fleet-panel` (`docs/runbooks/panel-deployment.md`, "Rollback"). If the gate fails, this change shows both commands and stops.

### Step 4 — Live proof (#496, #502, #558)

One approval per sub-step.

| Sub-step | Touches state | Forward | Verify | Revert |
| --- | --- | --- | --- | --- |
| 4a Register one repository in `/tower` | yes | panel UI, by the operator | repository row and one active token | delete the repository in the panel, or `delete from tower_repositories where id = …` |
| 4b Hand-made snapshot, then event | yes | `POST /api/tower/ingest` with the 4a token | each returns `202`; a repeat returns `200`; a wrong token returns `401` | rows go with the 4a revert |
| 4c `/tower` hierarchy and live update | no | open `/tower`, send one more event | hierarchy shown; it updates without a reload | n/a |
| 4d Stream without a session (#558) | no | `curl` to `/api/tower/stream` with no cookie | `401` | n/a |
| 4e Prune dry run | no (rolled back) | `begin; select tower.prune(); rollback;` (`control-tower.md`, section 6) | counts returned, nothing deleted | n/a. Note: the scheduled job has already run 22 times on empty tables, so this is no longer the first run |
| 4f Repo knowledge | no | checks in `docs/runbooks/panel-github-read.md` | each check passes | n/a |

## Out of scope

Code-review v1.8 (#482) continues in its own record, `infra/changes/20261125-code-review-anthropic-v18/`, on branch `infra/482-code-review-v18`. Also out: #578, the merge-gate fleet PRD, bug-fix agent wave B.
