# ADR-014: Field guide tab documentation amendments (tech.md 1.76–1.77, DESIGN.md 1.24–1.25)

## Status

Accepted. Records the documentation changes for the Field guide tab (S-226). Amends [ADR-012](ADR-012-field-guide-capability-url.md) (font extensions, D-43).

## Context

S-226 (issue #520, PR #564) adds the Field guide tab to the repository page. It is a read-only UI story: it reuses the S-223 field-guide route and the S-221/S-224 staleness read, and adds no schema, data, API or dependency change.

Two guideline documents describe it: `docs/tech.md` (changelog 1.76, §8) and `DESIGN.md` (changelog 1.24, §3.17, §5.6.1, §11.2). The `docs/tech.md` change rule requires a new ADR for any change to that file. The 1.76 row stated that no ADR was needed because the change implemented decisions already recorded in ADR-012. That reasoning does not satisfy the rule, so this ADR records 1.76 and the 1.77 correction.

Three points needed settling in the written guideline:

- **Font extensions (D-39, narrowed by D-43).** D-39 first named `.ttf` and `.otf` for the field-guide `Access-Control-Allow-Origin: *` rule. The D-23 allowlist answers those extensions with 415, so they never reach a 200. The code uses `FIELD_GUIDE_FONT_EXTENSIONS = ["woff", "woff2"]` in `panel/lib/knowledge/csp.ts`.
- **Header strip date (D-48, Llipe 2026-12-05).** The strip shows the short SHA of HEAD, the frame's commit. The date beside it is the field guide folder's own last-commit date, labelled `guide committed {date}`. HEAD's commit date would need a GitHub read that D-40 forbids (no field-guide or commit read at page render beyond the staleness read).
- **Staleness label (FR-15, D-11).** The warning is the server's `staleness()` flag. The label words the numbers and never re-derives the threshold (`panel/lib/knowledge/staleness-label.ts`, `panel/components/repositories/StalenessLabel.tsx`).

## Decision

1. **`docs/tech.md` 1.76 is accepted as written, and this ADR is its required record.** §8 documents the Field guide tab: the capability is minted at render for the server-resolved HEAD, the frame mounts only while the tab is shown (D-40), and Reload appears once `exp` has passed. The Graph tab stays `pending` until S-227.
2. **The font CORS rule names `.woff` and `.woff2` only (D-43).** `tech.md` §8 and ADR-012 decision 5 are amended to match. `.ttf` and `.otf` are not in the list.
3. **The header strip shows HEAD's short SHA and the guide folder's commit date, labelled `guide committed {date}` (D-48).** `tech.md` §8 and `DESIGN.md` §5.6.1 state this, so a reader does not take the date for HEAD's.
4. **`DESIGN.md` 1.24 and 1.25 are the UI contract.** §3.17 Staleness Label, §5.6.1 Field guide and §11.2 `StalenessLabel` describe the implemented component. No token is added.

## Alternatives Considered

- **Show HEAD's commit date in the strip.** Rejected: it needs a commit read at page render, which D-40 forbids. The guide's own date is already read by the staleness call.
- **Keep `.ttf` and `.otf` in the font rule and widen the allowlist.** Rejected (D-43): it would serve font types the spec does not allow, to widen a rule that no request reaches today.
- **Leave the 1.76 row without an ADR, as the row said.** Rejected: the change rule requires an ADR for every `tech.md` change.
- **Rewrite ADR-012 in place.** Rejected: the repository amends accepted ADRs with a dated amendment that keeps the original text.

## Consequences

- Positive: the guideline matches the code for the font list and the header date, and `tech.md` changes now each have an ADR.
- Negative: none for runtime. This is documentation only.
- Follow-up: none for this story. The Graph tab (S-227) will need its own `tech.md` and `DESIGN.md` update and ADR when it ships.

## Related

- Requirements: [`docs/requirements/prd-repo-knowledge-views.md`](../requirements/prd-repo-knowledge-views.md) (issue #520 / S-226)
- Workstream: [`workstream/decisions-repo-knowledge-views.md`](../../workstream/decisions-repo-knowledge-views.md) (D-11, D-38, D-39, D-40, D-43, D-45, D-48); [`workstream/specification-prd-repo-knowledge-views.md`](../../workstream/specification-prd-repo-knowledge-views.md) §6.1, §12.1
- Docs updated: [`docs/tech.md`](../tech.md) (1.76, 1.77), [`DESIGN.md`](../../DESIGN.md) (1.24, 1.25), [`docs/adr/ADR-012-field-guide-capability-url.md`](ADR-012-field-guide-capability-url.md) (amendment 2026-12-05)
