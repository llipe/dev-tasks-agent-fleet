# Plan: 20261218-bug-fix-node-patch-redeploy

- **ChangeId:** `infra/changes/20261218-bug-fix-node-patch-redeploy/`
- **Issue:** #510 (PR #511, merged): the image now ships Node 22.23.5, 24.22.3 and 26.13.1 (default 26.13.1).
- **Environment:** production. AWS account `755641879575` (personal), `us-east-1`. Runtime `bugfix_bug_fix-BiuPsdGSPK`, stack `AgentCore-bugfix-default`.
- **Identity:** AWS root by explicit user acceptance (as in 20261127-bug-fix-node-redeploy). `aws sts get-caller-identity` returned `755641879575` / `root` at 2026-12-18T13:50Z.
- **Source:** `main` @ `187ed88`. Since the v8 source (`256e9ef`), `agents/bug-fix` changed only in #511 (`fffad85`: Dockerfile, `node.py`, two tests) and one docstring path in `signal_backstop.py` (`f73fc05`, the docs rename).
- **Approval:** @llipe approved the plan and the ~$0.045/month ECR cost on 2026-12-18. Each step is approved separately.
- **Runbook (FR-49a):** `docs/runbooks/bug-fix-agent.md` already covers this redeploy and the Node selection. No new change kind.

## Cost

- **One-off:** one CodeBuild ARM64 image build, a few cents.
- **Recurring:** about **$0.00/month** more ECR storage. The new image is a patch bump of the same three Node tarballs, so its size should stay close to v8's 450 MB. The ECR repo holds 7 images, under the lifecycle limit of 10, so this adds one image (about $0.045/month at $0.10/GB-month) and evicts nothing. **APPROVAL REQUIRED** (threshold $0).
- **The run:** no Anthropic call (`FIX_LOOP_ENABLED=0`).

## Discovery (read-only, 2026-12-18T13:50Z)

- **Runtime:** v8 READY, image `…:2d0f0a94…`, last updated 2026-11-27T14:47Z. Nobody has redeployed it since the previous ChangeId. Eight env vars, unchanged. Saved to `backup/runtime.before.json`.
- **`agentcore deploy --diff`:** the only change is the image, `2d0f0a94` → `fc55f4e1`. There are no IAM, role, env, KMS or secret changes.
- **ECR `bugfix/bug_fix`:** 7 images. The v8 image `2d0f0a94` is still present, so the revert rebuilds to a known hash.
- **llipe/riel:**
  - `.nvmrc` is `24.24.0` (riel `c94a0c5`, 2026-12-16).
  - `engines.node` is `>=24.21.0 <25`, `.npmrc` sets `engine-strict=true`, and `packageManager` is `pnpm@10.34.10`.
  - Running `select_node` locally on riel's real files returns `NodeChoice('24.22.3', '.nvmrc')`. The `.nvmrc` major (24) picks the shipped 24.x, and 24.22.3 satisfies `engines.node`.
- **Verification target:** `llipe/riel#1494` is OPEN, labelled `bug`, with no linked PR and no comments. #1349 (used for v8) is now closed.

## Steps

### Step 1: redeploy
- **Kind:** deploy app. **Tool:** agentcore CLI (CDK; the Container build runs in CodeBuild). **Touches state:** yes (production).
- **Backup:** `backup/runtime.before.json` (v8, image `2d0f0a94…`).
- **Forward:** `cd agents/bug-fix && agentcore deploy -y`, from `main` @ `187ed88`.
- **Verify:** `get-agent-runtime` shows:
  - v9 READY on image `…fc55f4e1…`;
  - the same roleArn;
  - env identical to the backup.
- **Revert:** redeploy the v8 source: `git checkout 256e9ef -- agents/bug-fix && (cd agents/bug-fix && agentcore deploy -y)`, then `git checkout HEAD -- agents/bug-fix`. Verify a new version READY on image `…2d0f0a94…`.

### Step 2: verify on riel (Node 24 via `.nvmrc`)
- **Kind:** verification. **Tool:** GitHub `/bugfix` comment by @llipe (webhook path, as in v8's Step 3), plus supabase and gh reads. **Touches state:** yes: one `runs` row, a claim comment (plus 👀) and a disposition comment on `llipe/riel#1494`.
- **Forward:** @llipe comments `/bugfix` on `llipe/riel#1494`.
- **Verify:**
  - the run ends `succeeded`/`needs_review`, reason `fix_loop_disabled`, not `INSTALL_FAILED`;
  - the `checkout` event says `node 24.22.3` with `node_source=.nvmrc`;
  - `pnpm install --frozen-lockfile` passes in the sandbox;
  - `gates_base` is recorded;
  - no label, assignee or issue edit.
- **Risk:** riel moved to `pnpm@10.34.10` on 2026-12-16. If the sandbox's pnpm rejects that `packageManager`, the run fails at install for a reason this change didn't cause. That gets recorded as a finding, not rolled back.
- **Revert:** none needed (the comments and run row are the audit trail). The disposition releases the run's claim.

### Step 3: records
- Write `rollback.sh` and `result.md`, back up the run rows and issue comments with a leak scan, commit on `chore/510-bug-fix-node-patch-redeploy`, and open a draft PR. Never merge.
