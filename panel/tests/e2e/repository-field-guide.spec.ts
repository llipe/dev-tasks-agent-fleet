import { createHmac, hkdfSync } from "node:crypto";

import { expect, test, type Page, type Request } from "@playwright/test";

import { clearStubLog, healStub, setStubFaults, stubLog } from "./github-stub";
import { resolveLocalSupabaseEnv } from "./fixtures/local-env";
import { rawGet } from "./fixtures/raw-http";
import { cleanupFixtureRepos, seedFixtureRepo } from "./fixtures/repo-knowledge-seed";

/**
 * S-229 (#523) — Field guide tab end to end against the GitHub stub (test plan
 * §4.14; PRD AC-2, AC-3, AC-6; S-226 manual 1.19). The real page, route, reader
 * and token code run under `next start`; GitHub and Secrets Manager are the
 * local stub (D-29, D-44). Titles start with `RKV` (D-47).
 *
 *   RKV AC-3  riel-shaped guide renders in the sandboxed frame; every frame
 *             request is a capability URL with CORP cross-origin; in-guide link
 *             to internals.html; header strip; no raw capability in the page.
 *   RKV AC-3  "Open full screen" opens the capability URL in a new tab, still
 *             sandboxed (S-226 manual 1.19, TC-229-12 (b)).
 *   RKV AC-2  `fixture/bare` → "not present" naming docs/field-guide/index.html.
 *   RKV AC-2  stub 503 → retryable error with a code; heal; Retry → the frame.
 *   RKV AC-6  staleness label: 31 days or 101 commits warn, 29 days / 99 do not.
 *   RKV TC-229-01 a cold page view then the field guide mint exactly once,
 *             with the exact body: the page and the route handler share one
 *             token cache per server process (#592, WC-02); every read carries
 *             the installation token and the API version.
 *   RKV TC-229-24 the guide opened twice within 60 s: one HEAD lookup, one
 *             contents read per file (LRU hits after), the same SHA both
 *             times, one mint (FR-9 end to end; issue 574 G-12).
 *   RKV SEC   an expired capability is refused on the frame route: the next
 *             in-frame relative link gets 401 `FG_CAPABILITY_INVALID`, while a
 *             live capability still serves; a moved `exp` or a session cookie
 *             does not rescue it (TC-229-26, issue 574 G-01).
 *   RKV AC-3  when the capability the page holds expires, the tab swaps the
 *             frame for Reload, the server refuses that capability, and Reload
 *             shows the guide again under a fresh one (TC-229-26).
 *
 * Expiry runs in real time on both sides: the server's clock is never faked,
 * and neither is the browser's. The server only mints one-hour capabilities
 * (`CAPABILITY_TTL_SECONDS`), so the two TC-229-26 scenarios sign a
 * short-lived one here with the D-38 formula, written out independently of
 * `lib/knowledge/capability.ts`, from the same key material the server uses.
 */

const GUIDE_PANEL = "#repository-panel-guide";

function frameLocator(page: Page) {
  return page.locator(`${GUIDE_PANEL} iframe`);
}

const CAP_SEGMENT = /~cap\.(\d+)\.([A-Za-z0-9_-]{43})\//;

/**
 * A capability for `(repoId, sha)` that expires at `exp` (Unix seconds), by
 * the D-38 formula. Throws when the key is not available to the runner: an
 * expiry scenario that cannot mint must fail, never pass by doing nothing.
 */
