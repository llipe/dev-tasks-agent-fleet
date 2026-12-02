import { describe, expect, it } from "vitest";
import { FIELD_GUIDE_CSP, fieldGuideHeaders } from "@/lib/knowledge/csp";

// S-223 (#517) — the field-guide header set (D-23 as amended by D-34 and D-38).
// TC-223-19 (CSP snapshot), TC-223-20 (negative assertions), TC-223-41 (CORP per path).

function directives(csp: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (!name) continue;
    expect(out.has(name), `duplicate directive ${name}`).toBe(false);
    out.set(name, values);
  }
  return out;
}

describe("TC-223-19 CSP snapshot", () => {
  it("equals D-23 with the D-34 font line", () => {
    expect(FIELD_GUIDE_CSP).toBe(
      [
        "default-src 'none'",
        "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data: blob:",
        "connect-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'self'",
        "sandbox allow-scripts allow-popups",
      ].join("; "),
    );
  });
});

describe("TC-223-20 CSP negative assertions", () => {
  const d = directives(FIELD_GUIDE_CSP);

  it("sandbox grants nothing beyond scripts and popups", () => {
    const sandbox = d.get("sandbox") ?? [];
    expect(sandbox.sort()).toEqual(["allow-popups", "allow-scripts"]);
    for (const banned of [
      "allow-same-origin",
      "allow-top-navigation",
      "allow-top-navigation-by-user-activation",
      "allow-top-navigation-to-custom-protocols",
      "allow-forms",
      "allow-popups-to-escape-sandbox",
      "allow-modals",
    ]) {
      expect(sandbox).not.toContain(banned);
    }
  });

  it("no eval, no wildcard, no scheme-only source, no data: script", () => {
    for (const [name, values] of d) {
      if (name === "sandbox") continue;
      expect(values, name).not.toContain("'unsafe-eval'");
      expect(values, name).not.toContain("*");
      expect(values, name).not.toContain("http:");
      expect(values, name).not.toContain("https:");
    }
    expect(d.get("script-src")).not.toContain("data:");
  });

  it("connect-src holds no origin; font-src holds only self and gstatic", () => {
    expect(d.get("connect-src")).toEqual(["'none'"]);
    expect(d.get("font-src")).toEqual(["'self'", "https://fonts.gstatic.com"]);
  });
});

describe("header set (H-1…H-5e) and CORP (TC-223-41)", () => {
  it("a 200 on a session path: D-23 exactly, CORP same-origin, cacheable", () => {
    const h = fieldGuideHeaders({
      ok: true,
      contentType: "text/html; charset=utf-8",
      capability: false,
    });
    expect(Object.fromEntries(h)).toEqual({
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": FIELD_GUIDE_CSP,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "private, max-age=300",
    });
  });

  it("a 200 on a capability path: CORP cross-origin, everything else unchanged", () => {
    const h = fieldGuideHeaders({ ok: true, contentType: "image/webp", capability: true });
    expect(h.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(h.get("referrer-policy")).toBe("no-referrer");
    expect(h.get("content-security-policy")).toBe(FIELD_GUIDE_CSP);
    expect(h.get("x-content-type-options")).toBe("nosniff");
    expect(h.get("cache-control")).toBe("private, max-age=300");
  });

  it("an error is no-store, plain text, same set otherwise", () => {
    for (const capability of [false, true]) {
      const h = fieldGuideHeaders({
        ok: false,
        contentType: "text/plain; charset=utf-8",
        capability,
      });
      expect(h.get("cache-control")).toBe("no-store");
      expect(h.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(h.get("content-security-policy")).toBe(FIELD_GUIDE_CSP);
      expect(h.get("cross-origin-resource-policy")).toBe(
        capability ? "cross-origin" : "same-origin",
      );
    }
  });

  it("never sets cookies or CORS grants (TC-223-25)", () => {
    const h = fieldGuideHeaders({
      ok: true,
      contentType: "text/html; charset=utf-8",
      capability: true,
    });
    expect(h.get("set-cookie")).toBeNull();
    for (const [name] of h) expect(name).not.toMatch(/^access-control-/);
  });
});
