---
name: runbook-control-tower
trigger: Registering a repository with the Control Tower, rotating or revoking its token, checking that the ingest endpoint accepts a push, reading the push counters, a repository shown as stale, a release-gate failure on check 7 or 8, the first live run of the tower-prune job, checking the Realtime publication, the Live updates paused banner on /tower, or rolling back the Realtime publication migration
owner: operator (repository owner)
last_verified: never (written with S-227 before Wave A went live; the first live run is S-228)
related: ["scripts/verify-panel-auth.sh", "panel/scripts/panel-auth-check.mjs", "docs/reference/tower-ingestion-contract.md", "docs/reference/tower-read-contract.md", "panel/tests/fixtures/tower/", "supabase/migrations/20261201124000_tower_prune.sql", "supabase/migrations/20261201121000_tower_config.sql", ".github/workflows/ci.yml", "supabase/migrations/20261203130000_tower_realtime.sql", "panel/app/api/tower/stream/route.ts", "panel/lib/tower/stream.ts"]
---

# Runbook — Control Tower (Wave A)

How to operate the Control Tower on a running panel: register a repository
and store its token, rotate or revoke the token, send a hand-made push with
`curl`, read the push counters, find out why a repository shows as stale, and
run the retention job for the first time. It also explains the two release-gate
checks the tower adds to `scripts/verify-panel-auth.sh`, and (Wave B) how to
check the Realtime publication behind live updates, what "Live updates paused"
means, and how to roll the publication back.

**This runbook deploys nothing.** It assumes the tower migrations are applied
and a panel build with the tower routes is running. The live database push and
the Fly deploy are story S-228, run through `infra-engineer` with its approval
and revert gates. Do not use this runbook to apply migrations.

