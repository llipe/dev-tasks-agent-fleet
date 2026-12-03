# Tower ingestion contract, version 1

## Changelog

| Version | Date       | Summary                                                        | Author    |
| ------- | ---------- | -------------------------------------------------------------- | --------- |
| 1.0     | 2026-12-01 | First version: envelope, both push kinds, seven event kinds, limits, responses (S-221, #489). | developer |
| 1.1     | 2026-12-01 | Text and timestamps must be storable: no NUL or unpaired surrogate, years 0001 to 9999, offsets within ±15:59 (verifier DR-1). | developer |
| 1.2     | 2026-12-01 | The endpoint is live (S-223, #491): 405 carries `Allow: POST`; a refusal after the token check is recorded under its own outcome. | developer |
| 1.3     | 2026-12-01 | Retention is live (S-224, #492): held events expire after `unplaced_event_days`; raw events of an issue or wave go 90 days after it ships; push records are kept `push_retention_days` + 1 day. | developer |
| 1.4     | 2026-12-03 | Added the `valid-snapshot-hierarchy.json` example (S-230, #498): the snapshot the panel's hierarchy tests push. No rule changed. | developer |

This document is the contract a sender (the dev-tasks CLI, `dev-tasks tower sync` and `emit`) builds against. It describes one HTTP request, the two kinds of push it carries, and every answer the panel gives. You do not need to read the panel's code to send a push.

- **Source of truth.** Spec §6.1 and §6.1.1 of `workstream/specification-control-tower.md`, and decisions D-16 to D-79 in `workstream/decisions-control-tower.md`.
- **Validator.** `panel/lib/tower/contract.ts` (`validatePush`) enforces every rule below. Step and stage names live in `panel/lib/tower/names.ts`.
- **Examples.** Every JSON example in this document is a file in `panel/tests/fixtures/tower/`, reproduced verbatim. The unit test `panel/tests/unit/tower-contract.test.ts` fails if an example and its file differ, if a file is missing here, or if an example marked valid is refused (or one marked invalid is accepted).
- **Versioning.** The version is the integer `contract_version`. Version 1 ignores fields it does not know at every level, so a later minor addition does not break a version-1 receiver. A breaking change gets a new version number; a receiver refuses a version it does not support with 422 and lists the versions it does support.

## Request

```text
POST /api/tower/ingest
Authorization: Bearer twr_<public_id>.<secret>
Content-Type: application/json

<one push, at most 1 MiB>
```

- One address for every repository. The token is in the `Authorization` header, never in the URL.
- The token belongs to one repository. The owner creates, rotates and revokes it in the panel's `/tower` page.
- The `Content-Type` header is not checked; the body must parse as JSON.
- The body is at most 1 MiB (1,048,576 bytes). The panel stops reading one chunk past the limit.
- `GET` and every other method answer 405 with `Allow: POST` and no body.
- Every push is safe to retry with the same `push_id`: a push already accepted answers 200 `duplicate` and changes nothing.

## The push

A push is one JSON object: an envelope plus the fields of its kind.

### Envelope

| Field               | Type                  | Required | Rule                                                                                         |
| ------------------- | --------------------- | -------- | -------------------------------------------------------------------------------------------- |
| `contract_version`  | integer               | yes      | `1`. Any other value, or none, is refused with `supported_versions: [1]`                      |
| `push_id`           | string, UUID          | yes      | A new UUID per push; reuse it only to retry the same push. Case is ignored                    |
| `repository`        | string                | yes      | `owner/name` of the repository the token belongs to. Case is ignored. At most 200 characters  |
| `kind`              | string                | yes      | `snapshot` or `event`                                                                         |
| `branch`            | string                | yes      | The branch the sender read its state from. At most 200 characters                            |
| `is_default_branch` | boolean               | yes      | Whether `branch` is the repository's default branch                                          |
| `sent_at`           | timestamp             | yes      | When the sender built the push. See [Timestamps](#timestamps)                                 |
| `sender`            | object                | no       | `cli_version` and `platform`, strings of at most 100 characters each. May be omitted          |

`repository` is required and must be a string; a missing or non-string `repository` is a contract failure (422), never a 403. Any string passes the contract; the panel then compares it, lowercased, with the token's repository and answers 403 when they differ.

### Timestamps

A timestamp is an RFC 3339 date-time with a time zone: `2026-11-26T14:03:11Z` or `2026-11-26T16:03:11.123+02:00`. Up to nine fractional digits are accepted. The year is from 0001 to 9999 (year 0000 is refused) and the UTC offset is at most 15:59 either way (`+16:00` is refused), which is the range PostgreSQL stores. A timestamp is stored with the instant it names; the offset you send is not kept as text.

- Every timestamp in a push — `sent_at`, every `observed_at`, `blocked_on_owner.since` and `lanes.observed_at` — is refused when it is more than 5 minutes after the panel's clock. Exactly 5 minutes is accepted.
- `sent_at` is refused when it is more than `push_retention_days` (a panel setting, 30 days by default) before the panel's clock, because a push that old could no longer be recognised as a duplicate. Exactly `push_retention_days` is accepted. Only `sent_at` is checked against this; an old `observed_at` is fine.

### Result cells

A **cell** reports the result of one issue step or one wave stage:

| Field         | Type      | Required          | Rule                                                                 |
| ------------- | --------- | ----------------- | -------------------------------------------------------------------- |
| `result`      | string    | yes               | `passed`, `failed`, `skipped`, `in_progress` or `pending`            |
| `observed_at` | timestamp | yes               | When the sender observed this result                                 |
| `reason`      | string    | when `skipped`    | A non-empty string of at most 1,000 characters; `null` otherwise     |
| `evidence`    | object    | no                | `kind` (`file`, `pull_request`, `gate`, `issue`) and `ref` (string, at most 500 characters) |

Issue steps go in an issue's `steps` object and wave stages in a wave's `stages` object, keyed by name. The names, in ladder order:

| Kind        | Keys                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| Issue steps | `plan`, `test_design`, `build`, `quality_gates`, `coverage_gate`, `fidelity_audit`, `merged`, `shipped` |
| Wave stages | `refine`, `spec`, `stories`, `publish`, `plan`, `build`, `audit`, `ship`                                |

Any other key is refused. A missing key means "not reported", which is different from `pending`. An issue with no wave reports `shipped` and omits `merged`. The sender decides each result; the panel knows the names and none of the rules behind them. For the same cell, the result with the later `observed_at` wins; a tie keeps the stored result.

### Kind `snapshot`

A `snapshot` is the repository's whole PRD → wave → issue hierarchy at one moment, as the sender sees it on `branch`. It adds:

| Field    | Type   | Required | Rule                                                                 |
| -------- | ------ | -------- | -------------------------------------------------------------------- |
| `prds`   | array  | yes      | At most 200 PRDs. May be empty                                       |
| `issues` | array  | yes      | At most 2,000 issues, with and without a PRD. May be empty           |
| `lanes`  | object | no       | The parallel-lanes registry. Stored, not displayed before Wave C      |

A **PRD**:

| Field            | Type   | Required | Rule                                                        |
| ---------------- | ------ | -------- | ----------------------------------------------------------- |
| `slug`           | string | yes      | Unique within the snapshot. At most 100 characters          |
| `title`          | string | no       | At most 300 characters                                      |
| `roadmap_status` | string | no       | `not_started`, `in_progress` or `done`                      |
| `waves`          | array  | no       | At most 50 waves                                            |

A **wave**:

| Field      | Type    | Required | Rule                                                                                 |
| ---------- | ------- | -------- | ------------------------------------------------------------------------------------ |
| `key`      | string  | yes      | The wave's name as the roadmap writes it, or `All`. Unique within its PRD. At most 100 characters |
| `name`     | string  | no       | At most 300 characters                                                               |
| `scope`    | string  | no       | At most 1,000 characters                                                             |
| `position` | integer | no       | 0 or more                                                                            |
| `stages`   | object  | no       | Wave-stage cells                                                                     |

An **issue**:

| Field              | Type    | Required | Rule                                                                                     |
| ------------------ | ------- | -------- | ---------------------------------------------------------------------------------------- |
| `number`           | integer | yes      | The GitHub issue number, 1 or more. Unique within the snapshot                           |
| `title`            | string  | no       | At most 300 characters                                                                   |
| `prd_slug`         | string  | no       | The PRD it belongs to; `null` for an issue with no PRD. At most 100 characters           |
| `wave_key`         | string  | no       | The wave it belongs to; `null` for an issue with no wave. Needs `prd_slug`. At most 100 characters |
| `steps`            | object  | no       | Issue-step cells                                                                         |
| `subtasks`         | object  | no       | `done` and `total`, integers 0 or more, `subtasks.done` at most `total`                  |
| `coverage_gate`    | object  | no       | `value` (`PASS`, `FAIL`, `SKIPPED`) and `reason` (string, at most 1,000 characters, or `null`) |
| `drift_findings`   | integer | no       | 0 or more, or `null`                                                                     |
| `pull_requests`    | array   | no       | At most 20; each has `number` (1 or more), `url` (at most 500 characters), `state` (at most 100 characters) and `base` (a branch, at most 200 characters) |
| `blocked_on_owner` | object  | no       | `since` (timestamp) and `note` (at most 1,000 characters, or `null`); `null` when not blocked |

**Omitted is not `null`.** A field the snapshot omits keeps the value the panel already has; a field sent as `null` sets it to "none". A snapshot never removes or hides an item, whatever its branch. A pull request `url` is stored as sent; the panel renders it as a link only when it is `https://github.com/…`.

**`lanes`** has `status` (`ok` or `unreadable`, required), `observed_at` (timestamp, required), and optionally `crew` (an array of at most 20 entries) and `waiting_on_owner` (an array of at most 50 entries). The entries are stored untouched for Wave C; version 1 checks only the list sizes.

A full snapshot from the default branch, with one PRD of two waves, two issues and a readable lanes registry:

<!-- fixture: valid-snapshot.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000001",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "main",
  "is_default_branch": true,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [
    {
      "slug": "ops-console",
      "title": "Ops console",
      "roadmap_status": "in_progress",
      "waves": [
        {
          "key": "Wave A",
          "name": "Wave A — Read-only",
          "scope": "Read-only views of runs and schedules.",
          "position": 1,
          "stages": {
            "refine": {
              "result": "passed",
              "observed_at": "2026-11-20T09:00:00Z",
              "evidence": {
                "kind": "file",
                "ref": "docs/requirements/prd-ops-console.md"
              }
            },
            "spec": {
              "result": "passed",
              "observed_at": "2026-11-21T10:30:00Z",
              "evidence": {
                "kind": "file",
                "ref": "workstream/specification-ops-console.md"
              }
            },
            "build": {
              "result": "in_progress",
              "observed_at": "2026-11-26T13:50:00Z",
              "evidence": {
                "kind": "issue",
                "ref": "912"
              }
            },
            "ship": {
              "result": "pending",
              "observed_at": "2026-11-26T13:50:00Z"
            }
          }
        },
        {
          "key": "Wave B",
          "name": "Wave B — Staff",
          "scope": "Staff actions.",
          "position": 2,
          "stages": {
            "refine": {
              "result": "skipped",
              "observed_at": "2026-11-22T08:00:00Z",
              "reason": "scope agreed in Wave A refinement"
            }
          }
        }
      ]
    }
  ],
  "issues": [
    {
      "number": 912,
      "title": "Run list with filters",
      "prd_slug": "ops-console",
      "wave_key": "Wave A",
      "steps": {
        "plan": {
          "result": "passed",
          "observed_at": "2026-11-24T09:12:00Z",
          "evidence": {
            "kind": "file",
            "ref": "workstream/tasks-ops-console-plan.md"
          }
        },
        "test_design": {
          "result": "passed",
          "observed_at": "2026-11-24T11:40:00Z",
          "evidence": {
            "kind": "file",
            "ref": "workstream/test-plan-ops-console.md"
          }
        },
        "build": {
          "result": "in_progress",
          "observed_at": "2026-11-26T13:50:00Z",
          "evidence": {
            "kind": "pull_request",
            "ref": "915"
          }
        },
        "quality_gates": {
          "result": "failed",
          "observed_at": "2026-11-26T12:15:00Z",
          "evidence": {
            "kind": "gate",
            "ref": "lint"
          }
        }
      },
      "subtasks": {
        "done": 3,
        "total": 7
      },
      "coverage_gate": {
        "value": "SKIPPED",
        "reason": "docs-only change"
      },
      "drift_findings": 2,
      "pull_requests": [
        {
          "number": 915,
          "url": "https://github.com/llipe/riel/pull/915",
          "state": "open",
          "base": "integration/ops-console"
        }
      ],
      "blocked_on_owner": {
        "since": "2026-11-26T11:20:00Z",
        "note": "Needs a decision on the default filter."
      }
    },
    {
      "number": 913,
      "title": "Schedule detail page",
      "prd_slug": "ops-console",
      "wave_key": "Wave A",
      "steps": {
        "plan": {
          "result": "passed",
          "observed_at": "2026-11-24T09:15:00Z"
        },
        "shipped": {
          "result": "pending",
          "observed_at": "2026-11-24T09:15:00Z"
        }
      },
      "subtasks": {
        "done": 0,
        "total": 4
      },
      "coverage_gate": null,
      "drift_findings": null,
      "pull_requests": [],
      "blocked_on_owner": null
    }
  ],
  "lanes": {
    "status": "ok",
    "observed_at": "2026-11-26T14:00:00Z",
    "crew": [
      {
        "name": "lane-1",
        "status": "active",
        "issue": 912
      }
    ],
    "waiting_on_owner": [
      {
        "issue": 912,
        "note": "default filter"
      }
    ]
  }
}
```

An empty snapshot, which is valid:

<!-- fixture: valid-snapshot-empty.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000002",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": []
}
```

An issue with no PRD and no wave, a cell with no evidence, a pull request outside GitHub, an unreadable lanes registry and no `sender`:

<!-- fixture: valid-snapshot-no-prd.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000003",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "prds": [],
  "issues": [
    {
      "number": 1,
      "title": "Fix the README badge",
      "prd_slug": null,
      "wave_key": null,
      "steps": {
        "build": {
          "result": "passed",
          "observed_at": "2026-11-25T16:00:00Z"
        },
        "shipped": {
          "result": "passed",
          "observed_at": "2026-11-25T18:00:00Z",
          "reason": null,
          "evidence": null
        }
      },
      "pull_requests": [
        {
          "number": 2,
          "url": "https://gitlab.example.com/llipe/riel/-/merge_requests/2",
          "state": "merged",
          "base": "main"
        }
      ]
    }
  ],
  "lanes": {
    "status": "unreadable",
    "observed_at": "2026-11-26T14:00:00Z"
  }
}
```

A fuller hierarchy, the one the panel's end-to-end tests push (S-230): two PRDs, one of them done with a wave whose `ship` passed and no `audit`; an issue with a PRD and no wave; an issue with no PRD; a skipped coverage gate with its reason; a block on the owner; and, because a receiver must treat every pushed string as text, a title holding markup and a pull request whose `url` is not a web address. The contract accepts both; the panel shows the title as text and links a pull request only when its `url` starts with `https://github.com/`:

<!-- fixture: valid-snapshot-hierarchy.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000230",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "main",
  "is_default_branch": true,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [
    {
      "slug": "ops-console",
      "title": "Ops console",
      "roadmap_status": "in_progress",
      "waves": [
        {
          "key": "Wave A",
          "name": "Wave A — Read-only",
          "scope": "Read-only views of runs and schedules.",
          "position": 1,
          "stages": {
            "refine": {
              "result": "passed",
              "observed_at": "2026-11-20T09:00:00Z",
              "evidence": {
                "kind": "file",
                "ref": "docs/requirements/prd-ops-console.md"
              }
            },
            "spec": {
              "result": "passed",
              "observed_at": "2026-11-21T10:30:00Z",
              "evidence": {
                "kind": "file",
                "ref": "workstream/specification-ops-console.md"
              }
            },
            "build": {
              "result": "in_progress",
              "observed_at": "2026-11-26T13:50:00Z",
              "evidence": {
                "kind": "issue",
                "ref": "912"
              }
            },
            "ship": {
              "result": "pending",
              "observed_at": "2026-11-26T13:50:00Z"
            }
          }
        },
        {
          "key": "Wave B",
          "name": "Wave B — Staff",
          "scope": "Staff actions.",
          "position": 2,
          "stages": {
            "refine": {
              "result": "skipped",
              "observed_at": "2026-11-22T08:00:00Z",
              "reason": "scope agreed in Wave A refinement"
            }
          }
        }
      ]
    },
    {
      "slug": "docs-refresh",
      "title": "Docs refresh",
      "roadmap_status": "done",
      "waves": [
        {
          "key": "Wave 1",
          "name": "Wave 1 — Rewrite",
          "position": 1,
          "stages": {
            "refine": {
              "result": "passed",
              "observed_at": "2026-11-21T09:00:00Z"
            },
            "build": {
              "result": "passed",
              "observed_at": "2026-11-24T09:00:00Z"
            },
            "ship": {
              "result": "passed",
              "observed_at": "2026-11-25T12:00:00Z",
              "evidence": {
                "kind": "file",
                "ref": "docs/roadmap.md"
              }
            }
          }
        }
      ]
    }
  ],
  "issues": [
    {
      "number": 912,
      "title": "Run list with filters",
      "prd_slug": "ops-console",
      "wave_key": "Wave A",
      "steps": {
        "plan": {
          "result": "passed",
          "observed_at": "2026-11-24T09:12:00Z",
          "evidence": {
            "kind": "file",
            "ref": "workstream/tasks-ops-console-plan.md"
          }
        },
        "test_design": {
          "result": "passed",
          "observed_at": "2026-11-24T11:40:00Z"
        },
        "build": {
          "result": "passed",
          "observed_at": "2026-11-25T13:50:00Z",
          "evidence": {
            "kind": "pull_request",
            "ref": "915"
          }
        },
        "quality_gates": {
          "result": "passed",
          "observed_at": "2026-11-26T12:15:00Z",
          "evidence": {
            "kind": "gate",
            "ref": "lint"
          }
        },
        "coverage_gate": {
          "result": "skipped",
          "observed_at": "2026-11-26T12:20:00Z",
          "reason": "docs-only change"
        },
        "fidelity_audit": {
          "result": "in_progress",
          "observed_at": "2026-11-26T13:00:00Z"
        }
      },
      "subtasks": {
        "done": 3,
        "total": 7
      },
      "coverage_gate": {
        "value": "SKIPPED",
        "reason": "docs-only change"
      },
      "drift_findings": 2,
      "pull_requests": [
        {
          "number": 915,
          "url": "https://github.com/llipe/riel/pull/915",
          "state": "open",
          "base": "integration/ops-console"
        }
      ],
      "blocked_on_owner": {
        "since": "2026-11-26T11:20:00Z",
        "note": "Needs a decision on the default filter."
      }
    },
    {
      "number": 913,
      "title": "<img src=x onerror=\"window.__xss=1\"> Schedule detail page",
      "prd_slug": "ops-console",
      "wave_key": "Wave A",
      "steps": {
        "plan": {
          "result": "passed",
          "observed_at": "2026-11-24T09:15:00Z"
        },
        "build": {
          "result": "in_progress",
          "observed_at": "2026-11-26T10:00:00Z"
        }
      },
      "subtasks": {
        "done": 0,
        "total": 4
      },
      "coverage_gate": {
        "value": "PASS",
        "reason": null
      },
      "drift_findings": 0,
      "pull_requests": [
        {
          "number": 916,
          "url": "javascript:alert(1)",
          "state": "open",
          "base": "integration/ops-console"
        }
      ],
      "blocked_on_owner": null
    },
    {
      "number": 917,
      "title": "Hotfix: timezone in run list",
      "prd_slug": "ops-console",
      "wave_key": null,
      "steps": {
        "fidelity_audit": {
          "result": "passed",
          "observed_at": "2026-11-25T10:00:00Z"
        },
        "shipped": {
          "result": "passed",
          "observed_at": "2026-11-25T12:00:00Z"
        }
      },
      "pull_requests": []
    },
    {
      "number": 930,
      "title": "Fix flaky stream test",
      "prd_slug": null,
      "wave_key": null,
      "steps": {
        "plan": {
          "result": "passed",
          "observed_at": "2026-11-26T08:00:00Z"
        }
      },
      "subtasks": {
        "done": 0,
        "total": 0
      },
      "pull_requests": []
    },
    {
      "number": 940,
      "title": "Rewrite the install guide",
      "prd_slug": "docs-refresh",
      "wave_key": "Wave 1",
      "steps": {
        "build": {
          "result": "passed",
          "observed_at": "2026-11-24T09:00:00Z"
        },
        "merged": {
          "result": "passed",
          "observed_at": "2026-11-25T09:00:00Z"
        },
        "shipped": {
          "result": "passed",
          "observed_at": "2026-11-25T12:00:00Z"
        }
      },
      "coverage_gate": {
        "value": "PASS",
        "reason": null
      },
      "drift_findings": 0,
      "pull_requests": []
    }
  ]
}
```

### Kind `event`

An `event` reports one thing that happened. It adds one `event` object. Every event has `kind` and `observed_at`, and may carry `workflow_agent` (the dev-tasks role that produced it, at most 100 characters) and `evidence` (as in a cell).

| `event.kind`          | Required fields                                                                                     | Effect                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `step_result`         | `issue_number`, `step`, `result`, `observed_at`; `reason` when `skipped`                            | Merges one issue step                                   |
| `stage_result`        | `prd_slug`, `wave_key`, `stage`, `result`, `observed_at`; `reason` when `skipped`                   | Merges one wave stage                                   |
| `block_raised`        | `issue_number`, `observed_at`, `on_owner` (boolean)                                                 | Opens a waiting interval when `on_owner` is true; otherwise marks the issue blocked |
| `block_cleared`       | `issue_number`, `observed_at`                                                                       | Closes the open waiting interval and clears the blocked mark |
| `pull_request_linked` | `issue_number`, `pull_request` (`number`, `url`, `state`, `base`), `observed_at`                    | Adds or updates a linked pull request                   |
| `changes_requested`   | `issue_number`, `pull_request.number`, `review_id` (at most 100 characters), `observed_at`          | Counts one rework per distinct `review_id`              |
| `session_ended`       | `observed_at`, `usage` (`model`, `input_tokens`, `output_tokens`); `issue_number` or `prd_slug` + `wave_key` | Adds input plus output tokens to the issue's or the wave's totals. Stored now, displayed in Wave C |

`issue_number` and every pull request `number` are integers of 1 or more; `input_tokens` and `output_tokens` are integers of 0 or more. A `session_ended` names exactly one target: an issue, or a wave by `prd_slug` and `wave_key` together. An event for an issue or wave no snapshot has described yet is held and applied once it appears; one still held more than `unplaced_event_days` (a panel setting, 30 days by default) after it was received is deleted by the daily retention job.

<!-- fixture: valid-event-step-result.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000010",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "step_result",
    "issue_number": 912,
    "step": "quality_gates",
    "result": "passed",
    "observed_at": "2026-11-26T14:01:30Z",
    "workflow_agent": "developer",
    "evidence": {
      "kind": "gate",
      "ref": "test"
    }
  }
}
```

<!-- fixture: valid-event-step-result-skipped.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000011",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "step_result",
    "issue_number": 912,
    "step": "coverage_gate",
    "result": "skipped",
    "reason": "docs-only change",
    "observed_at": "2026-11-26T14:02:00Z",
    "workflow_agent": "qa-engineer"
  }
}
```

<!-- fixture: valid-event-stage-result.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000012",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "stage_result",
    "prd_slug": "ops-console",
    "wave_key": "Wave A",
    "stage": "audit",
    "result": "in_progress",
    "observed_at": "2026-11-26T14:01:00Z",
    "workflow_agent": "verifier",
    "evidence": {
      "kind": "file",
      "ref": "workstream/fidelity-ops-console.md"
    }
  }
}
```

