import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TOWER_DUMMY_HASH,
  TOWER_LAST_USED_INTERVAL_MS,
  TOWER_TOKEN_REFUSED,
  generateTowerToken,
  hashTowerSecret,
  parseTowerAuthorization,
  verifyTowerToken,
  type TowerTokenLookupRow,
  type VerifyTowerTokenDeps,
} from "@/lib/tower/token";

// Layer 1 — S-220 (#488): the tower token module.
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §3.2, TC-220-01,
// TC-220-02, TC-220-05 to TC-220-08, TC-220-21, TC-220-24 and RT-06. Spec §7.
// Decisions D-11, D-23, D-54, D-55.

const TOKEN_RE = /^twr_[a-z2-7]{12}\.[A-Za-z0-9_-]{43}$/;
const REPO_ID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";
const REVOKED_REPO_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** A real generated token plus a lookup row for it. */
function issued(repositoryId: string, revokedAt: string | null = null) {
  const g = generateTowerToken();
  const row: TowerTokenLookupRow = {
    tokenId: `tok-${g.publicId}`,
    repositoryId,
    secretHash: g.secretHash,
    revokedAt,
    lastUsedAt: null,
  };
  return { ...g, row };
}

/** A lookup over a fixed set of rows that records every call. */
function lookupOf(rows: TowerTokenLookupRow[], publicIds: string[]) {
  const byId = new Map(rows.map((r, i) => [publicIds[i]!, r]));
  return vi.fn(async (publicId: string) => byId.get(publicId) ?? null);
}

function depsWith(lookup: VerifyTowerTokenDeps["lookup"]) {
  const compare = vi.fn(timingSafeEqual);
  const deps: VerifyTowerTokenDeps = { lookup, timingSafeEqual: compare };
  return { deps, compare };
}

describe("generateTowerToken (TC-220-01, TC-220-02)", () => {
  it("TC-220-01: twr_ + 12 chars of a-z2-7 + . + 43 base64url, and the SHA-256 of the secret", () => {
    const g = generateTowerToken();
    expect(g.token).toMatch(TOKEN_RE);
    expect(g.publicId).toMatch(/^[a-z2-7]{12}$/);
    const secret = g.token.split(".")[1]!;
    expect(secret).toHaveLength(43);
    expect(g.token).toBe(`twr_${g.publicId}.${secret}`);
    expect(g.secretHash).toBeInstanceOf(Buffer);
    expect(g.secretHash).toHaveLength(32);
    expect(g.secretHash.equals(sha(secret))).toBe(true);
    expect(hashTowerSecret(secret).equals(g.secretHash)).toBe(true);
  });

  it("draws the public id and the secret from the injected random source (32 secret bytes)", () => {
    const calls: number[] = [];
    const g = generateTowerToken({
      randomBytes: (n) => {
        calls.push(n);
        return Buffer.alloc(n, 0xff);
      },
    });
    expect(calls).toContain(32);
    // 0xff & 31 = 31 -> '7', the last letter of the RFC 4648 alphabet.
    expect(g.publicId).toBe("777777777777");
    expect(g.token.split(".")[1]).toBe(Buffer.alloc(32, 0xff).toString("base64url"));
  });

  it("TC-220-02: 1,000 tokens give 1,000 distinct ids and secrets in the lowercase base32 alphabet", () => {
    const ids = new Set<string>();
    const secrets = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const g = generateTowerToken();
      const secret = g.token.split(".")[1]!;
      ids.add(g.publicId);
      secrets.add(secret);
      expect(g.publicId).not.toMatch(/[0189A-Z]/);
      // Nothing returned other than the token carries the secret.
      expect(g.publicId).not.toContain(secret);
      expect(g.secretHash.toString("hex")).not.toContain(secret);
      expect(g.secretHash.toString("base64url")).not.toBe(secret);
    }
    expect(ids.size).toBe(1000);
    expect(secrets.size).toBe(1000);
  });
});

describe("parseTowerAuthorization", () => {
  it("splits a well-formed header into public id and secret", () => {
    const g = generateTowerToken();
    expect(parseTowerAuthorization(`Bearer ${g.token}`)).toEqual({
      publicId: g.publicId,
      secret: g.token.split(".")[1],
    });
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a number", 42],
    ["an empty string", ""],
    ["the bare token", "twr_abcdefghijkl.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"],
  ])("returns null for %s", (_label, header) => {
    expect(parseTowerAuthorization(header)).toBeNull();
  });
});

