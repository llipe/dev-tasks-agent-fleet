# Fidelity Report — S-234 (#502), PR #556 (coding half)

**Fidelity: High** | **Highest drift impact: Major** | Scope: S-234 / #502, `story/S-234-wave-b-close` @ c1b0a33 vs `integration/control-tower-wave-b`. Infra pass (6.4, 6.6, 6.7, 6.11, 6.12, 6.15) and roadmap (6.5, 6.13) out of scope by design.

## Summary (plain language)

This story closes Wave B's coding work. One test now walks through the whole Control Tower page in a single run: who can see it, the repository → PRD → wave → issue tree, a live update, stale repositories, and the Recent / Everything choice. A second test measures how fast pushes and page reads are on a 500-issue repository. All three are well within their targets. The three documents (technical guide, product overview, operator runbook) now describe Wave B, and they match the code closely.

One real gap came out of the testing. If the new panel goes live before the database change that turns on live updates, the page acts as if live updates work. Changes then only show after a reload or within 10 minutes. The page does not show its "Live updates paused" notice or check every 30 seconds, which is what the plan promised. The developer recorded this honestly in the docs and in a test. The fix is either a small code change or a firm rule to apply the database changes before the deploy.

## Per-AC results

| AC | Description | Codebase | Workstream | Tests | Result |
|----|-------------|----------|------------|-------|--------|
| S-234-AC-1 | One seeded E2E scenario covers AC-9–12, 14–18, 23; green in CI | `tower-wave-b.spec.ts:110-310`: 10 steps, retries 0, every push through ingest, fresh `sent_at` (A-58) | 6.1, 6.8 [x] | SC-31 passed (CI run 47041970553 attempt 1, log 05:28:05); TC-234-02 scan `tower-e2e-specs.test.ts:41-51` | Pass (DR-9) |
| S-234-AC-2 | Integration suite reports timings against spec §11 | `tests/helpers/tower-timing.ts:19-26,64-67,96-107`; `tower-timing.test.ts` | 6.2, 6.9, 6.14 [x] | TC-234-03..05; CI p95: snapshot 458.0/1000, event 10.3/300, tree 33.5/500 ms, all "within" | Pass (DR-6) |
| S-234-AC-3 | tech, product, runbook describe hierarchy, stream, fallback | See the docs check below | 6.3, 6.10 [x] | TC-234-06 Pass; TC-234-07 Pass (no doc says the stream carries content, that rejected pushes count, or that hiding deletes) | Pass with drift (DR-2, DR-4, DR-5) |
| 6.16 / EC-62 | Deploy before the publication migration: "page polls" | `stream/route.ts:40-51` (no publication or `system` check); `stream.ts:218-228` gates only on `SUBSCRIBED` | 6.16 [x], annotated "observed: open-silent" | `tower-rollout-order.test.ts:161-183` pins open-silent; CI log `[EC-62] … open-silent (HTTP 200)` | Drift (DR-1) |
| S-234-AC-4/5 | Live migrations, deploy, gate, live proof | — | 6.4, 6.6, 6.7, 6.11, 6.12, 6.15 [ ] "Deferred to the infra pass" | MV-234-01..12 pending | Deferred, correctly unticked |
| S-234-AC-6 | Roadmap Wave B row | — | 6.5, 6.13 [ ] "Deferred to the planner" | — | Deferred, correctly unticked |

**Docs check against the code: matches.**
- Durations: `format-duration.ts` (D-82).
- 15 s clock: `useTowerClock.ts:24`.
- 1 s grouping and 30 s poll: `live.ts:33,35`.
- First-open and reopen catch-up: `live.ts:214-218`, `TowerClient.tsx:441-485`.
- 10-minute re-read and threshold re-read, only while live updates are on: `TowerClient.tsx:500-515`, `live.ts:42,63-84`.
- Server decides stale, ignoring hidden work: `read.ts:436-445`.
- URL keys `open`, `show_hidden`, `scope=…~all`: `url-state.ts:50-53`.
- Parent-hidden row shows the tag without Unhide: `HideControl.tsx:46`.
- `tower_set_hidden` signature, outcomes, `service_role`-only grant and marker bump: `20261203120000_tower_set_hidden.sql:44-50,105-117`.
- 503 `STREAM_UNAVAILABLE` after 10 s, 25 s heartbeat, 5 s lookup timeout: `stream.ts:39-41,98-103`.
- Planner carry-forwards (stream, fallback, signed-out stop, stale timers, scope syntax) are all covered.

## Drift catalog (all non-blocking)

