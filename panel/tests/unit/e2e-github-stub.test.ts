import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createSecretsManagerReader } from "@/lib/aws/secrets";
import { createAppTokenProvider } from "@/lib/github/app-token";
import { createKnowledgeReader, type KnowledgeRepository } from "@/lib/knowledge/reader";
import { NotPresentError, TooLargeError } from "@/lib/knowledge/errors";
import { TokenScopeError, UpstreamError } from "@/lib/github/errors";
import {
  STUB_KEY_ARN,
  STUB_INSTALLATION_ID,
  STUB_APP_ID,
  STUB_TOKEN,
  fixtureGuideSha,
  fixtureHeadSha,
  startGithubStub,
  type GithubStubHandle,
} from "../e2e/github-stub";

/**
 * S-229 (#523) — contract check of the E2E GitHub + Secrets Manager stub
 * (`tests/e2e/github-stub.ts`, CT-07) against the panel's REAL reader, token
 * provider and Secrets Manager reader, on an ephemeral port. The E2E suite runs
 * only in CI (it needs the local Supabase stack), so this keeps the stub's
 * answers honest in the routine unit gate: if the stub drifts from what the
 * reader parses, this fails before any browser does.
 */

let stub: GithubStubHandle;

const REPO = (name: string): KnowledgeRepository => ({
  id: `repo-${name}`,
  installation_id: "inst-1",
  full_name: `fixture/${name}`,
  default_branch: "main",
});

function reader() {
  const tokens = createAppTokenProvider({
    readInstallation: async () => ({
      installation_id: STUB_INSTALLATION_ID,
      app_id: STUB_APP_ID,
      private_key_secret_arn: STUB_KEY_ARN,
    }),
    secrets: createSecretsManagerReader(),
    logger: { error: () => {} },
  });
  return createKnowledgeReader({ tokens, logger: { info: () => {}, warn: () => {} } });
}

beforeAll(async () => {
  stub = await startGithubStub(0);
  vi.stubEnv("GITHUB_API_LOOPBACK_ORIGIN", stub.origin);
  vi.stubEnv("AWS_ENDPOINT_URL_SECRETS_MANAGER", stub.origin);
  vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
  vi.stubEnv("AWS_REGION", "us-east-1");
  vi.stubEnv("AWS_PROFILE", "");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await stub.close();
});

