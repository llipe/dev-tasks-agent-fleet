import { expect, test, type APIRequestContext, type Page, type Response } from "@playwright/test";

import { withDb } from "./fixtures/seed";
import { resetTowerRepositories, towerRepositoryNames, towerSnapshot } from "./fixtures/tower-seed";

/** The `/tower` live connection has settled (S-232). */
const LIVE_SETTLED = '[data-tower-live="live"], [data-tower-live="paused"]';

/**
 * E2E — the minimal `/tower` page (S-226, #494), against the real local
 * Supabase stack and the real ingest route. Asserts on the page and the
 * database, never on internals.
 *
 * Traceability (test plan v1.4 §3.8, PRD AC-1, AC-5, AC-23):
 * | Scenario | Case       | AC                     |
 * | -------- | ---------- | ---------------------- |
 * | register, token shown once with the CLI line       | SC-01 | S-226-AC-3, PRD AC-1 |
 * | never again: reload, history, storage, URL         | SC-02 | S-226-AC-3, PRD AC-1 |
 * | the token pushes; the row shows it                 | SC-03 | S-226-AC-2, AC-3     |
 * | duplicate / invalid name, double submit            | SC-04 | S-226-AC-4           |
 * | rotate, revoke, remove with confirmations          | SC-05 | S-226-AC-5, PRD AC-5 |
 * | threshold set, then cleared                        | SC-06 | S-226-AC-6           |
 * | logged out → /login, no repository name leaks      | SC-07 | S-226-AC-8, PRD AC-23 |
 * | narrow viewport; keyboard; rotate unreachable      | SC-08 | S-226-AC-4, AC-2     |
 * | unauthenticated Server Action POST is refused      | SN-09 | S-220-AC-4..7        |
 */

const NAME = "e2e/riel";
const TOKEN = /^twr_[a-z2-7]{12}\.[A-Za-z0-9_-]{43}$/;

function row(page: Page, name: string) {
  return page.getByRole("article", { name });
}

async function openRegister(page: Page) {
  await page
    .getByRole("button", { name: /^register repository$/i })
    .first()
    .click();
  return page.getByRole("dialog", { name: /^register repository$/i });
}

/** Register `name` through the dialog and return the revealed token (the dialog stays open). */
async function register(page: Page, name: string): Promise<string> {
  const dlg = await openRegister(page);
  await dlg.getByLabel(/^repository$/i).fill(name);
  await dlg.getByRole("button", { name: /^register$/i }).click();
  const reveal = page.getByRole("dialog", { name: /copy the tower token/i });
  await expect(reveal).toBeVisible();
  return reveal.getByLabel(/^token$/i).inputValue();
}

async function closeReveal(page: Page) {
  const reveal = page.getByRole("dialog", { name: /copy the tower token/i });
  await reveal.getByRole("button", { name: /i.ve stored it/i }).click();
  await expect(reveal).toBeHidden();
}

/** A response body read through the browser, or why it could not be read. */
type BrowserBody = { text: string; unreadable?: undefined } | { text: null; unreadable: string };

/**
 * A response's body as Chromium still holds it, within 5 seconds. A body that
 * cannot be read is never treated as clean: the result carries the reason (the
 * CDP rejection's first line, or the timeout), so a failing assertion names it.
 * A body React has already consumed may be gone from Chromium's buffer, so
 * anything that MUST be read is captured on the Node side instead
 * (`captureActions`).
 */
async function bodyOf(res: Response): Promise<BrowserBody> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<BrowserBody>((resolve) => {
    timer = setTimeout(() => resolve({ text: null, unreadable: "timed out after 5 s" }), 5_000);
  });
  const read = res.text().then(
    (text): BrowserBody => ({ text }),
    (e: unknown): BrowserBody => ({
      text: null,
      unreadable: `rejected: ${(e instanceof Error ? e.message : String(e)).split("\n")[0]}`,
    }),
  );
  try {
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Capture every Server Action response to `/tower` on the Node side. A POST
 * carrying `next-action` is fetched by Playwright, its body stored, and the
 * same response handed to the page, so the positive controls never depend on
 * Chromium still holding a streamed body React has consumed (S-227 fix of the
 * SC-01 flake). Every other request goes on untouched. Returns the bodies in
 * order; register it before the actions run.
 */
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
      // The fetched body is already decoded: drop the encoding and length headers.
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

async function push(request: APIRequestContext, token: string, repository = NAME) {
  return request.post("/api/tower/ingest", {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    data: towerSnapshot(repository),
  });
}

async function confirm(page: Page, dialogName: RegExp, button: RegExp) {
  const dlg = page.getByRole("alertdialog", { name: dialogName });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: button }).click();
  await expect(dlg).toBeHidden();
}

