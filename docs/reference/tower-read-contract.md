# Tower read contract, version 1

## Changelog

| Version | Date       | Summary                                                                                              | Author    |
| ------- | ---------- | ---------------------------------------------------------------------------------------------------- | --------- |
| 1.0     | 2026-12-01 | First version: the two read endpoints, their shapes and the read-time rules (S-225, #493).           | developer |
| 1.1     | 2026-12-03 | How an item is hidden and unhidden: the `/tower` hide actions, each item's own flag and the change marker (S-230, #498, D-85). No field changed. | developer |
| 1.2     | 2026-12-03 | The **Stream** section: `GET /api/tower/stream`, its `changed` event with `{ repository, seq }`, the opening comment and the 25-second heartbeat, 401 without a session, 503 when Realtime is unavailable, and how a reader uses it (refetch through the two endpoints; poll every 30 s when it is down). Closes verifier A-56 (S-232, #500, D-24, D-81, D-84, D-86). No body field changed; `read_contract_version` stays `1`. | developer |
| 1.3     | 2026-12-03 | **Stream** wording only: says outright that the stream carries no tower content; a reader catches up once when the stream first opens; a 401 stops polling and stream retries (S-232 fix round, #500, DR-1, DR-6, CT-B-06). No field changed; `read_contract_version` stays `1`. | developer |
| 1.4     | 2026-12-03 | **Stream** wording only, spot-checked against `panel/lib/tower/stream.ts` and `panel/app/api/tower/stream/route.ts`: a 503 also answers when Realtime does not confirm the marker subscription within 10 seconds (or refuses it), not only when the channel is unavailable; the 200 waits for both `SUBSCRIBED` and Realtime's postgres_changes confirmation; the stream also ends when Realtime reports a postgres_changes error after it opened. No field changed; `read_contract_version` stays `1`. | technical-writer |

This document is the contract every reader of Control Tower data builds against: the panel's `/tower` page and any later plugin (D-12, D-27). It describes two HTTP endpoints and the one shape they return, and the stream that says when to read them again. You do not need to read the panel's code to use them.

- **Source of truth.** Spec §6.2, §8.3 (read-time rules) and §11 of `workstream/specification-control-tower.md`, and decisions D-12, D-14, D-27, D-29, D-35, D-39, D-44, D-45, D-50, D-57, D-60, D-69 and D-73 in `workstream/decisions-control-tower.md`; for the stream, D-24, D-81, D-84 and D-86.
- **Module.** `panel/lib/tower/read.ts` (`buildRepositorySummaries`, `buildRepositoryTree`) computes every value below. The page's first render and both endpoints call it, so they always agree.
- **Examples.** The two JSON examples are files in `panel/tests/fixtures/tower/` (`read-list.json`, `read-tree.json`), reproduced verbatim and built from the rows in `read-rows.json`. `panel/tests/unit/tower-read.test.ts` fails if an example and its file differ, if a field of the types below is missing from this document, or if the fixture and the types disagree in either direction. `panel/tests/integration/tower-read.test.ts` asserts that both endpoints return the same bodies over those rows loaded into the database.
- **Versioning.** `read_contract_version` is `1`. A field may be added in a later minor change; a reader ignores fields it does not know. Removing or retyping a field is a new version.
- **Ingestion.** How data gets in is the [tower ingestion contract](tower-ingestion-contract.md).

## Requests

```text
GET /api/tower/repositories
GET /api/tower/repositories/{owner}/{name}?scope=recent|all&show_hidden=true|false
```

- Both need a logged-in panel session. There is no read token: a tower token is a write credential for one repository and is refused here like no credential at all.
- `{owner}` and `{name}` are lowercased before the lookup, so `/api/tower/repositories/Acme/Console` reads `acme/console` (D-50).
- `scope` is `recent` (the default) or `all`. `recent` lists open work and anything shipped inside the default window; `all` lists everything (D-44).
- `show_hidden` is `true` or `false` (the default). With `false`, hidden items are left out of the tree and of every count; with `true` they are included and marked `hidden: true` (D-60, D-73).
- Any other value of either parameter, an empty value, another letter case, or the parameter given twice answers 400.
- Responses are never cached (`Cache-Control: no-store`).

| Status | Body | When |
| ------ | ---- | ---- |
| 200 | The list or tree body below | The request was served |
| 400 | `{ "error": "INVALID_SCOPE" }` or `{ "error": "INVALID_SHOW_HIDDEN" }` | A query parameter is not one of its values; nothing was read |
| 401 | `{ "error": "UNAUTHORIZED" }` | No valid panel session (answered before the handler runs) |
| 404 | `{ "error": "NOT_FOUND" }` | No tower repository has that name |
| 500 | `{ "error": "INTERNAL_ERROR" }` | The database could not be read; retry |

## Stream

```text
GET /api/tower/stream
```

A `text/event-stream` that says which repository changed, and nothing else (D-24). It is a signal to read again, not a copy of the data: it carries no tower content (no status, title, task, issue, gate or run field), only the repository name and a counter.

- **Session.** Like the two endpoints, it needs a logged-in panel session; without one it answers 401 `{ "error": "UNAUTHORIZED" }` as JSON, never a stream or a redirect. A tower token is refused here too.
- **When it opens.** The response starts only once the panel's Realtime channel has joined and Realtime has confirmed the subscription to the marker table, so a change made after the stream opens is never missed. If the channel fails, Realtime refuses the subscription, or no confirmation arrives within 10 seconds, it answers 503 `{ "error": "STREAM_UNAVAILABLE" }` instead, and no stream is opened.
- **`changed`.** One event each time a repository's change marker moves: an accepted push, a hide or an unhide. A rejected or duplicate push does not move it (D-81), so rejection counters and `rejected_since` reach a reader on its next read.

  ```text
  event: changed
  data: {"repository":"acme/console","seq":42}
  ```

  `repository` is the `full_name`; `seq` is the marker's counter, a whole number that only grows. The data has exactly these two keys. A marker whose repository has been removed emits nothing.
- **Comments.** The body starts with `: open`, and a `: heartbeat` comment follows every 25 seconds. SSE comments dispatch no event.
- **End.** The stream ends when the Realtime channel fails or closes, or when Realtime reports a postgres_changes error after the stream has opened. Nothing missed is replayed: after a reconnect, read again whatever is on screen.
- **How `/tower` uses it.** Signals inside one second are one read per repository: the list once, and the tree of each named repository that is expanded. A repository name the page does not show is checked against the list, never fetched directly. When the stream first opens the page reads the list once and reads again only the expanded trees whose summary moved since the page was rendered, so a push between render and the stream opening is not missed. While the stream is down the page shows "live updates paused", reads the list every 30 seconds and reads again the expanded trees whose summary changed (D-84). A collapsed repository updates its summary only; a 404 shows it as removed; a 401 asks the user to sign in again (D-86) and stops the polling and the stream retries until the page is reloaded.

## Bodies

- **`GET /api/tower/repositories`** → `read_contract_version`, `generated_at` (the server's clock when the body was built) and `repositories`, one `RepositorySummary` per tower repository, ordered by `full_name`.
- **`GET /api/tower/repositories/{owner}/{name}`** → `read_contract_version`, `generated_at` and `repository`, a `RepositoryTree`.

```ts
type RepositoryListBody = {
  read_contract_version: 1;
  generated_at: string;
  repositories: RepositorySummary[];
};

type RepositoryTreeBody = {
  read_contract_version: 1;
  generated_at: string;
  repository: RepositoryTree;
};

type RepositorySummary = {
  full_name: string;
  prd_count: number;
  open_issue_count: number;
  issue_count: number;
  last_accepted_at: string | null;
  last_received_at: string | null;
  last_push_outcome: "accepted" | "duplicate" | "rejected" | null;
  rejected_since: string | null;
  held_events: number;
  has_open_work: boolean;
  stale: boolean;
  stale_threshold_hours: number;
  threshold_source: "default" | "repository";
  pushes_last_day: { accepted: number; rejected: number };
};

type RepositoryTree = RepositorySummary & {
  prds: Prd[];
  no_prd_issues: Issue[];
};

type Prd = {
  slug: string;
  title: string | null;
  status: "not_started" | "in_progress" | "done" | null;
  hidden: boolean;
  waves_shipped: number;
  waves_total: number;
  issues_shipped: number;
  issues_total: number;
  last_activity_at: string | null;
  waves: Wave[];
  no_wave_issues: Issue[];
};

type Wave = {
  key: string;
  name: string | null;
  scope: string | null;
  hidden: boolean;
  stages: Record<StageName, Cell>;
  issues_shipped: number;
  issues_total: number;
  blocked_count: number;
  first_observed_at: string | null;
  shipped_at: string | null;
  oldest_open_issue_since: string | null;
  rework_total: number;
  pull_request_total: number;
  issues: Issue[];
};

type Issue = {
  number: number;
  title: string | null;
  in_wave: boolean;
  hidden: boolean;
  steps: Record<StepName, Cell>;
  step_gaps_seconds: (number | null)[];
  subtasks: { done: number; total: number } | null;
  coverage_gate: { value: "PASS" | "FAIL" | "SKIPPED"; reason: string | null } | null;
  drift_findings: number | null;
  first_observed_at: string | null;
  shipped_at: string | null;
  waiting_seconds: number | null;
  waiting_since: string | null;
  rework_count: number;
  pull_requests: PullRequest[];
  event_count: number;
  workflow_agents: string[];
};

type Cell = {
  result: "passed" | "failed" | "skipped" | "in_progress" | "pending";
  observed_at: string;
  reason: string | null;
  evidence: { kind: "file" | "pull_request" | "gate" | "issue"; ref: string } | null;
} | null;

type PullRequest = {
  number: number;
  url: string | null;
  state: string | null;
  base: string | null;
};

type StepName = "plan" | "test_design" | "build" | "quality_gates" | "coverage_gate" | "fidelity_audit" | "merged" | "shipped";
type StageName = "refine" | "spec" | "stories" | "publish" | "plan" | "build" | "audit" | "ship";
```

## Rules

### Not reported is `null`

A value the sender never reported is `null`, never `0`, `""` or `passed` (FR-27). A reported zero stays zero.

- `steps` always has all eight step names and `stages` all eight stage names, in ladder order. A step or stage that was never reported is `null`, which is different from a `pending` cell.
- In a cell, `reason` and `evidence` are `null` when the sender did not give them.
- `subtasks`, `coverage_gate` and `drift_findings` are `null` when not reported.
- `waiting_seconds` and `waiting_since` are `null` when no block on the owner was ever reported.
- `title` (PRD, issue), `name` and `scope` (wave), `status` and `last_activity_at` (PRD) are `null` when not reported; a PRD or wave that an issue named before any snapshot described it has only its key.
- `last_accepted_at`, `last_received_at`, `last_push_outcome` and `rejected_since` are `null` for a repository that never pushed (or, for `rejected_since`, when no rejection followed the last accepted push).

Version 1 does not carry token totals, models, the lanes block, a cell's received time or branch, or a pull request's report time. They are stored and arrive in a later version (Wave C).

### Times

- Every timestamp is UTC ISO 8601 with milliseconds (`2026-11-30T12:00:00.000Z`).
- Open-ended durations are sent as an anchor timestamp, not a number, so a page can tick them: `first_observed_at` (elapsed since the issue was first seen) and `waiting_since` (an open block on the owner). `waiting_seconds` is the sum of closed waiting intervals (FR-26, FR-30).

### Step gaps

`step_gaps_seconds` has seven entries, one per pair of consecutive steps: `plan` → `test_design`, …, `merged` → `shipped`. An entry is the difference in seconds between the two cells' `observed_at` when both cells are `passed` or `skipped` and the difference is not negative; otherwise it is `null`. Two cells at the same time give `0` (FR-23).

An issue with no wave (`in_wave: false`) shows seven nodes, Merged and Shipped as one (FR-21). Its sixth gap is `null` and its seventh is `fidelity_audit` → `shipped` (D-69).

### Placement

Every issue appears exactly once (D-39):

- in its wave's `issues`, with `in_wave: true`;
- else, when it has a PRD but no wave, in that PRD's `no_wave_issues` (listed after the waves), with `in_wave: false`;
- else in the repository's `no_prd_issues`, with `in_wave: false`.

PRDs are ordered by `slug`, waves by their roadmap position then `key`, issues by `number`.

### Staleness

- `has_open_work` is true when any issue that is not hidden has no `shipped_at`. A PRD or wave with no open issue is not open work.
- `stale` is true when `has_open_work` is true and the last accepted push (`last_accepted_at`) is more than `stale_threshold_hours` before the server's clock. Exactly at the threshold is not stale. A repository with no accepted push is never stale (FR-31, FR-32).
- `stale_threshold_hours` is the repository's own threshold when set (`threshold_source: "repository"`), else the panel default, 24 hours unless changed (`threshold_source: "default"`) (D-29).
- Rejected and duplicate pushes never refresh freshness. `last_received_at` and `last_push_outcome` cover the last authenticated push of any outcome (`rejected` stands for every refusal after the token check); `rejected_since` is when the first rejection after the last accepted push arrived (D-35).
- `pushes_last_day` counts the accepted and the rejected pushes received in the 24 hours before the server's clock, boundary included. Duplicates are in neither count. `held_events` counts stored events that wait for their item to appear (D-37).

### Scope

`scope=recent` lists an issue when it has no `shipped_at` or shipped at most `default_window_days` (14 unless changed) before the server's clock, boundary included (D-45); an issue shipped in the future is listed. A wave is listed when it is itself unshipped or inside the window, or when any of its issues is listed. A PRD is listed when any of its waves or no-wave issues is listed, or when it has none at all. `scope=all` lists everything.

The scope only decides what is listed. Counts and sums never depend on it.

### Hidden items

The owner can hide a PRD, a wave or an issue (Wave B). Hiding a PRD or a wave hides everything under it, and `hidden` is `true` on every item hidden that way. By default hidden items are not listed and are in no count, sum or rollup, the repository's included. With `show_hidden=true` they are listed and counted like any other item. `has_open_work` and `stale` never count hidden work (D-60, D-73).

Hiding is not part of this read contract: the panel's `/tower` page does it with two Server Actions, `hideTowerItem(repositoryId, target)` and `unhideTowerItem(repositoryId, target)`, for the logged-in owner only (D-85). `target` is one of `{ "kind": "prd", "slug" }`, `{ "kind": "wave", "prd_slug", "key" }` or `{ "kind": "issue", "number" }`, and it must belong to that repository: an item of another repository, or of a repository that was removed, is `not_found` and nothing changes. Both call `public.tower_set_hidden`, which runs only as the service role.

- **Each item keeps its own flag.** Hiding sets the item's own `hidden_at` (and keeps the first time when it is hidden again); unhiding clears it. Hiding a PRD does not touch its waves' or issues' own flags, so unhiding the PRD leaves an issue that was hidden on its own still hidden.
- **Nothing is deleted.** A hidden item keeps receiving pushes: a newer snapshot or event updates its cells and does not unhide it (D-58, D-60).
- **Other pages refresh.** Hide and unhide each bump the repository's `tower_change_markers.seq` by one, in the same transaction, as an accepted push does.
- **Hiding and unhiding twice are no-ops** that still answer `ok`.

### Rollups

Counted children are every child that is not hidden (or every child, with `show_hidden=true`), whatever the scope (D-44).

- `prd_count`, `issue_count`, `open_issue_count`: counted PRDs, issues, and issues with no `shipped_at`.
- A PRD's `waves_total` and `waves_shipped` count its waves and those with a `shipped_at`; `issues_total` and `issues_shipped` count the issues of all its waves plus its `no_wave_issues` (D-39).
- A wave's `issues_total` and `issues_shipped`; `blocked_count` counts its open issues blocked on the owner or on anything else; `rework_total` and `pull_request_total` sum its issues' `rework_count` and linked pull requests; `oldest_open_issue_since` is the earliest `first_observed_at` of its open issues, `null` when none is open.
- A wave stage is shown as reported and is never filled in from another one: a wave whose roadmap row is Done with no audit evidence has `ship` `passed` and `audit` `null` (D-57).

### Size

Every table is read in pages of 1,000 rows until a short page, so a repository with thousands of PRDs, waves or issues is returned whole (spec §11). A row seen twice while pages are read (an insert during the read) is returned once.

## Field reference

| Field | Where | Meaning |
| ----- | ----- | ------- |
| `read_contract_version` | body | Always `1` |
| `generated_at` | body | When the body was built |
| `repositories` | list body | One summary per repository |
| `repository` | tree body | The repository tree |
| `full_name` | summary | `owner/name`, lowercase |
| `prd_count`, `issue_count`, `open_issue_count` | summary | Counted PRDs and issues; issues with no `shipped_at` |
| `last_accepted_at` | summary | When the last accepted push arrived |
| `last_received_at`, `last_push_outcome` | summary | The last authenticated push of any outcome: `accepted`, `duplicate` or `rejected` |
| `rejected_since` | summary | The first rejection after the last accepted push |
| `held_events` | summary | Events waiting for their item |
| `has_open_work`, `stale` | summary | See Staleness |
| `stale_threshold_hours`, `threshold_source` | summary | The threshold in effect and where it comes from |
| `pushes_last_day` | summary | `accepted` and `rejected` pushes in the last 24 hours |
| `prds`, `no_prd_issues` | tree | PRDs, and issues with no PRD |
| `slug`, `title`, `status`, `last_activity_at` | PRD | The roadmap's key, title and status; when a push last touched it |
| `waves_shipped`, `waves_total`, `issues_shipped`, `issues_total` | PRD | Rollups |
| `waves`, `no_wave_issues` | PRD | Waves, and issues with no wave |
| `key`, `name`, `scope` | wave | The roadmap's wave key, name and scope |
| `stages` | wave | Eight stage cells |
| `blocked_count`, `oldest_open_issue_since`, `rework_total`, `pull_request_total` | wave | Rollups |
| `issues` | wave | The wave's issues |
| `first_observed_at`, `shipped_at` | wave, issue | First seen; shipped |
| `number`, `in_wave`, `steps`, `step_gaps_seconds` | issue | Issue number; seven or eight nodes; eight step cells; seven gaps |
| `subtasks`, `coverage_gate`, `drift_findings` | issue | As reported |
| `waiting_seconds`, `waiting_since` | issue | Closed and open waiting on the owner |
| `rework_count`, `pull_requests`, `event_count`, `workflow_agents` | issue | Rework, linked pull requests (`number`, `url`, `state`, `base`), placed events, workflow agents seen |
| `hidden` | PRD, wave, issue | Hidden by the owner, itself or through its PRD or wave |
| `result`, `observed_at`, `reason`, `evidence` | cell | The result, when the sender observed it, why it was skipped, what it points at (`kind`, `ref`) |
| `scope`, `show_hidden` | query | See Requests |

## Examples

The list, for the two repositories of `read-rows.json` at `2026-11-30T12:00:00.000Z`: `acme/console` has open work and its last accepted push is 30 hours old, so it is stale, and two rejections followed it; `acme/idle` never pushed and has its own threshold.

<!-- fixture: read-list.json -->

```json
{
  "read_contract_version": 1,
  "generated_at": "2026-11-30T12:00:00.000Z",
  "repositories": [
    {
      "full_name": "acme/console",
      "prd_count": 2,
      "open_issue_count": 3,
      "issue_count": 8,
      "last_accepted_at": "2026-11-29T06:00:00.000Z",
      "last_received_at": "2026-11-30T11:59:00.000Z",
      "last_push_outcome": "rejected",
      "rejected_since": "2026-11-29T16:00:00.000Z",
      "held_events": 2,
      "has_open_work": true,
      "stale": true,
      "stale_threshold_hours": 24,
      "threshold_source": "default",
      "pushes_last_day": {
        "accepted": 0,
        "rejected": 2
      }
    },
    {
      "full_name": "acme/idle",
      "prd_count": 0,
      "open_issue_count": 0,
      "issue_count": 0,
      "last_accepted_at": null,
      "last_received_at": null,
      "last_push_outcome": null,
      "rejected_since": null,
      "held_events": 0,
      "has_open_work": false,
      "stale": false,
      "stale_threshold_hours": 48,
      "threshold_source": "repository",
      "pushes_last_day": {
        "accepted": 0,
        "rejected": 0
      }
    }
  ]
}
```

The tree of `acme/console` with the default `scope=recent` and `show_hidden=false`. Issue 914 (shipped 20 days ago) and 931 (40 days) are not listed but are counted; the hidden PRD `billing` and the hidden issue 918 are neither listed nor counted. `Wave 0` has `ship` `passed` and no audit evidence. Issue 917 has a PRD and no wave.

<!-- fixture: read-tree.json -->

```json
{
  "read_contract_version": 1,
  "generated_at": "2026-11-30T12:00:00.000Z",
  "repository": {
    "full_name": "acme/console",
    "prd_count": 2,
    "open_issue_count": 3,
    "issue_count": 8,
    "last_accepted_at": "2026-11-29T06:00:00.000Z",
    "last_received_at": "2026-11-30T11:59:00.000Z",
    "last_push_outcome": "rejected",
    "rejected_since": "2026-11-29T16:00:00.000Z",
    "held_events": 2,
    "has_open_work": true,
    "stale": true,
    "stale_threshold_hours": 24,
    "threshold_source": "default",
    "pushes_last_day": {
      "accepted": 0,
      "rejected": 2
    },
    "prds": [
      {
        "slug": "docs-refresh",
        "title": null,
        "status": null,
        "hidden": false,
        "waves_shipped": 0,
        "waves_total": 0,
        "issues_shipped": 0,
        "issues_total": 0,
        "last_activity_at": null,
        "waves": [],
        "no_wave_issues": []
      },
      {
        "slug": "ops-console",
        "title": "Ops console",
        "status": "in_progress",
        "hidden": false,
        "waves_shipped": 1,
        "waves_total": 3,
        "issues_shipped": 4,
        "issues_total": 5,
        "last_activity_at": "2026-11-29T06:00:00.000Z",
        "waves": [
          {
            "key": "Wave 0",
            "name": "Wave 0 — Foundations",
            "scope": "Schema and access.",
            "hidden": false,
            "stages": {
              "refine": {
                "result": "passed",
                "observed_at": "2026-11-01T09:00:00.000Z",
                "reason": null,
                "evidence": {
                  "kind": "file",
                  "ref": "docs/requirements/prd-ops-console.md"
                }
              },
              "spec": null,
              "stories": null,
              "publish": null,
              "plan": null,
              "build": null,
              "audit": null,
              "ship": {
                "result": "passed",
                "observed_at": "2026-11-25T12:00:00.000Z",
                "reason": null,
                "evidence": {
                  "kind": "file",
                  "ref": "docs/roadmap.md"
                }
              }
            },
            "issues_shipped": 1,
            "issues_total": 1,
            "blocked_count": 0,
            "first_observed_at": "2026-11-01T09:00:00.000Z",
            "shipped_at": "2026-11-25T12:00:00.000Z",
            "oldest_open_issue_since": null,
            "rework_total": 1,
            "pull_request_total": 1,
            "issues": [
              {
                "number": 916,
                "title": "Tower schema",
                "in_wave": true,
                "hidden": false,
                "steps": {
                  "plan": null,
                  "test_design": null,
                  "build": null,
                  "quality_gates": null,
                  "coverage_gate": null,
                  "fidelity_audit": null,
                  "merged": {
                    "result": "passed",
                    "observed_at": "2026-11-24T10:00:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "pull_request",
                      "ref": "921"
                    }
                  },
                  "shipped": {
                    "result": "passed",
                    "observed_at": "2026-11-24T12:00:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "issue",
                      "ref": "916"
                    }
                  }
                },
                "step_gaps_seconds": [null, null, null, null, null, null, 7200],
                "subtasks": {
                  "done": 5,
                  "total": 5
                },
                "coverage_gate": {
                  "value": "PASS",
                  "reason": null
                },
                "drift_findings": 1,
                "first_observed_at": "2026-11-02T09:00:00.000Z",
                "shipped_at": "2026-11-24T12:00:00.000Z",
                "waiting_seconds": 5400,
                "waiting_since": null,
                "rework_count": 1,
                "pull_requests": [
                  {
                    "number": 921,
                    "url": "https://github.com/acme/console/pull/921",
                    "state": "merged",
                    "base": "integration/foundations"
                  }
                ],
                "event_count": 12,
                "workflow_agents": ["developer", "qa-engineer", "verifier"]
              }
            ]
          },
          {
            "key": "Wave A",
            "name": "Wave A — Read-only",
            "scope": "Read-only views of runs and schedules.",
            "hidden": false,
            "stages": {
              "refine": {
                "result": "passed",
                "observed_at": "2026-11-10T09:00:00.000Z",
                "reason": null,
                "evidence": {
                  "kind": "file",
                  "ref": "docs/requirements/prd-ops-console.md"
                }
              },
              "spec": {
                "result": "passed",
                "observed_at": "2026-11-11T10:30:00.000Z",
                "reason": null,
                "evidence": {
                  "kind": "file",
                  "ref": "workstream/specification-ops-console.md"
                }
              },
              "stories": null,
              "publish": null,
              "plan": null,
              "build": {
                "result": "in_progress",
                "observed_at": "2026-11-26T13:50:00.000Z",
                "reason": null,
                "evidence": {
                  "kind": "issue",
                  "ref": "912"
                }
              },
              "audit": null,
              "ship": {
                "result": "pending",
                "observed_at": "2026-11-26T13:50:00.000Z",
                "reason": null,
                "evidence": null
              }
            },
            "issues_shipped": 2,
            "issues_total": 3,
            "blocked_count": 1,
            "first_observed_at": "2026-11-10T09:00:00.000Z",
            "shipped_at": null,
            "oldest_open_issue_since": "2026-11-24T09:12:00.000Z",
            "rework_total": 3,
            "pull_request_total": 2,
            "issues": [
              {
                "number": 912,
                "title": "Run list with filters",
                "in_wave": true,
                "hidden": false,
                "steps": {
                  "plan": {
                    "result": "passed",
                    "observed_at": "2026-11-24T09:12:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "file",
                      "ref": "workstream/tasks-ops-console-plan.md"
                    }
                  },
                  "test_design": {
                    "result": "passed",
                    "observed_at": "2026-11-24T11:40:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "file",
                      "ref": "workstream/test-plan-ops-console.md"
                    }
                  },
                  "build": {
                    "result": "in_progress",
                    "observed_at": "2026-11-26T13:50:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "pull_request",
                      "ref": "915"
                    }
                  },
                  "quality_gates": {
                    "result": "failed",
                    "observed_at": "2026-11-26T12:15:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "gate",
                      "ref": "lint"
                    }
                  },
                  "coverage_gate": null,
                  "fidelity_audit": null,
                  "merged": null,
                  "shipped": null
                },
                "step_gaps_seconds": [8880, null, null, null, null, null, null],
                "subtasks": {
                  "done": 3,
                  "total": 7
                },
                "coverage_gate": {
                  "value": "SKIPPED",
                  "reason": "docs-only change"
                },
                "drift_findings": 2,
                "first_observed_at": "2026-11-24T09:12:00.000Z",
                "shipped_at": null,
                "waiting_seconds": 3600,
                "waiting_since": "2026-11-26T11:20:00.000Z",
                "rework_count": 1,
                "pull_requests": [
                  {
                    "number": 915,
                    "url": "https://github.com/acme/console/pull/915",
                    "state": "open",
                    "base": "integration/ops-console"
                  }
                ],
                "event_count": 4,
                "workflow_agents": ["developer", "verifier"]
              },
              {
                "number": 913,
                "title": "Schedule detail page",
                "in_wave": true,
                "hidden": false,
                "steps": {
                  "plan": {
                    "result": "passed",
                    "observed_at": "2026-11-12T10:00:00.000Z",
                    "reason": null,
                    "evidence": null
                  },
                  "test_design": {
                    "result": "passed",
                    "observed_at": "2026-11-12T12:00:00.000Z",
                    "reason": null,
                    "evidence": null
                  },
                  "build": {
                    "result": "passed",
                    "observed_at": "2026-11-14T10:00:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "pull_request",
                      "ref": "919"
                    }
                  },
                  "quality_gates": {
                    "result": "passed",
                    "observed_at": "2026-11-14T11:00:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "gate",
                      "ref": "test"
                    }
                  },
                  "coverage_gate": {
                    "result": "skipped",
                    "observed_at": "2026-11-14T11:00:00.000Z",
                    "reason": "UI-only change, covered by E2E",
                    "evidence": {
                      "kind": "gate",
                      "ref": "coverage_gate"
                    }
                  },
                  "fidelity_audit": {
                    "result": "passed",
                    "observed_at": "2026-11-15T09:00:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "file",
                      "ref": "workstream/fidelity-913.md"
                    }
                  },
                  "merged": {
                    "result": "passed",
                    "observed_at": "2026-11-16T09:00:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "pull_request",
                      "ref": "919"
                    }
                  },
                  "shipped": {
                    "result": "passed",
                    "observed_at": "2026-11-20T12:00:00.000Z",
                    "reason": null,
                    "evidence": {
                      "kind": "issue",
                      "ref": "913"
                    }
                  }
                },
                "step_gaps_seconds": [7200, 165600, 3600, 0, 79200, 86400, 356400],
                "subtasks": {
                  "done": 4,
                  "total": 4
                },
                "coverage_gate": {
                  "value": "PASS",
                  "reason": null
                },
                "drift_findings": 0,
                "first_observed_at": "2026-11-12T10:00:00.000Z",
                "shipped_at": "2026-11-20T12:00:00.000Z",
                "waiting_seconds": null,
                "waiting_since": null,
                "rework_count": 0,
                "pull_requests": [
                  {
                    "number": 919,
                    "url": "https://github.com/acme/console/pull/919",
                    "state": "merged",
                    "base": "integration/ops-console"
                  }
                ],
                "event_count": 9,
                "workflow_agents": ["developer"]
              }
            ]
          },
          {
            "key": "Wave B",
            "name": "Wave B — Staff",
            "scope": null,
            "hidden": false,
            "stages": {
              "refine": {
                "result": "skipped",
                "observed_at": "2026-11-22T08:00:00.000Z",
                "reason": "scope agreed in Wave A refinement",
                "evidence": null
              },
              "spec": null,
              "stories": null,
              "publish": null,
              "plan": null,
              "build": null,
              "audit": null,
              "ship": null
            },
            "issues_shipped": 0,
            "issues_total": 0,
            "blocked_count": 0,
            "first_observed_at": null,
            "shipped_at": null,
            "oldest_open_issue_since": null,
            "rework_total": 0,
            "pull_request_total": 0,
            "issues": []
          }
        ],
        "no_wave_issues": [
          {
            "number": 917,
            "title": "Hotfix: timezone in run list",
            "in_wave": false,
            "hidden": false,
            "steps": {
              "plan": null,
              "test_design": null,
              "build": null,
              "quality_gates": null,
              "coverage_gate": null,
              "fidelity_audit": {
                "result": "passed",
                "observed_at": "2026-11-28T10:00:00.000Z",
                "reason": null,
                "evidence": null
              },
              "merged": null,
              "shipped": {
                "result": "passed",
                "observed_at": "2026-11-28T12:00:00.000Z",
                "reason": null,
                "evidence": {
                  "kind": "issue",
                  "ref": "917"
                }
              }
            },
            "step_gaps_seconds": [null, null, null, null, null, null, 7200],
            "subtasks": null,
            "coverage_gate": null,
            "drift_findings": null,
            "first_observed_at": "2026-11-28T10:00:00.000Z",
            "shipped_at": "2026-11-28T12:00:00.000Z",
            "waiting_seconds": null,
            "waiting_since": null,
            "rework_count": 0,
            "pull_requests": [],
            "event_count": 2,
            "workflow_agents": ["developer"]
          }
        ]
      }
    ],
    "no_prd_issues": [
      {
        "number": 930,
        "title": "Fix flaky stream test",
        "in_wave": false,
        "hidden": false,
        "steps": {
          "plan": {
            "result": "passed",
            "observed_at": "2026-11-29T08:00:00.000Z",
            "reason": null,
            "evidence": null
          },
          "test_design": null,
          "build": null,
          "quality_gates": null,
          "coverage_gate": null,
          "fidelity_audit": null,
          "merged": null,
          "shipped": null
        },
        "step_gaps_seconds": [null, null, null, null, null, null, null],
        "subtasks": {
          "done": 0,
          "total": 0
        },
        "coverage_gate": null,
        "drift_findings": null,
        "first_observed_at": "2026-11-29T08:00:00.000Z",
        "shipped_at": null,
        "waiting_seconds": null,
        "waiting_since": null,
        "rework_count": 0,
        "pull_requests": [],
        "event_count": 1,
        "workflow_agents": ["developer"]
      },
      {
        "number": 932,
        "title": "Triage the backlog",
        "in_wave": false,
        "hidden": false,
        "steps": {
          "plan": null,
          "test_design": null,
          "build": null,
          "quality_gates": null,
          "coverage_gate": null,
          "fidelity_audit": null,
          "merged": null,
          "shipped": null
        },
        "step_gaps_seconds": [null, null, null, null, null, null, null],
        "subtasks": null,
        "coverage_gate": null,
        "drift_findings": null,
        "first_observed_at": null,
        "shipped_at": null,
        "waiting_seconds": null,
        "waiting_since": null,
        "rework_count": 0,
        "pull_requests": [],
        "event_count": 0,
        "workflow_agents": []
      }
    ]
  }
}
```
