import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// L1 — S-219 (#487) TC-219-17 (S-219-AC-8): the tower migrations are additive.
// They create only `tower_*` tables in `public` and objects in the `tower`
// schema, and they never alter, drop, add a policy to, or publish an existing
// object (spec §5.4, D-30). This scans the SQL text, so it runs without a
// database; the Layer 2.5 suites prove the same migrations apply.
//
// Two rule sets (S-220, #488, narrowing verifier S-219 DR-1):
//   - S-219's own files (`_tower_schema`, `_tower_config`) keep the strict
//     rules: functions only in the `tower` schema; no drop, policy,
//     publication or cron at all.
//   - Later tower migrations (S-220's `tower_rotate_token`, S-222's
//     `tower_apply_push`, ...) may also create `public.tower_*` functions, and
//     may drop or alter tower objects, but still never alter or drop a
//     non-tower object, create a policy, or alter a role, database or default
//     privileges.
//
// Both rule sets also refuse, since S-222 (#490, verifier S-220 D-7), any
// statement that reaches a non-tower object another way:
//   - GRANT or REVOKE on a non-tower object, or a role-membership GRANT;
//   - CREATE TRIGGER on a non-tower table;
//   - CREATE VIEW with a non-tower name, or reading a non-tower relation;
//   - INSERT, UPDATE, DELETE, TRUNCATE, MERGE or COPY against a non-tower
//     table, in a statement or in a function body;
//   - dynamic SQL (EXECUTE) in a DO block, a function body or a prepared
//     statement: its target cannot be read from the text, so it is refused
//     whatever it names (verifier S-222 DR-5), with or without a space before
//     its argument (`execute(...)`, S-224 #492 closing the DR-5 remainder).
// Block comments are stripped like line comments before scanning (DR-5).
//
// pg_cron (S-224, #492): S-219's files may not reference the cron schema at
// all, in any spelling (`cron.`, `"cron".`), so not even `unschedule`. A later
// tower migration may call only `cron.schedule` and `cron.unschedule`, only on
// a job named `tower-…`, and a scheduled command may only be
// `$$select tower.<function>()$$`. Every other cron function (`alter_job`,
// `schedule_in_database`, an unschedule by job id, ...) is refused, and so is
// writing `cron.job` (by the DML rule: it is not a tower table). A quoted
// schema or function name (`"cron".schedule(`) is recognised as a cron call
// and refused, since only the unquoted forms above are allowed (verifier
// S-224 DR-6).
//
// The Realtime publication (S-232, #500, verifier A-48): no tower migration
// may alter or create a publication, with ONE exception, allowed only in a
// later tower migration: exactly
//   alter publication supabase_realtime add table [public.]tower_change_markers;
// (D-24: the change marker is the only tower table published). The statement
// is matched whole, up to its semicolon, and removed before the other rules
// run, so any other table, a second table in the same statement, a column
// list, a row filter, `drop table`, `set (publish = ...)`, `for all tables`,
// another publication or a `create publication` is still refused.

const MIGRATIONS = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));
const SCHEMA_FILE = /^\d{14}_tower_schema\.sql$/;
const CONFIG_FILE = /^\d{14}_tower_config\.sql$/;
const isS219File = (f: string) => SCHEMA_FILE.test(f) || CONFIG_FILE.test(f);

const towerFiles = readdirSync(MIGRATIONS)
  .filter((f) => /^\d{14}_tower_[a-z_]+\.sql$/.test(f))
  .sort();

/** The SQL with line comments (`--`) and block comments removed, so prose can name anything. */
function stripComments(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .toLowerCase();
}

