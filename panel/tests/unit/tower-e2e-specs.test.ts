import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Layer 1 — S-234 (#502): a source scan of the Control Tower E2E specs.
//
// TC-234-02 (test plan §3.6): no tower spec is focused or skipped, so the CI
// E2E job runs every `tower-*.spec.ts` case (`forbidOnly` already refuses
// `.only` in CI; this also refuses `.skip` and `.fixme`, which Playwright
// reports as a pass). The S-232 carry-forward rule is checked too: tower
// specs wait on `[data-tower-live]` or an assertion, never on `networkidle`
// (an open EventSource keeps a request in flight) and never on a fixed
// `waitForTimeout`. Comments are stripped first, so a spec may explain why.

const E2E_DIR = fileURLToPath(new URL("../e2e/", import.meta.url));
const specs = readdirSync(E2E_DIR)
  .filter((f) => /^tower-.*\.spec\.ts$/.test(f))
  .sort();

/** `src` without `//` line comments and block comments (good enough for these files). */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

const code = (file: string) => stripComments(readFileSync(`${E2E_DIR}${file}`, "utf8"));

describe("TC-234-02: the tower E2E specs run whole", () => {
  it("finds the tower specs, the consolidated Wave B scenario included", () => {
    expect(specs).toEqual(
      expect.arrayContaining([
        "tower-hierarchy.spec.ts",
        "tower-live.spec.ts",
        "tower-read-auth.spec.ts",
        "tower-stale-scope.spec.ts",
        "tower-wave-b.spec.ts",
      ]),
    );
  });

  it.each(specs)("%s: no .only, .skip or .fixme", (file) => {
    expect(code(file)).not.toMatch(
      /\b(test|describe|it)(\.(serial|parallel))?\.(only|skip|fixme)\b/,
    );
  });

  it.each(specs)("%s: no networkidle and no fixed waitForTimeout", (file) => {
    const src = code(file);
    expect(src).not.toMatch(/networkidle/);
    expect(src).not.toMatch(/waitForTimeout\s*\(/);
  });

  it("the comment stripper keeps code and drops comments (self-test)", () => {
    const sample = [
      "// test.skip in a comment",
      "/* waitForTimeout(5) */",
      'const u = "https://x"; // networkidle',
      "test.fixme('x', () => {});",
    ].join("\n");
    const stripped = stripComments(sample);
    expect(stripped).toContain('"https://x"');
    expect(stripped).not.toMatch(/networkidle|waitForTimeout|test\.skip/);
    expect(stripped).toMatch(/test\.fixme/);
  });
});
