/**
 * Reads the server-side request record written by `access-log.preload.mjs`
 * (issue 574, G-03): one JSON line per HTTP request the panel under test
 * received.
 *
 * The path is fixed, like the stub ports: `playwright.config.ts` builds
 * `webServer.env` when the config loads, before anything else runs, and the
 * specs must name the same file.
 *
 * A spec never trusts an empty record. `settleAccessLog` sends a sentinel
 * request of its own and waits until the server has recorded it, so "no such
 * request" is only ever concluded from a record that demonstrably works, and
 * only over the requests the server received before the sentinel.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

export const ACCESS_LOG_FILE = path.join(os.tmpdir(), "panel-e2e-access-3100.log");

export interface AccessLogEntry {
  t: number;
  method: string;
  /** Path and query, with any field-guide capability cut down to `~cap`. */
  url: string;
  /** Whether a `Cookie` header came with the request (never its value). */
  cookie: boolean;
  origin: string | null;
}

/** Empties the record. Safe while the server runs: it appends line by line. */
export function resetAccessLog(): void {
  writeFileSync(ACCESS_LOG_FILE, "");
}

export function readAccessLog(): AccessLogEntry[] {
  if (!existsSync(ACCESS_LOG_FILE)) return [];
  return readFileSync(ACCESS_LOG_FILE, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as AccessLogEntry);
}

/** How many requests the server has recorded so far; pass it to `settleAccessLog`. */
export function accessLogMark(): number {
  return readAccessLog().length;
}

function get(baseURL: string, pathAndQuery: string): Promise<number> {
  const { hostname, port } = new URL(baseURL);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: hostname, port, path: pathAndQuery }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end();
  });
}

/**
 * The requests the server received after `mark` and before a sentinel request
 * sent now. Throws when the sentinel never shows up: the server is then not
 * running with the recorder (for example a hand-started server reused by
 * `reuseExistingServer`), and no absence claim can be made.
 */
export async function settleAccessLog(
  baseURL: string,
  mark: number,
  nonce: string,
): Promise<AccessLogEntry[]> {
  const sentinel = `/api/repositories?rkv-sentinel=${nonce}`;
  await get(baseURL, sentinel);
  const deadline = Date.now() + 5_000;
  for (;;) {
    const entries = readAccessLog();
    const at = entries.findIndex((e) => e.url === sentinel);
    if (at >= 0) return entries.slice(mark, at);
    if (Date.now() > deadline) {
      throw new Error(
        `the server access record ${ACCESS_LOG_FILE} never showed the sentinel request. ` +
          "The panel under test must be started by playwright.config.ts (webServer), which loads " +
          "tests/e2e/fixtures/access-log.preload.mjs; stop any other server on port 3100.",
      );
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}
