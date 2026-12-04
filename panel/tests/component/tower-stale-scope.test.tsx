import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import readList from "../fixtures/tower/read-list.json";
import readTree from "../fixtures/tower/read-tree.json";
import type { TowerTreeView } from "@/lib/tower/page-data";
import type { RepositorySummary, RepositoryTree, TowerScope } from "@/lib/tower/read";
import { serializeTowerUrlState, towerRowId } from "@/lib/tower/url-state";

/**
 * Layer 2 (jsdom) — S-233 (#501): stale repositories and the Recent /
 * Everything scope on `/tower` (spec §10.3, FR-28, FR-31, /DESIGN.md §3.14).
 *
 * The page never decides staleness: it draws the read contract's `stale`
 * flag (story business rule, D-35). A stale block carries a text pill and a
 * `data-stale` body that the CSS recolors to `--muted` (the rendered color is
 * proven in the browser by SC-23; the CSS mechanism by
 * `tests/unit/tower-stale-treatment.test.ts`). A repository with no accepted
 * push shows the empty state, which wins over stale (FR-32, 5.14).
 *
 * The scope is per repository, Recent by default, kept in the URL as
 * `scope=<owner/name>~all`; choosing it reads that repository's tree once
 * with the new scope and keeps the expansion.
 *
 * Test plan `workstream/test-plan-control-tower-wave-b.md` §3.5 (STL-C):
 * TC-233-01 to -07, -10, -12, -15; §6 EC-57, EC-58.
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

import { RepositoryBlock } from "@/components/tower/RepositoryBlock";
import { TowerClient } from "@/components/tower/TowerClient";

const LIST = readList as unknown as { repositories: RepositorySummary[] };
const TREE = readTree as unknown as { repository: RepositoryTree };
const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const DAY = 86_400_000;
const CONSOLE = "acme/console";
const ID1 = "22500000-0000-4000-8000-000000000001";

const clone = <T,>(v: T): T => structuredClone(v);
/** `acme/console` from the read fixture: stale, open work, rejections since. */
const summary = (over: Partial<RepositorySummary> = {}): RepositorySummary => ({
  ...clone(LIST.repositories.find((r) => r.full_name === CONSOLE)!),
  ...over,
});
const tree = (): RepositoryTree => clone(TREE.repository);
const repoRow = towerRowId({ kind: "repository", repository: CONSOLE });
const noop = () => {};

const blockProps = {
  origin: "https://panel.example.com",
  nowMs: NOW,
  onRotate: noop,
  onRevoke: noop,
  onRemove: noop,
  onSaveThreshold: async () => ({ ok: true as const }),
};

function renderBlock(
  s: RepositorySummary,
  { open = true, scope = "recent" as TowerScope, onScope = vi.fn() } = {},
) {
  const onToggle = vi.fn();
  const r = render(
    <RepositoryBlock
      {...blockProps}
      repository={{ id: ID1, summary: s }}
      open={new Set(open ? [repoRow] : [])}
      onToggle={onToggle}
      tree={{ status: "ready", view: { tree: tree(), showHidden: false, scope } }}
      onShowHidden={noop}
      onHide={noop}
      scope={scope}
      onScope={onScope}
    />,
  );
  return { ...r, onToggle, onScope };
}

