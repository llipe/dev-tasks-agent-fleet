import { afterEach, describe, expect, it, vi } from "vitest";
import { ARTIFACT_CACHE_CAP_BYTES } from "@/lib/knowledge/caps";
import { createArtifactLru, type ArtifactKey } from "@/lib/knowledge/lru";

// S-221 (#515) — LRU byte accounting and eviction (AC3, FR-9, D-25).
// TC-221-14…19 execute rows LR-01…LR-09 of test plan §4.6.2 against an
// injected 1,000-byte cap.

const CAP = 1_000;
const k = (path: string, sha = "s", repoId = "r"): ArtifactKey => ({ repoId, sha, path });
const bytes = (n: number) => new Uint8Array(n);

describe("createArtifactLru", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults to the 64 MiB cap", () => {
    expect(createArtifactLru().capBytes).toBe(ARTIFACT_CACHE_CAP_BYTES);
  });

  it("rejects a non-positive or non-integer cap", () => {
    expect(() => createArtifactLru(0)).toThrow(RangeError);
    expect(() => createArtifactLru(1.5)).toThrow(RangeError);
  });

  describe("TC-221-14", () => {
    it("LR-01 set a(100), set b(200): total 300, both present", () => {
      const lru = createArtifactLru(CAP);
      expect(lru.set(k("a"), bytes(100))).toBe(true);
      expect(lru.set(k("b"), bytes(200))).toBe(true);
      expect(lru.totalBytes).toBe(300);
      expect(lru.get(k("a"))?.byteLength).toBe(100);
      expect(lru.get(k("b"))?.byteLength).toBe(200);
    });

    it("LR-02 get a, set c(800): evicts b (least recent), keeps a; total 900", () => {
      const lru = createArtifactLru(CAP);
      lru.set(k("a"), bytes(100));
      lru.set(k("b"), bytes(200));
      lru.get(k("a"));
      lru.set(k("c"), bytes(800));
      expect(lru.get(k("b"))).toBeUndefined();
      expect(lru.get(k("a"))).toBeDefined();
      expect(lru.get(k("c"))).toBeDefined();
      expect(lru.totalBytes).toBe(900);
    });
  });

  describe("TC-221-15", () => {
    it("LR-03 set a(100), set a(300): one entry, total 300 (no double count)", () => {
      const lru = createArtifactLru(CAP);
      lru.set(k("a"), bytes(100));
      lru.set(k("a"), bytes(300));
      expect(lru.size).toBe(1);
      expect(lru.totalBytes).toBe(300);
    });

    it("LR-04 total equals the sum of present entries and never exceeds the cap", () => {
      const lru = createArtifactLru(CAP);
      const sizes = [400, 300, 250, 999, 0, 1, 600, 600, 1_000, 2, 3];
      sizes.forEach((n, i) => {
        lru.set(k(`p${i % 4}`), bytes(n));
        const sum = lru.keys().reduce((acc, key) => acc + (lru.peek(key)?.byteLength ?? 0), 0);
        expect(lru.totalBytes).toBe(sum);
        expect(lru.totalBytes).toBeLessThanOrEqual(CAP);
      });
    });
  });

  describe("TC-221-16", () => {
    it("LR-05 set x(1,000) into a full cache: all others evicted; total 1,000", () => {
      const lru = createArtifactLru(CAP);
      lru.set(k("a"), bytes(500));
      lru.set(k("b"), bytes(500));
      expect(lru.set(k("x"), bytes(1_000))).toBe(true);
      expect(lru.size).toBe(1);
      expect(lru.get(k("x"))).toBeDefined();
      expect(lru.totalBytes).toBe(1_000);
    });

    it("LR-06 set y(1,001): rejected, nothing evicted, total unchanged", () => {
      const lru = createArtifactLru(CAP);
      lru.set(k("a"), bytes(500));
      expect(lru.set(k("y"), bytes(1_001))).toBe(false);
      expect(lru.get(k("y"))).toBeUndefined();
      expect(lru.get(k("a"))).toBeDefined();
      expect(lru.totalBytes).toBe(500);
    });

    it("LR-06 an over-cap re-set of a present key leaves the old entry alone", () => {
      const lru = createArtifactLru(CAP);
      lru.set(k("a"), bytes(10));
      expect(lru.set(k("a"), bytes(1_001))).toBe(false);
      expect(lru.get(k("a"))?.byteLength).toBe(10);
      expect(lru.totalBytes).toBe(10);
    });

    it("a 0-byte entry (empty file) is stored and counted as 0", () => {
      const lru = createArtifactLru(CAP);
      expect(lru.set(k("empty"), bytes(0))).toBe(true);
      expect(lru.get(k("empty"))?.byteLength).toBe(0);
      expect(lru.totalBytes).toBe(0);
    });
  });

  describe("TC-221-17", () => {
    it("LR-07 500 × 'é' as UTF-8 is counted as 1,000 bytes", () => {
      const lru = createArtifactLru(CAP);
      const s = "é".repeat(500);
      expect(s.length).toBe(500);
      lru.set(k("s"), new TextEncoder().encode(s));
      expect(lru.totalBytes).toBe(1_000);
    });
  });

  describe("TC-221-18", () => {
    it("LR-08 separator collisions stay distinct entries (tuple key)", () => {
      const lru = createArtifactLru(CAP);
      const pairs: ArtifactKey[] = [
        { repoId: "r", sha: "s", path: "a|b" },
        { repoId: "r", sha: "s|a", path: "b" },
        { repoId: "r|s", sha: "a", path: "b" },
        { repoId: "r", sha: "s", path: 'a","b' },
        { repoId: "r", sha: 's","a', path: "b" },
        { repoId: "r", sha: "s/a", path: "b" },
        { repoId: "r", sha: "s", path: "a/b" },
        { repoId: "r", sha: "s\u0000a", path: "b" },
        { repoId: "r", sha: "s", path: "a\u0000b" },
      ];
      pairs.forEach((key, i) => lru.set(key, bytes(i + 1)));
      expect(lru.size).toBe(pairs.length);
      pairs.forEach((key, i) => expect(lru.get(key)?.byteLength).toBe(i + 1));
    });

    it("keys differ on every component", () => {
      const lru = createArtifactLru(CAP);
      lru.set(k("p", "s", "r"), bytes(1));
      expect(lru.get(k("p", "s", "r2"))).toBeUndefined();
      expect(lru.get(k("p", "s2", "r"))).toBeUndefined();
      expect(lru.get(k("p2", "s", "r"))).toBeUndefined();
    });
  });

  describe("TC-221-19", () => {
    it("LR-09 set a; advance the clock 30 days; get a → hit (no TTL)", () => {
      vi.useFakeTimers();
      vi.setSystemTime(Date.parse("2026-12-01T00:00:00Z"));
      const lru = createArtifactLru(CAP);
      lru.set(k("a"), bytes(10));
      vi.advanceTimersByTime(30 * 86_400_000);
      expect(lru.get(k("a"))?.byteLength).toBe(10);
    });
  });

  it("peek does not change recency", () => {
    const lru = createArtifactLru(CAP);
    lru.set(k("a"), bytes(400));
    lru.set(k("b"), bytes(400));
    lru.peek(k("a"));
    lru.set(k("c"), bytes(400));
    expect(lru.peek(k("a"))).toBeUndefined();
    expect(lru.peek(k("b"))).toBeDefined();
  });
});
