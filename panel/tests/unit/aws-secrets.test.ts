import { describe, expect, it } from "vitest";
import { createSecretsManagerReader, SecretReadError, signAwsRequestV4 } from "@/lib/aws/secrets";
import { describeAwsError } from "@/lib/aws/aws-error";
import { createGithubFake, hangUntilAborted, jsonResponse } from "../helpers/github-fake";

// S-220 (#514) — the panel's GetSecretValue path for the GitHub App key.
//
// The panel ships no Secrets Manager SDK client, and S-220 adds no runtime
// dependency, so `lib/aws/secrets.ts` signs one JSON-protocol request with
// SigV4 over `fetch`, using the existing credential provider
// (`lib/aws/credentials.ts`). These tests pin the signer to two independent
// vectors and the reader to the Secrets Manager wire contract. No network.

const AKID = "AKIDEXAMPLE";
const SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
const ARN =
  "arn:aws:secretsmanager:us-east-1:000000000000:secret:test/GITHUB_APP_PRIVATE_KEY-AbCdEf";
const PEM_SENTINEL = "-----BEGIN RSA PRIVATE KEY-----\nMIIfake\n-----END RSA PRIVATE KEY-----";
const SESSION = "SESSIONTOKEN";
const NOW = Date.parse("2026-12-01T12:00:00Z");

async function rejection(p: Promise<unknown>): Promise<SecretReadError> {
  try {
    await p;
  } catch (err) {
    return err as SecretReadError;
  }
  throw new Error("expected a rejection");
}

