import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Layer 1 — S-233 (#501): the stale treatment's CSS (/DESIGN.md §3.14,
// control-tower D-88). jsdom does not cascade CSS modules, so the rendered
// color is proven in the browser by SC-23 (`tower-stale-scope.spec.ts`); this
// file pins the mechanism and the arithmetic so a later CSS edit cannot
// quietly undo it.
//
// The stale body redefines the two text tokens it dims, `--color-text` and
// `--faint`, as `--muted`. Every text color under it is written with a token,
// so the override reaches each of them, including `.metricValue`, which sets
// `color: var(--color-text)` (S-231 DR-4 carry-forward). Nothing dims with
// `opacity` or `filter` (§3.14), and `--muted` over the backgrounds a card can
// sit on meets WCAG 2.1 AA, 4.5:1 (D-88).

const panelRoot = fileURLToPath(new URL("../../", import.meta.url));
const read = (p: string) => readFileSync(join(panelRoot, p), "utf8");
const towerCss = read("components/tower/Tower.module.css");
const treeCss = read("components/tower/TowerTree.module.css");
const trackDir = "components/tower-track";
const trackCss = readdirSync(join(panelRoot, trackDir))
  .filter((f) => f.endsWith(".module.css"))
  .map((f) => [`${trackDir}/${f}`, read(`${trackDir}/${f}`)] as const);
const tokensCss = read("styles/tokens.css");

/** `selector { body }` pairs of a CSS file, comments removed, at-rule wrappers flattened. */
function rules(css: string): { selector: string; body: string }[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: { selector: string; body: string }[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(plain); m; m = re.exec(plain)) {
    out.push({ selector: m[1]!.trim(), body: m[2]! });
  }
  return out;
}

const decl = (body: string, prop: string): string | null => {
  const m = new RegExp(`(?:^|;|\\s)${prop.replace(/[-]/g, "\\-")}\\s*:\\s*([^;]+)`).exec(body);
  return m ? m[1]!.trim() : null;
};

const staleRules = () => rules(towerCss).filter((r) => r.selector.includes("[data-stale]"));

describe("§3.14: the stale body recolors its text to --muted", () => {
  it("a [data-stale] rule redefines --color-text and --faint as var(--muted)", () => {
    const r = staleRules();
    expect(r.length, "a rule on [data-stale] in Tower.module.css").toBeGreaterThan(0);
    const bodies = r.map((x) => x.body).join(";");
    expect(decl(bodies, "--color-text")).toBe("var(--muted)");
    expect(decl(bodies, "--faint")).toBe("var(--muted)");
  });

  it("never dims with opacity or a filter", () => {
    for (const r of staleRules()) {
      expect(decl(r.body, "opacity"), r.selector).toBeNull();
      expect(decl(r.body, "filter"), r.selector).toBeNull();
    }
  });

  it("the wrapper does not change the card's layout (display: contents)", () => {
    const body = rules(towerCss).find((r) => /^\.body$/.test(r.selector));
    expect(body, ".body rule").toBeDefined();
    expect(decl(body!.body, "display")).toBe("contents");
  });

  it("S-231 DR-4: .metricValue's color is var(--color-text), so the override reaches it", () => {
    const metric = rules(treeCss).find((r) => r.selector === ".metricValue");
    expect(metric, ".metricValue rule").toBeDefined();
    expect(decl(metric!.body, "color")).toBe("var(--color-text)");
  });

  it("every text color under the body is a token the override follows or a status/accent hue", () => {
    // Allowed: the two dimmed tokens (followed), --muted itself, and hues
    // that keep their color under §3.14 (statuses, accents, a node color).
    const allowed =
      /^(var\(--(color-text|faint|muted|st-(ok|fail|timeout)|color-accent(-\d00)?|node-color)\)|inherit|currentColor|transparent)$/;
    const files: (readonly [string, string])[] = [
      ["components/tower/TowerTree.module.css", treeCss],
      ["components/tower/Tower.module.css", towerCss],
      ...trackCss,
    ];
    for (const [file, css] of files) {
      for (const r of rules(css)) {
        const c = decl(r.body, "color");
        if (c === null) continue;
        expect(c, `${file} ${r.selector}`).toMatch(allowed);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// D-88 arithmetic: --muted is --color-text at 55% over its background.
// ---------------------------------------------------------------------------

function token(name: string): string {
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(tokensCss);
  if (!m) throw new Error(`token ${name}`);
  return m[1]!.trim();
}
const hex = (h: string) =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: number[]) => 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
const over = (fg: number[], alpha: number, bg: number[]) =>
  fg.map((c, i) => c * alpha + bg[i]! * (1 - alpha));
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe("D-88: --muted meets WCAG 2.1 AA, 4.5:1", () => {
  const muted = /color-mix\(in srgb, var\(--color-text\) (\d+)%, transparent\)/.exec(
    token("--muted"),
  );
  const alpha = Number(muted?.[1]) / 100;
  const text = hex(token("--color-text"));

  it("--muted is --color-text mixed with transparent", () => {
    expect(muted, "--muted's definition").not.toBeNull();
  });

  it.each(["--color-bg", "--color-surface"])("on %s", (bgName) => {
    const bg = hex(token(bgName));
    expect(ratio(over(text, alpha, bg), bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["--st-ok", "--st-fail", "--st-timeout", "--color-accent"])(
    "on a 14%% %s pill tint over --color-bg",
    (tint) => {
      const bg = over(hex(token(tint)), 0.14, hex(token("--color-bg")));
      expect(ratio(over(text, alpha, bg), bg)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("while --faint, which the stale body never uses, would fail", () => {
    const faint = Number(/(\d+)%/.exec(token("--faint"))?.[1]) / 100;
    const bg = hex(token("--color-bg"));
    expect(ratio(over(text, faint, bg), bg)).toBeLessThan(4.5);
  });
});