<!-- fixture: valid-event-block-raised.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000013",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "block_raised",
    "issue_number": 912,
    "on_owner": true,
    "observed_at": "2026-11-26T11:20:00Z",
    "workflow_agent": "developer"
  }
}
```

<!-- fixture: valid-event-block-cleared.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000014",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "block_cleared",
    "issue_number": 912,
    "observed_at": "2026-11-26T13:45:00Z"
  }
}
```

<!-- fixture: valid-event-pull-request-linked.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000015",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "pull_request_linked",
    "issue_number": 912,
    "pull_request": {
      "number": 915,
      "url": "https://github.com/llipe/riel/pull/915",
      "state": "open",
      "base": "integration/ops-console"
    },
    "observed_at": "2026-11-26T12:00:00Z",
    "workflow_agent": "developer",
    "evidence": {
      "kind": "pull_request",
      "ref": "915"
    }
  }
}
```

<!-- fixture: valid-event-changes-requested.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000016",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "changes_requested",
    "issue_number": 912,
    "pull_request": {
      "number": 915
    },
    "review_id": "PRR_kwDOexample123",
    "observed_at": "2026-11-26T13:10:00Z"
  }
}
```

<!-- fixture: valid-event-session-ended-issue.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000017",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "session_ended",
    "issue_number": 912,
    "usage": {
      "model": "claude-opus-5-5",
      "input_tokens": 182340,
      "output_tokens": 20511
    },
    "observed_at": "2026-11-26T14:02:30Z",
    "workflow_agent": "developer"
  }
}
```

<!-- fixture: valid-event-session-ended-wave.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000018",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "session_ended",
    "prd_slug": "ops-console",
    "wave_key": "Wave A",
    "usage": {
      "model": "claude-opus-5-5",
      "input_tokens": 40210,
      "output_tokens": 3120
    },
    "observed_at": "2026-11-26T14:02:45Z",
    "workflow_agent": "product-engineer"
  }
}
```