test.describe("tower — repositories, registration and the show-once token", () => {
  test.beforeEach(async () => {
    await resetTowerRepositories();
  });
  test.afterAll(async () => {
    await resetTowerRepositories();
  });

  test("SC-01, SC-02, SC-03: register, reveal once, never again, push with it", async ({
    page,
    request,
  }) => {
    // Bounded body reads (5 s each) can add up; give this scenario room.
    test.setTimeout(60_000);
    const actions = await captureActions(page);
    await page.goto("/tower");
    await expect(page.getByRole("heading", { level: 1, name: "Control Tower" })).toBeVisible();

    // Every response from the register on is captured for SC-02, tagged with
    // whether the reveal had closed. Each body read is bounded: a body that
    // cannot be read in time is recorded as unreadable, never as clean.
    let closed = false;
    const captured: Promise<{
      url: string;
      afterClose: boolean;
      document: boolean;
      body: BrowserBody;
    }>[] = [];
    page.on("response", (res) => {
      const afterClose = closed;
      const req = res.request();
      captured.push(
        bodyOf(res).then((body) => ({
          url: res.url(),
          afterClose,
          document: req.resourceType() === "document",
          body,
        })),
      );
    });
    // SC-01: the token once, with the CLI line that contains it.
    const token = await register(page, NAME);
    expect(token).toMatch(TOKEN);
    const reveal = page.getByRole("dialog", { name: /copy the tower token/i });
    const line = await reveal.getByLabel(/^cli line$/i).inputValue();
    expect(line).toMatch(/^dev-tasks tower login --url \S+ --token /);
    expect(line).toContain(token);
    const secret = token.split(".")[1]!;
    // Positive control: the register action's own response carries the token,
    // so the capture below would see it if any later response did. Read on the
    // Node side (`captureActions`), never from Chromium's buffer.
    expect(actions).toHaveLength(1);
    expect(actions[0]).toContain(secret);

    await closeReveal(page);
    closed = true;
    await expect(row(page, NAME)).toBeVisible();

    // SC-02: never again — reload, back and forward, document, URL, storage.
    // Positive control: the reloaded /tower document is read while it is still
    // the current page; it carries the row and not the token.
    const reloaded = await page.reload();
    expect(reloaded).not.toBeNull();
    const reloadedBody = await bodyOf(reloaded!);
    expect(reloadedBody.text, reloadedBody.unreadable).toContain(NAME);
    expect(reloadedBody.text).not.toContain(secret);
    await expect(row(page, NAME)).toBeVisible();
    await page.goto("/webhooks");
    await page.goBack();
    await expect(row(page, NAME)).toBeVisible();
    await page.goForward();
    await page.goBack();
    await expect(row(page, NAME)).toBeVisible();
    const html = await page.content();
    expect(html).not.toContain(token);
    expect(html).not.toContain(secret);
    expect(page.url()).not.toContain(secret);
    const storage = await page.evaluate(() =>
      JSON.stringify({ ...window.localStorage, ...window.sessionStorage }),
    );
    expect(storage).not.toContain(secret);
    // S-232: an open EventSource keeps a request in flight, so "networkidle"
    // never comes. The page has hydrated and run its effects once its live
    // connection has settled (`live`, or `paused` if Realtime is down).
    await expect(page.locator(LIVE_SETTLED)).toBeAttached();
    const responses = await Promise.all(captured);
    const after = responses.filter((r) => r.afterClose);
    // The capture saw the reloaded document too.
    expect(after.some((r) => r.document && new URL(r.url).pathname === "/tower")).toBe(true);
    for (const r of after) {
      expect(r.url).not.toContain(secret);
      if (r.body.text !== null) expect(r.body.text, r.url).not.toContain(secret);
      else
        test.info().annotations.push({
          type: "unreadable body",
          description: `${r.url}: ${r.body.unreadable}`,
        });
    }
    // No Server Action ran after the reveal closed, so none could re-send it.
    expect(actions).toHaveLength(1);

    // The empty state before any push names the next CLI step (S-226-AC-7).
    await expect(row(page, NAME).getByText(/no accepted push yet/i)).toBeVisible();
    await expect(row(page, NAME).getByText(/dev-tasks tower sync/)).toBeVisible();

    // SC-03: the captured token pushes; the row shows it.
    const res = await push(request, token);
    expect(res.status()).toBe(202);
    await page.reload();
    const r = row(page, NAME);
    await expect(r.getByText(/no accepted push yet/i)).toHaveCount(0);
    await expect(r.getByTestId("last-reported")).toHaveText(/^(just now|\d+ min ago)$/);
    await expect(r.getByTestId("last-outcome")).toHaveText("accepted");
    await expect(r.getByTestId("pushes-last-day")).toHaveText("1 accepted · 0 rejected");
    await expect(r.getByTestId("held-events")).toHaveText("0");
  });

  test("SC-04: duplicate and invalid names, uppercase shown normalized, double submit", async ({
    page,
  }) => {
    await page.goto("/tower");
    await register(page, NAME);
    await closeReveal(page);

    for (const dup of [NAME, "E2E/Riel"]) {
      const dlg = await openRegister(page);
      await dlg.getByLabel(/^repository$/i).fill(dup);
      if (dup !== NAME) await expect(dlg.getByText(`Registers as ${NAME}`)).toBeVisible();
      await dlg.getByRole("button", { name: /^register$/i }).click();
      await expect(dlg.getByRole("alert")).toContainText(/already registered/i);
      await dlg.getByRole("button", { name: /^cancel$/i }).click();
    }

    const bad = await openRegister(page);
    await bad.getByLabel(/^repository$/i).fill("not a name");
    await bad.getByRole("button", { name: /^register$/i }).click();
    await expect(bad.getByRole("alert")).toContainText(/invalid name/i);
    await bad.getByRole("button", { name: /^cancel$/i }).click();
    expect(await towerRepositoryNames()).toEqual([NAME]);

    // Double submit: a double click on Register creates one repository.
    const dbl = await openRegister(page);
    const input = dbl.getByLabel(/^repository$/i);
    await input.fill("e2e/double");
    await dbl.getByRole("button", { name: /^register$/i }).dblclick();
    await expect(page.getByRole("dialog", { name: /copy the tower token/i })).toBeVisible();
    await closeReveal(page);
    expect(await towerRepositoryNames()).toEqual(["e2e/double", NAME]);
  });

  test("SC-05: rotate, revoke and remove, each after a confirmation", async ({ page, request }) => {
    const actions = await captureActions(page);
    await page.goto("/tower");
    const t1 = await register(page, NAME);
    expect(actions.at(-1)).toContain(t1.split(".")[1]!);
    await closeReveal(page);

    await row(page, NAME)
      .getByRole("button", { name: `Rotate token for ${NAME}` })
      .click();
    await confirm(page, /^rotate token$/i, /^rotate token$/i);
    const reveal = page.getByRole("dialog", { name: /copy the tower token/i });
    const t2 = await reveal.getByLabel(/^token$/i).inputValue();
    expect(t2).toMatch(TOKEN);
    expect(t2).not.toBe(t1);
    // Positive control: the rotate action's own response carries the new token
    // (read on the Node side), and not the old one.
    expect(actions.at(-1)).toContain(t2.split(".")[1]!);
    expect(actions.at(-1)).not.toContain(t1.split(".")[1]!);
    await closeReveal(page);
    await page.reload();
    expect(await page.content()).not.toContain(t2);

    expect((await push(request, t1)).status()).toBe(401);
    expect((await push(request, t2)).status()).toBe(202);

    await row(page, NAME)
      .getByRole("button", { name: `Revoke token for ${NAME}` })
      .click();
    await confirm(page, /^revoke token$/i, /^revoke token$/i);
    await expect(page.getByRole("status").filter({ hasText: /revoked/i })).toBeVisible();
    expect((await push(request, t2)).status()).toBe(401);

    await row(page, NAME)
      .getByRole("button", { name: `Remove ${NAME}` })
      .click();
    const remove = page.getByRole("alertdialog", { name: /^remove repository$/i });
    await expect(remove).toContainText(/token/i);
    await expect(remove).toContainText(/reported data/i);
    await remove.getByRole("button", { name: /^remove repository$/i }).click();
    await expect(row(page, NAME)).toHaveCount(0);
    expect(await towerRepositoryNames()).toEqual([]);
  });

  test("SC-06: the stale threshold shows its source; clearing returns to the default", async ({
    page,
  }) => {
    await page.goto("/tower");
    await register(page, NAME);
    await closeReveal(page);
    const r = row(page, NAME);
    await expect(r.getByTestId("threshold-in-effect")).toHaveText("24 hours, default");

    await r.getByLabel(/stale after/i).fill("48");
    await r.getByRole("button", { name: /^save threshold$/i }).click();
    await expect(r.getByTestId("threshold-in-effect")).toHaveText("48 hours, this repository");
    await page.reload();
    await expect(row(page, NAME).getByTestId("threshold-in-effect")).toHaveText(
      "48 hours, this repository",
    );

    await row(page, NAME)
      .getByRole("button", { name: /^use default$/i })
      .click();
    await expect(row(page, NAME).getByTestId("threshold-in-effect")).toHaveText(
      "24 hours, default",
    );
    await page.reload();
    await expect(row(page, NAME).getByTestId("threshold-in-effect")).toHaveText(
      "24 hours, default",
    );
  });

  test("SC-08: narrow viewport; keyboard only; rotate is unreachable while a reveal is open", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tower");
    // The shell's 212px sidebar is outside this story (DESIGN.md §9 sets no
    // breakpoint below 1024px); collapse it, as an operator on a phone would.
    await page.getByRole("button", { name: /collapse sidebar/i }).click();
    // The collapse animates its width; measure only once it has settled.
    const nav = page.getByRole("navigation", { name: "Primary" });
    await expect.poll(async () => (await nav.boundingBox())?.width).toBeLessThanOrEqual(53);
    // No horizontal overflow anywhere: the document (the shell is 100dvh with
    // overflow hidden, so it can never scroll sideways), the shell's scrolling
    // <main> (overflow-y auto, so it WOULD scroll sideways), and the page body.
    // Returns the elements that overflow (empty when everything fits), so a
    // failure names the offender and its widths.
    const overflowing = () =>
      page.evaluate(() =>
        (
          [
            ["document", document.documentElement],
            ["main", document.querySelector("main")!],
            ["tower-page", document.querySelector('[data-testid="tower-page"]')!],
          ] as const
        )
          .filter(([, el]) => el.scrollWidth > el.clientWidth + 1)
          .map(([name, el]) => `${name} ${el.scrollWidth}>${el.clientWidth}`),
      );
    const fits = async () => expect(await overflowing()).toEqual([]);
    await fits();

    const reveal = page.getByRole("dialog", { name: /copy the tower token/i });
    const inReveal = () =>
      page.evaluate(
        () =>
          !!document.activeElement?.closest('[role="dialog"][aria-label="Copy the tower token"]'),
      );

    // Register with the keyboard.
    await page
      .getByRole("button", { name: /^register repository$/i })
      .first()
      .focus();
    await page.keyboard.press("Enter");
    const dlg = page.getByRole("dialog", { name: /^register repository$/i });
    expect((await dlg.boundingBox())!.width).toBeLessThanOrEqual(390);
    await expect(dlg.getByLabel(/^repository$/i)).toBeFocused();
    await page.keyboard.type(NAME);
    await page.keyboard.press("Enter");
    await expect(reveal).toBeVisible();
    const t1 = await reveal.getByLabel(/^token$/i).inputValue();
    expect((await reveal.boundingBox())!.width).toBeLessThanOrEqual(390);
    await fits();

    // D-51 is unreachable by design: while the reveal is open, Tab and
    // Shift+Tab never leave it, so the row's rotate control cannot be reached.
    expect(await inReveal()).toBe(true);
    for (const key of ["Tab", "Shift+Tab"]) {
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press(key);
        expect(await inReveal()).toBe(true);
      }
    }
    await page.keyboard.press("Escape");
    await expect(reveal).toBeVisible();

    // Close it with the keyboard; focus returns to the page.
    await reveal.getByRole("button", { name: /i.ve stored it/i }).focus();
    await page.keyboard.press("Enter");
    await expect(reveal).toBeHidden();
    expect(await page.content()).not.toContain(t1);

    // Rotate with the keyboard: Enter on the control, Tab to confirm, Enter.
    const rotate = row(page, NAME).getByRole("button", { name: `Rotate token for ${NAME}` });
    await rotate.focus();
    await page.keyboard.press("Enter");
    const confirmDlg = page.getByRole("alertdialog", { name: /^rotate token$/i });
    await expect(confirmDlg.getByRole("button", { name: /^cancel$/i })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(confirmDlg.getByRole("button", { name: /^rotate token$/i })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(reveal).toBeVisible();
    const t2 = await reveal.getByLabel(/^token$/i).inputValue();
    expect(t2).toMatch(TOKEN);
    expect(t2).not.toBe(t1);
    expect(await page.content()).not.toContain(t1);
    await reveal.getByRole("button", { name: /i.ve stored it/i }).focus();
    await page.keyboard.press("Enter");
    await expect(reveal).toBeHidden();
    await expect(rotate).toBeFocused();
    await fits();
  });

  test("SN-09: an unauthenticated Server Action POST to /tower is refused before the action runs", async ({
    page,
    playwright,
    baseURL,
  }) => {
    await page.goto("/tower");
    await register(page, NAME);
    await closeReveal(page);

    // Capture the browser's real register action request (its action id and body).
    const dlg = await openRegister(page);
    await dlg.getByLabel(/^repository$/i).fill(NAME);
    const [actionReq] = await Promise.all([
      page.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]),
      dlg.getByRole("button", { name: /^register$/i }).click(),
    ]);
    await expect(dlg.getByRole("alert")).toContainText(/already registered/i);
    const headers = { ...actionReq.headers() };
    for (const h of ["cookie", "content-length", "host"]) delete headers[h];
    const body = actionReq.postData() ?? "";
    expect(body).toContain(NAME);

    // Positive control: the same request WITH the session reaches the action.
    const authed = await page.request.post("/tower", { headers, data: body, maxRedirects: 0 });
    expect(authed.status()).toBe(200);
    expect(await authed.text()).toContain("already_registered");

    // No session: refused by the gate, and a new name proves nothing ran.
    const anon = await playwright.request.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const res = await anon.post("/tower", {
        headers,
        data: body.replace(NAME, "e2e/sn09"),
        maxRedirects: 0,
      });
      expect([302, 303, 307]).toContain(res.status());
      expect(res.headers()["location"]).toMatch(/\/login/);
      expect(await res.text()).not.toContain("twr_");
    } finally {
      await anon.dispose();
    }
    expect(await towerRepositoryNames()).toEqual([NAME]);
  });

  test.describe("logged out", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("SC-07: /tower redirects to /login and leaks no repository name", async ({
      page,
      playwright,
      baseURL,
    }) => {
      // A repository exists, registered straight in the database.
      await withDb((c) =>
        c.query(`insert into tower_repositories (full_name) values ($1)`, [NAME]),
      );
      const anon = await playwright.request.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
      });
      try {
        const raw = await anon.get("/tower", { maxRedirects: 0 });
        expect([302, 303, 307]).toContain(raw.status());
        expect(raw.headers()["location"]).toMatch(/\/login/);
        expect(await raw.text()).not.toContain(NAME);
      } finally {
        await anon.dispose();
      }

      await page.goto("/tower");
      await expect(page).toHaveURL(/\/login/);
      expect(await page.content()).not.toContain(NAME);
    });
  });
});
