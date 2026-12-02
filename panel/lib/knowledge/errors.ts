/**
 * Artifact outcomes that are not GitHub failures (spec §8.4; FR-10).
 *
 *   NotPresentError — the artifact is not in the repository at that commit:
 *                     GitHub answered 404 or 422 to the contents read, the
 *                     guide folder has no commit, or the request named a path
 *                     or SHA that can never exist (refused before any I/O).
 *   TooLargeError   — the body is over the caller's cap (inclusive, MiB).
 *
 * GitHub and credential failures stay `UpstreamError` / `CredentialError` /
 * `TokenScopeError` from `lib/github/errors.ts`. Like those, these errors carry
 * a code and numbers only: never a path, a token or an upstream body.
 */

export const NOT_PRESENT = "NOT_PRESENT" as const;
export const TOO_LARGE = "TOO_LARGE" as const;

export class NotPresentError extends Error {
  readonly code = NOT_PRESENT;

  constructor() {
    super(NOT_PRESENT);
    this.name = "NotPresentError";
  }
}

export class TooLargeError extends Error {
  readonly code = TOO_LARGE;
  /** Bytes known when the read stopped: the `Content-Length`, or the count streamed so far (> cap). */
  readonly bytes: number;
  readonly capBytes: number;

  constructor(bytes: number, capBytes: number) {
    super(TOO_LARGE);
    this.name = "TooLargeError";
    this.bytes = bytes;
    this.capBytes = capBytes;
  }
}
