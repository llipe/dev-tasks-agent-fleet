import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GetSecretValueCommand,
  ResourceNotFoundException,
  SecretsManagerServiceException,
} from "@aws-sdk/client-secrets-manager";
import {
  createSecretsManagerReader,
  SecretReadError,
  type SecretsManagerSend,
} from "@/lib/aws/secrets";
import { describeAwsError, formatAwsErrorSuffix } from "@/lib/aws/aws-error";
import { CredentialsUnavailableError } from "@/lib/aws/errors";
import { captureLogs, type LogCapture } from "../helpers/log-capture";

// S-220 (#514) — the panel's GetSecretValue path for the GitHub App key.
//
// `lib/aws/secrets.ts` wraps the AWS SDK `SecretsManagerClient` behind the
// `SecretReader` interface. Like `ses.test.ts` and `invoke.test.ts`, the SDK is
// mocked at the client boundary: an injected `clientFactory` returns a
// `{ send }` stub, so no network and no credentials are involved.
//
// ADR-009: a failure is a `SecretReadError` carrying only the AWS error type
// (`name`) and `$metadata`. The AWS message (which can echo the ARN), the ARN
// and the secret value never reach the error or a log line.

const ARN =
  "arn:aws:secretsmanager:us-east-1:000000000000:secret:test/GITHUB_APP_PRIVATE_KEY-AbCdEf";
const PEM_SENTINEL =
  "-----BEGIN RSA PRIVATE KEY-----\nMIIfakeSENTINEL\n-----END RSA PRIVATE KEY-----";
const AWS_MESSAGE = `User arn:aws:sts::000000000000:assumed-role/x is not authorized on ${ARN}`;

let logs: LogCapture;
beforeEach(() => {
  logs = captureLogs();
});
afterEach(() => {
  // Nothing in this module logs; if it ever starts to, no secret material may appear.
  const all = logs.all();
  expect(all).not.toContain(ARN);
  expect(all).not.toContain("MIIfakeSENTINEL");
  expect(all).not.toContain("not authorized");
  logs.restore();
});

function harness(send: ReturnType<typeof vi.fn>) {
  const regions: string[] = [];
  const reader = createSecretsManagerReader({
    clientFactory: (region) => {
      regions.push(region);
      return { send };
    },
  });
  return { reader, regions };
}

async function rejection(p: Promise<unknown>): Promise<SecretReadError> {
  try {
    await p;
  } catch (err) {
    return err as SecretReadError;
  }
  throw new Error("expected a rejection");
}

function serviceError(name: string, status: number): SecretsManagerServiceException {
  return new SecretsManagerServiceException({
    name,
    $fault: status >= 500 ? "server" : "client",
    message: AWS_MESSAGE,
    $metadata: { httpStatusCode: status, requestId: "0f6e9a1c-1111-2222-3333-444455556666" },
  });
}

/** Every surface of an error that a log line or response could expose. */
function surfaces(err: Error): string {
  const cause = (err as { cause?: unknown }).cause;
  return [
    err.message,
    err.stack ?? "",
    String(cause ?? ""),
    JSON.stringify(err),
    formatAwsErrorSuffix(describeAwsError(err)),
  ].join("\n");
}

function expectNoLeak(err: SecretReadError): void {
  const s = surfaces(err);
  expect(s).not.toContain(ARN);
  expect(s).not.toContain("MIIfakeSENTINEL");
  expect(s).not.toContain("not authorized");
  expect((err as { cause?: unknown }).cause).toBeUndefined();
}