**Blast radius.** Registering, rotating, revoking and pushing change only the
`tower_*` tables of one repository. **Remove repository** deletes that
repository's reported data for good. A committed run of `tower.prune()` deletes
raw events, observations and push records past retention for good (see
[First live run of the retention job](#6-first-live-run-of-the-retention-job)).
A leaked token lets anyone push for that one repository until it is rotated or
revoked; it cannot read anything.

## Preconditions

- You can sign in to the panel as the operator. The live panel is
  `https://dt-agent-fleet-panel.fly.dev`; locally it is the URL `pnpm dev` or
  `next start` prints. Below, `PANEL` stands for it:
  ```bash
  PANEL='https://dt-agent-fleet-panel.fly.dev'
  ```
- `curl` 7.55 or later (for `-H @-`) and `jq` on the machine you push from, and a checkout of this
  repository (the hand-made pushes use the fixtures in
  `panel/tests/fixtures/tower/`).
- For the SQL steps: read access to the project's SQL editor (Supabase
  dashboard) or `psql` with the project's connection string. Every SQL query in
  sections 4 and 5 is read-only. Section 6 is not, and needs the owner's go-ahead.
- **Never paste a real token into this file, a ticket, a PR, a chat or a shell
  history line.** Tokens have the form `twr_` + 12 characters + `.` + 43
  characters. This runbook only ever names the placeholder `<token>` and the
  shell variable `TOWER_TOKEN`, which you fill with `read -rs` (no echo, no
  history).

## Steps

### 1. Register a repository and store its token

1. Open `PANEL/tower`, choose **Register repository**, type the GitHub
   `owner/name` in **Repository** and choose **Register**. Names are stored in
   lowercase; the hint shows the stored form before you submit.
2. The **Copy the tower token** dialog shows the token **once**, with the
   `dev-tasks tower login` line built for this panel:
   ```text
   dev-tasks tower login --url <panel-url> --token <token>
   ```
   Copy the line, run it in a clone of the repository on every machine that
   reports for it, then choose **I've stored it**. The dialog cannot be closed
   any other way, and the token cannot be shown again: if it is lost, rotate.
3. The repository card shows "No accepted push yet" and the next CLI step
   (`dev-tasks tower sync`) until the first push is accepted.

Reversible: **Remove repository** undoes a registration (section 2).

### 2. Rotate, revoke or remove

All three are on the repository's card, and each asks for confirmation.

- **Rotate token** issues a new token and shows it once, as in step 1.2. The
  old token stops working immediately (its pushes get 401). Run the new
  `dev-tasks tower login` line on every machine that reports. Use it when a
  token is lost or may have leaked.
- **Revoke token** stops the token immediately and issues none. The repository
  and its reported data are kept; pushes get 401 until you rotate. Use it to
  stop a runaway or hostile sender now, and rotate later.
- **Remove repository** deletes the repository with its token and **all** its
  reported data: PRDs, waves, issues, events and push history. Pushes get 401.
  It cannot be undone; registering the name again starts empty.

A refused token is answered 401 before anything is read, and **nothing is
recorded for it**, so a sender with a revoked or rotated-away token does not
show up in the push counters. It shows up in the sender's own output (401) and
in the panel log (`"outcome":"unauthorized"`, see section 5).

### 3. Send a hand-made snapshot and event with `curl`

Use this to prove that the endpoint accepts a push for a registered
repository, without the dev-tasks CLI. The fixtures are the examples of the
[ingestion contract](../reference/tower-ingestion-contract.md). Each push is
rewritten for your repository with a fresh `push_id` and a `sent_at` stamped
at send time, because a `sent_at` more than `push_retention_days` (30 days by
default) in the past is refused with 422 (D-61), and one more than 5 minutes in
the future is refused too.

Run from the repository root:

```bash
REPO='owner/name'          # the registered repository, lowercase
read -rs TOWER_TOKEN       # paste the token, press Enter; nothing is echoed or stored
FIX=panel/tests/fixtures/tower

stamp() {  # stamp <fixture>: the fixture for $REPO, with a new push_id and sent_at = now
  jq --arg repo "$REPO" \
     --arg id "$(node -e 'console.log(require("crypto").randomUUID())')" \
     --arg now "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
     '.repository = $repo | .push_id = $id | .sent_at = $now' "$1"
}

push() {  # push <file> [token]: POST it, print the status and the response body
  # The Authorization header goes to curl on stdin (`-H @-`), not in its
  # arguments, so the token never shows in the process list. `printf` is a
  # shell builtin: it starts no process of its own.
  printf 'Authorization: Bearer %s\n' "${2:-$TOWER_TOKEN}" |
    curl -sS -o /dev/stderr -w '\nHTTP %{http_code}\n' -X POST "$PANEL/api/tower/ingest" \
      -H @- -H 'Content-Type: application/json' --data-binary @"$1"
}

# SYNTHETIC token for the 401 check: well-formed, never issued by any panel.
SYNTHETIC_TOKEN="twr_aaaaaaaaaaaa.$(printf 'A%.0s' {1..43})"

stamp "$FIX/valid-snapshot.json"         > /tmp/tower-snapshot.json
stamp "$FIX/valid-event-step-result.json" > /tmp/tower-event.json

push /tmp/tower-snapshot.json   # expect HTTP 202 {"status":"accepted","placed_events":0,"ignored_events":0}
push /tmp/tower-event.json      # expect HTTP 202 {"status":"accepted","placed_events":1,"ignored_events":0}
push /tmp/tower-snapshot.json   # the same push_id again: expect HTTP 200 {"status":"duplicate"}
push /tmp/tower-snapshot.json "$SYNTHETIC_TOKEN"
                                # the synthetic token: expect HTTP 401 {"status":"unauthorized"}

unset TOWER_TOKEN SYNTHETIC_TOKEN; rm -f /tmp/tower-snapshot.json /tmp/tower-event.json
```

The event names issue 912, which the snapshot creates, so it is placed
(`placed_events: 1`). Sent before the snapshot, it would be held and counted in
**Held events** until a snapshot names the issue.

Other answers, from the contract's response table: 403 `forbidden` (the body's
`repository` is not the token's), 413 `too_large` (over 1 MiB), 422 `invalid`
(not JSON, fails validation, or an unsupported `contract_version`; `errors`
lists paths and messages), 500 `error` (safe to retry with the same
`push_id`). Every method other than `POST` is 405.

The hand-made pushes leave fixture data (PRD, waves, issues 912, 913, 915) in
the repository. To clear it, remove and register the repository again
(section 2), or push from the CLI, whose snapshot updates the same items.

### 4. Read the push counters

On `PANEL/tower`, each repository card shows:

| Field | Meaning |
| --- | --- |
| Last reported | The last **accepted** push. Duplicates and rejections never refresh it |
| Last push | The outcome of the last push that got past the token check: `accepted`, `duplicate` or a `rejected_*` outcome |
| Pushes rejected since | Shown only when pushes were rejected after the last accepted one: when the first of them arrived |
| Last day | Accepted and rejected pushes in the last 24 hours. Duplicates are in neither count |
| Held events | Events stored while waiting for their issue or wave to appear in a snapshot |

The same values are the `summary` of `GET /api/tower/repositories`
([read contract](../reference/tower-read-contract.md)), which needs a signed-in
session. For the detail behind the counts, a read-only query:

```sql
-- Push outcomes for one repository, last 24 hours.
select p.outcome, p.kind, count(*) as pushes, max(p.received_at) as latest
  from tower_pushes p
  join tower_repositories r on r.id = p.repository_id
 where r.full_name = 'owner/name'
   and p.received_at > now() - interval '24 hours'
 group by p.outcome, p.kind
 order by p.outcome, p.kind;
```

### 5. A repository shows stale

`stale` means: the repository has open work (an issue that is not hidden and has
no `shipped_at`) **and** its last accepted push is older than the threshold in
effect. A repository that never had an accepted push is never stale. Check, in
order:

1. **Last reported.** How old is the last accepted push? If it is recent, reload
   the page: the flag is computed on the server's clock at read time. With live
   updates running, an accepted push clears the pill, the dimmed body and the
   header's `M stale` count without a reload. A repository that crosses its
   threshold with no push turns stale on its own: the page reads the list again
   about a second after the earliest crossing it can foresee, and every 10
   minutes regardless (which also picks up a threshold changed in another tab).
   The server still decides; if the browser's clock is ahead of the server's,
   the page re-checks every 30 seconds until they agree.
2. **Pushes rejected since / Last push.** If rejections followed the last
   accepted push, the sender is reaching the panel and being refused:
   - `rejected_payload` (422): the CLI sends a push the contract refuses (an
     old CLI, an unsupported `contract_version`, a `sent_at` out of range, a
     clock more than 5 minutes ahead). Run the CLI by hand to see the
     `errors` list, and update the CLI.
   - `rejected_repository` (403): the clone's push names another repository.
     Run the `dev-tasks tower login` line in the right clone.
   - `rejected_size` (413): the push is over 1 MiB.
3. **Nothing arrives at all** (no new **Last push**, no rejection). The sender
   is not running, cannot reach the panel, or its token was rotated or revoked:
   refused tokens are not recorded (section 2). Run `dev-tasks tower sync` by
   hand and read its status. On the panel side, the log carries one JSON line
   per push with its status and outcome, never the token:
   ```bash
   flyctl logs -a dt-agent-fleet-panel --no-tail | grep tower_ingest
   ```
4. **Threshold in effect.** The card shows **Stale after (hours)** and "In
   effect" with its source (this repository, or the panel default of 24
   hours). A repository that legitimately reports less often needs its own
   threshold: set it there, or choose **Use default** to go back.
