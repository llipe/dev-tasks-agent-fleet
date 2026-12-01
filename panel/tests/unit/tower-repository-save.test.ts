import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  TOWER_REPOSITORY_NAME_MAX,
  normalizeTowerRepositoryName,
  resolveRegisterTowerRepository,
  resolveRemoveTowerRepository,
  resolveRevokeTowerToken,
  resolveRotateTowerToken,
  resolveSetTowerStaleThreshold,
  validateTowerStaleThreshold,
  type TowerLifecycleStore,
} from "@/lib/domain/tower-repository-save";
import { generateTowerToken } from "@/lib/tower/token";

const generate = generateTowerToken;

// Layer 1 — S-220 (#488): the pure cores behind the `/tower` Server Actions.
// The store is faked here; tests/integration/tower-repository.test.ts runs the
// same cores against real Postgres. Spec §5.1, §6.3, §13. D-29, D-50, D-51.

const ID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";
const SECRET_MARK = "SECRETMARK";

function fakeStore(overrides: Partial<TowerLifecycleStore> = {}): TowerLifecycleStore {
  return {
    insertRepository: vi.fn(async () => ({ id: ID })),
    insertChangeMarker: vi.fn(async () => {}),
    insertToken: vi.fn(async () => "ok" as const),
    rotateToken: vi.fn(async () => "ok" as const),
    revokeActiveToken: vi.fn(async () => 1),
    repositoryExists: vi.fn(async () => true),
    deleteRepository: vi.fn(async () => true),
    setStaleThreshold: vi.fn(async () => true),
    ...overrides,
  };
}

/** A generator whose secret carries a marker, to prove it never leaks into a failure. */
const markedGenerate = () => {
  const g = generateTowerToken();
  return { ...g, token: `${g.token.slice(0, 17)}${SECRET_MARK}${g.token.slice(27)}` };
};

const throws = () => vi.fn(async () => Promise.reject(new Error(`db ${SECRET_MARK}`)));

describe("normalizeTowerRepositoryName (D-50)", () => {
  it.each([
    ["llipe/riel", "llipe/riel"],
    ["Llipe/Riel", "llipe/riel"],
    ["LLIPE/RIEL", "llipe/riel"],
    ["  llipe/riel  ", "llipe/riel"],
    ["a.b_c-d/e.f_g-h", "a.b_c-d/e.f_g-h"],
  ])("%s -> %s", (raw, expected) => {
    expect(normalizeTowerRepositoryName(raw)).toBe(expected);
  });

  it.each([
    ["llipe"],
    ["llipe/riel/x"],
    ["llipe/ri el"],
    ["/riel"],
    ["llipe/"],
    [""],
    ["   "],
    ["llipe/riël"],
    [`llipe/${"r".repeat(TOWER_REPOSITORY_NAME_MAX)}`],
    ["a".repeat(500)],
  ])("rejects %j", (raw) => {
    expect(normalizeTowerRepositoryName(raw)).toBeNull();
  });

  it.each([[undefined], [null], [42], [{}], [["llipe/riel"]]])("rejects non-string %j", (raw) => {
    expect(normalizeTowerRepositoryName(raw)).toBeNull();
  });

  it("accepts a name of exactly the maximum length", () => {
    const name = `o/${"r".repeat(TOWER_REPOSITORY_NAME_MAX - 2)}`;
    expect(normalizeTowerRepositoryName(name)).toBe(name);
  });
});

describe("validateTowerStaleThreshold (D-29)", () => {
  it.each([[1], [24], [720], [null]])("accepts %j", (v) => {
    expect(validateTowerStaleThreshold(v)).toEqual({ ok: true, value: v });
  });
  it.each([[0], [721], [-1], [1.5], ["24"], [Number.NaN], [Infinity], [undefined], [true], [{}]])(
    "rejects %j",
    (v) => {
      expect(validateTowerStaleThreshold(v)).toEqual({ ok: false });
    },
  );
});

