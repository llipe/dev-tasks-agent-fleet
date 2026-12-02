import { describe, expect, it } from "vitest";

import {
  DEFAULT_REPOSITORY_TAB,
  parseRepositoryTab,
  REPOSITORY_TABS,
} from "@/lib/domain/repository-tab";
import { mulberry32, testSeed } from "../helpers/prng";

/**
 * S-225 (#519) — the `?tab=` parameter rule (FR-2, D-28; EC-04).
 *
 * Only the exact strings `guide`, `graph` and `activity` select a tab. Absent,
 * empty, any other value (case variants included) and a repeated key all fall
 * back to `guide`. The repeated-key rule is pinned here: `tab=graph&tab=activity`
 * is not a single exact value, so it selects `guide` (TC-225-07).
 *
 * RT-08: seed 519001, 1,000 random strings (ASCII, Unicode, case variants,
 * empty). Replay with `TEST_SEED=<seed>`.
 */

describe("parseRepositoryTab — table (TC-225-07)", () => {
  it.each([
    ["guide", "guide"],
    ["graph", "graph"],
    ["activity", "activity"],
    [undefined, "guide"],
    [null, "guide"],
    ["", "guide"],
    ["foo", "guide"],
    ["GRAPH", "guide"],
    ["Graph", "guide"],
    [" graph", "guide"],
    ["graph ", "guide"],
    ["activity\n", "guide"],
    [["graph", "activity"], "guide"],
    [["graph"], "graph"],
    [[], "guide"],
  ] as const)("%j → %s", (input, expected) => {
    expect(parseRepositoryTab(input as string | string[] | null | undefined)).toBe(expected);
  });

  it("defaults to guide and lists the three tabs in order", () => {
    expect(DEFAULT_REPOSITORY_TAB).toBe("guide");
    expect(REPOSITORY_TABS).toEqual(["guide", "graph", "activity"]);
  });
});

const SEED = testSeed(519001);
const RUNS = 1000;

function randomString(next: () => number): string {
  const kind = Math.floor(next() * 5);
  if (kind === 0) return "";
  if (kind === 1) {
    // A case variant or near miss of a real tab.
    const base = REPOSITORY_TABS[Math.floor(next() * REPOSITORY_TABS.length)]!;
    const chars = [...base].map((c) => (next() < 0.5 ? c.toUpperCase() : c));
    const variant = chars.join("");
    return next() < 0.3 ? `${variant}${next() < 0.5 ? " " : "%"}` : variant;
  }
  if (kind === 2) {
    // An exact tab, so the "equals the input" branch is exercised.
    return REPOSITORY_TABS[Math.floor(next() * REPOSITORY_TABS.length)]!;
  }
  const length = 1 + Math.floor(next() * 12);
  let out = "";
  for (let i = 0; i < length; i++) {
    out +=
      kind === 3
        ? String.fromCharCode(32 + Math.floor(next() * 95))
        : String.fromCodePoint(0x00a0 + Math.floor(next() * 0x2f00));
  }
  return out;
}

describe(`RT-08 tab parameter properties (seed ${SEED}, ${RUNS} runs)`, () => {
  it("the selected tab is always one of the three, and equals the input iff the input is one of them", () => {
    const next = mulberry32(SEED);
    for (let i = 0; i < RUNS; i++) {
      const input = randomString(next);
      const selected = parseRepositoryTab(input);
      expect(REPOSITORY_TABS).toContain(selected);
      const exact = (REPOSITORY_TABS as readonly string[]).includes(input);
      expect(selected === input, `input ${JSON.stringify(input)}`).toBe(exact);
      if (!exact) expect(selected).toBe("guide");
    }
  });

  it("a repeated key never selects anything but guide unless it has exactly one value", () => {
    const next = mulberry32(SEED + 1);
    for (let i = 0; i < RUNS; i++) {
      const count = 2 + Math.floor(next() * 3);
      const values = Array.from({ length: count }, () => randomString(next));
      expect(parseRepositoryTab(values)).toBe("guide");
    }
  });
});
