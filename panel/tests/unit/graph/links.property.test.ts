import { describe, expect, it } from "vitest";

import { sourceLink } from "@/lib/graph/links";

import { mulberry32, testSeed } from "../../helpers/prng";

/**
 * RT-12 (S-228, #522): the source link builder over seeded random paths (test
 * plan §9). Seed 522003; replay with
 * `TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/graph/links.property.test.ts -t "RT-12"`.
 *
 * `source_file` is 1–8 segments of any Unicode (space, `#`, `?`, `%`, `:`,
 * `.`/`..`, astral characters), joined by `/` or `//`, with an optional `./`
 * or `/` prefix; `source_location` from {absent, null, "", `L<n>`, `L0`,
 * leading zeros, `L1-L9`, `12`, random}. The oracle applies the same
 * normalisation the builder pins (prefixes removed, empty and `.` segments
 * dropped, `..` → no link).
 *
 * When a link is produced: origin is `https://github.com`; the pathname starts
 * `/{owner}/{repo}/blob/{sha}/`; the decoded segments equal the normalised
 * input segments; the hash is `#L<n>` iff `source_location` matches
 * `^L[1-9][0-9]*$` (G-33). `source_file: ""` never yields a link, and no input
 * yields another origin.
 */

const SEED = testSeed(522_003);
const ITERATIONS = 5_000;
const RT12_TIMEOUT_MS = 20_000;

const SHA = "0123456789abcdef0123456789abcdef01234567";
const SEGMENT_CHARS = [..."abcXYZ09 #?%:&=+@!$'()*,;.~-_é漢", "🙂", "́", "\\"];
const LOCATIONS = [
  undefined,
  null,
  "",
  "L1",
  "L42",
  "L0",
  "L007",
  "L1-L9",
  "12",
  "Lx",
  "l5",
  " L3",
];

function segment(rng: () => number): string {
  const roll = rng();
  if (roll < 0.05) return "..";
  if (roll < 0.1) return ".";
  if (roll < 0.15) return "";
  let s = "";
  const n = 1 + Math.floor(rng() * 8);
  for (let i = 0; i < n; i++) s += SEGMENT_CHARS[Math.floor(rng() * SEGMENT_CHARS.length)];
  return s;
}

function location(rng: () => number): string | null | undefined {
  if (rng() < 0.2) return `L${1 + Math.floor(rng() * 9999)}`;
  if (rng() < 0.1) return String(rng()).slice(0, 6);
  return LOCATIONS[Math.floor(rng() * LOCATIONS.length)];
}

describe("RKV RT-12 source link properties (seed 522003)", () => {
  it(
    "RKV RT-12 GitHub origin, blob path at the SHA, segments round-trip, G-33 anchor",
    () => {
      const rng = mulberry32(SEED);
      for (let it = 0; it < ITERATIONS; it++) {
        const segments = Array.from({ length: 1 + Math.floor(rng() * 8) }, () => segment(rng));
        const prefix = ["", "", "./", "/"][Math.floor(rng() * 4)]!;
        const file = rng() < 0.03 ? "" : prefix + segments.join(rng() < 0.1 ? "//" : "/");
        const loc = location(rng);
        const context = `seed ${SEED}, iteration ${it}, ${JSON.stringify([file, loc])}`;
        const href = sourceLink("llipe/riel", SHA, file, loc);

        const kept = file
          .replace(/^(?:\.?\/)+/, "")
          .split("/")
          .filter((s) => s !== "" && s !== ".");
        const shouldLink = file !== "" && kept.length > 0 && !kept.includes("..");
        expect(href !== null, context).toBe(shouldLink);
        if (href === null) continue;

        const url = new URL(href);
        expect(url.origin, context).toBe("https://github.com");
        expect(url.pathname.startsWith(`/llipe/riel/blob/${SHA}/`), context).toBe(true);
        const decoded = url.pathname
          .slice(`/llipe/riel/blob/${SHA}/`.length)
          .split("/")
          .map(decodeURIComponent);
        expect(decoded, context).toEqual(kept);
        const anchored = typeof loc === "string" && /^L[1-9][0-9]*$/.test(loc);
        expect(url.hash, context).toBe(anchored ? `#${loc}` : "");
        expect(url.search, context).toBe("");
      }
    },
    RT12_TIMEOUT_MS,
  );
});
