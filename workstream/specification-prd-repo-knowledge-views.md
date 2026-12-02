# Specification — Repository Knowledge Views

## Changelog

| Version | Date       | Summary                                                                                                  | Author           |
| ------- | ---------- | -------------------------------------------------------------------------------------------------------- | ---------------- |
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

- PRD: [`docs/requirements/prd-repo-knowledge-views.md`](../docs/requirements/prd-repo-knowledge-views.md) v1.3
- Decision log: [`workstream/decisions-repo-knowledge-views.md`](decisions-repo-knowledge-views.md) (D-01–D-34; D-33 pending)
- Test plan and traceability matrix: [`workstream/test-plan-prd-repo-knowledge-views-waves-a-b.md`](test-plan-prd-repo-knowledge-views-waves-a-b.md) v1.1, [`workstream/traceability-matrix-prd-repo-knowledge-views-waves-a-b.md`](traceability-matrix-prd-repo-knowledge-views-waves-a-b.md) v1.1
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
        reader["lib/knowledge/reader.ts<br/>resolveHead · readArtifact · staleness"]
        cache["lib/knowledge/lru.ts<br/>64 MB, key (repo, sha, path)"]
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
    frame --> proxy --> fgRoute --> reader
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
| `graph.graphify_version`     | string                                 | no       | Shown in the tab footer                              |
| `nodes[].id`                 | string                                 | yes      | Key                                                  |
| `nodes[].label`              | string                                 | yes      | Search and display                                   |
| `nodes[].file_type`          | `code` \| `rationale` \| `concept` \| other | yes | Filter; colour token; unknown values map to `other` |
| `nodes[].community`          | integer                                | yes      | Community aggregation (FR-19)                        |
| `nodes[].source_file`        | string (repo-relative)                 | yes      | GitHub link                                          |
| `nodes[].source_location`    | string `L<n>`                          | no       | `#L<n>` anchor on the link                           |
| `links[].source` / `.target` | string (node id)                       | yes      | Edge endpoints                                       |
| `links[].relation`           | string                                 | yes      | Filter                                               |
| `links[].confidence`         | `EXTRACTED` \| `INFERRED` \| `AMBIGUOUS` | yes    | Default visibility (FR-18)                           |

All other fields are ignored. Unknown extra fields never fail validation. A missing required field fails with a "malformed graph" state naming the first offending path. Validation uses Ajv (already a panel dependency) with a schema at `panel/lib/schema/graph-v1.schema.json`.

## 6. API Design

Both routes are panel-internal, authenticated, `GET`-only, and declare `dynamic = "force-dynamic"` inline (tech.md §12).

| Route                                                        | Response                                               | Auth                                        |
| ------------------------------------------------------------ | ------------------------------------------------------ | ------------------------------------------- |
| `GET /api/repositories/[id]/field-guide/[sha]/[...path]`     | Raw file, content type from the extension allowlist, D-23 headers | proxy gate + in-route `getClaims()` (D-22) |
| `GET /api/repositories/[id]/graph/[sha]`                     | `{ graph, report: string \| null, sha, committedAt }` JSON, or an error envelope | proxy gate + in-route `getClaims()`         |

The page itself (`/repositories/[id]`) is a server component. It resolves HEAD and staleness on the server and passes `sha` to the frame URL and the viewer.

### 6.1 Validation and status codes (field-guide route)

| Check (in order)                                                               | Failure          |
| ------------------------------------------------------------------------------ | ---------------- |
| Session valid (`getClaims()`)                                                  | 401              |
| `id` is a UUID; repository exists and `archived_at IS NULL`                    | 404              |
| `sha` matches `^[0-9a-f]{40}$`                                                 | 404              |
| Path valid per §6.1.1 (segment rules, length caps); resolved path is under `docs/field-guide/` | 404 (no GitHub call made) |
| Extension in the D-23 allowlist, matched case-insensitively (`.PNG` is served as `image/png`) | 415              |
| GitHub returns the file at `ref=sha` (GitHub 404 or 422 — SHA not in the repository — maps to `NotPresent`) | 404 |
| Size ≤ 5 MiB = 5,242,880 bytes, inclusive (`Content-Length` or streamed count) | 413              |
| GitHub 401/403/429/5xx or credential failure                                   | 502, no detail beyond an error code |
| Any unexpected exception                                                       | 500 `FG_INTERNAL`, logged by code only |

