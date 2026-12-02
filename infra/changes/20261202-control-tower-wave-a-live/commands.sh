#!/usr/bin/env bash
# 20261202-control-tower-wave-a-live — append-only. No secret values.
# Each line is appended when its step is approved and run, with its UTC time.
set -euo pipefail
D=infra/changes/20261202-control-tower-wave-a-live/backup
