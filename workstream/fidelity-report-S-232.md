# Fidelity Report — S-232 (#500), PR #554

**Fidelity: High** | **Highest drift impact: Minor** | Scope: S-232 / #500, `story/S-232-tower-live` @ 62f9fc2 vs `integration/control-tower-wave-b`

## Summary (plain language)

The Control Tower page now updates on its own when a crew reports progress. You do not need to reload it. If several reports arrive within one second, the page reads each affected repository once. A collapsed repository updates only its summary line. A repository registered in another tab appears collapsed. If the live connection drops, the page shows "Live updates paused", checks for changes every 30 seconds, and reconnects when it can. When it reconnects, it reads again what is on screen. If a refresh fails, the block keeps its last data and shows the error with the time it happened. If your session ends, the page asks you to sign in again. The live signal names only the repository and a counter. It carries no work content, and the browser never receives database credentials.

## Per-AC results

| AC | Description | Codebase | Workstream | Tests | Result |
|----|-------------|----------|------------|-------|--------|
| AC-1 | Only `tower_change_markers` published | `20261203130000_tower_realtime.sql` (idempotent `DO` guard, rollback in header); guard exception `tower-migrations.test.ts` `PUBLISH_CHANGE_MARKERS` (whole statement to `;`, later files only) | 4.2, 4.7–4.9 [x] | TC-232-01, -02 (15 refusal variants), -03; `tower-schema.test.ts` | Pass |
| AC-2 | SSE `changed {repository,seq}`, 25 s heartbeat, 401 unauth | `stream.ts:87-89,209-216`; `route.ts:28-31` inline segment config; `proxy.ts` `/api/:path*` api class | 4.3, 4.10 [x] | TC-232-05..12, CT-B-02, SC-17, SN-14/15 | Pass (DR-2) |
| AC-3 | Push changes the block without reload (AC-15) | `TowerClient.tsx:393-433`, `useTowerLive.ts` | 4.4, 4.11 [x] | SC-18 (issue 913), SC-19, TC-232-25 | Pass with gap (DR-1) |
| AC-4 | One refetch per repository per 1 s | `live.ts` batcher (window opens at the first signal); `fetchTree` dedup and follow-up | 4.12 [x] | TC-232-13..15, SC-22 | Pass |
| AC-5 | Failed refetch keeps data, shows error and time | `RepositoryBlock.tsx` `role="status"` with `<time>`; `TowerClient.tsx` `live` branch | 4.13 [x] | TC-232-16, -17, SC-20 | Pass (DR-3) |
| AC-6 | Paused banner, 30 s poll, resume | `live.ts:138-185` (one poll timer, one source, `onReopen` once); D-84 diff in `onPoll` | 4.14 [x] | TC-232-18..21, -24, -26, SC-21 | Pass |
| AC-7 | Name and counter only | `changedFrame` builds `{repository, seq}` only; `markerOf` reads two columns; client `parseTowerSignal` is strict | 4.15 [x] | TC-232-22, -23, SN-16, SN-24 | Pass |

Checks: CI is green (11/11, including the panel gate with Layer 2.5 and E2E). Authorization: the route is in the `api` class and answers 401 JSON. The service-role client is created inside the route handler (`route.ts:35`, `server-only`), and no Supabase import reaches `components/**`. Logs carry only open, close, or an error name. Cleanup: `finish` is idempotent; abort and `cancel` both clear the heartbeat, remove the channel and disconnect the per-connection Realtime socket (`route.ts:53-56`); the 503 and abort-before-subscribe paths unsubscribe too. D-81 is upheld (TC-232-11). The page clock and the S-220 D-4 guard are unchanged. `no-transform` stops Next's compression, `x-accel-buffering: no` is set, and the 25 s heartbeat is below Fly's 60 s idle timeout.

## Drift catalog (all non-blocking)

- **DR-1 Minor, Undetermined (declared limitation).** The first stream open does not catch up: `live.ts:161-164` calls `onReopen` only when `opened` was already true. A push that lands between the server render and the first `SUBSCRIBED` stays invisible, with no banner, until the next push, poll or reload. The window lasts until hydration plus the subscription, up to the 10 s timeout. This does not break D-86's four cases, but it is a silent hole in AC-15 and spec §9's "read again after a gap". A seq comparison cannot work, because the list body has no `seq` and adding one would change the contract. The cheap fix is to run the `onPoll` diff (`TowerClient.tsx:413`) once on the first open: one list GET per page load, plus a tree read only where `last_accepted_at` moved. It needs about 5 lines and one TC-232-24 variant.
- **DR-2 Minor, Intended (deviation 2).** The 503 JSON answer and the `: open` comment are sound and are documented in contract v1.2. The browser gets an `error` and the page pauses.
- **DR-3 Minor, Intended (deviations 1, 3, 4–7).** SC-18 uses issue 913 because issue 912's gates have already passed, which is justified. The `role="status"` line matches TC-232-16. The Stream section adds no field, so `read_contract_version` stays 1. The `[data-tower-live]` wait is correct, because an EventSource prevents `networkidle`. Waiting on the exact seq is stricter. The schema test is updated as D-24 requires. Route: product-engineer, to close A-56/CT-B-06.
- **DR-4 Minor, Intended.** The header "N repositories · M stale" (`page.tsx:49-55`) is not live. The stale pill on each block is live through the summary override. Route: product-engineer, as a follow-up note or for S-234.
- **DR-5 Minor, Undetermined.** The lookup chain (`stream.ts:137-145`) has no timeout, so one hung `tower_repositories` read stalls every later frame on that connection. A failed lookup is dropped without a log. Route: developer (optional).
- **DR-6 Minor, Undetermined.** Each tab holds one Fly request (default hard limit 25, one machine) and one server-side Realtime socket. Paused tabs retry every 30 s, and a retry can hold a request for up to 10 s. This is fine for a single owner. With many tabs, connections would queue. Also, after a 401 the page keeps polling and retrying every 30 s. Route: developer (optional).
- **DR-7 Minor, Intended (runbook coverage).** Tasks 4.2, 4.7 and 4.8 are three migration steps, and `docs/runbooks/control-tower.md` is unchanged. It has nothing on the publication check or on the "live updates paused" cause EC-55. Owner: developer.

## Documentation structure / vocabulary

`core/checks` is absent, so neither check could run. DESIGN 1.19 §5.10 matches the delivered banners. No roadmap row changes, which is correct while the wave is in progress.

## Recommendations

No fix is required before merge. DR-1 is recommended before merge because it is cheap and closes a silent AC-15 gap. If the owner accepts it as a limitation, route it to product-engineer to record it. Route DR-3, DR-4 and DR-7 through drift-reconciliation. DR-5 and DR-6 are optional developer hardening. Task 4.18, the two-tab manual test, is still the owner's.
