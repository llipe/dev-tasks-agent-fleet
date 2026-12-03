/**
 * S-232 (#500) — the relay behind `GET /api/tower/stream` (spec §6.2, §9;
 * control-tower D-24, D-27). Kept free of Next.js and Supabase so it runs with
 * a fake Realtime channel and fake timers; `app/api/tower/stream/route.ts`
 * supplies the service-role channel on `tower_change_markers` and the name
 * lookup.
 *
 * Contract (`docs/reference/tower-read-contract.md`, "Stream"):
 *  - The response is sent only once the Realtime channel is `SUBSCRIBED`
 *    **and** Realtime has confirmed the postgres_changes subscription with a
 *    `system` message `{ extension: "postgres_changes", status: "ok" }`, so
 *    a browser that sees the stream open cannot miss a later marker change.
 *    A channel that fails, a `system` error for postgres_changes (the table
 *    is not in the `supabase_realtime` publication), or no confirmation
 *    within 10 s answers 503 JSON, not a stream, and the page polls
 *    (S-232-AC-6). S-234 DR-1: `SUBSCRIBED` alone is the join reply; without
 *    the publication Realtime still joins, then reports the failure only in a
 *    `system` message, so waiting for `SUBSCRIBED` alone opened a stream
 *    that never signalled.
 *  - Each marker INSERT or UPDATE becomes one frame
 *    `event: changed` / `data: {"repository":"owner/name","seq":n}`. Nothing
 *    else from the row is read (S-232-AC-7): no tower content ever passes
 *    here. A marker whose repository is gone emits nothing.
 *  - The body starts with an SSE comment (`: open`), so the server flushes
 *    the headers at once and the browser's `open` fires without waiting for
 *    a change or the first heartbeat (a response with no body chunk is not
 *    sent). A heartbeat comment every 25 s keeps intermediaries from idling
 *    the connection out. Comments dispatch no event in the browser.
 *  - A channel error, or a postgres_changes `system` error, after the start
 *    ends the stream at a frame boundary, so the browser falls back. A client abort or a cancelled reader removes the
 *    channel and clears the heartbeat, once.
 *  - Name lookups run one at a time, in marker order, and each is bounded
 *    (5 s): one hung lookup cannot stall the later frames on the connection
 *    (DR-5). A lookup that fails or times out emits nothing for that marker
 *    and logs `tower_stream_lookup_failed` with `LOOKUP_ERROR` or
 *    `LOOKUP_TIMEOUT`.
 *  - Logs carry only `tower_stream_open`, `tower_stream_close`,
 *    `tower_stream_lookup_failed` or `tower_stream_error` with an error name:
 *    never a repository, an id, an error message or a cookie (SN-16).
 *
 * Who may connect is decided before this runs: `/api/tower/stream` is an
 * `api` route, so `proxy.ts` answers a request with no session 401 JSON
 * (ADR-008, PRD AC-23).
 */

export const TOWER_STREAM_HEARTBEAT_MS = 25_000;
export const TOWER_STREAM_SUBSCRIBE_TIMEOUT_MS = 10_000;
export const TOWER_STREAM_LOOKUP_TIMEOUT_MS = 5_000;

export type TowerStreamLog =
  | { event: "tower_stream_open" }
  | { event: "tower_stream_close" }
  | { event: "tower_stream_lookup_failed"; error: "LOOKUP_ERROR" | "LOOKUP_TIMEOUT" }
  | { event: "tower_stream_error"; error: string };

export interface TowerMarkerSubscription {
  unsubscribe(): void;
}

