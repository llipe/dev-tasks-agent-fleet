import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  TOWER_INGEST_BODIES,
  TOWER_MAX_BODY_BYTES,
  ingestTowerPush,
  type IngestDeps,
  type TowerRejection,
} from "@/lib/tower/ingest";
import { readBodyWithLimit } from "@/lib/webhooks/read-body";
import type { TowerPush } from "@/lib/tower/contract";
import type { TowerApplyResult } from "@/lib/tower/queries";
import type { TowerTokenVerification } from "@/lib/tower/token";

// Layer 1 — S-223 (#491): the ingest pipeline over injected dependencies.
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §3.5 (ING-U rows
// TC-223-03, -09, -12, -13, -14, -20, -21, -22, -27, -28, -29), CT-I-10 and
// CT-I-14 (the response bodies against the contract document). Spec §6.1
// (responses, order of checks), §7, §12, §13. Decisions D-23, D-33, D-35,
// D-38, D-48, D-50, D-52, D-61, D-65, D-66, D-71, D-76.
//
// The route's own wiring (405, the real body reader on a live stream, the
// real token verification) is in `tower-ingest-route.test.ts`.

const FIXTURES = fileURLToPath(new URL("../fixtures/tower/", import.meta.url));
const DOC = fileURLToPath(
  new URL("../../../docs/reference/tower-ingestion-contract.md", import.meta.url),
);

const NOW = new Date("2026-12-01T12:00:00Z");
const REPO_ID = "0c9a7f1e-2b3d-4e5f-8a9b-0c1d2e3f4a5b";
const REPO = "llipe/riel";
const PUSH_ID = "6f1c2a9e-4b7d-4c3e-9a51-0000000000aa";
const RETENTION = 30;

type Json = Record<string, unknown>;

function fixture(name: string): Json {
  return JSON.parse(readFileSync(`${FIXTURES}${name}.json`, "utf8")) as Json;
}

/** A valid push from a fixture, sent one minute before the test clock. */
function push(name = "valid-snapshot", over: Json = {}): Json {
  return {
    ...fixture(name),
    push_id: PUSH_ID,
    sent_at: new Date(NOW.getTime() - 60_000).toISOString(),
    ...over,
  };
}

const bytes = (v: unknown) =>
  new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));

interface Harness {
  deps: IngestDeps;
  calls: string[];
  records: Array<{ repositoryId: string; rejection: TowerRejection }>;
  applied: Array<{ repositoryId: string; push: TowerPush }>;
  logs: Array<Record<string, unknown>>;
}

interface HarnessOptions {
  verdict?: TowerTokenVerification;
  body?: Uint8Array | null;
  context?: { fullName: string; pushRetentionDays: number } | null;
  record?: "recorded" | "unknown_repository";
  apply?: () => Promise<TowerApplyResult>;
}

const OK: TowerTokenVerification = {
  ok: true,
  repositoryId: REPO_ID,
  tokenId: "a1b2c3d4-0000-4000-8000-000000000001",
  publicId: "abcdefghijkl",
};
const REFUSED: TowerTokenVerification = Object.freeze({ ok: false as const });

function harness(o: HarnessOptions = {}): Harness {
  const h: Harness = {
    deps: undefined as unknown as IngestDeps,
    calls: [],
    records: [],
    applied: [],
    logs: [],
  };
  h.deps = {
    verify: async () => {
      h.calls.push("verify");
      return o.verdict ?? OK;
    },
    readBody: async () => {
      h.calls.push("readBody");
      return o.body === undefined ? bytes(push()) : o.body;
    },
    context: async (id) => {
      h.calls.push("context");
      expect(id).toBe(REPO_ID);
      return o.context === undefined ? { fullName: REPO, pushRetentionDays: RETENTION } : o.context;
    },
    record: async (repositoryId, rejection) => {
      h.calls.push("record");
      h.records.push({ repositoryId, rejection });
      return o.record ?? "recorded";
    },
    apply: async (repositoryId, p) => {
      h.calls.push("apply");
      h.applied.push({ repositoryId, push: p });
      return o.apply ? o.apply() : { outcome: "accepted", placedEvents: 0, ignoredEvents: 0 };
    },
    validate: (input, options) => {
      h.calls.push("validate");
      return validateReal(input, options);
    },
    now: () => NOW,
    log: (fields) => h.logs.push(fields),
  };
  return h;
}

// The real validator, wrapped so its call is recorded.
const { validatePush: validateReal } = await import("@/lib/tower/contract");

