import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * S-227 (#521) — the nine graph tokens (L1; FR-21, D-21; spec §10).
 *
 * They live in `styles/tokens.css` on `:root` (the panel is dark-only, D-21)
 * as plain hex values, because sigma's WebGL colour parser reads hex, `rgb(a)`
 * and named colours only — not `var()` or `color-mix()`. `/DESIGN.md` lists the
 * same names with the same values. No light-theme block defines them.
 *
 * RKV TC-227-18.
 */

const panel = join(__dirname, "..", "..");
const tokensCss = readFileSync(join(panel, "styles", "tokens.css"), "utf8");
const design = readFileSync(join(panel, "..", "DESIGN.md"), "utf8");

const NAMES = [
  "--graph-node-code",
  "--graph-node-rationale",
  "--graph-node-concept",
  "--graph-node-other",
  "--graph-edge-extracted",
  "--graph-edge-inferred",
  "--graph-edge-ambiguous",
  "--graph-focus",
  "--graph-dim",
];

function rootBlock(css: string): string {
  const start = css.indexOf(":root");
  return css.slice(start, css.indexOf("}", start));
}

function cssValue(name: string): string | undefined {
  return new RegExp(`${name}:\\s*([^;]+);`).exec(rootBlock(tokensCss))?.[1]?.trim();
}

describe("RKV TC-227-18 graph tokens in tokens.css and DESIGN.md (FR-21, D-21)", () => {
  it.each(NAMES)("RKV TC-227-18 %s is a hex colour on :root", (name) => {
    expect(cssValue(name)).toMatch(/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/);
  });

  it("RKV TC-227-18 the four node colours are distinct", () => {
    const values = NAMES.slice(0, 4).map(cssValue);
    expect(new Set(values).size).toBe(4);
  });

  it.each(NAMES)("RKV TC-227-18 DESIGN.md lists %s with the same value", (name) => {
    const row = new RegExp(`^\\|\\s*\`${name}\`\\s*\\|\\s*\`([^\`]+)\``, "m").exec(design);
    expect(row?.[1]).toBe(cssValue(name));
  });

  it("RKV TC-227-18 no light-theme block defines a graph token", () => {
    const blocks = [
      ...tokensCss.matchAll(
        /(prefers-color-scheme:\s*light|\[data-theme=["']?light["']?\])[^{]*\{([\s\S]*?)\}/g,
      ),
    ];
    for (const b of blocks) expect(b[2]).not.toMatch(/--graph-/);
    expect(tokensCss.match(/--graph-node-code:/g)).toHaveLength(1);
  });
});
