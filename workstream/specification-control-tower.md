# Technical Specification: control-tower (Waves A and B)

## Changelog

| Version | Date       | Summary                                                                                                  | Author                    |
| ------- | ---------- | -------------------------------------------------------------------------------------------------------- | ------------------------- |
| 1.0     | 2026-11-26 | Initial draft for Waves A and B. HOW decisions D-18 to D-31 in `workstream/decisions-control-tower.md`. | @llipe / product-engineer |
| 1.1     | 2026-11-26 | Approved by @llipe, including SQ-1 (merge logic in one database function), SQ-2 (`changes_requested` event kind) and SQ-3 (removal guard). No content changed. | @llipe / product-engineer |
| 1.2     | 2026-11-29 | Resolves the 26 verifier Design Mode findings (D-32 to D-57), confirmed by @llipe: removal only by the newest default-branch snapshot; only accepted pushes deduplicate and keep a repository fresh; rework and waiting recomputed from a time-ordered observation log (new `tower_observations`); events deduplicated by `push_id`; late and long-unplaced events; fixed check order; `Prd.no_wave_issues`; gate probe checks the handler body; limits table §6.1.1; literal step and stage keys; case, timing, alphabet and boundary rules. Foundation documents renamed (D-41). | @llipe / product-engineer |
| 1.3     | 2026-11-30 | Simplified after the second verifier round, confirmed by @llipe: snapshots never remove items (D-58, supersedes D-32), final summaries are frozen (D-59), abandoned items are hidden by hand (`hidden_at`, D-60). Resolves A-27 to A-38 (D-61 to D-70): stale pushes refused, explicit block observations, drift in the observation key, `block_cleared` clears both blocks, missing `repository` is 422, `unknown_repository`, numeric bounds, no-wave gaps, header wording. | @llipe / product-engineer |
| 1.4     | 2026-11-30 | Third verifier round, confirmed by @llipe (D-71 to D-78): retention passed to the validator; non-owner blocks in the observation log; hidden items fully defined (`show_hidden`, subtree, counts, `hidden` flag); push records kept retention + 1 day; event and PR numbers ≥ 1; removed repository answers 401 on every path; `nulls not distinct` (PostgreSQL 15+); citation shift corrected. Design Mode loop closed (D-79). | @llipe / product-engineer |

## 1. Executive Summary

The Control Tower is built as a push-fed read model inside the panel. The dev-tasks CLI posts snapshots and tower events to one bearer-authenticated endpoint; a single database function merges each push into nine `tower_*` tables under a "newest observed result wins" rule; one server module turns those rows into the read contract that both the `/tower` page and its browser refetches consume (D-20, D-21, D-22, D-23, D-27). This specification covers Wave A (ingest, tokens, storage, retention, read contract, minimal `/tower`) and Wave B (the hierarchy page with live updates). Wave C is specified later; ingestion contract version 1 already accepts its data (D-18).

## 2. Reference Documents

- PRD: [`docs/requirements/prd-control-tower.md`](../docs/requirements/prd-control-tower.md) v1.6.
- Decisions: `workstream/decisions-control-tower.md`, D-01 to D-70. IDs below are unqualified.
- Research: `workstream/research-control-tower.md` (SHA `f21fa20d`). Cited as R§n and, for its contradictions, C1–C9.
- Technical guidelines: `docs/tech.md` §4 API design, §5 authentication, §6 security (deny-all RLS), §7 data (migrations, the 1,000-row PostgREST limit, the local `service_role` grant gap), §11 testing.
- `/TESTING.md` (no data-layer mocks at Layer 2.5; security-negative tests required on auth paths), `/DESIGN.md` (Nocturne), ADR-007 (the auth boundary is a release gate).
- Companion brief: `workstream/brief-dev-tasks-control-tower.md`.

## 3. Affected Repositories

| Repository                    | Role                    | Scope of Changes                                                                                                                                                                                              |
| ----------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `llipe/dev-tasks-agent-fleet` | Panel and system of record | Supabase migrations (`tower_*` tables, `tower` schema, functions, cron, Realtime publication); `panel/lib/tower/`; `panel/app/api/tower/`; `panel/app/(panel)/tower/`; `panel/components/tower/`; route policy; release gate; contract documents; runbook; `/DESIGN.md`. |
| `llipe/dev-tasks`             | Sender (companion PRD)  | None under this specification. It consumes §6.1 as ingestion contract version 1.                                                                                                                              |

## 4. System Architecture

The diagram shows the path of a push and the path of a read. Nothing in the panel reaches out to a repository or to GitHub (BR-1).

```mermaid
graph TD
  CLI["dev-tasks CLI<br/>(any repository)"] -- "POST /api/tower/ingest<br/>Authorization: Bearer twr_…" --> ING["Route handler<br/>app/api/tower/ingest"]
  ING --> AUTH["lib/tower/token<br/>parse, hash, constant-time compare"]
  ING --> VAL["lib/tower/contract<br/>validate + normalize (pure)"]
  ING -- "rpc tower_apply_push" --> DB[("Postgres<br/>tower_* tables")]
  DB -- "Realtime: tower_change_markers only" --> REL["SSE relay<br/>app/api/tower/stream"]
  DB --> READ["lib/tower/read<br/>rows → read contract (pure)"]
  READ --> PAGE["/tower server component<br/>(first render)"]
  READ --> API["GET /api/tower/repositories[/owner/name]"]
  REL -- "'repository X changed'" --> BROWSER["/tower in the browser"]
  BROWSER -- "refetch one repository" --> API
  CRON["pg_cron daily"] -- "tower.prune()" --> DB
```

Module boundaries:

| Module                          | Responsibility                                                                                          | Server-only |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------- |
| `panel/lib/tower/contract.ts`   | Ingestion contract v1 types, validation, normalization. Pure.                                            | no (types shared) |
| `panel/lib/tower/token.ts`      | Token generation, parsing, hashing, constant-time verification.                                         | yes         |
| `panel/lib/tower/ingest.ts`     | The receive pipeline: authenticate → size → validate → apply → respond. Mirrors `lib/webhooks/receive.ts` in shape, not in auth (C1–C3). | yes |
| `panel/lib/tower/queries.ts`    | Service-role reads and the `tower_apply_push` call. Paged.                                              | yes         |
| `panel/lib/tower/read.ts`       | Rows → read contract: durations, elapsed, staleness, rollups, filters. Pure.                            | no          |
| `panel/lib/tower/names.ts`      | The eight step names and eight stage names, in order, for contract version 1.                           | no          |
| `panel/lib/domain/tower-repository-save.ts` | Register, rotate, revoke, remove, threshold. Follows `webhook-endpoint-save.ts`.            | yes         |

## 5. Data Model & Database Design

