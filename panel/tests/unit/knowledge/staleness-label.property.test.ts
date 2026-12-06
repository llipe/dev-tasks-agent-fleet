import { describe, expect, it } from "vitest";
import { isStaleGuide } from "@/lib/knowledge/staleness";
import { stalenessLabelText } from "@/lib/knowledge/staleness-label";
import { mulberry32, testSeed } from "../../helpers/prng";

// S-226 (#520) — RT-14 (test plan §9, c1.0). `ageDays` 0…400, `commitsBehind`
// 0…1,000, `warning` from the S-221 rule. The label text always matches the
// DF-44 forms with the input numbers, and never shows NaN or a negative number.
// Replay: TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/knowledge/staleness-label.property.test.ts -t "RT-14"

const ITERATIONS = 5_000;
const FORM = /^Updated (\d+) days? ago · (\d+) commits? behind$/;

describe("RKV RT-14 staleness label properties (seed 520001)", () => {
  it("RKV RT-14 text matches the template with the input numbers and the plural rule", () => {
    const seed = testSeed(520001);
    const rand = mulberry32(seed);
    for (let i = 0; i < ITERATIONS; i += 1) {
      const ageDays = Math.floor(rand() * 401);
      const commitsBehind = Math.floor(rand() * 1_001);
      // The label never takes the rule into account; computed only to mirror the plan's input.
      void isStaleGuide(ageDays, commitsBehind);
      const text = stalenessLabelText(ageDays, commitsBehind);
      const match = FORM.exec(text);
      if (match === null || Number(match[1]) !== ageDays || Number(match[2]) !== commitsBehind) {
        throw new Error(
          `RT-14 seed=${seed} i=${i} input=${JSON.stringify({ ageDays, commitsBehind })} text=${text}`,
        );
      }
      expect(text.includes(" day ago")).toBe(ageDays === 1);
      expect(text.includes(" commit behind")).toBe(commitsBehind === 1);
      expect(text).not.toMatch(/NaN|undefined|-\d/);
    }
  });

  it("RKV RT-14 non-finite or negative input is clamped to 0, never rendered as is", () => {
    for (const bad of [Number.NaN, -1, -0.5, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
      expect(stalenessLabelText(bad, 3)).toBe("Updated 0 days ago · 3 commits behind");
      expect(stalenessLabelText(3, bad)).toBe("Updated 3 days ago · 0 commits behind");
    }
  });
});
