import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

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
 * E2E — stale repositories and the Recent / Everything scope (S-233, #501)
 * against the production build and the real local Supabase stack.
 *
 * Every repository is seeded through `POST /api/tower/ingest` with a fresh
 * `sent_at` (verifier A-58). The one SQL set-up the test plan allows is
 * backdating `tower_repositories.last_accepted_at` (`towerBackdateLastAccepted`),
 * because the received time is the database's clock and no push can make it
 * older. No case asserts on a table. Waits use `[data-tower-live]`, never
 * `networkidle` (an open EventSource keeps a request in flight).
 *
 * Staleness is decided by the read contract (`lib/tower/read.ts`, D-35): the
 * page only draws the `stale` flag it is given.
 *
 * Traceability (test plan `workstream/test-plan-control-tower-wave-b.md` §3.5):
 * | Case  | What                                                                  | AC                    |
 * | ----- | --------------------------------------------------------------------- | --------------------- |
 * | SC-23 | stale pill, "yesterday", the tree opens; dimmed text ≥ 4.5:1 (D-88)   | S-233-AC-1, AC-16     |
 * | SC-24 | a 1 h override at 61 and 59 minutes; the 24 h default after clearing  | S-233-AC-1, EC-59     |
 * | SC-25 | duplicate, 403 and 422 keep it stale; an accepted push freshens it    | S-233-AC-1, D-35      |
 * | SC-26 | every issue shipped, 30 h quiet: never stale                          | S-233-AC-2, AC-17     |
 * | SC-27 | Everything is in the URL and survives a reload                        | S-233-AC-3            |
 * | SC-28 | Recent hides the 15-day issue; Everything shows it with times; counts | S-233-AC-4, AC-18     |
 * | SC-29 | a live refetch keeps Everything                                       | S-233-AC-5            |
 * | SC-30 | never accepted, one 403: the empty state and "Pushes rejected since"  | S-233-CF-1, EC-61     |
 */

const LIVE = '[data-tower-live="live"]';
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

async function post(
  request: APIRequestContext,
  token: string,
  data: Record<string, unknown>,
  status = 202,
): Promise<void> {
  const res = await request.post("/api/tower/ingest", {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    data,
  });
  expect(res.status(), await res.text()).toBe(status);
}

/** A snapshot from the default branch holding exactly `issues` (no PRD). */
function snapshotWith(repository: string, issues: Record<string, unknown>[]) {
  return { ...towerSnapshot(repository), branch: "main", is_default_branch: true, issues };
}

const cell = (agoMs: number) => ({ result: "passed", observed_at: towerTimeAgo(agoMs) });

/** One open issue, one shipped 13 days ago and one shipped 15 days ago. */
const SCOPE_ISSUES = [
  { number: 1, title: "Open work", steps: { plan: cell(HOUR) } },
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
];

const block = (page: Page, name: string) => page.getByRole("article", { name });
const stalePill = (page: Page, name: string) => block(page, name).getByTestId("stale-pill");

async function open(page: Page, name: string, row: string | RegExp) {
  const b = block(page, name).getByRole("button", { name: row, exact: typeof row === "string" });
  if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
  await expect(b).toHaveAttribute("aria-expanded", "true");
}

const scopeRadio = (page: Page, name: string, label: "Recent" | "Everything") =>
  block(page, name).getByRole("radio", { name: label, exact: true });

/** Every tree request the page makes for `name`, as URLs. */
function recordTreeRequests(page: Page, name: string): string[] {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === `/api/tower/repositories/${name}`) urls.push(r.url());
  });
  return urls;
}

/** The `N stale` count in the page header. */
async function headerStale(page: Page): Promise<number> {
  const text = await page.getByTestId("tower-stat").innerText();
  const m = /· (\d+) stale$/.exec(text.trim());
  if (!m) throw new Error(`unexpected header: ${text}`);
  return Number(m[1]);
}

interface TextContrast {
  text: string;
  ratio: number;
  dimmedByOpacityOrFilter: boolean;
}

/**
 * For every element under `region` that holds visible text of its own: the
 * WCAG contrast ratio of its computed color over its effective background,
 * both composited by the browser on a 1×1 canvas from the root down (so any
 * color syntax the browser computes, `color-mix` included, is handled), and
 * whether any ancestor dims it with `opacity` or `filter` (DESIGN §3.14
 * forbids both).
 */
