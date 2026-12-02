-- =====================================================================
-- Agent Fleet -- Control Tower Wave A: the ingest route's two functions
-- Story S-223 (#491). Spec §6.1 (order of checks, responses), §6.1.1
-- (push_retention_days), §7, §8.1 step 2, §12. Decisions D-33, D-35, D-38,
-- D-61, D-66, D-71, D-74, D-76.
--
-- public.tower_ingest_context(repository_id)
--   The repository's lowercase full_name, for the 403 comparison (D-50), and
--   tower.config_int('push_retention_days'), which the route passes to the
--   validator (D-61, D-71). tower.* is not reachable through PostgREST
--   (S-219), so the value is read through this function. Returns jsonb
--     { outcome: 'ok', full_name, push_retention_days }
--   or { outcome: 'unknown_repository' } when the repository is gone, which
--   the route answers with the fixed 401 body (D-76). Read-only.
--
-- public.tower_record_rejection(repository_id, outcome, push_id, kind)
--   Records one refusal after the token check (403, 413, 422) in ONE
--   transaction: a tower_pushes row with the outcome, push_id and kind (null
--   when unreadable; a kind other than snapshot/event is stored as null), and
--   last_received_at / last_push_outcome on the repository. It never sets
--   last_accepted_at and never touches PRDs, waves, issues, events,
--   observations or the change marker (D-33, D-35, D-38). The repository row
--   is locked FOR UPDATE, as tower_apply_push does, so a rejection and an
--   apply for one repository are serialized and last_received_at follows the
--   order they were received. Returns jsonb
--     { outcome: 'recorded' } or { outcome: 'unknown_repository' }
--   and records nothing in the second case (D-76). An outcome that is not one
--   of the three rejected_* values is an error (22023), so a caller bug can
--   never write an `accepted` row that would claim a push_id (D-33).
--
-- Both are SECURITY DEFINER with a fixed search_path and schema-qualified
-- names, as public.tower_rotate_token (S-220) and public.tower_apply_push
-- (S-222); executable by service_role only (#357).
--
-- Rollback (additive; nothing else references these functions):
--   drop function public.tower_record_rejection(uuid, text, uuid, text);
--   drop function public.tower_ingest_context(uuid);
-- =====================================================================

create or replace function public.tower_ingest_context(p_repository_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_full_name text;
begin
  select r.full_name into v_full_name
    from public.tower_repositories r
   where r.id = p_repository_id;
  if not found then
    return jsonb_build_object('outcome', 'unknown_repository');
  end if;
  return jsonb_build_object(
    'outcome', 'ok',
    'full_name', v_full_name,
    'push_retention_days', tower.config_int('push_retention_days')
  );
end;
$$;

create or replace function public.tower_record_rejection(
  p_repository_id uuid,
  p_outcome       text,
  p_push_id       uuid,
  p_kind          text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz;
begin
  if p_outcome is null
     or p_outcome not in ('rejected_payload', 'rejected_size', 'rejected_repository') then
    raise exception 'tower_record_rejection: not a rejection outcome'
      using errcode = '22023';
  end if;

  perform 1 from public.tower_repositories where id = p_repository_id for update;
  if not found then
    return jsonb_build_object('outcome', 'unknown_repository');
  end if;

  v_now := clock_timestamp();
  insert into public.tower_pushes (repository_id, push_id, kind, outcome, received_at)
  values (p_repository_id,
          p_push_id,
          case when p_kind in ('snapshot', 'event') then p_kind end,
          p_outcome,
          v_now);

  update public.tower_repositories
     set last_received_at = v_now, last_push_outcome = p_outcome
   where id = p_repository_id;

  return jsonb_build_object('outcome', 'recorded');
end;
$$;

revoke execute on function public.tower_ingest_context(uuid) from public, anon, authenticated;
grant execute on function public.tower_ingest_context(uuid) to service_role;

revoke execute on function public.tower_record_rejection(uuid, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.tower_record_rejection(uuid, text, uuid, text) to service_role;