Every response **the route handler produces**, including 4xx/5xx, carries the D-23 header set (DF-09). Error responses replace `Cache-Control: private, max-age=300` with `Cache-Control: no-store`, so a browser never reuses an error. Responses produced outside the handler — the `proxy.ts` 401 and Next's 405 for non-`GET` methods — carry no repository content and are exempt; they are documented, not changed. Error bodies are short plain text with a stable code (`FG_NOT_FOUND`, `FG_TYPE`, `FG_TOO_LARGE`, `FG_UPSTREAM`, `FG_INTERNAL`); they never include upstream bodies, tokens, ARNs or installation ids.

#### 6.1.1 Path normalisation (DF-10)

Next.js decodes the request path exactly once before the handler sees `params.path` (an array of segments). The handler performs **no further decoding** and applies, in order:

1. 1–16 segments; total joined length ≤ 1,024 characters; each segment ≤ 255 characters.
2. Reject a segment that is empty, `.` or `..`, or contains `/`, `\`, `%`, `?`, `#`, NUL, or any character below U+0020 or equal to U+007F. Rejecting `%` after Next's single decode refuses every double-encoded form (`%252e%252e`, `..%252f`).
3. Build the repository path as `docs/field-guide/` + segments joined with `/`, and the GitHub URL as `/repos/{owner}/{repo}/contents/` + each path segment passed through `encodeURIComponent` + `?ref={sha}`. No user-controlled character reaches the query string.

Any rejection is a 404 with no GitHub call. Tests send raw paths (e.g. `fetch` with a pre-built URL, or `curl --path-as-is`), because browsers and `URL` collapse `..` before sending (DF-18).

### 6.2 Graph route

Same session, id, and SHA checks as §6.1. Envelopes and statuses (DF-14):

| Outcome | Status | Body |
| --- | --- | --- |
| Success | 200 | `{ graph, report, reportOmitted, sha, committedAt }` |
| `graph.json` absent | 404 | `{ code: "GRAPH_NOT_PRESENT" }` |
| `graph.json` > 15 MiB (15,728,640 bytes) | 413 | `{ code: "GRAPH_TOO_LARGE", bytes }` |
| `graph.schema_version` missing, `null`, non-integer, or ≠ 1 | 422 | `{ code: "GRAPH_UNSUPPORTED", found, supported: [1] }` (`found` is the raw value, or `"missing"`) |
| Fails §5.1 shape after the version check | 422 | `{ code: "GRAPH_MALFORMED", path }` — `path` is the first Ajv `instancePath` (JSON Pointer) |
| GitHub or credential failure | 502 | `{ code: "GRAPH_UPSTREAM" }` |
| Unexpected exception | 500 | `{ code: "GRAPH_INTERNAL" }` |

- The version check runs **before** the shape check.
- `GRAPH_REPORT.md` is optional; above 1 MiB it is omitted (`report: null, reportOmitted: "too_large"`), never an error.
- `committedAt` is the committer date of the pinned `sha` (from `GET /commits/{sha}`, cached by SHA).
- Unknown fields are passed through unchanged.
- Success: `Cache-Control: private, max-age=300`; errors: `no-store`.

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
    R->>G: GET /repos/{o}/{r}/commits/{branch} [cached 60 s]
    G-->>R: head sha
    R->>G: staleness: commits?path=docs/field-guide&per_page=1, compare/{g}...{head}
    P-->>B: page + iframe src=/api/repositories/{id}/field-guide/{sha}/index.html
    B->>P: GET …/field-guide/{sha}/index.html (proxy + getClaims)
    P->>R: readArtifact(repo, sha, "docs/field-guide/index.html")
    R->>G: GET /contents/…?ref={sha} (Accept: raw) [LRU miss]
    G-->>R: bytes
    P-->>B: bytes + D-23 headers
