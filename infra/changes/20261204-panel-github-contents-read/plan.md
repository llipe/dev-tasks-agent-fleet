# Change plan — 20261204-panel-github-contents-read

- **ChangeId:** `infra/changes/20261204-panel-github-contents-read/`
- **Issue:** #513 (Story S-219, PRD `repo-knowledge-views`; D-14, D-30, FR-7, RF-10, DF-16)
- **Environment:** `prod` (`production: true`)
- **Resolved identity:** AWS account `755641879575`, `us-east-1` (`aws sts get-caller-identity`, 2026-12-04). The caller is the account **root** user; see "Identity note".
- **Cost:** **APPROVAL REQUIRED** (threshold `cost_approval_threshold_usd: 0`). IAM inline policies are free. New recurring cost: Secrets Manager API calls at USD 0.05 per 10,000 ([AWS Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/)). The panel caches the key for 1 h per Machine, so at most 24 calls per Machine per day; with 2 Machines, about 1,440 calls a month, roughly **USD 0.007/month**. The secret itself already exists and is already billed.
- **Approval status:** plan **APPROVED** by Llipe, 2026-12-04, including the ~USD 0.007/month cost. Each step still needs its own approval.
- **Coordination:** one production release with the control-tower session (Orca message `msg_8eb4cbbf6b92`). That session's panel deploy waits until Step 2 is `verified`, unless Llipe accepts shipping without it.

## Discovery (read-only, 2026-12-04)

