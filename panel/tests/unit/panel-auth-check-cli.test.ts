import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * CLI entrypoint of the AUTH-gate parser (Story S-122, PRD AC17).
 *
 * REPLACES fly-privacy-check-cli.test.ts (the privacy gate's CLI contract).
 * The pure decision logic is covered by panel-auth-check.test.ts; this suite
 * covers the process-level contract the release wrapper depends on — the exact
 * exit codes `scripts/verify-panel-auth.sh` turns into "release allowed" vs
 * "release BLOCKED". Spawning the real Node CLI is the only way to exercise the
 * `process.exit` wiring, and it makes the "gate observed failing" evidence
 * end-to-end (a violation → non-zero exit), not just at the function boundary.
 */

const CLI = fileURLToPath(new URL("../../scripts/panel-auth-check.mjs", import.meta.url));

let dir: string;
let okInput: string;
let signupOpenInput: string;
let protected200Input: string;
let garbageInput: string;

const OK = {
  envNames: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"],
  protectedProbe: { status: 302, location: "/login?redirect=/" },
  sseProbe: { status: 401 },
  signupProbe: { rejected: true },
  internalProbe: { status: 401 },
  webhookProbe: { status: 401 },
  towerIngestProbe: { status: 401, body: '{"status":"unauthorized"}' },
  towerReadProbe: { status: 401, body: '{"error":"UNAUTHORIZED"}' },
  fieldGuideProbes: { index: { status: 401 }, image: { status: 401 } },
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "panel-auth-cli-"));
  okInput = join(dir, "ok.json");
  signupOpenInput = join(dir, "signup-open.json");
  protected200Input = join(dir, "protected-200.json");
  garbageInput = join(dir, "garbage.json");
  writeFileSync(okInput, JSON.stringify(OK));
  writeFileSync(
    signupOpenInput,
    JSON.stringify({ ...OK, signupProbe: { rejected: false, createdUserId: "u-1" } }),
  );
  writeFileSync(protected200Input, JSON.stringify({ ...OK, protectedProbe: { status: 200 } }));
  writeFileSync(garbageInput, "this is not json {");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(inputPath: string) {
  return spawnSync(process.execPath, [CLI, inputPath], { encoding: "utf8" });
}

describe("panel-auth-check CLI — exit-code contract (release gate)", () => {
  it("exits 0 (release allowed) on a fully correct deployment fixture", () => {
    const r = run(okInput);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/auth boundary holds/i);
  });

  it("exits 0 with the new publishable key env name (#172)", () => {
    const publishableInput = join(dir, "publishable.json");
    writeFileSync(
      publishableInput,
      JSON.stringify({
        ...OK,
        envNames: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"],
      }),
    );
    const r = run(publishableInput);
    expect(r.status).toBe(0);
  });

  it("exits 1 (release BLOCKED) when a signUp succeeds — gate observed failing (AC17)", () => {
    const r = run(signupOpenInput);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/BLOCKED/i);
    expect(r.stderr).toMatch(/self-register|enabled|succeeded/i);
  });

  it("exits 1 when a protected UI path returns 200", () => {
    const r = run(protected200Input);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/200/);
  });

  it("exits 1 when an unsigned webhook delivery is accepted (S-175)", () => {
    const p = join(dir, "webhook-202.json");
    writeFileSync(p, JSON.stringify({ ...OK, webhookProbe: { status: 202 } }));
    const r = run(p);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/webhook/i);
  });

  it("exits 1 when WEBHOOK_PROBE_TOKEN was not configured (S-175)", () => {
    const p = join(dir, "webhook-unset.json");
    writeFileSync(p, JSON.stringify({ ...OK, webhookProbe: { unset: true } }));
    const r = run(p);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/WEBHOOK_PROBE_TOKEN/);
  });

  // TC-227-02 (S-227, D-40): each tower violation exits 1 with a reason naming its probe.
  it.each([
    [
      "the ingest probe answers 200",
      { towerIngestProbe: { status: 200, body: "{}" } },
      /tower ingest probe/i,
    ],
    [
      "the read probe answers 302",
      { towerReadProbe: { status: 302, body: "" } },
      /tower read probe/i,
    ],
    [
      "the ingest probe answers 401 with the login gate's body",
      { towerIngestProbe: { status: 401, body: '{"error":"UNAUTHORIZED"}' } },
      /tower ingest probe/i,
    ],
  ])("TC-227-02: exits 1 when %s", (label, over, reason) => {
    const p = join(dir, `tower-${label.replace(/\W+/g, "-")}.json`);
    writeFileSync(p, JSON.stringify({ ...OK, ...over }));
    const r = run(p);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/BLOCKED/i);
    expect(r.stderr).toMatch(reason);
  });

  it("exits 1 when the field-guide probes answer 404 — check 9 is active (S-222)", () => {
    const p = join(dir, "field-guide-404.json");
    writeFileSync(
      p,
      JSON.stringify({
        ...OK,
        fieldGuideProbes: { index: { status: 404 }, image: { status: 404 } },
      }),
    );
    const r = run(p);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/field-guide/i);
    expect(r.stdout + r.stderr).not.toMatch(/PENDING/);
  });

  it("exits 1 when a field-guide file is served to an unauthenticated request (S-222)", () => {
    const p = join(dir, "field-guide-200.json");
    writeFileSync(
      p,
      JSON.stringify({
        ...OK,
        fieldGuideProbes: { index: { status: 401 }, image: { status: 200 } },
      }),
    );
    const r = run(p);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/field-guide/i);
  });

  it("is fail-closed: unreadable/garbage input exits non-zero", () => {
    expect(run(garbageInput).status).toBe(1);
    expect(run(join(dir, "does-not-exist.json")).status).toBe(1);
  });
});

// S-227 verifier DR-4: the wrapper runs under `set -u`, and bash < 4.4 (macOS
// 3.2) treats "${arr[@]}" of an EMPTY array as unbound, so the probe would
// abort and block the release falsely. The parser cannot see shell expansion,
// so this guards the wrapper's source: every array expansion is the safe
// ${arr[@]+"${arr[@]}"} form.
describe("verify-panel-auth.sh — array expansions are safe under set -u on old bash", () => {
  const SCRIPT = fileURLToPath(new URL("../../../scripts/verify-panel-auth.sh", import.meta.url));
  const source = readFileSync(SCRIPT, "utf8");

  it("runs with set -u (the condition that makes a bare empty expansion fatal)", () => {
    expect(source).toMatch(/^set -euo pipefail$/m);
  });

  it('never expands an array as a bare "${name[@]}"', () => {
    const code = source
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("#"))
      .join("\n");
    const bare = [...code.matchAll(/(\$\{(\w+)\[@\]\+)?"\$\{(\w+)\[@\]\}"/g)].filter((m) => !m[1]);
    expect(bare.map((m) => m[0])).toEqual([]);
    // The tower probe's optional curl arguments use the guarded form.
    expect(code).toContain('${data[@]+"${data[@]}"}');
  });
});