## Limits

| Field or list                                                                       | Limit                         |
| ----------------------------------------------------------------------------------- | ----------------------------- |
| `repository`, `branch`, a pull request's `base`                                     | 200 characters                |
| PRD `slug`, wave `key`, `workflow_agent`, `model`, `review_id`, `sender.*`, a pull request's `state` | 100 characters |
| PRD `title`, issue `title`, wave `name`                                             | 300 characters                |
| wave `scope`, every `reason`, `blocked_on_owner.note`                               | 1,000 characters              |
| `evidence.ref`, a pull request's `url`                                              | 500 characters                |
| `prds` per snapshot                                                                 | 200                           |
| `waves` per PRD                                                                     | 50                            |
| `issues` per snapshot                                                               | 2,000                         |
| `pull_requests` per issue                                                           | 20                            |
| `lanes.crew`; `lanes.waiting_on_owner`                                              | 20; 50                        |
| Body                                                                                | 1 MiB                         |

**Storable text.** No string may contain the NUL character (U+0000) or an unpaired UTF-16 surrogate (a JSON escape such as `\ud800` with no partner). This applies to every field above and to every key and string anywhere inside `lanes`, which is stored untouched; it is refused with 422 and the path of the field, or `lanes` for anything inside the lanes block. A properly paired surrogate (any emoji) is fine. Unknown fields outside `lanes` are dropped before storage, so they are not checked.