describe("signAwsRequestV4", () => {
  it("matches the AWS SigV4 test suite vector get-vanilla", () => {
    const headers = signAwsRequestV4({
      method: "GET",
      host: "example.amazonaws.com",
      path: "/",
      headers: {},
      body: "",
      region: "us-east-1",
      service: "service",
      credentials: { accessKeyId: AKID, secretAccessKey: SECRET },
      date: new Date("2015-08-30T12:36:00Z"),
    });
    expect(headers["x-amz-date"]).toBe("20150830T123600Z");
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, " +
        "SignedHeaders=host;x-amz-date, " +
        "Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });

  it("matches the AWS SDK signer (@smithy/signature-v4 5.7.3) for the exact GetSecretValue request", () => {
    const headers = signAwsRequestV4({
      method: "POST",
      host: "secretsmanager.us-east-1.amazonaws.com",
      path: "/",
      headers: {
        "content-type": "application/x-amz-json-1.1",
        "x-amz-target": "secretsmanager.GetSecretValue",
      },
      body: JSON.stringify({ SecretId: ARN }),
      region: "us-east-1",
      service: "secretsmanager",
      credentials: { accessKeyId: AKID, secretAccessKey: SECRET, sessionToken: SESSION },
      date: new Date(NOW),
    });
    expect(headers["x-amz-security-token"]).toBe(SESSION);
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261201/us-east-1/secretsmanager/aws4_request, " +
        "SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target, " +
        "Signature=a542d42065878edea367932cae84d266b9290df0d055a3678653ec5d422a65a5",
    );
  });
});

describe("createSecretsManagerReader", () => {
  function reader(opts: { timeoutMs?: number } = {}) {
    const fake = createGithubFake();
    let credentialCalls = 0;
    const r = createSecretsManagerReader({
      fetch: fake.fetch,
      credentials: async () => {
        credentialCalls += 1;
        return { accessKeyId: AKID, secretAccessKey: SECRET, sessionToken: SESSION };
      },
      now: () => NOW,
      timeoutMs: opts.timeoutMs,
    });
    return { r, fake, credentialCalls: () => credentialCalls };
  }

  it("POSTs a signed GetSecretValue to the ARN's region and returns SecretString", async () => {
    const { r, fake, credentialCalls } = reader();
    fake.on("POST", /secretsmanager\.us-east-1\.amazonaws\.com\/$/, async () =>
      jsonResponse(200, { ARN, Name: "test/GITHUB_APP_PRIVATE_KEY", SecretString: PEM_SENTINEL }),
    );
    await expect(r.getSecretString(ARN)).resolves.toBe(PEM_SENTINEL);
    expect(credentialCalls()).toBe(1);
    const call = fake.calls[0];
    expect(call.url).toBe("https://secretsmanager.us-east-1.amazonaws.com/");
    expect(call.body).toBe(JSON.stringify({ SecretId: ARN }));
    expect(call.headers["content-type"]).toBe("application/x-amz-json-1.1");
    expect(call.headers["x-amz-target"]).toBe("secretsmanager.GetSecretValue");
    expect(call.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261201\/us-east-1\/secretsmanager\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target, Signature=[0-9a-f]{64}$/,
    );
    expect(call.redirect).toBe("manual");
  });

  it("uses the region named in the ARN, not the process default", async () => {
    const { r, fake } = reader();
    const euArn = ARN.replace("us-east-1", "eu-west-2");
    fake.on("POST", /secretsmanager\.eu-west-2\.amazonaws\.com\/$/, async () =>
      jsonResponse(200, { SecretString: "x" }),
    );
    await expect(r.getSecretString(euArn)).resolves.toBe("x");
  });

  it("an AWS error becomes a SecretReadError with ADR-009 fields and no message, ARN or value", async () => {
    const { r, fake } = reader();
    fake.on("POST", /amazonaws\.com\/$/, async () =>
      jsonResponse(
        400,
        {
          __type: "com.amazon.coral.service#AccessDeniedException",
          message: `User is not authorized on ${ARN}`,
        },
        { "x-amzn-requestid": "0f6e9a1c-1111-2222-3333-444455556666" },
      ),
    );
    const err = await rejection(r.getSecretString(ARN));
    expect(err).toBeInstanceOf(SecretReadError);
    expect(err.code).toBe("SECRET_UNAVAILABLE");
    expect(describeAwsError(err)).toEqual({
      aws_error: "AccessDeniedException",
      http: 400,
      request_id: "0f6e9a1c-1111-2222-3333-444455556666",
    });
    const surfaces = `${err.message}\n${err.stack}\n${JSON.stringify(err)}`;
    expect(surfaces).not.toContain(ARN);
    expect(surfaces).not.toContain("not authorized");
  });

  it("an out-of-charset __type collapses rather than reaching a log line", async () => {
    const { r, fake } = reader();
    fake.on("POST", /amazonaws\.com\/$/, async () =>
      jsonResponse(400, { __type: "Bad Type\nwith newline" }),
    );
    const err = await rejection(r.getSecretString(ARN));
    expect(describeAwsError(err).aws_error).toBe("unknown");
  });

  it.each([
    ["no SecretString (binary secret)", { SecretBinary: "AAAA" }],
    ["empty SecretString", { SecretString: "" }],
  ])("%s is a SecretReadError", async (_l, body) => {
    const { r, fake } = reader();
    fake.on("POST", /amazonaws\.com\/$/, async () => jsonResponse(200, body));
    await expect(r.getSecretString(ARN)).rejects.toBeInstanceOf(SecretReadError);
  });

  it("a network error or a timeout is a SecretReadError", async () => {
    const { r, fake } = reader({ timeoutMs: 20 });
    fake.on("POST", /amazonaws\.com\/$/, async () => {
      throw new TypeError("fetch failed");
    });
    await expect(r.getSecretString(ARN)).rejects.toBeInstanceOf(SecretReadError);
    fake.on("POST", /amazonaws\.com\/$/, hangUntilAborted());
    const err = await rejection(r.getSecretString(ARN));
    expect(err).toBeInstanceOf(SecretReadError);
    expect(err.name).toBe("TimeoutError");
  });

  it("a credential-provider failure propagates unchanged (it is already a typed credential error)", async () => {
    const fake = createGithubFake();
    const boom = new Error("no creds");
    const r = createSecretsManagerReader({
      fetch: fake.fetch,
      credentials: async () => {
        throw boom;
      },
      now: () => NOW,
    });
    await expect(r.getSecretString(ARN)).rejects.toBe(boom);
    expect(fake.calls).toHaveLength(0);
  });
});
