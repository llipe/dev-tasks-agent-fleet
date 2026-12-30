#!/usr/bin/env bash
# Rollback for 20261227-tower-live-panel-v130, newest applied step first.
# Usage: rollback.sh [--from N]   N = highest step to undo (default: highest applied step).
# Regenerated after each applied step.
# Applied by this change: step 2 (2026-12-28T00:13Z) and the step 4 proof data (2026-12-30).
# Step 4 left one registered repository (llipe/riel), its token and fixture rows on the live tower tables.
# Applied by this change, continued: Step 3 (panel-v1.3.0, Fly v21, 2026-12-30T13:21Z) was
# deployed by the release workflow after the operator cut the tag; its revert is here. Step 1 was found already applied (see result.md);
# its revert is kept here because this record is the only one that covers it.
set -euo pipefail
HIGHEST_APPLIED=4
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

if (( FROM >= 4 )); then
  echo "Step 4 revert deletes the proof repository llipe/riel from the PRODUCTION tower tables."
  echo "Its token, pushes, PRD, waves, issues, events and observations go with it (on delete cascade)."
  confirm "delete tower proof repository on prod"
  supabase db query --remote --yes \
    "delete from tower_repositories where id = 'd7cd8fd0-4d00-4e71-9f37-5aa703aa90c2' and full_name = 'llipe/riel'"
  echo "Step 4 reverted: the tower tables hold no proof data. Steps 4d to 4f were read-only and need no revert."
fi
if (( FROM > 3 )); then echo "Stopping before step 3. Run with --from 3 to roll the panel back to v20."; exit 0; fi

if (( FROM >= 3 )); then
  echo "Step 3 revert redeploys Fly release v20's image to dt-agent-fleet-panel (PRODUCTION panel)."
  echo "Containment while deciding (not run here): fly ips release 137.66.51.207 -a dt-agent-fleet-panel"
  confirm "roll back panel to v20"
  fly deploy -a dt-agent-fleet-panel \
    --image registry.fly.io/dt-agent-fleet-panel:deployment-01M5DMC5H4Y8V9MXCP1YESTV6Y
  echo "Step 3 reverted: panel is on the v20 image. The tag and GitHub Release panel-v1.3.0 are left in place (operator's call)."
fi
if (( FROM > 2 )); then echo "Stopping before step 2. Run with --from 2 to remove the probe endpoint and secret."; exit 0; fi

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
