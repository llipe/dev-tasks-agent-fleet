/**
 * Layout control for the graph viewer (S-227 / issue 521; spec §8.5; D-26).
 *
 *   - `runLayout` is the loop the layout worker runs around ForceAtlas2: step
 *     until a step's mean displacement falls below the settle threshold or
 *     3,000 ms have passed, then publish the positions once. Clock and step
 *     are injected, so the stop rule is tested without a worker or a timer.
 *   - `seedPositions` gives every view node a deterministic, distinct,
 *     non-zero start position (ForceAtlas2 cannot start from all-zero
 *     coordinates). It is also what the canvas shows when no worker is
 *     available or the worker fails.
 *   - The position cache keeps laid-out positions per `(repoId, sha)` in
 *     module memory: they survive leaving and re-opening the tab, and are
 *     gone after a full page load (session memory).
 *
 * No graphology or ForceAtlas2 import here: the worker owns those.
 */

import type { GraphView } from "./community";

export interface Point {
  x: number;
  y: number;
}

/** Hard stop for one layout run (spec §8.5). */
export const LAYOUT_MAX_MS = 3_000;

/**
 * A step whose mean node displacement, relative to the layout's extent, is
 * below this has settled.
 */
export const LAYOUT_SETTLE_THRESHOLD = 0.001;

export interface LayoutRun {
  steps: number;
  reason: "settled" | "timeout";
}

/**
 * Runs `step` until it settles or `maxMs` has passed since the start, then
 * calls `publish` exactly once. `step` returns the step's displacement. A
 * throwing step propagates and nothing is published.
 */
export function runLayout(opts: {
  step: () => number;
  now: () => number;
  publish: () => void;
  maxMs?: number;
  settleThreshold?: number;
}): LayoutRun {
  const maxMs = opts.maxMs ?? LAYOUT_MAX_MS;
  const threshold = opts.settleThreshold ?? LAYOUT_SETTLE_THRESHOLD;
  const start = opts.now();
  let steps = 0;
  let reason: LayoutRun["reason"];
  for (;;) {
    const displacement = opts.step();
    steps++;
    if (displacement < threshold) {
      reason = "settled";
      break;
    }
    if (opts.now() - start >= maxMs) {
      reason = "timeout";
      break;
    }
  }
  opts.publish();
  return { steps, reason };
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** The `i`-th point of a sunflower spiral around `center`, never the centre itself. */
function spiral(i: number, center: Point, spacing: number): Point {
  const r = spacing * Math.sqrt(i + 0.5);
  const theta = i * GOLDEN_ANGLE;
  return { x: center.x + r * Math.cos(theta), y: center.y + r * Math.sin(theta) };
}

/**
 * A start position for every node of `view`. Known positions are kept. A
 * member of an expanded community starts around its community's last known
 * position when that is known; every other node takes the next point of one
 * global spiral, in view order.
 */
export function seedPositions(
  view: GraphView,
  known: ReadonlyMap<string, Point>,
): Map<string, Point> {
  const out = new Map<string, Point>();
  const aroundCommunity = new Map<number, number>();
  let next = 0;
  for (const node of view.nodes) {
    const have = known.get(node.key);
    if (have !== undefined) {
      out.set(node.key, have);
      continue;
    }
    const anchor = node.kind === "node" ? known.get(`community:${node.community}`) : undefined;
    if (anchor !== undefined) {
      const i = aroundCommunity.get(node.community) ?? 0;
      aroundCommunity.set(node.community, i + 1);
      out.set(node.key, spiral(i, anchor, 1));
      continue;
    }
    out.set(node.key, spiral(next++, { x: 0, y: 0 }, 10));
  }
  return out;
}

const positionCache = new Map<string, Map<string, Point>>();

function cacheKey(repoId: string, sha: string): string {
  return JSON.stringify([repoId, sha]);
}

/** Positions laid out earlier in this page session for `(repoId, sha)`. */
export function readPositionCache(
  repoId: string,
  sha: string,
): ReadonlyMap<string, Point> | undefined {
  return positionCache.get(cacheKey(repoId, sha));
}

/** Merges `positions` into the cache entry for `(repoId, sha)`. */
export function writePositionCache(
  repoId: string,
  sha: string,
  positions: ReadonlyMap<string, Point>,
): void {
  const key = cacheKey(repoId, sha);
  const entry = positionCache.get(key) ?? new Map<string, Point>();
  for (const [node, point] of positions) entry.set(node, point);
  positionCache.set(key, entry);
}

/** Empties the cache (tests; a full page load does the same). */
export function clearPositionCache(): void {
  positionCache.clear();
}

// ------------------------------------------------------- worker protocol

/** Main thread → layout worker: the view to lay out, with start positions. */
export interface LayoutRequest {
  nodes: { key: string; x: number; y: number; size: number; fixed: boolean }[];
  edges: { source: string; target: string; weight: number }[];
}

/** Layout worker → main thread: final positions once, or a failure. */
export type LayoutResponse =
  | { type: "done"; positions: Record<string, [number, number]> }
  | { type: "error" };

/** The subset of `Worker` the viewer uses, so tests can inject a fake. */
export interface LayoutWorker {
  postMessage(message: LayoutRequest): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

/** Mean displacement between two position snapshots, relative to the layout's extent. */
export function relativeDisplacement(before: Float64Array, after: Float64Array): number {
  const n = before.length / 2;
  if (n === 0) return 0;
  let moved = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = after[2 * i]!;
    const y = after[2 * i + 1]!;
    moved += Math.hypot(x - before[2 * i]!, y - before[2 * i + 1]!);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const extent = Math.max(maxX - minX, maxY - minY, 1);
  return moved / n / extent;
}
