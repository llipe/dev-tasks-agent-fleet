#!/usr/bin/env bash
# Append-only command log for 20261204-panel-github-contents-read (#513 / S-219).
# Secrets are referenced by ARN only; no value is ever written here.
set -euo pipefail
ROLE=panel-agentcore-invoke
KEY_ARN=arn:aws:secretsmanager:us-east-1:755641879575:secret:agent-fleet/prod/GITHUB_APP_PRIVATE_KEY-t4sXT2
CHANGE=infra/changes/20261204-panel-github-contents-read

# --- Discovery (read-only, 2026-12-04) ---
# aws sts get-caller-identity
# aws iam list-role-policies --role-name $ROLE
# aws iam get-role-policy --role-name $ROLE --policy-name invoke-runtime --query PolicyDocument > $CHANGE/backup/inline-invoke-runtime.json
# aws iam get-role-policy --role-name $ROLE --policy-name scheduler-ses-send --query PolicyDocument > $CHANGE/backup/inline-scheduler-ses-send.json
# aws iam get-role --role-name $ROLE --query Role.AssumeRolePolicyDocument > $CHANGE/backup/trust-policy.json
# aws secretsmanager describe-secret --secret-id $KEY_ARN > $CHANGE/backup/secret-metadata.json
# aws iam simulate-custom-policy --policy-input-list "$(jq -c . infra/agentcore-invoke-policy.json)" ... > $CHANGE/backup/simulation-pre-apply.json
# aws secretsmanager get-resource-policy --secret-id $KEY_ARN   # → None
# aws iam simulate-custom-policy --policy-input-list "$(jq -c . $CHANGE/backup/inline-invoke-runtime.json)" --action-names secretsmanager:GetSecretValue --resource-arns $KEY_ARN > $CHANGE/backup/simulation-rollback.json

# --- Step 1 (pending approval) ---
# aws iam put-role-policy --role-name $ROLE --policy-name invoke-runtime --policy-document file://infra/agentcore-invoke-policy.json
#   ↳ approved by Llipe ("approve step 1"); applied 2026-12-04T15:26:11Z, exit 0
aws iam put-role-policy --role-name $ROLE --policy-name invoke-runtime --policy-document file://infra/agentcore-invoke-policy.json
# Verify (a): diff <(aws iam get-role-policy --role-name $ROLE --policy-name invoke-runtime --query PolicyDocument | jq -S .) <(jq -S . infra/agentcore-invoke-policy.json)   # → MATCH
# Verify (b): aws iam simulate-principal-policy --policy-source-arn arn:aws:iam::755641879575:role/$ROLE \
#   --action-names secretsmanager:GetSecretValue secretsmanager:PutSecretValue secretsmanager:DescribeSecret \
#   --resource-arns $KEY_ARN <SUPABASE_SERVICE_ROLE_KEY ARN> <KEY ARN without suffix> > $CHANGE/backup/simulation-post-apply.json   # → identical to pre-apply

# --- Step 2 (pending approval) ---
#   ↳ approved by Llipe ("approve step 2"); run 2026-12-04T15:29:21Z, exit 0 → length 1675 (value never printed)
# ( set +x; TOKEN=$(fly ssh console -a dt-agent-fleet-panel -q -C "node -e <POST /.fly/api /v1/tokens/oidc aud=sts.amazonaws.com>")
#   read -r AK SK ST < <(aws sts assume-role-with-web-identity --role-arn arn:aws:iam::755641879575:role/$ROLE --role-session-name s219-verify --web-identity-token "$TOKEN" --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text)
#   unset TOKEN; AWS_*=… aws secretsmanager get-secret-value --region us-east-1 --secret-id $KEY_ARN --query 'length(SecretString)' --output text )

# --- Step 3 (approved by Llipe, "approve step 3"; no AWS call) ---
# infra/environments.yaml: fly.org personal → felipe-mallea; trust-subject comment → felipe-mallea:dt-agent-fleet-panel:*
# docs/runbooks/panel-github-read.md + row in docs/runbooks/README.md (no runbook-set test in this repo)
# git commit on infra/513-panel-fleet-app-key; git push -u origin; draft PR to main; Orca message to control-tower