```

## 7. Authentication & Authorization Design

- **Panel user.** Every authenticated user may view every repository's page (D-15). No new roles.
- **Gate, layer 1 (D-22).** `proxy.ts` matcher: the image-extension negative lookahead is restricted to non-`/api` paths. The skip stays lowercase-only, as today: an uppercase static image (`/Logo.PNG`) is gated, which fails safe; every `/api/**` path is gated regardless of case (DF-19). Target form: a matcher that excludes `_next/static`, `_next/image`, `favicon.ico`, and `(?!api/).*\.(svg|png|jpg|jpeg|gif|webp|ico)$`, so every `/api/**` path is gated. A Layer 1 test evaluates the exported matcher against a path table (`/logo.svg` ungated; `/api/repositories/x/field-guide/<sha>/a.webp` gated; `/api/webhooks/<token>` keeps its existing public treatment).
- **Gate, layer 2 (D-22).** Both new routes call the same `getClaims()` helper the proxy uses, with the same 5 s fail-closed timeout (ADR-008), and return 401 on any failure.
- **GitHub (D-24).** Token minting is server-only. The token is scoped to one repository with `contents: read` and `metadata: read`. It never leaves the server.
- **AWS (D-14, D-30).** The panel role `panel-agentcore-invoke` (`infra/trust-policy.json:9`) gains one statement: `secretsmanager:GetSecretValue` on the fleet App key secret ARN, the value stored in `github_installations.private_key_secret_arn`. If that secret is encrypted with a customer-managed KMS key, it also gains one `kms:Decrypt` statement on that key, conditioned on `kms:ViaService = secretsmanager.<region>.amazonaws.com`. IAM simulation does not evaluate the KMS key policy, so verification also includes one live `GetSecretValue` as the panel role during the infra pass (value discarded, only success recorded) (RF-10).

| Actor                    | `/repositories/[id]` | field-guide route | graph route | GitHub write | Secrets Manager |
| ------------------------ | -------------------- | ----------------- | ----------- | ------------ | --------------- |
| Unauthenticated          | redirect to login    | 401               | 401         | —            | —               |
| Authenticated user       | yes                  | yes               | yes         | never        | never (server only) |
| Panel server             | —                    | —                 | —           | never (token cannot) | `GetSecretValue` on one ARN |
| Guide script in frame    | no (opaque origin)   | same-route assets only (`'self'`) | no `connect-src` | — | — |

## 8. Business Logic Implementation

### 8.1 Token minting (`lib/github/app-token.ts`, D-24)

1. Look up the installation row for the repository (`installation_id`, App id, `private_key_secret_arn`).
2. Get the PEM from the 1 h key cache, or `GetSecretValue` through the existing AWS credential module (`panel/lib/aws/credentials.ts`).
3. Sign the JWT with `node:crypto` (`RS256`, `iat = now − 60`, `exp = now + 540`, `iss = appId`).
4. `POST /app/installations/{iid}/access_tokens` with `{"repositories":["<name>"],"permissions":{"contents":"read","metadata":"read"}}`.
5. **Scope check (DF-15).** `response.permissions` must have exactly the keys `contents` and `metadata`, both `"read"`. `response.repositories` must have exactly one element whose `full_name` equals the repository's `full_name` (case-insensitive). Otherwise drop the token and throw `TokenScopeError`.
   **Mint failures:** 401/403/404 → `CredentialError` (`TOKEN_MINT_DENIED`); 422 → `CredentialError` (`TOKEN_MINT_INVALID`); 5xx or timeout → `Upstream`.
6. Cache under the repository id; refresh when `now ≥ expires_at − 300 s` (DF-13).

The token never appears in logs, error messages or thrown error text. Errors carry a code only.

### 8.2 Artifact read (`lib/knowledge/reader.ts`, D-25)

- `resolveHead(repo)`: `GET /repos/{o}/{r}/commits/{default_branch}`, cached per repository until 60 s have elapsed (expired at ≥ 60 s). A 404 or 422 here is `Upstream` (`HEAD_UNRESOLVED`), **not** `NotPresent` — a missing branch is an operator problem, not a missing artifact (DF-11).
- `readArtifact(repo, sha, path, capBytes)`: LRU lookup on `(repoId, sha, path)`. On a miss, `GET /repos/{o}/{r}/contents/{path}?ref={sha}` with `Accept: application/vnd.github.raw`, enforce `capBytes` while streaming, and insert when the size is ≤ cap and ≤ 64 MB total. A GitHub 404 or 422 is `NotPresent`; 401/403/429/5xx is `Upstream`. Caps are inclusive and in MiB (DF-13).
- `staleness(repo, headSha)`: last commit under `docs/field-guide/` (`commits?path=docs/field-guide&sha={headSha}&per_page=1`), then `compare/{guideSha}...{headSha}` → `ahead_by`. **Only `guideSha`, `committedAt` and `commitsBehind` are cached** per `(repoId, headSha)`; `ageDays` and `warning` are computed on every request from `committedAt` and the request time, so the 30-day warning appears even when HEAD does not move (DF-12).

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
    Resolving --> Ready
    Ready --> Ready: navigate within guide / graph interactions
    CredentialError --> Resolving: Retry
    UpstreamError --> Resolving: Retry
```

`CredentialError` and `UpstreamError` render the same retryable error UI with distinct codes. `NotPresent` names the expected path and links to the `repo-knowledge` instructions (FR-10).

### 8.5 Graph viewer logic (D-08, D-20, D-26)

- Build a graphology `Graph` (undirected, matching `directed: false`) from nodes and links. Drop links whose endpoints are missing and count them in the footer.
- **Default view.** With more than 1,500 nodes, collapse by `community`: one super-node per community, sized by member count, labelled by its highest-degree member; edges aggregated with a weight. Click (or Enter) expands a community in place. With 1,500 nodes or fewer, show the full graph.
- **Layout.** ForceAtlas2 in a web worker with a fixed iteration budget; stop on settle or after 3 s. Positions are cached in memory per `(repoId, sha)` for the session.
- **Filters.** `file_type` and `relation` multi-selects; INFERRED/AMBIGUOUS hidden by default, with a toggle (FR-18).
- **Search.** Case-insensitive prefix and substring match on `label`, first 20 results; selecting one focuses it.
- **Focus.** Highlight the node and its 1-hop neighbourhood and dim the rest. A side panel lists incoming and outgoing relations as text (the accessibility alternative), with a link `https://github.com/{full_name}/blob/{sha}/{source_file}#L{n}`.
- **Report.** `GRAPH_REPORT.md` is rendered as Markdown with raw HTML disabled and links forced to `rel="noopener noreferrer" target="_blank"`. Library choice is open (e.g. `react-markdown` without `rehype-raw`), exact-pinned.

### 8.6 Field guide frame (D-07, D-23)

- `<iframe src="/api/repositories/{id}/field-guide/{sha}/index.html" sandbox="allow-scripts allow-popups" referrerpolicy="no-referrer" title="Field guide for {full_name}">`.
- "Open full screen" is a plain link to the same URL with `target="_blank" rel="noopener noreferrer"`. The CSP `sandbox` directive keeps it sandboxed outside the frame.

## 9. Integration Details

| Integration         | Method                                                         | Failure handling                                                                 | Credential                       |
| ------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------- |
| GitHub REST         | `fetch` to `api.github.com`, `X-GitHub-Api-Version: 2022-11-28`, 10 s timeout per call | No automatic retry inside a request. The user retries from the error state. 429 surfaces `UPSTREAM_RATE_LIMITED`. | Installation token (D-24)        |
| AWS Secrets Manager | Existing AWS SDK credential chain (Fly OIDC → STS)             | Failure → `CredentialError`. Key cache keeps serving until its 1 h expiry.        | Role `panel-agentcore-invoke`    |
| graphify            | Not called by the panel. Used only by `graph.yml` in CI.       | Workflow fails visibly in Actions. No PR is opened.                              | none (`GRAPHIFY_BACKEND=none`)   |

**`graph.yml` (dev-tasks `templates/workflows/`, D-09, D-12, D-20).**
- **Triggers:** `schedule` weekly, `workflow_dispatch`, and `push` to the default branch with `paths-ignore` for `docs/**` and `**/*.md`.
- **Steps:**
  1. Check out the repository.
  2. `pipx install "graphifyy[sql]==0.9.120"`.
  3. Write `.graphifyignore` from the template if it is absent.
  4. `GRAPHIFY_BACKEND=none GRAPHIFY_QUERY_LOG_DISABLE=1 graphify extract . --code-only --no-viz`.
  5. `graphify cluster-only . --no-viz`.
  6. Copy `graphify-out/graph.json` and `GRAPH_REPORT.md` to `docs/graph/`.
  7. **Change check on `graph.json` only (DF-02):** compare the new file with the one in the default branch (`git diff --quiet HEAD -- docs/graph/graph.json`, after `git add --intent-to-add` so a first, untracked file counts as a change). `GRAPH_REPORT.md` and a newly written `.graphifyignore` travel in the same commit but never trigger a PR on their own (DF-05).
  8. On change, reset `chore/graph-refresh` to the default-branch HEAD, commit, force-push that branch (the workflow owns it), and open or update one PR titled `chore(graph): refresh dependency graph` (DF-04).
  9. If graphify produces no `graph.json` (e.g. no code files), log a notice and exit 0 without a PR (DF-04).
- **Determinism:** verified for the same pin and input (D-31), so an unchanged codebase yields an unchanged `graph.json` (DF-03).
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
- **Tabs (D-28).** A shared `components/Tabs.tsx`, extracted from the `CadencePicker` tablist pattern: `role="tablist"`, arrow-key navigation, `aria-selected`.
  - State lives in `?tab=guide|graph|activity` (default `guide`).
  - An unknown value falls back to `guide`.
- **Header strip per artifact tab:**
  - short SHA (linked to the commit)
  - commit date
  - on Field guide: the staleness label (`Updated {n} days ago · {m} commits behind`), with the warning token above the threshold
  - "Open full screen" (Field guide only)
- **Field guide.** The frame fills the content region; its height is the viewport minus the page chrome, and it scrolls internally.
- **Dependency graph.** Toolbar (search, filters, INFERRED toggle, "Expand all" disabled above 1,500), canvas, and a side panel (focused node, or the report when nothing is focused).
  - Keyboard: `/` focuses search; Tab moves through the toolbar and side panel; Enter on a search result focuses that node; Esc clears focus.
- **Agent activity.** `RunHistoryRow` list with `showAgentColumn` on, followed by the placeholder card "Workflow telemetry — not yet collected. Planned in a separate PRD." with no link until that PRD exists (FR-4, DF-17). The `not-present` state links the `repo-knowledge` skill in `llipe/dev-tasks` (FR-10). A repository with `is_enabled = false` but not archived renders normally: enablement governs agent invocation, not viewing (DF-24).
- **Empty and error states.** One `ArtifactState` component with variants `not-present`, `too-large`, `unsupported`, `malformed`, `error` (with Retry).
- **Width (AC-13, D-35).** At the panel's 1,024 px minimum width: tabs scroll horizontally inside their own container when they overflow, the graph side panel stays beside the canvas, and the frame takes the full content width. Nothing scrolls the page sideways. Phone widths are out of scope for the panel.
- **`/DESIGN.md` updates (Wave C, owned by `ux-engineer`):**
  - §5.x repository page layout
  - `Tabs` component
  - `ArtifactState` variants
  - staleness label (normal and warning)
  - graph tokens, dark values only (D-21):
    - `--graph-node-code`, `--graph-node-rationale`, `--graph-node-concept`, `--graph-node-other`
    - `--graph-edge-extracted`, `--graph-edge-inferred` (dashed), `--graph-edge-ambiguous` (dotted)
    - `--graph-focus`, `--graph-dim`

## 11. Performance & Scalability Approach

| Concern                    | Approach                                                                      | Target                                                    |
| -------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| GitHub calls               | HEAD cached 60 s; artifacts immutable per SHA in a 64 MB LRU; tokens cached (D-25) | ≈ 1 call per repository per minute in steady state |
| Large graph transfer       | 15 MB cap; route sets `Content-Encoding` via Next.js compression (gzip ratio ≈ 15:1 measured, D-18) | This repository ≈ 0.33 MB on the wire |
| Rendering                  | WebGL (sigma), community view above 1,500 nodes, worker layout (D-26)         | First interactive frame < 2 s for 5,500 nodes on a laptop |
| Bundle                     | sigma/graphology dynamically imported on the Graph tab only                   | No change to other pages' JS                              |
| Page time                  | Server-side HEAD and staleness in parallel (`Promise.all`)                    | p95 < 1 s cached, < 3 s cold (PRD §14)                    |
| Multiple Fly machines      | Per-process caches. SHA-keyed entries are immutable, HEAD may differ ≤ 60 s between machines (D-25) | Correct without coordination |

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

- **Fonts (DF-08).** `font-src` is `'self' https://fonts.gstatic.com`, so a guide's own `woff`/`woff2` files load (supersedes the D-23 font line, D-34).
- **Frame assets — capability URL (D-38, resolves D-33).** Spike TC-223-29 showed that requests from the opaque-origin frame carry no `SameSite=Lax` session cookie and that `CORP: same-origin` blocks them. Adopted design:
  - **Minting (server, page render):** `cap = exp + "." + base64url(HMAC-SHA256(K, repoId + "|" + sha + "|" + exp))`, `exp` = Unix seconds, now + 3,600. `K = HKDF-SHA256(ikm = SUPABASE_SERVICE_ROLE_KEY, salt = "", info = "field-guide-cap-v1", 32 bytes)`, computed once per process. No new secret; any Fly machine verifies any machine's capability.
  - **URL:** `/api/repositories/{id}/field-guide/{sha}/~cap.{cap}/{path}`. Relative links and assets inside the guide inherit the capability segment.
  - **Route:** strips the first segment when it starts with `~cap.`, then applies §6.1.1 to the remaining segments. Auth succeeds if (a) `getClaims()` returns a session, or (b) the capability parses, is unexpired (`exp > now`, `exp ≤ now + 3,600 + 60` to bound clock skew), and its MAC verifies with a constant-time compare for this exact `repoId` and `sha`. A capability segment that is present but invalid or expired → 401 `FG_CAPABILITY_INVALID`, even with a valid session. Neither → 401 `FG_UNAUTHORIZED`.
  - **Proxy matcher (refines D-22):** additionally skips only `^/api/repositories/[0-9a-f-]{36}/field-guide/[0-9a-f]{40}/~cap\.`; the route is then the gate. Every other `/api/**` path stays gated, and gate check 7 (D-37) still expects 401 for capability-less probes.
  - **Headers (refines D-23):** this route sends `Cross-Origin-Resource-Policy: cross-origin`; everything else in D-23 is unchanged (`Referrer-Policy: no-referrer` keeps the token out of outbound Referer headers).
  - **Fonts (D-39):** a 200 that was authorised by a capability and serves `.woff`, `.woff2`, `.ttf` or `.otf` also sends `Access-Control-Allow-Origin: *`. No other response sends any `Access-Control-Allow-*` header, and none ever sends `Access-Control-Allow-Credentials`.
  - **Full screen:** "Open full screen" points to the panel page `/repositories/{id}/field-guide/open?sha={sha}`, which requires a session, mints a fresh capability and redirects (303) to the capability URL. No raw capability URL is rendered for copying.
  - **Expiry while viewing:** once `exp` passes, further assets and navigations in the frame get 401. The tab shows a Reload control that re-renders the frame with a fresh capability.
  - **Logging:** the capability is never logged; log lines record `auth: "session" | "capability"` only.

