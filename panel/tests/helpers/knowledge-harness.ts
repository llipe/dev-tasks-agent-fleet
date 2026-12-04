/**
 * Harness for the knowledge reader's L2 tests (S-221 / #515): the shared
 * GitHub `fetch` fake, a token source that records calls, an injected clock,
 * log capture, and responders built from the recorded shapes in
 * `tests/fixtures/github/` (CT-03).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import {
  createKnowledgeReader,
  type KnowledgeReader,
  type KnowledgeRepository,
} from "@/lib/knowledge/reader";
import { createGithubFake, jsonResponse, type GithubFake, type Responder } from "./github-fake";
import { captureLogs, type LogCapture } from "./log-capture";

export const TOKEN = "ghs_FAKEtoken0000000000000000000000000000";
export const UPSTREAM_SENTINEL = "UPSTREAM_SENTINEL_7f3a";
export const T = Date.parse("2026-12-01T12:00:00Z");
export const HEAD_SHA = "bbcd538c8e72b8c175046e27cc8f907076331401";
export const GUIDE_SHA = "6dcb09b5b57875f334f61aebed695e2e4193db5e";
export const OTHER_SHA = "0123456789abcdef0123456789abcdef01234567";

export const RIEL: KnowledgeRepository = {
  id: "11111111-1111-4111-8111-111111111111",
  installation_id: "22222222-2222-4222-8222-222222222222",
  full_name: "llipe/riel",
  default_branch: "trunk",
};

export const FLEET: KnowledgeRepository = {
  id: "33333333-3333-4333-8333-333333333333",
  installation_id: "22222222-2222-4222-8222-222222222222",
  full_name: "llipe/dev-tasks-agent-fleet",
  default_branch: "main",
};

const fixtureDir = join(__dirname, "..", "fixtures", "github");
const fixture = (name: string) => readFileSync(join(fixtureDir, name), "utf8");

/** The recorded `GET /commits/{ref}` answer for `Accept: application/vnd.github.sha`. */
export const RECORDED_HEAD_SHA = fixture("commit-sha-response.txt");

interface RecordedCommit {
  sha: string;
  commit: { author: { date: string }; committer: { date: string } };
}

/** The recorded `GET /commits?path=…` list, with the first entry's sha and dates replaced. */
export function commitsPathBody(
  entries: { sha: string; committerDate: string; authorDate?: string }[],
): unknown[] {
  const recorded = JSON.parse(fixture("commits-path-response.json")) as RecordedCommit[];
  return entries.map(({ sha, committerDate, authorDate }) => {
    const item = structuredClone(recorded[0]);
    item.sha = sha;
    item.commit.committer.date = committerDate;
    item.commit.author.date = authorDate ?? committerDate;
    return item;
  });
}

/** The recorded `GET /compare/{base}...{head}` answer, with `ahead_by` and `status` replaced. */
export function compareBody(aheadBy: number, status = "ahead"): Record<string, unknown> {
  const recorded = JSON.parse(fixture("compare-response.json")) as Record<string, unknown>;
  return { ...recorded, ahead_by: aheadBy, total_commits: aheadBy, status };
}

export const shaResponder =
  (sha: string = RECORDED_HEAD_SHA): Responder =>
  async () =>
    new Response(sha, { status: 200, headers: { "content-type": "application/vnd.github.sha" } });

export const bytesResponder =
  (bytes: Uint8Array, headers: Record<string, string> = {}): Responder =>
  async () =>
    new Response(bytes, {
      status: 200,
      headers: { "content-type": "application/vnd.github.raw", ...headers },
    });

export const statusResponder =
  (status: number, headers: Record<string, string> = {}): Responder =>
  async () =>
    jsonResponse(
      status,
      { message: UPSTREAM_SENTINEL, documentation_url: "https://docs.github.com" },
      headers,
    );

export interface KnowledgeHarness {
  reader: KnowledgeReader;
  gh: GithubFake;
  tokens: { tokenFor: ReturnType<typeof vi.fn>; invalidate: ReturnType<typeof vi.fn> };
  logs: LogCapture;
  now(): number;
  setNow(ms: number): void;
  advance(ms: number): void;
  /** The structured `[knowledge]` lines, parsed. */
  events(): Record<string, unknown>[];
}

export function knowledgeHarness(
  logs: LogCapture = captureLogs(),
  opts: { cacheCapBytes?: number; timeoutMs?: number } = {},
): KnowledgeHarness {
  let current = T;
  const gh = createGithubFake();
  const tokens = { tokenFor: vi.fn(async () => TOKEN), invalidate: vi.fn() };
  const reader = createKnowledgeReader({
    tokens,
    fetch: gh.fetch,
    now: () => current,
    logger: logs.logger,
    cacheCapBytes: opts.cacheCapBytes,
    timeoutMs: opts.timeoutMs,
  });
  return {
    reader,
    gh,
    tokens,
    logs,
    now: () => current,
    setNow: (ms) => {
      current = ms;
    },
    advance: (ms) => {
      current += ms;
    },
    events: () =>
      logs.lines
        .filter((l) => l.text.startsWith("[knowledge] "))
        .map((l) => JSON.parse(l.text.slice("[knowledge] ".length)) as Record<string, unknown>),
  };
}

export { captureLogs };
