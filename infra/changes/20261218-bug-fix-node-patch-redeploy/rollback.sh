#!/usr/bin/env bash
# Regenerated after each applied step; reverts in reverse order. Usage: rollback.sh [--from N]
set -euo pipefail
FROM=99
if [[ "${1:-}" == "--from" ]]; then FROM="${2:?step number}"; fi
# Step 1 — redeploy the v8 source (256e9ef, image 2d0f0a94), then restore the working tree.
if [[ "$FROM" -ge 1 ]]; then
  git checkout 256e9ef -- agents/bug-fix
  (cd agents/bug-fix && agentcore deploy -y)
  git checkout HEAD -- agents/bug-fix
fi