describe("RKV S-229 E2E GitHub stub contract (real reader, token provider, Secrets Manager)", () => {
  it(
    "RKV TC-229-01 mint, HEAD, staleness, contents and commit date round-trip",
    { timeout: 15_000 },
    async () => {
      const r = reader();
      const repo = REPO("guide");
      const head = await r.resolveHead(repo);
      expect(head).toBe(fixtureHeadSha("guide"));

      const stale = await r.staleness(repo, head);
      expect(stale.commitsBehind).toBe(0);
      expect(stale.warning).toBe(false);

      const index = await r.readArtifact(repo, head, "docs/field-guide/index.html", 1_048_576);
      expect(new TextDecoder().decode(index)).toContain("<html");
      const graph = await r.readArtifact(repo, head, "docs/graph/graph.json", 15_728_640);
      expect(
        (JSON.parse(new TextDecoder().decode(graph)) as { nodes: unknown[] }).nodes,
      ).toHaveLength(200);
      expect(Number.isFinite(Date.parse(await r.commitDate(repo, head)))).toBe(true);

      const sm = stub.log.filter((e) => e.awsTarget);
      expect(sm.map((e) => [e.awsTarget, e.status])).toEqual([
        ["secretsmanager.GetSecretValue", 200],
      ]);
      const gh = stub.log.filter((e) => !e.awsTarget);
      const mint = gh.find((e) => e.method === "POST");
      expect(mint?.path).toBe(`/app/installations/${STUB_INSTALLATION_ID}/access_tokens`);
      expect(mint?.body).toBe(
        '{"repositories":["guide"],"permissions":{"contents":"read","metadata":"read"}}',
      );
      expect(mint?.auth).toBe("app-jwt");
      for (const e of gh.filter((x) => x.method === "GET")) {
        expect(e.auth, e.path).toBe("installation-token");
        expect(e.apiVersion, e.path).toBe("2022-11-28");
        expect(e.status, e.path).toBe(200);
      }
    },
  );

  it(
    "RKV TC-229-14 the stale fixtures report age and commits behind",
    { timeout: 10_000 },
    async () => {
      const r = reader();
      for (const [name, warning, behind] of [
        ["stale-31d", true, 1],
        ["stale-101c", true, 101],
        ["fresh-29d-99c", false, 99],
      ] as const) {
        const repo = REPO(`${name}-ab12`);
        const head = await r.resolveHead(repo);
        const s = await r.staleness(repo, head);
        expect(s.warning, name).toBe(warning);
        expect(s.commitsBehind, name).toBe(behind);
        expect(s.guideSha, name).toBe(fixtureGuideSha(`${name}-ab12`));
      }
    },
  );

  it(
    "RKV TC-229-04 bare: no guide commit → not present; no graph → not present",
    { timeout: 10_000 },
    async () => {
      const r = reader();
      const repo = REPO("bare");
      const head = await r.resolveHead(repo);
      await expect(r.staleness(repo, head)).rejects.toBeInstanceOf(NotPresentError);
      await expect(
        r.readArtifact(repo, head, "docs/graph/graph.json", 15_728_640),
      ).rejects.toBeInstanceOf(NotPresentError);
    },
  );

  it(
    "RKV TC-229-05 / -18 faults: 503 on commits, over-cap Content-Length, then heal",
    { timeout: 10_000 },
    async () => {
      const r = reader();
      await fetch(`${stub.origin}/__stub/faults`, {
        method: "PUT",
        body: JSON.stringify({
          "guide-f001": { commits: 503 },
          "guide-f002": { graphContentLength: 15_728_641 },
        }),
      });
      const flaky = REPO("guide-f001");
      const err = await r.resolveHead(flaky).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UpstreamError);
      expect((err as UpstreamError).code).toBe("UPSTREAM_SERVER");

      const big = REPO("guide-f002");
      const head = fixtureHeadSha("guide-f002");
      await expect(
        r.readArtifact(big, head, "docs/graph/graph.json", 15_728_640),
      ).rejects.toBeInstanceOf(TooLargeError);

      await fetch(`${stub.origin}/__stub/faults`, { method: "DELETE" });
      expect(await r.resolveHead(flaky)).toBe(fixtureHeadSha("guide-f001"));
    },
  );

  it("RKV TC-229-02 an unrecorded route is 501; an unknown installation is 404; an unknown ARN is not found", async () => {
    const unrecorded = await fetch(`${stub.origin}/repos/fixture/guide/pulls`, {
      headers: { authorization: "Bearer ghs_FAKEtoken0000000000000000000000000000" },
    });
    expect(unrecorded.status).toBe(501);
    const other = await fetch(`${stub.origin}/orgs/x`);
    expect(other.status).toBe(501);
    const sm = await fetch(stub.origin, {
      method: "POST",
      headers: { "x-amz-target": "secretsmanager.GetSecretValue" },
      body: JSON.stringify({ SecretId: "arn:aws:secretsmanager:us-east-1:1:secret:other" }),
    });
    expect(sm.status).toBe(400);
    expect(((await sm.json()) as { __type: string }).__type).toBe("ResourceNotFoundException");
  });
});

