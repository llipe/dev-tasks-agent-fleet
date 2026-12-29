import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Issue #280 (PR #295 review, points 1 & 2, then the security re-review). The
// deploy-time OIDC probe in scripts/deploy-panel.sh must decide PASS/FAIL from
// the probe's OUTPUT, NOT from `flyctl machine exec`'s exit status — because
// `flyctl machine exec` returns exit 0 even when the remote command fails
// (verified live: `flyctl machine exec <id> 'false'` prints `Exit code: 1` to
// stdout but exits 0 itself). Gating on flyctl's status is a SILENT-FAILURE
// mode: a real token failure prints `status=0 token=absent` (+ `Exit code: 1`)
// yet the deploy reports OK.
//
// PASS only when the captured output contains a line matching EXACTLY
// `^status=2[0-9]{2} token=present$`. Anything else fails with exit 3 (the
// script's verify-fail code). flyctl's own nonzero status is also a failure.
//
// The auth gate is now HARD-WIRED to scripts/verify-panel-auth.sh with NO
// env-driven override (the DEPLOY_PANEL_VERIFY_CMD seam was removed — an env
// switch that can disable a security gate is itself the vulnerability). To
// exercise the probe branch WITHOUT a production seam, these tests build a temp
// directory that mirrors the repo layout (a copy of the REAL deploy-panel.sh
// plus a STUB scripts/verify-panel-auth.sh that exits 0), put the realistic
// fake `flyctl` on PATH, and run the real script with cwd = the temp dir. The
// script resolves scripts/verify-panel-auth.sh relative to its own location
// (REPO_ROOT = dirname($0)/..), so the temp copy picks up the stub.

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const DEPLOY_SCRIPT = join(REPO_ROOT, "scripts", "deploy-panel.sh");

// An obviously fake value in the route's token format; it is never a real token.
// runDeploy exports it by default because deploy-panel.sh blocks (exit 2) without
// WEBHOOK_PROBE_TOKEN (#581), and every probe-branch test must get past that.
const FAKE_TOKEN = "fake-probe-token-for-tests-0000000000";

interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
  combined: string;
}

let workdir: string;

/**
 * Lay out a temp directory mirroring the repo (scripts/deploy-panel.sh copied
 * verbatim, plus a stub scripts/verify-panel-auth.sh), drop a realistic fake
 * `flyctl` onto PATH, then run the REAL deploy-panel.sh with cwd = temp dir.
 *
 * The fake `flyctl` stubs every subcommand the script calls on the happy path
 * (auth whoami, deploy, machine list) and mimics `machine exec`'s REAL
 * behavior: it always exits 0, printing whatever the test configures via the
 * probe line plus, when probeExitEcho is set, flyctl's `Exit code: <n>` echo of
 * the remote command's status.
 */