## 13. Error Handling & Logging

- **User-facing:** tab states per §8.4, each with a stable code shown in small print for support.
- **Server logs:** one structured line per artifact fetch (`repoId`, `sha` short, path class (`guide` or `graph`), outcome code, bytes, cache hit). No token, PEM, ARN, or upstream body. This follows the allowlisted-error-logging rule of ADR-009.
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

The test plan and traceability matrix are `workstream/test-plan-prd-repo-knowledge-views-waves-a-b.md` and `workstream/traceability-matrix-prd-repo-knowledge-views-waves-a-b.md`.

| Layer      | Scope                                                                                                                                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 (unit)   | Path normaliser (table incl. encoded traversal); extension→type map; CSP header builder; schema validator (§5.1 valid, unsupported version, malformed); staleness thresholds (29/30/31 days, 99/100/101 commits); LRU byte accounting and eviction; matcher table (D-22); token-scope checker (exact, broader permissions, extra repository); community collapse; search ranking |
| 2 (component/route) | `app-token.ts` with a fake Secrets Manager client and an injected `fetch` (mint, cache hit, expiry refresh, scope failure discards the token); `reader.ts` (404 → NotPresent, 429/5xx → Upstream, over-cap → TooLarge, cache hit makes no fetch); field-guide route (401 with no session, 404/415/413 cases, headers present on errors); graph route envelopes; `Tabs`, `ArtifactState`, staleness label, `RepositoryTable` link (jsdom) |
| 2.5        | Not applicable: no new database objects (D-29).                                                                                                                                                                               |
| E2E        | Playwright with a local HTTP stub for `api.github.com` serving a fixture repository (riel-shaped guide with `internals.html` and two WebP screens; a 2,000-node `graph.json` to exercise the community view; a 200-node one for the full view). Scenarios: AC-1 to AC-8, AC-13; security-negative: traversal, `parent.document`, `document.cookie`, `fetch('/api/…')` from guide script, direct full-screen URL still sandboxed (CSP `sandbox`), no token string in any response |
| Release gate | Two assertions added (D-30): unauthenticated `…/field-guide/<sha>/index.html` → 401; unauthenticated `…/field-guide/<sha>/a.webp` → 401 |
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

