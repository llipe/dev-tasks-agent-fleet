import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * S-228 (#522) — the report's Markdown renderer is one exact-pinned runtime
 * dependency, and nothing in the graph code can turn report text into markup
 * (L1; story AC5; FR-20; spec §8.5 "Report", §16). RKV TC-228-24.
 *
 * The renderer is `react-markdown`, which builds React elements; raw HTML in
 * the report is never parsed into elements unless a raw-HTML plugin is added,
 * so the scan forbids those plugins and every HTML-injection escape hatch in
 * `components/graph/**` and `lib/graph/**`.
 */

const panel = join(__dirname, "..", "..", "..");
const pkg = JSON.parse(readFileSync(join(panel, "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const lock = readFileSync(join(panel, "..", "pnpm-lock.yaml"), "utf8");

function walk(path: string, out: string[] = []): string[] {
  if (!existsSync(path)) return out;
  if (statSync(path).isFile()) {
    if (/\.(ts|tsx)$/.test(path)) out.push(path);
    return out;
  }
  for (const entry of readdirSync(path)) walk(join(path, entry), out);
  return out;
}

const GRAPH_FILES = [join(panel, "components", "graph"), join(panel, "lib", "graph")].flatMap((d) =>
  walk(d),
);
const code = (p: string) =>
  readFileSync(p, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("RKV TC-228-24 the Markdown renderer (FR-20)", () => {
  it("RKV TC-228-24 react-markdown is a runtime dependency, exact-pinned", () => {
    expect(pkg.dependencies["react-markdown"]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("RKV TC-228-24 the lockfile resolves exactly one version of react-markdown", () => {
    const versions = new Set(
      [...lock.matchAll(/^ {2}react-markdown@(\d+\.\d+\.\d+)/gm)].map((m) => m[1]),
    );
    expect([...versions]).toEqual([pkg.dependencies["react-markdown"]]);
  });

  it("RKV TC-228-24 no other Markdown or raw-HTML package is a dependency", () => {
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    const others = names.filter(
      (n) =>
        n !== "react-markdown" &&
        /(^|[-/])(markdown|marked|remark|rehype|micromark|mdx|showdown|dompurify|sanitize-html)/.test(
          n,
        ),
    );
    expect(others).toEqual([]);
  });

  it("RKV TC-228-24 ReportPanel renders through react-markdown", () => {
    const report = join(panel, "components", "graph", "ReportPanel.tsx");
    expect(existsSync(report)).toBe(true);
    expect(code(report)).toMatch(/from\s*["']react-markdown["']/);
  });

  it("RKV TC-228-24 no raw-HTML escape hatch in the graph code", () => {
    const offenders: string[] = [];
    for (const p of GRAPH_FILES) {
      const c = code(p);
      for (const pattern of [
        /rehype-raw/,
        /allowDangerousHtml/,
        /dangerouslySetInnerHTML/,
        /\.innerHTML\s*=/,
        /\.outerHTML\s*=/,
        /insertAdjacentHTML/,
        /skipHtml/,
      ]) {
        if (pattern.test(c))
          offenders.push(`${relative(panel, p).split(sep).join("/")}: ${pattern}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
