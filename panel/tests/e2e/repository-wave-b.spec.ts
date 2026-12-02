import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

import { resetRuns, seedRun, withDb } from "./fixtures/seed";

/**
 * Wave B E2E for the repository page (S-225 / #519, task 7.8a; DF-23, D-35).
 *
 * Runs against the real panel (`next build && next start`) and the real local
 * Supabase stack, signed in through the shared operator session. No GitHub
 * stub: every scenario either never reaches GitHub (404s, the graph route's
 * own id check) or expects the credential-failure state, because the Wave B
 * `webServer` env has fixed fake AWS credentials and no Secrets Manager fake
 * (E2E-B-06; S-229 changes that precondition).
 *
 *   E2E-B-03  Repositories list → repository → Agent activity: three tabs,
 *             only that repository's runs, the telemetry card.
 *   E2E-B-05  At the panel's 1,024 px minimum (D-35, not 390 px): no page
 *             scrolls sideways on any tab.
 *   E2E-B-06  No usable AWS credentials: Field guide and Graph show the
 *             retryable error with a code; Agent activity works; no 500.
 *   E2E-B-07  Non-UUID, unknown and archived ids → HTTP 404 and the not-found
 *             page; the archived row's name is not in the HTML.
 *   E2E-B-08  Tab URL state: click, reload, unknown value.
 *   E2E-B-09  A disabled (not archived) repository renders with its runs.
 *   F-08      (S-224 audit) The real graph route wiring answers a signed-in
 *             request for an unknown repository with 404 GRAPH_NOT_FOUND and
 *             `Cache-Control: no-store`.
 */

interface Repo {
  id: string;
  fullName: string;
}

const created: string[] = [];

async function insertRepository(opts: {
  fullName: string;
  isEnabled?: boolean;
  archived?: boolean;
}): Promise<Repo> {
  const id = randomUUID();
  await withDb(async (c) => {
    await c.query(
      `insert into repositories (id, installation_id, full_name, default_branch, is_enabled, archived_at)
       values ($1, (select id from github_installations order by created_at limit 1), $2, 'main', $3,
               case when $4::boolean then now() else null end)`,
      [id, opts.fullName, opts.isEnabled ?? true, opts.archived ?? false],
    );
  });
  created.push(id);
  return { id, fullName: opts.fullName };
}

async function seededRepositories(): Promise<[Repo, Repo]> {
  return withDb(async (c) => {
    const res = await c.query<{ id: string; full_name: string }>(
      `select id, full_name from repositories
        where is_enabled = true and archived_at is null and full_name like 'llipe/%'
        order by full_name limit 2`,
    );
    if (res.rowCount !== 2) throw new Error("seed fixture: expected two seeded repositories");
    return [
      { id: res.rows[0]!.id, fullName: res.rows[0]!.full_name },
      { id: res.rows[1]!.id, fullName: res.rows[1]!.full_name },
    ];
  });
}

async function seedSucceeded(repositoryId: string): Promise<string> {
  return seedRun({
    status: "succeeded",
    outcome: "no_vulnerabilities",
    startedAgoSecs: 300,
    finishedAgoSecs: 120,
    repositoryId,
  });
}

function tab(page: Page, name: string) {
  return page.getByRole("tab", { name });
}

