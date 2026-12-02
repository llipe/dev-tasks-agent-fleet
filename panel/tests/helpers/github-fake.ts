/**
 * The panel's one injectable `fetch` fake for GitHub (test plan §2, D-29).
 *
 * A route table keyed by method + URL pattern, a call recorder, and fault
 * injection. Responders answer only with the recorded response shapes in
 * `tests/fixtures/github/` (CT-03), so a test can never accept a shape GitHub
 * does not send. Unmatched requests fail loudly with a 599 so a missing route
 * is never mistaken for a GitHub answer.
 */

export interface RecordedCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
  redirect: RequestRedirect | undefined;
}

export type Responder = (call: RecordedCall, signal: AbortSignal | undefined) => Promise<Response>;

interface Route {
  method: string;
  pattern: RegExp;
  respond: Responder;
}

export interface GithubFake {
  /** Pass as the injected `fetch`. */
  fetch: typeof fetch;
  /** Every request, in order. */
  calls: RecordedCall[];
  /** Add a route. Later routes win, so a test can override a default. */
  on(method: string, pattern: RegExp, respond: Responder): void;
  /** Calls whose method and URL match. */
  callsTo(method: string, pattern: RegExp): RecordedCall[];
}

function headersToRecord(init: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(init).forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

export function createGithubFake(): GithubFake {
  const calls: RecordedCall[] = [];
  const routes: Route[] = [];

  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const call: RecordedCall = {
      method: (init?.method ?? "GET").toUpperCase(),
      url,
      headers: headersToRecord(init?.headers),
      body: typeof init?.body === "string" ? init.body : undefined,
      redirect: init?.redirect,
    };
    calls.push(call);
    for (let i = routes.length - 1; i >= 0; i -= 1) {
      const route = routes[i];
      if (route.method === call.method && route.pattern.test(url)) {
        return route.respond(call, init?.signal ?? undefined);
      }
    }
    return new Response("no fake route", { status: 599 });
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    calls,
    on(method, pattern, respond) {
      routes.push({ method: method.toUpperCase(), pattern, respond });
    },
    callsTo(method, pattern) {
      return calls.filter((c) => c.method === method.toUpperCase() && pattern.test(c.url));
    },
  };
}

/** A JSON response with GitHub's content type. */
export function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

/** A responder that never answers until the request's signal aborts (timeout fault). */
export function hangUntilAborted(): Responder {
  return (_call, signal) =>
    new Promise<Response>((_resolve, reject) => {
      if (!signal) return;
      const fail = () => reject(signal.reason ?? new DOMException("aborted", "AbortError"));
      if (signal.aborted) fail();
      else signal.addEventListener("abort", fail, { once: true });
    });
}

/** A responder whose answer the test releases later (single-flight tests). */
export function deferredResponder(): {
  respond: Responder;
  resolve: (r: Response) => void;
  reject: (e: unknown) => void;
} {
  let resolve!: (r: Response) => void;
  let reject!: (e: unknown) => void;
  const pending = new Promise<Response>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { respond: () => pending, resolve, reject };
}
