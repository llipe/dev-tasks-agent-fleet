# ADR-013: Current-State Corrections to the Panel Release Gate, Knowledge Reader and Field-Guide Logging Notes

## Status

Accepted

> **Renumbered.** Written as ADR-012 on the repository-knowledge branch. `main` had already used ADR-011 (code-review selection on the Anthropic API), so it became ADR-013 when the branches merged (PR #549). The release-gate field-guide check this ADR calls check 7 is check 9 after the same merge: the Control Tower probes on `main` hold checks 7 and 8.

## Context

The Wave B delivery of the repository knowledge views (PRD `repo-knowledge-views`, stories S-220 to S-225) landed on the integration branch with verifier audits that found `docs/tech.md` and `TESTING.md` out of date:

- `docs/tech.md` §6 still described the auth release gate as checks 1 to 4 and named the pre-rename `middleware.ts`. The gate has run checks 5, 6 and 7 since S-222 (check 7 active per D-37, after the proxy matcher exemption in ADR-012). The S-222 planner state recorded the gap as "stale before this story".
- `docs/tech.md` §8 had no paragraph for the knowledge artifact reader (`panel/lib/knowledge/reader.ts`, S-221 drift). Its caps, cache windows, outcome codes and log contract were undocumented in the foundation document.
- The §8 field-guide note did not say that a malformed percent-escape gets Next's own unlogged 500 on a capability path, or that `next dev` logs request URLs (capability URLs included) while `next start` does not. That is a handling rule for anyone sharing logs (S-223 DR-10).
- `TESTING.md` said the Playwright `webServer` runs `next dev`. `panel/playwright.config.ts` runs `next build && next start` on port 3100. `TESTING.md` also did not record that the TC-223-42 frame-asset spec is opt-in (`FIELD_GUIDE_E2E=1`) and never runs in CI, or that the `webkit` project has never been run (S-223 DR-01, DR-09).

No runtime behaviour, schema, API or configuration changed. The corrections describe what is already implemented. Every change to `docs/tech.md` needs an ADR under the documentation rules, so this ADR records the change set.

## Decision

1. **Release gate, `docs/tech.md` §6.** The release-gate description lists checks 1 to 7 as the active set: (1) auth env-var names present, (2) unauthenticated protected UI redirects to `/login` (302), (3) unauthenticated SSE returns 401, (4) signUp is rejected, (5) unauthenticated `/api/internal/**` returns 401, (6) unsigned webhook probe returns 401, (7) unauthenticated field-guide `index.html` and `a.webp` return 401. The auth boundary is described as `panel/proxy.ts`, not `middleware.ts`. The source of truth is `panel/scripts/panel-auth-check.mjs` and `scripts/verify-panel-auth.sh`; the text does not restate their internals.
2. **Knowledge reader, `docs/tech.md` §8.** A new paragraph describes `panel/lib/knowledge/reader.ts` as the single read path for repository artifacts at a pinned SHA: HEAD resolution cached for 60 s, artifact reads through a 64 MiB process-wide LRU, inclusive per-call caps (field guide 5 MiB, graph 15 MiB, report 1 MiB), per-request staleness computation, the distinct outcome classes (`NotPresent`, retryable `Upstream`, `TooLarge`, `HEAD_UNRESOLVED`), the GitHub client contract (10 s timeout, no redirects, no retry, no logged token or upstream body), and the read-only contract on returned bytes.
3. **Malformed escapes and dev logs, `docs/tech.md` §8.** A malformed percent-escape on a capability path gets Next's own 500, which the panel does not log and which carries no content. `next dev` logs request URLs including capability URLs; `next start` (the E2E server) does not, as observed in S-223. The Fly image runs the standalone production server (`node panel/server.js`), which was not checked, so it is treated as unverified. A dev-server log must never be shared, and a capability URL must never be pasted into a ticket or chat.
4. **Test documentation, `TESTING.md`.** The E2E `webServer` is documented as the production build (`next build && next start`). TC-223-42 is documented as opt-in and not run in CI, and the `webkit` project is documented as not yet run. These are records, not new test requirements.
5. **ADR-008 cross-reference.** ADR-008 gains a "See also" pointer to ADR-012. Its decision is unchanged.

## Alternatives Considered

- **Rewrite ADR-008 to include the capability exemption.** Rejected. ADRs record decisions as taken. ADR-012 is the decision that adds the exemption, so a pointer is the accurate form.
- **Describe the reader only in the spec (`workstream/specification-prd-repo-knowledge-views.md`).** Rejected. The spec is a PRD-side artifact owned by `product-engineer`, and the foundation document is the current-state contract for every agent. The spec write-backs (S-221 DR-01 to DR-09, S-223 DR-03 to DR-05) remain the product side's to make.
- **Defer the §6 and §8 corrections until the next full pass.** Rejected. §6 is enforceable-rules text that reviewers read as current, and it stated a gate with fewer checks than the one that runs.
- **Document the WebKit gap as a failing test or a skip annotation.** Rejected for this change. The gap is recorded in `TESTING.md`; running WebKit needs an environment that can install it, which is an operator action.

## Consequences

**Positive**

- `docs/tech.md` §6 and §8 match the release gate and the reader that run today, and the S-221 and S-222 open items on these documents are closed.
- The dev-log rule is written down where people look for security handling, so a shared log does not leak a capability.
- `TESTING.md` no longer tells a reader that E2E runs against the dev server, and the opt-in and WebKit gaps are visible.

**Negative / accepted**

- Describing the reader in `tech.md` adds detail that can drift from `reader.ts`. The paragraph names the file and stays at the level of contracts, not internals, so drift is limited to the contract values (caps, TTL, codes).
- The changes do not close the open verification gaps. WebKit has not been run, and TC-223-42 has not been re-run against a real local Supabase stack.

**Follow-up actions**

- `qa-engineer`: run `frame-assets.spec.ts` under the `webkit` project before the Wave B release, and decide whether TC-223-42 joins CI (S-223 DR-01, DR-09).
- `product-engineer`: spec write-backs for the S-221 and S-223 drift items, and the S-225 and S-224 items that touch `tech.md`-described behaviour.

## Related

- Requirements: [`docs/requirements/prd-repo-knowledge-views.md`](../requirements/prd-repo-knowledge-views.md)
- Workstream: `workstream/fidelity-report-repo-knowledge-S-221.md`, `workstream/fidelity-report-repo-knowledge-S-222.md`, `workstream/fidelity-report-repo-knowledge-S-223.md`, `workstream/planner-state-repo-knowledge-views-a-b.md`
- Docs updated: `docs/tech.md` (changelog 1.66, §6, §8), `docs/adr/ADR-008-proxy-node-runtime-auth-chokepoint.md` (See also), `TESTING.md` (E2E row, TC-223-42 paragraph)
- Related ADRs: [ADR-007](ADR-007-auth-release-gate-replaces-privacy-gate.md), [ADR-008](ADR-008-proxy-node-runtime-auth-chokepoint.md), [ADR-012](ADR-012-field-guide-capability-url.md)
