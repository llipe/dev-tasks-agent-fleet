---
name: runbook-panel-github-read
trigger: The panel's repository views fail with INSTALLATION_KEY_UNAVAILABLE, INSTALLATION_KEY_MISSING or TOKEN_MINT_DENIED; rotating the fleet GitHub App private key; changing or rolling back the panel role's App-key read grant
owner: operator (repository owner)
last_verified: 2026-12-30 (Verification checks 1 to 3 only; the grant, rotation and rollback procedures were last run on 2026-12-04)
related: ["infra/agentcore-invoke-policy.json", "infra/trust-policy.json", "infra/changes/20261204-panel-github-contents-read/", "panel/lib/github/app-token.ts", "panel/lib/aws/secrets.ts", "panel/lib/aws/credentials.ts"]
---

# Panel GitHub read — App-key grant, verification, rotation and rollback

The panel's repository views (S-219…S-232, PRD `repo-knowledge-views`) read
GitHub as the fleet GitHub App. The panel reads the App's private key from
Secrets Manager through the Fly OIDC role `panel-agentcore-invoke`, mints a
short-lived installation token for `contents: read` and `metadata: read`, and
calls GitHub with it. This runbook covers the one IAM grant that makes this
possible (#513, D-14, D-30), how to prove it works, what a key rotation does,
and how to remove the grant.

**Blast radius.** The grant is one statement: `secretsmanager:GetSecretValue`
on one secret ARN, the full ARN with its 6-character suffix. It allows no
other secret, no write, and no `DescribeSecret`. Removing it breaks only the
panel's repository views; agent runs and the dashboard are unaffected.

## Preconditions

- AWS credentials in account `755641879575` that may call `iam:PutRolePolicy`
  and `iam:SimulatePrincipalPolicy` on `panel-agentcore-invoke`. Prefer an
  admin role or an IAM Identity Center session to the root user.
- For the live check: `flyctl` signed in with the account that owns org
  `felipe-mallea`, and at least one `dt-agent-fleet-panel` Machine `started`
  (`fly machines list -a dt-agent-fleet-panel`).
- The row in `public.github_installations` must store the **full** secret ARN,
  suffix included, in `private_key_secret_arn` (DF-16). IAM matches the ARN
  literally; a name or a suffix-less ARN is denied even with the grant in
  place.
- Any change to the grant follows `/infra-engineer`: a ChangeId directory, a
  backup of the current `invoke-runtime` document, plan approval, step
  approval.

## Steps

The grant is applied by
`infra/changes/20261204-panel-github-contents-read/` (Step 1). To re-apply it,
for example after a rollback:

1. Back up the live document:
   ```bash
   aws iam get-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime \
     --query PolicyDocument --output json > invoke-runtime.backup.json
   ```
2. Apply the repository document (reversible with the rollback below):
   ```bash
   aws iam put-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime \
     --policy-document file://infra/agentcore-invoke-policy.json
   ```

`put-role-policy` replaces the whole inline policy. The repository file
carries both statements, `InvokeAgentRuntime` and `ReadFleetGitHubAppKey`;
never apply a document that holds only one of them.

## Verification

1. **The live document equals the repository file.** Expected output: nothing.
   ```bash
   diff <(aws iam get-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime \
            --query PolicyDocument --output json | jq -S .) \
        <(jq -S . infra/agentcore-invoke-policy.json)
   ```
2. **Simulation.** Read the per-resource decisions from `ResourceSpecificResults`;
   the top-level `EvalResourceName` is a `${SecretId}` placeholder and its
   decision is not the answer. Expected: `allowed` only for `GetSecretValue`
   on the full App-key ARN; `implicitDeny` everywhere else.
   ```bash
   P=arn:aws:secretsmanager:us-east-1:755641879575:secret:agent-fleet/prod
   aws iam simulate-principal-policy \
     --policy-source-arn arn:aws:iam::755641879575:role/panel-agentcore-invoke \
     --action-names secretsmanager:GetSecretValue secretsmanager:PutSecretValue secretsmanager:DescribeSecret \
     --resource-arns $P/GITHUB_APP_PRIVATE_KEY-t4sXT2 $P/SUPABASE_SERVICE_ROLE_KEY-wS5xrJ $P/GITHUB_APP_PRIVATE_KEY \
     --output json \
   | jq -r '.EvaluationResults[] | .EvalActionName as $a | .ResourceSpecificResults[]
            | $a + "  " + (.EvalResourceName|split("prod/")[1]) + " → " + .EvalResourceDecision'
   ```
3. **Live read as the panel role.** One subshell; the token and credentials
   never leave it, and only the key's length is printed. Expected: a positive
   integer (1675 for the current 2048-bit PKCS#1 key). Never replace the
   `--query` with anything that prints the value.
   ```bash
   ( set +x
     TOKEN=$(fly ssh console -a dt-agent-fleet-panel -q -C "node -e \"require('http').request({socketPath:'/.fly/api',path:'/v1/tokens/oidc',method:'POST',headers:{'content-type':'application/json'}},r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>process.stdout.write(b.trim()))}).end(JSON.stringify({aud:'sts.amazonaws.com'}))\"" | tr -d '\r\n')
     read -r AK SK ST < <(aws sts assume-role-with-web-identity \
       --role-arn arn:aws:iam::755641879575:role/panel-agentcore-invoke \
       --role-session-name github-read-verify --web-identity-token "$TOKEN" \
       --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text)
     unset TOKEN
     AWS_ACCESS_KEY_ID=$AK AWS_SECRET_ACCESS_KEY=$SK AWS_SESSION_TOKEN=$ST \
       aws secretsmanager get-secret-value --region us-east-1 \
       --secret-id arn:aws:secretsmanager:us-east-1:755641879575:secret:agent-fleet/prod/GITHUB_APP_PRIVATE_KEY-t4sXT2 \
       --query 'length(SecretString)' --output text
   )
   ```
   CloudTrail records the read as `GetSecretValue` under the session name.

### Reading the panel's error codes

| Code | Meaning | Where to look |
| --- | --- | --- |
| `INSTALLATION_KEY_MISSING` | the installation row has no `private_key_secret_arn` | the `github_installations` row |
| `INSTALLATION_KEY_UNAVAILABLE` | `GetSecretValue` failed: grant missing, ARN without suffix, secret deleted, or OIDC credentials failed | Verification 1–3; the panel log line carries allowlisted AWS fields (ADR-009) |
| `INSTALLATION_KEY_INVALID` | the secret is not an RSA private key in PEM | the secret's content (rotate it, below) |
| `TOKEN_MINT_DENIED` | GitHub answered 401/404, or a 403 that is not a rate limit: the App lacks `contents` read on the repository, the installation is gone, or the key was revoked on GitHub | GitHub → App settings → Permissions → Repository → Contents; the installation's repository access |

## Key rotation

The panel caches the parsed key **per ARN for one hour per Machine**
(`KEY_CACHE_TTL_MS` in `panel/lib/github/app-token.ts`). Rotating the key:

1. Generate a new private key in the GitHub App settings. Keep the old key
   active on GitHub for now.
2. Write the new PEM as a new version of the **same** secret
   (`aws secretsmanager put-secret-value --secret-id <full ARN> --secret-string file://<pem>`,
   run as an operator, never as the panel role). The ARN, and so the grant
   and the stored `private_key_secret_arn`, do not change.
3. Wait one hour, or restart the panel Machines
   (`fly machines restart -a dt-agent-fleet-panel`) so every Machine reads the
   new version.
4. Only then delete the old key on GitHub. Deleting it first gives
   `TOKEN_MINT_DENIED` for up to an hour on any Machine that still caches it.

**Replacing the secret** (delete and recreate) gives it a new suffix. Then the
grant no longer matches: update `Resource` in
`infra/agentcore-invoke-policy.json` and the stored `private_key_secret_arn`,
each through its own approved change.

## Rollback

Remove the grant by restoring the document without the
`ReadFleetGitHubAppKey` statement. For the #513 change:

```bash
infra/changes/20261204-panel-github-contents-read/rollback.sh
```

which runs

```bash
aws iam put-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime \
  --policy-document file://infra/changes/20261204-panel-github-contents-read/backup/inline-invoke-runtime.json
```

Verify with step 2 of Verification: `GetSecretValue` on the App-key ARN is
`implicitDeny`. Effect: the repository views fail with
`INSTALLATION_KEY_UNAVAILABLE` once each Machine's cached key expires (up to
one hour; restart the Machines to make it immediate). Remove the statement
from `infra/agentcore-invoke-policy.json` in the same PR so the repository
matches the account.

## Escalation

The repository owner. Collect first: the panel error code and its log line
(AWS error name and request id only, never a credential), the outputs of
Verification 1 and 2, the Verification 3 error code if it failed
(`AccessDenied` points at the grant or the stored ARN; `InvalidIdentityToken`
at the Fly token or `infra/trust-policy.json`), and the CloudTrail
`GetSecretValue` events for `panel-agentcore-invoke`.
