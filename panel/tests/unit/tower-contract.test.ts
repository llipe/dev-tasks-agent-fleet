import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  CONTRACT_LIMITS,
  MAX_CONTRACT_ERRORS,
  SUPPORTED_CONTRACT_VERSIONS,
  validatePush,
  type ContractError,
  type ValidatePushResult,
} from "@/lib/tower/contract";
import { ISSUE_STEP_KEYS, TOWER_EVENT_KINDS, WAVE_STAGE_KEYS } from "@/lib/tower/names";
import { mulberry32, testSeed } from "@/tests/helpers/prng";

/**
 * Layer 1 tests for the tower ingestion contract, version 1 (S-221, #489).
 * Cases follow `workstream/test-plan-control-tower-wave-a.md` §3.3 (TC-221-*)
 * and §7.2 (RT-07). Pure module, no I/O except reading the fixtures and the
 * contract document.
 *
 * The clock is fixed near the fixture dates (sent_at 2026-11-26T14:03:11Z);
 * `push_retention_days` is 30, the `tower.config` default (D-71).
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/tower/", import.meta.url));
const DOC_PATH = fileURLToPath(
  new URL("../../../docs/reference/tower-ingestion-contract.md", import.meta.url),
);

const T = new Date("2026-11-26T14:05:00Z");
const OPTS = { now: T, pushRetentionDays: 30 };
const MIN = 60_000;

/** NUL or an unpaired UTF-16 surrogate: text PostgreSQL refuses (DR-1). */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const isUnsafeText = (text: string): boolean =>
  text.includes(String.fromCharCode(0)) || LONE_SURROGATE.test(text);
const DAY = 86_400_000;

// The ingestion fixtures. `read-*.json` belong to the read contract (S-225)
// and are checked against their own document in `tower-read.test.ts`.
const fixtureNames = readdirSync(FIXTURE_DIR)
  .filter((name) => name.endsWith(".json") && !name.startsWith("read-"))
  .sort();
const validNames = fixtureNames.filter((name) => name.startsWith("valid-"));
const invalidNames = fixtureNames.filter((name) => name.startsWith("invalid-"));

function fixture(name: string): JsonObject {
  return JSON.parse(readFileSync(`${FIXTURE_DIR}${name}`, "utf8")) as JsonObject;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

type PathPart = string | number;

/** Sets `value` at `path` inside a clone of `input`; `undefined` deletes the key. */
function withValue(input: JsonObject, path: PathPart[], value: Json | undefined): JsonObject {
  const copy = structuredClone(input);
  let node: Json = copy;
  for (const part of path.slice(0, -1)) {
    node = (node as Record<string | number, Json>)[part as never];
  }
  const last = path[path.length - 1];
  if (value === undefined) {
    if (Array.isArray(node)) node.splice(last as number, 1);
    else delete (node as JsonObject)[last as string];
  } else {
    (node as Record<string | number, Json>)[last as never] = value;
  }
  return copy;
}

function run(input: unknown, opts = OPTS): ValidatePushResult {
  return validatePush(input, opts);
}

function errorsOf(result: ValidatePushResult): ContractError[] {
  return result.ok ? [] : result.errors;
}

function expectAccepted(input: unknown, opts = OPTS) {
  const result = run(input, opts);
  if (!result.ok) {
    throw new Error(`expected acceptance, got ${JSON.stringify(result.errors)}`);
  }
  return result.push;
}

function expectRejectedAt(input: unknown, path: string, opts = OPTS) {
  const result = run(input, opts);
  expect(result.ok, `expected rejection at ${path}`).toBe(false);
  const paths = errorsOf(result).map((e) => e.path);
  expect(paths, `expected an error at ${path}`).toContain(path);
  return result;
}

function marker(length: number, tag = "MARKER"): string {
  return (tag + "-").padEnd(length, "x");
}

// ---------------------------------------------------------------------------
// TC-221-01, TC-221-02 — names (D-49)
// ---------------------------------------------------------------------------

describe("names.ts (S-221-AC-1)", () => {
  it("TC-221-01 exports the §5.2 step and stage keys literally and in order", () => {
    expect([...ISSUE_STEP_KEYS]).toEqual([
      "plan",
      "test_design",
      "build",
      "quality_gates",
      "coverage_gate",
      "fidelity_audit",
      "merged",
      "shipped",
    ]);
    expect([...WAVE_STAGE_KEYS]).toEqual([
      "refine",
      "spec",
      "stories",
      "publish",
      "plan",
      "build",
      "audit",
      "ship",
    ]);
    expect([...TOWER_EVENT_KINDS]).toEqual([
      "step_result",
      "stage_result",
      "block_raised",
      "block_cleared",
      "pull_request_linked",
      "changes_requested",
      "session_ended",
    ]);
  });

  it("TC-221-02 rejects a stage-only key under steps and a step-only key under stages", () => {
    const base = fixture("valid-snapshot.json");
    const cell = { result: "passed", observed_at: "2026-11-26T14:00:00Z" };
    expectRejectedAt(
      withValue(base, ["issues", 0, "steps", "refine"], cell),
      "issues[0].steps.refine",
    );
    expectRejectedAt(
      withValue(base, ["prds", 0, "waves", 0, "stages", "merged"], cell),
      "prds[0].waves[0].stages.merged",
    );
    const step = fixture("valid-event-step-result.json");
    expectRejectedAt(withValue(step, ["event", "step"], "refine"), "event.step");
    const stage = fixture("valid-event-stage-result.json");
    expectRejectedAt(withValue(stage, ["event", "stage"], "merged"), "event.stage");
  });

  it("TC-221-02 accepts plan and build, which exist in both lists, in both places", () => {
    let input = fixture("valid-snapshot.json");
    for (const key of ["plan", "build"]) {
      const cell = { result: "passed", observed_at: "2026-11-26T14:00:00Z" };
      input = withValue(input, ["issues", 1, "steps", key], cell);
      input = withValue(input, ["prds", 0, "waves", 1, "stages", key], cell);
    }
    expectAccepted(input);
    for (const key of ["plan", "build"]) {
      expectAccepted(withValue(fixture("valid-event-step-result.json"), ["event", "step"], key));
      expectAccepted(withValue(fixture("valid-event-stage-result.json"), ["event", "stage"], key));
    }
  });
});

// ---------------------------------------------------------------------------
// TC-221-03, TC-221-04 — one case per fixture (S-221-AC-2)
// ---------------------------------------------------------------------------

describe("fixtures (S-221-AC-2)", () => {
  it("has valid fixtures for both kinds and all seven event kinds, and invalid fixtures", () => {
    expect(validNames.length).toBeGreaterThanOrEqual(10);
    expect(invalidNames.length).toBeGreaterThanOrEqual(10);
    const kinds = new Set(
      validNames
        .map((name) => fixture(name))
        .filter((f) => f.kind === "event")
        .map((f) => (f.event as JsonObject).kind),
    );
    expect([...kinds].sort()).toEqual([...TOWER_EVENT_KINDS].sort());
  });

  it.each(validNames)("TC-221-03 accepts %s; normalizing again gives an equal value", (name) => {
    const push = expectAccepted(fixture(name));
    const again = expectAccepted(push);
    expect(again).toEqual(push);
    expect(push.contract_version).toBe(1);
  });

  // The field each invalid fixture breaks (one rule per fixture).
  const INVALID_PATHS: Record<string, string> = {
    "invalid-contract-version.json": "contract_version",
    "invalid-event-kind.json": "event.kind",
    "invalid-future-observed-at.json": "issues[0].steps.build.observed_at",
    "invalid-issue-number.json": "issues[0].number",
    "invalid-kind.json": "kind",
    "invalid-lanes-status.json": "lanes.status",
    "invalid-missing-push-id.json": "push_id",
    "invalid-missing-repository.json": "repository",
    "invalid-negative-tokens.json": "event.usage.input_tokens",
    "invalid-pull-request-number.json": "event.pull_request.number",
    "invalid-push-id-not-uuid.json": "push_id",
    "invalid-result.json": "issues[0].steps.build.result",
    "invalid-session-ended-no-target.json": "event.issue_number",
    "invalid-skipped-without-reason.json": "issues[0].steps.coverage_gate.reason",
    "invalid-stage-key.json": "prds[0].waves[0].stages.release",
    "invalid-stale-sent-at.json": "sent_at",
    "invalid-step-key.json": "event.step",
    "invalid-subtasks-over-total.json": "issues[0].subtasks.done",
    "invalid-title-too-long.json": "issues[0].title",
  };

  it("maps every invalid fixture to the field it breaks", () => {
    expect(Object.keys(INVALID_PATHS).sort()).toEqual(invalidNames);
  });

  it.each(invalidNames)("TC-221-04 rejects %s with a path and a message", (name) => {
    const result = run(fixture(name));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.supported_versions).toEqual([1]);
    expect(result.errors.length).toBeGreaterThanOrEqual(1);
    for (const error of result.errors) {
      expect(error.path.length).toBeGreaterThan(0);
      expect(error.message.length).toBeGreaterThan(0);
    }
    expect(result.errors.map((e) => e.path)).toContain(INVALID_PATHS[name]);
    // Exactly one rule is broken per fixture.
    expect(result.errors).toHaveLength(1);
  });

  it("TC-221-05 never echoes a value: markers and large numbers stay out of paths and messages", () => {
    const numbers: number[] = [];
    let counter = 0;
    const mark = (node: Json, parentKey: string | null): Json => {
      if (typeof node === "string") {
        // Keep the discriminators so each fixture still reaches its deep checks.
        if (parentKey === "kind" || parentKey === "result" || parentKey === "step") return node;
        counter += 1;
        return `MARK${counter}Z`;
      }
      if (typeof node === "number") {
        if (parentKey === "contract_version") return node;
        counter += 1;
        const value = 987_654_000 + counter;
        numbers.push(value);
        return value;
      }
      if (Array.isArray(node)) return node.map((item) => mark(item, parentKey));
      if (node && typeof node === "object") {
        return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, mark(v, k)]));
      }
      return node;
    };
    const inputs: JsonObject[] = invalidNames.map(
      (name) => mark(fixture(name), null) as JsonObject,
    );
    inputs.push(
      withValue(fixture("valid-snapshot.json"), ["issues", 0, "steps", "k".repeat(300)], {
        result: "passed",
        observed_at: "2026-11-26T14:00:00Z",
      }),
    );
    const all: ContractError[] = [];
    for (const input of inputs) {
      const result = run(input);
      expect(result.ok).toBe(false);
      all.push(...errorsOf(result));
    }
    expect(all.length).toBeGreaterThan(inputs.length);
    for (const error of all) {
      expect(error.path.length).toBeLessThanOrEqual(200);
      expect(error.message).not.toMatch(/MARK\d+Z/);
      expect(error.path).not.toMatch(/MARK\d+Z/);
      for (const n of numbers) {
        expect(error.message).not.toContain(String(n));
        expect(error.path).not.toContain(String(n));
      }
    }
    const longKey = all.find((e) => e.path.startsWith("issues[0].steps.kkk"));
    expect(longKey?.path).toHaveLength(200);
  });
});

