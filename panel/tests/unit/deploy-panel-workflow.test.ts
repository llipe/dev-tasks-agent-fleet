import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Issue #581. `.github/workflows/deploy-panel.yml` runs scripts/deploy-panel.sh,
// which deploys and THEN runs the auth release gate (scripts/verify-panel-auth.sh).
// Gate check 6 (unsigned webhook delivery, S-175) needs WEBHOOK_PROBE_TOKEN and
// fails when it is unset — it never skips. deploy-panel.sh therefore blocks in
// its preflight (exit 2, nothing deployed) when the variable is unset or empty,
// so a workflow step that does not pass it can never release.
//
// These tests read the workflow as text (the panel has no YAML dependency) and
// look only inside the step that runs the deploy script, so a mention in a
// comment or in another step cannot satisfy them.

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const WORKFLOW = join(REPO_ROOT, ".github", "workflows", "deploy-panel.yml");

/** The lines of the one step whose `run:` is the deploy script. */
function deployStepLines(): string[] {
  const lines = readFileSync(WORKFLOW, "utf8").split("\n");
  const stepStart = /^ {6}- /;
  const starts = lines.flatMap((line, i) => (stepStart.test(line) ? [i] : []));
  const blocks = starts.map((start, n) => lines.slice(start, starts[n + 1] ?? lines.length));
  const matches = blocks.filter((block) =>
    block.some((line) => /^\s+run:\s+scripts\/deploy-panel\.sh\s*$/.test(line)),
  );
  expect(matches).toHaveLength(1);
  return matches[0];
}

/** `NAME: value` pairs under the step's `env:` key, comments excluded. */
function deployStepEnv(): Map<string, string> {
  const lines = deployStepLines();
  const envAt = lines.findIndex((line) => /^ {8}env:\s*$/.test(line));
  expect(envAt).toBeGreaterThanOrEqual(0);
  const env = new Map<string, string>();
  for (const line of lines.slice(envAt + 1)) {
    const pair = /^ {10}([A-Z0-9_]+):\s*(.+?)\s*$/.exec(line);
    if (!pair) {
      if (/^ {10}#/.test(line) || line.trim() === "") continue;
      break;
    }
    env.set(pair[1], pair[2]);
  }
  return env;
}

describe("deploy-panel.yml — the deploy step passes the auth gate's env (#581)", () => {
  it("passes WEBHOOK_PROBE_TOKEN from the secret of the same name to the deploy step", () => {
    expect(deployStepEnv().get("WEBHOOK_PROBE_TOKEN")).toBe("${{ secrets.WEBHOOK_PROBE_TOKEN }}");
  });

  it("still passes the Fly token and the three Supabase values", () => {
    const env = deployStepEnv();
    expect(env.get("FLY_API_TOKEN")).toBe("${{ secrets.FLY_API_TOKEN }}");
    expect(env.get("NEXT_PUBLIC_SUPABASE_URL")).toBe("${{ secrets.PANEL_SUPABASE_URL }}");
    expect(env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")).toBe(
      "${{ secrets.PANEL_SUPABASE_PUBLISHABLE_KEY }}",
    );
    expect(env.get("SUPABASE_SERVICE_ROLE_KEY")).toBe(
      "${{ secrets.PANEL_SUPABASE_SERVICE_ROLE_KEY }}",
    );
  });

  it("runs in the production environment, where the secret is stored", () => {
    expect(readFileSync(WORKFLOW, "utf8")).toMatch(/^ {4}environment: production\s*$/m);
  });
});
