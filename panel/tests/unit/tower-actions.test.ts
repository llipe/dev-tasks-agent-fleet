import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { classifyRoute } from "@/lib/auth/route-policy";

// Layer 1 — S-220 (#488): the `/tower` Server Actions (spec §6.3). They are
// thin wrappers: build the service-role client, hand the pure cores of
// lib/domain/tower-repository-save.ts a PostgREST store and the real token
// generator. The cores are tested in tower-repository-save.test.ts and against
// Postgres in tests/integration/tower-repository.test.ts.

const ID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";

const store = {
  insertRepository: vi.fn(async () => ({ id: ID })),
  insertChangeMarker: vi.fn(async () => {}),
  insertToken: vi.fn(async () => "ok" as const),
  rotateToken: vi.fn(async () => "ok" as const),
  revokeActiveToken: vi.fn(async () => 1),
  repositoryExists: vi.fn(async () => true),
  deleteRepository: vi.fn(async () => true),
  setStaleThreshold: vi.fn(async () => true),
};
const fakeClient = { fake: true };

vi.mock("@/lib/supabase/server", () => ({ createServerClient: vi.fn(() => fakeClient) }));
vi.mock("@/lib/tower/queries", () => ({ towerLifecycleStore: vi.fn(() => store) }));

const actions = await import("@/app/(panel)/tower/actions");
const { towerLifecycleStore } = await import("@/lib/tower/queries");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("tower Server Actions", () => {
  it("is a `use server` module exporting exactly the five actions of spec §6.3", () => {
    const src = readFileSync(
      fileURLToPath(new URL("../../app/(panel)/tower/actions.ts", import.meta.url)),
      "utf8",
    );
    expect(src.trimStart().startsWith('"use server";')).toBe(true);
    expect(Object.keys(actions).sort()).toEqual([
      "registerTowerRepository",
      "removeTowerRepository",
      "revokeTowerToken",
      "rotateTowerToken",
      "setTowerStaleThreshold",
    ]);
    // Nothing in the module logs.
    expect(src).not.toMatch(/console\./);
  });

  it("SN-09 (review): /tower and its actions sit behind the session gate", () => {
    expect(classifyRoute("/tower")).toBe("ui");
  });

  it("TC-226-13: /tower and anything under it are `ui` routes", () => {
    expect(classifyRoute("/tower")).toBe("ui");
    expect(classifyRoute("/tower/anything")).toBe("ui");
  });

  it("S-220 D-4: tower actions and components are reachable only from static /tower route files", () => {
    // The proxy matcher skips image-extension paths, so a Server Action owned by
    // a dynamic-segment page or the shared layout could be reached ungated.
    // Every reference — static `import`, `export … from` re-export, dynamic
    // `import()` or `require()`, by alias or relative path — to the actions
    // module or to `components/tower/` must come from a static `/tower` route
    // file or from `components/tower/` itself. `lib/` never references them,
    // so nothing can re-export them to another route.
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const refs = towerReferences(root);
    expect(refs.map((r) => r.from)).toContain("app/(panel)/tower/page.tsx");
    expect(refs.map((r) => r.from)).toContain("components/tower/TowerClient.tsx");
    const allowed = /^(app\/\(panel\)\/tower\/[^[\]]*|components\/tower\/[^/]+)$/;
    for (const r of refs) expect(r.from, `${r.from} → ${r.to}`).toMatch(allowed);
  });

  it("registerTowerRepository returns the plain token once, through the service-role store", async () => {
    const r = await actions.registerTowerRepository("Llipe/Riel");
    expect(r).toMatchObject({ ok: true, repositoryId: ID, fullName: "llipe/riel" });
    expect(Object.keys(r).sort()).toEqual(["fullName", "ok", "repositoryId", "token"]);
    expect(towerLifecycleStore).toHaveBeenCalledWith(fakeClient);
    expect(store.insertRepository).toHaveBeenCalledWith("llipe/riel");
    if (r.ok) expect(r.token).toMatch(/^twr_[a-z2-7]{12}\.[A-Za-z0-9_-]{43}$/);
  });

  it("rotateTowerToken returns a new token from one atomic store call", async () => {
    const r = await actions.rotateTowerToken(ID);
    expect(Object.keys(r).sort()).toEqual(["ok", "token"]);
    expect(store.rotateToken).toHaveBeenCalledTimes(1);
    expect(store.revokeActiveToken).not.toHaveBeenCalled();
  });

  it("revoke, remove and threshold return typed results", async () => {
    await expect(actions.revokeTowerToken(ID)).resolves.toEqual({ ok: true });
    await expect(actions.removeTowerRepository(ID)).resolves.toEqual({ ok: true });
    await expect(actions.setTowerStaleThreshold(ID, 48)).resolves.toEqual({ ok: true });
    expect(store.setStaleThreshold).toHaveBeenCalledWith(ID, 48);
  });

  it("refuses bad input with a named error and no store call", async () => {
    await expect(actions.registerTowerRepository("nope")).resolves.toMatchObject({
      ok: false,
      code: "invalid_name",
    });
    await expect(actions.rotateTowerToken("x")).resolves.toMatchObject({ code: "invalid_id" });
    await expect(actions.revokeTowerToken(1)).resolves.toMatchObject({ code: "invalid_id" });
    await expect(actions.removeTowerRepository(null)).resolves.toMatchObject({
      code: "invalid_id",
    });
    await expect(actions.setTowerStaleThreshold(ID, 0)).resolves.toMatchObject({
      code: "invalid_threshold",
    });
    for (const fn of Object.values(store)) expect(fn).not.toHaveBeenCalled();
  });
});

const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;

/**
 * Every reference from a source file under app/, components/ or lib/ to the
 * tower actions module or to components/tower/, with both ends as paths
 * relative to panel/ (no extension on the target).
 */
function towerReferences(root: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  const rel = (p: string) => relative(root, p).split("\\").join("/");
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        walk(p);
        continue;
      }
      if (!/\.(ts|tsx|js|jsx|mjs)$/.test(name)) continue;
      const from = rel(p);
      if (from === "app/(panel)/tower/actions.ts") continue;
      for (const m of readFileSync(p, "utf8").matchAll(SPECIFIER)) {
        const spec = m[1]!;
        let target: string;
        if (spec.startsWith("@/")) target = spec.slice(2);
        else if (spec.startsWith(".")) target = rel(resolve(dirname(p), spec));
        else continue;
        target = target.replace(/\.(ts|tsx|js|jsx)$/, "").replace(/\/index$/, "");
        if (target === "app/(panel)/tower/actions" || target.startsWith("components/tower/")) {
          out.push({ from, to: target });
        }
      }
    }
  };
  for (const d of ["app", "components", "lib"]) walk(join(root, d));
  return out;
}
