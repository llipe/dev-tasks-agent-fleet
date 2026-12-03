/**
 * Error taxonomy for the panel's GitHub read path (spec §8.1, §8.4, §13).
 *
 * Three classes map onto the artifact state machine:
 *
 *   CredentialError  — the panel could not obtain a usable credential: no
 *                      installation row, a null key ARN, an unreadable or
 *                      unparseable key, or GitHub refusing the mint
 *                      (401/403/404 → TOKEN_MINT_DENIED, 422 → TOKEN_MINT_INVALID).
 *   TokenScopeError  — GitHub granted more than the panel asked for. The token
 *                      is discarded. This means the App's grants changed, so it
 *                      is logged at `error` level (§13).
 *   UpstreamError    — GitHub answered with a transient failure: 5xx, a
 *                      timeout, a network error, or a rate limit (RF-07);
 *                      on a read (S-221) also 401/403, an unresolvable HEAD
 *                      (`HEAD_UNRESOLVED`) or a malformed answer.
 *
 * `CredentialError` and `UpstreamError` render the same retryable error UI with
 * distinct codes (§8.4).
 *
 * Every error carries a stable code only (ADR-009). None carries a token, a
 * JWT, a PEM, a secret ARN, an installation id, an upstream body, or a wrapped
 * underlying error: the message is the code, and the only extra field is the
 * upstream HTTP status, a number.
 */

/** Codes for a failure to obtain a usable credential. */
export type CredentialErrorCode =
  | "INSTALLATION_NOT_FOUND"
  | "INSTALLATION_INVALID"
  | "INSTALLATION_KEY_MISSING"
  | "INSTALLATION_KEY_UNAVAILABLE"
  | "INSTALLATION_KEY_INVALID"
  | "REPOSITORY_NAME_INVALID"
  | "TOKEN_MINT_DENIED"
  | "TOKEN_MINT_INVALID";

/** Codes for a transient GitHub failure. Later stories add their own. */
export type UpstreamErrorCode =
  | "TOKEN_MINT_UPSTREAM"
  | "TOKEN_MINT_RATE_LIMITED"
  | "TOKEN_MINT_NETWORK"
  | "TOKEN_MINT_TIMEOUT"
  | "TOKEN_MINT_MALFORMED"
  // Reads (S-221, spec §8.2, §9). 401/403 on a read are upstream failures, not
  // credential failures: the token was minted, GitHub refused the read.
  | "HEAD_UNRESOLVED"
  // The pinned commit's lookup (S-224, `GET /commits/{sha}`) answered 404/422.
  | "COMMIT_UNRESOLVED"
  | "UPSTREAM_UNAUTHORIZED"
  | "UPSTREAM_FORBIDDEN"
  | "UPSTREAM_RATE_LIMITED"
  | "UPSTREAM_SERVER"
  | "UPSTREAM_STATUS"
  | "UPSTREAM_TIMEOUT"
  | "UPSTREAM_NETWORK"
  | "UPSTREAM_MALFORMED";

export const TOKEN_SCOPE_REJECTED = "TOKEN_SCOPE_REJECTED" as const;

export class CredentialError extends Error {
  readonly code: CredentialErrorCode;
  /** The upstream HTTP status when GitHub refused the mint. */
  readonly status: number | undefined;

  constructor(code: CredentialErrorCode, status?: number) {
    super(code);
    this.name = "CredentialError";
    this.code = code;
    this.status = status;
  }
}

export class TokenScopeError extends Error {
  readonly code = TOKEN_SCOPE_REJECTED;

  constructor() {
    super(TOKEN_SCOPE_REJECTED);
    this.name = "TokenScopeError";
  }
}

export class UpstreamError extends Error {
  readonly code: UpstreamErrorCode;
  /** The upstream HTTP status, when GitHub answered at all. */
  readonly status: number | undefined;

  constructor(code: UpstreamErrorCode, status?: number) {
    super(code);
    this.name = "UpstreamError";
    this.code = code;
    this.status = status;
  }
}