function runDeploy(opts: {
  probeLine: string;
  probeExitEcho?: number;
  flyctlExecExitsNonzero?: boolean;
  machineListJson?: string;
  args?: string[];
  extraEnv?: Record<string, string>;
  /**
   * WEBHOOK_PROBE_TOKEN for the run. Default: FAKE_TOKEN. `null` leaves the
   * variable truly UNSET (not merely empty), which is what catches a `set -u`
   * mistake in the preflight. `""` exports it empty.
   */
  probeToken?: string | null;
  /** Exit status of the stub auth gate. Default 0. */
  gateExit?: number;
}): RunResult {
  const scriptsDir = join(workdir, "scripts");
  mkdirSync(scriptsDir, { recursive: true });

  // Run the REAL deploy-panel.sh — copied into the mirrored layout so that
  // REPO_ROOT (dirname($0)/..) resolves to workdir and the stub auth gate at
  // workdir/scripts/verify-panel-auth.sh is the one it invokes.
  const deployCopy = join(scriptsDir, "deploy-panel.sh");
  copyFileSync(DEPLOY_SCRIPT, deployCopy);
  chmodSync(deployCopy, 0o755);

  // The stub auth gate — exits 0 so the script reaches the OIDC-probe branch
  // without a live deploy or a live release gate. No production seam.
  const verifyStub = join(scriptsDir, "verify-panel-auth.sh");
  // It records only WHETHER WEBHOOK_PROBE_TOKEN reached it (#581), never the value.
  writeFileSync(
    verifyStub,
    `#!/usr/bin/env bash\nprintf '%s' "\${WEBHOOK_PROBE_TOKEN:+present}" > gate-probe-token.marker\nexit ${opts.gateExit ?? 0}\n`,
  );
  chmodSync(verifyStub, 0o755);

  const flyBin = join(workdir, "flyctl");
  const machineListJson =
    opts.machineListJson ?? JSON.stringify([{ id: "abc123", state: "started" }]);

  // The fake flyctl. `machine exec` ALWAYS exits 0 unless the test asks for a
  // flyctl-level error, exactly like the real binary. The remote command's real
  // status is only visible in the `Exit code: N` line it prints to stdout.
  const fake = `#!/usr/bin/env bash
set -eu
case "$1 \${2:-}" in
  "auth whoami") exit 0 ;;
esac
case "$1" in
  deploy) : > "${workdir}/deploy.marker" ; exit 0 ;;
  machine)
    sub="\${2:-}"
    case "$sub" in
      list) printf '%s' '${machineListJson.replace(/'/g, "'\\''")}' ; exit 0 ;;
      exec)
        ${opts.flyctlExecExitsNonzero ? 'echo "flyctl: machine exec failed" >&2; exit 1' : ""}
        printf '%s\\n' '${opts.probeLine.replace(/'/g, "'\\''")}'
        ${opts.probeExitEcho !== undefined ? `printf 'Exit code: %s\\n' '${opts.probeExitEcho}'` : ""}
        exit 0
        ;;
    esac
    ;;
esac
exit 0
`;
  writeFileSync(flyBin, fake);
  chmodSync(flyBin, 0o755);

  // spawnSync, not execFileSync: on exit 0 execFileSync returns stdout only and
  // lets stderr pass through to the parent, so a value printed on stderr would
  // escape every "never its value" assertion below (#581).
  // Never inherit an ambient WEBHOOK_PROBE_TOKEN from the developer's shell or
  // CI: the run sees exactly what the test asks for, or nothing at all.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${workdir}:${process.env.PATH ?? ""}`,
    NEXT_PUBLIC_SUPABASE_URL: "http://example.invalid",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-key",
  };
  delete env.WEBHOOK_PROBE_TOKEN;
  const probeToken = opts.probeToken === undefined ? FAKE_TOKEN : opts.probeToken;
  if (probeToken !== null) env.WEBHOOK_PROBE_TOKEN = probeToken;
  Object.assign(env, opts.extraEnv);

  const res = spawnSync("bash", [deployCopy, ...(opts.args ?? [])], {
    cwd: workdir,
    encoding: "utf8",
    env,
  });
  const stdout = res.stdout ?? "";
  const stderr = res.stderr ?? "";
  return { status: res.status ?? -1, stdout, stderr, combined: stdout + stderr };
}

beforeEach(() => {
  workdir = mkdtempSync(join(tmpdir(), "deploy-panel-probe-"));
});

afterEach(() => {
  rmSync(workdir, { recursive: true, force: true });
});

describe("deploy-panel.sh OIDC probe — verdict from OUTPUT, not flyctl exit status (#280)", () => {
  it("(a) flyctl exit 0 + remote absent (`status=0 token=absent`, `Exit code: 1`) → exit 3", () => {
    // The real silent-failure case: `machine exec` exits 0, the probe reports an
    // absent token, flyctl echoes `Exit code: 1`. The deploy MUST fail (exit 3).
    const r = runDeploy({ probeLine: "status=0 token=absent", probeExitEcho: 1 });
    expect(r.status).toBe(3);
    expect(r.combined).toContain("VERIFY-FAIL");
  });

  it("(b) flyctl exit 0 + `status=200 token=present` → pass (exit 0)", () => {
    const r = runDeploy({ probeLine: "status=200 token=present" });
    expect(r.status).toBe(0);
    expect(r.combined).toContain("OK");
  });

  it("(c) flyctl itself exits nonzero → exit 3", () => {
    const r = runDeploy({ probeLine: "", flyctlExecExitsNonzero: true });
    expect(r.status).toBe(3);
    expect(r.combined).toContain("VERIFY-FAIL");
  });

  it("(d) flyctl exit 0 + empty probe output → exit 3", () => {
    const r = runDeploy({ probeLine: "" });
    expect(r.status).toBe(3);
    expect(r.combined).toContain("VERIFY-FAIL");
  });

  it("rejects a non-2xx status even with token=present (e.g. 404)", () => {
    const r = runDeploy({ probeLine: "status=404 token=present" });
    expect(r.status).toBe(3);
  });

  it("no token text appears in any output (presence only)", () => {
    const r = runDeploy({ probeLine: "status=0 token=absent", probeExitEcho: 1 });
    // The probe emits only `status=<code> token=<present|absent>`; never a JWT.
    expect(r.combined).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
  });
});

