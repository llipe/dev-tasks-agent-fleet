import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import {
  resetTowerRepositories,
  retimedPush,
  seedTowerToken,
  towerEventPush,
  towerSnapshot,
  towerTimeAgo,
} from "./fixtures/tower-seed";
import { withDb } from "./fixtures/seed";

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
/**
 * Record the highest `seq` of the `changed` events the page's EventSource
 * received, as `window.__towerSeq`. Test-only instrumentation, installed
 * before the page script runs; the page itself is unchanged.
 */
async function recordDeliveredSeq(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __towerSeq: number; EventSource: typeof EventSource };
    w.__towerSeq = -1;
    const Native = w.EventSource;
    w.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        this.addEventListener("changed", (e) => {
          const seq = (JSON.parse((e as MessageEvent<string>).data) as { seq: number }).seq;
          w.__towerSeq = Math.max(w.__towerSeq, seq);
        });
      }
    };
  });
  return () => page.evaluate(() => (window as unknown as { __towerSeq: number }).__towerSeq);
}

/** The repository's change-marker counter, read straight from the database. */
async function markerSeq(fullName: string): Promise<number> {
  return withDb(async (c) => {
    const r = await c.query<{ seq: string }>(
      `select m.seq from tower_change_markers m
         join tower_repositories r on r.id = m.repository_id
        where r.full_name = $1`,
      [fullName],
    );
    return Number(r.rows[0]!.seq);
  });
}

/** Tree requests sent, and how many of them have not finished yet. */
function recordTreeRequests(page: Page): string[] & { inFlight: () => number } {
  const urls: string[] = [];
  let open = 0;
  const isTree = (u: string) => new URL(u).pathname === `/api/tower/repositories/${NAME}`;
  page.on("request", (r) => {
    if (!isTree(r.url())) return;
    urls.push(r.url());
    open += 1;
  });
  const done = (r: { url(): string }) => {
    if (isTree(r.url())) open -= 1;
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return Object.assign(urls, { inFlight: () => open });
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
    expect(trees).toHaveLength(0);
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
    const deliveredSeq = await recordDeliveredSeq(page);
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

    // Every push has answered 202, so the marker holds the last push's seq.
    // Wait until the page received that seq, then until the tree reads stop:
    // no read in flight and the count unchanged across a sample interval
    // longer than the 1 s batch window.
    const lastSeq = await markerSeq(NAME);
    await expect.poll(deliveredSeq, { timeout: 15_000 }).toBe(lastSeq);
    let previous = -1;
    await expect
      .poll(
        () => {
          const stable = trees.inFlight() === 0 && trees.length === previous;
          previous = trees.length;
          return stable;
        },
        { intervals: [1_500], timeout: 15_000 },
      )
      .toBe(true);
    await expect(qualityGates(page, 913, "passed")).toBeVisible();
    expect(trees.length).toBeGreaterThanOrEqual(1);
    expect(trees.length).toBeLessThanOrEqual(3);
  });
});