5. **Open work.** If an issue is finished but never reported as shipped, the
   repository keeps open work and stays stale. That is a sender-side fix: the
   next snapshot that reports the issue shipped clears it.

An issue missing from an expanded repository is usually out of scope, not
lost: **Recent** (the default) lists open work and anything shipped in the last
14 days (`default_window_days`). Choose **Everything** in the repository's
toolbar; the choice is kept in the page URL (`scope=<owner/name>~all`). The
counts in the card never depend on the scope.

### 6. First live run of the retention job

`tower.prune()` runs daily as the pg_cron job `tower-prune` (`37 3 * * *`,
03:37 UTC). It **permanently deletes** raw data past retention: events and
observations of issues shipped more than `event_retention_days` (90) ago, which
also freezes those issues; wave events of waves shipped that long ago; events
still unplaced after `unplaced_event_days` (30); and push records older than
`push_retention_days` + 1 day (31). Summaries, PRDs, waves, issues and
repositories are never deleted. Nothing restores deleted rows.

**Before the job's first scheduled run on a project with real data**, see what
it would delete, with the owner's go-ahead for this step, and record the
counts in the S-228 evidence.

**The first live run, in S-228, deletes nothing.** The tower tables are new
there, so no row is past any retention period yet (the oldest possible row is
the hand-made push of section 3). Its counts must all be 0; any other value is
a reason to stop and escalate. The procedure still applies to that run, so the
counts are on record.

