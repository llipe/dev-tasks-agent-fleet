import { expect, test } from "@playwright/test";

import { withDb } from "./fixtures/seed";
import { resetTowerRepositories } from "./fixtures/tower-seed";

/**
 * E2E — the tower read route is gated even when the repository name ends in
 * an image extension (S-225, #493; PRD AC-23; verifier Wave A rollup W-1).
 *
 * `proxy.ts` is the only authorization chokepoint (ADR-008, D-27) and the read
 * handler has no session check of its own, so the proxy matcher must not skip
 * `/api/**` paths that end in `.svg`, `.png`, … Dots are legal in GitHub
 * repository names, so `e2e/icons.svg` is a real, registrable name. Only a
 * real Next server applies the matcher, which is why this lives in E2E and not
 * in the Vitest integration project (which calls the handler directly).
 *
 * | Scenario                                              | AC                 |
 * | ----------------------------------------------------- | ------------------ |
 * | no session → 401 JSON, no repository name in the body | PRD AC-23, S-225   |
 * | positive control: with the session → 200 tree         | S-225 read contract|
 * | SC-17: no session → GET /api/tower/stream is 401 JSON  | S-232-AC-2, AC-23  |
 *
 * SC-17 (S-232, #500): the stream is gated by the same proxy. Its positive
 * control is `tower-live.spec.ts`, where the logged-in page's stream opens
 * (a request that never ends cannot be read whole here).
 */

const NAME = "e2e/icons.svg";
const PATH = `/api/tower/repositories/${NAME}`;

test.describe("tower read — image-extension repository names stay gated (W-1)", () => {
  test.beforeEach(async () => {
    await resetTowerRepositories();
    await withDb((c) => c.query(`insert into tower_repositories (full_name) values ($1)`, [NAME]));
  });
  test.afterEach(async () => {
    await resetTowerRepositories();
  });

  test("no session: GET /api/tower/repositories/e2e/icons.svg answers 401 JSON", async ({
    playwright,
    baseURL,
  }) => {
    const anon = await playwright.request.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const res = await anon.get(PATH, { maxRedirects: 0 });
      expect(res.status()).toBe(401);
      expect(res.headers()["content-type"]).toMatch(/^application\/json/);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: "UNAUTHORIZED" });
      expect(text).not.toContain(NAME);
    } finally {
      await anon.dispose();
    }
  });

  test("positive control: the same request with the operator session answers 200", async ({
    page,
  }) => {
    const res = await page.request.get(PATH, { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toMatch(/^application\/json/);
    const body = (await res.json()) as { repository?: { full_name?: string } };
    expect(body.repository?.full_name).toBe(NAME);
  });
});

test.describe("tower stream — refused without a session (S-232 SC-17)", () => {
  test("SC-17: no session: GET /api/tower/stream answers 401 JSON, not a stream and not a redirect", async ({
    playwright,
    baseURL,
  }) => {
    const anon = await playwright.request.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const res = await anon.get("/api/tower/stream", {
        maxRedirects: 0,
        headers: { accept: "text/event-stream" },
      });
      expect(res.status()).toBe(401);
      expect(res.headers()["content-type"]).toMatch(/^application\/json/);
      expect(res.headers()["content-type"]).not.toMatch(/event-stream/);
      expect(res.headers()["location"]).toBeUndefined();
      expect(await res.json()).toEqual({ error: "UNAUTHORIZED" });
    } finally {
      await anon.dispose();
    }
  });
});
