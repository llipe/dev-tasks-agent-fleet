import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// S-224 (#518) — TC-224-21 (route source) and the compression half of AC5 / TC-224-19.
// The live gzip check (TC-224-19) needs `next start` behind a GitHub stub (INFRA-SIM);
// here we pin the two things it depends on: the route is a plain dynamic GET, and
// Next's built-in compression is not turned off.

const panel = join(__dirname, "..", "..", "..");
const routeSource = readFileSync(
  join(panel, "app", "api", "repositories", "[id]", "graph", "[sha]", "route.ts"),
  "utf8",
);

describe("graph route source", () => {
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

  it("reads the session itself through the shared guard (layer 2, D-22)", () => {
    expect(routeSource).toContain("getClaims");
    expect(routeSource).toContain("createGraphRouteHandler");
  });
});

describe("compression (AC5, spec §11)", () => {
  it("next.config does not disable Next's built-in gzip compression", () => {
    const config = readFileSync(join(panel, "next.config.ts"), "utf8");
    expect(config).not.toMatch(/compress\s*:\s*false/);
  });
});
