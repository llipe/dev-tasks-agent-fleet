import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { withDb } from "./fixtures/seed";
import { resetTowerRepositories, towerRepositoryNames, towerSnapshot } from "./fixtures/tower-seed";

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
    await page.goto("/tower");
    await expect(page.getByRole("heading", { level: 1, name: "Control Tower" })).toBeVisible();

    // Every response is captured from before the register (SC-02). Each is
    // tagged with whether the reveal had closed, so the "never again" check
    // below runs only over what came after, and a positive control proves the
    // capture would have seen the token if it were there.
    let closed = false;
    const captured: Promise<{
      url: string;
      afterClose: boolean;
      action: boolean;
      document: boolean;
      body: string;
    }>[] = [];
    page.on("response", (res) => {
      const afterClose = closed;
      const req = res.request();
      captured.push(
        res
          .text()
          .catch(() => "")
          .then((body) => ({
            url: res.url(),
            afterClose,
            action: req.method() === "POST" && !!req.headers()["next-action"],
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

    await closeReveal(page);
    closed = true;
    await expect(row(page, NAME)).toBeVisible();

    // SC-02: never again — reload, back and forward, document, URL, storage.
    await page.reload();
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
    await page.waitForLoadState("networkidle");
    const responses = await Promise.all(captured);
    // Positive control: the register action's response was captured and carries
    // the token, and the reloaded /tower documents were captured with the row.
    expect(responses.some((r) => !r.afterClose && r.action && r.body.includes(secret))).toBe(true);
    const docs = responses.filter(
      (r) => r.afterClose && r.document && new URL(r.url).pathname === "/tower",
    );
    expect(docs.length).toBeGreaterThan(0);
    expect(docs.some((r) => r.body.includes(NAME))).toBe(true);
    for (const r of responses.filter((x) => x.afterClose)) {
      expect(r.body, r.url).not.toContain(secret);
      expect(r.url).not.toContain(secret);
    }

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
    await page.goto("/tower");
    const t1 = await register(page, NAME);
    await closeReveal(page);

    await row(page, NAME)
      .getByRole("button", { name: `Rotate token for ${NAME}` })
      .click();
    await confirm(page, /^rotate token$/i, /^rotate token$/i);
    const reveal = page.getByRole("dialog", { name: /copy the tower token/i });
    const t2 = await reveal.getByLabel(/^token$/i).inputValue();
    expect(t2).toMatch(TOKEN);
    expect(t2).not.toBe(t1);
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
    // No horizontal overflow anywhere: the document (the shell is 100dvh with
    // overflow hidden, so it can never scroll sideways), the shell's scrolling
    // <main> (overflow-y auto, so it WOULD scroll sideways), and the page body.
    const fits = () =>
      page.evaluate(() =>
        [
          document.documentElement,
          document.querySelector("main")!,
          document.querySelector('[data-testid="tower-page"]')!,
        ].every((el) => el.scrollWidth <= el.clientWidth + 1),
      );
    expect(await fits()).toBe(true);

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
    expect(await fits()).toBe(true);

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
    expect(await fits()).toBe(true);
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
