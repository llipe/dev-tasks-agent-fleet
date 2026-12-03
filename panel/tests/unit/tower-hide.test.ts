import { describe, expect, it, vi } from "vitest";

import {
  parseTowerHideTarget,
  resolveSetTowerHidden,
  type TowerHideStore,
} from "@/lib/domain/tower-hide";

// Layer 1 — S-230 (#498): the pure core of the hide and unhide Server Actions
// (S-230-AC-10, D-60, D-85). The actions pass the repository id the page holds
// and a target named by its contract keys; the core validates both before the
// store is called, and the store (one `public.tower_set_hidden` call) checks
// that the target belongs to that repository.
//
// Test plan v1.1 §3.2 (HID-U): TC-230-29, TC-230-30.

const ID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";

function stubStore(result: "ok" | "not_found" = "ok") {
  const setHidden = vi.fn<TowerHideStore["setHidden"]>(async () => result);
  return { store: { setHidden }, setHidden };
}

describe("TC-230-29: hide and unhide a PRD, a wave and an issue", () => {
  it.each([
    [{ kind: "prd", slug: "ops-console" }],
    [{ kind: "wave", prd_slug: "ops-console", key: "Wave A" }],
    [{ kind: "issue", number: 912 }],
  ])("%j", async (target) => {
    for (const hidden of [true, false]) {
      const { store, setHidden } = stubStore();
      await expect(resolveSetTowerHidden(ID, target, hidden, { store })).resolves.toEqual({
        ok: true,
      });
      expect(setHidden).toHaveBeenCalledTimes(1);
      expect(setHidden).toHaveBeenCalledWith(ID, target, hidden);
    }
  });

  it("passes a clean target: extra keys never reach the store", async () => {
    const { store, setHidden } = stubStore();
    await resolveSetTowerHidden(
      ID.toUpperCase(),
      { kind: "issue", number: 912, repository_id: "other", hidden_at: null },
      true,
      { store },
    );
    expect(setHidden).toHaveBeenCalledWith(ID, { kind: "issue", number: 912 }, true);
  });

  it("not_found from the store is a named error (another repository's item, or a removed one)", async () => {
    const { store } = stubStore("not_found");
    await expect(
      resolveSetTowerHidden(ID, { kind: "issue", number: 77 }, true, { store }),
    ).resolves.toMatchObject({ ok: false, code: "not_found" });
  });

  it("a store failure is database_error, with no raw text", async () => {
    const store: TowerHideStore = {
      setHidden: async () => {
        throw new Error("secret detail from postgres");
      },
    };
    const r = await resolveSetTowerHidden(ID, { kind: "prd", slug: "x" }, true, { store });
    expect(r).toMatchObject({ ok: false, code: "database_error" });
    expect(JSON.stringify(r)).not.toContain("secret detail");
  });
});

describe("TC-230-30: bad input is refused before the store", () => {
  it.each([["x"], [""], [null], [1], [`${ID}0`], ["3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7g"]])(
    "repository id %j → invalid_id",
    async (id) => {
      const { store, setHidden } = stubStore();
      await expect(
        resolveSetTowerHidden(id, { kind: "issue", number: 1 }, true, { store }),
      ).resolves.toMatchObject({ ok: false, code: "invalid_id" });
      expect(setHidden).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ kind: "repository", slug: "x" }],
    [{ kind: "PRD", slug: "x" }],
    [{ kind: "issue", number: 0 }],
    [{ kind: "issue", number: -1 }],
    [{ kind: "issue", number: 1.5 }],
    [{ kind: "issue", number: "912" }],
    [{ kind: "issue", number: 2_147_483_648 }],
    [{ kind: "issue", number: Number.NaN }],
    [{ kind: "prd", slug: "s".repeat(101) }],
    [{ kind: "prd", slug: "" }],
    [{ kind: "prd", slug: 7 }],
    [{ kind: "wave", key: "Wave A" }],
    [{ kind: "wave", prd_slug: null, key: "Wave A" }],
    [{ kind: "wave", prd_slug: "ops", key: "" }],
    [{ kind: "wave", prd_slug: "ops", key: "k".repeat(101) }],
    [null],
    ["issue 912"],
    [[{ kind: "issue", number: 1 }]],
  ])("target %j → invalid_target", async (target) => {
    const { store, setHidden } = stubStore();
    await expect(resolveSetTowerHidden(ID, target, true, { store })).resolves.toMatchObject({
      ok: false,
      code: "invalid_target",
    });
    expect(setHidden).not.toHaveBeenCalled();
  });

  it("a hidden flag that is not a boolean is invalid_target", async () => {
    const { store, setHidden } = stubStore();
    await expect(
      resolveSetTowerHidden(ID, { kind: "issue", number: 1 }, "yes" as unknown as boolean, {
        store,
      }),
    ).resolves.toMatchObject({ ok: false, code: "invalid_target" });
    expect(setHidden).not.toHaveBeenCalled();
  });
});

describe("parseTowerHideTarget", () => {
  it("accepts the three kinds at their limits", () => {
    expect(parseTowerHideTarget({ kind: "prd", slug: "s".repeat(100) })).toEqual({
      kind: "prd",
      slug: "s".repeat(100),
    });
    expect(parseTowerHideTarget({ kind: "issue", number: 2_147_483_647 })).toEqual({
      kind: "issue",
      number: 2_147_483_647,
    });
    expect(parseTowerHideTarget({ kind: "wave", prd_slug: "p", key: "k" })).toEqual({
      kind: "wave",
      prd_slug: "p",
      key: "k",
    });
  });
});
