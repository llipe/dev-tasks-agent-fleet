-- =====================================================================
-- Agent Fleet -- Control Tower Wave A: tower.config
-- Story S-219 (#487). Spec §5.3 (`tower.config`). Settings live in a
-- key/value table like webhook.config (a table rather than custom GUCs: the
-- Supabase migration role cannot ALTER DATABASE SET app.*).
--
--   stale_threshold_hours -- panel-wide stale default; a repository's own
--                            stale_threshold_hours overrides it (D-29)
--   event_retention_days  -- raw events and observations of a shipped issue
--                            are pruned after this many days (D-15)
--   push_retention_days   -- push records are kept this many days plus one,
--                            and older sent_at values are refused (D-61, D-74)
--   default_window_days   -- shipped items stay in the default view this long (D-15)
--   unplaced_event_days   -- an event whose item never appears is pruned
--                            after this many days (D-37)
--
-- ACCESS MODEL: service_role only. Nothing in the `tower` schema is reachable
-- through PostgREST (which exposes `public` only); a later story that needs a
-- value in the panel reads it through its own service_role-only function.
--
-- Rollback:
--   drop function tower.config_int(text);
--   drop table tower.config;
-- =====================================================================

create table tower.config (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);
revoke all on tower.config from public, anon, authenticated;
grant select, insert, update on tower.config to service_role;

insert into tower.config (key, value) values
  ('stale_threshold_hours', '24'),
  ('event_retention_days',  '90'),
  ('push_retention_days',   '30'),
  ('default_window_days',   '14'),
  ('unplaced_event_days',   '30')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- tower.config_int(key): the setting as an integer. A value that is missing,
-- empty, not a whole number, below 1, or over five digits falls back to the
-- key's default, so a bad setting can never make the prune delete everything
-- or mark every repository stale (D-67). An unknown key is an error, so a
-- typo in a caller fails loudly instead of reading a silent default.
-- ---------------------------------------------------------------------
create or replace function tower.config_int(p_key text)
returns integer
language plpgsql
stable
set search_path = tower, pg_temp
as $$
declare
  v_default integer := case p_key
    when 'stale_threshold_hours' then 24
    when 'event_retention_days'  then 90
    when 'push_retention_days'   then 30
    when 'default_window_days'   then 14
    when 'unplaced_event_days'   then 30
  end;
  v text;
begin
  if v_default is null then
    raise exception 'unknown tower setting: %', p_key using errcode = '22023';
  end if;
  select value into v from tower.config where key = p_key;
  if v is null or v !~ '^[0-9]{1,5}$' or v::integer < 1 then
    return v_default;
  end if;
  return v::integer;
end $$;

revoke execute on function tower.config_int(text) from public, anon, authenticated;
grant execute on function tower.config_int(text) to service_role;
