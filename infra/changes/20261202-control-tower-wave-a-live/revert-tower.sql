-- 20261202-control-tower-wave-a-live — revert of step 4 (Wave A tower migrations).
-- Drops every object created by supabase/migrations/2026120112*.sql and their
-- schema_migrations rows. Destroys all tower data. Run only via rollback.sh.
begin;
select cron.unschedule(jobid) from cron.job where jobname = 'tower-prune';
drop function if exists public.tower_apply_push, public.tower_ingest_context,
  public.tower_read_context, public.tower_record_rejection, public.tower_rotate_token;
drop table if exists public.tower_observations, public.tower_events, public.tower_issues,
  public.tower_waves, public.tower_prds, public.tower_pushes, public.tower_tokens,
  public.tower_change_markers, public.tower_repositories cascade;
drop schema if exists tower cascade;
delete from supabase_migrations.schema_migrations
 where version in ('20261201120000','20261201121000','20261201121500','20261201122000',
                   '20261201123000','20261201124000','20261201125000');
commit;