// ---------------------------------------------------------------------------
// TC-221-06 … TC-221-13, TC-221-26 … TC-221-31 — rejections (S-221-AC-3)
// ---------------------------------------------------------------------------

describe("envelope rejections (S-221-AC-3)", () => {
  const base = fixture("valid-snapshot.json");

  it.each([[2], [0], ["1"], [null], [undefined]])(
    "TC-221-06 rejects contract_version %s and names [1]",
    (version) => {
      const result = expectRejectedAt(
        withValue(base, ["contract_version"], version as Json | undefined),
        "contract_version",
      );
      if (!result.ok) {
        expect(result.supported_versions).toEqual([1]);
        expect([...SUPPORTED_CONTRACT_VERSIONS]).toEqual([1]);
        expect(result.errors.find((e) => e.path === "contract_version")?.message).toContain("[1]");
      }
    },
  );

  it.each([[undefined], [""], ["not-a-uuid"], [42], ["6f1c2a9e4b7d4c3e9a51000000000001"]])(
    "TC-221-07 rejects push_id %s",
    (pushId) => {
      expectRejectedAt(withValue(base, ["push_id"], pushId as Json | undefined), "push_id");
    },
  );

  it("TC-221-07 accepts an uppercase UUID and normalizes it to lowercase", () => {
    const push = expectAccepted(
      withValue(base, ["push_id"], "6F1C2A9E-4B7D-4C3E-9A51-0000000000AB"),
    );
    expect(push.push_id).toBe("6f1c2a9e-4b7d-4c3e-9a51-0000000000ab");
  });

  it("TC-221-08 rejects an unknown kind, an unknown event.kind and a missing event", () => {
    expectRejectedAt(withValue(base, ["kind"], "sync"), "kind");
    const event = fixture("valid-event-block-cleared.json");
    expectRejectedAt(withValue(event, ["event", "kind"], "issue_closed"), "event.kind");
    expectRejectedAt(withValue(event, ["event"], undefined), "event");
    expectRejectedAt(withValue(event, ["event"], [] as Json), "event");
  });

  it.each([
    ["branch", undefined],
    ["branch", 7],
    ["is_default_branch", undefined],
    ["is_default_branch", "true"],
    ["sent_at", undefined],
    ["sent_at", "yesterday"],
    ["sent_at", "2026-02-30T00:00:00Z"],
    ["sent_at", "2026-11-26 14:03:11Z"],
    ["sent_at", "2026-11-26T14:03:11"],
    ["sender", "claude-code"],
  ] as const)("CT-I-12 rejects envelope field %s = %s", (field, value) => {
    expectRejectedAt(withValue(base, [field], value as Json | undefined), field);
  });

  it("accepts a push with no sender, as the contract document states", () => {
    expectAccepted(withValue(base, ["sender"], undefined));
  });

  it.each([[undefined], [null], [42], [true], [[]], [{}], [""]])(
    "TC-221-30 rejects repository %s with path repository",
    (repository) => {
      expectRejectedAt(
        withValue(base, ["repository"], repository as Json | undefined),
        "repository",
      );
    },
  );

  it("TC-221-30 accepts any other string; matching the token is the route's job (D-50)", () => {
    expect(expectAccepted(withValue(base, ["repository"], "someone/else")).repository).toBe(
      "someone/else",
    );
    expect(expectAccepted(withValue(base, ["repository"], "Llipe/Riel")).repository).toBe(
      "llipe/riel",
    );
  });

  it("rejects a non-object body with a root path", () => {
    for (const input of [null, 42, "x", [], true]) {
      const result = run(input);
      expect(result.ok).toBe(false);
      expect(errorsOf(result)[0]?.path).toBe("$");
    }
  });
});

