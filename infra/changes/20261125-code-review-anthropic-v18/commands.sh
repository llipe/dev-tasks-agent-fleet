#!/usr/bin/env bash
# 20261125-code-review-anthropic-v18 — append-only. No secret values; secrets by name or ARN only.
set -euo pipefail
D=infra/changes/20261125-code-review-anthropic-v18/backup
# Step 2 (2026-11-26T15:44Z): the planned name agent-fleet/prod/ANTHROPIC_API_KEY is the bug-fix agent's key (-Oo8jsf);
# operator chose a dedicated secret. Placeholder value only; the operator puts the real key (put-secret-value).
aws secretsmanager create-secret --region us-east-1 --name agent-fleet/prod/CODE_REVIEW_ANTHROPIC_API_KEY \
  --description "code-review agent: dedicated Anthropic API key (D-88; S-218 #482, ChangeId 20261125-code-review-anthropic-v18). Value set by the operator." \
  --secret-string "PLACEHOLDER-not-a-key" \
  --tags Key=environment,Value=prod Key=owner,Value=llipe Key=ChangeId,Value=20261125-code-review-anthropic-v18
# -> arn:aws:secretsmanager:us-east-1:755641879575:secret:agent-fleet/prod/CODE_REVIEW_ANTHROPIC_API_KEY-K0guwA (KmsKeyId null)
# Step 1 (2026-11-26T16:0xZ): backups (read).
aws bedrock-agentcore-control get-agent-runtime --region us-east-1 --agent-runtime-id codereview_code_review-g73KtjA3MT --output json > $D/runtime.before.json
aws iam get-role-policy --role-name agent-fleet-code-review-runtime --policy-name code-review-runtime --query PolicyDocument --output json > $D/role-policy.before.json
supabase db query --linked "select slug, is_enabled, runtime_arn, version, default_params, params_schema->'properties'->'max_context_tokens' as mct, params_schema->'properties'->'max_diff_lines' as mdl from agents where slug = 'code-review';" -o json > $D/agents-code-review.before.json
supabase db query --linked "select version, name from supabase_migrations.schema_migrations order by version desc limit 5;" -o json > $D/schema_migrations.before.json
# No rule is named '/review'; the only code-review rule is "Auto Code Review" (Riel endpoint).
supabase db query --linked "select r.* from webhook_rules r join agents a on a.id = r.agent_id where a.slug = 'code-review';" -o json > $D/webhook-rule-review.before.json
# Step 3 (2026-11-26): repo only, test first. CDK test pinned to CODE_REVIEW_ANTHROPIC_API_KEY-K0guwA (5 failed), then
# agentcore.json ANTHROPIC_API_KEY_SECRET_ID and iam/runtime-role-policy.json updated (23/23 pass).
(cd agents/code-review/agentcore/cdk && npm test)
# Step 4 (2026-11-26T23:17Z): live probe, scratchpad script (not in repo); key read via get_secret_value into the client, never printed.
# First attempt failed before any API call: botocore needs the [crt] extra for `aws login` credentials (installed into the scratchpad venv).
(cd agents/code-review/app/codeReview && "$SCRATCH/probe-venv/bin/python" -I "$SCRATCH/probe_v18.py")
# -> G-A pass (ITPM 5000000); G-B Q9 FAIL: "output_config.format.schema: For 'array' type, property 'maxItems' is not supported"; Q12 not reached.
# Step 4 attempt 2 (2026-11-27T13:15Z), after PR #504 merged (main 256e9ef, merged into this branch at a3ac432). AWS re-login (`aws login --remote`).
(cd agents/code-review/app/codeReview && "$SCRATCH/probe-venv/bin/python" -I "$SCRATCH/probe_v18.py")
# -> G-A pass (ITPM 5000000); Q9 pass (accepted, valid full schema); Q12 pass ("prompt is too long: 3300772 tokens > 1000000 maximum", is_context_length=true).
# Step 5 (2026-11-27T13:29Z): interim role policy, pass 1 (pinned v1.8 policy + the backup's InvokeDeepSeekV32).
jq --slurpfile b $D/role-policy.before.json '.Statement += [$b[0].Statement[] | select(.Sid=="InvokeDeepSeekV32")]' \
  agents/code-review/agentcore/iam/runtime-role-policy.json > $D/role-policy.interim.json
