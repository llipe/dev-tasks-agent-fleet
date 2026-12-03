---
title: Fidelity report — Control Tower Wave B (PRD-level rollup)
scope: prd-control-tower Wave B — S-229..S-234 (#497..#502), story PRs #551..#556
branch: integration/control-tower-wave-b @ 95bdea4 (base origin/main 82d9a3f)
excluded: S-234 infra pass (tasks 6.4, 6.6, 6.7, 6.11, 6.12, 6.15; live migrations, panel-v* release, live proof), blocked on S-228 (#496), by design
mode: verifier audit (PRD-level rollup, planner Phase 5)
date: 2026-12-03
---

# Fidelity report — Control Tower Wave B (rollup)

**Fidelity: High** · **Highest drift impact: Minor** (both per-story Majors, S-233 DR-1 and S-234 DR-1, are fixed and tested on the integrated branch)
Scope: `prd-control-tower` Wave B, S-229..S-234 (#497..#502), PRs #551..#556 merged into `integration/control-tower-wave-b` at 95bdea4. The live infra pass is excluded by design.

**Pre-PR condition (not a fidelity finding):** the panel CI job on 95bdea4 failed in setup (`supabase/setup-cli@v1`: "Failed to resolve latest Supabase CLI release: rate limit exceeded", job 144044661684) before any test ran; the e0df6d4 run was cancelled (superseded). The integrated head therefore has no green panel run yet. Re-run it (or let the consolidated PR's own run go green) before marking the PR ready. The code is the same as story head 7a8d2b1 plus workstream docs only, and that head was green.

All drift is advisory and **does not block** the consolidated PR or issue completion.

## Changelog

| Version | Date | Summary | Author |
| --- | --- | --- | --- |
| 1.0 | 2026-12-03 | First PRD-level rollup audit of Wave B at 95bdea4 | verifier |

## 1. What changed and why

Wave B turns the Control Tower from a list of repositories into a working status board.

- Each repository opens into its plans, their waves and the issues inside them. Every wave and issue shows its steps as a track with an icon and a word for each result, so nothing depends on colour alone.
- Each issue and wave shows how long it has been open or waiting, how often it needed rework, and its pull requests. These times count up in the browser.
- The page updates on its own when a crew reports progress. If the live connection is not available, it says "Live updates paused" and checks every 30 seconds instead.
- A repository that has gone quiet while work is still open is marked stale, even when the page has been left open. Its data stays readable.
- Each repository can show recent work (the default) or everything. That choice, and which rows are open, is kept in the page address.
- The owner can hide an abandoned plan, wave or issue and bring it back. Nothing is deleted.

What is not done yet: nothing is live. Two database changes, the panel release and a real end-to-end check wait for the Wave A deploy (S-228). Five short manual checks by the owner are still open.

## 2. Evidence base

| Source | What was checked |
| --- | --- |
| Codebase | `git diff origin/main...HEAD` (100 files, +16,269/−313); seams read directly: `app/api/tower/stream/route.ts` → `lib/tower/stream.ts`; `lib/tower/live.ts`, `components/tower/TowerClient.tsx`, `useTowerClock.ts`, `url-state.ts`, `links.ts`, `app/(panel)/tower/actions.ts` → `lib/domain/tower-hide.ts` → `20261203120000_tower_set_hidden.sql`; `20261203130000_tower_realtime.sql`; `proxy.ts` matcher; `lib/auth/route-policy.ts` |
| `/workstream` | Task list v1.13, test plan v1.5, matrix v1.2, D-01..D-88, planner state, per-story reports S-229..S-234 |
| Tests | Local at 95bdea4: 31 tower/proxy unit and component files, **1295/1295 pass**; `tsc --noEmit` clean. L2.5 and E2E run in CI only (per-story heads 11/11 green; integrated head see the pre-PR condition) |
| PRD/spec intent | PRD §13 AC-9..AC-18, AC-23; spec §9, §11, §12; read contract v1.3; DESIGN 1.21; tech.md, product.md 1.12, runbook |
| GitHub (REST) | #497..#502, #541, #543, #557 all open; check runs for 95bdea4 and e0df6d4 |

## 3. Per-AC results (PRD §13, Wave B share)

| AC | Description | Codebase | Workstream | Tests | Result |
| --- | --- | --- | --- | --- | --- |
| AC-9 | Hierarchy with correct rollups | `PrdRow`, `WaveRow`, `IssueRow`, `TowerTree` | S-230 | TC-230-05/08, SC-09, SC-31 | Pass |
| AC-10 | Ship evidence, Audit none | `ResultTrack` per stage | S-229, S-230 | TC-230-09, SC-10, SC-31 | Pass |
| AC-11 | Skipped gate shows reason | `ResultTrack` reason + `aria-describedby` | S-229, S-230 | TC-229-11, TC-230-12/15, SC-11 | Pass |
| AC-12 | No wave → Merged and Shipped as one step | `IssueRow` `mergeLast={!in_wave}` | S-229, S-230 | TC-229-05, TC-230-13, SC-11 | Pass |
| AC-13 (render half) | Rework = 2 | `IssueMetrics` | S-231 | TC-231-16, SC-15 | Pass |
| AC-14 | Waiting "not reported", not 0 | `metrics.ts` | S-230, S-231 | TC-231-18/19, SC-16, RT-11 | Pass (token half Wave C, D-80) |
| AC-15 | Row changes without reload | stream + `catchUp` (`TowerClient.tsx:441-478`) | S-232, S-234 | SC-18, SC-22, SC-31 | Pass in CI; **live proof Deferred** (MV-234-09, 6.12) |
| AC-16 | Stale with data and last-reported | pill + dimmed body; threshold re-read while live | S-233 | TC-233-01, SC-23/24, SC-31 | Pass |
| AC-17 | All shipped → never stale | server flag (D-35) | S-233 | TC-233-04, SC-26 | Pass |
| AC-18 | Recent hides >14 d; Everything shows | `towerTreeUrl` `recent`/`all`, read module filters (D-44) | S-233 | SC-28, SC-31 | Pass |
| AC-23 | Logged out refused (now incl. stream) | `/api/:path*` matcher (`proxy.ts:207-211`), route class `api` | S-232, S-234 | SN-14/15, SC-17, SC-31 | Pass; **live probe Deferred** (MV-234-07) |
| S-234-AC-4/5 | Live migrations, `panel-v*` release, gate, live proof | — | 6.4, 6.6, 6.7, 6.11, 6.12, 6.15 unticked | MV-234-01..12 | **Deferred** (after S-228) |
| S-234-AC-6 | Roadmap row | — | 6.5, 6.13 | — | **Deferred** to the consolidated PR (see §7) |

No Fail.

## 4. Cross-story seams

| Seam | Result | Evidence |
| --- | --- | --- |
| Stream (S-232) vs S-234 DR-1 fix | Pass | 200 only after `SUBSCRIBED` **and** the postgres_changes `system` ok (`stream.ts:104,144,222-233`; route `route.ts:43`); EC-62 now asserts `refused` (`tower-rollout-order.test.ts:186`). Migration header, runbook §10 and tech.md:535 match |
| First-open catch-up (S-232 DR-1) + stale re-read (S-233 DR-1) | Pass | one `catchUp` for poll, first open and timers (`TowerClient.tsx:441-494`); timers only while live; server decides stale |
| Scope and URL (S-230 ↔ S-233) | Pass | one parser for server and client; `open=`, `show_hidden=`, `scope=<owner/name>~all` coexist; scope passed on every refetch path (`TowerClient.tsx:184,352,381`); `scope` capped at 500 |
| Clock (S-231 ↔ S-232/S-233) | Pass | single `useTowerClock` (`TowerClient.tsx:220`), not reset by refetches; header count and pill share one stale rule (S-233 DR-3) |
| Track components (S-229 ↔ S-230/S-231) | Pass | `components/tower-track/` outside the D-4 guard; gap labels from `format-duration.ts` (D-82) |
| Hide (S-230) ↔ stream (S-232) | Pass | `tower_set_hidden` bumps the marker in the same transaction; in-flight race fixed (S-230 DR-6) |
| Dead or duplicate code | Pass | no superseded helpers left; exported constants in `live.ts`/`url-state.ts` are used in-module and by tests |

## 5. Security posture

| Control | Result | Evidence |
| --- | --- | --- |
| Auth chokepoint (ADR-008) for new routes | Pass | `/api/tower/stream` is class `api`, gated by the `/api/:path*` matcher entry, which ignores the image-suffix exclusion; 401 JSON (SN-14/15, SC-17). `/dev/gallery` is `notFound()` in production |
| Server Actions only on `/tower` under D-4 | Pass | `hideTowerItem`/`unhideTowerItem` in `app/(panel)/tower/actions.ts`; guard regex unchanged, `tower-actions.test.ts` |
| SECURITY DEFINER grants | Pass | `tower_set_hidden`: fixed `search_path`, revoked from public/anon/authenticated, `service_role` only (`…set_hidden.sql:114-117`; `definer-grants.test.ts:65`) |
| Text-only rendering | Pass | no `innerHTML`/`dangerouslySetInnerHTML` in tower code; RT-16 500 hostile strings |
| GitHub-only links | Pass | `links.ts` prefix + origin + no userinfo; used by `IssueMetrics.tsx:58` |
| No tower content on the stream | Pass | `changedFrame` emits `{repository, seq}` only; logs carry no names (SN-16, SN-24) |
| Publication scope | Pass | only `tower_change_markers` published (TC-232-01..03, `tower-stream.test.ts`) |

## 6. Drift catalog (all non-blocking)

| ID | Description | Impact | Intent | Route |
| --- | --- | --- | --- | --- |
| W-1 | `docs/tech.md:398` says the migrations "apply in either order", while runbook `control-tower.md:428` says "Run the migrations before the deploy". Both describe the same safe degraded state, but the instructions differ | Minor | Unintended | developer (one-line fix in the consolidated PR) |
| W-2 | Task 6.16 (`tasks-…wave-b-plan.md:210`) still records "observed: the stream opens and stays silent", which the S-234 fix superseded | Minor | Unintended | product-engineer write-back |
| W-3 | The release gate probes ingest and the list, not the stream (A-61); MV-234-07 checks it once by hand | Minor | Intended | follow-up issue (gate change needs its runbook, FR-49a) |
| W-4 | Owner manual checks open: 1.13 (TC-229-19), 2.19, 3.13, 4.18, 5.13 | Minor | Undetermined | owner, checklist in the PR body |
| W-5 | Parent-hidden child has no Unhide; optional `hidden_self` in read contract v2 (S-230 DR-5) | Minor | Intended | product-engineer |
| W-6 | One Fly request per open tab; `fly.toml` sets no concurrency (runbook :453) | Minor | Undetermined | infra pass |
| W-7 | #557 (pre-existing run-log relay race) can flake the panel job | Minor | Undetermined | developer, already filed |
| W-8 | Roadmap Wave B row reads "Not started" | Minor | Unintended | planner, consolidated PR (§7) |

Documentation structure / vocabulary: `core/checks` is absent, so neither check could run; the glossary defines no terms. Runbook coverage: not triggered (no script or workflow change; runbook updated).

## 7. Roadmap — proposed Wave B row

| [prd-control-tower](requirements/prd-control-tower.md) | Wave B — Tower | `/tower` page: repository → PRD → wave → issue, eight-stage wave ladder, eight-step issue pipeline, times and rework, live updates, stale flag | In progress (code complete on `integration/control-tower-wave-b`; live infra pass pending S-228) | #497–#502 (S-229–S-234); PRs #551–#556 merged to `integration/control-tower-wave-b`; consolidated PR to `main` (to be opened) | S-229–S-234's coding work is built and merged to the integration branch, with coverage_gate PASS and a rollup audit at fidelity High. Still missing: the consolidated PR to `main` (the owner merges it); the S-234 infra pass by `infra-engineer` after S-228 (#496): apply `20261203120000_tower_set_hidden.sql` and `20261203130000_tower_realtime.sql` before the deploy, a `panel-v*` release, `scripts/verify-panel-auth.sh`, the live proof (snapshot then event without reload) and the stream 401 check; the owner's manual checks (tasks 1.13, 2.19, 3.13, 4.18, 5.13); a release-gate probe for the stream; the token half of AC-14 is Wave C. Real data depends on `dev-tasks tower sync` from the companion PRD in `llipe/dev-tasks` |

## 8. Recommendations

- Before ready: re-run the panel CI job on the integrated head; fix W-1 in the consolidated PR; update the roadmap row (W-8).
- Consolidated PR body: `Closes #497 #498 #499 #500 #501`, but **not** #502 (its AC-4/5 are the infra pass). Keep #541 open unless its remaining items are confirmed done.
- New GitHub issues: W-3 (stream gate probe), W-5 (`hidden_self`, read contract v2). The infra pass stays tracked on #502; #557 exists.
- Drift reconciliation (product-engineer): W-2, W-5.
- No action needed beyond the owner checklist: W-4, W-6 (infra pass decides).