| Fact | Value | Source |
| --- | --- | --- |
| Role | `arn:aws:iam::755641879575:role/panel-agentcore-invoke` | `aws iam get-role` |
| Inline policies | `invoke-runtime`, `scheduler-ses-send`; no managed policies attached | `list-role-policies`, `list-attached-role-policies` |
| `invoke-runtime` vs repo | identical to `infra/agentcore-invoke-policy.json` before this change | `backup/inline-invoke-runtime.json` |
| Trust policy vs repo | identical to `infra/trust-policy.json` | `backup/trust-policy.json` |
| App key secret | `arn:aws:secretsmanager:us-east-1:755641879575:secret:agent-fleet/prod/GITHUB_APP_PRIVATE_KEY-t4sXT2` | `list-secrets`, `backup/secret-metadata.json` |
| Secret KMS key | `null`, so the AWS-managed `aws/secretsmanager` key | `describe-secret` |
| `kms:Decrypt` statement | **not needed**. An AWS-managed key's policy allows use through Secrets Manager for any principal of the account that is allowed `GetSecretValue`. The S-219 KMS criterion applies only to a customer-managed key. | — |
| Secret resource policy | none (`get-resource-policy` → `None`), so no explicit deny outside IAM | `get-resource-policy` |
| Docs already merged (#549) | `docs/tech.md` §5 and decisions D-14, D-24, D-30 describe exactly this grant: one `GetSecretValue` statement on the single key ARN in `panel-agentcore-invoke`, never `*` | `docs/tech.md:289`, `decisions-repo-knowledge-views.md` |
| GitHub App `contents` permission | **unconfirmed**: no App-authorised token on this machine. A missing permission surfaces after deploy as `TOKEN_MINT_DENIED`, not here | — |
| Fly identity (Step 2) | **cleared**: after re-login, `machines list -a dt-agent-fleet-panel` succeeds (account owning org `felipe-mallea`); Machine `845de5f2e502e8` `started`, `827515b7920938` `stopped` | `flyctl`, 2026-12-04 |
| Stored `github_installations.private_key_secret_arn` | **P-1 holds**: one row, `github_org_slug = llipe`, `is_enabled = true`, `matches = true` (the full ARN, suffix included). Run read-only by the control-tower session as the project owner, 2026-12-04; the column value itself was not read. | Orca `msg_4ef09e870b77` |

### Precondition P-1 — the stored ARN (DF-16)

Before Step 1, the value of `github_installations.private_key_secret_arn` must equal the full ARN above, suffix included. Run it in the Supabase SQL editor for project `hegxeycmbmjfgzqpdiik` (read-only):

```sql
select github_org_slug, installation_id, is_enabled,
       private_key_secret_arn,
       private_key_secret_arn = 'arn:aws:secretsmanager:us-east-1:755641879575:secret:agent-fleet/prod/GITHUB_APP_PRIVATE_KEY-t4sXT2' as matches
from public.github_installations;
```

- `matches = true` on every enabled row: P-1 holds.
- A name, a suffix-less ARN or `null`: the panel would answer `CredentialError` even after this change (the pre-apply simulation denies the suffix-less form). Fixing the row is a data change outside this ChangeId; it gets its own approval.

### Identity note

The caller is **root**. The plan does not depend on it, but root should not be the routine identity for IAM changes. This is a recommendation, not a blocker: an admin role or an IAM Identity Center session for future changes.

## Backup

- `backup/inline-invoke-runtime.json`: `invoke-runtime` before the change (the Step 1 restore source)
- `backup/inline-scheduler-ses-send.json`: untouched by this change; recorded for completeness
- `backup/trust-policy.json`: untouched; recorded for completeness
- `backup/secret-metadata.json`: ARN, KMS key, rotation, last changed (no value)
- `backup/simulation-pre-apply.json`: simulation of the proposed document (below)
- `backup/simulation-rollback.json`: simulation of the restore document: `GetSecretValue` on the key ARN → `implicitDeny`, so the rollback removes the grant (story DoD: "rollback tested in simulation")

## Pre-apply simulation (read-only, done)

`aws iam simulate-custom-policy` on the proposed `infra/agentcore-invoke-policy.json`:

| Action | App key (full ARN) | `SUPABASE_SERVICE_ROLE_KEY` | App key, no suffix |
| --- | --- | --- | --- |
| `GetSecretValue` | **allowed** | implicitDeny | implicitDeny |
| `PutSecretValue` | implicitDeny | implicitDeny | implicitDeny |
| `DescribeSecret` | implicitDeny | implicitDeny | implicitDeny |

## Steps

### Step 1 — Add the App-key read statement to `invoke-runtime`
- **Kind:** attach IAM policy (inline-policy update) · **Tool:** aws · **Owning skill:** aws-ops · **Touches state:** yes
- **Precondition:** P-1 holds.
- **Forward:** `aws iam put-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime --policy-document file://infra/agentcore-invoke-policy.json`. The file keeps the existing `InvokeAgentRuntime` statement unchanged and adds one statement: `Sid ReadFleetGitHubAppKey`, `Allow`, `secretsmanager:GetSecretValue`, `Resource` = the full App-key ARN. No wildcard, no other action, no KMS statement.
- **Expected result:** exit 0, no output.
- **Verify:** (a) `aws iam get-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime` equals the file (`jq -S` diff); (b) `aws iam simulate-principal-policy --policy-source-arn <role ARN>` with the same action × resource matrix as the pre-apply simulation gives the same decisions; output saved to `backup/simulation-post-apply.json`.
- **Revert:** `aws iam put-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime --policy-document file://infra/changes/20261204-panel-github-contents-read/backup/inline-invoke-runtime.json`
- **Backup id / restore:** `backup/inline-invoke-runtime.json` / the Revert command.

### Step 2 — One live `GetSecretValue` as the panel role (RF-10)
- **Kind:** verification (no state change) · **Tool:** flyctl + aws · **Touches state:** no
- **Precondition:** `flyctl auth whoami` is the account that owns org `felipe-mallea`, and at least one panel Machine is `started`.
- **Forward:** one shell invocation, so nothing persists between calls; no `set -x`, no `echo` of any variable:
  ```bash
  ( set +x
    TOKEN=$(fly ssh console -a dt-agent-fleet-panel -q -C "node -e \"require('http').request({socketPath:'/.fly/api',path:'/v1/tokens/oidc',method:'POST',headers:{'content-type':'application/json'}},r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>process.stdout.write(b.trim()))}).end(JSON.stringify({aud:'sts.amazonaws.com'}))\"")
    read -r AK SK ST < <(aws sts assume-role-with-web-identity --role-arn arn:aws:iam::755641879575:role/panel-agentcore-invoke \
      --role-session-name s219-verify --web-identity-token "$TOKEN" \
      --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text)
    unset TOKEN
    AWS_ACCESS_KEY_ID=$AK AWS_SECRET_ACCESS_KEY=$SK AWS_SESSION_TOKEN=$ST \
      aws secretsmanager get-secret-value --region us-east-1 \
      --secret-id arn:aws:secretsmanager:us-east-1:755641879575:secret:agent-fleet/prod/GITHUB_APP_PRIVATE_KEY-t4sXT2 \
      --query 'length(SecretString)' --output text
  )
  ```
  The socket request is the one `panel/lib/aws/credentials.ts` (`fetchFlyOidcToken`) and `panel/scripts/fly-oidc-probe.mjs` make (raw JWT body, D-07). It runs as root inside the Machine, which can open the socket. The token goes into a variable and is unset after use. STS output is cut down to the three credential fields with `--query` and read straight into variables. The secret call prints only the string's length, so the value never reaches a pipe or the terminal.
- **Expected result:** a positive integer (the PEM's character count).
- **Verify:** `result.md` records `success, N chars`, the session name `s219-verify` and the UTC time. CloudTrail `GetSecretValue` with that session name is the audit trail.
- **Revert:** none needed (read-only). On failure: keep Step 1, record the error code (never the body), stop. `AccessDenied` here with Step 1 verified points at the stored ARN or the key policy (RF-10); `InvalidIdentityToken` points at the Fly token or trust policy, not this change.

### Step 3 — Record and hand off
- **Kind:** repo and PR operation · **Tool:** gh / git · **Touches state:** no (AWS)
- **Forward:** correct the stale trust-subject comment at `infra/environments.yaml:51` to `felipe-mallea:dt-agent-fleet-panel:*` (from `infra/trust-policy.json:9`); add `docs/runbooks/panel-github-read.md` (verify, key-rotation effect with the 1 h cache, rollback), its row in `docs/runbooks/README.md` and in the runbook-set test if this repo has one; commit this change record on `infra/513-panel-fleet-app-key`; open a draft PR to `main`; message the control-tower session that #513 is `verified`.
- **Revert:** close the draft PR (no AWS effect).

## Out of scope

- The GitHub App's own permissions. The panel asks for `contents: read` and `metadata: read` only; the App already holds contents access for the agents. A mint failure would show as `TOKEN_MINT_DENIED` after deploy, not as an AWS error.
- The panel deploy (control-tower session, single `panel-v*` release).
