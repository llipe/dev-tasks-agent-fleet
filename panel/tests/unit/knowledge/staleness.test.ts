import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DAY_MS } from "@/lib/knowledge/staleness";
import { NotPresentError } from "@/lib/knowledge/errors";
import { UpstreamError } from "@/lib/github/errors";
import {
  GUIDE_SHA,
  HEAD_SHA,
  OTHER_SHA,
  RIEL,
  T,
  UPSTREAM_SENTINEL,
  bytesResponder,
  captureLogs,
  commitsPathBody,
  compareBody,
  knowledgeHarness,
  statusResponder,
  type KnowledgeHarness,
} from "../../helpers/knowledge-harness";
import { jsonResponse } from "../../helpers/github-fake";
import type { LogCapture } from "../../helpers/log-capture";

// S-221 (#515) — `staleness(repo, headSha)` (spec §8.2, §8.3; D-11, D-25,
// DF-12). Only guideSha, committedAt and commitsBehind are cached per
// (repoId, headSha); ageDays and warning are computed per request.
// TC-221-21…26, -31, -33.

const H = 3_600_000;
const commitsUrl = (head: string) =>
  `https://api.github.com/repos/llipe/riel/commits?path=docs/field-guide&sha=${head}&per_page=1`;
const COMMITS =
  /\/repos\/llipe\/riel\/commits\?path=docs\/field-guide&sha=([0-9a-f]{40})&per_page=1$/;
const COMPARE = /\/repos\/llipe\/riel\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})(\?.*)?$/;

let logs: LogCapture;
beforeEach(() => {
  logs = captureLogs();
});
afterEach(() => {
  logs.restore();
});

function withGuide(
  t: KnowledgeHarness,
  opts: {
    committerDate: string;
    authorDate?: string;
    aheadBy?: number;
    status?: string;
    guideSha?: string;
  },
) {
  const guideSha = opts.guideSha ?? GUIDE_SHA;
  t.gh.on("GET", COMMITS, async () =>
    jsonResponse(
      200,
      commitsPathBody([
        { sha: guideSha, committerDate: opts.committerDate, authorDate: opts.authorDate },
      ]),
    ),
  );
  t.gh.on("GET", COMPARE, async () =>
    jsonResponse(200, compareBody(opts.aheadBy ?? 0, opts.status)),
  );
}

async function rejectionOf(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error("expected a rejection");
}