Lengths count UTF-16 code units, as JavaScript's `String.length` does. Identifiers (`push_id`, `repository`, `branch`, `slug`, `key`, `review_id`, `model`, `url`, `ref`, `state`, `base`, `workflow_agent`) must not be empty.

**Numeric bounds.** Every count and token number is an integer of 0 or more; `subtasks.done` is at most `subtasks.total`; an issue `number`, an event's `issue_number` and every pull request `number` are 1 or more; a wave `position` is 0 or more. Integers stored as database integers (`number`, `issue_number`, `position`, `subtasks.*`, `drift_findings`) are at most 2,147,483,647, and token counts at most 2^53 − 1.

## Responses

Every answer is JSON `{ "status": "…" }` plus the fields shown.

| Status | When                                                                                    | Body                                                                                                 |
| ------ | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 202 | Accepted and applied                                                                       | `{ "status": "accepted", "placed_events": n, "ignored_events": n }`                                  |
| 200 | `push_id` already accepted for this repository                                             | `{ "status": "duplicate" }`                                                                          |
| 401 | Header missing or malformed, token unknown or revoked, or the repository was removed — one fixed body for all | `{ "status": "unauthorized" }`                                                    |
| 403 | Valid token, `repository` is not the token's                                               | `{ "status": "forbidden" }`                                                                          |
| 405 | Any method other than `POST`                                                               | —                                                                                                    |
| 413 | Body over 1 MiB                                                                            | `{ "status": "too_large", "limit_bytes": 1048576 }`                                                  |
| 422 | Not JSON, fails validation, or unsupported `contract_version`                              | `{ "status": "invalid", "supported_versions": [1], "errors": [{ "path": "…", "message": "…" }] }`   |
| 429 | Reserved. Not returned in version 1                                                        | —                                                                                                    |
| 500 | Unhandled error. Safe to retry with the same `push_id`                                     | `{ "status": "error" }`                                                                              |

