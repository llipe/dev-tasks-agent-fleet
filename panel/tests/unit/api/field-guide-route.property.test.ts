import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpstreamError } from "@/lib/github/errors";
import { createCapabilitySigner, deriveCapabilityKey } from "@/lib/knowledge/capability";
import { FIELD_GUIDE_CSP } from "@/lib/knowledge/csp";
import { NotPresentError, TooLargeError } from "@/lib/knowledge/errors";
import { createFieldGuideRouteHandler } from "@/lib/knowledge/field-guide";
import type { GuardRepository } from "@/lib/knowledge/route-guards";
import { HEAD_SHA, RIEL, T, captureLogs } from "../../helpers/knowledge-harness";
import type { LogCapture } from "../../helpers/log-capture";
import { mulberry32, testSeed } from "../../helpers/prng";

/**
 * RT-07 (S-223, #517) — randomized requests against the field-guide handler, seed 517002,
 * 2,000 runs. Session ok/missing; capability none/valid/forged/expired; id valid, invalid,
 * unknown, archived or disabled; SHA valid/invalid; path from the RT-01 pool; extension in
 * mixed case; reader outcome incl. not present, too large, upstream and a plain exception.
 *
 * Properties: every response has H-1…H-4 exactly (CORP `cross-origin` iff the URL carries
 * a capability segment); `Cache-Control` is `private, max-age=300` iff the status is 200,
 * else `no-store`; status ∈ {200, 401, 404, 413, 415, 500, 502}; a non-200 body is an
 * `FG_*` code; a reader call happens only if auth, id, SHA, path and extension passed;
 * a disabled, non-archived repository behaves as an enabled one; `Access-Control-Allow-Origin: *`
 * appears iff the response is a capability-authorised 200 serving a font, and no other
 * `Access-Control-*` header ever appears (D-39).
 */

const SEED = testSeed(517002);
const RUNS = 2_000;
const SIGNER = createCapabilitySigner(deriveCapabilityKey("rt-07-ikm"));
const ARCHIVED = "44444444-4444-4444-8444-444444444444";
const DISABLED = "55555555-5555-4555-8555-555555555555";
const UNKNOWN = "99999999-9999-4999-8999-999999999999";
const ROWS: GuardRepository[] = [
  { ...RIEL, archived_at: null, is_enabled: true },
  { ...RIEL, id: ARCHIVED, archived_at: "2026-11-01T00:00:00Z", is_enabled: true },
  { ...RIEL, id: DISABLED, archived_at: null, is_enabled: false },
];
const PIECES = [
  "..",
  ".",
  "%2e",
  "%",
  "\\",
  "\u0000",
  "?",
  "#",
  "a",
  "index",
  "screens",
  "é",
  " ",
  "~cap.x",
];
const EXTENSIONS = ["html", "HTML", "Webp", "css", "js", "svg", "exe", "php", "", "woff2", "md"];
const ALLOWED = new Set(["html", "webp", "css", "js", "svg", "woff2", "md"]);

let logs: LogCapture;
beforeEach(() => {
  logs = captureLogs();
});
afterEach(() => logs.restore());

function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)] as T;
}

