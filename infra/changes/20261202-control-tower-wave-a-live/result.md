# Result — 20261202-control-tower-wave-a-live

| Step | Status | Backup id | Restore command | Verified at | Evidence |
| ---- | ------ | --------- | --------------- | ----------- | -------- |
| 1 — discover | blocked | | | | No computer folder is shared with this session; `supabase` and `flyctl` are missing here; the proxy refuses `dt-agent-fleet-panel.fly.dev`. Remediation: run this step from a session on the owner's machine. |
| 1 — discover (attempt 2, owner's machine, 2026-12-04) | blocked | | | | Tools `ok`: supabase 2.122.0, flyctl v0.5.25, gh 2.103.2, yq 4.54.1. Identity `wrong-identity`: `flyctl auth whoami` is an account whose `personal` org has no `dt-agent-fleet-panel` (`Could not find App`); `supabase projects list` lists only `riel-*` projects, not `hegxeycmbmjfgzqpdiik`; this worktree is not linked. `gh` is `llipe` (ok). Remediation: owner logs `flyctl` and `supabase` in to the accounts that own the panel app and the project, then `supabase link --project-ref hegxeycmbmjfgzqpdiik`. |
| 1 — discover (attempt 3, owner's machine, 2026-12-04) | verified | n/a (read) | n/a | 2026-12-04 | Identity ok after re-login: `flyctl` sees `dt-agent-fleet-panel`; `supabase` lists `hegxeycmbmjfgzqpdiik` linked; `gh` `llipe`. Postgres 17.6, `pg_cron` 1, `supabase_realtime` 1, tower relations/functions/schema 0, remote head `20261103120000` (`backup/discover.before.json`). Pending remotely: `20261125120000` (#482) and the seven Wave A files. Live Fly release v20 (2026-10-20, manual deploy, digest `sha256:9b546431…`) (`backup/fly-releases.before.txt`). Plan amended to v1.1 (approval pending). |

status: in progress (plan v1.1 approved 2026-12-04; step 2 waits for #482 step 14 — remote head is still `20261103120000`)
