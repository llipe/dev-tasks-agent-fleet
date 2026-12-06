# ADR-018: Dependency graph CI gates, front-end pin refresh and Wave C doc corrections (tech.md 1.81)

## Status

Accepted. Records the `docs/tech.md` 1.81 change made in the Wave C rollup of the repo-knowledge-views PRD. It amends [ADR-016](ADR-016-dependency-graph-interactions-doc-amendments.md) with a dated correction section and amends no other ADR.

## Context

Wave C (S-226 to S-229) shipped the field guide tab, the dependency graph viewer and its interactions, the GitHub API origin override and the E2E stub. The Wave C fidelity reports left documentation items for the rollup:

- `docs/tech.md` §8 and ADR-016 said the no-report `reportOmitted` value is `absent`. The wire value is `null`; `absent` is only the message key in `panel/components/graph/ReportPanel.tsx` (S-228 DR-04a).
- `docs/tech.md` §16 cited D-41 for adding `react-markdown`. D-41 covers the degraded report. The renderer rule is FR-20 (sanitised Markdown, no raw HTML) (S-228 DR-04b).
- `docs/tech.md` §16 front-end pins predated the Wave C dependencies and the Next 16 line, and no longer matched `panel/package.json` (S-228 DR-04; ADR-016 follow-up).
- `docs/tech.md` §11 did not record the S-229 bundle CI gates or the Playwright report artifact that `.github/workflows/ci.yml` runs (S-229 rollup item).
- `docs/tech.md` §11 said the Playwright `webServer` runs `next dev`. `panel/playwright.config.ts` runs `next build` and then `next start` (ADR-017 uses `next start`).

The change rule requires an ADR for every `docs/tech.md` change, so this record is required.

## Decision

1. **Report wording.** `docs/tech.md` §8 says a report absent from the repository is `reportOmitted: null`. The message key `absent` is the panel's own name for that case. ADR-016 is corrected by a dated amendment section; its original text is kept.
2. **Citation.** The `react-markdown` 10.1.0 pin in §16 cites FR-20 (sanitised Markdown, no raw HTML), not D-41.
3. **CI gates.** `docs/tech.md` §11 records the two bundle checks in the panel job of `.github/workflows/ci.yml`, which run after the unit tests and before E2E: the bundle secret scan (`RUN_BUNDLE_SECRET_TEST=1`) and the bundle graph-split scan (`RUN_BUNDLE_GRAPH_SPLIT_TEST=1`). A step fails when it has no passing test, or when any test is skipped or failed. The E2E step uploads the `playwright-report` artifact, also when E2E fails. The runbook is `docs/runbooks/runbook-triage-ci-quality-gates.md`.
4. **E2E server.** `docs/tech.md` §11 states that the Playwright `webServer` runs `next build` then `next start`.
5. **Pins.** The front-end pins in `docs/tech.md` §16 match `panel/package.json` as of this change. The current runtime pins include `next` 16.4.1, `react`/`react-dom` 19.3.1, `ajv` 8.20.0, `sigma` 4.0.6, `graphology` 0.26.0, `graphology-layout-forceatlas2` 0.10.1 and `react-markdown` 10.1.0. §2, §9 and §11 use the same Next 16 and Vitest 3.2.6 versions.
6. **Not decided here.** The version history in §16 and the root `pnpm.overrides` sentence are not rechecked against the lockfile. Current audit status is not asserted in this record.

## Alternatives Considered

- **Rewrite ADR-016 in place.** Rejected: ADR-016 is accepted. The repository corrects accepted ADRs with a dated section that keeps the original text, as ADR-015 does.
- **Record the bundle gates only in the runbook.** Rejected: `docs/tech.md` §11 is the testing contract, and the gates are part of what the suite enforces.
- **Leave the §16 pins to a later audit.** Rejected: the pins were already wrong for `next`, `react`, `ajv`, `@supabase/supabase-js` and `playwright`, and a reader would install the wrong versions.
- **Set the runbook `last_verified` date to the CI run date.** Rejected by this record: the date is a fact about an owner's verification, not a documentation edit. It is reported for the owner to decide.

## Consequences

- Positive: the guideline matches the shipped report wire value, the CI gates, the E2E server command and the `panel/package.json` pins. ADR-016 keeps its original text and gains a correction.
- Negative: none at runtime. This is documentation only.
- Follow-up (not in this change):
  - `TESTING.md` (qa-engineer) says the install hard-rejects Node 26 at around line 360 and in the harness-defects text at around line 740. `panel/package.json` `engines` is `>=24 <27`, which includes 26.
  - `docs/runbooks/runbook-triage-ci-quality-gates.md` has `last_verified: never`, which is not a `YYYY-MM-DD` date. The owner decides the date after re-running the procedure.
  - `docs/tech.md` §16 version history and the audit-state sentences about `next <15.5.27` are historical and are not rechecked here.

## Related

- Requirements: [`docs/requirements/prd-repo-knowledge-views.md`](../requirements/prd-repo-knowledge-views.md) (PRD 1.6, AC-2, D-45 known limitation)
- Workstream: [`workstream/specification-prd-repo-knowledge-views.md`](../../workstream/specification-prd-repo-knowledge-views.md) (spec 1.8); [`workstream/decisions-repo-knowledge-views.md`](../../workstream/decisions-repo-knowledge-views.md) (D-44 to D-48); [`workstream/fidelity-report-repo-knowledge-S-228.md`](../../workstream/fidelity-report-repo-knowledge-S-228.md) (DR-04); [`workstream/planner-state-repo-knowledge-views-wave-c.md`](../../workstream/planner-state-repo-knowledge-views-wave-c.md)
- Code: `panel/components/graph/ReportPanel.tsx`, `panel/lib/knowledge/graph.ts`, `panel/lib/knowledge/graph-client.ts`, `panel/playwright.config.ts`, `panel/package.json`, `.github/workflows/ci.yml`
- Docs updated: [`docs/tech.md`](../tech.md) (1.81); [`docs/adr/ADR-016-dependency-graph-interactions-doc-amendments.md`](ADR-016-dependency-graph-interactions-doc-amendments.md) (amendment 2026-12-05); `workstream/specification-prd-repo-knowledge-views.md` (1.8); `docs/requirements/prd-repo-knowledge-views.md` (1.6)
