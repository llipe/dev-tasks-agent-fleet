import { afterEach, describe, expect, it, vi } from "vitest";

import {
  LAYOUT_MAX_MS,
  LAYOUT_SETTLE_THRESHOLD,
  clearPositionCache,
  readPositionCache,
  runLayout,
  seedPositions,
  writePositionCache,
} from "@/lib/graph/layout";
import type { GraphView } from "@/lib/graph/community";

/**
 * S-227 (#521) — the layout controller and the session position cache (L1;
 * spec §8.5; AC5; D-26).
 *
 * The controller is the loop the worker runs around ForceAtlas2: it steps
 * until the mean displacement of a step falls below the settle threshold or
 * 3,000 ms have passed, whichever comes first, then publishes the positions
 * exactly once. The clock and the step are injected.
 *
 * RKV TC-227-14; the cache half of TC-227-16; the deterministic seed of
 * TC-227-17.
 */

afterEach(() => clearPositionCache());

describe("RKV TC-227-14 layout controller (injected clock, fake ForceAtlas2 step)", () => {
  it("RKV TC-227-14 the budget is 3,000 ms", () => {
    expect(LAYOUT_MAX_MS).toBe(3_000);
    expect(LAYOUT_SETTLE_THRESHOLD).toBeGreaterThan(0);
  });

  it("RKV TC-227-14 (a) settles at 1.2 s: stops at the first settled step, publishes once", () => {
    let clock = 0;
    const publish = vi.fn();
    const step = vi.fn(() => {
      clock += 100;
      return clock >= 1_200 ? LAYOUT_SETTLE_THRESHOLD / 2 : 1;
    });
    const result = runLayout({ step, now: () => clock, publish });
    expect(result).toEqual({ steps: 12, reason: "settled" });
    expect(step).toHaveBeenCalledTimes(12);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(clock).toBeLessThan(LAYOUT_MAX_MS);
  });

  it("RKV TC-227-14 (b) never settles: stops at the first step at or after 3,000 ms", () => {
    let clock = 0;
    const publish = vi.fn();
    const step = vi.fn(() => {
      clock += 250;
      return 1;
    });
    const result = runLayout({ step, now: () => clock, publish });
    expect(result).toEqual({ steps: 12, reason: "timeout" });
    expect(clock).toBe(3_000);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("RKV TC-227-14 (b) the boundary: 2,999 ms keeps going, 3,000 ms stops", () => {
    const times = [0, 2_999, 3_000, 9_999];
    let i = 0;
    const step = vi.fn(() => 1);
    const result = runLayout({
      step,
      now: () => times[Math.min(i++, times.length - 1)]!,
      publish: () => {},
    });
    expect(result.reason).toBe("timeout");
    expect(step).toHaveBeenCalledTimes(2);
  });

  it("RKV TC-227-14 a step that throws publishes nothing and rethrows", () => {
    const publish = vi.fn();
    expect(() =>
      runLayout({
        step: () => {
          throw new Error("boom");
        },
        now: () => 0,
        publish,
      }),
    ).toThrow("boom");
    expect(publish).not.toHaveBeenCalled();
  });
});

const VIEW: GraphView = {
  nodes: [
    { key: "a", kind: "node", label: "a", size: 1, community: 0, fileType: "code" },
    { key: "b", kind: "node", label: "b", size: 1, community: 0, fileType: "code" },
    { key: "c", kind: "node", label: "c", size: 1, community: 1, fileType: "code" },
  ],
  edges: [],
};

describe("RKV TC-227-17 deterministic seed positions (also the no-worker fallback)", () => {
  it("RKV TC-227-17 the same view seeds the same finite, distinct, non-zero positions", () => {
    const one = seedPositions(VIEW, new Map());
    const two = seedPositions(VIEW, new Map());
    expect([...one]).toEqual([...two]);
    const points = [...one.values()];
    expect(points).toHaveLength(3);
    for (const p of points) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      expect(p.x !== 0 || p.y !== 0).toBe(true);
    }
    expect(new Set(points.map((p) => `${p.x},${p.y}`)).size).toBe(3);
  });

  it("RKV TC-227-17 known positions are kept as they are", () => {
    const seeded = seedPositions(VIEW, new Map([["b", { x: 5, y: 7 }]]));
    expect(seeded.get("b")).toEqual({ x: 5, y: 7 });
  });
});

describe("RKV TC-227-16 the position cache is per (repoId, sha) for the session", () => {
  it("RKV TC-227-16 positions stored for (r1, s1) are not seen by (r1, s2) or (r2, s1)", () => {
    writePositionCache("r1", "s1", new Map([["a", { x: 1, y: 2 }]]));
    expect(readPositionCache("r1", "s1")?.get("a")).toEqual({ x: 1, y: 2 });
    expect(readPositionCache("r1", "s2")).toBeUndefined();
    expect(readPositionCache("r2", "s1")).toBeUndefined();
  });

  it("RKV TC-227-16 a write merges into what is already cached", () => {
    writePositionCache("r1", "s1", new Map([["a", { x: 1, y: 2 }]]));
    writePositionCache("r1", "s1", new Map([["b", { x: 3, y: 4 }]]));
    expect([...(readPositionCache("r1", "s1") ?? new Map()).keys()].sort()).toEqual(["a", "b"]);
  });
});