describe("cell and event-field rejections (S-221-AC-3)", () => {
  it("TC-221-09 rejects an unknown step, stage or result in cells and events", () => {
    const snap = fixture("valid-snapshot.json");
    const cell = { result: "passed", observed_at: "2026-11-26T14:00:00Z" };
    expectRejectedAt(
      withValue(snap, ["issues", 0, "steps", "deploy"], cell),
      "issues[0].steps.deploy",
    );
    expectRejectedAt(
      withValue(snap, ["prds", 0, "waves", 0, "stages", "release"], cell),
      "prds[0].waves[0].stages.release",
    );
    expectRejectedAt(
      withValue(snap, ["issues", 0, "steps", "build", "result"], "done"),
      "issues[0].steps.build.result",
    );
    expectRejectedAt(
      withValue(snap, ["prds", 0, "waves", 0, "stages", "spec", "result"], "done"),
      "prds[0].waves[0].stages.spec.result",
    );
    const step = fixture("valid-event-step-result.json");
    expectRejectedAt(withValue(step, ["event", "step"], "deploy"), "event.step");
    expectRejectedAt(withValue(step, ["event", "result"], "done"), "event.result");
    const stage = fixture("valid-event-stage-result.json");
    expectRejectedAt(withValue(stage, ["event", "stage"], "release"), "event.stage");
    expectRejectedAt(withValue(stage, ["event", "result"], "done"), "event.result");
  });

  it.each([[undefined], [null], [""]])(
    "TC-221-10 rejects skipped with reason %s in a cell and in step_result",
    (reason) => {
      const snap = fixture("valid-snapshot.json");
      expectRejectedAt(
        withValue(snap, ["prds", 0, "waves", 1, "stages", "refine", "reason"], reason as Json),
        "prds[0].waves[1].stages.refine.reason",
      );
      const step = fixture("valid-event-step-result-skipped.json");
      expectRejectedAt(withValue(step, ["event", "reason"], reason as Json), "event.reason");
      const stage = withValue(
        fixture("valid-event-stage-result.json"),
        ["event", "result"],
        "skipped",
      );
      expectRejectedAt(withValue(stage, ["event", "reason"], reason as Json), "event.reason");
    },
  );

  it("TC-221-10 accepts the same skipped cell and event with a reason", () => {
    expectAccepted(fixture("valid-snapshot.json"));
    expectAccepted(fixture("valid-event-step-result-skipped.json"));
    const stage = withValue(
      fixture("valid-event-stage-result.json"),
      ["event", "result"],
      "skipped",
    );
    expectAccepted(withValue(stage, ["event", "reason"], "no audit for a docs wave"));
  });

  it.each([
    [
      "evidence kind",
      ["issues", 0, "steps", "plan", "evidence", "kind"],
      "url",
      "issues[0].steps.plan.evidence.kind",
    ],
    [
      "evidence ref",
      ["issues", 0, "steps", "plan", "evidence", "ref"],
      undefined,
      "issues[0].steps.plan.evidence.ref",
    ],
    [
      "evidence type",
      ["issues", 0, "steps", "plan", "evidence"],
      "file",
      "issues[0].steps.plan.evidence",
    ],
    ["cell type", ["issues", 0, "steps", "plan"], "passed", "issues[0].steps.plan"],
    [
      "cell observed_at",
      ["issues", 0, "steps", "plan", "observed_at"],
      undefined,
      "issues[0].steps.plan.observed_at",
    ],
    ["steps type", ["issues", 0, "steps"], [], "issues[0].steps"],
    ["roadmap_status", ["prds", 0, "roadmap_status"], "shipped", "prds[0].roadmap_status"],
    [
      "coverage_gate value",
      ["issues", 0, "coverage_gate", "value"],
      "PASSED",
      "issues[0].coverage_gate.value",
    ],
    [
      "pull request state",
      ["issues", 0, "pull_requests", 0, "state"],
      1,
      "issues[0].pull_requests[0].state",
    ],
    [
      "blocked since",
      ["issues", 0, "blocked_on_owner", "since"],
      undefined,
      "issues[0].blocked_on_owner.since",
    ],
    ["wave key missing", ["prds", 0, "waves", 0, "key"], undefined, "prds[0].waves[0].key"],
    ["prd slug missing", ["prds", 0, "slug"], undefined, "prds[0].slug"],
    ["issue number missing", ["issues", 0, "number"], undefined, "issues[0].number"],
    ["prds missing", ["prds"], undefined, "prds"],
    ["issues missing", ["issues"], undefined, "issues"],
    ["wave without prd", ["issues", 0, "prd_slug"], null, "issues[0].wave_key"],
  ] as const)("rejects a malformed snapshot field: %s", (_label, path, value, expected) => {
    expectRejectedAt(
      withValue(fixture("valid-snapshot.json"), [...path], value as Json | undefined),
      expected,
    );
  });

  it("rejects duplicate PRD slugs, wave keys and issue numbers in one snapshot", () => {
    const snap = fixture("valid-snapshot.json");
    const prds = snap.prds as JsonObject[];
    expectRejectedAt(withValue(snap, ["prds", 1], prds[0]), "prds[1].slug");
    const waves = prds[0].waves as JsonObject[];
    expectRejectedAt(
      withValue(snap, ["prds", 0, "waves", 1, "key"], waves[0].key),
      "prds[0].waves[1].key",
    );
    expectRejectedAt(withValue(snap, ["issues", 1, "number"], 912), "issues[1].number");
  });
});

describe("timestamps (S-221-AC-3, D-47, D-61)", () => {
  const ahead = iso(T.getTime() + 5 * MIN + 1000);
  const exactly = iso(T.getTime() + 5 * MIN);

  const SNAPSHOT_TIMESTAMPS: Array<[PathPart[], string]> = [
    [["sent_at"], "sent_at"],
    [["issues", 0, "steps", "build", "observed_at"], "issues[0].steps.build.observed_at"],
    [
      ["prds", 0, "waves", 0, "stages", "build", "observed_at"],
      "prds[0].waves[0].stages.build.observed_at",
    ],
    [["issues", 0, "blocked_on_owner", "since"], "issues[0].blocked_on_owner.since"],
    [["lanes", "observed_at"], "lanes.observed_at"],
  ];
  const EVENT_FIXTURES = validNames.filter((name) => name.startsWith("valid-event-"));

  it.each(SNAPSHOT_TIMESTAMPS)("TC-221-11 rejects %j at T + 5 min + 1 s", (path, expected) => {
    expectRejectedAt(withValue(fixture("valid-snapshot.json"), path, ahead), expected);
  });

  it.each(EVENT_FIXTURES)("TC-221-11 rejects event.observed_at ahead in %s", (name) => {
    expectRejectedAt(
      withValue(fixture(name), ["event", "observed_at"], ahead),
      "event.observed_at",
    );
  });

  it("TC-221-13 accepts every timestamp at exactly T + 5 min and one ten years old", () => {
    let snap = fixture("valid-snapshot.json");
    for (const [path] of SNAPSHOT_TIMESTAMPS) snap = withValue(snap, path, exactly);
    snap = withValue(snap, ["issues", 1, "steps", "plan", "observed_at"], "2016-11-26T14:05:00Z");
    expectAccepted(snap);
    for (const name of EVENT_FIXTURES) {
      expectAccepted(withValue(fixture(name), ["event", "observed_at"], exactly));
      expectAccepted(withValue(fixture(name), ["event", "observed_at"], "2016-11-26T14:05:00Z"));
    }
  });

  it("accepts offsets and fractional seconds, and rejects malformed timestamps", () => {
    const snap = fixture("valid-snapshot.json");
    const path = ["issues", 0, "steps", "build", "observed_at"];
    expectAccepted(withValue(snap, path, "2026-11-26T16:03:11.123456+02:00"));
    for (const bad of [
      "2026-11-26",
      "2026-11-26T25:00:00Z",
      "2026-13-01T00:00:00Z",
      1764165791000,
      "",
    ]) {
      expectRejectedAt(withValue(snap, path, bad), "issues[0].steps.build.observed_at");
    }
  });

  it("TC-221-31 rejects sent_at older than push_retention_days; the boundary is kept", () => {
    const snap = fixture("valid-snapshot.json");
    const at = (ms: number) => withValue(snap, ["sent_at"], iso(ms));
    expectRejectedAt(at(T.getTime() - 30 * DAY - 1000), "sent_at");
    expectAccepted(at(T.getTime() - 30 * DAY));
    expectAccepted(at(T.getTime() - 29 * DAY));
    expectRejectedAt(at(T.getTime() - DAY - 1000), "sent_at", { now: T, pushRetentionDays: 1 });
    expectAccepted(at(T.getTime() - DAY), { now: T, pushRetentionDays: 1 });
    // Only sent_at is checked against the retention.
    const old = withValue(
      withValue(snap, ["sent_at"], iso(T.getTime())),
      ["issues", 0, "steps", "build", "observed_at"],
      iso(T.getTime() - 400 * DAY),
    );
    expectAccepted(old);
  });

  it("D-71 takes the clock and retention as parameters and refuses bad ones", () => {
    const snap = fixture("valid-snapshot.json");
    expect(() => validatePush(snap, { now: new Date(Number.NaN), pushRetentionDays: 30 })).toThrow(
      TypeError,
    );
    expect(() => validatePush(snap, { now: T, pushRetentionDays: -1 })).toThrow(TypeError);
    // The same push is stale for a later clock.
    expectRejectedAt(snap, "sent_at", {
      now: new Date(T.getTime() + 31 * DAY),
      pushRetentionDays: 30,
    });
  });
});

