/**
 * S-232 (#500) — the browser side of live updates on `/tower` (spec §9,
 * §10.3; control-tower D-24, D-84, D-86), kept free of React and the DOM so
 * it runs under fake timers and a fake `EventSource`.
 *
 * The panel publishes one change marker per repository (D-24). The stream
 * route (`GET /api/tower/stream`, `lib/tower/stream.ts`) relays each marker
 * change as a `changed` frame carrying `{ repository, seq }` and nothing else.
 * The page then reads that repository again through the read contract. This
 * module owns:
 *
 *  - `parseTowerSignal`: a frame is used only when it is exactly a lowercase
 *    `owner/name` and a whole `seq`; anything else is dropped without error,
 *    so a frame can never steer a request (SN-24);
 *  - `groupSignals` / the batcher in `createTowerLive`: signals inside one
 *    second are one refetch per repository (S-232-AC-4). The window opens at
 *    the first signal and closes one second later;
 *  - `createTowerLive`: the state machine. `connecting` until the stream
 *    opens, then `live`. On any stream error the stream is closed (the
 *    browser's own retry is not used) and the state is `paused`: every 30 s
 *    the page polls once and the stream is tried again, never faster and
 *    never with two streams open. When a retry opens, the state is `live`
 *    again, the poll timer is cleared and the page catches up once
 *    (`onReopen`), since nothing missed while paused is replayed. The first
 *    open catches up too (`onFirstOpen`, verifier DR-1): a push between the
 *    server render and the subscription would otherwise be missed.
 *
 * Client-safe: no Supabase, no Server Action, no `fetch`.
 */

export const TOWER_STREAM_URL = "/api/tower/stream";
/** Signals inside this window are one refetch per repository (D-24). */
export const TOWER_SIGNAL_WINDOW_MS = 1_000;
/** While the stream is down, the page polls this often (D-24, S-232-AC-6). */
export const TOWER_POLL_INTERVAL_MS = 30_000;

export interface TowerSignal {
  repository: string;
  seq: number;
}

/** A lowercase `owner/name`, with no `.` or `..` segment (D-50). */
const NAME = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;

/** The `data` of a `changed` frame as a signal, or null when it is not exactly one. */
export function parseTowerSignal(data: unknown): TowerSignal | null {
  if (typeof data !== "string") return null;
  let v: unknown;
  try {
    v = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const { repository, seq } = v as Record<string, unknown>;
  if (typeof repository !== "string" || !NAME.test(repository)) return null;
  if (repository.split("/").some((part) => part === "." || part === "..")) return null;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) return null;
  return { repository, seq };
}

/**
 * Group a timeline of signals into refetch batches: a batch opens at its
 * first signal and holds every signal less than `windowMs` after it; each
 * repository appears once per batch, in first-seen order. The pure form of
 * what `createTowerLive`'s batcher does at run time.
 */
export function groupSignals(
  signals: readonly { repository: string; atMs: number }[],
  windowMs: number = TOWER_SIGNAL_WINDOW_MS,
): string[][] {
  const batches: string[][] = [];
  let start = -Infinity;
  let batch: string[] = [];
  for (const s of signals) {
    if (s.atMs - start >= windowMs) {
      if (batch.length > 0) batches.push(batch);
      batch = [];
      start = s.atMs;
    }
    if (!batch.includes(s.repository)) batch.push(s.repository);
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/** The part of `EventSource` the state machine uses. */
export interface EventSourceLike {
  addEventListener(type: string, listener: (ev: { data?: unknown }) => void): void;
  close(): void;
}

export type TowerLiveState = "connecting" | "live" | "paused";

export interface TowerLiveOptions {
  createEventSource: (url: string) => EventSourceLike;
  onState: (state: TowerLiveState) => void;
  /** One batch: each repository named by a signal inside one window, once. */
  onSignals: (repositories: string[]) => void;
  /** While paused, every `pollMs`. */
  onPoll: () => void;
  /** The stream opened again after a drop: catch up once. */
  onReopen: () => void;
  /** The stream opened for the first time: catch up on what changed since the render. */
  onFirstOpen?: () => void;
  url?: string;
  pollMs?: number;
  windowMs?: number;
}

export interface TowerLive {
  start(): void;
  stop(): void;
  snapshot(): { state: TowerLiveState; pollScheduled: boolean; batchPending: boolean };
}

export function createTowerLive(options: TowerLiveOptions): TowerLive {
  const url = options.url ?? TOWER_STREAM_URL;
  const pollMs = options.pollMs ?? TOWER_POLL_INTERVAL_MS;
  const windowMs = options.windowMs ?? TOWER_SIGNAL_WINDOW_MS;

  let state: TowerLiveState = "connecting";
  let source: EventSourceLike | null = null;
  let opened = false;
  let stopped = false;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let batchTimer: ReturnType<typeof setTimeout> | null = null;
  let pending: string[] = [];

  const setState = (next: TowerLiveState) => {
    if (next === state) return;
    state = next;
    options.onState(next);
  };

  const flush = () => {
    batchTimer = null;
    const names = pending;
    pending = [];
    if (names.length > 0 && !stopped) options.onSignals(names);
  };

  const schedulePoll = () => {
    if (pollTimer !== null || stopped) return;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      if (stopped) return;
      options.onPoll();
      // Schedule the next tick first: a retry that opens clears it.
      schedulePoll();
      connect();
    }, pollMs);
  };

  const connect = () => {
    source?.close();
    const es = options.createEventSource(url);
    source = es;
    es.addEventListener("open", () => {
      if (source !== es || stopped || state === "live") return;
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      const reopened = opened;
      opened = true;
      setState("live");
      if (reopened) options.onReopen();
      else options.onFirstOpen?.();
    });
    es.addEventListener("error", () => {
      if (source !== es || stopped) return;
      es.close();
      source = null;
      setState("paused");
      schedulePoll();
    });
    es.addEventListener("changed", (ev) => {
      if (source !== es || stopped) return;
      const signal = parseTowerSignal(ev.data);
      if (signal === null) return;
      if (!pending.includes(signal.repository)) pending.push(signal.repository);
      if (batchTimer === null) batchTimer = setTimeout(flush, windowMs);
    });
  };

  return {
    start() {
      if (stopped || source !== null) return;
      connect();
    },
    stop() {
      stopped = true;
      source?.close();
      source = null;
      if (pollTimer !== null) clearTimeout(pollTimer);
      if (batchTimer !== null) clearTimeout(batchTimer);
      pollTimer = null;
      batchTimer = null;
      pending = [];
    },
    snapshot() {
      return { state, pollScheduled: pollTimer !== null, batchPending: batchTimer !== null };
    },
  };
}