describe("resolveRegisterTowerRepository", () => {
  it("creates repository, change marker and token, and returns the plain token once", async () => {
    const store = fakeStore();
    const r = await resolveRegisterTowerRepository("Llipe/Riel", { store, generate });
    expect(r).toMatchObject({ ok: true, repositoryId: ID, fullName: "llipe/riel" });
    if (!r.ok) throw new Error("expected ok");
    expect(r.token).toMatch(/^twr_[a-z2-7]{12}\.[A-Za-z0-9_-]{43}$/);
    expect(store.insertRepository).toHaveBeenCalledWith("llipe/riel");
    expect(store.insertChangeMarker).toHaveBeenCalledWith(ID);
    const [repoId, publicId, hash] = vi.mocked(store.insertToken).mock.calls[0]!;
    expect(repoId).toBe(ID);
    expect(r.token.startsWith(`twr_${publicId}.`)).toBe(true);
    expect(Buffer.from(hash)).toHaveLength(32);
    // The store never receives the plain token or the secret.
    expect(JSON.stringify(vi.mocked(store.insertToken).mock.calls)).not.toContain(
      r.token.split(".")[1],
    );
  });

  it("returns invalid_name without touching the store", async () => {
    const store = fakeStore();
    const r = await resolveRegisterTowerRepository("llipe", { store, generate });
    expect(r).toMatchObject({ ok: false, code: "invalid_name" });
    expect(store.insertRepository).not.toHaveBeenCalled();
  });

  it("returns already_registered on a duplicate and creates nothing else", async () => {
    const store = fakeStore({ insertRepository: vi.fn(async () => "duplicate" as const) });
    const r = await resolveRegisterTowerRepository("llipe/riel", { store, generate });
    expect(r).toMatchObject({ ok: false, code: "already_registered" });
    expect(store.insertToken).not.toHaveBeenCalled();
    expect(store.insertChangeMarker).not.toHaveBeenCalled();
  });

  it("removes the half-made repository when the token or marker insert fails", async () => {
    for (const failing of ["insertToken", "insertChangeMarker"] as const) {
      const store = fakeStore({ [failing]: throws() });
      const r = await resolveRegisterTowerRepository("llipe/riel", {
        store,
        generate: markedGenerate,
      });
      expect(r).toMatchObject({ ok: false, code: "database_error" });
      expect(store.deleteRepository).toHaveBeenCalledWith(ID);
      expect(JSON.stringify(r)).not.toContain(SECRET_MARK);
    }
  });

  it("returns exactly ok, repositoryId, fullName and token: no hash or secret field", async () => {
    const r = await resolveRegisterTowerRepository("llipe/riel", { store: fakeStore(), generate });
    expect(Object.keys(r).sort()).toEqual(["fullName", "ok", "repositoryId", "token"]);
  });

  it("returns rollback_failed, not database_error, when the cleanup delete also fails (D-6)", async () => {
    const store = fakeStore({ insertToken: throws(), deleteRepository: throws() });
    const r = await resolveRegisterTowerRepository("llipe/riel", {
      store,
      generate: markedGenerate,
    });
    expect(Object.keys(r).sort()).toEqual(["code", "message", "ok"]);
    expect(r).toMatchObject({ ok: false, code: "rollback_failed" });
    expect(!r.ok && r.message).toMatch(/remove it/i);
    expect(store.deleteRepository).toHaveBeenCalledWith(ID);
    expect(JSON.stringify(r)).not.toContain(SECRET_MARK);
  });

  it("a token insert that reports not_found or active_exists also rolls back", async () => {
    for (const outcome of ["not_found", "active_exists"] as const) {
      const store = fakeStore({ insertToken: vi.fn(async () => outcome) });
      const r = await resolveRegisterTowerRepository("llipe/riel", { store, generate });
      expect(r).toMatchObject({ ok: false, code: "database_error" });
      expect(store.deleteRepository).toHaveBeenCalledWith(ID);
    }
  });

  it("a failing repository insert is a database_error", async () => {
    const r = await resolveRegisterTowerRepository("llipe/riel", {
      generate,
      store: fakeStore({ insertRepository: throws() }),
    });
    expect(r).toMatchObject({ ok: false, code: "database_error" });
  });
});

