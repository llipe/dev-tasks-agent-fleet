# Fidelity Report — S-224 Graph route and `graph.json` v1 validation

**Fidelity: High** · **Highest drift impact: Minor** · **Merge blocked: no**

Scope: Story S-224 (llipe/dev-tasks-agent-fleet#518), branch `story/S-224-graph-route` (441ef1c, c876a5c, 3f6d0b6, 0449369) against `claude/happy-mccarthy-xqdrco`. Audited 2026-12-02 by `verifier` (Audit Mode, grey-box).

## Changelog

| Version | Date       | Summary                       | Author   |
| ------- | ---------- | ----------------------------- | -------- |
| 1.0     | 2026-12-02 | Initial audit of S-224.       | verifier |

## Sources

- Story S-224, `workstream/user-stories-prd-repo-knowledge-views.md` (v1.5)
- Spec `workstream/specification-prd-repo-knowledge-views.md` v1.4: §5.1, §6, §6.1, §6.2, §7, §8.2, §8.4, §11, §12, §13
- PRD `docs/requirements/prd-repo-knowledge-views.md`: FR-17, AC-8
- Decisions D-08, D-18, D-20, D-25, D-38 (`workstream/decisions-repo-knowledge-views.md`)
- Test plan and traceability matrix `workstream/{test-plan,traceability-matrix}-prd-repo-knowledge-views-waves-a-b.md` (TC-224-01…29, RT-06, CT-02, RF-03…RF-06)
- Task list `workstream/tasks-prd-repo-knowledge-views-wave-b-plan.md` §6.0
- QA completion gate: `coverage_gate: PASS` (reported by the caller)

## Human-readable summary

The panel now has a way to fetch a repository's dependency map for one exact commit. Before handing the map to the screen, the panel checks two things: that the file is in a format version it understands (version 1) and that every entry has the fields the map needs. When something is wrong, the answer says exactly what: the file is missing, too big (and how big), in an unknown version (and which one), or broken at a specific place. The map comes with an optional written report and the date of the commit, so the screen can say how old the map is.

Everything the story asked for is delivered and tested. A few details the specification left open were decided by the developer and written down in the task list: what the answer looks like when the user is not signed in or the address is wrong, what happens when the file is not valid JSON at all, and how an "absent" report is shown. The specification should now be updated to record those decisions, so the screen built in the next wave matches them. One check, that the answer is actually compressed when a real server sends it, was not run; only the setting that enables compression was checked.

The change also moved the "is this person signed in?" check into a shared file so the site-wide gate and this new endpoint use literally the same code. The site-wide gate behaves exactly as before.

## Per-AC results

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| --- | --- | --- | --- | --- | --- |
| AC1 | Same session, id and SHA checks as S-223 (spec §6.2) | `lib/knowledge/route-guards.ts`: `isAuthenticatedWithin` (5 s, fail-closed) → 401; UUID and `^[0-9a-f]{40}$` before any I/O; repository exists and `archived_at IS NULL` → else 404; disabled-but-not-archived served (DF-24). `route.ts` binds the cookie-backed `getClaims` and `getRepositoryById`. | Task 6.4, 6.5; RF-06 choice recorded in 6.0 Notes | TC-224-01, -28; `route-guards.test.ts` (26); QA security negatives (claims+error, `data:{}`, undefined, throw, hostile params). Verifier probe: production `route.ts` with module mocks → 401 no-store, 404 with lowercased id, throwing `getClaims` → 401 (3/3 pass; probe removed). | Pass (codes per F-05) |
| AC2 | Reads `docs/graph/graph.json` ≤ 15 MiB else `GRAPH_TOO_LARGE {bytes}`; optional `GRAPH_REPORT.md` ≤ 1 MiB (D-20) | `GRAPH_CAP_BYTES = 15 MiB`, `GRAPH_REPORT_CAP_BYTES = 1 MiB` from `caps.ts`; reader enforces the cap while streaming (S-221) | Task 6.6 | TC-224-05 (Content-Length 15,728,641 → `bytes: 15728641`; streamed without Content-Length → 413, `bytes` > cap; exactly 15,728,640 → 200); TC-224-06 (1,048,577 omitted, 1,048,576 served) | Pass |
| AC3 | Validates against `panel/lib/schema/graph-v1.schema.json`; `schema_version ≠ 1` → `GRAPH_UNSUPPORTED {found, supported}`; missing field → `GRAPH_MALFORMED {path}` (FR-17, AC-8) | `checkGraphDocument`: integer-1 check first, then Ajv (strict, `allErrors: false`, no coercion/defaults/removal); first `instancePath` | Task 6.3, 6.7; RF-03 | TC-224-08…16, -27; RT-06 (seed 518001); `graph-schema.test.ts` (53) | Pass (schema widened per F-03) |
| AC4 | Success `{graph, report, sha, committedAt}`; unknown extra fields accepted | Body adds `reportOmitted` (spec §6.2); graph text embedded unchanged; `committedAt` = `commit.committer.date` via `reader.commitDate` | Task 6.8; RF-05 | TC-224-02, -03, -11, -12, -13, -23, -26; byte-for-byte embed test | Pass (story text lags §6.2, F-05) |
| AC5 | Compression enabled; `Cache-Control: private, max-age=300` | `SUCCESS_CACHE_CONTROL`; `next.config.ts` does not set `compress: false` | Task 6.9; TC-224-19 explicitly not run | TC-224-18; static test `graph-route-static.test.ts`. TC-224-19 (live gzip under `next start`) **not run** | Pass for caching; compression **not verified live** (F-09) |
| AC6 | Statuses and bodies per spec §6.2; errors `no-store` (DF-14) | 200/404/413/422/422/502/500 envelopes; `version → shape` order; report > 1 MiB → `report: null, reportOmitted: "too_large"`; every error `no-store`; extra `X-Content-Type-Options: nosniff` | Task 6.4a; RF-04…RF-06 choices | TC-224-04, -07, -17, -18, -20, -24, -25, -29 | Pass (gaps decided at implementation, F-05/F-06) |

AC coverage: 6/6 covered. TC-224-19 is not counted as covered.

## Probes requested by the caller

| Probe | Result | Evidence |
| --- | --- | --- |
| Proxy refactor did not weaken the S-222 gate | Pass | `git diff` of `panel/proxy.ts`: only the `isAuthenticatedWithin` body and the `DEFAULT_GETCLAIMS_TIMEOUT_MS` constant moved to `lib/auth/claims-check.ts` (byte-equivalent logic, timer cleared in `finally`); `createMiddleware(makeClient, timeoutMs = 5000)` unchanged; `config.matcher` and `PROXY_MATCHER` untouched. `proxy-gate.test.ts` (26), `proxy-api-gate.test.ts` (5), `proxy-matcher.test.ts` (38), `proxy-matcher.property.test.ts`, `auth-no-getsession.test.ts`, `panel-auth-check.test.ts` all pass. No change under `panel/scripts/` or `docs/runbooks/`; gate check 7 still expects 401 for both probes. |
| No token or secret in logs or responses | Pass | Envelopes carry only `code` plus `found`/`supported`/`path`/`bytes`; 500 logs the code only; log line carries validated repo id and 7-char SHA, never hostile input. TC-224-20, -25, QA log-injection tests. |
| 15 MiB cap on streamed bodies without Content-Length | Pass | TC-224-05 streamed case: 1 MiB chunks, no Content-Length → 413 with `bytes` in (cap, cap + 1 MiB]. |
| `schema_version` checked before shape | Pass | `checkGraphDocument` returns `GRAPH_UNSUPPORTED` before Ajv runs; TC-224-27 (`schema_version: 2`, no nodes/links → UNSUPPORTED); RT-06. |
| Cache headers | Pass | TC-224-18: exactly `private, max-age=300` on 200, exactly `no-store` on 401, 404 (both codes), 413, 422 (both), 502, 500. |

## Drift catalog

All drift items are **non-blocking** to PR readiness and issue completion. They route to `product-engineer`'s `activity-drift-reconciliation`.

| ID | Description | Impact | Intent | Evidence | Routing |
| --- | --- | --- | --- | --- | --- |
| F-01 | `getClaims` fail-closed helper moved from `proxy.ts` to `lib/auth/claims-check.ts`; both layers import it. This is what spec §7 asks ("the same helper … same 5 s timeout"). | Minor | Intended | Diff of `proxy.ts`; gate tests green | No action needed |
| F-02 | Reader gains `commitDate(repo, sha)`: `GET /commits/{sha}?per_page=1`, per-(repo, sha) cache bounded at 1,024, failures not cached, 404/422 → new `UpstreamError` code `COMMIT_UNRESOLVED` (mapped to 502). Spec §6.2 requires the call and the SHA cache; §8.2 does not list the operation and the error code is new. | Minor | Intended | `reader.ts`, `errors.ts`; `reader-commit-date.test.ts`, QA cache-bound tests | Spec write-back: §8.2 (add `commitDate`), §9/§13 (code list) |
| F-03 | Schema allows `nodes[].source_location: null`; spec §5.1 types it as string `L<n>`. Real graphify 0.9.120 output carries nulls (2 of 14 nodes in the CT-02 fixture). Rejecting them would mark real graphs malformed. | Minor | Intended | `graph-v1.schema.json`; fixture README; D-18 ("usually `source_location`") | Spec write-back: §5.1 type `string \| null` |
| F-04 | Real graphify output also has external nodes with `source_file: ""` (valid-200 fixture). §5.1 says "string (repo-relative)" and §8.5 builds `…/blob/{sha}/{source_file}#L{n}`; an empty path or null location would yield a broken link. Not an S-224 defect; it is a Wave C input. | Minor | Undetermined | `tests/fixtures/graph/README.md`; spec §8.5 | Task-list expansion: S-228 link builder — no link for `source_file: ""`, no anchor for `source_location: null` (S-228 already tests "with and without `source_location`"); spec write-back §5.1/§8.5 |
| F-05 | Implementation-time choices where spec §6.2 is silent (RF-03…RF-06): route 401 `{code: "GRAPH_UNAUTHORIZED"}`; bad id/SHA, unknown or archived repository 404 `{code: "GRAPH_NOT_FOUND"}`; `reportOmitted` always present (`null` when served or absent); unparseable bytes → 422 `GRAPH_MALFORMED path: ""`; non-object root → `GRAPH_UNSUPPORTED found: "missing"` (indistinguishable from a literal `"missing"` value, RF-04); commit lookup 404/422 → 502. Story AC4 and the §6 route table still list `{graph, report, sha, committedAt}`. Two new client-facing codes are not in the §8.4 state machine that S-227/S-228 implement. | Minor | Intended | Task list 6.0 Notes; `graph.ts` header; TC-224-01, -03, -17, -29 | Spec write-back: §6 table, §6.2 rows, §8.4 states; story S-224 AC4 text |
| F-06 | A report read that fails upstream (e.g. 503) fails the whole request with 502, rather than serving the graph with `report: null`. Spec §6.2 calls the report optional and only defines the over-cap case. | Minor | Undetermined | `graph.ts` `readReport` rethrows; TC-224-07 report case | Spec clarification by `product-engineer` (keep, or degrade to `reportOmitted: "unavailable"`) |
| F-07 | Report-outcome cache per (repo, SHA) bounded at 1,024; graph text not re-serialised; extra `X-Content-Type-Options: nosniff` on JSON. All are within spec intent (§11 immutable per SHA, §6.2 "passed through unchanged", §12 nosniff). | Minor | Intended | `graph.ts`; TC-224-22, -26; QA bound tests | No action needed |
| F-08 | `route.ts` production wiring had 0% coverage in the suite (QA). Verifier probe with module mocks confirmed the bindings (401 no-store, 404 + lowercased lookup, throw → 401); the probe was not committed. | Minor | Unintended | QA report; verifier probe output | Task-list expansion: add `tests/unit/api/graph-route-wiring.test.ts` (module mocks of `next/headers`, Supabase factories, queries) — `qa-engineer`/`developer` |
| F-09 | TC-224-19 (live gzip under `next start`) not run. AC5 "compression is enabled" rests on a static check that `compress: false` is absent. | Minor | Intended (declared) | Task list 6.0 Notes; `graph-route-static.test.ts` | Task-list expansion: run TC-224-19 in the Wave B INFRA-SIM/E2E pass (E2E-B range, S-229) or the planner rollup; AC5 stays "not verified live" until then |
| F-10 | A resolved `getClaims` with `claims: {}` counts as signed in (both layers, inherited from the S-117 gate). Supabase returns claims only after verifying the JWT, so an empty object is not reachable in practice. Tightening only the route would make the two layers drift. | Minor | Intended (inherited) | `claims-check.ts`; QA note | New issue (optional, low priority): tighten both layers together (e.g. require `sub`) |

No Critical or Major drift.

## Edge-case and randomized test outcomes

- Edge cases EC-05, EC-07, EC-09, EC-17, EC-19, EC-21, EC-22 (S-224 rows): all exercised and passing.
- RT-06 (`graph-schema.property.test.ts`, seed 518001): pass. Replay: `TEST_SEED=518001 pnpm --filter panel exec vitest run tests/unit/knowledge/graph-schema.property.test.ts -t "RT-06"`. No randomized failures to triage.
- S-224 test run (verifier, Node 24): 9 files, 219 tests passed (`graph-route`, `graph-route-static`, `graph-route-qa`, `graph-schema`, `graph-schema.property`, `reader-commit-date`, `route-guards`, `proxy-matcher`, `proxy-matcher.property`). Gate tests: 4 files, 112 passed.
- `pnpm run validate` (lint, format:check, typecheck, test, audit): exit 0; 142 files passed, 42 skipped; 2,577 tests passed, 376 skipped.

### Documentation structure

This repository has no `core/checks`; the check was run from `llipe/dev-tasks` (`checkDocsStructure`) against this tree: 34 failures, 0 staleness. All 34 are pre-existing under `docs/runbooks/` (9 `index-omits-file`, 13 `runbook-filename`, 12 `runbook-frontmatter`); none touches a file in this diff. Not attributable to S-224; owner `technical-writer` (FR-51).

### Vocabulary conformance

`checkExportedIdentifiers` over the diff's added lines against `docs/domain/ubiquitous-language.md`: no hits. Advisory only (D-63).

### Runbook coverage (FR-49b)

No script, workflow or infrastructure change; task steps are code changes. Not a finding.

### Roadmap

Story audit; S-224 does not complete Wave B (S-219, S-223, S-225 open), so the roadmap trigger does not apply. Note for the planner's rollup: the Wave B row in `docs/roadmap.md` still reads `Not started` although S-220, S-221, S-222 and S-224 are delivered on the integration branch.

## Recommendations

| ID | Next step |
| --- | --- |
| F-01, F-07 | No action needed |
| F-02, F-03, F-05 | `product-engineer`: one spec write-back (§5.1, §6, §6.2, §8.2, §8.4) and story S-224 AC4 text, with changelog rows, before S-227/S-228 start |
| F-04 | `product-engineer`: add the empty-`source_file` / null-`source_location` link rule to S-228 tasks; spec §8.5 note |
| F-06 | `product-engineer`: decide whether a report upstream failure fails the request |
| F-08 | `developer`/`qa-engineer`: add the route wiring test |
| F-09 | `planner`: schedule TC-224-19 in the Wave B INFRA-SIM/E2E pass |
| F-10 | `product-engineer`: optional new issue to tighten both auth layers together |
