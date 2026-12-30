---
name: runbook-control-tower
trigger: Registering a repository with the Control Tower, rotating or revoking its token, checking that the ingest endpoint accepts a push, reading the push counters, a repository shown as stale, a release-gate failure on check 7 or 8, the first live run of the tower-prune job, checking the Realtime publication, the Live updates paused banner on /tower, rolling back the Realtime publication migration, hiding or unhiding items on the /tower hierarchy, the order of the Wave B migrations and deploy, or reading the tower timing report
owner: operator (repository owner)
last_verified: never end to end (section 8 was read live on 2026-12-27 and sections 3 and 6 were run live on 2026-12-30, in S-228; token rotation, revocation and hide were not exercised)
related: ["scripts/verify-panel-auth.sh", "panel/scripts/panel-auth-check.mjs", "docs/reference/tower-ingestion-contract.md", "docs/reference/tower-read-contract.md", "panel/tests/fixtures/tower/", "supabase/migrations/20261201124000_tower_prune.sql", "supabase/migrations/20261201121000_tower_config.sql", ".github/workflows/ci.yml", "supabase/migrations/20261203130000_tower_realtime.sql", "panel/app/api/tower/stream/route.ts", "panel/lib/tower/stream.ts", "supabase/migrations/20261203120000_tower_set_hidden.sql", "panel/app/(panel)/tower/actions.ts", "panel/tests/e2e/tower-wave-b.spec.ts", "panel/tests/integration/tower-timing.test.ts", "panel/tests/integration/tower-rollout-order.test.ts"]
---

# Runbook — Control Tower (Waves A and B)

How to operate the Control Tower on a running panel: register a repository
and store its token, rotate or revoke the token, send a hand-made push with
`curl`, read the push counters, find out why a repository shows as stale, and
run the retention job for the first time. It also explains the two release-gate
checks the tower adds to `scripts/verify-panel-auth.sh`, and (Wave B) how to
check the Realtime publication behind live updates, what "Live updates paused"
means, and how to roll the publication back; how to read the hierarchy page and
hide or unhide an item; what each order of the Wave B migrations and deploy
does; and how to read the tower timing report.

