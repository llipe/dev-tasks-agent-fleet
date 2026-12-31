# Specification — Repository Knowledge Views

## Changelog

| Version | Date       | Summary                                                                                                  | Author           |
| ------- | ---------- | -------------------------------------------------------------------------------------------------------- | ---------------- |
| 1.9     | 2026-12-31 | Wave C follow-up write-backs (issues #592, #593, #574). §8.1 step 6: the token and key caches are shared on `globalThis` by every server bundle in one process (D-49). §8.5: collapsing the focused node's community clears the focus and moves keyboard focus to that community's button (D-50). §10: uncertain edges are solid, told apart by token and width (D-51). §11 page-time and multi-machine rows name the shared token cache. §18 adds D-49 to D-51. | product-engineer |
| 1.8     | 2026-12-05 | Wave C rollup write-backs (S-226 to S-229 fidelity reports; `workstream/planner-state-repo-knowledge-views-wave-c.md`). §18 adds D-45 to D-48. §5.1: `graphify_version` is shown in the header strip, not the footer (DF-52). §6.2: the degraded 200 (`reportOmitted: "upstream_error"`) is `no-store` (G-31, DF-48), and the status line records that it is shipped (S-227). §8.4: client codes `GRAPH_NETWORK` and `GRAPH_RESPONSE_INVALID`, the field-guide code `CAPABILITY_KEY_UNAVAILABLE`, and the D-45 known limitation. §8.5: the model is a `MultiUndirectedGraph` (D-46), with duplicate-node, self-loop and link-direction rules; the search, filter and focus rules; the Esc order; the `#L` anchor `^L[1-9][0-9]*$` (G-33) with the path rules and link schemes; no GFM. §8.6: the capability is minted at page render, and Reload calls `router.refresh()` (G-32, DF-49). §10: the header strip date is the guide's own commit date (D-48); Group by community. | technical-writer |
| 1.7     | 2026-12-05 | D-44 GitHub API origin (issue #523 / S-229, DF-35): §8.1 step 4 mints at `githubApiOrigin()`, which is `https://api.github.com` unless `GITHUB_API_LOOPBACK_ORIGIN` holds an accepted loopback origin (raw-string match, read per call, no `NODE_ENV` check, E2E only); the §9 GitHub REST row carries the same rule; §18 adds D-44. §13 has no origin content and is unchanged. Written back in tech.md 1.80 and ADR-017. Test-plan rows TC-229-28 and SN-16 still describe the superseded production rejection; left for the rollup. | technical-writer |
| 1.6     | 2026-12-02 | Drift reconciliation after the Waves A–B rollup audit (`workstream/fidelity-report-repo-knowledge-views-wave-a-b-rollup.md`, OI-01…OI-06, OI-19, OI-23, OI-27), written back from the shipped code; decisions D-40–D-43 confirmed by Llipe. §6, §6.1, §6.3, §7 and §8.6 rewritten to the D-38 capability design (frame URL with `~cap.`, opener `/repositories/{id}/field-guide/open?sha=`, `FG_UNAUTHORIZED` / `FG_CAPABILITY_INVALID`, Reload re-mints). D-40: the page server-renders HEAD, staleness and runs only; the Graph tab fetches on first open; the frame mounts only when shown (§6, §8.6, §10, §11). §6.2/§8.4: `GRAPH_UNAUTHORIZED`, `GRAPH_NOT_FOUND`, always-present `reportOmitted` (`null` \| `"too_large"` \| `"upstream_error"`, the last per D-41, lands in S-227), RF-03…RF-06, graph CORP `same-origin`. §5.1 `source_location` `string \| null`, may be `""` or absent; external nodes `source_file: ""`; §8.5 link rule (OI-03). §8.1 mint failure codes incl. RF-07; §8.2 reader details (S-221 DR-01…DR-09) and `commitDate` / `COMMIT_UNRESOLVED`. §9 `graph.yml`: `built_at_commit` ignored by the change check (D-36), default-branch-only builds and outdated-PR close (RF-08), no-op push skip, push branch hard-coded. §10 25-run cap and `/runs?repo=` link; `pending` removed in Wave C (D-42). §11 staleness after HEAD. §12.1 CORP `cross-origin` on capability URLs only; fonts `woff`/`woff2` (D-43). §16 `@aws-sdk/client-secrets-manager@3.1126.0`. §18 adds D-36, D-37, D-39–D-43; D-33 resolved by D-38. | product-engineer |
| 1.5     | 2026-12-02 | D-39: `Access-Control-Allow-Origin: *` on capability-authorised font responses only (§12.1). | product-engineer |
| 1.4     | 2026-12-02 | §12.1 frame-asset capability URL adopted (D-38, confirmed by Llipe; resolves D-33, refines D-22/D-23): minting, URL shape, route auth, proxy exemption, CORP `cross-origin` on this route, full-screen page, expiry, logging. | product-engineer |
| 1.3     | 2026-12-01 | §10 width rule follows PRD v1.4 (D-35): the page works at the panel's 1,024 px minimum; no 390 px requirement. §14: the S-223 spike adds a Playwright WebKit project (DF-36). | product-engineer |
| 1.2     | 2026-11-30 | Corrections after the Design Mode refresh (no intent change): §7 and §12 allow the conditional KMS statement and add a live read check (RF-10); §2 references updated (RF-11); §14 real-server range E2E-B-01…09 (RF-13). | product-engineer |
| 1.1     | 2026-11-30 | Design Mode reconciliation (D-31–D-33; confirmed by Llipe, D-32). §6.1 normalisation algorithm, exception and cache rules (DF-09, DF-10, DF-19, DF-20); §6.2 graph statuses (DF-14); §7 matcher case rule (DF-19); §8.1 scope comparison and mint failures (DF-15); §8.2 422/HEAD mapping and staleness caching (DF-11, DF-12); §8.7 size units (DF-13); §9 change check, concurrency, branch reset, prerequisites, runbook name (DF-01–DF-05); §10 placeholder and disabled repositories (DF-17, DF-24); §12 `font-src 'self'` (DF-08) and §12.1 frame-asset contingency (DF-07, pending D-33); §14 test placement and Wave B E2E (DF-06, DF-23). | product-engineer |
| 1.0     | 2026-11-27 | Initial version from the HOW-phase grilling (D-18–D-30, `workstream/decisions-repo-knowledge-views.md`). | product-engineer |

---

## 1. Executive Summary

The panel gains a server-only GitHub read path that mints a read-only installation token scoped to one repository (D-24). It uses that token to read the repository's knowledge artifacts at a pinned commit, through a 64 MB in-process cache (D-25). A `/repositories/[id]` page renders them in three tabs: a sandboxed, CSP-locked field-guide frame (D-22, D-23), a sigma.js/graphology dependency-graph viewer (D-26), and the existing run history filtered to the repository (D-28). `llipe/dev-tasks` ships the `repo-knowledge` skill and the `graph.yml` template that produce those artifacts in any repository (D-27).

## 2. Reference Documents

- PRD: [`docs/requirements/prd-repo-knowledge-views.md`](../docs/requirements/prd-repo-knowledge-views.md) v1.5
- Decision log: [`workstream/decisions-repo-knowledge-views.md`](decisions-repo-knowledge-views.md) (D-01–D-51; D-33 resolved by D-38)
- Test plan and traceability matrix (consolidated, all waves): [`workstream/test-plan-prd-repo-knowledge-views.md`](test-plan-prd-repo-knowledge-views.md) v1.1, [`workstream/traceability-matrix-prd-repo-knowledge-views.md`](traceability-matrix-prd-repo-knowledge-views.md) v1.1. The Waves A–B files (`…-waves-a-b.md`) stay as history.
- Audit evidence: [`workstream/fidelity-report-repo-knowledge-views-wave-a-b-rollup.md`](fidelity-report-repo-knowledge-views-wave-a-b-rollup.md) and the per-story reports `workstream/fidelity-report-repo-knowledge-S-2NN.md`
- Research: [`workstream/research-repo-knowledge-views.md`](research-repo-knowledge-views.md)
- Technical guidelines: [`docs/tech.md`](../docs/tech.md) — §3 architecture patterns, §5 auth (ADR-007, ADR-008), §6 security, §9 code organization, §11 testing, §12 code quality (inline route-segment config)
- Design contract: [`/DESIGN.md`](../DESIGN.md)
- Testing contract: [`/TESTING.md`](../TESTING.md)
- Reference field guide: `llipe/riel` `docs/field-guide/` (D-02)

## 3. Affected Repositories

| Repository                    | Role                                 | Scope of Changes                                                                                                                                                                                                                |
| ----------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `llipe/dev-tasks`             | Toolkit (skills, templates)          | Wave A. `repo-knowledge` skill ×3 platforms; `templates/repo-knowledge/*`; `templates/workflows/graph.yml`; runbook; `bundle-manifest.json`; `technical-writer` definitions ×3; AGENTS.md registry; install-parity tests.         |
| `llipe/dev-tasks-agent-fleet` | Panel (Next.js on Fly) + infra       | Wave B: infra change, `lib/github/*`, `lib/knowledge/*`, field-guide route, page shell, matcher fix, release gate. Wave C: viewers, `/DESIGN.md`. Wave D: adopt `graph.yml`, write own field guide, live check.                 |
| `llipe/riel`                  | Consumer (reference)                 | None. Rendered as the second repository (D-10).                                                                                                                                                                                 |

## 4. System Architecture

The component view below shows the new panel modules (shaded boxes in Waves B–C), the toolkit pieces from Wave A, and the external systems they touch.

```mermaid
flowchart TB
    subgraph browser["Browser"]
        page["/repositories/[id]?tab=…<br/>RepositoryPage (server component)"]
        frame["iframe sandbox=allow-scripts allow-popups"]
        viewer["GraphViewer (client, dynamic import)<br/>sigma.js + graphology"]
    end

    subgraph panel["Panel server (Next.js 16, Fly)"]
        proxy["proxy.ts gate<br/>(matcher fixed, D-22)"]
        fgRoute["GET /api/repositories/[id]/field-guide/[sha]/[...path]"]
        graphRoute["GET /api/repositories/[id]/graph/[sha]"]
        reader["lib/knowledge/reader.ts<br/>resolveHead · readArtifact · staleness · commitDate"]
        cache["lib/knowledge/lru.ts<br/>64 MiB, key (repo, sha, path)"]
        gh["lib/github/client.ts<br/>fetch + raw Accept"]
        tok["lib/github/app-token.ts<br/>JWT · scoped token · caches"]
        sb["lib/supabase/queries.ts<br/>getRepositoryById · getFilteredRuns · installation row"]
    end

    sm[("AWS Secrets Manager<br/>fleet App key")]
    sts[("STS via Fly OIDC<br/>role panel-agentcore-invoke")]
    api[("api.github.com")]
    db[("Supabase")]

    page --> proxy --> sb --> db
    page --> reader
    frame -- "~cap. URL: proxy skipped, route verifies (D-38)" --> fgRoute --> reader
    viewer --> proxy --> graphRoute --> reader
    reader --> cache
    reader --> gh --> api
    gh --> tok
    tok --> sb
    tok --> sts
    tok --> sm
    tok --> api

    subgraph devtasks["llipe/dev-tasks (Wave A)"]
        skill["repo-knowledge skill"]
        tpl["templates/workflows/graph.yml<br/>templates/repo-knowledge/*"]
    end
    subgraph repo["Registered repository"]
        fg["docs/field-guide/**"]
        gj["docs/graph/graph.json · GRAPH_REPORT.md"]
        ign[".graphifyignore"]
        wf[".github/workflows/graph.yml"]
    end
    skill -- "draft PR" --> fg
    skill -- "draft PR" --> wf
    skill -- "draft PR" --> ign
    tpl -.copied by.-> skill
    wf -- "PR: chore(graph)" --> gj
    api --- repo
```

**How it fits.** The panel stays a reader: the repository is the source of truth (D-06, BR-1). No Supabase schema changes. The GitHub read path is the panel's first GitHub client (D-13) and is isolated in `lib/github/` with a `server-only` import (D-24).

## 5. Data Model & Database Design

**No new tables, columns, enums, RLS policies or migrations** (PRD §9). This specification therefore carries no entity-relationship diagram. It reads existing rows:

| Read                        | Source                                                      | Used for                                         |
| --------------------------- | ----------------------------------------------------------- | ------------------------------------------------ |
| Repository by id            | `getRepositoryById` (`panel/lib/supabase/queries.ts:81-87`) | Page header, `full_name`, `default_branch`, `archived_at` check (D-28) |
| Installation row            | `github_installations` (`installation_id`, App id, `private_key_secret_arn`; schema `20260902200101_initial_schema.sql:43`) | Token minting (D-24) |
| Runs for repository         | `getFilteredRuns({ repositoryId })` (`queries.ts:425-441`)  | Agent activity tab (D-28)                        |

`repositories.default_branch` exists (`text not null default 'main'`, `20260902200101_initial_schema.sql:61`) and is used as stored. `github_installations.private_key_secret_arn` is nullable (`:43`); a null value is a `CredentialError` (§8.4), never a fallback.

### 5.1 `graph.json` contract consumed by the viewer (D-18)

| Path                         | Type                                   | Required | Use                                                  |
| ---------------------------- | -------------------------------------- | -------- | ---------------------------------------------------- |
| `graph.schema_version`       | integer                                | yes      | Must equal `1`, else unsupported-format state (FR-17) |
| `graph.graphify_version`     | string                                 | no       | Shown in the header strip (DF-52)                              |
| `nodes[].id`                 | string                                 | yes      | Key                                                  |
| `nodes[].label`              | string                                 | yes      | Search and display                                   |
| `nodes[].file_type`          | `code` \| `rationale` \| `concept` \| other | yes | Filter; colour token; unknown values map to `other` |
| `nodes[].community`          | integer                                | yes      | Community aggregation (FR-19)                        |
| `nodes[].source_file`        | string (repo-relative); `""` for external nodes | yes | GitHub link, per the §8.5 link rule          |
| `nodes[].source_location`    | `string \| null`; usually `L<n>`, but may be `""`, `null` or absent | no | `#L<n>` anchor, per the §8.5 link rule |
| `links[].source` / `.target` | string (node id)                       | yes      | Edge endpoints                                       |
| `links[].relation`           | string                                 | yes      | Filter                                               |
| `links[].confidence`         | `EXTRACTED` \| `INFERRED` \| `AMBIGUOUS` | yes    | Default visibility (FR-18)                           |

All other fields are ignored. Unknown extra fields never fail validation (graphify's top-level `built_at_commit`, D-36, is one). A missing required field fails with a "malformed graph" state naming the first Ajv `instancePath`; for a missing property that is its parent object, e.g. `/nodes/3` (RF-03). Validation uses Ajv (already a panel dependency) with a schema at `panel/lib/schema/graph-v1.schema.json`.

**Real output (S-224 F-03/F-04; rollup §3.3, graphify 0.9.120 on fleet `d5498f4`).** External nodes carry `source_file: ""` (389 nodes). `source_location` is `null` on 32 nodes, `""` on 184 and absent on 207. The schema accepts every one of these shapes: `source_file` is any string and `source_location` is `["string", "null"]` and optional. The viewer therefore never assumes a usable location; the link rule belongs to §8.5.

## 6. API Design

All three routes are panel-internal, `GET`-only, and declare `dynamic = "force-dynamic"` inline (tech.md §12). They share one guard (`lib/knowledge/route-guards.ts`): auth first, then `id` and `sha` syntax, then the repository exists and is not archived.

| Route                                                        | Response                                               | Auth                                        |
| ------------------------------------------------------------ | ------------------------------------------------------ | ------------------------------------------- |
| `GET /api/repositories/[id]/field-guide/[sha]/[...path]`     | Raw file, content type from the extension allowlist; D-23 headers as amended by D-34, D-38 and D-39 (§12.1); plain-text `FG_*` error codes (§6.1) | Without a capability segment: proxy gate + in-route session (`getClaims()`, D-22). With a first path segment `~cap.{exp}.{mac}`: the proxy skips the request and the route verifies the capability for this `id` and `sha` instead of the session (D-38, §12.1) |
| `GET /api/repositories/[id]/graph/[sha]`                     | `{ graph, report, reportOmitted, sha, committedAt }` JSON, or a `{ code, … }` envelope (§6.2) | proxy gate + in-route `getClaims()`; session only, a capability never authorises it |
| `GET /repositories/[id]/field-guide/open?sha={sha}` (opener) | 303 to a freshly minted capability URL, `Cache-Control: no-store` (§8.6, §12.1) | proxy gate (`ui` class) + in-route session; exactly one `sha` parameter, else 404 |

The page itself (`/repositories/[id]`) is a server component. **It reads only HEAD, field-guide staleness and the repository's runs on the server (D-40)**; it never reads `graph.json` or a guide file. It passes `sha` to the client. The Field guide frame mounts only when its tab is shown, with a capability URL minted on the server (§8.6). The Graph tab fetches `/api/repositories/{id}/graph/{sha}` from the browser the first time the tab is opened, and keeps the result for the page view (§8.5, §10).

### 6.1 Validation and status codes (field-guide route)

| Check (in order)                                                               | Failure          |
| ------------------------------------------------------------------------------ | ---------------- |
| Auth (§12.1). If the first path segment starts with `~cap.`, it is the capability: it is stripped before any path rule and must verify for this `id` and `sha` (the session is not consulted). Otherwise the session must verify (`getClaims()`, 5 s, fail closed) | 401 `FG_CAPABILITY_INVALID` (capability present but invalid or expired, even with a valid session); 401 `FG_UNAUTHORIZED` (no capability and no session) |
| `id` is a UUID; repository exists and `archived_at IS NULL`                    | 404 `FG_NOT_FOUND` |
| `sha` matches `^[0-9a-f]{40}$`                                                 | 404 `FG_NOT_FOUND` |
| Remaining path valid per §6.1.1 (segment rules, length caps); resolved path is under `docs/field-guide/` | 404 `FG_NOT_FOUND` (no GitHub call made) |
| Extension in the D-23 allowlist, matched case-insensitively (`.PNG` is served as `image/png`) | 415 `FG_TYPE`    |
| GitHub returns the file at `ref=sha` (GitHub 404 or 422 — SHA not in the repository — maps to `NotPresent`) | 404 `FG_NOT_FOUND` |
| Size ≤ 5 MiB = 5,242,880 bytes, inclusive (`Content-Length` or streamed count) | 413 `FG_TOO_LARGE` |
| GitHub 401/403/429/5xx or credential failure                                   | 502 `FG_UPSTREAM`, no detail beyond the code |
| Any unexpected exception                                                       | 500 `FG_INTERNAL`, logged by code only |

Every response **the route handler produces**, including 4xx/5xx, carries the D-23 header set as amended by D-34, D-38 and D-39 (DF-09): `Cross-Origin-Resource-Policy` is `cross-origin` when the URL carries a capability segment and `same-origin` otherwise, errors included (§12.1). Error responses replace `Cache-Control: private, max-age=300` with `Cache-Control: no-store`, so a browser never reuses an error. Responses produced outside the handler — the `proxy.ts` 401 and Next's 405 for non-`GET` methods — carry no repository content and are exempt; they are documented, not changed. Error bodies are the stable code alone, as `text/plain; charset=utf-8`: `FG_UNAUTHORIZED`, `FG_CAPABILITY_INVALID`, `FG_NOT_FOUND`, `FG_TYPE`, `FG_TOO_LARGE`, `FG_UPSTREAM`, `FG_INTERNAL`. They never include upstream bodies, tokens, ARNs, installation ids or the capability. The 200 body is the reader's bytes as read, copied, never rewritten (FR-13) and never written back into the shared cache entry (S-221 DR-05).

#### 6.1.1 Path normalisation (DF-10)

Next.js decodes the request path exactly once before the handler sees `params.path` (an array of segments). The handler performs **no further decoding** and applies, in order:

1. 1–16 segments; total joined length ≤ 1,024 characters; each segment ≤ 255 characters.
2. Reject a segment that is empty, `.` or `..`, or contains `/`, `\`, `%`, `?`, `#`, NUL, or any character below U+0020 or equal to U+007F. Rejecting `%` after Next's single decode refuses every double-encoded form (`%252e%252e`, `..%252f`).
3. Build the repository path as `docs/field-guide/` + segments joined with `/`, and the GitHub URL as `/repos/{owner}/{repo}/contents/` + each path segment passed through `encodeURIComponent` + `?ref={sha}`. No user-controlled character reaches the query string.

Any rejection is a 404 with no GitHub call. Tests send raw paths (e.g. `fetch` with a pre-built URL, or `curl --path-as-is`), because browsers and `URL` collapse `..` before sending (DF-18).

### 6.2 Graph route

Same guard as §6.1, session only (no capability). Envelopes and statuses (DF-14; RF-03…RF-06 as settled in the Wave B task list, S-224 notes):

| Outcome | Status | Body |
| --- | --- | --- |
| Success | 200 | `{ graph, report, reportOmitted, sha, committedAt }` |
| No session (the route's own check; the proxy 401 normally answers first) | 401 | `{ code: "GRAPH_UNAUTHORIZED" }` (RF-06) |
| `id` not a UUID, `sha` not 40 lowercase hex, repository unknown or archived | 404 | `{ code: "GRAPH_NOT_FOUND" }` — never `GRAPH_NOT_PRESENT`, so the client never says "not present" for a routing error (RF-06) |
| `graph.json` absent (GitHub 404 or 422) | 404 | `{ code: "GRAPH_NOT_PRESENT" }` |
| `graph.json` > 15 MiB (15,728,640 bytes) | 413 | `{ code: "GRAPH_TOO_LARGE", bytes }` — the declared `Content-Length`, or, streamed without one, the count read before the read stopped (> cap, a lower bound) (RF-05) |
| `graph.schema_version` missing, `null`, non-integer, or ≠ 1; a root that is not an object (`[]`, `null`, a scalar) has no version | 422 | `{ code: "GRAPH_UNSUPPORTED", found, supported: [1] }` (`found` is the raw value, or `"missing"`) (RF-04) |
| Unparseable bytes: invalid UTF-8, invalid, truncated or empty JSON | 422 | `{ code: "GRAPH_MALFORMED", path: "" }` (RF-04) |
| Fails §5.1 shape after the version check | 422 | `{ code: "GRAPH_MALFORMED", path }` — `path` is the first Ajv `instancePath` (JSON Pointer) with `allErrors: false`; for a missing required property, its parent object (`/nodes/3`) (RF-03) |
| GitHub or credential failure reading `graph.json`; `GET /commits/{sha}` failing, 404/422 included (`COMMIT_UNRESOLVED`: the file was just read at that SHA) | 502 | `{ code: "GRAPH_UPSTREAM" }` (RF-04) |
| Unexpected exception | 500 | `{ code: "GRAPH_INTERNAL" }` |

- The version check runs **before** the shape check.
- **Report.** `GRAPH_REPORT.md` is optional and never fails the request. `reportOmitted` is always present (RF-05):
  - `null` — the report was served (`report` is its text; an empty file is `""`) or is absent (`report: null`);
  - `"too_large"` — above 1 MiB (1,048,576 bytes, inclusive): `report: null`;
  - `"upstream_error"` — GitHub or the credential path failed while reading the report: `report: null`, and the graph is still served with 200 (D-41).

  Absent and too-large outcomes are remembered per `(repoId, sha)` (1,024 entries, oldest dropped first), so a repeat request makes no report call. An upstream failure is not remembered: the next request asks GitHub again. **Status:** shipped in S-227 (D-41). The Wave B rule that failed the whole request with 502 `GRAPH_UPSTREAM` when the report read failed upstream (S-224 F-06) is superseded.
- `committedAt` is the committer date of the pinned `sha`, from `reader.commitDate` (§8.2). The report and the date are read in parallel after validation.
- The graph text is embedded in the response as read, after one strict UTF-8 decode, and never re-serialised: unknown fields pass through unchanged, and the reader's bytes are never mutated (S-221 DR-05).
- Headers on every response: `Content-Type: application/json; charset=utf-8`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin` (TC-223-41), and no `Access-Control-*` header (D-39). Success: `Cache-Control: private, max-age=300`; errors, and the degraded 200 (`reportOmitted: "upstream_error"`, G-31, DF-48): `no-store`.
- Logging: one `[graph]` line per request with the repository id, the short SHA, the status, the outcome code and, for an upstream failure, the upstream code; never a token, an upstream body or an exception message (ADR-009).

### 6.3 Read sequence

The sequence below shows a cold Field guide view, including the token mint and the failure branch for an over-scoped token.

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant P as Page (server)
    participant R as reader.ts
    participant T as app-token.ts
    participant S as Secrets Manager
    participant G as api.github.com

    B->>P: GET /repositories/{id}?tab=guide
    P->>R: resolveHead(repo)
    R->>T: tokenFor(repo)
    alt token cached and > 5 min left
        T-->>R: token
    else mint
        T->>S: GetSecretValue(private_key_secret_arn) [key cached 1 h]
        T->>G: POST /app/installations/{iid}/access_tokens<br/>{repositories:[name], permissions:{contents:read, metadata:read}}
        G-->>T: {token, expires_at, permissions, repositories}
        alt grants exceed request
            T-->>R: throw TokenScopeError (token discarded)
            R-->>P: upstream error
            P-->>B: tab error state (retryable)
        end
        T-->>R: token
    end
    R->>G: GET /repos/{o}/{r}/commits/{branch} (Accept: sha) [cached 60 s]
    G-->>R: head sha
    R->>G: staleness: commits?path=docs/field-guide&sha={head}&per_page=1, compare/{g}...{head}
    P-->>B: page (HEAD, staleness, runs only; D-40)
    Note over B: Field guide tab shown: frame mounts (D-40)
    B->>P: GET …/field-guide/{sha}/~cap.{exp}.{mac}/index.html (proxy skipped; route verifies the capability)
    P->>R: readArtifact(repo, sha, "docs/field-guide/index.html")
    R->>G: GET /contents/…?ref={sha} (Accept: raw) [LRU miss]
    G-->>R: bytes
    P-->>B: bytes + D-23 headers
```

## 7. Authentication & Authorization Design

- **Panel user.** Every authenticated user may view every repository's page (D-15). No new roles.
- **Gate, layer 1 (D-22, D-38).** `proxy.ts` matcher: the image-extension negative lookahead is restricted to non-`/api` paths, and the only `/api/**` prefix the matcher skips is the field-guide capability prefix `api/repositories/[0-9a-f-]{36}/field-guide/[0-9a-f]{40}/~cap\.` (§12.1); the route is the gate there. The skip stays lowercase-only, as today: an uppercase static image (`/Logo.PNG`) is gated, which fails safe; every `/api/**` path is gated regardless of case (DF-19). Target form: a matcher that excludes `_next/static`, `_next/image`, `favicon.ico`, and `(?!api/).*\.(svg|png|jpg|jpeg|gif|webp|ico)$`, so every `/api/**` path is gated. A Layer 1 test evaluates the exported matcher against a path table (`/logo.svg` ungated; `/api/repositories/x/field-guide/<sha>/a.webp` gated; `/api/webhooks/<token>` keeps its existing public treatment).
- **Gate, layer 2 (D-22).** Both new routes call the same `getClaims()` helper the proxy uses (`lib/auth/claims-check.ts`), with the same 5 s fail-closed timeout (ADR-008), and return 401 on any failure. On a URL with a capability segment the field-guide route verifies the capability instead (§12.1); an invalid capability is a 401 even with a valid session.
- **GitHub (D-24).** Token minting is server-only. The token is scoped to one repository with `contents: read` and `metadata: read`. It never leaves the server.
- **AWS (D-14, D-30).** The panel role `panel-agentcore-invoke` (`infra/trust-policy.json:9`) gains one statement: `secretsmanager:GetSecretValue` on the fleet App key secret ARN, the value stored in `github_installations.private_key_secret_arn`. If that secret is encrypted with a customer-managed KMS key, it also gains one `kms:Decrypt` statement on that key, conditioned on `kms:ViaService = secretsmanager.<region>.amazonaws.com`. IAM simulation does not evaluate the KMS key policy, so verification also includes one live `GetSecretValue` as the panel role during the infra pass (value discarded, only success recorded) (RF-10).

| Actor                    | `/repositories/[id]` | field-guide route | graph route | GitHub write | Secrets Manager |
| ------------------------ | -------------------- | ----------------- | ----------- | ------------ | --------------- |
| Unauthenticated          | redirect to login    | 401               | 401         | —            | —               |
| Authenticated user       | yes                  | yes               | yes         | never        | never (server only) |
| Holder of a capability URL, no session | no      | that repository and commit only, until `exp` (≤ 60 min) | no (401) | — | — |
| Panel server             | —                    | —                 | —           | never (token cannot) | `GetSecretValue` on one ARN |
| Guide script in frame    | no (opaque origin)   | same-route assets only (`'self'`, through the capability URL) | no `connect-src` | — | — |

## 8. Business Logic Implementation

### 8.1 Token minting (`lib/github/app-token.ts`, D-24)

1. Look up the installation row for the repository (`installation_id`, App id, `private_key_secret_arn`).
2. Get the PEM from the 1 h key cache, or `GetSecretValue` with `@aws-sdk/client-secrets-manager` (`panel/lib/aws/secrets.ts`) over the existing AWS credential module (`panel/lib/aws/credentials.ts`) (S-220 DR-01).
3. Sign the JWT with `node:crypto` (`RS256`, `iat = now − 60`, `exp = now + 540`, `iss = appId`).
4. `POST {origin}/app/installations/{iid}/access_tokens` (`{origin}` is `githubApiOrigin()`: `https://api.github.com`, or the loopback origin in `GITHUB_API_LOOPBACK_ORIGIN` when it holds an accepted value, E2E only; D-44) with `{"repositories":["<name>"],"permissions":{"contents":"read","metadata":"read"}}`.
5. **Scope check (DF-15).** `response.permissions` must have exactly the keys `contents` and `metadata`, both `"read"`. `response.repositories` must have exactly one element whose `full_name` equals the repository's `full_name` (case-insensitive). Otherwise drop the token and throw `TokenScopeError`.
   **Mint failures (RF-07, as shipped in S-220):** 401/404 → `CredentialError` `TOKEN_MINT_DENIED`; 403 → `Upstream` `TOKEN_MINT_RATE_LIMITED` when GitHub signals a rate limit (`retry-after`, `x-ratelimit-remaining: 0`, or "rate limit" in the first 4 KiB of the body), else `CredentialError` `TOKEN_MINT_DENIED`; 422 → `CredentialError` `TOKEN_MINT_INVALID`; 429 → `Upstream` `TOKEN_MINT_RATE_LIMITED`; 5xx or any other status → `Upstream` `TOKEN_MINT_UPSTREAM`; timeout → `TOKEN_MINT_TIMEOUT`; network failure → `TOKEN_MINT_NETWORK`; a 2xx body that is not the expected JSON → `TOKEN_MINT_MALFORMED`.
   **Before the mint:** no installation row → `CredentialError` `INSTALLATION_NOT_FOUND`; an unusable row → `INSTALLATION_INVALID`; null or blank `private_key_secret_arn` → `INSTALLATION_KEY_MISSING`; Secrets Manager failure → `INSTALLATION_KEY_UNAVAILABLE`; a secret that is not an RSA PEM → `INSTALLATION_KEY_INVALID`; a `full_name` that is not `owner/name` → `REPOSITORY_NAME_INVALID`.
6. Cache under the repository id; refresh when `now ≥ expires_at − 300 s` (DF-13). The token and key caches are plain data on `globalThis` (`Symbol.for("dev-tasks.panel.appTokenCache")`), so the page and the route handlers, which Next.js bundles separately, share one cache per server process and a page view mints once (D-49). Each bundle keeps its own in-flight promise, so two bundles that miss at the same instant can each mint once.

The token never appears in logs, error messages or thrown error text. Errors carry a code only.

### 8.2 Artifact read (`lib/knowledge/reader.ts`, D-25)

**GitHub client (`lib/github/client.ts`, S-221).** Every call sends `GET` with `X-GitHub-Api-Version: 2022-11-28` and one of three `Accept` types: `json` (`application/vnd.github+json`), `raw` (`application/vnd.github.raw`) or `sha` (`application/vnd.github.sha`). It never follows a redirect, is bounded by one 10 s timer covering the response and the body, and is never retried. A 401 on any read drops the cached token for that repository (`invalidate(repoId)`), so the user's retry mints a fresh one; the failing request still fails (DR-04). Branch names and file paths are encoded one segment at a time with `encodeURIComponent`, keeping `/`; an empty, `.` or `..` segment is refused before any I/O (DR-02). Statuses an endpoint does not map itself follow one shared table: 401 → `UPSTREAM_UNAUTHORIZED`; 429, or a 403 with `retry-after` or `x-ratelimit-remaining: 0` → `UPSTREAM_RATE_LIMITED`; another 403 → `UPSTREAM_FORBIDDEN`; 5xx → `UPSTREAM_SERVER`; anything else, an unfollowed 3xx included → `UPSTREAM_STATUS`; plus `UPSTREAM_TIMEOUT`, `UPSTREAM_NETWORK` and `UPSTREAM_MALFORMED` (an unparseable or over-16 MiB JSON answer).

- `resolveHead(repo)`: `GET /repos/{o}/{r}/commits/{default_branch}` with `Accept: application/vnd.github.sha` (DR-01), cached per repository until 60 s have elapsed (expired at ≥ 60 s); concurrent callers share one request. A 404 or 422 here is `Upstream` (`HEAD_UNRESOLVED`), **not** `NotPresent` — a missing branch is an operator problem, not a missing artifact (DF-11).
- `readArtifact(repo, sha, path, capBytes)`: LRU lookup on `(repoId, sha, path)`. On a miss, `GET /repos/{o}/{r}/contents/{path}?ref={sha}` with `Accept: application/vnd.github.raw`, enforce `capBytes` while streaming, and insert when the size is ≤ cap and fits the LRU: 64 MiB = 67,108,864 bytes in total (DR-09, RF-12). A GitHub 404 or 422 is `NotPresent`; 401/403/429/5xx is `Upstream`. Caps are inclusive and in MiB (DF-13). A SHA that is not 40 hex or a path outside `docs/field-guide/` and `docs/graph/` is `NotPresent` before any I/O. The bytes are returned **by reference** to the cached entry: callers never mutate them (DR-05); the field-guide route copies before responding.
- `staleness(repo, headSha)`: last commit under `docs/field-guide/` (`commits?path=docs/field-guide&sha={headSha}&per_page=1`), then `compare/{guideSha}...{headSha}?per_page=1` → `ahead_by` (skipped when the guide commit is HEAD: 0 behind). An empty commit list is `NotPresent`; a 404 or 422 on either call is `Upstream` (`UPSTREAM_STATUS`), never `NotPresent` (DR-03). **Only `guideSha`, `committedAt` and `commitsBehind` are cached** per `(repoId, headSha)`, at most 1,024 entries, oldest dropped first (DR-08); `ageDays` and `warning` are computed on every request from `committedAt` and the request time, so the 30-day warning appears even when HEAD does not move (DF-12). "Guide not present" is not cached, so a repository without a guide costs one `commits?path` call per page view (S-221 DR-06; OI-24, decision open).
- `commitDate(repo, sha)`: `GET /repos/{o}/{r}/commits/{sha}?per_page=1` (`per_page=1` bounds the `files` list GitHub pages) → `commit.committer.date`, cached per `(repoId, sha)`, at most 1,024 entries, oldest dropped first. Failures are not cached. A 404 or 422, or a value that is not 40 hex, is `Upstream` `COMMIT_UNRESOLVED` (S-224 F-02). Used by the graph route for `committedAt`.
- **Logging (DR-07).** Every reader call writes one `[knowledge]` line: event, repository id, short SHA, path class (`guide` or `graph`), outcome code, bytes and cache hit. Never a token, a full path or an upstream body.

### 8.3 Staleness rule (D-11)

`warning = ageDays > 30 || commitsBehind > 100`. Boundaries: 30 days and 100 commits are **not** warnings (AC-6). Age is measured from the guide commit's committer date to the request time, in whole days (floor).

### 8.4 Artifact state machine

The tab state is derived per request. The diagram shows every state each tab can render.

```mermaid
stateDiagram-v2
    [*] --> Resolving
    Resolving --> CredentialError: token/key/IAM failure
    Resolving --> UpstreamError: GitHub 401/403/429/5xx
    Resolving --> NotPresent: entry file 404
    Resolving --> TooLarge: over cap
    Resolving --> Unsupported: graph schema_version ≠ 1
    Resolving --> Malformed: graph fails §5.1
    Resolving --> RouteError: graph route 401 GRAPH_UNAUTHORIZED or 404 GRAPH_NOT_FOUND
    Resolving --> Ready
    Ready --> Ready: navigate within guide / graph interactions
    Ready --> Expired: field-guide capability exp passes
    Expired --> Resolving: Reload (re-mint)
    CredentialError --> Resolving: Retry
    UpstreamError --> Resolving: Retry
    RouteError --> Resolving: Retry
```

`CredentialError` and `UpstreamError` render the same retryable error UI with distinct codes. `NotPresent` names the expected path and links to the `repo-knowledge` instructions (FR-10). `RouteError` renders the same error UI with its code and is never shown as `NotPresent`; how a session that expired while the tab was open is handled (error state or redirect to login) is pinned in S-227 (DF-46). A 200 with `reportOmitted` other than `null` is `Ready`: only the report side panel changes (§8.5).

The Graph tab maps the route answer (§6.2) to a state: 200 → `Ready`; 404 `GRAPH_NOT_PRESENT` → `NotPresent`; 404 `GRAPH_NOT_FOUND` or 401 `GRAPH_UNAUTHORIZED` → `RouteError`; 413 → `TooLarge`; 422 `GRAPH_UNSUPPORTED` → `Unsupported`; 422 `GRAPH_MALFORMED` → `Malformed`; 502 `GRAPH_UPSTREAM` and 500 `GRAPH_INTERNAL` → the retryable error UI with that code; an answer with no `code` → error `HTTP_{status}`; a rejected `fetch` (offline, DNS, CORS) → error `GRAPH_NETWORK`; a 200 that is not a graph envelope → error `GRAPH_RESPONSE_INVALID` (`lib/knowledge/graph-client.ts`). This is the shipped CT-04 mapping, `graphEnvelopeToArtifactState` in `lib/knowledge/artifact-state.ts`, which S-227 uses. The Field guide tab derives `NotPresent` from `staleness` (no commit under `docs/field-guide/`) and `CredentialError`/`UpstreamError` from HEAD or staleness failures on the server; errors inside the frame (e.g. 401 `FG_CAPABILITY_INVALID` after expiry) show as the route's plain-text code in the frame, and the tab offers Reload (§8.6).

The Wave B placeholder variant `pending` (S-225) is not a state of this machine. It is removed when S-226 and S-227 replace the placeholders (D-42).

A guide folder with commits but no `docs/field-guide/index.html` shows the route's plain-text `FG_NOT_FOUND` inside the frame, not `NotPresent`. This is a known limitation (D-45, confirmed by Llipe 2026-12-04; PRD AC-2): no field-guide read happens at page render (D-40). A folder with no commit under `docs/field-guide/` still shows `NotPresent`.

### 8.5 Graph viewer logic (D-08, D-20, D-26)

- Build a graphology `MultiUndirectedGraph` (D-46; undirected, matching `directed: false`) from nodes and links. A repeated node id keeps the first node. Every link is kept with its own `source` and `target` as edge attributes, so a repeated, reversed or self-loop link never throws. Drop links whose endpoints are missing and count them in the footer. Self-loops stay in the model but are not drawn.
- **Default view.** With more than 1,500 nodes, collapse by `community`: one super-node per community, sized by member count, labelled by its highest-degree member; edges aggregated with a weight. Click (or Enter) expands a community in place. The super-node is labelled by its highest-degree member (ties go to the smallest node id). "Group by community" switches a graph of 1,500 nodes or fewer to the community view, and "Expand all" returns to the full graph; above 1,500 nodes "Expand all" is disabled. Aggregated super-node edges weigh each visible link once (D-46). With 1,500 nodes or fewer, show the full graph.
- **Layout.** ForceAtlas2 in a web worker with a fixed iteration budget; stop on settle or after 3 s. Positions are cached in memory per `(repoId, sha)` for the session.
- **Filters.** `file_type` and `relation` multi-selects, all selected by default. A node is shown when its `file_type` is selected. A link is shown when its relation is selected, both endpoints are shown, and its confidence is `EXTRACTED`, or the INFERRED/AMBIGUOUS toggle is on (off by default). Any other confidence value, including an unknown one, counts as uncertain (FR-18). Filters change what is drawn, never the layout. A filter that hides the focused node clears the focus. Community weights count visible links only.
- **Search.** Matches the `label` of visible nodes only. Case folding is `toLowerCase()` (no locale, no Unicode normalisation). The query is matched literally as typed, untrimmed; an empty or whitespace-only query has no results. Prefix matches come first, then substring matches, each in document order; at most 20 results. Selecting one focuses it (DF-30).
- **Loading (D-40).** The viewer fetches `/api/repositories/{id}/graph/{sha}` from the browser the first time the Graph tab is shown, with the server-resolved HEAD `sha`, and keeps the answer for the page view: switching tabs and back makes no second request. Nothing graph-related is read on the server.
- **Focus.** Highlight the node and its 1-hop neighbourhood over visible links, and dim the rest. Focus comes from a search result, a canvas click or a neighbour in the side panel; only a visible node takes it, and a node inside a collapsed community expands that community first (DF-29). A side panel lists incoming and outgoing relations as text (the accessibility alternative): outgoing = links whose `source` is the node, incoming = links whose `target` is the node, and a self-loop appears in both (D-46). The source link is built by the rule below.
- **Keys.** `/` moves focus to the search box unless focus is in an input, textarea, select or contenteditable element, or Ctrl, Meta or Alt is held. Esc closes an open search result list; otherwise Esc clears the focus and moves keyboard focus to the search box. Collapsing the community that holds the focused node clears the focus and moves keyboard focus to that community's button in the list; collapsing another community leaves the focus alone (D-50).
- **Source link rule (OI-03).** Real graphs carry external nodes and unlocated nodes (§5.1):
  - `source_file` is `""` → no link (the panel says the node has no source file in the repository);
  - otherwise `https://github.com/{full_name}/blob/{sha}/{source_file}`, each path segment percent-encoded, at the rendered `sha`;
  - a `#L{n}` anchor is added **only** when `source_location` matches `^L[1-9][0-9]*$` (G-33); `null`, `""`, absent, `L0`, leading zeros, ranges and any other shape give the link with no anchor.
  - path rules (DF-31): empty and `.` segments of `source_file` are dropped, so a leading `./` or `/` disappears; a `..` segment, or a segment that cannot be encoded, gives no link. Every path segment, each part of `full_name` and the SHA are percent-encoded, so the origin is always `https://github.com`.
- **Report.** `GRAPH_REPORT.md` is rendered as Markdown with raw HTML disabled and links forced to `rel="noopener noreferrer" target="_blank"`. The renderer is `react-markdown` 10.1.0 (exact-pinned), CommonMark only: no GFM plugin (a pipe table stays text) and no raw-HTML plugin (raw HTML is shown as text). Only `http:`, `https:` and `mailto:` links keep an `href` (case-insensitive), opening in a new tab; relative, fragment and other-scheme links are inert text. Images are never rendered; their alt text is shown (the panel has no CSP, D-19). With `report: null` the side panel says why, from `reportOmitted`: `null` → no report in the repository; `"too_large"` → report too large to show; `"upstream_error"` → report could not be read, try again later (D-41). The graph renders normally in all three cases.

### 8.6 Field guide frame (D-07, D-23, D-38, D-40)

- **Mount on show (D-40).** The frame mounts only when the Field guide tab is shown. While another tab is selected there is no `<iframe>` in the DOM and no request to the field-guide route.
- **Frame.** `<iframe src="/api/repositories/{id}/field-guide/{sha}/~cap.{exp}.{mac}/index.html" sandbox="allow-scripts allow-popups" referrerpolicy="no-referrer" title="Field guide for {full_name}">`, never `allow-same-origin`. The capability is minted at page render (G-32) by `capabilitySignerFromEnv().mint` for the server-resolved HEAD `sha` (§12.1), with no server action. The capability therefore reaches the browser in the page's serialised props even when the tab is not shown; no `<iframe>` and no request exists until the tab is shown, and no capability is rendered as a link or text (DF-49). If the signing key is unavailable, the tab shows its `error` state with `CAPABILITY_KEY_UNAVAILABLE`. Relative links and assets inside the guide inherit the capability segment.
- **Open full screen.** A link to the opener `/repositories/{id}/field-guide/open?sha={sha}` with `target="_blank" rel="noopener noreferrer"`. The opener requires a session, takes exactly one `sha`, mints a fresh capability and answers 303 (`no-store`) to the capability URL. No raw capability URL is rendered for copying; the new tab's address bar shows it until it expires. The CSP `sandbox` directive keeps the guide sandboxed outside the frame.
- **Reload (expiry).** The tab knows `exp`. Once it has passed, the frame's next asset or navigation gets 401 `FG_CAPABILITY_INVALID` (plain text inside the frame), and the tab shows a Reload control that calls `router.refresh()`, which re-renders the page with a freshly minted capability (G-32; S-223 DR-08).
- **Bytes.** The route serves the reader's bytes as read: no rewriting (FR-13), and nothing in the route or the tab mutates the shared cache entry (S-221 DR-05).

## 9. Integration Details

| Integration         | Method                                                         | Failure handling                                                                 | Credential                       |
| ------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------- |
| GitHub REST         | `fetch` to `githubApiOrigin()` (`https://api.github.com`; the D-44 loopback override applies only under E2E), `X-GitHub-Api-Version: 2022-11-28`, 10 s timeout per call | No automatic retry inside a request. The user retries from the error state. 429 surfaces `UPSTREAM_RATE_LIMITED`. | Installation token (D-24)        |
| AWS Secrets Manager | `@aws-sdk/client-secrets-manager` `GetSecretValue` over the existing AWS SDK credential chain (Fly OIDC → STS) | Failure → `CredentialError` `INSTALLATION_KEY_UNAVAILABLE`. Key cache keeps serving until its 1 h expiry. Token mint failures per §8.1 (incl. `TOKEN_MINT_RATE_LIMITED`, `TOKEN_MINT_NETWORK`, RF-07). | Role `panel-agentcore-invoke`    |
| graphify            | Not called by the panel. Used only by `graph.yml` in CI.       | Workflow fails visibly in Actions. No PR is opened.                              | none (`GRAPHIFY_BACKEND=none`)   |

**`graph.yml` (dev-tasks `templates/workflows/`, D-09, D-12, D-20).**
- **Triggers:** `schedule` weekly, `workflow_dispatch`, and `push` to `branches: [main]` with `paths-ignore` for `docs/**` and `**/*.md`. The push branch is hard-coded in the template; a repository whose default branch is not `main` edits `on.push.branches` (S-217 D-4).
- **Steps:**
  0. **Default branch only (RF-08).** A run on any other ref (e.g. a dispatch from a feature branch) logs a notice and exits 0: nothing is built or pushed. The default branch comes from the event, else `gh api repos/{repo}`.
  1. Check out the repository.
  2. `pipx install "graphifyy[sql]==0.9.120"`.
  3. Write `.graphifyignore` from the template if it is absent.
  4. `GRAPHIFY_BACKEND=none GRAPHIFY_QUERY_LOG_DISABLE=1 graphify extract . --code-only --no-viz`.
  5. `graphify cluster-only . --no-viz`.
  6. Copy `graphify-out/graph.json` and `GRAPH_REPORT.md` to `docs/graph/`.
  7. **Change check on `graph.json` only (DF-02, D-36):** compare the new file with the one in the default branch (`git diff --quiet HEAD -- docs/graph/graph.json`, after `git add --intent-to-add` so a first, untracked file counts as a change). When the files differ, compare again with the top-level `built_at_commit` removed from both (`jq -cS 'del(.built_at_commit)'`): graphify writes the checked-out SHA there, so it differs on every commit; equal after removal means unchanged. The file is still committed unmodified (D-20). `GRAPH_REPORT.md` and a newly written `.graphifyignore` travel in the same commit but never trigger a PR on their own (DF-05).
     - **No change → close an outdated PR (RF-08, step 7a).** If a `chore/graph-refresh` PR is open, close it with a comment: the default branch already matches the current code (e.g. after a revert).
  8. On change: if `chore/graph-refresh` already carries this graph (same comparison, ignoring `built_at_commit`), push nothing (**no-op push skip**: a run with no code change adds no commit to an open PR). Otherwise reset `chore/graph-refresh` to the default-branch HEAD, commit, force-push that branch (the workflow owns it), and open or update one PR titled `chore(graph): refresh dependency graph` (DF-04).
  9. If graphify produces no `graph.json` (e.g. no code files), log a notice and exit 0 without a PR (DF-04).
- **Determinism:** for the same pin, input and commit, output is byte-identical (D-31). Across commits, an unchanged codebase yields a `graph.json` that differs only in `built_at_commit` (D-36, corrects D-31's scope), which the change check ignores (DF-03).
- **Concurrency:** `concurrency: { group: graph-refresh, cancel-in-progress: false }` (DF-04).
- **Prerequisite:** the repository setting "Allow GitHub Actions to create and approve pull requests" must be on. PRs opened with `GITHUB_TOKEN` do not trigger other workflows, so CI does not run on them automatically; the runbook states this and how the maintainer runs CI (DF-04).
- **Permissions:** `contents: write`, `pull-requests: write`, used only on the PR branch, never on the default branch.
- **Ignore:** `graphify-out/` is added to `.gitignore`.
- **Runbook:** `docs/runbooks/runbook-refresh-dependency-graph.md`, matching dev-tasks' runbook name rule (`core/checks/docs-structure.ts:61`) (DF-01). It ships alongside the template (FR-31) and covers raising the pin, editing `.graphifyignore`, a graph over 15 MiB, a failed run, the Actions PR setting, and CI on bot PRs. The skill installs the same name in consumer repositories.

**Noise control.** `GRAPH_REPORT.md` carries a generation date, so every run would differ. The workflow compares `graph.json` only and opens a PR only when it changed (AC-11).

## 10. User Interface & Client Behavior

- **Navigation (D-28).**
  - The `RepositoryTable` name cell links to `/repositories/{id}`.
  - The Sidebar Repositories item is active for `/repositories` and `/repositories/*`.
  - The breadcrumb reads `Repositories / {full_name}`.
- **Tabs (D-28).** A shared `components/Tabs.tsx`, taking the `CadencePicker` tablist pattern: `role="tablist"`, arrow-key navigation (wrapping, Home/End), roving `tabindex`, `aria-selected`. `CadencePicker` keeps its own segmented look and is not moved onto `Tabs` (S-225 DR-03).
  - State lives in `?tab=guide|graph|activity` (default `guide`).
  - An unknown value, or a repeated `tab` key, falls back to `guide`.
- **Loading (D-40).** The server renders HEAD, field-guide staleness and the runs only. The Field guide frame mounts when its tab is shown (§8.6); the Graph tab fetches the graph route on first open and keeps the answer for the page view (§8.5). A tab that is never opened costs no artifact read.
- **Header strip per artifact tab:**
  - short SHA (linked to the commit)
  - commit date: on Field guide, `guide committed {date}`, the guide folder's own last-commit date, not HEAD's (D-48); on Dependency graph, `committed {date}` from `committedAt`
  - on Field guide: the staleness label (`Updated {n} days ago · {m} commits behind`), with the warning token above the threshold
  - "Open full screen" (Field guide only), through the opener (§8.6)
  - Reload (Field guide only), once the frame's capability has expired (§8.6)
- **Field guide.** The frame fills the content region; its height is the viewport minus the page chrome, and it scrolls internally.
- **Dependency graph.** Toolbar (search, filters, INFERRED toggle, "Group by community" at 1,500 nodes or fewer, "Expand all" disabled above 1,500), canvas, and a side panel (focused node, or the report when nothing is focused).
  - Keyboard: `/` focuses search; Tab moves through the toolbar and side panel; Enter on a search result focuses that node; Esc closes an open search result list, otherwise clears focus and moves keyboard focus to the search box. In the collapsed view, Enter on a community expands it.
- **Agent activity.** `RunHistoryRow` list with `showAgentColumn` on, showing the newest 25 runs; when there are more, a link "View all {n} runs in All runs" opens `/runs?repo=<id>` (S-225 DR-04). Zero runs show an empty state. The list is followed by the placeholder card "Workflow telemetry — not yet collected. Planned in a separate PRD." with no link until that PRD exists (FR-4, DF-17). The `not-present` state links the `repo-knowledge` skill in `llipe/dev-tasks` (FR-10). A repository with `is_enabled = false` but not archived renders normally: enablement governs agent invocation, not viewing (DF-24).
- **Empty and error states.** One `ArtifactState` component with variants `not-present`, `too-large`, `unsupported`, `malformed`, `error` (with Retry). The sixth, Wave B-only variant `pending` ("{Artifact} viewer not available yet" with the short HEAD SHA) is removed once S-226 and S-227 ship the viewers (D-42), from the type, the component, its tests and `/DESIGN.md` §3.12.
- **Width (AC-13, D-35).** At the panel's 1,024 px minimum width: tabs scroll horizontally inside their own container when they overflow, the graph side panel stays beside the canvas, and the frame takes the full content width. Nothing scrolls the page sideways. Phone widths are out of scope for the panel.
- **`/DESIGN.md` updates (Wave C, owned by `ux-engineer`):**
  - §5.x repository page layout
  - `Tabs` component
  - `ArtifactState` variants
  - staleness label (normal and warning)
  - graph tokens, dark values only (D-21):
    - `--graph-node-code`, `--graph-node-rationale`, `--graph-node-concept`, `--graph-node-other`
    - `--graph-edge-extracted`, `--graph-edge-inferred`, `--graph-edge-ambiguous` (solid lines, told apart by token and a thinner width; sigma 4 has no dashed edge program, D-51)
    - `--graph-focus`, `--graph-dim`

## 11. Performance & Scalability Approach

| Concern                    | Approach                                                                      | Target                                                    |
| -------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| GitHub calls               | HEAD cached 60 s; artifacts immutable per SHA in a 64 MB LRU; tokens cached (D-25) | ≈ 1 call per repository per minute in steady state |
| Large graph transfer       | 15 MiB cap; fetched only when the Graph tab is opened (D-40); route compressed by Next.js (gzip ratio ≈ 15:1 measured, D-18) | This repository ≈ 0.33–0.39 MB on the wire (5.98 MB raw at `d5498f4`) |
| Rendering                  | WebGL (sigma), community view above 1,500 nodes, worker layout (D-26)         | First interactive frame < 2 s for 5,500 nodes on a laptop |
| Bundle                     | sigma/graphology dynamically imported on the Graph tab only                   | No change to other pages' JS                              |
| Page time                  | Server-side: HEAD and the runs read start in parallel; staleness starts after HEAD, because it needs the SHA, and runs in parallel with the runs read (S-225 DR-01). No artifact read on the server (D-40) | p95 < 1 s cached, < 3 s cold (PRD §14)                    |
| Multiple Fly machines      | Per-process caches (the token cache is shared by every bundle in a process, D-49). SHA-keyed entries are immutable, HEAD may differ ≤ 60 s between machines (D-25) | Correct without coordination |

## 12. Security Implementation

- **Untrusted HTML.** The iframe sandbox without `allow-same-origin`, plus the CSP `sandbox` directive on every route response, covers both in-frame and full-screen viewing (D-23). `connect-src 'none'` blocks exfiltration via fetch/XHR/WebSocket. `form-action 'none'`, `base-uri 'none'`, and `frame-ancestors 'self'` complete the policy.
- **Content sniffing.** `nosniff` plus the extension allowlist with explicit types. SVG is served as `image/svg+xml` under the same sandboxing CSP.
- **Path traversal.** Normalise before any I/O; deny-by-default; covered by AC-4 tests including `%2e%2e`, `..%2f`, double encoding, and backslashes.
- **Secrets.**
  - The PEM and installation tokens live only in server memory.
  - A log redaction helper drops any `Authorization` header and any field named `token`.
  - A test asserts that no route response, error body or log line contains the fake token string (AC-9).
- **Least privilege.**
  - Token scope: one repository, read-only, checked on every mint (D-24).
  - IAM: one `GetSecretValue` statement on one ARN, plus one `kms:Decrypt` statement only for a customer-managed key (D-30, RF-10).
- **Report rendering.** Markdown without raw HTML (FR-20).
- **CSRF.** Both routes are `GET`-only, have no side effects, and are read-only.
- **PII.** None added. Repository contents may name people (commit authors in the staleness tooltip only).

### 12.1 Field-guide fonts and frame assets

- **Fonts (DF-08, D-43).** `font-src` is `'self' https://fonts.gstatic.com`, so a guide's own `woff`/`woff2` files load (supersedes the D-23 font line, D-34). These are the only font types the D-23 allowlist serves; `.ttf` and `.otf` answer 415.
- **Frame assets — capability URL (D-38, resolves D-33).** Spike TC-223-29 showed that requests from the opaque-origin frame carry no `SameSite=Lax` session cookie and that `CORP: same-origin` blocks them. Adopted design:
  - **Minting (server, page render):** `cap = exp + "." + base64url(HMAC-SHA256(K, repoId + "|" + sha + "|" + exp))`, `exp` = Unix seconds, now + 3,600. `K = HKDF-SHA256(ikm = SUPABASE_SERVICE_ROLE_KEY, salt = "", info = "field-guide-cap-v1", 32 bytes)`, computed once per process. No new secret; any Fly machine verifies any machine's capability.
  - **URL:** `/api/repositories/{id}/field-guide/{sha}/~cap.{cap}/{path}`. Relative links and assets inside the guide inherit the capability segment.
  - **Route:** strips the first segment when it starts with `~cap.` (only the first: a later `~cap.` segment is an ordinary file name), then applies §6.1.1 to the remaining segments. With a capability segment, auth succeeds only if the capability parses (`exp` is 1–12 decimal digits, no leading zero), is unexpired (`exp > now`, `exp ≤ now + 3,600 + 60` to bound clock skew), and its MAC verifies with a constant-time compare (`timingSafeEqual` after a length check) for this exact lower-cased `repoId` and `sha`; the session is not consulted, so a present but invalid or expired capability → 401 `FG_CAPABILITY_INVALID`, even with a valid session. Without one, auth needs a session (`getClaims()`); none → 401 `FG_UNAUTHORIZED`. A missing or blank `SUPABASE_SERVICE_ROLE_KEY` means no signer: every capability path answers 401 and the opener 500 `FG_INTERNAL` (fail closed, no fallback key).
  - **Proxy matcher (refines D-22):** additionally skips only `^/api/repositories/[0-9a-f-]{36}/field-guide/[0-9a-f]{40}/~cap\.`; the route is then the gate. Every other `/api/**` path stays gated, and gate check 9 (D-37; numbered check 7 before the merge with the Control Tower gate checks 7 and 8) still expects 401 for capability-less probes.
  - **Headers (refines D-23):** responses to **capability URLs** send `Cross-Origin-Resource-Policy: cross-origin`, errors included; responses to session URLs keep `same-origin`, and the graph route always sends `same-origin` (S-223 DR-04, DR-06; TC-223-41). Everything else in D-23 is unchanged (`Referrer-Policy: no-referrer` keeps the token out of outbound Referer headers).
  - **Fonts (D-39 as narrowed by D-43):** a 200 that was authorised by a capability (not a session) and serves `.woff` or `.woff2` also sends `Access-Control-Allow-Origin: *`. No other response sends any `Access-Control-Allow-*` header, and none ever sends `Access-Control-Allow-Credentials`.
  - **Full screen:** "Open full screen" points to the panel page `/repositories/{id}/field-guide/open?sha={sha}`, which requires a session, mints a fresh capability and redirects (303) to the capability URL. No raw capability URL is rendered for copying.
  - **Expiry while viewing:** once `exp` passes, further assets and navigations in the frame get 401. The tab shows a Reload control that re-renders the frame with a fresh capability.
  - **Logging:** the capability is never logged; log lines record `auth: "session" | "capability"` only.

## 13. Error Handling & Logging

- **User-facing:** tab states per §8.4, each with a stable code shown in small print for support.
- **Server logs:** one structured line per reader call (`[knowledge]`: event, `repoId`, `sha` short, path class (`guide` or `graph`), outcome code, bytes, cache hit), and one per route request (`[field-guide]` with `auth: "session" | "capability"`, or `[graph]`: status, outcome code, upstream cause). No token, PEM, ARN, capability, file path or upstream body. This follows the allowlisted-error-logging rule of ADR-009.
- **Recovery:**
  - Retry re-runs the server fetch.
  - A `TokenScopeError` is logged at `error` level, because it means the App's grants changed.
- **Monitoring:** existing Fly log tailing. No new alerting in this PRD.

## 14. Testing Strategy

Per `/TESTING.md` layers and D-29. Test-first: each behavioural sub-task writes its failing test before the code.

**Test placement (DF-06).** `panel/vitest.config.ts` only collects `tests/unit/**` (node), `tests/component/**` (jsdom) and `tests/integration/**` (node, single fork, real local Supabase). So:
- Layer 1 tests and Layer 2 tests with fakes, route handlers included, go under `panel/tests/unit/…` (e.g. `tests/unit/knowledge/path.test.ts`, `tests/unit/api/field-guide-route.test.ts`).
- jsdom component tests go under `panel/tests/component/…`.
- `tests/integration/**` stays reserved for Layer 2.5 against the database. No new Vitest project is added.
- Tests placed next to modules would never run, so they are not allowed.

**WebKit (DF-36).** `panel/playwright.config.ts` has a Chromium project only. The S-223 frame-asset spike adds a WebKit project; the rest of the suite stays on Chromium.

**Wave B E2E (DF-23).** The real-server scenarios E2E-B-01…09 need no GitHub stub. They land in Wave B with the stories they exercise: S-223 for the 401s and traversal, S-225 for page 404s and tabs. They run under `pnpm run test:e2e`.

The test plan and traceability matrix are `workstream/test-plan-prd-repo-knowledge-views.md` and `workstream/traceability-matrix-prd-repo-knowledge-views.md` (consolidated, all waves; the `…-waves-a-b.md` files are history).

| Layer      | Scope                                                                                                                                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 (unit)   | Path normaliser (table incl. encoded traversal); extension→type map; CSP header builder; schema validator (§5.1 valid, unsupported version, malformed); staleness thresholds (29/30/31 days, 99/100/101 commits); LRU byte accounting and eviction; matcher table (D-22); token-scope checker (exact, broader permissions, extra repository); community collapse; search ranking |
| 2 (component/route) | `app-token.ts` with a fake Secrets Manager client and an injected `fetch` (mint, cache hit, expiry refresh, scope failure discards the token); `reader.ts` (404 → NotPresent, 429/5xx → Upstream, over-cap → TooLarge, cache hit makes no fetch); field-guide route (401 with no session, 404/415/413 cases, headers present on errors); graph route envelopes; `Tabs`, `ArtifactState`, staleness label, `RepositoryTable` link (jsdom) |
| 2.5        | Not applicable: no new database objects (D-29).                                                                                                                                                                               |
| E2E        | Playwright with a local HTTP stub for `api.github.com` serving a fixture repository (riel-shaped guide with `internals.html` and two WebP screens; a 2,000-node `graph.json` to exercise the community view; a 200-node one for the full view). Scenarios: AC-1 to AC-8, AC-13; security-negative: traversal, `parent.document`, `document.cookie`, `fetch('/api/…')` from guide script, direct full-screen URL still sandboxed (CSP `sandbox`), no token string in any response |
| Release gate | Check 7, active from S-222 (D-37, refines D-30): unauthenticated `…/field-guide/<sha>/index.html` → 401; unauthenticated `…/field-guide/<sha>/a.webp` → 401. Only 401 passes; there is no pending mode |
| dev-tasks  | Wave A: install-parity test covers the three `SKILL.md` copies and the templates; `validate` passes; `actionlint` (or the repo's workflow lint) on `graph.yml`; a dry run of `graph.yml` steps on a fixture repository in CI |

`coverage_gate` follows `/TESTING.md` thresholds for new panel modules. `qa-engineer` records it at the completion gate.

## 15. Deployment & Rollout

The order is set by D-17 and D-30.

1. **Wave A (dev-tasks).** Merge, then release. This repository receives it via `dev-tasks update`.
2. **Wave B infra (before the Wave B deploy).** An `infra-engineer` pass:
   - add the `GetSecretValue` statement;
   - record `infra/changes/<date>-panel-github-contents-read/` (plan, commands, result, rollback, backup);
   - update `infra/agentcore-invoke-policy.json`;
   - add the runbook `docs/runbooks/panel-github-read.md`.

   `infra/environments.yaml:51` has a stale OIDC comment; correct it in the same change (D-19).
3. **Wave B deploy.** Panel release with routes, page shell, matcher fix and gate assertions. **No feature flag** (D-30). If step 2 is missing, the tabs show `CredentialError` and nothing else regresses.
4. **Wave C deploy.** Viewers and `/DESIGN.md`.
5. **Wave D.**
   - The skill installs `graph.yml` into this repository (draft PR); merge it; dispatch the workflow; merge the first `chore(graph)` PR.
   - `technical-writer` writes this repository's field guide (draft PR).
   - Live check: agent-fleet and riel both render (AC-12).

**Rollback.**
- Revert the panel release.
- Remove the IAM statement (its `rollback.sh`).
- The repositories keep their artifacts; nothing in the database to undo.

## 16. Dependencies & Risks

| Risk                                                                 | Likelihood | Impact | Mitigation                                                                                         |
| -------------------------------------------------------------------- | ---------- | ------ | -------------------------------------------------------------------------------------------------- |
| graphify changes its output (`schema_version` ≠ 1, or field renames)  | Medium     | Medium | Version pin in `graph.yml`; schema guard and explicit state (FR-17); raise the pin deliberately via the runbook |
| graphify is young and fast-moving (0.9.x)                            | Medium     | Low    | Only CI depends on it; panel depends only on the JSON contract                                     |
| Panel role can read a write-capable key (accepted, D-14)             | Low        | High   | One-ARN statement; scoped tokens with response check; no logging; release-gate tests                |
| GitHub rate limit under heavy use                                    | Low        | Low    | Caches (D-25); 429 surfaces as retryable                                                           |
| CSP `'unsafe-inline'` permits inline script inside the guide         | Certain    | Low    | Script runs in an opaque origin with no network; it is the guide's own content by design (D-23)    |
| `GRAPH_REPORT.md` churn                                              | High       | Low    | PR only on `graph.json` change (§9)                                                                |
| Stored `default_branch` differs from GitHub's after a rename          | Low        | Low    | HEAD lookup 404 surfaces `UpstreamError`; fixing the row is an operator edit (out of scope)         |
| riel `api.html` broken in panel                                      | Certain    | Low    | Accepted (PRD §12); documented in the field-guide contract                                         |

New dependencies (exact-pinned, `pnpm audit` clean):
- Wave B, server: `@aws-sdk/client-secrets-manager@3.1126.0`, for `GetSecretValue` (S-220 DR-01; supersedes this section's earlier "no new server dependencies"). JWT signing and GitHub calls still use `node:crypto` and `fetch`.
- Wave C, client (pinned at implementation):
  - `sigma`
  - `graphology`
  - `graphology-layout-forceatlas2`
  - a Markdown renderer without raw HTML

## 17. Open Questions

None.

## 18. Decisions (HOW phase)

| ID   | Decision (short form)                                                                                                  |
| ---- | ---------------------------------------------------------------------------------------------------------------------- |
| D-18 | graphify 0.9.120 code-only output measured: `schema_version` 1, `links`, precomputed `community`, sizes                |
| D-19 | Panel constraints from research: role, no down-scope precedent, matcher image skip, no CSP, dark-only, no GitHub double |
| D-20 | Tests excluded via `.graphifyignore`; `graphifyy[sql]==0.9.120`; 15 MB cap; community view above 1,500 nodes          |
| D-21 | Viewer follows the dark-only panel theme; colours as tokens; PRD v1.2                                                  |
| D-22 | Matcher never skips `/api/**`; routes re-check the session                                                             |
| D-23 | Per-response CSP with `sandbox`, `connect-src 'none'`, CDN allowlist; extension allowlist; security headers            |
| D-24 | Server-only minting; per-repository read-only token; fail closed on broader grants; caches; no Octokit                 |
| D-25 | SHA-pinned route; HEAD 60 s; 64 MB LRU; raw contents API; 5 MB guide-file cap; staleness via commits + compare         |
| D-26 | sigma.js + graphology, dynamic import                                                                                  |
| D-27 | `repo-knowledge` skill structure, assets, procedures, 12-section default, verification                                 |
| D-28 | UI conventions: `?tab=`, `Tabs`, 404 for unknown/archived, row link, sidebar prefix, `getFilteredRuns`                 |
| D-29 | Testing layers and GitHub HTTP stub for E2E                                                                            |
| D-30 | Infra first, no flag, release-gate assertions                                                                          |
| D-31 | graphify code-only output is byte-identical across clean runs (same pin, input and commit; scope corrected by D-36)    |
| D-32 | Design Mode findings DF-01–DF-24 resolved as listed in the reconciliation summary                                      |
| D-33 | Frame-asset contingency (capability URL) — resolved by D-38                                                            |
| D-34 | `font-src` adds `'self'` (supersedes the D-23 font line)                                                              |
| D-35 | Repository page works at the panel's 1,024 px minimum; no 390 px requirement (PRD v1.4)                                |
| D-36 | `graph.json` carries `built_at_commit`; the `graph.yml` change check ignores it; the file is committed unmodified      |
| D-37 | Release-gate check 7 active from S-222; only 401 passes (refines D-30)                                                  |
| D-38 | Frame assets authorised by an HMAC capability URL; proxy exempts only that prefix; CORP `cross-origin` on capability URLs; opener page; Reload re-mints |
| D-39 | `Access-Control-Allow-Origin: *` on capability-authorised font 200s only (narrowed by D-43)                            |
| D-40 | Page server-renders HEAD, staleness and runs only; Graph tab fetches on first open; frame mounts only when shown        |
| D-41 | A report read that fails upstream returns 200 with `report: null, reportOmitted: "upstream_error"`; the graph still shows (S-227) |
| D-42 | The Wave B `pending` `ArtifactState` variant is removed once both viewers exist (S-226/S-227)                          |
| D-43 | D-39 narrowed to `.woff` and `.woff2` (the D-23 allowlist excludes `.ttf`/`.otf`); no code change                       |
| D-44 | GitHub API origin: `githubApiOrigin()` honours `GITHUB_API_LOOPBACK_ORIGIN` only for exactly `http://127.0.0.1[:port]` or `http://localhost[:port]` (port 1–65535, no leading zero, raw-string match); any other value falls back to `https://api.github.com`; no `NODE_ENV` check (E2E runs `next start`); ADR-017 |
| D-45 | A guide folder with commits but no `index.html` shows the route's `FG_NOT_FOUND` inside the frame, not `NotPresent`; accepted as a known limitation (PRD AC-2; confirmed by Llipe 2026-12-04). No field-guide read at page render (D-40 stands). |
| D-46 | The graph model is a graphology `MultiUndirectedGraph` (refines D-26): every link is kept with its own `source` and `target`; a repeated node id keeps the first node; self-loops are not drawn. |
| D-47 | Wave C test titles start with `RKV` (e.g. `RKV TC-226-21 …`); the test IDs are unchanged (DF-51). |
| D-48 | The Field guide header date is the guide folder's own commit date, labelled `guide committed {date}` (PRD FR-15); no HEAD date read (D-40). |
| D-49 | The installation-token and key caches live on `globalThis` and are shared by every server bundle in one process; one mint per page view (refines D-24, D-25). |
| D-50 | Collapsing the community that holds the focused node clears the focus and moves keyboard focus to that community's list button. |
| D-51 | Uncertain graph edges are solid, distinguished by token and width; no dashed or dotted edge program (DF-33). |

WHAT-phase decisions D-01–D-17 are inherited from the PRD.

## Vocabulary

| Term               | Status in glossary | Bounded context | Definition (proposals only) | Forbidden synonyms (proposals only) |
| ------------------ | ------------------ | --------------- | --------------------------- | ----------------------------------- |
| Knowledge artifact | existing           | panel           |                             |                                     |
| Field guide        | existing           | panel           |                             |                                     |
| Dependency graph   | existing           | panel           |                             |                                     |