const AUTH = "Bearer twr_abcdefghijkl." + "A".repeat(43);

describe("S-223 pipeline: the responses of spec §6.1", () => {
  it("TC-223-01 (unit): a valid snapshot is applied and answered 202 with the counts", async () => {
    const h = harness({
      apply: async () => ({ outcome: "accepted", placedEvents: 2, ignoredEvents: 1 }),
    });
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r).toEqual({
      status: 202,
      body: { status: "accepted", placed_events: 2, ignored_events: 1 },
    });
    expect(h.applied).toHaveLength(1);
    // The repository id is the token's, never a value from the payload (spec §7 Scope).
    expect(h.applied[0]!.repositoryId).toBe(REPO_ID);
    expect(h.applied[0]!.push.push_id).toBe(PUSH_ID);
    expect(h.records).toEqual([]);
  });

  it("TC-223-02 (unit): `duplicate` is answered 200 with exactly { status: duplicate }", async () => {
    const h = harness({ apply: async () => ({ outcome: "duplicate" }) });
    expect(await ingestTowerPush(h.deps, AUTH)).toEqual({
      status: 200,
      body: { status: "duplicate" },
    });
    expect(h.records).toEqual([]);
  });

  it("TC-223-03: an apply that throws once answers 500, and the resend is applied (202)", async () => {
    let attempt = 0;
    const h = harness({
      apply: async () => {
        attempt += 1;
        if (attempt === 1) throw new Error("connection reset");
        return { outcome: "accepted", placedEvents: 0, ignoredEvents: 0 };
      },
    });
    const first = await ingestTowerPush(h.deps, AUTH);
    const second = await ingestTowerPush(h.deps, AUTH);
    expect([first.status, second.status]).toEqual([500, 202]);
    expect(first.body).toEqual({ status: "error" });
    // A failed apply is not a rejection: nothing is recorded (spec §13).
    expect(h.records).toEqual([]);
  });

  it("CT-I-10 / TC-223-20: an unhandled error is 500 { status: error } and logs only the error name", async () => {
    const h = harness({
      apply: async () => {
        throw new TypeError("boom MARKER");
      },
    });
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r).toEqual({ status: 500, body: { status: "error" } });
    const line = JSON.stringify(h.logs);
    expect(line).toContain("TypeError");
    expect(line).not.toMatch(/boom|MARKER|at .*\(|\.ts:/);
    expect(h.logs.at(-1)).toEqual({
      at: "tower_ingest",
      status: 500,
      outcome: "error",
      error_name: "TypeError",
      repository_id: REPO_ID,
    });
  });

  it("a verification that throws (database down) is 500, not 401, and reads no body", async () => {
    const h = harness();
    h.deps.verify = async () => {
      throw Object.assign(new Error("db"), { name: "DatabaseError" });
    };
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r).toEqual({ status: 500, body: { status: "error" } });
    expect(h.calls).not.toContain("readBody");
    expect(h.logs.at(-1)).toEqual({
      at: "tower_ingest",
      status: 500,
      outcome: "error",
      error_name: "DatabaseError",
    });
  });

  it("an error name that is not a plain identifier is logged as `unknown`", async () => {
    const h = harness({
      apply: async () => {
        throw Object.assign(new Error("x"), { name: "secret twr_abc in a name" });
      },
    });
    await ingestTowerPush(h.deps, AUTH);
    expect(h.logs.at(-1)).toMatchObject({ error_name: "unknown" });
  });
});

