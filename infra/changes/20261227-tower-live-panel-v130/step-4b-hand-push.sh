#!/usr/bin/env bash
# Step 4b of 20261227-tower-live-panel-v130: hand-made tower pushes against the live panel.
# Follows docs/runbooks/control-tower.md, section 3. Prints status codes and response bodies only.
# The tower token is never printed, never put on a command line and never written by this script.
#
# Usage:
#   step-4b-hand-push.sh --unauthorized-only   # the synthetic-token check only; needs no real token
#   step-4b-hand-push.sh                       # all four pushes; asks for the token without echo
#   TOWER_TOKEN_FILE=<path> step-4b-hand-push.sh   # all four pushes; token read from a file (mode 600)
set -euo pipefail

PANEL='https://dt-agent-fleet-panel.fly.dev'
REPO='llipe/riel'
REF=origin/main
FIX=panel/tests/fixtures/tower
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"; unset TOWER_TOKEN' EXIT

stamp() { # stamp <fixture> <out>: the fixture for $REPO with a new push_id and sent_at = now
  git show "$REF:$FIX/$1" |
    jq --arg repo "$REPO" \
       --arg id "$(node -e 'console.log(require("crypto").randomUUID())')" \
       --arg now "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
       '.repository = $repo | .push_id = $id | .sent_at = $now' > "$2"
}

push() { # push <label> <file> <token>: POST it; print the label, the status and the response body
  local body status
  body=$(mktemp "$WORK/resp.XXXXXX")
  status=$(printf 'Authorization: Bearer %s\n' "$3" |
    curl -sS -o "$body" -w '%{http_code}' -X POST "$PANEL/api/tower/ingest" \
      -H @- -H 'Content-Type: application/json' --data-binary @"$2")
  printf '%-34s HTTP %s  %s\n' "$1" "$status" "$(head -c 300 "$body")"
}

# SYNTHETIC token for the 401 check: well-formed, never issued by any panel.
SYNTHETIC_TOKEN="twr_aaaaaaaaaaaa.$(printf 'A%.0s' {1..43})"

stamp valid-snapshot.json "$WORK/snapshot.json"
stamp valid-event-step-result.json "$WORK/event.json"
date -u +'started %Y-%m-%dT%H:%M:%SZ'

if [[ "${1:-}" == "--unauthorized-only" ]]; then
  push 'snapshot, synthetic token (401)' "$WORK/snapshot.json" "$SYNTHETIC_TOKEN"
  exit 0
fi

if [[ -n "${TOWER_TOKEN_FILE:-}" ]]; then
  TOWER_TOKEN=$(tr -d '[:space:]' < "$TOWER_TOKEN_FILE")
else
  read -rs -p 'Tower token (not echoed): ' TOWER_TOKEN; echo
fi
[[ "$TOWER_TOKEN" == twr_* ]] || { echo 'BLOCKED: that does not look like a tower token (twr_…). Nothing was sent.' >&2; exit 2; }

push 'snapshot (expect 202, placed 0)'   "$WORK/snapshot.json" "$TOWER_TOKEN"
push 'event (expect 202, placed 1)'      "$WORK/event.json"    "$TOWER_TOKEN"
push 'snapshot again (expect 200)'       "$WORK/snapshot.json" "$TOWER_TOKEN"
push 'snapshot, synthetic token (401)'   "$WORK/snapshot.json" "$SYNTHETIC_TOKEN"
