# Implementation Plan - Repository Knowledge Views, Wave C (viewers)

Source: `workstream/user-stories-prd-repo-knowledge-views.md` (v1.6), S-226–S-229
PRD `docs/requirements/prd-repo-knowledge-views.md` v1.5 · spec `workstream/specification-prd-repo-knowledge-views.md` v1.6 · decisions `workstream/decisions-repo-knowledge-views.md` · test plan `workstream/test-plan-prd-repo-knowledge-views.md` v1.2 and matrix v1.2 (verifier Design refresh 2026-12-04)

> Note: Integration branch `integration/repo-knowledge-wave-c` (from `main` at `c0ea0c6`), one PR per story into it. Strictly sequential: S-226 → S-227 → S-228 → S-229. Package: `panel` (from the `docs/tech.md` Package Map); CI and `TESTING.md` use `[repo root]`. No infra scope in this wave: no migration, no platform write.

> Note: Decisions pinned at planning (2026-12-04, Llipe approved with the Wave C plan):
> - **G-32 → mint at page render.** The page server component mints the capability for the server-resolved HEAD SHA (an HMAC, no I/O) and passes `src` and `exp` to the client tab. The `<iframe>` mounts only when the Field guide tab is shown (D-40). If `exp ≤ now` when the tab is shown or later, the tab renders the Reload control instead of (or over) the frame; Reload re-renders the page (`router.refresh()`), which mints a fresh capability. No server action.
> - **G-31 → `no-store`.** The degraded graph 200 (`report: null, reportOmitted: "upstream_error"`, D-41) sends `Cache-Control: no-store`, so neither the browser nor the server remembers the failure. A full success keeps `private, max-age=300`.
> - **G-33 → `^L[1-9][0-9]*$`.** A `#L` anchor only for a positive line number without leading zeros; `L0`, `L01`, `L12-L20`, `null`, `""` and absent → the link without an anchor.
> - **New dependencies allowed**, exact-pinned, `pnpm run audit` clean: `sigma`, `graphology`, `graphology-layout-forceatlas2` (S-227, D-26); one Markdown renderer with raw HTML disabled (S-228, FR-20). Any other new runtime dependency needs a planner decision first.
> - **D-44** (S-229): `GITHUB_API_ORIGIN` override honoured only for a loopback origin (`127.0.0.1`/`localhost`), with L1 tests for accepted and rejected values.
> - **D-45** (S-226): a guide folder without `index.html` shows the route's `FG_NOT_FOUND` in the frame; accepted limitation, no server check.
> - **D-46** (S-227): `MultiUndirectedGraph`; keep original source/target; count each link once in community weights.
> - **D-47**: Wave C test titles are prefixed `RKV` (ID collision with `prd-control-tower`).
> - Carry from Wave B: **never mutate reader bytes** (S-221 DR-05); whichever of S-226/S-227 lands second removes `pending` (D-42) — S-227 by sequence.

## Relevant Files

