/**
 * Field-guide GitHub stub for the panel server under test (S-223 / #517, TC-223-42).
 *
 * Loaded ONLY by an explicit `NODE_OPTIONS="--import <this file>"` on the server
 * process, and inert unless `FIELD_GUIDE_GITHUB_STUB=1`. It never ships: it lives
 * under `tests/e2e/fixtures/` and nothing in the app imports it.
 *
 * What it replaces at the network boundary, so the REAL route, reader and token
 * code run end to end without GitHub or AWS:
 *
 *   - Secrets Manager: a local HTTP endpoint (127.0.0.1, `FIELD_GUIDE_SM_STUB_PORT`,
 *     default 54398) answers `GetSecretValue` with a PEM generated at start-up.
 *     `AWS_ENDPOINT_URL_SECRETS_MANAGER` is pointed at it when unset.
 *   - `https://api.github.com` (via `globalThis.fetch`):
 *       POST /app/installations/{iid}/access_tokens → a token scoped exactly to the
 *         requested repository (`contents: read`, `metadata: read`), owner
 *         `FIELD_GUIDE_STUB_OWNER` (default `llipe`);
 *       GET /repos/{o}/{r}/contents/docs/field-guide/{path}?ref={sha} → the file
 *         under `FIELD_GUIDE_FIXTURE_DIR` (default the frame-asset fixture), or 404.
 *     Every other GitHub call → 404. Every request path is appended to
 *     `FIELD_GUIDE_GITHUB_LOG` when set (one line each), so a test can check that no
 *     capability ever reaches GitHub.
 *
 * The repository and installation rows still come from the database (seeded by the
 * spec, or by a local Supabase HTTP stand-in).
 */

import { generateKeyPairSync } from "node:crypto";
import { appendFileSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.FIELD_GUIDE_GITHUB_STUB === "1" && !globalThis.__fieldGuideGithubStub) {
  globalThis.__fieldGuideGithubStub = true;

  const here = path.dirname(fileURLToPath(import.meta.url));
  const fixtureDir = path.resolve(
    process.env.FIELD_GUIDE_FIXTURE_DIR ?? path.join(here, "field-guide-frame"),
  );
  const owner = process.env.FIELD_GUIDE_STUB_OWNER ?? "llipe";
  const logFile = process.env.FIELD_GUIDE_GITHUB_LOG;
  const smPort = Number(process.env.FIELD_GUIDE_SM_STUB_PORT ?? 54398);

  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();

  const sm = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      let secretId = "stub";
      try {
        secretId = JSON.parse(body).SecretId ?? secretId;
      } catch {
        // keep the default
      }
      res.writeHead(200, { "content-type": "application/x-amz-json-1.1" });
      res.end(JSON.stringify({ ARN: secretId, Name: "stub", SecretString: pem, VersionId: "v1" }));
    });
  });
  // A wrapper process (e.g. `pnpm exec`) that inherits NODE_OPTIONS may already hold
  // the port; any PEM is fine (the GitHub stub does not verify the App JWT).
  sm.on("error", () => {});
  sm.listen(smPort, "127.0.0.1");
  sm.unref();
  process.env.AWS_ENDPOINT_URL_SECRETS_MANAGER ??= `http://127.0.0.1:${smPort}`;

  const TYPES = { html: "text/html", css: "text/css", webp: "image/webp", woff2: "font/woff2" };
  const realFetch = globalThis.fetch;

  globalThis.fetch = async function stubbedFetch(input, init) {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.origin !== "https://api.github.com") return realFetch(input, init);
    if (logFile) appendFileSync(logFile, `${init?.method ?? "GET"} ${url.pathname}${url.search}\n`);

    const mint = /^\/app\/installations\/\d+\/access_tokens$/.exec(url.pathname);
    if (mint && (init?.method ?? "GET").toUpperCase() === "POST") {
      const requested = JSON.parse(String(init?.body ?? "{}")).repositories?.[0] ?? "x";
      return Response.json(
        {
          token: "ghs_STUBtoken0000000000000000000000000000",
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          permissions: { contents: "read", metadata: "read" },
          repositories: [{ name: requested, full_name: `${owner}/${requested}` }],
        },
        { status: 201 },
      );
    }

    const contents = /^\/repos\/[^/]+\/[^/]+\/contents\/docs\/field-guide\/(.+)$/.exec(
      url.pathname,
    );
    if (contents && url.searchParams.get("ref")) {
      const segments = contents[1].split("/").map(decodeURIComponent);
      const file = path.resolve(fixtureDir, ...segments);
      if (file.startsWith(`${fixtureDir}${path.sep}`)) {
        try {
          if (statSync(file).isFile()) {
            const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
            return new Response(readFileSync(file), {
              status: 200,
              headers: { "content-type": TYPES[ext] ?? "application/vnd.github.raw" },
            });
          }
        } catch {
          // fall through to 404
        }
      }
    }
    return Response.json({ message: "Not Found" }, { status: 404 });
  };
}