describe("§6.1.1 limits (S-221-AC-3, D-47)", () => {
  // [fixture, path, limit, expected error path]
  const STRINGS: Array<[string, PathPart[], number]> = [
    ["valid-snapshot.json", ["repository"], 200],
    ["valid-snapshot.json", ["branch"], 200],
    ["valid-snapshot.json", ["prds", 0, "slug"], 100],
    ["valid-snapshot.json", ["prds", 0, "waves", 0, "key"], 100],
    ["valid-event-step-result.json", ["event", "workflow_agent"], 100],
    ["valid-event-session-ended-issue.json", ["event", "usage", "model"], 100],
    ["valid-event-changes-requested.json", ["event", "review_id"], 100],
    ["valid-snapshot.json", ["sender", "cli_version"], 100],
    ["valid-snapshot.json", ["sender", "platform"], 100],
    ["valid-snapshot.json", ["prds", 0, "title"], 300],
    ["valid-snapshot.json", ["issues", 0, "title"], 300],
    ["valid-snapshot.json", ["prds", 0, "waves", 0, "name"], 300],
    ["valid-snapshot.json", ["prds", 0, "waves", 0, "scope"], 1000],
    ["valid-snapshot.json", ["prds", 0, "waves", 1, "stages", "refine", "reason"], 1000],
    ["valid-event-step-result-skipped.json", ["event", "reason"], 1000],
    ["valid-snapshot.json", ["issues", 0, "coverage_gate", "reason"], 1000],
    ["valid-snapshot.json", ["issues", 0, "blocked_on_owner", "note"], 1000],
    ["valid-snapshot.json", ["issues", 0, "steps", "plan", "evidence", "ref"], 500],
    ["valid-event-step-result.json", ["event", "evidence", "ref"], 500],
    ["valid-snapshot.json", ["issues", 0, "pull_requests", 0, "url"], 500],
    ["valid-event-pull-request-linked.json", ["event", "pull_request", "url"], 500],
    ["valid-snapshot.json", ["issues", 0, "pull_requests", 0, "base"], 200],
    ["valid-snapshot.json", ["issues", 0, "pull_requests", 0, "state"], 100],
  ];

  const pathText = (path: PathPart[]) =>
    path.reduce<string>(
      (acc, part) => (typeof part === "number" ? `${acc}[${part}]` : acc ? `${acc}.${part}` : part),
      "",
    );

  it.each(STRINGS)(
    "TC-221-12 rejects %s %j at limit + 1 without echoing it",
    (name, path, limit) => {
      const value = marker(limit + 1);
      const result = expectRejectedAt(withValue(fixture(name), path, value), pathText(path));
      for (const error of errorsOf(result)) expect(error.message).not.toContain("MARKER");
    },
  );

  it("TC-221-13 accepts every string at exactly its limit", () => {
    for (const [name, path, limit] of STRINGS) {
      expectAccepted(withValue(fixture(name), path, marker(limit)));
    }
  });

  it("exports the §6.1.1 limits", () => {
    expect(CONTRACT_LIMITS).toMatchObject({
      repository: 200,
      branch: 200,
      shortName: 100,
      title: 300,
      longText: 1000,
      reference: 500,
      prds: 200,
      waves: 50,
      issues: 2000,
      pullRequests: 20,
      laneCrew: 20,
      laneWaitingOnOwner: 50,
    });
  });

  const prd = (i: number): Json => ({ slug: `prd-${i}`, title: `PRD ${i}`, waves: [] });
  const wave = (i: number): Json => ({ key: `Wave ${i}`, name: `Wave ${i}`, position: i });
  const issue = (i: number): Json => ({ number: i + 1, title: `Issue ${i + 1}` });
  const pr = (i: number): Json => ({
    number: i + 1,
    url: `https://github.com/llipe/riel/pull/${i + 1}`,
    state: "open",
    base: "main",
  });
  const range = <V>(n: number, make: (i: number) => V): V[] =>
    Array.from({ length: n }, (_, i) => make(i));

  const LISTS: Array<[string, PathPart[], number, (i: number) => Json]> = [
    ["prds", ["prds"], 200, prd],
    ["waves", ["prds", 0, "waves"], 50, wave],
    ["issues", ["issues"], 2000, issue],
    ["pull_requests", ["issues", 0, "pull_requests"], 20, pr],
    ["lanes.crew", ["lanes", "crew"], 20, (i) => ({ name: `lane-${i}` })],
    ["lanes.waiting_on_owner", ["lanes", "waiting_on_owner"], 50, (i) => ({ note: `item ${i}` })],
  ];

  it.each(LISTS)("TC-221-26 rejects %s over its limit", (_label, path, limit, make) => {
    const input = withValue(fixture("valid-snapshot.json"), path, range(limit + 1, make));
    expectRejectedAt(input, pathText(path));
  });

  it.each(LISTS)("TC-221-27 accepts %s at exactly its limit", (_label, path, limit, make) => {
    expectAccepted(withValue(fixture("valid-snapshot.json"), path, range(limit, make)));
  });
});

