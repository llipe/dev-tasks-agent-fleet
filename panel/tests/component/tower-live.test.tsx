import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import readList from "../fixtures/tower/read-list.json";
import readTree from "../fixtures/tower/read-tree.json";
import { TOWER_LIST_REREAD_MS } from "@/lib/tower/live";
import type { TowerTreeView } from "@/lib/tower/page-data";
import type { RepositorySummary, RepositoryTree } from "@/lib/tower/read";
import type { TowerRepositoryView } from "@/lib/tower/ui";
import { serializeTowerUrlState, towerRowId } from "@/lib/tower/url-state";

/**
 * Layer 2 (jsdom) — S-232 (#500): `/tower` live updates in the page
 * controller (`TowerClient` + `useTowerLive`), with a fake `EventSource`,
 * fake timers and a stubbed `fetch` that answers the two read endpoints
 * (`docs/reference/tower-read-contract.md`). The Server Actions are mocked at
 * the module boundary.
 *
 * A signal names a repository; within one second the page reads the list
 * (headers) once and the tree of each named repository that is expanded,
 * through the existing tree read with its in-flight de-duplication (S-230
 * DR-6). A collapsed block updates its header only (D-86). While the stream
 * is down the page says "live updates paused", polls the list every 30 s and
 * refetches the expanded trees whose summary changed (D-84).
 *
 * Test plan `workstream/test-plan-control-tower-wave-b.md` v1.2 §3.4 (LIVE-C):
 * TC-232-15, -16, -17, -20, -21, -24, -25, -26, -27; §4 CT-B-05; §5 SN-24
 * (page half); §6 EC-49, EC-50, EC-51, EC-53, EC-54; SC-19 (component half);
 * the S-231 carry-forward that a refetch does not reset the page clock.
 *
 * S-233 (#501), §3.5: TC-233-11 and TC-233-16 (every live read carries the
 * repository's scope, S-233-AC-5), and the S-232 DR-4 carry-forward (the
 * header's "N repositories · M stale" follows the live list).
 */

const actions = vi.hoisted(() => ({
  registerTowerRepository: vi.fn(),
  rotateTowerToken: vi.fn(),
  revokeTowerToken: vi.fn(),
  removeTowerRepository: vi.fn(),
  setTowerStaleThreshold: vi.fn(),
  hideTowerItem: vi.fn(),
  unhideTowerItem: vi.fn(),
}));
vi.mock("@/app/(panel)/tower/actions", () => actions);

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { TowerClient } from "@/components/tower/TowerClient";

const LIST = readList as unknown as { repositories: RepositorySummary[] };
const TREE = readTree as unknown as { repository: RepositoryTree };
const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const clone = <T,>(v: T): T => structuredClone(v);

const CONSOLE = "acme/console";
const summary = (name: string = CONSOLE, over: Partial<RepositorySummary> = {}) => ({
  ...clone(LIST.repositories.find((r) => r.full_name === CONSOLE)!),
  full_name: name,
  ...over,
});
const treeOf = (name: string = CONSOLE, prdTitle = "Ops console"): RepositoryTree => {
  const t = clone(TREE.repository);
  t.full_name = name;
  const prd = t.prds.find((p) => p.title === "Ops console")!;
  prd.title = prdTitle;
  return t;
};
const view = (id: string, s: RepositorySummary): TowerRepositoryView => ({ id, summary: s });
const repoRow = (name: string) => towerRowId({ kind: "repository", repository: name });