**This runbook deploys nothing.** It assumes the tower migrations are applied
and a panel build with the tower routes is running. The live database push and
the Fly deploy are story S-228 (Wave A) and the S-234 infra pass (Wave B), run
through `infra-engineer` with its approval and revert gates. Do not use this
runbook to apply migrations.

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
   `503 {"error":"STREAM_UNAVAILABLE"}` (the channel failed, or Realtime did
   not confirm the subscription within 10 s). Check
   the project's status in the Supabase dashboard (Realtime service) and the
   panel log for `tower_stream_error` lines; their `error` is the channel
   status (`CHANNEL_ERROR`, `TIMED_OUT`, `CLOSED`) or `SUBSCRIBE_TIMEOUT`.
   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' -b "<session cookie>" "$PANEL/api/tower/stream" --max-time 15
   ```
   With a session cookie copied from the browser, `200` (the stream, cut by
   `--max-time`) means the route is healthy; `503` means Realtime. Never paste
   the cookie anywhere but this shell.
2. **The publication is missing** (query above returns no row): Realtime
   accepts the channel but refuses to follow the table, so the stream answers
   `503` and logs `tower_stream_error` with `CHANNEL_ERROR`; the page shows
   the banner and polls (section 10, verified by
   `panel/tests/integration/tower-rollout-order.test.ts`). The `curl` above
   tells it apart from an outage only through the publication query. Apply the
   migration through `infra-engineer`.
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

### 9. The hierarchy page and hiding items (Wave B)

Expanding a repository card on `PANEL/tower` shows what the CLI reported,
read through the [read contract](../reference/tower-read-contract.md) and drawn
by `panel/components/tower/` (rows) and `panel/components/tower-track/` (the
stage and step tracks):

| Row | Shows |
| --- | --- |
| Repository | PRD and issue counts, **Last reported**, the `stale` pill (section 5), and a toolbar with **Recent / Everything** and **Show hidden** |
| PRD | Title (or slug and "title not reported"), roadmap status, "n of m waves shipped", "n of m issues shipped" with a bar, last activity; then its waves, then a **No wave** group for its issues with no wave |
| Wave | The eight-stage track (refine → ship), "n of m issues shipped" on Build, elapsed, blocked, the oldest open issue's age, rework and pull-request totals |
| Issue | The eight-step track, or seven when the issue has no wave (no Merged step), with the gap between steps on each connector; sub-tasks on Build, drift findings on Fidelity audit, the coverage value and reason on Coverage gate; elapsed, waiting on you, rework, pull requests, events and workflow agents |

Issues with no PRD are in a **No PRD** group after the PRDs. Which rows are
open is kept in the URL (`open=…`), so a reload, the back button or a shared
link opens the same tree.

**Times.** Durations read `< 1m` under a minute, then `12m`, `3h 5m`, `2d 4h`,
always floored, with a zero second part kept (`1h 0m`) (D-82, `/DESIGN.md`
§7.2). Elapsed and waiting values tick on one page clock every 15 seconds; a
shipped issue stops at its ship time, waiting included (D-87).

**"not reported".** A step or stage the CLI never sent is a distinct "not
reported" node, and a metric it never sent reads "not reported". A reported
`0` always reads `0`. Some empty values are not "not reported": an issue with
no ship time is not shipped yet (elapsed ticks), a wave with no open issue
reads "no open issue", and waiting with no block ever reported reads "not
reported" (D-83; the per-field table is in the Wave B test plan §1). If a value
you expect is "not reported", the sender did not send it: check the CLI side,
not the panel.

**Hide an item.** Each PRD, wave and issue row has **Hide**. There is no
confirmation, because nothing is deleted:

1. Choose **Hide** on the row. The row and everything under it leave the tree
   and every count and rollup, the repository's included; staleness ignores
   hidden work. Other open `/tower` tabs update too (hiding moves the change
   marker, D-85).
2. To see hidden items, choose **Show hidden** in the repository's toolbar (it
   is kept in the URL as `show_hidden=<owner/name>`). Hidden rows show a
   "hidden" tag and are counted again while it is on.
3. To bring one back, choose **Unhide** on it with **Show hidden** on. Each
   item keeps its own flag: unhiding a PRD does not unhide a wave or an issue
   that was hidden on its own. A row hidden only because its parent is hidden
   shows the tag without **Unhide**; unhide the parent.

A newer push does not unhide anything: the CLI keeps updating hidden items
(D-58, D-60). "Could not hide the item. Try again." (or "Could not unhide the
item. Try again.") means the action failed in the database; if it repeats on every item, `public.tower_set_hidden` is
probably missing (section 10). "This item is no longer reported for this
repository" means the item or the repository was removed meanwhile: reload.

### 10. Wave B rollout order

Wave B needs two migrations and a panel deploy, run by `infra-engineer`:
`supabase/migrations/20261203120000_tower_set_hidden.sql` (the hide and unhide
function) and `supabase/migrations/20261203130000_tower_realtime.sql` (the
Realtime publication, section 8). **Run the migrations before the deploy:**
S-228 live first, Realtime enabled on the project (D-53), the two
migrations, then the deploy. The other order degrades the page for a while
but loses nothing; this is what each state looks like while it lasts:

| State | What `/tower` does | Acceptable? |
| --- | --- | --- |
| Migrations applied, Wave A panel still deployed (EC-63) | Nothing changes: the Wave A page reads neither the publication nor `tower_set_hidden` | Yes |
| Wave B panel deployed, publication migration not applied (EC-62) | The page works and reads correctly, shows "Live updates paused" and polls every 30 seconds (see below) | Yes, briefly |
| Wave B panel deployed, `tower_set_hidden` not applied | **Hide** answers "Could not hide the item. Try again." and **Unhide** "Could not unhide the item. Try again."; the rest of the page works | Yes, briefly; apply the migration |

**Without the publication**, the stream route cannot deliver a change, and it
says so: Realtime accepts the channel, then refuses the postgres_changes
subscription in a `system` message, and the route answers
`503 {"error":"STREAM_UNAVAILABLE"}` (logged `tower_stream_error`,
`CHANNEL_ERROR`) within its 10-second subscribe timeout.
`panel/tests/integration/tower-rollout-order.test.ts` reproduces this state on
the local stack in CI (`[EC-62]` in the CI log). The page therefore shows
"Live updates paused", reads the list every 30 seconds, refetches the expanded
trees whose summary changed and retries the stream at each poll; data is at
most about 30 seconds old. Once the migration is applied, the next retry opens
the stream and the banner goes, with no reload. (Before S-234's fix the route
answered 200 here and never signalled; the relay now waits for Realtime's
confirmation before it answers 200.)

**Fly concurrency.** Each open `/tower` tab holds one long-lived request (the
stream) and one server-side Realtime socket for as long as it is open. The
panel's `fly.toml` sets no concurrency, so Fly's default hard limit of 25
requests per machine applies: a few dozen open tabs, plus ordinary requests,
can reach it and make Fly queue or route new requests elsewhere. Check the
machine count and the limit before inviting many viewers; raise
`[http_service.concurrency]` or add a machine through `infra-engineer` if
needed.

**Checks after the infra pass** (read-only):

```sql
-- The publication: exactly one row, public | tower_change_markers (section 8).
select schemaname, tablename from pg_publication_tables
 where pubname = 'supabase_realtime' and tablename like 'tower\_%';

