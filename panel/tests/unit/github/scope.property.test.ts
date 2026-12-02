import { describe, expect, it } from "vitest";
import { checkTokenScope } from "@/lib/github/app-token";
import { TokenScopeError } from "@/lib/github/errors";
import { mulberry32, testSeed } from "../../helpers/prng";

// RT-04 (S-220, #514) — seeded property tactic for the token-scope checker.
// Seed 514001, 5,000 iterations. Replay with
//   TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/github/scope.property.test.ts -t "RT-04"
//
// Oracle: accepted iff permissions are exactly {contents:"read",metadata:"read"}
// AND there is exactly one repository entry whose `full_name` equals the
// requested one case-insensitively. Every other outcome is a TokenScopeError,
// and no other exception type is ever thrown.

const SEED = testSeed(514001);
const ITERATIONS = 5_000;
const REQUESTED = "llipe/riel";

const PERMISSION_KEYS = ["contents", "metadata", "issues", "pull_requests", "administration"];
const LEVELS = ["read", "write", "admin"];
const FULL_NAMES = [
  "llipe/riel",
  "LLIPE/Riel",
  "llipe/RIEL",
  "other/riel",
  "llipe/riel2",
  "llipe/rie",
  "llipe/riel ",
  " llipe/riel",
  "riel",
];

function pick<T>(rand: () => number, xs: readonly T[]): T {
  return xs[Math.floor(rand() * xs.length)];
}

function genPermissions(rand: () => number): unknown {
  const r = rand();
  if (r < 0.03) return undefined;
  if (r < 0.05) return null;
  if (r < 0.07) return ["contents", "metadata"];
  if (r < 0.09) return "read";
  const out: Record<string, unknown> = {};
  // Bias towards the exact grant so the accepted branch is exercised often.
  if (rand() < 0.5) {
    out.contents = "read";
    out.metadata = "read";
  }
  for (const key of PERMISSION_KEYS) {
    const roll = rand();
    if (roll < 0.15) out[key] = pick(rand, LEVELS);
    else if (roll < 0.2) delete out[key];
  }
  return out;
}

function genRepositories(rand: () => number): unknown {
  const r = rand();
  if (r < 0.03) return undefined;
  if (r < 0.05) return null;
  if (r < 0.07) return { full_name: REQUESTED };
  const n = Math.floor(rand() * 4); // 0–3 entries
  const out: unknown[] = [];
  for (let i = 0; i < n; i += 1) {
    const roll = rand();
    if (roll < 0.1)
      out.push({ name: "riel" }); // name-only entry
    else if (roll < 0.15) out.push(null);
    else if (roll < 0.18)
      out.push(REQUESTED); // a bare string, not an object
    else out.push({ name: "riel", full_name: pick(rand, FULL_NAMES) });
  }
  return out;
}

function oracle(body: { permissions: unknown; repositories: unknown }): boolean {
  const p = body.permissions;
  const permsOk =
    typeof p === "object" &&
    p !== null &&
    !Array.isArray(p) &&
    Object.keys(p).length === 2 &&
    (p as Record<string, unknown>).contents === "read" &&
    (p as Record<string, unknown>).metadata === "read";
  const repos = body.repositories;
  const reposOk =
    Array.isArray(repos) &&
    repos.length === 1 &&
    typeof repos[0] === "object" &&
    repos[0] !== null &&
    typeof (repos[0] as Record<string, unknown>).full_name === "string" &&
    ((repos[0] as Record<string, unknown>).full_name as string).toLowerCase() ===
      REQUESTED.toLowerCase();
  return permsOk && reposOk;
}

describe("RT-04 token-scope checker property", () => {
  it(`RT-04 seed=${SEED} accepts iff the grant is exact; otherwise only TokenScopeError`, () => {
    const rand = mulberry32(SEED);
    let accepted = 0;
    for (let i = 0; i < ITERATIONS; i += 1) {
      const body: { permissions: unknown; repositories: unknown } = {
        permissions: genPermissions(rand),
        repositories: genRepositories(rand),
      };
      const expected = oracle(body);
      let outcome: "accept" | "scope" | "other" = "accept";
      try {
        checkTokenScope(body, REQUESTED);
      } catch (err) {
        outcome = err instanceof TokenScopeError ? "scope" : "other";
      }
      const ok = expected ? outcome === "accept" : outcome === "scope";
      if (!ok) {
        // Print a literal that can be pasted into a fixed regression case.
        console.error(
          `RT-04 failure seed=${SEED} iteration=${i} expected=${expected ? "accept" : "TokenScopeError"} got=${outcome} input=${JSON.stringify(body)}`,
        );
      }
      expect(ok).toBe(true);
      if (expected) accepted += 1;
    }
    // The generator must reach both branches, or the property is vacuous.
    expect(accepted).toBeGreaterThan(50);
    expect(accepted).toBeLessThan(ITERATIONS);
  });
});
