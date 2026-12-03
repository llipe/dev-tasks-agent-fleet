# ADR-012: Control Tower Wave B rollout order (migrations before the panel deploy)

## Status

Accepted

## Context

Control Tower Wave B adds two additive Supabase migrations and a panel build that uses them:

- `supabase/migrations/20261203120000_tower_set_hidden.sql` adds `public.tower_set_hidden`, which the `/tower` Hide and Unhide Server Actions call.
- `supabase/migrations/20261203130000_tower_realtime.sql` adds `public.tower_change_markers` to the `supabase_realtime` publication, which the live-update stream (`GET /api/tower/stream`) subscribes to.

The two halves can reach production in either order. Before the S-234 fix, a panel deployed ahead of the publication migration answered the stream with 200 and never signalled, so the page looked live and was not. The S-234 DR-1 fix made the stream wait for Realtime's postgres_changes confirmation before answering 200. Since then, a panel deployed ahead of the publication migration answers 503 `STREAM_UNAVAILABLE`, and `/tower` shows "Live updates paused" and polls every 30 seconds. A panel deployed ahead of `tower_set_hidden` fails Hide and Unhide with a retry message.

The `docs/tech.md` migrations paragraph still said the two orders were equivalent, and the runbook (`docs/runbooks/control-tower.md` §10) said to run the migrations first. The PRD-level verifier audit found the two documents contradicting each other. The operator needs one rule.

## Decision

Run both Wave B migrations **before** the panel deploy. The order is part of the rollout procedure that `infra-engineer` follows (S-234 infra pass, with the Realtime setting enabled on the project per D-53).

If the deploy goes first anyway, the system stays correct but degraded until the migrations are applied:

- No data is lost. Ingest, the read endpoints and the hierarchy render unchanged.
- Without the publication migration, `/tower` shows "Live updates paused" and polls every 30 seconds; the stream answers 503 `STREAM_UNAVAILABLE`.
- Without `tower_set_hidden`, Hide and Unhide fail with "Could not hide the item. Try again." (or the Unhide equivalent).

No code path changes. This ADR fixes the order, and the documentation states the degraded state of the other order.

## Alternatives Considered

- **Either order is fine (the previous wording).** Rejected: it was true only in the sense that nothing is lost. It hid the degraded live-update state and contradicted the runbook.
- **Deploy first and make the stream fall back to polling silently.** Already the behaviour. Rejected as a rollout rule: the "Live updates paused" banner exists so that the degraded state is visible, and a silent fallback would not show it.
- **Merge the migrations into one and gate the deploy on it.** Rejected for Wave B: the two migrations have different revert paths (a function drop and a publication drop), and the S-230 and S-232 stories already ship them separately.

## Consequences

- Positive: one rollout rule across `docs/tech.md` §7 and `docs/runbooks/control-tower.md` §10; the operator knows what the degraded state looks like and why it is safe.
- Negative: the `infra-engineer` pass must order its steps (migrations, then deploy) and cannot deploy first for convenience.
- Follow-up: the live infra pass (S-228 for Wave A, the Wave B pass for these migrations) is still pending. Its evidence must come from a live run, not from this ADR. The runbook `last_verified` field stays `never` until that run happens.

## Related

- Requirements: [`docs/requirements/prd-control-tower.md`](../requirements/prd-control-tower.md) (Wave B, decision D-53 for the Realtime setting)
- Workstream: `workstream/specification-control-tower.md`, `workstream/decisions-control-tower.md` (D-24, D-53, D-85), `workstream/tasks-control-tower-wave-b-plan.md`
- Docs updated: [`docs/tech.md`](../tech.md) (§7 Wave B migrations paragraph, §4 route note, changelog 1.66), [`docs/reference/tower-read-contract.md`](../reference/tower-read-contract.md) (Stream section, changelog 1.4), [`docs/runbooks/control-tower.md`](../runbooks/control-tower.md) (§10, verified unchanged)
