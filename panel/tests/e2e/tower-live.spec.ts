import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import {
  resetTowerRepositories,
  retimedPush,
  seedTowerToken,
  towerEventPush,
  towerSnapshot,
  towerTimeAgo,
} from "./fixtures/tower-seed";

/**
 * E2E — `/tower` live updates (S-232, #500) against the production build, the
 * real local Supabase stack and its Realtime service. A push goes through
 * `POST /api/tower/ingest` with a fresh `sent_at` (verifier A-58), the panel
 * bumps the repository's change marker, Realtime carries the change to the
 * stream route, and the page reads the repository again with no reload.
 *
 * The stream answers only once its Realtime channel is subscribed, and the
 * page marks itself `data-tower-live="live"` when the stream opens, so a push
 * sent after that cannot be missed. The fallback (SC-21) is driven by
 * aborting the stream with `page.route` and moving `page.clock`.
 *
 * Traceability (test plan `workstream/test-plan-control-tower-wave-b.md` v1.2 §3.4):
 * | Case  | What                                                                | AC                    |
 * | ----- | ------------------------------------------------------------------- | --------------------- |
 * | SC-18 | an event push changes an expanded issue row with no reload          | S-232-AC-3, AC-15     |
 * | SC-19 | a push for a collapsed block updates its header; no tree request    | S-232-AC-3, D-86      |
 * | SC-20 | a failed refetch keeps the data and shows the error and its time    | S-232-AC-5            |
 * | SC-21 | stream down: "live updates paused", a 30 s poll, then resumed       | S-232-AC-6            |
 * | SC-22 | 20 pushes in about a second: the last result, at most 3 tree reads  | S-232-AC-4, AC-15     |
 * SC-17 (the stream refused without a session) is in `tower-read-auth.spec.ts`.
 *
 * SC-18 uses issue 913, whose quality gates the fixture does not report: in
 * `valid-snapshot-hierarchy.json` issue 912's quality gates have already
 * passed, so the test plan's "912 moves to passed" would change nothing.
 */

const NAME = "e2e/live";
const FIXTURE = "valid-snapshot-hierarchy.json";
const LIVE = '[data-tower-live="live"]';

async function push(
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

const block = (page: Page) => page.getByRole("article", { name: NAME });
const toggle = (page: Page, name: string | RegExp) =>
  block(page).getByRole("button", { name, exact: typeof name === "string" });

async function open(page: Page, name: string | RegExp) {
  const b = toggle(page, name);
  if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
  await expect(b).toHaveAttribute("aria-expanded", "true");
}

/** Expand the repository to Wave A, where issues 912 and 913 are. */
async function openToWaveA(page: Page) {
  await open(page, NAME);
  await open(page, "Ops console");
  await open(page, "Wave A — Read-only");
  await expect(block(page).getByTestId("issue-913")).toBeVisible();
}

const qualityGates = (page: Page, n: number, result: string) =>
  block(page)
    .getByTestId(`issue-${n}`)
    .getByRole("group", { name: new RegExp(`^Quality gates, ${result}, observed `) });

/** A `step_result` for issue 913's quality gates, observed `agoMs` before now. */
const gateEvent = (result: "passed" | "failed", agoMs = 0) =>
  towerEventPush(NAME, {
    kind: "step_result",
    issue_number: 913,
    step: "quality_gates",
    result,
    observed_at: towerTimeAgo(agoMs),
    workflow_agent: "developer",
    evidence: { kind: "gate", ref: "test" },
  });

/** Every tree request the page makes for `e2e/live`. */
function recordTreeRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === `/api/tower/repositories/${NAME}`) urls.push(r.url());
  });
  return urls;
}

