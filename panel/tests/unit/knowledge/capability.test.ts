import { createHmac, hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CAPABILITY_HKDF_INFO,
  CAPABILITY_SEGMENT_PREFIX,
  CAPABILITY_SKEW_SECONDS,
  CAPABILITY_TTL_SECONDS,
  capabilitySignerFromEnv,
  createCapabilitySigner,
  deriveCapabilityKey,
  fieldGuideCapabilityUrl,
  splitCapabilitySegment,
} from "@/lib/knowledge/capability";

// S-223 (#517) — TC-223-38: the field-guide capability (spec §12.1, D-38).
//
// cap = `${exp}.${base64url(HMAC-SHA256(K, repoId|sha|exp))}`, exp = now + 3,600 s,
// K = HKDF-SHA256(ikm = SUPABASE_SERVICE_ROLE_KEY, salt = "", info = "field-guide-cap-v1", 32).
// Accepted iff exp > now and exp ≤ now + 3,600 + 60, and the MAC verifies in constant time
// for exactly this repoId and sha. TC-223-38 still says "mint + 10 min"; D-38 (accepted
// later) sets 60 min, which is what is pinned here.

const IKM = "service-role-key-for-tests-0000000000000000";
const REPO = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";
const OTHER_REPO = "33333333-3333-4333-8333-333333333333";
const SHA = "bbcd538c8e72b8c175046e27cc8f907076331401";
const OTHER_SHA = "0123456789abcdef0123456789abcdef01234567";
const T = Date.parse("2026-12-01T12:00:00Z");
const T_SEC = T / 1000;

const key = deriveCapabilityKey(IKM);
const signer = createCapabilitySigner(key);

/** Independent oracle: the D-38 formula written out with node:crypto. */
function oracleMint(repoId: string, sha: string, exp: number, ikm = IKM): string {
  const k = Buffer.from(hkdfSync("sha256", ikm, "", "field-guide-cap-v1", 32));
  const mac = createHmac("sha256", k).update(`${repoId}|${sha}|${exp}`).digest("base64url");
  return `${exp}.${mac}`;
}

describe("TC-223-38 constants and key derivation", () => {
  it("pins the D-38 parameters", () => {
    expect(CAPABILITY_TTL_SECONDS).toBe(3_600);
    expect(CAPABILITY_SKEW_SECONDS).toBe(60);
    expect(CAPABILITY_HKDF_INFO).toBe("field-guide-cap-v1");
    expect(CAPABILITY_SEGMENT_PREFIX).toBe("~cap.");
  });

  it("derives a 32-byte HKDF-SHA256 key with an empty salt", () => {
    const expected = Buffer.from(hkdfSync("sha256", IKM, "", "field-guide-cap-v1", 32));
    expect(key.byteLength).toBe(32);
    expect(Buffer.from(key).equals(expected)).toBe(true);
  });

  it("refuses an empty input key material (fail closed, no fallback key)", () => {
    expect(() => deriveCapabilityKey("")).toThrow();
    expect(() => createCapabilitySigner(new Uint8Array(16))).toThrow();
  });
});

