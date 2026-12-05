# Fidelity Report — S-226 Field guide tab (#520)

**Fidelity: High** · **Highest drift impact: Minor** · Drift items: 5 (3 Intended, 2 Undetermined) · Blocking gaps: none

Scope: Story S-226 / issue #520, draft PR #564 (`story/S-226-field-guide-tab` at `65adc3c` → `integration/repo-knowledge-wave-c`). Audit mode, grey-box. Audited 2026-12-05 by `verifier`.

Drift is advisory. It does **not** block PR readiness or issue completion. It routes to `product-engineer`'s `activity-drift-reconciliation`.

## Changelog

| Version | Date       | Summary                       | Author   |
| ------- | ---------- | ----------------------------- | -------- |
| 1.0     | 2026-12-05 | Initial S-226 audit (PR #564) | verifier |
| 1.1     | 2026-12-05 | AC2/AC3 results set to Drift (Intended); DR-01 cites PRD FR-15 | verifier |

## 1. What changed and why (plain language)

The repository page now has a working **Field guide** tab. Before, it showed a "coming soon" placeholder. Now it shows the repository's own guide inside a locked-down frame. A strip above the frame gives four things:

- which commit you are looking at;
- when the guide was last written;
- how far behind it is ("Updated 12 days ago · 4 commits behind"), with a visible "Stale" warning when it is more than 30 days or 100 commits old;
- a link to open the guide full screen in a new browser tab.

The guide loads only when you open that tab, so the other tabs stay fast. The guide's access pass lasts one hour. After that, the tab shows a Reload button instead of a broken page. The guide's content is shown exactly as the repository stores it, never altered. It cannot reach your session or the rest of the panel.

Two behaviours differ slightly from the original wording, and Llipe approved both:

- The date shown is the date of the guide's last change, labelled "guide committed …". It is not the date of the newest commit.
- A guide folder that has no `index.html` shows a short "not found" message inside the frame, not the panel's own "not present" card.

## 2. Per-AC results

Sources: **Code** = diff `origin/integration/repo-knowledge-wave-c...HEAD`; **WS** = task list §1.0 + G-32 pin, decisions, test plan v1.2; **Tests** = executed locally (unit + component, 193 files, 4,600 passed, 8 skipped) and in CI at `f0d3ef5` (Panel quality gate green, Layer 2.5 + 98 Playwright E2E passed); **Intent** = story v1.6, spec v1.6 §8.4/§8.6/§12.1, PRD FR-10/13/14/15.

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| AC1 | Capability `src` minted on server for HEAD; `sandbox="allow-scripts allow-popups"`; `referrerpolicy="no-referrer"`; title; never `allow-same-origin` | `page.tsx` `readyGuide()` mints at render via `capabilitySignerFromEnv().mint` and `fieldGuideCapabilityUrl(...)` (`…/~cap.{exp}.{mac}/index.html`). `exp` parsed from the `"{exp}.{mac}"` mint format (verified in `capability.ts:66-68`). `FieldGuideTab.tsx` `<iframe>` has literal sandbox/referrer/title. No server action. | G-32 (mint at render) honoured; task 1.2, 1.9 | TC-226-01, -02 (component); TC-226-03, -02 static scan `no-same-origin.test.ts` (sandbox is a string literal everywhere, no `srcdoc`/`allow`); TC-226-26 (minted at render for every `?tab=`, no server action export); TC-226-04 (query `?sha=`/`?id=` never reach `src`) | Pass |
| AC2 | Header strip: short SHA (linked), commit date, staleness label, "Open full screen" via opener; no raw capability URL for copying | Strip renders 7-char SHA linked to `github.com/{owner}/{repo}/commit/{sha}`, `guide committed {UTC date}`, `StalenessLabel`, opener link `target=_blank rel="noopener noreferrer"`. `~cap.` appears only in the iframe `src`. | D-48 (date = guide folder commit, labelled). Matches PRD FR-15 ("the date of the last commit under `docs/field-guide/`"); spec §10 says only "commit date" | TC-226-05, -22 (component + real page), TC-226-06…-09, -20 (label text, warning class, non-colour cue, server flag wins), RT-14 property (seed 520001) | Drift (Intended, DR-01) |
| AC3 | Missing `index.html` → `not-present` naming `docs/field-guide/index.html`; upstream/credential failure → `error` with Retry | No-commit guide folder → `not-present` (from `staleness()` `NotPresentError`). HEAD/staleness failure → `error` with code + Retry. Missing capability key → `error` `CAPABILITY_KEY_UNAVAILABLE`. Folder without `index.html` → frame shows route's `FG_NOT_FOUND`. | D-45 (accepted limitation) | TC-226-11, -13, -14 (Retry by click + keyboard → `router.refresh()`), -15, -12 (route 404 `FG_NOT_FOUND`; page never reads `index.html`), -26 key-missing case | Drift (Intended, DR-02); code naming DR-03 |
| AC4 | Frame fills content region, scrolls internally; no sideways scroll at 1,024 px | `FieldGuideTab.module.css`: `width:100%`, `height: calc(100dvh - 260px)`, `min-height:360px`, `min-width:0` on every block, strip `flex-wrap` | Task 1.5/1.12 ticked; 1.19 manual NOT RUN, carried to S-229 | None executed in this PR. TC-226-18 is MANUAL and not run; runtime check carried to TC-229-19 (E2E, S-229) | Pass by inspection only (DR-04) |
| AC5 | DESIGN.md: staleness label normal + warning | DESIGN.md 1.24 §3.17 Staleness Label, §5.6.1 Field guide, §11.2 row; 1.25 date wording | Task 1.8, 1.13 | TC-226-19 (manual review): done in this audit, matches `StalenessLabel.tsx`/`.module.css` (`--muted`, `--st-timeout`, Warning icon, `Stale` tag, title) | Pass |
| AC6 | Mount on show; no iframe/request on other tabs; page server-renders HEAD, staleness, runs only | `RepositoryTabs` publishes selection via context; `FieldGuideViewer` renders `GuideFrame` only when `selected === "guide"`. Page adds no GitHub read: only `resolveHead` + `staleness` (already read in Wave B) + an HMAC. | D-40, G-32 | TC-226-16, -21 (no iframe, no `~cap.` in DOM, unmount/remount), -26, -21/-22 real page per `?tab=`. "No request" in jsdom is weak (jsdom does not load frames); the real evidence is "no `<iframe>`", with the browser check carried to TC-229-31 | Pass |
| AC7 | Reload once `exp` passed, re-renders with fresh capability | `GuideFrame` checks `exp ≤ now` on every mount (= every show) and by a timer at `exp`; renders Reload panel instead of the frame; Reload → `router.refresh()` (no server action); fresh `exp` prop shows the new frame | G-32 ("instead of (or over) the frame") | TC-226-23 (a) at T−1 s / T, (b) first shown after expiry, page rendered after expiry, hidden across `exp` then re-shown (fix `86cafea` after failing test `8318b28`), click + keyboard, fresh props, injected clock | Pass (clock-source gap DR-05) |
| AC8 | Bytes never mutated | No change to the field-guide route or reader; the tab never reads guide bytes (browser loads the frame directly) | S-221 DR-05; task 1.6 | TC-226-24 (real reader: overwrite first body, second response and cache entry unchanged), existing DR-05 route test | Pass |
| AC9 | No `pending` in the Field guide tab | `FieldGuideTabProps` has no `pending` state; page never builds one for the guide. Graph keeps `pending` until S-227 (by sequence, task list carry note) | D-42, task list pin "S-227 by sequence" | TC-226-25 (component + page) | Pass |
| (cross) | D-43: `FIELD_GUIDE_FONT_EXTENSIONS = ["woff","woff2"]`; ttf/otf 415 | `csp.ts` | Task 1.7 | TC-226-27 | Pass |

**Traceability:** every AC maps to at least one executed test except AC4 (inspection only) and AC5 (manual review, done here). `workstream/traceability-matrix-prd-repo-knowledge-views.md` still reads "Not yet run" for S-226 rows. This report does not edit it. The results above are the observed results for the rollup.

**Security properties (all hold):**
- No `allow-same-origin`. The static scan pins the only `sandbox=` literal in `app/**`/`components/**`.
- No raw capability URL in any `href` or visible text.
- The frame mounts on show only.
- Bytes are never mutated.
- Render adds no new GitHub read.
- Only four staleness fields cross to the client (TC-226-17 sentinels).

**Observation, not drift:** the capability `src` travels in the serialized client props whatever tab is selected. This is a consequence of G-32 (mint at page render, pass `src`/`exp` to the client). Spec §8.6 only forbids *rendering* a capability URL for copying, and accepts that the URL is visible in a full-screen tab's address bar. The capability is session-gated page output, bound to `(repoId, sha)`, and expires in 1 h. If the payload exposure is ever unwanted, the alternative G-32 rejected (mint on first show) is the fix.

**Test-first:** visible in history.
- `b415c46` (failing tests; its CI run failed as expected) precedes `ab904d9` and `1768552` (implementation).
- `8318b28` (failing TC-226-23 re-show case) precedes `86cafea` (fix).
- QA gap tests followed in `f70b57a` and `f0d3ef5`.

**Quality gates (local, this audit):**
- `vitest` unit + component: pass.
- `lint`, `typecheck`, `format:check`, `audit`: pass.
- The `integration` project needs local Supabase. It ran green in CI at `f0d3ef5`.
- CI for `65adc3c` (docs only) was still in progress at audit time.

**Scope creep:** none.
- Every changed file is in the task list's Relevant Files or is a pinned item: `RepositoryTabs` context (D-40), `csp.ts` (D-43), docs, and ADR-014.
- No dependency, lockfile, schema, workflow or script change.

## 3. Drift catalog

All items are **non-blocking** to PR readiness and issue completion.

| ID | Description | Impact | Intent | Evidence | Routing |
| -- | ----------- | ------ | ------ | -------- | ------- |
| DR-01 | The header strip date is the guide folder's own commit date, labelled "guide committed …". The story AC2 says "the commit date" next to HEAD's SHA. | Minor | Intended (D-48, Llipe 2026-12-05; consistent with PRD FR-15) | `FieldGuideTab.tsx` strip; DESIGN.md 1.25; tech.md 1.77; ADR-014 | `product-engineer`: write back story AC2 / spec §10 wording. D-48 is not yet in `decisions-repo-knowledge-views.md`, though ADR-014 cites it. The planner adds it. |
| DR-02 | A guide folder without `index.html` shows the route's plain-text `FG_NOT_FOUND` in the frame, not `ArtifactState not-present` (story AC3, PRD AC-2). | Minor | Intended (D-45) | `page.tsx` header comment; TC-226-12 | `product-engineer`: PRD AC-2 write-back at the rollup (already planned). |
| DR-03 | A missing capability key renders the Field guide `error` state with code `CAPABILITY_KEY_UNAVAILABLE`. Spec §12.1 defines key-missing behaviour only for the route (401) and the opener (500 `FG_INTERNAL`). The page code is not in the spec's code lists. | Minor | Undetermined | `page.tsx` `CAPABILITY_KEY_UNAVAILABLE`; tech.md 1.76 documents it; spec §8.4/§12.1 silent | `product-engineer`: either add the code to spec §8.4/§8.6, or decide to reuse `FG_INTERNAL`. Behaviour is fail-closed and correct either way. |
| DR-04 | AC4 (frame fills the region, no sideways scroll at 1,024 px) has no executed evidence in this PR. Task 1.12 is ticked "verified" while 1.19 records the manual run as NOT RUN. | Minor | Intended (deferral recorded to S-229 TC-229-19) | CSS inspection only; task list 1.12 vs 1.19 | `product-engineer`: annotate task 1.12 "inspection only; runtime in S-229". S-229 (`developer`) must keep TC-229-19 at 1,024 px. |
| DR-05 | Reload timing uses the browser clock against a server-minted `exp`. The route checks the server clock. With client skew, Reload can appear early (clock ahead), or the frame can stay up briefly after the route starts answering `FG_CAPABILITY_INVALID` inside it (clock behind). Spec §8.6 does not say which clock. | Minor | Undetermined | `GuideFrame` `isExpired(exp, now())`; spec §8.6; `CAPABILITY_SKEW_SECONDS = 60` bounds only the far side | `product-engineer`: spec clarification, or no action needed. The failure mode is the documented in-frame code plus Reload. |

## 4. Edge-case and randomized outcomes

Edge cases from the story (all have executed tests):

| Edge case | Result | Tests |
| --------- | ------ | ----- |
| Guide at HEAD (0 behind) | Pass | `StalenessLabel` rows; label shows `0 commits behind` |
| Guide absent | Pass | TC-226-11 |
| Retry after upstream error | Pass | TC-226-14 |
| Tab first shown after expiry | Pass | TC-226-23 (b) |

Randomized: RT-14 property test (seed `520001`; replay with `pnpm exec vitest run tests/unit/knowledge/staleness-label.property.test.ts`). It passed, with no failures to triage.

**Documentation structure:** `core/checks` is not present in this repository (`git ls-files | grep checks/` → 0), so `checkDocsStructure` was not run. This is not a finding. Manual doc review:

- ADR-012 amendment (D-43), ADR-014, tech.md 1.76/1.77 and DESIGN.md 1.24/1.25 match the code.
- ADR-014's claim that every `tech.md` change needs an ADR matches `.claude/agents/technical-writer.md` rule 7.

**Vocabulary conformance:** `checkExportedIdentifiers` is unavailable (no `core/checks`). A manual advisory scan compared the 10 new exports with `docs/domain/ubiquitous-language.md`. None uses a forbidden synonym (wiki, handbook, portal docs, doc snapshot, synced doc, knowledge graph, code map). No hits.

**Runbook coverage:** not triggered. No configuration, environment, tooling, credential or data steps, and no script or workflow change.

**Roadmap:** no mismatch. The Wave C row is correctly `In progress`, because S-226 does not complete the wave.

## 5. Recommendations

| ID | Next step |
| -- | --------- |
| DR-01 | `product-engineer`: story/spec wording write-back. Planner records D-48 in the decisions log. |
| DR-02 | `product-engineer`: PRD AC-2 write-back at the Wave C rollup. |
| DR-03 | `product-engineer`: spec clarification (name the page code). No code change unless the spec picks `FG_INTERNAL`, in which case it goes to `developer`. |
| DR-04 | `product-engineer`: task-list annotation. `developer` (S-229) keeps TC-229-19 and TC-229-31 as the runtime evidence. |
| DR-05 | `product-engineer`: spec clarification, or no action needed. |

Publication: the caller (planner) posts this report to #520 / PR #564. `verifier` did not post.