describe("staleness", () => {
  it("TC-221-21 calls commits?path then compare and returns the full shape", async () => {
    const t = knowledgeHarness(logs);
    withGuide(t, { committerDate: new Date(T - 3 * DAY_MS).toISOString(), aheadBy: 12 });

    const result = await t.reader.staleness(RIEL, HEAD_SHA);

    expect(t.gh.calls.map((c) => c.url)).toEqual([
      commitsUrl(HEAD_SHA),
      `https://api.github.com/repos/llipe/riel/compare/${GUIDE_SHA}...${HEAD_SHA}?per_page=1`,
    ]);
    expect(t.gh.calls.every((c) => c.headers.accept === "application/vnd.github+json")).toBe(true);
    expect(result).toEqual({
      guideSha: GUIDE_SHA,
      committedAt: new Date(T - 3 * DAY_MS).toISOString(),
      ageDays: 3,
      commitsBehind: 12,
      warning: false,
    });
  });

  it("TC-221-22 guide commit equals head → commitsBehind 0, no compare call", async () => {
    const t = knowledgeHarness(logs);
    withGuide(t, {
      committerDate: new Date(T - DAY_MS).toISOString(),
      guideSha: HEAD_SHA,
      aheadBy: 999,
    });
    const result = await t.reader.staleness(RIEL, HEAD_SHA);
    expect(result.commitsBehind).toBe(0);
    expect(result.warning).toBe(false);
    expect(t.gh.callsTo("GET", COMPARE)).toHaveLength(0);
  });

  it("compare with ahead_by = 0 → commitsBehind 0", async () => {
    const t = knowledgeHarness(logs);
    withGuide(t, { committerDate: new Date(T).toISOString(), aheadBy: 0, status: "identical" });
    expect((await t.reader.staleness(RIEL, HEAD_SHA)).commitsBehind).toBe(0);
  });

  it("TC-221-23 commits?path returns [] → NotPresent, no compare", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", COMMITS, async () => jsonResponse(200, []));
    expect(await rejectionOf(t.reader.staleness(RIEL, HEAD_SHA))).toBeInstanceOf(NotPresentError);
    expect(t.gh.callsTo("GET", COMPARE)).toHaveLength(0);
  });

  it("TC-221-24 head unchanged, 29 days → +2 days: no new fetch, ageDays 31, warning, same commitsBehind", async () => {
    const t = knowledgeHarness(logs);
    withGuide(t, { committerDate: new Date(T - 29 * DAY_MS).toISOString(), aheadBy: 7 });

    const first = await t.reader.staleness(RIEL, HEAD_SHA);
    expect(first.ageDays).toBe(29);
    expect(first.warning).toBe(false);
    const fetches = t.gh.calls.length;

    t.advance(2 * DAY_MS);
    const second = await t.reader.staleness(RIEL, HEAD_SHA);
    expect(t.gh.calls.length).toBe(fetches);
    expect(second.ageDays).toBe(31);
    expect(second.warning).toBe(true);
    expect(second.commitsBehind).toBe(7);
  });

  it("TC-221-25 uses the committer date, not the author date", async () => {
    const t = knowledgeHarness(logs);
    withGuide(t, {
      authorDate: new Date(T - 40 * DAY_MS).toISOString(),
      committerDate: new Date(T - 10 * DAY_MS).toISOString(),
    });
    expect((await t.reader.staleness(RIEL, HEAD_SHA)).ageDays).toBe(10);
  });

  it("TC-221-26 compare status 'diverged' uses ahead_by and does not throw", async () => {
    const t = knowledgeHarness(logs);
    withGuide(t, { committerDate: new Date(T).toISOString(), aheadBy: 101, status: "diverged" });
    const result = await t.reader.staleness(RIEL, HEAD_SHA);
    expect(result.commitsBehind).toBe(101);
    expect(result.warning).toBe(true);
  });

  it("TC-221-31 a warning changes only the flag: reads still served, no warn/error log", async () => {
    const t = knowledgeHarness(logs);
    withGuide(t, { committerDate: new Date(T - 90 * DAY_MS).toISOString(), aheadBy: 500 });
    t.gh.on("GET", /\/contents\//, bytesResponder(new Uint8Array(4)));

    const result = await t.reader.staleness(RIEL, HEAD_SHA);
    expect(result.warning).toBe(true);
    expect(
      (await t.reader.readArtifact(RIEL, HEAD_SHA, "docs/field-guide/index.html", 10)).byteLength,
    ).toBe(4);
    expect(t.logs.lines.filter((l) => l.level === "warn" || l.level === "error")).toEqual([]);
  });

  it("TC-221-33 30 d 23:59:59 at T, +1 s on the same head, then another head", async () => {
    const t = knowledgeHarness(logs);
    const committedAt = new Date(T - (30 * DAY_MS + 23 * H + 59 * 60_000 + 59_000)).toISOString();
    withGuide(t, { committerDate: committedAt, aheadBy: 0 });

    const atT = await t.reader.staleness(RIEL, HEAD_SHA);
    expect(atT.ageDays).toBe(30);
    expect(atT.warning).toBe(false);
    const fetches = t.gh.calls.length;

    t.advance(1_000);
    const later = await t.reader.staleness(RIEL, HEAD_SHA);
    expect(later.ageDays).toBe(31);
    expect(later.warning).toBe(true);
    expect(t.gh.calls.length).toBe(fetches);

    await t.reader.staleness(RIEL, OTHER_SHA);
    expect(t.gh.callsTo("GET", COMMITS).map((c) => COMMITS.exec(c.url)?.[1])).toEqual([
      HEAD_SHA,
      OTHER_SHA,
    ]);
  });

  it("the cache is per repository as well as per head", async () => {
    const t = knowledgeHarness(logs);
    withGuide(t, { committerDate: new Date(T).toISOString() });
    t.gh.on("GET", /\/repos\/llipe\/other\/commits\?/, async () => jsonResponse(200, []));
    await t.reader.staleness(RIEL, HEAD_SHA);
    const other = { ...RIEL, id: "44444444-4444-4444-8444-444444444444", full_name: "llipe/other" };
    expect(await rejectionOf(t.reader.staleness(other, HEAD_SHA))).toBeInstanceOf(NotPresentError);
  });

  it("failures map to Upstream, carry no upstream body, and are not cached", async () => {
    const t = knowledgeHarness(logs);
    t.gh.on("GET", COMMITS, statusResponder(500));
    const e1 = await rejectionOf(t.reader.staleness(RIEL, HEAD_SHA));
    expect((e1 as UpstreamError).code).toBe("UPSTREAM_SERVER");
    expect(String(e1)).not.toContain(UPSTREAM_SENTINEL);

    withGuide(t, { committerDate: new Date(T).toISOString() });
    t.gh.on("GET", COMPARE, statusResponder(429));
    const e2 = await rejectionOf(t.reader.staleness(RIEL, HEAD_SHA));
    expect((e2 as UpstreamError).code).toBe("UPSTREAM_RATE_LIMITED");

    t.gh.on("GET", COMPARE, async () => jsonResponse(200, compareBody(3)));
    expect((await t.reader.staleness(RIEL, HEAD_SHA)).commitsBehind).toBe(3);
  });

  it("a 404 or 422 on commits?path is Upstream, not NotPresent (head was already resolved)", async () => {
    for (const status of [404, 422]) {
      const t = knowledgeHarness(logs);
      t.gh.on("GET", COMMITS, statusResponder(status));
      const err = await rejectionOf(t.reader.staleness(RIEL, HEAD_SHA));
      expect(err).toBeInstanceOf(UpstreamError);
      expect((err as UpstreamError).code).toBe("UPSTREAM_STATUS");
    }
  });

  it("malformed answers are UPSTREAM_MALFORMED", async () => {
    const bad: [unknown, unknown][] = [
      [{ not: "a list" }, compareBody(1)],
      [
        [{ sha: "nothex", commit: { committer: { date: "2026-01-01T00:00:00Z" } } }],
        compareBody(1),
      ],
      [[{ sha: GUIDE_SHA, commit: { committer: { date: "yesterday" } } }], compareBody(1)],
      [[{ sha: GUIDE_SHA, commit: {} }], compareBody(1)],
      [
        commitsPathBody([{ sha: GUIDE_SHA, committerDate: "2026-11-01T00:00:00Z" }]),
        { ahead_by: -1 },
      ],
      [
        commitsPathBody([{ sha: GUIDE_SHA, committerDate: "2026-11-01T00:00:00Z" }]),
        { ahead_by: "3" },
      ],
    ];
    for (const [commits, compare] of bad) {
      const t = knowledgeHarness(logs);
      t.gh.on("GET", COMMITS, async () => jsonResponse(200, commits));
      t.gh.on("GET", COMPARE, async () => jsonResponse(200, compare));
      const err = await rejectionOf(t.reader.staleness(RIEL, HEAD_SHA));
      expect((err as UpstreamError).code, JSON.stringify([commits, compare]).slice(0, 80)).toBe(
        "UPSTREAM_MALFORMED",
      );
    }
  });

  it("a malformed head SHA is refused without a request", async () => {
    const t = knowledgeHarness(logs);
    expect(await rejectionOf(t.reader.staleness(RIEL, "main"))).toBeInstanceOf(NotPresentError);
    expect(t.gh.calls).toHaveLength(0);
  });

  it("logs one staleness line per call with the cache flag", async () => {
    const t = knowledgeHarness(logs);
    withGuide(t, { committerDate: new Date(T).toISOString(), aheadBy: 2 });
    await t.reader.staleness(RIEL, HEAD_SHA);
    await t.reader.staleness(RIEL, HEAD_SHA);
    expect(t.events()).toEqual([
      {
        event: "staleness",
        repoId: RIEL.id,
        sha: HEAD_SHA.slice(0, 7),
        outcome: "ok",
        cacheHit: false,
      },
      {
        event: "staleness",
        repoId: RIEL.id,
        sha: HEAD_SHA.slice(0, 7),
        outcome: "ok",
        cacheHit: true,
      },
    ]);
  });
});