New dependencies (exact-pinned at implementation, `pnpm audit` clean):
- `sigma`
- `graphology`
- `graphology-layout-forceatlas2`
- a Markdown renderer without raw HTML

No new server dependencies. The panel uses `node:crypto` and `fetch`.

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
| D-31 | graphify code-only output is byte-identical across clean runs (same pin and input)                                     |
| D-32 | Design Mode findings DF-01–DF-24 resolved as listed in the reconciliation summary                                      |
| D-33 | Frame-asset contingency (capability URL) — pending spike and confirmation                                              |
| D-35 | Repository page works at the panel's 1,024 px minimum; no 390 px requirement (PRD v1.4)                                |
| D-38 | Frame assets authorised by an HMAC capability URL; proxy exempts only that prefix; CORP cross-origin on this route   |
| D-34 | `font-src` adds `'self'` (supersedes the D-23 font line)                                                              |

WHAT-phase decisions D-01–D-17 are inherited from the PRD.

## Vocabulary

| Term               | Status in glossary | Bounded context | Definition (proposals only) | Forbidden synonyms (proposals only) |
| ------------------ | ------------------ | --------------- | --------------------------- | ----------------------------------- |
| Knowledge artifact | existing           | panel           |                             |                                     |
| Field guide        | existing           | panel           |                             |                                     |
| Dependency graph   | existing           | panel           |                             |                                     |
