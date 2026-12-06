# ADR-012: Field-guide capability URL and its one exemption from the proxy session gate

## Status

Accepted (implements decision D-38, confirmed by Llipe on 2026-12-02). Amended by D-39 (guide fonts, confirmed by Llipe on 2026-12-02): decision 5 and the font consequence. Amended by D-43 (narrows D-39 to `.woff` and `.woff2`, confirmed by Llipe on 2026-12-02; recorded here 2026-12-05): decision 5 and the font consequence, see [Amendment 2026-12-05](#amendment-2026-12-05-font-extensions-d-43).

> **Renumbered.** Written as ADR-011 on the repository-knowledge branch. `main` had already used ADR-011 (code-review selection on the Anthropic API), so it became ADR-012 when the branches merged (PR #549). The release-gate field-guide check this ADR calls check 7 is check 9 after the same merge: the Control Tower probes on `main` hold checks 7 and 8.

## Context

The panel shows a repository's field guide (`docs/field-guide/`, untrusted HTML written by the repository) inside `<iframe sandbox="allow-scripts allow-popups">`, and every response from the field-guide route carries a CSP `sandbox` directive (D-23). The frame therefore has an opaque origin.

[ADR-008](ADR-008-proxy-node-runtime-auth-chokepoint.md) makes `panel/proxy.ts` the single place where authorization is decided, and S-222 (D-22) made the proxy gate every `/api/**` path. The field-guide route also re-checks the session itself.

The S-223 spike (TC-223-29, Chromium 158) showed that this cannot serve a guide's own files. Subresource and link requests from the opaque-origin frame carry no `SameSite=Lax` session cookie, so the proxy answers 401, and `Cross-Origin-Resource-Policy: same-origin` blocks them even when no session is required. A sandboxed guide could load nothing but its first document.

## Decision

1. **Capability.** When the panel renders the guide, it mints a capability bound to one repository and one commit: `cap = exp + "." + base64url(HMAC-SHA256(K, repoId + "|" + sha + "|" + exp))`, where `exp` is now + 3,600 s and `K = HKDF-SHA256(ikm = SUPABASE_SERVICE_ROLE_KEY, salt = "", info = "field-guide-cap-v1", 32 bytes)`. The key is derived once per process, with `node:crypto` only. There is no new secret, so any Fly machine verifies any machine's capability. If the variable is missing, no capability is minted or accepted. There is no fallback key. Implementation: [`panel/lib/knowledge/capability.ts`](../../panel/lib/knowledge/capability.ts).
2. **URL.** `/api/repositories/{id}/field-guide/{sha}/~cap.{cap}/{path}`. Relative links and assets inside the guide inherit the segment.
3. **One proxy exemption.** The matcher in `proxy.ts` skips only paths that start with `/api/repositories/<36 of [0-9a-f-]>/field-guide/<40 lowercase hex>/~cap.`. For those paths the route is the gate. Every other `/api/**` path stays gated, including the capability-less field-guide paths that release-gate check 9 probes (check 7 when this ADR was written) ([ADR-007](ADR-007-auth-release-gate-replaces-privacy-gate.md)).
4. **Route auth.** The route strips a first `~cap.` segment before the path rules (spec §6.1.1). If the segment is present, the capability must verify (`exp > now`, `exp ≤ now + 3,660`, constant-time MAC compare for exactly that `repoId` and `sha`), or the answer is 401 `FG_CAPABILITY_INVALID`, even when a valid session is also present. Without the segment, the session must verify (401 `FG_UNAUTHORIZED`). The id, SHA, archived, path, extension and size checks run unchanged either way.
5. **Headers.** Capability URLs send `Cross-Origin-Resource-Policy: cross-origin`. Session URLs keep `same-origin`, and so does every response of the graph route. `Referrer-Policy: no-referrer` stays on every response, so the capability never leaves in a `Referer` header. **Fonts (D-39):** a 200 that a valid capability (not a session) authorised and that serves a `.woff`, `.woff2`, `.ttf` or `.otf` file also sends `Access-Control-Allow-Origin: *`. No other response sends any `Access-Control-Allow-*` header: not errors, not session-authorised responses, not other file types, not the graph route. None ever sends `Access-Control-Allow-Credentials`. `.ttf` and `.otf` are outside the extension allowlist today (415), so only `.woff` and `.woff2` reach that 200.
6. **Full screen.** "Open full screen" links to `/repositories/{id}/field-guide/open?sha=…`. That page requires a session, mints a fresh capability, and answers 303 to the capability URL. The panel never renders a raw capability URL for copying.
7. **Logging.** The capability is never logged. Log lines record `auth: "session" | "capability"` only.

## Alternatives Considered

- **Keep the session cookie as the only credential.** Rejected: the spike showed that it never reaches the frame's subresources.
- **Exempt the whole field-guide route from the proxy.** Rejected: that would drop layer 1 of D-22 for every guide file and leave the route as the only check on session paths too.
- **Add `allow-same-origin` to the sandbox.** Rejected: guide script would then run with the panel's origin, cookies and APIs (BR-3).
- **A new dedicated secret.** Rejected for now. It adds rotation and distribution work. Deriving the key with HKDF under a purpose-specific `info` keeps it separate from every other use of the service-role key.

## Consequences

- A capability is a bearer credential for one repository at one commit for up to 61 minutes. Anyone who holds the URL can read that guide in that window without signing in. The URL is never logged or shown, but it can appear in the viewer's own browser history and developer tools.
- Rotating `SUPABASE_SERVICE_ROLE_KEY` invalidates every open capability: open frames get 401 on their next request until the page is reloaded (runbook: `docs/runbooks/panel-deployment.md`).
- When the hour passes, the frame's next asset or navigation gets 401. The Field guide tab (S-226) offers Reload, which mints a fresh capability.
- Paths that match the exemption but do not route to the field-guide handler (for example an encoded `/%61pi/…` form) reach no handler and answer 404. Dot segments are normalised before matching, so `…/~cap.x/../…` paths are matched after normalisation and stay gated. The release gate and the E2E rows in `panel/tests/e2e/repository-wave-b.spec.ts` check these cases.
- A guide's own web fonts load (D-39). A font fetch is a CORS request, which from the opaque origin carries `Origin: null`, so the font response needs `Access-Control-Allow-Origin`. The wildcard is not a credentialed grant, so a session cookie never unlocks a read; another page can read a font only if it already holds the capability URL, which already lets it read the whole guide.

## Amendment 2026-12-05: font extensions (D-43)

D-39 named `.woff`, `.woff2`, `.ttf` and `.otf` for `Access-Control-Allow-Origin: *`. D-43 (confirmed by Llipe on 2026-12-02) narrows that list, and this amendment records the narrowing in the decision text. The original text of decision 5 and of the font consequence above is kept as written.

- **Decision 5, font extensions (amended).** The wildcard applies to a capability-authorised 200 that serves `.woff` or `.woff2` only. `.ttf` and `.otf` are not in the list. The D-23 allowlist answers them 415 `FG_TYPE` (pinned by RKV TC-226-27), so no `.ttf` or `.otf` response reaches a 200 and none carries the header. Implementation: `FIELD_GUIDE_FONT_EXTENSIONS = ["woff", "woff2"]` in [`panel/lib/knowledge/csp.ts`](../../panel/lib/knowledge/csp.ts).
- **Font consequence (amended).** The same narrowing applies: only `.woff` and `.woff2` 200s carry the wildcard. The rest of the consequence stands: a wildcard is not a credentialed grant, and no other response carries any `Access-Control-Allow-*` header.

## Related

- Decisions D-22, D-23, D-33 (resolved), D-34, D-37, D-38, D-39: [`workstream/decisions-repo-knowledge-views.md`](../../workstream/decisions-repo-knowledge-views.md)
- Spec §6.1, §6.1.1, §12, §12.1: [`workstream/specification-prd-repo-knowledge-views.md`](../../workstream/specification-prd-repo-knowledge-views.md)
- [ADR-007](ADR-007-auth-release-gate-replaces-privacy-gate.md), [ADR-008](ADR-008-proxy-node-runtime-auth-chokepoint.md)