async function textContrasts(region: Locator): Promise<TextContrast[]> {
  return region.evaluate((root) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const g = canvas.getContext("2d", { willReadFrequently: true })!;
    const SENTINEL = "#010203";
    const paint = (color: string) => {
      g.fillStyle = SENTINEL;
      g.fillStyle = color;
      if (g.fillStyle === SENTINEL && color !== SENTINEL) throw new Error(`unparsed ${color}`);
      g.fillRect(0, 0, 1, 1);
    };
    const pixel = () => Array.from(g.getImageData(0, 0, 1, 1).data.slice(0, 3));
    const lum = ([r, gr, b]: number[]) => {
      const lin = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * lin(r!) + 0.7152 * lin(gr!) + 0.0722 * lin(b!);
    };
    const out: { text: string; ratio: number; dimmedByOpacityOrFilter: boolean }[] = [];
    const all = [root, ...Array.from(root.querySelectorAll("*"))];
    for (const el of all) {
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? "")
        .join("")
        .trim();
      if (own === "" || el.getClientRects().length === 0) continue;
      const chain: Element[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e);
      g.clearRect(0, 0, 1, 1);
      paint("#ffffff");
      let dimmed = false;
      for (const e of chain) {
        const cs = getComputedStyle(e);
        paint(cs.backgroundColor);
        if (Number(cs.opacity) < 1 || cs.filter !== "none") dimmed = true;
      }
      const bg = pixel();
      paint(getComputedStyle(el).color);
      const fg = pixel();
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a) as [number, number];
      out.push({ text: own, ratio: (hi + 0.05) / (lo + 0.05), dimmedByOpacityOrFilter: dimmed });
    }
    return out;
  });
}

/** The computed color of `selector` under `region`, and of `--muted` there, as pixels. */
async function colorOf(region: Locator, selector: string) {
  return region.evaluate((root, sel) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--muted)";
    root.appendChild(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    const target = root.querySelector(sel);
    if (!target) throw new Error(`no ${sel}`);
    return { value: getComputedStyle(target).color, muted };
  }, selector);
}

