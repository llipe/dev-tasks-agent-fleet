#!/usr/bin/env bash
# Rollback for 20261227-tower-live-panel-v130, newest applied step first.
# Usage: rollback.sh [--from N]   N = highest step to undo (default: highest applied step).
# Regenerated after each applied step.
# Applied by this change: step 2 (2026-12-28T00:13Z). Step 1 was found already applied (see result.md);
# its revert is kept here because this record is the only one that covers it.
set -euo pipefail
HIGHEST_APPLIED=2
FROM=$HIGHEST_APPLIED
if [[ "${1:-}" == "--from" ]]; then FROM="${2:?--from needs a step number}"; fi
CHANGE=infra/changes/20261227-tower-live-panel-v130
PROJECT_REF=hegxeycmbmjfgzqpdiik

linked=$(cat supabase/.temp/project-ref 2>/dev/null || true)
if [[ "$linked" != "$PROJECT_REF" ]]; then
  echo "BLOCKED: Supabase CLI is linked to '${linked:-nothing}', expected $PROJECT_REF." >&2
  exit 2
fi

confirm() {
  local answer
  read -r -p "Type '$1' to continue: " answer
  [[ "$answer" == "$1" ]] || { echo "Not confirmed; stopping." >&2; exit 1; }
}

# Steps 3 and 4 are not applied. When they are, their reverts go above this line:
#   Step 3: fly deploy -a dt-agent-fleet-panel --image registry.fly.io/dt-agent-fleet-panel:deployment-01M5DMC5H4Y8V9MXCP1YESTV6Y

if (( FROM >= 2 )); then
  confirm "delete probe endpoint on prod"
  supabase db query --remote --yes \
    "delete from webhook_endpoints where id = '491a7fca-0021-4637-979e-cf7ca95cfcac' and name = 'release-gate probe (no rules)'"
  gh secret delete WEBHOOK_PROBE_TOKEN --env production
  echo "Step 2 reverted: probe endpoint deleted, environment secret removed."
fi
if (( FROM > 1 )); then echo "Stopping before step 1. Run with --from 1 to revert the tower migrations."; exit 0; fi

if (( FROM >= 1 )); then
  echo "Step 1 revert drops the tower schema, the nine tower_* tables and their functions in PRODUCTION."
  echo "It is lossless only while those tables are empty. Row counts now:"
  supabase db query --remote --read-only \
    "select (select count(*) from public.tower_repositories) as repositories, (select count(*) from public.tower_pushes) as pushes, (select count(*) from public.tower_issues) as issues, (select count(*) from public.tower_events) as events" 2>/dev/null
  confirm "revert tower on prod"
  supabase db query --remote --yes --file "$CHANGE/rollback-step-1.sql"
  supabase migration repair --linked --status reverted \
    20261203130000 20261203120000 20261201125000 20261201124000 20261201123000 \
    20261201122000 20261201121500 20261201121000 20261201120000
  echo "Step 1 reverted: tower objects dropped, nine versions marked reverted."
  echo "The panel must be on a build without Control Tower (panel-v1.2.0 or the pre-release image) before this is run."
fi
