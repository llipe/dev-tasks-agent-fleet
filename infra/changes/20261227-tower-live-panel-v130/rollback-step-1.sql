-- Revert of the nine Control Tower migrations (20261201120000 … 20261203130000).
-- Run only through rollback.sh, which asks for a typed confirmation first.
-- LOSSLESS ONLY WHILE THE TOWER TABLES ARE EMPTY. Export them first otherwise.
begin;

-- 20261203130000_tower_realtime
do $$
begin
  if exists (select 1 from pg_publication_tables
             where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tower_change_markers') then
    alter publication supabase_realtime drop table public.tower_change_markers;
  end if;
end $$;

-- 20261201124000_tower_prune
select cron.unschedule('tower-prune') where exists (select 1 from cron.job where jobname = 'tower-prune');

-- public entry points
drop function if exists public.tower_apply_push(uuid, jsonb);
drop function if exists public.tower_ingest_context(uuid);
drop function if exists public.tower_read_context(uuid, timestamptz);
drop function if exists public.tower_record_rejection(uuid, text, uuid, text);
drop function if exists public.tower_rotate_token(uuid, text, bytea);
drop function if exists public.tower_set_hidden(uuid, text, text, text, integer, boolean);

-- tables, children first
drop table if exists public.tower_change_markers cascade;
drop table if exists public.tower_observations cascade;
drop table if exists public.tower_events cascade;
drop table if exists public.tower_issues cascade;
drop table if exists public.tower_waves cascade;
drop table if exists public.tower_prds cascade;
drop table if exists public.tower_pushes cascade;
drop table if exists public.tower_tokens cascade;
drop table if exists public.tower_repositories cascade;

-- tower.config, tower.prune(), tower.cells_valid(), tower.config_int(), tower.apply_*()
drop schema if exists tower cascade;

commit;
