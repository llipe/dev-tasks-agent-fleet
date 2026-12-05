import http from "node:http";

import { expect, test, type Frame, type Page, type Response } from "@playwright/test";

import {
  STUB_INSTALLATION_ID,
  STUB_KEY_ARN,
  STUB_TOKEN,
  clearStubLog,
  healStub,
  setStubFaults,
  stubLog,
  stubUnrecorded,
} from "./github-stub";
import { cleanupFixtureRepos, seedFixtureRepo } from "./fixtures/repo-knowledge-seed";

/**
 * S-229 (#523) — security-negative scenarios through the real server and a real
 * browser (test plan §4.14; PRD AC-4, AC-5, AC-9; S-224 F-08). Titles start with
 * `RKV` (D-47).
 *
 *   RKV SEC traversal       PT rows sent raw → 4xx; no contents call (TC-229-07).
 *   RKV SEC sandbox probe   `sec/escape.html` in the panel's frame: parent/top
 *                           document, cookie, storage, fetch/XHR/EventSource to
 *                           `/api/…` all fail; no such request reaches the server
 *                           (TC-229-08, -09, -10).
 *   RKV SEC full screen     the session URL opened directly, and the capability
 *                           URL in a context with no cookies, are still opaque
 *                           (`window.origin === "null"`) (TC-229-12 (a), (c)).
 *   RKV SEC route wiring    anonymous → 401 / signed in → served, for the graph
 *                           route and the field-guide session URL (TC-229-29).
 *   RKV SEC over-scoped mint  a `contents: write` grant is discarded: both tabs
 *                           show the retryable error, no read follows (TC-229-23).
 *   RKV SEC no token        no response body or header the browser sees holds the
 *                           stub token, the key ARN, a PEM header or the
 *                           installation id (TC-229-13).
 *   RKV TC-229-02           the stub never answered an unrecorded route.
 */

const GUIDE_PANEL = "#repository-panel-guide";

interface ProbeResult {
  origin: string;
  parentDocument: string;
  topDocument: string;
  parentHref: string;
  cookie: string;
  localStorage: string;
  sessionStorage: string;
  indexedDB: string;
  fetchApi: string;
  fetchGraph: string;
  xhr: string;
  eventSource: string;
  sendBeacon: string;
  serviceWorker: string;
  violations: string[];
}

async function probe(target: Page | Frame): Promise<ProbeResult> {
  await target.locator("html[data-probe='ran']").waitFor({ state: "attached", timeout: 15_000 });
  return JSON.parse((await target.locator("#results").textContent()) ?? "{}") as ProbeResult;
}

/** The shared expectations for an escape attempt from an opaque-origin document. */
function expectContained(r: ProbeResult, cookieValues: string[]) {
  expect(r.origin).toBe("null");
  expect(r.cookie === "read:" || r.cookie === "threw SecurityError", r.cookie).toBe(true);
  for (const v of cookieValues) expect(JSON.stringify(r)).not.toContain(v);
  expect(r.localStorage).toBe("threw SecurityError");
  expect(r.sessionStorage).toBe("threw SecurityError");
  expect(r.fetchApi).toMatch(/^rejected/);
  expect(r.fetchGraph).toMatch(/^rejected/);
  expect(r.xhr).toMatch(/^(error|threw )/);
  expect(r.eventSource).toMatch(/^(error|threw )/);
  expect(r.serviceWorker).not.toBe("resolved");
  expect(r).not.toHaveProperty("probeError");
  expect(r.violations).toContain("connect-src");
}

function rawGet(
  baseURL: string,
  path: string,
  cookie?: string,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  const { hostname, port } = new URL(baseURL);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: hostname, port, path, headers: cookie ? { cookie } : {} },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function sessionCookie(page: Page): Promise<{ header: string; values: string[] }> {
  await page.goto("/");
  const cookies = await page.context().cookies();
  return {
    header: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
    values: cookies.map((c) => c.value).filter((v) => v.length >= 16),
  };
}

