import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// L1 — S-219 (#487) TC-219-17 (S-219-AC-8): the tower migrations are additive.
// They create only `tower_*` tables in `public` and objects in the `tower`
// schema, and they never alter, drop, add a policy to, or publish an existing
// object (spec §5.4, D-30). This scans the SQL text, so it runs without a
// database; the Layer 2.5 suite (tests/integration/tower-schema.test.ts) proves
// the same migrations apply.

const MIGRATIONS = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));
const SCHEMA_FILE = /^\d{14}_tower_schema\.sql$/;
const CONFIG_FILE = /^\d{14}_tower_config\.sql$/;

const towerFiles = readdirSync(MIGRATIONS)
  .filter((f) => /^\d{14}_tower_[a-z_]+\.sql$/.test(f))
  .sort();

/** The SQL with `--` line comments removed, so prose can name anything. */
function sqlOf(file: string): string {
  return readFileSync(join(MIGRATIONS, file), "utf8")
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .toLowerCase();
}

/** Every `<keyword> <name>` target in the SQL (name may be schema-qualified). */
function targets(sql: string, keyword: RegExp): string[] {
  const re = new RegExp(
    `${keyword.source}\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?([a-z0-9_."]+)`,
    "g",
  );
  return [...sql.matchAll(re)].map((m) => m[1]!.replace(/"/g, ""));
}

const isTowerObject = (name: string) =>
  /^(public\.)?tower_[a-z0-9_]+$/.test(name) || /^tower\.[a-z0-9_]+$/.test(name);

describe("S-219 tower migrations are additive (TC-219-17)", () => {
  it("has the schema and the tower.config migration, schema first", () => {
    const schema = towerFiles.findIndex((f) => SCHEMA_FILE.test(f));
    const config = towerFiles.findIndex((f) => CONFIG_FILE.test(f));
    expect(schema, "a <ts>_tower_schema.sql migration").toBeGreaterThanOrEqual(0);
    expect(config, "a <ts>_tower_config.sql migration").toBeGreaterThanOrEqual(0);
    expect(schema).toBeLessThan(config);
  });

  for (const file of towerFiles) {
    describe(file, () => {
      const sql = sqlOf(file);

      it("creates only tower_* tables in public or tables in the tower schema", () => {
        for (const t of targets(sql, /create\s+table/)) expect(isTowerObject(t), t).toBe(true);
      });

      it("creates indexes only on tower tables", () => {
        const re = /create\s+(?:unique\s+)?index\s+[a-z0-9_]+\s+on\s+([a-z0-9_.]+)/g;
        for (const m of sql.matchAll(re)) expect(isTowerObject(m[1]!), m[1]).toBe(true);
      });

      it("creates functions only in the tower schema", () => {
        for (const f of targets(sql, /create\s+(?:or\s+replace\s+)?function/)) {
          expect(f.split("(")[0], f).toMatch(/^tower\.[a-z0-9_]+$/);
        }
      });

      it("creates no schema other than tower", () => {
        for (const s of targets(sql, /create\s+schema/)) expect(s).toBe("tower");
      });

      it("alters only tower objects", () => {
        for (const t of targets(sql, /alter\s+table/)) expect(isTowerObject(t), t).toBe(true);
      });

      it("drops nothing, adds no policy, and touches no publication", () => {
        expect(sql).not.toMatch(/\bdrop\s/);
        expect(sql).not.toMatch(/\bcreate\s+policy\b/);
        expect(sql).not.toMatch(/\balter\s+publication\b/);
        expect(sql).not.toMatch(/\bcron\.schedule\b/);
      });

      it("never references the agent-target repositories table (D-19)", () => {
        expect(sql).not.toMatch(/references\s+(public\.)?repositories\b/);
      });
    });
  }
});
