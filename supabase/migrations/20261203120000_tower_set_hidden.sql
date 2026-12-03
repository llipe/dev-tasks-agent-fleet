-- =====================================================================
-- Agent Fleet -- Control Tower Wave B: hide and unhide an item
-- Story S-230 (#498). Spec §6.2 (hidden items), FR-28, D-58, D-60, D-73,
-- D-85.
--
-- public.tower_set_hidden(repository, kind, prd_slug, wave_key, issue_number,
-- hidden) sets (hidden = true) or clears (false) the OWN `hidden_at` of one
-- PRD, wave or issue of one repository, and bumps that repository's
-- `tower_change_markers` row, in ONE transaction, so other open pages
-- refetch (D-85). Nothing is deleted, and nothing under the item changes:
-- each item keeps its own flag, so unhiding a PRD does not unhide a wave or
-- an issue hidden on its own (D-85). The read module hides everything under
-- a hidden PRD or wave (D-60).
--
-- The item is matched INSIDE the given repository only:
--   prd    -- tower_prds by (repository_id, slug)
--   wave   -- tower_waves by key, through its PRD's (repository_id, slug)
--   issue  -- tower_issues by (repository_id, number)
-- so another repository's item is `not_found` (SN-19), and so is any item of
-- a repository removed meanwhile (SN-20). Hiding an already hidden item keeps
-- its first `hidden_at`; unhiding a visible item is a no-op. Both still
-- answer `ok` and bump the marker (idempotent, TC-230-34).
--
-- The repository row is locked FOR UPDATE first, as tower_rotate_token and
-- tower_apply_push do, so a hide and a push of one repository run one after
-- the other.
--
-- Returns jsonb { outcome }:
--   ok              -- the flag is set or cleared; the marker is bumped
--   not_found       -- no such repository, or no such item in it; no change
--   invalid_target  -- an unknown kind, or a key missing for the kind; no change
--
-- SECURITY DEFINER, executable by service_role only (#357, D-22): the
-- `/tower` Server Actions call it through the service-role client, behind
-- the panel login (S-220 D-4).
--
-- Rollback (additive, nothing else references it; hidden_at values set
-- through it stay, and the read module keeps honouring them):
--   drop function public.tower_set_hidden(uuid, text, text, text, integer, boolean);
-- Impact: none on existing data or functions. Without it the hide and
-- unhide actions answer database_error; the rest of /tower is unaffected.
-- =====================================================================

create or replace function public.tower_set_hidden(
  p_repository_id uuid,
  p_kind          text,
  p_prd_slug      text,
  p_wave_key      text,
  p_issue_number  integer,
  p_hidden        boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_id  uuid;
begin
  if p_hidden is null
     or p_kind is null
     or p_kind not in ('prd', 'wave', 'issue')
     or (p_kind in ('prd', 'wave') and p_prd_slug is null)
     or (p_kind = 'wave' and p_wave_key is null)
     or (p_kind = 'issue' and p_issue_number is null) then
    return jsonb_build_object('outcome', 'invalid_target');
  end if;

  perform 1
     from public.tower_repositories
    where id = p_repository_id
      for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if p_kind = 'prd' then
    update public.tower_prds
       set hidden_at = case when p_hidden then coalesce(hidden_at, v_now) else null end
     where repository_id = p_repository_id
       and slug = p_prd_slug
    returning id into v_id;
  elsif p_kind = 'wave' then
    update public.tower_waves w
       set hidden_at = case when p_hidden then coalesce(w.hidden_at, v_now) else null end
      from public.tower_prds p
     where p.id = w.prd_id
       and p.repository_id = p_repository_id
       and p.slug = p_prd_slug
       and w.key = p_wave_key
    returning w.id into v_id;
  else
    update public.tower_issues
       set hidden_at = case when p_hidden then coalesce(hidden_at, v_now) else null end
     where repository_id = p_repository_id
       and number = p_issue_number
    returning id into v_id;
  end if;

  if v_id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  insert into public.tower_change_markers (repository_id, seq, changed_at)
  values (p_repository_id, 1, v_now)
  on conflict (repository_id) do update
    set seq = public.tower_change_markers.seq + 1, changed_at = excluded.changed_at;

  return jsonb_build_object('outcome', 'ok');
end;
$$;

revoke execute on function public.tower_set_hidden(uuid, text, text, text, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.tower_set_hidden(uuid, text, text, text, integer, boolean)
  to service_role;