describe("S-223 pipeline: order of checks (D-38)", () => {
  it("TC-223-13: a valid push calls verify, read body, context, validate, apply, each once, in order", async () => {
    const h = harness();
    await ingestTowerPush(h.deps, AUTH);
    expect(h.calls).toEqual(["verify", "readBody", "context", "validate", "apply"]);
  });

  it("TC-223-12 / TC-223-14: a refused token is 401 and nothing else runs, whatever the body", async () => {
    for (const body of [null, bytes("{"), bytes(push())]) {
      const h = harness({ verdict: REFUSED, body });
      const r = await ingestTowerPush(h.deps, AUTH);
      expect(r).toEqual({ status: 401, body: { status: "unauthorized" } });
      expect(h.calls).toEqual(["verify"]);
    }
  });

  it("passes the Authorization header to verify untouched, including null", async () => {
    const h = harness({ verdict: REFUSED });
    const seen: unknown[] = [];
    h.deps.verify = async (header) => {
      seen.push(header);
      return REFUSED;
    };
    await ingestTowerPush(h.deps, null);
    await ingestTowerPush(h.deps, AUTH);
    expect(seen).toEqual([null, AUTH]);
  });

  it("TC-223-27 (a): an oversized body that is also not JSON is 413 and is never parsed", async () => {
    const h = harness({ body: null });
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r).toEqual({ status: 413, body: { status: "too_large", limit_bytes: 1_048_576 } });
    expect(h.calls).toEqual(["verify", "readBody", "record"]);
    expect(h.records).toEqual([
      { repositoryId: REPO_ID, rejection: { outcome: "rejected_size", pushId: null, kind: null } },
    ]);
  });

  it("TC-223-27 (b): invalid JSON is 422; the repository match never runs", async () => {
    const h = harness({ body: bytes('{"repository": "llipe/riel",') });
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r.status).toBe(422);
    expect(r.body).toEqual({
      status: "invalid",
      supported_versions: [1],
      errors: [{ path: "$", message: "the body is not valid JSON" }],
    });
    expect(h.calls).toEqual(["verify", "readBody", "record"]);
    expect(h.records[0]!.rejection).toEqual({
      outcome: "rejected_payload",
      pushId: null,
      kind: null,
    });
  });

  it("TC-223-27 (c): another repository with contract_version 2 is 403; validate never runs", async () => {
    const h = harness({
      body: bytes(push("valid-snapshot", { repository: "llipe/other", contract_version: 2 })),
    });
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r).toEqual({ status: 403, body: { status: "forbidden" } });
    expect(h.calls).toEqual(["verify", "readBody", "context", "record"]);
    expect(h.records[0]!.rejection).toEqual({
      outcome: "rejected_repository",
      pushId: PUSH_ID,
      kind: "snapshot",
    });
  });

  it("TC-223-27 (d): the right repository with contract_version 2 is 422; apply never runs", async () => {
    const h = harness({ body: bytes(push("valid-snapshot", { contract_version: 2 })) });
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ status: "invalid", supported_versions: [1] });
    expect((r.body.errors as Array<{ path: string }>)[0]!.path).toBe("contract_version");
    expect(h.calls).toEqual(["verify", "readBody", "context", "validate", "record"]);
    expect(h.records[0]!.rejection.outcome).toBe("rejected_payload");
  });

  it.each([
    ["missing", undefined, "is required"],
    ["42", 42, "must be a string"],
    ["null", null, "must be a string"],
    ["an array", [], "must be a string"],
  ])(
    "TC-223-28 / CT-I-15 (unit): `repository` %s is 422 at path `repository`, never 403, recorded once",
    async (_label, value, message) => {
      const body = push("valid-snapshot", { contract_version: 2 });
      if (value === undefined) delete body.repository;
      else body.repository = value;
      const h = harness({ body: bytes(body) });
      const r = await ingestTowerPush(h.deps, AUTH);
      expect(r).toEqual({
        status: 422,
        body: {
          status: "invalid",
          supported_versions: [1],
          errors: [{ path: "repository", message }],
        },
      });
      expect(h.calls).toEqual(["verify", "readBody", "record"]);
      expect(h.records).toEqual([
        {
          repositoryId: REPO_ID,
          rejection: { outcome: "rejected_payload", pushId: PUSH_ID, kind: "snapshot" },
        },
      ]);
    },
  );

  it("TC-223-28 (c): `repository` null and a body over the cap is 413 — size comes first", async () => {
    const h = harness({ body: null });
    expect((await ingestTowerPush(h.deps, AUTH)).status).toBe(413);
  });

  it.each([
    ["an array", "[]"],
    ["null", "null"],
    ["a number", "42"],
    ["a string", '"llipe/riel"'],
  ])("JSON that is %s is 422 at path `$`, recorded as rejected_payload", async (_l, text) => {
    const h = harness({ body: bytes(text) });
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r.status).toBe(422);
    expect(r.body.errors).toEqual([{ path: "$", message: "the body must be a JSON object" }]);
    expect(h.records[0]!.rejection).toEqual({
      outcome: "rejected_payload",
      pushId: null,
      kind: null,
    });
  });

  it("an empty body and bytes that are not UTF-8 are 422, not 500", async () => {
    for (const body of [new Uint8Array(0), new Uint8Array([0x7b, 0xff, 0xfe, 0x7d])]) {
      const h = harness({ body });
      const r = await ingestTowerPush(h.deps, AUTH);
      expect(r.status).toBe(422);
      expect(r.body.errors).toEqual([{ path: "$", message: "the body is not valid JSON" }]);
    }
  });

  it("SN-10 (unit): 100,000 nested arrays under 1 MiB are 422, not 500", async () => {
    const deep = "[".repeat(100_000) + "]".repeat(100_000);
    const h = harness({ body: bytes(deep) });
    expect((await ingestTowerPush(h.deps, AUTH)).status).toBe(422);
  });

  it("SN-10 (unit): with `repository` twice, the value JSON.parse keeps is the one compared and applied", async () => {
    const text = JSON.stringify(push()).replace(
      '"repository":"llipe/riel"',
      '"repository":"llipe/other","repository":"llipe/riel"',
    );
    const kept = harness({ body: bytes(text) });
    expect((await ingestTowerPush(kept.deps, AUTH)).status).toBe(202);
    expect(kept.applied[0]!.push.repository).toBe("llipe/riel");

    const swapped = text.replace(
      '"repository":"llipe/other","repository":"llipe/riel"',
      '"repository":"llipe/riel","repository":"llipe/other"',
    );
    const refused = harness({ body: bytes(swapped) });
    expect((await ingestTowerPush(refused.deps, AUTH)).status).toBe(403);
  });

  it("TC-223-24 (unit): the repository is compared lowercased on both sides (D-50)", async () => {
    for (const name of ["Llipe/Riel", "LLIPE/RIEL", "llipe/riel"]) {
      const h = harness({ body: bytes(push("valid-snapshot", { repository: name })) });
      expect((await ingestTowerPush(h.deps, AUTH)).status).toBe(202);
    }
  });

  it("a push_id that is not a UUID is recorded as null, and a kind outside the two as null", async () => {
    const h = harness({
      body: bytes(
        push("valid-snapshot", { repository: "llipe/other", push_id: "not-a-uuid", kind: "batch" }),
      ),
    });
    expect((await ingestTowerPush(h.deps, AUTH)).status).toBe(403);
    expect(h.records[0]!.rejection).toEqual({
      outcome: "rejected_repository",
      pushId: null,
      kind: null,
    });
  });

  it("a readable push_id is recorded lowercased, as the validator normalizes it", async () => {
    const h = harness({
      body: bytes(
        push("valid-snapshot", { repository: "llipe/other", push_id: PUSH_ID.toUpperCase() }),
      ),
    });
    await ingestTowerPush(h.deps, AUTH);
    expect(h.records[0]!.rejection.pushId).toBe(PUSH_ID);
  });

  it("TC-223-30 (unit): the validator receives the clock and the configured push_retention_days (D-71)", async () => {
    const stale = push("valid-snapshot", {
      sent_at: new Date(NOW.getTime() - 2 * 86_400_000).toISOString(),
    });
    const loose = harness({ body: bytes(stale) });
    expect((await ingestTowerPush(loose.deps, AUTH)).status).toBe(202);

    const strict = harness({
      body: bytes(stale),
      context: { fullName: REPO, pushRetentionDays: 1 },
    });
    const r = await ingestTowerPush(strict.deps, AUTH);
    expect(r.status).toBe(422);
    expect((r.body.errors as Array<{ path: string }>).map((e) => e.path)).toContain("sent_at");
    expect(strict.records[0]!.rejection).toEqual({
      outcome: "rejected_payload",
      pushId: PUSH_ID,
      kind: "snapshot",
    });
  });

  it("CT-I-13 (unit): 30 violations answer 422 with at most 20 errors and no value echoed", async () => {
    const body = push();
    body.issues = Array.from({ length: 30 }, (_, i) => ({ number: -1 - i, title: `MARKER-${i}` }));
    const h = harness({ body: bytes(body) });
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r.status).toBe(422);
    expect((r.body.errors as unknown[]).length).toBe(20);
    expect(JSON.stringify(r.body)).not.toContain("MARKER");
  });
});

