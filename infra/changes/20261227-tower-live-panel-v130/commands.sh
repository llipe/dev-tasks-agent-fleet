#!/usr/bin/env bash
# Append-only command log for 20261227-tower-live-panel-v130 (#496, #502, #581).
# Secrets are referenced by name only; no value is ever written here.
set -euo pipefail
PROJECT_REF=hegxeycmbmjfgzqpdiik
CHANGE=infra/changes/20261227-tower-live-panel-v130

# --- Discovery (read-only, 2026-12-26) ---
# flyctl auth whoami; flyctl orgs list; flyctl status -a dt-agent-fleet-panel     -> wrong-identity
# aws sts get-caller-identity                                                      -> expired (ok on 2026-12-27, root)
# supabase projects list                                                           -> lists $PROJECT_REF
# supabase link --project-ref $PROJECT_REF                                         (local file supabase/.temp/project-ref only)
# gh secret list --env production                                                  (names only)
# supabase db push --dry-run --linked                                              -> upToDate: true, migrations: []
# supabase db query --linked --read-only "<select>"   for: server_version, pg_extension, schema_migrations,
#   cron.job, cron.job_run_details, pg_publication_tables, tower_* row counts, has_function_privilege,
#   webhook_endpoints (id, name, is_enabled)

# --- Step 1: retroactive record, verification re-run (read-only, 2026-12-27T20:27Z) ---
# cat supabase/.temp/project-ref                                                   -> $PROJECT_REF
# supabase db query --linked --read-only "select current_setting('server_version') …"
# supabase db query --linked --read-only "select string_agg(version, …) from supabase_migrations.schema_migrations where version >= '20261125120000'"
# supabase db query --linked --read-only "select jobname, schedule, active, runs, not_ok, first, last from cron.job … where jobname = 'tower-prune'"
# supabase db query --linked --read-only "select … from pg_publication_tables where pubname = 'supabase_realtime'"
# supabase db query --linked --read-only "select count(*) … from public.tower_* , tower.config"
# supabase db query --linked --read-only "select …, has_function_privilege('service_role' | 'anon' | 'authenticated', p.oid, 'execute') from pg_proc …"
# supabase db push --dry-run --linked                                              -> upToDate: true, migrations: []
# No forward command: `supabase db push` was NOT run by this change.

# --- Step 2: pending approval. Will run: bash $CHANGE/step-2-probe-endpoint.sh ---

# --- Step 2: approved by Llipe 2026-12-27 ("approve step 2"), includes the one --yes hosted change ---
bash $CHANGE/step-2-probe-endpoint.sh
# Result 2026-12-28T00:13:12Z: the insert ran (endpoint 491a7fca-0021-4637-979e-cf7ca95cfcac), then the script
# stopped at its status query: the read-only role may not execute webhook.read_endpoint_secret (42501).
# The GitHub secret had NOT been set at that point. Script fixed (that call removed; jq -e so an empty
# result can never be piped into the secret). The remaining parts were then run by hand, same commands:
# supabase db query --remote --read-only "select url_token from webhook_endpoints where name = '<probe name>'" | jq -ej '.rows[0].url_token // empty' | gh secret set WEBHOOK_PROBE_TOKEN --env production
# gh secret list --env production                                   -> WEBHOOK_PROBE_TOKEN 2026-12-28T00:13:41Z
# … | jq -r '"url = …/api/webhooks/<token>"' | curl -s -o /dev/null -w '%{http_code}' -X POST -d '{}' -K -   -> 401

# --- Step 3 pre-read (read-only, 2026-12-29T19:10Z) ---
# flyctl status -a dt-agent-fleet-panel
# flyctl releases -a dt-agent-fleet-panel --image          -> v20, deployment-01M5DMC5H4Y8V9MXCP1YESTV6Y
# flyctl image show -a dt-agent-fleet-panel
# flyctl ips list -a dt-agent-fleet-panel
# flyctl secrets list -a dt-agent-fleet-panel               (names only)

# --- Step 3 pre-check (read-only, 2026-12-29T20:57Z), after PR #591 merged (main 4358aff) ---
# gh run view 52610453915                                   -> CI on 4358aff: success, 9/9 jobs
# SonarCloud quality gate, branch main, revision 4358aff    -> OK (new_security_rating 1); 0 commands.sh files indexed
# flyctl releases -a dt-agent-fleet-panel                   -> still v20, deployment-01M5DMC5H4Y8V9MXCP1YESTV6Y (both Machines)
# supabase db query --remote --read-only "select id, is_enabled, length(url_token) from webhook_endpoints where id = '491a7fca-…'"
#                                                           -> is_enabled true, 43 chars
# gh secret list --env production                           -> WEBHOOK_PROBE_TOKEN 2026-12-28T00:13:41Z (unchanged)
# Next (operator, not this agent): scripts/release-panel.sh --dry-run ; scripts/release-panel.sh ; approve `production`

