import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Layer 1 — S-230 (#498): source scans over the `/tower` hierarchy.
//
// Test plan v1.1: TC-230-27 (the first render calls the read module, never the
// endpoint), §5 SN-22 (no HTML sinks), §4 CT-B-03 (read-contract types come
// only from `@/lib/tower/read`).

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(join(ROOT, p)).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

const TOWER_UI = [
  ...sourceFiles("components/tower"),
  ...sourceFiles("components/tower-track"),
  ...sourceFiles("app/(panel)/tower"),
];

describe("TC-230-27: the first render reads through the read module", () => {
  it("the page loads its data with loadTowerPageData and issues no fetch", () => {
    const page = read("app/(panel)/tower/page.tsx");
    expect(page).toMatch(
      /import\s*\{[^}]*\bloadTowerPageData\b[^}]*\}\s*from\s*"@\/lib\/tower\/page-data"/,
    );
    expect(page).not.toMatch(/\bfetch\s*\(/);
    expect(page).not.toContain("/api/tower");
  });

  it("the loader calls buildRepositorySummaries and buildRepositoryTree from @/lib/tower/read", () => {
    const loader = read("lib/tower/page-data.ts");
    expect(loader).toMatch(
      /import\s*\{[^}]*\bbuildRepositorySummaries\b[^}]*\bbuildRepositoryTree\b[^}]*\}\s*from\s*"@\/lib\/tower\/read"/,
    );
    expect(loader).not.toMatch(/\bfetch\s*\(/);
    expect(loader).not.toContain("/api/tower");
  });
});

describe("SN-22: no HTML sinks in the tower UI", () => {
  it("covers the expected files", () => {
    expect(TOWER_UI.map((p) => relative(ROOT, join(ROOT, p)).split("\\").join("/"))).toEqual(
      expect.arrayContaining([
        "components/tower/TowerClient.tsx",
        "components/tower/RepositoryBlock.tsx",
        "components/tower/PrdRow.tsx",
        "components/tower/WaveRow.tsx",
        "components/tower/IssueRow.tsx",
        "app/(panel)/tower/page.tsx",
      ]),
    );
  });

  it.each(TOWER_UI)("%s", (p) => {
    const src = read(p);
    expect(src).not.toMatch(/dangerouslySetInnerHTML|\binnerHTML\b|insertAdjacentHTML|\beval\s*\(/);
    expect(src).not.toMatch(/new\s+Function\s*\(/);
  });
});

describe("CT-B-03: read-contract types are not redeclared in components", () => {
  const CONTRACT_TYPES = [
    "RepositorySummary",
    "RepositoryTree",
    "Prd",
    "Wave",
    "Issue",
    "Cell",
    "PullRequest",
    "Evidence",
  ];
  it.each(sourceFiles("components/tower"))("%s", (p) => {
    const src = read(p);
    for (const t of CONTRACT_TYPES) {
      expect(src, `${p} redeclares ${t}`).not.toMatch(
        new RegExp(`\\b(?:interface|type)\\s+${t}\\b(?!\\s*,)`),
      );
    }
    if (/\b(RepositoryTree|Prd|Wave|Issue)\b/.test(src) && /import/.test(src)) {
      // Whatever contract type it uses is imported from the read module.
      for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)"/g)) {
        const names = m[1]!.split(",").map((n) => n.replace(/\btype\b/, "").trim());
        for (const t of CONTRACT_TYPES) {
          if (names.includes(t)) expect(m[2], `${p} imports ${t}`).toBe("@/lib/tower/read");
        }
      }
    }
  });
});