describe("S-223 pipeline: a repository removed mid-request (D-66, D-76)", () => {
  it("TC-223-29: apply answering unknown_repository is the fixed 401 and records nothing", async () => {
    const h = harness({ apply: async () => ({ outcome: "unknown_repository" }) });
    const r = await ingestTowerPush(h.deps, AUTH);
    expect(r).toEqual({ status: 401, body: { status: "unauthorized" } });
    expect(JSON.stringify(r.body)).toBe(JSON.stringify(TOWER_INGEST_BODIES.unauthorized));
    expect(h.records).toEqual([]);
  });

  it("the context lookup finding no repository is the fixed 401, before any record", async () => {
    const h = harness({ context: null });
    expect(await ingestTowerPush(h.deps, AUTH)).toEqual({
      status: 401,
      body: { status: "unauthorized" },
    });
    expect(h.calls).toEqual(["verify", "readBody", "context"]);
  });

  it.each([
    ["413", null],
    ["422 not JSON", bytes("{")],
    ["422 no repository", bytes({ contract_version: 1 })],
    ["403", bytes(push("valid-snapshot", { repository: "llipe/other" }))],
    ["422 contract", bytes(push("valid-snapshot", { contract_version: 2 }))],
  ])("recording a %s for a removed repository answers the fixed 401", async (_l, body) => {
    const h = harness({ body, record: "unknown_repository" });
    expect(await ingestTowerPush(h.deps, AUTH)).toEqual({
      status: 401,
      body: { status: "unauthorized" },
    });
    expect(h.calls).not.toContain("apply");
  });
});

