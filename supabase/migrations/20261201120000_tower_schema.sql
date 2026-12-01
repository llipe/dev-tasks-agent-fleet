-- =====================================================================
-- Agent Fleet -- Control Tower Wave A: tower schema
-- Story S-219 (#487). Spec §5.1, §5.2, §5.4. Schema only: nothing reads or
-- writes these tables yet. `tower_apply_push` is S-222, `tower.prune()` and
-- its cron job are S-224, and the Realtime publication of
-- `tower_change_markers` is Wave B.
--
-- Nine tables in `public`, all prefixed `tower_` (D-31), deny-all RLS with no
-- policy, read and written only by service_role (D-22). The `tower` schema
-- holds configuration (next migration) and functions, as `webhook` does. No
-- table references `repositories`: a tower repository does not depend on the
-- GitHub App (D-19). Deleting a tower repository cascades to everything under
-- it.
--
-- Rollback (additive, safe -- nothing outside these objects references them):
--   drop table tower_observations, tower_events, tower_issues, tower_waves,
--              tower_prds, tower_pushes, tower_change_markers, tower_tokens,
--              tower_repositories;
--   drop schema tower cascade;   -- after 20261201121000_tower_config.sql's rollback
-- =====================================================================

create schema if not exists tower;
revoke all on schema tower from public;
grant usage on schema tower to service_role;

-- ---------------------------------------------------------------------
-- Result cells (spec §5.2, D-49). `steps` and `stages` are objects keyed by
-- the literal names of the contract; each cell is an object whose `result` is
-- one of five strings. A missing key means "not reported" (FR-27) and is
-- allowed. Everything else in a cell (`observed_at`, `reason`, `evidence`,
-- `branch`) is enforced by the ingestion contract (S-221), not here: a
-- `skipped` cell with no reason is accepted by the schema.
--
-- A function, because a CHECK constraint cannot hold a subquery. CASE keeps
-- `jsonb_each` from ever seeing a non-object.
-- ---------------------------------------------------------------------
create or replace function tower.cells_valid(p_cells jsonb, p_keys text[])
returns boolean
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case
           when jsonb_typeof(p_cells) is distinct from 'object' then false
           else not exists (
             select 1
               from jsonb_each(p_cells) as c(k, v)
              where not (c.k = any (p_keys))
                 or jsonb_typeof(c.v) is distinct from 'object'
                 or jsonb_typeof(c.v -> 'result') is distinct from 'string'
                 or (c.v ->> 'result') not in ('passed', 'failed', 'skipped', 'in_progress', 'pending')
           )
         end
$$;

-- Evaluated by the CHECK constraints below for whoever writes the row, so
-- service_role keeps EXECUTE; nobody else writes tower tables.
revoke execute on function tower.cells_valid(jsonb, text[]) from public, anon, authenticated;
grant execute on function tower.cells_valid(jsonb, text[]) to service_role;

-- ---------------------------------------------------------------------
-- tower_repositories (FR-1, D-29, D-35, D-50)
--   full_name is lowercased by the panel before insert; the CHECK refuses
--   anything else, so an uppercase name can never be stored. last_accepted_at
--   drives "last reported" and the stale flag; last_received_at and
--   last_push_outcome cover the last authenticated push of any outcome.
--   lanes / lanes_observed_at are stored untouched until Wave C (D-18).
-- ---------------------------------------------------------------------
create table tower_repositories (
  id                     uuid primary key default gen_random_uuid(),
  full_name              text not null,
  stale_threshold_hours  integer,
  last_accepted_at       timestamptz,
  last_received_at       timestamptz,
  last_push_outcome      text,
  lanes                  jsonb,
  lanes_observed_at      timestamptz,
  created_at             timestamptz not null default now(),

  constraint uq_tower_repositories_full_name unique (full_name),
  constraint chk_tower_repositories_full_name
    check (full_name ~ '^[a-z0-9_.-]+/[a-z0-9_.-]+$'),
  constraint chk_tower_repositories_stale_threshold
    check (stale_threshold_hours between 1 and 720),
  constraint chk_tower_repositories_last_push_outcome
    check (last_push_outcome in ('accepted', 'duplicate', 'rejected_payload',
                                 'rejected_size', 'rejected_repository'))
);

-- ---------------------------------------------------------------------
-- tower_tokens (D-11, D-23, D-55)
--   public_id: 12 characters of lowercase RFC 4648 base32. secret_hash: the
--   SHA-256 of the secret (32 bytes); the plain token is never stored. One
--   active token per repository via the partial unique index below; a rotation
--   must revoke the old row before (or in the same statement as) inserting the
--   new one, since a partial unique index cannot be deferred.
-- ---------------------------------------------------------------------
create table tower_tokens (
  id             uuid primary key default gen_random_uuid(),
  repository_id  uuid not null references tower_repositories(id) on delete cascade,
  public_id      text not null,
  secret_hash    bytea not null,
  created_at     timestamptz not null default now(),
  revoked_at     timestamptz,
  last_used_at   timestamptz,

  constraint uq_tower_tokens_public_id unique (public_id),
  constraint chk_tower_tokens_public_id check (public_id ~ '^[a-z2-7]{12}$'),
  constraint chk_tower_tokens_secret_hash check (octet_length(secret_hash) = 32)
);

create unique index uq_tower_tokens_one_active
  on tower_tokens (repository_id) where revoked_at is null;

-- ---------------------------------------------------------------------
-- tower_change_markers (D-24)
--   One row per repository, bumped on each accepted push. It carries no tower
--   content; Wave B adds it to the supabase_realtime publication.
-- ---------------------------------------------------------------------
create table tower_change_markers (
  repository_id  uuid primary key references tower_repositories(id) on delete cascade,
  seq            bigint not null default 0,
  changed_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- tower_pushes (D-25, D-28, D-33, D-35, D-36, D-74)
--   One row per authenticated push of any outcome: the idempotency record and
--   the counter source. push_id and kind are null when they could not be read
--   from a rejected body. Only accepted rows are unique per repository, so a
--   resend after a rejection with the same push_id is applied. No length caps:
--   a refusal must always be recordable, whatever the body held.
-- ---------------------------------------------------------------------
create table tower_pushes (
  id                 bigint generated always as identity primary key,
  repository_id      uuid not null references tower_repositories(id) on delete cascade,
  push_id            uuid,
  kind               text,
  outcome            text not null,
  contract_version   integer,
  branch             text,
  is_default_branch  boolean,
  received_at        timestamptz not null default now(),

  constraint chk_tower_pushes_kind check (kind in ('snapshot', 'event')),
  constraint chk_tower_pushes_outcome
    check (outcome in ('accepted', 'duplicate', 'rejected_payload',
                       'rejected_size', 'rejected_repository'))
);

create unique index uq_tower_pushes_accepted
  on tower_pushes (repository_id, push_id) where outcome = 'accepted';
create index idx_tower_pushes_repository_received
  on tower_pushes (repository_id, received_at);

-- ---------------------------------------------------------------------
-- tower_prds (D-57, D-58, D-60)
--   A snapshot adds and updates PRDs and never removes them; an abandoned one
--   is hidden by hand (hidden_at, Wave B). last_activity_at is the received
--   time of the last applied push touching the PRD.
-- ---------------------------------------------------------------------
create table tower_prds (
  id                   uuid primary key default gen_random_uuid(),
  repository_id        uuid not null references tower_repositories(id) on delete cascade,
  slug                 text not null,
  title                text,
  roadmap_status       text,
  content_observed_at  timestamptz,
  last_activity_at     timestamptz,
  hidden_at            timestamptz,
  created_at           timestamptz not null default now(),

  constraint uq_tower_prds_repository_slug unique (repository_id, slug),
  constraint chk_tower_prds_roadmap_status
    check (roadmap_status in ('not_started', 'in_progress', 'done'))
);

-- ---------------------------------------------------------------------
-- tower_waves (spec §5.2, §8.3, D-46, D-49, D-60)
--   key is the wave's name as the roadmap writes it, or `All`. stages holds
--   the wave-stage result cells. tokens_total / models carry usage attributed
--   to the wave rather than one issue.
-- ---------------------------------------------------------------------
create table tower_waves (
  id                   uuid primary key default gen_random_uuid(),
  prd_id               uuid not null references tower_prds(id) on delete cascade,
  key                  text not null,
  name                 text,
  scope                text,
  position             integer not null default 0,
  stages               jsonb not null default '{}'::jsonb,
  content_observed_at  timestamptz,
  first_observed_at    timestamptz,
  shipped_at           timestamptz,
  tokens_total         bigint,
  models               text[] not null default '{}',
  hidden_at            timestamptz,
  created_at           timestamptz not null default now(),

  constraint uq_tower_waves_prd_key unique (prd_id, key),
  constraint chk_tower_waves_position check (position >= 0),
  constraint chk_tower_waves_tokens_total check (tokens_total >= 0),
  constraint chk_tower_waves_stages check (
    tower.cells_valid(stages, array['refine', 'spec', 'stories', 'publish',
                                    'plan', 'build', 'audit', 'ship'])
  )
);

-- ---------------------------------------------------------------------
-- tower_issues (spec §5.2, §8.2, §8.3, FR-22, D-46, D-59, D-60)
--   prd_id and wave_id are nullable: an issue may have no PRD or no wave.
--   steps holds the issue-step result cells. The summary columns
--   (first_observed_at .. models) are recomputed by tower_apply_push (S-222)
--   from tower_observations; summary_final_at freezes the issue once its
--   events are pruned (D-59).
-- ---------------------------------------------------------------------
create table tower_issues (
  id                      uuid primary key default gen_random_uuid(),
  repository_id           uuid not null references tower_repositories(id) on delete cascade,
  prd_id                  uuid references tower_prds(id) on delete set null,
  wave_id                 uuid references tower_waves(id) on delete set null,
  number                  integer not null,
  title                   text,
  steps                   jsonb not null default '{}'::jsonb,
  subtasks_done           integer,
  subtasks_total          integer,
  coverage_gate           text,
  coverage_gate_reason    text,
  drift_findings          integer,
  pull_requests           jsonb not null default '[]'::jsonb,
  blocked_on_owner_since  timestamptz,
  blocked                 boolean not null default false,
  content_observed_at     timestamptz,

  -- Summary (§8.3).
  first_observed_at       timestamptz,
  shipped_at              timestamptz,
  rework_count            integer not null default 0,
  rework_keys             text[] not null default '{}',
  waiting_seconds         bigint not null default 0,
  waiting_reported        boolean not null default false,
  event_count             integer not null default 0,
  workflow_agents         text[] not null default '{}',
  tokens_total            bigint,
  models                  text[] not null default '{}',
  summary_final_at        timestamptz,

  hidden_at               timestamptz,
  created_at              timestamptz not null default now(),

  constraint uq_tower_issues_repository_number unique (repository_id, number),
  constraint chk_tower_issues_number check (number >= 1),
  constraint chk_tower_issues_subtasks check (
    subtasks_done >= 0 and subtasks_total >= 0 and subtasks_done <= subtasks_total
  ),
  constraint chk_tower_issues_coverage_gate check (coverage_gate in ('PASS', 'FAIL', 'SKIPPED')),
  constraint chk_tower_issues_drift_findings check (drift_findings >= 0),
  constraint chk_tower_issues_pull_requests check (jsonb_typeof(pull_requests) = 'array'),
  constraint chk_tower_issues_counters check (
    rework_count >= 0 and waiting_seconds >= 0 and event_count >= 0
  ),
  constraint chk_tower_issues_tokens_total check (tokens_total >= 0),
  constraint chk_tower_issues_steps check (
    tower.cells_valid(steps, array['plan', 'test_design', 'build', 'quality_gates',
                                   'coverage_gate', 'fidelity_audit', 'merged', 'shipped'])
  )
);

create index idx_tower_issues_repository_shipped on tower_issues (repository_id, shipped_at);
create index idx_tower_issues_wave on tower_issues (wave_id);
create index idx_tower_issues_prd on tower_issues (prd_id);

-- ---------------------------------------------------------------------
-- tower_events (FR-10, D-15, D-22, D-36, D-37)
--   Raw tower events, the only table the retention job empties. push_id is
--   unique per repository, so a replayed event is recognised for as long as
--   its row exists. An event for an item no snapshot has described is stored
--   with placed = false and applied when the item appears.
-- ---------------------------------------------------------------------
create table tower_events (
  id              uuid primary key default gen_random_uuid(),
  repository_id   uuid not null references tower_repositories(id) on delete cascade,
  push_id         uuid not null,
  kind            text not null,
  issue_number    integer,
  prd_slug        text,
  wave_key        text,
  workflow_agent  text,
  observed_at     timestamptz not null,
  received_at     timestamptz not null default now(),
  payload         jsonb not null,
  placed          boolean not null default false,

  constraint uq_tower_events_repository_push unique (repository_id, push_id),
  constraint chk_tower_events_kind check (kind in (
    'step_result', 'stage_result', 'block_raised', 'block_cleared',
    'pull_request_linked', 'changes_requested', 'session_ended'
  )),
  constraint chk_tower_events_issue_number check (issue_number >= 1)
);

create index idx_tower_events_repository_issue on tower_events (repository_id, issue_number);
create index idx_tower_events_unplaced on tower_events (repository_id) where placed = false;

-- ---------------------------------------------------------------------
-- tower_observations (D-34, D-62, D-72, D-77)
--   The per-issue log rework and waiting time are recomputed from, walked in
--   observed_at order. kind / key / value:
--     step    -- an issue-step key of §5.2 / one of the five results
--     block   -- `owner` or `other` (a block not on the owner) / raised, cleared
--     review  -- the review id / changes_requested
--   drift_findings is set on audit observations from snapshots only. The key
--   uses NULLS NOT DISTINCT (PostgreSQL 15+), so an observation with a null
--   drift_findings reported twice is still stored once.
-- ---------------------------------------------------------------------
create table tower_observations (
  id              bigint generated always as identity primary key,
  issue_id        uuid not null references tower_issues(id) on delete cascade,
  kind            text not null,
  key             text not null,
  value           text not null,
  observed_at     timestamptz not null,
  drift_findings  integer,

  constraint chk_tower_observations_kind_key_value check (
    case kind
      when 'step' then
        key in ('plan', 'test_design', 'build', 'quality_gates',
                'coverage_gate', 'fidelity_audit', 'merged', 'shipped')
        and value in ('passed', 'failed', 'skipped', 'in_progress', 'pending')
      when 'block' then
        key in ('owner', 'other') and value in ('raised', 'cleared')
      when 'review' then
        value = 'changes_requested'
      else false
    end
  ),
  constraint chk_tower_observations_drift_findings check (drift_findings >= 0)
);

create unique index uq_tower_observations_key
  on tower_observations (issue_id, kind, key, value, observed_at, drift_findings)
  nulls not distinct;
create index idx_tower_observations_issue_observed on tower_observations (issue_id, observed_at);

-- ---------------------------------------------------------------------
-- RLS: deny-all from creation, no policy, consistent with every other table.
-- Only service_role (which bypasses RLS) reads and writes. Covered by the
-- schema-enumerated rls-deny-all.test.ts without an edit, and by
-- tower-schema.test.ts.
-- ---------------------------------------------------------------------
alter table tower_repositories   enable row level security;
alter table tower_tokens         enable row level security;
alter table tower_change_markers enable row level security;
alter table tower_pushes         enable row level security;
alter table tower_prds           enable row level security;
alter table tower_waves          enable row level security;
alter table tower_issues         enable row level security;
alter table tower_events         enable row level security;
alter table tower_observations   enable row level security;