describe("verifyTowerToken", () => {
  const active = issued(REPO_ID);
  const revoked = issued(REVOKED_REPO_ID, "2026-11-30T00:00:00.000Z");
  const lookup = () => lookupOf([active.row, revoked.row], [active.publicId, revoked.publicId]);
  const wrongSecret = randomBytes(32).toString("base64url");

  it("TC-220-04 (L1 analogue): returns the repository id for a valid active token", async () => {
    const { deps } = depsWith(lookup());
    await expect(verifyTowerToken(`Bearer ${active.token}`, deps)).resolves.toEqual({
      ok: true,
      repositoryId: REPO_ID,
      tokenId: active.row.tokenId,
      publicId: active.publicId,
    });
  });

  it("TC-220-05: six failure kinds return one deep-equal negative value and never throw", async () => {
    const { deps } = depsWith(lookup());
    const headers: unknown[] = [
      undefined,
      "",
      "Bearer not-a-token",
      `Bearer twr_${"a".repeat(12)}.${wrongSecret}`,
      `Bearer twr_${active.publicId}.${wrongSecret}`,
      `Bearer ${revoked.token}`,
    ];
    const results = await Promise.all(headers.map((h) => verifyTowerToken(h, deps)));
    for (const r of results) {
      expect(r).toEqual(TOWER_TOKEN_REFUSED);
      expect(r).toEqual({ ok: false });
      expect(r).not.toHaveProperty("repositoryId");
    }
  });

  it("TC-220-06: malformed, near-miss and oversized headers are refused without a lookup", async () => {
    const l = lookup();
    const { deps, compare } = depsWith(l);
    const t = active.token;
    const secret = t.split(".")[1]!;
    const headers = [
      ` Bearer ${t}`,
      `Bearer ${t} `,
      `Bearer  ${t}`,
      `\tBearer ${t}`,
      `Basic ${t}`,
      `bearer ${t}`,
      `BEARER ${t}`,
      `Bearer twx_${active.publicId}.${secret}`,
      `Bearer twr_${active.publicId}..${secret}`,
      `Bearer twr_${active.publicId}.${secret}.x`,
      `Bearer twr_${active.publicId.toUpperCase()}.${secret}`,
      `Bearer twr_${"0".repeat(12)}.${secret}`,
      `Bearer twr_${"1".repeat(12)}.${secret}`,
      `Bearer twr_${active.publicId}.${secret.slice(0, 42)}`,
      `Bearer twr_${active.publicId}.${secret}A`,
      `Bearer ${t}\n`,
      `Bearer ${t}\r\n`,
      `Bearer ${t}${"A".repeat(10 * 1024)}`,
      `Bearer ${"x".repeat(10 * 1024)}`,
    ];
    for (const h of headers) {
      await expect(verifyTowerToken(h, deps)).resolves.toEqual(TOWER_TOKEN_REFUSED);
    }
    expect(l).not.toHaveBeenCalled();
    expect(compare).not.toHaveBeenCalled();
  });

  it("TC-220-07: exactly one timingSafeEqual per verification, on two 32-byte buffers", async () => {
    const { deps, compare } = depsWith(lookup());
    await verifyTowerToken(`Bearer ${active.token}`, deps);
    expect(compare).toHaveBeenCalledTimes(1);
    await verifyTowerToken(`Bearer twr_${active.publicId}.${wrongSecret}`, deps);
    expect(compare).toHaveBeenCalledTimes(2);
    for (const [a, b] of compare.mock.calls) {
      expect(Buffer.from(a as Uint8Array)).toHaveLength(32);
      expect(Buffer.from(b as Uint8Array)).toHaveLength(32);
    }
  });

  it("TC-220-08: an unknown public id still compares once, against the fixed dummy hash", async () => {
    const l = lookup();
    const { deps, compare } = depsWith(l);
    const r = await verifyTowerToken(`Bearer twr_${"b".repeat(12)}.${wrongSecret}`, deps);
    expect(r).toEqual(TOWER_TOKEN_REFUSED);
    expect(l).toHaveBeenCalledTimes(1);
    expect(l).toHaveBeenCalledWith("b".repeat(12));
    expect(compare).toHaveBeenCalledTimes(1);
    expect(TOWER_DUMMY_HASH).toHaveLength(32);
    const stored = compare.mock.calls[0]![1] as Uint8Array;
    expect(Buffer.from(stored).equals(TOWER_DUMMY_HASH)).toBe(true);
  });

  it("compares against the dummy hash when a stored hash has the wrong length", async () => {
    const bad: TowerTokenLookupRow = { ...active.row, secretHash: Buffer.alloc(16) };
    const { deps, compare } = depsWith(vi.fn(async () => bad));
    await expect(verifyTowerToken(`Bearer ${active.token}`, deps)).resolves.toEqual(
      TOWER_TOKEN_REFUSED,
    );
    expect(compare).toHaveBeenCalledTimes(1);
    expect(Buffer.from(compare.mock.calls[0]![1] as Uint8Array).equals(TOWER_DUMMY_HASH)).toBe(
      true,
    );
  });

  it("TC-220-24: a revoked token is compared before it is refused; a malformed header is not", async () => {
    const l = lookup();
    const { deps, compare } = depsWith(l);
    await expect(verifyTowerToken(`Bearer ${revoked.token}`, deps)).resolves.toEqual(
      TOWER_TOKEN_REFUSED,
    );
    expect(l).toHaveBeenCalledTimes(1);
    expect(compare).toHaveBeenCalledTimes(1);
    await expect(
      verifyTowerToken(`Bearer twr_${revoked.publicId}.${wrongSecret}`, deps),
    ).resolves.toEqual(TOWER_TOKEN_REFUSED);
    expect(l).toHaveBeenCalledTimes(2);
    expect(compare).toHaveBeenCalledTimes(2);
    await expect(verifyTowerToken("Bearer twr_.", deps)).resolves.toEqual(TOWER_TOKEN_REFUSED);
    expect(l).toHaveBeenCalledTimes(2);
    expect(compare).toHaveBeenCalledTimes(2);
  });

  it("propagates a lookup failure as an error that carries no token material", async () => {
    const { deps } = depsWith(
      vi.fn(async () => {
        throw new Error(`boom ${active.token}`);
      }),
    );
    const err = await verifyTowerToken(`Bearer ${active.token}`, deps).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const text = `${(err as Error).message} ${String((err as { logDetail?: string }).logDetail)}`;
    expect(text).not.toContain(active.token);
    expect(text).not.toContain(active.token.split(".")[1]!);
  });

  it("a lookup error carrying the stored hash is rethrown without it (qa gap 3)", async () => {
    const hex = Buffer.from(active.secretHash).toString("hex");
    const cause = Object.assign(new Error(`row \\x${hex}`), {
      pgCode: "23514",
      logDetail: `details=Failing row contains (\\x${hex})`,
    });
    const err = (await verifyTowerToken(`Bearer ${active.token}`, {
      lookup: async () => Promise.reject(cause),
    }).catch((e: unknown) => e)) as Error & { logDetail?: string };
    expect(err).toBeInstanceOf(Error);
    expect(Object.keys(err)).not.toContain("secretHash");
    for (const text of [err.message, String(err.logDetail), String(err.stack)]) {
      expect(text.toLowerCase()).not.toContain(hex);
    }
    expect(err.logDetail).toContain("pgCode=23514");
  });

  describe("last_used_at (spec §7: at most once a minute)", () => {
    const NOW = new Date("2026-12-01T12:00:00.000Z");

    it("touches a token never used, and one last used more than a minute ago", async () => {
      for (const lastUsedAt of [null, new Date(NOW.getTime() - 61_000).toISOString()]) {
        const touch = vi.fn(async () => {});
        const row = { ...active.row, lastUsedAt };
        await verifyTowerToken(`Bearer ${active.token}`, {
          lookup: async () => row,
          touch,
          now: () => NOW,
        });
        expect(touch).toHaveBeenCalledWith(active.row.tokenId, NOW);
      }
    });

    it("does not touch a token used within the last minute, nor a refused one", async () => {
      const touch = vi.fn(async () => {});
      const recent = new Date(NOW.getTime() - TOWER_LAST_USED_INTERVAL_MS + 1000).toISOString();
      await verifyTowerToken(`Bearer ${active.token}`, {
        lookup: async () => ({ ...active.row, lastUsedAt: recent }),
        touch,
        now: () => NOW,
      });
      await verifyTowerToken(`Bearer ${revoked.token}`, {
        lookup: async () => revoked.row,
        touch,
        now: () => NOW,
      });
      expect(touch).not.toHaveBeenCalled();
    });

    it("a failing touch never fails the verification", async () => {
      const r = await verifyTowerToken(`Bearer ${active.token}`, {
        lookup: async () => active.row,
        touch: async () => {
          throw new Error("db down");
        },
        now: () => NOW,
      });
      expect(r).toMatchObject({ ok: true, repositoryId: REPO_ID });
    });
  });
});

