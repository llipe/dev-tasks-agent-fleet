import { randomUUID } from "node:crypto";
import http from "node:http";
import { expect, test, type Page } from "@playwright/test";

import { resetRuns, seedRun, withDb } from "./fixtures/seed";

/**
 * Wave B E2E for the repository page (S-225 / #519, task 7.8a; DF-23, D-35).
 *
 * Runs against the real panel (`next build && next start`) and the real local
 * Supabase stack, signed in through the shared operator session. Every
 * scenario either never reaches GitHub (404s, the graph route's own id check)
 * or expects the credential-failure state. Since S-229 the suite runs with the
 * GitHub + Secrets Manager stub (`github-stub.ts`), but the stub's Secrets
 * Manager fake knows only the fixture installation's key ARN: the seeded
 * `llipe/*` installation's ARN answers `ResourceNotFoundException`, so these
 * repositories still fail at the key read (`INSTALLATION_KEY_UNAVAILABLE`)
 * and never reach a GitHub route (E2E-B-06).
 *
 *   E2E-B-03  Repositories list → repository → Agent activity: three tabs,
 *             only that repository's runs, the telemetry card.
 *   E2E-B-05  At the panel's 1,024 px minimum (D-35, not 390 px): no page
 *             scrolls sideways on any tab.
 *   E2E-B-06  No usable AWS credentials: Field guide and Graph show the
 *             retryable error with a code; Agent activity works; no 500.
 *   E2E-B-07  Non-UUID, unknown and archived ids → HTTP 404 and the not-found
 *             page; the archived row's name is not in the HTML.
 *   E2E-B-08  Tab URL state: click, reload, unknown value.
 *   E2E-B-09  A disabled (not archived) repository renders with its runs.
 *   F-08      (S-224 audit) The real graph route wiring answers a signed-in
 *             request for an unknown repository with 404 GRAPH_NOT_FOUND and
 *             `Cache-Control: no-store`.
 */

interface Repo {
  id: string;
  fullName: string;
}

const created: string[] = [];

async function insertRepository(opts: {
  fullName: string;
  isEnabled?: boolean;
  archived?: boolean;
}): Promise<Repo> {
  const id = randomUUID();
  await withDb(async (c) => {
    await c.query(
      `insert into repositories (id, installation_id, full_name, default_branch, is_enabled, archived_at)
       values ($1, (select id from github_installations order by created_at limit 1), $2, 'main', $3,
               case when $4::boolean then now() else null end)`,
      [id, opts.fullName, opts.isEnabled ?? true, opts.archived ?? false],
    );
  });
  created.push(id);
  return { id, fullName: opts.fullName };
}

async function seededRepositories(): Promise<[Repo, Repo]> {
  return withDb(async (c) => {
    const res = await c.query<{ id: string; full_name: string }>(
      `select id, full_name from repositories
        where is_enabled = true and archived_at is null and full_name like 'llipe/%'
        order by full_name limit 2`,
    );
    if (res.rowCount !== 2) throw new Error("seed fixture: expected two seeded repositories");
    return [
      { id: res.rows[0]!.id, fullName: res.rows[0]!.full_name },
      { id: res.rows[1]!.id, fullName: res.rows[1]!.full_name },
    ];
  });
}

async function seedSucceeded(repositoryId: string): Promise<string> {
  return seedRun({
    status: "succeeded",
    outcome: "no_vulnerabilities",
    startedAgoSecs: 300,
    finishedAgoSecs: 120,
    repositoryId,
  });
}

function tab(page: Page, name: string) {
  return page.getByRole("tab", { name });
}