export interface TowerStreamDeps {
  /**
   * Subscribe to `tower_change_markers` INSERTs and UPDATEs. `onMarker` gets
   * the new row; `onStatus` the channel's status (`SUBSCRIBED`,
   * `CHANNEL_ERROR`, `TIMED_OUT`, `CLOSED`).
   */
  subscribe(handlers: {
    onMarker: (row: unknown) => void;
    onStatus: (status: string) => void;
    /** Every `system` message of the channel, as Realtime sent it. */
    onSystem: (message: unknown) => void;
  }): TowerMarkerSubscription;
  /** `full_name` of a tower repository by id, or null when it is gone. */
  repositoryName(id: string): Promise<string | null>;
  log(line: TowerStreamLog): void;
  heartbeatMs?: number;
  subscribeTimeoutMs?: number;
  lookupTimeoutMs?: number;
}

const FAILURES = new Set(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"]);

/** A status as it may be logged: a known name, or `OTHER`. Never the raw text. */
const statusName = (s: string) => (FAILURES.has(s) ? s : "OTHER");

function markerOf(row: unknown): { id: string; seq: number } | null {
  if (typeof row !== "object" || row === null) return null;
  const { repository_id: id, seq: raw } = row as Record<string, unknown>;
  if (typeof id !== "string" || id.length === 0) return null;
  const seq =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d+$/.test(raw)
        ? Number(raw)
        : NaN;
  if (!Number.isSafeInteger(seq) || seq < 0) return null;
  return { id, seq };
}

/**
 * A postgres_changes `system` message: `ok`, `error`, or null for anything
 * else (another extension, a malformed message). The message text is never
 * read: it names the table and is not logged.
 */
function postgresChangesOutcome(message: unknown): "ok" | "error" | null {
  if (typeof message !== "object" || message === null) return null;
  const { extension, status } = message as Record<string, unknown>;
  if (extension !== "postgres_changes" || typeof status !== "string") return null;
  return status === "ok" ? "ok" : "error";
}

/** One `changed` frame. Only the name and the counter, by construction. */
export function changedFrame(repository: string, seq: number): string {
  return `event: changed\ndata: ${JSON.stringify({ repository, seq })}\n\n`;
}

const HEARTBEAT_FRAME = ": heartbeat\n\n";
const OPEN_FRAME = ": open\n\n";

function unavailable(): Response {
  return new Response(JSON.stringify({ error: "STREAM_UNAVAILABLE" }), {
    status: 503,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export async function openTowerStream(
  deps: TowerStreamDeps,
  signal: AbortSignal,
): Promise<Response> {
  const heartbeatMs = deps.heartbeatMs ?? TOWER_STREAM_HEARTBEAT_MS;
  const timeoutMs = deps.subscribeTimeoutMs ?? TOWER_STREAM_SUBSCRIBE_TIMEOUT_MS;
  const encoder = new TextEncoder();
  const lookupTimeoutMs = deps.lookupTimeoutMs ?? TOWER_STREAM_LOOKUP_TIMEOUT_MS;
  const names = new Map<string, string>();
  const lookupTimers = new Set<ReturnType<typeof setTimeout>>();

  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let finished = false;
  let chain: Promise<void> = Promise.resolve();
  let settleSubscribe: ((status: string) => void) | null = null;
  let earlyStatus: string | null = null;
  let early: string[] = [];
  // DR-1: ready means joined (SUBSCRIBED) and postgres_changes confirmed.
  let joined = false;
  let confirmed = false;
  let waiting = true;
  let lateFailure: string | null = null;

  const emit = (text: string) => {
    if (finished) return;
    if (controller === null) early.push(text);
    else controller.enqueue(encoder.encode(text));
  };

  const finish = (line: TowerStreamLog | null) => {
    if (finished) return;
    finished = true;
    if (heartbeat !== null) clearInterval(heartbeat);
    heartbeat = null;
    for (const t of lookupTimers) clearTimeout(t);
    lookupTimers.clear();
    subscription.unsubscribe();
    if (line !== null) deps.log(line);
    try {
      controller?.close();
    } catch {
      // Already closed or cancelled by the runtime.
    }
  };

  /** One bounded lookup. Settles on the name, null, a failure or the timeout. */
  const lookup = (id: string) =>
    new Promise<string | null>((resolve) => {
      let settled = false;
      const settle = (name: string | null, failure: "LOOKUP_ERROR" | "LOOKUP_TIMEOUT" | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        lookupTimers.delete(timer);
        if (failure !== null && !finished) {
          deps.log({ event: "tower_stream_lookup_failed", error: failure });
        }
        resolve(name);
      };
      const timer = setTimeout(() => settle(null, "LOOKUP_TIMEOUT"), lookupTimeoutMs);
      lookupTimers.add(timer);
      // Started inside `then`, so a lookup that throws synchronously rejects too.
      Promise.resolve()
        .then(() => deps.repositoryName(id))
        .then(
          (name) => settle(name, null),
          () => settle(null, "LOOKUP_ERROR"),
        );
    });

  const relay = (row: unknown) => {
    const marker = markerOf(row);
    if (marker === null || finished) return;
    chain = chain.then(async () => {
      let name = names.get(marker.id) ?? null;
      if (name === null) {
        name = await lookup(marker.id);
        if (name !== null) names.set(marker.id, name);
      }
      if (name !== null) emit(changedFrame(name, marker.seq));
    });
  };

  /**
   * One outcome of the channel: `SUBSCRIBED` (ready) or a failure name. While
   * the wait below runs it settles the wait; reported before the wait began
   * (a synchronous channel) it is kept for it; after the wait a failure ends
   * the stream.
   */
  const outcome = (status: string) => {
    if (waiting) {
      if (settleSubscribe !== null) settleSubscribe(status);
      else if (earlyStatus === null) earlyStatus = status;
      return;
    }
    if (status === "SUBSCRIBED") return;
    if (controller === null) {
      if (lateFailure === null) lateFailure = status;
      return;
    }
    finish({ event: "tower_stream_error", error: statusName(status) });
  };

  const subscription = deps.subscribe({
    onMarker: relay,
    onStatus: (status) => {
      if (status !== "SUBSCRIBED") return outcome(status);
      joined = true;
      if (confirmed) outcome("SUBSCRIBED");
    },
    onSystem: (message) => {
      const result = postgresChangesOutcome(message);
      if (result === null) return;
      if (result === "error") return outcome("CHANNEL_ERROR");
      confirmed = true;
      if (joined) outcome("SUBSCRIBED");
    },
  });

  // Wait for SUBSCRIBED, a failure, the timeout or an abort.
  const first = await new Promise<string>((resolve) => {
    const done = (s: string) => {
      settleSubscribe = null;
      waiting = false;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(s);
    };
    const onAbort = () => done("ABORTED");
    const timer = setTimeout(() => done("SUBSCRIBE_TIMEOUT"), timeoutMs);
    settleSubscribe = done;
    if (earlyStatus !== null) done(earlyStatus);
    else if (signal.aborted) done("ABORTED");
    else signal.addEventListener("abort", onAbort, { once: true });
  });

  if (first !== "SUBSCRIBED") {
    finished = true;
    subscription.unsubscribe();
    if (first !== "ABORTED") {
      deps.log({
        event: "tower_stream_error",
        error: first === "SUBSCRIBE_TIMEOUT" ? first : statusName(first),
      });
    }
    return unavailable();
  }

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      deps.log({ event: "tower_stream_open" });
      c.enqueue(encoder.encode(OPEN_FRAME));
      for (const text of early) c.enqueue(encoder.encode(text));
      early = [];
      heartbeat = setInterval(() => emit(HEARTBEAT_FRAME), heartbeatMs);
      if (lateFailure !== null)
        finish({ event: "tower_stream_error", error: statusName(lateFailure) });
      else if (signal.aborted) finish({ event: "tower_stream_close" });
      else
        signal.addEventListener("abort", () => finish({ event: "tower_stream_close" }), {
          once: true,
        });
    },
    cancel() {
      finish({ event: "tower_stream_close" });
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
