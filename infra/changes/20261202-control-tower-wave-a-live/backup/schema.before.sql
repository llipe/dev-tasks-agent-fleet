


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "public"."artifact_type" AS ENUM (
    'pull_request',
    'audit_report',
    'diff',
    'file'
);


ALTER TYPE "public"."artifact_type" OWNER TO "postgres";


CREATE TYPE "public"."cadence_kind" AS ENUM (
    'hourly',
    'daily',
    'weekly',
    'every_n_hours',
    'advanced'
);


ALTER TYPE "public"."cadence_kind" OWNER TO "postgres";


CREATE TYPE "public"."log_level" AS ENUM (
    'debug',
    'info',
    'warn',
    'error'
);


ALTER TYPE "public"."log_level" OWNER TO "postgres";


CREATE TYPE "public"."notification_kind" AS ENUM (
    'run_failed',
    'schedule_auto_paused',
    'pr_opened',
    'run_succeeded',
    'webhook_rule_auto_disabled'
);


ALTER TYPE "public"."notification_kind" OWNER TO "postgres";


CREATE TYPE "public"."run_outcome" AS ENUM (
    'fixed',
    'partial',
    'no_vulnerabilities',
    'needs_review',
    'not_applicable',
    'no_findings'
);


ALTER TYPE "public"."run_outcome" OWNER TO "postgres";


CREATE TYPE "public"."run_status" AS ENUM (
    'queued',
    'running',
    'succeeded',
    'failed',
    'timed_out',
    'failed_to_start',
    'canceled'
);


ALTER TYPE "public"."run_status" OWNER TO "postgres";


CREATE TYPE "public"."schedule_state" AS ENUM (
    'active',
    'paused',
    'blocked'
);


ALTER TYPE "public"."schedule_state" OWNER TO "postgres";


CREATE TYPE "public"."step_status" AS ENUM (
    'pending',
    'running',
    'succeeded',
    'failed',
    'skipped'
);


ALTER TYPE "public"."step_status" OWNER TO "postgres";


CREATE TYPE "public"."trigger_type" AS ENUM (
    'manual',
    'schedule',
    'webhook'
);


ALTER TYPE "public"."trigger_type" OWNER TO "postgres";


CREATE TYPE "public"."webhook_outcome" AS ENUM (
    'received',
    'unauthorized',
    'duplicate',
    'ignored',
    'no_match',
    'route_rejected',
    'skipped',
    'fired'
);


ALTER TYPE "public"."webhook_outcome" OWNER TO "postgres";


CREATE TYPE "public"."webhook_source" AS ENUM (
    'github',
    'generic'
);


ALTER TYPE "public"."webhook_source" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reap_stale_runs"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_count integer := 0;
  v_run   record;
begin
  -- 1. running that exceeded max_runtime + grace
  for v_run in
    select id, max_runtime_seconds, grace_seconds
    from runs
    where status = 'running'
      and started_at is not null
      and now() > started_at + make_interval(secs => max_runtime_seconds + grace_seconds)
    for update skip locked
  loop
    update runs
       set status = 'timed_out',
           finished_at = now(),
           error_code = 'RUNTIME_TIMEOUT',
           error_message = format(
             'No completion report after %s s (max_runtime %s + grace %s).',
             v_run.max_runtime_seconds + v_run.grace_seconds,
             v_run.max_runtime_seconds, v_run.grace_seconds)
     where id = v_run.id;

    insert into run_events (run_id, seq, level, message, data)
    select v_run.id,
           coalesce((select max(seq) from run_events where run_id = v_run.id), 0) + 1,
           'error',
           'The system marked this run as timed_out: the agent never reported completion.',
           jsonb_build_object('reaped_by', 'reap_stale_runs', 'reason', 'RUNTIME_TIMEOUT');

    -- Close any steps left open, mirroring the agent's own failure path
    -- (technical-guidelines section 8). Does not assume steps exist.
    update run_steps
       set status = 'failed',
           finished_at = now(),
           error_message = 'Closed by reap_stale_runs: the run was marked timed_out (RUNTIME_TIMEOUT).'
     where run_id = v_run.id
       and status in ('running', 'pending');

    v_count := v_count + 1;
  end loop;

  -- 2. queued that never started
  for v_run in
    select id, start_timeout_seconds
    from runs
    where status = 'queued'
      and now() > queued_at + make_interval(secs => start_timeout_seconds)
    for update skip locked
  loop
    update runs
       set status = 'failed_to_start',
           finished_at = now(),
           error_code = 'START_TIMEOUT',
           error_message = format('The agent did not report a start after %s s.', v_run.start_timeout_seconds)
     where id = v_run.id;

    insert into run_events (run_id, seq, level, message, data)
    select v_run.id,
           coalesce((select max(seq) from run_events where run_id = v_run.id), 0) + 1,
           'error',
           'The invocation never reported a start. Check the runtime in AgentCore.',
           jsonb_build_object('reaped_by', 'reap_stale_runs', 'reason', 'START_TIMEOUT');

    -- A failed_to_start run normally has no steps, but we do not assume so:
    -- the update is a safe 0-row no-op when there are no open steps.
    update run_steps
       set status = 'failed',
           finished_at = now(),
           error_message = 'Closed by reap_stale_runs: the invocation was marked failed_to_start (START_TIMEOUT).'
     where run_id = v_run.id
       and status in ('running', 'pending');

    v_count := v_count + 1;
  end loop;

  return v_count;
end $$;


