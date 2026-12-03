import { createHmac, hkdfSync, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import { expect, test, type Page, type Request } from "@playwright/test";

import { withDb } from "./fixtures/seed";

/**
 * TC-223-42 — frame assets through the real field-guide route with the capability URL
 * (S-223 / #517; spec §12.1, D-38). Supersedes the TC-223-29 spike (task 5.0a), whose
 * outcome B (Chromium 158: no session cookie on the opaque-origin frame's subresources,
 * and CORP `same-origin` blocking them) led to D-38. The spike stub is gone; this spec
 * drives the production route.
 *
 *   1. The page asks `/repositories/{id}/field-guide/open?sha=` for a capability URL
 *      (303) and embeds it in `<iframe sandbox="allow-scripts allow-popups">`.
 *   2. Every frame request — `index.html`, `style.css`, `screens/a.webp`,
 *      `fonts/a.woff2`, the `internals.html` navigation — is 200 with CORP
 *      `cross-origin`; the frame really is opaque-origin.
 *   3. The outbound CDN script request carries no `Referer` (the capability never
 *      leaves in one).
 *   4. "Open full screen" (the open page in a new tab) lands on the capability URL,
 *      still sandboxed (CSP `sandbox`), assets loaded.
 *   5. A capability that expires while the frame is open: the next relative navigation
 *      gets 401 `FG_CAPABILITY_INVALID`; what the frame shows is recorded (RF-09 (d)).
 *   6. No capability MAC appears in any server log line or GitHub request. Both
 *      `FIELD_GUIDE_SERVER_LOG` and `FIELD_GUIDE_GITHUB_LOG` are required when the spec
 *      runs; a missing or empty log fails the test rather than skipping the check.
 *
 * Fonts (D-39): a font fetch is a CORS request; from the opaque-origin frame it carries
 * `Origin: null`. The route answers a capability-authorised font 200 with
 * `Access-Control-Allow-Origin: *` (and nothing else from the `Access-Control-*`
 * family), so the guide's own face loads. Every other frame response carries no
 * `Access-Control-Allow-*` header; both are asserted here.
 *
 * Needs a server whose GitHub and Secrets Manager calls are answered by
 * `fixtures/github-stub.preload.mjs` (`NODE_OPTIONS=--import …`,
 * `FIELD_GUIDE_GITHUB_STUB=1`), so it runs only when `FIELD_GUIDE_E2E=1` (TESTING.md).
 * The repository comes from `FIELD_GUIDE_REPO_ID`, or is seeded with its own
 * installation row. Minting an expiring capability needs `SUPABASE_SERVICE_ROLE_KEY`
 * in the runner (the same value the server derives its key from).
 * Runs in the `chromium` and `webkit` projects (DF-36).
 */

const ENABLED = process.env.FIELD_GUIDE_E2E === "1";
const SHA = process.env.FIELD_GUIDE_SHA ?? "0123456789abcdef0123456789abcdef01234567";
const SERVER_LOG = process.env.FIELD_GUIDE_SERVER_LOG;
const GITHUB_LOG = process.env.FIELD_GUIDE_GITHUB_LOG;
const CDN_PROBE = "https://cdn.jsdelivr.net/npm/fg-probe@1/probe.js";
/**
 * The probe body the test serves for CDN_PROBE. The fixture pins it with SRI
 * (`integrity` + `crossorigin="anonymous"`), so every answer must be these exact
 * bytes and must carry `Access-Control-Allow-Origin` (a CORS request from the
 * opaque-origin frame sends `Origin: null`).
 */
const CDN_PROBE_BODY = "document.documentElement.dataset.probe = 'ran';";
const CDN_PROBE_HEADERS = { "access-control-allow-origin": "*" };

interface Evidence {
  url: string;
  status: number | null;
  corp: string | null;
  acao: string | null;
  acac: string | null;
  failure: string | null;
}

let repoId = process.env.FIELD_GUIDE_REPO_ID ?? "";
const seeded: { repo?: string; installation?: string } = {};

/** The D-38 formula, written out independently of `lib/knowledge/capability.ts`. */
function mintAt(expSeconds: number): string | null {
  const ikm = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!ikm) return null;
  const key = Buffer.from(hkdfSync("sha256", ikm, "", "field-guide-cap-v1", 32));
  const mac = createHmac("sha256", key)
    .update(`${repoId}|${SHA}|${expSeconds}`)
    .digest("base64url");
  return `${expSeconds}.${mac}`;
}

