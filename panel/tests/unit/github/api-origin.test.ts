import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GITHUB_API_ORIGIN,
  GITHUB_API_ORIGIN_ENV,
  createAppTokenProvider,
  githubApiOrigin,
  loopbackApiOrigin,
} from "@/lib/github/app-token";
import { createGithubClient } from "@/lib/github/client";
import { createGithubFake, jsonResponse } from "../../helpers/github-fake";
import { createSecretsFake } from "../../helpers/secrets-fake";

// S-229 (#523), task 4.0a — the loopback-only GitHub API origin override (D-44,
// DF-35, TC-229-28). The E2E suite points the panel at a local GitHub stub by
// setting GITHUB_API_LOOPBACK_ORIGIN. Only `http://127.0.0.1[:port]` and
// `http://localhost[:port]` are honoured; anything else is ignored and every
// call goes to https://api.github.com, so configuration can never send the App
// JWT or an installation token to another host.

afterEach(() => {
  vi.unstubAllEnvs();
});

const ACCEPTED = [
  "http://127.0.0.1",
  "http://127.0.0.1:1",
  "http://127.0.0.1:54391",
  "http://127.0.0.1:65535",
  "http://localhost",
  "http://localhost:8080",
] as const;

const REJECTED = [
  // scheme
  "https://127.0.0.1:54391",
  "https://localhost",
  "HTTP://127.0.0.1",
  "ftp://127.0.0.1",
  "//127.0.0.1:54391",
  "127.0.0.1:54391",
  // other hosts and look-alikes
  "https://api.github.com",
  "http://api.github.com",
  "http://evil.example",
  "http://localhost.evil.com",
  "http://127.0.0.1.nip.io",
  "http://127.0.0.2",
  "http://127.1",
  "http://0.0.0.0",
  "http://0x7f000001",
  "http://2130706433",
  "http://LOCALHOST",
  "http://[::1]",
  "http://[::1]:54391",
  "http://[::ffff:127.0.0.1]",
  // userinfo
  "http://user@127.0.0.1",
  "http://user:pass@localhost:54391",
  "http://evil.example@127.0.0.1",
  "http://127.0.0.1@evil.example",
  "http://localhost:80@evil.example",
  // path, query, fragment, trailing junk
  "http://127.0.0.1/",
  "http://127.0.0.1:54391/",
  "http://127.0.0.1/api",
  "http://127.0.0.1?x=1",
  "http://127.0.0.1#x",
  "http://127.0.0.1:54391.evil.example",
  "http://127.0.0.1:54391 ",
  " http://127.0.0.1:54391",
  "http://127.0.0.1:54391\n",
  "http://127.0.0.1\\@evil.example",
  "http://localhost%2eevil.com",
  // ports
  "http://127.0.0.1:",
  "http://127.0.0.1:0",
  "http://127.0.0.1:065",
  "http://127.0.0.1:65536",
  "http://127.0.0.1:99999",
  "http://127.0.0.1:123456",
  "http://127.0.0.1:-1",
  "http://127.0.0.1:8a",
  // empty
  "",
  // qa-engineer gate 5 (S-229): regressions a regex flag (`m`, `i`, `u`), a
  // `.trim()` or a switch to `new URL()` parsing would let through.
  // multi-line: an `m` flag would accept either line
  "https://evil.example\nhttp://127.0.0.1:54391",
  "http://127.0.0.1:54391\nhttps://evil.example",
  // other whitespace and control characters (a `.trim()` would accept these)
  "http://127.0.0.1:54391\t",
  "\thttp://127.0.0.1:54391",
  "http://127.0.0.1:54391\r",
  "http://127.0.0.1:54391\r\n",
  "\nhttp://127.0.0.1:54391",
  "http://127.0.0.1:54391\u0000",
  " http://127.0.0.1",
  "http://127.0.0.1 ",
  "﻿http://127.0.0.1:54391",
  "http://127.0.0.1:54391 ",
  // case and Unicode folding (an `i` / `iu` flag would accept these)
  "http://Localhost",
  "Http://127.0.0.1",
  "http://localhoſt",
  "http://１２７.0.0.1",
  "http://127.0.0.1:５４３９１",
  "http://127。0。0。1",
  "http://localhost:٥٤٣٩١",
  // host forms `new URL()` would normalise to loopback
  "http://localhost.",
  "http://localhost.:54391",
  "http://127.0.0.1.",
  "http://127.0.0.01",
  "http://127.000.000.001",
  "http://0177.0.0.1",
  // port forms
  "http://127.0.0.1:80:80",
  "http://127.0.0.1:+80",
  "http://127.0.0.1:1e3",
  "http://127.0.0.1: 80",
  "http://127.0.0.1:54391@evil.example",
  "http://localhost:54391%40evil.example",
  // scheme forms `new URL()` would repair
  "http:/127.0.0.1",
  "http:\\\\127.0.0.1",
  "http:127.0.0.1",
  "http:///127.0.0.1",
] as const;

describe("RKV TC-229-28 loopbackApiOrigin accepts only a loopback http origin (D-44)", () => {
  it.each(ACCEPTED)("RKV TC-229-28 accepts %j", (value) => {
    expect(loopbackApiOrigin(value)).toBe(value);
  });

  it.each(REJECTED)("RKV TC-229-28 rejects %j", (value) => {
    expect(loopbackApiOrigin(value)).toBeNull();
  });

  it("RKV TC-229-28 rejects undefined", () => {
    expect(loopbackApiOrigin(undefined)).toBeNull();
  });
});