describe("createSecretsManagerReader (SDK mocked at the client boundary)", () => {
  it("sends one GetSecretValueCommand for the ARN, in the ARN's region, and returns SecretString", async () => {
    const send = vi.fn().mockResolvedValue({ ARN, SecretString: PEM_SENTINEL });
    const { reader, regions } = harness(send);
    await expect(reader.getSecretString(ARN)).resolves.toBe(PEM_SENTINEL);
    expect(send).toHaveBeenCalledTimes(1);
    const cmd = send.mock.calls[0]![0];
    expect(cmd).toBeInstanceOf(GetSecretValueCommand);
    expect((cmd as GetSecretValueCommand).input).toEqual({ SecretId: ARN });
    expect(regions).toEqual(["us-east-1"]);
  });

  it("uses the region named in the ARN, not the process default", async () => {
    const send = vi.fn().mockResolvedValue({ SecretString: "x" });
    const { reader, regions } = harness(send);
    await reader.getSecretString(ARN.replace("us-east-1", "eu-west-2"));
    expect(regions).toEqual(["eu-west-2"]);
  });

  it("falls back to AWS_REGION for a non-ARN secret id", async () => {
    vi.stubEnv("AWS_REGION", "ap-southeast-2");
    try {
      const send = vi.fn().mockResolvedValue({ SecretString: "x" });
      const { reader, regions } = harness(send);
      await reader.getSecretString("plain-name");
      expect(regions).toEqual(["ap-southeast-2"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each<[string, Record<string, unknown>]>([
    ["no SecretString (binary secret)", { SecretBinary: new Uint8Array([1, 2]) }],
    ["empty SecretString", { SecretString: "" }],
  ])("%s is a SecretReadError SecretStringMissing", async (_l, output) => {
    const send = vi.fn().mockResolvedValue({ ARN, ...output, $metadata: { httpStatusCode: 200 } });
    const err = await rejection(harness(send).reader.getSecretString(ARN));
    expect(err).toBeInstanceOf(SecretReadError);
    expect(err.code).toBe("SECRET_UNAVAILABLE");
    expect(err.name).toBe("SecretStringMissing");
    expectNoLeak(err);
  });

  it("AccessDeniedException keeps the type and $metadata only (ADR-009)", async () => {
    const send = vi.fn().mockRejectedValue(serviceError("AccessDeniedException", 400));
    const err = await rejection(harness(send).reader.getSecretString(ARN));
    expect(err).toBeInstanceOf(SecretReadError);
    expect(describeAwsError(err)).toEqual({
      aws_error: "AccessDeniedException",
      http: 400,
      request_id: "0f6e9a1c-1111-2222-3333-444455556666",
    });
    expectNoLeak(err);
  });

  it("ResourceNotFoundException (the SDK's modeled class) maps the same way", async () => {
    const send = vi.fn().mockRejectedValue(
      new ResourceNotFoundException({
        message: `Secrets Manager can't find the specified secret ${ARN}`,
        $metadata: { httpStatusCode: 400, requestId: "req-2" },
      }),
    );
    const err = await rejection(harness(send).reader.getSecretString(ARN));
    expect(describeAwsError(err)).toEqual({
      aws_error: "ResourceNotFoundException",
      http: 400,
      request_id: "req-2",
    });
    expectNoLeak(err);
  });

  it("ThrottlingException maps the same way", async () => {
    const send = vi.fn().mockRejectedValue(serviceError("ThrottlingException", 400));
    const err = await rejection(harness(send).reader.getSecretString(ARN));
    expect(describeAwsError(err).aws_error).toBe("ThrottlingException");
    expectNoLeak(err);
  });

  it("an out-of-charset error name collapses to unknown", async () => {
    const send = vi.fn().mockRejectedValue(serviceError("Bad Name\nwith newline", 400));
    const err = await rejection(harness(send).reader.getSecretString(ARN));
    expect(describeAwsError(err).aws_error).toBe("unknown");
    expectNoLeak(err);
  });

  it("a transport error (no $metadata) is a SecretReadError with no message carried", async () => {
    const send = vi.fn().mockRejectedValue(new TypeError(`fetch failed for ${ARN}`));
    const err = await rejection(harness(send).reader.getSecretString(ARN));
    expect(err).toBeInstanceOf(SecretReadError);
    expect(describeAwsError(err).aws_error).toBe("unknown");
    expectNoLeak(err);
  });

  it("a timeout aborts the send and is a SecretReadError TimeoutError", async () => {
    const send = vi.fn(
      (_cmd: unknown, opts?: { abortSignal?: AbortSignal }) =>
        new Promise((_res, rej) => {
          opts?.abortSignal?.addEventListener("abort", () => rej(new Error("aborted")), {
            once: true,
          });
        }),
    );
    const reader = createSecretsManagerReader({
      clientFactory: () => ({ send }) as unknown as SecretsManagerSend,
      timeoutMs: 20,
    });
    const err = await rejection(reader.getSecretString(ARN));
    expect(err).toBeInstanceOf(SecretReadError);
    expect(err.name).toBe("TimeoutError");
  });

  it("a credential-provider failure propagates unchanged (already a typed credential error)", async () => {
    const boom = new CredentialsUnavailableError("AssumeRoleWithWebIdentity failed.");
    const send = vi.fn().mockRejectedValue(boom);
    await expect(harness(send).reader.getSecretString(ARN)).rejects.toBe(boom);
  });
});
