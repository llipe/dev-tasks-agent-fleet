-- =====================================================================
-- Agent Fleet -- Control Tower Wave A: the read contract's context function
-- Story S-225 (#493). Spec §6.2 (RepositorySummary), §8.3 (staleness), §11
-- (reads). Decisions D-29, D-35, D-37, D-44, D-45, D-67, D-71.
--
-- public.tower_read_context(repository_id, now)
--   Read-only. Returns jsonb
--     { stale_threshold_hours, default_window_days,
--       repositories: [ { repository_id, held_events,
--                         pushes_accepted_last_day, pushes_rejected_last_day,
--                         rejected_since } ] }
--   for every tower repository, or for the one given (an unknown id gives an
--   empty list). The two settings are tower.config_int() values, with its
--   fallback for a value that is not a usable number (D-67); tower.* is not
--   reachable through PostgREST, so the panel reads them here, as
--   tower_ingest_context does for push_retention_days (D-71).
--
--   held_events              unplaced tower_events of the repository (D-37)
--   pushes_*_last_day        tower_pushes received at or after now - 24 hours
--                            (boundary inside, D-45): `accepted`, and the
--                            three rejected_* outcomes; duplicates in neither
--   rejected_since           the earliest rejected_* push received after the
--                            repository's last_accepted_at (any, when it never
--                            had an accepted push); null when none (D-35)
--
--   Aggregated here rather than paged to the panel: a hostile sender can
--   leave thousands of push rows a day, and these are counts (spec §11).
--   Everything else the read contract decides -- scope, hidden items,
--   rollups, staleness -- is done by panel/lib/tower/read.ts over rows (D-44).
--
--   p_now is the request's clock, so the counts match the `now` the read
--   module is given; the function itself never reads the clock.
--
-- SECURITY DEFINER with a fixed search_path and schema-qualified names, as
-- the other public.tower_* functions; executable by service_role only (#357).
--
-- Rollback (additive; nothing else references this function):
--   drop function public.tower_read_context(uuid, timestamptz);
-- =====================================================================

create or replace function public.tower_read_context(
  p_repository_id uuid,
  p_now           timestamptz
)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'stale_threshold_hours', tower.config_int('stale_threshold_hours'),
    'default_window_days',   tower.config_int('default_window_days'),
    'repositories', coalesce((
      select jsonb_agg(jsonb_build_object(
               'repository_id', r.id,
               'held_events', (
                 select count(*)
                   from public.tower_events e
                  where e.repository_id = r.id and not e.placed),
               'pushes_accepted_last_day', (
                 select count(*)
                   from public.tower_pushes p
                  where p.repository_id = r.id
                    and p.outcome = 'accepted'
                    and p.received_at >= p_now - interval '24 hours'),
               'pushes_rejected_last_day', (
                 select count(*)
                   from public.tower_pushes p
                  where p.repository_id = r.id
                    and p.outcome in ('rejected_payload', 'rejected_size', 'rejected_repository')
                    and p.received_at >= p_now - interval '24 hours'),
               'rejected_since', (
                 select to_jsonb(min(p.received_at))
                   from public.tower_pushes p
                  where p.repository_id = r.id
                    and p.outcome in ('rejected_payload', 'rejected_size', 'rejected_repository')
                    and (r.last_accepted_at is null or p.received_at > r.last_accepted_at)))
             order by r.full_name)
        from public.tower_repositories r
       where p_repository_id is null or r.id = p_repository_id),
      '[]'::jsonb))
$$;

revoke execute on function public.tower_read_context(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.tower_read_context(uuid, timestamptz) to service_role;
