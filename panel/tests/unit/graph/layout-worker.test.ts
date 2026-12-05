import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { LayoutRequest, LayoutResponse } from "@/lib/graph/layout";

/**
 * S-227 (#521) — the real layout worker body, run in Node (L1; spec §8.5;
 * D-26). The component tests inject a fake worker; this runs
 * `layout.worker.ts` itself: real graphology and ForceAtlas2, the `fixed`
 * flag and edge weights. The module installs `onmessage` on its global scope
 * and answers through `postMessage`, so both are stubbed on `globalThis`.
 *
 * RKV TC-227-14 (worker half), TC-227-17 (error reply).
 */

type Scope = {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage: (message: LayoutResponse) => void;
};
const scope = globalThis as unknown as Scope;
const replies: LayoutResponse[] = [];

beforeAll(async () => {
  scope.postMessage = vi.fn((m: LayoutResponse) => void replies.push(m));
  await import("@/lib/graph/layout.worker");
});
afterAll(() => {
  scope.onmessage = null;
});

function send(data: unknown): LayoutResponse {
  replies.length = 0;
  scope.onmessage!({ data });
  expect(replies).toHaveLength(1);
  return replies[0]!;
}

describe("RKV TC-227-14 the real ForceAtlas2 worker", () => {
  it("RKV TC-227-14 lays out a small graph: one done reply, finite positions, fixed nodes unmoved", () => {
    const request: LayoutRequest = {
      nodes: [
        { key: "a", x: 1, y: 0, size: 1, fixed: true },
        { key: "b", x: 0, y: 1, size: 1, fixed: false },
        { key: "c", x: -1, y: 0, size: 1, fixed: false },
        { key: "d", x: 0, y: -1, size: 5, fixed: false },
      ],
      edges: [
        { source: "a", target: "b", weight: 1 },
        { source: "b", target: "c", weight: 3 },
        { source: "c", target: "c", weight: 1 },
        { source: "c", target: "d", weight: 1 },
      ],
    };
    const reply = send(request);
    expect(reply.type).toBe("done");
    if (reply.type !== "done") return;
    expect(Object.keys(reply.positions).sort()).toEqual(["a", "b", "c", "d"]);
    for (const [x, y] of Object.values(reply.positions)) {
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    }
    expect(reply.positions.a).toEqual([1, 0]);
    expect(reply.positions.b).not.toEqual([0, 1]);
  });

  it("RKV TC-227-14 an empty view settles at once", () => {
    expect(send({ nodes: [], edges: [] })).toEqual({ type: "done", positions: {} });
  });

  it("RKV TC-227-17 a malformed request answers {type: error}, never throws", () => {
    expect(
      send({
        nodes: [{ key: "a", x: 0, y: 0, size: 1, fixed: false }],
        edges: [{ source: "a", target: "zz", weight: 1 }],
      }),
    ).toEqual({
      type: "error",
    });
  });
});