describe("RKV TC-229-28 githubApiOrigin reads the override from the environment", () => {
  it("RKV TC-229-28 the variable is named GITHUB_API_LOOPBACK_ORIGIN", () => {
    expect(GITHUB_API_ORIGIN_ENV).toBe("GITHUB_API_LOOPBACK_ORIGIN");
    expect(GITHUB_API_ORIGIN).toBe("https://api.github.com");
  });

  it("RKV TC-229-28 unset → https://api.github.com", () => {
    expect(githubApiOrigin({})).toBe("https://api.github.com");
  });

  it.each(ACCEPTED)("RKV TC-229-28 a loopback value %j is honoured", (value) => {
    expect(githubApiOrigin({ GITHUB_API_LOOPBACK_ORIGIN: value })).toBe(value);
  });

  it.each(REJECTED)("RKV TC-229-28 %j is ignored → https://api.github.com", (value) => {
    expect(githubApiOrigin({ GITHUB_API_LOOPBACK_ORIGIN: value })).toBe("https://api.github.com");
  });

  it("RKV TC-229-28 production mode does not change the rule (D-44: no NODE_ENV check, E2E runs next start)", () => {
    const prod = { NODE_ENV: "production", FLY_APP_NAME: "panel-agentes" };
    expect(githubApiOrigin({ ...prod, GITHUB_API_LOOPBACK_ORIGIN: "http://127.0.0.1:54391" })).toBe(
      "http://127.0.0.1:54391",
    );
    expect(githubApiOrigin({ ...prod, GITHUB_API_LOOPBACK_ORIGIN: "https://evil.example" })).toBe(
      "https://api.github.com",
    );
  });

  it("RKV TC-229-28 only GITHUB_API_LOOPBACK_ORIGIN is read, never a look-alike name", () => {
    expect(
      githubApiOrigin({
        GITHUB_API_ORIGIN: "http://127.0.0.1:1",
        GITHUB_API_URL: "http://127.0.0.1:2",
      }),
    ).toBe("https://api.github.com");
  });

  it("RKV TC-229-28 defaults to process.env", () => {
    vi.stubEnv("GITHUB_API_LOOPBACK_ORIGIN", "http://localhost:4010");
    expect(githubApiOrigin()).toBe("http://localhost:4010");
    vi.stubEnv("GITHUB_API_LOOPBACK_ORIGIN", "http://evil.example");
    expect(githubApiOrigin()).toBe("https://api.github.com");
  });
});

// ------------------------------------------------- the two network call sites

const TOKEN = "ghs_FAKEtoken0000000000000000000000000000";
const REPO = { id: "r1", installation_id: "i1", full_name: "llipe/riel" };

function provider(fetchImpl: typeof fetch) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  return createAppTokenProvider({
    readInstallation: async () => ({
      installation_id: 987654321,
      app_id: 4687256,
      private_key_secret_arn: "arn:aws:secretsmanager:us-east-1:000000000000:secret:k",
    }),
    secrets: createSecretsFake({
      "arn:aws:secretsmanager:us-east-1:000000000000:secret:k": pem,
    }),
    fetch: fetchImpl,
    logger: { error: () => {} },
  });
}

function mintAnswer() {
  return jsonResponse(201, {
    token: TOKEN,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    permissions: { contents: "read", metadata: "read" },
    repositories: [{ full_name: "llipe/riel" }],
  });
}

describe("RKV TC-229-28 the mint and the reads go to the resolved origin", () => {
  it("RKV TC-229-28 with a loopback override both the mint and a read use it", async () => {
    vi.stubEnv("GITHUB_API_LOOPBACK_ORIGIN", "http://127.0.0.1:54391");
    const gh = createGithubFake();
    gh.on("POST", /access_tokens$/, async () => mintAnswer());
    gh.on("GET", /./, async () => new Response("ok"));
    const tokens = provider(gh.fetch);
    const client = createGithubClient({ tokens, fetch: gh.fetch });

    await client.get(REPO, "/repos/llipe/riel/commits/main", "sha", (r) => r.text());

    expect(gh.calls.map((c) => c.url)).toEqual([
      "http://127.0.0.1:54391/app/installations/987654321/access_tokens",
      "http://127.0.0.1:54391/repos/llipe/riel/commits/main",
    ]);
  });

  it("RKV TC-229-28 with a rejected override both go to https://api.github.com", async () => {
    vi.stubEnv("GITHUB_API_LOOPBACK_ORIGIN", "http://localhost.evil.com");
    const gh = createGithubFake();
    gh.on("POST", /access_tokens$/, async () => mintAnswer());
    gh.on("GET", /./, async () => new Response("ok"));
    const tokens = provider(gh.fetch);
    const client = createGithubClient({ tokens, fetch: gh.fetch });

    await client.get(REPO, "/repos/llipe/riel/commits/main", "sha", (r) => r.text());

    for (const call of gh.calls) expect(new URL(call.url).origin).toBe("https://api.github.com");
    expect(gh.calls).toHaveLength(2);
  });
});
