---
title: Fidelity report — Control Tower Wave A (PRD-level rollup)
scope: prd-control-tower Wave A — S-219..S-227 (#487..#495), PRs #528..#536
branch: integration/control-tower-wave-a @ 89c6261
excluded: S-228 (#496, live deploy/infra) by design
mode: verifier audit (PRD-level rollup, planner Phase 5)
date: 2026-12-01
---

# Fidelity report — Control Tower Wave A (rollup)

**Fidelity: High** · **Highest drift impact: Major** (W-1: the read contract's per-repository endpoint skips the login gate for repository names ending in an image extension; latent, narrow, non-blocking)
Scope: `prd-control-tower` Wave A, S-219..S-227 (#487..#495), PRs #528..#536 merged into `integration/control-tower-wave-a` at 89c6261. S-228 (#496) is excluded by design.

Every Wave A acceptance criterion that can be proven before deployment has code and test evidence on the integrated branch. The stories connect correctly: the ingest route, the merge function, the retention job, the read contract, the page and the release gate all use the same function names, settings and outcome values. All drift is advisory and **does not block** the consolidated PR or issue completion.

## Changelog

| Version | Date | Summary | Author |
| --- | --- | --- | --- |
| 1.0 | 2026-12-01 | First PRD-level rollup audit of Wave A at 89c6261 | verifier |

## 1. What changed and why

Wave A gives the panel a way to receive progress reports about dev-tasks work in other repositories and to keep them.

- The owner can register a repository on a new Control Tower page. The panel issues a key, shows it once, and can replace or cancel it later.
- The dev-tasks command line can send two kinds of report with that key: a full picture of a repository's work, or a single event. The panel checks each report carefully. It refuses reports that are unsigned, too large, malformed, for the wrong repository or replayed, and it counts the refusals.
- Reports are combined so that the newest information wins, whatever order they arrive in. Sending the same report twice changes nothing.
- A nightly clean-up deletes detailed history 90 days after an item ships. The summary of that item is kept forever.
- Signed-in users can read everything through one documented format. The page shows each repository's last report, refusals and stale state.
- The release safety check now confirms that both new doors refuse strangers.

What is not done yet: nothing is deployed and no real report has been sent. That is S-228. The documents that describe the product (spec, roadmap, technical guide) have not caught up with roughly forty small choices the developers made along the way. One gap in the panel's existing login gate also reaches the new read door for oddly named repositories (W-1).

## 2. Evidence base

| Source | What was checked |
| --- | --- |
| Codebase | `git diff 2916735..89c6261` (118 files); seams read directly: `app/api/tower/ingest/route.ts` → `lib/tower/ingest.ts` → `lib/tower/queries.ts` RPCs → the 7 `supabase/migrations/202612011*_tower_*.sql`; `lib/tower/read.ts` / `read-handlers.ts` / both read routes; `app/(panel)/tower/page.tsx` and `components/tower/*`; `panel/proxy.ts` matcher; `scripts/verify-panel-auth.sh`, `panel/scripts/panel-auth-check.mjs` |
| `/workstream` | PRD v1.6, spec v1.4, decisions D-01..D-79, stories v1.5, test plan v1.7, matrix v1.2, task list, planner state, per-story reports S-219..S-227 |
| Tests | Local at 89c6261: 15 tower/gate unit and component files, **860/860 pass** (`vitest run tests/unit/tower-*.test.ts tests/unit/panel-auth-check*.test.ts tests/unit/auth-route-policy.test.ts tests/component/tower-repositories.test.tsx tests/component/proxy-gate.test.ts`). Integration (L2.5) and Playwright run in CI only: per-story CI was green on every story head (planner state). CI on the integrated head 89c6261 was **in progress** at audit time; the 26bf32e run was cancelled (superseded) — see W-6 |
| PRD/spec intent | PRD §7 FR-1..FR-14, §13 ACs, §17; spec §5–§8, §12, §15; decisions D-12, D-26, D-27, D-35, D-40, D-50, D-61, D-71..D-77 |
| GitHub (REST) | Issues #487..#495 open with `prd:control-tower` and `story` labels (expected: close on merge to `main`); PRs #528, #536 merged into the integration branch |

## 3. Cross-story seams

| Seam | Result | Evidence |
| --- | --- | --- |
| Ingest route ↔ token lifecycle | Pass | Route verifies via `verifyTowerToken` before reading the body; malformed header refused with no DB client (D-54); revoked/rotated tokens refused (`tower_rotate_token`, one transaction) |
| Ingest route ↔ `apply_push` / rejection recording | Pass | `queries.ts` calls `tower_ingest_context(p_repository_id)`, `tower_record_rejection(p_repository_id,p_outcome,p_push_id,p_kind)`, `tower_apply_push(p_repository_id,p_push)` — names and signatures match the migrations; all `service_role`-only |
| Validator ↔ retention ↔ prune (replay window) | Pass | Validator refuses `sent_at` older than `push_retention_days` (ingest context); prune keeps push rows `push_retention_days + 1` days (`v_push_cutoff`, D-74), so any accepted replay is recognised as a duplicate |
| Prune ↔ `apply_push` (frozen summaries) | Pass | `apply_push` skips issues with `summary_final_at` (l.365, 623, 821) and counts `ignored_events` (D-37); prune sets `summary_final_at` |
| Prune ↔ read contract (AC-19) | Pass | `tower-read.test.ts` "AC-19: … renders the same Issue through buildRepositoryTree" (carried from S-224 DR-3) |
| Rejection outcomes ↔ read contract ↔ UI | Pass | DB stores `rejected_size/payload/repository`; read maps to `rejected`; page shows outcome, `rejected_since`, held events, 24 h counts (`RepositoryList.tsx`) |
| Stale threshold: setting ↔ DB ↔ read | Pass | UI bounds 1..720 = DB check `between 1 and 720`; read uses repository override else `tower_read_context` default |
| UI ↔ read contract (FR-14) | Pass | `page.tsx` reads through `getTowerListRows` + `buildRepositorySummaries` (the read module); only importer of tower actions (S-220 D-4 guard) |
| Release gate ↔ routes (D-26, D-40) | Pass | Probe 7 requires the ingest handler's `{ "status": "unauthorized" }`; probe 8 requires 401 JSON on `GET /api/tower/repositories` |
| Login gate ↔ read tree endpoint (AC-23, D-12) | **Drift (W-1)** | `proxy.ts` matcher excludes paths ending `.svg/.png/.jpg/.jpeg/.gif/.webp/.ico`; evaluated with Next 16.4.1's own matcher code: `/api/tower/repositories/acme/icons.svg` → proxy does **not** run; the handler has no session check of its own |
| Contract docs ↔ code | Pass, one gap | Ingestion contract v1.3: responses, check order, limits and 405 match `route.ts`/`ingest.ts`/`contract.ts` (fixtures verbatim-checked by `tower-contract.test.ts`). Read contract: types equal `read.ts` (TC-225-25, CT-R-07); the never-accepted `rejected_since` fallback is still undocumented (consolidated PE-12) |

## 4. Per-AC results (PRD §13, Wave A share)

| AC | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| AC-1 | Token shown once, never on reload | `TokenReveal.tsx`, `towerLoginLine`; only the hash stored | S-226 report | `tower-repositories.spec.ts` SC-01/SC-02 (CI) | Pass |
| AC-2 | Valid snapshot accepted, last-reported updates | route → `tower_apply_push`, `last_accepted_at` | S-223 | `tower-ingest.test.ts` (CI); live proof S-228 | Pass (live deferred) |
| AC-3 | No/unknown/revoked token → rejected, nothing stored | fixed 401 body, no record | S-223, S-227 | `tower-ingest.test.ts` six variants; gate probe 7 + TC-227-01 | Pass |
| AC-4 | Wrong repository → rejected, counted | 403, `rejected_repository` row | S-223 | `tower-ingest.test.ts` | Pass |
| AC-5 | Old token refused after rotate, new accepted | `tower_rotate_token` | S-220 | `tower-repository.test.ts` TC-220-13/14 | Pass |
| AC-6 | Duplicate push changes nothing | dedup by `push_id` on accepted rows | S-222, S-223 | apply-push + ingest integration | Pass |
| AC-7 | Unsupported version names supported ones | `SUPPORTED_CONTRACT_VERSIONS=[1]` | S-221 | contract unit + ingest integration | Pass |
| AC-8 | Held event applied when snapshot arrives | `apply_place_event` | S-222 | `tower-apply-push.test.ts` | Pass |
| AC-13 (integration half) | Rework = 2 | `apply_recompute_issue` | S-222 | apply-push + RT permutations | Pass (unit/render half: Wave B S-231) |
| AC-10/12/14/16/17/18 (read-contract half) | Ship/Audit evidence, no-wave merge, not reported, stale, window | `read.ts` | S-225 | `tower-read.test.ts` unit + integration named cases | Pass (render half: Wave B) |
| AC-19 | Pruned issue's raw events gone, summary renders same | `tower.prune()` | S-224, S-225 | TC-224-01 + AC-19 render check | Pass |
| AC-23 | Logged-out `/tower` and read contract refused | route policy `api`/`ui`; proxy | S-225, S-226, S-227 | proxy-gate, SN-09, gate probe 8 | **Drift** — passes for `/tower`, the list endpoint and normal tree paths; fails for tree paths ending in an image extension (W-1) |

FR-1..FR-14 each map to merged code (story coverage table) — no Wave A requirement lacks an owner. Items owned outside this run: the live proof (AC-2/3/6 recorded responses, TC-227-08, task 9.12 shell run, prune dry run, D-53/D-77 checks) is S-228.

## 5. Drift catalog — rollup findings

All items are **non-blocking** to the consolidated PR and to issue completion, and route to `product-engineer`'s `activity-drift-reconciliation` unless noted.

| ID | Description | Impact | Intent | Evidence | Route |
| --- | --- | --- | --- | --- | --- |
| W-1 | **The read tree endpoint skips the login gate for image-suffixed names.** The existing `proxy.ts` matcher excludes any path ending in a lower-case `.svg/.png/.jpg/.jpeg/.gif/.webp/.ico`. `GET /api/tower/repositories/{owner}/{name}` relies only on the proxy for its session (route header comment, D-27), and the registration pattern `^[a-z0-9_.-]+/[a-z0-9_.-]+$` allows such names. A registered tower repository named, for example, `acme/icons.svg` therefore has its whole tree served to a logged-out caller; for any other image-suffixed name the caller gets 404 instead of 401. Confirmed with Next 16.4.1's `getMiddlewareMatchers`/`getMiddlewareRouteMatcher` (proxy runs for `/acme/web` and `/acme/ICONS.SVG`, not for `/acme/icons.svg`); not reproduced against a running server. It is the same root cause as S-220 D-4 (owner decision pending), now on the read contract rather than Server Actions. Release-gate probe 8 targets only the list path, so it cannot catch this. Per-story audits could not see it: S-220 flagged the matcher before the read route existed, and S-225 trusted the proxy | Major | Unintended | `panel/proxy.ts:200-202`; `app/api/tower/repositories/[owner]/[name]/route.ts`; `lib/domain/tower-repository-save.ts:29`; PRD FR-14, AC-23; D-12, D-27 | `developer`: add a session check in the read handlers, or narrow the matcher to static-asset prefixes, plus a test that `/api/tower/repositories/a/b.svg` is 401. Owner: file the S-220 D-4 issue |
| W-2 | **Roadmap row is stale (roadmap-mismatch, trigger 4).** `docs/roadmap.md` Wave A row reads `Not started` / "implementation not started". Delivered state: S-219..S-227 merged into the integration branch (PRs #528..#536); missing S-228 and the merge to `main`. The correct status is `In progress` until S-228 lands | Minor | Unintended | `docs/roadmap.md:9`; planner state | `planner` (Phase 5 update, in progress) / `product-engineer` |
| W-3 | **No write-back to the spec, PRD, stories or decision log during the wave.** None of these files has a commit in `2916735..89c6261`, while about 40 Intended choices (PE-1) wait. Spec §2 still cites "D-01 to D-70" | Minor | Unintended | `git log` on those paths | `product-engineer` |
| W-4 | **`docs/tech.md` lacks the tower details at 89c6261** (spec §15: ingest endpoint, token model, new tables), and §6 lists 4 of 8 gate checks, §11 is stale (S-227 DR-1). An uncommitted working-tree edit to `docs/tech.md` and a new untracked `docs/adr/ADR-012-control-tower-wave-a-current-state.md` were in progress during this audit and were **not** assessed | Minor | Unintended | `git show HEAD:docs/tech.md` (one "tower" hit, a changelog row) | `technical-writer` (in progress) |
| W-5 | **Task-list bookkeeping.** Parent tasks 4.0–9.0 are unchecked although their stories merged; 9.12 is open by design (S-228) | Minor | Unintended | `workstream/tasks-control-tower-plan.md` l.157–305 | `planner` |
| W-6 | **Integrated-head CI not yet green at audit time.** Per-story CI was green; the integrated branch adds only the planner checkpoint, and the local tower unit/component suites pass at 89c6261 (860/860). Integration and Playwright have not been observed green on the merged tree | Minor | Undetermined | check-runs for 89c6261 (in progress), 26bf32e (cancelled) | `planner`: record green CI on the final head before the consolidated PR is marked ready |
| W-7 | **Traceability matrix v1.2 lags test plan v1.7.** It cites stories v1.4 / spec v1.3 and lacks cases added during implementation (e.g. TC-224-15/16) | Minor | Unintended | matrix header; `grep TC-224-1[56]` = 0 | `verifier` (next Design pass) |
| W-8 | **Live proof deferred.** AC-2/3/6 live responses, TC-227-08 walkthrough, script shell path (9.12), prune dry run, PG ≥ 15 (D-77), `service_role` execute (D-53) | Minor | Intended | planner carry-forward to S-228 | `infra-engineer` (S-228) |

## 6. Consolidated product-engineer items from the per-story reports (deduplicated)

Status is at 89c6261. "Open" means neither code nor the governing document has changed.

| ID | Item (source) | Impact / intent | Status |
| --- | --- | --- | --- |
| PE-1 | Spec write-back of developer decisions the spec left open: contract rules (S-221 DR-2: integer caps, per-snapshot uniqueness, `wave_key` needs `prd_slug`, one `session_ended` target, PR `state`/`base` limits, optional `sender`, required arrays); merge rules (S-222 DR-2 items 1–14, incl. D-62 note); ingest (S-223 DR-1..DR-7: specific `rejected_*` outcome wording in story AC-6/task 5.10/test plan, null columns on rejected rows, added migration, 405 row, "could be read", 500 on store failure, no marker bump); read (S-225 D-1..D-7: added migration, §6.2 nullable types + `hidden`, "one aggregate query", D-73 booleans, `recent` keep rules, `PullRequest` type, sort order, eight step keys); schema (S-219 DR-4 `config_int`, DR-5 `kind` nullability); S-220 D-3 §6.3 rationale; S-226 DR-2/DR-3 story notes (`SecretReveal` pattern, cards) | Minor / Intended | Open |
| PE-2 | Omitted scalar on a first insert is arrival-order dependent — needs a rule (S-222 DR-3) | Minor / Undetermined | Open |
| PE-3 | Coverage gate `SKIPPED` needs no reason, and `""` is accepted, vs PRD FR-20/AC-11 (S-221 DR-3) | Minor / Intended | Open (`contract.ts` `checkString(..., 0)`) |
| PE-4 | Spec §5.3 / D-36 push-retention wording superseded by D-74 (S-224 DR-1) | Minor / Intended | Open |
| PE-5 | Keep or revoke `service_role` EXECUTE on `tower.prune()` (S-224 DR-4) | Minor / Undetermined | Open (grant at `tower_prune.sql:173`) |
| PE-6 | First prune after a backfill freezes >90-day-old shipped issues (S-224 DR-8) | Minor / Undetermined | Mitigated: runbook §6 dry run; product note open |
| PE-7 | No token-state indicator after revoke (S-226 DR-4) | Minor / Undetermined | Open — owner decision (Wave A or B) |
| PE-8 | `dev-tasks tower login --url --token` flags invented here; record them as a contract input to the companion PRD (S-226 DR-1) | Minor / Intended | Open |
| PE-9 | Rejections do not bump `tower_change_markers`, so counters will not refresh live (S-223 DR-7) | Minor / Intended | Open — Wave B (S-232) |
| PE-10 | Proxy image-extension matcher (S-220 D-4) — now W-1 | Major / Undetermined → Unintended | Open — owner to file an issue |
| PE-11 | `next dev` writes `panel/AGENTS.md`: commit, `.gitignore` or leave untracked (S-223 DR-8) | Minor / Undetermined | File removed; decision open (not in `.gitignore`) |
| PE-12 | `rejected_since` fallback when no push was ever accepted: undocumented and not named-tested (S-225 D-5, D-35) | Minor / Intended | Open (`tower-read-contract.md` l.159, 189; TC-225-26 covers only the after-accepted case) |
| PE-13 | Focus-trap gap in the other panel dialogs (S-226 DR-6) | Minor / Intended | Open — tower dialogs fixed (`useModalFocus.ts`) |
| PE-14 | TC-221-21 independent read-through of the ingestion contract (S-221 DR-6) | Minor / Undetermined | Open — owner |
| PE-15 | Concurrent rotations: all return `ok`, only the last is live (S-220 D-5) | Minor / Undetermined | Accepted by design; D-51 dialog rule delivered |

Closed in code during the wave (no action): S-219 DR-1; S-220 D-1, D-2, D-6, D-7; S-221 DR-1; S-222 DR-1, DR-4, DR-5; S-224 DR-2, DR-5 (changelog order), DR-6; S-226 DR-6 (tower dialogs), DR-7; S-227 DR-2, DR-4, DR-5, DR-6. Still open for `developer`: S-219 DR-2 (anon insert asserted on 2 of 9 tables; RLS-on-with-no-policies covers the rest).

## 7. Documentation, runbook and vocabulary

- **Documentation structure.** `core/checks` (`checkDocsStructure`) is not present in this repository, so no structured result is available. By hand: `docs/runbooks/control-tower.md` follows the template and is indexed in `docs/runbooks/README.md` (`last_verified: never`, first live run S-228 — expected, not stale). Neither reference contract is linked from an index (no `docs/README.md` exists); W-4 tracks `docs/tech.md`.
- **Runbook coverage (FR-49b).** Not a finding at wave level: the procedural work (migrations, prune job, gate script) ships with `docs/runbooks/control-tower.md` and a `panel-deployment.md` update in the same integration branch.
- **Vocabulary conformance.** No findings. `checkExportedIdentifiers` is unavailable here, and `docs/domain/ubiquitous-language.md` is `status: unfilled`; the PRD records the glossary append as blocked (PRD §16, D-17).

## 8. Recommendations

1. W-1 → `developer`: handler-level session check or a narrower matcher, plus a 401 test for an image-suffixed tree path; consider a gate probe. Owner files the S-220 D-4 issue.
2. W-2, W-5, W-6 → `planner` in Phase 5: roadmap row `In progress` (#528..#536 on the integration branch; missing S-228 and the `main` merge), tick 4.0–9.0, record green CI on the final head.
3. W-3 and PE-1..PE-9, PE-12 → `product-engineer` `activity-drift-reconciliation`: one spec v1.5 / decisions write-back; owner decisions on PE-2, PE-3, PE-5, PE-7.
4. W-4 → `technical-writer` (in progress). W-7 → `verifier` Design pass. W-8 → `infra-engineer` S-228.

## Planner resolution note (2026-12-01)

- **W-1: resolved.** Fixed under S-225 (#493) in PR #537, merged at 9d53ce5. `panel/proxy.ts` now matches `/api/:path*` ahead of the static-asset pattern, so every `/api/**` path goes through the gate whatever its suffix. The follow-up audit of PR #537 rated it fidelity High, highest drift Minor, and qa-engineer reported coverage_gate PASS. Advisory test hardening is open: assert that `next.config.ts` has no `basePath`/`i18n`, guard the shape of Next's internal return values, and add encoded, uppercase and trailing-slash suffix cases. The broader S-220 D-4 question (Server Actions on dynamic pages) is still an owner decision.
- **W-2 and W-5: resolved.** The roadmap row reads In progress, and parent tasks 4.0–9.0 are ticked (task list v1.12).
- **W-4: resolved.** `docs/tech.md` was synced in 102f4ea (changelog row 1.64).
- **W-6:** CI on the integrated head is checked on the consolidated PR.