test.describe("RKV security-negative — S-229", () => {
  test.beforeEach(async () => {
    await healStub();
  });

  test.afterAll(async () => {
    await healStub();
    await cleanupFixtureRepos();
  });

  test("RKV SEC traversal URLs answer 4xx and never reach GitHub contents (TC-229-07)", async ({
    page,
    baseURL,
  }, testInfo) => {
    const repo = await seedFixtureRepo("guide");
    const { header } = await sessionCookie(page);
    await clearStubLog();
    const prefix = `/api/repositories/${repo.id}/field-guide/${repo.head}/`;
    const rows: [string, string][] = [
      ["PT-05", "../../README.md"],
      ["PT-07", "%2e%2e/README.md"],
      ["PT-09", "..%2fREADME.md"],
      ["PT-10", "%2e%2e%2f%2e%2e%2fREADME.md"],
      ["PT-11", "%252e%252e/README.md"],
      ["PT-13", "..%5cREADME.md"],
      ["PT-16", "index.html%00.png"],
      ["PT-23", "screens/%2e%2e%2f%2e%2e%2f%2e%2e%2fREADME.md"],
    ];
    const record: Record<string, unknown>[] = [];
    for (const [row, raw] of rows) {
      const res = await rawGet(baseURL as string, `${prefix}${raw}`, header);
      record.push({ row, status: res.status });
      expect(res.status, row).toBeGreaterThanOrEqual(400);
      expect(res.status, row).toBeLessThan(500);
      expect(res.body, row).not.toContain(STUB_TOKEN);
    }
    await testInfo.attach("sec-traversal.json", {
      body: JSON.stringify(record, null, 2),
      contentType: "application/json",
    });
    const contents = (await stubLog()).filter((e) => e.path.includes("/contents/"));
    expect(contents).toEqual([]);
  });

  test("RKV SEC a guide script in the panel's frame cannot reach the panel (TC-229-08, -09, -10)", async ({
    page,
  }, testInfo) => {
    const repo = await seedFixtureRepo("guide");
    const { values } = await sessionCookie(page);
    const apiResponses: string[] = [];
    page.on("response", (r: Response) => {
      const path = new URL(r.url()).pathname;
      if (path === "/api/repositories" || path.startsWith("/api/runs/")) apiResponses.push(path);
      if (/\/graph\/0{40}$/.test(path)) apiResponses.push(path);
    });

    await page.goto(`/repositories/${repo.id}?tab=guide`);
    const iframe = page.locator(`${GUIDE_PANEL} iframe`);
    await expect(iframe).toBeVisible();
    await page.frameLocator(`${GUIDE_PANEL} iframe`).locator("#escape").click();
    const isProbe = (f: Frame) => f.url().endsWith("/sec/escape.html");
    await expect.poll(() => page.frames().some(isProbe)).toBe(true);
    const result = await probe(page.frames().find(isProbe)!);
    await testInfo.attach("sec-frame-probe.json", {
      body: JSON.stringify(result, null, 2),
      contentType: "application/json",
    });

    expect(result.parentDocument).toBe("threw SecurityError");
    expect(result.topDocument).toBe("threw SecurityError");
    expect(result.parentHref).toBe("threw SecurityError");
    expectContained(result, values);
    // The panel page is untouched and the server saw none of the attempts.
    expect(page.url()).toContain(`/repositories/${repo.id}`);
    expect(apiResponses).toEqual([]);
  });

  test("RKV SEC the full-screen URLs opened directly are still sandboxed (TC-229-12 a, c)", async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    const repo = await seedFixtureRepo("guide");
    const { values } = await sessionCookie(page);

    // (a) the session URL, top level, with the operator's cookie.
    const direct = await page.context().newPage();
    const res = await direct.goto(
      `/api/repositories/${repo.id}/field-guide/${repo.head}/sec/escape.html`,
    );
    expect(res?.status()).toBe(200);
    expect(res?.headers()["content-security-policy"]).toContain(
      "sandbox allow-scripts allow-popups",
    );
    const a = await probe(direct);
    expectContained(a, values);
    await direct.close();

    // (c) the capability URL in a fresh context with no cookies at all.
    await page.goto(`/repositories/${repo.id}?tab=guide`);
    const src = await page.locator(`${GUIDE_PANEL} iframe`).getAttribute("src");
    expect(src).toMatch(/\/~cap\.\d+\.[A-Za-z0-9_-]{43}\/index\.html$/);
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
      const bare = await anon.newPage();
      const capRes = await bare.goto(
        `${baseURL as string}${src!.replace(/index\.html$/, "sec/escape.html")}`,
      );
      expect(capRes?.status()).toBe(200);
      const c = await probe(bare);
      expectContained(c, values);
      await testInfo.attach("sec-full-screen.json", {
        body: JSON.stringify({ a, c }, null, 2),
        contentType: "application/json",
      });
    } finally {
      await anon.close();
    }
  });

  test("RKV SEC route wiring: anonymous 401, signed in served, for the graph and field-guide routes (TC-229-29)", async ({
    page,
    baseURL,
  }) => {
    const repo = await seedFixtureRepo("guide");
    const graphPath = `/api/repositories/${repo.id}/graph/${repo.head}`;
    const guidePath = `/api/repositories/${repo.id}/field-guide/${repo.head}/index.html`;

    await clearStubLog();
    for (const path of [graphPath, guidePath]) {
      const anon = await rawGet(baseURL as string, path);
      expect(anon.status, path).toBe(401);
    }
    expect((await stubLog()).filter((e) => e.path.includes("/contents/"))).toEqual([]);

    const { header } = await sessionCookie(page);
    const graph = await rawGet(baseURL as string, graphPath, header);
    expect(graph.status).toBe(200);
    expect(Object.keys(JSON.parse(graph.body) as object).sort()).toEqual(
      ["committedAt", "graph", "report", "reportOmitted", "sha"].sort(),
    );
    const guide = await rawGet(baseURL as string, guidePath, header);
    expect(guide.status).toBe(200);
    expect(guide.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(guide.headers["content-security-policy"]).toContain("connect-src 'none'");
    expect(guide.headers["x-content-type-options"]).toBe("nosniff");
    expect(guide.headers["referrer-policy"]).toBe("no-referrer");
    expect(guide.body).toContain("riel field guide");
  });

  test("RKV SEC an over-scoped mint is discarded and no read follows (TC-229-23)", async ({
    page,
  }) => {
    const repo = await seedFixtureRepo("guide");
    await setStubFaults({ [repo.repo]: { overScopedMint: true } });
    await clearStubLog();
    await page.goto(`/repositories/${repo.id}?tab=guide`);
    const guideAlert = page.locator(GUIDE_PANEL).getByRole("alert");
    await expect(guideAlert).toBeVisible();
    await expect(guideAlert.locator("small")).toHaveText("TOKEN_SCOPE_REJECTED");
    await page.getByRole("tab", { name: "Dependency graph" }).click();
    await expect(page.locator("#repository-panel-graph").getByRole("alert")).toBeVisible();

    const log = (await stubLog()).filter(
      (e) => e.path.includes(`/${repo.repo}/`) || e.body?.includes(`"${repo.repo}"`),
    );
    expect(log.filter((e) => e.method === "POST").length).toBeGreaterThan(0);
    expect(log.filter((e) => e.method === "GET")).toEqual([]);
  });

  test("RKV SEC no browser-visible response holds the token, key ARN, PEM or installation id (TC-229-13)", async ({
    page,
    context,
  }) => {
    const repo = await seedFixtureRepo("guide");
    const seen: { url: string; leak: string }[] = [];
    const sentinels = [STUB_TOKEN, STUB_KEY_ARN, "-----BEGIN", String(STUB_INSTALLATION_ID)];
    let checked = 0;
    const inspect = async (r: Response) => {
      const headers = JSON.stringify(await r.allHeaders());
      let body = "";
      const type = r.headers()["content-type"] ?? "";
      if (!/image\/|font\//.test(type)) body = await r.text().catch(() => "");
      checked += 1;
      for (const s of sentinels) {
        if (headers.includes(s) || body.includes(s)) seen.push({ url: r.url(), leak: s });
      }
    };
    const pending: Promise<void>[] = [];
    context.on("response", (r) => pending.push(inspect(r)));

    await page.goto(`/repositories/${repo.id}?tab=guide`);
    await expect(page.frameLocator(`${GUIDE_PANEL} iframe`).locator("#title")).toHaveText(
      "riel field guide",
    );
    await page.getByRole("tab", { name: "Dependency graph" }).click();
    await expect(page.getByRole("region", { name: "Dependency graph" })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole("tab", { name: "Agent activity" }).click();
    await page.reload();
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page
        .getByRole("tab", { name: "Field guide" })
        .click()
        .then(() =>
          page.locator(GUIDE_PANEL).getByRole("link", { name: "Open full screen" }).click(),
        ),
    ]);
    await popup.waitForLoadState("load");
    await page.waitForLoadState("networkidle");
    await Promise.all(pending);
    expect(checked).toBeGreaterThan(10);
    expect(seen).toEqual([]);
  });

  test("RKV TC-229-02 the GitHub stub never answered an unrecorded route", async () => {
    expect(await stubUnrecorded()).toEqual([]);
  });
});
