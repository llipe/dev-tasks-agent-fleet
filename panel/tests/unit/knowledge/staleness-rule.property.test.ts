import { describe, expect, it } from "vitest";
import { DAY_MS, stalenessAt } from "@/lib/knowledge/staleness";
import { mulberry32, testSeed } from "../../helpers/prng";

// S-221 (#515) — RT-03 (test plan §9, v1.1). Age 0…400 days in ms, commits
// 0…1,000, and a request time drawn after a cached fill with the same head.
// Replay: TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/knowledge/staleness-rule.property.test.ts -t "RT-03"

const ITERATIONS = 10_000;
const FILL = Date.parse("2026-12-01T00:00:00Z");

describe("RT-03 staleness rule properties (seed 515002)", () => {
  it("RT-03 warning == floor(age/day) > 30 || commits > 100, at request time; monotone", () => {
    const seed = testSeed(515002);
    const rand = mulberry32(seed);
    for (let i = 0; i < ITERATIONS; i += 1) {
      const ageAtFill = Math.floor(rand() * 400 * DAY_MS);
      const commits = Math.floor(rand() * 1_001);
      const later = Math.floor(rand() * 60 * DAY_MS);
      const facts = {
        guideSha: "a".repeat(40),
        committedAt: new Date(FILL - ageAtFill).toISOString(),
        commitsBehind: commits,
      };
      const atFill = stalenessAt(facts, FILL);
      const atRequest = stalenessAt(facts, FILL + later);

      const committedMs = Date.parse(facts.committedAt);
      const expected = Math.floor((FILL + later - committedMs) / DAY_MS) > 30 || commits > 100;
      if (atRequest.warning !== expected) {
        throw new Error(
          `RT-03 seed=${seed} i=${i} input=${JSON.stringify({ facts, fill: FILL, later })}`,
        );
      }
      // Computed at the request time, never at fill time.
      expect(atRequest.ageDays).toBe(Math.floor((FILL + later - committedMs) / DAY_MS));
      // Monotone: more age or more commits never clears a warning.
      if (atFill.warning) expect(atRequest.warning).toBe(true);
      if (atRequest.warning) {
        expect(stalenessAt({ ...facts, commitsBehind: commits + 1 }, FILL + later).warning).toBe(
          true,
        );
      }
    }
  });
});
