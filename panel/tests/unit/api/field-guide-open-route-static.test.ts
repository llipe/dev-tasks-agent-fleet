import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// S-223 (#517) — the "Open full screen" opener's route binding
// (`app/(panel)/repositories/[id]/field-guide/open/route.ts`; spec §12.1, D-38 (7)).
// The behaviour is tested through `createFieldGuideOpenHandler` in
// `field-guide-open.test.ts`; this pins that the Next.js file only binds it: route config
// inline, GET only, and the GET export delegates to the handler factory's result.

const panel = join(__dirname, "..", "..", "..");
const source = readFileSync(
  join(panel, "app", "(panel)", "repositories", "[id]", "field-guide", "open", "route.ts"),
  "utf8",
);

describe("field-guide opener route source", () => {
  it("declares dynamic = 'force-dynamic' inline, never re-exported (tech.md §12)", () => {
    expect(source).toMatch(/^export const dynamic = "force-dynamic";$/m);
    expect(source).not.toMatch(/export \{[^}]*dynamic[^}]*\} from/);
    expect(source).not.toMatch(/export \* from/);
  });

  it("exports GET and no other HTTP method or default export", () => {
    expect(source).toMatch(/^export async function GET\(/m);
    expect(source).not.toMatch(
      /^export (async )?(function|const) (POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/m,
    );
    expect(source).not.toMatch(/^export default\b/m);
  });

  it("builds its handler once from createFieldGuideOpenHandler", () => {
    expect(source).toMatch(
      /import \{ createFieldGuideOpenHandler \} from "@\/lib\/knowledge\/field-guide";/,
    );
    expect(source.match(/createFieldGuideOpenHandler\(/g)).toHaveLength(1);
    expect(source).toMatch(/^const handle = createFieldGuideOpenHandler\(\{/m);
  });

  it("binds the session check, the repository lookup and the capability signer", () => {
    expect(source).toContain("getClaims");
    expect(source).toContain("findRepository");
    expect(source).toMatch(/capabilities: \(\) => capabilitySignerFromEnv\(\)/);
  });

  it("GET only delegates: its body is `return handle(request, context);`", () => {
    const body = /export async function GET\([^)]*\)[^{]*\{([\s\S]*?)\n\}/.exec(source)?.[1];
    expect(body?.trim()).toBe("return handle(request, context);");
  });

  it("reads no guide content and mints nothing itself (the handler does)", () => {
    expect(source).not.toMatch(/readArtifact|@\/lib\/knowledge\/reader/);
    expect(source).not.toMatch(/\.mint\(|createHmac|fieldGuideCapabilityUrl/);
  });
});