test.describe("tower — live updates (S-232)", () => {
  test.beforeEach(async () => {
    await resetTowerRepositories();
  });
  test.afterAll(async () => {
    await resetTowerRepositories();
  });

  test("SC-18: an accepted event push changes the expanded issue row with no reload (AC-15)", async ({
    page,
    request,
  }) => {
    const { token } = await seedTowerToken(NAME);
    await push(request, token, retimedPush(FIXTURE, NAME));
    await page.goto("/tower");
    await openToWaveA(page);
    await expect(page.locator(LIVE)).toBeAttached();
    await page.evaluate(() => {
      (window as unknown as { __towerMarker: string }).__towerMarker = "kept";
    });
    await expect(qualityGates(page, 913, "passed")).toHaveCount(0);

    await push(request, token, gateEvent("passed"));

    await expect(qualityGates(page, 913, "passed")).toBeVisible({ timeout: 10_000 });
    // The same document: no reload and no navigation happened.
    expect(
      await page.evaluate(
        () => (window as unknown as { __towerMarker?: string }).__towerMarker ?? null,
      ),
    ).toBe("kept");
  });

  test("SC-19: a push for a collapsed repository updates its header; the body stays closed, no tree request (D-86)", async ({
    page,
    request,
  }) => {
    const { token } = await seedTowerToken(NAME);
    await push(request, token, towerSnapshot(NAME));
    await page.goto("/tower");
    await expect(block(page).getByTestId("issue-count")).toHaveText("0 issues");
    await expect(page.locator(LIVE)).toBeAttached();
    const trees = recordTreeRequests(page);

    await push(request, token, retimedPush(FIXTURE, NAME));

    await expect(block(page).getByTestId("issue-count")).toHaveText("5 issues", {
      timeout: 10_000,
    });
    await expect(block(page).getByTestId("prd-count")).toHaveText("2 PRDs");
    await expect(toggle(page, NAME)).toHaveAttribute("aria-expanded", "false");
    expect(trees).toEqual([]);
  });

  test("SC-20: a failed refetch keeps the data and shows the error and its time; the next push clears it", async ({
    page,
    request,
  }) => {
    const { token } = await seedTowerToken(NAME);
    await push(request, token, retimedPush(FIXTURE, NAME));
    await page.goto("/tower");
    await openToWaveA(page);
    await expect(page.locator(LIVE)).toBeAttached();

    const pattern = (url: URL) => url.pathname === `/api/tower/repositories/${NAME}`;
    await page.route(pattern, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "INTERNAL" }),
      }),
    );
    await push(request, token, gateEvent("failed", 60_000));

    const err = block(page).getByTestId("refresh-error");
    await expect(err).toBeVisible({ timeout: 10_000 });
    await expect(err).toHaveText(/could not refresh/i);
    await expect(err.locator("time")).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
    await expect(block(page).getByTestId("issue-913")).toBeVisible();
    await expect(qualityGates(page, 913, "failed")).toHaveCount(0);

    await page.unroute(pattern);
    await push(request, token, gateEvent("passed"));
    await expect(err).toBeHidden({ timeout: 10_000 });
    await expect(qualityGates(page, 913, "passed")).toBeVisible();
  });

  test("SC-21: with the stream down the page says so, polls every 30 s, and resumes the stream", async ({
    page,
    request,
  }) => {
    const { token } = await seedTowerToken(NAME);
    await push(request, token, retimedPush(FIXTURE, NAME));
    await page.clock.install();
    await page.route("**/api/tower/stream", (route) => route.abort());
    await page.goto("/tower");
    await openToWaveA(page);

    const banner = page.getByText(/live updates paused/i);
    await expect(banner).toBeVisible();
    await expect(page.locator('[data-tower-live="paused"]')).toBeAttached();

    await push(request, token, gateEvent("passed"));
    await expect(qualityGates(page, 913, "passed")).toHaveCount(0);
    await page.clock.runFor(30_000);
    await expect(qualityGates(page, 913, "passed")).toBeVisible();
    await expect(banner).toBeVisible();

    await page.unroute("**/api/tower/stream");
    await page.clock.runFor(30_000);
    await expect(page.locator(LIVE)).toBeAttached({ timeout: 15_000 });
    await expect(banner).toBeHidden();
  });

  test("SC-22: 20 pushes in about a second end on the last result with at most 3 tree reads", async ({
    page,
    request,
  }) => {
    const { token } = await seedTowerToken(NAME);
    await push(request, token, retimedPush(FIXTURE, NAME));
    await page.goto("/tower");
    await openToWaveA(page);
    await expect(page.locator(LIVE)).toBeAttached();
    const trees = recordTreeRequests(page);

    // 19 alternating results observed over the last minutes, then the newest:
    // passed. The log is read in observed order, so passed is the result.
    const pushes = Array.from({ length: 19 }, (_, i) =>
      gateEvent(i % 2 === 0 ? "failed" : "passed", (20 - i) * 60_000),
    );
    pushes.push(gateEvent("passed", 0));
    await Promise.all(pushes.map((p) => push(request, token, p)));

    await expect(qualityGates(page, 913, "passed")).toBeVisible({ timeout: 10_000 });
    // Let any batch window still open close and its read finish (window: 1 s).
    await page.waitForTimeout(2_500);
    expect(trees.length).toBeGreaterThanOrEqual(1);
    expect(trees.length).toBeLessThanOrEqual(3);
  });
});
