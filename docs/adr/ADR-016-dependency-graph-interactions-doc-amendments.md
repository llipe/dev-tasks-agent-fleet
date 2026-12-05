# ADR-016: Dependency graph interactions documentation amendments (tech.md 1.79, DESIGN.md 1.28–1.29)

## Status

Accepted. Records the documentation changes for the dependency graph interactions (S-228, issue #522, PR #571): search, filters, focus, the node side panel, and the report side panel. It amends [ADR-015](ADR-015-dependency-graph-doc-amendments.md): the sentence that says the report side panel "is not yet built" is superseded by the amendment recorded there.

## Context

S-228 adds the interactions of the Dependency graph tab and the report side panel. It adds no route, schema, data or API change. It adds one runtime dependency, `react-markdown` 10.1.0 (exact-pinned in `panel/package.json`), to render `GRAPH_REPORT.md`.

The change rule requires an ADR for every `docs/tech.md` change, so the §8 and §16 text lands with this record. The code is the reference: the behaviour is in `panel/lib/graph/search.ts`, `filter.ts`, `focus.ts` and `links.ts`, and in `panel/components/graph/GraphToolbar.tsx`, `NodePanel.tsx`, `ReportPanel.tsx` and `GraphViewer.tsx`.

Three points needed settling in the written guideline:

- **Report rendering is CommonMark with no raw HTML and a link allowlist.** The report is repository content, so it is untrusted. `ReportPanel.tsx` renders it through `react-markdown` with no GFM plugin and no raw-HTML plugin, so raw HTML is shown as text. Only `http:`, `https:` and `mailto:` links keep an `href`; relative and fragment links are inert text. Images never become elements; the alt text is shown. No Content-Security-Policy header is set on the panel page (the only one is the field-guide frame's, `panel/lib/knowledge/csp.ts`), so a remote image would let the report make the operator's browser call any host.
- **Report messages.** With `report: null` the panel names one of three cases from `reportOmitted` (`absent`, `too_large`, `upstream_error`). None is an error state (D-41).
- **Source link anchor (G-33).** The `#L` anchor is added only for `^L[1-9][0-9]*$`. A link with no usable path (empty, `..`, or unencodable) is not built at all.

## Decision

1. **`docs/tech.md` 1.79 is accepted as written, and this ADR is its required record.** §8 "Panel repository page", Dependency graph paragraph, documents search, filters, focus, the node panel and the report panel as they are built. §16 adds `react-markdown` 10.1.0 as an exact-pinned runtime dependency.
2. **Report rendering rule.** The report renders with `react-markdown` as CommonMark only: no GFM (a pipe table stays text), no raw-HTML plugin (raw HTML is text), and only `http:`, `https:` and `mailto:` links are kept, opening with `target="_blank" rel="noopener noreferrer"`. Images show their alt text.
3. **Source link rule.** `https://github.com/{full_name}/blob/{sha}/{source_file}`, every part percent-encoded, with `#L{n}` only for `^L[1-9][0-9]*$`. Empty and `.` segments are dropped; an empty path, a `..` segment or an unencodable segment gives no link.
4. **`DESIGN.md` 1.28 is accepted with 1.29 corrections.** 1.29 aligns §5.6.1 with the code: `/` is ignored in any input, textarea, select or contenteditable element and with Ctrl, Meta or Alt; Esc closes an open result list before it clears the focus; the node panel's meta line reads `(no file type)` for an empty `file_type` and omits the path part when the path is empty; the no-source message covers every case where no link can be built, not only external nodes; code is mono, and only code blocks sit on `--color-surface`. No token, component or layout changed.
5. **ADR-015 is amended.** Its Consequences sentence "The Graph tab's report side panel (S-228) is not yet built" is superseded by an amendment section in ADR-015. The original text is kept.

## Alternatives Considered

- **Enable GFM tables in the report.** Not adopted: the panel is CommonMark only (`ReportPanel.tsx`), and a table in a repository report stays text.
- **Allow raw HTML through a raw-HTML plugin.** Not adopted: the report is untrusted, and the rendering contract is text for raw HTML.
- **Keep every link scheme and let the browser decide.** Not adopted: `javascript:` and `data:` links would be reachable from the report; only http(s) and mailto survive.
- **Rewrite ADR-015 in place.** Rejected: ADR-015 is accepted, and the repository amends accepted ADRs with a dated section that keeps the original text (as ADR-012 and ADR-015 do).
- **Document the interactions only in DESIGN.md.** Rejected: the search, filter, link and report rules are behaviour the guideline must state, and the change rule requires an ADR for any `docs/tech.md` change.

## Consequences

- Positive: the guideline states the graph's search, filter, focus and report rules as the code implements them. The report's untrusted-content rules are written in one place, and `DESIGN.md` now matches the code for the node panel's meta line and the Esc order.
- Negative: none for runtime. This is documentation only.
- Follow-up (not in this change): the §16 front-end pins for `next`, `react`, `ajv`, `@supabase/supabase-js` and `playwright` disagree with `panel/package.json`. ADR-015 recorded this and it is still open; it is not rewritten here.

## Amendment 2026-12-05 (tech.md 1.81)

The Context above and `docs/tech.md` 1.79 §8 say the `reportOmitted` values are `absent`, `too_large` and `upstream_error` when no report is served. That is not the wire value. When there is no report, the wire value is `null` (`panel/lib/knowledge/graph.ts`, `panel/lib/knowledge/graph-client.ts`; spec §6.2 and §8.5). `absent` is only the key of the message map in `panel/components/graph/ReportPanel.tsx`, which shows the `null` case as "This repository has no graph report". The original text above is kept. The corrected reading is: `reportOmitted` is `null`, `too_large` or `upstream_error`, and `null` shows the absent-report message.

The `react-markdown` citation in `docs/tech.md` §16 is corrected to FR-20 (sanitised Markdown, no raw HTML). D-41 covers only the degraded report, not the choice of renderer. Recorded in [ADR-018](ADR-018-dependency-graph-ci-gates-and-pin-refresh.md).

## Related

- Requirements: [`docs/requirements/prd-repo-knowledge-views.md`](../requirements/prd-repo-knowledge-views.md) (issue #522 / S-228)
- Workstream: [`workstream/decisions-repo-knowledge-views.md`](../../workstream/decisions-repo-knowledge-views.md) (D-35, D-41, D-46); [`workstream/specification-prd-repo-knowledge-views.md`](../../workstream/specification-prd-repo-knowledge-views.md) §8.5
- Code: `panel/lib/graph/search.ts`, `panel/lib/graph/filter.ts`, `panel/lib/graph/focus.ts`, `panel/lib/graph/links.ts`, `panel/components/graph/GraphToolbar.tsx`, `panel/components/graph/NodePanel.tsx`, `panel/components/graph/ReportPanel.tsx`, `panel/components/graph/GraphViewer.tsx`, `panel/package.json`
- Docs updated: [`docs/tech.md`](../tech.md) (1.79), [`DESIGN.md`](../../DESIGN.md) (1.28 verified, 1.29), [`docs/adr/ADR-015-dependency-graph-doc-amendments.md`](ADR-015-dependency-graph-doc-amendments.md) (amendment 2026-12-05)
