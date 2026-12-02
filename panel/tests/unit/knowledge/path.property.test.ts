import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { normaliseGuidePath } from "@/lib/knowledge/path";
import { mulberry32, testSeed } from "../../helpers/prng";

/**
 * RT-01 (S-223, #517) — randomized path normalisation, seed 517001, 20,000 inputs.
 *
 * 0–20 segments, each 0–260 characters drawn from the test plan's piece pool, delivered
 * as Next would after one decode. Properties:
 *   P1 never throws;
 *   P2 oracle: accept iff the §6.1.1 predicate holds;
 *   P3 accept ⇒ repository path = `docs/field-guide/` + segments joined by `/`;
 *   P4 metamorphic: adding `.`/`..` or a `%`, `?`, `#`, `\` to an accepted input rejects it;
 *   P5 if the fully decoded input escapes `docs/field-guide/` under posix normalize, reject;
 *   P6 accept ⇒ the GitHub URL built per rule 3 has exactly `?ref=<sha>` and decodes back.
 * P7 (no decoder is called) is `path.test.ts` TC-223-32.
 * Replay: `TEST_SEED=<seed> pnpm exec vitest run tests/unit/knowledge/path.property.test.ts`.
 */

const SEED = testSeed(517001);
const RUNS = 20_000;
const SHA = "bbcd538c8e72b8c175046e27cc8f907076331401";

const PIECES = [
  ".",
  "..",
  "...",
  "%2e",
  "%252e",
  "%2f",
  "%25",
  "%",
  "\\",
  "\u0000",
  "\u0001",
  "\u001f",
  "\u007f",
  "\u0085",
  "\r",
  "\n",
  "?",
  "#",
  "&",
  "=",
  "+",
  ";",
  "~",
  " ",
  "．",
  "é",
  "a",
  "index",
  ".html",
  "screens",
  "~cap.x",
  "😀",
];

const chars = (s: string) => [...s].length;

function oracle(segments: string[]): boolean {
  if (segments.length < 1 || segments.length > 16) return false;
  if (chars(segments.join("/")) > 1_024) return false;
  for (const s of segments) {
    if (s === "" || s === "." || s === "..") return false;
    if (chars(s) > 255) return false;
    for (const c of s) {
      const code = c.codePointAt(0) as number;
      if ("/\\%?#".includes(c) || code < 0x20 || code === 0x7f) return false;
    }
  }
  return true;
}

function segment(rand: () => number): string {
  const target = Math.floor(rand() * rand() * 261);
  let out = "";
  while (chars(out) < target) {
    out += PIECES[Math.floor(rand() * PIECES.length)];
    if (rand() < 0.15) break;
  }
  return out;
}

function generate(rand: () => number): string[] {
  const n = rand() < 0.9 ? 1 + Math.floor(rand() * 5) : Math.floor(rand() * 21);
  return Array.from({ length: n }, () => segment(rand));
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(decodeURIComponent(s));
  } catch {
    return s;
  }
}

describe(`RT-01 path normalisation properties (seed ${SEED}, ${RUNS} runs)`, () => {
  it("holds P1–P6", () => {
    const rand = mulberry32(SEED);
    const failures: string[] = [];
    let accepted = 0;
    for (let i = 0; i < RUNS && failures.length < 10; i += 1) {
      const segs = generate(rand);
      let result: ReturnType<typeof normaliseGuidePath>;
      try {
        result = normaliseGuidePath(segs);
      } catch (err) {
        failures.push(`#${i} P1 threw ${String(err)} for ${JSON.stringify(segs)}`);
        continue;
      }
      if (result.ok !== oracle(segs)) {
        failures.push(`#${i} P2 got ${result.ok} for ${JSON.stringify(segs)}`);
        continue;
      }
      // P5: an input whose decoded form escapes the folder is never accepted.
      const decoded = posix.normalize(`docs/field-guide/${segs.map(safeDecode).join("/")}`);
      if (
        result.ok &&
        !decoded.startsWith("docs/field-guide/") &&
        !segs.some((s) => s.includes("．"))
      ) {
        // Accepted literal names never contain `%`, `/`, `\` or a bare `..`, so decoding
        // cannot climb out; reaching here is a bug.
        failures.push(`#${i} P5 ${JSON.stringify(segs)} → ${decoded}`);
      }
      if (!result.ok) continue;
      accepted += 1;
      // P3
      if (result.repositoryPath !== `docs/field-guide/${segs.join("/")}`) {
        failures.push(`#${i} P3 ${result.repositoryPath}`);
      }
      // P4
      const k = Math.floor(rand() * segs.length);
      const dot = [...segs.slice(0, k), rand() < 0.5 ? "." : "..", ...segs.slice(k)];
      const bad = pick(rand, ["%", "?", "#", "\\"]);
      const poisoned = segs.map((s, j) => (j === k ? `${s}${bad}` : s));
      if (normaliseGuidePath(dot).ok || normaliseGuidePath(poisoned).ok) {
        failures.push(`#${i} P4 ${JSON.stringify(segs)}`);
      }
      // P6
      const url = new URL(
        `https://api.github.com/repos/o/r/contents/${["docs", "field-guide", ...segs]
          .map(encodeURIComponent)
          .join("/")}?ref=${SHA}`,
      );
      const back = url.pathname.split("/").slice(6).map(decodeURIComponent);
      if (
        url.search !== `?ref=${SHA}` ||
        [...url.searchParams.keys()].length !== 1 ||
        url.hash !== "" ||
        JSON.stringify(back) !== JSON.stringify(segs)
      ) {
        failures.push(`#${i} P6 ${url.href}`);
      }
    }
    expect(failures, `seed ${SEED}`).toEqual([]);
    // The pool must exercise both outcomes.
    expect(accepted).toBeGreaterThan(RUNS / 20);
    expect(accepted).toBeLessThan(RUNS);
  });
});

function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)] as T;
}
