#!/usr/bin/env bash
# Rollback for 20261204-panel-github-contents-read, newest applied step first.
# Usage: rollback.sh [--from N]   N = highest step to undo (default: highest applied step).
# Regenerated after each applied step. Applied steps: 1 (2026-12-04T15:26:11Z).
set -euo pipefail
HIGHEST_APPLIED=1
FROM=$HIGHEST_APPLIED
if [[ "${1:-}" == "--from" ]]; then FROM="${2:?--from needs a step number}"; fi
CHANGE=infra/changes/20261204-panel-github-contents-read
if (( FROM < 1 )); then echo "Nothing applied; nothing to roll back."; exit 0; fi
# Step 2 is read-only: nothing to revert.
if (( FROM >= 1 )); then
  aws iam put-role-policy --role-name panel-agentcore-invoke --policy-name invoke-runtime \
    --policy-document "file://$CHANGE/backup/inline-invoke-runtime.json"
  echo "Step 1 reverted: invoke-runtime restored from backup."
fi
