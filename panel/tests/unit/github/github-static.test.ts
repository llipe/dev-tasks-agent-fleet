import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// TC-220-22 (S-220, #514) — static checks on the GitHub read path's source.
// AC6, BR-2 (no code path requests write permissions), FR-7.

const panelDir = join(__dirname, "..", "..", "..");
const githubDir = join(panelDir, "lib", "github");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === "tests") continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx|mjs|js)$/.test(entry)) out.push(p);
  }
  return out;
}

/** Source without comments, so prose never satisfies or trips a check. */
function code(file: string): string {
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

describe("TC-220-22 lib/github static checks", () => {
  const files = walk(githubDir);
  const appToken = join(githubDir, "app-token.ts");

  it("app-token.ts imports server-only first", () => {
    const firstImport = code(appToken).match(/^import\s+[^;]+;/m)?.[0];
    expect(firstImport).toBe('import "server-only";');
  });

  it('the only permissions literal is {contents:"read",metadata:"read"}', () => {
    const src = code(appToken);
    const literals = src.match(/permissions:\s*\{[^}]*\}/g) ?? [];
    expect(literals.length).toBeGreaterThan(0);
    for (const lit of literals) {
      expect(lit.replace(/\s/g, "")).toBe('permissions:{contents:"read",metadata:"read"}');
    }
  });

  it('no module under lib/github names a "write" or "admin" permission level', () => {
    for (const f of files) {
      const src = code(f);
      expect(src, relative(panelDir, f)).not.toMatch(/["'`](write|admin)["'`]/);
    }
  });

  it("no module outside lib/github/app-token.ts calls access_tokens", () => {
    const roots = ["lib", "app", "components"].map((d) => join(panelDir, d));
    for (const root of roots) {
      for (const f of walk(root)) {
        if (f === appToken) continue;
        expect(code(f), relative(panelDir, f)).not.toContain("access_tokens");
      }
    }
  });

  it("error classes carry a code and safe fields only (no token, body or cause)", () => {
    const src = code(join(githubDir, "errors.ts"));
    expect(src).not.toMatch(/\bcause\b/);
    expect(src).not.toMatch(/\b(token|body|pem|arn)\s*[:=]/i);
  });
});