const article = () => screen.getByRole("article", { name: CONSOLE });

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset();
  refresh.mockReset();
  window.history.replaceState(null, "", "/tower");
  vi.stubGlobal("EventSource", undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// S-233-AC-1, AC-16: the stale treatment
// ---------------------------------------------------------------------------

describe("S-233-AC-1: a stale repository", () => {
  it("TC-233-01: a 'stale' text pill, the last report, a dimmed body that still expands, every text present", () => {
    const { onToggle } = renderBlock(summary(), { open: true });
    const pill = within(article()).getByTestId("stale-pill");
    expect(pill).toHaveTextContent(/^stale$/);
    expect(within(article()).getByTestId("last-reported")).toHaveTextContent("yesterday");

    const body = article().querySelector("[data-stale]");
    expect(body).not.toBeNull();
    // The body holds the stats and the tree; the head (name, pill) is not dimmed.
    expect(body!.contains(within(article()).getByTestId("issue-count"))).toBe(true);
    expect(body!.contains(within(article()).getByTestId("tower-tree"))).toBe(true);
    expect(body!.contains(pill)).toBe(false);
    expect(within(article()).getByText("Ops console")).toBeInTheDocument();
    // Dimmed by color only: no inline opacity or filter anywhere in the card.
    for (const el of [article(), ...article().querySelectorAll<HTMLElement>("*")]) {
      expect(el.style.opacity).toBe("");
      expect(el.style.filter).toBe("");
    }

    // Still expandable: the disclosure works and is not disabled.
    const toggle = within(article()).getByRole("button", { name: CONSOLE });
    expect(toggle).not.toBeDisabled();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledWith(repoRow, false);
  });

  it("TC-233-01: collapsed, the stale block is still a closed disclosure that opens", () => {
    const { onToggle } = renderBlock(summary(), { open: false });
    const toggle = within(article()).getByRole("button", { name: CONSOLE });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledWith(repoRow, true);
    expect(article().querySelector("[data-stale]")).not.toBeNull();
  });

  it("TC-233-02: not stale — no pill, not dimmed", () => {
    renderBlock(summary({ stale: false, rejected_since: null }));
    expect(within(article()).queryByTestId("stale-pill")).toBeNull();
    expect(within(article()).queryByText("stale")).toBeNull();
    expect(article().querySelector("[data-stale]")).toBeNull();
  });

  it("TC-233-03 (D-35): stale with rejected_since shows 'Pushes rejected since' beside the pill", () => {
    renderBlock(summary());
    expect(within(article()).getByTestId("stale-pill")).toBeInTheDocument();
    expect(within(article()).getByText("Pushes rejected since")).toBeInTheDocument();
    expect(within(article()).getByTestId("rejected-since")).toHaveAttribute(
      "title",
      "2026-11-29T16:00:00.000Z",
    );
  });
});

// ---------------------------------------------------------------------------
// S-233-AC-2, AC-17: no open work is never stale; the page never decides
// ---------------------------------------------------------------------------

describe("S-233-AC-2: the page never computes staleness", () => {
  const monthOld = new Date(NOW - 30 * DAY).toISOString();

  it("TC-233-04: no open work, last accepted 30 days ago, stale false — no pill", () => {
    renderBlock(summary({ has_open_work: false, stale: false, last_accepted_at: monthOld }));
    expect(within(article()).queryByTestId("stale-pill")).toBeNull();
    expect(article().querySelector("[data-stale]")).toBeNull();
  });

  it("TC-233-05: open work and 30 days quiet but stale false — no pill (the contract decides)", () => {
    renderBlock(summary({ has_open_work: true, stale: false, last_accepted_at: monthOld }));
    expect(within(article()).queryByTestId("stale-pill")).toBeNull();
    expect(article().querySelector("[data-stale]")).toBeNull();
  });

  it("TC-233-06: the only open issue hidden (has_open_work false) — no pill, even showing hidden items", () => {
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{
          id: ID1,
          summary: summary({ has_open_work: false, stale: false, last_accepted_at: monthOld }),
        }}
        open={new Set([repoRow])}
        tree={{ status: "ready", view: { tree: tree(), showHidden: true } }}
        showHidden
      />,
    );
    expect(within(article()).queryByTestId("stale-pill")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// S-233-CF-1 (#541), EC-57, EC-61: never accepted — the empty state wins
// ---------------------------------------------------------------------------

describe("S-233-CF-1: a repository that never had a push accepted", () => {
  const neverAccepted = (over: Partial<RepositorySummary> = {}) =>
    summary({
      last_accepted_at: null,
      last_received_at: "2026-11-30T11:59:00.000Z",
      last_push_outcome: "rejected",
      rejected_since: "2026-11-30T10:00:00.000Z",
      has_open_work: false,
      stale: false,
      prd_count: 0,
      issue_count: 0,
      open_issue_count: 0,
      ...over,
    });

  it("TC-233-12: the FR-32 empty state and 'Pushes rejected since'; no pill, no scope, no disclosure", () => {
    render(<RepositoryBlock {...blockProps} repository={{ id: ID1, summary: neverAccepted() }} />);
    expect(within(article()).getByText(/no accepted push yet/i)).toBeInTheDocument();
    expect(within(article()).getByText("Pushes rejected since")).toBeInTheDocument();
    expect(within(article()).getByTestId("rejected-since")).toHaveTextContent("2h ago");
    expect(within(article()).getByTestId("last-outcome")).toHaveTextContent("rejected");
    expect(within(article()).queryByTestId("last-reported")).toBeNull();
    expect(within(article()).queryByTestId("stale-pill")).toBeNull();
    expect(within(article()).queryByRole("radiogroup")).toBeNull();
    expect(within(article()).queryByRole("button", { name: CONSOLE })).toBeNull();
  });

  it("EC-57: a summary marked stale with no accepted push still shows the empty state, not stale", () => {
    render(
      <RepositoryBlock
        {...blockProps}
        repository={{ id: ID1, summary: neverAccepted({ stale: true, has_open_work: true }) }}
      />,
    );
    expect(within(article()).getByText(/no accepted push yet/i)).toBeInTheDocument();
    expect(within(article()).queryByTestId("stale-pill")).toBeNull();
    expect(article().querySelector("[data-stale]")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// S-233-AC-3: the scope control
// ---------------------------------------------------------------------------

/** The block with its scope held in state, as the page holds it. */
function ScopedBlock({ onScope }: { onScope: (s: TowerScope) => void }) {
  const [scope, setScope] = useState<TowerScope>("recent");
  return (
    <RepositoryBlock
      {...blockProps}
      repository={{ id: ID1, summary: summary() }}
      open={new Set([repoRow])}
      tree={{ status: "ready", view: { tree: tree(), showHidden: false, scope } }}
      scope={scope}
      onScope={(s) => {
        onScope(s);
        setScope(s);
      }}
    />
  );
}

describe("TC-233-07: Recent / Everything", () => {
  it("two options, Recent checked by default, in a named radio group", () => {
    renderBlock(summary());
    const group = within(article()).getByRole("radiogroup", { name: `Scope of ${CONSOLE}` });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual(["Recent", "Everything"]);
    expect(within(group).getByRole("radio", { name: "Recent" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(group).getByRole("radio", { name: "Everything" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    // Roving tab stop: only the checked option is in the tab order.
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1]);
  });

  it("a click on Everything chooses it", () => {
    const onScope = vi.fn();
    render(<ScopedBlock onScope={onScope} />);
    fireEvent.click(screen.getByRole("radio", { name: "Everything" }));
    expect(onScope).toHaveBeenCalledWith("all");
    expect(screen.getByRole("radio", { name: "Everything" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("the arrow keys move and choose; Space chooses the focused option; focus follows", () => {
    const onScope = vi.fn();
    render(<ScopedBlock onScope={onScope} />);
    const recent = screen.getByRole("radio", { name: "Recent" });
    recent.focus();
    fireEvent.keyDown(recent, { key: "ArrowRight" });
    expect(onScope).toHaveBeenLastCalledWith("all");
    const everything = screen.getByRole("radio", { name: "Everything" });
    expect(everything).toHaveFocus();
    expect(everything).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(everything, { key: "ArrowRight" });
    expect(onScope).toHaveBeenLastCalledWith("recent");
    expect(screen.getByRole("radio", { name: "Recent" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("radio", { name: "Recent" }), { key: "ArrowUp" });
    expect(onScope).toHaveBeenLastCalledWith("all");
    fireEvent.keyDown(everything, { key: "ArrowDown" });
    expect(onScope).toHaveBeenLastCalledWith("recent");
    onScope.mockClear();
    everything.focus();
    fireEvent.keyDown(everything, { key: " " });
    expect(onScope).toHaveBeenCalledWith("all");
    // Space on the option already chosen changes nothing.
    onScope.mockClear();
    fireEvent.keyDown(everything, { key: " " });
    expect(onScope).not.toHaveBeenCalled();
  });

  it("is shown only when the block is open", () => {
    renderBlock(summary(), { open: false });
    expect(within(article()).queryByRole("radiogroup")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// TC-233-10, TC-233-15: the controller — one read with the new scope
// ---------------------------------------------------------------------------

function okTree(t: RepositoryTree = tree()) {
  return new Response(
    JSON.stringify({ read_contract_version: 1, generated_at: "x", repository: t }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function renderClient(
  s: RepositorySummary,
  open: string[],
  trees: Record<string, TowerTreeView>,
  scopeAll: string[] = [],
) {
  const q = serializeTowerUrlState({
    open: new Set(open),
    showHidden: new Set(),
    scopeAll: new Set(scopeAll),
  });
  window.history.replaceState(null, "", q ? `/tower?${q}` : "/tower");
  return render(
    <TowerClient
      repositories={[{ id: ID1, summary: s }]}
      origin="https://panel.example.com"
      nowMs={NOW}
      urlState={{ open, showHidden: [], scopeAll }}
      trees={trees}
    />,
  );
}

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe("TC-233-10: switching the scope of an expanded block", () => {
  it("reads the tree once with scope=all, keeps the expansion and the shown tree, and writes the URL", async () => {
    const wider = tree();
    wider.prds[0]!.title = "Ops console (everything)";
    const fetchSpy = vi.fn(async () => okTree(wider));
    vi.stubGlobal("fetch", fetchSpy);
    const prdRow = towerRowId({ kind: "prd", repository: CONSOLE, prd: tree().prds[0]!.slug });
    renderClient(summary(), [repoRow, prdRow], {
      [CONSOLE]: { tree: tree(), showHidden: false, scope: "recent" },
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("radio", { name: "Everything" }));
    // DR-2: while the read runs, the Recent tree is not shown under Everything.
    expect(screen.queryByText("Ops console")).toBeNull();
    expect(screen.getByText("Loading the hierarchy…")).toBeInTheDocument();
    await screen.findByText("Ops console (everything)");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String((fetchSpy.mock.calls[0] as unknown[])[0])).toBe(
      `/api/tower/repositories/${CONSOLE}?scope=all&show_hidden=false`,
    );
    const params = new URLSearchParams(window.location.search);
    expect(params.getAll("scope")).toEqual([`${CONSOLE}~all`]);
    expect(params.getAll("open").sort()).toEqual([repoRow, prdRow].sort());
    expect(screen.getByRole("button", { name: CONSOLE })).toHaveAttribute("aria-expanded", "true");

    // Back to Recent: one more read, and the URL drops the parameter.
    fireEvent.click(screen.getByRole("radio", { name: "Recent" }));
    await flush();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String((fetchSpy.mock.calls[1] as unknown[])[0])).toBe(
      `/api/tower/repositories/${CONSOLE}?scope=recent&show_hidden=false`,
    );
    expect(new URLSearchParams(window.location.search).getAll("scope")).toEqual([]);
  });

  it("a tree the server built with Everything (from the URL) is not read again", async () => {
    const fetchSpy = vi.fn(async () => okTree());
    vi.stubGlobal("fetch", fetchSpy);
    renderClient(
      summary(),
      [repoRow],
      { [CONSOLE]: { tree: tree(), showHidden: false, scope: "all" } },
      [CONSOLE],
    );
    await flush();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: "Everything" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("a collapsed block's scope change reads nothing until it is expanded", async () => {
    const fetchSpy = vi.fn(async () => okTree());
    vi.stubGlobal("fetch", fetchSpy);
    renderClient(summary(), [], {}, [CONSOLE]);
    await flush();
    expect(fetchSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: CONSOLE }));
    await flush();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String((fetchSpy.mock.calls[0] as unknown[])[0])).toContain("scope=all");
  });
});

describe("TC-233-15 / EC-58: stale with Everything", () => {
  it("the pill and the dimmed body stay after switching", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okTree()),
    );
    renderClient(summary(), [repoRow], {
      [CONSOLE]: { tree: tree(), showHidden: false, scope: "recent" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Everything" }));
    await flush();
    expect(within(article()).getByTestId("stale-pill")).toBeInTheDocument();
    expect(article().querySelector("[data-stale]")).not.toBeNull();
    expect(screen.getByRole("radio", { name: "Everything" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });
});

// ---------------------------------------------------------------------------
// Fix round (#501): DR-2, two open repositories, hide and retry on Everything
// ---------------------------------------------------------------------------

describe("DR-2: the previous scope's tree is never shown under the new selection", () => {
  it("a failed read shows the error without the old tree; Retry reads scope=all again", async () => {
    let fail = true;
    const fetchSpy = vi.fn(async () =>
      fail
        ? new Response(JSON.stringify({ error: "INTERNAL" }), {
            status: 500,
            headers: { "content-type": "application/json" },
          })
        : okTree(),
    );
    vi.stubGlobal("fetch", fetchSpy);
    renderClient(summary(), [repoRow], {
      [CONSOLE]: { tree: tree(), showHidden: false, scope: "recent" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Everything" }));
    await flush();
    expect(within(article()).getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Ops console")).toBeNull();
    expect(screen.queryByText("Loading the hierarchy…")).toBeNull();
    expect(screen.getByRole("radio", { name: "Everything" })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    fail = false;
    fireEvent.click(within(article()).getByRole("button", { name: "Retry" }));
    await screen.findByText("Ops console");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String((fetchSpy.mock.calls[1] as unknown[])[0])).toBe(
      `/api/tower/repositories/${CONSOLE}?scope=all&show_hidden=false`,
    );
  });
});

describe("item 6: two open repositories", () => {
  it("switching A to Everything reads A once with scope=all and B not at all", async () => {
    const B = "acme/b";
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const t = tree();
      t.full_name = String(input).includes("/acme/b?") ? B : CONSOLE;
      return okTree(t);
    });
    vi.stubGlobal("fetch", fetchSpy);
    const rowB = towerRowId({ kind: "repository", repository: B });
    window.history.replaceState(
      null,
      "",
      `/tower?${serializeTowerUrlState({ open: new Set([repoRow, rowB]), showHidden: new Set() })}`,
    );
    const treeB = tree();
    treeB.full_name = B;
    render(
      <TowerClient
        repositories={[
          { id: ID1, summary: summary() },
          { id: "2", summary: summary({ full_name: B }) },
        ]}
        origin="https://panel.example.com"
        nowMs={NOW}
        urlState={{ open: [repoRow, rowB], showHidden: [] }}
        trees={{
          [CONSOLE]: { tree: tree(), showHidden: false, scope: "recent" },
          [B]: { tree: treeB, showHidden: false, scope: "recent" },
        }}
      />,
    );
    fireEvent.click(within(article()).getByRole("radio", { name: "Everything" }));
    await flush();
    await flush();
    expect(fetchSpy.mock.calls.map((c) => String((c as unknown[])[0]))).toEqual([
      `/api/tower/repositories/${CONSOLE}?scope=all&show_hidden=false`,
    ]);
    const bBlock = screen.getByRole("article", { name: B });
    expect(within(bBlock).getByRole("radio", { name: "Recent" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });
});

describe("item 9: hide with Everything selected", () => {
  it("the tree read after a hide carries scope=all", async () => {
    const fetchSpy = vi.fn(async () => okTree());
    vi.stubGlobal("fetch", fetchSpy);
    actions.hideTowerItem.mockResolvedValue({ ok: true });
    renderClient(
      summary(),
      [repoRow],
      { [CONSOLE]: { tree: tree(), showHidden: false, scope: "all" } },
      [CONSOLE],
    );
    const slug = tree().prds[0]!.slug;
    fireEvent.click(screen.getByRole("button", { name: `Hide PRD ${slug}` }));
    await flush();
    await flush();
    expect(actions.hideTowerItem).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls.map((c) => String((c as unknown[])[0]))).toEqual([
      `/api/tower/repositories/${CONSOLE}?scope=all&show_hidden=false`,
    ]);
  });
});
