-- =====================================================================
-- Agent Fleet -- Control Tower Wave A: retention, tower.prune() and its job
-- Story S-224 (#492). Spec §5.3, PRD FR-13 / AC-19. Decisions D-15, D-36,
-- D-37, D-45, D-59, D-64, D-67, D-68, D-74.
--
-- tower.prune() keeps the summary and prunes the raw data:
--   1. an issue whose shipped_at is more than event_retention_days old loses
--      its tower_events (placed or held) and its tower_observations, and gets
--      summary_final_at = now(), which freezes it (D-15, D-59). Its summary
--      columns, steps and every other column are left as they are;
--   2. a wave-level event (no issue_number) goes when the wave it names
--      (prd_slug + wave_key) shipped more than event_retention_days ago;
--   3. an event still unplaced more than unplaced_event_days after its
--      received_at is deleted, whether its item never appeared or not
--      (D-37, D-64);
--   4. a tower_pushes row is deleted when its received_at is more than
--      push_retention_days + 1 day old, whatever its outcome (D-74; this
--      supersedes spec §5.3's second, unqualified "older than
--      push_retention_days").
-- Summaries, PRDs, waves, issues and repositories are never deleted.
--
-- Every age comparison is strict (D-45): an item exactly at a boundary is
-- kept. The predicate is ship time, not created_at, so this is a new function
-- and not a copy of webhook.prune_deliveries() (C6). The settings are read
-- through tower.config_int(), so a missing, empty or non-numeric value falls
-- back to its default and can never make the prune delete everything (D-67);
-- changing tower.config changes the next run with no migration.
--
-- Times: now() is the run's transaction start, so every row in one run is
-- measured against one instant, and summary_final_at is that instant. Day
-- arithmetic runs in UTC (as tower_apply_push), so a day is always 24 hours.
--
-- Serialization (D-59, D-68): tower_apply_push holds its repository row FOR
-- UPDATE for the whole push and checks summary_final_at under that lock. The
-- prune takes the same lock, in id order, on every repository it is about to
-- change before changing anything, so a push in flight finishes first and a
-- push that follows sees the issue final. Only those repositories are
-- touched; one whose candidates appear after the lock waits for the next run.
-- A run with nothing to do locks nothing.
--
-- Idempotent: a second run at the same instant deletes nothing and finalizes
-- nothing (summary_final_at is set only where it is null). Not batched: the
-- tower tables are small (one org's dev-tasks activity), and one run must
-- leave nothing behind for the "twice changes nothing" property.
--
-- Returns jsonb counts of what this run did: { pushes, issue_events,
-- observations, issues_finalized, wave_events, unplaced_events }.
--
-- SECURITY DEFINER with a fixed search_path and schema-qualified names, as
-- public.tower_rotate_token and public.tower_apply_push; executable by its
-- owner (the pg_cron job runs as postgres) and service_role only (#357).
--
-- Rollback (no data is restored by rollback):
--   select cron.unschedule('tower-prune');
--   drop function tower.prune();
-- =====================================================================

create or replace function tower.prune()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  v_event_cutoff    timestamptz := now() - make_interval(days => tower.config_int('event_retention_days'));
  v_unplaced_cutoff timestamptz := now() - make_interval(days => tower.config_int('unplaced_event_days'));
  v_push_cutoff     timestamptz := now() - make_interval(days => tower.config_int('push_retention_days') + 1);
  v_repos           uuid[];
  v_issues          uuid[];
  v_observations    integer;
  v_issue_events    integer;
  v_finalized       integer;
  v_wave_events     integer;
  v_unplaced        integer;
  v_pushes          integer;
begin
  -- Lock, in id order, every repository this run will change (D-68).
  select coalesce(array_agg(l.id order by l.id), '{}')
    into v_repos
    from (select r.id
            from public.tower_repositories r
           where exists (
                   select 1
                     from public.tower_issues i
                    where i.repository_id = r.id
                      and i.shipped_at < v_event_cutoff
                      and (i.summary_final_at is null
                           or exists (select 1 from public.tower_observations o
                                       where o.issue_id = i.id)
                           or exists (select 1 from public.tower_events e
                                       where e.repository_id = i.repository_id
                                         and e.issue_number = i.number)))
              or exists (
                   select 1
                     from public.tower_events e
                     join public.tower_prds p
                       on p.repository_id = e.repository_id and p.slug = e.prd_slug
                     join public.tower_waves w
                       on w.prd_id = p.id and w.key = e.wave_key
                    where e.repository_id = r.id
                      and e.issue_number is null
                      and w.shipped_at < v_event_cutoff)
              or exists (
                   select 1
                     from public.tower_events e
                    where e.repository_id = r.id
                      and not e.placed
                      and e.received_at < v_unplaced_cutoff)
           order by r.id
             for update of r) l;

  -- 1. Issues shipped before the cutoff: raw data out, summary frozen.
  select coalesce(array_agg(i.id), '{}')
    into v_issues
    from public.tower_issues i
   where i.repository_id = any (v_repos)
     and i.shipped_at < v_event_cutoff;

  delete from public.tower_observations o
   where o.issue_id = any (v_issues);
  get diagnostics v_observations = row_count;

  delete from public.tower_events e
   using public.tower_issues i
   where i.id = any (v_issues)
     and e.repository_id = i.repository_id
     and e.issue_number = i.number;
  get diagnostics v_issue_events = row_count;

  update public.tower_issues i
     set summary_final_at = now()
   where i.id = any (v_issues)
     and i.summary_final_at is null;
  get diagnostics v_finalized = row_count;

  -- 2. Wave-level events of waves shipped before the cutoff.
  delete from public.tower_events e
   using public.tower_prds p, public.tower_waves w
   where e.repository_id = any (v_repos)
     and e.issue_number is null
     and p.repository_id = e.repository_id
     and p.slug = e.prd_slug
     and w.prd_id = p.id
     and w.key = e.wave_key
     and w.shipped_at < v_event_cutoff;
  get diagnostics v_wave_events = row_count;

  -- 3. Events still unplaced after unplaced_event_days (D-37, D-64).
  delete from public.tower_events e
   where e.repository_id = any (v_repos)
     and not e.placed
     and e.received_at < v_unplaced_cutoff;
  get diagnostics v_unplaced = row_count;

  -- 4. Push records past push_retention_days + 1 day (D-74). Only ever
  -- inserted by a push, never read for tower data, so no lock is needed.
  delete from public.tower_pushes p
   where p.received_at < v_push_cutoff;
  get diagnostics v_pushes = row_count;

  return jsonb_build_object(
    'pushes',           v_pushes,
    'issue_events',     v_issue_events,
    'observations',     v_observations,
    'issues_finalized', v_finalized,
    'wave_events',      v_wave_events,
    'unplaced_events',  v_unplaced);
end;
$$;

revoke execute on function tower.prune() from public, anon, authenticated;
grant execute on function tower.prune() to service_role;

-- ---------------------------------------------------------------------
-- Daily at 03:37 UTC (spec §5.3), off the hour and twenty minutes after
-- webhook-prune-deliveries (03:17). Registration follows that job's style
-- (20261019182000_webhook_prune.sql): unschedule a previous registration in a
-- do block, then a top-level select.
-- ---------------------------------------------------------------------
do $$
begin
  perform cron.unschedule('tower-prune')
   where exists (select 1 from cron.job where jobname = 'tower-prune');
exception when others then
  null;
end $$;

select cron.schedule('tower-prune', '37 3 * * *', $$select tower.prune()$$);
