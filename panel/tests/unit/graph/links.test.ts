import { describe, expect, it } from "vitest";

import { LINE_ANCHOR, sourceLink } from "@/lib/graph/links";

/**
 * S-228 (#522) — the side panel's source link (L1; story AC4; FR-18, AC-7;
 * spec §8.5 "Source link rule"; OI-03; G-33; DF-31 pinned here).
 *
 *   `https://github.com/{full_name}/blob/{sha}/{source_file}#L{n}`
 *
 * Pinned rules:
 *   - `source_file: ""` → no link (external node);
 *   - leading `./` and `/` are removed; empty and `.` segments are dropped
 *     (`a//b` → `a/b`); a `..` segment → no link;
 *   - every path segment, each `full_name` part and the SHA go through
 *     `encodeURIComponent`; a segment it cannot encode (a lone surrogate) →
 *     no link;
 *   - the `#L{n}` anchor only when `source_location` matches
 *     `^L[1-9][0-9]*$` (G-33); `null`, `""`, absent, `L0`, leading zeros,
 *     ranges and any other shape → the link without an anchor.
 *
 * RKV TC-228-15, -16, -26, -27.
 */

const FULL = "llipe/riel";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const BASE = `https://github.com/llipe/riel/blob/${SHA}`;

describe("RKV TC-228-15 the link with and without a location", () => {
  it("RKV TC-228-15 L42 → #L42", () => {
    expect(sourceLink(FULL, SHA, "panel/lib/x.ts", "L42")).toBe(`${BASE}/panel/lib/x.ts#L42`);
  });

  it("RKV TC-228-15 no location → the same URL with no #", () => {
    expect(sourceLink(FULL, SHA, "panel/lib/x.ts")).toBe(`${BASE}/panel/lib/x.ts`);
  });

  it("RKV TC-228-15 the SHA is the one passed in (the rendered SHA)", () => {
    const other = "f".repeat(40);
    expect(sourceLink(FULL, other, "a.ts", "L1")).toBe(
      `https://github.com/llipe/riel/blob/${other}/a.ts#L1`,
    );
  });
});

describe("RKV TC-228-16 path encoding and the G-33 anchor rule", () => {
  it.each([
    ["dir with space/a b.ts", "dir%20with%20space/a%20b.ts"],
    ["a#b.ts", "a%23b.ts"],
    ["a?b.ts", "a%3Fb.ts"],
    ["100%.ts", "100%25.ts"],
    ["café/é.ts", "caf%C3%A9/%C3%A9.ts"],
    ["./src/x.ts", "src/x.ts"],
    ["././src/x.ts", "src/x.ts"],
    ["/src/x.ts", "src/x.ts"],
    ["//src/x.ts", "src/x.ts"],
    ["src//x.ts", "src/x.ts"],
    ["src/./x.ts", "src/x.ts"],
  ])("RKV TC-228-16 %j → %j", (file, path) => {
    expect(sourceLink(FULL, SHA, file)).toBe(`${BASE}/${path}`);
  });

  it.each(["../x.ts", "src/../x.ts", "src/..", "..", ".", "./", "/", "//"])(
    "RKV TC-228-16 %j → no link",
    (file) => {
      expect(sourceLink(FULL, SHA, file)).toBeNull();
    },
  );

  it("RKV TC-228-16 a lone surrogate → no link, no throw", () => {
    expect(sourceLink(FULL, SHA, "a\uD800.ts")).toBeNull();
  });

  it.each([
    ["L1", "#L1"],
    ["L42", "#L42"],
    ["L1000000", "#L1000000"],
    ["L0", ""],
    ["L01", ""],
    ["L007", ""],
    ["L12-L20", ""],
    ["12", ""],
    ["Lx", ""],
    ["l42", ""],
    [" L42", ""],
    ["L42 ", ""],
    ["L42\n", ""],
  ])("RKV TC-228-16 source_location %j → anchor %j", (loc, anchor) => {
    expect(sourceLink(FULL, SHA, "panel/lib/x.ts", loc)).toBe(`${BASE}/panel/lib/x.ts${anchor}`);
  });

  it("RKV TC-228-16 the pinned pattern is ^L[1-9][0-9]*$ (G-33)", () => {
    expect(LINE_ANCHOR.source).toBe("^L[1-9][0-9]*$");
  });

  it("RKV TC-228-16 full_name parts are encoded, the slash between them kept", () => {
    expect(sourceLink("my org/re po", SHA, "a.ts")).toBe(
      `https://github.com/my%20org/re%20po/blob/${SHA}/a.ts`,
    );
  });
});

