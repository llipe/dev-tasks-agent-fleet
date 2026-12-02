-- =====================================================================
-- Agent Fleet -- Control Tower Wave A: atomic token rotation
-- Story S-220 (#488). Spec §5.1 ("rotation inserts the new row and sets
-- revoked_at on the old one in one statement"), S-220-AC-5, D-11, D-51.
--
-- public.tower_rotate_token(repository, public_id, secret_hash) revokes the
-- repository's active token and inserts the new one in ONE transaction, so a
-- failed insert leaves the old token active (the CLI is never locked out) and
-- two concurrent rotations never leave two active tokens. Only the public id
-- and the SHA-256 of the secret are passed in; the plain token never reaches
-- the database.
--
-- Order inside: the repository row is locked FOR UPDATE, so rotations of one
-- repository run one after the other; then the old row is revoked BEFORE the
-- new one is inserted, because uq_tower_tokens_one_active is a partial unique
-- index and cannot be deferred.
--
-- Returns jsonb { outcome, token_id }:
--   ok         -- the new token is the only active one; token_id is its id
--   not_found  -- no such repository (removed mid-operation, D-76); no change
--   conflict   -- another token became active in between; no change
-- Any other error (a duplicate public_id, a bad hash length) is raised, and
-- the whole call rolls back: the old token stays active.
--
-- SECURITY DEFINER, executable by service_role only (#357, D-22).
--
-- Rollback (additive, nothing else references it):
--   drop function public.tower_rotate_token(uuid, text, bytea);
-- =====================================================================

create or replace function public.tower_rotate_token(
  p_repository_id uuid,
  p_public_id     text,
  p_secret_hash   bytea
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_token_id   uuid;
  v_constraint text;
begin
  perform 1
     from public.tower_repositories
    where id = p_repository_id
      for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found', 'token_id', null);
  end if;

  -- One block, so a handled conflict rolls back the revoke as well.
  begin
    update public.tower_tokens
       set revoked_at = now()
     where repository_id = p_repository_id
       and revoked_at is null;

    insert into public.tower_tokens (repository_id, public_id, secret_hash)
    values (p_repository_id, p_public_id, p_secret_hash)
    returning id into v_token_id;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'uq_tower_tokens_one_active' then
      return jsonb_build_object('outcome', 'conflict', 'token_id', null);
    end if;
    raise;
  end;

  return jsonb_build_object('outcome', 'ok', 'token_id', v_token_id);
end;
$$;

revoke execute on function public.tower_rotate_token(uuid, text, bytea)
  from public, anon, authenticated;
grant execute on function public.tower_rotate_token(uuid, text, bytea) to service_role;
