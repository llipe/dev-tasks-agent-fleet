# Plan — 20261202-control-tower-wave-a-live

- **ChangeId:** `20261202-control-tower-wave-a-live`
- **Story:** S-228 ([#496](https://github.com/llipe/dev-tasks-agent-fleet/issues/496)); task list `workstream/tasks-control-tower-plan.md` 10.0 (10.1–10.19); test plan MV-228-01..13 and TC-227-08.
- **Environment:** `prod` (`production: true`) in `infra/environments.yaml`: Supabase project `hegxeycmbmjfgzqpdiik`, Fly app `dt-agent-fleet-panel` (org `personal`, `iad`).
- **Code:** `main` at `0f58045` (PR #538). Deploy target: the next panel release after `panel-v1.2.0`.
- **Where it runs:** the owner's machine, where `supabase` and `flyctl` are logged in. The cloud session has neither CLI, the contract allows no auto-install, and the proxy refuses `dt-agent-fleet-panel.fly.dev`.
- **Identity:**
  - `supabase projects list` shows `hegxeycmbmjfgzqpdiik` as linked.
  - `flyctl auth whoami` matches the account that owns `dt-agent-fleet-panel`.
  - `gh auth status` is `llipe`.
  - Any mismatch stops the change (`blocked`).
- **Cost:** no new recurring cost. The schema is additive on the existing Supabase plan, and the existing Fly machine size is unchanged. The `tower-prune` cron runs once a day for a few seconds.
- **Approval:** plan approved by Llipe on 2026-12-02 ("Yes approved"). Each step still needs its own approval when it runs.

## Risks the owner should see before approving

1. **The deploy ships more than the tower.** The last panel release is `panel-v1.2.0` (2026-10-15). `main` has 72 more commits under `panel/`, including the webhooks UI (S-174..S-178), code-review panel changes and Wave A. Step 1 checks which image is live; if it is not v1.2.0, the delta is smaller.
2. **More than seven pending migrations.** `supabase/migrations` has 21 files added since `panel-v1.2.0`. If the dry run in step 3 lists anything other than the seven `2026120112*` tower files, the change stops and the extra migrations get their own decision.
3. **Revert loses tower data.** Reverting step 4 drops every `tower_*` object. Before step 8 there is no data to lose. After it, only the walkthrough's test data is lost.
4. **No first-run data loss from prune.** The tables are new, so the first `tower.prune()` deletes nothing. The dry run in step 5 proves this before the 03:37 UTC job first fires. Any non-zero count is a stop.

## Steps

| Step | Kind | Tool | Touches state | Backup | Forward | Verify | Revert |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | discover (read) | supabase, flyctl, gh | no | n/a | Tool and identity checks. `select version()` (≥ 15, D-77); `pg_cron` in `pg_extension`; `supabase_realtime` publication exists (Wave B early warning); no `tower%` object exists yet; `schema_migrations` head; `flyctl releases -a dt-agent-fleet-panel` and the live image ref → `backup/*.before.*` | All checks pass (MV-228-01) | n/a |
| 2 | backup (read) | supabase | no | n/a | `supabase db dump --linked --schema public,tower -f backup/schema.before.sql`; `schema_migrations` → `backup/schema_migrations.before.json` | Files written; dump has no `tower_` objects | n/a |
| 3 | dry run (read) | supabase | no | n/a | `supabase db push --dry-run --linked` → `backup/dry-run.txt` | Lists exactly the seven `20261201120000`…`20261201125000` files; anything else stops the change | n/a |
| 4 | database migration | supabase | yes | step 2 | `supabase db push --linked --yes` | Seven rows in `schema_migrations`; nine `tower_*` tables with RLS enabled and no anon or authenticated grant; `cron.job` has `tower-prune` at `37 3 * * *`; `service_role` has EXECUTE on the five `public.tower_*` functions (D-53) (MV-228-02, 03) | `rollback.sh --from 4` (`revert-tower.sql`: unschedule the cron job, drop the tower functions, tables and schema, delete the seven `schema_migrations` rows) |
| 5 | prune dry run (rolled back) | supabase | no (rolled back) | step 2 | Count rows per `tower_*` table, then `begin; select tower.prune(); rollback;`, per `docs/runbooks/control-tower.md` §6 | Counts identical before and after; all zero (first run deletes nothing) | n/a (rolled back) |
| 6 | deploy app | GitHub Release → `deploy-panel.yml` → `scripts/deploy-panel.sh` (flyctl) | yes | step 1 live image ref | **Owner** publishes a GitHub Release on an annotated tag `panel-v1.3.0` on `main` at `0f58045` (agents never create tags) and approves the `production` environment; the workflow deploys and runs the auth gate | Workflow run green; the gate passes all **eight** checks, including tower probes 7 and 8 (MV-228-04, 05) | `fly deploy -a dt-agent-fleet-panel --image <step-1 image ref>` or `fly releases rollback` (`docs/runbooks/panel-deployment.md` § Rollback) |
| 7 | release gate re-run (read) | `scripts/verify-panel-auth.sh` | no | n/a | Owner runs it against `https://dt-agent-fleet-panel.fly.dev` | Exit 0; checks 7 and 8 pass; the response body is never printed (MV-228-06, 07; closes S-227 DR-3) | n/a |
| 8 | register and first push (UI + curl) | browser, curl (`docs/runbooks/control-tower.md` §2–3) | yes (tower rows) | n/a | Owner registers `llipe/dev-tasks-agent-fleet` on `/tower` and keeps the token out of chat and files; sends the runbook's hand-made snapshot, then an event, then a repeat, then a wrong token | 202, 202, 200, 401 `{"status":"unauthorized"}`; `/tower` shows the last-reported time and push counts (MV-228-08..11) | Remove the repository on `/tower` (cascades its tower rows) |
| 9 | runbook walkthrough | browser, curl | yes (token rows) | n/a | TC-227-08: rotate (old token 401, new token 202), revoke (401), counters move, stale checklist reviewed | Each response as the runbook states; findings recorded (MV-228-12, 13) | Register again or rotate to restore a live token |
| 10 | record | gh, git | no (repo only) | n/a | `result.md`; roadmap Wave A row → Done; task list 10.x ticked; `docs/runbooks/control-tower.md` `last_verified`; draft PR by github-ops | Draft PR opened, not merged | n/a |

Each step is approved on its own. No approval carries over to the next step. At most three attempts or fifteen minutes per step.
