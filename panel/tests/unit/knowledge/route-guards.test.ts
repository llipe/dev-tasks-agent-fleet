import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMMIT_SHA_RE,
  REPOSITORY_ID_RE,
  guardKnowledgeRequest,
  type GuardRepository,
} from "@/lib/knowledge/route-guards";
import { HEAD_SHA, RIEL } from "../../helpers/knowledge-harness";

// S-224 (#518) — the shared session / id / SHA checks for the knowledge routes
// (spec §6.1 rows 1–3, §6.2, §7 layer 2; D-22, D-25, D-28; DF-24). S-223 reuses them.

const ROW: GuardRepository = { ...RIEL, archived_at: null, is_enabled: true };
const ok = async () => ({ data: { claims: { sub: "user-1" } }, error: null });

function deps(
  over: {
    getClaims?: () => Promise<{
      data: { claims: Record<string, unknown> | null } | null;
      error: { message: string } | null;
    }>;
    rows?: GuardRepository[];
  } = {},
) {
  const rows = new Map((over.rows ?? [ROW]).map((r) => [r.id, r]));
  return {
    getClaims: vi.fn(over.getClaims ?? ok),
    findRepository: vi.fn(async (id: string) => rows.get(id) ?? null),
    claimsTimeoutMs: 5_000,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("guardKnowledgeRequest", () => {
  it("passes a valid session, id and SHA and returns the repository fields the reader needs", async () => {
    const d = deps();
    const result = await guardKnowledgeRequest(d, { id: RIEL.id, sha: HEAD_SHA });
    expect(result).toEqual({
      ok: true,
      repository: {
        id: RIEL.id,
        installation_id: RIEL.installation_id,
        full_name: RIEL.full_name,
        default_branch: RIEL.default_branch,
      },
    });
    expect(d.findRepository).toHaveBeenCalledWith(RIEL.id);
  });

  it.each([
    ["resolves an error", async () => ({ data: null, error: { message: "bad jwt" } })],
    ["resolves no claims", async () => ({ data: { claims: null }, error: null })],
    [
      "throws",
      async () => {
        throw new Error("auth down");
      },
    ],
  ])("401 when getClaims %s, before any repository lookup", async (_label, getClaims) => {
    const d = deps({ getClaims });
    expect(await guardKnowledgeRequest(d, { id: RIEL.id, sha: HEAD_SHA })).toEqual({
      ok: false,
      status: 401,
      reason: "unauthorized",
    });
    expect(d.findRepository).not.toHaveBeenCalled();
  });

  it("401 when getClaims hangs past 5 s (fail closed, ADR-008)", async () => {
    vi.useFakeTimers();
    const d = deps({ getClaims: () => new Promise(() => {}) });
    const pending = guardKnowledgeRequest(d, { id: RIEL.id, sha: HEAD_SHA });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toEqual({ ok: false, status: 401, reason: "unauthorized" });
    expect(d.findRepository).not.toHaveBeenCalled();
  });

  it("session first: no session and a bad id and a bad SHA is a 401", async () => {
    const d = deps({ getClaims: async () => ({ data: null, error: { message: "x" } }) });
    const result = await guardKnowledgeRequest(d, { id: "../x", sha: "HEAD" });
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it.each(["abc", "../x", "00000000-0000-0000-0000-00000000000g", "", `${RIEL.id} `, undefined])(
    "id %j is not a UUID → 404, no repository query",
    async (id) => {
      const d = deps();
      expect(await guardKnowledgeRequest(d, { id, sha: HEAD_SHA })).toEqual({
        ok: false,
        status: 404,
        reason: "bad_id",
      });
      expect(d.findRepository).not.toHaveBeenCalled();
    },
  );

  it.each([
    HEAD_SHA.slice(0, 39),
    `${HEAD_SHA}a`,
    HEAD_SHA.toUpperCase(),
    "HEAD",
    "main",
    "g".repeat(40),
    `${HEAD_SHA.slice(0, 39)}\u0000`,
    undefined,
  ])("SHA %j → 404, no repository query", async (sha) => {
    const d = deps();
    expect(await guardKnowledgeRequest(d, { id: RIEL.id, sha })).toEqual({
      ok: false,
      status: 404,
      reason: "bad_sha",
    });
    expect(d.findRepository).not.toHaveBeenCalled();
  });

  it("unknown UUID → 404", async () => {
    const d = deps();
    const result = await guardKnowledgeRequest(d, {
      id: "99999999-9999-4999-8999-999999999999",
      sha: HEAD_SHA,
    });
    expect(result).toEqual({ ok: false, status: 404, reason: "unknown_repository" });
  });

  it("archived (enabled or not) → 404", async () => {
    for (const is_enabled of [true, false]) {
      const d = deps({ rows: [{ ...ROW, archived_at: "2026-11-01T00:00:00Z", is_enabled }] });
      const result = await guardKnowledgeRequest(d, { id: RIEL.id, sha: HEAD_SHA });
      expect(result).toEqual({ ok: false, status: 404, reason: "archived" });
    }
  });

  it("a disabled, non-archived repository passes (DF-24)", async () => {
    const d = deps({ rows: [{ ...ROW, is_enabled: false }] });
    const result = await guardKnowledgeRequest(d, { id: RIEL.id, sha: HEAD_SHA });
    expect(result.ok).toBe(true);
  });

  it("an uppercase UUID is accepted and the stored id is used downstream", async () => {
    const d = deps();
    d.findRepository.mockImplementation(async (id: string) =>
      id.toLowerCase() === RIEL.id ? ROW : null,
    );
    const result = await guardKnowledgeRequest(d, { id: RIEL.id.toUpperCase(), sha: HEAD_SHA });
    expect(result).toMatchObject({ ok: true, repository: { id: RIEL.id } });
  });

  it("a repository lookup failure propagates (the route answers 500)", async () => {
    const d = deps();
    d.findRepository.mockRejectedValue(new Error("db down"));
    await expect(guardKnowledgeRequest(d, { id: RIEL.id, sha: HEAD_SHA })).rejects.toThrow();
  });

  it("exports the two patterns", () => {
    expect(REPOSITORY_ID_RE.test(RIEL.id)).toBe(true);
    expect(COMMIT_SHA_RE.test(HEAD_SHA)).toBe(true);
    expect(COMMIT_SHA_RE.test(HEAD_SHA.toUpperCase())).toBe(false);
  });
});
