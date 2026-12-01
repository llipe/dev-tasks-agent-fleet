-- =====================================================================
-- Agent Fleet -- Control Tower Wave A: tower_apply_push
-- Story S-222 (#490). Spec §8.1 (the seven steps), §8.2 (merge rule), §8.3
-- (apply-time summaries), §5.1-§5.3. Decisions D-21, D-25, D-33-D-37, D-42,
-- D-43, D-46, D-49, D-58, D-59, D-62, D-63, D-68, D-72, D-76. D-32 is
-- superseded by D-58: no snapshot ever removes or hides anything.
--
-- public.tower_apply_push(repository_id, push) applies ONE push that the
-- ingest route (S-223) has already authenticated and validated against
-- contract version 1 (panel/lib/tower/contract.ts): unknown fields dropped,
-- cells completed with `reason`/`evidence` null, omitted optional fields
-- absent, explicit nulls kept. The repository id comes from the token, never
-- from the payload; the payload's `repository` is not read here.
--
-- One call is one transaction. In order:
--   1. lock the tower_repositories row FOR UPDATE, so two pushes for one
--      repository apply one after the other (D-68);
--   2. a repository that is gone returns `unknown_repository` and writes
--      nothing (D-76). The push is recorded as `accepted` under the partial
--      unique index; if an accepted row with this push_id already exists the
--      insert does nothing and the call records a `duplicate` row instead,
--      sets last_received_at / last_push_outcome and returns `duplicate`
--      without touching tower data (D-25, D-33, D-35);
--   3. snapshot: upserts PRDs, waves and issues by natural key, skipping
--      issues whose summary is final (D-59); merges cells (newest observed_at
--      wins, a tie keeps the stored cell) and scalars (by the row's
--      content_observed_at, an omitted scalar keeps its value, D-42); logs
--      every reported cell and audit drift, and the block observations of
--      D-43 / D-62, in tower_observations. Nothing is ever removed or hidden
--      (D-58);
--   4. event: ignored (not stored, counted in ignored_events) for a final
--      issue (D-37, D-59); otherwise stored once per (repository, push_id)
--      (D-36) and applied when its item exists, else left placed = false;
--   5. after a snapshot, places every held event whose item now exists, in
--      observed_at order (FR-10);
--   6. recomputes the summary of every touched non-final issue from its
--      observation log and placed events (§8.3), sets last_activity_at on the
--      touched PRDs and last_accepted_at / last_received_at /
--      last_push_outcome on the repository (D-35, D-57);
--   7. bumps tower_change_markers.seq by one.
--
-- Returns jsonb { outcome, placed_events, ignored_events }, outcome one of
-- `accepted`, `duplicate`, `unknown_repository`. Any error (a value the
-- schema refuses) raises and rolls the whole call back, tower_pushes
-- included, so the same push_id can be sent again.
--
-- Times: received_at is the database clock (clock_timestamp() once the lock
-- is held). Every timestamp from the payload is compared as timestamptz,
-- never as text, because senders may use any UTC offset (S-221 DR-4). Cells
-- store the instant in UTC, as docs/reference/tower-ingestion-contract.md
-- promises ("the offset you send is not kept as text").
--
-- SECURITY DEFINER with a fixed search_path and schema-qualified names, as
-- public.tower_rotate_token (S-220); executable by service_role only (#357).
-- The tower.apply_* helpers are SECURITY INVOKER: they run inside the definer
-- call as its owner and are executable by nobody else.
--
-- Rollback (additive; nothing else references these functions):
--   drop function public.tower_apply_push(uuid, jsonb);
--   drop function tower.apply_recompute_issue(uuid);
--   drop function tower.apply_place_event(uuid, timestamptz);
--   drop function tower.apply_snapshot_issue(uuid, jsonb, timestamptz, text, boolean, timestamptz);
--   drop function tower.apply_wave(uuid, jsonb, timestamptz, text, timestamptz);
--   drop function tower.apply_prd(uuid, jsonb, timestamptz);
--   drop function tower.apply_ensure_parent(uuid, text, text);
--   drop function tower.apply_merge_pull_requests(jsonb, jsonb, timestamptz);
--   drop function tower.apply_log(uuid, text, text, text, timestamptz, integer);
--   drop function tower.apply_merge_cell(jsonb, text, jsonb, text, timestamptz);
-- =====================================================================

-- ---------------------------------------------------------------------
-- tower.apply_merge_cell(cells, key, incoming, branch, received_at)
--   Spec §8.2: no stored cell -> store; incoming observed_at strictly newer
--   -> store; otherwise keep the stored cell, so a tie or a replay never moves
--   a result backward. The stored cell is the incoming one plus received_at
--   and the push's branch (§5.2). Both times are stored as the instant in UTC
--   (`2026-11-26T14:03:11+00:00`), not the sender's text: the ingestion
--   contract document says the offset sent is not kept.
-- ---------------------------------------------------------------------
create or replace function tower.apply_merge_cell(
  p_cells       jsonb,
  p_key         text,
  p_cell        jsonb,
  p_branch      text,
  p_received_at timestamptz
)
returns jsonb
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select case
    when p_cells ? p_key
         and not ((p_cell ->> 'observed_at')::timestamptz
                  > (p_cells -> p_key ->> 'observed_at')::timestamptz)
      then p_cells
    else p_cells || jsonb_build_object(p_key, jsonb_build_object(
      'result',      p_cell -> 'result',
      'observed_at', to_jsonb((p_cell ->> 'observed_at')::timestamptz),
      'received_at', to_jsonb(p_received_at),
      'reason',      coalesce(p_cell -> 'reason', 'null'::jsonb),
      'evidence',    coalesce(p_cell -> 'evidence', 'null'::jsonb),
      'branch',      to_jsonb(p_branch)))
  end
$$;

-- ---------------------------------------------------------------------
-- tower.apply_log(issue, kind, key, value, observed_at, drift_findings)
--   One observation; the unique key (NULLS NOT DISTINCT, D-77) stores the same
--   observation once, so replays never add rework or waiting (D-34).
-- ---------------------------------------------------------------------
create or replace function tower.apply_log(
  p_issue_id    uuid,
  p_kind        text,
  p_key         text,
  p_value       text,
  p_observed_at timestamptz,
  p_drift       integer
)
returns void
language sql
volatile
set search_path = pg_catalog, pg_temp
as $$
  insert into public.tower_observations (issue_id, kind, key, value, observed_at, drift_findings)
  values (p_issue_id, p_kind, p_key, p_value, p_observed_at, p_drift)
  on conflict do nothing
$$;

-- ---------------------------------------------------------------------
-- tower.apply_merge_pull_requests(stored, incoming, observed_at)
--   Linked pull requests (verifier DR-1). Every report -- a snapshot row's
--   list at that row's content time, or a pull_request_linked event at its
--   observed_at -- is merged by number: a number not stored is added; a
--   stored one is replaced only by a strictly newer report (a tie keeps the
--   stored one). Nothing is removed (D-58). Each element keeps the time of
--   the report that won (`observed_at`, UTC), and the list is sorted by
--   number, so the result depends on the set of reports, never on the order
--   they arrive in. Within one list a repeated number counts once (the last).
-- ---------------------------------------------------------------------
create or replace function tower.apply_merge_pull_requests(
  p_stored      jsonb,
  p_incoming    jsonb,
  p_observed_at timestamptz
)
returns jsonb
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  with cur as (
    select x from jsonb_array_elements(coalesce(p_stored, '[]'::jsonb)) as t(x)
  ),
  inc as (
    select distinct on (t.x ->> 'number')
           t.x || jsonb_build_object('observed_at', to_jsonb(p_observed_at)) as x
      from jsonb_array_elements(coalesce(p_incoming, '[]'::jsonb)) with ordinality as t(x, ord)
     order by t.x ->> 'number', t.ord desc
  ),
  merged as (
    select cur.x
      from cur
     where not exists (select 1 from inc
                        where inc.x ->> 'number' = cur.x ->> 'number'
                          and p_observed_at > (cur.x ->> 'observed_at')::timestamptz)
    union all
    select inc.x
      from inc
     where not exists (select 1 from cur
                        where cur.x ->> 'number' = inc.x ->> 'number'
                          and not (p_observed_at > (cur.x ->> 'observed_at')::timestamptz))
  )
  select coalesce(jsonb_agg(x order by (x ->> 'number')::bigint), '[]'::jsonb) from merged
$$;

-- ---------------------------------------------------------------------
-- tower.apply_ensure_parent(repository, prd_slug, wave_key)
--   The PRD (and, when wave_key is given, the wave) an issue names, created
--   with its key only when no snapshot has listed it yet, so an issue is
--   never left pointing nowhere. Returns { prd_id, wave_id }.
-- ---------------------------------------------------------------------
create or replace function tower.apply_ensure_parent(
  p_repository_id uuid,
  p_prd_slug      text,
  p_wave_key      text,
  out o_prd_id    uuid,
  out o_wave_id   uuid
)
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_prd_slug is null then
    return;
  end if;
  insert into public.tower_prds (repository_id, slug)
  values (p_repository_id, p_prd_slug)
  on conflict (repository_id, slug) do nothing;
  select id into o_prd_id
    from public.tower_prds
   where repository_id = p_repository_id and slug = p_prd_slug;
  if p_wave_key is null then
    return;
  end if;
  insert into public.tower_waves (prd_id, key)
  values (o_prd_id, p_wave_key)
  on conflict (prd_id, key) do nothing;
  select id into o_wave_id
    from public.tower_waves
   where prd_id = o_prd_id and key = p_wave_key;
end;
$$;

-- ---------------------------------------------------------------------
-- tower.apply_prd(repository, prd, sent_at) -> prd id
--   A PRD has no cells, so its content time is the push's sent_at (D-42).
--   Scalars (title, roadmap_status) are written on insert, or when the push
--   is newer than the stored content time; an omitted one keeps its value.
-- ---------------------------------------------------------------------
create or replace function tower.apply_prd(
  p_repository_id uuid,
  p_prd           jsonb,
  p_sent_at       timestamptz
)
returns uuid
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_slug text := p_prd ->> 'slug';
  v_row  public.tower_prds%rowtype;
begin
  select * into v_row
    from public.tower_prds
   where repository_id = p_repository_id and slug = v_slug;
  if not found then
    insert into public.tower_prds (repository_id, slug, title, roadmap_status, content_observed_at)
    values (p_repository_id, v_slug, p_prd ->> 'title', p_prd ->> 'roadmap_status', p_sent_at)
    returning * into v_row;
  elsif v_row.content_observed_at is null or p_sent_at > v_row.content_observed_at then
    update public.tower_prds
       set title               = case when p_prd ? 'title' then p_prd ->> 'title' else title end,
           roadmap_status      = case when p_prd ? 'roadmap_status' then p_prd ->> 'roadmap_status'
                                      else roadmap_status end,
           content_observed_at = p_sent_at
     where id = v_row.id;
  end if;
  return v_row.id;
end;
$$;

-- ---------------------------------------------------------------------
-- tower.apply_wave(prd, wave, sent_at, branch, received_at) -> wave id
--   Content time: the greatest of its stage cells and sent_at (D-42).
--   Scalars name, scope, position by content time; every stage cell by the
--   merge rule. first_observed_at is the earliest observed_at ever reported
--   for the wave, kept or not, so it does not depend on arrival order.
--   shipped_at is the ship cell's observed_at when that cell is `passed`,
--   cleared otherwise (D-49).
-- ---------------------------------------------------------------------
create or replace function tower.apply_wave(
  p_prd_id      uuid,
  p_wave        jsonb,
  p_sent_at     timestamptz,
  p_branch      text,
  p_received_at timestamptz
)
returns uuid
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_key     text  := p_wave ->> 'key';
  v_stages  jsonb := coalesce(p_wave -> 'stages', '{}'::jsonb);
  v_first   timestamptz;
  v_content timestamptz;
  v_row     public.tower_waves%rowtype;
  v_cells   jsonb;
  v_stage   record;
begin
  select min((value ->> 'observed_at')::timestamptz) into v_first from jsonb_each(v_stages);
  v_content := greatest(p_sent_at, (select max((value ->> 'observed_at')::timestamptz)
                                      from jsonb_each(v_stages)));

  select * into v_row from public.tower_waves where prd_id = p_prd_id and key = v_key;
  if not found then
    insert into public.tower_waves (prd_id, key, name, scope, position, content_observed_at)
    values (p_prd_id, v_key, p_wave ->> 'name', p_wave ->> 'scope',
            coalesce((p_wave ->> 'position')::integer, 0), v_content)
    returning * into v_row;
  elsif v_row.content_observed_at is null or v_content > v_row.content_observed_at then
    update public.tower_waves
       set name                = case when p_wave ? 'name' then p_wave ->> 'name' else name end,
           scope               = case when p_wave ? 'scope' then p_wave ->> 'scope' else scope end,
           position            = case when p_wave ? 'position'
                                      then (p_wave ->> 'position')::integer else position end,
           content_observed_at = v_content
     where id = v_row.id
     returning * into v_row;
  end if;

  v_cells := v_row.stages;
  for v_stage in select key, value from jsonb_each(v_stages) loop
    v_cells := tower.apply_merge_cell(v_cells, v_stage.key, v_stage.value, p_branch, p_received_at);
  end loop;

  update public.tower_waves
     set stages            = v_cells,
         first_observed_at = least(first_observed_at, v_first),
         shipped_at        = case when v_cells -> 'ship' ->> 'result' = 'passed'
                                  then (v_cells -> 'ship' ->> 'observed_at')::timestamptz end
   where id = v_row.id;
  return v_row.id;
end;
$$;

-- ---------------------------------------------------------------------
-- tower.apply_snapshot_issue(repository, issue, sent_at, branch, is_default,
--                            received_at) -> issue id, or null when skipped
--   A final issue (summary_final_at set) is skipped whole: no cell, scalar,
--   parent, observation or summary changes (D-59).
--   Content time: the greatest of its step cells and sent_at (D-42). Scalars,
--   including the parent PRD and wave (an issue move), are written on insert
--   or when this row is newer than the stored content time; an omitted
--   scalar keeps its value, an explicit null clears it. Cells merge one by
--   one whatever the content time (§8.2).
--   Log (D-34, D-62): every reported cell; a `fidelity_audit` cell carries
--   the row's drift_findings when the row reports one (audit rework comes
--   from snapshots only, D-46). Any snapshot that reports blocked_on_owner
--   logs a `raised`; a default-branch snapshot that lists the issue without
--   it logs a `cleared`; both at this row's content time (D-43, D-62). A
--   block not on the owner (key `other`) is never touched by a snapshot (D-72).
-- ---------------------------------------------------------------------
create or replace function tower.apply_snapshot_issue(
  p_repository_id uuid,
  p_issue         jsonb,
  p_sent_at       timestamptz,
  p_branch        text,
  p_is_default    boolean,
  p_received_at   timestamptz
)
returns uuid
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_number  integer := (p_issue ->> 'number')::integer;
  v_steps   jsonb   := coalesce(p_issue -> 'steps', '{}'::jsonb);
  v_content timestamptz;
  v_row     public.tower_issues%rowtype;
  v_prd_id  uuid;
  v_wave_id uuid;
  v_has_prd boolean := p_issue ? 'prd_slug';
  v_cells   jsonb;
  v_step    record;
  v_drift   integer;
begin
  select * into v_row
    from public.tower_issues
   where repository_id = p_repository_id and number = v_number;
  if found and v_row.summary_final_at is not null then
    return null;
  end if;

  v_content := greatest(p_sent_at, (select max((value ->> 'observed_at')::timestamptz)
                                      from jsonb_each(v_steps)));

  -- Parents: a wave belongs to a PRD (the validator refuses wave_key without
  -- prd_slug). They are ensured for every listed row, newer or not, so which
  -- PRDs and waves exist never depends on the order pushes arrive in.
  if v_has_prd then
    select o_prd_id, o_wave_id into v_prd_id, v_wave_id
      from tower.apply_ensure_parent(p_repository_id, p_issue ->> 'prd_slug',
                                     p_issue ->> 'wave_key');
  end if;

  if v_row.id is null or v_row.content_observed_at is null
     or v_content > v_row.content_observed_at then
    -- prd_slug given without wave_key keeps the stored wave only while it
    -- still belongs to the named PRD.
    if v_row.id is null then
      insert into public.tower_issues (
        repository_id, number, title, prd_id, wave_id,
        subtasks_done, subtasks_total, coverage_gate, coverage_gate_reason,
        drift_findings, content_observed_at)
      values (
        p_repository_id, v_number, p_issue ->> 'title',
        v_prd_id,
        v_wave_id,
        (p_issue -> 'subtasks' ->> 'done')::integer,
        (p_issue -> 'subtasks' ->> 'total')::integer,
        p_issue -> 'coverage_gate' ->> 'value',
        p_issue -> 'coverage_gate' ->> 'reason',
        (p_issue ->> 'drift_findings')::integer,
        v_content)
      returning * into v_row;
    else
      update public.tower_issues i
         set title                = case when p_issue ? 'title' then p_issue ->> 'title' else i.title end,
             prd_id               = case when v_has_prd then v_prd_id else i.prd_id end,
             wave_id              = case
                                      when not v_has_prd then i.wave_id
                                      when p_issue ? 'wave_key' then v_wave_id
                                      when v_prd_id is not null
                                           and exists (select 1 from public.tower_waves w
                                                        where w.id = i.wave_id
                                                          and w.prd_id = v_prd_id)
                                        then i.wave_id
                                    end,
             subtasks_done        = case when p_issue ? 'subtasks'
                                         then (p_issue -> 'subtasks' ->> 'done')::integer
                                         else i.subtasks_done end,
             subtasks_total       = case when p_issue ? 'subtasks'
                                         then (p_issue -> 'subtasks' ->> 'total')::integer
                                         else i.subtasks_total end,
             coverage_gate        = case when p_issue ? 'coverage_gate'
                                         then p_issue -> 'coverage_gate' ->> 'value'
                                         else i.coverage_gate end,
             coverage_gate_reason = case when p_issue ? 'coverage_gate'
                                         then p_issue -> 'coverage_gate' ->> 'reason'
                                         else i.coverage_gate_reason end,
             drift_findings       = case when p_issue ? 'drift_findings'
                                         then (p_issue ->> 'drift_findings')::integer
                                         else i.drift_findings end,
             content_observed_at  = v_content
       where i.id = v_row.id
       returning * into v_row;
    end if;
  end if;

  v_cells := v_row.steps;
  for v_step in select key, value from jsonb_each(v_steps) loop
    v_cells := tower.apply_merge_cell(v_cells, v_step.key, v_step.value, p_branch, p_received_at);
  end loop;
  -- Linked pull requests merge by number whether or not the row is newer,
  -- like cells (verifier DR-1); an omitted list reports nothing.
  update public.tower_issues
     set steps         = v_cells,
         pull_requests = case when p_issue ? 'pull_requests'
                              then tower.apply_merge_pull_requests(pull_requests,
                                                                   p_issue -> 'pull_requests',
                                                                   v_content)
                              else pull_requests end
   where id = v_row.id;

  v_drift := (p_issue ->> 'drift_findings')::integer;
  for v_step in select key, value from jsonb_each(v_steps) loop
    perform tower.apply_log(v_row.id, 'step', v_step.key, v_step.value ->> 'result',
                            (v_step.value ->> 'observed_at')::timestamptz,
                            case when v_step.key = 'fidelity_audit' then v_drift end);
  end loop;

  if jsonb_typeof(p_issue -> 'blocked_on_owner') = 'object' then
    perform tower.apply_log(v_row.id, 'block', 'owner', 'raised', v_content, null);
  elsif p_is_default then
    perform tower.apply_log(v_row.id, 'block', 'owner', 'cleared', v_content, null);
  end if;

  return v_row.id;
end;
$$;

-- ---------------------------------------------------------------------
-- tower.apply_place_event(event id, received_at) -> { issue_id, wave_id }
--   Applies a stored event when its item exists and is not final, and marks
--   it placed; otherwise changes nothing and returns nulls. Called for a new
--   event on arrival and for held events after each snapshot (§8.1 steps 4
--   and 5). The cell keeps the branch of the push that delivered the event.
--     step_result         -> merge the step cell; log it
--     stage_result        -> merge the stage cell
--     block_raised        -> log a raise under `owner` (on_owner) or `other`
--     block_cleared       -> log a clear under both `owner` and `other` (D-63)
--     changes_requested   -> log the review id
--     pull_request_linked -> merged into pull_requests by number (DR-1)
--     session_ended       -> issue: summed by the recompute; wave: added to
--                            the wave's tokens_total and models here (D-46)
-- ---------------------------------------------------------------------
create or replace function tower.apply_place_event(
  p_event_id    uuid,
  p_received_at timestamptz,
  out o_issue_id uuid,
  out o_wave_id  uuid
)
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_e      public.tower_events%rowtype;
  v_ev     jsonb;
  v_branch text;
  v_final  timestamptz;
  v_cell   jsonb;
begin
  select * into v_e from public.tower_events where id = p_event_id;
  if not found or v_e.placed then
    return;
  end if;
  v_ev := v_e.payload -> 'event';
  v_branch := v_e.payload ->> 'branch';

  if v_e.issue_number is not null then
    select id, summary_final_at into o_issue_id, v_final
      from public.tower_issues
     where repository_id = v_e.repository_id and number = v_e.issue_number;
    if o_issue_id is null or v_final is not null then
      o_issue_id := null;
      return;
    end if;

    case v_e.kind
      when 'step_result' then
        v_cell := jsonb_build_object('result', v_ev -> 'result', 'observed_at', v_ev -> 'observed_at',
                                     'reason', v_ev -> 'reason', 'evidence', v_ev -> 'evidence');
        update public.tower_issues
           set steps = tower.apply_merge_cell(steps, v_ev ->> 'step', v_cell, v_branch, p_received_at)
         where id = o_issue_id;
        perform tower.apply_log(o_issue_id, 'step', v_ev ->> 'step', v_ev ->> 'result',
                                v_e.observed_at, null);
      when 'block_raised' then
        perform tower.apply_log(o_issue_id, 'block',
                                case when (v_ev ->> 'on_owner')::boolean then 'owner' else 'other' end,
                                'raised', v_e.observed_at, null);
      when 'block_cleared' then
        perform tower.apply_log(o_issue_id, 'block', 'owner', 'cleared', v_e.observed_at, null);
        perform tower.apply_log(o_issue_id, 'block', 'other', 'cleared', v_e.observed_at, null);
      when 'changes_requested' then
        perform tower.apply_log(o_issue_id, 'review', v_ev ->> 'review_id', 'changes_requested',
                                v_e.observed_at, null);
      when 'pull_request_linked' then
        update public.tower_issues
           set pull_requests = tower.apply_merge_pull_requests(
                 pull_requests, jsonb_build_array(v_ev -> 'pull_request'), v_e.observed_at)
         where id = o_issue_id;
      else
        null;  -- session_ended: summed by the recompute
    end case;
  else
    select w.id into o_wave_id
      from public.tower_waves w
      join public.tower_prds p on p.id = w.prd_id
     where p.repository_id = v_e.repository_id
       and p.slug = v_e.prd_slug
       and w.key = v_e.wave_key;
    if o_wave_id is null then
      return;
    end if;

    if v_e.kind = 'stage_result' then
      v_cell := jsonb_build_object('result', v_ev -> 'result', 'observed_at', v_ev -> 'observed_at',
                                   'reason', v_ev -> 'reason', 'evidence', v_ev -> 'evidence');
      update public.tower_waves
         set stages = tower.apply_merge_cell(stages, v_ev ->> 'stage', v_cell, v_branch, p_received_at)
       where id = o_wave_id;
      update public.tower_waves
         set shipped_at = case when stages -> 'ship' ->> 'result' = 'passed'
                               then (stages -> 'ship' ->> 'observed_at')::timestamptz end
       where id = o_wave_id;
    elsif v_e.kind = 'session_ended' then
      update public.tower_waves
         set tokens_total = coalesce(tokens_total, 0)
                            + (v_ev -> 'usage' ->> 'input_tokens')::bigint
                            + (v_ev -> 'usage' ->> 'output_tokens')::bigint,
             models = array(select distinct m
                              from unnest(models || array[v_ev -> 'usage' ->> 'model']) as m
                             order by m)
       where id = o_wave_id;
    end if;
    update public.tower_waves
       set first_observed_at = least(first_observed_at, v_e.observed_at)
     where id = o_wave_id;
  end if;

  update public.tower_events set placed = true where id = v_e.id;
end;
$$;

-- ---------------------------------------------------------------------
-- tower.apply_recompute_issue(issue id)
--   Spec §8.3, from the observation log sorted by observed_at and the
--   issue's placed events, so arrival order never changes the result (D-34).
--   A final issue is never recomputed (D-59).
--   Rework: a quality_gates / coverage_gate `failed` that is the step's
--     first observation or follows a non-failure; each audit (fidelity_audit
--     observations sharing one observed_at) once when any of them has
--     drift_findings > 0 (D-62); each distinct changes_requested review id.
--     rework_keys names each counted item: `<step>@<UTC time>`,
--     `fidelity_audit@<UTC time>`, `review:<id>`.
--   Waiting: walk the `owner` block observations; a raise opens an interval
--     when none is open, a clear closes the open one, an orphan clear is
--     ignored. waiting_seconds sums the closed intervals (whole seconds);
--     blocked_on_owner_since is the start of the open one. waiting_reported is
--     true once any raise is logged. The `other` key is walked the same way
--     and gives `blocked` (D-63, D-72). At one instant a raise sorts before a
--     clear.
--   first_observed_at: the earliest observed_at of the log and the placed
--     events. shipped_at: the shipped cell's time when `passed` (D-49).
--   Counts: placed events, their distinct workflow agents, tokens (input plus
--     output) and models of their session_ended usage; tokens stay null when
--     no session ended (FR-27).
-- ---------------------------------------------------------------------
create or replace function tower.apply_recompute_issue(p_issue_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row         public.tower_issues%rowtype;
  v_gate_keys   text[];
  v_audit_keys  text[];
  v_review_keys text[];
  v_obs         record;
  v_open        timestamptz;
  v_total       interval := interval '0';
  v_open_other  timestamptz;
begin
  select * into v_row from public.tower_issues where id = p_issue_id;
  if not found or v_row.summary_final_at is not null then
    return;
  end if;

  select coalesce(array_agg(g.key || '@' || to_char(g.observed_at at time zone 'UTC',
                                                    'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
                            order by g.observed_at, g.key), '{}')
    into v_gate_keys
    from (select d.key, d.value, d.observed_at,
                 lag(d.value) over (partition by d.key order by d.observed_at, d.value) as prev
            from (select distinct o.key, o.value, o.observed_at
                    from public.tower_observations o
                   where o.issue_id = p_issue_id and o.kind = 'step'
                     and o.key in ('quality_gates', 'coverage_gate')) d) g
   where g.value = 'failed' and g.prev is distinct from 'failed';

  select coalesce(array_agg('fidelity_audit@' || to_char(a.observed_at at time zone 'UTC',
                                                         'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
                            order by a.observed_at), '{}')
    into v_audit_keys
    from (select o.observed_at
            from public.tower_observations o
           where o.issue_id = p_issue_id and o.kind = 'step' and o.key = 'fidelity_audit'
           group by o.observed_at
          having bool_or(o.drift_findings > 0)) a;

  select coalesce(array_agg('review:' || r.key order by r.key), '{}')
    into v_review_keys
    from (select distinct o.key
            from public.tower_observations o
           where o.issue_id = p_issue_id and o.kind = 'review') r;

  for v_obs in
    select o.key, o.value, o.observed_at
      from public.tower_observations o
     where o.issue_id = p_issue_id and o.kind = 'block'
     order by o.observed_at, (o.value = 'cleared'), o.key
  loop
    if v_obs.key = 'owner' then
      if v_obs.value = 'raised' and v_open is null then
        v_open := v_obs.observed_at;
      elsif v_obs.value = 'cleared' and v_open is not null then
        v_total := v_total + (v_obs.observed_at - v_open);
        v_open := null;
      end if;
    else
      if v_obs.value = 'raised' and v_open_other is null then
        v_open_other := v_obs.observed_at;
      elsif v_obs.value = 'cleared' then
        v_open_other := null;
      end if;
    end if;
  end loop;

  update public.tower_issues i
     set rework_count           = cardinality(v_gate_keys) + cardinality(v_audit_keys)
                                  + cardinality(v_review_keys),
         rework_keys            = v_gate_keys || v_audit_keys || v_review_keys,
         waiting_seconds        = floor(extract(epoch from v_total))::bigint,
         waiting_reported       = exists (select 1 from public.tower_observations o
                                           where o.issue_id = p_issue_id and o.kind = 'block'
                                             and o.key = 'owner' and o.value = 'raised'),
         blocked_on_owner_since = v_open,
         blocked                = v_open_other is not null,
         first_observed_at      = least(
           (select min(o.observed_at) from public.tower_observations o where o.issue_id = p_issue_id),
           (select min(e.observed_at) from public.tower_events e
             where e.repository_id = i.repository_id and e.issue_number = i.number and e.placed)),
         shipped_at             = case when i.steps -> 'shipped' ->> 'result' = 'passed'
                                       then (i.steps -> 'shipped' ->> 'observed_at')::timestamptz end,
         event_count            = c.n,
         workflow_agents        = c.agent_names,
         tokens_total           = c.tokens,
         models                 = c.models
    from (select count(*)::integer as n,
                 coalesce(array_agg(distinct e.workflow_agent order by e.workflow_agent)
                            filter (where e.workflow_agent is not null), '{}') as agent_names,
                 sum((e.payload -> 'event' -> 'usage' ->> 'input_tokens')::bigint
                     + (e.payload -> 'event' -> 'usage' ->> 'output_tokens')::bigint)
                   filter (where e.kind = 'session_ended') as tokens,
                 coalesce(array_agg(distinct e.payload -> 'event' -> 'usage' ->> 'model'
                                    order by e.payload -> 'event' -> 'usage' ->> 'model')
                            filter (where e.kind = 'session_ended'), '{}') as models
            from public.tower_events e
           where e.repository_id = v_row.repository_id and e.issue_number = v_row.number
             and e.placed) c
   where i.id = p_issue_id;
end;
$$;

-- ---------------------------------------------------------------------
-- public.tower_apply_push(repository_id, push) -- spec §8.1, see the header.
-- ---------------------------------------------------------------------
create or replace function public.tower_apply_push(p_repository_id uuid, p_push jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  v_now      timestamptz;
  v_push_id  uuid        := (p_push ->> 'push_id')::uuid;
  v_kind     text        := p_push ->> 'kind';
  v_branch   text        := p_push ->> 'branch';
  v_default  boolean     := coalesce((p_push ->> 'is_default_branch')::boolean, false);
  v_sent_at  timestamptz := (p_push ->> 'sent_at')::timestamptz;
  v_version  integer     := (p_push ->> 'contract_version')::integer;
  v_lanes    jsonb       := p_push -> 'lanes';
  v_row_id   bigint;
  v_placed   integer     := 0;
  v_ignored  integer     := 0;
  v_issues   uuid[]      := '{}';
  v_waves    uuid[]      := '{}';
  v_prds     uuid[]      := '{}';
  v_item     jsonb;
  v_wave     jsonb;
  v_prd_id   uuid;
  v_id       uuid;
  v_event    jsonb;
  v_event_id uuid;
  v_target   record;
begin
  -- 1. One push per repository at a time (D-68).
  perform 1 from public.tower_repositories where id = p_repository_id for update;
  -- 2. Gone: answer like an unknown token and record nothing (D-76).
  if not found then
    return jsonb_build_object('outcome', 'unknown_repository', 'placed_events', 0, 'ignored_events', 0);
  end if;

  if v_push_id is null or v_kind is null or v_kind not in ('snapshot', 'event') then
    raise exception 'tower_apply_push: the push has no push_id or no valid kind'
      using errcode = '22023';
  end if;
  v_now := clock_timestamp();

  insert into public.tower_pushes (repository_id, push_id, kind, outcome, contract_version,
                                   branch, is_default_branch, received_at)
  values (p_repository_id, v_push_id, v_kind, 'accepted', v_version, v_branch, v_default, v_now)
  on conflict (repository_id, push_id) where outcome = 'accepted' do nothing
  returning id into v_row_id;

  if v_row_id is null then
    insert into public.tower_pushes (repository_id, push_id, kind, outcome, contract_version,
                                     branch, is_default_branch, received_at)
    values (p_repository_id, v_push_id, v_kind, 'duplicate', v_version, v_branch, v_default, v_now);
    update public.tower_repositories
       set last_received_at = v_now, last_push_outcome = 'duplicate'
     where id = p_repository_id;
    return jsonb_build_object('outcome', 'duplicate', 'placed_events', 0, 'ignored_events', 0);
  end if;

  if v_kind = 'snapshot' then
    -- 3. Snapshot. The lanes block is kept untouched, newest observed_at wins (D-18).
    if jsonb_typeof(v_lanes) = 'object' then
      update public.tower_repositories
         set lanes = v_lanes, lanes_observed_at = (v_lanes ->> 'observed_at')::timestamptz
       where id = p_repository_id
         and (lanes_observed_at is null
              or (v_lanes ->> 'observed_at')::timestamptz > lanes_observed_at);
    end if;

    for v_item in select value from jsonb_array_elements(coalesce(p_push -> 'prds', '[]'::jsonb)) loop
      v_prd_id := tower.apply_prd(p_repository_id, v_item, v_sent_at);
      v_prds := v_prds || v_prd_id;
      for v_wave in select value from jsonb_array_elements(coalesce(v_item -> 'waves', '[]'::jsonb)) loop
        v_waves := v_waves || tower.apply_wave(v_prd_id, v_wave, v_sent_at, v_branch, v_now);
      end loop;
    end loop;

    for v_item in select value from jsonb_array_elements(coalesce(p_push -> 'issues', '[]'::jsonb)) loop
      v_id := tower.apply_snapshot_issue(p_repository_id, v_item, v_sent_at, v_branch, v_default, v_now);
      if v_id is not null then
        v_issues := v_issues || v_id;
      end if;
    end loop;

    -- 5. Held events whose item now exists, in observed_at order (FR-10).
    for v_event_id in
      select e.id
        from public.tower_events e
       where e.repository_id = p_repository_id and not e.placed
       order by e.observed_at, e.push_id
    loop
      select * into v_target from tower.apply_place_event(v_event_id, v_now);
      if v_target.o_issue_id is not null or v_target.o_wave_id is not null then
        v_placed := v_placed + 1;
        if v_target.o_issue_id is not null then v_issues := v_issues || v_target.o_issue_id; end if;
        if v_target.o_wave_id is not null then v_waves := v_waves || v_target.o_wave_id; end if;
      end if;
    end loop;
  else
    -- 4. Event.
    v_event := p_push -> 'event';
    if (v_event ->> 'issue_number') is not null
       and exists (select 1 from public.tower_issues
                    where repository_id = p_repository_id
                      and number = (v_event ->> 'issue_number')::integer
                      and summary_final_at is not null) then
      v_ignored := 1;  -- D-37, D-59: not stored, changes nothing
    else
      insert into public.tower_events (repository_id, push_id, kind, issue_number, prd_slug, wave_key,
                                       workflow_agent, observed_at, received_at, payload, placed)
      values (p_repository_id, v_push_id, v_event ->> 'kind',
              (v_event ->> 'issue_number')::integer, v_event ->> 'prd_slug', v_event ->> 'wave_key',
              v_event ->> 'workflow_agent', (v_event ->> 'observed_at')::timestamptz, v_now,
              jsonb_build_object('branch', v_branch, 'event', v_event), false)
      on conflict (repository_id, push_id) do nothing  -- D-36: a replayed event
      returning id into v_event_id;
      if v_event_id is not null then
        select * into v_target from tower.apply_place_event(v_event_id, v_now);
        if v_target.o_issue_id is not null or v_target.o_wave_id is not null then
          v_placed := 1;
          if v_target.o_issue_id is not null then v_issues := v_issues || v_target.o_issue_id; end if;
          if v_target.o_wave_id is not null then v_waves := v_waves || v_target.o_wave_id; end if;
        end if;
      end if;
    end if;
  end if;

  -- 6. Summaries of touched non-final issues; activity of touched PRDs.
  for v_id in select distinct u from unnest(v_issues) as u loop
    perform tower.apply_recompute_issue(v_id);
  end loop;

  update public.tower_prds
     set last_activity_at = v_now
   where repository_id = p_repository_id
     and (id = any (v_prds)
          or id in (select prd_id from public.tower_issues where id = any (v_issues))
          or id in (select prd_id from public.tower_waves where id = any (v_waves)));

  update public.tower_repositories
     set last_accepted_at = v_now, last_received_at = v_now, last_push_outcome = 'accepted'
   where id = p_repository_id;

  -- 7. The change marker.
  insert into public.tower_change_markers (repository_id, seq, changed_at)
  values (p_repository_id, 1, v_now)
  on conflict (repository_id) do update
    set seq = public.tower_change_markers.seq + 1, changed_at = excluded.changed_at;

  return jsonb_build_object('outcome', 'accepted', 'placed_events', v_placed,
                            'ignored_events', v_ignored);
end;
$$;

revoke execute on function tower.apply_merge_cell(jsonb, text, jsonb, text, timestamptz)
  from public, anon, authenticated, service_role;
revoke execute on function tower.apply_log(uuid, text, text, text, timestamptz, integer)
  from public, anon, authenticated, service_role;
revoke execute on function tower.apply_ensure_parent(uuid, text, text)
  from public, anon, authenticated, service_role;
revoke execute on function tower.apply_merge_pull_requests(jsonb, jsonb, timestamptz)
  from public, anon, authenticated, service_role;
revoke execute on function tower.apply_prd(uuid, jsonb, timestamptz)
  from public, anon, authenticated, service_role;
revoke execute on function tower.apply_wave(uuid, jsonb, timestamptz, text, timestamptz)
  from public, anon, authenticated, service_role;
revoke execute on function tower.apply_snapshot_issue(uuid, jsonb, timestamptz, text, boolean, timestamptz)
  from public, anon, authenticated, service_role;
revoke execute on function tower.apply_place_event(uuid, timestamptz)
  from public, anon, authenticated, service_role;
revoke execute on function tower.apply_recompute_issue(uuid)
  from public, anon, authenticated, service_role;

revoke execute on function public.tower_apply_push(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.tower_apply_push(uuid, jsonb) to service_role;