- `placed_events` counts events applied to a known item; `ignored_events` counts events dropped because their issue's summary is final (its history was pruned). An event for an item not yet described is neither: it is held until a snapshot describes the item, for at most `unplaced_event_days` (30 days by default) after it was received, then deleted.
- Retention. 90 days (`event_retention_days`) after an issue ships, the daily retention job deletes its raw events and freezes its summary; wave-level events go 90 days after their wave ships. A push is recognised as a duplicate by its `push_id` for `push_retention_days` plus one day after it was received.
- `errors` holds at most 20 entries. A `path` names the field with keys and indexes, such as `issues[0].steps.build.observed_at`, truncated to 200 characters. A `message` never repeats a value from the request. When `contract_version` is missing or unsupported, it is the only error listed.
- Retry a 500 or a timeout with the same `push_id`. Do not retry a 401, 403, 413 or 422 unchanged: the answer will not change.

### Order of checks

The first failing check decides the answer:

1. Token (401).
2. Body size (413), with or without a `Content-Length` header.
3. JSON parse (422).
4. Repository match against the token's repository, both lowercased (403). A missing or non-string `repository` is answered 422 here.
5. Contract validation, including `contract_version`, the timestamps and the limits above (422).

Every refusal after the token check is counted against the repository and changes nothing else. The count records the refusal's kind — `rejected_size` (413), `rejected_payload` (422) or `rejected_repository` (403) — and, when they can be read, the push's `push_id` and `kind`. A refused `push_id` is not "seen": sending it again, corrected, is applied normally.

