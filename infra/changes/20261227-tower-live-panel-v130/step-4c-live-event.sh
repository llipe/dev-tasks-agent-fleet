#!/usr/bin/env bash
# Step 4c of 20261227-tower-live-panel-v130: one more tower event, sent while the operator watches /tower.
# Reports issue 912's "Coverage gate" step as passed. Expect HTTP 202 with placed_events 1, and the
# issue row on /tower to change without a reload. The token is never printed or put on a command line.
set -euo pipefail
PANEL='https://dt-agent-fleet-panel.fly.dev'
REPO='llipe/riel'
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"; unset TOWER_TOKEN' EXIT
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)

git show origin/main:panel/tests/fixtures/tower/valid-event-step-result.json |
  jq --arg repo "$REPO" --arg now "$NOW" \
     --arg id "$(node -e 'console.log(require("crypto").randomUUID())')" \
     '.repository = $repo | .push_id = $id | .sent_at = $now
      | .event.step = "coverage_gate" | .event.result = "passed" | .event.observed_at = $now
      | .event.evidence.ref = "coverage"' > "$WORK/event.json"

read -rs -p 'Tower token (not echoed): ' TOWER_TOKEN; echo
[[ "$TOWER_TOKEN" == twr_* ]] || { echo 'BLOCKED: that does not look like a tower token (twr_…). Nothing was sent.' >&2; exit 2; }

status=$(printf 'Authorization: Bearer %s\n' "$TOWER_TOKEN" |
  curl -sS -o "$WORK/resp" -w '%{http_code}' -X POST "$PANEL/api/tower/ingest" \
    -H @- -H 'Content-Type: application/json' --data-binary @"$WORK/event.json")
printf 'event 912 coverage_gate passed, sent %s   HTTP %s  %s\n' "$NOW" "$status" "$(head -c 300 "$WORK/resp")"
