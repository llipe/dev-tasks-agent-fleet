import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UpstreamError } from "@/lib/github/errors";
import { jsonResponse } from "../../helpers/github-fake";
import { commitBody } from "../../helpers/graph-fixtures";
import {
  HEAD_SHA,
  OTHER_SHA,
  RIEL,
  TOKEN,
  UPSTREAM_SENTINEL,
  captureLogs,
  knowledgeHarness,
  statusResponder,
} from "../../helpers/knowledge-harness";
import type { LogCapture } from "../../helpers/log-capture";

// S-224 (#518) — `commitDate(repo, sha)`: the committer date of the pinned SHA from
// `GET /repos/{o}/{r}/commits/{sha}`, cached by SHA (spec §6.2; TC-224-23, TC-224-29).

const COMMIT_URL = new RegExp(`/repos/llipe/riel/commits/${HEAD_SHA}\\?per_page=1$`);
const COMMITTED = "2026-11-30T08:15:00Z";

let logs: LogCapture;
beforeEach(() => {
  logs = captureLogs();
});
afterEach(() => {
  logs.restore();
});

async function rejectionOf(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error("expected a rejection");
}

describe("reader.commitDate", () => {
  it("returns commit.committer.date (not the author date) with one JSON call", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", COMMIT_URL, async () =>
      jsonResponse(200, commitBody(HEAD_SHA, COMMITTED, "2020-02-02T00:00:00Z")),
    );
    expect(await t.reader.commitDate(RIEL, HEAD_SHA)).toBe(COMMITTED);
    expect(t.gh.calls).toHaveLength(1);
    expect(t.gh.calls[0].url).toBe(
      `https://api.github.com/repos/llipe/riel/commits/${HEAD_SHA}?per_page=1`,
    );
    expect(t.gh.calls[0].headers.accept).toBe("application/vnd.github+json");
  });

  it("is cached per (repository, sha): the second call makes no fetch", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", COMMIT_URL, async () => jsonResponse(200, commitBody(HEAD_SHA, COMMITTED)));
    await t.reader.commitDate(RIEL, HEAD_SHA);
    t.advance(86_400_000);
    expect(await t.reader.commitDate(RIEL, HEAD_SHA)).toBe(COMMITTED);
    expect(t.gh.calls).toHaveLength(1);
    expect(t.events().at(-1)).toMatchObject({ event: "commit_date", cacheHit: true });
  });

  it.each([404, 422])(
    "GitHub %i is Upstream COMMIT_UNRESOLVED (RF-04), never cached",
    async (status) => {
      const t = knowledgeHarness(logs);
      t.gh.on("GET", COMMIT_URL, statusResponder(status));
      const err = await rejectionOf(t.reader.commitDate(RIEL, HEAD_SHA));
      expect(err).toBeInstanceOf(UpstreamError);
      expect((err as UpstreamError).code).toBe("COMMIT_UNRESOLVED");
      await rejectionOf(t.reader.commitDate(RIEL, HEAD_SHA));
      expect(t.gh.calls).toHaveLength(2);
    },
  );

  it("GitHub 503 is Upstream UPSTREAM_SERVER", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", COMMIT_URL, statusResponder(503));
    const err = await rejectionOf(t.reader.commitDate(RIEL, HEAD_SHA));
    expect((err as UpstreamError).code).toBe("UPSTREAM_SERVER");
  });

  it.each([
    ["no committer date", { sha: HEAD_SHA, commit: { committer: {} } }],
    ["an unparseable date", commitBody(HEAD_SHA, "not a date")],
    ["a list instead of an object", [commitBody(HEAD_SHA, COMMITTED)]],
  ])("%s is Upstream UPSTREAM_MALFORMED", async (_label, body) => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", COMMIT_URL, async () => jsonResponse(200, body));
    const err = await rejectionOf(t.reader.commitDate(RIEL, HEAD_SHA));
    expect((err as UpstreamError).code).toBe("UPSTREAM_MALFORMED");
  });

  it("a SHA that is not 40 lowercase hex is refused before any I/O", async () => {
    const t = knowledgeHarness(logs);
    for (const sha of ["HEAD", HEAD_SHA.toUpperCase(), `${OTHER_SHA}0`, "../x"]) {
      const err = await rejectionOf(t.reader.commitDate(RIEL, sha));
      expect((err as UpstreamError).code).toBe("COMMIT_UNRESOLVED");
    }
    expect(t.gh.calls).toHaveLength(0);
  });

  it("logs one structured line with a short SHA and never the token or an upstream body", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", COMMIT_URL, statusResponder(500));
    await rejectionOf(t.reader.commitDate(RIEL, HEAD_SHA));
    expect(t.events()).toEqual([
      {
        event: "commit_date",
        repoId: RIEL.id,
        sha: HEAD_SHA.slice(0, 7),
        outcome: "UPSTREAM_SERVER",
        cacheHit: false,
      },
    ]);
    expect(logs.all()).not.toContain(TOKEN);
    expect(logs.all()).not.toContain(UPSTREAM_SENTINEL);
  });
});
