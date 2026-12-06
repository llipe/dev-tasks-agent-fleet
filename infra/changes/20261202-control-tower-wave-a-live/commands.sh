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

# Step 4 — database migration, 2026-12-05T16:31:37Z (approved: "approve step 4")
supabase db push --linked --yes > "$D/push.txt" 2>&1
supabase db query --linked --output json -f infra/changes/20261202-control-tower-wave-a-live/verify-step4.sql > "$D/verify-step4.json"
supabase db query --linked --output json -f infra/changes/20261202-control-tower-wave-a-live/verify-step4-roles.sql   # rolled back
supabase db query --linked --output json -f infra/changes/20261202-control-tower-wave-a-live/verify-step4-rls.sql

# Step 5 — prune dry run (rolled back), 2026-12-06T01:39:58Z (approved: "Step 5, prune dry run")
supabase db query --linked --output json -f infra/changes/20261202-control-tower-wave-a-live/verify-step5-prune.sql > "$D/prune-dry-run.json"
