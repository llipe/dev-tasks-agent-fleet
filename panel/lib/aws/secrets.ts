/**
 * Secrets Manager `GetSecretValue` for the panel (S-220 / #514, spec §8.1 step 2).
 *
 * The panel reads exactly one secret: the GitHub App private key, whose ARN is
 * `github_installations.private_key_secret_arn` (D-14). It uses the AWS SDK
 * `SecretsManagerClient` with the panel's single credential provider
 * (`lib/aws/credentials.ts`: Fly OIDC → STS on Fly, the SDK chain locally), in
 * the region named by the ARN. The client is injectable (`clientFactory`) so
 * tests mock the SDK at the client boundary, as `ses.ts` and `invoke.ts` do.
 *
 * A credential-provider failure propagates unchanged, because it is already a
 * typed `CredentialsUnavailableError`.
 *
 * Secrecy (ADR-009): the secret value is returned to the caller and nowhere
 * else. Any other failure is a `SecretReadError` whose message is a fixed
 * string and which carries only the AWS error type (`name`) and `$metadata`.
 * The AWS message (it can echo the ARN), the ARN, the value and the original
 * error are never kept on it. This module never logs.
 */

import "server-only";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { awsCredentials } from "./credentials";
import { CredentialsUnavailableError } from "./errors";

export const SECRET_UNAVAILABLE = "SECRET_UNAVAILABLE" as const;

/** The panel's interface to Secrets Manager; tests inject a fake (D-29). */
export interface SecretReader {
  getSecretString(secretId: string): Promise<string>;
}

/** Bounded charset shared with `describeAwsError` (ADR-009). */
const SAFE = /^[A-Za-z0-9_.:-]{1,100}$/;

interface SafeMetadata {
  httpStatusCode?: number;
  requestId?: string;
}

/**
 * `GetSecretValue` failed. `name` is the AWS error type when it is safe to log
 * (e.g. `AccessDeniedException`, `ResourceNotFoundException`,
 * `ThrottlingException`), `"TimeoutError"`, `"SecretStringMissing"`, or
 * `"SecretReadError"` for a transport failure or an unsafe type (which
 * `describeAwsError` logs as `unknown`). `$metadata` mirrors the SDK shape so
 * `describeAwsError` reads it unchanged.
 */
export class SecretReadError extends Error {
  readonly code = SECRET_UNAVAILABLE;
  readonly $metadata: SafeMetadata;

  constructor(name: string, metadata: SafeMetadata = {}) {
    super("Secrets Manager GetSecretValue failed.");
    this.name = name;
    this.$metadata = metadata;
  }
}

/** The client surface this module uses; tests supply a `{ send }` stub. */
export type SecretsManagerSend = Pick<SecretsManagerClient, "send">;

export interface SecretsManagerReaderOptions {
  /** Builds a client for a region. Defaults to the SDK client with `awsCredentials`. */
  clientFactory?: (region: string) => SecretsManagerSend;
  /** Per-call timeout; 10 s by default, like every panel upstream call (§9). */
  timeoutMs?: number;
}

/** The region in a Secrets Manager ARN, else the process default. */
function regionFor(secretId: string): string {
  const m = /^arn:aws[a-z-]*:secretsmanager:([a-z0-9-]+):/.exec(secretId);
  return m?.[1] ?? process.env.AWS_REGION ?? "us-east-1";
}

/** Copy only the allowlisted `$metadata` fields of an SDK error. */
function safeMetadata(err: unknown): SafeMetadata | null {
  const meta = (err as { $metadata?: unknown } | null)?.$metadata;
  if (typeof meta !== "object" || meta === null) return null;
  const { httpStatusCode, requestId } = meta as Record<string, unknown>;
  const out: SafeMetadata = {};
  if (typeof httpStatusCode === "number" && Number.isInteger(httpStatusCode)) {
    out.httpStatusCode = httpStatusCode;
  }
  if (typeof requestId === "string" && SAFE.test(requestId)) out.requestId = requestId;
  return out;
}

function defaultClientFactory(region: string): SecretsManagerSend {
  return new SecretsManagerClient({ region, credentials: awsCredentials });
}

export function createSecretsManagerReader(opts: SecretsManagerReaderOptions = {}): SecretReader {
  const clientFactory = opts.clientFactory ?? defaultClientFactory;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const clients = new Map<string, SecretsManagerSend>();

  function clientFor(region: string): SecretsManagerSend {
    let client = clients.get(region);
    if (!client) {
      client = clientFactory(region);
      clients.set(region, client);
    }
    return client;
  }

  return {
    async getSecretString(secretId: string): Promise<string> {
      const client = clientFor(regionFor(secretId));
      const signal = AbortSignal.timeout(timeoutMs);
      let output: { SecretString?: string; $metadata?: unknown };
      try {
        output = await client.send(new GetSecretValueCommand({ SecretId: secretId }), {
          abortSignal: signal,
        });
      } catch (err) {
        if (err instanceof CredentialsUnavailableError) throw err;
        if (signal.aborted) throw new SecretReadError("TimeoutError");
        const meta = safeMetadata(err);
        const name = (err as { name?: unknown } | null)?.name;
        // Only an AWS service error (it has `$metadata`) names its type.
        const safeName = meta && typeof name === "string" && SAFE.test(name) ? name : null;
        throw new SecretReadError(safeName ?? "SecretReadError", meta ?? {});
      }
      const value = output.SecretString;
      if (typeof value !== "string" || value === "") {
        throw new SecretReadError("SecretStringMissing", safeMetadata(output) ?? {});
      }
      return value;
    },
  };
}