/** Every `<keyword> <name>` target in the SQL (name may be schema-qualified). */
function targets(sql: string, keyword: RegExp): string[] {
  const re = new RegExp(
    `${keyword.source}\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?(?:only\\s+)?([a-z0-9_."]+)`,
    "g",
  );
  return [...sql.matchAll(re)].map((m) => m[1]!.replace(/"/g, ""));
}

const isTowerObject = (name: string) =>
  /^(public\.)?tower_[a-z0-9_]+$/.test(name) || /^tower\.[a-z0-9_]+$/.test(name);

const OBJECT_KINDS =
  "(?:table|function|procedure|view|materialized\\s+view|index|sequence|type|schema|trigger|publication|policy|extension)";

/**
 * Every rule a tower migration breaks, as readable strings; empty when clean.
 * `strict` is S-219's rule set.
 */
function violations(input: string, strict: boolean): string[] {
  const out: string[] = [];
  const sql = strict ? input : input.replace(PUBLISH_CHANGE_MARKERS(), " ");
  for (const t of targets(sql, /create\s+(?:unlogged\s+)?table/)) {
    if (!isTowerObject(t)) out.push(`creates non-tower table ${t}`);
  }
  for (const m of sql.matchAll(
    /create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?[a-z0-9_]+\s+on\s+(?:only\s+)?([a-z0-9_.]+)/g,
  )) {
    if (!isTowerObject(m[1]!)) out.push(`indexes non-tower table ${m[1]}`);
  }
  for (const f of targets(sql, /create\s+(?:or\s+replace\s+)?(?:function|procedure)/)) {
    const ok = strict ? /^tower\.[a-z0-9_]+$/.test(f) : isTowerObject(f);
    if (!ok)
      out.push(`creates function ${f} outside ${strict ? "tower." : "tower. / public.tower_"}`);
  }
  for (const s of targets(sql, /create\s+schema/)) {
    if (s !== "tower") out.push(`creates schema ${s}`);
  }
  for (const t of targets(sql, new RegExp(`alter\\s+${OBJECT_KINDS}`))) {
    if (!isTowerObject(t)) out.push(`alters non-tower object ${t}`);
  }
  for (const t of targets(sql, new RegExp(`drop\\s+${OBJECT_KINDS}`))) {
    if (!isTowerObject(t)) out.push(`drops non-tower object ${t}`);
  }
  if (/\balter\s+(?:role|user|database|system|default\s+privileges)\b/.test(sql)) {
    out.push("alters a role, database or default privileges");
  }
  if (/\bcreate\s+policy\b/.test(sql)) out.push("creates a policy");
  if (/\balter\s+publication\b/.test(sql)) out.push("alters a publication");
  if (/\bcreate\s+publication\b/.test(sql)) out.push("creates a publication");
  out.push(...reachViolations(sql));
  if (/references\s+(public\.)?repositories\b/.test(sql)) {
    out.push("references the agent-target repositories table (D-19)");
  }
  if (strict) {
    if (/\bdrop\s/.test(sql)) out.push("drops something");
    if ([...sql.matchAll(CRON_CALL())].some((m) => m[1] === "schedule")) {
      out.push("schedules a cron job");
    }
    for (const m of sql.matchAll(CRON_CALL())) {
      if (m[1] !== "schedule") out.push(`calls cron.${m[1]}`);
    }
    if (/"?\bcron"?\s*\.\s*"?job\b/.test(sql)) out.push("references cron.job");
  } else {
    out.push(...cronViolations(sql));
  }
  return out;
}

/**
 * S-232 (#500, A-48): the one publication statement a later tower migration
 * may hold, whole and up to its semicolon. A fresh RegExp per use (global).
 */
const PUBLISH_CHANGE_MARKERS = () =>
  /\balter\s+publication\s+supabase_realtime\s+add\s+table\s+(?:only\s+)?(?:public\.)?tower_change_markers\s*;/g;

/**
 * Any call of a cron function, schema and function name quoted or not
 * (`cron.schedule(`, `"cron".alter_job(`, `cron."unschedule"(`); group 1 is
 * the function name. A fresh RegExp per use, since it is global.
 */
const CRON_CALL = () => /"?\bcron"?\s*\.\s*"?([a-z0-9_]+)"?\s*\(/g;

/** A string literal naming a tower job: `'tower-prune'`. */
const TOWER_JOB = `'tower-[a-z0-9-]+'`;
/** The only command a tower job may run: one call of a `tower.` function. */
const TOWER_COMMAND = `\\$\\$\\s*select\\s+tower\\.[a-z0-9_]+\\(\\)\\s*;?\\s*\\$\\$`;

/**
 * S-224 (#492): pg_cron calls in a later tower migration. Allowed, exactly:
 * `cron.schedule('tower-…', '<schedule>', $$select tower.f()$$)` and
 * `cron.unschedule('tower-…')`. Anything else naming `cron.` as a function is
 * refused.
 */
function cronViolations(sql: string): string[] {
  const out: string[] = [];
  const schedule = new RegExp(
    `^cron\\.schedule\\s*\\(\\s*${TOWER_JOB}\\s*,\\s*'[0-9*/,\\- ]+'\\s*,\\s*${TOWER_COMMAND}\\s*\\)`,
  );
  const unschedule = new RegExp(`^cron\\.unschedule\\s*\\(\\s*${TOWER_JOB}\\s*\\)`);
  for (const m of sql.matchAll(CRON_CALL())) {
    const call = sql.slice(m.index);
    const fn = m[1]!;
    if (fn === "schedule") {
      if (!schedule.test(call)) out.push("schedules a cron job that is not a tower job");
    } else if (fn === "unschedule") {
      if (!unschedule.test(call)) out.push("unschedules a cron job that is not a tower job");
    } else {
      out.push(`calls cron.${fn}`);
    }
  }
  return out;
}

/** Words a DML pattern can capture that are not a target (`update on`, `do update set`). */
const NOT_A_TARGET = new Set(["on", "of", "or", "set", "only", "table", "from", "to", "into"]);

/** Splits `a, b(c, d), e` at top-level commas and drops argument lists. */
function objectList(text: string): string[] {
  return text
    .replace(/\([^()]*\)/g, "")
    .split(",")
    .map((x) => x.trim().replace(/"/g, ""))
    .filter((x) => x.length > 0);
}

const NAME = `([a-z0-9_."]+)`;

/** S-222 (verifier S-220 D-7): grants, triggers, views, DML and DO-block dynamic SQL. */
function reachViolations(sql: string): string[] {
  const out: string[] = [];

  for (const m of sql.matchAll(/\b(grant|revoke)\b([\s\S]*?)\b(?:to|from)\b/g)) {
    const verb = m[1]!;
    const on = /\bon\s+([\s\S]*)$/.exec(m[2]!);
    if (!on) {
      out.push(`${verb}s a role membership`);
      continue;
    }
    const target = on[1]!.trim();
    const all =
      /^all\s+(?:tables|sequences|functions|procedures|routines)\s+in\s+schema\s+([\s\S]+)$/.exec(
        target,
      );
    if (all) {
      for (const schema of objectList(all[1]!)) {
        if (schema !== "tower") out.push(`${verb}s on all objects in schema ${schema}`);
      }
      continue;
    }
    const kind =
      /^(table|function|procedure|routine|sequence|schema|type|domain|language|database|tablespace|foreign\s+server|foreign\s+data\s+wrapper|large\s+object)\s+/.exec(
        target,
      );
    const names = objectList(kind ? target.slice(kind[0].length) : target);
    for (const name of names) {
      const ok = kind?.[1] === "schema" ? name === "tower" : isTowerObject(name);
      if (!ok) out.push(`${verb}s on non-tower object ${name}`);
    }
  }

  for (const m of sql.matchAll(
    new RegExp(
      `\\bcreate\\s+(?:or\\s+replace\\s+)?(?:constraint\\s+)?trigger\\s+[a-z0-9_."]+[\\s\\S]*?\\bon\\s+${NAME}`,
      "g",
    ),
  )) {
    const t = m[1]!.replace(/"/g, "");
    if (!isTowerObject(t)) out.push(`creates a trigger on non-tower table ${t}`);
  }

  for (const m of sql.matchAll(
    new RegExp(
      `\\bcreate\\s+(?:or\\s+replace\\s+)?(?:temp(?:orary)?\\s+)?(?:recursive\\s+)?(?:materialized\\s+)?view\\s+(?:if\\s+not\\s+exists\\s+)?${NAME}([^;]*)`,
      "g",
    ),
  )) {
    const name = m[1]!.replace(/"/g, "");
    if (!isTowerObject(name)) out.push(`creates non-tower view ${name}`);
    for (const r of m[2]!.matchAll(new RegExp(`\\b(?:from|join)\\s+${NAME}`, "g"))) {
      const t = r[1]!.replace(/"/g, "");
      if (!isTowerObject(t)) out.push(`creates a view on non-tower object ${t}`);
    }
  }

  const dml: [string, RegExp][] = [
    ["inserts into", new RegExp(`\\binsert\\s+into\\s+${NAME}`, "g")],
    [
      "updates",
      new RegExp(
        `(?<!\\bfor\\s+(?:no\\s+key\\s+)?)(?<!\\bdo\\s+)(?<!\\bon\\s+)\\bupdate\\s+(?:only\\s+)?${NAME}`,
        "g",
      ),
    ],
    ["deletes from", new RegExp(`(?<!\\bon\\s+)\\bdelete\\s+from\\s+(?:only\\s+)?${NAME}`, "g")],
    ["truncates", new RegExp(`\\btruncate\\s+(?:table\\s+)?(?:only\\s+)?${NAME}`, "g")],
    ["merges into", new RegExp(`\\bmerge\\s+into\\s+${NAME}`, "g")],
    ["copies", new RegExp(`\\bcopy\\s+${NAME}`, "g")],
  ];
  for (const [verb, re] of dml) {
    for (const m of sql.matchAll(re)) {
      const t = m[1]!.replace(/"/g, "");
      if (NOT_A_TARGET.has(t)) continue;
      if (!isTowerObject(t)) out.push(`${verb} non-tower table ${t}`);
    }
  }

  for (const m of sql.matchAll(/\bdo\s+(?:language\s+[a-z]+\s+)?(\$[a-z_]*\$)([\s\S]*?)\1/g)) {
    if (/\bexecute\b/.test(m[2]!)) out.push("runs dynamic SQL in a do block");
  }
  // Outside DO blocks, EXECUTE runs dynamic SQL in a function body or a
  // prepared statement; neither target can be read from the text. Trigger
  // `execute function|procedure` and `grant|revoke execute on` are not that.
  const outsideDo = sql.replace(/\bdo\s+(?:language\s+[a-z]+\s+)?(\$[a-z_]*\$)[\s\S]*?\1/g, " ");
  // `\b` rather than `\s+` after the keyword, so `execute(` and
  // `execute'...'` are caught as well as `execute format(...)` (S-224).
  if (/\bexecute\b(?!\s*(?:function|procedure|on)\b)/.test(outsideDo)) {
    out.push("runs dynamic SQL with EXECUTE");
  }

  return out;
}

describe("S-219 tower migrations are additive (TC-219-17)", () => {
  it("has the schema and the tower.config migration, schema first", () => {
    const schema = towerFiles.findIndex((f) => SCHEMA_FILE.test(f));
    const config = towerFiles.findIndex((f) => CONFIG_FILE.test(f));
    expect(schema, "a <ts>_tower_schema.sql migration").toBeGreaterThanOrEqual(0);
    expect(config, "a <ts>_tower_config.sql migration").toBeGreaterThanOrEqual(0);
    expect(schema).toBeLessThan(config);
  });

  for (const file of towerFiles) {
    const strict = isS219File(file);
    it(`${file} follows the ${strict ? "strict S-219" : "later-tower"} rules`, () => {
      const sql = stripComments(readFileSync(join(MIGRATIONS, file), "utf8"));
      expect(violations(sql, strict)).toEqual([]);
    });
  }
});

describe("the rule sets themselves (probe SQL)", () => {
  const later = (sql: string) => violations(stripComments(sql), false);
  const strict = (sql: string) => violations(stripComments(sql), true);

  it("a later migration may create public.tower_* and tower.* functions and drop or alter tower objects", () => {
    expect(
      later(`create or replace function public.tower_rotate_token(p uuid) returns jsonb as $$ $$;
             create function tower.prune() returns void as $$ $$;
             alter table public.tower_tokens add column x int;
             drop function if exists public.tower_old(uuid);
             revoke execute on function public.tower_rotate_token(uuid) from public, anon;`),
    ).toEqual([]);
  });

  it("block comments are prose, like line comments (verifier S-222 DR-5)", () => {
    expect(later("/* alter table public.runs add x int; drop table agents; */ select 1;")).toEqual(
      [],
    );
    expect(later("/* a note */ alter table public.runs add x int; /* another\n note */")).toContain(
      "alters non-tower object public.runs",
    );
  });

  it("EXECUTE of a trigger function or a grant is not dynamic SQL (verifier S-222 DR-5)", () => {
    expect(
      later(`create trigger t after insert on tower_issues for each row execute function tower.f();
             create trigger u after insert on tower_issues for each row execute procedure tower.f();
             grant execute on function tower.f() to service_role;
             revoke execute on function public.tower_apply_push(uuid, jsonb) from anon;`),
    ).toEqual([]);
  });

  it("a later migration may write, grant on, trigger on and view tower objects (S-222)", () => {
    expect(
      later(`insert into public.tower_observations (issue_id) values (null) on conflict do nothing;
             update public.tower_issues i set steps = '{}' where i.id = null;
             delete from tower_events where placed;
             insert into tower.config (key, value) values ('k', 'v') on conflict (key) do update set value = excluded.value;
             perform 1 from public.tower_repositories where id = p for update;
             select 1 from tower_tokens for no key update;
             grant select, insert, update on tower.config to service_role;
             grant usage on schema tower to service_role;
             revoke all on all tables in schema tower from anon;
             revoke execute on function tower.apply_log(uuid, text) from public, anon, authenticated, service_role;
             create trigger t before insert or update on public.tower_issues for each row execute function tower.f();
             create view tower.v as select * from tower_issues i join public.tower_prds p on p.id = i.prd_id;
             do $$ begin perform 1; end $$;`),
    ).toEqual([]);
  });

  it("a later migration may schedule and unschedule a tower job that runs a tower function (S-224)", () => {
    expect(
      later(`do $$
             begin
               perform cron.unschedule('tower-prune')
                where exists (select 1 from cron.job where jobname = 'tower-prune');
             exception when others then
               null;
             end $$;
             select cron.schedule('tower-prune', '37 3 * * *', $$select tower.prune()$$);`),
    ).toEqual([]);
  });

  it("S-219's files may not schedule a cron job at all, even a tower one", () => {
    expect(
      strict("select cron.schedule('tower-prune', '37 3 * * *', $$select tower.prune()$$);"),
    ).toContain("schedules a cron job");
  });

  it.each([
    ["select cron.unschedule('tower-prune');", "calls cron.unschedule"],
    ["select cron.alter_job(1, active => false);", "calls cron.alter_job"],
    [`select "cron".unschedule('tower-prune');`, "calls cron.unschedule"],
    [
      `select "cron"."schedule"('tower-prune', '37 3 * * *', $$select tower.prune()$$);`,
      "schedules a cron job",
    ],
    ["select 1 from cron.job;", "references cron.job"],
  ])("S-219's files may not touch cron at all (verifier S-224 DR-6): %s", (sql, expected) => {
    expect(strict(sql)).toContain(expected);
  });

  it("S-219's files still may not create a public function or drop anything", () => {
    expect(
      strict("create function public.tower_rotate_token() returns void as $$ $$;"),
    ).toHaveLength(1);
    expect(strict("drop function if exists tower.x();")).toEqual(["drops something"]);
  });

  it.each([
    ["alter table public.runs add column x int;", "alters non-tower object public.runs"],
    ["alter table only runs add column x int;", "alters non-tower object runs"],
    [
      "alter function public.reap_stale_runs() owner to x;",
      "alters non-tower object public.reap_stale_runs",
    ],
    ["drop table if exists public.agents;", "drops non-tower object public.agents"],
    [
      "drop function webhook.prune_deliveries();",
      "drops non-tower object webhook.prune_deliveries",
    ],
    [
      "create function public.evil() returns void as $$ $$;",
      "creates function public.evil outside tower. / public.tower_",
    ],
    ["create table public.runs_copy (id int);", "creates non-tower table public.runs_copy"],
    ["create index i on public.runs (id);", "indexes non-tower table public.runs"],
    ["create policy p on tower_tokens for select using (true);", "creates a policy"],
    // S-222 (verifier S-220 D-7): reaching a non-tower object another way.
    ["grant select on public.runs to anon;", "grants on non-tower object public.runs"],
    ["grant select on table runs, tower_issues to anon;", "grants on non-tower object runs"],
    [
      "grant execute on function public.reap_stale_runs() to anon;",
      "grants on non-tower object public.reap_stale_runs",
    ],
    ["grant usage on schema public to anon;", "grants on non-tower object public"],
    ["grant all on all tables in schema public to anon;", "grants on all objects in schema public"],
    [
      "revoke select on webhook.config from service_role;",
      "revokes on non-tower object webhook.config",
    ],
    ["grant service_role to anon;", "grants a role membership"],
    [
      "create trigger t after insert on public.runs for each row execute function tower.f();",
      "creates a trigger on non-tower table public.runs",
    ],
    [
      "create or replace trigger t before update of status on runs for each row execute function tower.f();",
      "creates a trigger on non-tower table runs",
    ],
    ["create view public.runs_v as select * from runs;", "creates non-tower view public.runs_v"],
    [
      "create view tower.v as select * from tower_issues i join public.agents a on true;",
      "creates a view on non-tower object public.agents",
    ],
    ["insert into public.runs (id) values (1);", "inserts into non-tower table public.runs"],
    ["update runs set status = 'x';", "updates non-tower table runs"],
    ["update only public.agents set name = 'x';", "updates non-tower table public.agents"],
    ["delete from public.schedules;", "deletes from non-tower table public.schedules"],
    ["truncate table public.runs;", "truncates non-tower table public.runs"],
    [
      "merge into public.runs r using tower_issues i on true when matched then do nothing;",
      "merges into non-tower table public.runs",
    ],
    ["copy public.runs from stdin;", "copies non-tower table public.runs"],
    [
      "create function tower.f() returns void language sql as $$ delete from public.runs $$;",
      "deletes from non-tower table public.runs",
    ],
    ["do $$ begin execute 'drop table public.runs'; end $$;", "runs dynamic SQL in a do block"],
    // Verifier S-222 DR-5: dynamic SQL in a function body is refused too, in
    // any function, since its target cannot be read from the text.
    [
      "create function tower.f() returns void language plpgsql as $$ begin execute 'delete from runs'; end $$;",
      "runs dynamic SQL with EXECUTE",
    ],
    [
      "create or replace function public.tower_x(t text) returns void language plpgsql as $body$ begin execute format('truncate %I', t); end $body$;",
      "runs dynamic SQL with EXECUTE",
    ],
    ["execute some_prepared_statement;", "runs dynamic SQL with EXECUTE"],
    // S-224 (#492): the DR-5 remainder -- EXECUTE with no space before its
    // argument, in a function body and in a DO block.
    [
      "create function tower.f() returns void language plpgsql as $$ begin execute('delete from runs'); end $$;",
      "runs dynamic SQL with EXECUTE",
    ],
    [
      "create function public.tower_x() returns void language plpgsql as $b$ begin execute'truncate runs'; end $b$;",
      "runs dynamic SQL with EXECUTE",
    ],
    ["do $$ begin execute('drop table public.runs'); end $$;", "runs dynamic SQL in a do block"],
    // S-224 (#492): pg_cron is limited to tower jobs running tower functions.
    [
      "select cron.schedule('webhook-prune-deliveries', '17 3 * * *', $$select webhook.prune_deliveries()$$);",
      "schedules a cron job that is not a tower job",
    ],
    [
      "select cron.schedule('tower-x', '0 * * * *', $$delete from public.runs$$);",
      "schedules a cron job that is not a tower job",
    ],
    [
      "select cron.schedule('tower-x', '0 * * * *', $$select tower.prune(); delete from runs$$);",
      "schedules a cron job that is not a tower job",
    ],
    [
      "select cron.schedule('tower-x', '0 * * * *', $$select public.reap_stale_runs()$$);",
      "schedules a cron job that is not a tower job",
    ],
    [
      "select cron.unschedule('scheduler-fire-due');",
      "unschedules a cron job that is not a tower job",
    ],
    ["select cron.unschedule(7);", "unschedules a cron job that is not a tower job"],
    ["select cron.alter_job(7, active => false);", "calls cron.alter_job"],
    // Verifier S-224 DR-6: a quoted schema or function name is still cron.
    [`select "cron".alter_job(7, active => false);`, "calls cron.alter_job"],
    [
      `select "cron".schedule('tower-prune', '37 3 * * *', $$select tower.prune()$$);`,
      "schedules a cron job that is not a tower job",
    ],
    [
      `select cron."schedule"('webhook-x', '0 * * * *', $$select public.reap_stale_runs()$$);`,
      "schedules a cron job that is not a tower job",
    ],
    [
      `select "cron".unschedule('scheduler-fire-due');`,
      "unschedules a cron job that is not a tower job",
    ],
    [
      "select cron.schedule_in_database('tower-x', '0 * * * *', $$select tower.prune()$$, 'postgres');",
      "calls cron.schedule_in_database",
    ],
    [
      "delete from cron.job where jobname = 'webhook-prune-deliveries';",
      "deletes from non-tower table cron.job",
    ],
    ["update cron.job set active = false;", "updates non-tower table cron.job"],
    [
      "do language plpgsql $body$ begin execute format('alter table %I add x int', 'runs'); end $body$;",
      "runs dynamic SQL in a do block",
    ],
    [
      "alter default privileges grant all on tables to anon;",
      "alters a role, database or default privileges",
    ],
  ])("a later migration may not: %s", (sql, expected) => {
    expect(later(sql)).toContain(expected);
  });
});

// ---------------------------------------------------------------------------
// S-232 (#500) TC-232-02 (S-232-AC-1, verifier A-48): the narrow exception for
// publishing the change marker. Written before the migration.
// ---------------------------------------------------------------------------

const REALTIME_FILE = /^\d{14}_tower_realtime\.sql$/;

describe("S-232 the Realtime publication exception (TC-232-02, A-48)", () => {
  const later = (sql: string) => violations(stripComments(sql), false);
  const strict = (sql: string) => violations(stripComments(sql), true);

  it("the tower_realtime migration exists and passes the later-tower rules", () => {
    const file = towerFiles.find((f) => REALTIME_FILE.test(f));
    expect(file, "a <ts>_tower_realtime.sql migration").toBeDefined();
    const sql = stripComments(readFileSync(join(MIGRATIONS, file!), "utf8"));
    expect(violations(sql, false)).toEqual([]);
    // It publishes the change marker and nothing else.
    expect([...sql.matchAll(PUBLISH_CHANGE_MARKERS())]).toHaveLength(1);
    expect(sql.replace(PUBLISH_CHANGE_MARKERS(), " ")).not.toMatch(/\bpublication\b/);
  });

  it("allows exactly the one statement, schema-qualified or not, alone or guarded in a DO block", () => {
    expect(
      later("alter publication supabase_realtime add table public.tower_change_markers;"),
    ).toEqual([]);
    expect(later("ALTER PUBLICATION supabase_realtime ADD TABLE tower_change_markers ;")).toEqual(
      [],
    );
    expect(
      later(`do $$
             begin
               if not exists (select 1 from pg_publication_tables
                               where pubname = 'supabase_realtime'
                                 and schemaname = 'public'
                                 and tablename = 'tower_change_markers') then
                 alter publication supabase_realtime add table public.tower_change_markers;
               end if;
             end $$;`),
    ).toEqual([]);
  });

  it("S-219's strict files get no exception", () => {
    expect(
      strict("alter publication supabase_realtime add table public.tower_change_markers;"),
    ).toContain("alters a publication");
  });

  it.each([
    ["alter publication supabase_realtime add table public.tower_issues;", "alters a publication"],
    ["alter publication supabase_realtime add table tower_events;", "alters a publication"],
    ["alter publication supabase_realtime add table public.agents;", "alters a publication"],
    [
      "alter publication supabase_realtime add table public.tower_change_markers, public.tower_issues;",
      "alters a publication",
    ],
    [
      "alter publication supabase_realtime add table public.tower_change_markers (repository_id, seq);",
      "alters a publication",
    ],
    [
      "alter publication supabase_realtime add table public.tower_change_markers where (seq > 0);",
      "alters a publication",
    ],
    ["alter publication supabase_realtime drop table public.run_events;", "alters a publication"],
    [
      "alter publication supabase_realtime drop table public.tower_change_markers;",
      "alters a publication",
    ],
    ["alter publication supabase_realtime set (publish = 'insert');", "alters a publication"],
    [
      "alter publication supabase_realtime set table public.tower_change_markers;",
      "alters a publication",
    ],
    ["alter publication supabase_realtime add tables in schema public;", "alters a publication"],
    ["alter publication other_pub add table public.tower_change_markers;", "alters a publication"],
    ["create publication tower_all for all tables;", "creates a publication"],
    ["create publication p for table public.tower_change_markers;", "creates a publication"],
    ["drop publication supabase_realtime;", "drops non-tower object supabase_realtime"],
  ])("still refuses: %s", (sql, expected) => {
    expect(later(sql)).toContain(expected);
  });

  it("the allowed statement does not hide another publication change beside it", () => {
    expect(
      later(`alter publication supabase_realtime add table public.tower_change_markers;
             alter publication supabase_realtime add table public.tower_issues;`),
    ).toContain("alters a publication");
  });
});
