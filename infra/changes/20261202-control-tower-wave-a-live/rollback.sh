#!/usr/bin/env bash
# 20261202-control-tower-wave-a-live — regenerated after each applied step, reverse order.
# Usage: rollback.sh [--from N]. Applied so far: step 4 (2026-12-05T16:31Z).
# Steps 1-3 and 5 are read-only and have no revert.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
C=infra/changes/20261202-control-tower-wave-a-live

FROM=4
if [[ "${1:-}" == "--from" ]]; then FROM="${2:?--from needs a step number}"; fi

if (( FROM >= 4 )); then
  echo "Reverting step 4: drops every tower_* object and its nine schema_migrations rows (destroys tower data)."
  read -r -p "Type 'revert prod' to continue: " ok
  [[ "$ok" == "revert prod" ]] || { echo "aborted"; exit 1; }
  supabase db query --linked -f "$C/revert-tower.sql"
  supabase migration list --linked   # expect head 20261125120000
fi
