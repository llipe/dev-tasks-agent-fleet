import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * S-227 (#521) — the Dependency graph tab and its viewer (Layer 2, jsdom;
 * FR-9, FR-10, FR-17, FR-19, FR-21; D-20, D-26, D-40, D-46; spec §8.4, §8.5).
 *
 * sigma needs WebGL, so it is mocked at the module boundary: the fake records
 * the graphology graph it is given, its settings and its event handlers.
 * graphology itself is real. The layout worker is injected (`createWorker`);
 * jsdom has no `Worker`, so the tab's default factory exercises the no-worker
 * fallback.
 *
 *   GraphTab   fetches `/api/repositories/{id}/graph/{sha}` from the browser on
 *              first open (or on mount for `?tab=graph`), keeps the answer for
 *              the page view, maps error answers to `ArtifactState` through the
 *              shipped CT-04 mapping, and retries in the browser.
 *   GraphViewer  header strip, community view and expansion, dropped-link
 *              footer, empty graph, worker layout and its session cache.
 *
 * RKV TC-227-08, -11 (c), -13, -16, -17, -21, -22, -23, -24, -26, -29; CT-08.
 */

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
}));

interface FakeSigmaInstance {
  graph: import("graphology").default;
  container: HTMLElement;
  settings: Record<string, unknown>;
  handlers: Record<string, (payload: { node: string }) => void>;
  killed: boolean;
  refresh: ReturnType<typeof vi.fn>;
}
const sigma = vi.hoisted(() => ({ instances: [] as FakeSigmaInstance[] }));
vi.mock("sigma", () => ({
  DEFAULT_STYLES: { nodes: {}, edges: {} },
  default: class FakeSigma {
    graph: unknown;
    container: unknown;
    settings: unknown;
    handlers: Record<string, unknown> = {};
    killed = false;
    refresh = vi.fn();
    constructor(graph: unknown, container: unknown, settings: unknown) {
      this.graph = graph;
      this.container = container;
      this.settings = settings;
      sigma.instances.push(this as unknown as FakeSigmaInstance);
    }
    on(event: string, handler: unknown) {
      this.handlers[event] = handler;
      return this;
    }
    kill() {
      this.killed = true;
    }
  },
}));

import { GraphViewer, type GraphViewerProps } from "@/components/graph/GraphViewer";
import { GraphTab } from "@/components/repositories/GraphTab";
import { RepositoryTabs } from "@/components/repositories/RepositoryTabs";
import { communityKey } from "@/lib/graph/community";
import { clearPositionCache, type LayoutWorker } from "@/lib/graph/layout";
import type { GraphSuccess } from "@/lib/knowledge/graph-client";

import { genGraph, genSized } from "../../helpers/graph-gen";
import { mulberry32 } from "../../helpers/prng";

const ID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const FULL_NAME = "acme/widgets";
const GRAPH_URL = `/api/repositories/${ID}/graph/${SHA}`;
const COMMITTED = "2026-11-30T08:15:00Z";

function envelope(doc: unknown, overrides: Partial<GraphSuccess> = {}): GraphSuccess {
  return {
    graph: doc as GraphSuccess["graph"],
    report: null,
    reportOmitted: null,
    sha: SHA,
    committedAt: COMMITTED,
    ...overrides,
  };
}

const small = () => genGraph(mulberry32(521_100), { nodes: 30, communities: 4, linkFactor: 2 });

function jsonAnswer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  sigma.instances.length = 0;
  clearPositionCache();
  fetchMock = vi.fn(async () => jsonAnswer(200, envelope(small())));
  vi.stubGlobal("fetch", fetchMock);
  for (const [name, value] of Object.entries({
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
  })) {
    document.documentElement.style.setProperty(name, value);
  }
});
afterEach(() => {
  vi.unstubAllGlobals();
  refresh.mockReset();
});

const lastSigma = () => sigma.instances[sigma.instances.length - 1]!;
const graphRequests = () =>
  fetchMock.mock.calls.filter(([url]) => String(url) === GRAPH_URL).length;