1. Record the row counts before anything runs (read-only):
   ```sql
   select 'tower_pushes' as tbl, count(*) from tower_pushes
   union all select 'tower_events', count(*) from tower_events
   union all select 'tower_observations', count(*) from tower_observations
   union all select 'tower_issues (final)', count(*) from tower_issues where summary_final_at is not null;
   ```
2. Dry run, rolled back (deletes nothing):
   ```sql
   begin;
   select tower.prune();   -- the counts this run WOULD delete or finalize
   rollback;
   ```
   It returns `{ "pushes", "issue_events", "observations", "issues_finalized",
   "wave_events", "unplaced_events" }`. Compare it with step 1: `pushes` is at
   most the `tower_pushes` count, and the three event counts together at most
   the `tower_events` count. The run locks the repositories it would
   change until `rollback`, so pushes for them wait: run the three statements
   together, at a quiet time.
3. If the counts are what you expect, let the job run, or apply it now with the
   job paused so the two cannot overlap:
   ```sql
   select cron.alter_job((select jobid from cron.job where jobname = 'tower-prune'), active := false);
   select tower.prune();   -- record the returned counts
   select cron.alter_job((select jobid from cron.job where jobname = 'tower-prune'), active := true);
   ```
4. If the counts are not what you expect (for example, far more `pushes` than
   the last month of activity), keep the job paused (only the first statement
   above) and escalate before anything runs.

### 7. Release-gate checks 7 and 8

`scripts/verify-panel-auth.sh` (run after every panel deploy, see
[panel-deployment](panel-deployment.md)) has two tower checks. Both need no
secret and no token, and record nothing:

- **Check 7:** `POST /api/tower/ingest` with no `Authorization` header must
  answer **401 with exactly `{"status":"unauthorized"}`**. Only the ingest
  handler returns that body. A 401 with `{"error":"UNAUTHORIZED"}` is the
  login gate's: the route has been classed behind the session gate, so no CLI
  can push, and the gate fails (D-40). A 200 or 202 means an unauthenticated
  push was accepted.
- **Check 8:** `GET /api/tower/repositories` with no session must answer
  **401 with a JSON body**. A 302 means the path was classed as a page; a 200
  means anyone can read the tower.

Anything else, a 5xx or a timeout fails the gate. The verdict logic is
`panel/scripts/panel-auth-check.mjs` (`checkTowerIngestRejected`,
`checkTowerReadRejected`); CI runs its unit tests in the step
"Auth-gate parser test (S-122, S-227)".

### 8. Live updates and the Realtime publication (Wave B)

`/tower` updates without a reload through `GET /api/tower/stream`
(contract: [tower read contract, "Stream"](../reference/tower-read-contract.md)).
The panel subscribes to Realtime changes on `public.tower_change_markers` with
the service role and relays only `{repository, seq}` to the logged-in page.
Migration `supabase/migrations/20261203130000_tower_realtime.sql` adds that
table, and no other tower table, to the `supabase_realtime` publication.

**Check the publication** (read-only):

```sql
select schemaname, tablename
  from pg_publication_tables
 where pubname = 'supabase_realtime'
   and tablename like 'tower\_%'
 order by tablename;
```

Expected: exactly one row, `public | tower_change_markers`. No row means the
migration is not applied (the page only polls). Any other `tower_*` table is a
leak of tower content to Realtime subscribers: remove it at once with
`alter publication supabase_realtime drop table public.<table>;` and escalate.

**"Live updates paused"** is the banner `/tower` shows when its stream is not
open. The page keeps working: it reads the repository list every 30 seconds,
reads again the expanded trees whose summary changed, and retries the stream at
each poll. When the stream opens again the banner goes and the page reads the
list once to catch up. Data is at most about 30 seconds old meanwhile. Causes,
in the order to check them:

