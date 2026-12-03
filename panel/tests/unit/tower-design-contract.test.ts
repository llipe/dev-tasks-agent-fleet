import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Layer 1 — S-229 (#497): the `/DESIGN.md` contract for the Control Tower
// stage/step track. The document is the source of truth (S-229 business rule),
// so a later edit that silently drops a result state, the D-82 duration row or
// the D-88 contrast level fails here (TC-229-02). TC-229-20 keeps the track
// and hierarchy CSS modules on tokens only (S-229-AC-6).

const panelRoot = fileURLToPath(new URL("../../", import.meta.url));
const design = readFileSync(join(panelRoot, "..", "DESIGN.md"), "utf8");
const tokensCss = readFileSync(join(panelRoot, "styles", "tokens.css"), "utf8");

/** The text from the first heading matching `heading` to the next heading of the same or higher level. */
function section(heading: RegExp): string {
  const lines = design.split("\n");
  const start = lines.findIndex((l) => /^#{2,4} /.test(l) && heading.test(l));
  if (start < 0) return "";
  const level = lines[start]!.match(/^#+/)![0].length;
  const out = [lines[start]!];
  for (const line of lines.slice(start + 1)) {
    const m = line.match(/^(#+) /);
    if (m && m[1]!.length <= level) break;
    out.push(line);
  }
  return out.join("\n");
}

describe("/DESIGN.md — Control Tower track contract (TC-229-02)", () => {
  const track = section(/Result track/i);

  it("has a result track section", () => {
    expect(track, "a heading containing 'Result track'").not.toBe("");
  });

  it.each(["passed", "failed", "skipped", "in progress", "pending", "not reported"])(
    "the track section names the `%s` state",
    (state) => {
      expect(track).toContain(`\`${state}\``);
    },
  );

  it("documents the node, the connector, the gap label and horizontal overflow", () => {
    expect(track).toMatch(/\*\*Node\.?\*\*/);
    expect(track).toMatch(/\*\*Connector\.?\*\*/);
    expect(track).toMatch(/gap label/i);
    expect(track).toMatch(/overflow-x: auto/);
  });

  it("documents the hierarchy row, the 'not reported' value and the stale treatment", () => {
    expect(section(/Hierarchy row/i)).not.toBe("");
    expect(section(/Not reported/i)).not.toBe("");
    expect(section(/Stale treatment/i)).not.toBe("");
  });

  it("the stale treatment states WCAG 2.1 AA, 4.5:1 for dimmed text (D-88)", () => {
    const stale = section(/Stale treatment/i);
    expect(stale).toContain("WCAG 2.1 AA");
    expect(stale).toContain("4.5:1");
  });

  it("§7.2 has the D-82 duration row: `< 1m`, zero components kept, floored", () => {
    const durations = section(/^### 7\.2 /);
    for (const example of ["< 1m", "16m", "1h 0m", "9h 35m", "1d 0h", "3d 4h"]) {
      expect(durations).toContain(`\`${example}\``);
    }
    expect(durations).toMatch(/floor/i);
  });

  it("a changelog row names S-229, whichever row is newest", () => {
    // Later stories add their own rows, so this never depends on the newest one.
    const rows = design.split("\n").filter((l) => /^\| \d+\.\d+\s+\|/.test(l));
    expect(rows.some((r) => r.includes("S-229"))).toBe(true);
  });

  it("the S-229 track sections exist", () => {
    for (const h of [/Result track/i, /Hierarchy row/i, /Not reported/i, /Stale treatment/i]) {
      expect(section(h), String(h)).not.toBe("");
    }
  });
});

// ---------------------------------------------------------------------------
// TC-229-20 — token-only CSS for the track and hierarchy components.
// ---------------------------------------------------------------------------

const TRACK_DIR = join(panelRoot, "components", "tower-track");
// A named color as a whole CSS word (so `white-space` is not a match).
const NAMED_COLORS =
  /(?<![-\w])(?:black|white|red|green|blue|yellow|orange|purple|gray|grey|pink|brown|cyan|magenta|silver|gold|navy|teal|maroon|olive|lime|aqua|fuchsia)(?![-\w])/i;

describe("tower-track CSS modules use tokens only (TC-229-20)", () => {
  const modules = readdirSync(TRACK_DIR).filter((n) => n.endsWith(".module.css"));

  it("there is at least one CSS module to check", () => {
    expect(modules.length).toBeGreaterThan(0);
  });

  it.each(modules)("%s has no color literal", (name) => {
    const css = readFileSync(join(TRACK_DIR, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(/i);
    expect(css).not.toMatch(NAMED_COLORS);
  });

  it.each(modules)(
    "every color variable in %s is defined in tokens.css and listed in /DESIGN.md §2",
    (name) => {
      const css = readFileSync(join(TRACK_DIR, name), "utf8");
      const used = new Set(
        [...css.matchAll(/var\((--(?:color|st|muted|faint|rule)[\w-]*)\)/g)].map((m) => m[1]!),
      );
      const tokenSection = section(/^## 2\. Design Tokens/);
      for (const v of used) {
        expect(tokensCss, `${v} in tokens.css`).toMatch(new RegExp(`${v}\\s*:`));
        expect(tokenSection, `${v} in DESIGN.md §2`).toContain(`\`${v}\``);
      }
    },
  );
});