test.describe("repository page — Wave B", () => {
  test.beforeEach(async () => {
    await resetRuns();
  });

  test.afterAll(async () => {
    await resetRuns();
    await withDb(async (c) => {
      for (const id of created) await c.query(`delete from repositories where id = $1`, [id]);
    });
  });

  test("E2E-B-03 — Repositories → repository → Agent activity lists only its runs", async ({
    page,
  }) => {
    const [a, b] = await seededRepositories();
    await seedSucceeded(a.id);
    await seedSucceeded(a.id);
    await seedSucceeded(b.id);

    await page.goto("/repositories");
    await page.getByRole("link", { name: a.fullName }).click();
    await expect(page).toHaveURL(new RegExp(`/repositories/${a.id}$`));
    await expect(page.getByRole("heading", { level: 1, name: a.fullName })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(3);

    await tab(page, "Agent activity").click();
    const table = page.getByRole("table", { name: "Run history" });
    await expect(table).toBeVisible();
    // Header row + A's two runs; B's run is not listed.
    await expect(table.getByRole("row")).toHaveCount(3);
    await expect(table.getByText(b.fullName)).toHaveCount(0);
    await expect(
      page.getByText("Workflow telemetry — not yet collected. Planned in a separate PRD."),
    ).toBeVisible();
  });

  test("E2E-B-05 — at 1,024 px nothing scrolls the page sideways on any tab (D-35)", async ({
    page,
  }) => {
    const [a] = await seededRepositories();
    await seedSucceeded(a.id);
    await page.setViewportSize({ width: 1024, height: 768 });
    for (const t of ["guide", "graph", "activity"]) {
      await page.goto(`/repositories/${a.id}?tab=${t}`);
      await expect(page.getByRole("tablist")).toBeVisible();
      const overflow = await page.evaluate(() => {
        const doc = document.documentElement;
        return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth };
      });
      expect(overflow.scrollWidth, `tab=${t}`).toBeLessThanOrEqual(overflow.clientWidth);
    }
  });

  test("E2E-B-06 — without usable AWS credentials the artifact tabs show a retryable error", async ({
    page,
  }) => {
    const [a] = await seededRepositories();
    await seedSucceeded(a.id);

    const response = await page.goto(`/repositories/${a.id}?tab=guide`);
    expect(response?.status()).toBe(200);
    const guideError = page.locator("#repository-panel-guide").getByRole("alert");
    await expect(guideError).toBeVisible();
    await expect(guideError.getByRole("button", { name: /retry/i })).toBeVisible();
    await expect(guideError.locator("small")).toHaveText(/^[A-Z_]+$/);

    await tab(page, "Dependency graph").click();
    await expect(page.locator("#repository-panel-graph").getByRole("alert")).toBeVisible();

    await tab(page, "Agent activity").click();
    await expect(page.getByRole("table", { name: "Run history" })).toBeVisible();
  });

  test("E2E-B-07 — non-UUID, unknown and archived ids answer 404", async ({ page }) => {
    const archived = await insertRepository({
      fullName: `e2e/archived-${randomUUID().slice(0, 8)}`,
      archived: true,
    });
    for (const id of ["abc", randomUUID(), archived.id]) {
      const response = await page.goto(`/repositories/${id}`);
      expect(response?.status(), id).toBe(404);
      await expect(page.getByText(/could not be found|404/i).first()).toBeVisible();
      expect(await page.content()).not.toContain(archived.fullName);
    }
  });

  test("E2E-B-08 — the tab lives in ?tab= and survives a reload", async ({ page }) => {
    const [a] = await seededRepositories();
    await page.goto(`/repositories/${a.id}`);
    await expect(tab(page, "Field guide")).toHaveAttribute("aria-selected", "true");

    await tab(page, "Dependency graph").click();
    await expect(page).toHaveURL(/\?tab=graph$/);
    await tab(page, "Agent activity").click();
    await expect(page).toHaveURL(/\?tab=activity$/);

    await page.reload();
    await expect(tab(page, "Agent activity")).toHaveAttribute("aria-selected", "true");

    await page.goto(`/repositories/${a.id}?tab=foo`);
    await expect(tab(page, "Field guide")).toHaveAttribute("aria-selected", "true");
  });

  test("E2E-B-09 — a disabled repository that is not archived renders with its runs", async ({
    page,
  }) => {
    const disabled = await insertRepository({
      fullName: `e2e/disabled-${randomUUID().slice(0, 8)}`,
      isEnabled: false,
    });
    await seedSucceeded(disabled.id);

    const response = await page.goto(`/repositories/${disabled.id}?tab=activity`);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("tab")).toHaveCount(3);
    await expect(page.getByRole("table", { name: "Run history" }).getByRole("row")).toHaveCount(2);
  });

  test("F-08 — the graph route answers an unknown repository with 404 GRAPH_NOT_FOUND, no-store", async ({
    page,
  }) => {
    const response = await page.request.get(
      `/api/repositories/${randomUUID()}/graph/${"a".repeat(40)}`,
    );
    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ code: "GRAPH_NOT_FOUND" });
    expect(response.headers()["cache-control"]).toBe("no-store");
  });
});