- `panel/components/repositories/FieldGuideTab.tsx` - Field guide frame, header strip, Reload, opener link (S-226)
- `panel/components/repositories/StalenessLabel.tsx`, `StalenessLabel.module.css` - `Updated {n} days ago · {m} commits behind`, warning token (S-226)
- `panel/components/repositories/FieldGuideTab.module.css` - Header strip, frame height and Reload panel (S-226)
- `panel/components/repositories/RepositoryTabs.tsx` - Publishes the selected tab (`useSelectedRepositoryTab`) so the frame mounts on show (S-226, D-40)
- `panel/lib/knowledge/staleness-label.ts` - Label wording (DF-44 forms) and the §7.1 UTC date, client-safe (S-226)
- `panel/app/(panel)/repositories/[id]/page.tsx` - Mints the capability at render (G-32); server-renders HEAD, staleness and runs only (D-40)
- `panel/lib/knowledge/capability.ts` - Existing signer (`CAPABILITY_TTL_SECONDS = 3,600`); read-only use from the page
- `panel/lib/knowledge/csp.ts` - Drop `ttf`/`otf` from `FIELD_GUIDE_FONT_EXTENSIONS` (D-43 clean-up)
- `panel/components/graph/GraphViewer.tsx`, `GraphCanvas.tsx`, `GraphViewer.module.css` - Dynamic-imported client viewer and sigma 4 canvas (S-227)
- `panel/components/repositories/GraphTab.tsx`, `GraphTab.module.css` - Graph tab shell: on-demand browser fetch, `next/dynamic` viewer, browser Retry (S-227, D-40)
- `panel/lib/knowledge/graph-client.ts` - Client-safe graph route request and envelope mapping (S-227, CT-08)
- `panel/lib/graph/model.ts`, `community.ts`, `layout.ts`, `layout.worker.ts`, `create-layout-worker.ts`, `color.ts` - graphology model, community collapse, layout controller and session cache, ForceAtlas2 worker, token colour mapping (S-227)
- `panel/lib/knowledge/graph.ts` - D-41 report-failure 200 and G-31 cache header (S-227)
- `panel/lib/knowledge/artifact-state.ts`, `panel/components/ArtifactState.tsx` - Remove `pending` (D-42, S-227)
- `panel/styles/tokens.css`, `DESIGN.md` - Graph tokens (S-227), staleness label (S-226), §3.12 without `pending`
- `panel/package.json`, `pnpm-lock.yaml` - Exact pins (S-227, S-228)
- `panel/components/graph/GraphToolbar.tsx`, `NodePanel.tsx`, `ReportPanel.tsx` - Search, filters, focus, side panel (S-228); `GraphViewer.tsx`, `GraphCanvas.tsx`, `GraphViewer.module.css` wire them in (S-228)
- `panel/lib/graph/search.ts`, `filter.ts`, `links.ts`, `focus.ts` - Ranking, filter predicate and neighbourhood, source-link builder, focus highlight styles (S-228); `community.ts` gains a visibility argument and `viewKeyOf` (S-228)
- `panel/lib/github/app-token.ts`, `client.ts` - D-44 loopback-only `GITHUB_API_LOOPBACK_ORIGIN` override (`loopbackApiOrigin`, `githubApiOrigin`), resolved per call for the mint and every read (S-229)
- `panel/tests/e2e/github-stub.ts` - Local `api.github.com` + Secrets Manager stub on fixed port 54391: recorded routes, 501 otherwise, fault injection, request log, `/__stub/` control endpoints (S-229)
- `panel/tests/e2e/fixtures/stub-port.ts`, `global-setup.ts`, `global-teardown.ts` - Stub port constants; start and stop the stub (S-229)
- `panel/tests/e2e/fixtures/repo-knowledge-seed.ts` - Fixture installation and fresh `fixture/{name}-{hex}` repository rows, cleanup (S-229)
- `panel/tests/e2e/fixtures/repo-knowledge/**` - riel-shaped guide with sandbox probe `sec/escape.html`, 2,000- and 200-node graphs, report, v2 graph, README (S-229)
- `panel/tests/e2e/repository-page.spec.ts`, `repository-field-guide.spec.ts`, `repository-graph.spec.ts`, `repository-security.spec.ts` - Wave C E2E and security-negative scenarios, titles `RKV …` (S-229); `repository-wave-b.spec.ts` header updated
- `panel/playwright.config.ts` - Stub wiring: `GITHUB_API_LOOPBACK_ORIGIN`, `AWS_ENDPOINT_URL_SECRETS_MANAGER` (S-229)
- `panel/.prettierignore` - repo-knowledge JSON/Markdown fixtures kept byte-identical (S-229)
- `.github/workflows/ci.yml` - Bundle secret scan (`RUN_BUNDLE_SECRET_TEST=1`) then bundle graph-split scan (`RUN_BUNDLE_GRAPH_SPLIT_TEST=1`), step-level flags, fail on skip; Playwright report artifact (OI-12, DF-53, S-229)
- `TESTING.md` - GitHub stub, D-44 override, fixture layout, bundle flags (S-229)
- `docs/runbooks/runbook-triage-ci-quality-gates.md`, `docs/runbooks/README.md` - Bundle steps and E2E stub triage (FR-49a, S-229)
- Tests (DF-47): node-side `.ts` tests under `panel/tests/unit/**` (`csp.test.ts`, `graph-model.test.ts`, `graph-route.test.ts`, `search.test.ts`, `filter.test.ts`, `links.test.ts`); jsdom `.tsx` component tests under `panel/tests/component/**` (`repositories/FieldGuideTab.test.tsx`, `repositories/StalenessLabel.test.tsx`, `repository-page.test.tsx`, `ArtifactState.test.tsx`, `GraphViewer.test.tsx`, `GraphToolbar.test.tsx`, `NodePanel.test.tsx`, `report.test.tsx`). Test plan v1.2 §2.4 is authoritative for locations. S-226 added `panel/tests/unit/static/no-same-origin.test.ts` (TC-226-03, -20) and `panel/tests/unit/knowledge/staleness-label.property.test.ts` (RT-14). S-227 added `panel/tests/unit/graph/{graph-model,community,layout,color,graph-fixtures}.test.ts`, `graph-model.property.test.ts` (RT-09), `panel/tests/unit/static/{graph-imports,no-pending-variant}.test.ts`, `panel/tests/unit/design-tokens.test.ts`, `panel/tests/unit/bundle-graph-split.test.ts` (scan-only, `RUN_BUNDLE_GRAPH_SPLIT_TEST=1`), `panel/tests/component/graph/GraphViewer.test.tsx`, `panel/tests/helpers/graph-gen.ts`, fixtures `communities-7.json` and `duplicates.json`. S-229 added `panel/tests/unit/github/api-origin.test.ts` (TC-229-28, D-44), `panel/tests/unit/e2e-github-stub.test.ts` (stub contract against the real reader) and two cases in `panel/tests/unit/graph/graph-fixtures.test.ts` (E2E graph fixtures). S-228 added `panel/tests/unit/graph/{search,filter,links,focus,report-renderer}.test.ts`, `{search,filter,links}.property.test.ts` (RT-10…12), `panel/tests/component/graph/{GraphToolbar,NodePanel,report,keyboard-flow}.test.tsx`, `report.property.test.tsx` (RT-13) and `panel/tests/helpers/fake-sigma.ts`

