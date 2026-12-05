# ADR-017: GitHub API origin loopback override (tech.md 1.80, spec 1.7)

## Status

Accepted. Records decision D-44 of the repo-knowledge-views PRD (accepted by Llipe on 2026-12-04) and its documentation in `docs/tech.md` 1.80 and `workstream/specification-prd-repo-knowledge-views.md` 1.7. It amends no earlier ADR: none of ADR-001 to ADR-016 states that the GitHub API origin is fixed.

## Context

The panel calls GitHub in two places. The App installation token mint in `panel/lib/github/app-token.ts` (D-24) and every knowledge read through `panel/lib/github/client.ts` (D-25) both used the constant `https://api.github.com`. The S-229 E2E suite needs the panel server under test to reach a local GitHub stub on port 54391 (DF-35). The server runs under `next start`, so a `NODE_ENV` guard cannot separate the test server from production.

The origin sits on the path that carries the App JWT and installation tokens. A configuration value that can move that origin to another host would send credentials off-host, so any override must be narrow enough that it cannot do so.

## Decision

- `githubApiOrigin()` in `panel/lib/github/app-token.ts` returns the origin for each call, read from the environment on every call. It is used for the token mint and for every read.
- The environment variable `GITHUB_API_LOOPBACK_ORIGIN` is honoured only when its raw string is exactly `http://127.0.0.1` or `http://localhost`, with an optional port from 1 to 65535 written without a leading zero. The match is on the raw string, never through `new URL()`.
- Any other value is ignored, and the origin is `https://api.github.com`. No error is raised.
- There is no `NODE_ENV` check. A loopback origin reaches only the machine it runs on.
- This is the only setting that changes the GitHub origin. The variable is set only by the Playwright `webServer` in `panel/playwright.config.ts`. It is not set in `fly.toml`, `Dockerfile.panel` or `infra/`.

## Alternatives Considered

- **Network interception from a preload.** The hand-started field-guide recipe in `TESTING.md` intercepts `api.github.com` with a preload. That preload does not apply to the `webServer` process that the S-229 suite starts, so it could not carry the S-229 harness.
- **Gate the override on `NODE_ENV !== "production"`.** Rejected. The E2E server runs `next start`, so the gate would block the suite it exists to serve. The test-plan row TC-229-28 assumed a production-mode rejection; see Consequences.
- **Accept any `http` or `https` origin.** Rejected. A non-loopback host would let configuration send the App JWT or an installation token to another machine.
- **Parse the value with `new URL()`.** Rejected. Normalisation would accept shapes such as `127.1`, a trailing slash or an upper-case host. A raw-string match rejects them.

## Consequences

Positive:

- Configuration cannot send a token to a non-loopback host. The rule is enforced in code, not only in documentation.
- The E2E suite exercises the real mint and read code paths against the stub, not a substitute.

Negative:

- The override is still a configuration surface. Anyone who can set the environment of the panel process can point it at a local process on the same machine. This is accepted because loopback reaches only that machine.
- The test plan does not match this decision. TC-229-28 (and SN-16, which cites it) expects the override to be ignored or rejected under `NODE_ENV=production` with `FLY_APP_NAME` set. The shipped unit test `panel/tests/unit/github/api-origin.test.ts` asserts the opposite: a loopback value is honoured under that production environment. The test plan and traceability matrix are owned by `verifier` and are not changed here. This is a finding for the rollup.

Follow-up actions:

- Rollup: amend TC-229-28 and SN-16 to the D-44 rule (verifier and product-engineer).
- Rollup: spec write-backs DF-48, DF-49, DF-50, DF-52 and D-45 to D-47 remain open in the wave C planner state. Only D-44 was written back here.

## Related

- Requirements: `docs/requirements/prd-repo-knowledge-views.md`
- Specification: `workstream/specification-prd-repo-knowledge-views.md` (§8.1, §9, §18; changelog 1.7)
- Workstream: `workstream/decisions-repo-knowledge-views.md` (D-44), `workstream/planner-state-repo-knowledge-views-wave-c.md`, `workstream/tasks-prd-repo-knowledge-views-wave-c-plan.md` (S-229), `workstream/test-plan-prd-repo-knowledge-views.md` (TC-229-28, DF-35)
- Code: `panel/lib/github/app-token.ts`, `panel/lib/github/client.ts`, `panel/playwright.config.ts`
- Docs updated: `docs/tech.md` (1.80), `workstream/specification-prd-repo-knowledge-views.md` (1.7), `TESTING.md` (Node 26 pin in the CI and panel rows)