// ---------------------------------------------------------------------------
// S-223 (#517) — the field-guide route against the real server (task 5.5a; DF-18, DF-23,
// RF-01, D-38). No GitHub stub is needed: every row ends before a successful read. Raw
// paths are sent with `node:http` so nothing collapses `..` on the client side (DF-18).
//
//   E2E-B-01  every PT reject row, raw, with a session: handler rows → 404 FG_NOT_FOUND
//             with the D-23 headers; framework rows are recorded (RF-01, pinned below).
//   E2E-B-02  no session: HTML, image, SVG and graph paths → 401 from the proxy.
//   E2E-B-04  a route-generated 404 opened top level is sandboxed: opaque origin, no
//             cookie, `fetch` blocked by `connect-src`.
//   TC-223-24 non-GET methods → Next's 405; HEAD → the GET status, no body.
//   TC-223-43 release-gate probes without a capability, and with a forged one → 401.
//   S-222 carry-over: proxy path-normalisation bypass attempts (`//api/…`,
//             `/foo/../api/…`, `/%61pi/…`, `/API/…`) and the same tricks around the
//             capability prefix → never a 2xx.
//
// RF-01, as observed on Next 16.4.1 (`next start`): Next normalises dot segments (`..`,
// `%2e%2e`) before routing and matching, so those rows either leave the route (Next 404)
// or resolve inside the guide (`screens/../index.html` → `index.html`); a raw `\` or an
// empty segment gets a 308 to the slash-collapsed path; a malformed escape (`%`, `%zz`,
// truncated or overlong UTF-8) gets Next's own 500 "Internal Server Error" before any
// handler on EVERY dynamic route — no content, no FG_ code, nothing logged.
// ---------------------------------------------------------------------------

const FG_SHA = "0123456789abcdef0123456789abcdef01234567";
const FG_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-popups";

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function rawRequest(
  baseURL: string,
  path: string,
  opts: { cookie?: string; method?: string } = {},
): Promise<RawResponse> {
  const { hostname, port } = new URL(baseURL);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: hostname,
        port,
        path,
        method: opts.method ?? "GET",
        headers: opts.cookie ? { cookie: opts.cookie } : {},
      },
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

async function fieldGuideRepository(): Promise<string> {
  if (process.env.FIELD_GUIDE_REPO_ID) return process.env.FIELD_GUIDE_REPO_ID;
  return (await seededRepositories())[0].id;
}

type PtClass = "handler" | "normalised" | "escape";

/** PT reject rows as sent on the wire (test plan §4.8.1) and how they end (RF-01). */
const PT_RAW: [string, string, PtClass][] = [
  ["PT-04", "../README.md", "normalised"],
  ["PT-05", "../../README.md", "normalised"],
  ["PT-06", "screens/../index.html", "normalised"],
  ["PT-07", "%2e%2e/README.md", "normalised"],
  ["PT-08", "%2E%2E/README.md", "normalised"],
  ["PT-09", "..%2fREADME.md", "handler"],
  ["PT-10", "%2e%2e%2f%2e%2e%2fREADME.md", "handler"],
  ["PT-11", "%252e%252e/README.md", "handler"],
  ["PT-12", "%252e%252e%252fREADME.md", "handler"],
  ["PT-13", "..%5cREADME.md", "handler"],
  ["PT-14", "..\\README.md", "normalised"],
  ["PT-15", "screens\\home.webp", "normalised"],
  ["PT-16", "index.html%00.png", "handler"],
  ["PT-17", "%00", "handler"],
  ["PT-18", "index.html%2500", "handler"],
  ["PT-19", "/etc/passwd", "normalised"],
  ["PT-20", "a//b.html", "normalised"],
  ["PT-21", "./index.html", "normalised"],
  ["PT-21b", "%2e/index.html", "normalised"],
  ["PT-22", "a%2fb.html", "handler"],
  ["PT-23", "screens/%2e%2e%2f%2e%2e%2f%2e%2e%2fREADME.md", "handler"],
  ["PT-24", "%", "escape"],
  ["PT-24b", "%zz", "escape"],
  ["PT-24c", "%E0%A4%A", "escape"],
  ["PT-25", "%c0%ae%c0%ae/README.md", "escape"],
  ["PT-30", "a%3Fref%3Dmain.html", "handler"],
  ["PT-31", "a%23b.html", "handler"],
  ["PT-32", "a".repeat(4_096), "handler"],
  ["PT-39", "100%25.html", "handler"],
  ["PT-40", "a%3Fb.html", "handler"],
  ["PT-40b", "%3F.html", "handler"],
  ["PT-41", "a%23.html", "handler"],
  ["PT-42", "a%01.html", "handler"],
  ["PT-42b", "a%1F.html", "handler"],
  ["PT-42c", "a%09.html", "handler"],
  ["PT-43", "a%0D%0ASet-Cookie:x.html", "handler"],
  ["PT-44", "a%7F.html", "handler"],
];

