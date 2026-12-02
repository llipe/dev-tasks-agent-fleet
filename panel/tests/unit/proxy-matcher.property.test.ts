import { beforeAll, describe, expect, it } from "vitest";

import { compileProxyMatcher, extractProxyMatcher } from "../helpers/next-matcher";
import { mulberry32, testSeed } from "../helpers/prng";

/**
 * RT-05 (S-222, #516) — randomized matcher properties, seed 516001, 5,000 paths.
 *
 * Generated paths draw from segment pools, with or without a leading `api/`,
 * image extensions in mixed case, and `_next/static` prefixes. Properties:
 *
 *   P1 any path under `/api/` (or bare `/api`) is gated;
 *   P2 a non-`/api/` path ending in a LOWER-case listed image extension is skipped;
 *   P3 a non-`/api/` path ending in an image extension with any UPPER-case letter is gated;
 *   P4 `/_next/static/**` is skipped.
 *   P5 (S-223, D-38) a path that starts with the exact capability prefix
 *      `/api/repositories/<uuid>/field-guide/<sha>/~cap.` is skipped, whatever follows;
 *   P6 (S-223) any near miss of that prefix — wrong case, length, segment or position —
 *      is gated, so P1 holds for every `/api/` path that is not a P5 path.
 *
 * The matcher is evaluated through Next's own extract → compile → match
 * pipeline (`tests/helpers/next-matcher.ts`). Replay a failure with
 * `TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/proxy-matcher.property.test.ts`.
 */

const SEED = testSeed(516001);
const RUNS = 5000;

const IMAGE_EXTENSIONS = ["svg", "png", "jpg", "jpeg", "gif", "webp", "ico"];
const OTHER_EXTENSIONS = ["html", "js", "css", "json", "md", "txt", "woff2"];
const SEGMENTS = [
  "repositories",
  "field-guide",
  "graph",
  "x",
  "screens",
  "0123456789abcdef0123456789abcdef01234567",
  "11111111-2222-4333-8444-555555555555",
  "images",
  "docs",
  "api",
  "apix",
  "_next",
  "webhooks",
  "a-b_c",
];

let isGated: (pathname: string) => boolean;

beforeAll(async () => {
  isGated = compileProxyMatcher(await extractProxyMatcher()).isGated;
});

function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)] as T;
}

/** Randomize the case of each letter; `forceUpper` guarantees at least one upper-case letter. */
function mixCase(rand: () => number, word: string, forceUpper: boolean): string {
  const chars = [...word].map((c) => (rand() < 0.5 ? c.toUpperCase() : c));
  if (forceUpper && chars.join("") === word) {
    const i = Math.floor(rand() * chars.length);
    chars[i] = (chars[i] as string).toUpperCase();
  }
  return chars.join("");
}

function randomSegments(rand: () => number): string[] {
  const n = Math.floor(rand() * 4);
  return Array.from({ length: n }, () => pick(rand, SEGMENTS));
}

type Case = { path: string; expectGated: boolean; property: string };

const HEX = "0123456789abcdef";
const UUID_SHAPE = [8, 4, 4, 4, 12];

function hex(rand: () => number, n: number): string {
  return Array.from({ length: n }, () => HEX[Math.floor(rand() * 16)]).join("");
}

function uuid(rand: () => number): string {
  return UUID_SHAPE.map((n) => hex(rand, n)).join("-");
}

/** A random tail after the capability prefix: token text, then 0–3 segments. */
function capTail(rand: () => number): string {
  const token = Array.from({ length: Math.floor(rand() * 60) }, () =>
    pick(rand, [..."0123456789.abcXYZ-_~%"]),
  ).join("");
  const rest = randomSegments(rand);
  const file = pick(rand, ["index.html", "a.webp", "style.css", "fonts/a.woff2", "x.PNG", ""]);
  return `${token}/${[...rest, file].join("/")}`;
}

