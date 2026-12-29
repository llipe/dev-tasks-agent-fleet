#!/usr/bin/env bash
# Append-only record for 20261218-bug-fix-node-patch-redeploy. No secrets.
set -euo pipefail
# Discovery — 2026-12-18T13:50Z (read-only), from main @ 187ed88
aws sts get-caller-identity --output json   # 755641879575 root
aws bedrock-agentcore-control get-agent-runtime --region us-east-1 --agent-runtime-id bugfix_bug_fix-BiuPsdGSPK --output json > backup/runtime.before.json   # v8 READY, image 2d0f0a94
git diff --stat 6244473 origin/main -- agents/bug-fix   # signal_backstop.py docstring only
(cd agents/bug-fix && agentcore deploy --diff -y)   # image 2d0f0a94 -> fc55f4e1 only
aws ecr describe-images --region us-east-1 --repository-name bugfix/bug_fix   # 7 images; v8 2d0f0a94 present (449741613 bytes)
gh api repos/llipe/riel/contents/.nvmrc   # 24.24.0
gh api repos/llipe/riel/contents/package.json   # engines.node ">=24.21.0 <25", pnpm@10.34.10
gh api repos/llipe/riel/contents/.npmrc   # engine-strict=true
gh issue view 1494 -R llipe/riel --json state,closedByPullRequestsReferences,comments   # OPEN, no PR, 0 comments
# Step 1 — redeploy — 2026-12-29T13:27:17Z..13:29:54Z (runtime v8 -> v9), from main @ 187ed88
aws sts get-caller-identity --query '[Account,Arn]' --output text   # pre-apply: 755641879575 root
aws bedrock-agentcore-control get-agent-runtime --region us-east-1 --agent-runtime-id bugfix_bug_fix-BiuPsdGSPK   # pre-apply: v8 READY, image 2d0f0a94 (matches backup)
(cd agents/bug-fix && agentcore deploy -y)
aws bedrock-agentcore-control get-agent-runtime --region us-east-1 --agent-runtime-id bugfix_bug_fix-BiuPsdGSPK --output json > backup/runtime.after.json   # v9 READY, image fc55f4e1, role and env unchanged
# Step 2 — @llipe `/bugfix` on llipe/riel#1494 (14:19:38Z) — run 27dba8bd-0bd9-4bac-949e-84fdbde0ba1f, 14:19:44Z..14:20:44Z
aws logs filter-log-events --region us-east-1 --log-group-name /aws/bedrock-agentcore/runtimes/bugfix_bug_fix-BiuPsdGSPK-DEFAULT --start-time 1798553940000   # 2026-12-29T14:19:00Z; invoke 14:19:44Z, task 60.42s
supabase projects list   # first attempt: wrong identity (riel org only); @llipe re-logged in from their own terminal
supabase db query --remote --read-only "select * from runs where id='27dba8bd-…';" > backup/run-step2.json
supabase db query --remote --read-only "select * from run_steps where run_id='27dba8bd-…' order by 1;" > backup/run-step2-steps.json
supabase db query --remote --read-only "select * from run_events where run_id='27dba8bd-…' order by 1;" > backup/run-step2-events.json
gh api repos/llipe/riel/issues/1494/comments > backup/issue-1494-comments.json   # leak scan over backup/: 0
# Step 3 — records — commit on chore/510-bug-fix-node-patch-redeploy, push, draft PR (never merged)