Nine tables hold tower data: one per level (repositories, PRDs, waves, issues), tokens, change markers, pushes, raw events and the observation log (D-22, D-34). All are in `public`, prefixed `tower_` (D-31), deny-all RLS with no policies, read and written only by `service_role` (guidelines §6). A `tower` schema holds configuration and functions, as `webhook` does (R§4). No table references `repositories` (D-19).

```mermaid
erDiagram
  tower_repositories ||--o{ tower_tokens : "one active"
  tower_repositories ||--|| tower_change_markers : has
  tower_repositories ||--o{ tower_pushes : received
  tower_repositories ||--o{ tower_prds : has
  tower_repositories ||--o{ tower_issues : has
  tower_prds ||--o{ tower_waves : has
  tower_waves ||--o{ tower_issues : "has (nullable)"
  tower_repositories ||--o{ tower_events : "raw, pruned"
  tower_issues ||--o{ tower_observations : "log, pruned"

  tower_repositories {
    uuid id PK
    text full_name UK "lowercase owner/name"
    int stale_threshold_hours "nullable override"
    timestamptz last_accepted_at
    timestamptz last_received_at
    text last_push_outcome
    jsonb lanes "reserved for Wave C"
    timestamptz created_at
  }
  tower_tokens {
    uuid id PK
    uuid repository_id FK
    text public_id UK
    bytea secret_hash "SHA-256"
    timestamptz revoked_at
    timestamptz last_used_at
  }
  tower_pushes {
    uuid repository_id FK
    uuid push_id "UK with repository_id"
    text kind
    text outcome
    text branch
    timestamptz received_at
  }
  tower_prds {
    uuid id PK
    uuid repository_id FK
    text slug "UK with repository_id"
    text roadmap_status
    timestamptz hidden_at
  }
  tower_waves {
    uuid id PK
    uuid prd_id FK
    text key "UK with prd_id"
    jsonb stages
    timestamptz shipped_at
  }
  tower_issues {
    uuid id PK
    uuid repository_id FK
    uuid wave_id FK "nullable"
    int number "UK with repository_id"
    jsonb steps
    int rework_count
    timestamptz shipped_at
  }
  tower_events {
    uuid id PK
    uuid repository_id FK
    int issue_number "nullable"
    text kind
    timestamptz observed_at
    timestamptz received_at
    bool placed
  }
```

### 5.1 Tables

**`tower_repositories`** — `full_name` is lowercased on input and then checked against `^[a-z0-9_.-]+/[a-z0-9_.-]+$`; unique (FR-1). Uppercase input is accepted and normalized, not rejected; the same lowercasing applies to the payload's `repository` before the 403 comparison and to the read path (D-50). `stale_threshold_hours` is null or 1–720 (D-29). `last_accepted_at` is the received time of the last accepted push and drives "last reported" and the stale flag; `last_received_at` is the received time of the last authenticated push of any outcome; `last_push_outcome` is the outcome of that last push (FR-11, D-35). `lanes` and `lanes_observed_at` store the latest lanes block untouched until Wave C reads it (D-18).

**`tower_tokens`** — `public_id` is 12 characters of the RFC 4648 base32 alphabet in lowercase (`a-z2-7`), unique (D-55). `secret_hash` is the SHA-256 of the secret, 32 bytes. A partial unique index on `(repository_id) where revoked_at is null` enforces one active token per repository (D-11). Rotation inserts the new row and sets `revoked_at` on the old one in one statement. Deleting a repository cascades.

**`tower_change_markers`** — one row per repository: `repository_id` (PK), `seq bigint`, `changed_at`. It is the only tower table in the `supabase_realtime` publication and carries no tower content (D-24).

**`tower_pushes`** — the idempotency record and the counter source (D-25, D-28, D-33, D-35): one row per authenticated push of any outcome. `push_id` and `kind` (`snapshot`, `event`) are null when they could not be read. `outcome` is `accepted`, `duplicate`, `rejected_payload`, `rejected_size` or `rejected_repository`. A partial unique index on `(repository_id, push_id) where outcome = 'accepted'` makes only accepted pushes count as seen, so a resend after a rejection with the same `push_id` is applied. `contract_version`; `branch`; `is_default_branch`; `received_at`. Rows whose `received_at` is more than `push_retention_days` plus one day old are pruned, so a push still inside the stale-push limit is always recognised as a duplicate; they serve counters only (D-36, D-74).

**`tower_prds`** — `slug` unique per repository; `title`; `roadmap_status` (`not_started`, `in_progress`, `done`); `content_observed_at`; `last_activity_at` (the received time of the last applied push touching the PRD, D-57); `hidden_at` (D-60).