- **DR-1 Major, Unintended (deviation 2).** With the Wave B panel deployed but no publication, the stream opens and stays silent.
  - The page shows `live` with no banner and no 30 s polling. Changes wait for a reload or the 10-minute re-read.
  - This contradicts test plan EC-62 (`test-plan…wave-b.md:489`) and MV-234-10 (`:407`), and the migration header (`20261203130000_tower_realtime.sql:17-21`).
  - The exposure is wider than the rollout window. The runbook's own publication rollback (`control-tower.md:538-542`) leads to the same silent state, and so does any later postgres_changes failure on Realtime.
  - `tower-rollout-order.test.ts:170-171` locks in the defect.
  - Code fix (preferred, small): the route waits for Realtime's postgres_changes `system` reply before answering 200, and treats a `system` error as `CHANNEL_ERROR` (→ 503 → paused + polling). realtime-js 2.117.3 delivers `on("system", …)`. Then flip the test's pin to `refused`; the test header already allows that outcome.
  - Process alternative: make "migrations before deploy" mandatory in runbook §10 (`:427` "Either order is safe") and `tech.md:398`, and write back EC-62, MV-234-10 and the migration header.
- **DR-2 Minor, Unintended.** Runbook rollback (`control-tower.md:541-542`) says that without the publication the page refreshes "on reload or its poll fallback". This contradicts §10 (`:437-447`) and the code. The text comes from S-232, but this story's job was to make the runbook faithful. The migration header has the same error.
- **DR-4 Minor, Unintended.** Two inaccuracies in `tech.md`:
  - `:536`: "a 401 from … the stream stops polling". `EventSource` cannot see a 401 (`live.ts:220-226`). The stop happens at the next poll's list 401 (`TowerClient.tsx:394`), within about 30 s. The runbook (`:359`) states it correctly.
  - `:535`: "at least 1 s". `live.ts:81-83` has no 1 s minimum.
- **DR-5 Minor, Unintended.** The runbook (`:415,433,546`) gives "Could not hide the item" for Unhide too. The Unhide text is "Could not unhide the item. Try again." (`ui.ts:123`).
- **DR-6 Minor, Intended (deviation 1).** The timing suite fails only above 5× the target (`tower-timing.ts:36`; `tower-timing.test.ts:158,185,210`). Spec §11:509 says the targets are "reported, not gated". The suite still passes when a target is missed, as TC-234-03 requires. The ceiling is a separate regression guard, and CI p95 is far below it. Accept, and write it back into spec §11 and TC-234-03.
- **DR-7 Minor, Intended (deviation 3).** The EC-62 case mutates the shared publication. This is safe:
  - Integration tests run in a single fork (`vitest.config.ts:59-62`).
  - The publication is restored in `finally` (`:181`) and `afterAll` (`:156`), and a recovery case proves delivery again (`:185`).
  - The only risk is a local E2E run sharing the same stack at the same time.
  - #557 involves `run_events` and appeared on a later E2E step. It is unrelated.
- **DR-8 Minor, Intended (deviation 4).** 6.18 is ticked, but `verify-panel-auth.sh` did not run. The task line says so (`tasks…:210`), and MV-234-06 covers it.
- **DR-9 Minor, Intended (deviation 5).** SC-31 uses the session from `auth.setup` (`spec.ts:168-169`) rather than signing in through the form. Logged-out refusal is covered in step 1. Reword SC-31 in the test plan.
- **DR-10 Minor, Undetermined.** The planner carry-forward "Fly concurrency: one request per open tab" (`planner-state…:78`) is not in runbook §10 for the infra pass.
- Deviations 6 (new `product.md` section) and 7 (6.17 cases already in the plan) need no action. The `product.md` section matches the code.

## Documentation structure / vocabulary / runbook / roadmap

- **Docs and vocabulary checks.** `core/checks` is absent, so neither check could run. The glossary (`docs/domain/ubiquitous-language.md`) defines no terms, so there are no vocabulary hits.
- **Runbook coverage.** Not triggered: no script, workflow or infra change, and the runbook was updated. `last_verified: never` stays until MV-234-12.
- **Roadmap (advisory).** The Wave B row still reads "Not started" while S-229–S-233 are merged. That row belongs to the planner in the consolidated PR (6.5), so this is a reminder, not a finding.

## Recommendations

- **Before merge (recommended):** DR-1 code fix plus the test flip. If the owner declines, adopt the process rule and route the write-back to `product-engineer`.
- **Before merge (cheap docs fixes):** DR-2, DR-4, DR-5. Also correct the migration header comment; it is not yet applied live.
- **Through drift reconciliation:** DR-6 and DR-9.
- **To the infra pass:** DR-10.
- **No action:** DR-7 and DR-8.
