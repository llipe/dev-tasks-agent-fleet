-- =====================================================================
-- Control Tower — publish the change marker for Realtime (S-232, #500)
-- =====================================================================
-- Adds `public.tower_change_markers` to the `supabase_realtime` publication,
-- and no other tower table (D-24, spec §5.4, §9). A marker row holds only a
-- repository id, a counter and a time: `tower_apply_push` bumps it on each
-- accepted push (never on a rejected one, D-81) and `tower_set_hidden` on
-- each hide or unhide (D-85). The panel's stream route
-- (`GET /api/tower/stream`) subscribes with the service role, which RLS
-- (deny-all, no policy) does not limit, and relays only the repository name
-- and the counter to the logged-in page; the anon key receives nothing.
--
-- Idempotent: the table is added only when the publication does not list it
-- yet, so a project where it was added by hand applies this cleanly.
--
-- Impact: none on existing data or other tables (`run_events` and `runs` stay
-- published). Without this migration Realtime refuses the stream's
-- postgres_changes subscription, so `GET /api/tower/stream` answers 503 and
-- the page shows "Live updates paused" and polls every 30 seconds (S-234
-- DR-1; tested by panel/tests/integration/tower-rollout-order.test.ts). Apply
-- it before the Wave B panel deploy.
--
-- Rollback (safe; the page shows "Live updates paused" and polls):
--   alter publication supabase_realtime drop table public.tower_change_markers;
-- =====================================================================

do $$
begin
  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'tower_change_markers'
  ) then
    alter publication supabase_realtime add table public.tower_change_markers;
  end if;
end $$;