describe("S-223 pipeline: logging (spec §12, §13)", () => {
  const MARK = "ZZMARKERZZ";
  const marked = () =>
    push("valid-snapshot", {
      branch: `${MARK}-branch`,
      sender: { cli_version: MARK, platform: MARK },
    });

  it("TC-223-22: a 403 and a 422 log the outcome, the repository id and the push_id, nothing else", async () => {
    const forbidden = harness({ body: bytes({ ...marked(), repository: "llipe/other" }) });
    await ingestTowerPush(forbidden.deps, AUTH);
    const invalid = harness({ body: bytes({ ...marked(), contract_version: 2 }) });
    await ingestTowerPush(invalid.deps, AUTH);
    expect(forbidden.logs).toEqual([
      {
        at: "tower_ingest",
        status: 403,
        outcome: "rejected_repository",
        repository_id: REPO_ID,
        push_id: PUSH_ID,
      },
    ]);
    expect(invalid.logs).toEqual([
      {
        at: "tower_ingest",
        status: 422,
        outcome: "rejected_payload",
        repository_id: REPO_ID,
        push_id: PUSH_ID,
      },
    ]);
  });

  it("TC-223-21 (pipeline): no response or log line on any path carries the header or a body string", async () => {
    const paths: HarnessOptions[] = [
      {},
      { apply: async () => ({ outcome: "duplicate" }) },
      { verdict: REFUSED },
      { apply: async () => ({ outcome: "unknown_repository" }) },
      { body: bytes({ ...marked(), repository: "llipe/other" }) },
      { body: null },
      { body: bytes(`{"x":"${MARK}"`) },
      { body: bytes({ ...marked(), contract_version: 2 }) },
      { body: bytes({ ...marked(), issues: [{ number: 0, title: MARK }] }) },
      {
        apply: async () => {
          throw new Error(MARK);
        },
      },
    ];
    for (const o of paths) {
      const h = harness({ body: bytes(marked()), ...o });
      const r = await ingestTowerPush(h.deps, AUTH);
      const out = JSON.stringify([r, h.logs]);
      expect(out).not.toContain(MARK);
      expect(out).not.toContain("twr_");
      expect(out).not.toContain("Bearer");
    }
  });

  it("every response is logged exactly once", async () => {
    const h = harness();
    await ingestTowerPush(h.deps, AUTH);
    expect(h.logs).toEqual([
      {
        at: "tower_ingest",
        status: 202,
        outcome: "accepted",
        repository_id: REPO_ID,
        push_id: PUSH_ID,
      },
    ]);
  });
});

// ---------------------------------------------------------------------------
// TC-223-09 — the real streaming reader under the pipeline (D-52)
// ---------------------------------------------------------------------------

