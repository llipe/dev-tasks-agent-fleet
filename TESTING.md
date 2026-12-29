---
version: 1.1
name: Testing Standard
description: Canonical testing contract for dev-tasks-agent-fleet — declares test layers, runners, commands, fixtures, and coverage policy across every package in the pnpm workspace.
status: filled
owner: qa-engineer
---

<!--
FILLED by qa-engineer from repository inspection; kept current by
technical-writer whenever a documentation-drift pass finds this file has
fallen behind the actual workspace. This file is the canonical testing
contract for this repository. Findings recorded below are gaps, not satisfied
requirements — absence of tooling is never reported as a pass.

Correction (2026-09-15, planner drift pass): a prior "adds Claude support for
dev-tasks" commit (9f8cbad) silently overwrote this file with a generic
single-package scaffold, dropping ~400 lines of accumulated per-story history
and the entire `panel` package section. That overwrite is corrected here. The
full pre-overwrite history remains recoverable from git (`git show
1e76e61:TESTING.md`) and from the per-story `workstream/fidelity-report-*.md`
files if a future pass wants to restore narrative detail; this version
prioritizes an accurate, current-state description of every package over
reproducing the full incremental history inline.
-->

## Workspace shape

This is a **pnpm workspace with two declared packages** (`pnpm-workspace.yaml`):

