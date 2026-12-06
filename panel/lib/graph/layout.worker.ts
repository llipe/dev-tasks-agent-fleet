/**
 * The graph layout worker (S-227 / issue 521; spec §8.5; D-26).
 *
 * Runs ForceAtlas2 off the main thread on the view it is sent, in batches of
 * iterations, until the layout settles or 3 s pass (`runLayout`), then posts
 * the final positions once. Nodes marked `fixed` (already laid out, e.g. the
 * rest of the graph when one community is expanded) do not move. Any failure
 * posts `{type: "error"}`; the viewer then keeps its seed positions.
 *
 * Created by the viewer with `new Worker(new URL("./layout.worker.ts",
 * import.meta.url), {type: "module"})`, so the bundler emits it as its own
 * chunk, loaded only from the Graph tab.
 */

import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";

import { relativeDisplacement, runLayout, type LayoutRequest, type LayoutResponse } from "./layout";

/** ForceAtlas2 iterations per controller step. */
const ITERATIONS_PER_STEP = 10;

interface WorkerScope {
  onmessage: ((event: MessageEvent<LayoutRequest>) => void) | null;
  postMessage(message: LayoutResponse): void;
}

const scope = globalThis as unknown as WorkerScope;

function layout(request: LayoutRequest): LayoutResponse {
  const graph = new Graph({ type: "undirected", multi: true, allowSelfLoops: false });
  for (const n of request.nodes) {
    graph.addNode(n.key, { x: n.x, y: n.y, size: n.size, fixed: n.fixed });
  }
  for (const e of request.edges) {
    if (e.source !== e.target) graph.addEdge(e.source, e.target, { weight: e.weight });
  }
  const settings = { ...forceAtlas2.inferSettings(graph), barnesHutOptimize: graph.order > 1_000 };
  const keys = graph.nodes();
  const snapshot = (): Float64Array => {
    const out = new Float64Array(keys.length * 2);
    keys.forEach((key, i) => {
      out[2 * i] = graph.getNodeAttribute(key, "x") as number;
      out[2 * i + 1] = graph.getNodeAttribute(key, "y") as number;
    });
    return out;
  };

  let positions: Record<string, [number, number]> = {};
  runLayout({
    now: () => performance.now(),
    step: () => {
      const before = snapshot();
      forceAtlas2.assign(graph, {
        iterations: ITERATIONS_PER_STEP,
        settings,
        getEdgeWeight: "weight",
      });
      return relativeDisplacement(before, snapshot());
    },
    publish: () => {
      positions = {};
      for (const key of keys) {
        positions[key] = [
          graph.getNodeAttribute(key, "x") as number,
          graph.getNodeAttribute(key, "y") as number,
        ];
      }
    },
  });
  return { type: "done", positions };
}

scope.onmessage = (event) => {
  let response: LayoutResponse;
  try {
    response = layout(event.data);
  } catch {
    response = { type: "error" };
  }
  scope.postMessage(response);
};
