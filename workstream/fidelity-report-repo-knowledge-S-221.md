# Fidelity Report — S-221 (#515): GitHub client, artifact reader, LRU cache and staleness

**Fidelity: High** · **Highest drift impact: Minor** · Scope: story S-221 / `llipe/dev-tasks-agent-fleet#515`, diff `claude/happy-mccarthy-xqdrco..story/S-221-artifact-reader` @ 47b04a3 (commits d1cd11c, 58a2438, 2412714, 47b04a3; no PR open yet).

All 6 acceptance criteria pass. There are 10 drift items: all Minor, 9 Intended and 1 Undetermined (a process finding). None blocks PR readiness or issue completion. Drift routes to `product-engineer` (`activity-drift-reconciliation`).

## Changelog

| Version | Date       | Summary                    | Author   |
| ------- | ---------- | -------------------------- | -------- |
| 1.0     | 2026-12-02 | Initial Audit Mode report. | verifier |

---

## Human-readable summary

The panel can now read files from a repository on GitHub, pinned to one exact commit, and keep them in memory. It works out which commit is current on the repository's main branch and remembers that for one minute. Files are fetched once per commit and kept in a 64 MiB memory store. Files from a commit never change, so stored copies never expire. When the store is full, the least recently used file is dropped first.

Each read has a size limit. A file exactly at the limit is accepted, and one byte more is refused. The panel stops downloading as soon as a file goes over its limit.

The panel also measures how out of date a repository's field guide is: how many days since it was last changed, and how many commits the main branch has moved since then. It warns above 30 days or above 100 commits (exactly 30 days or exactly 100 commits does not warn). The day count is worked out again on every page view, so the warning appears even when nobody pushes new code.

Outcomes are kept separate: "this file does not exist" is one outcome, and "GitHub failed or refused" is another, retryable one. A main branch that cannot be found counts as a GitHub problem, not as a missing file. Every GitHub call gives up after 10 seconds, never follows a redirect, and is never retried automatically. Each read writes one short log line. In tests, no log line contained the access pass, a full file path or GitHub's reply.

Nothing user-visible ships yet: the routes and tabs that use this code arrive in S-222 to S-225.

## Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| AC1 | `resolveHead(repo)` uses `GET /repos/{o}/{r}/commits/{default_branch}` (the stored column), cached 60 s (D-25) | `reader.ts` `fetchHead`: `repoApiPath(full_name)` + `/commits/` + `encodePathSegments(default_branch)`. A hit requires `now − fetchedAt < 60 000`, so the entry expires at ≥ 60 s. Concurrent first calls share one request, and failures are not cached. 404 and 422 → `UpstreamError HEAD_UNRESOLVED`. A branch with an empty, `.` or `..` segment → `HEAD_UNRESOLVED` with no request. Sends `Accept: application/vnd.github.sha` (DR-01). | Task 3.5, 3.8 | TC-221-01, -02 (+59 999 ms hit, +60 000 ms miss, per-repository isolation), -03 (`release/v2` reaches GitHub unencoded), -32; HEAD failure codes not cached; single-flight test | Pass |
| AC2 | `readArtifact` uses `contents?ref=sha` with raw Accept. 404/422 → NotPresent; 401/403/429/5xx → Upstream; over cap → TooLarge, counted while streaming, caps inclusive in MiB. HEAD 404/422 → `HEAD_UNRESOLVED` | `fetchArtifact`: `/contents/{per-segment encodeURIComponent}?ref={40-hex sha}`, `raw` Accept. 404/422 → `NotPresentError`; other non-200 → `upstreamErrorFor`: 401 `UPSTREAM_UNAUTHORIZED`, 403 `UPSTREAM_FORBIDDEN` (or `UPSTREAM_RATE_LIMITED` when `retry-after` or `x-ratelimit-remaining: 0`), 429 `UPSTREAM_RATE_LIMITED`, 5xx `UPSTREAM_SERVER`, 3xx and any other status `UPSTREAM_STATUS`. `readBodyCapped`: a `Content-Length` above the cap is refused unread; otherwise bytes are counted per chunk, `total > cap` cancels the stream, and `== cap` passes. `caps.ts`: 5/15/1 MiB as exact byte numbers. A malformed SHA, or a path outside `docs/field-guide/` or `docs/graph/`, is NotPresent with no request. | Task 3.5, 3.9 | TC-221-04…11, -34; `readBodyCapped` inclusive, zero-byte and one-chunk-past cases; `upstreamErrorFor` table (10 rows) | Pass |
| AC3 | LRU keyed `(repoId, sha, path)`, 64 MB total, no TTL; over-cap bodies never inserted (FR-9) | `lru.ts`: key is `JSON.stringify([repoId, sha, path])`, so there are no separator collisions. Accounting uses `byteLength`. `set` refuses a body larger than the whole cap and evicts nothing. Recency uses `Map` order. There is no clock. Total cap 64 MiB = 67 108 864 (RF-12, DR-09). The reader inserts only bodies within the caller's cap. A cached body larger than a later, smaller cap → TooLarge with no fetch. | Task 3.4, 3.10; RF-12 note | TC-221-12, -13, -14…19 (LR-01…09); RT-02 (seed 515001, 5 000 sequences against an LRU oracle) | Pass |
| AC4 | `staleness` returns `{guideSha, committedAt, ageDays, commitsBehind, warning}`, with `warning = ageDays > 30 \|\| commitsBehind > 100`. Only commit facts are cached per `(repoId, headSha)`; age and warning are computed per request | `fetchFacts`: `commits?path=docs/field-guide&sha={head}&per_page=1`. An empty list → NotPresent. When guide = head, `commitsBehind = 0` and compare is skipped. Otherwise `compare/{guide}...{head}` → `ahead_by` (a non-negative safe integer). `facts` map keyed `[repoId, headSha]` holds only `GuideCommitFacts`. `stalenessAt(known, now())` is called on every request. `guideAgeDays`: floor of the committer-date difference, clamped to ≥ 0. `isStaleGuide` uses strict `>`. | Task 3.6, 3.11 | TC-221-20 (ST-01…11), -21…26, -31, -33; RT-03 (seed 515002, 10 000 cases, age measured at request time and monotone) | Pass |
| AC5 | Every GitHub call has a 10 s timeout and sends `X-GitHub-Api-Version: 2022-11-28` | `client.ts`: a single `setTimeout(abort, 10 000)` covers both the response and the body read. The handler reads under the same signal, and an abort maps to `UPSTREAM_TIMEOUT`. The header is set on every request, along with `redirect: "manual"`. A path that does not start with `/repos/` is refused. There is no retry. The mint keeps its own 10 s timeout (S-220). | Task 3.3, 3.12 | TC-221-08, -27 (HEAD, contents, commits, compare; aborted at exactly 10 s); client tests "timeout also covers reading the body" and "clears its timer" | Pass |
| AC6 | One structured log line per fetch, with no token or upstream body (spec §13) | `[knowledge] {json}`. For `artifact_read` the fields are `repoId`, 7-char `sha`, `pathClass` (`guide`/`graph`), `outcome` code, `bytes`, `cacheHit`. `head_resolve` and `staleness` lines carry a subset of these fields. Success → `info`; failure → `warn` (NotPresent → `info`). Errors are rebuilt from code + status, and the client never wraps the `fetch` error. | Task 3.7, 3.13 | TC-221-28 (no token, no `authorization`, no upstream sentinel, no full path, no full SHA), -29, -30, -31 | Pass |