describe("deploy-panel.sh — the auth gate has no env-driven override (#280 security re-review)", () => {
  it("contains no DEPLOY_PANEL_VERIFY_CMD seam and no env override of the gate command", () => {
    const src = readFileSync(DEPLOY_SCRIPT, "utf8");
    // The removed seam: any environment that set DEPLOY_PANEL_VERIFY_CMD could
    // skip the release gate ADR-007 makes the panel's security boundary.
    expect(src).not.toContain("DEPLOY_PANEL_VERIFY_CMD");
    // No indirection: the gate is invoked directly, not through a variable that
    // an environment value could redefine.
    expect(src).not.toMatch(/VERIFY_CMD\s*=/);
    expect(src).toContain("scripts/verify-panel-auth.sh");
  });
});

describe("deploy-panel.sh — WEBHOOK_PROBE_TOKEN reaches the auth gate (#581)", () => {
  const marker = () => readFileSync(join(workdir, "gate-probe-token.marker"), "utf8");

  it("the gate child process inherits an exported WEBHOOK_PROBE_TOKEN", () => {
    const r = runDeploy({ probeLine: "status=200 token=present" });
    expect(r.status).toBe(0);
    expect(marker()).toBe("present");
    // Proves the fake `flyctl deploy` really leaves deploy.marker, so the
    // "nothing deployed" assertions in the preflight tests are not vacuous.
    expect(existsSync(join(workdir, "deploy.marker"))).toBe(true);
    expect(r.combined).not.toContain(FAKE_TOKEN);
  });

  it("--dry-run names WEBHOOK_PROBE_TOKEN as set, never its value", () => {
    const r = runDeploy({ probeLine: "", args: ["--dry-run"] });
    expect(r.status).toBe(0);
    expect(r.combined).toMatch(/WEBHOOK_PROBE_TOKEN.*\(set\)/);
    expect(r.combined).not.toContain(FAKE_TOKEN);
    expect(existsSync(join(workdir, "deploy.marker"))).toBe(false);
  });

  it("--help lists WEBHOOK_PROBE_TOKEN under the required env", () => {
    const r = runDeploy({ probeLine: "", args: ["--help"] });
    expect(r.status).toBe(0);
    expect(r.combined).toMatch(/Required env:[\s\S]*WEBHOOK_PROBE_TOKEN[\s\S]*Optional env:/);
    // The env list is printed through its last line, and no script body: a `sed`
    // range that was not widened with the header would cut the tail off.
    expect(r.combined).toMatch(/Optional env:[\s\S]*FLY_APP/);
    expect(r.combined).toMatch(/Exit codes:.*2 blocked/);
    expect(r.combined).not.toContain("set -euo pipefail");
  });
});

