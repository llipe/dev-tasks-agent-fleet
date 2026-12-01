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

const MIGRATIONS = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));
const SCHEMA_FILE = /^\d{14}_tower_schema\.sql$/;
const CONFIG_FILE = /^\d{14}_tower_config\.sql$/;
const isS219File = (f: string) => SCHEMA_FILE.test(f) || CONFIG_FILE.test(f);

const towerFiles = readdirSync(MIGRATIONS)
  .filter((f) => /^\d{14}_tower_[a-z_]+\.sql$/.test(f))
  .sort();

/** The SQL with `--` line comments removed, so prose can name anything. */
function stripComments(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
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
function violations(sql: string, strict: boolean): string[] {
  const out: string[] = [];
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
  if (/references\s+(public\.)?repositories\b/.test(sql)) {
    out.push("references the agent-target repositories table (D-19)");
  }
  if (strict) {
    if (/\bdrop\s/.test(sql)) out.push("drops something");
    if (/\bcron\.schedule\b/.test(sql)) out.push("schedules a cron job");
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
  const later = (sql: string) => violations(sql, false);
  const strict = (sql: string) => violations(sql, true);

  it("a later migration may create public.tower_* and tower.* functions and drop or alter tower objects", () => {
    expect(
      later(`create or replace function public.tower_rotate_token(p uuid) returns jsonb as $$ $$;
             create function tower.prune() returns void as $$ $$;
             alter table public.tower_tokens add column x int;
             drop function if exists public.tower_old(uuid);
             revoke execute on function public.tower_rotate_token(uuid) from public, anon;`),
    ).toEqual([]);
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
    [
      "alter default privileges grant all on tables to anon;",
      "alters a role, database or default privileges",
    ],
  ])("a later migration may not: %s", (sql, expected) => {
    expect(later(sql)).toContain(expected);
  });
});
