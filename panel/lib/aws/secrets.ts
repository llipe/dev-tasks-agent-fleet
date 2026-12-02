/**
 * Secrets Manager `GetSecretValue` for the panel (S-220 / #514, spec §8.1 step 2).
 *
 * The panel reads exactly one secret: the GitHub App private key, whose ARN is
 * `github_installations.private_key_secret_arn` (D-14). The panel ships no
 * Secrets Manager SDK client and S-220 adds no runtime dependency, so this
 * module sends one JSON-protocol request (`secretsmanager.GetSecretValue`),
 * signed with AWS Signature Version 4 over `fetch`. The signer is pinned to the
 * AWS SigV4 test suite and to the AWS SDK's own signer
 * (`tests/unit/aws-secrets.test.ts`).
 *
 * Credentials come from the existing provider (`lib/aws/credentials.ts`): Fly
 * OIDC → STS on Fly, the SDK chain locally. A provider failure propagates
 * unchanged, because it is already a typed `CredentialsUnavailableError`.
 *
 * Secrecy: the secret value is returned to the caller and nowhere else. A
 * failure is a `SecretReadError` whose message is a fixed string; it carries
 * only the ADR-009 fields (`name` = the AWS error type, `$metadata`), never the
 * AWS message (it can echo the ARN), the ARN, or the value.
 */

import "server-only";
import { createHash, createHmac } from "node:crypto";
import type { AwsCredentialIdentity, AwsCredentialIdentityProvider } from "@aws-sdk/types";
import { awsCredentials } from "./credentials";

export const SECRET_UNAVAILABLE = "SECRET_UNAVAILABLE" as const;

/** The panel's interface to Secrets Manager; tests inject a fake (D-29). */
export interface SecretReader {
  getSecretString(secretId: string): Promise<string>;
}

/** Bounded charset shared with `describeAwsError` (ADR-009). */
const SAFE = /^[A-Za-z0-9_.:-]{1,100}$/;

/**
 * `GetSecretValue` failed. `name` is the AWS error type when it is safe to log
 * (e.g. `AccessDeniedException`), `"TimeoutError"`, `"NetworkError"`,
 * `"SecretStringMissing"`, or `"SecretReadError"` when the AWS type is absent or
 * unsafe (which `describeAwsError` logs as `unknown`); `$metadata` mirrors the
 * SDK shape so `describeAwsError` reads it unchanged.
 */
export class SecretReadError extends Error {
  readonly code = SECRET_UNAVAILABLE;
  readonly $metadata: { httpStatusCode?: number; requestId?: string };

  constructor(name: string, metadata: { httpStatusCode?: number; requestId?: string } = {}) {
    super("Secrets Manager GetSecretValue failed.");
    this.name = name;
    this.$metadata = metadata;
  }
}

// ------------------------------------------------------------------ SigV4

export interface SignInput {
  method: string;
  host: string;
  path: string;
  /** Extra headers to sign, lower-case names. `host` and `x-amz-date` are added. */
  headers: Record<string, string>;
  body: string;
  region: string;
  service: string;
  credentials: Pick<AwsCredentialIdentity, "accessKeyId" | "secretAccessKey" | "sessionToken">;
  date: Date;
}

function sha256Hex(data: string): string {
  return createHash("sha256").update(data, "utf8").digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

/**
 * Signs a request with SigV4 (header form, no query string) and returns the
 * full header set to send: the input headers plus `host`, `x-amz-date`,
 * `x-amz-security-token` (when the credentials carry one) and `authorization`.
 * The path must already be URI-encoded; the panel only signs `/`.
 */
export function signAwsRequestV4(input: SignInput): Record<string, string> {
  const amzDate = input.date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers)) headers[k.toLowerCase()] = v;
  headers.host = input.host;
  headers["x-amz-date"] = amzDate;
  if (input.credentials.sessionToken) {
    headers["x-amz-security-token"] = input.credentials.sessionToken;
  }

  const names = Object.keys(headers).sort();
  const canonicalHeaders = names
    .map((n) => `${n}:${headers[n].trim().replace(/\s+/g, " ")}\n`)
    .join("");
  const signedHeaders = names.join(";");
  const canonicalRequest = [
    input.method.toUpperCase(),
    input.path,
    "",
    canonicalHeaders,
    signedHeaders,
    sha256Hex(input.body),
  ].join("\n");

  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${input.credentials.secretAccessKey}`, day);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, input.service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return headers;
}

// ----------------------------------------------------------------- reader

export interface SecretsManagerReaderOptions {
  fetch?: typeof fetch;
  credentials?: AwsCredentialIdentityProvider;
  now?: () => number;
  /** Per-call timeout; 10 s by default, like every panel upstream call (§9). */
  timeoutMs?: number;
}

/** The region in a Secrets Manager ARN, else the process default. */
function regionFor(secretId: string): string {
  const m = /^arn:aws[a-z-]*:secretsmanager:([a-z0-9-]+):/.exec(secretId);
  return m?.[1] ?? process.env.AWS_REGION ?? "us-east-1";
}

/** `com.amazon.coral.service#AccessDeniedException` → `AccessDeniedException`. */
function awsErrorName(type: unknown): string {
  if (typeof type !== "string") return "SecretReadError";
  const name = type.includes("#") ? type.slice(type.lastIndexOf("#") + 1) : type;
  return SAFE.test(name) ? name : "SecretReadError";
}

export function createSecretsManagerReader(opts: SecretsManagerReaderOptions = {}): SecretReader {
  const doFetch = opts.fetch ?? fetch;
  const provider = opts.credentials ?? awsCredentials;
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? 10_000;

  return {
    async getSecretString(secretId: string): Promise<string> {
      const credentials = await provider();
      const region = regionFor(secretId);
      const host = `secretsmanager.${region}.amazonaws.com`;
      const body = JSON.stringify({ SecretId: secretId });
      const headers = signAwsRequestV4({
        method: "POST",
        host,
        path: "/",
        headers: {
          "content-type": "application/x-amz-json-1.1",
          "x-amz-target": "secretsmanager.GetSecretValue",
        },
        body,
        region,
        service: "secretsmanager",
        credentials,
        date: new Date(now()),
      });
      // `fetch` sets Host itself; sending it is harmless but forbidden in some runtimes.
      delete headers.host;

      const signal = AbortSignal.timeout(timeoutMs);
      let res: Response;
      let parsed: Record<string, unknown>;
      try {
        res = await doFetch(`https://${host}/`, {
          method: "POST",
          headers,
          body,
          redirect: "manual",
          signal,
        });
        parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      } catch {
        throw new SecretReadError(signal.aborted ? "TimeoutError" : "NetworkError");
      }

      const rawRequestId = res.headers.get("x-amzn-requestid") ?? undefined;
      const requestId = rawRequestId && SAFE.test(rawRequestId) ? rawRequestId : undefined;
      if (!res.ok) {
        throw new SecretReadError(awsErrorName(parsed?.__type), {
          httpStatusCode: res.status,
          requestId,
        });
      }
      const value = parsed?.SecretString;
      if (typeof value !== "string" || value === "") {
        throw new SecretReadError("SecretStringMissing", { httpStatusCode: res.status, requestId });
      }
      return value;
    },
  };
}
