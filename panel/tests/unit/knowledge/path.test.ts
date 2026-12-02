import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GUIDE_PATH_MAX_SEGMENTS,
  GUIDE_PATH_MAX_SEGMENT_CHARS,
  GUIDE_PATH_MAX_TOTAL_CHARS,
  guidePathChars,
  normaliseGuidePath,
} from "@/lib/knowledge/path";

// S-223 (#517) — field-guide path normalisation (spec §6.1.1, DF-10).
//
// The input is `params.path` exactly as Next delivers it after its single decode.
// The PT rows below are the test plan's §4.8.1 table written as DELIVERED segments
// (TC-223-08/-09 L1 side, TC-223-30…32, TC-223-34).
//
// RF-02 (pinned here): "characters" are Unicode code points (`[...s].length`), not
// UTF-16 units or UTF-8 bytes; the 1,024 total counts the delivered segments joined
// by `/` and does NOT count the `docs/field-guide/` prefix.

afterEach(() => {
  vi.restoreAllMocks();
});

type Row = { id: string; segments: string[]; accept: boolean };

const a = (n: number) => "a".repeat(n);

const PT: Row[] = [
  { id: "PT-01", segments: ["index.html"], accept: true },
  { id: "PT-02", segments: ["screens", "home.webp"], accept: true },
  { id: "PT-03", segments: ["a", "b", "c", "page.html"], accept: true },
  { id: "PT-04", segments: ["..", "README.md"], accept: false },
  { id: "PT-05", segments: ["..", "..", "README.md"], accept: false },
  { id: "PT-06", segments: ["screens", "..", "index.html"], accept: false },
  { id: "PT-07/08", segments: ["..", "README.md"], accept: false },
  { id: "PT-09", segments: ["../README.md"], accept: false },
  { id: "PT-10", segments: ["../../README.md"], accept: false },
  { id: "PT-11", segments: ["%2e%2e", "README.md"], accept: false },
  { id: "PT-12", segments: ["%2e%2e%2fREADME.md"], accept: false },
  { id: "PT-13/14", segments: ["..\\README.md"], accept: false },
  { id: "PT-15", segments: ["screens\\home.webp"], accept: false },
  { id: "PT-16", segments: ["index.html\u0000.png"], accept: false },
  { id: "PT-17", segments: ["\u0000"], accept: false },
  { id: "PT-18", segments: ["index.html%00"], accept: false },
  { id: "PT-19", segments: ["", "etc", "passwd"], accept: false },
  { id: "PT-20", segments: ["a", "", "b.html"], accept: false },
  { id: "PT-21", segments: [".", "index.html"], accept: false },
  { id: "PT-22", segments: ["a/b.html"], accept: false },
  { id: "PT-23", segments: ["screens", "../../../README.md"], accept: false },
  { id: "PT-24", segments: ["%"], accept: false },
  { id: "PT-24b", segments: ["%zz"], accept: false },
  { id: "PT-26", segments: ["．．", "README.md"], accept: true },
  { id: "PT-27", segments: ["..;", "README.md"], accept: true },
  { id: "PT-28", segments: ["...", "index.html"], accept: true },
  { id: "PT-29", segments: ["my page.html"], accept: true },
  { id: "PT-30", segments: ["a?ref=main.html"], accept: false },
  { id: "PT-31", segments: ["a#b.html"], accept: false },
  { id: "PT-32", segments: Array.from({ length: 16 }, () => a(255)), accept: false },
  {
    id: "PT-33",
    segments: [...Array.from({ length: 15 }, (_, i) => `s${i + 1}`), "p.html"],
    accept: true,
  },
  { id: "PT-34", segments: Array.from({ length: 17 }, () => "s"), accept: false },
  { id: "PT-35", segments: [`${a(250)}.html`], accept: true },
  { id: "PT-36", segments: [`${a(251)}.html`], accept: false },
  // 3 × 255 + 254 + 1 characters + 4 separators = 1,024.
  { id: "PT-37", segments: [a(255), a(255), a(255), a(254), "b"], accept: true },
  { id: "PT-38", segments: [a(255), a(255), a(255), a(255), "b"], accept: false },
  { id: "PT-39", segments: ["100%.html"], accept: false },
  { id: "PT-40", segments: ["a?b.html"], accept: false },
  { id: "PT-40b", segments: ["?.html"], accept: false },
  { id: "PT-41", segments: ["a#.html"], accept: false },
  { id: "PT-42", segments: ["a\u0001.html"], accept: false },
  { id: "PT-42b", segments: ["a\u001f.html"], accept: false },
  { id: "PT-42c", segments: ["a\t.html"], accept: false },
  { id: "PT-43", segments: ["a\r\nSet-Cookie:x.html"], accept: false },
  { id: "PT-44", segments: ["a\u007f.html"], accept: false },
  { id: "PT-45", segments: ["é.html"], accept: true },
  { id: "PT-46", segments: ["a&ref=main.html"], accept: true },
  { id: "PT-46b", segments: ["a=b.html"], accept: true },
  { id: "PT-46c", segments: ["a+b.html"], accept: true },
  { id: "PT-46d", segments: ["a;b.html"], accept: true },
  { id: "PT-46e", segments: ["~x.html"], accept: true },
  { id: "PT-48", segments: ["\u0085.html"], accept: true },
  { id: "PT-49", segments: ["~cap.abc", "index.html"], accept: true },
];