- `panel` — the Next.js 15 / React 19 Agent Fleet Control Panel (App Router,
  Supabase-backed). This is the active, most-tested package in the repo and
  the subject of every Phase 2 UI story (S-101 onward, including the v3 "UI
  Depth" batch, S-142–S-148).
- `agents/dependency-update/agentcore/cdk` — a small CDK infrastructure-as-code
  package with a single synth smoke test.

A third package sits outside the pnpm workspace (it is a separate Python
project, not a Node package): `agents/dependency-update/app/dependencyUpdate`
— the `dependency-update` agent (the original, and still active, codebase) —
`agents/security-analyst/app/securityAnalyst` — the `security-analyst`
agent (S-125–S-141), which mirrors the sibling's layout, Makefile, and
`pyproject.toml` conventions — `agents/code-review/app/codeReview` — the
`code-review` agent (S-204 onward), which mirrors `security-analyst` — and
`agents/bug-fix/app/bugFix` — the `bug-fix` agent (scaffold since S-180),
which mirrors the same conventions.

Root `package.json` (`private: true`, `packageManager: pnpm@10.11.0`,
`engines.node: ">=24 <27"`) declares thin aggregate scripts that all delegate
via `pnpm --filter panel run ...` — see Commands below. The repo-root
`Makefile` is the actual cross-language aggregate: it runs a Python branch
(`*-py`, looping over every agent package dir in `AGENT_DIRS`) and a JS/TS
branch (`*-js`, delegating into `panel` via the pnpm workspace) and fails if
either fails.

## Test Layers

| Layer    | Name                      | Scope                                                                                                                             | Status |
| -------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1        | Deterministic foundations | Unit tests and schema/contract assertions with no network, database, or wall-clock dependency.                                    | configured — `dependency-update`, `security-analyst`, and `code-review` `tests/unit/` (pytest `unit` marker); `panel` Vitest `unit` project (`panel/tests/unit/`). |
| 2        | Constrained model/tool    | CLI, filesystem, subprocess, component, and fixture tests with external providers replaced by deterministic fixtures or stubs. | configured — `dependency-update` and `security-analyst` `tests/component/` (pytest `component` marker; `security-analyst`'s mock `subprocess.run` for all five scanners and drive `main.invoke()` end to end); `code-review` `tests/integration/` (pytest `integration` marker; drives `main.invoke()` against a reporter sink with the `requests` transport stubbed, and context assembly — `context/diff.py` from S-206, `context/issues.py` and `context/spec.py` from S-207, and the S-209 prompt built on top of them — through the real `GitHubClient` over recorded fixtures (`sample-pr` with a hand-written golden diff; `issue-315` with the #315 issue shape and the webhook-triggers spec), and from S-213 the whole pipeline through `tests/helpers/pipeline_run.py`, with `FakeAnthropic` since S-216); `panel` Vitest `component` project (`panel/tests/component/`, jsdom, mocked externals). |
| 2.5      | Integration               | Real database, migrations, RLS, and schema contracts without a mocked data layer.                                                 | **configured** — `panel` Vitest `integration` project (`panel/tests/integration/`), against a real local Postgres brought up by the Supabase CLI (`supabase start` / `supabase db reset`). Docker-gated via `panel/tests/integration/db.ts` (`probeLocalDb`); see CI-vs-local gating below. Not applicable to `dependency-update` (no owned database) or the CDK package. |
| E2E      | End-to-end                | Playwright full-stack browser scenarios.                                                                                          | **configured** — `panel/playwright.config.ts` + `panel/tests/e2e/` (retries 0, one worker, headless in CI, `webServer` = `pnpm exec next build && pnpm exec next start --port 3100`, a production build, not `next dev`), driving the browser against the real local Supabase stack with AgentCore stubbed at the HTTP boundary. |
| Contract | Contract validation       | `dt verify` API-spec diff, impact, and drift checks.                                                                              | not configured; no repository API spec (`panel` has no OpenAPI surface yet). |
| 3        | Product evaluation        | Semantic or groundedness evaluation for LLM features.                                                                             | not configured — `dependency-update`'s `fix_agent.py` uses an LLM (`strands-agents`); the code path is tested (mocked model), output quality is not evaluated. Not applicable to `panel`. |
| 4        | Human evaluation          | Human review and safeguard gates.                                                                                                 | manual only — PR review is the enforcement backstop. |

### Layer boundaries

- **Layer 1 must not:** open sockets or database connections, invoke real external services, read the wall clock without injection, depend on test order, or assert internal call counts as a proxy for behavior.
- **Layer 2 must not:** replace the system under test at its own public entry point, reimplement production filtering or persistence in a fake, or claim provider behavior that was only tested against a double.
- **Layer 2.5 must not:** mock the data layer or use application-level filtering as evidence of database/RLS policy.
- **E2E must not:** assert on internal state or implementation details; it must assert observable user-facing behavior.
- **Contract validation must not:** test internal business logic; it checks the boundary/interface only.
- **Escalation:** when a Layer 1 test needs a real dependency, move it to Layer 2 instead of growing a behavior-reimplementing double; when a Layer 2 test needs a real database, move it to Layer 2.5.

## CI-vs-local Layer 2.5 gating

`panel`'s Layer 2.5 (`integration` project) suites are **Docker-gated** by
`panel/tests/integration/db.ts` (`probeLocalDb`), controlled by
`REQUIRE_LOCAL_DB`:

- **Local (unset).** An unreachable stack makes the suites **skip with a
  recorded reason** — a missing Docker daemon must never redden a developer's
  `pnpm --filter panel run validate`.
- **CI (`REQUIRE_LOCAL_DB=1`).** A probe failure is a hard **failure**, not a
  skip, because every Layer 2.5 suite calls `probeLocalDb()` at module
  top-level. This applies uniformly across the current integration suites
  (`schema`, `seed-schema`, `reaper`, `queries`, `status-parity`,
  `rls-deny-all`, `dashboard-query`, `runs-by-agent`, `run-detail-queries`,
  `stream-e2e`, `invoke-insert`, `synthetic-agent-form`, `e2e-fixture.smoke`,
  `filtered-runs`, `pull-request-artifacts`, `repository-mutations`, `auth-login`)
  and to every future one by convention.

`.github/workflows/ci.yml`'s `panel-quality` job sets `REQUIRE_LOCAL_DB=1`,
starts the stack (`supabase start` + `db reset`), exports the local Supabase
env, warms Realtime, runs `pnpm --filter panel run test:coverage`, installs
Chromium, and runs `pnpm --filter panel run test:e2e` — so a Layer 2.5 skip
can no longer pass CI vacuously.

## Packages

| Package                | Language                          | Runner                              | Test command                                                                                          | Test environment                                                                                                                        | Coverage tooling                                                                                          |
| ---------------------- | --------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `dependency-update` (`agents/dependency-update/app/dependencyUpdate/`) | Python `>=3.13`                  | pytest 8.x                            | `python -m pytest` (`testpaths=["tests"]`); via `make test` from the package dir or `make test-py` from repo root | Local CPython process, no DB/network; all external I/O (boto3, `requests`, `jwt`, `subprocess`) mocked                                    | pytest-cov 7.1.0, branch coverage on; `[tool.coverage]` config; `coverage_gate` MEASURED (no `fail_under` floor yet) |
| `security-analyst` (`agents/security-analyst/app/securityAnalyst/`)     | Python `>=3.13`                  | pytest 8.x                            | `python -m pytest` (`testpaths=["tests"]`); via `make test` from the package dir or `make test-py` from repo root | Local CPython process, no DB/network; scanner binaries (`semgrep`, `gitleaks`, `trivy`, `checkov`, `codeql`) are NEVER invoked — every runner mocks `subprocess.run` against checked-in JSON/SARIF fixtures in `tests/fixtures/`; `boto3`/`requests`/`jwt` mocked as in the sibling | pytest-cov, branch coverage on; `[tool.coverage]` config with **`fail_under = 90`** (set at PRD close; measured 97%) |
| `code-review` (`agents/code-review/app/codeReview/`)                   | Python `>=3.13`                  | pytest 8.x                            | `python -m pytest` (`testpaths=["tests"]`); via `make test` from the package dir or `make test-py` from repo root | Local CPython process, no DB/network. `tests/unit/` (Layer 1, `unit` marker) and `tests/integration/` (Layer 2, `integration` marker: `invoke` against a reporter sink that replaces only the vendored reporter's HTTP layer, `requests` transport stubbed to refuse every call; context-assembly tests drive the real `GitHubClient` over `StubTransport` and compare against a checked-in golden file such as `tests/fixtures/github/sample-pr/expanded_diff.golden`). `tests/fixtures/params_cases.json` is shared with the panel (CT-01). GitHub calls are stubbed by `tests/helpers/github_stub.py` (`StubTransport`, recorded `tests/fixtures/github/`) | pytest-cov, branch coverage on; **`fail_under = 90`** from the first story (`main.py` is not omitted) |
| `bug-fix` (`agents/bug-fix/app/bugFix/`)     | Python `>=3.13`                  | pytest 8.x + hypothesis (property tests)                           | `python -m pytest` (`testpaths=["tests"]`); via `make test` from the package dir or `make test-py` from repo root | Local CPython process, no DB/network; Supabase faked at `agent_reporter._SupabaseClient`, `boto3`/`requests`/`jwt` mocked as in the siblings; GitHub REST and GraphQL faked at the `requests.Session` boundary by `tests/component/fake_github.py` (S-186, extended in S-185 with issue facts, open pulls, the closing-reference query and fault injection, and in S-188 with comment deletion; no extra HTTP-mock dependency; real `Link` header parsing covered at L1 by `tests/unit/test_github_client.py`); Supabase `v_runs` reads faked by a PostgREST double in `tests/component/test_refusal.py` (reused by `test_claim.py`); marker grammar pinned by golden bodies in `tests/fixtures/contract/markers/`. S-189: real `git` at Layer 2 on fixture repos in `tests/fixtures/repos/`, served from a local bare remote by `tests/component/repo_fixtures.py`, whose `SpawnSpy` checks the production `setpriv` prefix on every `fixer` spawn and runs it as the current user; `StubSandbox` for gate/install argv, `LocalSandbox` for real offline `npm ci`/`pnpm install --frozen-lockfile`/`make` (skipped when the binary is missing). Layer 2 process checks: `tests/component/test_sandbox_proc.py` runs `sandbox.py`'s real command chain with real processes (exec-through `setpriv`/`srt` shims, sweep scoped to a per-test marker). Layer 2 image checks: `make image-smoke` (Docker, ARM64) runs `scripts/image-smoke.sh` against the built image. S-190: `tests/component/test_main.py` drives `main.invoke()` end to end with those doubles, the real `RunReporter` over a recording Supabase client and a real-git checkout, its boundaries supplied as a `main.Runtime` through `main.default_runtime` | pytest-cov, branch coverage on; `[tool.coverage]` config with **`fail_under = 90`** from the first story (S-180 measured 97%) |
| `agentcore-cdk-app` (`agents/dependency-update/agentcore/cdk/`)        | TypeScript                        | jest 29 (ts-jest)                    | `pnpm test` (→ `jest`), run from the package dir; not reached by the repo-root aggregate                  | Node (jest default); CDK `Template` synth assertions                                                                                       | none configured                                                                                              |
| `panel` (`panel/`)     | TypeScript (Next.js 15, React 19) | Vitest 3.2.x (`unit`/`component`/`integration` projects) + Playwright | `pnpm --filter panel run test` (→ `vitest run`, all three projects); `test:unit` / `test:integration` (`--passWithNoTests`) run one project; `test:e2e` (→ `playwright test`) gated separately; reachable from repo-root `make validate`/`pnpm run validate` | Node (unit + integration), jsdom (component, `setupFiles: tests/setup.ts`); `integration` project pinned `singleFork`/sequential (shared local Postgres — avoids the cross-file `reap_stale_runs()` race) | `@vitest/coverage-v8` (`pnpm --filter panel run test:coverage`) |

Tests for `panel` live under `panel/tests/` in four directories:
`unit/` (Layer 1, ~45 files), `component/` (Layer 2, jsdom, ~36 files),
`integration/` (Layer 2.5, real local Postgres, ~19 files), and `e2e/`
(Playwright specs + fixtures + `global-setup.ts`/`global-teardown.ts`).
`tests/stubs/` holds test-only module replacements (e.g. neutralizing the
`server-only` import guard so server modules can run under the Vitest `node`
environment; the real guard still fires in `next build`). `tests/helpers/`
holds shared test utilities.

The panel's GitHub read path (repository knowledge views, from S-220 / #514)
is tested without network access through three shared helpers, one fake per
boundary: `tests/helpers/github-fake.ts` (the one injectable `fetch` fake for
GitHub: a route table, a call recorder, and `hangUntilAborted` /
`deferredResponder` faults), `tests/helpers/secrets-fake.ts` (an in-memory
`SecretReader` with a call recorder and a failure switch), and
`tests/helpers/log-capture.ts` (captures the injected logger and every
`console` level, so secrecy tests can assert a sentinel never reaches a log
line). Fakes answer only with the recorded GitHub shapes in
`tests/fixtures/github/` (CT-03). These tests live under
`tests/unit/github/` (Vitest collects only `tests/{unit,component,integration}`).
The token-scope property tactic RT-04 (`tests/unit/github/scope.property.test.ts`)
uses `tests/helpers/prng.ts` with seed 514001; replay it with
`TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/github/scope.property.test.ts -t "RT-04"`.

The artifact reader (S-221 / #515: `lib/github/client.ts`,
`lib/knowledge/{reader,lru,staleness,caps}.ts`) is tested under
`tests/unit/knowledge/` and `tests/unit/github/client.test.ts` with the same
`fetch` fake, through `tests/helpers/knowledge-harness.ts` (an injected clock, a
recording token source, `[knowledge]` log-line parsing, and responders built
from the recorded `commit-sha-response.txt`, `commits-path-response.json` and
`compare-response.json` shapes). Timeouts are tested with Vitest fake timers:
the client arms a plain `setTimeout`, not `AbortSignal.timeout`, so
`vi.advanceTimersByTimeAsync(10_000)` fires it. Two seeded tactics:
RT-02 (`lru.property.test.ts`, seed 515001) and RT-03
(`staleness-rule.property.test.ts`, seed 515002); replay with
`TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/knowledge/<file> -t "<RT-id>"`.

The graph route (S-224 / #518: `lib/knowledge/{graph,route-guards}.ts`,
`lib/schema/graph-v1.schema.json`) is tested at Layer 1 in
`tests/unit/knowledge/graph-schema.test.ts` and at Layer 2 in
`tests/unit/api/graph-route.test.ts`, which calls the handler factory with a
fake session and repository lookup over the real reader and the same `fetch`
fake. The shared session/id/SHA checks have their own tests in
`tests/unit/knowledge/route-guards.test.ts`. Graph fixtures live in
`tests/fixtures/graph/` (provenance in its `README.md`); they are real
graphify 0.9.120 output, listed in `.prettierignore` so they stay
byte-identical, and `tests/helpers/graph-fixtures.ts` loads them. Regenerate
`graphify-0.9.120-fixture.json` whenever the graphify pin is raised (CT-02).
The randomized tactic RT-06 (`graph-schema.property.test.ts`, seed 518001)
replays the same way.

The repository page (S-225 / #519: `app/(panel)/repositories/[id]/page.tsx`,
`components/{Tabs,ArtifactState}.tsx`, `components/repositories/RepositoryTabs.tsx`,
`lib/domain/repository-tab.ts`, `lib/knowledge/artifact-state.ts`) is tested at
Layer 2 in `tests/component/repository-page.test.tsx`, which awaits the async
server component with `next/navigation`'s `notFound` mocked to throw, fake
`@/lib/supabase/queries` reads and a fake `@/lib/knowledge/reader`, then renders
the result. Deferred promises prove the HEAD and runs reads start before either
resolves (TC-225-18), and a sentinel scan of the static HTML and of every prop in
the returned element tree keeps tokens, key ARNs and installation ids out
(TC-225-19). Panels other than the selected one carry `hidden`, so queries into
them pass `{ hidden: true }`. `Tabs`, `ArtifactState`, `RepositoryTabs` (with a
`history.replaceState` spy) and the `RepositoryTable`/`Sidebar` additions have
their own component tests; the graph envelope mapping (CT-04) is Layer 1 in
`tests/unit/knowledge/artifact-state.test.ts`, and the inline route config is a
static read in `tests/unit/pages/repository-page-static.test.ts`. The randomized
tactic RT-08 (`tests/component/tab-param.property.test.ts`, seed 519001)
replays the same way. Layer 2.5 TC-225-09 extends
`tests/integration/filtered-runs.test.ts`. The Wave B real-server scenarios
(E2E-B-03, -05…-09, and the graph route's 404 for an unknown repository) are in
`tests/e2e/repository-wave-b.spec.ts`. They never reach a GitHub route: E2E-B-06
relies on the key read failing for the seeded installation, whose ARN the S-229
Secrets Manager fake does not know (`ResourceNotFoundException`). Its
1,024 px check (E2E-B-05, D-35) measures `document.documentElement`, so an
absolutely positioned element outside a scroll container fails it.

The field-guide route (S-223 / #517: `lib/knowledge/{field-guide,capability,path,csp,content-type}.ts`,
the route under `app/api/repositories/[id]/field-guide/[sha]/[...path]/`, and the
full-screen opener `app/(panel)/repositories/[id]/field-guide/open/route.ts`) is
tested at Layer 1 in `tests/unit/knowledge/{capability,path,csp,content-type}.test.ts`
(the PT path table, the D-23/D-34 CSP snapshot, the extension map, and the D-38
capability with an injected key and clock; RF-02 counts code points, prefix not
counted) and at Layer 2 in `tests/unit/api/field-guide-route.test.ts` and
`field-guide-open.test.ts` (the handler factories with a fake session, a fake
repository lookup and either a stub reader or the real reader over the GitHub
`fetch` fake). The capability matcher exemption is in `tests/unit/proxy-matcher.test.ts`
(TC-223-40 rows) and RT-05 P5/P6. Security-negative completion-gate additions
(QA-223-01…09: hostile upstream headers never reach the client, no capability on any
outcome, the route-level skew bound, replay onto another existing repository or SHA, no
session fallback when the key is missing, a throwing verifier, the opener's fail-closed
and same-origin redirect, and the opener path staying behind the matcher) are in
`tests/unit/api/field-guide-capability-negative.test.ts`. Seeded tactics: RT-01
(`tests/unit/knowledge/path.property.test.ts`, seed 517001) and RT-07
(`tests/unit/api/field-guide-route.property.test.ts`, seed 517002), replayed the same
way. Real-server rows (E2E-B-01, -02, -04, TC-223-24, TC-223-43 and the S-222
path-normalisation carry-over, including escapes around the `~cap.` prefix) are in
`tests/e2e/repository-wave-b.spec.ts`; they send raw paths with `node:http`, need no
GitHub stub, and record Next's own answers where the request ends before the handler
(RF-01: dot segments are normalised before routing, `\` and `//` get a 308, and a
malformed escape such as `%zz` gets Next's 500 on every dynamic route).

TC-223-42 (`tests/e2e/frame-assets.spec.ts`, formerly the TC-223-29 spike; `chromium`
and `webkit` projects) drives the real route through the capability URL and is gated
by `FIELD_GUIDE_E2E=1`, because the server under test must have its GitHub and
Secrets Manager calls answered by `tests/e2e/fixtures/github-stub.preload.mjs`:

```
FIELD_GUIDE_GITHUB_STUB=1 FIELD_GUIDE_GITHUB_LOG=/tmp/gh.log \
  NODE_OPTIONS="--import $PWD/tests/e2e/fixtures/github-stub.preload.mjs" \
  node node_modules/next/dist/bin/next start --port 3100 > /tmp/server.log 2>&1 &
FIELD_GUIDE_E2E=1 FIELD_GUIDE_SERVER_LOG=/tmp/server.log FIELD_GUIDE_GITHUB_LOG=/tmp/gh.log \
  pnpm exec playwright test tests/e2e/frame-assets.spec.ts
```

Start the server with `node …/next` directly, not `pnpm exec`: the wrapper process
inherits `NODE_OPTIONS` too. The spec seeds its own installation and repository rows
unless `FIELD_GUIDE_REPO_ID` names one, serves the fixture in
`tests/e2e/fixtures/field-guide-frame/`, and needs `SUPABASE_SERVICE_ROLE_KEY` in the
runner to mint a capability that expires during the test. `FIELD_GUIDE_SERVER_LOG`
and `FIELD_GUIDE_GITHUB_LOG` are required when the spec runs: a missing log, or one
without a `[field-guide]` (server) or `/contents/docs/field-guide/` (GitHub) line,
fails the test instead of skipping the no-capability-in-logs check. The guide's own
font is asserted to load (D-39: a capability-authorised font 200 carries
`Access-Control-Allow-Origin: *`).

Since S-229 the suite's own `webServer` points GitHub at the S-229 stub
(`GITHUB_API_LOOPBACK_ORIGIN`), so the preload's `api.github.com` interception is
inert there. The S-229 stub also answers TC-223-42's fixture (installation `990223`,
`llipe/fg-fixture`, key ARN `…:secret:fg-stub`, any ref) and appends each GitHub
request to `FIELD_GUIDE_GITHUB_LOG` when set, but that path has **not been run**:
TC-223-42 under the suite's own `webServer` is untested (its spec also seeds an
installation with the `llipe` org slug the base seed already uses). The
hand-started server recipe above, which does not set the override, still uses the
preload.

**Opt-in and browser coverage (S-223, DR-01 and DR-09).** TC-223-42 never runs in CI: `.github/workflows/ci.yml` does not set `FIELD_GUIDE_E2E`, so the spec is skipped there, and the `test:e2e` run reports it as skipped. A WebKit run of `frame-assets.spec.ts` itself has **not been done** on any machine. The one recorded TC-223-42 run was Chromium, against a scratch harness outside the repository rather than the committed global setup, and it has not been re-run against a real local Supabase stack. Since issue 574 the expiry half of TC-223-42 no longer rests on this spec: `repository-field-guide.spec.ts` proves it against the S-229 stub in every `test:e2e` run (TC-229-26, below), and the `webkit` project has run the two containment specs once (see "WebKit" below).

### Repository-knowledge E2E: GitHub stub (S-229)

The Wave C viewer scenarios run in every `test:e2e` run, in CI and locally, against
`tests/e2e/github-stub.ts`: one `node:http` server that stands in for both
`api.github.com` and Secrets Manager.

- **Port and wiring.** Fixed loopback port `54391` (`GITHUB_STUB_PORT` /
  `GITHUB_STUB_ORIGIN` in `tests/e2e/fixtures/stub-port.ts`), fixed for the same reason
  as the AgentCore stub: `webServer.env` is built before `globalSetup` starts the stub.
  `global-setup.ts` starts it and `global-teardown.ts` stops it. `playwright.config.ts`
  sets two variables on the server under test:
  - `GITHUB_API_LOOPBACK_ORIGIN=http://127.0.0.1:54391` — the **D-44 override** in
    `panel/lib/github/app-token.ts` (`githubApiOrigin()`), used for the token mint and
    every read. It is honoured only for exactly `http://127.0.0.1[:port]` or
    `http://localhost[:port]` (port 1–65535, no leading zero), matched on the raw
    string; any other value — `https`, another host, `localhost.evil.com`, userinfo, a
    path, query, fragment, trailing `/` or whitespace, IPv6 — is ignored and
    `https://api.github.com` is used. There is no `NODE_ENV` check (E2E runs
    `next start`). L1: `tests/unit/github/api-origin.test.ts` (TC-229-28).
  - `AWS_ENDPOINT_URL_SECRETS_MANAGER=http://127.0.0.1:54391` — the SDK's own
    per-service endpoint variable; a request carrying `x-amz-target` is answered as
    Secrets Manager. Only `STUB_KEY_ARN` (and TC-223-42's `fg-stub` ARN) return a PEM
    generated at start-up; any other ARN is `ResourceNotFoundException`.
- **Routes.** Mint (`POST /app/installations/987654321/access_tokens`, App JWT required;
  grants exactly the requested repository, `contents: read`, `metadata: read`), HEAD
  (`commits/{branch}`, `Accept: …sha`), one commit (`commits/{sha}?per_page=1`), the
  guide commit (`commits?path=docs/field-guide&sha=…`), `compare/{guide}...{head}`, and
  raw `contents/{path}?ref={head}`. Reads require the stub token. Anything else
  answers **501** and is kept in a never-cleared list that TC-229-02 asserts is empty.
- **Control endpoints** (`/__stub/…`, never called by the panel): `GET`/`DELETE
  /__stub/log` (the request log: method, path, status, auth kind, API version, Accept,
  mint body — never a token value), `GET /__stub/unrecorded`, `PUT /__stub/faults`
  (replace) and `DELETE /__stub/faults` (heal). Specs use the exported helpers
  `stubLog`, `clearStubLog`, `stubUnrecorded`, `setStubFaults`, `healStub`.
- **Fault knobs** (per repository name, `Fault` in `github-stub.ts`): `commits` (status
  for `commits`/`compare`), `contents` (status for `contents`), `overScopedMint` (grant
  `contents: write`), `graphContentLength` (announce an over-cap `Content-Length` for
  `docs/graph/graph.json`), `graphBody` (serve this body as `graph.json`).
- **Server-side request record (issue 574, G-03).** `playwright.config.ts` starts
  `next start` (not the build) with
  `NODE_OPTIONS=--import ./tests/e2e/fixtures/access-log.preload.mjs` and
  `E2E_ACCESS_LOG` set to `ACCESS_LOG_FILE` (`tests/e2e/fixtures/access-log.ts`:
  `panel-e2e-access-3100.log` in the OS temp directory). The preload appends one JSON
  line per HTTP request the server **receives** (method, URL, whether a `Cookie` header
  came with it, the `Origin` header), before Next routes it, and changes nothing about
  how the request is handled. It never writes a cookie value, and it cuts the
  field-guide capability down to `~cap`. `global-setup.ts` empties the file at the
  start of a run. A spec reads it with `accessLogMark()` before the action and
  `settleAccessLog()` after: the latter sends a sentinel request and returns what the
  server received before it, and **throws** when the sentinel never appears, so a
  server started without the preload (for example a hand-started one picked up by
  `reuseExistingServer`) fails the spec instead of passing it on an empty record.
- **Sentinels** (test plan §2.3): installation token
  `ghs_FAKEtoken0000000000000000000000000000` (`STUB_TOKEN`), installation id
  `987654321`, key ARN `STUB_KEY_ARN`. TC-229-13 asserts none of them, nor a PEM header,
  appears in any browser-visible response body or header.
- **Fixture repositories.** `FIXTURE_REPOS` in `github-stub.ts`, owner `fixture`:
  `guide` (riel-shaped guide, 200-node graph and report), `bare` (nothing), `big`
  (2,000-node graph), `v2` (`schema_version: 2`), `stale-31d`, `stale-101c`,
  `fresh-29d-99c` (AC-6; dates computed at request time). HEAD and guide SHAs are
  derived from the repository name (`fixtureHeadSha`). Files live under
  `tests/e2e/fixtures/repo-knowledge/{guide,big,v2}/`, laid out like a repository root
  (`docs/field-guide/**`, `docs/graph/graph.json`, `docs/graph/GRAPH_REPORT.md`); see
  its `README.md`. `guide/docs/field-guide/sec/escape.html` is the sandbox probe the
  security-negative scenarios load; every network attempt it makes carries its own
  `rkv-probe=` query, and it records the CSP violations that follow its `sendBeacon`
  call on their own (`beaconViolations`). `tests/unit/graph/graph-fixtures.test.ts` keeps the
  copies and the seed-529002 2,000-node graph in step with their sources
  (`UPDATE_GRAPH_FIXTURES=1` rebuilds).
- **Seeding.** `tests/e2e/fixtures/repo-knowledge-seed.ts` inserts the fixture
  installation and a **new** repository row per call, named `fixture/{name}-{8 hex}`,
  because the panel caches the token, HEAD (60 s), staleness and file bytes per
  repository id; the stub maps the suffix back to the fixture. `cleanupFixtureRepos()`
  removes the rows (and the installation once unused) in `afterAll`.
- **Specs** (titles start with `RKV`, D-47): `repository-page.spec.ts` (AC-1, AC-13 at
  1,024 px, D-40), `repository-field-guide.spec.ts` (AC-2, AC-3, AC-6, TC-229-01, TC-229-26),
  `repository-graph.spec.ts` (AC-7, AC-8, TC-229-30; graph screenshots are attached to
  the HTML report, which CI uploads as the `playwright-report` artifact for TC-229-21
  review), `repository-security.spec.ts` (AC-4, AC-5, AC-9, TC-229-29 route wiring,
  TC-229-02).
- **Recorded deviations (S-229 CI).** TC-229-30 is split: status and
  `Cache-Control: private, max-age=300` on the graph route pass; the gzip half ran as
  a `test.fail` expected failure on next 16.4.1, because under `next start` the graph
  route was not compressed while the page HTML was (S-224 F-09). Since next 16.4.6
  (#561) the route is gzip-encoded, the marker is removed and the gzip half is a
  required assertion. TC-229-01 asserts that the
  page render mints exactly once; CI showed a second mint for the same repository,
  same exact body, just before the field-guide route's first contents read (the route
  appears to hold its own token cache), so the test bounds mints at two.
- **Capability expiry and Reload (TC-229-26; issue 574, G-01).** Two scenarios in
  `repository-field-guide.spec.ts`, in real time on both sides (no faked clock). The
  server only mints one-hour capabilities, so the spec signs a short-lived one with the
  D-38 formula, written out independently of `lib/knowledge/capability.ts`, from
  `SUPABASE_SERVICE_ROLE_KEY` as resolved by `fixtures/local-env.ts`; a missing key
  throws, it never skips.
  - *Route:* the panel's own sandboxed frame is navigated to a capability that expires
    in 5 s. The spec waits on the server (the same URL turns 401), then clicks the
    in-frame relative link: 401 `FG_CAPABILITY_INVALID`, `Cache-Control: no-store`.
    Controls taken at the same moment: the page-minted capability still answers 200,
    the same MAC with `exp` moved forward is 401, and a session cookie does not rescue
    the expired URL.
  - *Tab:* `page.route` exchanges, once, the capability in the page document (frame
    URL and `exp` prop, HTML and hydration payload) for a correctly signed one that
    expires in 8 s. The frame loads, the tab swaps it for the Reload control at `exp`,
    the server answers 401 for the capability the page held, and Reload
    (`router.refresh()`, not intercepted) shows the guide again under a fresh one-hour
    capability. The exchange depends on how Next serialises the props; the spec fails,
    it does not pass, when it finds fewer than two places to exchange.
- **Request-level containment (issue 574, G-03).** In `repository-security.spec.ts`
  the three probe cases (in the frame, top level with the session, top level with no
  cookies) assert from both ends that no probe request left the document:
  the server-side request record holds none (the deciding assertion), the browser
  recorded no response to one, every probe request the browser reports as started
  also failed, and the stub served no read for the probe's graph SHA. Chromium reports
  a CSP-blocked XHR and EventSource as a request that then fails with `csp`, and a
  blocked `fetch` and beacon not at all; WebKit reports none of the four. So "no
  request event" is not asserted. `sendBeacon` must return false or be followed by a
  `connect-src` violation (both engines return true and report the violation).
- **WebKit (issue 574, G-02; OI-11).** Opt-in: `PW_WEBKIT_RKV=1` widens the `webkit`
  project to `repository-security.spec.ts` and `repository-field-guide.spec.ts`.
  **CI does not run it** (CI installs Chromium only). The local run on record:
  2026-12-26T03:15Z, at `c055435`, WebKit 27.2 (Playwright 1.64.1 build v2370), macOS,
  server built and started by Playwright's own `webServer`, Supabase variables
  exported first (harness defect 10),
  `PW_WEBKIT_RKV=1 pnpm exec playwright test --project=webkit tests/e2e/repository-security.spec.ts tests/e2e/repository-field-guide.spec.ts`,
  16 of 16 passed (setup + 15). An earlier run was 14 of 16: the two probe scenarios
  expected an `error` event from `EventSource`, and WebKit throws `SecurityError` from
  the constructor instead; the expectation now also accepts exactly that. Observed in
  every WebKit run and **not asserted anywhere**: under WebKit the sandboxed frame's
  own subresource and navigation requests reach the server **with** the session
  cookie; under Chromium they carry none. The probe's escape attempts fail on both.
- **Not covered by S-229:** TC-229-11 (top navigation, form POST, external image,
  popup, `postMessage`), TC-229-24 (one HEAD lookup / LRU hits; likely affected by the
  same per-entry caching as TC-229-01), TC-229-25 (`sec/cdn.html`), the
  `api.html` part of TC-229-06, and the server-log half of TC-229-13 (the `webServer`
  output is not captured to a file; the request record above holds requests, not log
  lines).
- **Unit contract.** `tests/unit/e2e-github-stub.test.ts` runs the real reader, token
  provider and Secrets Manager reader against the stub on an ephemeral port, so a stub
  that drifts from what the reader parses fails in the routine unit gate, not only in
  the CI-only E2E run.

Tests for `dependency-update` live in `tests/unit/` and `tests/component/`
(pytest markers), with shared fixtures centralized in `tests/conftest.py`;
`tests/fixtures/` (`.gitkeep` only) is the intended, currently-empty home for
recorded API payloads.

### Test environment

**`dependency-update`.** Plain local CPython, no database/network/browser.
Every external boundary is patched via `unittest.mock`/`pytest-mock`.

**`panel`.** `panel/vitest.config.ts` declares three Vitest `projects` mirroring
this file's layer taxonomy (see the config's own header comment): `unit`
(node), `component` (jsdom), `integration` (node, real local Postgres via the
Supabase CLI stack, `singleFork`). `panel/playwright.config.ts` drives a real
browser against the same real stack for E2E, with AgentCore stubbed at the
HTTP boundary (`AWS_ENDPOINT_URL_BEDROCK_AGENTCORE`) so the credential branch
runs but no AWS call is made, and GitHub and Secrets Manager answered by the S-229
stub (`GITHUB_API_LOOPBACK_ORIGIN`, `AWS_ENDPOINT_URL_SECRETS_MANAGER`; see
"Repository-knowledge E2E: GitHub stub").

### Runtime parity

| Package             | Local                                                   | CI                                                | Production / runtime |
| -------------------- | -------------------------------------------------------- | ---------------------------------------------------- | ----------------------- |
| `dependency-update` | CPython 3.13.x (dev venv)                                | **3.13 + 3.14 matrix** (`.github/workflows/ci.yml`, `python-quality` job) | `PYTHON_3_14` (AgentCore); Docker build base `python:3.13-slim` |
| `security-analyst`  | CPython 3.13.x (dev venv)                                | **3.13 + 3.14 matrix** (same job; `agent` matrix axis added at PRD close) | AgentCore container built from `python:3.13-slim` (Dockerfile pins CodeQL 2.27.0, Gitleaks 8.30.1, Trivy 0.74.0, Node 22, `semgrep` 1.180.0 in an isolated venv at `/opt/semgrep` (#360), `checkov` via `pyproject.toml`) |
| `code-review`       | CPython 3.13.x (dev venv)                                | **3.13 + 3.14 matrix** (same job; added at S-204) | AgentCore container built from `python:3.13-slim` with no system toolchains (live since S-214, 2026-10-24) |
| `panel`             | Node `>=24 <27` per `package.json` `engines`; the pnpm-managed install **hard-rejects** an ambient Node outside that range (`ERR_PNPM_UNSUPPORTED_ENGINE` reproduced live against Node 26 — see Harness defects) | Node **26** pinned (`actions/setup-node@v4`, `panel-quality` job; the job asserts `node -v` is `v26.x`) | Fly.io deploy (pre-deploy scaffold; see `docs/tech.md` §13) |
| `agentcore-cdk-app` | Node (unpinned locally)                                  | not in CI yet                                        | n/a — build/deploy tooling |

## Commands

### JavaScript / TypeScript canonical scripts (`panel`)

| Script             | Purpose                                                                | Status  |
| ------------------ | ----------------------------------------------------------------------- | ------- |
| `lint`             | ESLint static analysis                                                 | present |
| `lint:fix`         | ESLint auto-fix                                                        | present |
| `format`           | Prettier write                                                         | present |
| `format:check`     | Prettier verification                                                  | present |
| `typecheck`        | `tsc --noEmit`                                                         | present |
| `test`             | Aggregate Vitest run — all three projects (unit/component/integration) | present |
| `test:unit`        | Vitest `unit` project only                                             | present |
| `test:integration` | Vitest `integration` project only (`--passWithNoTests`)                | present |
| `test:e2e`         | Playwright (`playwright test`)                                          | present |
| `test:coverage`    | `vitest run --coverage` (`@vitest/coverage-v8`, all three projects)     | present |
| `audit`            | `node scripts/audit.mjs` — resilient `pnpm audit` wrapper (retries a network-unreachable advisory registry, soft-passes with a warning; a real high/critical advisory fails) | present |
| `validate`         | `lint && format:check && typecheck && test && audit`                   | present |

Root `package.json` mirrors every one of these (minus `lint:fix`/`format`) as
thin `pnpm --filter panel run <script>` wrappers, so `pnpm run test` /
`pnpm run validate` from the repo root reach `panel` directly.

**Bundle checks (opt-in flags; OI-12, DF-53, TC-229-32).** Two `unit` tests read a
production `.next` and skip unless their flag is set, so the routine gate stays fast:

| Flag                               | Test                                  | What it does                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RUN_BUNDLE_SECRET_TEST=1`         | `tests/unit/bundle-secrets.test.ts`   | Runs `pnpm run build` with a sentinel `SUPABASE_SERVICE_ROLE_KEY`, then scans `.next/static/**` for the sentinel, the key's name, `access_tokens`, a PEM header, `app-token` and `secretsmanager`. A build that cannot run becomes a recorded **skip**, not a failure. |
| `RUN_BUNDLE_GRAPH_SPLIT_TEST=1`    | `tests/unit/bundle-graph-split.test.ts` | Never builds; scans the existing `.next` and fails without one. sigma, graphology and ForceAtlas2 must be in no route's initial JS and referenced only from the repository page's chunks (TC-227-01). |

CI runs both in the `panel-quality` job, after `test:coverage` and before E2E, as two
sequential steps on one `.next` (the secret test builds, the split scan reuses that
build). Each flag is set on its own step only: at job level `test:coverage` would build
too and race on `.next`. Each step reads the Vitest JSON report and fails unless at
least one test passed and none was skipped, so the secret test's skip-on-build-failure
cannot pass silently. Locally:

```
cd panel
RUN_BUNDLE_SECRET_TEST=1 pnpm exec vitest run --project unit tests/unit/bundle-secrets.test.ts
RUN_BUNDLE_GRAPH_SPLIT_TEST=1 pnpm exec vitest run --project unit tests/unit/bundle-graph-split.test.ts
```

Next.js 16.4.1 stops the first `next build` in a session it identifies as an AI
coding agent with a `SecurityFatalError` upgrade reminder, and lets a retry within
five minutes continue. That makes the secret test skip on an agent's first run. CI is
not affected; read the skip reason before treating a local skip as a pass.

### Non-JS packages

| Package             | Purpose                      | Command                                                                              |
| -------------------- | ------------------------------ | ---------------------------------------------------------------------------------------- |
| `dependency-update` | Install dev deps              | `make install` → `pip install -e '.[dev]'`                                              |
| `dependency-update` | Run all tests                 | `make test` → `python -m pytest`                                                        |
| `dependency-update` | Layer 1 only (unit)           | `make test-unit` → `python -m pytest -m unit`                                           |
| `dependency-update` | Layer 2 only (component)      | `make test-component` → `python -m pytest -m component`                                 |
| `dependency-update` | Lint / format / typecheck     | `make lint` (`ruff check .`) / `make format-check` (`ruff format --check .`) / `make typecheck` (`mypy .`) |
| `dependency-update` | Coverage                      | `make test-cov` → `python -m pytest --cov --cov-report=term-missing`                     |
| `dependency-update` | Audit                         | `make audit` → `pip-audit . --strict`                                                    |
| `dependency-update` | **Aggregate gate**            | `make validate` → lint + format-check + typecheck + test-cov + audit (fail-fast)          |
| `security-analyst`  | All of the above              | Identical `Makefile` targets (`make test`, `test-unit`, `test-component`, `lint`, `format-check`, `typecheck`, `test-cov`, `audit`, `validate`) run from `agents/security-analyst/app/securityAnalyst/` |
| `code-review`       | All of the above              | Same targets run from `agents/code-review/app/codeReview/`, with `test-integration` (`python -m pytest -m integration`) in place of `test-component`; `make audit` is plain `pip-audit . --strict` (no exception) |
| `security-analyst`  | Audit                         | `make audit` → `pip-audit . --strict`, no ignored vulnerabilities. `semgrep` is installed in its own venv in the Dockerfile, not in `pyproject.toml`, so its exact `mcp`/`opentelemetry-api` pins stay out of the audited tree (#360). `tests/unit/test_semgrep_isolation.py` pins this |
| `bug-fix`           | All of the above              | Identical `Makefile` targets run from `agents/bug-fix/app/bugFix/`; `make audit` → `pip-audit . --strict` |
| `bug-fix`           | Image (Layer 2, Docker)       | `make image` → `docker build --platform linux/arm64 -t bug-fix:local .`; `make image-smoke` → build, then `scripts/image-smoke.sh` (privilege checks under `--security-opt no-new-privileges` to emulate AgentCore; toolchain versions incl. pinned `claude`/`srt`; the D-110 root wrapper and `setpriv` drop: default user root, no `sudo`, uid/gid 10002 with no groups, no capabilities and `NoNewPrivs` 1, no way back to root, root `/proc/<pid>/environ`/`mem` unreadable, `fixer_exec.py` env and root refusal, `Sandbox().sweep()`; `localhost` through nss-myhostname, `127.0.0.1` first, with an empty read-only `/etc/hosts` mounted (D-111); dir owners; managed-policy and `srt-settings.json` ownership; S-189: git `--attr-source`, `safe_git` end to end as root under `no_new_privs`, fixer-owned materialized files, planted hooks never run in the wrapper's capture, `/work/wrapper/repo/.git/config` unreadable as `fixer`; S-189 fix round: `fs.protected_hardlinks` and `fs.protected_symlinks` are 1, the image's tar is GNU tar, the clone's `fsckObjects` refuses a symlink-plus-directory tree, and with fsck off `materialize` writes nothing through the link; S-190: `main.py`, the image `CMD`, imports with the image's interpreter and dependencies, its steps are `preflight` … `fix`, and the fix loop is off by default; S-190 fix round 2: under the image's own server (`main.serve`, uvicorn, as PID 1) the SIGTERM backstop sits on uvicorn's handler, fails a registered run once, and the process exits 143 although a non-daemon thread still runs). Not part of `validate`: it needs Docker |
| `agentcore-cdk-app` | Run test / build / format     | `pnpm test` (→ `jest`) / `pnpm run build` (→ `tsc`) / `pnpm run format:check` (from its own package dir) |

### Repo-root aggregate (`Makefile`)

The repo-root `Makefile` runs both branches: `make install|lint|format-check|typecheck|test|audit|validate`
each fan out to a `-py` target (loops `make -C <dir>` over every agent package dir in `AGENT_DIRS`, fail-fast)
and a `-js` target (delegates via `pnpm --filter panel run ...`), and the
aggregate fails if either branch fails. `make validate` = `validate-py` +
`validate-js`.

### Gate reachability

- **Aggregate test command:** `make test` (repo root) reaches `dependency-update`, `security-analyst`, `code-review`, and `bug-fix` (Python) and `panel` (JS/TS, all three Vitest projects). It does not reach `agentcore-cdk-app` (tested via its own `pnpm test`, not folded into the root aggregate).
- **CI gate:** `.github/workflows/ci.yml` runs two jobs on every push/PR to `main` and to `integration/**` branches: `python-quality` (one entry per agent — `dependency-update`, `security-analyst`, `code-review`, `bug-fix` — on a 3.13 + 3.14 matrix — lint → format-check → typecheck → `pytest --cov` → `make audit`, so each agent's Makefile is the single source of its `pip-audit` flags; the `bug-fix` legs also install pnpm 10.11.0 with `pnpm/action-setup`, so its real `pnpm install --frozen-lockfile` test runs instead of skipping, DF-189-09) and `panel-quality` (Node 26, asserted by a `node -v` step — boots the Supabase stack with `REQUIRE_LOCAL_DB=1`, lint → format:check → typecheck → the S-122 auth-gate parser test + shellcheck → `test:coverage` (incl. gated Layer 2.5) → the two S-229 bundle scans (secret, then graph-split) → Playwright E2E → Playwright report upload → audit). Neither job has a `paths:` filter excluding its package.
- **Deploy gate:** none. `panel` deploys to Fly.io as a documented operator runbook (`docs/tech.md` §13, `docs/runbooks/panel-deployment.md`); `dependency-update`, `security-analyst`, and `bug-fix` deploy via the AgentCore CLI/CDK (`bug-fix` since S-181, `docs/runbooks/bug-fix-agent.md`); `code-review` deploys via the AgentCore CLI/CDK since S-214 (`docs/runbooks/code-review-deployment.md`). None invokes the aggregate gate automatically.

## Coverage

### Thresholds and baseline policy

- **`security-analyst`:** pytest-cov, branch coverage on, `fail_under = 90` enforced by `make test-cov`/`make validate` and CI (set at PRD close, 2026-09-17, after porting the sibling's `credentials`/`signal_backstop`/`scrubber` tests; measured 97%, 712 tests). `main.py` and `agent_reporter.py` are coverage-omitted as in the sibling.
- **`code-review`:** pytest-cov, branch coverage on, `fail_under = 90` enforced by `make test-cov`/`make validate` and CI from the scaffold story (S-204). Only `agent_reporter.py` (vendored, byte-identical to the sibling) is coverage-omitted; `main.py` is measured. Baseline at S-204: **98%** (356 tests, 2 skipped until `agentcore.json` lands with S-214). Wave A PRD-level gate (2026-10-23, `integration/code-review-agent` @ `9e1d73e` plus `tests/integration/test_cross_story_joins.py`): **99.51%** (4,104 statements, 1,154 branches; 3,115 passed, 2 skipped, 2 strict xfails pinning QA-PRD-01/02). After the Wave A QA fix (`fix/S-213-wave-a-qa`): **99.64%**, 3,160 passed, 2 skipped, 0 xfails; every module 100% except `pipeline.py` 97% and `main.py` 98% (defensive failure-path branches). Detail: `workstream/coverage-report-prd-code-review-agent.md`. After #463/#464 (2026-11-15, D-68/D-69): **99.68%**, 3,501 passed, 0 skipped (the two `agentcore.json` checks run since S-214 merged). v1.7 PRD-level gate (2026-11-25, `integration/code-review-anthropic-model` @ `fe596fd`, S-216 #480 + S-217 #481, Anthropic Messages API replaces Bedrock): **99.48%** (4,648 statements, 1,322 branches; 3,527 passed, 0 skipped, 0 xfails); every module 100% except `findings_schema.py` 99%, `main.py` 98%, `model_adapter.py` 98% and `pipeline.py` 98%. The small net test-count change (3,501 → 3,527) reflects the retired `test_bedrock_adapter.py`, `test_bedrock_hostile.py` and `test_properties_bedrock.py` being replaced by their `model_adapter`/`test_properties_model.py` ports, not a small delivery. Local run on CPython 3.14.9 only (no 3.13 interpreter on the QA host; CI runs both). `agents/code-review/agentcore/cdk`: 22 jest tests (2 suites), no coverage provider.
- **`bug-fix`:** pytest-cov, branch coverage on, `fail_under = 90` enforced by `make test-cov`/`make validate` and CI from the first story (S-180 measured 97%). Only `agent_reporter.py` (vendored) is coverage-omitted; `main.py` is measured. #471 (per-repo Node selection): **98%** (4,607 statements, 1,222 branches; 3,350 passed, 1 skipped, 5 strict xfails); `node.py` 99%, its one miss is an unreachable comparator-regex branch.
- **`dependency-update`:** pytest-cov 7.1.0, branch coverage on, config in `pyproject.toml`. No hard `fail_under` floor yet — coverage is measured and reported on every `make test-cov`/`make validate` run. Baseline: high (~90%+) on the implemented pipeline modules; `credentials.py` **100%** (as of #106/#108/#109); `main.py` and `agent_reporter.py` remain coverage-excluded/untested (see gap table in `docs/tech.md` §11/§18 and the archived per-issue fidelity reports for the full per-module figures).
- **`panel`:** `@vitest/coverage-v8` is configured (`vitest.config.ts` declares the provider; `test:coverage` is a real, runnable script) and reachable from CI (`panel-quality` job runs `test:coverage`, not just `test`). **No repo-level numeric coverage baseline has been recorded for `panel` as a whole** — individual stories have recorded per-module coverage figures in their own fidelity reports (see `workstream/fidelity-report-S-*.md`), but no aggregate `panel`-wide percentage has been captured and committed here. This is a tracked gap, not a `SKIPPED` provider situation — the tooling exists and runs; only the aggregate number has never been pulled and recorded in this file.
- **`agentcore-cdk-app`:** no coverage tooling configured (out of scope — IaC synth smoke test only).

### Ground-truth run (2026-09-15, PRD-scope rollup for the "UI Depth" batch, S-142–S-148)

`pnpm --filter panel run validate` executed live against a real local Supabase
stack (Node 22.23.2, pnpm 10.11.0, `REQUIRE_LOCAL_DB=1`): lint/format:check/
typecheck/audit PASS; `test` — **100 test files passed, 1 skipped (101 total);
1205 tests passed, 4 skipped (1209 total)**. Every `tests/integration/*`
file printed its local-Postgres-reachable line and ran for real, including the
Layer 2.5 files this batch added/extended: `filtered-runs.test.ts` (14 tests,
S-143/S-144/S-146), `repository-mutations.test.ts` (15 tests, S-147/S-148),
and `pull-request-artifacts.test.ts` (6 tests, S-144). The 4 skips are all in
`tests/unit/bundle-secrets.test.ts`, gated behind `RUN_BUNDLE_SECRET_TEST=1`
(pre-existing, CI-only, unrelated to this batch). Full detail:
`workstream/archive/coverage-report-prd-agent-fleet-panel-v3-ui-depth.md`.

**Known gap carried forward from that rollup, not fixed here (routed to
`product-engineer`/`developer`):** `workstream/test-plan-prd-agent-fleet-panel-v3-ui-depth.md`
§3 specified 11 new E2E scenarios (E2E-1…E2E-11, four new spec files) for this
batch; `panel/tests/e2e/` contains only the pre-existing specs
(`auth`, `density`, `edge-cases`, `invoke`, `live-tail`, `stale-and-artifact`) —
0 of the 11 planned scenarios were added. Layer 1/2/2.5 coverage for the batch
is strong (see above); the E2E layer for this batch's new screens (`/runs`,
`/repositories`, the run-detail steps panel filter, the run-history filter
bar) is a real, named gap against the pre-implementation test plan, not a
silent one.

### When coverage cannot be measured

If no coverage provider is configured for a package, the gate reports
`SKIPPED(<reason>)` — never a pass — and structural gap analysis runs instead.
Absence of tooling is never reported as absence of gaps.

## Fixtures and Mocking

**`dependency-update`.** Test doubles use `unittest.mock`/`pytest-mock`,
patched at the module boundary (`credentials.boto3`, `credentials.requests`,
`credentials.jwt`). `tests/conftest.py` centralizes temp-dir project fixtures
and auto-applies `unit`/`component` markers by directory. `tests/fixtures/`
remains empty (`.gitkeep` only) — no recorded API payloads yet.

**`code-review`.** `GitHubClient` takes an injected transport: tests use
`tests/helpers/github_stub.py` (`StubTransport`, which records every call and
answers from a route table) and the recorded fixtures under
`tests/fixtures/github/<sample>/` (`routes.json` plus GitHub-shaped bodies,
loaded with `load_fixture("sample-pr")` or `load_fixture("issue-315")`; no real tokens, accounts, or SHAs).
Fidelity-report inputs for the Layer 1 verifier parser (S-208) live in
`tests/fixtures/reports/` (a byte copy of `workstream/fidelity-report-S-170.md`
plus synthetic AC-7, no-heading, numbered-heading, empty, and bullet-list
reports, described in that directory's `README.md`) and are loaded with
`tests/helpers/reports.py::report_text(<file name>)`, which decodes the bytes so
line endings are exactly the ones on disk.
The budget and prompt tests (S-209) build the readers' outputs directly with
`tests/helpers/prompt_inputs.py` (`inputs()`, `diff_ctx()`, `issue()`,
`candidate()`, and friends; no GitHub) and read a rendered prompt back with
`parse_blocks(user, nonce)`, an independent splitter on the run's nonce that
fails on an unclosed block or a stray end marker. Inject `nonce=` (16 lowercase
hex) and, for forced collisions, `nonce_factory=`; never assert on a random
nonce. `tests/integration/test_prompt_sample_pr.py::render_sample_prompt()`
renders the `sample-pr` prompt with a fixed nonce through the real readers.
The Anthropic API is never called (S-216, v1.8):
`tests/fixtures/anthropic_fake.py::FakeAnthropic` stands in for
`anthropic.Anthropic` on the two surfaces the adapter uses,
`messages.count_tokens` and `beta.messages.stream`. It records a deep copy of
every call in order (`events`, `count_requests`, `stream_requests`) and whether
each stream was exited, answers from a stream script (real `BetaMessage`
objects built by `message`/`review_message`, `loose_message` for malformed
shapes, the SDK's own error classes built over an `httpx2.Response` by
`rate_limited`, `prompt_too_long`, `auth_error`, ..., `MidStream(exc)` for an
error after the stream opened, or callables) and a count script, and fails on
a stream call past the end of its script. `tests/helpers/model_run.py::run()`
drives `model_adapter.review` with a counter nonce factory, a stepping `Clock`,
and a `Recorder` for `warn` events and sink prompts; it passes the fake as
`client=`, or, with `client_factory=`, exercises the per-call client sizing
production uses. `FakeAnthropic` bypasses the SDK's HTTP layer, so
`tests/unit/test_model_adapter_sdk.py` (CT-15) runs the real SDK through
`model_adapter.make_client` with only the transport replaced by
`httpx2.MockTransport` (the pinned SDK is built on `httpx2`, not `httpx`): SDK
retries and `retry-after-ms`, the 400 body, headers, and SSE assembly. No
socket is opened. `tests/unit/test_anthropic_fake_contract.py` (CT-14) pins the
fake's keywords to the SDK's parameter names. The context-selection call is a
`beta.messages.stream` call too (S-217, #481): its unit tests
(`tests/unit/test_selection.py`, `test_selection_hostile.py`, RT-22 seed
481002) script a `FakeAnthropic` behind a recording client factory, and the L2
harness holds a second `FakeAnthropic` as `selection_fake`, returned by the
`selection_factory` dep, so the selection's requests, tokens and errors stay
apart from the review's. No Bedrock fake remains. The params bounds property is
RT-21 (seed 481001, `tests/unit/test_properties_params.py`).
The validation and verdict tests (S-211) need no fake: `validate.validate` is pure, so they pass a `changed_ranges` mapping and `context.verifier.Candidate` tuples directly, and `validate_result` takes any object with `findings` and `context.shown_candidates`/`dropped_candidates` (a `SimpleNamespace` in tests) plus a real `DiffContext`. The comment renderer tests (S-212) build `Validation`, `ContextData`, `DiffContext` and `VerifierContext` directly with `tests/helpers/render_inputs.py` (`finding()`, `status()`, `context_data()`, and the `blocking_fixture()`/`clear_fixture()` snapshot inputs). Snapshots are plain files in `tests/unit/__snapshots__/` compared byte for byte (no snapshot library); after an intended layout change, regenerate them with `UPDATE_SNAPSHOTS=1` and review the diff, which is part of the PR review. `test_neutralize_hostile_body_renders_as_inert_markdown` parses a hostile body with `markdown-it-py`, a transitive dev dependency (through `pip-audit`), and is skipped with `pytest.importorskip` if it is absent. `tests/unit/test_render_hostile.py` (qa-engineer, S-212 gate) attacks the comment guarantees against GitHub's renderer rather than CommonMark: a line-start allowlist proves no content begins a line, and a `markdown-it-py` token walk applies GitHub's mention, issue-reference and autolink filters to text nodes only. Every wall-clock bound in the `code-review` linear-time tests goes through `tests/helpers/perf.py::perf_bound`, which multiplies it by `PERF_BOUND_SCALE` (default 5 when `CI` is set, 1 locally); the inputs are sized so a quadratic implementation misses the scaled bound by orders of magnitude. Its tactics use seeds 414002–414004 (`tactic_seed(414, 2..4)`). The renderer defects QA pinned there (QA-212-D1–D3) are fixed and their `xfail(strict=True)` markers removed; 0 xfails remain. The pipeline tests (S-213: `tests/unit/test_outcomes.py`, `tests/unit/test_deadline.py`, `tests/integration/test_pipeline_e2e.py`, `test_pipeline_prompt_capture.py`, `test_pipeline_edges.py`, plus `test_cross_story_joins.py` and `tests/unit/test_scrub_invisible.py` from the Wave A PRD-level gate) drive `main.invoke` end to end with `tests/helpers/pipeline_run.py::Harness`: a `ReporterSink` replacing only the vendored reporter's HTTP layer, the recorded `StubTransport` shared by every `GitHubClient` the pipeline builds, `FakeAnthropic` behind a recording client factory (the production `client_factory` path; `FakeConverse` until S-216), a `ManualClock`, a list as the prompt sink, and a heartbeat spy, all injected through a monkeypatched `main.pipeline_deps`. `set_pull`, `set_files`, `set_content` and `set_issue` add routes rather than editing the fixture files. The error-code property uses seed 415001 (`tactic_seed(415, 1)`). Two deliberate exceptions: the cases that test the real-time deadline bound (`bounded`, a stuck phase, heartbeat chunks) use short real sleeps (at most 1 s), the only exception to the no-sleep rule that follows; and `test_sigterm_during_post_is_recorded_by_the_backstop` sends a real SIGTERM to the pytest process with the real backstop installed and `signal.raise_signal` patched to raise instead of exiting, restoring the previous handler afterwards. `tests/integration/test_pipeline_hostile.py` (qa-engineer, S-213 gate) attacks the pipeline guarantees on the same harness: an exception (no `.code`, secret-bearing `str`/`repr`, unprintable, `KeyboardInterrupt`, `SystemExit`) injected at every step and sub-call, inside the failure path and after the review `POST`; the deadline at every step including mid-`POST`; workers abandoned at the deadline (proved by recording, inside the worker, what had been written when it unblocked, since `asyncio.run` joins the executor); heartbeats in each long phase; and a real SIGTERM at every step under the same patched backstop. Its invariants (one terminal write, a §13 code, every §5.3 key, at most one review comment and one failure comment, no edit, refs pinned to the captured head or merge base, no secret in any output) run on every case and in a seeded fault property, seed 415002 (`tactic_seed(415, 2)`). Its real sleeps are at most 0.4 s. Pipeline defects are pinned there with `pytest.mark.xfail(strict=True)` and a reproducer (QA-213-01 to QA-213-07), under the same rule as QA-212. All seven are fixed and 0 xfails remain; the post-phase timeouts (QA residual 2) are pinned in `tests/unit/test_deadline.py`. Retry waits and clocks are injected, so no test sleeps. Property tactics use
the seeded `tests/helpers/prng.py` (`Tactic.from_env(<issue> x 1000 + k, n)`,
replayable with `PRNG_SEED`/`PRNG_ITER`). `credentials.boto3`/`requests`/`jwt`
are patched at the module boundary as in the siblings. Because `StubTransport`
sees the URL the client hands over, not the one `requests` sends, the guard's
wire-level checks (`tests/unit/test_github_client_guard_hardening.py`) drive the
client through a real `requests.Session` with a capturing adapter mounted for
`http://`/`https://` and `trust_env = False`, and assert on the
`PreparedRequest`; no socket is opened. A known defect pinned by a test is
marked `xfail(strict=True)` with the defect in `reason`, so the fix turns it red
and the marker is removed in the same change.
Hostile-input suites for repository-controlled text (S-208:
`tests/unit/test_verifier_hostile.py`, `tests/unit/test_repo_conventions_hostile.py`;
S-209: `tests/unit/test_prompt.py::test_hostile_content_builds_quickly` and
`tests/unit/test_prompt_hostile.py::test_megabyte_hostile_inputs_build_in_linear_time`;
`bug-fix` #471: `tests/unit/test_node_hostile.py`, megabyte `engines.node` and
`.nvmrc` inputs)
are the one sanctioned Layer 1 use of `time.perf_counter`: a regex-cost or
quadratic-scan test may assert an elapsed bound on a 100k+ line input. The bound
must hold with at least 3x margin under `make test-cov` (coverage tracing), and
the input must be large enough that a quadratic implementation misses the bound
by an order of magnitude, so the test cannot flake either way.
The S-209 completion-gate suites `tests/unit/test_budget_hostile.py` (budget
invariant at and around `I + D`, the 20,000 minimum at every reader's contract
maximum, multi-byte/CR/CRLF/empty text, `include_full_files=False`; property
tactic `tactic_seed(411, 3)`) and `tests/unit/test_prompt_hostile.py` (the real
nonce forged through every `ContextInputs` field, near-miss markers, hostile
paths under `str.splitlines`, the retry loop, failure paths and the sink,
`rubric.md` from a copied package dir run with `python -I`, schema key order;
property tactic `tactic_seed(411, 4)`) build on the same helpers.

**`bug-fix`.** GitHub REST is faked at the `requests.Session` boundary by
`tests/component/fake_github.py` (see the Packages row). Property tactics run
at the test plan's budgets in the default profile, with no Hypothesis profile
switch: RT-02 (`tests/unit/test_markers_property.py`) at 1000 examples per
property, RT-12 (`tests/unit/test_neutralize_property.py`) at 2000 examples
with inputs of 0–20,000 characters (long inputs repeat drawn pieces and are
cut at 20,000, which avoids Hypothesis' buffer limit), RT-15 at 1000 (disposition
and refusal bodies), and RT-13 (`tests/component/test_label_invariance.py`) at
200, and RT-07 (`tests/component/test_claim_state_machine.py`, S-190) at 200
walks of 30 steps, a `hypothesis.stateful` machine over the claim, race, PR
and disposition states through `main.wire_claim()`. Its kill and SIGTERM
rules act one time in four so walks reach the race and the PR. Two shapes
the spec doesn't yet rule out are strict `xfail`s next to it (DF-32, and the
S-190 finding that a run can own the issue while another run's agent PR is
open), so a fix turns them into a failing `xfail` to remove. The shared GitHub client's retry waits never sleep in tests: an autouse
fixture in `tests/conftest.py` replaces `github_client._sleep` and
`github_client._monotonic` with one `FakeClock` that a wait advances, so the
per-operation wait budget (120 s) runs for real with no real sleep. The tests
that assert the waits or the budget pass their own `sleep` and `clock`
(`tests.conftest.FakeClock`). `fake_github.py` records the `allow_redirects`
each request sent and can answer a 3xx (`redirect()`); the `v_runs` double
records it too. CT-34's agent side (claims resolved by
`v_runs.effective_status`: active, terminal, missing, unknown) runs against the
PostgREST double in `tests/component/test_refusal.py`; the real-database read
at L2.5 is not covered yet.
Raising them added about 13 s to `make test` (S-186 fix round, DF-186-03;
the whole local suite went from 43 s to 60 s with that round's other tests), so
a profile is only worth adding if that grows past about 60 s.
`test_neutralize.py::test_a_long_glued_chain_is_linear_not_quadratic` is a
sanctioned `time.perf_counter` bound (2 s on a 65,536-character chain that
took 14 s when quadratic). The SIGTERM-backstop tests in
`tests/component/test_s186_security_negative.py` send a real SIGTERM to the
pytest process with `signal.raise_signal` patched and the previous handler
restored, so the handler runs on the suspended main thread as in production.
The S-190 orchestration tests (`tests/component/test_main.py`) instead call
`signal_backstop.handle_termination()` with the getters `main` installed, from
inside the running step (a sandbox answer or a GitHub-double hook), then raise
a `BaseException` as the dying process would; `main.execute()` catches only
`Exception`, so nothing after the signal runs. For that, the `world` fixture
replaces `main.install_termination_backstop` with a recorder of the getters
(unit isolation). The real install path is covered too (S-190 fix round 2):
`World(real_backstop=True)` keeps the real installer;
`tests/component/test_s190_run_ownership.py` runs the handler on the main
thread while the worker runs, including through the SDK's own
`BedrockAgentCoreApp._async_gen_to_sync_gen` bridge (the entrypoint on the
`agentcore-worker-loop` thread); and
`tests/component/test_s190_fix_round2.py::TestUnderUvicorn` starts the real
server (`main.serve`) in a subprocess, sends it SIGTERM, and checks one
terminal write and a SIGTERM exit. That file also covers the busy `/ping`
while the worker runs, the run deadline (`RUNTIME_TIMEOUT`: between steps,
after a confirmed claim, a worker stuck in a step), the stop flag on
`SystemExit`/`KeyboardInterrupt`, and the reporter write lock (a control test
shows the vendored reporter alone lets writers overlap). Its waits are real
and short (at most 0.3 s per step, a 0.1 s overdue slack patched in).
The stream-close tests (`TestQAStreamClosedMidRun`) close the `invoke`
generator with `aclose()` after the first heartbeat, or cancel the task
consuming it, during a slow install. `asyncio.run` joins the default executor
on exit, and with it `main.RunWorker`'s thread, so the asserts see the worker's
own terminal row.
Strict `xfail`s in the `bug-fix` suite, by status (S-190 fix rounds 1 and 2):

- **Fixed, marker removed:** QA-190-01 (a closed or cancelled stream ended the
  run `failed`/`GeneratorExit` or `CancelledError` with a traceback; now the
  worker reports its real outcome), QA-190-02 (a non-UUID `run_id` ended
  `UNHANDLED_ERROR`; now `failed`/`INVALID_PAYLOAD` at preflight with no GitHub
  call), QA-190-03 (an `UNHANDLED_ERROR` summary named the exception type
  twice). S-190 fix round 2, in `tests/component/test_s190_run_ownership.py`:
  the SIGTERM backstop under the SDK bridge (it was never installed in
  production: `signal.signal` raised off the main thread and the error was
  swallowed; now one handler is installed on the main thread and resolves the
  live run through a registry), a SIGTERM inside the worker's terminal write
  (zero terminal rows; now the handler waits on the run's write lock), and a
  relay failure mid-run (the entrypoint wrote `UNHANDLED_ERROR`; now it only
  logs and the worker writes the row). The terminal-write test's in-flight
  PATCH now lands by itself after 0.5 s: QA's draft held it until after the
  handler returned, which a handler that waits for the write can only meet
  with a second terminal write.
- **Still open, pinned:** DF-32 (`test_claim_state_machine.py::TestUnansweredEyes::test_a_race_loser_with_its_own_trigger_gets_an_answer`,
  a race loser's own 👀 gets no answer); DF-190-01 / RT-07
  (`TestOwnedWhileAPrIsOpen::test_a_claim_after_another_runs_pr_does_not_win`,
  a late claim can win while another run's Draft PR is open, so two Draft PRs
  are possible in Wave B; waits on a spec §8.6 decision and S-194); the S-182
  QA gap in `tests/unit/test_sandbox.py::TestNsswitchActionBlocks` (three
  cases: a spaced or multi-action `[..=return]` nsswitch block isn't
  detected).
  `tests/unit/test_agentcore_config.py::TestRuntime::test_probe_flag_is_never_committed`
  is a conditional strict `xfail` that applies only while `ALLOW_PROBE` is
  committed (the S-182 spike window); it is inactive today.

**`panel`.** Component tests (jsdom) mock external providers (Supabase client,
`EventSource`, fetch) at the module boundary; integration tests use a real
local Postgres with no mocked data layer. `tests/stubs/server-only.ts`
neutralizes the `server-only` import guard for unit-testing server modules
under Node (the real guard still fires in `next build`). E2E stubs AgentCore
only at the HTTP boundary (`tests/e2e/fixtures/agentcore-stub.ts`), and GitHub and
Secrets Manager only at theirs (`tests/e2e/github-stub.ts`, S-229), never the
database.

### Rules

- Shared fixtures and helpers live in one place per package. Duplicating a token builder or a client mock across test files is a defect.
- A test double must not reimplement the logic it stands in for.
- Stubbed globals are restored after each test.
- Placeholder assertions such as `expect(true)` are prohibited.

## Security-Negative Tests

Required for every authentication and authorization code path.

**`dependency-update` — `credentials.py` (GitHub App RS256 JWT + Supabase key resolution).**
The client-side transport/secret-store failure classification is covered and
**100%** (`SUPABASE_UNREACHABLE`/`GITHUB_UNREACHABLE`/`SUPABASE_KEY_UNAVAILABLE`/
`PEM_UNAVAILABLE`, #106/#108/#109). The server-side *rejection* cases (invalid
signature, expired credential, wrong issuer/audience, tampered claims) remain a
**GAP** — GitHub's token endpoint is mocked, so no test proves a bad assertion
is refused. Cross-tenant access is filtered by `github_org_slug` in
`_get_installation` (tested for the empty-result path) but the agent
authenticates with the **service-role key, which bypasses RLS** (accepted risk,
`docs/tech.md` §5/§8) — there is no policy layer to test denial
against.

**`panel` — auth release gate (S-122, replacing the S-115 privacy gate).**
`panel/scripts/panel-auth-check.mjs` is unit-tested (`tests/unit/panel-auth-check.test.ts`,
30 tests) with all five exported decision functions at 100% coverage: a
protected UI path served 200, an SSE path served 200, a successful signup
(AC17), and a missing auth env-var name all make the verdict fail;
non-array/garbage input, a network error/timeout, a non-`/login` redirect, and
empty input all fail closed. The CLI exit-code contract
(`tests/unit/panel-auth-check-cli.test.ts`, 4 tests) proves the process-level
"gate observed failing" behavior end to end. CI runs both the parser suite by
name and `shellcheck` on the wrapper script independently of the broader
suite. RLS is asserted deny-all for the anon role in
`tests/integration/rls-deny-all.test.ts` against the real local Postgres.

**`panel` — tower ingest endpoint (S-223, `POST /api/tower/ingest`).**
The bearer-token path is covered at three layers. Layer 1
(`tests/unit/tower-ingest.test.ts`, `tests/unit/tower-ingest-route.test.ts`)
drives the pipeline and the route with the database replaced at the query
boundary: the six 401 variants (missing, malformed, lowercase scheme, unknown
id, revoked, wrong secret) return byte-identical bodies and never read the
body stream; a malformed header creates no database client; the check order
token, size, JSON, repository, contract is asserted call by call; a
repository removed mid-request answers the fixed 401 on every path; and no
response or captured output (console and both process streams) carries the
token, the secret, the header or a body string. The route policy
(`tests/unit/auth-route-policy.test.ts`) and the proxy
(`tests/component/proxy-gate.test.ts`) prove only the exact ingest path skips
the session gate. Layer 2.5 (`tests/integration/tower-ingest.test.ts`, CI)
repeats each refusal against real Postgres, including the cross-repository
403, the 413 cap, rotation and removal, and asserts that no refusal writes
tower data.

**`panel` — tower read endpoints (S-225, `GET /api/tower/repositories/**`).**
The read side is session-gated and refuses a tower token: the proxy suite
(`tests/component/proxy-gate.test.ts`, TC-225-20) asserts 401 JSON on both
read paths with no cookie and with only a tower bearer token, before any
handler runs. Layer 1 (`tests/unit/tower-read.test.ts`) asserts that a bad
`scope` or `show_hidden` is 400 before any read, that a database failure is a
fixed 500 body whose log line carries only the error's name, and that token
totals, models, lanes and a cell's branch never appear in a body (CT-R-06).
Layer 2.5 (`tests/integration/tower-read.test.ts`, CI) serves untrusted
pushed strings (a `javascript:` URL, a `<script>` title) back as plain text
(SN-11), and `tests/integration/definer-grants.test.ts` keeps
`public.tower_read_context` executable by `service_role` only.

## Harness defects to track

1. **Local/CI Node major-version mismatch (`panel`).** `panel/package.json` declares `engines.node: ">=24 <27"`; an ambient Node outside that range (e.g. 26) makes `pnpm install --frozen-lockfile` hard-fail with `ERR_PNPM_UNSUPPORTED_ENGINE` before any test can run — reproduced live during the 2026-09-15 PRD rollup. Expected state: a repo-root `.nvmrc`/Volta/mise pin, or a pre-flight check, so an ad-hoc contributor shell does not silently fail on the `panel` workspace.
2. **`dependency-update` — `main.py` and `agent_reporter.py` remain untested/coverage-excluded.** See `docs/tech.md` §11/§18 for the ranked gap detail; unchanged by this pass.
3. **`dependency-update` — security-negative server-side rejection cases remain a gap** (see above); unchanged by this pass.
4. **`security-analyst` — mocked-subprocess tests cannot see real scanner output shapes.** Eight defects shipped through a green suite and were caught only by real AgentCore invocations during S-141 (wrong CodeQL `--language` id, `/dev/stdout` data loss for CodeQL SARIF and Gitleaks reports, empty/missing-key outputs from Gitleaks/Trivy, absolute vs relative `file_path`, `CWE-079` vs `CWE-79`). Recommended follow-up (from the PRD-close QA rollup): an opt-in `tests/smoke/` layer marked `real_binaries`, run in CI inside the built Docker image against a checked-in fixture repo, asserting per runner that the output file materializes, ≥1 normalized finding has `severity`/`cwe` populated, and `file_path` is repo-relative — plus a clean-repo case per runner. Est. ~200 lines of tests + ~40 lines of CI; would have caught 7 of the 8.
4. **`panel` — 0/11 planned E2E scenarios for the S-142–S-148 batch were delivered** against `workstream/test-plan-prd-agent-fleet-panel-v3-ui-depth.md` §3 (see Coverage § above). Routed to `product-engineer`/`developer`, not fixed here.
5. **`panel` — no aggregate `panel`-wide numeric coverage baseline has been recorded in this file.** Per-story figures exist in individual fidelity reports; a consolidated number has never been pulled and committed here.
6. **`agentcore-cdk-app` is not reached by the repo-root aggregate `test`/`validate` targets.** Tested via its own `pnpm test`; low priority (single synth smoke test, IaC-only). _Update 2026-11-25 (code-review v1.7 PRD gate): the "low priority" rating no longer holds — see defect 9._
7. **Story PRs into an integration branch get no CI (`code-review`, any planner run).** `.github/workflows/ci.yml` triggers on `push` to `main` and `pull_request` to `main` only, so story PRs that target `integration/<feature>` (for example S-204–S-213 into `integration/code-review-agent`) never run the `python-quality` job; their gates are local runs only, and CI first sees the code on the consolidated PR to `main`. Expected state: `pull_request` also matches `integration/**` (or the planner records that CI is deferred to the consolidated PR). Found at the code-review Wave A PRD-level gate (2026-10-23). _Resolved: `.github/workflows/ci.yml` lines 5 and 7 now trigger `push` and `pull_request` on `[main, "integration/**"]` (confirmed 2026-11-25 at the code-review v1.7 PRD gate)._
8. **The root Python aggregate is fail-fast in `AGENT_DIRS` order.** `make test-py`/`validate-py` stop at the first failing package, and `code-review` is last, so a sibling failure (the pre-existing `security-analyst` audit CVE, S-204 D8) or a missing sibling venv means root `make validate` never reaches `code-review`. CI is not affected (one matrix job per agent, `fail-fast: false`). Expected state: the loop runs every package and fails at the end, or the report records which packages were not reached.
9. **CI does not run any `agents/*/agentcore/cdk` jest suite.** There are four CDK packages (`bug-fix`, `code-review`, `dependency-update`, `security-analyst`) and `.github/workflows/ci.yml` has no job that runs any of them (no `cdk`/`jest` reference). For `code-review` this suite is no longer a synth smoke test: `agents/code-review/agentcore/cdk/test/code-review-runtime.test.ts` carries 22 tests including the SN-16 IAM security-negatives (no `bedrock:` action anywhere in the synthesized template, the secret read limited to three exact ARNs, CT-21, TC-217-21…24), so those guarantees are gated by local runs only. The Packages row for `agentcore-cdk-app` names only `agents/dependency-update/agentcore/cdk/` and `pnpm test`; `agents/code-review/agentcore/cdk` ships a `package-lock.json` and runs under `npm test`. Expected state: a CI job matrixed over the four `agents/*/agentcore/cdk` directories, each running its own install and test command, triggered on `main` and `integration/**` like `python-quality` and `panel-quality`; and the Packages row lists every CDK package with its actual package manager. Found at the code-review v1.7 PRD-level gate (2026-11-25).
10. **`panel` — a local `pnpm test:e2e` needs the Supabase variables exported first.** `panel/playwright.config.ts` says that locally `global-setup.ts` resolves the stack's values and the spawned server inherits them. It does not on Playwright 1.64.1: the `webServer` process (`next build && next start`) does not receive them, and `/login` fails with `AuthConfigError: NEXT_PUBLIC_SUPABASE_URL is not set` (reproduced 2026-12-26 UTC; the auth setup project times out and nothing else runs). Exporting `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from `supabase status -o env` first, as the CI job does, works. CI is not affected. Expected state: the config resolves the local values itself at load (it can call `resolveLocalSupabaseEnv()`), or the config comment and this file state that the export is required locally.