test.describe("tower — stale repositories and the scope (S-233)", () => {
  test.beforeEach(async () => {
    await resetTowerRepositories();
  });
  test.afterAll(async () => {
    await resetTowerRepositories();
  });

  test("SC-23: a stale repository shows the pill and last report; its body is dimmed, readable and expands (AC-16)", async ({
    page,
    request,
  }) => {
    const NAME = "e2e/stale";
    const { token } = await seedTowerToken(NAME);
    await post(request, token, retimedPush("valid-snapshot-hierarchy.json", NAME));
    // A 422 after the accepted push, so "Pushes rejected since" (--st-fail) is
    // part of the contrast walk too.
    await post(request, token, { ...towerSnapshot(NAME), issues: "not a list" }, 422);
    await towerBackdateLastAccepted(NAME, 25 * HOUR);

    await page.goto("/tower");
    await expect(stalePill(page, NAME)).toHaveText("stale");
    await expect(block(page, NAME).getByTestId("rejected-since")).toBeVisible();
    await expect(block(page, NAME).getByTestId("last-reported")).toHaveText("yesterday");

    // Expandable: the tree opens down to an issue with its metrics.
    await open(page, NAME, NAME);
    await open(page, NAME, "Ops console");
    await open(page, NAME, "Wave A — Read-only");
    await expect(block(page, NAME).getByTestId("issue-912")).toBeVisible();

    const body = block(page, NAME).locator("[data-stale]");
    await expect(body).toHaveCount(1);
    const contrasts = await textContrasts(body);
    expect(contrasts.length).toBeGreaterThan(10);
    for (const c of contrasts) {
      expect(c.dimmedByOpacityOrFilter, c.text).toBe(false);
      expect(c.ratio, `${c.text}: ${c.ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    }

    // S-231 DR-4: the metric values (set to --color-text) are recolored too.
    const metric = await colorOf(body, '[data-testid="issue-912"] [data-metric="rework"] dd');
    expect(metric.value).toBe(metric.muted);
  });

  test("SC-24: a 1-hour override at 61 and 59 minutes, then the 24-hour default (EC-59)", async ({
    page,
    request,
  }) => {
    const NAME = "e2e/stale";
    const { token } = await seedTowerToken(NAME);
    await post(request, token, retimedPush("valid-snapshot-hierarchy.json", NAME));

    await page.goto("/tower");
    const settings = block(page, NAME);
    await settings.getByLabel(/stale after/i).fill("1");
    await settings.getByRole("button", { name: /^save threshold$/i }).click();
    await expect(settings.getByTestId("threshold-in-effect")).toHaveText("1 hour, this repository");

    await towerBackdateLastAccepted(NAME, 61 * 60_000);
    await page.reload();
    await expect(stalePill(page, NAME)).toBeVisible();

    await towerBackdateLastAccepted(NAME, 59 * 60_000);
    await page.reload();
    await expect(block(page, NAME).getByTestId("last-reported")).toHaveText("59 min ago");
    await expect(stalePill(page, NAME)).toHaveCount(0);

    await block(page, NAME)
      .getByRole("button", { name: /^use default$/i })
      .click();
    await expect(block(page, NAME).getByTestId("threshold-in-effect")).toHaveText(
      "24 hours, default",
    );
    await towerBackdateLastAccepted(NAME, 25 * HOUR);
    await page.reload();
    await expect(stalePill(page, NAME)).toBeVisible();
  });

  test("SC-25: refused pushes keep it stale; an accepted push freshens it, header included (D-35)", async ({
    page,
    request,
  }) => {
    const NAME = "e2e/stale";
    const { token } = await seedTowerToken(NAME);
    const first = retimedPush("valid-snapshot-hierarchy.json", NAME);
    await post(request, token, first);
    await towerBackdateLastAccepted(NAME, 25 * HOUR);

    await post(request, token, first, 200); // duplicate
    await post(request, token, towerSnapshot("e2e/someone-else"), 403);
    await post(request, token, { ...towerSnapshot(NAME), issues: "not a list" }, 422);

    await page.goto("/tower");
    await expect(stalePill(page, NAME)).toBeVisible();
    await expect(block(page, NAME).getByTestId("rejected-since")).toBeVisible();
    await expect(block(page, NAME).getByTestId("last-reported")).toHaveText("yesterday");
    await expect(page.locator(LIVE)).toBeAttached();
    const staleBefore = await headerStale(page);

    // An accepted push: the live read takes the new summary, so the pill and
    // the header count follow with no reload (S-232 DR-4 carry-forward).
    await post(request, token, retimedPush("valid-snapshot-hierarchy.json", NAME));
    await expect(stalePill(page, NAME)).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => headerStale(page)).toBe(staleBefore - 1);
    await page.reload();
    await expect(stalePill(page, NAME)).toHaveCount(0);
    await expect(block(page, NAME).getByTestId("last-reported")).toHaveText(/just now|min ago/);
  });

  test("SC-26: a repository whose issues have all shipped is never stale (AC-17)", async ({
    page,
    request,
  }) => {
    const NAME = "e2e/done";
    const { token } = await seedTowerToken(NAME);
    await post(request, token, snapshotWith(NAME, SCOPE_ISSUES.slice(1)));
    await towerBackdateLastAccepted(NAME, 30 * HOUR);

    await page.goto("/tower");
    await expect(block(page, NAME).getByTestId("last-reported")).toHaveText("yesterday");
    await expect(stalePill(page, NAME)).toHaveCount(0);
    await expect(block(page, NAME).locator("[data-stale]")).toHaveCount(0);
  });

  test("SC-27: Everything is kept in the URL and survives a reload", async ({ page, request }) => {
    const NAME = "e2e/scope";
    const { token } = await seedTowerToken(NAME);
    await post(request, token, snapshotWith(NAME, SCOPE_ISSUES));

    await page.goto("/tower");
    await open(page, NAME, NAME);
    await expect(scopeRadio(page, NAME, "Recent")).toBeChecked();
    // The Recent tree has rendered, so its read is over before recording starts.
    await expect(block(page, NAME).getByTestId("group-no-prd")).toBeVisible();
    const trees = recordTreeRequests(page, NAME);
    await scopeRadio(page, NAME, "Everything").click();
    await expect(scopeRadio(page, NAME, "Everything")).toBeChecked();
    await expect.poll(() => trees.length).toBe(1);
    expect(new URL(trees[0]!).searchParams.get("scope")).toBe("all");
    await expect
      .poll(() => new URL(page.url()).searchParams.getAll("scope"))
      .toEqual([`${NAME}~all`]);

    trees.length = 0;
    await page.reload();
    await expect(scopeRadio(page, NAME, "Everything")).toBeChecked();
    await expect(scopeRadio(page, NAME, "Recent")).not.toBeChecked();
    await open(page, NAME, /^No PRD/);
    await expect(block(page, NAME).getByTestId("issue-3")).toBeVisible();
    await expect(page.locator(LIVE)).toBeAttached();
    // The tree came with the page, built with scope all (SC-13): no tree request.
    expect(trees).toHaveLength(0);
  });

  test("SC-28: Recent hides the 15-day issue; Everything shows it with its times; counts never change (AC-18)", async ({
    page,
    request,
  }) => {
    const NAME = "e2e/scope";
    const { token } = await seedTowerToken(NAME);
    await post(request, token, snapshotWith(NAME, SCOPE_ISSUES));

    await page.goto("/tower");
    const b = block(page, NAME);
    await open(page, NAME, NAME);
    await open(page, NAME, /^No PRD/);
    await expect(b.getByTestId("issue-1")).toBeVisible();
    await expect(b.getByTestId("issue-2")).toBeVisible();
    await expect(b.getByTestId("issue-3")).toHaveCount(0);
    await expect(b.getByTestId("issue-count")).toHaveText("3 issues");

    const trees = recordTreeRequests(page, NAME);
    await scopeRadio(page, NAME, "Everything").click();
    const old = b.getByTestId("issue-3");
    await expect(old).toBeVisible();
    await expect(old.locator('[data-metric="elapsed"] dd')).toHaveText("1d 0h");
    await expect(old.locator('[data-metric="rework"] dd')).toHaveText("0");
    await expect(b.getByTestId("issue-1")).toBeVisible();
    await expect(b.getByTestId("issue-count")).toHaveText("3 issues");
    // The expansion is kept, and the one tree read asked for scope=all.
    await expect(b.getByRole("button", { name: /^No PRD/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(trees.map((u) => new URL(u).searchParams.get("scope"))).toEqual(["all"]);
  });

  test("SC-29: a live refetch keeps Everything", async ({ page, request }) => {
    const NAME = "e2e/scope";
    const { token } = await seedTowerToken(NAME);
    await post(request, token, snapshotWith(NAME, SCOPE_ISSUES));

    await page.goto("/tower");
    const b = block(page, NAME);
    await open(page, NAME, NAME);
    await open(page, NAME, /^No PRD/);
    await scopeRadio(page, NAME, "Everything").click();
    await expect(b.getByTestId("issue-3")).toBeVisible();
    await expect(page.locator(LIVE)).toBeAttached();

    const trees = recordTreeRequests(page, NAME);
    const gates = b
      .getByTestId("issue-1")
      .getByRole("group", { name: /^Quality gates, passed, observed / });
    await expect(gates).toHaveCount(0);
    await post(
      request,
      token,
      towerEventPush(NAME, {
        kind: "step_result",
        issue_number: 1,
        step: "quality_gates",
        result: "passed",
        observed_at: towerTimeAgo(0),
        workflow_agent: "developer",
        evidence: { kind: "gate", ref: "test" },
      }),
    );
    await expect(gates).toBeVisible({ timeout: 10_000 });
    await expect(b.getByTestId("issue-3")).toBeVisible();
    await expect(scopeRadio(page, NAME, "Everything")).toBeChecked();
    expect(trees.length).toBeGreaterThanOrEqual(1);
    for (const u of trees) expect(new URL(u).searchParams.get("scope")).toBe("all");
  });

  test("SC-30: a repository never accepted, with a 403 push, shows the empty state and rejected since (EC-61)", async ({
    page,
    request,
  }) => {
    const NAME = "e2e/rejected";
    const { token } = await seedTowerToken(NAME);
    await post(request, token, towerSnapshot("e2e/not-this-one"), 403);

    await page.goto("/tower");
    const b = block(page, NAME);
    await expect(b.getByText(/no accepted push yet/i)).toBeVisible();
    await expect(b.getByTestId("rejected-since")).toHaveText("just now");
    await expect(b.getByTestId("last-outcome")).toHaveText("rejected");
    await expect(b.getByTestId("last-reported")).toHaveCount(0);
    await expect(stalePill(page, NAME)).toHaveCount(0);
    await expect(b.getByRole("button", { name: NAME, exact: true })).toHaveCount(0);
  });
});