Quality gates on the story branch (`panel/`): `lint` 0, `format:check` 0, `typecheck` 0, `test` 0 (132 files / 2 328 tests passed, 42 files / 376 tests skipped), `audit` 0. The S-221 suites (11 files, 183 tests including S-220's) pass in 1.7 s. All 34 TC-221 IDs, ST-01…11, LR-01…09, RT-02 and RT-03 are present in the test files.

### Focus checks

- **Status mapping.** Correct per endpoint. Contents 404/422 → NotPresent. HEAD 404/422 → `HEAD_UNRESOLVED`. On `commits?path` and compare, every non-200 → `upstreamErrorFor`, so a 404/422 there is `UPSTREAM_STATUS` (DR-03). An empty commit list is the only path to NotPresent for staleness.
- **Caps.** Inclusive: `total > capBytes` refuses, and a body of exactly the cap passes (TC-221-11 uses 5 242 880). A cap check that runs before any read relies on `Content-Length` only when it is all digits. JSON answers are bounded at 16 MiB, and the HEAD body at 1 024 bytes.
- **Staleness.** `ageDays` is computed per request, and 30 days and 100 commits are not warnings. The verifier traced the fill at `T` and the call at `T + 2 d` through the code path: there is no fetch and the warning flips (TC-221-24, -33).
- **Cache keying.** The LRU uses the tuple `(repoId, sha, path)` and the facts map uses `(repoId, headSha)`, both serialised with JSON. Single-flight for artifacts uses `(repoId, sha, path, cap)`.
- **No user-controlled character in the query string.** Verifier probe: path `docs/field-guide/a?ref=main&x#y/b c.html` → `…/contents/docs/field-guide/a%3Fref%3Dmain%26x%23y/b%20c.html?ref=<40-hex>`. Branch `feat/x#y` → `/commits/feat/x%23y`. A malformed head SHA (`HEAD&path=x`) is refused before I/O. The query string only ever carries constants or regex-checked 40-hex SHAs (`ref`, `sha`, and `compare` uses the guide SHA validated by `SHA_RE`).
- **Timeouts and redirects.** Verified on Node 24 that `redirect: "manual"` returns the real 3xx (`status 301`, `type basic`), so a redirect is never followed and the token never leaves `api.github.com`; a 3xx maps to `UPSTREAM_STATUS`. One timer covers headers and body.
- **Logging.** Fields match spec §13. There is no path and no full SHA. A broken handler (a non-classified throw) maps to `UPSTREAM_NETWORK`/`UPSTREAM_TIMEOUT` rather than leaking its text.
- **S-220 interaction.** `invalidate(repositoryId)` only deletes from the `tokens` map. It does not touch `tokenInFlight`, the mint path or `checkTokenScope`, so every replacement token is still minted and scope-checked, and single-flight is unchanged. Only a 401 triggers it; a 403 does not (tested). DR-04 describes one benign race.

## Drift catalog

Drift is **non-blocking** to PR readiness and to issue completion. Every item routes to `product-engineer` (`activity-drift-reconciliation`).

| ID | Description | Impact | Intent | Evidence |
| --- | --- | --- | --- | --- |
| DR-01 | HEAD is fetched with `Accept: application/vnd.github.sha`, which returns a plain-text 40-hex SHA rather than the full commit JSON. It is the same endpoint as D-25/spec §8.2, a documented GitHub media type for this endpoint, and a smaller response; the body is validated against `^[0-9a-f]{40}$`. Spec §8.2 does not name an Accept for HEAD. | Minor | Intended | `reader.ts:184-198`, `client.ts:34-38`; fixture `commit-sha-response.txt`; spec §8.2 |
| DR-02 | The default branch is encoded one segment at a time with `encodeURIComponent`, keeping `/` (`release/v2` is sent as `/commits/release/v2`). A branch with an empty, `.` or `..` segment is refused as `HEAD_UNRESOLVED` with no request. TC-221-03 left the encoding to be pinned at implementation; this is that pin. Spec §8.2 does not record it. | Minor | Intended | `client.ts:80-84`, `reader.ts:186-187`; TC-221-03 |
| DR-03 | A 404 or 422 on `commits?path=…&sha={head}` (and on compare) maps to `Upstream UPSTREAM_STATUS`, not `NotPresent`. Only an empty commit list is NotPresent. This follows the DF-11 reasoning (the head was already resolved, so a 404 here is an operator or consistency problem), but spec §8.2 states no mapping for staleness calls. | Minor | Intended | `reader.ts:302, 315`; staleness test "a 404 or 422 on commits?path is Upstream" |
| DR-04 | New S-220 surface: `AppTokenProvider.invalidate(repositoryId)` and `invalidateToken()`, called by the client on any read 401. The failing request still fails, with no retry (spec §9). It does not weaken scope or single-flight (see Focus checks). One benign race: a late 401 for an older token can drop a newer, valid cached token, which costs one extra mint. Neither the S-220 story nor spec §8.1 lists this method. | Minor | Intended | `app-token.ts:66-71, 341-343, 368-372`; `client.ts:212`; app-token tests "invalidate drops only that repository's token", client tests 401 / non-401 |
| DR-05 | The LRU returns stored bytes by reference. The verifier probe showed that mutating a returned array changes what the next cache hit serves. This is documented in `lru.ts` ("Callers must treat returned bytes as read-only"), and S-221 itself never mutates. S-223/S-224 route handlers must not write into the array or hand its `buffer` to an API that does. | Minor | Intended | `lru.ts:80-81, 143`; verifier probe (`mutation visible through cache: true`) |
| DR-06 | Staleness negatives and failures are not cached: a repository with no guide commits (`[]` → NotPresent) costs one `commits?path` call on every page view. Spec §11 targets about 1 call per repository per minute in steady state, and D-25 caches staleness "per HEAD SHA" without saying anything about negatives. Until the riel guide lands (S-231), most registered repositories have no guide. | Minor | Intended | `reader.ts:337-346` (only success is stored); staleness test "failures … are not cached"; spec §11 |
| DR-07 | Logging is broader than spec §13, which asks for one line "per artifact fetch". The reader logs one line per *call*: artifact reads including cache hits, and also HEAD resolution (`head_resolve`) and staleness (`staleness`) events. The extra lines carry a subset of the §13 fields. Content stays inside the §13 allowlist. | Minor | Intended | `reader.ts:176-180, 204, 214, 217, 281, 285, 350, 353`; TC-221-28 and the HEAD and staleness log tests |
| DR-08 | The staleness facts map is capped at 1 024 `(repoId, headSha)` entries, with the oldest inserted evicted first (FIFO, not LRU). D-25 and spec §8.2 set no bound, so without this cap the map would grow with every HEAD move. The HEAD map is unbounded but keyed by repository. | Minor | Intended | `reader.ts:84, 340-344`; `KnowledgeReaderDeps.stalenessEntries` |
| DR-09 | RF-12 settled at implementation: LRU total = 64 MiB = 67 108 864 bytes (D-25 and spec §8.2/§11 still say "64 MB"), and a future committer date clamps `ageDays` to 0 (spec §8.3 is silent on this). Both match the test plan's assumptions (TC-221-34, ST-10), and the task-list RF-12 note records them. The spec still needs write-back. | Minor | Intended | `caps.ts:22-23`, `staleness.ts:202-208`; task list RF-12 line; test plan RF-12 |
| DR-10 | Process: the git history does not show test-first. Code and all tests landed together in the single `feat` commit d1cd11c, with no earlier red-test commit. The developer states that red was confirmed locally before implementing. The verifier cannot confirm or refute this from the repository. Test coverage itself is complete (all 34 TC-221 cases). | Minor | Undetermined | `git show --stat d1cd11c` (8 lib + 13 test/fixture/helper files in one commit); CLAUDE.md test-first rule |

**Runbook-coverage finding:** none. Task list 3.x consists of ordinary code changes, with no configuration, environment, tooling, credential or data steps, and no script, workflow or infra change kind.

**Roadmap-mismatch finding:** none. S-221 does not complete Wave B (S-222 to S-225 are still open per task list 4.0+), so the trigger does not apply.

**Not S-221 drift (observations):**

- The reader's own path guard refuses empty, `.` and `..` segments and anything outside `docs/field-guide/` or `docs/graph/`. It accepts a backslash segment (`a\..\..\x` → `a%5C..%5C..%5Cx`). That segment is safely encoded and GitHub treats it as a literal file name, so it is not a traversal. Spec §6.1.1's rejection of `\`, `%`, control characters and over-length segments belongs to the S-223 route normaliser (`lib/knowledge/path.ts`), which must stay the first gate.
- D-36 (`graph.json` `built_at_commit`) has no bearing on the reader: `graph.json` is read as opaque bytes at a pinned SHA.
- The spec §12 log-redaction helper (deferred from S-220 to S-221) is realised structurally rather than as a helper. Log lines are built from an allowlist of fields, so `Authorization` and `token` cannot appear. TC-221-28 and -29 assert this.

## Edge-case and randomized test outcomes

- **Edge cases from the story:** empty file (TC-221-11: 0 bytes, served and cached); file exactly at cap (TC-221-11: 5 242 880); guide folder never committed (TC-221-23: NotPresent, no compare); compare `ahead_by = 0` (dedicated test); guide = head (TC-221-22, compare skipped); `diverged` compare (TC-221-26).
- **Boundaries:** HEAD at +59 999 / +60 000 ms; staleness ST-01…11, including the floor (30 d 23:59:59 → 30), the `-05:00` offset (ST-11) and future dates (ST-10 → 0); LRU LR-01…09, including UTF-8 byte length and separator collisions.
- **Failure modes:** 401/403/403-rate-limited/429/500/502/503/3xx/409, network rejection and hang (one fetch each, aborted at 10 s), body abort mid-stream, malformed SHA body, and malformed `commits`/`compare` JSON → `UPSTREAM_MALFORMED`.
- **Security-negative:** a token-bearing `fetch` error (TC-221-29); an upstream body sentinel kept out of errors and logs; GET-only to `api.github.com` (TC-221-30).
- **RT-02** (seed 515001, 5 000 op sequences, cap 1 000): pass. Commit 2412714 replaced per-operation `expect` calls with plain checks to keep the test under its 2 s budget. The oracle and failure output are unchanged. Replay: `TEST_SEED=515001 pnpm --filter panel exec vitest run tests/unit/knowledge/lru.property.test.ts -t "RT-02"`.
- **RT-03** (seed 515002, 10 000 cases): pass. Replay: `TEST_SEED=515002 pnpm --filter panel exec vitest run tests/unit/knowledge/staleness-rule.property.test.ts -t "RT-03"`.
- No randomized failures, so no triage was needed.
- **Documentation structure** (`checkDocsStructure`, run from dev-tasks `core/checks` because this repository has none): 34 failures and 0 staleness findings. This is the same pre-existing set of runbook index and filename items recorded for S-220. S-221 adds or changes no runbook, so none of them is attributable to this story.
- **Vocabulary conformance** (`checkExportedIdentifiers` on the diff's added lines against `docs/domain/ubiquitous-language.md`): no hits. This check is advisory and never blocks (D-63).

## Recommendations

| Drift | Next step |
| --- | --- |
| DR-01 | `product-engineer`: spec §8.2 write-back (HEAD uses `Accept: application/vnd.github.sha`). |
| DR-02 | `product-engineer`: spec §8.2 write-back (branch encoded per segment, `/` kept; dot/empty segments → `HEAD_UNRESOLVED`). |
| DR-03 | `product-engineer`: spec §8.2 write-back (staleness 404/422 → `Upstream`, only an empty list is NotPresent). |
| DR-04 | `product-engineer`: spec §8.1 / S-220 changelog note for `invalidate`. Optional `developer` hardening: invalidate only when the cached token is the one that got the 401. Not required. |
| DR-05 | `developer` (S-223/S-224): do not mutate reader output. Optionally pass a copy to `Response`, or add a test that the route does not write into it. No change needed in S-221. |
| DR-06 | `product-engineer`: decide whether to cache a NotPresent staleness result per `(repoId, headSha)` (it is immutable for that head) to meet the spec §11 call budget. If accepted, this is a small `developer` change. |
| DR-07 | `product-engineer`: spec §13 write-back ("one line per call, including cache hits, HEAD and staleness"). |
| DR-08 | `product-engineer`: spec §8.2/§11 write-back (staleness map bounded at 1 024 entries, FIFO). |
| DR-09 | `product-engineer`: spec §8.2, §8.3, §11 and D-25 write-back ("64 MiB"; `ageDays` clamped ≥ 0), closing RF-12. |
| DR-10 | `planner`/`developer`: no code action. For future stories, commit the failing tests (or record the red run output) before the implementation commit, so the history shows test-first. |
