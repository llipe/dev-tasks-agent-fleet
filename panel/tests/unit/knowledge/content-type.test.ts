import { describe, expect, it } from "vitest";
import { FIELD_GUIDE_CONTENT_TYPES, contentTypeFor } from "@/lib/knowledge/content-type";

// S-223 (#517) — TC-223-21: the D-23 extension allowlist, matched case-insensitively
// (DF-19). Pinned here where the test plan left values open: `md` →
// `text/markdown; charset=utf-8`, `yaml`/`yml` → `text/yaml; charset=utf-8` (shown as text
// in the frame), `ico` → `image/x-icon`.

const EXPECTED: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  yaml: "text/yaml; charset=utf-8",
  yml: "text/yaml; charset=utf-8",
};

describe("TC-223-21 extension map", () => {
  it("holds exactly the D-23 list", () => {
    expect({ ...FIELD_GUIDE_CONTENT_TYPES }).toEqual(EXPECTED);
  });

  it.each(Object.entries(EXPECTED))("%s → %s, in any case", (ext, type) => {
    expect(contentTypeFor(`file.${ext}`)).toBe(type);
    expect(contentTypeFor(`FILE.${ext.toUpperCase()}`)).toBe(type);
    expect(contentTypeFor(`a.b.${ext[0]?.toUpperCase()}${ext.slice(1)}`)).toBe(type);
  });

  it("every text type carries charset=utf-8", () => {
    for (const type of Object.values(EXPECTED)) {
      if (type.startsWith("text/")) expect(type).toMatch(/; charset=utf-8$/);
    }
  });

  it.each([
    "a.exe",
    "a.EXE",
    "a.php",
    "a.htm",
    "a.xhtml",
    "a.svgz",
    "a.wasm",
    "a.map",
    "README",
    ".env",
    ".html",
    "a.",
    "a.html.",
    "",
    "a.html ",
    "a.toString",
    "a.constructor",
    "a.__proto__",
  ])("%j is not allowlisted", (name) => {
    expect(contentTypeFor(name)).toBeNull();
  });
});