## Invalid examples

Each of these breaks one rule and is answered 422. The `path` the panel reports is given before each.

`contract_version`: version 2 is not supported.

<!-- fixture: invalid-contract-version.json -->

```json
{
  "contract_version": 2,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000101",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": []
}
```

`push_id`: missing.

<!-- fixture: invalid-missing-push-id.json -->

```json
{
  "contract_version": 1,
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": []
}
```

`push_id`: not a UUID.

<!-- fixture: invalid-push-id-not-uuid.json -->

```json
{
  "contract_version": 1,
  "push_id": "push-0001",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": []
}
```

`repository`: missing.

<!-- fixture: invalid-missing-repository.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000104",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": []
}
```

`kind`: not `snapshot` or `event`.

<!-- fixture: invalid-kind.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000105",
  "repository": "llipe/riel",
  "kind": "sync",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": []
}
```

`event.kind`: not one of the seven event kinds.

<!-- fixture: invalid-event-kind.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000106",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "issue_closed",
    "issue_number": 912,
    "observed_at": "2026-11-26T14:00:00Z"
  }
}
```

`event.step`: not an issue step.

<!-- fixture: invalid-step-key.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000107",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "step_result",
    "issue_number": 912,
    "step": "deploy",
    "result": "passed",
    "observed_at": "2026-11-26T14:00:00Z"
  }
}
```