async function capabilityUrl(page: Page): Promise<string> {
  const res = await page.request.get(`/repositories/${repoId}/field-guide/open?sha=${SHA}`, {
    maxRedirects: 0,
  });
  expect(res.status()).toBe(303);
  const location = res.headers()["location"] ?? "";
  expect(location).toMatch(
    new RegExp(
      `^/api/repositories/${repoId}/field-guide/${SHA}/~cap\\.\\d+\\.[A-Za-z0-9_-]{43}/index\\.html$`,
    ),
  );
  return location;
}

async function embed(page: Page, src: string) {
  const attached = page.waitForEvent("frameattached");
  await page.evaluate((url) => {
    const iframe = document.createElement("iframe");
    iframe.id = "guide";
    iframe.setAttribute("sandbox", "allow-scripts allow-popups");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.title = "Field guide";
    iframe.width = "400";
    iframe.height = "300";
    iframe.src = url;
    document.body.appendChild(iframe);
  }, src);
  const frame = await attached;
  await frame.waitForLoadState("load");
  return frame;
}

test.describe("TC-223-42 frame assets through the capability URL", () => {
  test.skip(!ENABLED, "needs the GitHub stub server (FIELD_GUIDE_E2E=1, see TESTING.md)");

  test.beforeAll(async () => {
    if (repoId) return;
    // CI path: seed an installation with a key ARN and a repository on it.
    seeded.installation = randomUUID();
    seeded.repo = randomUUID();
    repoId = seeded.repo;
    await withDb(async (c) => {
      await c.query(
        `insert into github_installations (id, github_org_slug, installation_id, app_id, private_key_secret_arn, is_enabled)
         values ($1, 'llipe', 990223, 990223, 'arn:aws:secretsmanager:us-east-1:000000000000:secret:fg-stub', true)`,
        [seeded.installation],
      );
      await c.query(
        `insert into repositories (id, installation_id, full_name, default_branch, is_enabled)
         values ($1, $2, 'llipe/fg-fixture', 'main', true)`,
        [seeded.repo, seeded.installation],
      );
    });
  });

  test.afterAll(async () => {
    if (!seeded.repo) return;
    await withDb(async (c) => {
      await c.query(`delete from repositories where id = $1`, [seeded.repo]);
      await c.query(`delete from github_installations where id = $1`, [seeded.installation]);
    });
  });

  test("assets load, no Referer leaves, full screen stays sandboxed, expiry gives 401", async ({
    page,
    context,
    browserName,
  }, testInfo) => {
    const base = `/api/repositories/${repoId}/field-guide/${SHA}/`;
    const evidence = new Map<Request, Evidence>();
    const cdnReferers: (string | null)[] = [];
    const consoleErrors: string[] = [];
    const macs = new Set<string>();

    await context.route(CDN_PROBE, async (route) => {
      cdnReferers.push((await route.request().allHeaders())["referer"] ?? null);
      await route.fulfill({
        status: 200,
        contentType: "text/javascript",
        headers: CDN_PROBE_HEADERS,
        body: CDN_PROBE_BODY,
      });
    });
    const track = (p: Page) => {
      p.on("request", (request) => {
        const url = request.url();
        if (!url.includes(base)) return;
        const rel = url.slice(url.indexOf(base) + base.length);
        evidence.set(request, {
          url: rel.replace(/^~cap\.[^/]+\//, "~cap/"),
          status: null,
          corp: null,
          acao: null,
          acac: null,
          failure: null,
        });
        const m = /^~cap\.\d+\.([A-Za-z0-9_-]{43})\//.exec(rel);
        if (m?.[1]) macs.add(m[1]);
      });
      p.on("requestfinished", async (request) => {
        const row = evidence.get(request);
        const response = await request.response();
        if (!row || !response) return;
        row.status = response.status();
        const headers = await response.allHeaders();
        row.corp = headers["cross-origin-resource-policy"] ?? null;
        row.acao = headers["access-control-allow-origin"] ?? null;
        row.acac = headers["access-control-allow-credentials"] ?? null;
      });
      p.on("requestfailed", (request) => {
        const row = evidence.get(request);
        if (row) row.failure = request.failure()?.errorText ?? "failed";
      });
      p.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(`${msg.location().url} ${msg.text()}`);
      });
    };
    track(page);

    // 1–3. The frame, as the repository page will embed it (S-226).
    await page.goto("/");
    await expect(page).not.toHaveURL(/\/login/);
    const src = await capabilityUrl(page);
    const frame = await embed(page, src);
    const inFrame = await frame.evaluate(async () => {
      await document.fonts.ready;
      const img = document.getElementById("screen") as HTMLImageElement | null;
      return {
        origin: self.origin,
        title: document.getElementById("title")?.textContent ?? null,
        imageWidth: img?.naturalWidth ?? 0,
        bodyBackground: getComputedStyle(document.body).backgroundColor,
        fontFaces: [...document.fonts].map((f) => `${f.family}:${f.status}`),
        probe: document.documentElement.dataset.probe ?? null,
      };
    });
    const internals = page.waitForResponse((r) => r.url().endsWith("/internals.html"));
    await frame.locator("#internals").click();
    expect((await internals).status()).toBe(200);
    const guideFrame = page.frames().find((f) => f.url().endsWith("/internals.html")) ?? frame;
    await guideFrame.waitForLoadState("load");
    const internalsTitle = await guideFrame.locator("#internals-title").textContent();

    // 4. "Open full screen": the open page in a new tab.
    const full = await context.newPage();
    track(full);
    const landed = await full.goto(`/repositories/${repoId}/field-guide/open?sha=${SHA}`);
    expect(landed?.status()).toBe(200);
    expect(full.url()).toMatch(/\/~cap\.\d+\.[A-Za-z0-9_-]{43}\/index\.html$/);
    const fullScreen = await full.evaluate(async () => {
      await document.fonts.ready;
      return {
        origin: self.origin,
        imageWidth:
          (document.getElementById("screen") as HTMLImageElement | null)?.naturalWidth ?? 0,
      };
    });
    await full.close();

    // 5. A capability that expires while the frame is open (needs the key in the runner).
    let expiry: Record<string, unknown> = {
      skipped: "SUPABASE_SERVICE_ROLE_KEY not in the runner",
    };
    const shortCap = mintAt(Math.floor(Date.now() / 1000) + 3);
    if (shortCap) {
      macs.add(shortCap.split(".")[1] as string);
      const shortFrame = await embed(page, `${base}~cap.${shortCap}/index.html`);
      const loadedTitle = await shortFrame.locator("#title").textContent();
      await page.waitForTimeout(4_500); // past exp (exp > now is required)
      const after = page.waitForResponse(
        (r) => r.url().includes(shortCap) && r.url().endsWith("/internals.html"),
      );
      await shortFrame.locator("#internals").click();
      const response = await after;
      // What the frame shows after the failed navigation (RF-09 (d)): the last iframe.
      const shown = await page
        .frameLocator("iframe >> nth=-1")
        .locator("body")
        .textContent({ timeout: 5_000 })
        .catch((err: Error) => `unavailable: ${err.message.split("\n")[0]}`);
      expiry = {
        loadedTitle,
        status: response.status(),
        body: await response.text(),
        shown,
      };
      expect(loadedTitle).toBe("Field guide fixture");
      expect(response.status()).toBe(401);
      expect(await response.text()).toBe("FG_CAPABILITY_INVALID");
    }

    await expect
      .poll(() => [...evidence.values()].every((r) => r.status !== null || r.failure !== null))
      .toBe(true);
    const rows = [...evidence.values()];
    const report = {
      browser: browserName,
      inFrame,
      internalsTitle,
      fullScreen,
      expiry,
      rows,
      cdnReferers,
      consoleErrors,
    };
    console.log(`[TC-223-42] ${JSON.stringify(report)}`);
    await testInfo.attach(`frame-assets-${browserName}.json`, {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });

    expect(inFrame.origin).toBe("null");
    expect(inFrame.title).toBe("Field guide fixture");
    expect(inFrame.imageWidth).toBe(16);
    expect(inFrame.bodyBackground).toBe("rgb(1, 2, 3)");
    expect(inFrame.probe).toBe("ran");
    expect(internalsTitle).toBe("Internals");
    expect(fullScreen.origin).toBe("null");
    expect(fullScreen.imageWidth).toBe(16);
    expect(cdnReferers.length).toBeGreaterThan(0);
    expect(cdnReferers.every((r) => r === null)).toBe(true);

    const urls = rows.map((r) => r.url);
    expect(urls).toEqual(
      expect.arrayContaining([
        "~cap/index.html",
        "~cap/style.css",
        "~cap/screens/a.webp",
        "~cap/fonts/a.woff2",
        "~cap/internals.html",
      ]),
    );
    for (const row of rows.filter((r) => !(shortCap && r.status === 401))) {
      expect.soft(row.failure, `${row.url} failed`).toBeNull();
      expect.soft(row.status, `${row.url} status`).toBe(200);
      expect.soft(row.corp, `${row.url} CORP`).toBe("cross-origin");
      // D-39: ACAO `*` on fonts only, never credentials.
      expect.soft(row.acao, `${row.url} ACAO`).toBe(row.url.endsWith(".woff2") ? "*" : null);
      expect.soft(row.acac, `${row.url} ACAC`).toBeNull();
    }
    expect(inFrame.fontFaces.some((f) => /^"?SpikeFont"?:loaded$/.test(f))).toBe(true);
    expect(consoleErrors.filter((e) => !/401/.test(e))).toEqual([]);

    // 6. The capability is in no server log line and never reaches GitHub. Under
    //    FIELD_GUIDE_E2E=1 both logs are required: a missing log is a failure, never a
    //    silent pass, and each must hold the lines it is meant to cover.
    for (const [name, env, file, marker] of [
      ["server log", "FIELD_GUIDE_SERVER_LOG", SERVER_LOG, "[field-guide]"],
      ["GitHub log", "FIELD_GUIDE_GITHUB_LOG", GITHUB_LOG, "/contents/docs/field-guide/"],
    ] as const) {
      expect(file, `${env} must name the ${name} (TESTING.md)`).toBeTruthy();
      expect(existsSync(file as string), `${name} ${file} does not exist`).toBe(true);
      const text = readFileSync(file as string, "utf8");
      expect(text, `${name} has no ${marker} line: wrong file?`).toContain(marker);
      for (const mac of macs) expect(text, `${name} carries a capability`).not.toContain(mac);
      if (name === "GitHub log") expect(text).not.toContain("~cap");
    }
  });

  test("D-34 / D-39 the guide's own font loads in the frame", async ({ page }) => {
    await routeCdnProbe(page);
    await page.goto("/");
    const frame = await embed(page, await capabilityUrl(page));
    const faces = await frame.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].map((f) => `${f.family}:${f.status}`);
    });
    expect(faces.some((f) => /^"?SpikeFont"?:loaded$/.test(f))).toBe(true);
  });
});

async function routeCdnProbe(page: Page) {
  await page.context().route(CDN_PROBE, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript",
      headers: CDN_PROBE_HEADERS,
      body: CDN_PROBE_BODY,
    }),
  );
}
