import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * S-227 (#521) — no `ArtifactState` `pending` variant once both viewers exist
 * (D-42; spec v1.6 §8.4, §10). S-227 lands after S-226, so it removes it.
 *
 * The scan matches the variant, not the bare word: run statuses, Control
 * Tower results and the TC-222-08 "no pending mechanism" tests legitimately
 * say `pending`.
 *
 * RKV TC-227-32.
 */

const panel = join(__dirname, "..", "..", "..");
const repo = join(panel, "..");

function walk(path: string, out: string[] = []): string[] {
  if (!existsSync(path)) return out;
  if (statSync(path).isFile()) {
    if (/\.(ts|tsx)$/.test(path)) out.push(path);
    return out;
  }
  for (const entry of readdirSync(path)) walk(join(path, entry), out);
  return out;
}

const FILES = [
  join(panel, "lib", "knowledge", "artifact-state.ts"),
  join(panel, "tests", "component", "ArtifactState.test.tsx"),
  join(panel, "tests", "unit", "knowledge", "artifact-state.test.ts"),
  ...walk(join(panel, "components")),
  ...walk(join(panel, "app")),
];

const VARIANT =
  /variant\s*[:=]\s*\{?\s*["']pending["']|case\s+["']pending["']|viewer not available yet/;

describe("RKV TC-227-32 no ArtifactState pending variant (D-42)", () => {
  it("RKV TC-227-32 no source or test names the pending variant", () => {
    const offenders = FILES.filter((p) => VARIANT.test(readFileSync(p, "utf8"))).map((p) =>
      relative(panel, p).split(sep).join("/"),
    );
    expect(offenders).toEqual([]);
  });

  it("RKV TC-227-32 ArtifactStateProps admits exactly the five variants", () => {
    const source = readFileSync(join(panel, "lib", "knowledge", "artifact-state.ts"), "utf8");
    const type = /export type ArtifactStateProps =([\s\S]*?\});\n/.exec(source)?.[1] ?? "";
    const variants = [...type.matchAll(/variant:\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(variants).toEqual(["not-present", "too-large", "unsupported", "malformed", "error"]);
  });

  it("RKV TC-227-32 DESIGN.md's Artifact State section has no pending row", () => {
    const design = readFileSync(join(repo, "DESIGN.md"), "utf8");
    const start = design.indexOf("### 3.16 Artifact State");
    expect(start).toBeGreaterThan(-1);
    const end = design.indexOf("\n### ", start + 1);
    const section = design.slice(start, end);
    expect(section).not.toMatch(/^\|\s*`pending`/m);
    expect(section).not.toMatch(/viewer not available yet/);
    for (const v of ["not-present", "too-large", "unsupported", "malformed", "error"]) {
      expect(section).toMatch(new RegExp(`^\\|\\s*\`${v}\``, "m"));
    }
  });
});