`prds[0].waves[0].stages.release`: not a wave stage.

<!-- fixture: invalid-stage-key.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000108",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [
    {
      "slug": "ops-console",
      "title": "Ops console",
      "waves": [
        {
          "key": "Wave A",
          "position": 1,
          "stages": {
            "release": {
              "result": "passed",
              "observed_at": "2026-11-26T14:00:00Z"
            }
          }
        }
      ]
    }
  ],
  "issues": []
}
```

`issues[0].steps.build.result`: not one of the five results.

<!-- fixture: invalid-result.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000109",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": [
    {
      "number": 912,
      "title": "Run list with filters",
      "steps": {
        "build": {
          "result": "done",
          "observed_at": "2026-11-26T14:00:00Z"
        }
      }
    }
  ]
}
```

`issues[0].steps.coverage_gate.reason`: `skipped` without a reason.

<!-- fixture: invalid-skipped-without-reason.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000110",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": [
    {
      "number": 912,
      "title": "Run list with filters",
      "steps": {
        "coverage_gate": {
          "result": "skipped",
          "observed_at": "2026-11-26T14:00:00Z"
        }
      }
    }
  ]
}
```

`issues[0].steps.build.observed_at`: more than 5 minutes in the future.

<!-- fixture: invalid-future-observed-at.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000111",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": [
    {
      "number": 912,
      "title": "Run list with filters",
      "steps": {
        "build": {
          "result": "passed",
          "observed_at": "2099-01-01T00:00:00Z"
        }
      }
    }
  ]
}
```