-- The hide function exists and only service_role may run it.
select p.proname,
       has_function_privilege('service_role', p.oid, 'execute')  as service_role,
       has_function_privilege('anon', p.oid, 'execute')          as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'tower_set_hidden';
```

Expected: one publication row; one function row with `service_role = true`,
`anon = false`, `authenticated = false`.

### 11. The tower timing report

The integration suite measures the tower against spec §11 on a generated
500-issue repository (seed 234003): 50 event pushes and 20 snapshots of 200
issues through the real ingest route, and 20 tree reads of all 500 issues
through the real read handler, each after three untimed warm-up calls. CI
prints the report in the "Test with coverage" step's output:

```text
tower timing report (spec §11; reported against the target, gated only at 5x)
measure                | n   |  p50 ms |  p95 ms | target ms | verdict
ingest event           | 50  |    …    |    …    |       300 | within
ingest snapshot (200)  | 20  |    …    |    …    |      1000 | within
tree read (500)        | 20  |    …    |    …    |       500 | within
```

`over` is a finding to look at, not a failure: spec §11 reports these targets
and does not gate them. The suite fails only when a p95 exceeds five times its
target, or when a measure is broken (no samples, a `NaN`, a tree that does not
hold 500 issues). The factor only catches pathological regressions: against
the CI baseline it trips at roughly 145× the event time, 11× the snapshot time
and 75× the tree-read time. A missed target shows only on the verdict line. To run it locally, start the stack (`supabase start`) and run
`pnpm --filter panel exec vitest run --project integration tower-timing`.
Replay another fixture with `TEST_SEED=<n>`.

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
- Section 9: hiding a wave removes it and its issues from the tree and the
  counts; **Show hidden** brings it back with a "hidden" tag; **Unhide**
  restores it, and the counts return to what they were.
- Section 10: both queries return the expected rows.
- Section 11: the report has three lines, each with a verdict.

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
  The stream then answers 503 and `/tower` shows "Live updates paused" and
  polls every 30 seconds (section 10); run the section 8 query to confirm no
  `tower_*` row remains.
  Re-apply by re-running the migration (it is idempotent).
- **Hide function migration** (`20261203120000_tower_set_hidden.sql`):
  `drop function public.tower_set_hidden(uuid, text, text, text, integer, boolean);`
  Hide and Unhide then fail ("Could not hide the item. Try again.", "Could
  not unhide the item. Try again."); items hidden before
  stay hidden, because the read module keeps honouring `hidden_at`. To unhide
  everything without the function, a reviewed one-off
  `update … set hidden_at = null` on `tower_prds`, `tower_waves` and
  `tower_issues` of one repository is the only route; bring it to the owner.
- **Wave B deploy:** redeploy the previous `panel-v*` tag as
  [panel-deployment](panel-deployment.md) describes. The Wave A page ignores
  both Wave B migrations, so they can stay.

## Escalation

The repository owner. Bring, without any token or `Authorization` value: the
repository name, the time range, the card's fields (section 4), the output of
the counters query, the `tower_ingest` log lines for that period (they carry
status, outcome, repository id and `push_id` only), the CLI version and its
output, and for section 6 the dry-run counts. For a gate failure, bring the
gate's full output. For live updates (section 8), bring the publication query
output and the `tower_stream_*` log lines for the period.