function mintCapability(repoId: string, sha: string, exp: number): string {
  const ikm = resolveLocalSupabaseEnv().SUPABASE_SERVICE_ROLE_KEY;
  if (!ikm) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not available to the E2E runner");
  const key = Buffer.from(hkdfSync("sha256", ikm, "", "field-guide-cap-v1", 32));
  const mac = createHmac("sha256", key).update(`${repoId}|${sha}|${exp}`).digest("base64url");
  return `${exp}.${mac}`;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

async function sessionCookieHeader(page: Page): Promise<string> {
  const cookies = await page.context().cookies();
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

async function guideFrame(page: Page) {
  const handle = await frameLocator(page).elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) throw new Error("the Field guide frame has no content frame");
  await frame.waitForLoadState("load");
  return frame;
}

test.describe("RKV Field guide — S-229", () => {
  test.beforeEach(async () => {
    await healStub();
  });

  test.afterAll(async () => {
    await healStub();
    await cleanupFixtureRepos();
  });

  test("RKV AC-3 riel-shaped guide renders in the sandboxed frame through capability URLs (TC-229-06)", async ({
    page,
  }) => {
    const repo = await seedFixtureRepo("guide");
    const frameRequests = new Map<
      Request,
      { url: string; status: number | null; corp: string | null; csp: string | null }
    >();
    const consoleErrors: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes(`/field-guide/${repo.head}/`)) {
        frameRequests.set(r, { url: r.url(), status: null, corp: null, csp: null });
      }
    });
    page.on("requestfinished", async (r) => {
      const row = frameRequests.get(r);
      const res = await r.response();
      if (!row || !res) return;
      const h = await res.allHeaders();
      row.status = res.status();
      row.corp = h["cross-origin-resource-policy"] ?? null;
      row.csp = h["content-security-policy"] ?? null;
    });
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`/repositories/${repo.id}?tab=guide`);
    const iframe = frameLocator(page);
    await expect(iframe).toBeVisible();
    await expect(iframe).toHaveAttribute("sandbox", "allow-scripts allow-popups");
    await expect(iframe).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(iframe).toHaveAttribute("title", `Field guide for ${repo.fullName}`);
    expect(await iframe.getAttribute("src")).toMatch(
      new RegExp(
        `^/api/repositories/${repo.id}/field-guide/${repo.head}/~cap\\.\\d+\\.[A-Za-z0-9_-]{43}/index\\.html$`,
      ),
    );

    const frame = await guideFrame(page);
    await expect(frame.locator("#title")).toHaveText("riel field guide");
    const inFrame = await frame.evaluate(async () => {
      const imgs = [...document.images];
      await Promise.all(imgs.map((i) => i.decode().catch(() => undefined)));
      return {
        origin: self.origin,
        widths: imgs.map((i) => [i.id, i.naturalWidth]),
      };
    });
    expect(inFrame.origin).toBe("null");
    expect(inFrame.widths).toEqual([
      ["screen-overview", 48],
      ["screen-graph", 40],
    ]);

    // Relative navigation inherits the capability (D-38).
    await frame.locator("#internals").click();
    await expect(page.frameLocator(`${GUIDE_PANEL} iframe`).locator("#internals-title")).toHaveText(
      "Internals",
    );

    // Header strip: linked short SHA, opener link, no raw capability anywhere.
    const strip = page.locator(GUIDE_PANEL);
    await expect(strip.getByRole("link", { name: repo.head.slice(0, 7) })).toHaveAttribute(
      "href",
      `https://github.com/${repo.fullName}/commit/${repo.head}`,
    );
    const opener = strip.getByRole("link", { name: "Open full screen" });
    await expect(opener).toHaveAttribute(
      "href",
      `/repositories/${repo.id}/field-guide/open?sha=${repo.head}`,
    );
    await expect(opener).toHaveAttribute("target", "_blank");
    await expect(opener).toHaveAttribute("rel", "noopener noreferrer");
    const leaked = await page.evaluate(() => ({
      hrefs: [...document.querySelectorAll("a[href]")]
        .map((a) => a.getAttribute("href") ?? "")
        .filter((h) => h.includes("~cap.")),
      text: document.body.innerText.includes("~cap."),
    }));
    expect(leaked).toEqual({ hrefs: [], text: false });

    await expect.poll(() => [...frameRequests.values()].every((r) => r.status !== null)).toBe(true);
    const rows = [...frameRequests.values()];
    const files = rows.map((r) => r.url.replace(/^.*\/~cap\.[^/]+\//, ""));
    expect(files).toEqual(
      expect.arrayContaining([
        "index.html",
        "style.css",
        "screens/overview.webp",
        "screens/graph.webp",
        "internals.html",
      ]),
    );
    for (const row of rows) {
      expect.soft(row.url, "every frame request carries the capability").toMatch(/\/~cap\.\d+\./);
      expect.soft(row.status, row.url).toBe(200);
      expect.soft(row.corp, row.url).toBe("cross-origin");
      expect.soft(row.csp, row.url).toContain("sandbox allow-scripts allow-popups");
    }
    expect(consoleErrors).toEqual([]);
  });

  test("RKV AC-3 Open full screen opens the capability URL in a new tab, still sandboxed (S-226 1.19, TC-229-12)", async ({
    page,
    context,
  }) => {
    const repo = await seedFixtureRepo("guide");
    await page.goto(`/repositories/${repo.id}?tab=guide`);
    await expect(frameLocator(page)).toBeVisible();

    const opener = await page.request.get(
      `/repositories/${repo.id}/field-guide/open?sha=${repo.head}`,
      { maxRedirects: 0 },
    );
    expect(opener.status()).toBe(303);
    expect(opener.headers()["cache-control"]).toBe("no-store");

    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.locator(GUIDE_PANEL).getByRole("link", { name: "Open full screen" }).click(),
    ]);
    await popup.waitForLoadState("load");
    expect(popup.url()).toMatch(
      new RegExp(`/field-guide/${repo.head}/~cap\\.\\d+\\.[A-Za-z0-9_-]{43}/index\\.html$`),
    );
    await expect(popup.locator("#title")).toHaveText("riel field guide");
    const inside = await popup.evaluate(() => ({ origin: self.origin, opener: window.opener }));
    expect(inside).toEqual({ origin: "null", opener: null });
    await popup.close();
  });

  test("RKV AC-2 a repository without a guide shows not present, no frame (TC-229-04)", async ({
    page,
  }) => {
    const repo = await seedFixtureRepo("bare");
    await page.goto(`/repositories/${repo.id}?tab=guide`);
    const state = page.locator(GUIDE_PANEL).getByRole("status");
    await expect(state).toContainText("Not generated yet");
    await expect(state.locator("code")).toHaveText("docs/field-guide/index.html");
    await expect(state.getByRole("link", { name: /repo-knowledge/i })).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
  });

  test("RKV AC-2 a GitHub 5xx is a retryable error; Retry after the upstream heals shows the guide (TC-229-05)", async ({
    page,
  }) => {
    const repo = await seedFixtureRepo("guide");
    await setStubFaults({ [repo.repo]: { commits: 503 } });
    await page.goto(`/repositories/${repo.id}?tab=guide`);
    const alert = page.locator(GUIDE_PANEL).getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert.locator("small")).toHaveText("UPSTREAM_SERVER");
    await expect(page.locator(GUIDE_PANEL).getByText("Not generated yet")).toHaveCount(0);
    await expect(page.locator("iframe")).toHaveCount(0);

    await healStub();
    await alert.getByRole("button", { name: /retry/i }).click();
    await expect(frameLocator(page)).toBeVisible();
    await expect(page.frameLocator(`${GUIDE_PANEL} iframe`).locator("#title")).toHaveText(
      "riel field guide",
    );
  });

  test("RKV AC-6 the staleness label warns over 30 days or 100 commits (TC-229-14)", async ({
    page,
  }) => {
    for (const [name, warning, text] of [
      ["stale-31d", "true", /31 days ago · 1 commit behind/],
      ["stale-101c", "true", /101 commits behind/],
      ["fresh-29d-99c", "false", /29 days ago · 99 commits behind/],
    ] as const) {
      const repo = await seedFixtureRepo(name);
      await page.goto(`/repositories/${repo.id}?tab=guide`);
      const label = page.locator(`${GUIDE_PANEL} [data-staleness-label]`);
      await expect(label, name).toHaveAttribute("data-warning", warning);
      await expect(label, name).toContainText(text);
      if (warning === "true") await expect(label.getByText("Stale")).toBeVisible();
    }
  });

  test("RKV TC-229-01 a cold page view then the field guide mint exactly once, exact body; every read carries the token and API version", async ({
    page,
  }, testInfo) => {
    const repo = await seedFixtureRepo("guide");
    const mine = (e: { path: string; body?: string }) =>
      e.path.includes(`/${repo.repo}/`) || e.body?.includes(`"${repo.repo}"`) === true;
    const mintsIn = (log: Awaited<ReturnType<typeof stubLog>>) =>
      log.filter((e) => mine(e) && e.method === "POST" && e.path.startsWith("/app/"));
    await clearStubLog();

    // 1. The page render alone (Agent activity shown: no frame, no graph fetch).
    await page.goto(`/repositories/${repo.id}?tab=activity`);
    await expect(page.getByRole("tab", { name: "Agent activity" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const afterPage = mintsIn(await stubLog());

    // 2. Then the frame, served by the field-guide route handler.
    await page.getByRole("tab", { name: "Field guide" }).click();
    await expect(page.frameLocator(`${GUIDE_PANEL} iframe`).locator("#title")).toHaveText(
      "riel field guide",
    );
    const log = (await stubLog()).filter(mine);
    const mints = mintsIn(log);
    await testInfo.attach("tc-229-01-stub-log.json", {
      body: JSON.stringify({ mintsAfterPageRender: afterPage.length, log }, null, 2),
      contentType: "application/json",
    });

    // The page render mints exactly once, and the field-guide route reuses that
    // token: the page and the route handler are separate Next.js bundles, but
    // they share one token cache per server process (#592, WC-02). Before the
    // fix, CI run 47559457035 showed a second mint here.
    expect(afterPage).toHaveLength(1);
    expect(mints).toHaveLength(1);
    for (const m of mints) {
      expect(m.path).toBe("/app/installations/987654321/access_tokens");
      expect(m.body).toBe(
        `{"repositories":["${repo.repo}"],"permissions":{"contents":"read","metadata":"read"}}`,
      );
      expect(m.auth).toBe("app-jwt");
      expect(m.apiVersion).toBe("2022-11-28");
    }
    const reads = log.filter((e) => e.method === "GET");
    expect(reads.length).toBeGreaterThan(0);
    for (const e of reads) {
      expect.soft(e.auth, e.path).toBe("installation-token");
      expect.soft(e.apiVersion, e.path).toBe("2022-11-28");
      expect.soft(e.status, e.path).not.toBe(501);
    }
  });

  test("RKV TC-229-24 the guide opened twice within 60 s: one HEAD lookup, one contents read per file, same SHA, one mint", async ({
    page,
  }, testInfo) => {
    const repo = await seedFixtureRepo("guide");
    const mine = (e: { path: string; body?: string }) =>
      e.path.includes(`/${repo.repo}/`) || e.body?.includes(`"${repo.repo}"`) === true;
    await clearStubLog();

    // Two cold-then-warm views of the guide, well inside the 60 s HEAD TTL.
    const shas: string[] = [];
    for (let view = 1; view <= 2; view += 1) {
      await page.goto(`/repositories/${repo.id}?tab=guide`);
      await expect(page.frameLocator(`${GUIDE_PANEL} iframe`).locator("#title")).toHaveText(
        "riel field guide",
      );
      const frame = await guideFrame(page);
      await frame.evaluate(async () => {
        await Promise.all([...document.images].map((i) => i.decode().catch(() => undefined)));
      });
      const src = (await frameLocator(page).getAttribute("src")) ?? "";
      const sha = /\/field-guide\/([0-9a-f]{40})\//.exec(src)?.[1];
      expect(sha, `view ${view} frame src`).toBeDefined();
      shas.push(sha!);
    }

    const log = (await stubLog()).filter(mine);
    await testInfo.attach("tc-229-24-stub-log.json", {
      body: JSON.stringify(log, null, 2),
      contentType: "application/json",
    });

    // The second view renders the same SHA as the first.
    expect(shas).toEqual([repo.head, repo.head]);

    // HEAD is the `commits/{branch}` lookup with the SHA media type; the guide
    // commit (`commits?path=`) and commit-date (`commits/{sha}`) reads use JSON.
    const heads = log.filter(
      (e) => e.method === "GET" && e.accept === "application/vnd.github.sha",
    );
    expect(heads, "one HEAD lookup across both views").toHaveLength(1);

    const contents = log.filter((e) => e.method === "GET" && e.path.includes("/contents/"));
    expect(contents.length).toBeGreaterThan(0);
    const perFile = new Map<string, number>();
    for (const e of contents) perFile.set(e.path, (perFile.get(e.path) ?? 0) + 1);
    for (const [path, count] of perFile) {
      expect.soft(count, `contents reads of ${path}`).toBe(1);
    }
    expect(
      [...perFile.keys()].some((p) => p.includes("/contents/docs/field-guide/index.html")),
    ).toBe(true);

    const mints = log.filter((e) => e.method === "POST" && e.path.startsWith("/app/"));
    expect(mints, "one token for both views and both bundles (#592)").toHaveLength(1);
  });

  test("RKV SEC an expired capability is refused on the frame route; a live one still serves (TC-229-26)", async ({
    page,
    baseURL,
  }, testInfo) => {
    const repo = await seedFixtureRepo("guide");
    const base = `/api/repositories/${repo.id}/field-guide/${repo.head}/`;
    await page.goto(`/repositories/${repo.id}?tab=guide`);
    const frame = await guideFrame(page);
    await expect(frame.locator("#title")).toHaveText("riel field guide");
    const liveSrc = (await frameLocator(page).getAttribute("src")) ?? "";
    expect(liveSrc).toMatch(CAP_SEGMENT);

    // The panel's own sandboxed frame, moved onto a capability that expires in
    // a few seconds instead of an hour. Before `exp` it is accepted.
    const exp = nowSeconds() + 5;
    const short = mintCapability(repo.id, repo.head, exp);
    const shortBase = `${base}~cap.${short}/`;
    const accepted = await rawGet(baseURL as string, `${shortBase}style.css`);
    expect(accepted.status, "the short capability is valid before exp").toBe(200);
    await frame.goto(`${baseURL as string}${shortBase}index.html`);
    await expect(frame.locator("#title")).toHaveText("riel field guide");
    expect(await frame.evaluate(() => self.origin)).toBe("null");

    // Wait on the server itself, not on a sleep: the same URL turns 401.
    await expect
      .poll(async () => (await rawGet(baseURL as string, `${shortBase}style.css`)).status, {
        timeout: 15_000,
        intervals: [250],
      })
      .toBe(401);
    expect(nowSeconds()).toBeGreaterThanOrEqual(exp);

    // The next relative link in the frame carries the expired capability.
    const [refused] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(`${shortBase}internals.html`)),
      frame.locator("#internals").click(),
    ]);
    const refusedHeaders = await refused.allHeaders();
    const refusedBody = await refused.text();
    const shown = await page
      .frameLocator(`${GUIDE_PANEL} iframe`)
      .locator("body")
      .textContent({ timeout: 5_000 })
      .catch((err: Error) => `unavailable: ${err.message.split("\n")[0]}`);

    // Controls, taken at the same moment.
    const cookie = await sessionCookieHeader(page);
    const [, , mac] = CAP_SEGMENT.exec(shortBase) as RegExpExecArray;
    const controls = {
      // Not a blanket refusal: the capability the page minted is still served.
      live: (await rawGet(baseURL as string, liveSrc.replace(/index\.html$/, "internals.html")))
        .status,
      // The same MAC with `exp` moved into the future (tampered claim).
      movedExp: await rawGet(baseURL as string, `${base}~cap.${exp + 600}.${mac}/internals.html`),
      // A session cookie does not rescue an expired capability URL.
      withSession: await rawGet(baseURL as string, `${shortBase}internals.html`, cookie),
    };
    await testInfo.attach("tc-229-26-expired-capability.json", {
      body: JSON.stringify(
        {
          exp,
          refused: { status: refused.status(), body: refusedBody, shown },
          controls: {
            live: controls.live,
            movedExp: { status: controls.movedExp.status, body: controls.movedExp.body },
            withSession: { status: controls.withSession.status, body: controls.withSession.body },
          },
        },
        null,
        2,
      ),
      contentType: "application/json",
    });

    expect(refused.status()).toBe(401);
    expect(refusedBody).toBe("FG_CAPABILITY_INVALID");
    expect(refusedHeaders["cache-control"]).toBe("no-store");
    expect(refusedHeaders["content-security-policy"]).toContain(
      "sandbox allow-scripts allow-popups",
    );
    expect(shown).not.toContain("Internals");
    expect(controls.live).toBe(200);
    expect(controls.movedExp.status).toBe(401);
    expect(controls.movedExp.body).toBe("FG_CAPABILITY_INVALID");
    expect(controls.withSession.status).toBe(401);
    expect(controls.withSession.body).toBe("FG_CAPABILITY_INVALID");
  });

  test("RKV AC-3 when the capability expires the tab offers Reload, and Reload restores the guide (TC-229-26)", async ({
    page,
    baseURL,
  }) => {
    const repo = await seedFixtureRepo("guide");
    const base = `/api/repositories/${repo.id}/field-guide/${repo.head}/`;
    const held = { cap: "", exp: 0, swaps: 0 };

    // The page is rendered by the real server. Only the capability it hands to
    // the tab is exchanged, once, for a correctly signed one that expires in
    // seconds: the frame URL and the `exp` prop, in the HTML and in the
    // hydration payload alike. Everything after that is real: the component's
    // timer, the server's clock, and the Reload round trip (`router.refresh()`,
    // which this handler does not touch).
    await page.route(
      (url) => url.pathname === `/repositories/${repo.id}`,
      async (route) => {
        const response = await route.fetch();
        const html = await response.text();
        const minted = CAP_SEGMENT.exec(html);
        if (!minted) throw new Error("the page document carries no capability URL");
        const [, mintedExp, mintedMac] = minted as unknown as [string, string, string];
        held.exp = nowSeconds() + 8;
        held.cap = mintCapability(repo.id, repo.head, held.exp);
        const expProp = new RegExp(`(exp\\\\?":)${mintedExp}(?!\\d)`, "g");
        const body = html
          .replaceAll(`${mintedExp}.${mintedMac}`, () => {
            held.swaps += 1;
            return held.cap;
          })
          .replace(expProp, (_m, prop: string) => {
            held.swaps += 1;
            return `${prop}${held.exp}`;
          });
        expect(body, "the one-hour capability is gone from the document").not.toContain(mintedMac);
        await route.fulfill({ response, body });
      },
      { times: 1 },
    );

    await page.goto(`/repositories/${repo.id}?tab=guide`);
    expect(held.swaps, "frame URL and exp prop were both exchanged").toBeGreaterThanOrEqual(2);
    const iframe = frameLocator(page);
    await expect(iframe).toHaveAttribute("src", `${base}~cap.${held.cap}/index.html`);
    await expect(page.frameLocator(`${GUIDE_PANEL} iframe`).locator("#title")).toHaveText(
      "riel field guide",
    );
    expect(nowSeconds(), "the guide was shown while the capability was live").toBeLessThan(
      held.exp,
    );

    // At `exp` the tab takes the frame away and offers Reload.
    const expired = page.locator(GUIDE_PANEL).getByRole("status").filter({ hasText: "expired" });
    await expect(expired).toBeVisible({ timeout: 20_000 });
    await expect(iframe).toHaveCount(0);
    expect(nowSeconds()).toBeGreaterThanOrEqual(held.exp);

    // And the server refuses the capability the page was holding.
    await expect
      .poll(
        async () => {
          const res = await rawGet(baseURL as string, `${base}~cap.${held.cap}/internals.html`);
          return `${res.status} ${res.body}`;
        },
        { timeout: 5_000, intervals: [100] },
      )
      .toBe("401 FG_CAPABILITY_INVALID");

    // Reload: a fresh render, a fresh one-hour capability, the guide again.
    await expired.getByRole("button", { name: "Reload" }).click();
    await expect(iframe).toBeVisible();
    await expect(expired).toHaveCount(0);
    const freshSrc = (await iframe.getAttribute("src")) ?? "";
    const fresh = CAP_SEGMENT.exec(freshSrc);
    expect(fresh, freshSrc).not.toBeNull();
    expect(freshSrc).not.toContain(held.cap);
    expect(Number(fresh![1])).toBeGreaterThan(nowSeconds() + 3_000);
    const restored = page.frameLocator(`${GUIDE_PANEL} iframe`);
    await expect(restored.locator("#title")).toHaveText("riel field guide");
    // The restored frame's relative links work again.
    await restored.locator("#internals").click();
    await expect(restored.locator("#internals-title")).toHaveText("Internals");
  });
});
