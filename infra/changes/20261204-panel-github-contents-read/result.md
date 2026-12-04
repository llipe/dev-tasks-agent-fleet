# Result — 20261204-panel-github-contents-read

| Step | Status | Backup id | Restore command | Verified at | Evidence |
| --- | --- | --- | --- | --- | --- |
| 1 | verified | backup/inline-invoke-runtime.json | `aws iam put-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime --policy-document file://infra/changes/20261204-panel-github-contents-read/backup/inline-invoke-runtime.json` | 2026-12-04T15:26:11Z | live `invoke-runtime` equals `infra/agentcore-invoke-policy.json` (`jq -S` diff); `backup/simulation-post-apply.json`: `GetSecretValue` allowed only on the full App-key ARN; SUPABASE key, suffix-less name, `Put`/`DescribeSecret` implicitDeny — identical to pre-apply |
| 2 | verified | n/a (read-only) | n/a | 2026-12-04T15:29:21Z | **success, 1675 chars**: Fly OIDC token from Machine `845de5f2e502e8` → `AssumeRoleWithWebIdentity` (session `s219-verify`) → `GetSecretValue` on the full App-key ARN. Value never printed; CloudTrail `GetSecretValue` with session `s219-verify` is the audit trail |
| 3 | verified | n/a | close draft PR #563 | 2026-12-04 | draft PR #563; runbook `docs/runbooks/panel-github-read.md`; `infra/environments.yaml` Fly org corrected; control-tower session notified |

status: verified
