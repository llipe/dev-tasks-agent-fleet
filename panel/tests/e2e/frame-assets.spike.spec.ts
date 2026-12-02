import { expect, test, type Request } from "@playwright/test";

/**
 * TC-223-29 — frame-asset spike (S-223 task 5.0a, DF-07, D-33 pending).
 *
 * Question: a document in `<iframe sandbox="allow-scripts allow-popups">` has an
 * opaque origin. Do its subresource requests back to the panel (image,
 * stylesheet, font) and its relative navigation (`internals.html`)
 *   (a) carry the panel session cookie (`SameSite=Lax`), so the `proxy.ts` gate
 *       answers 200 rather than 401, and
 *   (b) pass `Cross-Origin-Resource-Policy: same-origin`?
 *
 * The frame is embedded in an authenticated panel page (the operator session
 * saved by `auth.setup.ts`), pointing at the field-guide route path, which is
 * served by the spike stub with the D-23 header set. Outcome A (everything
 * loads, cookie sent, no CORP block) keeps D-22/D-23 as designed; outcome B
 * stops S-223 for D-33.
 *
 * Runs only when `FIELD_GUIDE_SPIKE=1` (the stub is disabled otherwise and the
 * real route replaced it once the spike passed). Runs in the `chromium` and
 * `webkit` projects (DF-36).
 */

const SPIKE = process.env.FIELD_GUIDE_SPIKE === "1";
const REPO_ID = "00000000-0000-4000-8000-000000000223";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const BASE = `/api/repositories/${REPO_ID}/field-guide/${SHA}/`;
const SESSION_COOKIE = /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/;

interface Evidence {
  url: string;
  resourceType: string;
  cookieSent: boolean;
  status: number | null;
  corp: string | null;
  failure: string | null;
}

test.describe("TC-223-29 frame-asset spike", () => {
  test.skip(!SPIKE, "spike stub disabled (set FIELD_GUIDE_SPIKE=1 on the server and the runner)");

  test("sandboxed frame subresources carry the session cookie and pass CORP", async ({
    page,
    browserName,
  }, testInfo) => {
    const evidence = new Map<Request, Evidence>();
    const consoleErrors: string[] = [];

    const track = (request: Request) => {
      if (!request.url().includes(BASE)) return;
      evidence.set(request, {
        url: request.url().slice(request.url().indexOf(BASE) + BASE.length),
        resourceType: request.resourceType(),
        cookieSent: false,
        status: null,
        corp: null,
        failure: null,
      });
    };
    page.on("request", track);
    page.on("requestfinished", async (request) => {
      const row = evidence.get(request);
      if (!row) return;
      const headers = await request.allHeaders();
      row.cookieSent = SESSION_COOKIE.test(headers["cookie"] ?? "");
      const response = await request.response();
      row.status = response?.status() ?? null;
      row.corp = response
        ? ((await response.allHeaders())["cross-origin-resource-policy"] ?? null)
        : null;
    });
    page.on("requestfailed", async (request) => {
      const row = evidence.get(request);
      if (!row) return;
      const headers = await request.allHeaders();
      row.cookieSent = SESSION_COOKIE.test(headers["cookie"] ?? "");
      row.failure = request.failure()?.errorText ?? "failed";
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));

    // An authenticated panel page is the embedding (top-level) document.
    await page.goto("/");
    await expect(page).not.toHaveURL(/\/login/);

    const frameAttached = page.waitForEvent("frameattached");
    await page.evaluate((src) => {
      const iframe = document.createElement("iframe");
      iframe.id = "spike-guide";
      iframe.setAttribute("sandbox", "allow-scripts allow-popups");
      iframe.setAttribute("referrerpolicy", "no-referrer");
      iframe.title = "Field guide spike";
      iframe.width = "400";
      iframe.height = "300";
      iframe.src = src;
      document.body.appendChild(iframe);
    }, `${BASE}index.html`);
    const frame = await frameAttached;
    await frame.waitForLoadState("load");

    const inFrame = await frame.evaluate(async () => {
      await document.fonts.ready;
      const img = document.getElementById("screen") as HTMLImageElement | null;
      return {
        origin: self.origin,
        title: document.getElementById("title")?.textContent ?? null,
        imageWidth: img?.naturalWidth ?? 0,
        bodyBackground: getComputedStyle(document.body).backgroundColor,
        // `document.fonts.check` is true when no face matches at all, so record
        // the face states instead (a face only exists once style.css loaded).
        fontFaces: [...document.fonts].map((f) => `${f.family}:${f.status}`),
      };
    });

    // Relative navigation inside the frame, as a guide link would do it.
    const internalsResponse = page.waitForResponse((r) => r.url().endsWith("/internals.html"));
    await frame.locator("#internals").click();
    await internalsResponse;
    const guideFrame = page.frames().find((f) => f.url().endsWith("/internals.html")) ?? frame;
    await guideFrame.waitForLoadState("load");
    const internalsTitle = await guideFrame
      .locator("#internals-title")
      .textContent({ timeout: 5_000 })
      .catch((err: Error) => `unavailable: ${err.message.split("\n")[0]}`);

    // Let trailing requestfinished handlers settle.
    await expect
      .poll(() => [...evidence.values()].every((r) => r.status !== null || r.failure !== null))
      .toBe(true);

    const rows = [...evidence.values()];
    const report = { browser: browserName, inFrame, internalsTitle, rows, consoleErrors };
    console.log(`[TC-223-29] ${JSON.stringify(report)}`);
    await testInfo.attach(`frame-asset-spike-${browserName}.json`, {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });

    // The frame document really is opaque-origin (the condition under test).
    expect(inFrame.origin).toBe("null");
    // Outcome A requires every one of these.
    const urls = rows.map((r) => r.url).sort();
    expect(urls).toEqual(
      expect.arrayContaining([
        "fonts/a.woff2",
        "index.html",
        "internals.html",
        "screens/a.webp",
        "style.css",
      ]),
    );
    for (const row of rows) {
      expect.soft(row.failure, `${row.url} failed`).toBeNull();
      expect.soft(row.status, `${row.url} status`).toBe(200);
      expect.soft(row.cookieSent, `${row.url} cookie`).toBe(true);
      expect.soft(row.corp, `${row.url} CORP header`).toBe("same-origin");
    }
    expect(inFrame.title).toBe("Field guide spike");
    expect(inFrame.imageWidth).toBe(16);
    expect(inFrame.bodyBackground).toBe("rgb(1, 2, 3)");
    expect(inFrame.fontFaces.some((f) => /^"?SpikeFont"?:loaded$/.test(f))).toBe(true);
    expect(internalsTitle).toBe("Internals");
    expect(consoleErrors).toEqual([]);
  });
});