## Tasks

- [ ] 1.0 Implement Story S-226 - https://github.com/llipe/dev-tasks-agent-fleet/issues/520: Field guide tab — frame, header strip and staleness
  - [x] 1.1 [panel] Write failing tests first (test plan TC-226-*, incl. TC-226-21…25):
    - `StalenessLabel`: text and warning class at 30/31 days and 100/101 commits; 0 behind;
    - `FieldGuideTab`: iframe `src` is the capability URL, `sandbox="allow-scripts allow-popups"` (never `allow-same-origin`), `referrerpolicy="no-referrer"`, descriptive `title`;
    - no `<iframe>` and no field-guide request while another tab is selected (D-40);
    - Reload shown once `exp` has passed, with an injected clock, including the tab first shown after expiry (D-38, G-32);
    - opener link `/repositories/{id}/field-guide/open?sha={sha}`, `target=_blank rel="noopener noreferrer"`, and no raw capability URL rendered as text or link;
    - `not-present` names `docs/field-guide/index.html`; `error` with Retry; never `pending` (D-42)
  - [x] 1.2 [panel] Mint the capability in `page.tsx` at render for the server-resolved HEAD SHA and pass `src`/`exp` to the tab; no GitHub read is added for the guide (G-32, D-38, D-40)
  - [x] 1.3 [panel] Implement `StalenessLabel.tsx` from the existing staleness result (warning token above the threshold, D-11)
  - [x] 1.4 [panel] Implement `FieldGuideTab.tsx`: header strip (linked short SHA, commit date, staleness label, "Open full screen" via the opener); frame mounted on show; Reload control re-renders with a fresh capability (D-38, D-40, FR-14, FR-15)
  - [x] 1.5 [panel] Layout: frame fills the content region and scrolls internally; no sideways page scroll at 1,024 px (D-35, AC-13)
  - [x] 1.6 [panel] Bytes are never mutated: no rewriting in the tab or route, nothing writes into the shared cache entry (FR-13, S-221 DR-05)
  - [x] 1.7 [panel] D-43 clean-up: `FIELD_GUIDE_FONT_EXTENSIONS` = `["woff", "woff2"]`; test asserts the list and that `.ttf`/`.otf` still answer 415 (D-43)
  - [x] 1.8 [repo root] `DESIGN.md`: staleness label (normal and warning)
  - [x] 1.9 Verify Acceptance Criterion: capability `src`, sandbox, referrer policy, title; never `allow-same-origin` (FR-13)
  - [x] 1.10 Verify Acceptance Criterion: header strip and opener link; no raw capability URL for copying (FR-14, FR-15, D-38)
  - [x] 1.11 Verify Acceptance Criterion: `not-present` path and retryable `error` (FR-10, AC-2)
  - [x] 1.12 Verify Acceptance Criterion: fills content region; no sideways scroll at 1,024 px (AC-13, D-35)
  - [x] 1.13 Verify Acceptance Criterion: DESIGN.md staleness label documented
  - [x] 1.14 Verify Acceptance Criterion: mount on show; page server-renders HEAD, staleness and runs only (D-40)
  - [x] 1.15 Verify Acceptance Criterion: Reload after expiry (D-38)
  - [x] 1.16 Verify Acceptance Criterion: bytes never mutated
  - [x] 1.17 Verify Acceptance Criterion: no `pending` in the Field guide tab (D-42)
  - [x] 1.18 Edge cases: guide at HEAD (0 behind); guide absent; retry after upstream error; tab first shown after the capability expired
  - [ ] 1.19 Manual: riel-shaped fixture renders; full screen opens in a new tab (`next build` + `next start`) — NOT RUN (S-226): needs a Supabase-backed session and the S-229 GitHub stub; `next build` compiled and type-checked locally, then Next.js stopped on a security-advisory notice before start. Carried to S-229 (TC-229-19, E2E). S-229: covered by `RKV AC-3 riel-shaped guide …` and `RKV AC-3 Open full screen …` against `next start` in CI run 47560645156.
  - [x] 1.20 AC-to-test mapping: AC1–AC9 → `FieldGuideTab.test.tsx`, `StalenessLabel.test.tsx`, `repository-page.test.tsx`, field-guide route tests; E2E in S-229
  - [x] 1.21 Run Tests: `pnpm run test` (all vitest projects; `test:unit` alone skips `tests/component/**`), `pnpm run validate`

