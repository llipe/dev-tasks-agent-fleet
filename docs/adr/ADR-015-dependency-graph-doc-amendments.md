# ADR-015: Dependency graph documentation amendments (tech.md 1.78, DESIGN.md 1.26–1.27)

## Status

Accepted. Records the documentation changes for the Dependency graph tab (S-227, issue #521, PR #570), including the degraded-report rule of D-41 and G-31 for the graph route. It amends no earlier ADR; the Field guide record is [ADR-014](ADR-014-field-guide-tab-doc-amendments.md). Amended 2026-12-05 by [ADR-016](ADR-016-dependency-graph-interactions-doc-amendments.md): one Consequences sentence about the report side panel is superseded, see [Amendment 2026-12-05](#amendment-2026-12-05-report-side-panel-s-228).

## Context

S-227 ships the Dependency graph tab and changes the graph route. Three parts of `docs/tech.md` were stale after the code landed, and the change rule requires an ADR for every `tech.md` change:

- **Graph route failure rule (D-41, G-31).** The S-224 text said a GitHub or credential failure reading `GRAPH_REPORT.md` fails the request with 502. The code now answers 200 with `report: null, reportOmitted: "upstream_error"`, sent as `Cache-Control: no-store` and never remembered. `graph.json` and commit-date failures still return 502 `GRAPH_UPSTREAM`. The log levels differ by path, and the written rule has to state them without overclaiming.
- **Repository page Graph tab (D-26, D-40, D-42, D-46, D-20).** The page text still described a `pending` placeholder. The Graph tab now loads in the browser on demand, the viewer is a dynamic import on that tab only, the model is a `MultiUndirectedGraph`, and the community view opens above 1,500 nodes.
- **Runtime dependencies (D-26, D-46).** `panel/package.json` gained `sigma`, `graphology` and `graphology-layout-forceatlas2`, exact-pinned, plus `graphology-types` as a dev dependency. `docs/tech.md` §16 did not list them.

`DESIGN.md` 1.26 was written with the story. Checking it against the code found one community-list condition and one missing error code. Those are corrected in 1.27.

## Decision

1. **Graph route, report failure.** A `GitHub`, credential or token-scope failure reading `docs/graph/GRAPH_REPORT.md` returns 200 with `report: null, reportOmitted: "upstream_error"`. That response is `Cache-Control: no-store`, and the failure is not remembered, so the next request reads the report again. A failure reading `graph.json` or the commit date still returns 502 `GRAPH_UPSTREAM`. Every error response is `no-store`; a full success is `private, max-age=300`. This is recorded in [`docs/tech.md`](../tech.md) §8.
2. **Graph route, logging.** The route's `[graph]` line for the degraded 200 is info level with `cause: "REPORT_UPSTREAM"`. The route writes an error-level line only when a `TOKEN_SCOPE_REJECTED` failure reaches its catch (`graph.json` or the commit date). The error-level `[github-token]` line for a rejected mint is written by `panel/lib/github/app-token.ts`, not by the route.
3. **Repository page.** The Graph tab requests the route from the browser the first time it is shown and keeps the answer for the page view. The `pending` state is removed. The viewer is a `next/dynamic` import with `ssr: false` on that tab only. The model is a `MultiUndirectedGraph` built with `allowSelfLoops: true`; the canvas graph is built with `allowSelfLoops: false` and skips self-loop edges, so self-loops are kept in the model but not drawn. The community view opens above 1,500 nodes.
4. **Runtime dependencies.** `sigma` 4.0.6, `graphology` 0.26.0 and `graphology-layout-forceatlas2` 0.10.1 are exact-pinned runtime dependencies of `panel`; `graphology-types` 0.24.8 is a dev dependency.
5. **`DESIGN.md` 1.26 is accepted with 1.27 corrections.** §5.6.1 shows the community list only in the community view. The route error-code list includes `GRAPH_RESPONSE_INVALID`, which `panel/lib/knowledge/graph-client.ts` returns for a 200 that is not a graph envelope. No token, component or layout changed; the §2.10 token values match `panel/styles/tokens.css`.

## Alternatives Considered

- **Keep the 502 rule and let the report fail the request.** Rejected: D-41 accepted serving the graph without the report, because the report is optional and the graph is the viewer's only data source.
- **Cache the degraded 200 for the normal 300 s.** Rejected (G-31): a transient GitHub failure would then be served as "no report" to every browser for five minutes.
- **Amend ADR-014 in place.** Rejected: ADR-014 is accepted for the Field guide tab. The repository records each `tech.md` change in its own ADR, as ADR-014 did for 1.76 and 1.77.
- **Document the report-failure log as error level.** Rejected: the code logs the degraded 200 at info level. The error-level line for a rejected token comes from `app-token.ts` at mint time, and the document says so.

## Consequences

- Positive: the guideline matches the route, the tab and the `panel/package.json` pins. The degraded report rule is written in one place.
- Negative: none for runtime. This is documentation only.
- Follow-up (not in this change, flagged to the product owner): `docs/tech.md` §16 front-end pins for `next`, `react`, `ajv`, `@supabase/supabase-js` and `playwright` disagree with `panel/package.json`. They predate S-227 and are not rewritten here. The Graph tab's report side panel (S-228) is not yet built. The header strip is built (S-227, story AC8): the short SHA linked to the commit, the `committedAt` commit date, and `graphify {version}` when the document names one (`panel/components/graph/GraphViewer.tsx`).

## Amendment 2026-12-05: report side panel (S-228)

The Consequences follow-up above says "The Graph tab's report side panel (S-228) is not yet built." That sentence is superseded. S-228 (issue #522, PR #571) built it: [`panel/components/graph/ReportPanel.tsx`](../../panel/components/graph/ReportPanel.tsx) renders `GRAPH_REPORT.md` with `react-markdown` while no node is focused, and shows the three `reportOmitted` messages. The original sentence is kept as written, and the rest of the follow-up is unchanged. The record is [ADR-016](ADR-016-dependency-graph-interactions-doc-amendments.md) and [`docs/tech.md`](../tech.md) 1.79.

## Related

- Requirements: [`docs/requirements/prd-repo-knowledge-views.md`](../requirements/prd-repo-knowledge-views.md) (issue #521 / S-227)
- Workstream: [`workstream/decisions-repo-knowledge-views.md`](../../workstream/decisions-repo-knowledge-views.md) (D-20, D-26, D-40, D-41, D-42, D-46); [`workstream/planner-state-repo-knowledge-views-wave-c.md`](../../workstream/planner-state-repo-knowledge-views-wave-c.md) (G-31); [`workstream/specification-prd-repo-knowledge-views.md`](../../workstream/specification-prd-repo-knowledge-views.md) §5.1, §6.2, §8.5
- Code: `panel/lib/knowledge/graph.ts`, `panel/app/api/repositories/[id]/graph/[sha]/route.ts`, `panel/lib/github/app-token.ts`, `panel/components/repositories/GraphTab.tsx`, `panel/components/graph/GraphCanvas.tsx`, `panel/lib/graph/model.ts`, `panel/package.json`
- Docs updated: [`docs/tech.md`](../tech.md) (1.78), [`DESIGN.md`](../../DESIGN.md) (1.27)