describe("S-223 body cap over a live stream (D-52)", () => {
  function counted(totalBytes: number, chunkBytes = 64 * 1024) {
    const state = { pulled: 0, cancelled: false };
    const chunk = new Uint8Array(chunkBytes).fill(0x20);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          if (sent >= totalBytes) return c.close();
          state.pulled += 1;
          sent += chunkBytes;
          c.enqueue(chunk);
        },
        cancel() {
          state.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    return { stream, state };
  }

  it.each([
    ["without Content-Length", undefined],
    ["with a lying Content-Length of 100", "100"],
  ])(
    "TC-223-09: 5 MiB in 64 KiB chunks %s is 413 after at most 17 chunks, stream cancelled",
    async (_l, cl) => {
      const { stream, state } = counted(5 * 1024 * 1024);
      const request = new Request("http://panel.test/api/tower/ingest", {
        method: "POST",
        body: stream,
        duplex: "half",
        headers: cl ? { "content-length": cl } : {},
      } as RequestInit);
      const h = harness();
      h.deps.readBody = () => readBodyWithLimit(request, TOWER_MAX_BODY_BYTES);
      const r = await ingestTowerPush(h.deps, AUTH);
      expect(r.status).toBe(413);
      expect(state.pulled).toBeLessThanOrEqual(17);
      expect(state.cancelled).toBe(true);
    },
  );

  it("TC-223-08 (unit): exactly 1 MiB is read; 1 MiB + 1 is 413", async () => {
    const valid = JSON.stringify(push());
    const exact = valid + " ".repeat(TOWER_MAX_BODY_BYTES - Buffer.byteLength(valid));
    expect(Buffer.byteLength(exact)).toBe(1_048_576);
    for (const [text, status] of [
      [exact, 202],
      [exact + " ", 413],
    ] as const) {
      const request = new Request("http://panel.test/api/tower/ingest", {
        method: "POST",
        body: text,
      });
      const h = harness();
      h.deps.readBody = () => readBodyWithLimit(request, TOWER_MAX_BODY_BYTES);
      expect((await ingestTowerPush(h.deps, AUTH)).status).toBe(status);
    }
  });
});

// ---------------------------------------------------------------------------
// CT-I-14 — the bodies the pipeline produces are the documented ones (S-221 deferral)
// ---------------------------------------------------------------------------

describe("CT-I-14: the contract document's response table matches the pipeline", () => {
  /** `status -> body` from the document's Responses table; `—` is no body. */
  function documented(): Map<number, string> {
    const doc = readFileSync(DOC, "utf8");
    const section = doc.slice(doc.indexOf("## Responses"), doc.indexOf("### Order of checks"));
    const rows = new Map<number, string>();
    for (const m of section.matchAll(/^\| (\d{3}) \|[^|]*\| (.+?)\s*\|\s*$/gm)) {
      rows.set(Number(m[1]), m[2]!.trim());
    }
    return rows;
  }

  /** The document's body notation, with `n` for a count and `…` for a string. */
  function shape(body: Record<string, unknown>): string {
    const inner = Object.entries(body)
      .map(([k, v]) => {
        if (k === "placed_events" || k === "ignored_events") return `"${k}": n`;
        if (k === "errors") return `"errors": [{ "path": "…", "message": "…" }]`;
        if (Array.isArray(v)) return `"${k}": [${v.join(", ")}]`;
        return `"${k}": ${JSON.stringify(v)}`;
      })
      .join(", ");
    return `\`{ ${inner} }\``;
  }

  it("every status the pipeline answers is documented with the same body, and the reverse", async () => {
    const produced = new Map<number, Record<string, unknown>>();
    const runs: HarnessOptions[] = [
      { apply: async () => ({ outcome: "accepted", placedEvents: 1, ignoredEvents: 0 }) },
      { apply: async () => ({ outcome: "duplicate" }) },
      { verdict: REFUSED },
      { body: bytes(push("valid-snapshot", { repository: "llipe/other" })) },
      { body: null },
      { body: bytes(push("valid-snapshot", { contract_version: 2 })) },
      {
        apply: async () => {
          throw new Error("x");
        },
      },
    ];
    for (const o of runs) {
      const r = await ingestTowerPush(harness(o).deps, AUTH);
      produced.set(r.status, r.body);
    }
    const doc = documented();
    for (const [status, body] of produced) {
      expect(doc.get(status), `status ${status}`).toBe(shape(body));
    }
    // Documented statuses with a body are all produced; 405 (route) and 429 (reserved) have none.
    for (const [status, body] of doc) {
      if (body === "—") expect([405, 429]).toContain(status);
      else expect(produced.has(status), `documented ${status}`).toBe(true);
    }
  });

  it("the fixed bodies are frozen, so no path can mutate the 401 every refusal shares", () => {
    expect(Object.isFrozen(TOWER_INGEST_BODIES.unauthorized)).toBe(true);
    expect(TOWER_INGEST_BODIES.unauthorized).toEqual({ status: "unauthorized" });
  });
});
