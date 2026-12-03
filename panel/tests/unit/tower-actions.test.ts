import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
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
const hideStore = { setHidden: vi.fn(async () => "ok" as const) };
const fakeClient = { fake: true };

vi.mock("@/lib/supabase/server", () => ({ createServerClient: vi.fn(() => fakeClient) }));
vi.mock("@/lib/tower/queries", () => ({
  towerLifecycleStore: vi.fn(() => store),
  towerHideStore: vi.fn(() => hideStore),
}));

const actions = await import("@/app/(panel)/tower/actions");
const { towerLifecycleStore, towerHideStore } = await import("@/lib/tower/queries");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("tower Server Actions", () => {
  it("TC-230-36: a `use server` module exporting the five actions of spec §6.3 plus hide and unhide", () => {
    const src = readFileSync(
      fileURLToPath(new URL("../../app/(panel)/tower/actions.ts", import.meta.url)),
      "utf8",
    );
    expect(src.trimStart().startsWith('"use server";')).toBe(true);
    expect(Object.keys(actions).sort()).toEqual([
      "hideTowerItem",
      "registerTowerRepository",
      "removeTowerRepository",
      "revokeTowerToken",
      "rotateTowerToken",
      "setTowerStaleThreshold",
      "unhideTowerItem",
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
    for (const r of refs) expect(r.from, `${r.from} → ${r.to}`).toMatch(ALLOWED_FROM);
  });

  it("TC-229-22 / A-47: the guard still flags a gallery, dynamic-segment or lib reference", () => {
    // Negative self-test on a throwaway tree: the guard above is unchanged by
    // S-229, and this proves it still catches the references it was built for.
    const root = mkdtempSync(join(tmpdir(), "tower-guard-"));
    try {
      const put = (path: string, body: string) => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), body);
      };
      put(
        "app/(panel)/tower/page.tsx",
        'import { TowerClient } from "@/components/tower/TowerClient";',
      );
      put("app/(panel)/tower/actions.ts", '"use server";');
      put(
        "components/tower/TowerClient.tsx",
        'import { rotateTowerToken } from "@/app/(panel)/tower/actions";',
      );
      put(
        "app/(panel)/dev/gallery/page.tsx",
        'import { TowerClient } from "@/components/tower/TowerClient";',
      );
      put("app/(panel)/tower/[id]/page.tsx", 'const a = await import("../actions");');
      put("lib/reexport.ts", 'export * from "../app/(panel)/tower/actions";');
      put("components/tower/nested/Deep.tsx", 'import "@/components/tower/TowerClient";');
      put("components/tower-track/ResultTrack.tsx", 'import { x } from "@/lib/tower/names";');
      put(
        "components/tower-track/nested/Leak.tsx",
        'import { a } from "@/app/(panel)/tower/actions";',
      );
      put("components/tower-track/nested/Ok.tsx", 'import { b } from "../ResultTrack";');
      put(
        "components/tower-track/nested/Escape.tsx",
        'import { c } from "../../tower/TowerClient";',
      );
      put("components/tower-track/nested/deeper/Server.ts", '"use server";\nimport "react";');
      const flagged = towerReferences(root)
        .filter((r) => !ALLOWED_FROM.test(r.from))
        .map((r) => r.from)
        .sort();
      expect(flagged).toEqual([
        "app/(panel)/dev/gallery/page.tsx",
        "app/(panel)/tower/[id]/page.tsx",
        "components/tower-track/nested/Escape.tsx",
        "components/tower-track/nested/Leak.tsx",
        "components/tower/nested/Deep.tsx",
        "lib/reexport.ts",
      ]);
      // DR-2: the tower-track allowlist walks subfolders too.
      expect(trackViolations(join(root, "components", "tower-track"))).toEqual([
        "nested/Escape.tsx imports ../../tower/TowerClient",
        "nested/Leak.tsx imports @/app/(panel)/tower/actions",
        "nested/deeper/Server.ts is a server module",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("TC-229-22 / A-47: components/tower-track/ is presentational and cannot reach the actions", () => {
    // The track components sit outside the guarded `components/tower/` set so
    // the dev gallery may import them (S-229 task 1.4). That is safe only while
    // they stay presentational: every import is on this allowlist, which has no
    // route to the actions module, components/tower/, Supabase or the network.
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const dir = join(root, "components", "tower-track");
    const files = sourceFiles(dir).map((p) => relative(dir, p).split("\\").join("/"));
    expect(files).toEqual(
      expect.arrayContaining(["ResultTrack.tsx", "NotReported.tsx", "HierarchyRow.tsx"]),
    );
    expect(trackViolations(dir)).toEqual([]);
  });

  it("TC-229-22: the dev gallery imports the track components and nothing guarded", () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const dir = join(root, "app", "(panel)", "dev", "gallery");
    const specs = readdirSync(dir)
      .filter((n) => /\.(ts|tsx)$/.test(n))
      .flatMap((n) =>
        [...readFileSync(join(dir, n), "utf8").matchAll(SPECIFIER)].map((m) => m[1]!),
      );
    expect(specs.some((s) => s.startsWith("@/components/tower-track/"))).toBe(true);
    expect(specs.filter((s) => /components\/tower\/|tower\/actions/.test(s))).toEqual([]);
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

  it("TC-230-29: hide and unhide set the flag through the service-role hide store", async () => {
    await expect(actions.hideTowerItem(ID, { kind: "issue", number: 912 })).resolves.toEqual({
      ok: true,
    });
    await expect(
      actions.unhideTowerItem(ID, { kind: "wave", prd_slug: "ops", key: "Wave A" }),
    ).resolves.toEqual({ ok: true });
    expect(towerHideStore).toHaveBeenCalledWith(fakeClient);
    expect(hideStore.setHidden).toHaveBeenNthCalledWith(
      1,
      ID,
      { kind: "issue", number: 912 },
      true,
    );
    expect(hideStore.setHidden).toHaveBeenNthCalledWith(
      2,
      ID,
      { kind: "wave", prd_slug: "ops", key: "Wave A" },
      false,
    );
  });

  it("TC-230-30: hide and unhide refuse bad input before the store", async () => {
    await expect(actions.hideTowerItem("x", { kind: "issue", number: 1 })).resolves.toMatchObject({
      code: "invalid_id",
    });
    await expect(actions.unhideTowerItem(ID, { kind: "issue", number: 0 })).resolves.toMatchObject({
      code: "invalid_target",
    });
    expect(hideStore.setHidden).not.toHaveBeenCalled();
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

/** Every .ts/.tsx/.js/.jsx/.mjs file under `dir`, recursively. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(name) ? [p] : [];
  });
}

/** Imports a presentational tower-track file may name besides its own folder. */
const TRACK_ALLOWED_IMPORT = /^(react|@\/components\/icons|@\/lib\/tower\/names|@\/lib\/format)$/;

/**
 * Every file under `dir` (recursively) that is a server module or imports
 * something off the allowlist. A relative import is allowed only when it
 * resolves inside `dir`. Paths are relative to `dir`, sorted.
 */
function trackViolations(dir: string): string[] {
  const out: string[] = [];
  for (const p of sourceFiles(dir)) {
    const name = relative(dir, p).split("\\").join("/");
    const src = readFileSync(p, "utf8");
    if (/^\s*["']use server["']/.test(src)) out.push(`${name} is a server module`);
    for (const m of src.matchAll(SPECIFIER)) {
      const spec = m[1]!;
      const ok = spec.startsWith(".")
        ? !relative(dir, resolve(dirname(p), spec)).startsWith("..")
        : TRACK_ALLOWED_IMPORT.test(spec);
      if (!ok) out.push(`${name} imports ${spec}`);
    }
  }
  return out.sort();
}

/** Files allowed to reference the tower actions module or components/tower/ (S-220 D-4). */
const ALLOWED_FROM = /^(app\/\(panel\)\/tower\/[^[\]]*|components\/tower\/[^/]+)$/;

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
