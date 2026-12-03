import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import {
  resetTowerRepositories,
  retimedPush,
  seedTowerToken,
  towerBackdateLastAccepted,
  towerEventPush,
  towerSnapshot,
  towerTimeAgo,
} from "./fixtures/tower-seed";

/**
 * E2E — the consolidated Wave B scenario (S-234, #502; test plan
 * `workstream/test-plan-control-tower-wave-b.md` §3.6 SC-31). One seeded
 * scenario, one test, retries 0 (the config), walks every Wave B acceptance
 * criterion the page can prove, in order, against the production build, the
 * real local Supabase stack and its Realtime service:
 *
 * | Step | What                                                                    | PRD AC |
 * | ---- | ----------------------------------------------------------------------- | ------ |
 * | 1    | logged out: `/tower` redirects to `/login`; list, tree and stream 401   | AC-23  |
 * | 2    | with the session: the repository, both PRDs, every wave and issue at    | AC-9   |
 * |      | its level, with the PRD and wave rollups                                |        |
 * | 3    | the Done wave: Ship passed, Audit not reported                          | AC-10  |
 * | 4    | coverage skipped with its reason                                        | AC-11  |
 * | 5    | the no-wave issue has seven steps                                       | AC-12  |
 * | 6    | waiting with no block reads "not reported", never 0                     | AC-14  |
 * | 7    | an event push changes the row with no reload                            | AC-15  |
 * | 8    | the backdated repository is stale, with its data readable               | AC-16  |
 * | 9    | an all-shipped repository quiet for 30 h is not stale                   | AC-17  |
 * | 10   | Recent hides the 15-day issue; Everything shows it with times; counts   | AC-18  |
 *
 * Seeding follows the Wave B rules: every push goes through
 * `POST /api/tower/ingest` with a fresh `sent_at` (verifier A-58; a fixture's
 * literal date is refused after the 30-day replay window), and the one SQL
 * set-up allowed is backdating `last_accepted_at` for the staleness steps.
 * Waits use `[data-tower-live]` or an assertion, never `networkidle` or a
 * fixed sleep (TC-234-02 scans for both).
 *
 * The per-story specs (`tower-hierarchy`, `tower-live`, `tower-stale-scope`,
 * `tower-read-auth`) keep the edge cases; this one proves the criteria hold
 * together on one page with three repositories at once.
 */

const MAIN = "e2e/wb-main";
const STALE = "e2e/wb-stale";
const DONE = "e2e/wb-done";
const FIXTURE = "valid-snapshot-hierarchy.json";
const LIVE = '[data-tower-live="live"]';
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

async function post(
  request: APIRequestContext,
  token: string,
  data: Record<string, unknown>,
): Promise<void> {
  const res = await request.post("/api/tower/ingest", {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    data,
  });
  expect(res.status(), await res.text()).toBe(202);
}

const cell = (agoMs: number) => ({ result: "passed", observed_at: towerTimeAgo(agoMs) });

/** Two issues with no PRD, both shipped: 13 and 15 days ago. */
function doneSnapshot(): Record<string, unknown> {
  return {
    ...towerSnapshot(DONE),
    branch: "main",
    is_default_branch: true,
    issues: [
      {
        number: 2,
        title: "Shipped thirteen days ago",
        steps: { build: cell(14 * DAY), shipped: cell(13 * DAY) },
      },
      {
        number: 3,
        title: "Shipped fifteen days ago",
        steps: { build: cell(16 * DAY), shipped: cell(15 * DAY) },
      },
    ],
  };
}

const block = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
const button = (page: Page, repo: string, name: string | RegExp) =>
  block(page, repo).getByRole("button", { name, exact: typeof name === "string" });

async function open(page: Page, repo: string, name: string | RegExp) {
  const b = button(page, repo, name);
  if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
  await expect(b).toHaveAttribute("aria-expanded", "true");
}

const metric = (page: Page, repo: string, n: number, name: string) =>
  block(page, repo).getByTestId(`issue-${n}`).locator(`[data-metric="${name}"] dd`);