/** One mutation that takes a path out of the exact P5 shape. */
function nearMiss(rand: () => number, id: string, sha: string): string {
  const tail = capTail(rand);
  switch (Math.floor(rand() * 8)) {
    case 0:
      return `/api/repositories/${id.replace(/^./, "A")}/field-guide/${sha}/~cap.${tail}`;
    case 1:
      return `/api/repositories/${id}/field-guide/${sha.slice(1)}/~cap.${tail}`;
    case 2:
      return `/api/repositories/${id}a/field-guide/${sha}/~cap.${tail}`;
    case 3:
      return `/api/repositories/${id}/field-guide/${sha}/~CAP.${tail}`;
    case 4:
      return `/api/repositories/${id}/field-guide/${sha}/x/~cap.${tail}`;
    case 5:
      return `/api/repositories/${id}/graph/${sha}/~cap.${tail}`;
    case 6:
      return `/api/repositories/${id}/field-guide/${sha}/%7Ecap.${tail}`;
    default:
      return `/api/repositories/${id}/field-guide/${sha}a/~cap.${tail}`;
  }
}

function generate(rand: () => number): Case {
  const kind = Math.floor(rand() * 7);
  const middle = randomSegments(rand);
  const fileBase = pick(rand, ["a", "logo", "index", "s", "favicon"]);

  switch (kind) {
    case 0: {
      // P1: under /api/ — any extension, any case, or none; also bare /api.
      const ext = pick(rand, [...IMAGE_EXTENSIONS, ...OTHER_EXTENSIONS, ""]);
      const file = ext ? `${fileBase}.${mixCase(rand, ext, false)}` : fileBase;
      const tail = rand() < 0.1 ? "" : `/${[...middle, file].join("/")}`;
      const path = rand() < 0.1 ? "/api" : `/api${tail || "/"}`;
      return { path, expectGated: true, property: "P1 /api is gated" };
    }
    case 1: {
      // P2: not under /api/, lower-case listed image extension → skipped.
      const first = pick(
        rand,
        SEGMENTS.filter((s) => s !== "api" && s !== "_next"),
      );
      const parts = rand() < 0.3 ? [] : [first, ...middle];
      const path = `/${[...parts, `${fileBase}.${pick(rand, IMAGE_EXTENSIONS)}`].join("/")}`;
      return { path, expectGated: false, property: "P2 lower-case static image is skipped" };
    }
    case 2: {
      // P3: not under /api/, image extension with an upper-case letter → gated.
      const first = pick(
        rand,
        SEGMENTS.filter((s) => s !== "api" && s !== "_next"),
      );
      const parts = rand() < 0.3 ? [] : [first, ...middle];
      const ext = mixCase(rand, pick(rand, IMAGE_EXTENSIONS), true);
      const path = `/${[...parts, `${fileBase}.${ext}`].join("/")}`;
      return { path, expectGated: true, property: "P3 upper-case static image is gated" };
    }
    case 3: {
      // P4: /_next/static/** → skipped, whatever the file.
      const ext = pick(rand, [...IMAGE_EXTENSIONS, ...OTHER_EXTENSIONS]);
      const path = `/_next/static/${[...middle, `${fileBase}.${ext}`].join("/")}`;
      return { path, expectGated: false, property: "P4 /_next/static is skipped" };
    }
    case 5: {
      // P5: the exact capability prefix is skipped, whatever follows.
      const path = `/api/repositories/${uuid(rand)}/field-guide/${hex(rand, 40)}/~cap.${capTail(rand)}`;
      return { path, expectGated: false, property: "P5 capability prefix is skipped" };
    }
    case 6: {
      // P6: a near miss of the capability prefix is gated.
      const path = nearMiss(rand, uuid(rand), hex(rand, 40));
      return { path, expectGated: true, property: "P6 capability near miss is gated" };
    }
    default: {
      // P1 again, specifically lower-case images under /api/ — the D-22 hole.
      const ext = pick(rand, IMAGE_EXTENSIONS);
      const path = `/api/${[...middle, `${fileBase}.${ext}`].join("/")}`;
      return { path, expectGated: true, property: "P1 /api image is gated" };
    }
  }
}

describe(`RT-05 proxy matcher properties (seed ${SEED}, ${RUNS} runs)`, () => {
  it("holds P1–P4 for every generated path", () => {
    const rand = mulberry32(SEED);
    const failures: string[] = [];
    const seenProperties = new Set<string>();
    for (let i = 0; i < RUNS; i += 1) {
      const c = generate(rand);
      seenProperties.add(c.property);
      if (isGated(c.path) !== c.expectGated) {
        failures.push(
          `#${i} ${c.property}: ${c.path} (expected ${c.expectGated ? "gated" : "skipped"})`,
        );
      }
    }
    expect(seenProperties.size).toBe(7);
    expect(failures.slice(0, 10), `seed ${SEED}; ${failures.length} failure(s)`).toEqual([]);
  });
});
