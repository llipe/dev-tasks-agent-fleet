import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * S-227 (#521) — the graph libraries are exact-pinned and the lockfile
 * resolves one version of each (L1; story AC2; D-26). RKV TC-227-03.
 */

const panel = join(__dirname, "..", "..", "..");
const pkg = JSON.parse(readFileSync(join(panel, "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const lock = readFileSync(join(panel, "..", "pnpm-lock.yaml"), "utf8");

const RUNTIME = ["sigma", "graphology", "graphology-layout-forceatlas2"];

describe("RKV TC-227-03 exact pins (D-26)", () => {
  it.each(RUNTIME)("RKV TC-227-03 %s is a runtime dependency with an exact version", (name) => {
    expect(pkg.dependencies[name]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("RKV TC-227-03 every graphology* package the panel names is exact-pinned", () => {
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    const named = Object.entries(all).filter(([n]) => n === "sigma" || n.startsWith("graphology"));
    expect(named.length).toBeGreaterThanOrEqual(4);
    for (const [, version] of named) expect(version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it.each([...RUNTIME, "graphology-types"])(
    "RKV TC-227-03 the lockfile resolves exactly one version of %s",
    (name) => {
      const versions = new Set(
        [...lock.matchAll(new RegExp(`^  ${name}@(\\d+\\.\\d+\\.\\d+)`, "gm"))].map((m) => m[1]),
      );
      expect([...versions]).toEqual([pkg.dependencies[name] ?? pkg.devDependencies[name]]);
    },
  );
});