describe('RKV TC-228-26 external nodes: source_file "" → no link (OI-03)', () => {
  it.each([["L3"], [null], [""], [undefined]])("RKV TC-228-26 location %j → null", (loc) => {
    expect(sourceLink(FULL, SHA, "", loc)).toBeNull();
  });
});

describe("RKV TC-228-27 unlocated nodes get the link without an anchor (OI-03, G-33)", () => {
  it.each([[null], [""], [undefined], ["L0"], ["L01"], ["L12-L20"]])(
    "RKV TC-228-27 location %j → no #",
    (loc) => {
      const href = sourceLink(FULL, SHA, "panel/lib/x.ts", loc)!;
      expect(href).toBe(`${BASE}/panel/lib/x.ts`);
      expect(href).not.toMatch(/#/);
    },
  );

  it("RKV TC-228-27 never #Lnull, #L, #Lundefined or #L0", () => {
    for (const loc of [null, "", undefined, "L0", "L", "Lnull"]) {
      const href = sourceLink(FULL, SHA, "x.ts", loc)!;
      expect(href).not.toMatch(/#L(null|undefined|0)?$/);
    }
  });
});

describe("RKV TC-228-16 hostile source_file values cannot leave /{full_name}/blob/{sha}/", () => {
  const PREFIX = `/llipe/riel/blob/${SHA}/`;

  /** The URL parser must not rewrite the href (no dot-segment collapse, no backslash fold). */
  function assertContained(href: string | null): asserts href is string {
    expect(href).not.toBeNull();
    const url = new URL(href!);
    expect(url.href).toBe(href);
    expect(url.origin).toBe("https://github.com");
    expect(url.pathname.startsWith(PREFIX)).toBe(true);
    expect(url.search).toBe("");
  }

  it.each([
    ["%2e%2e/%2e%2e/x.ts", "%252e%252e/%252e%252e/x.ts"],
    ["%2E%2E/x.ts", "%252E%252E/x.ts"],
    [".%2e/x.ts", ".%252e/x.ts"],
    ["..%2f..%2fx.ts", "..%252f..%252fx.ts"],
    ["..\\..\\x.ts", "..%5C..%5Cx.ts"],
    ["\\\\evil.example\\x.ts", "%5C%5Cevil.example%5Cx.ts"],
    ["..;/x.ts", "..%3B/x.ts"],
    [".../x.ts", ".../x.ts"],
    ["https://evil.example/x", "https%3A/evil.example/x"],
    ["javascript:alert(1)", "javascript%3Aalert(1)"],
    ["//evil.example/x", "evil.example/x"],
    ["a#b?c=d.ts", "a%23b%3Fc%3Dd.ts"],
    ["a\u0000b.ts", "a%00b.ts"],
    ["a\r\nb.ts", "a%0D%0Ab.ts"],
    ["\u202Egnp.ts", "%E2%80%AEgnp.ts"],
    ["．．/x.ts", "%EF%BC%8E%EF%BC%8E/x.ts"],
  ])("RKV TC-228-16 %j → encoded under the blob prefix", (file, path) => {
    const href = sourceLink(FULL, SHA, file, "L7");
    assertContained(href);
    expect(href).toBe(`${BASE}/${path}#L7`);
  });

  it("RKV TC-228-16 NFC and NFD forms stay distinct and are both encoded, never normalised", () => {
    const nfc = sourceLink(FULL, SHA, "café.ts");
    const nfd = sourceLink(FULL, SHA, "café.ts");
    assertContained(nfc);
    assertContained(nfd);
    expect(nfc).toBe(`${BASE}/caf%C3%A9.ts`);
    expect(nfd).toBe(`${BASE}/cafe%CC%81.ts`);
  });

  it.each(["\uDC00x.ts", "a/\uD800/b.ts", "x\uDBFF"])(
    "RKV TC-228-16 a lone surrogate %j → no link, no throw",
    (file) => {
      expect(() => sourceLink(FULL, SHA, file)).not.toThrow();
      expect(sourceLink(FULL, SHA, file)).toBeNull();
    },
  );

  it.each(["a/../../x.ts", "a/b/../../../../etc/passwd", "../../../../evil.example"])(
    "RKV TC-228-16 a literal .. anywhere %j → no link",
    (file) => {
      expect(sourceLink(FULL, SHA, file)).toBeNull();
    },
  );
});