describe("TC-220-21: nothing is logged", () => {
  const spies: Array<{ mockRestore(): void }> = [];
  const captured: string[] = [];

  beforeEach(() => {
    captured.length = 0;
    for (const m of ["log", "info", "warn", "error", "debug", "trace"] as const) {
      spies.push(
        vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
          captured.push(a.map(String).join(" "));
        }),
      );
    }
    for (const stream of [process.stdout, process.stderr]) {
      spies.push(
        vi.spyOn(stream, "write").mockImplementation((chunk: unknown) => {
          captured.push(String(chunk));
          return true;
        }),
      );
    }
  });

  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  it("generate and every verify variant write nothing containing the token, header or hash", async () => {
    const g = generateTowerToken();
    const secret = g.token.split(".")[1]!;
    const marker = "MARKERzz";
    const markedSecret = `${marker}${secret.slice(marker.length)}`;
    const markedToken = `twr_${g.publicId}.${markedSecret}`;
    const row: TowerTokenLookupRow = {
      tokenId: "tok",
      repositoryId: REPO_ID,
      secretHash: hashTowerSecret(markedSecret),
      revokedAt: null,
      lastUsedAt: null,
    };
    const lookup = async (id: string) =>
      id === g.publicId ? row : id === "c".repeat(12) ? { ...row, revokedAt: "x" } : null;
    const headers = [
      `Bearer ${markedToken}`,
      `Bearer twr_${"c".repeat(12)}.${markedSecret}`,
      `Bearer twr_${"d".repeat(12)}.${markedSecret}`,
      `bearer ${markedToken}`,
      `Bearer ${markedToken} `,
      `Bearer ${markedToken}${marker.repeat(1000)}`,
      undefined,
      "",
    ];
    for (const h of headers) await verifyTowerToken(h, { lookup });
    const all = captured.join("\n");
    expect(all).not.toContain(marker);
    expect(all).not.toContain(secret);
    expect(all).not.toContain(Buffer.from(row.secretHash).toString("hex"));
    expect(all).not.toContain(g.secretHash.toString("hex"));
  });
});

