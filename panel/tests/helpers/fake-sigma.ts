import { vi } from "vitest";

/**
 * A module-boundary fake for `sigma` (S-228, #522), for jsdom tests of the
 * graph viewer: jsdom has no WebGL. It records the graphology graph each
 * instance is given, its options (incl. the top-level `nodeReducer` and
 * `edgeReducer` sigma 4 takes), its event handlers, `refresh` calls and
 * whether it was killed. graphology itself stays real.
 *
 * Use it with
 *   vi.mock("sigma", async () => (await import("../../helpers/fake-sigma")).sigmaModule);
 * and read `sigmaInstances` from the same module.
 */

export interface FakeSigmaOptions {
  settings?: Record<string, unknown>;
  nodeReducer?: (key: string, data: Record<string, unknown>) => Record<string, unknown>;
  edgeReducer?: (key: string, data: Record<string, unknown>) => Record<string, unknown>;
}

export interface FakeSigmaInstance {
  graph: import("graphology").default;
  container: HTMLElement;
  options: FakeSigmaOptions;
  handlers: Record<string, (payload: { node: string }) => void>;
  killed: boolean;
  refresh: ReturnType<typeof vi.fn>;
}

export const sigmaInstances: FakeSigmaInstance[] = [];

class FakeSigma {
  graph: unknown;
  container: unknown;
  options: unknown;
  handlers: Record<string, unknown> = {};
  killed = false;
  refresh = vi.fn();
  constructor(graph: unknown, container: unknown, options: unknown) {
    this.graph = graph;
    this.container = container;
    this.options = options ?? {};
    sigmaInstances.push(this as unknown as FakeSigmaInstance);
  }
  on(event: string, handler: unknown) {
    this.handlers[event] = handler;
    return this;
  }
  kill() {
    this.killed = true;
  }
}

export const sigmaModule = {
  DEFAULT_STYLES: { nodes: {}, edges: {} },
  default: FakeSigma,
};

export const lastSigma = (): FakeSigmaInstance => sigmaInstances[sigmaInstances.length - 1]!;

/** The node display a reducer produces for `key` on the latest instance. */
export function reducedNode(key: string): Record<string, unknown> {
  const s = lastSigma();
  const data = s.graph.getNodeAttributes(key) as Record<string, unknown>;
  return s.options.nodeReducer ? { ...data, ...s.options.nodeReducer(key, data) } : data;
}

/** The edge display a reducer produces for `key` on the latest instance. */
export function reducedEdge(key: string): Record<string, unknown> {
  const s = lastSigma();
  const data = s.graph.getEdgeAttributes(key) as Record<string, unknown>;
  return s.options.edgeReducer ? { ...data, ...s.options.edgeReducer(key, data) } : data;
}

export const GRAPH_TOKEN_VALUES: Readonly<Record<string, string>> = {
  "--graph-node-code": "#111111",
  "--graph-node-rationale": "#222222",
  "--graph-node-concept": "#333333",
  "--graph-node-other": "#444444",
  "--graph-edge-extracted": "#555555",
  "--graph-edge-inferred": "#666666",
  "--graph-edge-ambiguous": "#777777",
  "--graph-focus": "#888888",
  "--graph-dim": "#99999933",
  "--color-text": "#e9e9ed",
};

export function setGraphTokens(): void {
  for (const [name, value] of Object.entries(GRAPH_TOKEN_VALUES)) {
    document.documentElement.style.setProperty(name, value);
  }
}