describe("numeric bounds (S-221-AC-3, D-67, D-75)", () => {
  const NEGATIVE: Array<[string, PathPart[], Json, string]> = [
    ["valid-snapshot.json", ["issues", 0, "drift_findings"], -1, "issues[0].drift_findings"],
    ["valid-snapshot.json", ["issues", 0, "drift_findings"], 1.5, "issues[0].drift_findings"],
    ["valid-snapshot.json", ["issues", 0, "drift_findings"], "2", "issues[0].drift_findings"],
    [
      "valid-snapshot.json",
      ["issues", 0, "subtasks"],
      { done: 8, total: 7 },
      "issues[0].subtasks.done",
    ],
    [
      "valid-snapshot.json",
      ["issues", 0, "subtasks"],
      { done: -1, total: 2 },
      "issues[0].subtasks.done",
    ],
    [
      "valid-snapshot.json",
      ["issues", 0, "subtasks"],
      { done: 1, total: 2.5 },
      "issues[0].subtasks.total",
    ],
    ["valid-snapshot.json", ["issues", 0, "number"], 0, "issues[0].number"],
    ["valid-snapshot.json", ["issues", 0, "number"], -3, "issues[0].number"],
    ["valid-snapshot.json", ["issues", 0, "number"], 2.5, "issues[0].number"],
    ["valid-snapshot.json", ["issues", 0, "number"], 2147483648, "issues[0].number"],
    ["valid-snapshot.json", ["prds", 0, "waves", 0, "position"], -1, "prds[0].waves[0].position"],
    [
      "valid-snapshot.json",
      ["issues", 0, "pull_requests", 0, "number"],
      0,
      "issues[0].pull_requests[0].number",
    ],
    [
      "valid-event-session-ended-issue.json",
      ["event", "usage", "input_tokens"],
      -1,
      "event.usage.input_tokens",
    ],
    [
      "valid-event-session-ended-issue.json",
      ["event", "usage", "output_tokens"],
      1.5,
      "event.usage.output_tokens",
    ],
    ["valid-event-step-result.json", ["event", "issue_number"], 0, "event.issue_number"],
    ["valid-event-block-raised.json", ["event", "issue_number"], -1, "event.issue_number"],
    [
      "valid-event-pull-request-linked.json",
      ["event", "pull_request", "number"],
      0,
      "event.pull_request.number",
    ],
    [
      "valid-event-changes-requested.json",
      ["event", "pull_request", "number"],
      1.5,
      "event.pull_request.number",
    ],
  ];

  it.each(NEGATIVE)("TC-221-28 rejects %s %j = %j", (name, path, value, expected) => {
    expectRejectedAt(withValue(fixture(name), path, value), expected);
  });

  it("TC-221-29 accepts the lower bounds", () => {
    const snap = fixture("valid-snapshot.json");
    expectAccepted(withValue(snap, ["issues", 0, "drift_findings"], 0));
    expectAccepted(withValue(snap, ["issues", 0, "subtasks"], { done: 0, total: 0 }));
    expectAccepted(withValue(snap, ["issues", 0, "subtasks"], { done: 7, total: 7 }));
    expectAccepted(withValue(snap, ["issues", 0, "number"], 1));
    expectAccepted(withValue(snap, ["prds", 0, "waves", 0, "position"], 0));
    const usage = fixture("valid-event-session-ended-issue.json");
    expectAccepted(
      withValue(usage, ["event", "usage"], { model: "m", input_tokens: 0, output_tokens: 0 }),
    );
    expectAccepted(
      withValue(fixture("valid-event-step-result.json"), ["event", "issue_number"], 1),
    );
  });
});

// ---------------------------------------------------------------------------
// TC-221-14, TC-221-15 — unknown fields (S-221-AC-4)
// ---------------------------------------------------------------------------