aws iam put-role-policy --role-name agent-fleet-code-review-runtime --policy-name code-review-runtime --policy-document file://$D/role-policy.interim.json
aws iam get-role-policy --role-name agent-fleet-code-review-runtime --policy-name code-review-runtime --query PolicyDocument --output json > $D/role-policy.after-step5.json
# simulate-principal-policy: GetSecretValue on the 3 runtime secrets -> allowed; on ANTHROPIC_API_KEY-Oo8jsf -> implicitDeny; bedrock:InvokeModel deepseek.v3.2 -> allowed
# Step 6 (2026-11-27T14:42Z): deploy check (read-only). agentcore 0.28.0.
(cd agents/code-review/agentcore/cdk && npm ci && npm test)
# -> 23/23 pass
(cd agents/code-review && agentcore deploy --diff --json) > $D/deploy-diff.json
# -> 1 stack, 2 resources: Runtime env (+ANTHROPIC_API_KEY_SECRET_ID, MODEL_ID -> claude-sonnet-5-5) and the image build trigger (hash e7559840 -> ed141e26); no IAM, no bedrock:
# Step 7 (2026-11-27T14:46Z): deploy runtime v6. Pre-apply: live runtime == runtime.before.json (v5 READY); v5 image present in ECR.
aws ecr describe-images --region us-east-1 --repository-name codereview/code_review --image-ids imageTag=e755984086375244cd38fc0376879b5be4d3bfe65c549b9552552c26e3712c07
(cd agents/code-review && agentcore deploy -y --json)
aws bedrock-agentcore-control get-agent-runtime --region us-east-1 --agent-runtime-id codereview_code_review-g73KtjA3MT --output json > $D/runtime.after.json
aws iam get-role-policy --role-name agent-fleet-code-review-runtime --policy-name code-review-runtime --query PolicyDocument --output json  # == role-policy.after-step5.json
# -> READY v6, image ed141e26…, MODEL_ID=claude-sonnet-5-5, +ANTHROPIC_API_KEY_SECRET_ID, role unchanged
# Step 8 (2026-11-27T14:52Z): record the deploy state (repo only).
git add agents/code-review/agentcore/.cli/deployed-state.json  # deployHash fd057488… -> ca7c8c67…; same runtime and role
# Step 10 (2026-11-27): fixture run, operator via the panel. Attempt 1 fc91c203… not_applicable (PR #5 closed);
# operator reopened llipe/security-analyst-fixture PR #5 (draft); attempt 2 0bdd9bcc… needs_review / blocking.
supabase db query --linked "select status, outcome, result, metrics from runs where id='0bdd9bcc-4182-42b6-a904-cc834c828c97';" -o json
gh api repos/llipe/security-analyst-fixture/issues/comments/7225594866 -q .body
# Key check: scratchpad keycheck_v18.py (key in memory only; events fetched and matched locally; prints counts).
"$SCRATCH/kc-venv/bin/python" -I "$SCRATCH/keycheck_v18.py" 2026-11-27T14:46:00Z 2026-11-27T18:35:11Z
# -> 4 events, 0 matches (full key, 16-char fragment, last 12)
# Step 11 (2026-11-27T18:45:50Z): final policy, pass 2. Pre-apply: live == role-policy.interim.json.
aws iam get-role-policy --role-name agent-fleet-code-review-runtime --policy-name code-review-runtime --query PolicyDocument --output json > $D/role-policy.pre-step11.json
aws iam put-role-policy --role-name agent-fleet-code-review-runtime --policy-name code-review-runtime --policy-document file://agents/code-review/agentcore/iam/runtime-role-policy.json
aws iam get-role-policy --role-name agent-fleet-code-review-runtime --policy-name code-review-runtime --query PolicyDocument --output json > $D/role-policy.after-step11.json
# simulate-principal-policy, one ARN per call: 3 runtime secrets allowed, ANTHROPIC_API_KEY-Oo8jsf implicitDeny; bedrock:InvokeModel(+Stream) deepseek.v3.2 implicitDeny
# Step 12 (2026-12-04T18:32Z): pre-push backup (read). Same queries as step 1 -> *.pre-push.json; both equal step 1.
supabase db query --linked "select slug, is_enabled, runtime_arn, version, default_params, params_schema->'properties'->'max_context_tokens' as mct, params_schema->'properties'->'max_diff_lines' as mdl from agents where slug = 'code-review';" -o json > $D/agents-code-review.pre-push.json
supabase db query --linked "select version, name from supabase_migrations.schema_migrations order by version desc limit 5;" -o json > $D/schema_migrations.pre-push.json
# Step 13 (2026-12-04T19:42:29Z): migration dry run (read). G-C: exactly 20261125120000_seed_code_review_agent.sql -> pass.
supabase db push --dry-run --linked > $D/dry-run.txt 2>&1
# Step 14 (2026-12-04T19:44:17Z): database migration, typed confirmation. Pre-apply head 20261103120000.
supabase db push --linked --yes > $D/push.txt 2>&1
supabase db query --linked "select slug, is_enabled, runtime_arn, version, default_params, params_schema->'properties'->'max_context_tokens' as mct, params_schema->'properties'->'max_diff_lines' as mdl from agents where slug = 'code-review';" -o json > $D/agents-code-review.after.json
supabase db query --linked "select version, name from supabase_migrations.schema_migrations order by version desc limit 5;" -o json > $D/schema_migrations.after.json
# -> max 900000 / default 900000, max_diff_lines max 20000, enabled, ARN unchanged; head 20261125120000
# Step 15 (2026-12-04T19:58:47Z): riel rule params (live params == step 1 backup before apply).
supabase db query --linked "update webhook_rules set params = jsonb_set(jsonb_set(params, '{static,max_context_tokens}', '900000'), '{static,max_diff_lines}', '20000') where id = '15a63a22-cd27-46c3-b87c-81b04bd8142c' and params->'static'->>'max_context_tokens' = '150000' and params->'static'->>'max_diff_lines' = '10000' returning id, params;" -o json
supabase db query --linked "select r.* from webhook_rules r where r.id = '15a63a22-cd27-46c3-b87c-81b04bd8142c';" -o json > $D/webhook-rule-review.after.json
# Step 16 (2026-12-05T01:5xZ): live verification. AC-14 met by live riel traffic after step 15 (#1434 422,284 in, #1436 275,005, #1433 167,914; all clear).
# Smoke cases: introducing commits (cases 4/5 use the table's "Introducing Commit", not the fix merges 57b248d/ca656ed).
n=0; for c in 4dbf5b2 6f7a622 7c25dd3 1438e52 bc6f4e5; do n=$((n+1))
  git push origin "$(git rev-parse $c^):refs/heads/smoke/v18-case-$n-base" "$(git rev-parse $c):refs/heads/smoke/v18-case-$n-head"
  gh pr create --draft --base smoke/v18-case-$n-base --head smoke/v18-case-$n-head --title "test(smoke): code-review v1.8 smoke case $n (#482)" --body-file "$SCRATCH/smoke-body-$n.md"
done  # -> draft PRs #565-#569 on llipe/dev-tasks-agent-fleet
# Step 16 (2026-12-26T02:56:00Z): recorded from production (operator). Riel runs exported read-only and analyzed locally (scratchpad riel_analyze.py).
supabase db query --remote --read-only "select r.id, r.created_at, r.status, r.outcome, r.error_code, r.params->>'pr_number' pr, (r.params->>'max_context_tokens')::int mct, r.result, r.metrics from runs r join agents a on a.id=r.agent_id join repositories rp on rp.id=r.repository_id where a.slug='code-review' and rp.full_name='llipe/riel' and r.created_at > '2026-11-27 14:46' order by r.created_at;" -o json
# Smoke cleanup: closed draft PRs #565-#569 (no run was created), deleted smoke/v18-case-{1..5}-{base,head}.
for p in 565 566 567 568 569; do gh pr close $p; done
git push origin $(for n in 1 2 3 4 5; do printf ':refs/heads/smoke/v18-case-%s-base :refs/heads/smoke/v18-case-%s-head ' $n $n; done)
