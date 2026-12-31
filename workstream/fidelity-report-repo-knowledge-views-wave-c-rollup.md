# Fidelity Report: Repository Knowledge Views, Wave C "Viewers" (PRD-level rollup)

**Fidelity: High** | **Highest drift impact: Major** (WC-01: graph route not gzip-encoded, an S-224 defect confirmed live by the Wave C E2E; not introduced by Wave C) | **Critical: none** | **Security defects in Wave C code: none** (dependency advisories: §7 decision 5) | **Blocking gaps: none** | **CI on integration head `23f44c3`: green** (run 47566693514, 9/9 jobs `success`)

**Scope.**

- PRD `prd-repo-knowledge-views`, Wave C: stories S-226 to S-229, issues #520 to #523.
- Story PRs #564, #570, #571 and #572, merged into `integration/repo-knowledge-wave-c`.
- Diff `origin/main...23f44c3`: 63 commits, 123 files, +14,497/−365.
- Audit Mode, PRD-level rollup, grey-box. Run by `verifier` on 2026-12-05 for planner Phase 5.

All drift below is **advisory and non-blocking** to PR readiness and issue completion, and routes to `product-engineer`'s `activity-drift-reconciliation`. This audit adds to the `test`, `lint`, `format:check`, `typecheck` and `audit` gates; it does not replace them.

## Changelog

| Version | Date       | Change                                                   | Author   |
| ------- | ---------- | -------------------------------------------------------- | -------- |
| 1.0     | 2026-12-05 | Audit Mode PRD-level rollup for Wave C (S-226 to S-229)  | verifier |

## 1. What changed and why (plain language)

Each repository page in the panel now shows its two knowledge views. Before this wave, both tabs said "coming soon".

**Field guide tab.**

- The repository's own illustrated guide appears inside a locked frame. The guide's scripts cannot reach the panel or the operator's session.
- A strip above the frame says which commit is shown and when the guide was last written.
- The strip also says how far the guide has fallen behind the code, for example "Updated 12 days ago · 4 commits behind". It switches to a warning past 30 days or 100 commits.
- A link opens the guide full screen.
- The frame's access pass lasts one hour. After that, the tab offers a Reload button.

**Dependency graph tab.**

- The panel draws its own map of how the code fits together, from the graph file the toolkit's automation produces. It never uses the tool's own web page.
- Large maps open grouped into clusters, and each cluster can be expanded.
- The operator can search by name and filter by kind of item and kind of link. Uncertain links are hidden at first.
- Clicking an item highlights its neighbours and lists its links as text. A link jumps to the source file on GitHub at the commit shown.
- When the repository has a written summary of its graph, the summary appears beside the map, with any embedded HTML disabled.

**Automated browser tests.** A full set now runs on every change, against a stand-in for GitHub. It checks both tabs, the security walls and the 1,024-pixel minimum width.

**Not finished yet:**

- The graph is sent uncompressed. A large graph is about 6 MB, so this becomes a real slowdown once the next wave adds this repository's graph.
- One page view asks GitHub for a credential twice instead of once.
- Three behaviours need a product decision.
- The tests have never run in Safari's browser engine.
- The panel's web framework has known moderate security advisories. The fixed version is waiting on an upgrade decision.

## 2. PRD-level delivery (Wave C scope)

Wave C scope per D-17 and the PRD covers:

- FR-13 to FR-21;
- PRD §11 (keyboard operation and a text alternative);
- AC-2, AC-3 and AC-5 to AC-8;
- AC-13;
- the E2E halves of AC-4 and AC-9;
- the `/DESIGN.md` updates.