function expectFieldGuideHeaders(res: RawResponse, capability = false): void {
  expect(res.headers["content-security-policy"]).toBe(FG_CSP);
  expect(res.headers["x-content-type-options"]).toBe("nosniff");
  expect(res.headers["referrer-policy"]).toBe("no-referrer");
  expect(res.headers["cross-origin-resource-policy"]).toBe(
    capability ? "cross-origin" : "same-origin",
  );
  expect(res.headers["cache-control"]).toBe("no-store");
}

test.describe("field-guide route — Wave B (S-223)", () => {
  test("E2E-B-01 — every PT reject row, sent raw, ends in 404 or a recorded framework answer", async ({
    page,
    baseURL,
  }, testInfo) => {
    const id = await fieldGuideRepository();
    const prefix = `/api/repositories/${id}/field-guide/${FG_SHA}/`;
    await page.goto("/");
    const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
    const record: Record<string, unknown>[] = [];
    for (const [row, raw, cls] of PT_RAW) {
      const res = await rawRequest(baseURL as string, `${prefix}${raw}`, { cookie });
      record.push({ row, cls, status: res.status, location: res.headers.location ?? null });
      expect(res.body, row).not.toMatch(/^README|ghs_|arn:aws/);
      if (cls === "handler") {
        expect(res.status, row).toBe(404);
        expect(res.body, row).toBe("FG_NOT_FOUND");
        expectFieldGuideHeaders(res);
      } else if (cls === "normalised") {
        // Next resolved the dot segments or collapsed the slashes first. Never 5xx; a
        // redirect stays under this repository's field-guide prefix; a 200 can only be
        // a file inside the guide (the normalised path never leaves the route).
        // PT-06/PT-21/PT-21b normalise to a real in-guide file, so the handler reads it
        // from GitHub. The seeded installation's key is unknown to the S-229 stub, so
        // that read is a 502 FG_UPSTREAM in CI — still proof it stayed inside the route.
        const inGuide = ["PT-06", "PT-21", "PT-21b"].includes(row);
        if (inGuide && res.status === 502) {
          expect(res.body, row).toBe("FG_UPSTREAM");
          expectFieldGuideHeaders(res);
        } else {
          expect(res.status, row).toBeLessThan(500);
        }
        if (res.status === 308) {
          expect(res.headers.location, row).toMatch(
            new RegExp(`^/api/repositories/${id}/field-guide/`),
          );
        }
        if (res.status === 200) {
          expect(["PT-06", "PT-21", "PT-21b"], row).toContain(row);
          expect(res.headers["content-security-policy"], row).toBe(FG_CSP);
          expect(res.headers["content-type"], row).toBe("text/html; charset=utf-8");
        }
      } else {
        // RF-01: Next answers a malformed escape before the handler (500 on 16.4.1).
        expect([400, 500], row).toContain(res.status);
        expect(res.body, row).not.toMatch(/FG_/);
      }
    }
    await testInfo.attach("e2e-b-01.json", {
      body: JSON.stringify(record, null, 2),
      contentType: "application/json",
    });
  });

  test.describe("without a session", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("E2E-B-02 — HTML, image, SVG and graph paths → 401 from the proxy", async ({
      baseURL,
    }) => {
      const id = await fieldGuideRepository();
      for (const path of [
        `/api/repositories/${id}/field-guide/${FG_SHA}/index.html`,
        `/api/repositories/${id}/field-guide/${FG_SHA}/a.webp`,
        `/api/repositories/${id}/field-guide/${FG_SHA}/arch.svg`,
        `/api/repositories/${id}/graph/${FG_SHA}`,
      ]) {
        const res = await rawRequest(baseURL as string, path);
        expect(res.status, path).toBe(401);
        expect(JSON.parse(res.body), path).toEqual({ error: "UNAUTHORIZED" });
      }
    });

    test("TC-223-43 — gate probes without a capability, and with a forged one → 401", async ({
      baseURL,
    }) => {
      const id = await fieldGuideRepository();
      const base = `/api/repositories/${id}/field-guide/${FG_SHA}`;
      for (const file of ["index.html", "a.webp"]) {
        const plain = await rawRequest(baseURL as string, `${base}/${file}`);
        expect(plain.status).toBe(401);
        const forged = await rawRequest(
          baseURL as string,
          `${base}/~cap.${Math.floor(Date.now() / 1000) + 600}.${"A".repeat(43)}/${file}`,
        );
        expect(forged.status).toBe(401);
        expect(forged.body).toBe("FG_CAPABILITY_INVALID");
        expectFieldGuideHeaders(forged, true);
      }
    });

    test("S-222 carry-over — proxy path-normalisation tricks never reach content", async ({
      baseURL,
    }, testInfo) => {
      const id = await fieldGuideRepository();
      const tail = `repositories/${id}/field-guide/${FG_SHA}`;
      const cases = [
        `//api/${tail}/a.webp`,
        `/foo/../api/${tail}/a.webp`,
        `/%61pi/${tail}/a.webp`,
        `/API/${tail}/a.webp`,
        `/api//${tail}/a.webp`,
        `/%2561pi/${tail}/a.webp`,
        // Around the D-38 capability prefix: escaping it after the proxy skipped it.
        `/api/${tail}/~cap.x/../../../../graph/${FG_SHA}`,
        `/api/${tail}/~cap.x/%2e%2e/%2e%2e/%2e%2e/%2e%2e/graph/${FG_SHA}`,
        `/api/${tail}/~cap.x/../../../../../../runs/x/events/stream`,
        `/api/${tail}/~cap.x/../../../../../../agents/x/invoke`,
        `/api/${tail}/~cap.x%2F..%2F..%2F..%2F..%2Fgraph%2F${FG_SHA}`,
        `/api/${tail}/%7Ecap.x/a.webp`,
        `/api/${tail}/~CAP.x/a.webp`,
        `/api/repositories/${id.toUpperCase()}/field-guide/${FG_SHA}/~cap.x/a.webp`,
        `/foo/../api/${tail}/~cap.x/a.webp`,
        `//api/${tail}/~cap.x/a.webp`,
        `/%61pi/${tail}/~cap.x/a.webp`,
        `/api/repositories/${id}/field-guid%65/${FG_SHA}/~cap.x/index.html`,
      ];
      const record: Record<string, unknown>[] = [];
      for (const path of cases) {
        const res = await rawRequest(baseURL as string, path);
        record.push({ path, status: res.status, location: res.headers.location ?? null });
        expect(res.status, path).not.toBeLessThan(300);
        expect(res.status, path).toBeLessThan(500);
        if (res.status === 308) {
          // Following the redirect without a session lands on the gate.
          const next = await rawRequest(baseURL as string, res.headers.location as string);
          expect([302, 401, 404], path).toContain(next.status);
        }
      }
      await testInfo.attach("s222-carry-over.json", {
        body: JSON.stringify(record, null, 2),
        contentType: "application/json",
      });
    });
  });

  test("E2E-B-04 — a route 404 opened top level is sandboxed (opaque origin, no cookie, no fetch)", async ({
    page,
  }) => {
    const id = await fieldGuideRepository();
    const response = await page.goto(`/api/repositories/${id}/field-guide/${FG_SHA}/a%3Fb.html`);
    expect(response?.status()).toBe(404);
    expect(await response?.text()).toBe("FG_NOT_FOUND");
    const result = await page.evaluate(async () => {
      const violations: string[] = [];
      document.addEventListener("securitypolicyviolation", (e) =>
        violations.push(e.effectiveDirective),
      );
      let cookie: string;
      try {
        cookie = document.cookie;
      } catch (err) {
        cookie = `threw ${(err as Error).name}`;
      }
      let fetched: string;
      try {
        await fetch("/api/repositories");
        fetched = "resolved";
      } catch {
        fetched = "rejected";
      }
      await new Promise((r) => setTimeout(r, 100));
      return { origin: window.origin, cookie, fetched, violations };
    });
    expect(result.origin).toBe("null");
    expect(["", "threw SecurityError"]).toContain(result.cookie);
    expect(result.fetched).toBe("rejected");
    expect(result.violations).toContain("connect-src");
  });

  test("TC-223-24 — non-GET methods get Next's 405; HEAD answers like GET with no body", async ({
    page,
    baseURL,
  }, testInfo) => {
    const id = await fieldGuideRepository();
    const path = `/api/repositories/${id}/field-guide/${FG_SHA}/index.html`;
    await page.goto("/");
    const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const res = await rawRequest(baseURL as string, path, { cookie, method });
      expect(res.status, method).toBe(405);
      expect(res.body, method).not.toMatch(/<html|FG_/i);
    }
    const get = await rawRequest(baseURL as string, path, { cookie });
    const head = await rawRequest(baseURL as string, path, { cookie, method: "HEAD" });
    expect(head.status).toBe(get.status);
    expect(head.body).toBe("");
    const options = await rawRequest(baseURL as string, path, { cookie, method: "OPTIONS" });
    await testInfo.attach("tc-223-24-options.json", {
      body: JSON.stringify({ status: options.status, headers: options.headers }, null, 2),
      contentType: "application/json",
    });
    expect(options.status).toBeLessThan(500);
  });
});
