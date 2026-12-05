import { expect, test, type Page, type Response } from "@playwright/test";

import { cleanupFixtureRepos, seedFixtureRepo } from "./fixtures/repo-knowledge-seed";
import { resetRuns, seedRun } from "./fixtures/seed";
import { healStub } from "./github-stub";

/**
 * S-229 (#523) — the repository page across its three tabs against the GitHub
 * stub (test plan §4.14; PRD AC-1, AC-13; D-35, D-40). Titles start with `RKV`.
 *
 *   RKV AC-1   Repositories → repository: three tabs; Agent activity lists
 *              exactly that repository's runs (TC-229-03).
 *   RKV AC-13  at 1,024 px nothing scrolls sideways; the frame takes the content
 *              width; the graph side column sits beside the canvas; the filter
 *              popover and the "no results" note stay inside the viewport;
 *              focus is visible on real Tab traversal (TC-229-19).
 *   RKV D-40   no graph request, no frame and no field-guide request until each
 *              tab is shown; one graph request per page view; the sigma chunk
 *              loads only after the switch (TC-229-31, TC-229-20).
 */

/** Marker strings that survive minification (same as bundle-graph-split.test.ts). */
const SIGMA_MARKER = "Sigma: Container has no";

function tab(page: Page, name: string) {
  return page.getByRole("tab", { name });
}

async function noSidewaysScroll(page: Page, label: string) {
  const o = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(o.scrollWidth, label).toBeLessThanOrEqual(o.clientWidth);
}

