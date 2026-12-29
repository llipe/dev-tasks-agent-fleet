---
name: runbook-triage-ci-quality-gates
trigger: A CI run on a PR or push to `main` or an `integration/**` branch is red, or CI did not run on such a PR
owner: operator
last_verified: never (trigger change not yet exercised; first run is the PR that adds this runbook)
related: [".github/workflows/ci.yml", ".sonarcloud.properties", "Makefile", "TESTING.md", "panel/tests/e2e/github-stub.ts"]
---

# CI quality gates

`.github/workflows/ci.yml` runs the Python quality gate (one job per agent and
Python version) and the panel quality gate on every push and pull request to
`main` and to any `integration/**` branch. Planner runs merge story PRs into an
`integration/<feature>` branch and only the consolidated PR reaches `main`, so
the `integration/**` triggers give each story PR the same gates as `main`.
CI only reads the repository; it holds no secrets and deploys nothing.
The `bug-fix` legs also install pnpm 10.11.0 (`pnpm/action-setup`), because
its checkout tests run the real `pnpm install --frozen-lockfile` and skip
without pnpm. If that leg reports a skipped `test_real_pnpm_frozen_install`,
check that step first.

The panel job also runs two bundle checks after `test:coverage`, in this order,
on one `.next`: **Bundle secret scan** (`RUN_BUNDLE_SECRET_TEST=1`, which runs its
own `next build` with a sentinel service-role key and scans the client chunks) and
**Bundle graph-split scan** (`RUN_BUNDLE_GRAPH_SPLIT_TEST=1`, which reads that
build and never builds). Each step prints a
`bundle-…: passed=N skipped=N failed=N` line and fails when a test was skipped,
because the secret test turns a failed build into a skip. The E2E step that follows
rebuilds `.next` and runs against the local GitHub + Secrets Manager stub
(`panel/tests/e2e/github-stub.ts`, port 54391). The Playwright HTML report is
uploaded as the `playwright-report` artifact, also when E2E fails.

## Preconditions

- A PR (or push) targeting `main` or a branch matching `integration/**`.
  Story branches (`story/S-*`) and fix branches are covered through their PR,
  not on push.
- Read access to the repository's Actions tab.

## Steps

1. Open the PR's checks, or list recent runs for the branch:
   `gh run list --workflow ci.yml --branch <branch> --limit 5`.
2. For a red job, read the failing step's log:
   `gh run view <run-id> --log-failed`.
3. Decide whose failure it is before fixing:
   - Reproduce locally with the package's gate, for example
     `make -C agents/code-review/app/codeReview validate`, or
     `pnpm --filter panel run <script>` for the panel.
   - If the same job is red on the base branch's latest run, the failure is
     not the PR's. Fix it on its own branch against `main` and port the
     commit into the PR.
   - **Bundle secret scan red with `skipped>0`:** the build did not run. The
     step's log shows the skip reason (`next build could not run in this
     environment: …`). Reproduce with
     `cd panel && RUN_BUNDLE_SECRET_TEST=1 pnpm exec vitest run --project unit tests/unit/bundle-secrets.test.ts`.
     A Next.js `SecurityFatalError` upgrade reminder in that reason is a
     Next.js upgrade decision for the repository owner; do not bypass it in CI.
   - **Bundle secret scan red with `failed>0`:** a server-only value reached a
     client chunk. The failing test names the string; find the client import
     that pulls it in.
   - **Bundle graph-split scan red:** a route other than the repository page
     loads sigma, graphology or ForceAtlas2 in its initial JS, or the scan found
     no `.next` (the secret step did not build).
   - **E2E red in a `RKV …` scenario:** download the `playwright-report`
     artifact (`gh run download <run-id> -n playwright-report`) and open
     `index.html`; each scenario's trace, the stub-dependent attachments and the
     graph screenshots are there. If the server log shows
     `github-token`/`knowledge` errors for every repository, check that the
     `[e2e] GitHub stub listening on http://127.0.0.1:54391` line is in the step
     log; a port clash makes global setup fail first.
4. Push the fix to the PR branch. A new run starts automatically; a newer push
   to the same ref cancels the older run (`concurrency: ci-${{ github.ref }}`).

## SonarCloud quality gate

SonarCloud runs as automatic analysis (no workflow in this repository) and reports
two checks, `SonarCloud` and `SonarCloud Code Analysis`. The gate rates only new
code. When it is red, open the dashboard link on the check and read the failing
condition and its findings; fix real findings in the PR.

`.sonarcloud.properties` excludes `infra/changes/**/commands.sh` (#590). Those files
are append-only logs of commands already run, so a finding in one (for example
`shell:S6505`, `npm ci` without `--ignore-scripts`) cannot be fixed without
falsifying the record. Nothing else is excluded: `rollback.sh` and step scripts in
the same folders are analysed. Adding any other exclusion, or accepting a finding in
the SonarCloud UI, needs the repository owner's approval.

To remove the exclusion, delete the `sonar.exclusions` line and merge; the next
analysis reports the findings in those logs again.

## Verification

`gh pr checks <pr-number>` lists every job as `pass`. In the panel job's log,
the bundle steps print `bundle-secrets: passed=7 skipped=0 failed=0` and
`bundle-graph-split: passed=7 skipped=0 failed=0` (the counts on the S-229 PR;
a later test added to either file raises them, a skip never passes). For a push to an
integration branch, `gh run list --workflow ci.yml --branch <branch> --limit 1`
shows `completed success`.

## Rollback

To stop running CI on integration branches, remove `"integration/**"` from both
`branches` lists in `.github/workflows/ci.yml` and merge that change to `main`.
Nothing else depends on the trigger; already-finished runs are unaffected.

To take the bundle checks out of the gate, delete the two `Bundle … scan` steps
from the panel job and merge that change; both tests then skip in
`test:coverage` as before, and nothing else reads their output.

## Escalation

The repository owner. Collect the run URL, the failing job name, and whether
the same job is red on `main`'s latest run.
