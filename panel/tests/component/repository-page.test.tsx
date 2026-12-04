import { render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

/**
 * S-225 (#519) — the repository page server component with fake queries and a
 * fake knowledge reader (Layer 2, jsdom; D-05, D-28, DF-17, DF-24, FR-1–FR-4,
 * FR-10).
 *
 * TC-225-03, -04, -05, -07, -08, -10, -11, -14, -15, -17, -18, -19, -24, -25,
 * -26.
 */

const NOT_FOUND = "NEXT_NOT_FOUND";
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error(NOT_FOUND);
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const CLIENT = { fake: "supabase" };
vi.mock("@/lib/supabase/server", () => ({ createServerClient: () => CLIENT }));

const q = vi.hoisted(() => ({
  getRepositoryById: vi.fn(),
  getFilteredRuns: vi.fn(),
  getStepProgressForRuns: vi.fn(),
  getPullRequestArtifactsForRuns: vi.fn(),
}));
vi.mock("@/lib/supabase/queries", () => q);

const r = vi.hoisted(() => ({
  resolveHead: vi.fn(),
  staleness: vi.fn(),
}));
vi.mock("@/lib/knowledge/reader", () => r);

import RepositoryPage from "@/app/(panel)/repositories/[id]/page";
import { CredentialError, UpstreamError } from "@/lib/github/errors";
import { NotPresentError } from "@/lib/knowledge/errors";

const ID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const TELEMETRY = "Workflow telemetry — not yet collected. Planned in a separate PRD.";

function repository(overrides: Record<string, unknown> = {}) {
  return {
    id: ID,
    installation_id: "inst-1",
    github_repo_id: null,
    full_name: "acme/widgets",
    default_branch: "main",
    is_enabled: true,
    metadata: {},
    archived_at: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function run(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-2222-4333-8444-555555555555",
    agent_id: "a1",
    agent_version: "0.1.0",
    repository_id: ID,
    installation_id: "inst-1",
    trigger_type: "manual",
    triggered_by: null,
    params: { branch: "main" },
    idempotency_key: null,
    session_id: null,
    runtime_invocation_id: null,
    status: "succeeded",
    queued_at: "2026-01-01T11:54:00.000Z",
    started_at: "2026-01-01T11:55:00.000Z",
    finished_at: "2026-01-01T11:59:00.000Z",
    duration_ms: 184_000,
    last_heartbeat_at: null,
    max_runtime_seconds: 900,
    grace_seconds: 60,
    start_timeout_seconds: 300,
    outcome: "fixed",
    error_code: null,
    error_message: null,
    result: {},
    metrics: {},
    created_at: "2026-01-01T11:54:00.000Z",
    updated_at: "2026-01-01T11:59:00.000Z",
    agent_slug: "dependency-update",
    agent_name: "Dependency Update",
    repository_full_name: "acme/widgets",
    effective_status: "succeeded",
    ...overrides,
  };
}

const STALENESS = {
  guideSha: HEAD,
  committedAt: "2026-01-01T00:00:00Z",
  commitsBehind: 0,
  ageDays: 3,
  warning: false,
};

beforeEach(() => {
  q.getRepositoryById.mockResolvedValue(repository());
  q.getFilteredRuns.mockResolvedValue({ rows: [run()], totalCount: 1 });
  q.getStepProgressForRuns.mockResolvedValue(new Map());
  q.getPullRequestArtifactsForRuns.mockResolvedValue({});
  r.resolveHead.mockResolvedValue(HEAD);
  r.staleness.mockResolvedValue(STALENESS);
});

afterEach(() => {
  for (const fn of [...Object.values(q), ...Object.values(r)]) fn.mockReset();
});

type SearchParams = Record<string, string | string[] | undefined>;

function page(id: string = ID, searchParams: SearchParams = {}): Promise<ReactElement> {
  return RepositoryPage({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve(searchParams),
  });
}

async function renderPage(id: string = ID, searchParams: SearchParams = {}) {
  const ui = await page(id, searchParams);
  return render(ui);
}

function panel(tab: "guide" | "graph" | "activity"): HTMLElement {
  const el = document.getElementById(`repository-panel-${tab}`);
  if (!el) throw new Error(`no panel for ${tab}`);
  return el;
}

describe("404 cases (TC-225-03, -04, -05, -26)", () => {
  it("a non-UUID id → notFound(), and the repository is never looked up", async () => {
    await expect(page("abc")).rejects.toThrow(NOT_FOUND);
    expect(q.getRepositoryById).not.toHaveBeenCalled();
  });

  it.each(["", "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7", `${ID}0`, `${ID}/x`, "../etc"])(
    "rejects %j before any I/O",
    async (id) => {
      await expect(page(id)).rejects.toThrow(NOT_FOUND);
      expect(q.getRepositoryById).not.toHaveBeenCalled();
    },
  );

  it("an unknown UUID → notFound()", async () => {
    q.getRepositoryById.mockResolvedValue(null);
    await expect(page()).rejects.toThrow(NOT_FOUND);
    expect(q.getRepositoryById).toHaveBeenCalledWith(CLIENT, ID);
  });

  it("an archived repository → notFound(), with no GitHub or runs read", async () => {
    q.getRepositoryById.mockResolvedValue(repository({ archived_at: "2026-02-01T00:00:00Z" }));
    await expect(page()).rejects.toThrow(NOT_FOUND);
    expect(r.resolveHead).not.toHaveBeenCalled();
    expect(r.staleness).not.toHaveBeenCalled();
    expect(q.getFilteredRuns).not.toHaveBeenCalled();
  });

  it("archived and disabled → notFound() (archived wins)", async () => {
    q.getRepositoryById.mockResolvedValue(
      repository({ archived_at: "2026-02-01T00:00:00Z", is_enabled: false }),
    );
    await expect(page()).rejects.toThrow(NOT_FOUND);
    expect(r.resolveHead).not.toHaveBeenCalled();
  });

  it("an uppercase UUID is looked up lowercased", async () => {
    await renderPage(ID.toUpperCase());
    expect(q.getRepositoryById).toHaveBeenCalledWith(CLIENT, ID);
  });
});

describe("tabs and ?tab= (TC-225-07)", () => {
  it.each([
    [{ tab: "guide" }, "Field guide"],
    [{ tab: "graph" }, "Dependency graph"],
    [{ tab: "activity" }, "Agent activity"],
    [{}, "Field guide"],
    [{ tab: "foo" }, "Field guide"],
    [{ tab: "GRAPH" }, "Field guide"],
    [{ tab: "" }, "Field guide"],
    [{ tab: ["graph", "activity"] }, "Field guide"],
  ] as const)("%j selects %s", async (sp, selected) => {
    await renderPage(ID, sp as SearchParams);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([
      "Field guide",
      "Dependency graph",
      "Agent activity",
    ]);
    expect(screen.getByRole("tab", { name: selected })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Agent activity (TC-225-08, -10, -11, -25)", () => {
  it("reads runs with getFilteredRuns({repositoryId}) and no agent filter", async () => {
    await renderPage(ID, { tab: "activity" });
    expect(q.getFilteredRuns).toHaveBeenCalledTimes(1);
    const [client, filter, pageSize] = q.getFilteredRuns.mock.calls[0]!;
    expect(client).toBe(CLIENT);
    expect(filter).toEqual({
      status: "all",
      repositoryId: ID,
      search: null,
      agentSlug: null,
      page: 1,
    });
    expect(pageSize).toBeGreaterThan(0);
  });

  it("renders each run through RunHistoryRow with the agent column", async () => {
    q.getFilteredRuns.mockResolvedValue({
      rows: [
        run({ id: "11111111-2222-4333-8444-555555555551", agent_name: "Dependency Update" }),
        run({
          id: "11111111-2222-4333-8444-555555555552",
          agent_name: "Code Review",
          agent_slug: "code-review",
        }),
      ],
      totalCount: 2,
    });
    await renderPage(ID, { tab: "activity" });
    const table = within(panel("activity")).getByRole("table", { name: "Run history" });
    expect(within(table).getByRole("columnheader", { name: "Agent" })).toBeInTheDocument();
    expect(within(table).getByText("Dependency Update")).toBeInTheDocument();
    expect(within(table).getByText("Code Review")).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(3);
  });

  it("links to the full filtered feed when there are more runs than shown", async () => {
    q.getFilteredRuns.mockResolvedValue({ rows: [run()], totalCount: 40 });
    await renderPage(ID, { tab: "activity" });
    const link = within(panel("activity")).getByRole("link", { name: /all 40 runs/i });
    expect(link).toHaveAttribute("href", `/runs?repo=${ID}`);
  });

  it("a repository with zero runs shows an empty state and still the telemetry card", async () => {
    q.getFilteredRuns.mockResolvedValue({ rows: [], totalCount: 0 });
    await renderPage(ID, { tab: "activity" });
    const activity = panel("activity");
    expect(within(activity).queryByRole("table")).toBeNull();
    expect(within(activity).getByText(/no runs for this repository yet/i)).toBeInTheDocument();
    expect(within(activity).getByText(TELEMETRY)).toBeInTheDocument();
  });

  it("shows the telemetry card with the exact wording", async () => {
    await renderPage(ID, { tab: "activity" });
    expect(within(panel("activity")).getByText(TELEMETRY).textContent).toBe(TELEMETRY);
  });

  it("the telemetry card is unlinked and names no PRD", async () => {
    await renderPage(ID, { tab: "activity" });
    const card = within(panel("activity")).getByRole("region", { name: "Workflow telemetry" });
    expect(card.querySelector("a")).toBeNull();
    expect(within(card).queryByRole("link")).toBeNull();
    expect(card.textContent).not.toMatch(/prd-|https?:|\.md\b/);
  });
});

describe("artifact tabs in Wave B (TC-225-14, -17, -18)", () => {
  it("Field guide and Graph render a placeholder ArtifactState", async () => {
    await renderPage();
    for (const tab of ["guide", "graph"] as const) {
      const status = within(panel(tab)).getByRole("status", { hidden: true });
      expect(status).toHaveAttribute("data-variant", "pending");
      expect(status).toHaveTextContent("0123456");
    }
  });

  it("resolveHead and the runs read start before either resolves; staleness follows HEAD", async () => {
    let resolveHead!: (sha: string) => void;
    let resolveRuns!: (v: unknown) => void;
    r.resolveHead.mockReturnValue(new Promise((res) => (resolveHead = res)));
    q.getFilteredRuns.mockReturnValue(new Promise((res) => (resolveRuns = res)));

    const pending = page();
    await vi.waitFor(() => {
      expect(r.resolveHead).toHaveBeenCalledTimes(1);
      expect(q.getFilteredRuns).toHaveBeenCalledTimes(1);
    });
    // Neither has resolved yet: staleness needs the HEAD SHA, so it has not started.
    expect(r.staleness).not.toHaveBeenCalled();

    resolveHead(HEAD);
    await vi.waitFor(() => expect(r.staleness).toHaveBeenCalledTimes(1));
    expect(r.staleness.mock.calls[0]![1]).toBe(HEAD);

    resolveRuns({ rows: [], totalCount: 0 });
    render(await pending);
    expect(screen.getAllByRole("tab")).toHaveLength(3);
  });

  it("passes only the reader's repository fields to resolveHead and staleness", async () => {
    await renderPage();
    const expected = {
      id: ID,
      installation_id: "inst-1",
      full_name: "acme/widgets",
      default_branch: "main",
    };
    expect(r.resolveHead).toHaveBeenCalledWith(expected);
    expect(r.staleness).toHaveBeenCalledWith(expected, HEAD);
  });

  it("a credential failure shows the retryable error on Field guide and Graph; activity still works", async () => {
    r.resolveHead.mockRejectedValue(new CredentialError("INSTALLATION_KEY_UNAVAILABLE"));
    await renderPage(ID, { tab: "activity" });
    for (const tab of ["guide", "graph"] as const) {
      const alert = within(panel(tab)).getByRole("alert", { hidden: true });
      expect(alert).toHaveTextContent("INSTALLATION_KEY_UNAVAILABLE");
      expect(within(alert).getByRole("button", { name: /retry/i, hidden: true })).toBeTruthy();
    }
    expect(r.staleness).not.toHaveBeenCalled();
    expect(within(panel("activity")).getByRole("table", { name: "Run history" })).toBeVisible();
  });

  it("an upstream HEAD failure shows its code", async () => {
    r.resolveHead.mockRejectedValue(new UpstreamError("UPSTREAM_RATE_LIMITED", 429));
    await renderPage();
    expect(within(panel("guide")).getByRole("alert")).toHaveTextContent("UPSTREAM_RATE_LIMITED");
  });

  it("an unknown failure never leaks its message", async () => {
    r.resolveHead.mockRejectedValue(new Error("ghs_LEAKED_TOKEN"));
    const { container } = await renderPage();
    expect(within(panel("guide")).getByRole("alert")).toHaveTextContent("KNOWLEDGE_INTERNAL");
    expect(container.innerHTML).not.toContain("ghs_LEAKED_TOKEN");
  });

  it("a guide folder with no commit → Field guide not-present naming index.html; Graph stays pending", async () => {
    r.staleness.mockRejectedValue(new NotPresentError());
    await renderPage();
    const guide = within(panel("guide")).getByRole("status");
    expect(guide).toHaveAttribute("data-variant", "not-present");
    expect(guide).toHaveTextContent("docs/field-guide/index.html");
    expect(within(panel("graph")).getByRole("status", { hidden: true })).toHaveAttribute(
      "data-variant",
      "pending",
    );
  });

  it("a staleness upstream failure → Field guide error; Graph stays pending", async () => {
    r.staleness.mockRejectedValue(new UpstreamError("UPSTREAM_SERVER", 502));
    await renderPage();
    expect(within(panel("guide")).getByRole("alert")).toHaveTextContent("UPSTREAM_SERVER");
    expect(within(panel("graph")).getByRole("status", { hidden: true })).toHaveAttribute(
      "data-variant",
      "pending",
    );
  });
});

describe("header (TC-225-15)", () => {
  it("renders the breadcrumb Repositories / {full_name}", async () => {
    await renderPage();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumbs.textContent?.replace(/\s+/g, " ").trim()).toBe("Repositories / acme/widgets");
    expect(within(crumbs).getByRole("link", { name: "Repositories" })).toHaveAttribute(
      "href",
      "/repositories",
    );
    expect(within(crumbs).getByText("acme/widgets")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { level: 1, name: "acme/widgets" })).toBeInTheDocument();
  });
});

describe("disabled repositories render normally (TC-225-24)", () => {
  it("is_enabled = false and not archived → header, three tabs and every read", async () => {
    q.getRepositoryById.mockResolvedValue(repository({ is_enabled: false }));
    await renderPage(ID, { tab: "activity" });
    expect(screen.getByRole("heading", { level: 1, name: "acme/widgets" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(r.resolveHead).toHaveBeenCalledTimes(1);
    expect(r.staleness).toHaveBeenCalledTimes(1);
    expect(q.getFilteredRuns).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/disabled/i)).toBeInTheDocument();
  });
});

// ------------------------------------------------------------- TC-225-19

const SENTINEL_TOKEN = "ghs_SENTINELTOKEN0123456789abcdefABCDEF";
const SENTINEL_ARN = "arn:aws:secretsmanager:us-east-1:000000000000:secret:SENTINEL-KEY";
const SENTINEL_INSTALLATION = "sentinel-installation-7f3a";

/** Every prop value the page passes down, serialised (functions and React internals skipped). */
function serialiseProps(node: unknown, seen = new Set<unknown>()): string {
  if (node === null || typeof node !== "object") return JSON.stringify(node) ?? "";
  if (seen.has(node)) return "";
  seen.add(node);
  if (Array.isArray(node)) return node.map((n) => serialiseProps(n, seen)).join(",");
  const out: string[] = [];
  const record = node as Record<string, unknown>;
  const source = "props" in record && "$$typeof" in record ? { props: record.props } : record;
  for (const [key, value] of Object.entries(source)) {
    if (key.startsWith("_") || typeof value === "function") continue;
    out.push(`${key}:${serialiseProps(value, seen)}`);
  }
  return out.join(",");
}

describe("no secret reaches the HTML or the props (TC-225-19)", () => {
  it("keeps the token, the key ARN and the installation id out", async () => {
    q.getRepositoryById.mockResolvedValue(
      repository({
        installation_id: SENTINEL_INSTALLATION,
        metadata: { token: SENTINEL_TOKEN, arn: SENTINEL_ARN },
      }),
    );
    q.getFilteredRuns.mockResolvedValue({
      rows: [
        run({
          installation_id: SENTINEL_INSTALLATION,
          params: { token: SENTINEL_TOKEN },
          result: { arn: SENTINEL_ARN },
        }),
      ],
      totalCount: 1,
    });
    r.staleness.mockResolvedValue({ ...STALENESS, token: SENTINEL_TOKEN, arn: SENTINEL_ARN });

    for (const tab of ["guide", "graph", "activity"]) {
      const ui = await page(ID, { tab });
      const html = renderToStaticMarkup(ui);
      const props = serialiseProps(ui);
      for (const sentinel of [SENTINEL_TOKEN, SENTINEL_ARN, SENTINEL_INSTALLATION]) {
        expect(html, `${tab} html`).not.toContain(sentinel);
        expect(props, `${tab} props`).not.toContain(sentinel);
      }
    }
  });
});

/**
 * Security-negative category (qa-engineer completion gate, #519). The id is
 * attacker-controlled path input, `?tab=` is attacker-controlled query input,
 * and the repository name, default branch, run branch and PR URL are stored
 * values that can carry markup. None of them may become markup, a script URL
 * or a database read.
 */
describe("security-negative: id, ?tab=, and stored values (qa gate)", () => {
  const PAYLOAD_NAME = 'acme/<img src=x onerror="alert(1)">';
  const PAYLOAD_BRANCH = "<script>alert(1)</script>";
  const PAYLOAD_RUN_BRANCH = '"><svg onload=alert(1)>';

  it.each([
    `${ID}\n`,
    ` ${ID}`,
    `${ID}%00`,
    `${ID}%2f..%2f`,
    "' OR '1'='1",
    `${ID.slice(0, 35)}g`,
    `{${ID}}`,
  ])("rejects the injected id %j before any I/O", async (id) => {
    await expect(page(id)).rejects.toThrow(NOT_FOUND);
    expect(q.getRepositoryById).not.toHaveBeenCalled();
    expect(r.resolveHead).not.toHaveBeenCalled();
    expect(q.getFilteredRuns).not.toHaveBeenCalled();
  });

  it("renders a markup-bearing repository name and default branch as text, never as elements", async () => {
    q.getRepositoryById.mockResolvedValue(
      repository({ full_name: PAYLOAD_NAME, default_branch: PAYLOAD_BRANCH }),
    );
    q.getFilteredRuns.mockResolvedValue({ rows: [], totalCount: 0 });
    const ui = await page(ID, { tab: "activity" });
    const html = renderToStaticMarkup(ui);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;img src=x onerror=");
    render(ui);
    expect(document.querySelector("script, img, [onerror], [onload]")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(PAYLOAD_NAME);
    expect(
      Array.from(document.querySelectorAll("p")).some((p) =>
        (p.textContent ?? "").includes(`default branch ${PAYLOAD_BRANCH}`),
      ),
    ).toBe(true);
    // The empty state names the repository too; still text.
    expect(
      within(panel("activity")).getByText(/once any agent is invoked against/).textContent,
    ).toContain(PAYLOAD_NAME);
  });

  it("renders a markup-bearing run branch as text", async () => {
    q.getFilteredRuns.mockResolvedValue({
      rows: [run({ params: { branch: PAYLOAD_RUN_BRANCH } })],
      totalCount: 1,
    });
    const ui = await page(ID, { tab: "activity" });
    expect(renderToStaticMarkup(ui)).not.toContain("<svg onload");
    render(ui);
    expect(document.querySelector("[onload], [onerror], script")).toBeNull();
    expect(
      within(panel("activity")).getByText(PAYLOAD_RUN_BRANCH, { exact: false }),
    ).toBeInTheDocument();
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "http://evil.example/pr/1",
  ])("a stored PR URL %j never becomes a link on the activity tab", async (url) => {
    q.getPullRequestArtifactsForRuns.mockResolvedValue({ [run().id]: { url } });
    render(await page(ID, { tab: "activity" }));
    const anchors = Array.from(panel("activity").querySelectorAll("a"));
    for (const a of anchors) {
      expect(a.getAttribute("href") ?? "").not.toBe(url);
      expect((a.getAttribute("href") ?? "").toLowerCase()).not.toMatch(/^\s*(javascript|data):/);
    }
  });

  it("a safe https PR URL is linked with target=_blank and rel noopener noreferrer", async () => {
    const url = "https://github.com/acme/widgets/pull/7";
    q.getPullRequestArtifactsForRuns.mockResolvedValue({ [run().id]: { url } });
    render(await page(ID, { tab: "activity" }));
    const link = within(panel("activity")).getByRole("link", { name: "PR" });
    expect(link).toHaveAttribute("href", url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")?.split(/\s+/)).toEqual(
      expect.arrayContaining(["noopener", "noreferrer"]),
    );
  });

  it.each(['"><script>alert(1)</script>', "javascript:alert(1)", "guide\u0000", "activity "])(
    "an injected ?tab=%j selects guide and is never echoed into the HTML",
    async (tab) => {
      const ui = await page(ID, { tab });
      const html = renderToStaticMarkup(ui);
      expect(html).not.toContain("<script");
      if (tab.length > 9) expect(html).not.toContain(tab);
      render(ui);
      expect(screen.getByRole("tab", { name: "Field guide" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    },
  );

  it("a queued run with no start or finish time renders without throwing", async () => {
    q.getFilteredRuns.mockResolvedValue({
      rows: [
        run({
          status: "queued",
          effective_status: "queued",
          started_at: null,
          finished_at: null,
          duration_ms: null,
          outcome: null,
          params: null,
        }),
      ],
      totalCount: 1,
    });
    render(await page(ID, { tab: "activity" }));
    expect(within(panel("activity")).getAllByRole("row")).toHaveLength(2);
  });
});
