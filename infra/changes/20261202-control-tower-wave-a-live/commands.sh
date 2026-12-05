#!/usr/bin/env bash
# 20261202-control-tower-wave-a-live — append-only. No secret values.
# Each line is appended when its step is approved and run, with its UTC time.
set -euo pipefail
D=infra/changes/20261202-control-tower-wave-a-live/backup

# Step 2 — backup (read), 2026-12-04 UTC
supabase db dump --linked --schema public -f "$D/schema.before.sql"
supabase db query --linked --output json "select version, name from supabase_migrations.schema_migrations order by version" > "$D/schema_migrations.before.json"
supabase db query --linked --output json "select schemaname, tablename from pg_publication_tables where pubname='supabase_realtime' order by 1,2" > "$D/publication.before.json"

# Step 3 — dry run (read), 2026-12-05 UTC
git diff --quiet c0ea0c6 -- supabase/migrations
supabase db push --dry-run --linked > "$D/dry-run.txt" 2>&1