describe("deploy-panel.sh — WEBHOOK_PROBE_TOKEN preflight blocks before the deploy (#581, D-1/D-2)", () => {
  const deployed = () => existsSync(join(workdir, "deploy.marker"));
  const gateRan = () => existsSync(join(workdir, "gate-probe-token.marker"));

  // Both forms matter: a GitHub Actions secret that is not set reaches the step
  // as an EMPTY value, while an operator shell that never exported it leaves it
  // UNSET (the case a `set -u` slip would turn into an "unbound variable" exit 1).
  it.each([
    ["unset", null],
    ["empty", ""],
  ] as const)(
    "%s token → exit 2 naming the variable, nothing deployed, gate not run",
    (_label, probeToken) => {
      const r = runDeploy({ probeLine: "status=200 token=present", probeToken });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/BLOCKED: .*WEBHOOK_PROBE_TOKEN/);
      expect(r.stderr).not.toContain("unbound variable");
      expect(deployed()).toBe(false);
      expect(gateRan()).toBe(false);
    },
  );

  // Same conditions as the Supabase-variable preflight beside it: it runs
  // before the --dry-run branch, so a dry run reports the block too.
  it.each([
    ["unset", null],
    ["empty", ""],
  ] as const)(
    "--dry-run with an %s token → exit 2, no dry-run plan printed",
    (_label, probeToken) => {
      const r = runDeploy({ probeLine: "", args: ["--dry-run"], probeToken });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/BLOCKED: .*WEBHOOK_PROBE_TOKEN/);
      expect(r.stdout).not.toContain("DRY RUN");
      expect(deployed()).toBe(false);
    },
  );

  it("--help is answered before any preflight, even with no token", () => {
    const r = runDeploy({ probeLine: "", args: ["--help"], probeToken: null });
    expect(r.status).toBe(0);
    expect(r.combined).not.toContain("BLOCKED");
  });

  it("the Supabase preflight still blocks first when both are missing", () => {
    const r = runDeploy({
      probeLine: "",
      probeToken: null,
      extraEnv: { NEXT_PUBLIC_SUPABASE_URL: "" },
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(deployed()).toBe(false);
  });
});

describe("deploy-panel.sh — the WEBHOOK_PROBE_TOKEN value is never printed (#581)", () => {
  // Every exit path the script has, each run with the token exported. The
  // value must appear on neither stream; they are asserted separately because a
  // leak on stderr is invisible to a stdout-only check.
  const paths: Array<[string, Parameters<typeof runDeploy>[0], number]> = [
    ["success", { probeLine: "status=200 token=present" }, 0],
    ["auth gate fails after the deploy", { probeLine: "status=200 token=present", gateExit: 1 }, 3],
    ["OIDC probe fails", { probeLine: "status=0 token=absent", probeExitEcho: 1 }, 3],
    ["no started Machine", { probeLine: "", machineListJson: "[]" }, 3],
    ["--dry-run", { probeLine: "", args: ["--dry-run"] }, 0],
    ["--help", { probeLine: "", args: ["--help"] }, 0],
    ["unknown argument", { probeLine: "", args: ["--nope"] }, 2],
    ["another preflight blocks", { probeLine: "", extraEnv: { NEXT_PUBLIC_SUPABASE_URL: "" } }, 2],
  ];

  it.each(paths)("%s", (_label, opts, expectedStatus) => {
    const r = runDeploy(opts);
    expect(r.status).toBe(expectedStatus);
    expect(r.stdout).not.toContain(FAKE_TOKEN);
    expect(r.stderr).not.toContain(FAKE_TOKEN);
  });

  it("a non-empty malformed value passes the preflight and is still never printed", () => {
    // The preflight only tests for empty; a non-empty value is the gate's to
    // judge (stubbed to pass here). Either way the value is never written out.
    const odd = "not a valid token !!";
    const r = runDeploy({ probeLine: "status=200 token=present", probeToken: odd });
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain(odd);
    expect(r.stderr).not.toContain(odd);
  });

  it("the script source never expands the variable into an echo/printf", () => {
    const src = readFileSync(DEPLOY_SCRIPT, "utf8");
    // Only presence tests (`${WEBHOOK_PROBE_TOKEN:-}` inside `[[ -z … ]]` /
    // `[[ -n … ]]`) may reference the value.
    const expansions = src
      .split("\n")
      .filter((line) => /\$\{?WEBHOOK_PROBE_TOKEN/.test(line))
      .filter(
        (line) => !/^\s*(if|elif)?\s*\[\[ -[zn] "\$\{WEBHOOK_PROBE_TOKEN:-\}" \]\]/.test(line),
      );
    expect(expansions).toEqual([]);
  });
});
