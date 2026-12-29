/**
 * Server-side request record for the E2E run (issue 574, G-03).
 *
 * Loaded into the panel under test with `NODE_OPTIONS=--import` (see
 * `playwright.config.ts`, `webServer.command`). It appends one JSON line per
 * HTTP request the Node server RECEIVES to the file named by `E2E_ACCESS_LOG`,
 * before Next routes it. A spec can then assert that a request never reached
 * the server, which a browser-side recorder alone cannot prove.
 *
 * Inert unless `E2E_ACCESS_LOG` is set. It changes nothing about how the
 * request is handled. A line holds the method, the URL, whether a `Cookie`
 * header came with it and the `Origin` header. It never holds a cookie value,
 * and the field-guide capability (a bearer credential, D-38) is cut out of the
 * URL before it is written.
 */
import { appendFileSync } from "node:fs";
import http from "node:http";

const file = process.env.E2E_ACCESS_LOG;

if (file) {
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function patchedEmit(event, ...args) {
    if (event === "request") {
      try {
        const req = args[0];
        const line = {
          t: Date.now(),
          method: req.method,
          url: String(req.url).replace(/~cap\.[^/?#]*/g, "~cap"),
          cookie: typeof req.headers.cookie === "string" && req.headers.cookie.length > 0,
          origin: req.headers.origin ?? null,
        };
        appendFileSync(file, `${JSON.stringify(line)}\n`);
      } catch {
        // Recording must never break the server under test; a spec that needs
        // the record fails on its own positive control when a line is missing.
      }
    }
    return emit.call(this, event, ...args);
  };
}