test.describe("RKV repository page — S-229", () => {
  test.beforeEach(async () => {
    await healStub();
    await resetRuns();
  });

  test.afterAll(async () => {
    await resetRuns();
    await cleanupFixtureRepos();
  });

  test("RKV AC-1 three tabs and this repository's runs only (TC-229-03)", async ({ page }) => {
    const a = await seedFixtureRepo("guide");
    const b = await seedFixtureRepo("bare");
    const runs = [] as string[];
    for (const repositoryId of [a.id, a.id, b.id]) {
      runs.push(
        await seedRun({
          status: "succeeded",
          outcome: "no_vulnerabilities",
          startedAgoSecs: 300,
          finishedAgoSecs: 120,
          repositoryId,
        }),
      );
    }

    await page.goto("/repositories");
    await page.getByRole("link", { name: a.fullName }).click();
    await expect(page).toHaveURL(new RegExp(`/repositories/${a.id}$`));
    await expect(page.getByRole("tab")).toHaveCount(3);
    await expect(tab(page, "Field guide")).toHaveAttribute("aria-selected", "true");

    await tab(page, "Agent activity").click();
    const table = page.getByRole("table", { name: "Run history" });
    await expect(table.getByRole("row")).toHaveCount(3);
    const hrefs = await table
      .getByRole("link")
      .evaluateAll((links) => links.map((l) => l.getAttribute("href") ?? ""));
    for (const id of runs.slice(0, 2)) expect(hrefs.some((h) => h.includes(id))).toBe(true);
    expect(hrefs.some((h) => h.includes(runs[2]!))).toBe(false);
    await expect(
      page.getByText("Workflow telemetry — not yet collected. Planned in a separate PRD."),
    ).toBeVisible();
  });

  test("RKV AC-13 at 1,024 px: no sideways scroll, frame width, side column, popovers, focus (TC-229-19)", async ({
    page,
  }, testInfo) => {
    const repo = await seedFixtureRepo("guide");
    await seedRun({
      status: "succeeded",
      outcome: "no_vulnerabilities",
      startedAgoSecs: 300,
      finishedAgoSecs: 120,
      repositoryId: repo.id,
    });
    await page.setViewportSize({ width: 1024, height: 768 });

    // Field guide: the frame takes the content width.
    await page.goto(`/repositories/${repo.id}?tab=guide`);
    const panel = page.locator("#repository-panel-guide");
    const frame = panel.locator("iframe");
    await expect(frame).toBeVisible();
    await noSidewaysScroll(page, "guide");
    const [panelBox, frameBox] = [await panel.boundingBox(), await frame.boundingBox()];
    expect(frameBox!.width).toBeGreaterThanOrEqual(panelBox!.width - 4);
    expect(frameBox!.x + frameBox!.width).toBeLessThanOrEqual(1024);

    // Graph: side column beside the canvas.
    await tab(page, "Dependency graph").click();
    const viewer = page.getByRole("region", { name: "Dependency graph" });
    await expect(viewer).toBeVisible({ timeout: 20_000 });
    await noSidewaysScroll(page, "graph");
    const canvasBox = await page.getByTestId("graph-canvas").boundingBox();
    const sideBox = await viewer.getByRole("region", { name: "Graph report" }).boundingBox();
    expect(sideBox!.x).toBeGreaterThanOrEqual(canvasBox!.x + canvasBox!.width);
    expect(sideBox!.x + sideBox!.width).toBeLessThanOrEqual(1024);
    expect(sideBox!.y).toBeLessThan(canvasBox!.y + canvasBox!.height);
    expect(sideBox!.y + sideBox!.height).toBeGreaterThan(canvasBox!.y);

    // The filter popover (.multiOptions) opens inside the viewport.
    await viewer.locator("summary", { hasText: /^File type/ }).click();
    const options = viewer.locator("fieldset", {
      has: page.locator("legend", { hasText: "File type" }),
    });
    await expect(options).toBeVisible();
    const optBox = await options.boundingBox();
    expect(optBox!.x).toBeGreaterThanOrEqual(0);
    expect(optBox!.x + optBox!.width).toBeLessThanOrEqual(1024);
    await noSidewaysScroll(page, "file-type popover");
    await viewer.locator("summary", { hasText: /^File type/ }).click();

    // The "no results" note (.noResults) stays inside the viewport.
    const search = viewer.getByRole("combobox", { name: "Search nodes" });
    await search.fill("zz-no-such-node-qq");
    const none = viewer.getByText("No matching nodes.");
    await expect(none).toBeVisible();
    const noneBox = await none.boundingBox();
    expect(noneBox!.x + noneBox!.width).toBeLessThanOrEqual(1024);
    await noSidewaysScroll(page, "no-results");
    await search.fill("");

    // Real Tab traversal from the search field: each stop shows a focus ring.
    await search.focus();
    const stops: { name: string; outline: string }[] = [];
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      stops.push(
        await page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          const s = getComputedStyle(el);
          return {
            name: `${el.tagName.toLowerCase()}:${(el.getAttribute("role") ?? "") || (el.textContent ?? "").trim().slice(0, 30)}`,
            outline: `${s.outlineStyle} ${s.outlineWidth}`,
          };
        }),
      );
    }
    await testInfo.attach("tab-stops.json", {
      body: JSON.stringify(stops, null, 2),
      contentType: "application/json",
    });
    expect(stops[0]!.name).toMatch(/^summary:File type/);
    expect(stops[1]!.name).toMatch(/^summary:Relation/);
    expect(stops.some((s) => s.name === "button:switch")).toBe(true);
    for (const stop of stops.slice(0, 2)) {
      expect(stop.outline, stop.name).not.toMatch(/^none|\b0px$/);
    }

    // Agent activity.
    await tab(page, "Agent activity").click();
    await expect(page.getByRole("table", { name: "Run history" })).toBeVisible();
    await noSidewaysScroll(page, "activity");
  });

  test("RKV D-40 nothing loads for a tab until it is shown (TC-229-31, TC-229-20)", async ({
    page,
  }) => {
    const repo = await seedFixtureRepo("guide");
    const graphRequests: string[] = [];
    const guideRequests: string[] = [];
    const scripts: Response[] = [];
    page.on("request", (r) => {
      const url = r.url();
      if (url.includes(`/api/repositories/${repo.id}/graph/`)) graphRequests.push(url);
      if (url.includes(`/api/repositories/${repo.id}/field-guide/`)) guideRequests.push(url);
    });
    page.on("response", (r) => {
      if (r.request().resourceType() === "script") scripts.push(r);
    });
    const sigmaLoaded = async (list: Response[]) => {
      for (const r of list) {
        const body = await r.text().catch(() => "");
        if (body.includes(SIGMA_MARKER)) return true;
      }
      return false;
    };

    await page.goto(`/repositories/${repo.id}?tab=activity`);
    await page.waitForLoadState("networkidle");
    expect(graphRequests).toEqual([]);
    expect(guideRequests).toEqual([]);
    await expect(page.locator("iframe")).toHaveCount(0);
    const before = scripts.length;
    expect(await sigmaLoaded(scripts), "sigma before the Graph tab").toBe(false);

    const graphAnswer = page.waitForResponse((r) =>
      r.url().includes(`/api/repositories/${repo.id}/graph/`),
    );
    await tab(page, "Dependency graph").click();
    expect((await graphAnswer).status()).toBe(200);
    await expect(page.getByRole("region", { name: "Dependency graph" })).toBeVisible({
      timeout: 20_000,
    });
    await expect.poll(() => sigmaLoaded(scripts.slice(before))).toBe(true);
    expect(graphRequests).toHaveLength(1);
    expect(guideRequests).toEqual([]);

    await tab(page, "Agent activity").click();
    await tab(page, "Dependency graph").click();
    await expect(page.getByRole("region", { name: "Dependency graph" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(graphRequests, "returning to the tab makes no second request").toHaveLength(1);
    expect(guideRequests).toEqual([]);
    await expect(page.locator("iframe")).toHaveCount(0);

    await tab(page, "Field guide").click();
    await expect(page.locator("#repository-panel-guide iframe")).toBeVisible();
    await expect.poll(() => guideRequests.length).toBeGreaterThan(0);
    expect(guideRequests[0]).toMatch(/\/~cap\.\d+\.[A-Za-z0-9_-]{43}\/index\.html$/);
  });
});