// qa-engineer gate 5 (S-229): the stub's own refusals. Appended after the
// suite above on purpose: its TC-229-01 case asserts on the cumulative log.
// Faults are global to the stub, so every case below heals in `afterEach`.
describe("RKV S-229 E2E GitHub stub refusals (contract negatives)", () => {
  /** A JWT-shaped bearer: passes `authKind` as `app-jwt`, signs nothing. */
  const JWT_SHAPED = "Bearer eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOjF9.c2ln";
  const TOKEN_AUTH = { authorization: `Bearer ${STUB_TOKEN}` };
  const MINT_BODY = JSON.stringify({
    repositories: ["guide"],
    permissions: { contents: "read", metadata: "read" },
  });
  const mint = (installationId: number, authorization?: string) =>
    fetch(`${stub.origin}/app/installations/${installationId}/access_tokens`, {
      method: "POST",
      headers: authorization ? { authorization } : {},
      body: MINT_BODY,
    });

  afterEach(async () => {
    await fetch(`${stub.origin}/__stub/faults`, { method: "DELETE" });
  });

  it("RKV TC-229-23 an over-scoped mint is refused by the real provider and no read follows", async () => {
    const name = "guide-qa23";
    await fetch(`${stub.origin}/__stub/faults`, {
      method: "PUT",
      body: JSON.stringify({ [name]: { overScopedMint: true } }),
    });
    const from = stub.log.length;
    await expect(reader().resolveHead(REPO(name))).rejects.toBeInstanceOf(TokenScopeError);
    const mine = stub.log
      .slice(from)
      .filter((e) => e.path.includes(`/${name}/`) || e.body?.includes(`"${name}"`) === true);
    expect(mine.map((e) => [e.method, e.status])).toEqual([["POST", 201]]);
  });

  it("RKV TC-229-02 a mint for an unknown installation is 404 (JWT-shaped bearer)", async () => {
    const res = await mint(123, JWT_SHAPED);
    expect(res.status).toBe(404);
    // Positive control: the same bearer and body mint for the fixture installation.
    const ok = await mint(STUB_INSTALLATION_ID, JWT_SHAPED);
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as { token: string }).token).toBe(STUB_TOKEN);
  });

  it.each([
    ["no Authorization", undefined],
    ["the installation token instead of a JWT", `Bearer ${STUB_TOKEN}`],
    ["a non-JWT bearer", "Bearer not-a-jwt"],
  ])("RKV TC-229-02 a mint with %s is 401", async (_label, authorization) => {
    const res = await mint(STUB_INSTALLATION_ID, authorization);
    expect(res.status).toBe(401);
  });

  it.each([
    ["no Authorization", {}],
    ["the App JWT instead of the token", { authorization: JWT_SHAPED }],
    ["another token", { authorization: "Bearer ghs_other" }],
  ])("RKV TC-229-02 a read with %s is 401", async (_label, headers) => {
    const res = await fetch(`${stub.origin}/repos/fixture/guide/commits/main`, {
      headers: { ...headers, accept: "application/vnd.github.sha" },
    });
    expect(res.status).toBe(401);
  });

  it("RKV TC-229-02 contents: a wrong ref is 404, a wrong Accept is 501, the right pair is 200", async () => {
    const head = fixtureHeadSha("guide");
    const url = (ref: string) =>
      `${stub.origin}/repos/fixture/guide/contents/docs/field-guide/index.html?ref=${ref}`;
    const raw = { ...TOKEN_AUTH, accept: "application/vnd.github.raw" };
    expect((await fetch(url(head), { headers: raw })).status).toBe(200);
    expect((await fetch(url(fixtureHeadSha("bare")), { headers: raw })).status).toBe(404);
    const json = { ...TOKEN_AUTH, accept: "application/vnd.github+json" };
    expect((await fetch(url(head), { headers: json })).status).toBe(501);
  });

  // Encoded separators survive `fetch`'s URL normalisation (a bare or `%2e%2e`
  // segment is collapsed before it leaves, which would make the case vacuous).
  // Five levels up from `fixtures/repo-knowledge/guide` is `panel/`, so each
  // escape names a file that exists: only `fixtureFile`'s root check stops it.
  it.each([
    "..%2f..%2f..%2f..%2f..%2fpackage.json",
    "%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2fpackage.json",
    "docs/..%2f..%2f..%2f..%2f..%2f..%2f..%2fpackage.json",
    "..%5c..%5c..%5c..%5c..%5cpackage.json",
    "%2fetc%2fpasswd",
    "docs/field-guide/%00index.html",
    "docs/field-guide/%E0%A4%A",
    "docs/field-guide",
  ])("RKV S-229 the stub never serves a file outside the fixture folder: %s", async (rel) => {
    const res = await fetch(
      `${stub.origin}/repos/fixture/guide/contents/${rel}?ref=${fixtureHeadSha("guide")}`,
      { headers: { ...TOKEN_AUTH, accept: "application/vnd.github.raw" } },
    );
    expect(res.status).toBe(404);
  });

  it("RKV S-229 the graphBody fault reaches the real reader verbatim", async () => {
    const name = "guide-qa17";
    await fetch(`${stub.origin}/__stub/faults`, {
      method: "PUT",
      body: JSON.stringify({ [name]: { graphBody: "{not json" } }),
    });
    const r = reader();
    const head = await r.resolveHead(REPO(name));
    const bytes = await r.readArtifact(REPO(name), head, "docs/graph/graph.json", 15_728_640);
    expect(new TextDecoder().decode(bytes)).toBe("{not json");
  });

  it("RKV TC-229-05 a contents fault reaches the real reader as an upstream error", async () => {
    const name = "guide-qa05";
    await fetch(`${stub.origin}/__stub/faults`, {
      method: "PUT",
      body: JSON.stringify({ [name]: { contents: 503 } }),
    });
    const r = reader();
    const head = await r.resolveHead(REPO(name));
    const err = await r
      .readArtifact(REPO(name), head, "docs/field-guide/index.html", 1_048_576)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as UpstreamError).code).toBe("UPSTREAM_SERVER");
  });
});
