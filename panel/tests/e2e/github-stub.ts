/**
 * Local GitHub REST + Secrets Manager stub for the E2E suite (S-229 / #523;
 * D-29, D-44, test plan §4.14 harness, CT-07).
 *
 * One `node:http` server on a FIXED loopback port (`GITHUB_STUB_PORT`, see
 * `fixtures/stub-port.ts`), started by `global-setup.ts` before any scenario.
 * The panel under test reaches it through two variables set in
 * `playwright.config.ts`:
 *
 *   - `GITHUB_API_LOOPBACK_ORIGIN` — the D-44 override, honoured only for a
 *     loopback `http` origin; the token mint and every read go here instead of
 *     `https://api.github.com`.
 *   - `AWS_ENDPOINT_URL_SECRETS_MANAGER` — the SDK's own per-service endpoint
 *     variable, the same pattern as `AWS_ENDPOINT_URL_BEDROCK_AGENTCORE` for the
 *     AgentCore stub. A request with an `x-amz-target` header is answered as
 *     Secrets Manager.
 *
 * So the REAL route, reader, token and Secrets Manager code run end to end; only
 * the network peer is fake.
 *
 * GitHub routes (the CT-03 recorded shapes, nothing more):
 *
 *   POST /app/installations/{iid}/access_tokens   mint, exactly the requested repo,
 *                                                  `contents: read`, `metadata: read`
 *   GET  /repos/{o}/{r}/commits/{branch}           Accept `.sha` → HEAD as plain text
 *   GET  /repos/{o}/{r}/commits/{sha}?per_page=1   commit JSON (committer date)
 *   GET  /repos/{o}/{r}/commits?path=docs/field-guide&sha={head}&per_page=1
 *                                                  [] when the repo has no guide
 *   GET  /repos/{o}/{r}/compare/{guide}...{head}?per_page=1   `ahead_by`
 *   GET  /repos/{o}/{r}/contents/{path}?ref={head} raw bytes from the fixture dir
 *
 * Any other route answers 501 and is logged, so a scenario (TC-229-02) can prove
 * the panel made no unexpected call. A mint for an unknown installation is 404;
 * a Secrets Manager read of an unknown ARN is `ResourceNotFoundException`, so the
 * seeded `llipe/*` repositories keep the Wave B "credential failure" behaviour
 * (E2E-B-06) and never reach a GitHub route.
 *
 * Fixture repositories live under `fixtures/repo-knowledge/{name}/` laid out like
 * the real repository (`docs/field-guide/**`, `docs/graph/graph.json`,
 * `docs/graph/GRAPH_REPORT.md`) and are owned by `FIXTURE_OWNER`. A spec seeds a
 * row named `fixture/{name}` or `fixture/{name}-{suffix}`; the suffix lets a
 * scenario get a fresh repository id (the panel caches tokens, HEAD and file
 * bytes per repository id) while sharing the fixture files.
 *
 * Control endpoints (never GitHub paths, never called by the panel):
 *
 *   GET    /__stub/log      the request log as JSON (no token values in it)
 *   DELETE /__stub/log      clear it
 *   GET    /__stub/unrecorded  every 501 answered since start (never cleared)
 *   PUT    /__stub/faults   `{ "<repo name>": Fault }` — replaces all faults
 *   DELETE /__stub/faults   heal everything
 *
 * Sentinels (§2.3): the stub's installation token is `STUB_TOKEN`; scenarios
 * assert it never reaches a browser-visible response.
 */

import { createHash, generateKeyPairSync } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { GITHUB_STUB_ORIGIN, GITHUB_STUB_PORT } from "./fixtures/stub-port";

export { GITHUB_STUB_ORIGIN, GITHUB_STUB_PORT };

/** The installation token the stub mints (test plan §2.3 sentinel). */
export const STUB_TOKEN = "ghs_FAKEtoken0000000000000000000000000000";
/** `github_installations.installation_id` / `app_id` of the fixture installation. */
export const STUB_INSTALLATION_ID = 987654321;
export const STUB_APP_ID = 529001;
/** The key ARN the Secrets Manager fake answers; every other ARN is not found. */
export const STUB_KEY_ARN =
  "arn:aws:secretsmanager:us-east-1:000000000000:secret:e2e/GITHUB_APP_PRIVATE_KEY-S229";
export const FIXTURE_OWNER = "fixture";
export const GITHUB_API_VERSION = "2022-11-28";