describe("unknown fields (S-221-AC-4, D-47)", () => {
  const SNAPSHOT_OBJECTS: PathPart[][] = [
    [],
    ["sender"],
    ["prds", 0],
    ["prds", 0, "waves", 0],
    ["prds", 0, "waves", 0, "stages", "refine"],
    ["prds", 0, "waves", 0, "stages", "refine", "evidence"],
    ["issues", 0],
    ["issues", 0, "steps", "plan"],
    ["issues", 0, "steps", "plan", "evidence"],
    ["issues", 0, "subtasks"],
    ["issues", 0, "coverage_gate"],
    ["issues", 0, "pull_requests", 0],
    ["issues", 0, "blocked_on_owner"],
  ];

  it("TC-221-14 accepts and drops an unknown field at every snapshot level", () => {
    let input = fixture("valid-snapshot.json");
    for (const path of SNAPSHOT_OBJECTS) input = withValue(input, [...path, "x_future"], "MARKER");
    input = withValue(input, ["lanes", "x_future"], "kept");
    const push = expectAccepted(input);
    expect(JSON.stringify(push)).not.toContain("MARKER");
    const baseline = withValue(fixture("valid-snapshot.json"), ["lanes", "x_future"], "kept");
    expect(push).toEqual(expectAccepted(baseline));
  });

  it("TC-221-14 keeps the lanes block untouched", () => {
    const input = withValue(fixture("valid-snapshot.json"), ["lanes", "x_future"], "kept");
    const push = expectAccepted(input);
    expect(push.kind === "snapshot" && push.lanes).toEqual(input.lanes);
  });

  it("TC-221-14 accepts and drops an unknown field at every event level", () => {
    const paths: Array<[string, PathPart[][]]> = [
      ["valid-event-step-result.json", [[], ["sender"], ["event"], ["event", "evidence"]]],
      ["valid-event-pull-request-linked.json", [["event", "pull_request"]]],
      ["valid-event-changes-requested.json", [["event", "pull_request"]]],
      ["valid-event-session-ended-issue.json", [["event", "usage"]]],
    ];
    for (const [name, objects] of paths) {
      let input = fixture(name);
      for (const path of objects) input = withValue(input, [...path, "x_future"], { deep: [1, 2] });
      expect(expectAccepted(input)).toEqual(expectAccepted(fixture(name)));
    }
  });

  it("TC-221-15 an invalid fixture with unknown fields is still rejected", () => {
    for (const name of invalidNames) {
      expect(run(withValue(fixture(name), ["x_future"], 1)).ok).toBe(false);
    }
  });

  it("TC-221-15 __proto__ and constructor keys pollute nothing", () => {
    const raw =
      '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},' +
      JSON.stringify(fixture("valid-snapshot.json")).slice(1);
    const input = JSON.parse(raw) as JsonObject;
    (input.issues as JsonObject[])[0] = JSON.parse(
      '{"__proto__":{"polluted":true},' +
        JSON.stringify((input.issues as JsonObject[])[0]).slice(1),
    ) as JsonObject;
    const push = expectAccepted(input);
    expect(Object.getPrototypeOf(push)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((push as unknown as Record<string, unknown>).polluted).toBeUndefined();
    const firstIssue = push.kind === "snapshot" ? push.issues[0] : null;
    expect((firstIssue as unknown as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(firstIssue)).toBe(Object.prototype);
  });
});

// ---------------------------------------------------------------------------
// TC-221-16 … TC-221-18 — event kinds and lanes (S-221-AC-5)
// ---------------------------------------------------------------------------

describe("event kinds and lanes (S-221-AC-5)", () => {
  const EVENT_FIXTURES = validNames.filter((name) => name.startsWith("valid-event-"));

  it.each(EVENT_FIXTURES)("TC-221-16 accepts %s, with workflow_agent and evidence", (name) => {
    const base = fixture(name);
    expectAccepted(base);
    const withExtras = withValue(
      withValue(base, ["event", "workflow_agent"], "verifier"),
      ["event", "evidence"],
      { kind: "issue", ref: "912" },
    );
    const push = expectAccepted(withExtras);
    expect(push.kind === "event" && push.event.workflow_agent).toBe("verifier");
    expect(push.kind === "event" && push.event.evidence).toEqual({ kind: "issue", ref: "912" });
  });

  it("TC-221-16 session_ended names an issue or a wave", () => {
    const issue = expectAccepted(fixture("valid-event-session-ended-issue.json"));
    const wave = expectAccepted(fixture("valid-event-session-ended-wave.json"));
    expect(issue.kind === "event" && issue.event).toMatchObject({ issue_number: 912 });
    expect(wave.kind === "event" && wave.event).toMatchObject({
      prd_slug: "ops-console",
      wave_key: "Wave A",
    });
  });

  it("TC-221-17 accepts lanes ok, unreadable and absent, and keeps the block", () => {
    const ok = fixture("valid-snapshot.json");
    const okPush = expectAccepted(ok);
    expect(okPush.kind === "snapshot" && okPush.lanes).toEqual(ok.lanes);
    const unreadable = fixture("valid-snapshot-no-prd.json");
    const unreadablePush = expectAccepted(unreadable);
    expect(unreadablePush.kind === "snapshot" && unreadablePush.lanes).toEqual(unreadable.lanes);
    const none = expectAccepted(withValue(ok, ["lanes"], undefined));
    expect(none.kind === "snapshot" && "lanes" in none).toBe(false);
  });

  const REQUIRED: Record<string, string[]> = {
    "valid-event-step-result.json": ["issue_number", "step", "result", "observed_at"],
    "valid-event-stage-result.json": ["prd_slug", "wave_key", "stage", "result", "observed_at"],
    "valid-event-block-raised.json": ["issue_number", "observed_at", "on_owner"],
    "valid-event-block-cleared.json": ["issue_number", "observed_at"],
    "valid-event-pull-request-linked.json": ["issue_number", "pull_request", "observed_at"],
    "valid-event-changes-requested.json": [
      "issue_number",
      "pull_request",
      "review_id",
      "observed_at",
    ],
    "valid-event-session-ended-issue.json": ["usage", "observed_at"],
    "valid-event-session-ended-wave.json": ["usage", "observed_at"],
  };

  it.each(
    Object.entries(REQUIRED).flatMap(([name, fields]) => fields.map((field) => [name, field])),
  )("TC-221-18 %s without %s is rejected at that field", (name, field) => {
    expectRejectedAt(withValue(fixture(name), ["event", field], undefined), `event.${field}`);
  });

  it.each([
    [
      "pull_request_linked",
      "valid-event-pull-request-linked.json",
      ["number", "url", "state", "base"],
    ],
    ["changes_requested", "valid-event-changes-requested.json", ["number"]],
  ] as const)("TC-221-18 %s requires its pull_request fields", (_kind, name, fields) => {
    for (const field of fields) {
      expectRejectedAt(
        withValue(fixture(name), ["event", "pull_request", field], undefined),
        `event.pull_request.${field}`,
      );
    }
  });

  it("TC-221-18 session_ended needs exactly one target, and usage fields", () => {
    const wave = fixture("valid-event-session-ended-wave.json");
    expectRejectedAt(withValue(wave, ["event", "prd_slug"], undefined), "event.issue_number");
    expectRejectedAt(withValue(wave, ["event", "wave_key"], undefined), "event.issue_number");
    expectRejectedAt(withValue(wave, ["event", "issue_number"], 912), "event.issue_number");
    const issue = fixture("valid-event-session-ended-issue.json");
    for (const field of ["model", "input_tokens", "output_tokens"]) {
      expectRejectedAt(
        withValue(issue, ["event", "usage", field], undefined),
        `event.usage.${field}`,
      );
    }
    expectRejectedAt(
      withValue(fixture("valid-event-block-raised.json"), ["event", "on_owner"], "yes"),
      "event.on_owner",
    );
  });

  it("TC-221-18 rejects lanes with an unknown status or no observed_at", () => {
    const snap = fixture("valid-snapshot.json");
    expectRejectedAt(withValue(snap, ["lanes", "status"], "broken"), "lanes.status");
    expectRejectedAt(withValue(snap, ["lanes", "observed_at"], undefined), "lanes.observed_at");
    expectRejectedAt(withValue(snap, ["lanes", "crew"], {}), "lanes.crew");
    expectRejectedAt(withValue(snap, ["lanes"], "ok"), "lanes");
  });
});

// ---------------------------------------------------------------------------
// TC-221-22, TC-221-23 — error cap (S-221-AC-7)
// ---------------------------------------------------------------------------

describe("error cap (S-221-AC-7)", () => {
  const withViolations = (n: number): JsonObject => {
    const issues = Array.from({ length: n }, (_, i) => ({ number: -(i + 1), title: `Issue ${i}` }));
    return withValue(fixture("valid-snapshot-empty.json"), ["issues"], issues);
  };

  it("TC-221-22 returns exactly 20 errors for 50 independent violations", () => {
    expect(MAX_CONTRACT_ERRORS).toBe(20);
    expect(errorsOf(run(withViolations(50)))).toHaveLength(20);
  });

  it.each([
    [1, 1],
    [20, 20],
    [21, 20],
  ])("TC-221-23 %i violations give %i errors", (violations, expected) => {
    expect(errorsOf(run(withViolations(violations)))).toHaveLength(expected);
  });

  it("TC-221-23 a valid snapshot gives no error", () => {
    expect(run(withViolations(0)).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// TC-221-24, TC-221-25 — edge-case matrix
// ---------------------------------------------------------------------------

describe("edge cases (S-221-AC-2, S-221-AC-3)", () => {
  it("TC-221-24 accepts an empty snapshot, a no-PRD issue, a cell without evidence, a non-GitHub url, an uppercase repository", () => {
    const empty = expectAccepted(fixture("valid-snapshot-empty.json"));
    expect(empty.kind === "snapshot" && [empty.prds, empty.issues]).toEqual([[], []]);
    const noPrd = expectAccepted(fixture("valid-snapshot-no-prd.json"));
    if (noPrd.kind !== "snapshot") throw new Error("expected a snapshot");
    expect(noPrd.issues[0]).toMatchObject({ prd_slug: null, wave_key: null });
    expect(noPrd.issues[0].steps?.build).toEqual({
      result: "passed",
      observed_at: "2026-11-25T16:00:00Z",
      reason: null,
      evidence: null,
    });
    expect(noPrd.issues[0].pull_requests?.[0].url).toBe(
      "https://gitlab.example.com/llipe/riel/-/merge_requests/2",
    );
    const upper = expectAccepted(
      withValue(fixture("valid-snapshot.json"), ["repository"], "Llipe/Riel"),
    );
    expect(upper.repository).toBe("llipe/riel");
  });

  it("TC-221-25 a 1,000-issue snapshot is under 1 MiB and accepted", () => {
    const template = (fixture("valid-snapshot.json").issues as JsonObject[])[0];
    const issues = Array.from({ length: 1000 }, (_, i) => ({
      ...structuredClone(template),
      number: i + 1,
    }));
    const input = withValue(fixture("valid-snapshot.json"), ["issues"], issues);
    const body = JSON.stringify(input);
    expect(Buffer.byteLength(body, "utf8")).toBeLessThan(1_048_576);
    const started = performance.now();
    expectAccepted(JSON.parse(body));
    const elapsed = performance.now() - started;
    console.info(`TC-221-25 1,000-issue snapshot validated in ${elapsed.toFixed(1)} ms`);
  });
});

// ---------------------------------------------------------------------------
// TC-221-19, TC-221-20, CT-I-14 — the contract document (S-221-AC-6)
// ---------------------------------------------------------------------------

describe("contract document (S-221-AC-6)", () => {
  const doc = readFileSync(DOC_PATH, "utf8");
  const examples = [
    ...doc.matchAll(/<!-- fixture: ([a-z0-9-]+\.json) -->\s*```json\n([\s\S]*?)```/g),
  ].map((m) => ({ name: m[1], json: m[2] }));

  it("TC-221-19 every json block is a fixture example, and every fixture is in the document", () => {
    const blocks = [...doc.matchAll(/```json\n/g)].length;
    expect(examples).toHaveLength(blocks);
    expect(examples.map((e) => e.name).sort()).toEqual(fixtureNames);
    for (const example of examples) {
      expect(JSON.parse(example.json), example.name).toEqual(fixture(example.name));
    }
  });

  it("TC-221-20 examples presented as valid are accepted and as invalid are rejected", () => {
    for (const example of examples) {
      const result = run(JSON.parse(example.json));
      expect(result.ok, example.name).toBe(example.name.startsWith("valid-"));
    }
  });

  it("TC-221-19 names both kinds, the seven event kinds, every status and every rule", () => {
    for (const word of ["`snapshot`", "`event`", ...TOWER_EVENT_KINDS.map((k) => `\`${k}\``)]) {
      expect(doc).toContain(word);
    }
    for (const code of ["202", "200", "401", "403", "405", "413", "422", "429", "500"]) {
      expect(doc).toMatch(new RegExp(`\\| ${code} `));
    }
    for (const phrase of [
      "ignored_events",
      "placed_events",
      "supported_versions",
      "Order of checks",
      "push_retention_days",
      "5 minutes",
      "1 MiB",
      "at most 20",
      "200 characters",
      "`repository` is required",
      "`subtasks.done`",
      "U+0000",
      "unpaired UTF-16 surrogate",
      "0001 to 9999",
      "15:59",
    ]) {
      expect(doc).toContain(phrase);
    }
    for (const key of [...ISSUE_STEP_KEYS, ...WAVE_STAGE_KEYS]) expect(doc).toContain(`\`${key}\``);
    for (const limit of ["2,000", "1,000", "300", "100", "500", "50", "20"])
      expect(doc).toContain(limit);
  });

  it("CT-I-14 documents every response body", () => {
    for (const body of [
      '{ "status": "accepted", "placed_events": n, "ignored_events": n }',
      '{ "status": "duplicate" }',
      '{ "status": "unauthorized" }',
      '{ "status": "forbidden" }',
      '{ "status": "too_large", "limit_bytes": 1048576 }',
      '{ "status": "invalid", "supported_versions": [1], "errors": [{ "path": "…", "message": "…" }] }',
      '{ "status": "error" }',
    ]) {
      expect(doc).toContain(body);
    }
  });
});

// ---------------------------------------------------------------------------
// DR-1 — values PostgreSQL refuses are refused here, so they answer 422, not 500
// ---------------------------------------------------------------------------

describe("PostgreSQL-safe values (S-221-AC-3, verifier DR-1)", () => {
  const BAD_TEXT: Array<[string, string]> = [
    ["NUL", "ab\u0000cd"],
    ["lone high surrogate", "ab\uD800cd"],
    ["lone high surrogate at the end", "abcd\uDBFF"],
    ["lone low surrogate", "\uDC00abcd"],
    ["reversed pair", "ab\uDC00\uD800cd"],
  ];

  // [fixture, path to the string, expected error path]
  const STRING_PLACES: Array<[string, PathPart[], string]> = [
    ["valid-snapshot.json", ["repository"], "repository"],
    ["valid-snapshot.json", ["branch"], "branch"],
    ["valid-snapshot.json", ["sender", "platform"], "sender.platform"],
    ["valid-snapshot.json", ["prds", 0, "title"], "prds[0].title"],
    ["valid-snapshot.json", ["prds", 0, "waves", 0, "scope"], "prds[0].waves[0].scope"],
    [
      "valid-snapshot.json",
      ["prds", 0, "waves", 1, "stages", "refine", "reason"],
      "prds[0].waves[1].stages.refine.reason",
    ],
    [
      "valid-snapshot.json",
      ["issues", 0, "steps", "plan", "evidence", "ref"],
      "issues[0].steps.plan.evidence.ref",
    ],
    [
      "valid-snapshot.json",
      ["issues", 0, "blocked_on_owner", "note"],
      "issues[0].blocked_on_owner.note",
    ],
    [
      "valid-snapshot.json",
      ["issues", 0, "pull_requests", 0, "url"],
      "issues[0].pull_requests[0].url",
    ],
    ["valid-snapshot.json", ["lanes", "crew", 0, "name"], "lanes"],
    ["valid-snapshot.json", ["lanes", "waiting_on_owner", 0, "note"], "lanes"],
    ["valid-snapshot.json", ["lanes", "x_future"], "lanes"],
    ["valid-event-step-result.json", ["event", "workflow_agent"], "event.workflow_agent"],
    ["valid-event-session-ended-issue.json", ["event", "usage", "model"], "event.usage.model"],
    ["valid-event-changes-requested.json", ["event", "review_id"], "event.review_id"],
  ];

  it.each(
    BAD_TEXT.flatMap(([label, text]) =>
      STRING_PLACES.map(([name, path, expected]) => [label, name, path, expected, text] as const),
    ),
  )("rejects %s in %s %j", (_label, name, path, expected, text) => {
    const result = expectRejectedAt(withValue(fixture(name), [...path], text), expected);
    for (const error of errorsOf(result)) {
      expect(isUnsafeText(error.message)).toBe(false);
      expect(isUnsafeText(error.path)).toBe(false);
      expect(error.message).not.toContain("abcd");
    }
  });

  it("rejects NUL and lone surrogates in a lanes key, at any depth", () => {
    const snap = fixture("valid-snapshot.json");
    expectRejectedAt(withValue(snap, ["lanes", "crew", 0, "na\u0000me"], "x"), "lanes");
    expectRejectedAt(withValue(snap, ["lanes", "x\uD800"], 1), "lanes");
    expectRejectedAt(
      withValue(snap, ["lanes", "x_future"], { a: [{ b: [["deep\u0000"]] }] }),
      "lanes",
    );
  });

  it("rejects a step, stage or enum value carrying NUL", () => {
    expectRejectedAt(
      withValue(fixture("valid-event-step-result.json"), ["event", "step"], "build\u0000"),
      "event.step",
    );
    expectRejectedAt(withValue(fixture("valid-snapshot.json"), ["kind"], "snapshot\u0000"), "kind");
  });

  it("accepts a well-formed surrogate pair and ignores bad text in unknown fields outside lanes", () => {
    const snap = fixture("valid-snapshot.json");
    const push = expectAccepted(withValue(snap, ["issues", 0, "title"], "Ship it 🚀"));
    expect(push.kind === "snapshot" && push.issues[0].title).toBe("Ship it 🚀");
    const ignored = expectAccepted(withValue(snap, ["issues", 0, "x_future"], "a\u0000\uD800"));
    expect(isUnsafeText(JSON.stringify(ignored))).toBe(false);
  });

  const TIMESTAMP_PLACES: Array<[string, PathPart[], string]> = [
    ["valid-snapshot.json", ["sent_at"], "sent_at"],
    [
      "valid-snapshot.json",
      ["issues", 0, "steps", "build", "observed_at"],
      "issues[0].steps.build.observed_at",
    ],
    [
      "valid-snapshot.json",
      ["prds", 0, "waves", 0, "stages", "build", "observed_at"],
      "prds[0].waves[0].stages.build.observed_at",
    ],
    [
      "valid-snapshot.json",
      ["issues", 0, "blocked_on_owner", "since"],
      "issues[0].blocked_on_owner.since",
    ],
    ["valid-snapshot.json", ["lanes", "observed_at"], "lanes.observed_at"],
    ["valid-event-step-result.json", ["event", "observed_at"], "event.observed_at"],
  ];

  const BAD_TIMESTAMPS = [
    "0000-01-01T00:00:00Z",
    "0000-12-31T23:59:59.999+01:00",
    "2026-11-26T14:00:00+16:00",
    "2026-11-26T14:00:00-16:00",
    "2026-11-26T14:00:00+23:59",
    "2026-11-26T14:00:00-18:30",
  ];

  it.each(
    BAD_TIMESTAMPS.flatMap((stamp) =>
      TIMESTAMP_PLACES.map(([name, path, expected]) => [stamp, name, path, expected] as const),
    ),
  )("rejects timestamp %s in %s %j", (stamp, name, path, expected) => {
    const result = expectRejectedAt(withValue(fixture(name), [...path], stamp), expected);
    const error = errorsOf(result).find((e) => e.path === expected);
    expect(error?.message).toBe("must be a valid date and time");
  });

  it("accepts years 0001 to 9999 and offsets up to ±15:59", () => {
    const snap = fixture("valid-snapshot.json");
    const cell = ["issues", 0, "steps", "build", "observed_at"];
    expectAccepted(withValue(snap, cell, "0001-01-01T00:00:00Z"));
    expectAccepted(withValue(snap, cell, "0001-01-01T00:00:00+15:59"));
    expectAccepted(withValue(snap, cell, "2026-11-26T05:00:00-08:00"));
    expectAccepted(withValue(snap, cell, "2026-11-27T05:00:00+15:59"));
    expectAccepted(withValue(snap, cell, "2026-11-25T22:00:00-15:59"));
    // Year 9999 is a valid PostgreSQL value; here it is refused only by the 5-minute rule.
    const future = expectRejectedAt(
      withValue(snap, cell, "9999-12-31T23:59:59Z"),
      "issues[0].steps.build.observed_at",
    );
    expect(errorsOf(future)[0].message).toContain("5 minutes");
    expectAccepted(withValue(snap, ["sent_at"], "2026-11-27T05:00:00+15:59"));
  });
});

// ---------------------------------------------------------------------------
// RT-07 — randomized mutations (S-221-AC-2, S-221-AC-4, S-221-AC-7)
// ---------------------------------------------------------------------------

describe("RT-07 randomized mutations", () => {
  const seed = testSeed(221007);
  const ITERATIONS = 3000;

  type Location = { path: PathPart[]; value: Json; parentKey: string | null };

  function locations(
    node: Json,
    path: PathPart[] = [],
    parentKey: string | null = null,
  ): Location[] {
    const out: Location[] = [{ path, value: node, parentKey }];
    if (Array.isArray(node)) {
      node.forEach((child, i) => out.push(...locations(child, [...path, i], parentKey)));
    } else if (node && typeof node === "object") {
      for (const [key, child] of Object.entries(node)) {
        out.push(...locations(child, [...path, key], key));
      }
    }
    return out;
  }

  const timestamps = (all: Location[]) =>
    all.filter((l) => typeof l.value === "string" && /^\d{4}-\d\d-\d\dT/.test(l.value));

  it(`never throws, caps errors, echoes no value, keeps injected unknown keys valid (seed ${seed})`, () => {
    const rand = mulberry32(seed);
    const pick = <V>(items: V[]): V => items[Math.floor(rand() * items.length)];
    const valid = validNames.map((name) => ({ name, value: fixture(name) }));

    for (let i = 0; i < ITERATIONS; i += 1) {
      const { name, value } = pick(valid);
      const all = locations(value).filter((l) => l.path.length > 0);
      const tactic = Math.floor(rand() * 10);
      const context = `seed=${seed} iteration=${i} tactic=${tactic} fixture=${name}`;
      let mutant: JsonObject;
      let mustStayValid = false;
      let mustBeInvalid = false;

      if (tactic === 0) {
        // delete a key
        const target = pick(all.filter((l) => typeof l.path[l.path.length - 1] === "string"));
        mutant = withValue(value, target.path, undefined);
      } else if (tactic === 1) {
        // swap a type
        const target = pick(all);
        const swaps: Json[] = ["MARKER-swap", 98765432123, true, null, [], { zz: "x" }];
        mutant = withValue(
          value,
          target.path,
          pick(swaps.filter((s) => typeof s !== typeof target.value)),
        );
      } else if (tactic === 2) {
        // lengthen a string or a list past its limit
        const target = pick(
          all.filter((l) => typeof l.value === "string" || Array.isArray(l.value)),
        );
        mutant =
          typeof target.value === "string"
            ? withValue(value, target.path, marker(1001 + Math.floor(rand() * 50)))
            : withValue(
                value,
                target.path,
                Array.from({ length: 2001 }, () => ({ zz: "MARKER" })),
              );
      } else if (tactic === 3) {
        // inject an unknown key at a random depth (never into a step/stage map)
        const objects = all.filter(
          (l) =>
            l.value !== null &&
            typeof l.value === "object" &&
            !Array.isArray(l.value) &&
            l.parentKey !== "steps" &&
            l.parentKey !== "stages",
        );
        const target = pick([{ path: [] as PathPart[] }, ...objects]);
        mutant = withValue(value, [...target.path, `x_future_${i}`], { deep: [i, "MARKER"] });
        mustStayValid = true;
      } else if (tactic === 4) {
        // replace a leaf with a marker string
        const target = pick(all.filter((l) => l.value === null || typeof l.value !== "object"));
        mutant = withValue(value, target.path, `MARKER-${i}`);
      } else if (tactic === 5) {
        // move a timestamp past the 5-minute rule
        const target = pick(timestamps(all));
        mutant = withValue(
          value,
          target.path,
          iso(T.getTime() + 5 * MIN + 1000 + Math.floor(rand() * DAY)),
        );
      } else if (tactic === 6 || tactic === 7) {
        // DR-1: a NUL character (6) or a lone surrogate (7) inside a random string leaf
        const target = pick(all.filter((l) => typeof l.value === "string"));
        const text = target.value as string;
        const at = Math.floor(rand() * (text.length + 1));
        const bad = tactic === 6 ? "\u0000" : pick(["\uD800", "\uDBFF", "\uDC00", "\uDFFF"]);
        mutant = withValue(value, target.path, text.slice(0, at) + bad + text.slice(at));
        mustBeInvalid = true;
      } else if (tactic === 8) {
        // DR-1: year 0000 in a random timestamp
        const target = pick(timestamps(all));
        mutant = withValue(value, target.path, `0000${(target.value as string).slice(4)}`);
        mustBeInvalid = true;
      } else {
        // DR-1: a UTC offset of 16 hours or more in a random timestamp
        const target = pick(timestamps(all));
        const offset = `${pick(["+", "-"])}${pick(["16", "18", "23"])}:00`;
        mutant = withValue(value, target.path, `${(target.value as string).slice(0, 19)}${offset}`);
        mustBeInvalid = true;
      }

      let result: ValidatePushResult;
      try {
        result = run(mutant);
      } catch (error) {
        throw new Error(`${context}: threw ${String(error)}`);
      }
      if (result.ok) {
        expect(run(result.push), context).toEqual(result);
      } else {
        expect(result.errors.length, context).toBeGreaterThanOrEqual(1);
        expect(result.errors.length, context).toBeLessThanOrEqual(MAX_CONTRACT_ERRORS);
        for (const error of result.errors) {
          expect(error.message, context).not.toContain("MARKER");
          expect(error.message, context).not.toContain("98765432123");
          expect(error.path.length, context).toBeLessThanOrEqual(200);
          expect(error.path, context).not.toContain("MARKER");
          expect(isUnsafeText(error.message), context).toBe(false);
          expect(isUnsafeText(error.path), context).toBe(false);
        }
      }
      if (mustStayValid) expect(result.ok, context).toBe(true);
      if (mustBeInvalid) expect(result.ok, context).toBe(false);
    }
  });
});
