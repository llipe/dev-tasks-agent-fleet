import { describe, expect, it } from "vitest";

import {
  resolveRegisterTowerRepository,
  type TowerErrorCode,
  type TowerLifecycleDeps,
} from "@/lib/domain/tower-repository-save";
import {
  checkTowerRepositoryName,
  parseTowerThresholdInput,
  towerErrorMessage,
  towerLoginLine,
  towerThresholdInEffect,
} from "@/lib/tower/ui";

// Layer 1 — S-226 (#494): the pure logic behind the `/tower` page — the
// client-side name check (TC-226-05), the stale threshold field (TC-226-09,
// TC-226-10), the error messages for every typed action result, and the CLI
// line of the show-once reveal.

/** A store that accepts everything, so only the name check can fail. */
function acceptingDeps(): TowerLifecycleDeps {
  return {
    store: {
      insertRepository: async () => ({ id: "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f" }),
      insertChangeMarker: async () => {},
      insertToken: async () => "ok",
      rotateToken: async () => "ok",
      revokeActiveToken: async () => 1,
      repositoryExists: async () => true,
      deleteRepository: async () => true,
      setStaleThreshold: async () => true,
    },
    generate: () => ({
      token: "twr_aaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      publicId: "aaaaaaaaaaaa",
      secretHash: Buffer.alloc(32),
    }),
  };
}

describe("TC-226-05: the client-side name check", () => {
  it.each([
    ["llipe/riel", "llipe/riel"],
    ["Llipe/Riel", "llipe/riel"],
    ["  llipe/riel  ", "llipe/riel"],
  ])("accepts %j and normalizes it to %j (D-50)", (raw, name) => {
    expect(checkTowerRepositoryName(raw)).toEqual({ ok: true, name });
  });

  it.each(["llipe", "a/b/c", "a b/c", "", "   ", "not a name", "/riel", "llipe/"])(
    "rejects %j with the invalid-name message",
    (raw) => {
      const r = checkTowerRepositoryName(raw);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toBe(towerErrorMessage("invalid_name"));
    },
  );

  it("rejects a name over the 200-character cap", () => {
    expect(checkTowerRepositoryName(`a/${"b".repeat(199)}`).ok).toBe(false);
  });

  it("gives the same verdict as the server for every input", async () => {
    const inputs = [
      "llipe/riel",
      "Llipe/Riel",
      "llipe",
      "a/b/c",
      "a b/c",
      "",
      "E2E/Riel",
      "x.y_z-1/w",
      `a/${"b".repeat(199)}`,
    ];
    for (const raw of inputs) {
      const client = checkTowerRepositoryName(raw);
      const server = await resolveRegisterTowerRepository(raw, acceptingDeps());
      expect(client.ok, raw).toBe(server.ok);
      if (client.ok && server.ok) expect(client.name).toBe(server.fullName);
      if (!server.ok) expect(server.code).toBe("invalid_name");
    }
  });
});

describe("TC-226-09: the threshold in effect", () => {
  it("names the default", () => {
    expect(towerThresholdInEffect({ stale_threshold_hours: 24, threshold_source: "default" })).toBe(
      "24 hours, default",
    );
  });

  it("names the repository override", () => {
    expect(
      towerThresholdInEffect({ stale_threshold_hours: 48, threshold_source: "repository" }),
    ).toBe("48 hours, this repository");
  });

  it("uses the singular for one hour", () => {
    expect(
      towerThresholdInEffect({ stale_threshold_hours: 1, threshold_source: "repository" }),
    ).toBe("1 hour, this repository");
  });

  it("clearing the field submits null (back to the default)", () => {
    expect(parseTowerThresholdInput("")).toEqual({ ok: true, value: null });
    expect(parseTowerThresholdInput("   ")).toEqual({ ok: true, value: null });
  });

  it.each([
    ["1", 1],
    ["48", 48],
    [" 720 ", 720],
  ])("accepts %j as %i", (raw, value) => {
    expect(parseTowerThresholdInput(raw)).toEqual({ ok: true, value });
  });
});

describe("TC-226-10: a bad threshold submits nothing", () => {
  it.each(["0", "721", "1.5", "abc", "-3", "1e2", "0x10", "12h"])("rejects %j", (raw) => {
    const r = parseTowerThresholdInput(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/1 to 720/);
  });
});

describe("towerErrorMessage: every typed result has its own message", () => {
  const codes: TowerErrorCode[] = [
    "invalid_name",
    "already_registered",
    "invalid_id",
    "not_found",
    "invalid_threshold",
    "conflict",
    "database_error",
    "rollback_failed",
  ];

  it("maps each code to a distinct, non-empty message", () => {
    const messages = codes.map((c) => towerErrorMessage(c));
    for (const m of messages) expect(m.length).toBeGreaterThan(10);
    expect(new Set(messages).size).toBe(codes.length);
  });

  it("names the errors the story asks for", () => {
    expect(towerErrorMessage("already_registered")).toMatch(/already registered/i);
    expect(towerErrorMessage("invalid_name")).toMatch(/invalid name/i);
    expect(towerErrorMessage("conflict")).toMatch(/old token is still active/i);
    expect(towerErrorMessage("rollback_failed")).toMatch(/remove it/i);
    expect(towerErrorMessage("not_found")).toMatch(/no longer registered/i);
  });
});

describe("towerLoginLine", () => {
  const token = "twr_abcdefghijk2.0123456789abcdefghijklmnopqrstuvwxyzABCDEFG";

  it("is the exact `dev-tasks tower login` line, with the panel origin and the token", () => {
    expect(towerLoginLine("https://panel.example.com", token)).toBe(
      `dev-tasks tower login --url https://panel.example.com --token ${token}`,
    );
  });

  it("drops a trailing slash from the origin", () => {
    expect(towerLoginLine("http://127.0.0.1:3100/", token)).toBe(
      `dev-tasks tower login --url http://127.0.0.1:3100 --token ${token}`,
    );
  });

  it("names a placeholder when the origin is unknown", () => {
    expect(towerLoginLine("", token)).toBe(
      `dev-tasks tower login --url <panel-url> --token ${token}`,
    );
  });
});