/** The S-223 frame-asset fixture (`frame-assets.spec.ts`, `FIELD_GUIDE_E2E=1`). */
const FRAME_ASSETS = {
  installationId: 990223,
  arn: "arn:aws:secretsmanager:us-east-1:000000000000:secret:fg-stub",
  owner: "llipe",
  name: "fg-fixture",
  sha: process.env.FIELD_GUIDE_SHA ?? "0123456789abcdef0123456789abcdef01234567",
};

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE_ROOT = path.join(HERE, "fixtures", "repo-knowledge");
const FRAME_ASSETS_DIR = path.join(HERE, "fixtures", "field-guide-frame");

const DAY_MS = 86_400_000;

/** How a fixture repository answers. Dates are computed at request time. */
export interface FixtureRepo {
  /** Folder under `fixtures/repo-knowledge/`; absent → every file is 404. */
  dir: string | null;
  /** Guide commit age in days, or null when the repo has no `docs/field-guide/`. */
  guideAgeDays: number | null;
  /** Commits between the guide commit and HEAD (0 → the guide commit is HEAD). */
  behind: number;
}

/** The fixture repositories (test plan §4.14). */
export const FIXTURE_REPOS: Record<string, FixtureRepo> = {
  /** riel-shaped guide + 200-node graph + report. */
  guide: { dir: "guide", guideAgeDays: 2, behind: 0 },
  /** No artifacts at all. */
  bare: { dir: null, guideAgeDays: null, behind: 0 },
  /** 2,000-node graph, no guide. */
  big: { dir: "big", guideAgeDays: null, behind: 0 },
  /** `graph.schema_version: 2`. */
  v2: { dir: "v2", guideAgeDays: null, behind: 0 },
  /** AC-6: over the age threshold only. */
  "stale-31d": { dir: "guide", guideAgeDays: 31, behind: 1 },
  /** AC-6: over the commit threshold only. */
  "stale-101c": { dir: "guide", guideAgeDays: 1, behind: 101 },
  /** AC-6: under both thresholds. */
  "fresh-29d-99c": { dir: "guide", guideAgeDays: 29, behind: 99 },
};

/** Per-repository fault injection (exact repository name, suffix included). */
export interface Fault {
  /** Status for every `commits` and `compare` call. */
  commits?: number;
  /** Status for every `contents` call. */
  contents?: number;
  /** The mint grants `contents: write` (TC-229-23). */
  overScopedMint?: boolean;
  /** `Content-Length` sent for `docs/graph/graph.json` (TC-229-18). */
  graphContentLength?: number;
  /** Body served for `docs/graph/graph.json` instead of the fixture (malformed). */
  graphBody?: string;
}

export interface StubLogEntry {
  method: string;
  /** Path and query exactly as received. */
  path: string;
  status: number;
  /** `app-jwt`, `installation-token` (the stub token), `none` or `other`. */
  auth: "app-jwt" | "installation-token" | "none" | "other";
  apiVersion: string | null;
  accept: string | null;
  /** The mint request body, verbatim (it holds no secret). */
  body?: string;
  /** Secrets Manager calls: the action from `x-amz-target`. */
  awsTarget?: string;
}

export interface GithubStubHandle {
  origin: string;
  readonly log: ReadonlyArray<StubLogEntry>;
  close(): Promise<void>;
}

// ------------------------------------------------------------------ helpers

function sha1(text: string): string {
  return createHash("sha1").update(text).digest("hex");
}

/** The HEAD SHA the stub reports for a fixture repository (shared with specs). */
export function fixtureHeadSha(repoName: string): string {
  return sha1(`head:${repoName}`);
}

/** The guide-folder commit SHA (equal to HEAD when `behind` is 0). */
export function fixtureGuideSha(repoName: string): string {
  const base = fixtureFor(repoName);
  if (base && base.behind === 0) return fixtureHeadSha(repoName);
  return sha1(`guide:${repoName}`);
}

/** `guide` or `guide-ab12` → the `guide` fixture; anything else → undefined. */
export function fixtureFor(repoName: string): FixtureRepo | undefined {
  if (Object.hasOwn(FIXTURE_REPOS, repoName)) return FIXTURE_REPOS[repoName];
  const m = /^(.+)-[a-z0-9]{4,12}$/.exec(repoName);
  return m?.[1] && Object.hasOwn(FIXTURE_REPOS, m[1]) ? FIXTURE_REPOS[m[1]] : undefined;
}