function tabs(initialTab: "guide" | "graph" | "activity") {
  return render(
    <RepositoryTabs
      initialTab={initialTab}
      guide={<p>guide panel</p>}
      graph={<GraphTab state="ready" repoId={ID} fullName={FULL_NAME} sha={SHA} />}
      activity={<p>activity panel</p>}
    />,
  );
}

function selectTab(name: RegExp) {
  fireEvent.click(screen.getByRole("tab", { name }));
}

// ----------------------------------------------------------------- D-40

describe("RKV TC-227-29 on-demand load (D-40)", () => {
  it("RKV TC-227-29 (a) a page on ?tab=activity that never opens the Graph tab makes no graph request", async () => {
    tabs("activity");
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("RKV TC-227-29 (b) opening the Graph tab makes exactly one request, with the server-resolved SHA", async () => {
    tabs("activity");
    selectTab(/dependency graph/i);
    await screen.findByRole("region", { name: /dependency graph/i });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(GRAPH_URL);
  });

  it("RKV TC-227-29 (c) a page opened on ?tab=graph requests once on mount", async () => {
    tabs("graph");
    await screen.findByRole("region", { name: /dependency graph/i });
    expect(graphRequests()).toBe(1);
  });
});

describe("RKV TC-227-26 the answer is kept for the page view", () => {
  it("RKV TC-227-26 switching to Agent activity and back makes no second request", async () => {
    tabs("graph");
    await screen.findByRole("region", { name: /dependency graph/i });
    selectTab(/agent activity/i);
    selectTab(/dependency graph/i);
    await screen.findByRole("region", { name: /dependency graph/i });
    selectTab(/field guide/i);
    selectTab(/dependency graph/i);
    await screen.findByRole("region", { name: /dependency graph/i });
    expect(graphRequests()).toBe(1);
  });

  it("RKV TC-227-26 the canvas is torn down while hidden and rebuilt on return", async () => {
    tabs("graph");
    await screen.findByRole("region", { name: /dependency graph/i });
    await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
    const first = lastSigma();
    selectTab(/agent activity/i);
    expect(first.killed).toBe(true);
    selectTab(/dependency graph/i);
    await waitFor(() => expect(lastSigma()).not.toBe(first));
    expect(lastSigma().killed).toBe(false);
  });
});

// ------------------------------------------------------- error states

async function renderAnswer(answer: () => Promise<Response>) {
  fetchMock.mockImplementation(answer);
  render(<GraphTab state="ready" repoId={ID} fullName={FULL_NAME} sha={SHA} />);
  await waitFor(() => expect(screen.queryByText(/loading the dependency graph/i)).toBeNull());
}

describe("RKV TC-227-21 route answers → ArtifactState (CT-08, spec v1.6 §8.4)", () => {
  it("RKV TC-227-21 404 GRAPH_NOT_PRESENT → not-present naming docs/graph/graph.json with the skill link", async () => {
    await renderAnswer(async () => jsonAnswer(404, { code: "GRAPH_NOT_PRESENT" }));
    const state = screen.getByRole("status");
    expect(state).toHaveAttribute("data-variant", "not-present");
    expect(state).toHaveTextContent("docs/graph/graph.json");
    expect(within(state).getByRole("link", { name: /repo-knowledge skill/i })).toBeInTheDocument();
  });

  it.each([
    [404, "GRAPH_NOT_FOUND"],
    [401, "GRAPH_UNAUTHORIZED"],
    [502, "GRAPH_UPSTREAM"],
    [500, "GRAPH_INTERNAL"],
  ])(
    "RKV TC-227-21 %i %s → error with that code and Retry, never not-present",
    async (status, code) => {
      await renderAnswer(async () => jsonAnswer(status, { code }));
      const alert = screen.getByRole("alert");
      expect(alert).toHaveAttribute("data-variant", "error");
      expect(within(alert).getByText(code)).toBeInTheDocument();
      expect(within(alert).getByRole("button", { name: /retry/i })).toBeInTheDocument();
      expect(document.querySelector('[data-variant="not-present"]')).toBeNull();
    },
  );

  it("RKV TC-227-21 413 → too-large showing the size", async () => {
    await renderAnswer(async () => jsonAnswer(413, { code: "GRAPH_TOO_LARGE", bytes: 15728641 }));
    expect(screen.getByRole("status")).toHaveTextContent("15.0 MiB (15,728,641 bytes)");
  });

  it("RKV TC-227-21 422 GRAPH_UNSUPPORTED → unsupported naming found 2 and supported 1", async () => {
    await renderAnswer(async () =>
      jsonAnswer(422, { code: "GRAPH_UNSUPPORTED", found: 2, supported: [1] }),
    );
    const state = screen.getByRole("status");
    expect(state).toHaveAttribute("data-variant", "unsupported");
    expect(state).toHaveTextContent("Found schema version 2; this panel supports version 1.");
  });

  it("RKV TC-227-21 422 GRAPH_MALFORMED → malformed naming /nodes/3", async () => {
    await renderAnswer(async () => jsonAnswer(422, { code: "GRAPH_MALFORMED", path: "/nodes/3" }));
    const state = screen.getByRole("status");
    expect(state).toHaveAttribute("data-variant", "malformed");
    expect(state).toHaveTextContent("/nodes/3");
  });

  it("RKV TC-227-21 a 503 with no code → error HTTP_503", async () => {
    await renderAnswer(async () => new Response("Service Unavailable", { status: 503 }));
    expect(within(screen.getByRole("alert")).getByText("HTTP_503")).toBeInTheDocument();
  });

  it("RKV TC-227-21 a network rejection → error GRAPH_NETWORK with Retry", async () => {
    await renderAnswer(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(within(screen.getByRole("alert")).getByText("GRAPH_NETWORK")).toBeInTheDocument();
  });

  it("RKV TC-227-21 a 200 that is not a graph envelope → error GRAPH_RESPONSE_INVALID", async () => {
    await renderAnswer(async () => new Response("<html>", { status: 200 }));
    expect(
      within(screen.getByRole("alert")).getByText("GRAPH_RESPONSE_INVALID"),
    ).toBeInTheDocument();
  });

  it("RKV TC-227-21 no canvas is created for any error state", async () => {
    await renderAnswer(async () => jsonAnswer(502, { code: "GRAPH_UPSTREAM" }));
    expect(sigma.instances).toHaveLength(0);
  });

  it("RKV TC-227-21 Retry fetches again in the browser (not a server refresh) and can recover", async () => {
    let calls = 0;
    await renderAnswer(async () =>
      ++calls === 1
        ? jsonAnswer(502, { code: "GRAPH_UPSTREAM" })
        : jsonAnswer(200, envelope(small())),
    );
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await screen.findByRole("region", { name: /dependency graph/i });
    expect(calls).toBe(2);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("RKV TC-227-21 HEAD failed on the server → error with its code; Retry re-renders the page", () => {
    render(<GraphTab state="error" code="TOKEN_MINT_DENIED" />);
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("TOKEN_MINT_DENIED")).toBeInTheDocument();
    fireEvent.click(within(alert).getByRole("button", { name: /retry/i }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("RKV TC-227-22 the session expired while the tab was open", () => {
  it.each([
    [
      "the handler's GRAPH_UNAUTHORIZED",
      () => jsonAnswer(401, { code: "GRAPH_UNAUTHORIZED" }),
      "GRAPH_UNAUTHORIZED",
    ],
    [
      "the proxy's 401 without that code",
      () => jsonAnswer(401, { error: "unauthorized" }),
      "HTTP_401",
    ],
  ])(
    "RKV TC-227-22 %s → error with Retry, no redirect, never not-present or unsupported",
    async (_l, answer, code) => {
      await renderAnswer(async () => answer());
      const alert = screen.getByRole("alert");
      expect(within(alert).getByText(code)).toBeInTheDocument();
      expect(
        document.querySelector('[data-variant="not-present"], [data-variant="unsupported"]'),
      ).toBeNull();
    },
  );
});

// ------------------------------------------------------- the viewer

interface FakeWorker {
  postMessage: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

function workerFactory() {
  const workers: FakeWorker[] = [];
  const create = vi.fn(() => {
    const w: FakeWorker = {
      postMessage: vi.fn(),
      terminate: vi.fn(),
      onmessage: null,
      onerror: null,
    };
    workers.push(w);
    return w as unknown as LayoutWorker;
  });
  return { create, workers };
}

/** Answers a worker's request with every node at a fixed spot. */
function finishLayout(w: FakeWorker) {
  const message = w.postMessage.mock.calls[0]![0] as { nodes: { key: string }[] };
  const positions = Object.fromEntries(message.nodes.map((n, i) => [n.key, [i * 10, -i * 10]]));
  act(() => w.onmessage?.({ data: { type: "done", positions } }));
}

function viewer(props: Partial<GraphViewerProps> & { data?: GraphSuccess } = {}) {
  return render(
    <GraphViewer
      repoId={props.repoId ?? ID}
      fullName={FULL_NAME}
      data={props.data ?? envelope(small())}
      createWorker={props.createWorker ?? (() => null)}
    />,
  );
}

describe("RKV TC-227-23 header strip (story AC8)", () => {
  it("RKV TC-227-23 short SHA linked to the commit, the commit date and graphify_version", () => {
    const doc = small();
    viewer({ data: envelope(doc) });
    const link = screen.getByRole("link", { name: "0123456" });
    expect(link).toHaveAttribute("href", `https://github.com/acme/widgets/commit/${SHA}`);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("2026-11-30 08:15:00 UTC")).toBeInTheDocument();
    expect(screen.getByText("graphify 0.9.120")).toBeInTheDocument();
  });

  it("RKV TC-227-23 without graphify_version the version is omitted, never undefined", () => {
    const doc = small() as unknown as { graph: Record<string, unknown> };
    delete doc.graph.graphify_version;
    viewer({ data: envelope(doc) });
    expect(screen.queryByText(/graphify/)).toBeNull();
    expect(document.body.textContent).not.toContain("undefined");
  });
});

describe("RKV TC-227-08 dropped links in the footer (story AC3)", () => {
  it("RKV TC-227-08 none dropped → no dropped-links text", () => {
    const doc = small();
    const ids = new Set(doc.nodes.map((n) => n.id));
    doc.links = doc.links.filter((l) => ids.has(l.source) && ids.has(l.target));
    viewer({ data: envelope(doc) });
    expect(screen.queryByText(/dropped/)).toBeNull();
  });

  it("RKV TC-227-08 three dropped → '3 links dropped (missing endpoint)'", () => {
    const doc = small();
    const ids = new Set(doc.nodes.map((n) => n.id));
    doc.links = doc.links.filter((l) => ids.has(l.source) && ids.has(l.target));
    for (const t of ["x1", "x2", "x3"]) {
      doc.links.push({
        source: doc.nodes[0]!.id,
        target: t,
        relation: "calls",
        confidence: "EXTRACTED",
      });
    }
    viewer({ data: envelope(doc) });
    expect(screen.getByText("3 links dropped (missing endpoint)")).toBeInTheDocument();
  });

  it("RKV TC-227-08 one dropped → singular", () => {
    const doc = small();
    const ids = new Set(doc.nodes.map((n) => n.id));
    doc.links = doc.links.filter((l) => ids.has(l.source) && ids.has(l.target));
    doc.links.push({ source: "gone", target: "gone", relation: "calls", confidence: "EXTRACTED" });
    viewer({ data: envelope(doc) });
    expect(screen.getByText("1 link dropped (missing endpoint)")).toBeInTheDocument();
  });
});

describe("RKV TC-227-11 (c) an empty graph", () => {
  it("RKV TC-227-11 zero nodes → an explicit empty state, no canvas", () => {
    viewer({ data: envelope({ graph: { schema_version: 1 }, nodes: [], links: [] }) });
    expect(screen.getByRole("status")).toHaveTextContent("This graph has no nodes.");
    expect(sigma.instances).toHaveLength(0);
  });
});

describe("RKV TC-227-13 community view: click or Enter expands (FR-19, D-20)", () => {
  const big = () => envelope(genSized(521_501, 1_501));

  it("RKV TC-227-13 n1501 opens in the community view; Expand all is disabled", async () => {
    viewer({ data: big() });
    await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
    expect(
      lastSigma()
        .graph.nodes()
        .every((k) => k.startsWith("community:")),
    ).toBe(true);
    expect(screen.getByRole("button", { name: /expand all/i })).toBeDisabled();
  });

  it("RKV TC-227-13 clicking a super-node expands that community once", async () => {
    viewer({ data: big() });
    await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
    const key = communityKey(0);
    expect(lastSigma().graph.hasNode(key)).toBe(true);
    act(() => lastSigma().handlers.clickNode!({ node: key }));
    await waitFor(() => expect(lastSigma().graph.hasNode(key)).toBe(false));
    const order = lastSigma().graph.order;
    act(() => lastSigma().handlers.clickNode!({ node: lastSigma().graph.nodes()[0]! }));
    expect(lastSigma().graph.order).toBeGreaterThanOrEqual(order);
  });

  it("RKV TC-227-13 Enter on a community in the accessible list expands it", async () => {
    viewer({ data: big() });
    const list = screen.getByRole("list", { name: /communities/i });
    const first = within(list).getAllByRole("button", { name: /^expand/i })[0]!;
    const before = within(list).getAllByRole("button", { name: /^expand/i }).length;
    first.focus();
    fireEvent.keyDown(first, { key: "Enter" });
    expect(within(list).getAllByRole("button", { name: /^expand/i })).toHaveLength(before - 1);
    expect(within(list).getAllByRole("button", { name: /^collapse/i })).toHaveLength(1);
  });

  it("RKV TC-227-13 n1500 opens the full graph; grouped, Expand all is enabled and restores it", async () => {
    viewer({ data: envelope(genSized(521_500, 1_500)) });
    await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
    expect(lastSigma().graph.order).toBe(1_500);
    expect(screen.queryByRole("list", { name: /communities/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /group by community/i }));
    await waitFor(() => expect(lastSigma().graph.order).toBeLessThan(1_500));
    const expandAll = screen.getByRole("button", { name: /expand all/i });
    expect(expandAll).toBeEnabled();
    fireEvent.click(expandAll);
    await waitFor(() => expect(lastSigma().graph.order).toBe(1_500));
  });
});

describe("RKV TC-227-19 colours reach the canvas from the tokens", () => {
  it("RKV TC-227-19 a code node takes --graph-node-code; an EXTRACTED edge --graph-edge-extracted", async () => {
    const doc = small();
    doc.nodes[0]!.file_type = "code";
    viewer({ data: envelope(doc) });
    await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
    const g = lastSigma().graph;
    expect(g.getNodeAttribute(doc.nodes[0]!.id, "color")).toBe("#111111");
    const extracted = g.findEdge((_e, a) => a.confidence === "EXTRACTED");
    if (extracted) expect(g.getEdgeAttribute(extracted, "color")).toBe("#555555");
    expect(lastSigma().settings).toMatchObject({ settings: { allowInvalidContainer: true } });
  });
});

describe("RKV TC-227-16 the layout worker and the (repoId, sha) cache", () => {
  it("RKV TC-227-16 a second (r1, s1) mount starts no worker; (r1, s2) and (r2, s1) each start one", async () => {
    const f = workerFactory();
    const first = viewer({ repoId: "r1", createWorker: f.create });
    expect(f.create).toHaveBeenCalledTimes(1);
    finishLayout(f.workers[0]!);
    expect(f.workers[0]!.terminate).toHaveBeenCalled();
    first.unmount();

    const again = viewer({ repoId: "r1", createWorker: f.create });
    expect(f.create).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
    const node = lastSigma().graph.nodes()[1]!;
    expect(lastSigma().graph.getNodeAttribute(node, "x")).toBe(10);
    again.unmount();

    viewer({
      repoId: "r1",
      createWorker: f.create,
      data: envelope(small(), { sha: "f".repeat(40) }),
    }).unmount();
    expect(f.create).toHaveBeenCalledTimes(2);
    viewer({ repoId: "r2", createWorker: f.create }).unmount();
    expect(f.create).toHaveBeenCalledTimes(3);
  });

  it("RKV TC-227-16 the worker gets the view's nodes and edges, never the raw document", () => {
    const f = workerFactory();
    viewer({ createWorker: f.create });
    const message = f.workers[0]!.postMessage.mock.calls[0]![0] as {
      nodes: { key: string; x: number; y: number }[];
      edges: { source: string; target: string; weight: number }[];
    };
    expect(message.nodes).toHaveLength(30);
    expect(Object.keys(message)).toEqual(["nodes", "edges"]);
    expect(message.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
  });

  it("RKV TC-227-16 unmounting before the layout ends terminates the worker", () => {
    const f = workerFactory();
    viewer({ createWorker: f.create }).unmount();
    expect(f.workers[0]!.terminate).toHaveBeenCalled();
  });
});

describe("RKV TC-227-17 no worker, or a failing one", () => {
  it("RKV TC-227-17 Worker unavailable → the graph renders at the deterministic seed positions", async () => {
    viewer({ createWorker: () => null });
    await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
    const g = lastSigma().graph;
    g.forEachNode((_n, a) => {
      expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
    });
  });

  it("RKV TC-227-17 the factory throwing is the same as no worker", async () => {
    viewer({
      createWorker: () => {
        throw new Error("blocked by CSP");
      },
    });
    await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
  });

  it("RKV TC-227-17 a worker that posts an error leaves the seed positions, no uncaught error", async () => {
    const f = workerFactory();
    viewer({ createWorker: f.create });
    await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
    const before = lastSigma().graph.getNodeAttributes(lastSigma().graph.nodes()[0]!);
    act(() => f.workers[0]!.onerror?.(new Event("error")));
    act(() => f.workers[0]!.onmessage?.({ data: { type: "error" } }));
    const after = lastSigma().graph.getNodeAttributes(lastSigma().graph.nodes()[0]!);
    expect([after.x, after.y]).toEqual([before.x, before.y]);
    expect(f.workers[0]!.terminate).toHaveBeenCalled();
  });
});

describe("RKV TC-227-24 untrusted strings render as text (BR-3, FR-16)", () => {
  it("RKV TC-227-24 hostile labels in the community list create no element and run nothing", async () => {
    const alertSpy = vi.fn();
    vi.stubGlobal("alert", alertSpy);
    const doc = genGraph(mulberry32(521_024), { nodes: 12, communities: 3 });
    const hostile = [
      "<img src=x onerror=alert(1)>",
      "<script>alert(1)</script>",
      "javascript:alert(1)",
    ];
    doc.nodes.forEach((n, i) => {
      n.label = hostile[i % 3]!;
      n.source_file = hostile[(i + 1) % 3]!;
    });
    doc.links.forEach((l) => (l.relation = hostile[0]!));
    viewer({ data: envelope(doc) });
    fireEvent.click(screen.getByRole("button", { name: /group by community/i }));
    const list = screen.getByRole("list", { name: /communities/i });
    expect(list.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(document.querySelector("img, script:not([src])")).toBeNull();
    for (const el of document.body.querySelectorAll("*")) {
      for (const attr of el.getAttributeNames()) expect(attr.startsWith("on")).toBe(false);
    }
    expect(alertSpy).not.toHaveBeenCalled();
  });
});

describe("RKV TC-227-30 QA: a 200 without the report is a ready graph (D-41)", () => {
  it.each(["upstream_error", "too_large"] as const)(
    "RKV TC-227-30 reportOmitted %s → the graph renders, no error state, one request across a tab switch",
    async (omitted) => {
      fetchMock.mockImplementation(async () =>
        jsonAnswer(200, envelope(small(), { report: null, reportOmitted: omitted })),
      );
      tabs("graph");
      await screen.findByRole("region", { name: /dependency graph/i });
      await waitFor(() => expect(sigma.instances.length).toBeGreaterThan(0));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(document.querySelector("[data-variant]")).toBeNull();
      selectTab(/agent activity/i);
      selectTab(/dependency graph/i);
      await screen.findByRole("region", { name: /dependency graph/i });
      expect(graphRequests()).toBe(1);
    },
  );
});
