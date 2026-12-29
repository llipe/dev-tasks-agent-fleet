# Result — 20261227-tower-live-panel-v130

| Step | Status | Backup id | Restore command | Verified at | Evidence |
| --- | --- | --- | --- | --- | --- |
| 1 | verified (found already applied; **not applied by this change**) | **none**: the push predates this record and no pre-push backup exists | `bash infra/changes/20261227-tower-live-panel-v130/rollback.sh --from 1` (lossless only while the tower tables are empty) | 2026-12-27T20:27:01Z | See "Step 1 evidence" |
| 2 | verified | pre-state is absence: 2 rows in `webhook_endpoints`, none named `release-gate probe (no rules)`; no `WEBHOOK_PROBE_TOKEN` in `production` (recorded 2026-12-27, before apply) | `bash infra/changes/20261227-tower-live-panel-v130/rollback.sh --from 2` (deletes endpoint `491a7fca-0021-4637-979e-cf7ca95cfcac`; `gh secret delete WEBHOOK_PROBE_TOKEN --env production`) | 2026-12-28T00:13:45Z | Approved by Llipe ("approve step 2"). Endpoint `491a7fca-0021-4637-979e-cf7ca95cfcac` created 2026-12-28T00:13:12Z: enabled, 0 rules, 43-character token generated in the database, throwaway signing secret set in the same transaction. `WEBHOOK_PROBE_TOKEN` listed in `production` (updated 2026-12-28T00:13:41Z). Unsigned POST to `/api/webhooks/<token>` on the live panel: **401**. The script stopped once between the insert and the secret (a read-only status query lacked a permission); nothing was set wrongly, the script is fixed, and the rest ran by hand (see `commands.sh`). No value was printed or written. Not checked directly: that the signing secret is readable (the read-only role cannot call `webhook.read_endpoint_secret`) |
| 3 | pending (operator cuts the tag; rollback target recorded; `main` green) | Fly release **v20** (2026-10-20), image `registry.fly.io/dt-agent-fleet-panel:deployment-01M5DMC5H4Y8V9MXCP1YESTV6Y`, digest `sha256:9b5464314ae1f71dd63f20cb8f26989224807137306bbfd83396ee8f64d9c2f7` (read 2026-12-29T19:10Z) | `fly deploy -a dt-agent-fleet-panel --image registry.fly.io/dt-agent-fleet-panel:deployment-01M5DMC5H4Y8V9MXCP1YESTV6Y`; containment: `fly ips release 137.66.51.207 -a dt-agent-fleet-panel` | — | Pre-release read: both Machines on v20 (`845de5f2e502e8` started, `827515b7920938` stopped); one dedicated IPv4. Secret names on the app include `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, so gate check 1 is satisfied. The only environment name `panel/` reads on `main` and not at `panel-v1.2.0` is `AWS_REGION`, set in `panel/fly.toml`. PRs #585 and #586 merged by Llipe (`main` at `1fd5a18`, CI success). PR #591 merged by Llipe; `main` at `4358aff`: CI success (9/9 jobs) and SonarCloud quality gate OK, re-read 2026-12-29T20:57Z with v20 still live on both Machines |
| 4a–4f | pending (after Step 3) | — | see `plan.md`, Step 4 | — | — |

## Step 1 evidence

Read-only, project `hegxeycmbmjfgzqpdiik`, CLI link confirmed before each command.

- **Dry run:** `supabase db push --dry-run --linked` returns `"upToDate": true, "migrations": []`. The expected list of nine did not appear, so no push was run.
- **Versions applied:** `20261201120000`, `20261201121000`, `20261201121500`, `20261201122000`, `20261201123000`, `20261201124000`, `20261201125000`, `20261203120000`, `20261203130000` are all in `supabase_migrations.schema_migrations`. Head is `20261203130000`.
- **When:** between 2026-12-04T19:44Z and 2026-12-06T03:37Z (inferred: after the last recorded change, before the first `tower-prune` run). **Who:** not known.
- **Pre-checks:** PostgreSQL 17.6; `pg_cron 1.6.4`; `pg_net 0.20.4`; publication `supabase_realtime` present.
- **Function grants:** `service_role` can execute `public.tower_apply_push`, `tower_ingest_context`, `tower_read_context`, `tower_record_rejection`, `tower_rotate_token`, `tower_set_hidden`, and `tower.prune`, `tower.cells_valid`, `tower.config_int`. `anon` and `authenticated` can execute none of them. The nine internal `tower.apply_*` helpers are not executable by `service_role`; the migration revokes that on purpose, and they are reached only through the definer entry points.
- **Cron:** `tower-prune` active, `37 3 * * *`; 22 runs from 2026-12-06T03:37Z to 2026-12-27T03:37Z, none failed.
- **Realtime (`control-tower.md`, section 8):** the publication holds `public.runs`, `public.run_events` and `public.tower_change_markers`. No other tower table is published.
- **Data:** all nine `tower_*` tables have 0 rows; `tower.config` has 5 rows.

Not verified: the migrations' content against what is live, object by object. The checks above cover the objects the runbook names; a full `supabase db diff` was not run.

status: in progress
