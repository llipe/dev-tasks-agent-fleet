# Fidelity Report — S-223 Field-guide route with sandbox CSP

**Fidelity: High** · **Highest drift impact: Major** (WebKit evidence missing; environmental, not a code defect) · **Merge blocked: no** · **Security defects found: none** · **Evidence status: incomplete for WebKit (TC-223-29/-42), Layer 2.5, and a verifier re-run of TC-223-42**

Scope: Story S-223 (llipe/dev-tasks-agent-fleet#517), branch `story/S-223-field-guide-route` against `claude/happy-mccarthy-xqdrco` (spike 634be3c/1ea9bd4/49826c8; merge 9d0b109; 6d39b1b, e2ed2a7, fd26b02, 494c247, 647753f, 63cfaba; QA 0fcdef9; docs bcd7dc7; rework db26cd9, 40a3bd4, 8d01f4b, 9637c8e, 6a2715d, 80e8dc8, f623520). Audited 2026-12-02 by `verifier` (Audit Mode).

All drift below is **non-blocking** to PR readiness and issue completion. It routes to `product-engineer`'s `activity-drift-reconciliation`.

## Changelog

| Version | Date       | Summary                 | Author   |
| ------- | ---------- | ----------------------- | -------- |
| 1.0     | 2026-12-02 | Initial audit of S-223. | verifier |

## Sources

- Story S-223, `workstream/user-stories-prd-repo-knowledge-views.md` (v1.5)
- Spec `workstream/specification-prd-repo-knowledge-views.md` v1.5: §6, §6.1, §6.1.1, §6.2, §7, §8.6, §12, §12.1, §13
- PRD `docs/requirements/prd-repo-knowledge-views.md` (FR-11, FR-12, FR-13; BR-3)
- Decisions D-22, D-23, D-33, D-34, D-37, D-38, D-39 (`workstream/decisions-repo-knowledge-views.md`)
- Test plans and matrices `workstream/{test-plan,traceability-matrix}-prd-repo-knowledge-views{,-waves-a-b}.md` (TC-223-01…43, PT-01…49, RT-01, RT-05, RT-07)
- Task list `workstream/tasks-prd-repo-knowledge-views-wave-b-plan.md` §5.0 and its notes (RF-01, RF-02, RF-06, RF-09)
- `docs/adr/ADR-008-proxy-node-runtime-auth-chokepoint.md`, `docs/adr/ADR-012-field-guide-capability-url.md`, `docs/runbooks/panel-deployment.md`, `docs/tech.md` 1.64–1.65, `/TESTING.md`
- QA report as relayed by the caller: `coverage_gate: PASS` (L1–2), 28 security-negative tests, live 25-path proxy probe with no bypass

## Human-readable summary

The panel can now show a repository's field guide, the small website a repository keeps about itself, exactly as it was at one commit. The guide is treated as untrusted. It runs locked in a sandbox: it cannot reach the panel, read the panel's login, send data anywhere, or submit forms.

A sandboxed guide cannot carry the user's login with it, so its pictures, styles and links broke in the first experiment. The agreed fix (D-38) is a short-lived pass in the guide's address. The panel issues a pass that only works for one repository at one commit for one hour. With the pass, the guide's own files load. Without a valid pass or a login, the server refuses. A wrong or expired pass is refused even if the user is logged in. The pass is never written to the logs. Rotating the panel's main database key cancels every open pass.

A second fix (D-39) lets the guide's own web fonts load. It is allowed only for fonts reached through a pass, never for anything else.

An "open full screen" address now exists. It checks the login, issues a fresh pass and forwards the browser to the guide. The button that uses it, the Field guide tab itself and a Reload control for expired passes come with the next story (S-226).

What was not checked: the behaviour in Safari's engine (WebKit), because it could not be downloaded here; and the database-backed test layer, because no local database was available.

## Independent probes (verifier)

| # | Probe | Result |
| --- | --- | --- |
| 1 | Proxy exemption cannot be widened | `panel/proxy.ts` matcher adds exactly `api/repositories/[0-9a-f-]{36}/field-guide/[0-9a-f]{40}/~cap\.` inside the root-anchored negative lookahead, as a string literal. Evaluated through Next's own extract→compile→match pipeline with 14 extra near-miss paths: uppercase id, uppercase SHA, `/API/`, `Field-guide`, `graph/…/~cap.`, `//api`, `/api//`, `/x/api/…` are all **gated**; the exact prefix (including a bare `~cap.` and a 36-dash id) is skipped. Every path the regex skips routes only to the field-guide catch-all (the only route under that prefix), which is the gate there and fails closed: a non-UUID id or bad SHA can never verify (`route-guards.ts`). A raw `…/~cap.x/../../../graph/…` string matches the skip, but Next normalises dot segments before the matcher (RF-01, live-observed), and the graph route re-checks the session anyway (D-22 layer 2). Matcher tests MT-01…27, TC-223-40 rows and RT-05 P5/P6 (seeded) pass. |
| 2 | Capability mint/verify | `capability.ts`: HKDF-SHA256, ikm `SUPABASE_SERVICE_ROLE_KEY`, salt `""`, info `field-guide-cap-v1`, 32 bytes; HMAC-SHA256 over `repoId|sha|exp`; `exp` canonical decimal (`^[1-9][0-9]{0,11}$`); accepted only while `now < exp ≤ now + 3,660`; length check then `timingSafeEqual`; never throws (a throwing verifier is mapped to 401 in the guard). `repoId` is lowercased in the guard before verify, and the opener mints with the stored row id (lowercase from Postgres), so mint and verify agree. Missing/blank key → `null` signer: capability paths 401, opener 500 `FG_INTERNAL` (`CAPABILITY_KEY_MISSING`); a memoised signer is dropped when the key disappears. |
| 3 | Session + invalid capability | `guardKnowledgeRequest` with a capability option never calls `getClaims()`; invalid → 401 `capability_invalid` → `FG_CAPABILITY_INVALID`, with a session too (tests "(d) session + forged or expired capability", QA-223-05). |
| 4 | Capability never logged | The route log line carries `repoId`, short SHA, `auth`, status, outcome, cause, bytes only; the opener line never includes `Location`; the reader logs `pathClass`, not the path. QA-223-02 asserts no MAC or `exp` on any outcome. Caveat: `next dev` logs request URLs (declared); `next start` does not. |
| 5 | Headers per response | `csp.ts` CSP is D-23 with D-34's `font-src 'self' https://fonts.gstatic.com`; nosniff, `no-referrer`, CORP `cross-origin` only when the URL carries `~cap.`, else `same-origin`; `private, max-age=300` / `no-store`. ACAO `*` only when `ok && auth === "capability" && font extension`; never ACAC. Content type always from `content-type.ts`, never from GitHub (QA-223-01 feeds hostile upstream headers). No `Set-Cookie` from the handler (capability paths never touch the auth client). |
| 6 | Opener | Session required (guard without capability option), exactly one `sha` (`getAll("sha").length === 1`), valid id/SHA/non-archived; 303 with a relative same-origin `Location`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`. `/repositories/**` is `ui` class, so the proxy redirects a sessionless request to login first (QA-223-09). |
| 7 | Gate check 7 | `panel/scripts/panel-auth-check.mjs` has no diff on this branch; `FIELD_GUIDE_PROBE_PATHS` carry no `~cap.` segment and still expect 401 only. |
| 8 | ADR-012 / runbook | ADR-012 states the exemption, its exact prefix, the route-as-gate rule, the fail-closed key, CORP/ACAO scope and the bearer-credential consequence accurately against the code. The runbook covers derivation, rotation (all open capabilities invalidated), rolling-deploy mismatch and missing-key fail-closed. ADR-008 itself does not point forward to ADR-012 (DR-11). |
| 9 | Test runs | The 16 S-223/S-222/S-224-touched test files: **544 passed**. `pnpm run validate` (lint, format:check, typecheck, test, audit): **exit 0**, 3,131 passed / 377 skipped (Layer 2.5 suites skip without Supabase); audit "no advisories ≥ high". No `panel/AGENTS.md` generated. |

## Per-AC result table

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| AC1 | §6.1 checks in order: 401 → 404 id/archived → 404 SHA → 404 path (no GitHub call) → 415 → 404 absent → 413 → 502 → 500 `FG_INTERNAL` | `field-guide.ts`, `route-guards.ts`, `path.ts`, `content-type.ts` | Task 5.4, 5.7; RF-01/RF-02/RF-06 pinned in notes | `field-guide-route.test.ts` (132), `path.test.ts` (89), PT table, RT-01, TC-223-35, -37 | Pass |
| AC2 | Spike first, Chromium **and** WebKit (TC-223-29); stop for D-33 on failure | `playwright.config.ts` webkit project; spike stub removed | 5.0a result: outcome B, stopped, D-38 accepted | Chromium observed; WebKit not run (download blocked) | Drift (DR-01) |
| AC3 | D-23 header set on every handler response, `no-store` errors | `csp.ts` `fieldGuideHeaders` on every path, including errors | 5.5, 5.8 | `csp.test.ts` snapshot; route tests on 200 and every error; RT-07 | Pass (CORP refined by AC8/D-38; DR-04) |
| AC4 | Content type from the D-23 map | `content-type.ts` | 5.9 | `content-type.test.ts` (38), QA-223-01 | Pass |
| AC5 | Error bodies are `FG_*` only | `fail()` body = code; `FG_INTERNAL` never carries message | 5.10 | TC-223-22 sentinel tests, QA-223-02 | Pass |
| AC6 | Inline `dynamic = "force-dynamic"` | Both route files | 5.11 | `field-guide-route-static.test.ts`, `field-guide-open-route-static.test.ts` | Pass |
| AC7 | Wave B E2E: unauthenticated 401s and raw-path traversal against a real server | `repository-wave-b.spec.ts` S-223 block | 5.5a; live run recorded in notes | Self-reported Chromium pass against `next start`; not re-run by verifier (no local Supabase) | Pass (reported; DR-09) |
| AC8 | D-38 capability URL: HKDF key, HMAC over (repoId, sha, exp), 60 min; strip `~cap.` first; session OR capability; invalid → 401 even with session; exact proxy prefix; CORP cross-origin; opener mints and 303s; no capability in logs; TC-223-29 passes in Chromium with the capability | `capability.ts`, `field-guide.ts`, `route-guards.ts`, `proxy.ts`, opener route | 5.0b; ADR-012; runbook; tech.md 1.64 | `capability.test.ts` (43), negative suite (28), matcher table + RT-05, TC-223-41, TC-223-42 (Chromium, self-reported) | Pass |
| D-39 | ACAO `*` on capability-authorised font 200 only; never ACAC | `csp.ts`, `field-guide.ts` | Decision D-39; spec v1.5; ADR-012 decision 5 | TC-223-25 updated, header tests, TC-223-42 font assertion | Pass (`.ttf`/`.otf` stay 415; DR-03) |

AC coverage: 9 of 9 evaluated; 8 Pass, 1 Drift.

## Drift catalog

| ID | Finding | Impact | Intent | Evidence | Routing |
| --- | --- | --- | --- | --- | --- |
| DR-01 | WebKit never ran: AC2 and TC-223-29/-42 require Chromium **and** WebKit; only Chromium was observed. A Safari-specific frame/cookie/CORS behaviour is unverified. Failure would be fail-closed (assets do not load), not a leak. | Major | Unintended (environmental) | Task notes "WebKit not run"; `playwright.config.ts` webkit project exists | `qa-engineer`/`developer`: run `frame-assets.spec.ts` in the `webkit` project on a machine that can install WebKit, before S-226 or before the Wave B release |
| DR-02 | Test plans not updated for D-38: TC-223-38 still says expiry "mint time + 10 min" in both plan files (and TC-232-19 "wait past 10 min"); rows TC-223-38…43 still read "Conditional — only if D-33 is confirmed"; matrix rows still "Not yet run" / G-6 "Open (D-33)". Commit bcd7dc7's subject claims "TC-223-38 expiry to 60 min", but that commit changed only TC-223-25. The caller's note "plan updated" is therefore not borne out. | Minor | Unintended | `git show --stat bcd7dc7`; plan lines 534, 974; matrix lines 196, 329 | `product-engineer` (drift reconciliation; verifier Design Mode refresh) |
| DR-03 | D-39 names `.ttf`/`.otf`, but the D-23 allowlist does not serve them (415). The code is fail-safe (ACAO can only reach `.woff`/`.woff2`). This is a spec inconsistency, not a code defect. Either narrow D-39's text to woff/woff2 or record a decision to widen the allowlist. | Minor | Undetermined | `csp.ts` comment; `content-type.ts`; spec §12.1 Fonts bullet | `product-engineer`: write back to spec §12.1 / D-39 (recommend narrowing the text; widening the allowlist needs Llipe) |
| DR-04 | CORP `cross-origin` is applied only on capability URLs; session URLs keep `same-origin`. Spec §12.1 says "this route sends CORP cross-origin". The implementation is stricter and matches TC-223-41 and ADR-012. | Minor | Intended | `csp.ts`; TC-223-41 | `product-engineer`: reword §12.1 to "capability URLs" |
| DR-05 | Spec sections outside §12.1 still describe the pre-D-38 design: §6 table auth column ("proxy gate + in-route getClaims"), §6.1 row 1 and its code list (no `FG_UNAUTHORIZED`/`FG_CAPABILITY_INVALID`), §8.6 (`iframe src` without the capability; "Open full screen" as a plain link to the same URL). S-226 will build the frame from §8.6. | Minor | Unintended | Spec lines 133–151, 297–300 | `product-engineer`: write back §6, §6.1, §8.6 to point at §12.1 before S-226 |
| DR-06 | Graph route (S-224 code) now sends CORP `same-origin` on every response. Out of S-223's file list, but required by TC-223-41 and ADR-012. | Minor | Intended | `graph.ts` `respond()`; `graph-route.test.ts` | No action needed |
| DR-07 | The proxy's own sessionless 401 (graph and capability-less field-guide paths) carries no CORP. This is within the spec §6.1 documented exemption and carries no content. | Minor | Intended | `proxy.ts` `unauthorizedJson` | No action needed |
| DR-08 | Field guide tab, its "Open full screen" link and the expiry Reload control are not in this story. The opener route exists; nothing in the UI links to it yet. D-38 (1) says "the repository page mints". Stories v1.5 assign this to S-226. | Minor | Intended | Task notes; stories v1.5 changelog | No action needed (track in S-226) |
| DR-09 | E2E evidence is self-reported: TC-223-42 and the S-223 Wave B rows ran in Chromium against a scratch harness (a local Supabase HTTP stand-in kept out of the repo), not the committed global setup. TC-223-42 is opt-in (`FIELD_GUIDE_E2E=1`), so default `test:e2e` and CI never run it. Layer 2.5 was not run. The verifier could not re-run either. | Minor | Undetermined (environmental) | Task notes; `/TESTING.md` | `qa-engineer`: run against a real local Supabase; consider a CI job for TC-223-42 |
| DR-10 | A malformed percent-escape (`%zz`, truncated UTF-8) on a capability path gets Next's own 500 before any handler. It is unlogged and carries no content. `next dev` logs request URLs including the capability; `next start` does not. | Minor | Intended (framework behaviour, declared) | Task notes RF-01; tech.md 1.64 | `technical-writer`: add one line to the runbook/TESTING that `next dev` logs capability URLs (never paste them) |
| DR-11 | ADR-008 ("the single place authorization is decided") has no forward reference to ADR-012's exception. A reader of ADR-008 alone will not learn about the exemption. | Minor | Unintended | `docs/adr/ADR-008-…md` unchanged | `technical-writer`: add a "Related/Amended by ADR-012" line |
| DR-12 | TC-223-25 "no `Set-Cookie` on any response" is proven at the handler level only. Through the full stack, a **session-path** request whose token the proxy refreshes carries the proxy's own `Set-Cookie` (by design, ADR-008 AC7). Capability paths never do (proxy skipped, no auth client). No leak: the guide runs at an opaque origin. | Minor | Undetermined | `proxy.ts` success path; `field-guide-route.test.ts` set-cookie assertions | `product-engineer`: scope TC-223-25 to handler-produced responses, like the H exemption |
| DR-13 | Roadmap mismatch (advisory): the `prd-repo-knowledge-views` Wave B row still reads `Not started` / "Entire wave", but S-220, S-221, S-222, S-224 and S-225 are merged on the integration branch (planner state file). S-219 (#513) is excluded and S-223 (#517) is open, so the wave is not complete and `In progress` is the correct status. No wave issue was looked up through porcelain (GraphQL refused); comparison used the planner state file and the issue's REST state. | Minor | Unintended | `docs/roadmap.md`; `workstream/planner-state-repo-knowledge-views-a-b.md` | `product-engineer`/`planner`: set the row to `In progress` with the merged stories |

Runbook coverage (FR-49b): **no finding**. The PR updates `docs/runbooks/panel-deployment.md` with the capability exemption, key derivation and rotation. No new script or workflow under `templates/` or `.github/workflows/`.

## Edge-case and randomized test outcomes

- RT-01 (path normaliser, seed 517001), RT-05 (proxy matcher incl. P5/P6, seed from the S-222 helper), RT-07 (route headers, seed 517002): all pass. Replay per `/TESTING.md`.
- Boundaries verified by tests: 16/17 segments, 255/256 code points, 1,024/1,025 total; 5 MiB inclusive; `exp = now` rejected, `now + 3,660` accepted, `+3,661` rejected; every single-character MAC change rejected; cross-repo and cross-SHA replay rejected with no lookup and no read.
- Failure triage: no randomized failure occurred; no inconclusive retries.

### Documentation structure

`checkDocsStructure` (from `llipe/dev-tasks` `core/checks`, run against this tree): 0 staleness findings. It reports 34 structural failures, all **pre-existing** and none introduced by S-223: runbook filenames not matching `runbook-<verb>-<object>.md`, missing frontmatter, and `docs/runbooks/README.md` not listing nine runbooks, including `panel-deployment.md`. This repository's `lint` does not run that check, so these are not gate failures here. Routing: `technical-writer` (FR-51), outside this story.

### Vocabulary conformance

`checkExportedIdentifiers` over the branch's added lines against `docs/domain/ubiquitous-language.md`: **no hits**.

## Recommendations

| Drift | Next step |
| --- | --- |
| DR-01 | `qa-engineer`/`developer`: WebKit run of `frame-assets.spec.ts` before the Wave B release |
| DR-02, DR-03, DR-04, DR-05, DR-12 | `product-engineer` drift reconciliation: test plan/matrix refresh (60 min, conditionals resolved), spec §6/§6.1/§8.6/§12.1 write-back, D-39 font-list clarification |
| DR-09 | `qa-engineer`: re-run against a real local Supabase; decide whether TC-223-42 joins CI |
| DR-10, DR-11 | `technical-writer`: `next dev` logging note; ADR-008 forward link |
| DR-13 | `product-engineer`/`planner`: roadmap Wave B row → `In progress` |
| DR-06, DR-07, DR-08 | No action needed |

**Merge blockers:** none. No security defect was found. The proxy exemption is exact and case-sensitive. The route fails closed on every capability path. The capability is constant-time verified, bound to repository, commit and expiry, and never logged. Header scoping matches D-23/D-34/D-38/D-39.