test.describe("tower — the Wave B scenario (S-234)", () => {
  test.beforeEach(async () => {
    await resetTowerRepositories();
  });
  test.afterAll(async () => {
    await resetTowerRepositories();
  });

  test("SC-31: one seeded scenario covers AC-9 to AC-12, AC-14 to AC-18 and AC-23", async ({
    page,
    request,
    playwright,
    baseURL,
    browser,
  }) => {
    test.setTimeout(120_000);

    // Seed: three repositories, every push through the ingest endpoint.
    const main = await seedTowerToken(MAIN);
    await post(request, main.token, retimedPush(FIXTURE, MAIN));
    const stale = await seedTowerToken(STALE);
    await post(request, stale.token, retimedPush(FIXTURE, STALE));
    await towerBackdateLastAccepted(STALE, 25 * HOUR);
    const done = await seedTowerToken(DONE);
    await post(request, done.token, doneSnapshot());
    await towerBackdateLastAccepted(DONE, 30 * HOUR);

    await test.step("1. AC-23: logged out, the page and every read are refused", async () => {
      const anon = await playwright.request.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
      });
      try {
        const pageRes = await anon.get("/tower", { maxRedirects: 0 });
        expect([302, 303, 307, 308]).toContain(pageRes.status());
        expect(pageRes.headers()["location"]).toMatch(/\/login/);
        for (const path of ["/api/tower/repositories", `/api/tower/repositories/${MAIN}`]) {
          const res = await anon.get(path, { maxRedirects: 0 });
          expect(res.status(), path).toBe(401);
          const text = await res.text();
          expect(JSON.parse(text)).toEqual({ error: "UNAUTHORIZED" });
          expect(text).not.toContain(MAIN);
        }
        const stream = await anon.get("/api/tower/stream", {
          maxRedirects: 0,
          headers: { accept: "text/event-stream" },
        });
        expect(stream.status()).toBe(401);
        expect(stream.headers()["content-type"]).toMatch(/^application\/json/);
        expect(await stream.json()).toEqual({ error: "UNAUTHORIZED" });
      } finally {
        await anon.dispose();
      }
      // A browser with no session lands on the login page, not the tower.
      const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      try {
        const anonPage = await ctx.newPage();
        await anonPage.goto("/tower");
        await expect(anonPage).toHaveURL(/\/login/);
        await expect(anonPage.getByRole("article", { name: MAIN, exact: true })).toHaveCount(0);
      } finally {
        await ctx.close();
      }
    });

    await test.step("2. AC-9: the hierarchy at the right levels, with rollups", async () => {
      // The `page` fixture carries the operator session (auth.setup.ts signs
      // in once through the real /login form).
      await page.goto("/tower");
      await expect(block(page, MAIN).getByTestId("prd-count")).toHaveText("2 PRDs");
      await expect(block(page, MAIN).getByTestId("issue-count")).toHaveText("5 issues");
      await open(page, MAIN, MAIN);
      await open(page, MAIN, "Ops console");
      await open(page, MAIN, "Docs refresh");
      const ops = block(page, MAIN).getByTestId("prd-ops-console");
      await expect(ops).toContainText("0 of 2 waves shipped");
      await expect(ops).toContainText("1 of 3 issues shipped");
      await expect(block(page, MAIN).getByTestId("prd-docs-refresh")).toContainText(
        "1 of 1 issues shipped",
      );
      await open(page, MAIN, "Wave A — Read-only");
      const waveA = block(page, MAIN).getByTestId("wave-ops-console-Wave A");
      await expect(waveA).toContainText("0 of 2 issues shipped");
      await expect(waveA.getByTestId("issue-912")).toBeVisible();
      await expect(waveA.getByTestId("issue-913")).toBeVisible();
      await expect(block(page, MAIN).getByTestId("wave-ops-console-Wave B")).toBeVisible();
      await open(page, MAIN, /^No wave/);
      // Issue 917 sits in the Ops console PRD's own "No wave" group.
      await expect(ops.getByTestId("group-no-wave").getByTestId("issue-917")).toBeVisible();
      await open(page, MAIN, "Wave 1 — Rewrite");
      const wave1 = block(page, MAIN).getByTestId("wave-docs-refresh-Wave 1");
      await expect(wave1.getByTestId("issue-940")).toBeVisible();
      // The Done wave's rollup: its one issue shipped.
      await expect(
        wave1
          .getByRole("list", { name: "Wave 1 stages", exact: true })
          .locator('[data-detail="build"]'),
      ).toHaveText("1 of 1 issues shipped");
      // The "No PRD" group follows the PRDs and holds the issue with no PRD.
      await open(page, MAIN, /^No PRD/);
      await expect(
        block(page, MAIN).getByTestId("group-no-prd").getByTestId("issue-930"),
      ).toBeVisible();
    });

    await test.step("3. AC-10: the Done wave shows Ship passed and Audit not reported", async () => {
      // The wave's own track: its issues' tracks (with "Fidelity audit") are
      // nested in the same row.
      const stages = block(page, MAIN)
        .getByTestId("wave-docs-refresh-Wave 1")
        .getByRole("list", { name: "Wave 1 stages", exact: true });
      await expect(stages.getByRole("group")).toHaveCount(8);
      await expect(stages.getByRole("group", { name: /^Ship, passed, observed / })).toBeVisible();
      await expect(
        stages.getByRole("group", { name: "Audit, not reported", exact: true }),
      ).toBeVisible();
    });

    await test.step("4. AC-11: coverage skipped shows its reason", async () => {
      const i912 = block(page, MAIN).getByTestId("issue-912");
      await expect(i912.getByRole("group", { name: /^Coverage gate, skipped/ })).toContainText(
        "docs-only change",
      );
      await expect(i912.locator('[data-detail="coverage_gate"]')).toContainText("SKIPPED");
    });

    await test.step("5. AC-12: the issue with no wave has seven steps", async () => {
      const steps = block(page, MAIN)
        .getByTestId("prd-ops-console")
        .getByTestId("group-no-wave")
        .getByTestId("issue-917")
        .getByRole("list", { name: "Issue #917 steps" });
      await expect(steps.getByRole("group")).toHaveCount(7);
      await expect(steps.getByRole("group").last()).toHaveAttribute(
        "aria-label",
        /^Merged and Shipped, /,
      );
    });

    await test.step("6. AC-14: an unreported value reads 'not reported', never 0", async () => {
      await expect(metric(page, MAIN, 913, "waiting")).toHaveText("not reported");
      await expect(metric(page, MAIN, 930, "waiting")).toHaveText("not reported");
      // A reported block is a duration, so "not reported" is not a blanket default.
      await expect(metric(page, MAIN, 912, "waiting")).toHaveText(
        /^(< 1m|\d+m|\d+h \d+m|\d+d \d+h)$/,
      );
    });

    await test.step("7. AC-15: an event push changes the row with no reload", async () => {
      await expect(page.locator(LIVE)).toBeAttached();
      await page.evaluate(() => {
        (window as unknown as { __towerMarker: string }).__towerMarker = "kept";
      });
      const gates = block(page, MAIN)
        .getByTestId("issue-913")
        .getByRole("group", { name: /^Quality gates, passed, observed / });
      await expect(gates).toHaveCount(0);
      await post(
        request,
        main.token,
        towerEventPush(MAIN, {
          kind: "step_result",
          issue_number: 913,
          step: "quality_gates",
          result: "passed",
          observed_at: towerTimeAgo(0),
          workflow_agent: "developer",
          evidence: { kind: "gate", ref: "test" },
        }),
      );
      await expect(gates).toBeVisible({ timeout: 10_000 });
      expect(
        await page.evaluate(
          () => (window as unknown as { __towerMarker?: string }).__towerMarker ?? null,
        ),
      ).toBe("kept");
    });

    await test.step("8. AC-16: the quiet repository with open work is stale, its data readable", async () => {
      await expect(block(page, STALE).getByTestId("stale-pill")).toHaveText("stale");
      await expect(block(page, STALE).getByTestId("last-reported")).toHaveText("yesterday");
      await open(page, STALE, STALE);
      await open(page, STALE, "Ops console");
      await open(page, STALE, "Wave A — Read-only");
      await expect(block(page, STALE).getByTestId("issue-912")).toBeVisible();
      await expect(block(page, STALE).locator("[data-stale]")).toHaveCount(1);
      // The fresh repository is not stale.
      await expect(block(page, MAIN).getByTestId("stale-pill")).toHaveCount(0);
    });

    await test.step("9. AC-17: an all-shipped repository quiet for 30 hours is not stale", async () => {
      await expect(block(page, DONE).getByTestId("last-reported")).toHaveText("yesterday");
      await expect(block(page, DONE).getByTestId("stale-pill")).toHaveCount(0);
      await expect(block(page, DONE).locator("[data-stale]")).toHaveCount(0);
    });

    await test.step("10. AC-18: Recent hides the 15-day issue; Everything shows it with times and counts", async () => {
      const b = block(page, DONE);
      await open(page, DONE, DONE);
      await open(page, DONE, /^No PRD/);
      await expect(b.getByRole("radio", { name: "Recent", exact: true })).toBeChecked();
      await expect(b.getByTestId("issue-2")).toBeVisible();
      await expect(b.getByTestId("issue-3")).toHaveCount(0);
      await expect(b.getByTestId("issue-count")).toHaveText("2 issues");

      await b.getByRole("radio", { name: "Everything", exact: true }).click();
      const old = b.getByTestId("issue-3");
      await expect(old).toBeVisible();
      await expect(old.locator('[data-metric="elapsed"] dd')).toHaveText("1d 0h");
      await expect(old.locator('[data-metric="rework"] dd')).toHaveText("0");
      await expect(b.getByTestId("issue-2")).toBeVisible();
      await expect(b.getByTestId("issue-count")).toHaveText("2 issues");
      await expect
        .poll(() => new URL(page.url()).searchParams.getAll("scope"))
        .toEqual([`${DONE}~all`]);
    });
  });
});