1. **Realtime is down or unreachable** from the panel. The stream answers
   `503 {"error":"STREAM_UNAVAILABLE"}` (no `SUBSCRIBED` within 10 s). Check
   the project's status in the Supabase dashboard (Realtime service) and the
   panel log for `tower_stream_error` lines; their `error` is the channel
   status (`CHANNEL_ERROR`, `TIMED_OUT`, `CLOSED`) or `SUBSCRIBE_TIMEOUT`.
   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' -b "<session cookie>" "$PANEL/api/tower/stream" --max-time 15
   ```
   With a session cookie copied from the browser, `200` (the stream, cut by
   `--max-time`) means the route is healthy; `503` means Realtime. Never paste
   the cookie anywhere but this shell.
2. **The publication is missing** (query above returns no row): the stream
   opens but never signals, so the banner does not show; changes arrive only
   when the user reloads. Apply the migration through `infra-engineer`.
3. **A proxy or network cuts the connection.** The stream sends a
   `: heartbeat` comment every 25 seconds; an intermediary idling out sooner
   drops it and the page falls back. Look for repeated `tower_stream_open` /
   `tower_stream_close` pairs in the panel log.
4. **`tower_stream_lookup_failed`** lines (`LOOKUP_ERROR` or
   `LOOKUP_TIMEOUT`) mean a repository-name lookup failed or took more than
   5 seconds; that one signal is dropped, the stream goes on, and the next
   poll or push corrects the page. Many of them point at the database, not
   Realtime.

**Signed out.** A 401 from the list, a tree or the stream's poll fallback
shows "Your session has ended" with a sign-in link, and the page stops polling
and retrying the stream until it is reloaded. That is expected after a session
expires; it is not a Realtime fault.

The stream's log lines carry only an event name and an error name, never a
repository, an id or a cookie.

## Verification

- Section 1: the card for the repository exists and shows "No accepted push
  yet".
- Section 3: the four `push` lines print `HTTP 202`, `HTTP 202`, `HTTP 200` and
  `HTTP 401` with the bodies shown. After a reload, **Last reported** is "just
  now", **Last push** is `duplicate`, and **Last day** reads "2 accepted · 0
  rejected".
- Section 2: after **Rotate token**, the old token's push gets `HTTP 401` and
  the new one's `HTTP 202`. After **Revoke token**, the new token gets
  `HTTP 401`.
- Section 6: the dry run returns a counts object and, after `rollback`, the
  step-1 query returns the same counts. After a committed run, each table's
  count fell by the matching returned count. After a paused apply,
  `select jobname, active from cron.job where jobname = 'tower-prune'` shows
  `active = true` again.
- Section 8: the publication query returns exactly `public |
  tower_change_markers`; with `/tower` open, a push updates the page within a
  few seconds and no "Live updates paused" banner shows.
- Section 7: the gate prints `tower ingest → handler 401, tower read → 401`
  and `RELEASE ALLOWED`.

## Rollback

- **Register:** remove the repository (section 2). Its data goes with it.
- **Rotate:** cannot be undone; the old token is dead. Distribute the new
  `dev-tasks tower login` line.
- **Revoke:** cannot be undone for that token; rotate to issue a new one.
- **Remove repository:** cannot be undone. Register again and push again from
  the CLI; history before the removal is gone.
- **Hand-made pushes:** cannot be withdrawn; remove and register the
  repository to clear the fixture data (section 3).
- **`tower.prune()` committed:** no rollback. The deleted rows are gone; only
  the dry run is safe. Re-enable a paused job with
  `select cron.alter_job((select jobid from cron.job where jobname = 'tower-prune'), active := true);`.
- **Gate check 7 or 8 failed after a deploy:** revert the deploy as
  [panel-deployment](panel-deployment.md) describes. The tower tables are
  additive; removing the sidebar entry and the route-policy line hides the
  feature (spec §15).

- **Realtime publication migration** (`20261203130000_tower_realtime.sql`):
  safe, no data changes.
  `alter publication supabase_realtime drop table public.tower_change_markers;`
  The stream then never signals and `/tower` only refreshes on reload or its
  poll fallback; run the section 8 query to confirm no `tower_*` row remains.
  Re-apply by re-running the migration (it is idempotent).

## Escalation

The repository owner. Bring, without any token or `Authorization` value: the
repository name, the time range, the card's fields (section 4), the output of
the counters query, the `tower_ingest` log lines for that period (they carry
status, outcome, repository id and `push_id` only), the CLI version and its
output, and for section 6 the dry-run counts. For a gate failure, bring the
gate's full output. For live updates (section 8), bring the publication query
output and the `tower_stream_*` log lines for the period.