describe(`RT-07 field-guide route properties (seed ${SEED}, ${RUNS} runs)`, () => {
  it("holds for every generated request", async () => {
    const rand = mulberry32(SEED);
    const failures: string[] = [];
    const statuses = new Set<number>();
    for (let i = 0; i < RUNS && failures.length < 10; i += 1) {
      const session = rand() < 0.6;
      const id = pick(rand, [
        RIEL.id,
        RIEL.id,
        ARCHIVED,
        DISABLED,
        UNKNOWN,
        "abc",
        RIEL.id.toUpperCase(),
      ]);
      const sha = pick(rand, [HEAD_SHA, HEAD_SHA, HEAD_SHA, "HEAD", HEAD_SHA.toUpperCase()]);
      const capKind = pick(rand, ["none", "none", "valid", "forged", "expired"]);
      const capSegment =
        capKind === "valid"
          ? `~cap.${SIGNER.mint(id.toLowerCase(), sha, T)}`
          : capKind === "forged"
            ? `~cap.${T / 1000 + 100}.${"A".repeat(43)}`
            : capKind === "expired"
              ? `~cap.${SIGNER.mint(id.toLowerCase(), sha, T - 4_000_000)}`
              : null;
      const n = 1 + Math.floor(rand() * 3);
      const segs = Array.from({ length: n }, (_, j) => {
        const base = Array.from({ length: 1 + Math.floor(rand() * 2) }, () =>
          pick(rand, PIECES),
        ).join("");
        if (j < n - 1) return base;
        const ext = pick(rand, EXTENSIONS);
        return ext ? `${base}.${ext}` : base;
      });
      const outcome = pick(rand, ["ok", "ok", "ok", "absent", "large", "upstream", "boom"]);
      const readArtifact = vi.fn(async () => {
        if (outcome === "absent") throw new NotPresentError();
        if (outcome === "large") throw new TooLargeError(6_000_000, 5_242_880);
        if (outcome === "upstream") throw new UpstreamError("UPSTREAM_SERVER", 503);
        if (outcome === "boom") throw new Error("boom");
        return new Uint8Array([1, 2, 3]);
      });
      const handler = createFieldGuideRouteHandler({
        getClaims: async () =>
          session
            ? { data: { claims: { sub: "u" } }, error: null }
            : { data: null, error: { message: "x" } },
        findRepository: async (rid) => ROWS.find((r) => r.id === rid) ?? null,
        reader: { readArtifact },
        capabilities: () => SIGNER,
        now: () => T,
        logger: logs.logger,
      });
      const path = capSegment ? [capSegment, ...segs] : segs;
      // A generated first segment can itself start with `~cap.` (pool piece): it is then
      // the (invalid) capability segment.
      const capPresent = (path[0] as string).startsWith("~cap.");
      const res = await handler(new Request("http://panel.test/x"), {
        params: Promise.resolve({ id, sha, path }),
      });
      statuses.add(res.status);
      const label = `#${i} ${JSON.stringify({ session, id, sha, capKind, segs, outcome })} → ${res.status}`;

      const h = res.headers;
      if (
        h.get("content-security-policy") !== FIELD_GUIDE_CSP ||
        h.get("x-content-type-options") !== "nosniff" ||
        h.get("referrer-policy") !== "no-referrer" ||
        h.get("cross-origin-resource-policy") !== (capPresent ? "cross-origin" : "same-origin") ||
        h.get("cache-control") !== (res.status === 200 ? "private, max-age=300" : "no-store")
      ) {
        failures.push(`${label} headers`);
      }
      // D-39: ACAO `*` iff a capability-authorised 200 serving a font; never anything else.
      const lastSeg = path[path.length - 1] as string;
      const fontServed = res.status === 200 && capPresent && /\.(woff2?|ttf|otf)$/i.test(lastSeg);
      const cors = [...h.keys()].filter((n) => n.startsWith("access-control-"));
      if (
        fontServed
          ? cors.length !== 1 || h.get("access-control-allow-origin") !== "*"
          : cors.length !== 0
      ) {
        failures.push(`${label} cors`);
      }
      if (![200, 401, 404, 413, 415, 500, 502].includes(res.status))
        failures.push(`${label} status`);
      if (res.status !== 200 && !/^FG_[A-Z_]+$/.test(await res.text()))
        failures.push(`${label} body`);

      // Oracle for "passed everything before the read".
      const authOk = capPresent
        ? capKind === "valid" && /^[0-9a-f-]{36}$/i.test(id) && sha === HEAD_SHA
        : session;
      const idOk = /^[0-9a-f-]{36}$/i.test(id) && [RIEL.id, DISABLED].includes(id.toLowerCase());
      const shaOk = sha === HEAD_SHA;
      const last = segs[segs.length - 1] as string;
      const pathOk = segs.every(
        (s) => s !== "" && s !== "." && s !== ".." && !/[\\%?#\u0000]/.test(s),
      );
      const dot = last.lastIndexOf(".");
      const extOk = dot > 0 && ALLOWED.has(last.slice(dot + 1).toLowerCase());
      const shouldRead = authOk && idOk && shaOk && pathOk && extOk;
      if (readArtifact.mock.calls.length > 0 !== shouldRead) failures.push(`${label} read`);
      if (shouldRead && outcome === "ok" && res.status !== 200)
        failures.push(`${label} expected 200`);
    }
    expect(failures, `seed ${SEED}`).toEqual([]);
    expect([...statuses].sort()).toEqual([200, 401, 404, 413, 415, 500, 502]);
  });
});