function authKind(header: string | undefined): StubLogEntry["auth"] {
  if (!header) return "none";
  if (header === `Bearer ${STUB_TOKEN}`) return "installation-token";
  if (/^Bearer eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(header)) return "app-jwt";
  return "other";
}

const TYPES: Record<string, string> = {
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  json: "application/json",
  md: "text/markdown",
  webp: "image/webp",
  woff2: "font/woff2",
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => (body += c));
    req.on("end", () => resolve(body));
    req.on("error", () => resolve(body));
  });
}

/** A file under `root`, or null (never escapes `root`, never a directory). */
function fixtureFile(root: string, relPath: string): Buffer | null {
  const segments = relPath.split("/").map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return "\0";
    }
  });
  if (segments.some((s) => s === "" || s === "." || s === ".." || s.includes("\0"))) return null;
  const file = path.resolve(root, ...segments);
  if (!file.startsWith(`${root}${path.sep}`)) return null;
  try {
    return existsSync(file) && statSync(file).isFile() ? readFileSync(file) : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ server

export async function startGithubStub(port = GITHUB_STUB_PORT): Promise<GithubStubHandle> {
  const log: StubLogEntry[] = [];
  /** Every 501 since start; never cleared (TC-229-02). */
  const unrecorded: StubLogEntry[] = [];
  let faults: Record<string, Fault> = {};
  const githubLogFile = process.env.FIELD_GUIDE_GITHUB_LOG;

  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();

  function send(
    res: ServerResponse,
    entry: StubLogEntry,
    status: number,
    body: string | Buffer,
    headers: Record<string, string> = {},
  ): void {
    entry.status = status;
    log.push(entry);
    if (status === 501) unrecorded.push(entry);
    if (githubLogFile && !entry.awsTarget) {
      appendFileSync(githubLogFile, `${entry.method} ${entry.path}\n`);
    }
    res.writeHead(status, headers);
    res.end(body);
  }

  const json = (value: unknown) => JSON.stringify(value);

  async function control(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const body = await readBody(req);
    res.setHeader("content-type", "application/json");
    if (url.pathname === "/__stub/log" && req.method === "GET") {
      res.end(json(log));
    } else if (url.pathname === "/__stub/unrecorded" && req.method === "GET") {
      res.end(json(unrecorded));
    } else if (url.pathname === "/__stub/log" && req.method === "DELETE") {
      log.length = 0;
      res.end("{}");
    } else if (url.pathname === "/__stub/faults" && req.method === "PUT") {
      faults = JSON.parse(body || "{}") as Record<string, Fault>;
      res.end("{}");
    } else if (url.pathname === "/__stub/faults" && req.method === "DELETE") {
      faults = {};
      res.end("{}");
    } else {
      res.statusCode = 404;
      res.end("{}");
    }
  }

  async function secretsManager(
    req: IncomingMessage,
    res: ServerResponse,
    entry: StubLogEntry,
  ): Promise<void> {
    const body = await readBody(req);
    let secretId = "";
    try {
      secretId = String((JSON.parse(body) as { SecretId?: unknown }).SecretId ?? "");
    } catch {
      // keep empty
    }
    const headers = { "content-type": "application/x-amz-json-1.1" };
    if (entry.awsTarget !== "secretsmanager.GetSecretValue") {
      send(res, entry, 400, json({ __type: "UnknownOperationException" }), headers);
    } else if (secretId === STUB_KEY_ARN || secretId === FRAME_ASSETS.arn) {
      send(
        res,
        entry,
        200,
        json({ ARN: secretId, Name: "stub", SecretString: pem, VersionId: "v1" }),
        headers,
      );
    } else {
      send(
        res,
        entry,
        400,
        json({ __type: "ResourceNotFoundException", message: "Secrets Manager can't find it." }),
        { ...headers, "x-amzn-errortype": "ResourceNotFoundException" },
      );
    }
  }

  async function mint(
    req: IncomingMessage,
    res: ServerResponse,
    entry: StubLogEntry,
    installationId: number,
  ): Promise<void> {
    const body = await readBody(req);
    entry.body = body;
    if (entry.auth !== "app-jwt") return send(res, entry, 401, json({ message: "Bad JWT" }));
    let owner: string;
    if (installationId === STUB_INSTALLATION_ID) owner = FIXTURE_OWNER;
    else if (installationId === FRAME_ASSETS.installationId) owner = FRAME_ASSETS.owner;
    else return send(res, entry, 404, json({ message: "Not Found" }));
    let requested = "";
    try {
      requested = String(
        (JSON.parse(body) as { repositories?: unknown[] }).repositories?.[0] ?? "",
      );
    } catch {
      // stays empty → 422 below
    }
    if (requested === "") return send(res, entry, 422, json({ message: "Invalid request" }));
    const over = faults[requested]?.overScopedMint === true;
    send(
      res,
      entry,
      201,
      json({
        token: STUB_TOKEN,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        permissions: { contents: over ? "write" : "read", metadata: "read" },
        repository_selection: "selected",
        repositories: [{ name: requested, full_name: `${owner}/${requested}` }],
      }),
      { "content-type": "application/json; charset=utf-8" },
    );
  }

  function repoRead(
    res: ServerResponse,
    entry: StubLogEntry,
    owner: string,
    name: string,
    rest: string,
    url: URL,
  ): void {
    if (entry.auth !== "installation-token") {
      return send(res, entry, 401, json({ message: "Bad credentials" }));
    }
    const jsonHeaders = { "content-type": "application/json; charset=utf-8" };
    const fault = faults[name] ?? {};

    // The S-223 frame-asset repository: any ref, files from field-guide-frame/.
    if (owner === FRAME_ASSETS.owner && name === FRAME_ASSETS.name) {
      const contents = /^contents\/docs\/field-guide\/(.+)$/.exec(rest);
      const file = contents?.[1] ? fixtureFile(FRAME_ASSETS_DIR, contents[1]) : null;
      if (file) {
        const ext = contents![1]!.slice(contents![1]!.lastIndexOf(".") + 1).toLowerCase();
        return send(res, entry, 200, file, {
          "content-type": TYPES[ext] ?? "application/vnd.github.raw",
        });
      }
      return send(res, entry, 404, json({ message: "Not Found" }), jsonHeaders);
    }

    const repo = owner === FIXTURE_OWNER ? fixtureFor(name) : undefined;
    if (!repo) return send(res, entry, 404, json({ message: "Not Found" }), jsonHeaders);
    const head = fixtureHeadSha(name);
    const guideSha = fixtureGuideSha(name);
    const now = Date.now();

    const isCommitsCall =
      rest === "commits" || rest.startsWith("commits/") || rest.startsWith("compare/");
    if (isCommitsCall && fault.commits) {
      return send(res, entry, fault.commits, json({ message: "Service Unavailable" }), jsonHeaders);
    }

    // HEAD of the default branch, as a plain-text SHA.
    const branch = /^commits\/([^/]+)$/.exec(rest);
    if (branch && !/^[0-9a-f]{40}$/.test(branch[1]!)) {
      if (entry.accept !== "application/vnd.github.sha") {
        return send(res, entry, 501, json({ message: "stub: unexpected Accept" }), jsonHeaders);
      }
      return send(res, entry, 200, head, { "content-type": "text/plain; charset=utf-8" });
    }

    // One commit's JSON (the graph route's committer date).
    if (branch && url.searchParams.get("per_page") === "1") {
      if (branch[1] !== head && branch[1] !== guideSha) {
        return send(res, entry, 422, json({ message: "No commit found" }), jsonHeaders);
      }
      const date = new Date(now - DAY_MS).toISOString();
      return send(
        res,
        entry,
        200,
        json({
          sha: branch[1],
          commit: { committer: { name: "Fixture", email: "fixture@example.test", date } },
        }),
        jsonHeaders,
      );
    }

    // The newest commit touching docs/field-guide.
    if (rest === "commits" && url.searchParams.get("path") === "docs/field-guide") {
      if (url.searchParams.get("sha") !== head) {
        return send(res, entry, 501, json({ message: "stub: unexpected sha" }), jsonHeaders);
      }
      if (repo.guideAgeDays === null) return send(res, entry, 200, "[]", jsonHeaders);
      const date = new Date(now - repo.guideAgeDays * DAY_MS).toISOString();
      return send(
        res,
        entry,
        200,
        json([{ sha: guideSha, commit: { committer: { name: "Fixture", date } } }]),
        jsonHeaders,
      );
    }

    const compare = /^compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(rest);
    if (compare) {
      if (compare[1] !== guideSha || compare[2] !== head) {
        return send(res, entry, 404, json({ message: "Not Found" }), jsonHeaders);
      }
      return send(
        res,
        entry,
        200,
        json({ status: "ahead", ahead_by: repo.behind, behind_by: 0, total_commits: repo.behind }),
        jsonHeaders,
      );
    }

    const contents = /^contents\/(.+)$/.exec(rest);
    if (contents) {
      if (fault.contents) {
        return send(
          res,
          entry,
          fault.contents,
          json({ message: "Service Unavailable" }),
          jsonHeaders,
        );
      }
      if (entry.accept !== "application/vnd.github.raw") {
        return send(res, entry, 501, json({ message: "stub: unexpected Accept" }), jsonHeaders);
      }
      if (url.searchParams.get("ref") !== head) {
        return send(res, entry, 404, json({ message: "No commit found for the ref" }), jsonHeaders);
      }
      const rel = contents[1]!;
      const raw = { "content-type": "application/vnd.github.raw" };
      if (rel === "docs/graph/graph.json" && fault.graphBody !== undefined) {
        return send(res, entry, 200, fault.graphBody, raw);
      }
      if (rel === "docs/graph/graph.json" && fault.graphContentLength !== undefined) {
        // Announce an over-cap body; the reader refuses on the header alone.
        entry.status = 200;
        log.push(entry);
        res.writeHead(200, { ...raw, "content-length": String(fault.graphContentLength) });
        res.write(Buffer.alloc(1024));
        setTimeout(() => res.destroy(), 2_000).unref();
        return;
      }
      const file = repo.dir ? fixtureFile(path.join(FIXTURE_ROOT, repo.dir), rel) : null;
      if (!file) return send(res, entry, 404, json({ message: "Not Found" }), jsonHeaders);
      return send(res, entry, 200, file, raw);
    }

    send(res, entry, 501, json({ message: "stub: unrecorded route" }), jsonHeaders);
  }

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", GITHUB_STUB_ORIGIN);
    if (url.pathname.startsWith("/__stub/")) {
      void control(req, res, url);
      return;
    }
    const header = (name: string) => {
      const v = req.headers[name];
      return typeof v === "string" ? v : null;
    };
    const entry: StubLogEntry = {
      method: req.method ?? "GET",
      path: req.url ?? "/",
      status: 0,
      auth: authKind(req.headers.authorization),
      apiVersion: header("x-github-api-version"),
      accept: header("accept"),
    };
    const target = header("x-amz-target");
    if (target !== null) {
      entry.awsTarget = target;
      void secretsManager(req, res, entry);
      return;
    }

    const mintPath = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(url.pathname);
    if (mintPath && req.method === "POST") {
      void mint(req, res, entry, Number(mintPath[1]));
      return;
    }
    const repoPath = /^\/repos\/([^/]+)\/([^/]+)\/(.+)$/.exec(url.pathname);
    if (repoPath && req.method === "GET") {
      repoRead(res, entry, repoPath[1]!, repoPath[2]!, repoPath[3]!, url);
      return;
    }
    send(res, entry, 501, json({ message: "stub: unrecorded route" }), {
      "content-type": "application/json",
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });

  const bound = (server.address() as AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${bound}`,
    log,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

// ------------------------------------------------------- control (specs)

/** The stub's request log, read from a spec (worker process). */
export async function stubLog(): Promise<StubLogEntry[]> {
  const res = await fetch(`${GITHUB_STUB_ORIGIN}/__stub/log`);
  return (await res.json()) as StubLogEntry[];
}

/** Every request the stub answered 501 since it started (TC-229-02). */
export async function stubUnrecorded(): Promise<StubLogEntry[]> {
  const res = await fetch(`${GITHUB_STUB_ORIGIN}/__stub/unrecorded`);
  return (await res.json()) as StubLogEntry[];
}

export async function clearStubLog(): Promise<void> {
  await fetch(`${GITHUB_STUB_ORIGIN}/__stub/log`, { method: "DELETE" });
}

export async function setStubFaults(faults: Record<string, Fault>): Promise<void> {
  await fetch(`${GITHUB_STUB_ORIGIN}/__stub/faults`, {
    method: "PUT",
    body: JSON.stringify(faults),
  });
}

export async function healStub(): Promise<void> {
  await fetch(`${GITHUB_STUB_ORIGIN}/__stub/faults`, { method: "DELETE" });
}