ALTER FUNCTION "public"."reap_stale_runs"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."rls_auto_enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."scheduler_preview_next_runs"("p_kind" "public"."cadence_kind", "p_minute" integer DEFAULT NULL::integer, "p_hour" integer DEFAULT NULL::integer, "p_weekday" integer DEFAULT NULL::integer, "p_interval_hours" integer DEFAULT NULL::integer, "p_cron" "text" DEFAULT NULL::"text", "p_timezone" "text" DEFAULT 'America/Santiago'::"text", "p_count" integer DEFAULT 3) RETURNS timestamp with time zone[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'scheduler'
    AS $$
  select coalesce(array_agg(t order by t), '{}')
    from scheduler.preview_next_runs(
           p_kind, p_minute, p_hour, p_weekday, p_interval_hours,
           p_cron, p_timezone, greatest(least(p_count, 10), 0), now()) as t;
$$;


ALTER FUNCTION "public"."scheduler_preview_next_runs"("p_kind" "public"."cadence_kind", "p_minute" integer, "p_hour" integer, "p_weekday" integer, "p_interval_hours" integer, "p_cron" "text", "p_timezone" "text", "p_count" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."scheduler_preview_next_runs"("p_kind" "public"."cadence_kind", "p_minute" integer, "p_hour" integer, "p_weekday" integer, "p_interval_hours" integer, "p_cron" "text", "p_timezone" "text", "p_count" integer) IS 'Phase 4 (S-162): public PostgREST-exposed wrapper over scheduler.preview_next_runs for the new/edit dialog''s next-runs preview (SD-T6). Returns up to p_count (capped 10) next instants for a candidate cadence.';



CREATE OR REPLACE FUNCTION "public"."scheduler_record_fire_failure"("p_schedule_id" "uuid", "p_error" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_count      integer;
  v_threshold  integer;
  v_agent_id   uuid;
  v_repo_id    uuid;
  v_name       text;
  v_agent_name text;
  v_repo_name  text;
begin
  -- Increment atomically and capture the new count + the context we need for a
  -- possible notification, all under the row lock.
  update schedules
     set consecutive_failures = consecutive_failures + 1,
         last_fire_error      = p_error
   where id = p_schedule_id
   returning consecutive_failures, auto_pause_threshold, agent_id, repository_id, name
        into v_count, v_threshold, v_agent_id, v_repo_id, v_name;

  if not found then
    return; -- schedule vanished; nothing to do
  end if;

  -- Trip the breaker exactly once: only when we CROSS the threshold (==), not
  -- on every subsequent failure, so a schedule that is already paused does not
  -- re-notify. (A paused schedule is not fired, so in practice we only reach
  -- here again if it was resumed.)
  if v_count = v_threshold then
    update schedules
       set state = 'paused',
           block_reason = 'auto_paused:consecutive_failures',
           blocked_at = now()
     where id = p_schedule_id;

    select a.name, r.full_name
      into v_agent_name, v_repo_name
      from agents a
      left join repositories r on r.id = v_repo_id
     where a.id = v_agent_id;

    insert into notifications (kind, schedule_id, agent_id, repository_id, title, detail, data)
    values (
      'schedule_auto_paused',
      p_schedule_id,
      v_agent_id,
      v_repo_id,
      format('Schedule auto-paused after %s consecutive failures', v_threshold),
      format('%s%s · last error %s',
             coalesce(v_agent_name, 'agent'),
             case when v_repo_name is not null then ' · ' || v_repo_name else '' end,
             p_error),
      jsonb_build_object('consecutive_failures', v_count, 'threshold', v_threshold)
    );
  end if;
end $$;


ALTER FUNCTION "public"."scheduler_record_fire_failure"("p_schedule_id" "uuid", "p_error" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_run_duration"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if new.finished_at is not null and new.started_at is not null then
    new.duration_ms = (extract(epoch from (new.finished_at - new.started_at)) * 1000)::int;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."set_run_duration"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  return new;
end $$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_bot_login"() RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'webhook', 'pg_temp'
    AS $$
  select webhook.bot_login()
$$;


ALTER FUNCTION "public"."webhook_bot_login"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_create_endpoint"("p_name" "text", "p_source" "public"."webhook_source", "p_event_allowlist" "text"[], "p_ignore_bot_author" boolean, "p_signature_header" "text", "p_delivery_id_header" "text", "p_url_token" "text", "p_secret" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'webhook', 'pg_temp'
    AS $$
declare
  v_id uuid;
begin
  insert into webhook_endpoints
    (name, source, event_allowlist, ignore_bot_author, signature_header, delivery_id_header, url_token)
  values
    (p_name, p_source, p_event_allowlist, p_ignore_bot_author, p_signature_header, p_delivery_id_header, p_url_token)
  returning id into v_id;
  perform webhook.set_endpoint_secret(v_id, p_secret);
  return v_id;
end $$;


ALTER FUNCTION "public"."webhook_create_endpoint"("p_name" "text", "p_source" "public"."webhook_source", "p_event_allowlist" "text"[], "p_ignore_bot_author" boolean, "p_signature_header" "text", "p_delivery_id_header" "text", "p_url_token" "text", "p_secret" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_create_rule"("p_endpoint_id" "uuid", "p_rule" "jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_id  uuid;
  v_pos integer;
begin
  perform 1 from webhook_endpoints where id = p_endpoint_id for update;
  if not found then
    raise exception 'unknown webhook endpoint' using errcode = '23503';
  end if;
  select coalesce(max(position) + 1, 0) into v_pos from webhook_rules where endpoint_id = p_endpoint_id;

  insert into webhook_rules (
    endpoint_id, position, name, event_types, conditions, is_default, agent_id,
    repo_mode, repository_id, repo_payload_field, params,
    auto_disable_threshold, notify_on_success, is_enabled
  ) values (
    p_endpoint_id,
    v_pos,
    coalesce(p_rule->>'name', ''),
    coalesce(array(select jsonb_array_elements_text(p_rule->'event_types')), '{}'),
    coalesce(p_rule->'conditions', '[]'::jsonb),
    coalesce((p_rule->>'is_default')::boolean, false),
    (p_rule->>'agent_id')::uuid,
    p_rule->>'repo_mode',
    nullif(p_rule->>'repository_id', '')::uuid,
    p_rule->>'repo_payload_field',
    coalesce(p_rule->'params', '{}'::jsonb),
    coalesce((p_rule->>'auto_disable_threshold')::integer, 3),
    coalesce((p_rule->>'notify_on_success')::boolean, false),
    coalesce((p_rule->>'is_enabled')::boolean, true)
  )
  returning id into v_id;
  return v_id;
end $$;


ALTER FUNCTION "public"."webhook_create_rule"("p_endpoint_id" "uuid", "p_rule" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_delete_endpoint"("p_endpoint_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'webhook', 'pg_temp'
    AS $$
begin
  perform webhook.delete_endpoint_secret(p_endpoint_id);
  delete from webhook_endpoints where id = p_endpoint_id;
end $$;


ALTER FUNCTION "public"."webhook_delete_endpoint"("p_endpoint_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_delivery_retention_days"() RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'webhook', 'pg_temp'
    AS $$
  select webhook.delivery_retention_days()
$$;


ALTER FUNCTION "public"."webhook_delivery_retention_days"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_endpoint_secret"("p_endpoint_id" "uuid") RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'webhook', 'pg_temp'
    AS $$
  select webhook.read_endpoint_secret(p_endpoint_id)
$$;


ALTER FUNCTION "public"."webhook_endpoint_secret"("p_endpoint_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_guardrail"("p_agent_id" "uuid", "p_repository_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'scheduler', 'pg_temp'
    AS $$
begin
  if scheduler.has_active_run(p_agent_id, p_repository_id) then
    return 'overlap';
  end if;
  if scheduler.open_pr_block_run(p_agent_id, p_repository_id, null) is not null then
    return 'open_pr';
  end if;
  if scheduler.in_flight_scheduled_runs() >= scheduler.max_inflight() then
    return 'concurrency_cap';
  end if;
  return null;
end $$;


ALTER FUNCTION "public"."webhook_guardrail"("p_agent_id" "uuid", "p_repository_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_record_rule_result"("p_rule_id" "uuid", "p_ok" boolean, "p_error" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_count     integer;
  v_threshold integer;
  v_enabled   boolean;
  v_agent_id  uuid;
  v_rule_name text;
  v_ep_name   text;
begin
  if p_ok then
    update webhook_rules set consecutive_failures = 0 where id = p_rule_id;
    return;
  end if;

  update webhook_rules
     set consecutive_failures = consecutive_failures + 1
   where id = p_rule_id
   returning consecutive_failures, auto_disable_threshold, is_enabled, agent_id, name
        into v_count, v_threshold, v_enabled, v_agent_id, v_rule_name;

  if v_count is null then
    return; -- rule deleted meanwhile
  end if;

  if v_enabled and v_count >= v_threshold then
    update webhook_rules set is_enabled = false where id = p_rule_id;
    select e.name into v_ep_name
      from webhook_rules r join webhook_endpoints e on e.id = r.endpoint_id
     where r.id = p_rule_id;
    insert into notifications (kind, webhook_rule_id, agent_id, title, detail)
    values (
      'webhook_rule_auto_disabled',
      p_rule_id,
      v_agent_id,
      format('Webhook rule disabled after %s consecutive failures (%s%s)',
             v_count,
             coalesce(nullif(v_ep_name, ''), 'endpoint'),
             case when coalesce(v_rule_name, '') <> '' then ' / ' || v_rule_name else '' end),
      left(coalesce(p_error, ''), 500)
    );
  end if;
end $$;


ALTER FUNCTION "public"."webhook_record_rule_result"("p_rule_id" "uuid", "p_ok" boolean, "p_error" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_reorder_rules"("p_endpoint_id" "uuid", "p_rule_ids" "uuid"[]) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_current uuid[];
begin
  perform 1 from webhook_endpoints where id = p_endpoint_id for update;
  if not found then
    raise exception 'unknown webhook endpoint' using errcode = '23503';
  end if;

  select coalesce(array_agg(id order by id), '{}') into v_current
    from webhook_rules where endpoint_id = p_endpoint_id;

  if coalesce(array_length(p_rule_ids, 1), 0) <> coalesce(array_length(v_current, 1), 0)
     or (select count(distinct x) from unnest(p_rule_ids) x) <> coalesce(array_length(p_rule_ids, 1), 0)
     or (select array_agg(x order by x) from unnest(p_rule_ids) x) is distinct from
        (case when array_length(v_current, 1) is null then null else v_current end) then
    raise exception 'rule ids must be exactly this endpoint''s rules' using errcode = '22023';
  end if;

  update webhook_rules r
     set position = o.ord - 1
    from unnest(p_rule_ids) with ordinality as o(id, ord)
   where r.id = o.id
     and r.endpoint_id = p_endpoint_id;
end $$;


ALTER FUNCTION "public"."webhook_reorder_rules"("p_endpoint_id" "uuid", "p_rule_ids" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_rotate_endpoint_secret"("p_endpoint_id" "uuid", "p_secret" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'webhook', 'pg_temp'
    AS $$
begin
  perform webhook.set_endpoint_secret(p_endpoint_id, p_secret);
end $$;


ALTER FUNCTION "public"."webhook_rotate_endpoint_secret"("p_endpoint_id" "uuid", "p_secret" "text") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."agents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "version" "text" DEFAULT '0.1.0'::"text" NOT NULL,
    "runtime_arn" "text" NOT NULL,
    "runtime_qualifier" "text" DEFAULT 'DEFAULT'::"text" NOT NULL,
    "params_schema" "jsonb" DEFAULT '{"type": "object", "properties": {}}'::"jsonb" NOT NULL,
    "default_params" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "requires_repository" boolean DEFAULT true NOT NULL,
    "max_runtime_seconds" integer DEFAULT 900 NOT NULL,
    "grace_seconds" integer DEFAULT 60 NOT NULL,
    "start_timeout_seconds" integer DEFAULT 300 NOT NULL,
    "is_enabled" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."agents" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."github_installations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "github_org_slug" "text" NOT NULL,
    "installation_id" bigint NOT NULL,
    "app_id" bigint NOT NULL,
    "private_key_secret_arn" "text",
    "is_enabled" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."github_installations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "kind" "public"."notification_kind" NOT NULL,
    "schedule_id" "uuid",
    "agent_id" "uuid",
    "repository_id" "uuid",
    "run_id" "uuid",
    "title" "text" NOT NULL,
    "detail" "text",
    "data" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "read_at" timestamp with time zone,
    "emailed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "webhook_rule_id" "uuid"
);


ALTER TABLE "public"."notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."repositories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "installation_id" "uuid" NOT NULL,
    "github_repo_id" bigint,
    "full_name" "text" NOT NULL,
    "default_branch" "text" DEFAULT 'main'::"text" NOT NULL,
    "is_enabled" boolean DEFAULT true NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "archived_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."repositories" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."run_artifacts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "run_id" "uuid" NOT NULL,
    "type" "public"."artifact_type" NOT NULL,
    "title" "text",
    "url" "text",
    "storage_path" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."run_artifacts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."run_events" (
    "id" bigint NOT NULL,
    "run_id" "uuid" NOT NULL,
    "step_id" "uuid",
    "seq" integer NOT NULL,
    "ts" timestamp with time zone DEFAULT "now"() NOT NULL,
    "level" "public"."log_level" DEFAULT 'info'::"public"."log_level" NOT NULL,
    "message" "text" NOT NULL,
    "data" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."run_events" OWNER TO "postgres";


ALTER TABLE "public"."run_events" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."run_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."run_steps" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "run_id" "uuid" NOT NULL,
    "seq" integer NOT NULL,
    "key" "text" NOT NULL,
    "title" "text",
    "status" "public"."step_status" DEFAULT 'pending'::"public"."step_status" NOT NULL,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "error_message" "text",
    "data" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."run_steps" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."runs" (
    "id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "agent_version" "text" NOT NULL,
    "repository_id" "uuid",
    "installation_id" "uuid",
    "trigger_type" "public"."trigger_type" DEFAULT 'manual'::"public"."trigger_type" NOT NULL,
    "triggered_by" "text",
    "params" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "idempotency_key" "text",
    "session_id" "text",
    "runtime_invocation_id" "text",
    "status" "public"."run_status" DEFAULT 'queued'::"public"."run_status" NOT NULL,
    "queued_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "duration_ms" integer,
    "last_heartbeat_at" timestamp with time zone,
    "max_runtime_seconds" integer NOT NULL,
    "grace_seconds" integer DEFAULT 60 NOT NULL,
    "start_timeout_seconds" integer DEFAULT 300 NOT NULL,
    "outcome" "public"."run_outcome",
    "error_code" "text",
    "error_message" "text",
    "result" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "metrics" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "chk_runs_terminal_outcome" CHECK ((("status" <> 'succeeded'::"public"."run_status") OR ("outcome" IS NOT NULL)))
);


ALTER TABLE "public"."runs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."schedules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "repository_id" "uuid",
    "installation_id" "uuid",
    "name" "text",
    "params" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "cadence_kind" "public"."cadence_kind" NOT NULL,
    "cadence_minute" smallint,
    "cadence_hour" smallint,
    "cadence_weekday" smallint,
    "cadence_interval_hours" smallint,
    "cadence_cron" "text",
    "timezone" "text" DEFAULT 'America/Santiago'::"text" NOT NULL,
    "state" "public"."schedule_state" DEFAULT 'active'::"public"."schedule_state" NOT NULL,
    "is_enabled" boolean DEFAULT true NOT NULL,
    "consecutive_failures" integer DEFAULT 0 NOT NULL,
    "auto_pause_threshold" integer DEFAULT 3 NOT NULL,
    "block_reason" "text",
    "blocked_at" timestamp with time zone,
    "last_skipped_reason" "text",
    "last_skipped_at" timestamp with time zone,
    "pr_block_run_id" "uuid",
    "pr_block_cleared_at" timestamp with time zone,
    "notify_on_success" boolean DEFAULT false NOT NULL,
    "last_fired_at" timestamp with time zone,
    "last_run_id" "uuid",
    "next_run_at" timestamp with time zone,
    "last_fire_error" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "chk_schedule_auto_pause_threshold" CHECK (("auto_pause_threshold" >= 1)),
    CONSTRAINT "chk_schedule_cadence" CHECK (
CASE "cadence_kind"
    WHEN 'hourly'::"public"."cadence_kind" THEN ("cadence_minute" IS NOT NULL)
    WHEN 'daily'::"public"."cadence_kind" THEN (("cadence_minute" IS NOT NULL) AND ("cadence_hour" IS NOT NULL))
    WHEN 'weekly'::"public"."cadence_kind" THEN (("cadence_minute" IS NOT NULL) AND ("cadence_hour" IS NOT NULL) AND ("cadence_weekday" IS NOT NULL))
    WHEN 'every_n_hours'::"public"."cadence_kind" THEN (("cadence_interval_hours" IS NOT NULL) AND ("cadence_interval_hours" >= 1))
    WHEN 'advanced'::"public"."cadence_kind" THEN ("cadence_cron" IS NOT NULL)
    ELSE NULL::boolean
END)
);


ALTER TABLE "public"."schedules" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."v_runs" AS
 SELECT "r"."id",
    "r"."agent_id",
    "r"."agent_version",
    "r"."repository_id",
    "r"."installation_id",
    "r"."trigger_type",
    "r"."triggered_by",
    "r"."params",
    "r"."idempotency_key",
    "r"."session_id",
    "r"."runtime_invocation_id",
    "r"."status",
    "r"."queued_at",
    "r"."started_at",
    "r"."finished_at",
    "r"."duration_ms",
    "r"."last_heartbeat_at",
    "r"."max_runtime_seconds",
    "r"."grace_seconds",
    "r"."start_timeout_seconds",
    "r"."outcome",
    "r"."error_code",
    "r"."error_message",
    "r"."result",
    "r"."metrics",
    "r"."created_at",
    "r"."updated_at",
    "a"."slug" AS "agent_slug",
    "a"."name" AS "agent_name",
    "rp"."full_name" AS "repository_full_name",
        CASE
            WHEN (("r"."status" = 'running'::"public"."run_status") AND ("now"() > ("r"."started_at" + "make_interval"("secs" => (("r"."max_runtime_seconds" + "r"."grace_seconds"))::double precision)))) THEN 'timed_out'::"public"."run_status"
            WHEN (("r"."status" = 'queued'::"public"."run_status") AND ("now"() > ("r"."queued_at" + "make_interval"("secs" => ("r"."start_timeout_seconds")::double precision)))) THEN 'failed_to_start'::"public"."run_status"
            ELSE "r"."status"
        END AS "effective_status"
   FROM (("public"."runs" "r"
     JOIN "public"."agents" "a" ON (("a"."id" = "r"."agent_id")))
     LEFT JOIN "public"."repositories" "rp" ON (("rp"."id" = "r"."repository_id")));


ALTER VIEW "public"."v_runs" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."v_schedules" WITH ("security_invoker"='true') AS
 SELECT "s"."id",
    "s"."agent_id",
    "s"."repository_id",
    "s"."installation_id",
    "s"."name",
    "s"."params",
    "s"."cadence_kind",
    "s"."cadence_minute",
    "s"."cadence_hour",
    "s"."cadence_weekday",
    "s"."cadence_interval_hours",
    "s"."cadence_cron",
    "s"."timezone",
    "s"."state",
    "s"."is_enabled",
    "s"."consecutive_failures",
    "s"."auto_pause_threshold",
    "s"."block_reason",
    "s"."blocked_at",
    "s"."last_skipped_reason",
    "s"."last_skipped_at",
    "s"."pr_block_run_id",
    "s"."pr_block_cleared_at",
    "s"."notify_on_success",
    "s"."last_fired_at",
    "s"."last_run_id",
    "s"."next_run_at",
    "s"."last_fire_error",
    "s"."created_at",
    "s"."updated_at",
    "a"."name" AS "agent_name",
    "a"."slug" AS "agent_slug",
    "a"."is_enabled" AS "agent_is_enabled",
    "r"."full_name" AS "repository_full_name",
    "r"."default_branch" AS "repository_default_branch",
    "lr"."effective_status" AS "last_run_status",
    "lr"."outcome" AS "last_run_outcome",
    "lr"."finished_at" AS "last_run_finished_at"
   FROM ((("public"."schedules" "s"
     JOIN "public"."agents" "a" ON (("a"."id" = "s"."agent_id")))
     LEFT JOIN "public"."repositories" "r" ON (("r"."id" = "s"."repository_id")))
     LEFT JOIN "public"."v_runs" "lr" ON (("lr"."id" = "s"."last_run_id")));


ALTER VIEW "public"."v_schedules" OWNER TO "postgres";


COMMENT ON VIEW "public"."v_schedules" IS 'Phase 4 (S-161): schedules + joined agent/repository display columns + the last produced run''s effective_status/outcome/finished_at, for the /schedules list read path (mirrors v_runs, SD4). security_invoker so base-table RLS applies.';



CREATE TABLE IF NOT EXISTS "public"."webhook_deliveries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "endpoint_id" "uuid" NOT NULL,
    "delivery_id" "text",
    "dedup_key" "text",
    "event_type" "text",
    "outcome" "public"."webhook_outcome" DEFAULT 'received'::"public"."webhook_outcome" NOT NULL,
    "matched_rule_id" "uuid",
    "run_id" "uuid",
    "reason" "text",
    "received_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "chk_webhook_deliveries_dedup_key_len" CHECK (("char_length"("dedup_key") <= 200)),
    CONSTRAINT "chk_webhook_deliveries_delivery_id_len" CHECK (("char_length"("delivery_id") <= 200)),
    CONSTRAINT "chk_webhook_deliveries_event_type_len" CHECK (("char_length"("event_type") <= 100)),
    CONSTRAINT "chk_webhook_deliveries_reason_len" CHECK (("char_length"("reason") <= 500)),
    CONSTRAINT "chk_webhook_deliveries_unauthorized_no_key" CHECK ((("outcome" <> 'unauthorized'::"public"."webhook_outcome") OR ("dedup_key" IS NULL)))
);


ALTER TABLE "public"."webhook_deliveries" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."webhook_endpoints" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" DEFAULT ''::"text" NOT NULL,
    "url_token" "text" NOT NULL,
    "source" "public"."webhook_source" DEFAULT 'github'::"public"."webhook_source" NOT NULL,
    "signature_header" "text" DEFAULT 'x-hub-signature-256'::"text" NOT NULL,
    "delivery_id_header" "text" DEFAULT 'x-github-delivery'::"text" NOT NULL,
    "event_allowlist" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "ignore_bot_author" boolean DEFAULT true NOT NULL,
    "is_enabled" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "chk_webhook_endpoints_delivery_id_header" CHECK (("delivery_id_header" ~ '^[a-z0-9-]{1,64}$'::"text")),
    CONSTRAINT "chk_webhook_endpoints_name_len" CHECK (("char_length"("name") <= 100)),
    CONSTRAINT "chk_webhook_endpoints_signature_header" CHECK (("signature_header" ~ '^[a-z0-9-]{1,64}$'::"text")),
    CONSTRAINT "chk_webhook_endpoints_url_token" CHECK (("url_token" ~ '^[A-Za-z0-9_-]{32,64}$'::"text"))
);


ALTER TABLE "public"."webhook_endpoints" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."webhook_rules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "endpoint_id" "uuid" NOT NULL,
    "position" integer NOT NULL,
    "name" "text" DEFAULT ''::"text" NOT NULL,
    "event_types" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "conditions" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "is_default" boolean DEFAULT false NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "repo_mode" "text" DEFAULT 'payload_field'::"text" NOT NULL,
    "repository_id" "uuid",
    "repo_payload_field" "text",
    "params" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "consecutive_failures" integer DEFAULT 0 NOT NULL,
    "auto_disable_threshold" integer DEFAULT 3 NOT NULL,
    "is_enabled" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notify_on_success" boolean DEFAULT false NOT NULL,
    CONSTRAINT "chk_webhook_rules_conditions_array" CHECK (("jsonb_typeof"("conditions") = 'array'::"text")),
    CONSTRAINT "chk_webhook_rules_failures" CHECK (("consecutive_failures" >= 0)),
    CONSTRAINT "chk_webhook_rules_name_len" CHECK (("char_length"("name") <= 100)),
    CONSTRAINT "chk_webhook_rules_params_object" CHECK (("jsonb_typeof"("params") = 'object'::"text")),
    CONSTRAINT "chk_webhook_rules_position" CHECK (("position" >= 0)),
    CONSTRAINT "chk_webhook_rules_repo_mode" CHECK (("repo_mode" = ANY (ARRAY['fixed'::"text", 'payload_field'::"text"]))),
    CONSTRAINT "chk_webhook_rules_repo_target" CHECK (
CASE "repo_mode"
    WHEN 'fixed'::"text" THEN ("repository_id" IS NOT NULL)
    WHEN 'payload_field'::"text" THEN (("repo_payload_field" IS NOT NULL) AND (("char_length"("repo_payload_field") >= 1) AND ("char_length"("repo_payload_field") <= 200)))
    ELSE NULL::boolean
END),
    CONSTRAINT "chk_webhook_rules_threshold" CHECK (("auto_disable_threshold" >= 1))
);


ALTER TABLE "public"."webhook_rules" OWNER TO "postgres";


ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."github_installations"
    ADD CONSTRAINT "github_installations_github_org_slug_key" UNIQUE ("github_org_slug");



ALTER TABLE ONLY "public"."github_installations"
    ADD CONSTRAINT "github_installations_installation_id_key" UNIQUE ("installation_id");



ALTER TABLE ONLY "public"."github_installations"
    ADD CONSTRAINT "github_installations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."repositories"
    ADD CONSTRAINT "repositories_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."run_artifacts"
    ADD CONSTRAINT "run_artifacts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."run_events"
    ADD CONSTRAINT "run_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."run_steps"
    ADD CONSTRAINT "run_steps_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."runs"
    ADD CONSTRAINT "runs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."schedules"
    ADD CONSTRAINT "schedules_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "uq_notifications_run_kind" UNIQUE ("run_id", "kind");



ALTER TABLE ONLY "public"."repositories"
    ADD CONSTRAINT "uq_repositories_full_name" UNIQUE ("installation_id", "full_name");



ALTER TABLE ONLY "public"."run_events"
    ADD CONSTRAINT "uq_run_events_seq" UNIQUE ("run_id", "seq");



ALTER TABLE ONLY "public"."run_steps"
    ADD CONSTRAINT "uq_run_steps_seq" UNIQUE ("run_id", "seq");



ALTER TABLE ONLY "public"."webhook_deliveries"
    ADD CONSTRAINT "uq_webhook_deliveries_dedup" UNIQUE ("endpoint_id", "dedup_key");



ALTER TABLE ONLY "public"."webhook_endpoints"
    ADD CONSTRAINT "uq_webhook_endpoints_url_token" UNIQUE ("url_token");



ALTER TABLE ONLY "public"."webhook_rules"
    ADD CONSTRAINT "uq_webhook_rules_endpoint_position" UNIQUE ("endpoint_id", "position") DEFERRABLE;



ALTER TABLE ONLY "public"."webhook_deliveries"
    ADD CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."webhook_endpoints"
    ADD CONSTRAINT "webhook_endpoints_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."webhook_rules"
    ADD CONSTRAINT "webhook_rules_pkey" PRIMARY KEY ("id");



CREATE INDEX "idx_notifications_created" ON "public"."notifications" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_notifications_undelivered" ON "public"."notifications" USING "btree" ("created_at") WHERE ("emailed_at" IS NULL);



CREATE INDEX "idx_notifications_unread" ON "public"."notifications" USING "btree" ("created_at" DESC) WHERE ("read_at" IS NULL);



CREATE INDEX "idx_notifications_webhook_rule" ON "public"."notifications" USING "btree" ("webhook_rule_id") WHERE ("webhook_rule_id" IS NOT NULL);



CREATE INDEX "idx_repositories_enabled" ON "public"."repositories" USING "btree" ("installation_id") WHERE ("is_enabled" AND ("archived_at" IS NULL));



CREATE INDEX "idx_run_artifacts_run" ON "public"."run_artifacts" USING "btree" ("run_id");



CREATE INDEX "idx_run_events_level" ON "public"."run_events" USING "btree" ("run_id", "level") WHERE ("level" = ANY (ARRAY['warn'::"public"."log_level", 'error'::"public"."log_level"]));



CREATE INDEX "idx_run_events_run" ON "public"."run_events" USING "btree" ("run_id", "seq");



CREATE INDEX "idx_run_steps_run" ON "public"."run_steps" USING "btree" ("run_id", "seq");



CREATE INDEX "idx_runs_active" ON "public"."runs" USING "btree" ("status") WHERE ("status" = ANY (ARRAY['queued'::"public"."run_status", 'running'::"public"."run_status"]));



CREATE INDEX "idx_runs_agent" ON "public"."runs" USING "btree" ("agent_id", "created_at" DESC);



CREATE INDEX "idx_runs_created" ON "public"."runs" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_runs_repo" ON "public"."runs" USING "btree" ("repository_id", "created_at" DESC);



CREATE INDEX "idx_schedules_agent" ON "public"."schedules" USING "btree" ("agent_id");



CREATE INDEX "idx_schedules_due" ON "public"."schedules" USING "btree" ("next_run_at") WHERE ("is_enabled" AND ("state" = 'active'::"public"."schedule_state"));



CREATE INDEX "idx_schedules_repo" ON "public"."schedules" USING "btree" ("repository_id");



CREATE INDEX "idx_webhook_deliveries_created" ON "public"."webhook_deliveries" USING "btree" ("created_at");



CREATE INDEX "idx_webhook_deliveries_delivery_id" ON "public"."webhook_deliveries" USING "btree" ("endpoint_id", "delivery_id");



CREATE INDEX "idx_webhook_deliveries_endpoint_created" ON "public"."webhook_deliveries" USING "btree" ("endpoint_id", "created_at" DESC);



CREATE INDEX "idx_webhook_deliveries_run" ON "public"."webhook_deliveries" USING "btree" ("run_id") WHERE ("run_id" IS NOT NULL);



CREATE INDEX "idx_webhook_rules_agent" ON "public"."webhook_rules" USING "btree" ("agent_id");



CREATE UNIQUE INDEX "uq_runs_idempotency" ON "public"."runs" USING "btree" ("idempotency_key") WHERE ("idempotency_key" IS NOT NULL);



CREATE UNIQUE INDEX "uq_webhook_rules_one_default" ON "public"."webhook_rules" USING "btree" ("endpoint_id") WHERE "is_default";



CREATE OR REPLACE TRIGGER "trg_agents_updated" BEFORE UPDATE ON "public"."agents" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_github_installations_updated" BEFORE UPDATE ON "public"."github_installations" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_repositories_updated" BEFORE UPDATE ON "public"."repositories" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_runs_duration" BEFORE INSERT OR UPDATE ON "public"."runs" FOR EACH ROW EXECUTE FUNCTION "public"."set_run_duration"();



CREATE OR REPLACE TRIGGER "trg_runs_updated" BEFORE UPDATE ON "public"."runs" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_schedules_seed_next_run" BEFORE INSERT OR UPDATE ON "public"."schedules" FOR EACH ROW EXECUTE FUNCTION "scheduler"."seed_next_run_at"();



CREATE OR REPLACE TRIGGER "trg_schedules_updated" BEFORE UPDATE ON "public"."schedules" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_webhook_deliveries_updated" BEFORE UPDATE ON "public"."webhook_deliveries" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_webhook_endpoints_updated" BEFORE UPDATE ON "public"."webhook_endpoints" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_webhook_rules_updated" BEFORE UPDATE ON "public"."webhook_rules" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "public"."schedules"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_webhook_rule_id_fkey" FOREIGN KEY ("webhook_rule_id") REFERENCES "public"."webhook_rules"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."repositories"
    ADD CONSTRAINT "repositories_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "public"."github_installations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."run_artifacts"
    ADD CONSTRAINT "run_artifacts_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."run_events"
    ADD CONSTRAINT "run_events_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."run_events"
    ADD CONSTRAINT "run_events_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "public"."run_steps"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."run_steps"
    ADD CONSTRAINT "run_steps_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."runs"
    ADD CONSTRAINT "runs_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."runs"
    ADD CONSTRAINT "runs_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "public"."github_installations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."runs"
    ADD CONSTRAINT "runs_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."schedules"
    ADD CONSTRAINT "schedules_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."schedules"
    ADD CONSTRAINT "schedules_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "public"."github_installations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."schedules"
    ADD CONSTRAINT "schedules_last_run_id_fkey" FOREIGN KEY ("last_run_id") REFERENCES "public"."runs"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."schedules"
    ADD CONSTRAINT "schedules_pr_block_run_id_fkey" FOREIGN KEY ("pr_block_run_id") REFERENCES "public"."runs"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."schedules"
    ADD CONSTRAINT "schedules_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."webhook_deliveries"
    ADD CONSTRAINT "webhook_deliveries_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhook_endpoints"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."webhook_deliveries"
    ADD CONSTRAINT "webhook_deliveries_matched_rule_id_fkey" FOREIGN KEY ("matched_rule_id") REFERENCES "public"."webhook_rules"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."webhook_deliveries"
    ADD CONSTRAINT "webhook_deliveries_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."webhook_rules"
    ADD CONSTRAINT "webhook_rules_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."webhook_rules"
    ADD CONSTRAINT "webhook_rules_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhook_endpoints"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."webhook_rules"
    ADD CONSTRAINT "webhook_rules_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE CASCADE;



ALTER TABLE "public"."agents" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."github_installations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."repositories" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."run_artifacts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."run_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."run_steps" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."runs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."schedules" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."webhook_deliveries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."webhook_endpoints" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."webhook_rules" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."reap_stale_runs"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reap_stale_runs"() TO "service_role";



GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "anon";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."scheduler_preview_next_runs"("p_kind" "public"."cadence_kind", "p_minute" integer, "p_hour" integer, "p_weekday" integer, "p_interval_hours" integer, "p_cron" "text", "p_timezone" "text", "p_count" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."scheduler_preview_next_runs"("p_kind" "public"."cadence_kind", "p_minute" integer, "p_hour" integer, "p_weekday" integer, "p_interval_hours" integer, "p_cron" "text", "p_timezone" "text", "p_count" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."scheduler_record_fire_failure"("p_schedule_id" "uuid", "p_error" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."scheduler_record_fire_failure"("p_schedule_id" "uuid", "p_error" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."set_run_duration"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_run_duration"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_run_duration"() TO "service_role";



GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_bot_login"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_bot_login"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_create_endpoint"("p_name" "text", "p_source" "public"."webhook_source", "p_event_allowlist" "text"[], "p_ignore_bot_author" boolean, "p_signature_header" "text", "p_delivery_id_header" "text", "p_url_token" "text", "p_secret" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_create_endpoint"("p_name" "text", "p_source" "public"."webhook_source", "p_event_allowlist" "text"[], "p_ignore_bot_author" boolean, "p_signature_header" "text", "p_delivery_id_header" "text", "p_url_token" "text", "p_secret" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_create_rule"("p_endpoint_id" "uuid", "p_rule" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_create_rule"("p_endpoint_id" "uuid", "p_rule" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_delete_endpoint"("p_endpoint_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_delete_endpoint"("p_endpoint_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_delivery_retention_days"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_delivery_retention_days"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_endpoint_secret"("p_endpoint_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_endpoint_secret"("p_endpoint_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_guardrail"("p_agent_id" "uuid", "p_repository_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_guardrail"("p_agent_id" "uuid", "p_repository_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_record_rule_result"("p_rule_id" "uuid", "p_ok" boolean, "p_error" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_record_rule_result"("p_rule_id" "uuid", "p_ok" boolean, "p_error" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_reorder_rules"("p_endpoint_id" "uuid", "p_rule_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_reorder_rules"("p_endpoint_id" "uuid", "p_rule_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."webhook_rotate_endpoint_secret"("p_endpoint_id" "uuid", "p_secret" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_rotate_endpoint_secret"("p_endpoint_id" "uuid", "p_secret" "text") TO "service_role";



GRANT ALL ON TABLE "public"."agents" TO "anon";
GRANT ALL ON TABLE "public"."agents" TO "authenticated";
GRANT ALL ON TABLE "public"."agents" TO "service_role";



GRANT ALL ON TABLE "public"."github_installations" TO "anon";
GRANT ALL ON TABLE "public"."github_installations" TO "authenticated";
GRANT ALL ON TABLE "public"."github_installations" TO "service_role";



GRANT ALL ON TABLE "public"."notifications" TO "anon";
GRANT ALL ON TABLE "public"."notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."notifications" TO "service_role";



GRANT ALL ON TABLE "public"."repositories" TO "anon";
GRANT ALL ON TABLE "public"."repositories" TO "authenticated";
GRANT ALL ON TABLE "public"."repositories" TO "service_role";



GRANT ALL ON TABLE "public"."run_artifacts" TO "anon";
GRANT ALL ON TABLE "public"."run_artifacts" TO "authenticated";
GRANT ALL ON TABLE "public"."run_artifacts" TO "service_role";



GRANT ALL ON TABLE "public"."run_events" TO "anon";
GRANT ALL ON TABLE "public"."run_events" TO "authenticated";
GRANT ALL ON TABLE "public"."run_events" TO "service_role";



GRANT ALL ON SEQUENCE "public"."run_events_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."run_events_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."run_events_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."run_steps" TO "anon";
GRANT ALL ON TABLE "public"."run_steps" TO "authenticated";
GRANT ALL ON TABLE "public"."run_steps" TO "service_role";



GRANT ALL ON TABLE "public"."runs" TO "anon";
GRANT ALL ON TABLE "public"."runs" TO "authenticated";
GRANT ALL ON TABLE "public"."runs" TO "service_role";



GRANT ALL ON TABLE "public"."schedules" TO "anon";
GRANT ALL ON TABLE "public"."schedules" TO "authenticated";
GRANT ALL ON TABLE "public"."schedules" TO "service_role";



GRANT ALL ON TABLE "public"."v_runs" TO "anon";
GRANT ALL ON TABLE "public"."v_runs" TO "authenticated";
GRANT ALL ON TABLE "public"."v_runs" TO "service_role";



GRANT ALL ON TABLE "public"."v_schedules" TO "anon";
GRANT ALL ON TABLE "public"."v_schedules" TO "authenticated";
GRANT ALL ON TABLE "public"."v_schedules" TO "service_role";



GRANT ALL ON TABLE "public"."webhook_deliveries" TO "anon";
GRANT ALL ON TABLE "public"."webhook_deliveries" TO "authenticated";
GRANT ALL ON TABLE "public"."webhook_deliveries" TO "service_role";



GRANT ALL ON TABLE "public"."webhook_endpoints" TO "anon";
GRANT ALL ON TABLE "public"."webhook_endpoints" TO "authenticated";
GRANT ALL ON TABLE "public"."webhook_endpoints" TO "service_role";



GRANT ALL ON TABLE "public"."webhook_rules" TO "anon";
GRANT ALL ON TABLE "public"."webhook_rules" TO "authenticated";
GRANT ALL ON TABLE "public"."webhook_rules" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