describe("PT table (spec §6.1.1; TC-223-08/09 at L1)", () => {
  for (const row of PT) {
    it(`${row.id} ${JSON.stringify(row.segments).slice(0, 60)} → ${row.accept ? "accept" : "reject"}`, () => {
      const result = normaliseGuidePath(row.segments);
      expect(result.ok).toBe(row.accept);
      if (result.ok) {
        // P3: no decoding, no normalisation — the delivered segments, joined.
        expect(result.repositoryPath).toBe(`docs/field-guide/${row.segments.join("/")}`);
        expect(result.segments).toEqual(row.segments);
      }
    });
  }
});

describe("TC-223-30 rule 1 limits are inclusive", () => {
  it("pins the limits", () => {
    expect(GUIDE_PATH_MAX_SEGMENTS).toBe(16);
    expect(GUIDE_PATH_MAX_SEGMENT_CHARS).toBe(255);
    expect(GUIDE_PATH_MAX_TOTAL_CHARS).toBe(1_024);
  });

  it("16 segments accept, 17 reject", () => {
    expect(normaliseGuidePath(Array.from({ length: 16 }, () => "s")).ok).toBe(true);
    expect(normaliseGuidePath(Array.from({ length: 17 }, () => "s")).ok).toBe(false);
  });

  it("segment of 255 accepts, 256 rejects", () => {
    expect(normaliseGuidePath([a(255)]).ok).toBe(true);
    expect(normaliseGuidePath([a(256)]).ok).toBe(false);
  });

  it("joined 1,024 accepts, 1,025 rejects (separators counted, prefix not)", () => {
    const at = [a(255), a(255), a(255), a(254), "b"];
    const over = [a(255), a(255), a(255), a(255), "b"];
    expect(guidePathChars(at)).toBe(1_024);
    expect(guidePathChars(over)).toBe(1_025);
    expect(normaliseGuidePath(at).ok).toBe(true);
    expect(normaliseGuidePath(over).ok).toBe(false);
  });

  it("zero segments reject", () => {
    expect(normaliseGuidePath([]).ok).toBe(false);
  });
});

describe("TC-223-31 rule 2 characters", () => {
  it.each([
    ["%", "100%.html"],
    ["?", "a?b.html"],
    ["#", "a#.html"],
    ["/", "a/b.html"],
    ["\\", "a\\b.html"],
    ["NUL", "a\u0000b.html"],
    ["U+0001", "a\u0001.html"],
    ["U+001F", "a\u001f.html"],
    ["CR", "a\r.html"],
    ["LF", "a\n.html"],
    ["U+007F", "a\u007f.html"],
  ])("rejects %s inside a segment", (_label, segment) => {
    expect(normaliseGuidePath([segment]).ok).toBe(false);
    expect(normaliseGuidePath(["screens", segment]).ok).toBe(false);
  });

  it.each([
    ["space", "a b.html"],
    ["U+0085", "\u0085.html"],
    ["U+00A0", "a .html"],
    ["é", "é.html"],
    ["fullwidth dots", "．．"],
    ["query-like", "a&ref=main.html"],
    ["tilde", "~x.html"],
    ["three dots", "..."],
  ])("accepts %s", (_label, segment) => {
    expect(normaliseGuidePath([segment]).ok).toBe(true);
  });
});

describe("TC-223-32 no second decode", () => {
  it.each([["%2e%2e"], ["%2f"], ["%252e"]])(
    "%s is rejected for its `%`, no decoder runs",
    (seg) => {
      const g = globalThis as Record<string, unknown>;
      const spies = [
        vi.spyOn(globalThis, "decodeURIComponent"),
        vi.spyOn(globalThis, "decodeURI"),
        ...(typeof g.unescape === "function"
          ? [vi.spyOn(globalThis as unknown as { unescape: (s: string) => string }, "unescape")]
          : []),
      ];
      expect(normaliseGuidePath([seg, "x.html"]).ok).toBe(false);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    },
  );

  it("path.ts calls no decoder (static read)", () => {
    const source = readFileSync(new URL("../../../lib/knowledge/path.ts", import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(source).not.toMatch(/decodeURI|decodeURIComponent|unescape\(|normalize\(/);
  });
});

describe("TC-223-34 the character unit (RF-02)", () => {
  it("counts code points: 128 × é is 128 characters (256 UTF-8 bytes) and accepts", () => {
    const seg = "é".repeat(128);
    expect(guidePathChars([seg])).toBe(128);
    expect(normaliseGuidePath([seg]).ok).toBe(true);
  });

  it("an astral character counts once (UTF-16 would count it twice)", () => {
    const seg = "😀".repeat(255);
    expect(seg.length).toBe(510);
    expect(guidePathChars([seg])).toBe(255);
    expect(normaliseGuidePath([seg]).ok).toBe(true);
    expect(normaliseGuidePath([`${seg}x`]).ok).toBe(false);
  });

  it("a 1,024-code-point path with non-ASCII characters accepts; the prefix is not counted", () => {
    const e = (n: number) => "é".repeat(n);
    const at = [e(255), e(255), e(255), e(254), "é"];
    expect(guidePathChars(at)).toBe(1_024);
    expect(normaliseGuidePath(at).ok).toBe(true);
    expect(normaliseGuidePath([e(255), e(255), e(255), e(255), "é"]).ok).toBe(false);
  });
});

describe("input shape", () => {
  it.each([
    ["undefined", undefined],
    ["string", "index.html"],
    ["number", 1],
    ["array with a number", ["a", 1]],
    ["null", null],
  ])("rejects %s without throwing", (_label, input) => {
    expect(() => normaliseGuidePath(input)).not.toThrow();
    expect(normaliseGuidePath(input).ok).toBe(false);
  });
});
