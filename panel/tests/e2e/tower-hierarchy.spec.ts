import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { OPERATOR_STORAGE_STATE } from "./fixtures/storage";
import { resetTowerRepositories, retimedPush, seedTowerToken } from "./fixtures/tower-seed";

/**
 * E2E — the `/tower` hierarchy (S-230, #498) against the production build and
 * the real local Supabase stack. The repository is seeded by pushing the
 * contract fixture `valid-snapshot-hierarchy.json` through
 * `POST /api/tower/ingest`, re-timed to now (verifier A-58; the fixture's
 * literal 2026-11-26 `sent_at` is refused after the 30-day replay window).
 * Nothing in the tower tables is written by SQL except the repository and its
 * token, as `tower-ingest-smoke.spec.ts` stores one; no case asserts on a
 * table. Server Action bodies are read on the Node side (`page.route` +
 * `route.fetch`), never through CDP (the Wave A SC-01 lesson).
 *
 * Traceability (test plan `workstream/test-plan-control-tower-wave-b.md` v1.1 §3.2, §5):
 * | Case  | What                                                              | AC                       |
 * | ----- | ----------------------------------------------------------------- | ------------------------ |
 * | SC-09 | the block's counts and last report; Enter expands it to its PRDs  | S-230-AC-1, AC-9         |
 * | SC-10 | a done wave: Ship passed, Audit not reported                      | S-230-AC-3, AC-10        |
 * | SC-11 | coverage skipped with its reason; seven steps with no wave        | S-230-AC-4, AC-11, AC-12 |
 * | SC-12 | the open rows survive a reload, history moves and a new context   | S-230-AC-7               |
 * | SC-13 | the first HTML holds the open tree; no tree request before input  | S-230-AC-9               |
 * | SC-14 | hide a wave; it stays hidden across a push; show hidden; unhide   | S-230-AC-10, D-85        |
 * | SN-18 | the hide action replayed with no session is refused               | S-230-AC-10, S-230-CF-2  |
 * | SN-23 | a markup title is text; a `javascript:` pull request is no link   | S-230-AC-8               |
 */

const NAME = "e2e/hier";
const FIXTURE = "valid-snapshot-hierarchy.json";

async function seed(request: APIRequestContext): Promise<{ id: string; token: string }> {
  const repo = await seedTowerToken(NAME);
  await push(request, repo.token);
  return repo;
}

async function push(request: APIRequestContext, token: string): Promise<void> {
  const res = await request.post("/api/tower/ingest", {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    data: retimedPush(FIXTURE, NAME),
  });
  expect(res.status(), await res.text()).toBe(202);
}

const block = (page: Page) => page.getByRole("article", { name: NAME });
const toggle = (page: Page, name: string | RegExp) =>
  block(page).getByRole("button", { name, exact: typeof name === "string" });

/** Expand a row by its disclosure, unless it is open already. */
async function open(page: Page, name: string | RegExp) {
  const b = toggle(page, name);
  if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
  await expect(b).toHaveAttribute("aria-expanded", "true");
}

/** Capture every Server Action response to `/tower` on the Node side. */
async function captureActions(page: Page): Promise<string[]> {
  const bodies: string[] = [];
  await page.route(
    (url) => url.pathname === "/tower",
    async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
      const resp = await route.fetch();
      const body = await resp.text();
      bodies.push(body);
      const headers = Object.fromEntries(
        Object.entries(resp.headers()).filter(
          ([k]) => k !== "content-encoding" && k !== "content-length",
        ),
      );
      await route.fulfill({ status: resp.status(), headers, body });
    },
  );
  return bodies;
}

/** The tree as the read endpoint returns it to the logged-in operator. */
async function treeOf(request: APIRequestContext, showHidden: boolean) {
  const res = await request.get(
    `/api/tower/repositories/${NAME}?scope=recent&show_hidden=${showHidden}`,
  );
  expect(res.status()).toBe(200);
  return (await res.json()).repository as {
    issue_count: number;
    prds: { slug: string; waves: { key: string; hidden: boolean }[] }[];
  };
}

