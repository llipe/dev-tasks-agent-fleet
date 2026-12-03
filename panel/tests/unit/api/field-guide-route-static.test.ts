import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// S-223 (#517) — TC-223-23 (route source), the full-screen route source, and the removal
// of the spike stub (task 5.0b: the real route replaces it).

const panel = join(__dirname, "..", "..", "..");
const routePath = join(
  panel,
  "app",
  "api",
  "repositories",
  "[id]",
  "field-guide",
  "[sha]",
  "[...path]",
  "route.ts",
);
const openPath = join(
  panel,
  "app",
  "(panel)",
  "repositories",
  "[id]",
  "field-guide",
  "open",
  "route.ts",
);
const routeSource = readFileSync(routePath, "utf8");

describe("TC-223-23 field-guide route source", () => {
  it("declares dynamic = 'force-dynamic' inline (tech.md §12)", () => {
    expect(routeSource).toMatch(/^export const dynamic = "force-dynamic";$/m);
    expect(routeSource).not.toMatch(/export \{[^}]*dynamic[^}]*\} from/);
  });

  it("exports GET and no other HTTP method", () => {
    expect(routeSource).toMatch(/^export async function GET\(/m);
    expect(routeSource).not.toMatch(
      /^export (async )?(function|const) (POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/m,
    );
  });

  it("binds the session check, the capability signer and the shared handler", () => {
    expect(routeSource).toContain("getClaims");
    expect(routeSource).toContain("capabilitySignerFromEnv");
    expect(routeSource).toContain("createFieldGuideRouteHandler");
  });

  it("is the real route: no spike stub, no fixture read, no FIELD_GUIDE_SPIKE flag", () => {
    expect(routeSource).not.toMatch(/FIELD_GUIDE_SPIKE|SPIKE STUB|field-guide-spike|readFile/);
  });
});

describe("full-screen route source", () => {
  it("exists, is dynamic and GET-only", () => {
    expect(existsSync(openPath)).toBe(true);
    const source = readFileSync(openPath, "utf8");
    expect(source).toMatch(/^export const dynamic = "force-dynamic";$/m);
    expect(source).toMatch(/^export async function GET\(/m);
    expect(source).not.toMatch(
      /^export (async )?(function|const) (POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/m,
    );
    expect(source).toContain("createFieldGuideOpenHandler");
  });
});