# --- Step 3: release cut and approved by Llipe (operator), not by this agent ---
# scripts/release-panel.sh                                  -> suggested panel-v1.3.0 (minor); tag + GitHub Release
#                                                              published 2026-12-29T21:13:00Z on main 4358aff
# `production` environment approved by Llipe 2026-12-30     -> run 52614978404, deploy-panel.yml
# Watched (read-only):
# gh run watch 52614978404 --exit-status                    -> success 2026-12-30T13:22:20Z
# gh run view 52614978404 --log                             -> 9/9 [panel-auth] checks, "RELEASE ALLOWED";
#                                                              OIDC probe on 845de5f2e502e8: status=200 token=present
# flyctl releases -a dt-agent-fleet-panel                   -> v21 complete, deployment-01MB3HQBMSQ2BXPCJF4CSXR77J
# flyctl machines list -a dt-agent-fleet-panel              -> both Machines on v21 (845de5f2e502e8 started, 827515b7920938 stopped)
# curl -s -o /dev/null -w '%{http_code}' https://dt-agent-fleet-panel.fly.dev/                  -> 302 to /login
# curl -s -o /dev/null -w '%{http_code}' https://dt-agent-fleet-panel.fly.dev/api/tower/stream  -> 401 (no session)

# --- Step 4a: done by Llipe in the panel UI (2026-12-30T13:49Z); read back, read-only ---
# supabase db query --remote --read-only "select id, full_name, created_at, <active tokens>, <pushes> from tower_repositories"
#                                                           -> llipe/riel, 659fb63a-…, 1 active token, 0 pushes
# Operator ran `dev-tasks tower sync` (CLI 0.19.0)          -> "Unknown command: tower" (sender side not shipped; see result.md)

# --- Step 4b: approved by Llipe 2026-12-30 ("4b ok, test") ---
bash $CHANGE/step-4b-hand-push.sh --unauthorized-only
# 2026-12-30T13:58:55Z -> HTTP 401 {"status":"unauthorized"}; tower_pushes, tower_prds, tower_issues still 0 rows
# The three pushes with the real token wait for the operator, who holds the show-once token:
# bash $CHANGE/step-4b-hand-push.sh        (asks for the token without echo)

# --- Step 4b, remaining pushes: run by Llipe in their own terminal (token typed at the no-echo prompt) ---
bash $CHANGE/step-4b-hand-push.sh
# started 2026-12-30T17:36:39Z -> 202 placed 0 / 202 placed 1 / 200 duplicate / 401 unauthorized
# Read back, read-only:
# supabase db query --remote --read-only "select kind, outcome, received_at from tower_pushes order by received_at"   -> 3 rows
# supabase db query --remote --read-only "select count(*) … from tower_prds / tower_waves / tower_issues / tower_events / tower_observations"  -> 1 / 2 / 2 / 1 / 9
# supabase db query --remote --read-only "select id, full_name, created_at from tower_repositories"  -> d7cd8fd0-… (re-registered 13:56:36Z)

# --- Step 4c: run by Llipe in their own terminal while watching /tower ---
bash $CHANGE/step-4c-live-event.sh
# sent 2026-12-30T18:02:58Z -> HTTP 202 {"status":"accepted","placed_events":1,"ignored_events":0}
# Read back, read-only: newest tower_pushes row = event/accepted; coverage_gate observation = passed; change marker seq 3

# --- Step 4e: approved by Llipe 2026-12-30 ("approve 4e and 4f"); includes the --yes hosted consent ---
# supabase db query --remote --read-only "<row counts, control-tower.md section 6 step 1>"   -> pushes 4, events 2, observations 10, final issues 0
supabase db query --remote --yes "do \$\$ declare r text; begin r := tower.prune()::text; raise exception 'PRUNE_DRY_RUN_ROLLED_BACK %', r; end \$\$;"
# 2026-12-30T18:05Z -> all six counts 0; the raise aborts the transaction. Run twice. Row counts after: unchanged.

# --- Step 4f: approved by Llipe 2026-12-30; BLOCKED at identity ---
# aws sts get-caller-identity                               -> "Your session has expired. Please reauthenticate using 'aws login'."
# No check ran. (A diff printed in the session was against an empty left side and is not evidence.)

# --- Step 4f, second attempt: Llipe ran `aws login`; identity ok (account 755641879575) ---
# 2026-12-30T20:03:32Z check 1 -> no difference (live policy has 2 statements)
diff <(aws iam get-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime --query PolicyDocument --output json | jq -S .) <(git show origin/main:infra/agentcore-invoke-policy.json | jq -S .)
# check 2 -> allowed only for GetSecretValue on GITHUB_APP_PRIVATE_KEY-t4sXT2; implicitDeny for the other eight pairs
# aws iam simulate-principal-policy ... (docs/runbooks/panel-github-read.md, Verification 2, unchanged)
# 2026-12-30T20:03:43Z check 3 -> 1675 (docs/runbooks/panel-github-read.md, Verification 3, unchanged; prints only the length)