- [x] 2.0 Implement Story S-227 - https://github.com/llipe/dev-tasks-agent-fleet/issues/521: Graph viewer core — rendering, community view, layout, tokens
  - [x] 2.1 [panel] Add `sigma`, `graphology`, `graphology-layout-forceatlas2` exact-pinned; `pnpm run audit` clean (D-26)
  - [x] 2.2 [panel] Write failing L1 tests (`graph-model.test.ts`): undirected build; links with missing endpoints dropped and counted; community collapse (member counts, highest-degree label, aggregated weighted edges); threshold 1,500 vs 1,501 (FR-19, D-20); zero nodes; single community; one huge community
  - [x] 2.3 [panel] Write failing route tests (`graph-route.test.ts`, D-41): report read failing with 503, `CredentialError`, `TokenScopeError` → 200 with `report: null, reportOmitted: "upstream_error"` and `Cache-Control: no-store` (G-31); not remembered (next request reads again); `graph.json` and commit-date failures still 502 `GRAPH_UPSTREAM`; full success keeps `private, max-age=300`
  - [x] 2.4 [panel] Write failing jsdom tests (`GraphViewer.test.tsx`, sigma mocked at the module boundary): state per envelope (`too-large` with size, `unsupported` with versions, `malformed` with path); `GRAPH_NOT_FOUND`/`GRAPH_UNAUTHORIZED` → `error` with code, never `not-present` (spec §8.4); fetch on first open only, and on mount for `?tab=graph`; switching away and back makes no second request (D-40)
  - [x] 2.5 [panel] Write failing page test (`repository-page.test.tsx`): server render makes no graph read for every `?tab=` (D-40)
  - [x] 2.6 [panel] Implement `lib/graph/model.ts` (`MultiUndirectedGraph`, duplicate/reversed/self-loop links kept) and `community.ts` (each link counted once in aggregated weights) (D-46)
  - [x] 2.7 [panel] Implement `layout.worker.ts`: ForceAtlas2 in a web worker, stop on settle or at 3 s; positions cached per `(repoId, sha)` for the session
  - [x] 2.8 [panel] Implement `GraphViewer.tsx` (client, dynamic import on the Graph tab only) and `GraphCanvas.tsx`; header strip: short SHA, commit date, `graphify_version` (D-26)
  - [x] 2.9 [panel] Tokens `--graph-node-{code,rationale,concept,other}`, `--graph-edge-{extracted,inferred,ambiguous}`, `--graph-focus`, `--graph-dim` (dark values) in `tokens.css`; colour by `file_type`, edge style by `confidence` (FR-21, D-21)
  - [x] 2.10 [panel] Implement D-41 in `lib/knowledge/graph.ts` with the G-31 header
  - [x] 2.11 [panel] Remove `pending` from `ArtifactStateProps`, `artifact-state.ts`, `ArtifactState.tsx` and their tests (D-42)
  - [x] 2.12 [repo root] `DESIGN.md`: graph tokens; §3.12 without `pending` (D-42)
  - [x] 2.13 Verify Acceptance Criterion: dynamic import; no sigma/graphology in other pages' bundles (static scan of `.next` chunks) (D-26)
  - [x] 2.14 Verify Acceptance Criterion: exact pins; audit clean
  - [x] 2.15 Verify Acceptance Criterion: missing endpoints dropped and counted in the footer
  - [x] 2.16 Verify Acceptance Criterion: community view above 1,500 nodes; expand by Enter or click (FR-19, D-20)
  - [x] 2.17 Verify Acceptance Criterion: worker layout, 3 s stop, per-`(repoId, sha)` cache
  - [x] 2.18 Verify Acceptance Criterion: tokens in `tokens.css` and DESIGN.md (FR-21, D-21)
  - [x] 2.19 Verify Acceptance Criterion: error states via `ArtifactState` (FR-17, AC-8)
  - [x] 2.20 Verify Acceptance Criterion: header strip
  - [x] 2.21 Verify Acceptance Criterion: on-demand load (D-40)
  - [x] 2.22 Verify Acceptance Criterion: report upstream failure (D-41, G-31)
  - [x] 2.23 Verify Acceptance Criterion: no `pending` anywhere (D-42)
  - [ ] 2.24 Manual: this repository's graph (≈5,500–6,000 nodes) interactive within 2 s on a laptop — NOT RUN (S-227): no `docs/graph/graph.json` in this repository yet (S-230), and the page needs a Supabase-backed session plus the S-229 GitHub stub. Supporting evidence only: model build 19 ms and community view 12.7 ms for a generated 5,500-node / 16,567-link graph (251 communities) under Node. Carried to S-229/S-230 (TC-227-27).
  - [x] 2.25 AC-to-test mapping: AC1–AC8 → `graph-model.test.ts`, `GraphViewer.test.tsx`; AC9 → `GraphViewer.test.tsx`, `repository-page.test.tsx`; AC10 → `graph-route.test.ts`; AC11 → static scan; visual check in S-229 (TC-227-28…32)
  - [x] 2.26 Run Tests: `pnpm run test`, `pnpm run audit`, `pnpm run validate`