`sent_at`: older than `push_retention_days` (with the panel clock at 2026-11-26).

<!-- fixture: invalid-stale-sent-at.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000112",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-10-01T00:00:00Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": []
}
```

`issues[0].title`: 301 characters, over the limit of 300.

<!-- fixture: invalid-title-too-long.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000113",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": [
    {
      "number": 912,
      "title": "TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT"
    }
  ]
}
```

`issues[0].subtasks.done`: greater than `total`.

<!-- fixture: invalid-subtasks-over-total.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000114",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": [
    {
      "number": 912,
      "title": "Run list with filters",
      "subtasks": {
        "done": 8,
        "total": 7
      }
    }
  ]
}
```

`issues[0].number`: less than 1.

<!-- fixture: invalid-issue-number.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000115",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": [
    {
      "number": 0,
      "title": "Run list with filters"
    }
  ]
}
```

`event.usage.input_tokens`: negative.

<!-- fixture: invalid-negative-tokens.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000116",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "session_ended",
    "issue_number": 912,
    "usage": {
      "model": "claude-opus-5-5",
      "input_tokens": -1,
      "output_tokens": 10
    },
    "observed_at": "2026-11-26T14:00:00Z"
  }
}
```

`event.pull_request.number`: less than 1.

<!-- fixture: invalid-pull-request-number.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000117",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "pull_request_linked",
    "issue_number": 912,
    "pull_request": {
      "number": 0,
      "url": "https://github.com/llipe/riel/pull/0",
      "state": "open",
      "base": "main"
    },
    "observed_at": "2026-11-26T14:00:00Z"
  }
}
```

`event.issue_number`: a `session_ended` that names neither an issue nor a wave.

<!-- fixture: invalid-session-ended-no-target.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000118",
  "repository": "llipe/riel",
  "kind": "event",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "event": {
    "kind": "session_ended",
    "usage": {
      "model": "claude-opus-5-5",
      "input_tokens": 1,
      "output_tokens": 1
    },
    "observed_at": "2026-11-26T14:00:00Z"
  }
}
```

`lanes.status`: not `ok` or `unreadable`.

<!-- fixture: invalid-lanes-status.json -->

```json
{
  "contract_version": 1,
  "push_id": "6f1c2a9e-4b7d-4c3e-9a51-000000000119",
  "repository": "llipe/riel",
  "kind": "snapshot",
  "branch": "integration/ops-console",
  "is_default_branch": false,
  "sent_at": "2026-11-26T14:03:11Z",
  "sender": {
    "cli_version": "0.19.0",
    "platform": "claude-code"
  },
  "prds": [],
  "issues": [],
  "lanes": {
    "status": "broken",
    "observed_at": "2026-11-26T14:00:00Z"
  }
}
```