test.describe("tower — the hierarchy (S-230)", () => {
  test.beforeEach(async () => {
    await resetTowerRepositories();
  });
  test.afterAll(async () => {
    await resetTowerRepositories();
  });

  test("SC-09, SC-10, SC-11: counts, the PRDs, a done wave and the issue steps", async ({
    page,
    request,
  }) => {
    await seed(request);
    await page.goto("/tower");
    const b = block(page);
    await expect(b.getByTestId("prd-count")).toHaveText("2 PRDs");
    await expect(b.getByTestId("issue-count")).toHaveText("5 issues");
    await expect(b.getByTestId("last-reported")).toBeVisible();

    // SC-09: expand with the keyboard.
    const repo = toggle(page, NAME);
    await expect(repo).toHaveAttribute("aria-expanded", "false");
    await repo.focus();
    await page.keyboard.press("Enter");
    await expect(repo).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(page, "Ops console")).toBeVisible();
    await expect(toggle(page, "Docs refresh")).toBeVisible();

    // SC-10: the done PRD's wave: Ship passed, Audit not reported.
    await open(page, "Docs refresh");
    const wave = b.getByTestId("wave-docs-refresh-Wave 1");
    await expect(wave.getByRole("group", { name: /^Ship, passed, observed / })).toBeVisible();
    await expect(wave.getByRole("group", { name: "Audit, not reported" })).toBeVisible();

    // SC-11: coverage skipped with its reason; seven steps for the no-wave issue.
    await open(page, "Ops console");
    await open(page, "Wave A — Read-only");
    const i912 = b.getByTestId("issue-912");
    await expect(i912.getByRole("group", { name: /^Coverage gate, skipped/ })).toContainText(
      "docs-only change",
    );
    await expect(i912.locator('[data-detail="coverage_gate"]')).toContainText("SKIPPED");
    await expect(i912.locator('[data-detail="build"]')).toHaveText("3/7");
    await open(page, /^No wave/);
    const steps = b.getByTestId("issue-917").getByRole("list", { name: "Issue #917 steps" });
    await expect(steps.getByRole("group")).toHaveCount(7);
    await expect(steps.getByRole("group").last()).toHaveAttribute(
      "aria-label",
      /^Merged and Shipped, /,
    );
    // The "No PRD" group follows the PRDs.
    await expect(b.getByTestId("group-no-prd")).toBeVisible();
  });

  test("SC-12: the open rows are kept in the URL", async ({ page, request, browser }) => {
    await seed(request);
    await page.goto("/tower");
    await open(page, NAME);
    await open(page, "Ops console");
    await open(page, "Wave A — Read-only");
    await expect(page).toHaveURL(/open=/);
    const url = page.url();
    const expectOpen = async (p: Page) => {
      await expect(toggle(p, NAME)).toHaveAttribute("aria-expanded", "true");
      await expect(toggle(p, "Ops console")).toHaveAttribute("aria-expanded", "true");
      await expect(toggle(p, "Wave A — Read-only")).toHaveAttribute("aria-expanded", "true");
      await expect(block(p).getByTestId("issue-912")).toBeVisible();
    };

    await page.reload();
    await expectOpen(page);

    await page.goto("/webhooks");
    await page.goBack();
    await expect(page).toHaveURL(url);
    await expectOpen(page);
    await page.goForward();
    await page.goBack();
    await expectOpen(page);

    const ctx = await browser.newContext({ storageState: OPERATOR_STORAGE_STATE });
    try {
      const other = await ctx.newPage();
      await other.goto(url);
      await expectOpen(other);
    } finally {
      await ctx.close();
    }
  });

  test("SC-13: the first HTML holds the open tree; no tree request before interaction", async ({
    page,
    request,
  }) => {
    await seed(request);
    // Open the tree once to learn its URL, then load that URL fresh.
    await page.goto("/tower");
    await open(page, NAME);
    await open(page, "Ops console");
    await open(page, "Wave A — Read-only");
    const url = page.url();

    // The document, read on the Node side with the operator's session.
    const html = await (await page.request.get(url)).text();
    expect(html).toContain("Run list with filters");
    expect(html).toContain("Wave A — Read-only");

    const treeRequests: string[] = [];
    page.on("request", (r) => {
      if (/\/api\/tower\/repositories\//.test(r.url())) treeRequests.push(r.url());
    });
    await page.goto(url);
    await expect(block(page).getByTestId("issue-912")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(treeRequests).toEqual([]);
  });

  test("SC-14: hide a wave; it stays hidden across a push and a reload; show hidden; unhide", async ({
    page,
    request,
  }) => {
    const repo = await seed(request);
    const dialogs: string[] = [];
    page.on("dialog", (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    const actions = await captureActions(page);
    await page.goto("/tower");
    await open(page, NAME);
    await open(page, "Ops console");
    const ops = block(page).getByTestId("prd-ops-console");
    await expect(ops).toContainText("1 of 3 issues shipped");
    await expect(block(page).getByTestId("issue-count")).toHaveText("5 issues");

    // Hide Wave A: no confirmation; the wave and its two issues leave the
    // tree and every count.
    await block(page).getByRole("button", { name: "Hide wave Wave A of PRD ops-console" }).click();
    await expect(block(page).getByTestId("wave-ops-console-Wave A")).toHaveCount(0);
    await expect(ops).toContainText("1 of 1 issues shipped");
    await expect(block(page).getByTestId("issue-count")).toHaveText("3 issues");
    expect(dialogs).toEqual([]);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toContain('"ok":true');

    // A newer snapshot naming the wave does not unhide it (D-58, D-60).
    await push(request, repo.token);
    await page.reload();
    await expect(toggle(page, "Ops console")).toHaveAttribute("aria-expanded", "true");
    await expect(block(page).getByTestId("wave-ops-console-Wave A")).toHaveCount(0);
    expect(
      (await treeOf(page.request, false)).prds
        .find((p) => p.slug === "ops-console")!
        .waves.map((w) => w.key),
    ).not.toContain("Wave A");

    // Show hidden: the wave is back, marked, and the choice is in the URL.
    const show = block(page).getByRole("button", { name: "Show hidden" });
    await show.click();
    await expect(show).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/show_hidden=e2e%2Fhier/);
    const hiddenWave = block(page).getByTestId("wave-ops-console-Wave A");
    await expect(hiddenWave.getByText("hidden", { exact: true })).toBeVisible();
    await page.reload();
    await expect(block(page).getByRole("button", { name: "Show hidden" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(hiddenWave.getByText("hidden", { exact: true })).toBeVisible();

    // Unhide restores it.
    await block(page)
      .getByRole("button", { name: "Unhide wave Wave A of PRD ops-console" })
      .click();
    await expect(hiddenWave.getByText("hidden", { exact: true })).toHaveCount(0);
    await block(page).getByRole("button", { name: "Show hidden" }).click();
    await expect(block(page).getByTestId("wave-ops-console-Wave A")).toBeVisible();
    await expect(block(page).getByTestId("issue-count")).toHaveText("5 issues");
    expect(dialogs).toEqual([]);
  });

  test("SN-18: the hide action replayed with no session is refused", async ({
    page,
    request,
    playwright,
    baseURL,
  }) => {
    await seed(request);
    await page.goto("/tower");
    await open(page, NAME);
    await open(page, "Ops console");
    await open(page, "Wave A — Read-only");

    // Capture the browser's real hide request (its action id and body).
    const [actionReq] = await Promise.all([
      page.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]),
      block(page).getByRole("button", { name: "Hide issue #913" }).click(),
    ]);
    await expect(block(page).getByTestId("issue-913")).toHaveCount(0);
    const headers = { ...actionReq.headers() };
    for (const h of ["cookie", "content-length", "host"]) delete headers[h];
    const body = actionReq.postData() ?? "";
    expect(body).toMatch(/"number":913\b/);
    const hideIssue912 = body.replace(/"number":913\b/g, '"number":912');

    // No session: refused by the gate, and issue 912 stays visible.
    const anon = await playwright.request.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const res = await anon.post("/tower", { headers, data: hideIssue912, maxRedirects: 0 });
      expect([302, 303, 307]).toContain(res.status());
      expect(res.headers()["location"]).toMatch(/\/login/);
    } finally {
      await anon.dispose();
    }
    const visible = await treeOf(page.request, false);
    expect(visible.issue_count).toBe(4);

    // Positive control: the same request with the session hides 912.
    const authed = await page.request.post("/tower", {
      headers,
      data: hideIssue912,
      maxRedirects: 0,
    });
    expect(authed.status()).toBe(200);
    expect((await treeOf(page.request, false)).issue_count).toBe(3);
  });

  test("SN-23: a markup title is text, and a javascript: pull request is no link", async ({
    page,
    request,
  }) => {
    await seed(request);
    const dialogs: string[] = [];
    page.on("dialog", (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    await page.goto("/tower");
    await open(page, NAME);
    await open(page, "Ops console");
    await open(page, "Wave A — Read-only");
    const row = block(page).getByTestId("issue-913");
    await expect(row.getByTestId("issue-name")).toContainText(
      '<img src=x onerror="window.__xss=1"> Schedule detail page',
    );
    await expect(row.locator("img")).toHaveCount(0);
    expect(
      await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss),
    ).toBeUndefined();
    await expect(row).toContainText("#916");
    await expect(row.getByRole("link")).toHaveCount(0);
    // The GitHub pull request of 912 is a link.
    await expect(
      block(page).getByTestId("issue-912").getByRole("link", { name: "#915" }),
    ).toHaveAttribute("href", "https://github.com/llipe/riel/pull/915");
    expect(dialogs).toEqual([]);
  });
});
