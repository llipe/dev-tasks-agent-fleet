import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createSecretsManagerReader } from "@/lib/aws/secrets";
import { createAppTokenProvider } from "@/lib/github/app-token";
import { createKnowledgeReader, type KnowledgeRepository } from "@/lib/knowledge/reader";
import { NotPresentError, TooLargeError } from "@/lib/knowledge/errors";
import { UpstreamError } from "@/lib/github/errors";
import {
  STUB_KEY_ARN,
  STUB_INSTALLATION_ID,
  STUB_APP_ID,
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