**`tower_waves`** — `key` unique per PRD (the wave's name as the roadmap writes it, or `All`); `name`; `scope`; `position`; `stages jsonb` (§5.2); `content_observed_at`; `first_observed_at`; `shipped_at` (§8.3); `tokens_total bigint` and `models text[]` for usage attributed to the wave rather than one issue (D-46); `hidden_at` (D-60).

**`tower_issues`** — `number` unique per repository; `title`; `prd_id` and `wave_id` nullable (FR-22); `steps jsonb` (§5.2); `subtasks_done`, `subtasks_total`; `coverage_gate` (`PASS`, `FAIL`, `SKIPPED`, null) and `coverage_gate_reason`; `drift_findings` (nullable int); `pull_requests jsonb`; `blocked_on_owner_since` (nullable); `blocked` boolean for a block not on the owner (D-46); `content_observed_at` (§8.2, D-42); the summary columns `first_observed_at`, `shipped_at`, `rework_count`, `rework_keys text[]`, `waiting_seconds`, `waiting_reported boolean`, `event_count`, `workflow_agents text[]`, `tokens_total bigint` (nullable), `models text[]`; `summary_final_at` (set when its events are pruned; the issue is frozen from then on, D-59); `hidden_at` (D-60).

**`tower_events`** — raw tower events, emptied by the prune job (D-15, D-22): `repository_id`, `push_id` (unique with `repository_id`, so a replayed event is recognised for as long as its row exists, D-36), `kind`, `issue_number`, `prd_slug`, `wave_key` (all nullable), `workflow_agent`, `observed_at`, `received_at`, `payload jsonb`, `placed boolean`. An event for an item no snapshot has described is stored with `placed = false` and applied when the item appears (FR-10). An event for an issue whose `summary_final_at` is set is not stored (D-37, D-59).

**`tower_observations`** — the per-issue observation log from which rework and waiting time are recomputed (D-34): `issue_id`, `kind` (`step`, `block`, `review`), `key` (step name, `owner`, `other` for a block not on the owner, or review id; D-72), `value` (result, `raised`/`cleared`, `changes_requested`), `observed_at`, `drift_findings` (audit observations from snapshots only), unique on `(issue_id, kind, key, value, observed_at, drift_findings)` with `nulls not distinct` (PostgreSQL 15 or later; D-62, D-77) so the same observation reported twice is stored once. Pruned with the issue's events.

Indexes: `tower_observations (issue_id, observed_at)`, `tower_issues (repository_id, shipped_at)`, `tower_issues (wave_id)`, `tower_events (repository_id, issue_number)`, `tower_events (repository_id) where placed = false`, `tower_pushes (repository_id, received_at)`.

### 5.2 Result cells

`steps` and `stages` are objects keyed by the names of `names.ts`, in this order (D-49):

| Kind | Keys |
| --- | --- |
| Issue steps | `plan`, `test_design`, `build`, `quality_gates`, `coverage_gate`, `fidelity_audit`, `merged`, `shipped` |
| Wave stages | `refine`, `spec`, `stories`, `publish`, `plan`, `build`, `audit`, `ship` |

An issue with no wave reports `shipped` and omits `merged`; the read contract renders seven nodes for it. Each cell is:

```json
{ "result": "passed", "observed_at": "2026-11-26T14:03:11Z", "received_at": "2026-11-26T14:03:12Z",
  "reason": null, "evidence": { "kind": "file", "ref": "workstream/tasks-…-plan.md" }, "branch": "story/S-219-…" }
```

`result` is one of `passed`, `failed`, `skipped`, `in_progress`, `pending` (D-08, D-31). `reason` is required when `result` is `skipped`. `evidence.kind` is `file`, `pull_request`, `gate` or `issue`. A wave stage uses the same cell: `passed` means the stage has evidence, `pending` means it has none, and `in_progress` is used by Build (FR-17). A check constraint rejects a key outside the eight names. A missing key means "not reported" (FR-27), which is distinct from `pending`.

### 5.3 Functions and jobs

- **`public.tower_apply_push(p_repository_id uuid, p_push jsonb) returns jsonb`** — `security definer`, executable by `service_role` only. Applies one validated push in one transaction (§8.1). Returns `{ outcome, placed_events, ignored_events }`.
- **`tower.config`** — key/value table like `webhook.config`: `stale_threshold_hours` = `24`, `event_retention_days` = `90`, `push_retention_days` = `30`, `default_window_days` = `14`, `unplaced_event_days` = `30` (D-14, D-15, D-29, D-37). A value that is not a number falls back to its default (D-67).
- **`tower.prune()`** — deletes `tower_pushes` rows older than `push_retention_days` + 1 day (D-74); deletes `tower_events` and `tower_observations` of issues whose `shipped_at` is more than `event_retention_days` old, sets `summary_final_at` on those issues, deletes unplaced events whose `received_at` is more than `unplaced_event_days` old (D-37), and deletes `tower_pushes` older than `push_retention_days`. The predicate is ship time, not `created_at`, so it is a new function and not a copy of `webhook.prune_deliveries()` (C6). Events with no issue (wave-level session ends) are pruned by their wave's `shipped_at`. Every age comparison is strict: an item exactly at a boundary is kept (D-45). Scheduled with `cron.schedule('tower-prune', '37 3 * * *', …)`.

### 5.4 Migrations

Additive only, in `supabase/migrations/` with the `YYYYMMDDHHMMSS_name.sql` convention (R§3), one per concern: schema and enums-as-checks, `tower.config`, `tower_apply_push`, prune and cron, Realtime publication. No existing table is altered (D-30). The `rls-deny-all` integration test enumerates public base tables and covers the new ones without a change (R§8).

## 6. API Design

### 6.1 Ingestion contract, version 1

Documented for senders in `docs/reference/tower-ingestion-contract.md`, with JSON fixtures in `panel/tests/fixtures/tower/` that the validator's tests load (D-16).

**Request.** `POST /api/tower/ingest`, `Authorization: Bearer twr_<public_id>.<secret>`, `Content-Type: application/json`, body at most 1 MiB (D-23).

Envelope, common to both kinds:

```json
{
  "contract_version": 1,
  "push_id": "0f6c…-uuid",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": { "cli_version": "0.19.0", "platform": "claude-code" }
}
```

A **snapshot** adds:

```json
{
  "prds": [{
    "slug": "ops-console", "title": "…", "roadmap_status": "in_progress",
    "waves": [{
      "key": "Wave B", "name": "Wave B — Staff", "scope": "…", "position": 2,
      "stages": { "refine": { "result": "passed", "observed_at": "…", "evidence": { "kind": "file", "ref": "docs/requirements/prd-ops-console.md" } } }
    }]
  }],
  "issues": [{
    "number": 912, "title": "…", "prd_slug": "ops-console", "wave_key": "Wave B",
    "steps": { "build": { "result": "in_progress", "observed_at": "…", "evidence": { "kind": "pull_request", "ref": "915" } } },
    "subtasks": { "done": 3, "total": 7 },
    "coverage_gate": { "value": "SKIPPED", "reason": "docs-only change" },
    "drift_findings": 2,
    "pull_requests": [{ "number": 915, "url": "…", "state": "open", "base": "integration/ops-console" }],
    "blocked_on_owner": { "since": "2026-11-26T11:20:00Z", "note": "…" }
  }],
  "lanes": { "status": "ok", "observed_at": "…", "crew": [], "waiting_on_owner": [] }
}
```

`prd_slug` and `wave_key` are null for an issue with no PRD or no wave. `lanes` is optional; `status` is `ok` or `unreadable`. It is validated and stored, and not displayed before Wave C (D-18).

An **event** adds one `event` object:

| `event.kind`          | Required fields                                                              | Effect                                                  |
| --------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| `step_result`         | `issue_number`, `step`, `result`, `observed_at`; `reason` when skipped       | Merges one issue step                                    |
| `stage_result`        | `prd_slug`, `wave_key`, `stage`, `result`, `observed_at`                      | Merges one wave stage                                    |
| `block_raised`        | `issue_number`, `observed_at`, `on_owner`                                    | Opens a waiting interval when `on_owner` is true        |
| `block_cleared`       | `issue_number`, `observed_at`                                                | Closes the open waiting interval                         |
| `pull_request_linked` | `issue_number`, `pull_request` (`number`, `url`, `state`, `base`), `observed_at` (D-46) | Adds or updates a linked pull request                    |
| `changes_requested`   | `issue_number`, `pull_request.number`, `review_id`, `observed_at`             | Counts one rework                                        |
| `session_ended`       | `observed_at`, `usage` (`model`, `input_tokens`, `output_tokens`); `issue_number` or `prd_slug` + `wave_key` | Adds to token totals. Stored now, displayed in Wave C |

Every event may carry `workflow_agent` (a string) and `evidence`. Unknown fields are ignored at every nesting level, so a later minor addition does not break a version-1 receiver (D-47). An unknown `event.kind`, an unknown step or stage name, or an unknown `result` is rejected. `block_raised` with `on_owner` false sets the issue's `blocked` flag only; it counts toward the wave's `blocked_count` and not toward waiting on the owner (D-46). `usage` tokens are summed as input plus output; a `session_ended` naming a wave rather than an issue adds to the wave's own totals (D-46).

#### 6.1.1 Limits (D-47)

| Field or list | Limit |
| --- | --- |
| `repository`, `branch` | 200 characters |
| PRD `slug`, wave `key`, `workflow_agent`, `model`, `review_id`, `sender.*` | 100 characters |
| PRD `title`, issue `title`, wave `name` | 300 characters |
| wave `scope`, `reason`, `blocked_on_owner.note` | 1,000 characters |
| `evidence.ref`, pull-request `url` | 500 characters |
| `prds` per snapshot | 200 |
| `waves` per PRD | 50 |
| `issues` per snapshot | 2,000 |
| `pull_requests` per issue | 20 |
| `lanes.crew` | 20; `lanes.waiting_on_owner` 50 |
| Body | 1 MiB (§7, §12) |

Every timestamp in a push — `sent_at`, every `observed_at`, `blocked_on_owner.since`, `lanes.observed_at` — is rejected with 422 when more than 5 minutes after the server's clock (D-47). A push whose `sent_at` is more than `push_retention_days` before the server's clock is rejected with 422, because it could no longer be recognised as a duplicate (D-61). The validator receives the clock and `push_retention_days` as parameters; the route reads the latter from `tower.config` (D-71).

Numeric bounds (D-67, D-75): every count and token number is an integer ≥ 0; `subtasks.done` ≤ `subtasks.total`; issue `number`, an event's `issue_number` and every pull request `number` ≥ 1; wave `position` ≥ 0. `repository` is required and must be a string; a missing or non-string value is a contract failure (D-65).

**Responses.** Every body is JSON `{ "status": "…" }` plus the fields shown.

| Status | When                                                                                   | Body                                                        |
| ------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 202    | Accepted and applied                                                                   | `{ "status": "accepted", "placed_events": n, "ignored_events": n }` (D-37) |
| 200    | `push_id` already seen for this repository (D-25)                                      | `{ "status": "duplicate" }`                                 |
| 401    | Header missing or malformed, token unknown, token revoked — one fixed body for all (D-23) | `{ "status": "unauthorized" }`                           |
| 403    | Valid token, `repository` is not the token's                                           | `{ "status": "forbidden" }`                                 |
| 413    | Body over 1 MiB                                                                        | `{ "status": "too_large", "limit_bytes": 1048576 }`         |
| 422    | Not JSON, fails validation, or unsupported `contract_version` (FR-7)                   | `{ "status": "invalid", "supported_versions": [1], "errors": [{ "path": "…", "message": "…" }] }` |
| 429    | Reserved. Not returned in version 1 (D-28)                                             | —                                                           |
| 500    | Unhandled error; only the error name is logged, as the webhook route does (R§1)        | `{ "status": "error" }`                                     |

`errors` holds at most 20 entries. A `path` may contain keys and indexes from the request, truncated to 200 characters; a value from the request is never echoed (D-48). `GET` and every other method on the route answer 405. The `Content-Type` header is not checked; the body must parse as JSON (D-51).

**Order of checks** (D-38). The first failing check decides the answer:

1. Token (401).
2. Body size, read as a stream that stops within one chunk past 1 MiB and is cancelled, with or without `Content-Length` (413, D-52).
3. JSON parse (422).
4. Repository match against the token's repository, both lowercased (403, D-50). A missing or non-string `repository` is answered 422 here, recorded as `rejected_payload` (D-65).
5. Contract validation, including `contract_version` and the limits of §6.1.1 (422).

Every refusal after the token check is recorded in `tower_pushes` with its outcome and changes no PRD, wave, issue, event or observation (D-33, D-38).

### 6.2 Read contract, version 1

Documented in `docs/reference/tower-read-contract.md`. Served to a logged-in session only; the paths are class `api`, so an unauthenticated request gets 401 JSON from `proxy.ts` (D-27, C7).

- **`GET /api/tower/repositories`** → `{ "read_contract_version": 1, "generated_at": "…", "repositories": [RepositorySummary] }`
- **`GET /api/tower/repositories/{owner}/{name}?scope=recent|all`** → `{ "read_contract_version": 1, "generated_at": "…", "repository": RepositoryTree }`. `scope` defaults to `recent`: open work plus anything shipped inside `default_window_days` (FR-28). Any other value answers 400. 404 for an unregistered repository; `owner` and `name` are lowercased before lookup (D-44, D-50). `show_hidden` is `true` or `false` (default `false`); any other value answers 400. Hiding a PRD or wave hides everything under it. By default hidden items are excluded from the tree and from every count and rollup; with `show_hidden=true` they are included. Every PRD, wave and issue carries `hidden: boolean` (D-60, D-73).
- **`GET /api/tower/stream`** → `text/event-stream`. One event type, `changed`, with data `{ "repository": "owner/name", "seq": n }`, and a comment heartbeat every 25 seconds (D-24).

Shapes (fields that were not reported are `null`, never `0`; FR-27):

```ts
type RepositorySummary = {
  full_name: string; prd_count: number; open_issue_count: number; issue_count: number;
  last_accepted_at: string | null; last_received_at: string | null;
  last_push_outcome: "accepted" | "duplicate" | "rejected" | null; rejected_since: string | null;   // D-35
  held_events: number;   // unplaced tower events (D-37)
  has_open_work: boolean; stale: boolean; stale_threshold_hours: number; threshold_source: "default" | "repository";
  pushes_last_day: { accepted: number; rejected: number };
};
type RepositoryTree = RepositorySummary & { prds: Prd[]; no_prd_issues: Issue[] };   // issues with no PRD
type Prd = { slug: string; title: string; status: "not_started" | "in_progress" | "done";
  waves_shipped: number; waves_total: number; issues_shipped: number; issues_total: number;
  last_activity_at: string | null; waves: Wave[];
  no_wave_issues: Issue[] };   // issues of this PRD with no wave, after the waves (D-39)
type Cell = { result: Result; observed_at: string; reason: string | null; evidence: Evidence | null } | null;
type Wave = { key: string; name: string; scope: string | null; stages: Record<StageName, Cell>;
  issues_shipped: number; issues_total: number; blocked_count: number;
  first_observed_at: string | null; shipped_at: string | null; oldest_open_issue_since: string | null;
  rework_total: number; pull_request_total: number; issues: Issue[] };
type Issue = { number: number; title: string; in_wave: boolean; steps: Record<StepName, Cell>;
  step_gaps_seconds: (number | null)[];           // 7 entries, between consecutive steps
  subtasks: { done: number; total: number } | null;
  coverage_gate: { value: "PASS" | "FAIL" | "SKIPPED"; reason: string | null } | null;
  drift_findings: number | null;
  first_observed_at: string | null; shipped_at: string | null;
  waiting_seconds: number | null; waiting_since: string | null;
  rework_count: number; pull_requests: PullRequest[]; event_count: number; workflow_agents: string[] };
```

Open-ended durations are sent as an anchor timestamp (`first_observed_at`, `waiting_since`), not as a number, so the browser can tick them (FR-30). The page's first render calls `buildRepositoryTree(rows, now, scope, showHidden)` from `lib/tower/read.ts`; the route handlers return the same function's output, and one test asserts both equal the shared fixture (D-27).

### 6.3 Server Actions

In `panel/app/(panel)/tower/actions.ts`, following `webhooks/actions.ts` (R§2): `registerTowerRepository(fullName)` → the plain token, once; `rotateTowerToken(repositoryId)` → the new plain token, once; `revokeTowerToken(repositoryId)`; `removeTowerRepository(repositoryId)`; `setTowerStaleThreshold(repositoryId, hours | null)`. Each requires the session the panel's actions already require.

## 7. Authentication & Authorization Design

| Surface                                   | Caller          | Credential                 | Route class (`route-policy.ts`) | Failure         |
| ----------------------------------------- | --------------- | -------------------------- | ------------------------------- | --------------- |
| `POST /api/tower/ingest`                  | dev-tasks CLI   | Tower token, bearer header | `internal` (passes the login gate, as `/api/webhooks/**` does; R§1) | 401 fixed body |
| `GET /api/tower/repositories/**`, `/api/tower/stream` | Browser | Panel session       | `api`                           | 401 JSON        |
| `/tower` page and Server Actions          | Browser         | Panel session              | page                            | 302 to `/login` |

**Token.** `twr_` + 12 characters of the lowercase RFC 4648 base32 alphabet `a-z2-7` (public id) + `.` + 43 base64url characters (32 random bytes from `randomBytes`, as webhook secrets are generated; R§2). Only `SHA-256(secret)` is stored (D-11, D-23).

**Verification, in this order** (D-23): (1) parse the header with one anchored regular expression; the scheme `Bearer` is matched case-sensitively (D-55); a mismatch is 401 with no database call. Timing protection covers well-formed tokens only (D-54). (2) Look the row up by `public_id`. (3) Hash the presented secret and compare with `timingSafeEqual` against the stored hash, or against a fixed dummy hash when no row was found, so an unknown id and a wrong secret take the same path. (4) A row with `revoked_at` set is 401; it has already been compared in step 3, so a revoked token and a wrong secret take the same time (D-54). (5) Only then read the body, in the order of §6.1. `last_used_at` is updated at most once a minute per token.

**Scope.** The token resolves to exactly one `repository_id`, and `tower_apply_push` receives that id from the server, never from the payload. The payload's `repository` is only compared to it (403 on mismatch; FR-4, FR-5). No read path accepts a tower token.

## 8. Business Logic Implementation

### 8.1 Applying a push (`tower_apply_push`)

The sequence shows the pipeline with its rejection paths.

```mermaid
sequenceDiagram
  participant C as CLI
  participant R as ingest route
  participant D as Postgres
  C->>R: POST /api/tower/ingest
  R->>D: token row by public_id
  alt no row, wrong secret, revoked
    R-->>C: 401 unauthorized
  end
  R->>R: read body (cap 1 MiB), parse, match repository, validate v1
  alt too large / not JSON / wrong repository / invalid
    R->>D: record tower_pushes outcome (rejected_*)
    R-->>C: 413 / 422 / 403 / 422
  end
  R->>D: rpc tower_apply_push(repository_id, push)
  alt push_id already accepted
    D->>D: record tower_pushes outcome duplicate
    D-->>R: duplicate
    R-->>C: 200 duplicate
  else applied
    D->>D: merge, log observations, recompute summaries, place events, bump change marker
    D-->>R: accepted
    R-->>C: 202 accepted
  end
```

Inside one transaction the function:

1. Locks the `tower_repositories` row (`for update`), so two pushes for one repository apply in sequence.
2. If the repository no longer exists, returns `unknown_repository`; the route answers with the fixed 401 body and records nothing. The same holds on every path that finds the repository gone, including the token check and the recording of a rejection (D-66, D-76). If an accepted row with this `push_id` exists, records a `duplicate` row, sets `last_received_at` and `last_push_outcome`, and returns `duplicate` without touching tower data (D-25, D-33, D-35, FR-9).
3. **Snapshot:** upserts PRDs, waves and issues by their natural keys, skipping any issue whose `summary_final_at` is set (D-59); merges every result cell and every scalar by the rules in §8.2; appends each reported cell and audit finding to `tower_observations` (D-34). For block state, every snapshot logs a `raised` observation for an issue that reports `blocked_on_owner`; a default-branch snapshot also logs a `cleared` observation for each listed issue that does not, both at the issue's `content_observed_at` (D-43, D-62). A snapshot never removes or hides an item, whatever its branch or age (D-58).
4. **Event:** if the event's issue has `summary_final_at` set (D-59), the event is not stored and counts in `ignored_events` (D-37). Otherwise inserts the `tower_events` row (a `push_id` already present for the repository is skipped, D-36) and applies it if its item exists, else leaves `placed = false`.
5. After a snapshot, applies every unplaced event of the repository whose item now exists, in `observed_at` order (FR-10).
6. Recomputes the summary of every non-final issue touched from its observation log (§8.3), sets `last_activity_at` on its PRD to the received time (D-57), and sets `last_accepted_at`, `last_received_at` and `last_push_outcome = accepted` on the repository (D-35).
7. Increments the repository's `tower_change_markers.seq`.

`received_at` is always the database clock. Timestamps more than 5 minutes ahead never reach this function; validation rejects them (§6.1.1).

### 8.2 Merge rule

For one cell with stored value `S` and incoming value `I`:

- no `S` → store `I`;
- `I.observed_at > S.observed_at` → store `I`;
- otherwise keep `S`.

Ties keep the stored cell, so replays and reordered deliveries cannot move a result backward (FR-9). The scalar fields of a PRD, wave or issue (`title`, `name`, `scope`, `subtasks`, `coverage_gate`, `drift_findings`, `pull_requests`, `roadmap_status`, and an issue's parent `prd_slug` and `wave_key`) follow the same rule against the row's `content_observed_at`. For an incoming row it is the greatest of that row's cell `observed_at` values and the push's `sent_at`. A scalar the push omits keeps its stored value; moving an issue to another wave or PRD is a scalar change like any other (D-42).

The state diagram shows the results a step moves through; any transition is allowed when the incoming observation is newer.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> in_progress
  in_progress --> passed
  in_progress --> failed
  failed --> in_progress: rework counted on entry to failed
  failed --> passed
  pending --> skipped
  in_progress --> skipped
  passed --> failed: a later observation is newer
```

### 8.3 Summary rules

Computed in the database at apply time from the issue's observation log, sorted by `observed_at`, so arrival order never changes them (D-20, D-34):

- **Rework** (FR-25). Walking the log in time order, `rework_count` counts:
  - each time `quality_gates` or `coverage_gate` is `failed` after an observation of the same step that was not `failed`, or as its first observation;
  - each audit, once, when any of its observations (same `observed_at`) has `drift_findings > 0` (D-46, D-62);
  - each distinct `changes_requested` review id.
  The same observation reported twice is stored once, so replays cannot add rework.
- **Waiting on the owner** (FR-26). Walking the block observations in time order, a raise opens an interval when none is open and a clear closes the open one; a clear with no open interval is ignored, so no interval is negative. A block is raised by `block_raised` with `on_owner` true or by any snapshot reporting `blocked_on_owner`; it is cleared by `block_cleared` or by a default-branch snapshot's `cleared` observation (step 3). Because both are observations in the log, the walk gives the same answer whatever order they arrive in; a snapshot from another branch never clears a block (D-43, D-62). A block not on the owner is logged under key `other`, raised by `block_raised` with `on_owner` false and cleared by `block_cleared`, walked the same way; `blocked` is derived from that walk (D-63, D-72). `waiting_seconds` is the sum of closed intervals; an open interval is sent as `waiting_since`. With no block ever reported, `waiting_reported` is false and the read contract sends `null`.
- **First observation and ship.** `first_observed_at` is the earliest `observed_at` in the log. An issue's `shipped_at` is the `observed_at` of its `shipped` cell when that cell is `passed`; a wave's `shipped_at` is the `observed_at` of its `ship` cell when `passed`. Either is cleared when a newer non-`passed` cell replaces it (D-49).
- **Counts.** `event_count` counts placed events; `workflow_agents` is the distinct set of `workflow_agent` values; `tokens_total` (input plus output) and `models` accumulate from `session_ended`, on the issue or, for wave-level usage, on the wave, and stay null when none arrived (FR-39, D-46). `blocked_count` on a wave counts its open issues with a block of either kind.

Computed at read time in `lib/tower/read.ts`, pure functions over rows:

- **Step gaps** (FR-23). For consecutive steps `a`, `b`: `b.observed_at − a.observed_at` when both cells are `passed` or `skipped` and the difference is not negative; otherwise `null`. For an issue with no wave, the sixth gap is `null` and the seventh is `fidelity_audit` → `shipped` (D-69).
- **Merged and Shipped as one** (FR-21). `in_wave: false` when `wave_id` is null; the page then renders seven nodes.
- **Staleness** (FR-31). `stale = has_open_work && now − last_accepted_at > threshold`, with `threshold = repository override ?? tower.config default` (D-29). `has_open_work` is true when any issue that is not hidden has no `shipped_at`. A repository with no accepted push is not stale; it shows the empty state (FR-32). Rejected and duplicate pushes never refresh freshness; `rejected_since` is the received time of the first rejection after the last accepted push, shown beside the stale flag (D-35).
- **Rollups** (FR-16, FR-18). Counts and sums over every child that is not hidden, whatever the scope, including `no_wave_issues` in the PRD's issue counts (D-39, D-44). `oldest_open_issue_since` is the minimum `first_observed_at` among open issues.
- **Default window** (FR-28). The read module, not the query, applies the scope: `scope=recent` keeps items with no `shipped_at` or with `now − shipped_at ≤ default_window_days`, and keeps a wave or PRD when any of its children is kept (D-44, D-45).

### 8.4 Requirement mapping

| PRD requirement | Where it is met |
| --- | --- |
| FR-1 to FR-4 | §5.1 `tower_repositories`, `tower_tokens`; §6.3; §7 |
| FR-5 to FR-7 | §6.1; §7 |
| FR-8 to FR-10 | §8.1, §8.2 |
| FR-11 | §5.1 `last_push_*`, `tower_pushes`; §6.2 `pushes_last_day` |
| FR-12, FR-13 | §5.1 summary columns; §5.3 `tower.prune()` |
| FR-14 | §6.2 |
| FR-15 to FR-22 | §6.2 shapes; §10 |
| FR-23 to FR-27 | §8.3; §6.2 nulls |
| FR-28 | §8.3 default window |
| FR-29, FR-30 | §6.2 stream and anchor timestamps; §10.3 |
| FR-31, FR-32 | §8.3 staleness; §10 |
| FR-33 to FR-39 | Wave C specification. Version 1 accepts and stores `lanes` and `session_ended` (§6.1, §5.1) |

## 9. Integration Details

- **Supabase Realtime.** One migration adds `tower_change_markers` to the `supabase_realtime` publication. The relay route subscribes with the service-role client to `postgres_changes` on that table and forwards `{ repository, seq }`, on the model of `app/api/runs/[id]/events/stream/route.ts` (R§5). It does not reuse that relay's per-run cursor (C4): there is nothing to replay, because a client that reconnects simply refetches.
- **pg_cron.** One job, `tower-prune` (§5.3).
- **dev-tasks CLI.** The only external caller. It retries or drops on its own; the panel never calls back (BR-6). A 5xx or a timeout is safe to retry with the same `push_id`.
- **No GitHub, no AWS, no Vault.** The token is hashed in the table, so no Vault secret is created (C1).

## 10. User Interface & Client Behavior

`/DESIGN.md` is the contract. The `ux-engineer` sketch pass recommended at PRD approval should settle the track's exact layout before the Wave B stories are written.

### 10.1 Navigation and files

A `NavItem` "Control Tower" is added to the hard-coded list in `panel/components/shell/Sidebar.tsx` (R§6). Page at `panel/app/(panel)/tower/page.tsx` with a sibling `page.module.css`; components in `panel/components/tower/`.

### 10.2 Wave A — repositories and tokens

- A list of tower repositories: name, last-reported time, last push outcome, pushes accepted and rejected in the last day (D-28, D-30).
- "Register repository": one input for `owner/name`, validated against the pattern of §5.1 on the client and again on the server. A duplicate reports that the repository is already registered.
- On success the token is revealed once in the existing `SecretReveal` dialog pattern (R§2), with the exact `dev-tasks tower login` line to paste.
- Per repository: rotate (confirm, then reveal once), revoke (confirm), remove (confirm, names what is deleted), and the stale threshold field showing which value is in effect (D-29).
- Empty state for the list, and for a repository with no push yet: the next CLI step (FR-32). The page states that the hierarchy arrives with the next wave (D-30).

### 10.3 Wave B — hierarchy

- **Repository block** (collapsible): name, PRD and issue counts, last-reported time, a stale pill and dimmed body when `stale` (FR-15, FR-31), a scope toggle "Recent / Everything" (FR-28).
- **PRD row** (collapsible): name, status pill, "n of m waves", "n of m issues", progress bar, last activity (FR-16).
- **Wave row** (collapsible): the stage track of eight nodes; "n of m issues shipped" on Build; elapsed, blocked count, oldest open issue age, rework and pull-request totals (FR-17, FR-18).
- **Issue row:** number and title; the step track of eight nodes, or seven when `in_wave` is false (FR-21); the gap label on each connector (FR-23); sub-task progress on Build, drift count on Fidelity audit, the coverage value and reason on Coverage gate (FR-20); on the right: elapsed, waiting on you, rework, pull requests as links, event count, workflow agents as tags (FR-24).
- **"No PRD" group** after the PRDs of a repository (FR-22).
- **Not reported.** A `null` cell renders as a distinct "not reported" node, and a `null` metric as the text "not reported" (FR-27).
- **Live.** A client component opens one `EventSource` to `/api/tower/stream`, collects `changed` signals for 1 second, then refetches each named repository once and replaces that block's data (D-24). On error it closes the stream, polls `GET /api/tower/repositories` every 30 seconds, shows "live updates paused", and retries the stream on each poll. Elapsed and waiting values tick every 30 seconds from their anchor timestamps (FR-30).
- **Expansion state** is kept in the URL query so a refetch or reload does not collapse the tree.

### 10.4 DESIGN.md impact

To add: the stage/step track (node, connector, five result states plus "not reported", gap label, horizontal scroll on overflow); the collapsible hierarchy row; the stale treatment; the "not reported" value style. To verify: the status tokens of §2.4 cover `skipped` and "not reported" without a new color. The track's results are conveyed by icon and text as well as color, and each node is focusable with an accessible name of step, result and time.

## 11. Performance & Scalability Approach

- **Volume assumed** (PRD A-4): tens of events per issue, a handful of active repositories, about 20 registered.
- **Reads.** `GET /api/tower/repositories` is one aggregate query. A repository tree is four queries (PRDs, waves, issues, push counts), each paged in 1,000-row pages to respect the PostgREST limit (guidelines §7). The scope filter runs in the read module after the rows are read, so rollups stay complete (D-44). No cache: the change marker makes a refetch precise.
- **Writes.** One RPC per push; the repository row lock serializes pushes per repository only.
- **Streams.** One Realtime subscription per open `/tower` tab, on a table that changes once per accepted push.
- **Targets.** Ingest p95 under 300 ms for an event and under 1 s for a 200-issue snapshot; tree read p95 under 500 ms for 500 issues. Measured in the integration suite with a generated fixture, reported, not gated.

## 12. Security Implementation

- **Fail closed, cheap rejection.** No body is read and no JSON is parsed before the token is verified (D-23).
- **No enumeration.** One 401 body for every authentication failure. For well-formed tokens, one code path including a dummy comparison for an unknown id; a malformed header is refused before any database call (§7, D-54).
- **Size.** The 1 MiB cap is enforced while streaming the body, with the helper pattern of `lib/webhooks/read-body.ts` (R§1), not after buffering.
- **Injection.** All writes go through one parameterized RPC. Pushed strings are length-capped at validation (§6.1.1) and rendered as text; a pull-request `url` is rendered as a link only when it is `https://github.com/…`.
- **Secrets in logs.** The token, the `Authorization` header and request bodies are never logged. Rejections log the outcome, the repository id when known, and the `push_id`.
- **Least privilege.** Tables are deny-all; `tower_apply_push` and `tower.prune` are executable by `service_role` only. The Realtime-published table contains ids and a counter.
- **CSRF.** The ingest route takes no cookies into account, so a browser cannot be made to push with a session.
- **Abuse.** No rate limit in version 1; the per-repository counters make a runaway or hostile sender visible, and revocation stops it (D-28).
- **Release gate.** Two probes are added (D-26): an unauthenticated `POST /api/tower/ingest` must return 401 with the body `{ "status": "unauthorized" }`, which only the ingest handler returns, so a route misclassified behind the login gate fails the probe (D-40); an unauthenticated `GET /api/tower/repositories` must return 401.

## 13. Error Handling & Logging

- Ingest responses are the table in §6.1. A validation failure lists paths and messages, never values.
- An RPC failure is a 500 with the error name logged; the push was not recorded, so a retry with the same `push_id` is applied normally.
- Read endpoints return 401, 404 or 500 as JSON `{ "error": "…" }`, in the shape the panel's other API routes use.
- The page shows a per-repository error block when a refetch fails and keeps the last good data, marked with its time.
- Server Actions return typed results (`ok`, or a named error such as `already_registered`, `invalid_name`), as the webhook actions do.

## 14. Testing Strategy

Test-first applies: each story's tests are written before its implementation, from the `verifier` Design Mode plan.

| Layer | Location | Covers |
| --- | --- | --- |
| Unit | `panel/tests/unit/tower-*.test.ts` | Contract validation against every fixture (valid and invalid); token generate/parse/verify including the dummy-compare path; `read.ts`: step gaps, seven-node rule, staleness matrix (AC-16, AC-17), rollups, default window, null-not-zero (AC-14); route policy classes, in the existing `auth-route-policy.test.ts` (D-56); the release-gate verdict in `panel-auth-check.mjs` |
| Integration, real Postgres | `panel/tests/integration/tower-*.test.ts` | `tower_apply_push`: duplicate (AC-6), newer-wins and tie, out-of-order events, two-branch snapshots, no removal by any snapshot, frozen final issues, unplaced event then snapshot (AC-8), rework keys (AC-13), waiting intervals; `tower.prune()` (AC-19); the HTTP pipeline end to end for 202, 200, 401 (missing, malformed, unknown, revoked), 403, 413, 422 (AC-2 to AC-7); rotation (AC-5); `rls-deny-all` picks up the new tables |
| E2E, Playwright | `panel/tests/e2e/tower-*.spec.ts` | Register and reveal-once (AC-1); hierarchy from a seeded snapshot (AC-9 to AC-11); live update after a push (AC-15); stale repository (AC-16); scope toggle (AC-18); logged-out access (AC-23) |
| Release gate | `scripts/verify-panel-auth.sh` | The two probes of §12 |

Security-negative cases are mandatory on the ingest path (`/TESTING.md`): each 401 variant, the cross-repository 403, an oversized body, a future `observed_at`, an over-long string, a non-GitHub `url`. No data-layer mocks in the integration layer. The local `service_role` grant gap (guidelines §7) is handled in the integration setup the same way the webhook tests handle it. Fixtures in `panel/tests/fixtures/tower/` are shared by all layers and are the examples in the contract documents.

## 15. Deployment & Rollout

- **Two consolidated PRs to `main`**, one per wave, each merged by the owner (D-30). No feature flag.
- **Order within Wave A:** migrations → token and repository actions → ingest route → read contract → minimal `/tower` → release gate → runbook.
- **Infrastructure pass.** The live `db push` and the Fly deploy run through `infra-engineer`, with its approval and revert gates. Before the push it verifies on the hosted project that PostgreSQL is version 15 or later (D-77) and that `pg_cron` and Realtime are enabled (Realtime as an early warning for Wave B); after the push it verifies that `service_role` can execute the new functions (D-53).
- **Runbook.** `docs/runbooks/control-tower.md` ships in the Wave A PR: register a repository, rotate and revoke a token, send a hand-made push with `curl`, read the push counters, and what to check when a repository shows stale.
- **Proof before Wave B.** One repository is registered on the live panel and one hand-made snapshot and one event are accepted (D-30).
- **Rollback.** Revert the deploy. The tables are additive and unused by anything else, so they stay. Removing the sidebar entry and the route policy line fully hides the feature.
- **Documentation.** `docs/tech.md` gains the ingest endpoint, the token model and the new tables; `docs/product.md` and `docs/roadmap.md` are updated when each wave merges.
- **Compatibility.** No existing API, table or route changes behavior. The release-gate script gains two probes; its positional parser input and its unit tests change with it (R§7).

## 16. Dependencies & Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Agents do not emit events reliably (PRD A-1) | Step gaps and rework are coarse or missing | Snapshots carry results too; gaps degrade to "not reported", not to wrong numbers |
| A sender's clock is wrong | A wrong result is pinned as newest | Reject observations more than 5 minutes ahead; store `received_at` beside every cell for diagnosis |
| Merge logic lives in one SQL function | Harder to unit-test than TypeScript | It is covered at the integration layer against real Postgres, where its concurrency behavior is also tested |
| Realtime or `pg_cron` is not enabled on the hosted project | No live updates, no prune | Verified in the infra pass; the page already falls back to polling |
| A leaked token | False status for one repository; event table growth | Write-only, one repository, visible counters, revocation |
| The dev-tasks sender diverges from contract version 1 | Rejected pushes | Shared fixtures published with the contract document; 422 names the paths |
| Stage results reuse the step result type | A sender could report `failed` for a stage | Accepted and rendered as-is; the wave ladder only promises "has evidence or not" (FR-17) |

## 17. Open Questions

- **SQ-1 to SQ-3** were approved with v1.1: the merge logic is one `security definer` function, `changes_requested` is an event kind, and removal is guarded by `seen_on_default` (the removal itself was dropped in v1.3, D-58).
- **SQ-4.** PRD OQ-4 (a per-repository count of items waiting on the owner) stays open for Wave C.
- The 26 verifier findings of plan v1.0 are resolved by D-32 to D-57; the 12 findings of plan v1.1 (A-27 to A-38) by D-58 to D-70.

## Decisions (HOW phase)

| ID   | Decision (short form) |
| ---- | --------------------- |
| D-18 | Specification covers Waves A and B; contract version 1 reserves lanes and token usage |
| D-19 | Tower repositories get their own table, independent of `repositories` |
| D-20 | The CLI sends results with evidence; the panel computes times, rework and rollups |
| D-21 | Newest observed result per item wins; a snapshot never erases; each push names its branch |
| D-22 | One table per level, results in columns, raw events separate |
| D-23 | `POST /api/tower/ingest`, bearer token in a header, hash stored, one 401 for all authentication failures |
| D-24 | Change-marker signal, then a refetch through the read contract; polling fallback |
| D-25 | Sender-generated push identifier; a repeat answers 200 |
| D-26 | Two release-gate probes: unauthenticated push and unauthenticated read both 401 |
| D-27 | Read contract as HTTP endpoints computed by one server module the page also calls |
| D-28 | No rate limit in version 1; size cap, push counters, revocation |
| D-29 | Panel-wide stale threshold with an optional per-repository override |
| D-30 | Wave A ships visible with registration and tokens; additive migrations; infra pass and runbook |
| D-31 | Seven specification terms; "result", not "status"; `tower` prefix |
| D-32 | Only the newest default-branch snapshot removes or restores items (superseded by D-58) |
| D-33 | Every push recorded; only accepted pushes count as seen |
| D-34 | Rework and waiting recomputed from a time-ordered observation log |
| D-35 | Only accepted pushes keep a repository fresh; rejected-since shown |
| D-36 | Tower events deduplicated by `push_id` for as long as they exist |
| D-37 | Late events for final summaries ignored; unplaced events expire at 30 days |
| D-38 | Check order token, size, JSON, repository, contract; refusals counted, no tower data |
| D-39 | `Prd.no_wave_issues` group, counted in PRD rollups |
| D-40 | Gate probe requires the ingest handler's own 401 body |
| D-41 | Foundation documents renamed to `docs/product.md` and `docs/tech.md` |
| D-42 to D-57 | Batch resolutions of findings A-08 to A-11, A-14 to A-24 and A-26 (see the decision log) |
| D-58 | Snapshots never remove items (supersedes D-32) |
| D-59 | Final summaries are frozen |
| D-60 | Abandoned items hidden by hand (`hidden_at`), excluded unless `show_hidden` |
| D-61 to D-70 | Batch resolutions of findings A-27 and A-29 to A-38 (see the decision log) |
| D-71 to D-78 | Batch resolutions of findings A-39 to A-46 (see the decision log) |
| D-79 | Design Mode loop closed; Wave A goes to implementation |

## Vocabulary

| Term               | Status in glossary | Bounded context | Definition (proposals only)                                                                                          | Forbidden synonyms (proposals only) |
| ------------------ | ------------------ | --------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Ingestion contract | proposed           | panel           | The versioned definition of what a push may contain and how the panel answers it.                                    | push API, tower schema              |
| Read contract      | proposed           | panel           | The versioned shape the panel serves for repository → PRD → wave → issue.                                            | tower API, view model               |
| Result             | proposed           | panel           | The state of one issue step or wave stage: `passed`, `failed`, `skipped`, `in_progress` or `pending`.                | status, state, outcome              |
| Evidence           | proposed           | panel           | What a result rests on: a file path, a pull request number or a recorded gate value.                                 | proof, source                       |
| Observed time      | proposed           | panel           | When the sender saw a result, by the sender's clock; it decides which result is newest.                              | event time, timestamp               |
| Received time      | proposed           | panel           | When the panel accepted a push, by the panel's clock; it drives the stale flag.                                      | ingested at, timestamp              |
| Summary            | proposed           | panel           | The permanent record kept per issue, wave and PRD after its raw tower events are pruned.                             | rollup, aggregate, snapshot         |
