import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// S-225 (#519) — TC-225-16 (Layer 1, static read). Next.js ignores route-segment
// config that is re-exported from another module, so the repository page must
// declare it inline (tech.md §12, the S-104 audit D4 precedent).

const panel = join(__dirname, "..", "..", "..");
const pageDir = join(panel, "app", "(panel)", "repositories", "[id]");
const pageSource = readFileSync(join(pageDir, "page.tsx"), "utf8");

describe("repository page source (TC-225-16)", () => {
  it("declares dynamic = 'force-dynamic' inline", () => {
    expect(pageSource).toMatch(/^export const dynamic = "force-dynamic";$/m);
    expect(pageSource).not.toMatch(/export \{[^}]*dynamic[^}]*\} from/);
  });

  it("declares revalidate and fetchCache inline like every other run-data screen", () => {
    expect(pageSource).toMatch(/^export const revalidate = 0;$/m);
    expect(pageSource).toMatch(/^export const fetchCache = "force-no-store";$/m);
  });

  it("is a server component (no 'use client')", () => {
    expect(pageSource).not.toMatch(/^["']use client["']/m);
  });

  it("ships its own CSS module", () => {
    expect(existsSync(join(pageDir, "page.module.css"))).toBe(true);
  });
});