describe("RT-06: random and near-miss headers", () => {
  it("never throws, refuses everything but the exact header, and looks up only well-formed ones", async () => {
    const g = generateTowerToken();
    const valid = `Bearer ${g.token}`;
    const row: TowerTokenLookupRow = {
      tokenId: "tok",
      repositoryId: REPO_ID,
      secretHash: g.secretHash,
      revokedAt: null,
      lastUsedAt: null,
    };
    const lookup = vi.fn(async (id: string) => (id === g.publicId ? row : null));
    const wellFormed = /^Bearer twr_[a-z2-7]{12}\.[A-Za-z0-9_-]{43}$/;
    const near = (s: string, i: number, c: string) => s.slice(0, i) + c + s.slice(i + 1);

    const inputs: string[] = [];
    for (let i = 0; i < 600; i++)
      inputs.push(randomBytes(1 + (i % 200)).toString(i % 2 ? "latin1" : "base64"));
    for (let i = 0; i < 600; i++) {
      const pos = i % valid.length;
      const pool = "Bb01890AZaz27._-= \n";
      inputs.push(near(valid, pos, pool[i % pool.length]!));
    }
    for (let i = 0; i < 400; i++) {
      inputs.push(
        `Bearer twr_${randomBytes(12).toString("hex").slice(0, 12)}.${g.token.slice(21)}`,
      );
    }
    for (let i = 0; i < 400; i++) {
      const len = Math.min(64 * 1024, 16 << i % 13);
      inputs.push(`Bearer twr_${(i % 2 ? "." : "_").repeat(len)}`);
    }
    inputs.push(valid);

    let validCount = 0;
    for (const h of inputs) {
      lookup.mockClear();
      const start = performance.now();
      const r = await verifyTowerToken(h, { lookup });
      const ms = performance.now() - start;
      if (h === valid) {
        validCount++;
        expect(r).toMatchObject({ ok: true, repositoryId: REPO_ID });
      } else {
        expect(r).toEqual(TOWER_TOKEN_REFUSED);
      }
      expect(lookup.mock.calls.length).toBe(wellFormed.test(h) ? 1 : 0);
      expect(ms).toBeLessThan(50);
    }
    expect(validCount).toBeGreaterThanOrEqual(1);
    expect(inputs.length).toBeGreaterThanOrEqual(2000);
  });
});
