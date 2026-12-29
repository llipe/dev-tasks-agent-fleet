# Result: 20261218-bug-fix-node-patch-redeploy

| Step | Status | Backup id | Restore command | Verified at | Evidence |
| ---- | ------ | --------- | --------------- | ----------- | -------- |
| 1 redeploy | verified | `backup/runtime.before.json` (v8, image `2d0f0a94`) | `./rollback.sh --from 1` (redeploys the v8 source `256e9ef`) | 2026-12-29T13:29:54Z | `backup/runtime.after.json`: v9 READY, image `fc55f4e1`; roleArn and the 8 env vars identical to the backup |
| 2 verify on riel | verified | n/a (audit trail) | n/a | 2026-12-29T14:20:44Z | Run `27dba8bd` (`backup/run-step2*.json`): `succeeded`/`needs_review`, reason `fix_loop_disabled`. The `checkout` event says `repo gate passed (js, pnpm, node 24.22.3)` with `node_source=.nvmrc`. `pnpm install --frozen-lockfile` passed under `engine-strict=true`. `gates_base` recorded (5/5 fail, see Observations). Exactly one claim and one disposition comment (`backup/issue-1494-comments.json`); no label, assignee or issue edit. |
| 3 records | verified | n/a | n/a | 2026-12-29 | This commit and the draft PR |

## Observations

- **Base gates 5/5 fail, as on v8.** Each fails in about 3 s, first on `@riel/creators`, the Python member of riel's JS workspace. This is the known #505; the audit gate is also #506. It's the same baseline the v8 run recorded on #1349, so not a regression from this change.
- **No 👀 reaction on the `/bugfix` comment.** The event log says `reaction skipped`, because webhook runs carry no `trigger_comment_id` (#507).
- **The pnpm bump worked.** riel moved to `pnpm@10.34.10` on 2026-12-16, and the sandbox ran it through the pnpm tool cache (`.tools/pnpm/10.34.10`). The install-risk noted in the plan didn't happen.
- **Retry wording.** The disposition comment says to comment `/bug-fix` to retry, while the trigger used was `/bugfix`. Worth checking that both spellings are accepted.
- **Access during the run.** AWS (`aws login` root session) expired twice between plan and apply. The Supabase CLI was first logged in to the riel organization (wrong identity) until @llipe logged in again from their own terminal; `supabase login` refuses non-TTY sessions.

status: verified
