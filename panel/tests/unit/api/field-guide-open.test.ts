import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCapabilitySigner, deriveCapabilityKey } from "@/lib/knowledge/capability";
import { createFieldGuideOpenHandler, type FieldGuideOpenDeps } from "@/lib/knowledge/field-guide";
import type { GuardRepository } from "@/lib/knowledge/route-guards";
import { HEAD_SHA, RIEL, T, captureLogs } from "../../helpers/knowledge-harness";
import type { LogCapture } from "../../helpers/log-capture";

// S-223 (#517) — the full-screen page `/repositories/[id]/field-guide/open?sha=…`
// (spec §12.1 "Full screen", D-38 (7), RF-09 (e)). It requires a session, mints a fresh
// capability and answers 303 to the capability URL; no raw capability URL is rendered
// for copying. Missing key → no capability is minted (fail closed).

const ROW: GuardRepository = { ...RIEL, archived_at: null, is_enabled: true };
const SIGNER = createCapabilitySigner(deriveCapabilityKey("open-handler-ikm"));

let logs: LogCapture;
beforeEach(() => {
  logs = captureLogs();
});
afterEach(() => logs.restore());

function harness(opts: { session?: boolean; rows?: GuardRepository[]; signer?: null } = {}) {
  const rows = new Map((opts.rows ?? [ROW]).map((r) => [r.id, r]));
  const deps = {
    getClaims: vi.fn(async () =>
      opts.session === false
        ? { data: null, error: { message: "no session" } }
        : { data: { claims: { sub: "u" } }, error: null },
    ),
    findRepository: vi.fn(async (id: string) => rows.get(id) ?? null),
    capabilities: () => (opts.signer === null ? null : SIGNER),
    now: () => T,
    logger: logs.logger,
  } satisfies FieldGuideOpenDeps;
  const handler = createFieldGuideOpenHandler(deps);
  return {
    deps,
    open: (query: string, id: string = RIEL.id) =>
      handler(new Request(`http://panel.test/repositories/${id}/field-guide/open${query}`), {
        params: Promise.resolve({ id }),
      }),
  };
}

describe("full-screen open (spec §12.1)", () => {
  it("session + valid repository and SHA → 303 to a fresh capability URL", async () => {
    const h = harness();
    const res = await h.open(`?sha=${HEAD_SHA}`);
    expect(res.status).toBe(303);
    const location = res.headers.get("location") as string;
    const expected = `/api/repositories/${RIEL.id}/field-guide/${HEAD_SHA}/~cap.${SIGNER.mint(RIEL.id, HEAD_SHA, T)}/index.html`;
    expect(location).toBe(expected);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await res.text()).toBe("");
  });

  it("the minted capability verifies for 60 minutes", async () => {
    const res = await harness().open(`?sha=${HEAD_SHA}`);
    const segment = (res.headers.get("location") as string).split("/").at(-2) as string;
    const c = segment.slice("~cap.".length);
    expect(SIGNER.verify(c, RIEL.id, HEAD_SHA, T + 3_599_000)).toBe(true);
    expect(SIGNER.verify(c, RIEL.id, HEAD_SHA, T + 3_600_000)).toBe(false);
  });

  it("an upper-case id redirects with the stored (lower-case) id", async () => {
    const res = await harness().open(`?sha=${HEAD_SHA}`, RIEL.id.toUpperCase());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain(`/api/repositories/${RIEL.id}/`);
  });

  it("no session → 401, nothing minted, no repository lookup", async () => {
    const h = harness({ session: false });
    const res = await h.open(`?sha=${HEAD_SHA}`);
    expect(res.status).toBe(401);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.text()).toBe("FG_UNAUTHORIZED");
    expect(h.deps.findRepository).not.toHaveBeenCalled();
  });

  it.each([
    ["missing sha", ""],
    ["empty sha", "?sha="],
    ["bad sha", "?sha=HEAD"],
    ["upper-case sha", `?sha=${HEAD_SHA.toUpperCase()}`],
    ["repeated sha", `?sha=${HEAD_SHA}&sha=${HEAD_SHA}`],
  ])("%s → 404, nothing minted", async (_label, query) => {
    const res = await harness().open(query);
    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("bad, unknown and archived repositories → 404", async () => {
    expect((await harness().open(`?sha=${HEAD_SHA}`, "abc")).status).toBe(404);
    expect(
      (await harness().open(`?sha=${HEAD_SHA}`, "99999999-9999-4999-8999-999999999999")).status,
    ).toBe(404);
    const archived = harness({ rows: [{ ...ROW, archived_at: "2026-11-01T00:00:00Z" }] });
    expect((await archived.open(`?sha=${HEAD_SHA}`)).status).toBe(404);
  });

  it("missing key → 500 FG_INTERNAL, no capability, no fallback (fail closed)", async () => {
    const res = await harness({ signer: null }).open(`?sha=${HEAD_SHA}`);
    expect(res.status).toBe(500);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.text()).toBe("FG_INTERNAL");
    expect(logs.all()).toContain("CAPABILITY_KEY_MISSING");
  });

  it("never logs the capability", async () => {
    const res = await harness().open(`?sha=${HEAD_SHA}`);
    const mac = (res.headers.get("location") as string).split("/").at(-2)?.split(".").pop();
    expect(mac).toBeTruthy();
    expect(logs.all()).not.toContain(mac as string);
    expect(logs.all()).toContain('"auth":"session"');
  });
});