describe("TC-223-38 mint", () => {
  it("equals the D-38 formula, exp = now + 3,600 s", () => {
    const cap = signer.mint(REPO, SHA, T);
    expect(cap).toBe(oracleMint(REPO, SHA, T_SEC + 3_600));
    expect(cap).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/);
  });

  it("floors a sub-second clock", () => {
    expect(signer.mint(REPO, SHA, T + 999)).toBe(oracleMint(REPO, SHA, T_SEC + 3_600));
  });

  it("never carries the key", () => {
    const cap = signer.mint(REPO, SHA, T);
    const k = Buffer.from(key);
    for (const encoding of ["hex", "base64", "base64url"] as const) {
      expect(cap).not.toContain(k.toString(encoding));
    }
    expect(cap).not.toContain(IKM);
  });

  it("is URL-path safe (no `/`, `%`, `?`, `#`)", () => {
    expect(signer.mint(REPO, SHA, T)).not.toMatch(/[/%?#\\]/);
  });
});

describe("TC-223-38 verify", () => {
  const cap = signer.mint(REPO, SHA, T);

  it("accepts the capability it minted, for the same repo and sha, before expiry", () => {
    expect(signer.verify(cap, REPO, SHA, T)).toBe(true);
    expect(signer.verify(cap, REPO, SHA, T + 3_599_000)).toBe(true);
    expect(signer.verify(cap, REPO, SHA, T + 3_599_999)).toBe(true);
  });

  it("rejects at the expiry instant and after it (exp > now)", () => {
    expect(signer.verify(cap, REPO, SHA, T + 3_600_000)).toBe(false);
    expect(signer.verify(cap, REPO, SHA, T + 3_600_001)).toBe(false);
    expect(signer.verify(cap, REPO, SHA, T + 86_400_000)).toBe(false);
  });

  it("bounds clock skew: exp ≤ now + 3,600 + 60 accepted, one second more rejected", () => {
    const edge = oracleMint(REPO, SHA, T_SEC + 3_660);
    const beyond = oracleMint(REPO, SHA, T_SEC + 3_661);
    expect(signer.verify(edge, REPO, SHA, T)).toBe(true);
    expect(signer.verify(beyond, REPO, SHA, T)).toBe(false);
  });

  it("is bound to the repository and the commit", () => {
    expect(signer.verify(cap, OTHER_REPO, SHA, T)).toBe(false);
    expect(signer.verify(cap, REPO, OTHER_SHA, T)).toBe(false);
    expect(signer.verify(cap, REPO.toUpperCase(), SHA, T)).toBe(false);
  });

  it("rejects a capability minted with another key", () => {
    expect(signer.verify(oracleMint(REPO, SHA, T_SEC + 3_600, "other-ikm"), REPO, SHA, T)).toBe(
      false,
    );
  });

  it("rejects every single-character change of the MAC", () => {
    const [exp, mac] = cap.split(".") as [string, string];
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    for (let i = 0; i < mac.length; i += 1) {
      const c = mac[i] as string;
      const swap = alphabet[(alphabet.indexOf(c) + 1) % alphabet.length] as string;
      const forged = `${exp}.${mac.slice(0, i)}${swap}${mac.slice(i + 1)}`;
      expect(signer.verify(forged, REPO, SHA, T), `index ${i}`).toBe(false);
    }
  });

  it("rejects a changed exp with the original MAC", () => {
    const mac = cap.split(".")[1] as string;
    expect(signer.verify(`${T_SEC + 3_599}.${mac}`, REPO, SHA, T)).toBe(false);
    expect(signer.verify(`${T_SEC + 3_601}.${mac}`, REPO, SHA, T)).toBe(false);
  });

  it.each([
    ["empty", ""],
    ["exp only", `${T_SEC + 3_600}`],
    ["exp and dot", `${T_SEC + 3_600}.`],
    ["no exp", `.${"A".repeat(43)}`],
    ["truncated MAC", cap.slice(0, -1)],
    ["extended MAC", `${cap}A`],
    ["padded MAC", `${cap}=`],
    ["non-base64url MAC", `${T_SEC + 3_600}.${"*".repeat(43)}`],
    ["standard base64 alphabet", cap.replace(/-/g, "+").replace(/_/g, "/") + "+"],
    ["leading zero exp", `0${cap}`],
    ["signed exp", `+${cap}`],
    ["negative exp", `-1.${"A".repeat(43)}`],
    ["fractional exp", `${T_SEC + 3_600}.5.${"A".repeat(43)}`],
    ["hex exp", `0x${(T_SEC + 3_600).toString(16)}.${"A".repeat(43)}`],
    ["huge exp", `${"9".repeat(40)}.${"A".repeat(43)}`],
    ["whitespace", ` ${cap}`],
    ["prefix kept", `~cap.${cap}`],
    ["unicode digits", `${"١".repeat(10)}.${"A".repeat(43)}`],
  ])("rejects a malformed token without throwing (%s)", (_label, token) => {
    expect(() => signer.verify(token, REPO, SHA, T)).not.toThrow();
    expect(signer.verify(token, REPO, SHA, T)).toBe(false);
  });

  it.each([
    ["number", 42],
    ["null", null],
    ["undefined", undefined],
    ["object", {}],
  ])("rejects a non-string token (%s)", (_label, token) => {
    expect(signer.verify(token as unknown as string, REPO, SHA, T)).toBe(false);
  });

  it("compares the MAC with crypto.timingSafeEqual after a length check (static read)", () => {
    const source = readFileSync(
      new URL("../../../lib/knowledge/capability.ts", import.meta.url),
      "utf8",
    );
    expect(source).toMatch(/timingSafeEqual\(/);
    expect(source).toMatch(/\.length\s*!==/);
  });
});

describe("TC-223-38 key from the environment (fail closed)", () => {
  it("is null when SUPABASE_SERVICE_ROLE_KEY is missing or empty", () => {
    expect(capabilitySignerFromEnv({})).toBeNull();
    expect(capabilitySignerFromEnv({ SUPABASE_SERVICE_ROLE_KEY: "" })).toBeNull();
    expect(capabilitySignerFromEnv({ SUPABASE_SERVICE_ROLE_KEY: "   " })).toBeNull();
  });

  it("derives the same signer as the explicit key, once per key material", () => {
    const a = capabilitySignerFromEnv({ SUPABASE_SERVICE_ROLE_KEY: IKM });
    const b = capabilitySignerFromEnv({ SUPABASE_SERVICE_ROLE_KEY: IKM });
    expect(a).not.toBeNull();
    expect(a).toBe(b);
    expect(a?.mint(REPO, SHA, T)).toBe(signer.mint(REPO, SHA, T));
  });

  it("a rotated key invalidates open capabilities", () => {
    const before = capabilitySignerFromEnv({ SUPABASE_SERVICE_ROLE_KEY: IKM });
    const after = capabilitySignerFromEnv({ SUPABASE_SERVICE_ROLE_KEY: `${IKM}-rotated` });
    const cap = before?.mint(REPO, SHA, T) as string;
    expect(after?.verify(cap, REPO, SHA, T)).toBe(false);
  });
});

describe("capability segment", () => {
  it("splits only a FIRST segment that starts with `~cap.`", () => {
    expect(splitCapabilitySegment(["~cap.abc", "index.html"])).toEqual({
      capability: "abc",
      rest: ["index.html"],
    });
    expect(splitCapabilitySegment(["~cap.", "index.html"])).toEqual({
      capability: "",
      rest: ["index.html"],
    });
    expect(splitCapabilitySegment(["~cap.abc"])).toEqual({ capability: "abc", rest: [] });
    expect(splitCapabilitySegment(["a", "~cap.abc", "index.html"])).toEqual({
      capability: null,
      rest: ["a", "~cap.abc", "index.html"],
    });
    expect(splitCapabilitySegment(["~CAP.abc", "index.html"])).toEqual({
      capability: null,
      rest: ["~CAP.abc", "index.html"],
    });
    expect(splitCapabilitySegment(["~capx", "index.html"])).toEqual({
      capability: null,
      rest: ["~capx", "index.html"],
    });
  });

  it("strips exactly one capability segment", () => {
    expect(splitCapabilitySegment(["~cap.a", "~cap.b", "x.html"])).toEqual({
      capability: "a",
      rest: ["~cap.b", "x.html"],
    });
  });

  it("builds the capability URL of spec §12.1", () => {
    const cap = signer.mint(REPO, SHA, T);
    expect(fieldGuideCapabilityUrl(REPO, SHA, cap)).toBe(
      `/api/repositories/${REPO}/field-guide/${SHA}/~cap.${cap}/index.html`,
    );
  });
});