class FakeEventSource {
  static all: FakeEventSource[] = [];
  readonly url: string;
  closed = false;
  private listeners = new Map<string, ((ev: { data?: unknown }) => void)[]>();
  constructor(url: string) {
    this.url = url;
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, cb: (ev: { data?: unknown }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
  }
  removeEventListener() {}
  close() {
    this.closed = true;
  }
  fire(type: string, ev: { data?: unknown } = {}) {
    for (const cb of this.listeners.get(type) ?? []) cb(ev);
  }
  static latest() {
    return FakeEventSource.all[FakeEventSource.all.length - 1]!;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const listBody = (repositories: RepositorySummary[]) =>
  json({ read_contract_version: 1, generated_at: "x", repositories });
const treeBody = (repository: RepositoryTree) =>
  json({ read_contract_version: 1, generated_at: "x", repository });

type Answer = Response | Promise<Response>;
interface Routes {
  list?: () => Answer;
  tree?: (name: string, url: string) => Answer;
}

/** The calls of the latest stubbed fetch, so `liveStream` can drop the first-open read. */
let recorded: string[] = [];

function stubFetch(routes: Routes) {
  const calls: string[] = [];
  recorded = calls;
  const spy = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === "/api/tower/repositories") {
      if (!routes.list) throw new Error("unexpected list request");
      return routes.list();
    }
    const m = /^\/api\/tower\/repositories\/([^/]+)\/([^/?]+)\?/.exec(url);
    if (m) {
      if (!routes.tree) throw new Error(`unexpected tree request ${url}`);
      return routes.tree(`${decodeURIComponent(m[1]!)}/${decodeURIComponent(m[2]!)}`, url);
    }
    throw new Error(`unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", spy);
  return {
    calls,
    lists: () => calls.filter((u) => u === "/api/tower/repositories").length,
    trees: (name?: string) =>
      calls.filter(
        (u) =>
          u.startsWith("/api/tower/repositories/") &&
          (name === undefined || u.startsWith(`/api/tower/repositories/${name}?`)),
      ).length,
  };
}

function renderPage(
  repositories: TowerRepositoryView[],
  open: string[] = [],
  trees: Record<string, TowerTreeView> = {},
  { showHidden = [], scopeAll = [] }: { showHidden?: string[]; scopeAll?: string[] } = {},
) {
  const q = serializeTowerUrlState({
    open: new Set(open),
    showHidden: new Set(showHidden),
    scopeAll: new Set(scopeAll),
  });
  window.history.replaceState(null, "", q ? `/tower?${q}` : "/tower");
  const props = {
    origin: "https://panel.example.com",
    nowMs: NOW,
    urlState: { open, showHidden, scopeAll },
    trees,
  };
  const r = render(<TowerClient repositories={repositories} {...props} />);
  return {
    ...r,
    rerenderWith: (next: TowerRepositoryView[]) =>
      r.rerender(<TowerClient repositories={next} {...props} />),
  };
}

/** Advance fake time and let every promise and React update settle. */
async function advance(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function fire(es: FakeEventSource, type: string, data?: unknown) {
  await act(async () => {
    es.fire(type, data === undefined ? {} : { data: JSON.stringify(data) });
  });
}

/** Send a `changed` frame and let the one-second window close. */
async function signal(repository: string, seq = 1) {
  await fire(FakeEventSource.latest(), "changed", { repository, seq });
  await advance(1_000);
}

const block = (name: string) => screen.getByRole("article", { name });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  FakeEventSource.all = [];
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal("EventSource", FakeEventSource);
  refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * Open the stream and let the first-open catch-up (DR-1: one list read, trees
 * only where a summary moved) finish, then forget its requests, so each case
 * counts only what follows. The catch-up itself has its own cases below.
 */
async function liveStream() {
  const es = FakeEventSource.latest();
  expect(es.url).toBe("/api/tower/stream");
  await fire(es, "open");
  await advance();
  recorded.splice(0);
  refresh.mockClear();
  return es;
}

describe("the stream on the page", () => {
  it("opens one stream and shows no banner while it is live", async () => {
    stubFetch({});
    renderPage([view("1", summary())]);
    expect(FakeEventSource.all).toHaveLength(1);
    await liveStream();
    expect(screen.queryByText(/live updates paused/i)).toBeNull();
    expect(document.querySelector("[data-tower-live]")).toHaveAttribute("data-tower-live", "live");
  });

  it("without EventSource the page stays as it was: no stream, no banner, no polling", async () => {
    vi.stubGlobal("EventSource", undefined);
    const f = stubFetch({});
    renderPage([view("1", summary())]);
    await advance(120_000);
    expect(f.calls).toEqual([]);
    expect(screen.queryByText(/live updates paused/i)).toBeNull();
  });
});

describe("SC-19 / EC-50: a push for a collapsed repository updates its header only (D-86)", () => {
  it("the list is read once, the counts and last report change, no tree request", async () => {
    const newer = summary(CONSOLE, {
      issue_count: 9,
      last_accepted_at: new Date(NOW).toISOString(),
    });
    const f = stubFetch({ list: () => listBody([newer]) });
    renderPage([view("1", summary())]);
    await liveStream();
    await signal(CONSOLE);
    expect(f.lists()).toBe(1);
    expect(f.trees()).toBe(0);
    expect(within(block(CONSOLE)).getByTestId("issue-count")).toHaveTextContent("9 issues");
    expect(within(block(CONSOLE)).getByTestId("last-reported")).toHaveTextContent("just now");
    expect(screen.getByRole("button", { name: CONSOLE })).toHaveAttribute("aria-expanded", "false");
  });
});

describe("S-232-AC-3: an expanded repository is read again", () => {
  it("SC-18 (component half): a signal refetches the tree and the change shows", async () => {
    const f = stubFetch({
      list: () => listBody([summary()]),
      tree: () => treeBody(treeOf(CONSOLE, "Ops console v2")),
    });
    renderPage([view("1", summary())], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    await liveStream();
    expect(screen.getByText("Ops console")).toBeInTheDocument();
    await signal(CONSOLE);
    expect(f.trees(CONSOLE)).toBe(1);
    expect(screen.getByText("Ops console v2")).toBeInTheDocument();
  });

  it("the page clock is not reset by a stream-triggered refetch (S-231 carry-forward)", async () => {
    const recent = summary(CONSOLE, {
      last_accepted_at: new Date(NOW - 30 * 60_000).toISOString(),
    });
    stubFetch({
      list: () => listBody([recent]),
      tree: () => treeBody(treeOf()),
    });
    renderPage([view("1", recent)], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    await liveStream();
    const lastReported = () => within(block(CONSOLE)).getByTestId("last-reported");
    expect(lastReported()).toHaveTextContent("30 min ago");
    await advance(3 * 60 * 60_000);
    expect(lastReported()).toHaveTextContent("3h ago");
    await signal(CONSOLE);
    expect(lastReported()).toHaveTextContent("3h ago");
  });
});

describe("TC-232-15 / EC-49: a signal while a refetch of A is in flight", () => {
  it("no parallel request; one follow-up after it completes; the newer data wins", async () => {
    const answers = [deferred<Response>(), deferred<Response>()];
    let n = 0;
    const f = stubFetch({
      list: () => listBody([summary()]),
      tree: () => answers[n++]!.promise,
    });
    renderPage([view("1", summary())], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    await liveStream();
    await signal(CONSOLE, 1);
    expect(f.trees(CONSOLE)).toBe(1);
    await signal(CONSOLE, 2);
    await signal(CONSOLE, 3);
    expect(f.trees(CONSOLE)).toBe(1);
    await act(async () => {
      answers[0]!.resolve(treeBody(treeOf(CONSOLE, "Ops console v1")));
    });
    await advance();
    expect(f.trees(CONSOLE)).toBe(2);
    await act(async () => {
      answers[1]!.resolve(treeBody(treeOf(CONSOLE, "Ops console v2")));
    });
    await advance();
    expect(screen.getByText("Ops console v2")).toBeInTheDocument();
    expect(screen.queryByText("Ops console v1")).toBeNull();
    expect(f.trees(CONSOLE)).toBe(2);
  });

  it("a stream that drops mid-refetch: the refetch completes and the fallback starts, no duplicate", async () => {
    const answer = deferred<Response>();
    const f = stubFetch({
      list: () => listBody([summary()]),
      tree: () => answer.promise,
    });
    renderPage([view("1", summary())], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    const es = await liveStream();
    await signal(CONSOLE);
    await fire(es, "error");
    expect(screen.getByText(/live updates paused/i)).toBeInTheDocument();
    await act(async () => {
      answer.resolve(treeBody(treeOf(CONSOLE, "Ops console v2")));
    });
    await advance();
    expect(screen.getByText("Ops console v2")).toBeInTheDocument();
    expect(f.trees(CONSOLE)).toBe(1);
  });
});

describe("S-232-AC-5: a refetch failure keeps the last good data", () => {
  it("TC-232-16: a 500 keeps the tree and marks the block with an error and its time; the next success clears it", async () => {
    let fail = true;
    stubFetch({
      list: () => listBody([summary()]),
      tree: () => (fail ? json({}, 500) : treeBody(treeOf(CONSOLE, "Ops console v2"))),
    });
    renderPage([view("1", summary())], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    await liveStream();
    await signal(CONSOLE);
    const b = block(CONSOLE);
    expect(within(b).getByText("Ops console")).toBeInTheDocument();
    const err = within(b).getByTestId("refresh-error");
    expect(err).toHaveAttribute("role", "status");
    expect(err).toHaveTextContent(/could not refresh/i);
    expect(err.querySelector("time")).toHaveAttribute(
      "datetime",
      new Date(Date.now()).toISOString(),
    );
    expect(err).toHaveTextContent(/\d{2}:\d{2}:\d{2}/);
    expect(within(b).queryByRole("alert")).toBeNull();

    fail = false;
    await signal(CONSOLE, 2);
    expect(within(b).getByText("Ops console v2")).toBeInTheDocument();
    expect(within(b).queryByTestId("refresh-error")).toBeNull();
  });

  it.each([
    [
      "404: shown as removed (D-86, EC-53)",
      () => json({ error: "NOT_FOUND" }, 404),
      /no longer registered/i,
    ],
    ["a network failure", () => Promise.reject(new TypeError("network")), /could not refresh/i],
    [
      "CT-B-05 / EC-56: read_contract_version 2",
      () => json({ read_contract_version: 2, generated_at: "x", repository: treeOf() }),
      /could not refresh/i,
    ],
    [
      "invalid JSON",
      () =>
        new Response("{not json", { status: 200, headers: { "content-type": "application/json" } }),
      /could not refresh/i,
    ],
  ] as [string, () => Answer, RegExp][])(
    "TC-232-17: %s keeps the last good data and shows the error with its time",
    async (_label, answer, message) => {
      stubFetch({ list: () => listBody([summary()]), tree: () => answer() });
      renderPage([view("1", summary())], [repoRow(CONSOLE)], {
        [CONSOLE]: { tree: treeOf(), showHidden: false },
      });
      await liveStream();
      await signal(CONSOLE);
      const b = block(CONSOLE);
      expect(within(b).getByText("Ops console")).toBeInTheDocument();
      expect(within(b).getByTestId("refresh-error")).toHaveTextContent(message);
      expect(within(b).getByTestId("refresh-error").querySelector("time")).not.toBeNull();
    },
  );

  it("a list failure on a signal marks the collapsed block it named, with the time", async () => {
    stubFetch({ list: () => json({}, 500) });
    renderPage([view("1", summary())]);
    await liveStream();
    await signal(CONSOLE);
    expect(within(block(CONSOLE)).getByTestId("refresh-error")).toHaveTextContent(
      /could not refresh/i,
    );
    expect(within(block(CONSOLE)).getByTestId("issue-count")).toHaveTextContent("8 issues");
  });
});

describe("S-232-AC-6: the polling fallback", () => {
  it("TC-232-20: 'live updates paused' in a role=status region while the stream is down; gone when it resumes", async () => {
    const f = stubFetch({ list: () => listBody([summary()]) });
    renderPage([view("1", summary())]);
    const es = await liveStream();
    await fire(es, "error");
    const banner = screen.getByText(/live updates paused/i);
    expect(banner.closest('[role="status"]')).not.toBeNull();
    expect(document.querySelector("[data-tower-live]")).toHaveAttribute(
      "data-tower-live",
      "paused",
    );
    await advance(29_999);
    expect(f.lists()).toBe(0);
    await advance(1);
    expect(f.lists()).toBe(1);
    expect(FakeEventSource.all).toHaveLength(2);
    await fire(FakeEventSource.latest(), "open");
    expect(screen.queryByText(/live updates paused/i)).toBeNull();
  });

  it("TC-232-21 (D-84): a poll refetches the expanded tree whose summary changed, updates a collapsed header, leaves an unchanged one", async () => {
    const A = CONSOLE;
    const B = "acme/b";
    const C = "acme/c";
    const later = new Date(NOW - 60_000).toISOString();
    let moved = false;
    const f = stubFetch({
      list: () =>
        !moved
          ? listBody([summary(A), summary(B), summary(C)])
          : listBody([
              summary(A, { issue_count: 9 }),
              summary(B, { issue_count: 4, last_accepted_at: later }),
              summary(C),
            ]),
      tree: (name) => treeBody(treeOf(name, "Ops console v2")),
    });
    renderPage(
      [view("1", summary(A)), view("2", summary(B)), view("3", summary(C))],
      [repoRow(A)],
      { [A]: { tree: treeOf(A), showHidden: false } },
    );
    const es = await liveStream();
    await fire(es, "error");
    moved = true;
    await advance(30_000);
    expect(f.lists()).toBe(1);
    expect(f.trees(A)).toBe(1);
    expect(f.trees(B)).toBe(0);
    expect(f.trees(C)).toBe(0);
    expect(within(block(A)).getByText("Ops console v2")).toBeInTheDocument();
    expect(within(block(B)).getByTestId("issue-count")).toHaveTextContent("4 issues");
    expect(within(block(B)).getByTestId("last-reported")).toHaveTextContent("1 min ago");
    expect(within(block(C)).getByTestId("issue-count")).toHaveTextContent("8 issues");
  });

  it("a poll with nothing changed refetches no tree", async () => {
    const f = stubFetch({ list: () => listBody([summary()]), tree: () => treeBody(treeOf()) });
    renderPage([view("1", summary())], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    const es = await liveStream();
    await fire(es, "error");
    await advance(30_000);
    expect(f.lists()).toBe(1);
    expect(f.trees()).toBe(0);
  });

  it("TC-232-24: when the stream reconnects, each expanded repository is read once", async () => {
    const B = "acme/b";
    const f = stubFetch({
      list: () => listBody([summary(), summary(B)]),
      tree: (name) => treeBody(treeOf(name)),
    });
    renderPage([view("1", summary()), view("2", summary(B))], [repoRow(CONSOLE), repoRow(B)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
      [B]: { tree: treeOf(B), showHidden: false },
    });
    const es = await liveStream();
    expect(f.trees()).toBe(0);
    await fire(es, "error");
    await advance(30_000);
    expect(f.trees()).toBe(0);
    await fire(FakeEventSource.latest(), "open");
    await advance();
    expect(f.trees(CONSOLE)).toBe(1);
    expect(f.trees(B)).toBe(1);
  });

  it("TC-232-26 / EC-54: a poll answered 401 shows a sign-in message; the last good data stays", async () => {
    let signedOut = false;
    stubFetch({
      list: () => (signedOut ? json({ error: "UNAUTHORIZED" }, 401) : listBody([summary()])),
    });
    renderPage([view("1", summary())], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    const es = await liveStream();
    signedOut = true;
    await fire(es, "error");
    await advance(30_000);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/session has ended/i);
    expect(within(alert).getByRole("link", { name: /sign in/i })).toHaveAttribute("href", "/login");
    expect(screen.getByText("Ops console")).toBeInTheDocument();
  });
});

describe("D-86 / EC-51: a repository registered after the page loaded", () => {
  it("TC-232-25: the list is read once, the page refreshes, and the new block arrives collapsed with no tree request", async () => {
    const NEW = "acme/new";
    const f = stubFetch({
      list: () => listBody([summary(), summary(NEW)]),
      tree: () => treeBody(treeOf()),
    });
    const page = renderPage([view("1", summary())]);
    await liveStream();
    await signal(NEW);
    expect(f.lists()).toBe(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    page.rerenderWith([view("1", summary()), view("9", summary(NEW))]);
    expect(screen.getByRole("button", { name: NEW })).toHaveAttribute("aria-expanded", "false");
    await advance(5_000);
    expect(f.trees(NEW)).toBe(0);
  });

  it("SN-24 (page half): bad names are dropped; an unknown name costs one list read and nothing else", async () => {
    const f = stubFetch({ list: () => listBody([summary()]) });
    renderPage([view("1", summary())], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    const es = await liveStream();
    for (const repository of ["../../api/auth/logout", "acme/console/../../x", "a/b/c"]) {
      await fire(es, "changed", { repository, seq: 1 });
    }
    await act(async () => {
      es.fire("changed", { data: "not json" });
      es.fire("changed", { data: JSON.stringify({ repository: CONSOLE, seq: "5" }) });
    });
    await advance(1_000);
    expect(f.calls).toEqual([]);
    await signal("ghost/repo");
    expect(f.calls).toEqual(["/api/tower/repositories"]);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("D-81: rejections reach the page on the next read, not live", () => {
  it("TC-232-27: nothing changes without a signal; after a signal the block shows 'Pushes rejected since'", async () => {
    const quiet = summary(CONSOLE, {
      rejected_since: null,
      last_push_outcome: "accepted",
      pushes_last_day: { accepted: 1, rejected: 0 },
    });
    const rejected = summary(CONSOLE, {
      rejected_since: new Date(NOW).toISOString(),
      last_push_outcome: "rejected",
      pushes_last_day: { accepted: 1, rejected: 1 },
    });
    let pushedAfter = false;
    const f = stubFetch({ list: () => listBody([pushedAfter ? rejected : quiet]) });
    renderPage([view("1", quiet)]);
    await liveStream();
    pushedAfter = true;
    await advance(60_000);
    expect(f.calls).toEqual([]);
    expect(within(block(CONSOLE)).queryByTestId("rejected-since")).toBeNull();
    await signal(CONSOLE);
    expect(within(block(CONSOLE)).getByText("Pushes rejected since")).toBeInTheDocument();
    expect(within(block(CONSOLE)).getByTestId("last-outcome")).toHaveTextContent("rejected");
  });
});

describe("DR-1: the first stream open catches up once (TC-232-24b)", () => {
  it("a push between the server render and the first open is read: one list read, the moved tree only", async () => {
    const B = "acme/b";
    const moved = summary(CONSOLE, {
      issue_count: 9,
      last_accepted_at: new Date(NOW - 5_000).toISOString(),
    });
    const f = stubFetch({
      list: () => listBody([moved, summary(B)]),
      tree: (name) => treeBody(treeOf(name, "Ops console v2")),
    });
    renderPage([view("1", summary()), view("2", summary(B))], [repoRow(CONSOLE), repoRow(B)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
      [B]: { tree: treeOf(B), showHidden: false },
    });
    expect(f.calls).toEqual([]);
    await fire(FakeEventSource.latest(), "open");
    await advance();
    expect(f.lists()).toBe(1);
    expect(f.trees(CONSOLE)).toBe(1);
    expect(f.trees(B)).toBe(0);
    expect(within(block(CONSOLE)).getByText("Ops console v2")).toBeInTheDocument();
    expect(within(block(CONSOLE)).getByTestId("last-reported")).toHaveTextContent("just now");
  });

  it("SC-13 stays true: nothing changed since the render, so the catch-up reads no tree", async () => {
    const f = stubFetch({ list: () => listBody([summary()]), tree: () => treeBody(treeOf()) });
    renderPage([view("1", summary())], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    await fire(FakeEventSource.latest(), "open");
    await advance(5_000);
    expect(f.lists()).toBe(1);
    expect(f.trees()).toBe(0);
  });
});

describe("DR-6: a signed-out page stops polling and retrying", () => {
  it("after a poll answered 401 there is no further request and no new stream", async () => {
    let signedOut = false;
    const f = stubFetch({
      list: () => (signedOut ? json({ error: "UNAUTHORIZED" }, 401) : listBody([summary()])),
    });
    renderPage([view("1", summary())]);
    const es = await liveStream();
    signedOut = true;
    await fire(es, "error");
    await advance(30_000);
    expect(screen.getByRole("alert")).toHaveTextContent(/session has ended/i);
    const calls = f.calls.length;
    const streams = FakeEventSource.all.length;
    await advance(5 * 60_000);
    expect(f.calls).toHaveLength(calls);
    expect(FakeEventSource.all).toHaveLength(streams);
    expect(FakeEventSource.all.every((e) => e.closed)).toBe(true);
    expect(screen.queryByText(/live updates paused/i)).toBeNull();
    expect(document.querySelector("[data-tower-live]")).toHaveAttribute(
      "data-tower-live",
      "signed-out",
    );
  });

  it("a live tree read answered 401 stops the stream too", async () => {
    const f = stubFetch({
      list: () => listBody([summary()]),
      tree: () => json({ error: "UNAUTHORIZED" }, 401),
    });
    renderPage([view("1", summary())], [repoRow(CONSOLE)], {
      [CONSOLE]: { tree: treeOf(), showHidden: false },
    });
    const es = await liveStream();
    await signal(CONSOLE);
    expect(screen.getByRole("alert")).toHaveTextContent(/session has ended/i);
    expect(es.closed).toBe(true);
    const calls = f.calls.length;
    await advance(5 * 60_000);
    expect(f.calls).toHaveLength(calls);
  });
});

describe("unmount", () => {
  it("leaves no open stream and no timer behind", async () => {
    stubFetch({ list: () => listBody([summary()]) });
    const page = renderPage([view("1", summary())]);
    const es = await liveStream();
    await fire(es, "changed", { repository: CONSOLE, seq: 1 });
    await fire(es, "error");
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    page.unmount();
    expect(FakeEventSource.all.every((e) => e.closed)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// S-233 (#501): a live read keeps the selected scope (S-233-AC-5)
// ---------------------------------------------------------------------------

const scopeOf = (url: string) => new URL(url, "http://x").searchParams.get("scope");
const radio = (name: "Recent" | "Everything") =>
  within(block(CONSOLE)).getByRole("radio", { name });

describe("S-233-AC-5: every live read carries the repository's scope", () => {
  it("TC-233-11: with Everything and show hidden on, a signal's refetch is scope=all&show_hidden=true", async () => {
    const f = stubFetch({
      list: () => listBody([summary()]),
      tree: () => treeBody(treeOf(CONSOLE, "Ops console v2")),
    });
    renderPage(
      [view("1", summary())],
      [repoRow(CONSOLE)],
      { [CONSOLE]: { tree: treeOf(), showHidden: true, scope: "all" } },
      { showHidden: [CONSOLE], scopeAll: [CONSOLE] },
    );
    await liveStream();
    expect(f.trees()).toBe(0);
    await signal(CONSOLE);
    const trees = f.calls.filter((u) => u.startsWith(`/api/tower/repositories/${CONSOLE}?`));
    expect(trees).toEqual([`/api/tower/repositories/${CONSOLE}?scope=all&show_hidden=true`]);
    expect(screen.getByText("Ops console v2")).toBeInTheDocument();
    expect(radio("Everything")).toHaveAttribute("aria-checked", "true");
    expect(radio("Recent")).toHaveAttribute("aria-checked", "false");
    expect(new URLSearchParams(window.location.search).getAll("scope")).toEqual([`${CONSOLE}~all`]);
  });

  it("TC-233-16: the poll's refetch and the reconnect's refetch both carry scope=all; the control stays on Everything", async () => {
    let moved = false;
    const f = stubFetch({
      list: () => listBody([moved ? summary(CONSOLE, { issue_count: 9 }) : summary()]),
      tree: () => treeBody(treeOf()),
    });
    renderPage(
      [view("1", summary())],
      [repoRow(CONSOLE)],
      { [CONSOLE]: { tree: treeOf(), showHidden: false, scope: "all" } },
      { scopeAll: [CONSOLE] },
    );
    const es = await liveStream();
    await fire(es, "error");
    moved = true;
    await advance(30_000);
    expect(f.trees(CONSOLE)).toBe(1);
    await fire(FakeEventSource.latest(), "open");
    await advance();
    const trees = f.calls.filter((u) => u.startsWith(`/api/tower/repositories/${CONSOLE}?`));
    expect(trees.length).toBe(2);
    expect(trees.map(scopeOf)).toEqual(["all", "all"]);
    expect(radio("Everything")).toHaveAttribute("aria-checked", "true");
  });

  it("a repository on Recent beside one on Everything: each live read keeps its own scope", async () => {
    const B = "acme/b";
    const f = stubFetch({
      list: () => listBody([summary(), summary(B)]),
      tree: (name) => treeBody(treeOf(name)),
    });
    renderPage(
      [view("1", summary()), view("2", summary(B))],
      [repoRow(CONSOLE), repoRow(B)],
      {
        [CONSOLE]: { tree: treeOf(), showHidden: false, scope: "all" },
        [B]: { tree: treeOf(B), showHidden: false, scope: "recent" },
      },
      { scopeAll: [CONSOLE] },
    );
    await liveStream();
    await fire(FakeEventSource.latest(), "changed", { repository: CONSOLE, seq: 1 });
    await fire(FakeEventSource.latest(), "changed", { repository: B, seq: 2 });
    await advance(1_000);
    expect(
      f.calls.filter((u) => u.startsWith(`/api/tower/repositories/${CONSOLE}?`)).map(scopeOf),
    ).toEqual(["all"]);
    expect(
      f.calls.filter((u) => u.startsWith(`/api/tower/repositories/${B}?`)).map(scopeOf),
    ).toEqual(["recent"]);
  });
});

describe("S-232 DR-4 carry-forward: the header follows the live list", () => {
  const header = () => screen.getByTestId("tower-stat");

  it("'N repositories · M stale' changes when a live read changes a summary, with no reload", async () => {
    let fresh = false;
    stubFetch({
      list: () =>
        listBody([
          fresh
            ? summary(CONSOLE, { stale: false, last_accepted_at: new Date(NOW).toISOString() })
            : summary(),
          summary("acme/b"),
        ]),
    });
    renderPage([view("1", summary()), view("2", summary("acme/b"))]);
    expect(header()).toHaveTextContent("2 repositories · 2 stale");
    await liveStream();
    fresh = true;
    await signal(CONSOLE);
    expect(header()).toHaveTextContent("2 repositories · 1 stale");
    expect(refresh).not.toHaveBeenCalled();
    expect(within(block(CONSOLE)).queryByTestId("stale-pill")).toBeNull();
  });

  it("one repository reads 'repository'; the server list replacing the live one resets the count", async () => {
    stubFetch({});
    const r = renderPage([view("1", summary(CONSOLE, { stale: false }))]);
    expect(header()).toHaveTextContent("1 repository · 0 stale");
    r.rerenderWith([view("1", summary()), view("2", summary("acme/b"))]);
    expect(header()).toHaveTextContent("2 repositories · 2 stale");
  });
});

// ---------------------------------------------------------------------------
// S-233 fix round (#501)
// ---------------------------------------------------------------------------

describe("DR-1: a repository crossing its threshold with no push turns stale on an open page", () => {
  const HOUR = 3_600_000;
  const fresh = (name = CONSOLE, over: Partial<RepositorySummary> = {}) =>
    summary(name, {
      stale: false,
      has_open_work: true,
      rejected_since: null,
      // Crosses 24 hours five minutes from now, before the first slow re-read.
      last_accepted_at: new Date(NOW - 24 * HOUR + 5 * 60_000).toISOString(),
      stale_threshold_hours: 24,
      ...over,
    });

  it("the list is read once, one second after the crossing; the server's flag turns the pill and the header", async () => {
    let crossed = false;
    const f = stubFetch({
      list: () => listBody([crossed ? fresh(CONSOLE, { stale: true }) : fresh()]),
    });
    renderPage([view("1", fresh())]);
    await liveStream();
    expect(screen.getByTestId("tower-stat")).toHaveTextContent("1 repository · 0 stale");
    await advance(5 * 60_000);
    expect(f.lists()).toBe(0);
    crossed = true;
    await advance(1_000);
    expect(f.lists()).toBe(1);
    expect(within(block(CONSOLE)).getByTestId("stale-pill")).toBeInTheDocument();
    expect(screen.getByTestId("tower-stat")).toHaveTextContent("1 repository · 1 stale");
  });

  it("TC-233-05 still holds: the page draws the server's answer, so a list still saying not stale keeps no pill", async () => {
    const f = stubFetch({ list: () => listBody([fresh()]) });
    renderPage([view("1", fresh())]);
    await liveStream();
    await advance(5 * 60_000 + 1_000);
    expect(f.lists()).toBe(1);
    expect(within(block(CONSOLE)).queryByTestId("stale-pill")).toBeNull();
  });

  it("no check when nothing can cross; the slow re-read comes every ten minutes", async () => {
    const f = stubFetch({
      list: () =>
        listBody([
          summary(CONSOLE),
          fresh("acme/done", { has_open_work: false }),
          fresh("acme/never", { last_accepted_at: null }),
        ]),
    });
    renderPage([
      view("1", summary(CONSOLE)),
      view("2", fresh("acme/done", { has_open_work: false })),
      view("3", fresh("acme/never", { last_accepted_at: null })),
    ]);
    await liveStream();
    await advance(10 * 60_000 - 1);
    expect(f.lists()).toBe(0);
    await advance(1);
    expect(f.lists()).toBe(1);
    await advance(10 * 60_000);
    expect(f.lists()).toBe(2);
  });

  it("the slow re-read picks up a threshold lowered elsewhere", async () => {
    // Accepted just now: no crossing for 24 hours, so only the slow re-read reads.
    const now = { last_accepted_at: new Date(NOW).toISOString() };
    let lowered = false;
    const f = stubFetch({
      list: () =>
        listBody([
          lowered
            ? fresh(CONSOLE, { ...now, stale: true, stale_threshold_hours: 1 })
            : fresh(CONSOLE, now),
        ]),
    });
    renderPage([view("1", fresh(CONSOLE, now))]);
    await liveStream();
    lowered = true;
    await advance(10 * 60_000);
    expect(f.lists()).toBe(1);
    expect(within(block(CONSOLE)).getByTestId("stale-pill")).toBeInTheDocument();
  });

  it("timers are cleared on unmount", async () => {
    const f = stubFetch({ list: () => listBody([fresh()]) });
    const page = renderPage([view("1", fresh())]);
    await liveStream();
    page.unmount();
    expect(vi.getTimerCount()).toBe(0);
    await advance(25 * HOUR);
    expect(f.calls).toEqual([]);
  });

  it("a signed-out page schedules nothing (S-232 DR-6)", async () => {
    // The first-open catch-up's list read answers 401: the page is signed out.
    const f = stubFetch({ list: () => json({ error: "UNAUTHENTICATED" }, 401) });
    renderPage([view("1", fresh())]);
    await liveStream();
    expect(screen.getByText(/session has ended/i)).toBeInTheDocument();
    // Past the fixture's crossing (five minutes) and the first slow re-read (ten).
    // Not 25 hours: the relative-time clock still ticks and would re-render for each.
    await advance(TOWER_LIST_REREAD_MS + 1_000);
    expect(f.calls).toEqual([]);
  });
});

describe("DR-3: the header counts with the pill's rule", () => {
  it("a summary marked stale with no accepted push is neither a pill nor counted", () => {
    stubFetch({});
    renderPage([
      view("1", summary(CONSOLE)),
      view("2", summary("acme/never", { last_accepted_at: null, stale: true })),
    ]);
    expect(screen.getByTestId("tower-stat")).toHaveTextContent("2 repositories · 1 stale");
    expect(within(block("acme/never")).queryByTestId("stale-pill")).toBeNull();
  });
});

describe("item 7: a live read of the old scope that answers after a scope change is discarded", () => {
  it("Everything, a signal's read held, switch to Recent: the Recent tree stays", async () => {
    const held = deferred<Response>();
    const f = stubFetch({
      list: () => listBody([summary()]),
      tree: (_, url) =>
        scopeOf(url) === "all" ? held.promise : treeBody(treeOf(CONSOLE, "Recent tree")),
    });
    renderPage(
      [view("1", summary())],
      [repoRow(CONSOLE)],
      { [CONSOLE]: { tree: treeOf(CONSOLE, "Everything tree"), showHidden: false, scope: "all" } },
      { scopeAll: [CONSOLE] },
    );
    await liveStream();
    await signal(CONSOLE);
    expect(f.trees(CONSOLE)).toBe(1);
    await act(async () => {
      radio("Recent").click();
    });
    await advance();
    expect(screen.getByText("Recent tree")).toBeInTheDocument();
    await act(async () => {
      held.resolve(treeBody(treeOf(CONSOLE, "Everything tree v2")));
    });
    await advance();
    expect(screen.getByText("Recent tree")).toBeInTheDocument();
    expect(screen.queryByText("Everything tree v2")).toBeNull();
    expect(radio("Recent")).toHaveAttribute("aria-checked", "true");
  });
});