test.describe("repository page — Wave B", () => {
  test.beforeEach(async () => {
    await resetRuns();
  });

  test.afterAll(async () => {
    await resetRuns();
    await withDb(async (c) => {
      for (const id of created) await c.query(`delete from repositories where id = $1`, [id]);
    });
  });

  test("E2E-B-03 — Repositories → repository → Agent activity lists only its runs", async ({
    page,
  }) => {
    const [a, b] = await seededRepositories();
    await seedSucceeded(a.id);
    await seedSucceeded(a.id);
    await seedSucceeded(b.id);

    await page.goto("/repositories");
    await page.getByRole("link", { name: a.fullName }).click();
    await expect(page).toHaveURL(new RegExp(`/repositories/${a.id}$`));
    await expect(page.getByRole("heading", { level: 1, name: a.fullName })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(3);

    await tab(page, "Agent activity").click();
    const table = page.getByRole("table", { name: "Run history" });
    await expect(table).toBeVisible();
    // Header row + A's two runs; B's run is not listed.
    await expect(table.getByRole("row")).toHaveCount(3);
    await expect(table.getByText(b.fullName)).toHaveCount(0);
    await expect(
      page.getByText("Workflow telemetry — not yet collected. Planned in a separate PRD."),
    ).toBeVisible();
  });

  test("E2E-B-05 — at 1,024 px nothing scrolls the page sideways on any tab (D-35)", async ({
    page,
  }) => {
    const [a] = await seededRepositories();
    await seedSucceeded(a.id);
    await page.setViewportSize({ width: 1024, height: 768 });
    for (const t of ["guide", "graph", "activity"]) {
      await page.goto(`/repositories/${a.id}?tab=${t}`);
      await expect(page.getByRole("tablist")).toBeVisible();
      const overflow = await page.evaluate(() => {
        const doc = document.documentElement;
        return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth };
      });
      expect(overflow.scrollWidth, `tab=${t}`).toBeLessThanOrEqual(overflow.clientWidth);
    }
  });

  test("E2E-B-06 — without usable AWS credentials the artifact tabs show a retryable error", async ({
    page,
  }) => {
    const [a] = await seededRepositories();
    await seedSucceeded(a.id);

    const response = await page.goto(`/repositories/${a.id}?tab=guide`);
    expect(response?.status()).toBe(200);
    const guideError = page.locator("#repository-panel-guide").getByRole("alert");
    await expect(guideError).toBeVisible();
    await expect(guideError.getByRole("button", { name: /retry/i })).toBeVisible();
    await expect(guideError.locator("small")).toHaveText(/^[A-Z_]+$/);

    await tab(page, "Dependency graph").click();
    await expect(page.locator("#repository-panel-graph").getByRole("alert")).toBeVisible();

    await tab(page, "Agent activity").click();
    await expect(page.getByRole("table", { name: "Run history" })).toBeVisible();
  });

  test("E2E-B-07 — non-UUID, unknown and archived ids answer 404", async ({ page }) => {
    const archived = await insertRepository({
      fullName: `e2e/archived-${randomUUID().slice(0, 8)}`,
      archived: true,
    });
    for (const id of ["abc", randomUUID(), archived.id]) {
      const response = await page.goto(`/repositories/${id}`);
      expect(response?.status(), id).toBe(404);
      await expect(page.getByText(/could not be found|404/i).first()).toBeVisible();
      expect(await page.content()).not.toContain(archived.fullName);
    }
  });

  test("E2E-B-08 — the tab lives in ?tab= and survives a reload", async ({ page }) => {
    const [a] = await seededRepositories();
    await page.goto(`/repositories/${a.id}`);
    await expect(tab(page, "Field guide")).toHaveAttribute("aria-selected", "true");

    await tab(page, "Dependency graph").click();
    await expect(page).toHaveURL(/\?tab=graph$/);
    await tab(page, "Agent activity").click();
    await expect(page).toHaveURL(/\?tab=activity$/);

    await page.reload();
    await expect(tab(page, "Agent activity")).toHaveAttribute("aria-selected", "true");

    await page.goto(`/repositories/${a.id}?tab=foo`);
    await expect(tab(page, "Field guide")).toHaveAttribute("aria-selected", "true");
  });

  test("E2E-B-09 — a disabled repository that is not archived renders with its runs", async ({
    page,
  }) => {
    const disabled = await insertRepository({
      fullName: `e2e/disabled-${randomUUID().slice(0, 8)}`,
      isEnabled: false,
    });
    await seedSucceeded(disabled.id);

    const response = await page.goto(`/repositories/${disabled.id}?tab=activity`);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("tab")).toHaveCount(3);
    await expect(page.getByRole("table", { name: "Run history" }).getByRole("row")).toHaveCount(2);
  });

  test("F-08 — the graph route answers an unknown repository with 404 GRAPH_NOT_FOUND, no-store", async ({
    page,
  }) => {
    const response = await page.request.get(
      `/api/repositories/${randomUUID()}/graph/${"a".repeat(40)}`,
    );
    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ code: "GRAPH_NOT_FOUND" });
    expect(response.headers()["cache-control"]).toBe("no-store");
  });
});
