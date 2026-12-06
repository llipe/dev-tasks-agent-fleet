# Plan — 20261202-control-tower-wave-a-live

| Version | Date | Change |
| --- | --- | --- |
| 1.0 | 2026-12-02 | Wave A only: `main` at `0f58045`, seven migrations. Approved by Llipe ("Yes approved"). |
| 1.2 | 2026-12-06 | **Re-pinned to `main` at `0bf0f0c`; re-approval required for step 6 onward.** Llipe chose the re-pin (2026-12-06). `main` gained repo-knowledge Wave C (#573) and #513's records (#563) after steps 2–5 ran. These add no migrations (`git diff --quiet 0bf0f0c -- supabase/migrations` passes), so steps 2–5 stay valid. They also add no new secret or deploy config. There is one new test-only override, `GITHUB_API_LOOPBACK_ORIGIN`, which step 7 checks is absent from Fly. |
| 1.1 | 2026-12-04 | **Amended. The 1.0 approval no longer applies.** Scope widened to "everything on `main` to production" (Llipe, 2026-12-04): Control Tower Wave A (#496) and Wave B (#502), plus the repository knowledge views (#549), shipped in one panel release of `main` at `c0ea0c6`. Nine tower migrations; ordering with #482 and #513; live image corrected; Wave B live checks added. |

- **ChangeId:** `20261202-control-tower-wave-a-live` (name kept; scope is A+B).
- **Stories:**
  - S-228 ([#496](https://github.com/llipe/dev-tasks-agent-fleet/issues/496)): task list `workstream/tasks-control-tower-plan.md` 10.x; MV-228-01..13, TC-227-08.
  - The S-234 infra pass ([#502](https://github.com/llipe/dev-tasks-agent-fleet/issues/502)): task list `workstream/tasks-control-tower-wave-b-plan.md` 6.4, 6.6, 6.7, 6.11, 6.12, 6.15; MV-234-01..12.
- **Environment:** `prod` (`production: true`): Supabase `hegxeycmbmjfgzqpdiik`, Fly app `dt-agent-fleet-panel` (org `personal`, `iad`).
- **Code:** `main` at **`0bf0f0c`** (v1.2), merged into this branch at `9fa0bff`. The release tags `0bf0f0c`. Steps 2–5 ran against the migrations of `c0ea0c6`, which are identical to those of `0bf0f0c`. If `main` moves again, the plan is re-pinned and re-approved.
- **Identity (step 1, attempt 3, 2026-12-04):** all ok.
  - `flyctl` sees `dt-agent-fleet-panel`.
  - `supabase` lists `hegxeycmbmjfgzqpdiik` as linked.
  - `gh` is `llipe`.
- **Cost:** no new recurring cost. The schema is additive, the machine size is unchanged, and `tower-prune` runs a few seconds a day.
- **Approval:** **v1.2 approved by Llipe, 2026-12-06** ("approved"; re-pin only, covers steps 6–11). v1.1 was approved by Llipe on 2026-12-04 ("approved 1.1 plan, then release"), including the SonarCloud condition (risk 3). Each step still needs its own approval.
  - #513 verified in prod, 2026-12-04: the IAM change is limited to the App key ARN, and a live read as the panel role through Fly OIDC succeeded. Draft PR #563. Step 6 no longer waits on #513.
  - Owner actions 2 (#513 in the dependency-graph session) and 3 (App **Contents: Read**) confirmed "ok" by Llipe, 2026-12-04.
  - CI attempt 2 on `c0ea0c6` failed in `test:e2e` with `EADDRINUSE 127.0.0.1:54390`, after 242 unit files passed. `git diff c5c559d c0ea0c6` is empty, and `c5c559d` passed CI (run 47097400576). Attempt 3 was requested.

## Three coordinated changes (one panel release)

| Change | Session | Touches | Must be done before |
| --- | --- | --- | --- |
| #482 code-review v1.8, steps 12–14 (`20261125120000` seed push) | main checkout, `infra/482-code-review-v18` | Supabase (data only) | this plan's step 3 (dry run) |
| #513 panel role reads the fleet App key | `dependency-graph`, `infra/513-panel-fleet-app-key` | AWS IAM | this plan's step 6 (release), unless Llipe accepts shipping without it |
| This change: nine tower migrations, the release, and the live checks | `control-tower` | Supabase, Fly | — |

## Risks the owner should see before approving

1. **#482's seed must go first.** `supabase db push` sends every pending file, and today `20261125120000` (code-review v1.8 params) is pending alongside the tower files.
   - If #482 pushes first (its step 14, its own typed confirmation), its dry run lists only its file, and ours lists only the nine tower files.
   - The reverse order breaks #482's push: remote history would hold tower versions its branch lacks.
   - Its precondition, the v1.8 runtime, is already verified (#482 step 7).
2. **The live panel is not `panel-v1.2.0`.**
   - Fly release **v20** (2026-10-20T21:50Z, image `deployment-01M5DMC5H4Y8V9MXCP1YESTV6Y`, digest `sha256:9b546431…`) was a manual deploy by the owner, outside `deploy-panel.yml`. Its source commit is unknown.
   - This release replaces it with all of `main` at `0bf0f0c`:
     - the webhooks UI;
     - the code-review panel changes;
     - Control Tower Wave A and Wave B;
     - the repository knowledge views (#549) and Wave C, the graph and field-guide views (#573).
   - The rollback target is the v20 image.
3. **CI on the release commit.**
   - `c0ea0c6`: the Panel gate passed on attempt 3; attempts 1 and 2 failed on CI-machine problems, a Supabase start failure and `EADDRINUSE 54390`. `0bf0f0c`: CI must pass before the tag.
   - SonarCloud's main-branch gate is red ("C Security Rating on New Code"), as it has been since before `0f58045`. The v1.0 plan already ran under that condition. **The owner accepts or refuses it** as part of this approval.
4. **Repository knowledge views have two owner checks:**
   - The fleet GitHub App's **Contents** permission is not confirmed. If it is missing, the deploy still succeeds, but the Field guide and Graph tabs answer `TOKEN_MINT_DENIED`.
   - Without #513 verified, the same tabs answer a credential error.
5. **Revert loses tower data.** Reverting step 4 drops every `tower_*` object. That is no data before step 8, and only walkthrough data after it.
6. **Prune:** the first `tower.prune()` deletes nothing; step 5 proves this before 03:37 UTC.

## Steps

| Step | Kind | Tool | Touches state | Backup | Forward | Verify | Revert |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | discover (read) | supabase, flyctl, gh | no | n/a | **Done 2026-12-04 (attempt 3)**: Postgres 17.6; `pg_cron` present; `supabase_realtime` exists; no `tower%` relation, function or schema; remote head `20261103120000`; live Fly v20 → `backup/discover.before.json`, `backup/fly-releases.before.txt` | All checks pass (MV-228-01, MV-234-01) | n/a |
| 2 | backup (read) | supabase | no | n/a | **Precondition: remote head is `20261125120000` (#482 step 14 verified).** `supabase db dump --linked --schema public -f backup/schema.before.sql`; `schema_migrations` → `backup/schema_migrations.before.json`; `pg_publication_tables` for `supabase_realtime` → `backup/publication.before.json` | Files written; no `tower_` object in the dump | n/a |
| 3 | dry run (read) | supabase | no | n/a | Check `git diff --quiet c0ea0c6 -- supabase/migrations`; then `supabase db push --dry-run --linked` → `backup/dry-run.txt` | Lists **exactly nine** files: `20261201120000`…`20261201125000` (seven) and `20261203120000`, `20261203130000`. Anything else stops the change. | n/a |
| 4 | database migration | supabase | yes | step 2 | `supabase db push --linked --yes` | Nine new `schema_migrations` rows. Nine `tower_*` tables, RLS on, no anon or authenticated grant. `cron.job` `tower-prune` at `37 3 * * *`. `service_role` EXECUTE on the five Wave A `public.tower_*` functions and on `public.tower_set_hidden`, which `anon` and `authenticated` cannot execute. `pg_publication_tables` for `supabase_realtime` adds only `public.tower_change_markers`. (MV-228-02, 03; MV-234-04) | `rollback.sh --from 4` (`revert-tower.sql`: drop the table from the publication, drop `tower_set_hidden`, unschedule the cron job, drop the Wave A functions, tables and schema, delete the nine `schema_migrations` rows) |
| 5 | prune dry run (rolled back) | supabase | no (rolled back) | step 2 | Count rows per `tower_*` table, then `begin; select tower.prune(); rollback;` (runbook `docs/runbooks/control-tower.md` §6) | Counts identical, all zero | n/a |
| 6 | deploy app | GitHub Release → `deploy-panel.yml` → `scripts/deploy-panel.sh` (flyctl) | yes | step 1 (v20 image) | **Preconditions:** #513 verified (or Llipe accepts shipping without it); CI is green on `0bf0f0c`; v1.2 is approved. **Owner** publishes a GitHub Release on an annotated tag `panel-v1.3.0` at `0bf0f0c` (agents never create tags) and approves the `production` environment. | Workflow green; the gate passes all eight checks, including tower probes 7 and 8 (MV-228-04, 05; MV-234-06) | `fly deploy -a dt-agent-fleet-panel --image registry.fly.io/dt-agent-fleet-panel:deployment-01M5DMC5H4Y8V9MXCP1YESTV6Y`, or `fly releases rollback` (runbook `panel-deployment.md` § Rollback). Migrations are additive and stay. |
| 7 | release gate and stream probe (read) | `scripts/verify-panel-auth.sh`, curl | no | n/a | Owner runs the gate against `https://dt-agent-fleet-panel.fly.dev`; then `curl -sS -o /dev/null -w '%{http_code}' https://dt-agent-fleet-panel.fly.dev/api/tower/stream` with no session; `fly secrets list -a dt-agent-fleet-panel` (names only) | Gate exits 0, and checks 7 and 8 pass. `GITHUB_API_LOOPBACK_ORIGIN` is **not** among the Fly secret names (the D-44 override is test-only). The stream answers **401** and the body is never printed. Logged out, `/tower` redirects (302). (MV-228-06, 07; MV-234-07) | n/a |
| 8 | register and first push (UI + curl) | browser, curl (runbook §2–3) | yes (tower rows) | n/a | Owner registers `llipe/dev-tasks-agent-fleet` on `/tower` and keeps the token out of chat and files. The hand-made snapshot has a **current `sent_at`**; then an event, a repeat, a wrong token. | 202, 202, 200, 401 `{"status":"unauthorized"}`. `/tower` shows the hierarchy, the last-reported time and push counts. (MV-228-08..11; MV-234-08) | Remove the repository on `/tower` (cascades its tower rows) |
| 9 | live update and fallback (UI + curl) | two browser tabs, curl | yes (tower rows) | n/a | With `/tower` open in two tabs, send one event | Both tabs change without a reload, within 10 s; the live status reads "live". Logs carry no repository names or token values. (MV-234-09, 11) | n/a (rows removed with step 8's revert) |
| 10 | runbook walkthrough | browser, curl | yes (token rows) | n/a | TC-227-08: rotate (old token 401, new token 202), revoke (401), counters move, stale checklist reviewed; hide and unhide one item | Each response as the runbook states (MV-228-12, 13) | Register again, or rotate to restore a live token |
| 11 | record | gh, git | no (repo only) | n/a | `result.md`; roadmap Wave A and Wave B rows; task lists 10.x and 6.x ticked; runbook `last_verified`; Fly concurrency note recorded (MV-234-12); draft PR by github-ops | Draft PR opened, not merged | n/a |

Each step is approved on its own; no approval carries over. At most three attempts or fifteen minutes per step.

After step 6, the `dependency-graph` session runs its repository knowledge checks: repository page tabs, the field-guide capability URL, and the graph route.

## Owner actions, in order

1. In the **#482 session** (main checkout): approve steps 12–14, the seed push.
2. In the **dependency-graph session**: `! aws login`, then approve the #513 plan and its steps.
3. Confirm the fleet GitHub App has **Contents: Read** (App settings → Permissions → Repository).
4. **Here:** approve plan v1.1 (including the Sonar condition), then each step 2–5.
5. Approve v1.2, then publish the `panel-v1.3.0` release at `0bf0f0c` and approve the `production` environment (step 6).
6. Here: steps 7–11.
