import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getInstallationCredentials } from "@/lib/supabase/queries";
import { DatabaseError } from "@/lib/supabase/errors";

// S-220 (#514) task 2.3 — the installation-row read behind token minting.
// It reads only the three columns minting needs, by the repository's
// `installation_id` (the github_installations uuid), and never the whole row.

function client(result: { data: unknown; error: unknown }) {
  const maybeSingle = vi.fn().mockResolvedValue(result);
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { client: { from } as unknown as SupabaseClient, from, select, eq };
}

describe("getInstallationCredentials", () => {
  it("selects installation_id, app_id and private_key_secret_arn by uuid", async () => {
    const row = { installation_id: 987654321, app_id: 4687256, private_key_secret_arn: null };
    const c = client({ data: row, error: null });
    await expect(getInstallationCredentials(c.client, "uuid-1")).resolves.toEqual(row);
    expect(c.from).toHaveBeenCalledWith("github_installations");
    expect(c.select).toHaveBeenCalledWith("installation_id, app_id, private_key_secret_arn");
    expect(c.eq).toHaveBeenCalledWith("id", "uuid-1");
  });

  it("returns null when no row exists", async () => {
    const c = client({ data: null, error: null });
    await expect(getInstallationCredentials(c.client, "uuid-1")).resolves.toBeNull();
  });

  it("throws a client-safe DatabaseError on a PostgREST error", async () => {
    const c = client({ data: null, error: { code: "42501", message: "permission denied" } });
    const err = await getInstallationCredentials(c.client, "uuid-1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseError);
    expect((err as Error).message).not.toMatch(/permission denied/);
  });
});