- [x] 3.0 Implement Story S-228 - https://github.com/llipe/dev-tasks-agent-fleet/issues/522: Graph viewer interactions — search, filters, focus, report
  - [x] 3.1 [panel] Add one Markdown renderer exact-pinned with raw HTML disabled; `pnpm run audit` clean (FR-20)
  - [x] 3.2 [panel] Write failing L1 tests: search ranking (case-insensitive prefix before substring, top 20, regex characters treated literally, no hits); filter predicate (`file_type`, `relation`, INFERRED/AMBIGUOUS hidden by default); link builder: `source_file: ""` → no link; `source_location` `null`, `""`, absent, `L0`, `L01`, `L12-L20` → no anchor; `L42` → `#L42` (OI-03, G-33)
  - [x] 3.3 [panel] Write failing jsdom tests: `/` focuses search; keyboard flow through toolbar and side panel; Esc clears focus; a `<script>` in the report renders as text, no element; report links `target=_blank rel="noopener noreferrer"`; `report: null` reasons for `reportOmitted` absent, `too_large`, `upstream_error` (D-41)
  - [x] 3.4 [panel] Implement `lib/graph/search.ts`, `filter.ts`, `links.ts` (spec §8.5; G-33 rule `^L[1-9][0-9]*$`)
  - [x] 3.5 [panel] Implement `GraphToolbar.tsx` (search, multi-select filters, INFERRED/AMBIGUOUS toggle) (FR-18)
  - [x] 3.6 [panel] Implement focus: node + 1-hop neighbourhood highlighted, the rest dimmed (`--graph-focus`, `--graph-dim`); Esc clears
  - [x] 3.7 [panel] Implement `NodePanel.tsx` (incoming/outgoing relations as text, GitHub link at the SHA) and `ReportPanel.tsx` (FR-18, FR-20, AC-7)
  - [x] 3.8 [panel] Layout: side panel beside the canvas at 1,024 px without sideways scroll (D-35)
  - [x] 3.9 Verify Acceptance Criterion: search (FR-18)
  - [x] 3.10 Verify Acceptance Criterion: filters and default-hidden INFERRED/AMBIGUOUS (FR-18)
  - [x] 3.11 Verify Acceptance Criterion: focus and Esc
  - [x] 3.12 Verify Acceptance Criterion: side panel relations and source link rule (FR-18, AC-7, OI-03, G-33)
  - [x] 3.13 Verify Acceptance Criterion: report rendering and `report: null` reasons (FR-20, D-41)
  - [x] 3.14 Verify Acceptance Criterion: keyboard-operable; 1,024 px layout (D-35) — jsdom tab order and a static CSS check (`minmax(0, 1fr) 280px`, `min-width: 0`, wrap anywhere); the rendered 1,024 px check is TC-229-19 (S-229)
  - [x] 3.15 Edge cases: no hits; regex characters in a label; node with no neighbours; report absent, too large or unreadable; external node; empty or missing location
  - [x] 3.16 AC-to-test mapping: AC1–AC6 → `GraphToolbar.test.tsx`, `NodePanel.test.tsx`, `report.test.tsx`, `search.test.ts`, `filter.test.ts`, `links.test.ts`
  - [x] 3.17 Run Tests: `pnpm run test`, `pnpm run audit`, `pnpm run validate` — locally lint, format:check, typecheck, audit and vitest `--project unit --project component` (4,949 passed); the `integration` project needs local Supabase and runs in CI on the PR