| Req | Short | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | ----- | ----------------- | ------------------- | ------------- | ------ |
| FR-13 | Sandboxed frame, no `allow-same-origin`, no rewrite | `FieldGuideTab.tsx` (`sandbox="allow-scripts allow-popups"`, `no-referrer`) | Task 1.x; D-38, D-40 | TC-226-*; TC-229-08…10, -12 | Pass |
| FR-14 | Chrome: banner, staleness, full screen, Reload | `FieldGuideTab.tsx`; opener `field-guide/open` | D-38, D-48 | TC-226-05, -18, -22, -23; TC-229 full-screen | Drift (Intended, D-48: the banner date is the guide's own commit date) |
| FR-15 | Staleness and its thresholds | `StalenessLabel.tsx`, `staleness-label.ts` | DF-44; D-11 | TC-226-06…10, SL-01…08, RT-14, TC-229-14 | Pass |
| FR-16 | Panel-native viewer, no `graph.html` | `GraphViewer`/`GraphCanvas` (sigma 4, `MultiUndirectedGraph`) | D-26, D-46 | TC-227-24, -25; TC-229-31 | Pass |
| FR-17 | Schema guard names both versions | S-224 guard; `GraphTab` error state | — | TC-227-21, -22; TC-229-17, -18 | Pass |
| FR-18 | Search, filters, uncertain toggle, focus, source link | `search.ts`, `filter.ts`, `focus.ts`, `links.ts` | G-33; DF-28…32 | TC-228-01…17, -23, -25…28; RT-10…12; TC-229-15 | Pass (WC-03 open) |
| FR-19 | Community view above 1,500 nodes, expand | `community.ts` | D-20; DF-29 | TC-227-09…13; RT-09; TC-229-16 (2,000 nodes) | Pass. Manual 5.5k-node check not run (WC-12) |
| FR-20 | Sanitised report; graph survives a report failure | `ReportPanel.tsx` (`react-markdown` 10.1.0, no raw HTML, no GFM); `graph.ts` degraded 200 + `no-store` | D-41, G-31 | TC-228-18…22, -24, -29; RT-13; TC-227-30, -31 | Pass |
| FR-21 | Tokens, dark-only | `tokens.css`, DESIGN.md 1.25…1.29 | D-21; DF-33 | TC-227-18…20; TC-229-21 (human review pending) | Drift (WC-04: edges solid, not dashed) |
| PRD §11 | Keyboard operation, text alternative | `GraphToolbar`, `NodePanel` incoming/outgoing lists | — | `keyboard-flow.test.tsx`; TC-229-19 real Tab presses | Pass |
| AC-2 | Not-present and retryable error states | `page.tsx`, `ArtifactState` (`pending` removed) | D-42, D-45 | TC-229-04, -05 | Drift (Intended, D-45) |
| AC-3 | riel-shaped guide loads via the proxy | Route + capability URL | D-38 | TC-229-06 + full-screen | Pass (`api.html` not exercised, WC-09) |
| AC-4 (E2E) | Raw traversal → 4xx, nothing read | S-222 route | — | TC-229-07 (8 × 404, zero contents calls), -29 | Pass |
| AC-5 | Script cannot reach parent, cookie or `/api` | Sandbox + CSP | D-07 | TC-229-08…10, -12 | Pass (some probes not asserted, WC-10) |
| AC-6 | Staleness thresholds | as FR-15 | — | TC-229-14 (31 d / 101 c warn; 29 d / 99 c do not) | Pass |
| AC-7 | Search, focus, toggle, source link at SHA | as FR-18 | — | TC-229-15 | Pass |
| AC-8 | Unsupported format names both versions | as FR-17 | — | TC-229-17, -18 | Pass |
| AC-9 (E2E) | No token in a body, header or HTML | `server-only`; bundle-secret scan 7/7 in CI | — | TC-229-13 (bodies and headers) | Pass. The log-line half is covered at L1/L2 only (WC-09) |
| AC-13 | No sideways scroll at 1,024 px | Page CSS | D-35 | TC-229-19 | Pass (partial against the carry-over, WC-11) |
| DESIGN.md | Staleness label, graph tokens and layout, §3.12 without `pending` | DESIGN.md 1.25 → 1.29 | — | Token tests | Pass |

**Story AC tally (from the per-story reports):**

| Story | Covered | Results |
| ----- | ------- | ------- |
| S-226 | 9/9 | 6 Pass, 2 Drift (Intended), 1 Pass by inspection that S-229 TC-229-19 later exercised |
| S-227 | 11/11 | All pass |
| S-228 | 6/6 | All pass |
| S-229 | 5/5 | All pass |

That is **31/31 story ACs covered, none uncovered**.

**Delivered end to end?** Yes. Every Wave C FR and AC has code and automated evidence. CI is green on the merged integration head.

**Still open:**

- one Major performance defect inherited from Wave B (WC-01);
- the write-back of already-decided deviations (WC-07);
- three product questions (WC-02, WC-03, WC-04);
- E2E hardening (WC-09 to WC-11).

**What this rollup verified itself:**

- Code:
  - the three module-level singletons;
  - the page's reader calls (`resolveHead`, `staleness` only);
  - the capability-key code paths;
  - the `absent`/`null` usage;
  - error codes added in this wave, against the spec.
- Tests and fixes:
  - the TC-229-19 test body;
  - fix commits `8ef82d6` and `9095870`.
- Checks and tooling:
  - `git grep` showing no deploy file sets `GITHUB_API_LOOPBACK_ORIGIN`;
  - both `core/checks` checkers;
  - `pnpm audit --prod` and the `audit` gate;
  - CI run 47566693514.

**What this rollup inherited without re-running:**

- per-test results, from the four story audits and CI run 47564812442;
- the stub-log and encoding observations.

## 3. Cross-story consistency

| Check | Finding | Item |
| ----- | ------- | ---- |
| **Token minting, page render against the field-guide route** (S-229 DR-02) | The stub log shows the page render and the route handler each minting with an identical body. Three server singletons are plain module-level variables: `app-token.ts` `productionProvider`, `reader.ts` `productionReader` and `capability.ts` `memo`. A per-bundle split is **inferred, not proven**. The page calls only `resolveHead` and `staleness` (D-40). So the observed page/route split can affect the token, private-key (`GetSecretValue`) and 60 s HEAD caches. The 64 MB LRU cap (D-25) would be duplicated only if the field-guide and graph route handlers are also separate instances, which nothing shows. The capability HMAC (page and opener) does no I/O and is unaffected. | WC-02 |
| **Capability expiry clock** (S-226 DR-05) | The page mints `exp` on the server clock (`renderInstantMs()`). `GuideFrame` compares against the browser clock, and the route checks the server clock. Spec §8.6 names no clock. If the clocks differ, Reload either appears early, or assets answer `FG_CAPABILITY_INVALID` briefly before Reload appears. There is no E2E evidence, because `frame-assets.spec.ts` is skipped in CI. | WC-05 |
| **Error-code vocabulary** | One condition has two names. For a missing capability key, the page shows `CAPABILITY_KEY_UNAVAILABLE`, while the route and opener answer `FG_INTERNAL` with cause `CAPABILITY_KEY_MISSING`. Codes added in this wave and absent from the spec: `CAPABILITY_KEY_UNAVAILABLE`, `GRAPH_NETWORK`, `GRAPH_RESPONSE_INVALID`, and log cause `REPORT_UPSTREAM`. Spec §6.2 asks for the upstream code instead of `REPORT_UPSTREAM`. (`TOKEN_SCOPE_REJECTED` is also absent from the spec but predates Wave C.) | WC-06 |
| **`absent` vs `null`** (S-228 DR-04) | The code is consistent: the wire value is `reportOmitted: null` (`graph.ts` L215, `graph-client.ts`, spec §8.5), and `absent` is only an internal key in `graph.ts` and `ReportPanel`. The docs are wrong: `docs/tech.md` L552 and the ADR-016 Context present `absent` as a wire value. | WC-13 |
| **Decision coverage** | D-44 is in spec §18 and §8.1. D-45, D-46 and D-48 are implemented and documented in tech.md and ADR-014…017, but not yet in spec §18 or the PRD/spec body. | WC-07 |
| **`pending` removal (D-42)** | Removed by S-227, which landed second as planned. DESIGN.md §3.12 is updated. | Consistent |
| **Cache headers (G-31)** | The degraded 200 sends `no-store`; a success sends `private, max-age=300`. | Consistent |

## 4. Rollup drift catalog

The `WC-nn` IDs are new to this rollup. The Sources column maps every per-story DR item and planner open item. Every item is **non-blocking**.

The Route column uses four values:

- **Expand**: task-list or issue expansion.
- **New issue**.
- **Write-back**: PRD or spec changelog write-back, which needs human confirmation.
- **Accept**.

| ID | Description | Impact | Intent | Sources | Route | Owner | Llipe decision |
| -- | ----------- | ------ | ------ | ------- | ----- | ----- | -------------- |
| WC-01 | The graph route's 200 has no `content-encoding: gzip` under `next start`, while the page HTML has it: 447,741 bytes sent for a 447,606-byte body. This contradicts S-224 AC5, spec §11 and tech.md §8. **Cause not established.** Whether the Fly edge compresses is unknown. This repository's real graph is about 6 MB (Wave D). | Major | Unintended | S-229 DR-01; S-224 F-09; TC-229-30 | New issue (`developer` fix), or Write-back (accept: S-224 AC5, spec §11, tech.md §8) | `developer` / `product-engineer` | **Yes** |
| WC-02 | Two token mints per page view. Probably per-bundle singletons (§3), which also split the key and HEAD caches. The TC-229-01 bound of ≤ 2 hides it, and TC-229-24 was not written. | Minor (Major if the LRU cap is shown to be duplicated) | Undetermined | S-229 DR-02; part of DR-05 | New issue (one cache per process, e.g. `globalThis`; then TC-229-24), or Write-back (spec §11, tech.md §8, D-25 wording) | `developer` / `product-engineer` | **Yes** |
| WC-03 | Collapsing the focused node's community keeps the focus, and the highlight moves to the super-node. No requirement or test covers this. | Minor | Undetermined | S-228 DR-02 | Write-back (pin in §8.5, plus one viewer test), or New issue (clear focus on collapse) | `product-engineer` (+ `qa-engineer` / `developer`) | **Yes** |
| WC-04 | INFERRED and AMBIGUOUS links are solid lines distinguished by colour and width; spec §10 says dashed or dotted. Aggregated community links always use the EXTRACTED token. | Minor | Undetermined | S-227 DR-03; DF-33; TC-229-21 | Write-back (accept for §10), or New issue (custom edge program) | `product-engineer` | **Yes** |
| WC-05 | The expiry check names no clock (§3). Expiry and Reload have no E2E evidence: `frame-assets.spec.ts` is skipped in CI, and it is also the only WebKit test. | Minor | Undetermined | S-226 DR-05; S-229 DR-06 | Write-back (spec §8.6 clock) + Expand (run `frame-assets` ungated against the stub, or add an expiry scenario) | `product-engineer`; `qa-engineer` | No |
| WC-06 | Error-code vocabulary (§3): two names for a missing capability key, four new codes not in the spec, and a generic log cause on the degraded 200. | Minor | Undetermined | S-226 DR-03; S-227 DR-02; S-227 DR-04 (codes) | Write-back (spec §6.2, §8.4, §8.6); optional New issue to unify the code | `product-engineer` | No |
| WC-07 | Write-back bundle for behaviour already decided. **Decisions:** D-45 (PRD AC-2, spec §8.4); D-46 (§5.1, §8.5); D-48 (story S-226 AC2, §10); §18 rows D-45…D-48. **Pins:** G-31 in §6.2 (DF-48); G-32 in §8.6 (DF-49); G-33 in §8.5 and S-228 AC4 (DF-50); `graphify_version` in the header strip (DF-52); duplicate node keeps the first; self-loops not drawn; "Group by community". **§8.5 rules:** search, filter, focus, link and report rules, and the Esc order. **Story wording:** S-228 AC5 link wording. | Minor | Intended | S-226 DR-01, DR-02; S-227 DR-04; S-228 DR-01; S-229 DR-10 | Write-back (the decisions are Llipe's; confirm the wording) | `product-engineer` | Wording only |
| WC-08 | Test plan v1.3 and traceability matrix updates. **Test plan:** TC-229-28 and SN-16 contradict D-44. TC-229-22 and task 4.0a use the wrong env-var name (the delivered name is `GITHUB_API_LOOPBACK_ORIGIN`). TC-229-32 describes the wrong CI step layout. RT-09 runs 120 iterations (plan 500) and is in a renamed file. The TC-229-01 bound is ≤ 2. **Matrix:** the Wave C `Observed`/`Result` columns still say "Not yet run". | Minor | Intended | S-227 DR-05; S-229 DR-04 | Expand (verifier Design refresh, plan and matrix v1.3) | `product-engineer` → `verifier` Design | No |
| WC-09 | E2E rows that were not written: TC-229-06 `api.html`; TC-229-11 (navigation, form POST, popup, `postMessage`); the server-log halves of -13 and -23; -24 (FR-9 cache); -25 (CDN/CSP). Each is covered at L1/L2 only. | Minor | Intended | S-229 DR-05 | New issue "Wave C E2E hardening", or Accept as L1-only | `qa-engineer` | No |
| WC-10 | E2E assertions that are missing or weak. **TC-229-30:** `test.fail` still wraps the seed and the fetch. **Probes recorded but not asserted:** `sendBeacon`, `indexedDB`, a request-side recorder, a WebSocket probe, the `eyJ` sentinel, and the `GetSecretValue` count. **TC-229-02** runs mid-suite, not at teardown. **TC-228-28** uses hand-built nodes, not the real fixtures. **No assertion** that the 502 `TOKEN_SCOPE` path logs a `[graph]` line at error level. | Minor | Unintended | S-229 DR-03, DR-07, DR-08; S-228 DR-03; planner S-227 QA gap | New issue (same as WC-09) | `qa-engineer` | No |
| WC-11 | TC-229-19 mostly closes the 1,024 px carry-over. It covers the File type popover, the no-results note, four real Tab presses, and the outline on two stops. Not exercised: the Relation popover, Tab through the side panel, and the search box focus indicator (its outline is removed). Task 1.12 is still ticked "verified". | Minor | Intended | S-226 DR-04; S-228 DR-05 | New issue (same as WC-09) + Expand (annotate 1.12) | `qa-engineer`; planner | No |
| WC-12 | Workstream hygiene. **Task list:** parent 1.0 is unchecked although 1.19 is satisfied by the E2E. Parent 2.0 is checked while 2.24 (manual: 5.5k nodes in under 2 s) is open; 2.24 needs S-230's `docs/graph/graph.json`. **PR #572:** the body cites the old head and run. **S-229:** test-first is not separately evidenced (`51589bb`). | Minor | Unintended | S-227 DR-07; S-229 DR-12 | Expand (fix the parents; carry 2.24 to S-230) | planner / `developer` | No |
| WC-13 | Docs accuracy. **tech.md:** §8 and ADR-016 present `absent` as a wire value. §16 cites D-41 for `react-markdown`. §16's front-end pins are stale (pre-existing). §11/§12 lack the bundle CI gates. **TESTING.md:** ~L360 says install hard-rejects Node 26, but `engines` is `>=24 <27`. **Runbook:** `last_verified: never` is stale and fails docs-structure (§6). | Minor | Unintended | S-228 DR-04; S-229 DR-09; planner notes | Expand (docs task) | `technical-writer` (TESTING.md line: `qa-engineer`) | No |
| WC-14 | The roadmap Wave C row is stale. Issues/PRs lists only #520…#523, without #564, #570, #571 and #572. "Entire wave in progress" contradicts four merged stories (trigger 4). | Minor | Unintended | S-229 DR-11 | Expand (planner edits the row in the consolidated PR) | planner | No |

**Closed within the wave (verified):**

- S-227 DR-01: CI red on RT-09. Fixed by `8ef82d6`.
- S-227 DR-08: ADR-015 wording. Fixed by `9095870`.
- S-227 DR-06: bundle scans not in CI. Both scans run 7/7 with zero skips (run 47564812442).
- S-226 manual 1.19: covered by the `RKV AC-3` E2E against `next start`.
- S-226 DR-04 and S-228 DR-05: mostly closed by TC-229-19. The remainder is WC-11.

**Process notes (not routed):**

- S-227 git-guard re-issue: accepted by Llipe, and handoffs were tightened.
- `28bbc01` trailer: names the wrong model; not rewritten.
- S-229 memo: written to `kb`; accepted.
- Story-ID collision: `workstream/fidelity-report-S-229.md` belongs to Control Tower S-229 (#497), not to this PRD.

## 5. Edge-case and randomized outcomes

Taken from the per-story reports. This audit did not re-run them.

| Tactic | Seed | Iterations | Outcome |
| ------ | ---- | ---------- | ------- |
| RT-09 (model and community properties) | 521001 | 120 by default; 500 via `RT09_ITERATIONS=500` (S-227 audit: pass, 4.08 s) | Pass. Explicit 30 s timeout since `8ef82d6`. Replay command is in the `graph-model.property.test.ts` header |
| RT-10 (search) | 522001 | 5,000 | Pass |
| RT-11 (filter) | 522002 | 3,000 | Pass |
| RT-12 (source link) | 522003 | 5,000 | Pass |
| RT-13 (hostile report Markdown) | 522004 | 2,000 | Pass |
| RT-14 (staleness label) | 520001 | Plan count | Pass |

Replay any of them with `TEST_SEED=<seed> pnpm --filter panel exec vitest run <file> -t "<RT id>"`.

**No randomized failure**, so no triage was needed.

**Security-negative evidence:**

- 87 security-negative tests in S-228.
- 35 D-44 parser-regression negatives in S-229.
- 180 L1 origin cases.
- In CI: path traversal returned 8 × 404, and every sandbox probe was contained.

## 6. Roadmap, runbook, documentation structure and vocabulary

**Roadmap (Wave C row).** WC-14 records the trigger-4 mismatch. Trigger 1 depends on when the row moves to `Done`. The roadmap has precedent both ways:

- bug-fix Wave A was set `Done` in its own consolidated PR;
- Control Tower Wave B stayed `In progress` while an infra pass was pending.

Wave C has no infra scope, so the planner can choose:

- **(a)** Set `Done` in the consolidated PR. "What's missing" then lists the follow-ups: WC-01 to WC-04 decisions, WC-07 write-back, the WC-09 to WC-11 hardening issue, 2.24 moving to S-230, WebKit, and the Next.js upgrade.
- **(b)** Keep `In progress` and correct the Issues/PRs and "What's missing" columns. The row is then flipped after merge.

Option (a) avoids a stale row on `main`.

**FR-49a runbook coverage: satisfied.**

- `.github/workflows/ci.yml` changed in `a6c6f85`.
- `docs/runbooks/runbook-triage-ci-quality-gates.md` and its index row were updated in the same story PR (#572: `23714d9`, `7fd2c5e`).
- No `templates/scripts/` change and no `infra-engineer` change kind.

**FR-49b** does not fire: no task list has three or more setup, configuration or migration steps without a runbook.

**Documentation structure.** This repository has no `core/checks`, so `checkDocsStructure` was run from the dev-tasks checkout at `b6e875d` (2026-11-17, `dist/`). This repository does not lint with it.

- Result at HEAD: **22 failures, 0 staleness**.
- 21 failures are legacy runbook filename and front-matter issues in files Wave C did not touch.
- The A–B rollup reported 20. The two new ones are `control-tower.md` (filename and front matter), added by another PRD.
- One failure is on a file Wave C touched: `runbook-triage-ci-quality-gates.md` has `last_verified` set to a non-date. It predates the wave and is fixed by WC-13 (`2026-12-05`, run 47564812442).
- No baseline against `main` is given: a docs-only extract made the `related` paths look missing, so that baseline was discarded.

**Vocabulary conformance.** `checkExportedIdentifiers` was run on the 14,497 added lines of `origin/main...HEAD` against `docs/domain/ubiquitous-language.md`. Result: **0 hits**. Advisory (D-63).

## 7. Decisions needed from Llipe

1. **WC-01, gzip on the graph route.** Fix it (new `developer` issue, before Wave D adds the ~6 MB graph), or accept it and write back S-224 AC5, spec §11 and tech.md §8.
2. **WC-02, double mint.** Require one token, key and HEAD cache per process, or accept per-bundle caches and reword spec §11, tech.md §8 and D-25.
3. **WC-03, collapse while focused.** Keep the focus (pin current behaviour), or clear the focus on collapse.
4. **WC-04, uncertain-link style.** Accept solid lines distinguished by colour and width (write back spec §10), or ask for a dashed edge program later.
5. **Next.js upgrade.** `next` is pinned at 16.4.1, the same as on `main`.
   - `pnpm audit --prod` lists 7 moderate `next` advisories (patched at ≥ 16.4.5) and 4 low or moderate `fast-uri` advisories.
   - The `audit` gate passes, because its threshold is high.
   - Upgrade before the `panel` release, or defer.
6. **WebKit (OI-11).** Run `frame-assets.spec.ts` on WebKit before `panel-v1.3.0`, or accept the Safari risk explicitly for the frame cookie, CORP and font behaviour (D-38, D-39).

**Actions for Llipe (not decisions):**

- Review the TC-229-21 graph screenshots (`playwright-report` artifact, run 47564812442).
- Confirm the WC-07 write-back wording.
- Run manual check 2.24 once S-230 lands the real graph.

## 8. Release-readiness notes for the panel deploy

- **WebKit has never run any test.** CI installs only Chromium. The `webkit` project matches only `frame-assets.spec.ts`, which is skipped. Decision 6.
- **Next.js advisories.** Decision 5.
- **Gzip.** After the deploy, check the live response: `curl -sI -H 'Accept-Encoding: gzip'` against an authenticated `/api/repositories/<id>/graph/<sha>`, then look for `content-encoding`.
- **Capability key.** Without `SUPABASE_SERVICE_ROLE_KEY` the Field guide tab shows `CAPABILITY_KEY_UNAVAILABLE`. This fails closed.
- **D-44 override.** Safe: no deploy file sets `GITHUB_API_LOOPBACK_ORIGIN`.
- **CI on the integration head.** Green at `23f44c3`. `live-tail.spec.ts` Scenario 3 flaked once earlier; it is outside Wave C.

## 9. Recommendations

| Item | Next step |
| ---- | --------- |
| WC-01 to WC-04 | Llipe decides (§7). Then `product-engineer` routes each item to a new issue or a write-back. |
| WC-05 to WC-08 | `product-engineer`: one write-back pass with human-confirmed wording. Targets: spec v1.8, PRD v1.6, stories v1.7, test plan and matrix v1.3. |
| WC-09 to WC-11 | `qa-engineer`: one new issue, "Wave C E2E hardening". Include WebKit execution if decision 6 says so. |
| WC-12, WC-14 | Planner, in the consolidated PR: task-list parents, the roadmap row, and a refresh of the PR body. |
| WC-13 | `technical-writer`: the docs fixes and the runbook's `last_verified` date. `qa-engineer`: the TESTING.md Node line. |

## Resolution log

| Date       | Item | Resolution |
| ---------- | ---- | ---------- |
| 2026-12-31 | WC-02 (S-229 DR-02) | D-49, issue #592, PR #595: one shared token cache per server process; one mint per page view (TC-229-01, TC-229-24). Spec v1.9 §8.1, §11; tech.md 1.83. |
| 2026-12-31 | WC-03 (S-228 DR-02) | D-50, issue #593, PR #594: collapse moves focus to the community button. Spec v1.9 §8.5; DESIGN.md 1.30. "Group by community" with a focused node is still open. |
| 2026-12-31 | WC-04 (S-227 DR-03, DF-33) | D-51: solid uncertain edges accepted with the TC-229-21 review (Llipe, 2026-12-27). Spec v1.9 §10. |
