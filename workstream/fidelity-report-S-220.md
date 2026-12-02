# Fidelity Report — S-220 Tower token and repository lifecycle

**Fidelity: High** (re-checked at 15ec60e) | **Highest drift impact (S-220 scope): Minor** | One pre-existing **Major (latent)** panel-wide risk is recorded in D-4. It is outside S-220's scope.
Scope: story S-220 (#488), PR #530 `story/S-220-token-lifecycle` → `integration/control-tower-wave-a`, head 922bd88. Diff `origin/integration/control-tower-wave-a...origin/story/S-220-token-lifecycle`.
Audit date: 2026-12-01. Mode: Audit (grey-box). Verifier.

Drift does not block this PR or the issue. Every item below is advisory and goes to `product-engineer`'s `activity-drift-reconciliation`.

**Re-check at 15ec60e:** AC-5 now Pass (atomic RPC). D-1, D-2, D-6 closed. Open: D-3, D-5 (Minor), D-7 (Minor, new), D-4 (Major latent, outside S-220). See the last section.

## Changelog

| Version | Date       | Summary                    | Author   |
| ------- | ---------- | -------------------------- | -------- |
| 1.0     | 2026-12-01 | Initial fidelity audit, S-220 | verifier |
| 1.1     | 2026-12-01 | Re-check at 15ec60e (`922bd88..15ec60e`): D-1, D-2, D-6 closed; D-7 added | verifier |

## Summary

This story adds the server side for registering a repository with the Control Tower and managing its access key: register, replace ("rotate"), revoke, remove, and the "stale after N hours" setting. There is no screen yet; that is S-226.

All eight acceptance criteria are delivered and tested. The key has the agreed format and only its fingerprint is stored. Every kind of bad key gets the same refusal, and keys that are well formed but wrong take the same time to refuse. Replacing a key disables the old one. Removing a repository removes everything under it. Nothing writes the key to a log.

The developer declared three deviations from the documents, and each one is reasonable:

- Replacing a key happens in two steps instead of one. There is still never more than one active key. The only difference is a rare failure between the two steps: the repository is left with no active key, and the owner is told to rotate again. That is the safe direction.
- During a database outage, a key check retries for about seven seconds before it fails. Later stories need to account for this.
- The actions do not check the login themselves. The panel's front gate refuses an unauthenticated caller before the action runs. The code confirms this for `/tower`.

The audit also found a gap that S-220 did not introduce. The front gate skips any address that ends in an image extension such as `.png`. Pages with a variable path segment may therefore run their actions without a login. This needs a runtime check and a separate fix. It also limits how S-226 can attach these actions to pages.

## Per-AC results

Evidence key. Code: files under `panel/`. Tests: L1 unit tests were run locally (79/79 green: `tower-token`, `tower-repository-save`, `tower-actions`). L2.5 integration tests could not run here because there is no Supabase CLI, so they are taken from CI green at 922bd88 (`test:coverage` runs every project after `supabase db reset`). Workstream: `tasks-control-tower-plan.md` 3.0–3.18 are all checked.

| AC-ID | Description | Codebase evidence | Workstream evidence | Test evidence | Result |
| ----- | ----------- | ----------------- | ------------------- | ------------- | ------ |
| S-220-AC-1 | Token format `twr_<12 a-z2-7>.<43 b64url>`; SHA-256 of the secret; plain token returned once, not stored | `lib/tower/token.ts` `generateTowerToken`: `byte & 31` over the RFC 4648 lowercase alphabet is uniform; 32 random bytes → base64url; `hashTowerSecret`. Register and rotate return `token` once. The store receives only `publicId` and `secretHash` | 3.5 | TC-220-01, TC-220-02 (L1); TC-220-03 (L2.5: no column holds the token or secret) | Pass |
| S-220-AC-2 | Repository id for a valid active token; one identical negative for missing, malformed, unknown, wrong-secret and revoked | `verifyTowerToken` returns the frozen `TOWER_TOKEN_REFUSED` for every refusal and `{repositoryId, tokenId, publicId}` on success | 3.6 | TC-220-04, TC-220-05, RT-06 (L1); TC-220-04 (L2.5) | Pass |
| S-220-AC-3 | `timingSafeEqual`; dummy compare for an unknown id; revoked token compared before refusal; malformed or non-`Bearer` refused with no DB call (D-54, D-55) | The length gate (`HEADER_LENGTH`) runs before one anchored regex with case-sensitive `Bearer` and no `m` flag, so a trailing `\n` is refused. A missing row, or a hash of the wrong length, is compared against `TOWER_DUMMY_HASH`. The revoked check comes after the compare. A lookup error is rethrown as `DatabaseError` carrying only the pg code | 3.7 | TC-220-06, -07, -08, -24, RT-06 (L1) | Pass |
| S-220-AC-4 | Register creates the repository, token and marker; uppercase normalized; `already_registered`; `invalid_name` (D-50) | `normalizeTowerRepositoryName` trims, lowercases, caps at 200 and applies the §5.1 regex. 23505 maps to `duplicate`. A failure after the insert deletes the repository (cascade) | 3.8 | TC-220-09, -10, -11, -12, -25 (L2.5); unit cores | Pass (see D-6) |
| S-220-AC-5 | Rotate revokes and issues "atomically"; the old token no longer verifies (PRD AC-5) | `resolveRotateTowerToken`: revoke (PATCH), then insert (POST). The partial unique index guarantees at most one active token. A lost race returns `conflict` | 3.9 | TC-220-13, -14, -15 (L2.5) | Drift (D-1, Intended) |
| S-220-AC-6 | Revoke leaves no active token, and is a no-op `ok` when none is active; rotate after revoke issues a token (D-51); remove cascades | `resolveRevokeTowerToken` returns `not_found` only when 0 rows were revoked and the repository does not exist. Remove is `delete ... select id`, with cascade from the S-219 schema | 3.10 | TC-220-16, -26, -17, -18 (L2.5) | Pass |
| S-220-AC-7 | Threshold 1–720 or null; anything else rejected | `validateTowerStaleThreshold`: integer and range check, `null` clears. A rejection makes no store call | 3.11 | TC-220-19, -20 (L2.5); unit cores | Pass |
| S-220-AC-8 | No function logs the token or header | No `console`, logger or `log(` call in any of the four new modules. Failures return fixed messages. `dbError` drops PostgREST `details`, which can echo a row holding `secret_hash`. Postgres `message` for 23505 or 23514 names only the constraint | 3.12 | TC-220-21 (L1); TC-220-22, -23 (L2.5) | Pass |

Other requirement checks:

- **§6.3 / SN-09 (session).** Delivered through the middleware. See D-3. Test evidence is thin: the unit test asserts only `classifyRoute("/tower") === "ui"`.
- **D-11 / FR-4 (one token, one repository).** At most one active token is enforced by the S-219 partial index and is exercised by TC-220-14. The verifier returns the single `repository_id` of the row.
- **D-76.** A removed repository's token row is gone by cascade, so it is refused like an unknown id (TC-220-18).
- **`last_used_at`.** Written at most once a minute. The condition is in the statement (`.or(last_used_at.is.null,last_used_at.lte."<cutoff>")`) and a touch failure is swallowed (EC-29, L2.5).
- **`secret_hash` exposure.** It is selected only in `findTowerTokenByPublicId` (`lib/tower/queries.ts`, `server-only`). That function returns it to `verifyTowerToken` (`lib/tower/token.ts`, `server-only`), which returns only ids. No Server Action calls the lookup. `insertTowerToken` uses return=minimal, and every other query selects `id` only. It never reaches a client-bound value.

## Drift catalog

Every item is **non-blocking** to PR readiness and to issue completion.

| ID | Description | Impact | Intent | Evidence sources |
| -- | ----------- | ------ | ------ | ---------------- |
| D-1 | **Rotation is two PostgREST requests (revoke, then insert), not "one statement"** (spec §5.1), and not "atomic" (story AC-5). Behaviour holds: at most one active token at all times, and the old token is dead once rotate returns. On an insert failure after the revoke, the repository has **zero** active tokens. That fails closed, and the user message says so ("The old token is revoked; rotate again"). A revoke failure leaves the old token active, and that message says so too. A single statement would need an RPC, which means a migration, and the story opts out of migrations ("uses S-219's tables unchanged"). Nothing observable is lost except that one failure mode. | Minor | Intended | Code `tower-repository-save.ts` `resolveRotateTowerToken`; spec §5.1; story AC-5; unit "says whether the old token is still active"; TC-220-13/14 |
| D-2 | **postgrest-js 2.117.3 retries GET/HEAD.** It retries up to 3 times on a fetch rejection or a 503/520, with backoff of 1 s, 2 s and 4 s (`DEFAULT_MAX_RETRIES = 3`, `getRetryDelay`). So `findTowerTokenByPublicId` takes about 7 s or more to fail during an outage. TC-220-22 confirms this with its 30 s timeout. **D-54 is not weakened.** Retries happen only on infrastructure errors, which surface as `DatabaseError`/500 regardless of the token, so they create no timing oracle between unknown, wrong and revoked. The writes (PATCH/POST/DELETE, `touch`) are not retried. This matters for S-223: ingest latency during an outage, connection hold time, and the §11 p95 targets. | Minor | Undetermined | `node_modules/@supabase/postgrest-js` `fetchWithRetry`; `queries.ts` `findTowerTokenByPublicId`; integration TC-220-22 |
| D-3 | **The Server Actions do no session check of their own** (spec §6.3 "Each requires the session the panel's actions already require"). This matches every other panel action: none of the six `actions.ts` files checks a session. **The code shows an unauthenticated Server Action POST to `/tower` is refused before the action runs:** (a) `classifyRoute("/tower")` → `ui`, so `proxy.ts` runs `getClaims()` and returns 302 to `/login` on failure, a thrown error or a timeout, before any render or action. (b) In Next 16.4.1 an action executes only if it is in the requested page's worker (`manifests-singleton.js` `createServerModuleMap` reads `workers[workStore.page]`). A POST to the public `/login` naming a tower action ID is forwarded by an HTTP `fetch` to the owning worker's path (`createForwardedActionResponse`, `redirect: 'manual'`, original cookies). That fetch re-enters the proxy and gets 302. A spoofed `x-action-forwarded` header suppresses forwarding and yields "action not found". (c) Today no page imports `tower/actions.ts`, so the actions are in no worker and cannot be reached at all until S-226. Not exercised at runtime; SN-09's test asserts only the route class. | Minor | Intended | `panel/proxy.ts`, `panel/lib/auth/route-policy.ts`, `node_modules/next/dist/server/app-render/action-handler.js` L486–503, `manifests-singleton.js` L269–313, L328–342; `tests/unit/tower-actions.test.ts` |
| D-4 | **Pre-existing, outside S-220. The proxy matcher bypasses requests to image-extension paths.** The matcher excludes any path ending in `.svg/.png/.jpg/.jpeg/.gif/.webp/.ico`. Dynamic routes such as `/webhooks/[id]`, `/runs/[id]` and `/agents/[slug]` will match `/webhooks/x.png`. Their workers hold actions: webhook actions via `RuleEditor`, notification actions via `NotificationBell` in `(panel)/layout.tsx`, and the inline `loadEarlier` in `runs/[id]`. A `Next-Action` POST to such a path would therefore run without the session gate. **This was established from code only, not reproduced.** For S-220 it is latent: tower actions are safe only while they are imported from static gated paths such as `/tower`, never from `(panel)/layout.tsx` or a dynamic-segment page, unless the matcher is fixed or the actions check the session themselves. | Major (latent, pre-existing) | Undetermined | `panel/proxy.ts` `config.matcher`; `app/(panel)/layout.tsx`; `app/(panel)/webhooks/[id]/page.tsx`; `components/webhooks/RuleEditor.tsx` |
| D-5 | **Concurrent rotations can both return `ok`, and one of the returned tokens is already revoked** by the other rotation. TC-220-14 accepts this (`verified.filter(ok).toHaveLength(1)`). There is still exactly one active token. The same interleaving exists under the spec's one-statement design. D-51 ("rotate while a reveal is open closes the dialog first") is the UI mitigation in S-226. | Minor | Undetermined | `tower-repository.test.ts` TC-220-14; D-51 |
| D-6 | **A failed rollback during register is swallowed** (`deleteRepository(...).catch(() => false)`). If the token or marker insert fails and the delete also fails, a repository remains with no token, and possibly no change marker. A re-register returns `already_registered`. A rotate recovers the token (D-51). A missing marker would affect Realtime (S-232) for that repository. This needs two consecutive database failures to happen. | Minor | Undetermined | `tower-repository-save.ts` `resolveRegisterTowerRepository` |

## Edge-case and randomized test outcomes

- **Edge cases from the story matrix.** Covered by TC-220-06 (L1): extra whitespace, wrong prefix, two dots, 10 KB header, `bearer`/`BEARER`, trailing newline, 42/44-character secret, uppercase or `0`/`1` in the public id. Rotate twice and the concurrent pair: TC-220-14. Revoke with no active token: TC-220-26. All green.
- **RT-06** (2,000 random and near-miss headers). Green locally. The lookup is called only for well-formed headers, and nothing throws. The seed is whatever the test file fixes; no failure needed replay.
- **Failure triage.** No randomized failures.
- **Documentation structure.** Not run. `core/checks` (`checkDocsStructure`) does not exist in this repository, and `tsx` is not installed at the root. No docs or runbooks were changed by this PR.
- **Vocabulary conformance.** No findings. `docs/domain/ubiquitous-language.md` is `status: unfilled`, so no forbidden synonyms exist. 47 new exported identifiers were listed and none could match. `checkExportedIdentifiers` is unavailable, for the same reason as above.
- **Runbook coverage (FR-49b).** Not triggered. There are no configuration, environment, tooling, credential or data steps (3.4: "Migration: none"), and no scripts or workflows changed.
- **Roadmap mismatch.** Not applicable. S-220 does not complete Wave A.

## Recommendations

| ID | Next step | Owner |
| -- | --------- | ----- |
| D-1 | Write-back. In spec §5.1, replace "in one statement" with "revoke, then insert; one active token is guaranteed by the partial index; an insert failure leaves none (fails closed)". In story S-220 AC-5, change "atomically" to "never two active tokens". Add a decision-log entry. No code change. | `product-engineer` (drift-reconciliation, human-confirmed) |
| D-2 | Task-list expansion for S-223. Either call `.retry(false)` on the token lookup (postgrest-js exposes it per request) so ingest fails fast with 500, or document the roughly 7 s outage latency against the §11 targets. Decide before S-223 is implemented. | `product-engineer` → `developer` (S-223) |
| D-3 | Write-back of the rationale to spec §6.3 ("session enforced by the proxy chokepoint, as for all panel actions"). Expand S-226 with a real SN-09 test: an unauthenticated POST with a `Next-Action` header to `/tower` gets 302 and no action runs. | `product-engineer`; `developer`/`qa-engineer` (S-226) |
| D-4 | New issue, outside S-220. Reproduce the image-extension bypass against a dynamic route that holds an action. If it reproduces, narrow the matcher to real static paths or add a session check inside actions. Until then, S-226 must not import tower actions into `(panel)/layout.tsx` or any dynamic-segment page. | `product-engineer` (new issue) → `developer` |
| D-5 | No action needed in S-220. S-226 should implement the D-51 dialog rule. | — |
| D-6 | Optional. Note it in the S-232 refinement: a repository without a change marker gets no live updates. No action needed now. | `product-engineer` |

## Output contract

- Mode / phase: Audit, Phase 4 complete.
- Sources: `workstream/user-stories-control-tower.md` v1.5 (S-220), `workstream/specification-control-tower.md` v1.4, `docs/requirements/prd-control-tower.md` v1.6, `workstream/decisions-control-tower.md`, `workstream/test-plan-control-tower-wave-a.md` v1.2, `workstream/tasks-control-tower-plan.md`.
- AC coverage: 8/8 covered (7 Pass, 1 Intended drift).
- GitHub publication: not performed, per the caller's instruction (no GitHub access in this run). The caller should post the PR-comment summary to #530/#488.
- Blocking gaps: none. L2.5 evidence is taken from CI rather than re-run locally.

## Re-check at 15ec60e

**Fidelity: High** | **Highest drift impact (S-220 scope): Minor** | D-4 (Major, latent, pre-existing) unchanged and outside S-220.
Scope: `git diff 922bd88..15ec60e` on `story/S-220-token-lifecycle` (PR #530). CI green 11/11. Local re-run: 5 tower unit files, 109/109 pass. L2.5 evidence (TC-220-14, the new AC-5 cases, `definer-grants.test.ts`) taken from CI.

### Summary

Replacing a key is now one step at the database. Either the new key replaces the old one completely, or nothing changes and the old key keeps working. Two replacements at the same moment wait for each other. The developer also fixed the two smaller items: a key check now fails at once during an outage instead of retrying for seven seconds, and a failed cleanup after a failed registration is reported instead of hidden.

### AC-5 — now Pass (D-1 closed)

- `public.tower_rotate_token` locks the repository row `FOR UPDATE`, then revokes and inserts inside one `begin ... exception` block. A `unique_violation` on `uq_tower_tokens_one_active` rolls back to the block's savepoint, which undoes the revoke too, and returns `conflict`. Any other error is re-raised and the whole call rolls back. So no failure path leaves zero or two active tokens.
- Only `p_public_id` and `p_secret_hash` cross the wire (`queries.ts` `rotateTowerTokenAtomically`). The plain token never reaches the database. The function returns `{outcome, token_id}` only, and `secret_hash` never leaves it.
- `dbError` keeps only `code` and `message`; `details` and `hint`, where Postgres echoes the failing row, are dropped. The unit tests in `tower-queries.test.ts` inject the hash hex into `details`/`hint` and assert it is absent from the message and from `logDetail`.
- Tests: the new integration case forces a duplicate `public_id` (own repository and another repository's). It asserts `database_error`, one active token, the old token still verifies, and the row count is unchanged. TC-220-14 now runs five concurrent rotations and asserts exactly one active token and exactly one returned token that verifies.
- The domain error message is corrected to "The old token is still active", which is now true on every failure path.

### Definer function safety — Pass

- `security definer` with `set search_path = pg_catalog, pg_temp`, with `pg_temp` explicitly last. This is the same pattern as `tower.cells_valid` in S-219. Every table reference is schema-qualified (`public.tower_*`).
- No dynamic SQL (`execute`/`format`). All inputs are bound as plpgsql parameters, so nothing can be injected.
- `revoke execute ... from public, anon, authenticated; grant execute ... to service_role`. This matches S-219 and #357. The integration case asserts `{definer: true, anon: false, authed: false, svc: true}`. `definer-grants.test.ts` also enumerates every public definer function, so it covers this one.
- The rollback line is documented in the header, as in the S-219 migrations.

### D-2 closed

`.retry(false)` on `findTowerTokenByPublicId`. Unit tests assert one fetch on a rejected fetch and on a 503, and a `DatabaseError` from `verifyTowerToken` at once. **D-54 is unaffected:** `token.ts` is unchanged in this diff, so the compare and dummy-hash paths are untouched. The 401 paths (missing, malformed, unknown, wrong secret, revoked) are unchanged, and their tests still pass. The change only shortens the infrastructure-error path, which was already token-independent.

### D-6 closed

If the cleanup delete throws after a failed register, the result is `rollback_failed` with a remediation message. The domain type is extended, and the unit tests cover it.

### Narrowed migration test (S-219 DR-1) — Pass, with one advisory gap

- S-219's two files keep the strict rules: functions only in `tower.`, and no drop, policy, publication or cron. The checks are now a single `violations()` with probe-SQL tests, so the rules are shown to fail. The strict set is slightly stronger than before: `alter` now covers every object kind, not only tables.
- Later tower files may create `public.tower_*` functions and alter or drop tower objects. Probes show they may not alter or drop a non-tower table, function or schema object, create a non-tower table, index or function, create a policy, or alter default privileges. The new migration passes.
- **D-7 (new):** as before the narrowing, the text scan does not flag `grant`/`revoke` on non-tower objects, `create trigger ... on <non-tower table>`, `create view`, DML against non-tower tables, or dynamic SQL inside `do` blocks. Later files can now hold `public` functions, which makes a trigger or a grant on a non-tower table a more plausible slip. This is not a regression.

### Drift catalog (delta)

| ID | Status | Impact | Intent | Note |
| -- | ------ | ------ | ------ | ---- |
| D-1 | **Closed** | — | — | Spec §5.1 / AC-5 now hold. No write-back needed. Withdraw the earlier D-1 recommendation. |
| D-2 | **Closed** | — | — | `.retry(false)` plus tests. |
| D-3 | Open | Minor | Intended | Unchanged: rationale write-back to §6.3, plus a real SN-09 test in S-226. |
| D-4 | Open (owner) | Major (latent, pre-existing) | Undetermined | Outside S-220. Not re-assessed. |
| D-5 | Open | Minor | Undetermined | Now serialized by the row lock, so concurrent rotations all return `ok` and only the last token is live. TC-220-14 asserts exactly one verifies. The D-51 dialog rule in S-226 still applies. |
| D-6 | **Closed** | — | — | `rollback_failed`. |
| D-7 | New | Minor | Undetermined | Gaps in the migration text scan for grants, triggers, views and DML on non-tower objects. Optional: add `grant\|revoke ... on <non-tower>` and `create trigger ... on <non-tower>` rules with probes. Owner: `qa-engineer`/`developer`, at the latest when S-222 adds `tower_apply_push`. |

All drift is non-blocking to PR readiness and to issue completion, and routes to `product-engineer`'s `activity-drift-reconciliation`.

### Runbook coverage

Not a finding. The diff adds a migration file and no setup or configuration steps, so it is not at the threshold of three or more steps.