- [x] 4.0 Implement Story S-229 - https://github.com/llipe/dev-tasks-agent-fleet/issues/523: E2E with a GitHub stub and security-negative scenarios
  - [x] 4.0a [panel] Write failing L1 tests, then add the loopback-only `GITHUB_API_ORIGIN` override in `lib/github/app-token.ts`: `http://127.0.0.1[:port]` and `http://localhost[:port]` accepted; any other value (https, other host, userinfo, path) ignored → `https://api.github.com` (D-44)
  - [x] 4.1 [panel] Implement `tests/e2e/github-stub.ts`: local HTTP stub for token mint, commits, compare and raw contents; panel points at it via the D-44 override; Secrets Manager faked at the existing E2E boundary (D-29)
  - [x] 4.2 [panel] Fixtures under `tests/e2e/fixtures/repo-knowledge/`: riel-shaped guide (`index.html`, `internals.html`, two WebP screens), 2,000-node and 200-node `graph.json`, `GRAPH_REPORT.md`
  - [x] 4.3 [panel] Scenarios named `AC-N …` covering PRD AC-1 to AC-8 and AC-13 (at 1,024 px, D-35)
  - [x] 4.4 [panel] Security-negative scenarios: traversal URLs → 4xx; guide script attempting `parent.document`, `document.cookie`, `fetch('/api/…')` fails; full-screen URL opened directly is sandboxed (`window.origin === "null"`); no response body or header contains the stub's token string (AC-4, AC-5, AC-9)
  - [x] 4.5 [panel] Route wiring scenario: anonymous → 401, signed in → served, for the field-guide and graph routes (S-224 F-08)
  - [x] 4.6 [panel] Live gzip check through the running server (S-224 F-09, TC-224-19) — run; F-09 confirmed: the graph route is not gzip-encoded under `next start` (page HTML is). Kept as a `test.fail` expected failure; routed to the planner
  - [x] 4.7 [panel] Run the D-40 checks in the browser: no graph request until the Graph tab opens; no iframe until the Field guide tab shows
  - [x] 4.8 [repo root] `.github/workflows/ci.yml`: set `RUN_BUNDLE_SECRET_TEST=1` for the panel job so `bundle-secrets.test.ts` runs in CI, and run the S-227 bundle-split scan (2.13) in the same job after it, sequentially, since both build `.next` (OI-12, DF-53, TC-229-32)
  - [x] 4.9 [repo root] Test plan / matrix: rows still written for 390 px → 1,024 px (D-35, OI-07), if the Design refresh left any — none left for panel pages in v1.2 (remaining 390 px rows are guide-content TC-216-05/-12, TC-231-06; the Waves A–B matrix is superseded, do not edit)
  - [x] 4.10 [repo root] `TESTING.md`: the GitHub stub and its fixture layout
  - [x] 4.11 Verify Acceptance Criterion: stub and configuration (D-29)
  - [x] 4.12 Verify Acceptance Criterion: fixture repository contents
  - [x] 4.13 Verify Acceptance Criterion: AC-1 to AC-8 and AC-13 scenarios
  - [x] 4.14 Verify Acceptance Criterion: security-negative scenarios
  - [x] 4.15 Verify Acceptance Criterion: `TESTING.md` documents the stub
  - [x] 4.16 AC-to-test mapping: each scenario named `AC-N …`; table in the PR body
  - [x] 4.17 Run Tests: `pnpm run test:e2e` locally (Chromium); the CI run on the PR into `integration/repo-knowledge-wave-c` green, including Layer 2.5 and E2E — local E2E NOT RUN (needs a Supabase stack; only the shared one exists locally); CI run 47560645156 green on `7fd2c5e`: E2E 120 passed (1 expected failure, TC-229-30 gzip), 4 skipped (gated `frame-assets`), Layer 2.5 `test:coverage` passed

## Decisions Consumed

| ID   | Decision (short form) |
| ---- | --------------------- |
| D-11 | Advisory staleness: >30 days or >100 commits |
| D-20 | 15 MB graph cap; community view above 1,500 nodes |
| D-21 | Dark-only tokens |
| D-26 | sigma.js + graphology; ForceAtlas2 in a worker; community collapse |
| D-29 | Testing layers; injected fetch and fake Secrets Manager; HTTP stubs in E2E |
| D-35 | Page works at the panel's 1,024 px minimum; no 390 px requirement |
| D-38 | Capability URL for the sandboxed frame; opener; Reload after expiry |
| D-40 | Load per tab, on demand; frame mounts on show |
| D-41 | Serve the graph without the report on report upstream failure |
| D-42 | Remove the `pending` `ArtifactState` variant |
| D-43 | Fonts woff/woff2 only |
| D-44 | Loopback-only GitHub API origin override for E2E |
| D-45 | Guide without `index.html`: accepted limitation |
| D-46 | `MultiUndirectedGraph` for the viewer model |
| D-47 | Wave C test titles prefixed `RKV` |