describe("resolveRotateTowerToken (one atomic store call, S-220-AC-5)", () => {
  it("rotates in one store call with the new public id and hash, and returns the token once", async () => {
    const store = fakeStore();
    const r = await resolveRotateTowerToken(ID, { store, generate });
    expect(Object.keys(r).sort()).toEqual(["ok", "token"]);
    if (!r.ok) throw new Error("expected ok");
    expect(store.rotateToken).toHaveBeenCalledTimes(1);
    const [repoId, publicId, hash] = vi.mocked(store.rotateToken).mock.calls[0]!;
    expect(repoId).toBe(ID);
    expect(r.token.startsWith(`twr_${publicId}.`)).toBe(true);
    expect(
      Buffer.from(hash).equals(createHash("sha256").update(r.token.split(".")[1]!).digest()),
    ).toBe(true);
    // No separate revoke or insert: the two happen in one transaction.
    expect(store.revokeActiveToken).not.toHaveBeenCalled();
    expect(store.insertToken).not.toHaveBeenCalled();
  });

  it("maps not_found and conflict, and returns no token with them", async () => {
    for (const [outcome, code] of [
      ["not_found", "not_found"],
      ["conflict", "conflict"],
    ] as const) {
      const r = await resolveRotateTowerToken(ID, {
        store: fakeStore({ rotateToken: vi.fn(async () => outcome) }),
        generate,
      });
      expect(Object.keys(r).sort()).toEqual(["code", "message", "ok"]);
      expect(r).toMatchObject({ ok: false, code });
    }
  });

  it("a failed rotation says the old token is still active and leaks nothing", async () => {
    const r = await resolveRotateTowerToken(ID, {
      store: fakeStore({ rotateToken: throws() }),
      generate: markedGenerate,
    });
    expect(Object.keys(r).sort()).toEqual(["code", "message", "ok"]);
    expect(r).toMatchObject({ ok: false, code: "database_error" });
    expect(!r.ok && r.message).toMatch(/old token is still active/);
    expect(JSON.stringify(r)).not.toContain(SECRET_MARK);
  });

  it("rejects an id that is not a UUID", async () => {
    const store = fakeStore();
    for (const id of ["", "x", 42, null, undefined, `${ID}x`]) {
      await expect(resolveRotateTowerToken(id, { store, generate })).resolves.toMatchObject({
        ok: false,
        code: "invalid_id",
      });
    }
    expect(store.rotateToken).not.toHaveBeenCalled();
  });
});

describe("resolveRevokeTowerToken", () => {
  it("is ok when a token was revoked, and a no-op ok when none was active (D-51)", async () => {
    await expect(resolveRevokeTowerToken(ID, { generate, store: fakeStore() })).resolves.toEqual({
      ok: true,
    });
    const store = fakeStore({ revokeActiveToken: vi.fn(async () => 0) });
    await expect(resolveRevokeTowerToken(ID, { store, generate })).resolves.toEqual({ ok: true });
    expect(store.repositoryExists).toHaveBeenCalledWith(ID);
  });

  it("is not_found for an unknown repository, database_error on failure", async () => {
    await expect(
      resolveRevokeTowerToken(ID, {
        generate,
        store: fakeStore({
          revokeActiveToken: vi.fn(async () => 0),
          repositoryExists: vi.fn(async () => false),
        }),
      }),
    ).resolves.toMatchObject({ ok: false, code: "not_found" });
    await expect(
      resolveRevokeTowerToken(ID, { generate, store: fakeStore({ revokeActiveToken: throws() }) }),
    ).resolves.toMatchObject({ ok: false, code: "database_error" });
  });
});

describe("resolveRemoveTowerRepository", () => {
  it("ok, not_found, invalid_id, database_error", async () => {
    await expect(
      resolveRemoveTowerRepository(ID, { generate, store: fakeStore() }),
    ).resolves.toEqual({
      ok: true,
    });
    await expect(
      resolveRemoveTowerRepository(ID, {
        generate,
        store: fakeStore({ deleteRepository: vi.fn(async () => false) }),
      }),
    ).resolves.toMatchObject({ ok: false, code: "not_found" });
    await expect(
      resolveRemoveTowerRepository("nope", { generate, store: fakeStore() }),
    ).resolves.toMatchObject({ ok: false, code: "invalid_id" });
    await expect(
      resolveRemoveTowerRepository(ID, {
        generate,
        store: fakeStore({ deleteRepository: throws() }),
      }),
    ).resolves.toMatchObject({ ok: false, code: "database_error" });
  });
});

describe("resolveSetTowerStaleThreshold", () => {
  it("stores 1–720 or null", async () => {
    for (const v of [1, 24, 720, null]) {
      const store = fakeStore();
      await expect(resolveSetTowerStaleThreshold(ID, v, { store, generate })).resolves.toEqual({
        ok: true,
      });
      expect(store.setStaleThreshold).toHaveBeenCalledWith(ID, v);
    }
  });

  it("rejects anything else without a database call", async () => {
    const store = fakeStore();
    for (const v of [0, 721, -1, 1.5, "24", Number.NaN, undefined]) {
      await expect(
        resolveSetTowerStaleThreshold(ID, v, { store, generate }),
      ).resolves.toMatchObject({
        ok: false,
        code: "invalid_threshold",
      });
    }
    expect(store.setStaleThreshold).not.toHaveBeenCalled();
  });

  it("not_found for an unknown repository; invalid_id for a bad id", async () => {
    await expect(
      resolveSetTowerStaleThreshold(ID, 24, {
        generate,
        store: fakeStore({ setStaleThreshold: vi.fn(async () => false) }),
      }),
    ).resolves.toMatchObject({ ok: false, code: "not_found" });
    await expect(
      resolveSetTowerStaleThreshold("x", 24, { generate, store: fakeStore() }),
    ).resolves.toMatchObject({ ok: false, code: "invalid_id" });
  });
});
