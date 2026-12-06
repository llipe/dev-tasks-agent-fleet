import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * S-226 (#520) — static scans over the panel's UI source (Layer 1).
 *
 * RKV TC-226-03: the token that would give the field-guide frame the panel's
 * origin occurs nowhere under `app/**` or `components/**`, and the only
 * `sandbox=` value there is `allow-scripts allow-popups` — so a later edit
 * cannot widen the frame unnoticed (BR-3, SN-15).
 *
 * RKV TC-226-20 (part): the staleness thresholds live in one place,
 * `lib/knowledge/staleness.ts`; no `30` or `100` threshold constant appears in
 * the staleness label or the Field guide tab (CT-10).
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
// Assembled so this file does not itself contain the forbidden token.
const FORBIDDEN = ["allow", "same", "origin"].join("-");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(tsx?|css|html)$/.test(name)) out.push(path);
  }
  return out;
}

const FILES = [...walk(join(ROOT, "app")), ...walk(join(ROOT, "components"))];

describe("RKV TC-226-03 the field-guide frame cannot be widened", () => {
  it("scans a non-trivial tree", () => {
    expect(FILES.length).toBeGreaterThan(50);
  });

  it(`RKV TC-226-03 no file under app/** or components/** contains the forbidden sandbox token`, () => {
    const hits = FILES.filter((f) => readFileSync(f, "utf8").includes(FORBIDDEN));
    expect(hits).toEqual([]);
  });

  it("RKV TC-226-03 every sandbox= value is exactly `allow-scripts allow-popups`, and one exists", () => {
    const values: string[] = [];
    for (const f of FILES) {
      for (const m of readFileSync(f, "utf8").matchAll(/sandbox=(?:\{\s*)?["'`]([^"'`]*)["'`]/g)) {
        values.push(m[1]!);
      }
    }
    expect(values.length).toBeGreaterThan(0);
    expect(new Set(values)).toEqual(new Set(["allow-scripts allow-popups"]));
  });

  it("RKV TC-226-03 every sandbox= is a string literal: no expression, spread or setAttribute can widen it", () => {
    const literal = /sandbox=(?:\{\s*)?["'`]allow-scripts allow-popups["'`]/g;
    const bad: string[] = [];
    for (const f of FILES) {
      const text = readFileSync(f, "utf8");
      const all = text.match(/\bsandbox\s*=/g)?.length ?? 0;
      const ok = text.match(literal)?.length ?? 0;
      if (all !== ok) bad.push(f);
      if (/setAttribute\(\s*["'`]sandbox|\.sandbox\b|["'`]?sandbox["'`]?\s*:/.test(text))
        bad.push(f);
    }
    expect(bad).toEqual([]);
  });

  it("RKV TC-226-02 the Field guide tab never uses srcdoc or a permissions-policy allow attribute", () => {
    const src = readFileSync(join(ROOT, "components/repositories/FieldGuideTab.tsx"), "utf8");
    expect(src).not.toMatch(/srcDoc|srcdoc/);
    expect(src).not.toMatch(/\ballow=/);
  });
});

describe("RKV TC-226-20 the staleness rule has one source (CT-10)", () => {
  it.each([
    "components/repositories/StalenessLabel.tsx",
    "components/repositories/FieldGuideTab.tsx",
  ])("RKV TC-226-20 %s carries no threshold constant and no rule import", (file) => {
    const src = readFileSync(join(ROOT, file), "utf8");
    expect(src).not.toMatch(/\b(30|100)\b/);
    expect(src).not.toMatch(/isStaleGuide|STALENESS_MAX/);
  });
});
