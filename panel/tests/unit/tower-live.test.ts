import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TOWER_POLL_INTERVAL_MS,
  TOWER_SIGNAL_WINDOW_MS,
  TOWER_STREAM_URL,
  createTowerLive,
  groupSignals,
  parseTowerSignal,
  type EventSourceLike,
  type TowerLiveState,
} from "@/lib/tower/live";
import { towerTreeUrl } from "@/lib/tower/url-state";

/**
 * Layer 1 — S-232 (#500): the browser side of live updates, with no DOM and
 * no network. `lib/tower/live.ts` holds the pure parts the page wires up
 * (`components/tower/useTowerLive.ts`):
 *  - `parseTowerSignal`: what a `changed` frame may carry (D-24, SN-24);
 *  - `groupSignals`: signals inside one second are one refetch per
 *    repository (S-232-AC-4, D-24);
 *  - `createTowerLive`: the stream / fallback state machine driven by a fake
 *    `EventSource` and fake timers (S-232-AC-6, D-24): on error the stream is
 *    closed, the page is "paused", and every 30 s it polls once and tries the
 *    stream again; when the stream opens again it is "live" and the poll timer
 *    is gone.
 * Plus the D-81 carry-forward: a rejected push does not bump the change
 * marker, read from the migrations that write it.
 *
 * Test plan `workstream/test-plan-control-tower-wave-b.md` v1.2 §3.4 (LIVE-U):
 * TC-232-13, -14, -18, -19, -24 (state half); §5 SN-24; §7 RT-13 (seed
 * 232013), RT-14 (seed 232014); S-232-CF-1 (D-81).
 */

class FakeEventSource implements EventSourceLike {
  static all: FakeEventSource[] = [];
  readonly url: string;
  closed = false;
  private listeners = new Map<string, ((ev: { data?: unknown }) => void)[]>();
  constructor(url: string) {
    this.url = url;
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, cb: (ev: { data?: unknown }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
  }
  close() {
    this.closed = true;
  }
  private fire(type: string, ev: { data?: unknown } = {}) {
    for (const cb of this.listeners.get(type) ?? []) cb(ev);
  }
  open() {
    this.fire("open");
  }
  fail() {
    this.fire("error");
  }
  changed(data: unknown) {
    this.fire("changed", { data: typeof data === "string" ? data : JSON.stringify(data) });
  }
  static openCount() {
    return FakeEventSource.all.filter((e) => !e.closed).length;
  }
  static latest() {
    return FakeEventSource.all[FakeEventSource.all.length - 1]!;
  }
}

function harness() {
  const states: TowerLiveState[] = [];
  const signals: string[][] = [];
  const polls: number[] = [];
  const reopens: number[] = [];
  const firstOpens: number[] = [];
  const live = createTowerLive({
    createEventSource: (url) => new FakeEventSource(url),
    onState: (s) => states.push(s),
    onSignals: (names) => signals.push(names),
    onPoll: () => polls.push(Date.now()),
    onReopen: () => reopens.push(Date.now()),
    onFirstOpen: () => firstOpens.push(Date.now()),
  });
  return { live, states, signals, polls, reopens, firstOpens };
}

beforeEach(() => {
  FakeEventSource.all = [];
  vi.useFakeTimers({ now: 0 });
});
afterEach(() => {
  vi.useRealTimers();
});

/** A small seeded PRNG (mulberry32), so a failing property run can be replayed. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("constants (D-24)", () => {
  it("the stream URL, the one-second window and the 30-second poll", () => {
    expect(TOWER_STREAM_URL).toBe("/api/tower/stream");
    expect(TOWER_SIGNAL_WINDOW_MS).toBe(1_000);
    expect(TOWER_POLL_INTERVAL_MS).toBe(30_000);
  });
});

describe("parseTowerSignal — what a changed frame may carry (SN-24)", () => {
  it("accepts { repository, seq } with an owner/name and a whole number", () => {
    expect(parseTowerSignal(JSON.stringify({ repository: "acme/console", seq: 5 }))).toEqual({
      repository: "acme/console",
      seq: 5,
    });
    expect(parseTowerSignal('{"repository":"e2e/icons.svg","seq":0}')).toEqual({
      repository: "e2e/icons.svg",
      seq: 0,
    });
  });

  it.each([
    [
      "a path that climbs out of the tree endpoint",
      { repository: "../../api/auth/logout", seq: 1 },
    ],
    ["three segments with a climb", { repository: "acme/console/../../x", seq: 1 }],
    ["three segments", { repository: "a/b/c", seq: 1 }],
    ["a dot segment", { repository: "../..", seq: 1 }],
    ["a single dot owner", { repository: "./console", seq: 1 }],
    ["upper case (names are lowercased, D-50)", { repository: "Acme/Console", seq: 1 }],
    ["a string seq", { repository: "acme/console", seq: "5" }],
    ["a negative seq", { repository: "acme/console", seq: -1 }],
    ["a fractional seq", { repository: "acme/console", seq: 1.5 }],
    ["no seq", { repository: "acme/console" }],
    ["a number repository", { repository: 7, seq: 1 }],
    ["an array", ["acme/console", 1]],
    ["null", null],
  ])("refuses %s", (_label, value) => {
    expect(parseTowerSignal(JSON.stringify(value))).toBeNull();
  });

  it("refuses data that is not JSON, or not a string, without throwing", () => {
    expect(parseTowerSignal("not json")).toBeNull();
    expect(parseTowerSignal("")).toBeNull();
    expect(parseTowerSignal(undefined)).toBeNull();
    expect(parseTowerSignal({ repository: "acme/console", seq: 1 })).toBeNull();
  });

  it("a known name reaches the tree endpoint with each segment URL-encoded", () => {
    const s = parseTowerSignal('{"repository":"acme/my.repo-1","seq":2}')!;
    expect(towerTreeUrl(s.repository, false)).toBe(
      "/api/tower/repositories/acme/my.repo-1?scope=recent&show_hidden=false",
    );
  });
});

describe("groupSignals — one refetch per repository per window (S-232-AC-4)", () => {
  it("TC-232-13: A@0, A@200, B@300, A@900, A@1100 → {A, B} then {A}", () => {
    expect(
      groupSignals([
        { repository: "a/a", atMs: 0 },
        { repository: "a/a", atMs: 200 },
        { repository: "b/b", atMs: 300 },
        { repository: "a/a", atMs: 900 },
        { repository: "a/a", atMs: 1_100 },
      ]),
    ).toEqual([["a/a", "b/b"], ["a/a"]]);
  });

  it("TC-232-14: 50 signals for A in one second are one refetch; 50 across A, B, C one each", () => {
    const one = Array.from({ length: 50 }, (_, i) => ({ repository: "a/a", atMs: i * 19 }));
    expect(groupSignals(one)).toEqual([["a/a"]]);
    const three = Array.from({ length: 50 }, (_, i) => ({
      repository: ["a/a", "b/b", "c/c"][i % 3]!,
      atMs: i * 19,
    }));
    expect(groupSignals(three)).toEqual([["a/a", "b/b", "c/c"]]);
  });

  it("a gap longer than the window starts a new batch; nothing gives no batch", () => {
    expect(groupSignals([])).toEqual([]);
    expect(
      groupSignals([
        { repository: "a/a", atMs: 0 },
        { repository: "a/a", atMs: 5_000 },
      ]),
    ).toEqual([["a/a"], ["a/a"]]);
  });
});

describe("createTowerLive — signals over the stream (S-232-AC-4)", () => {
  it("opens one stream on the stream URL and is live once it opens", () => {
    const h = harness();
    h.live.start();
    expect(FakeEventSource.all).toHaveLength(1);
    expect(FakeEventSource.latest().url).toBe("/api/tower/stream");
    expect(h.live.snapshot().state).toBe("connecting");
    FakeEventSource.latest().open();
    expect(h.states).toEqual(["live"]);
    expect(h.reopens).toEqual([]);
  });

  it("TC-232-13 at run time: the batcher flushes the same groups as groupSignals", () => {
    const h = harness();
    h.live.start();
    const es = FakeEventSource.latest();
    es.open();
    const at = (ms: number, repository: string) => {
      vi.advanceTimersByTime(ms - Date.now());
      es.changed({ repository, seq: ms });
    };
    at(0, "a/a");
    at(200, "a/a");
    at(300, "b/b");
    at(900, "a/a");
    at(1_100, "a/a");
    vi.advanceTimersByTime(5_000);
    expect(h.signals).toEqual([["a/a", "b/b"], ["a/a"]]);
  });

  it("TC-232-14: 50 frames for A in one second flush once; malformed frames are ignored", () => {
    const h = harness();
    h.live.start();
    const es = FakeEventSource.latest();
    es.open();
    for (let i = 0; i < 50; i += 1) {
      es.changed({ repository: "a/a", seq: i });
      es.changed("garbage");
      es.changed({ repository: "../../api/auth/logout", seq: i });
      vi.advanceTimersByTime(19);
    }
    vi.advanceTimersByTime(2_000);
    expect(h.signals).toEqual([["a/a"]]);
  });

  it("RT-13 (seed 232013): 1,000 timelines — each repository with a signal in a window is refetched exactly once for it", () => {
    const rand = prng(232013);
    for (let run = 0; run < 1_000; run += 1) {
      FakeEventSource.all = [];
      vi.setSystemTime(0);
      const h = harness();
      h.live.start();
      const es = FakeEventSource.latest();
      es.open();
      const repos = Array.from({ length: 1 + Math.floor(rand() * 5) }, (_, i) => `o/r${i}`);
      const n = Math.floor(rand() * 201);
      const times = Array.from({ length: n }, () => Math.floor(rand() * 5_000)).sort(
        (a, b) => a - b,
      );
      const timeline = times.map((atMs) => ({
        repository: repos[Math.floor(rand() * repos.length)]!,
        atMs,
      }));
      for (const s of timeline) {
        vi.advanceTimersByTime(s.atMs - Date.now());
        es.changed({ repository: s.repository, seq: 1 });
      }
      vi.advanceTimersByTime(10_000);
      const expected = groupSignals(timeline);
      expect(h.signals, `run ${run}`).toEqual(expected);
      for (const batch of h.signals) expect(new Set(batch).size).toBe(batch.length);
      const signalled = new Set(timeline.map((s) => s.repository));
      for (const r of repos) {
        if (!signalled.has(r)) expect(h.signals.flat()).not.toContain(r);
      }
      h.live.stop();
    }
  });
});

describe("createTowerLive — the polling fallback (S-232-AC-6)", () => {
  it("TC-232-18: error → paused and closed; at 30 s one poll and one retry; on open live, timer cleared", () => {
    const h = harness();
    h.live.start();
    const first = FakeEventSource.latest();
    first.open();
    first.fail();
    expect(first.closed).toBe(true);
    expect(h.live.snapshot()).toMatchObject({ state: "paused", pollScheduled: true });
    expect(h.states).toEqual(["live", "paused"]);

    vi.advanceTimersByTime(TOWER_POLL_INTERVAL_MS - 1);
    expect(h.polls).toEqual([]);
    expect(FakeEventSource.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(h.polls).toEqual([30_000]);
    expect(FakeEventSource.all).toHaveLength(2);

    FakeEventSource.latest().open();
    expect(h.live.snapshot()).toMatchObject({ state: "live", pollScheduled: false });
    expect(h.states).toEqual(["live", "paused", "live"]);
    vi.advanceTimersByTime(120_000);
    expect(h.polls).toHaveLength(1);
  });

  it("a stream that never opens is paused too", () => {
    const h = harness();
    h.live.start();
    FakeEventSource.latest().fail();
    expect(h.live.snapshot().state).toBe("paused");
    expect(h.states).toEqual(["paused"]);
  });

  it("TC-232-19: five failed retries — one poll every 30 s, never faster, never two streams; nothing left after stop", () => {
    const h = harness();
    h.live.start();
    FakeEventSource.latest().fail();
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(TOWER_POLL_INTERVAL_MS);
      expect(FakeEventSource.openCount()).toBeLessThanOrEqual(1);
      FakeEventSource.latest().fail();
      FakeEventSource.latest().fail();
      expect(FakeEventSource.openCount()).toBe(0);
    }
    expect(h.polls).toEqual([30_000, 60_000, 90_000, 120_000, 150_000]);
    expect(h.live.snapshot().state).toBe("paused");
    h.live.stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(FakeEventSource.openCount()).toBe(0);
  });

  it("TC-232-24 (state half): a reopen after a drop asks for one catch-up; the first open does not", () => {
    const h = harness();
    h.live.start();
    FakeEventSource.latest().open();
    expect(h.reopens).toEqual([]);
    FakeEventSource.latest().fail();
    vi.advanceTimersByTime(TOWER_POLL_INTERVAL_MS);
    FakeEventSource.latest().open();
    expect(h.reopens).toHaveLength(1);
  });

  it("TC-232-24b (DR-1): the first open asks for one catch-up of its own, never again", () => {
    const h = harness();
    h.live.start();
    expect(h.firstOpens).toEqual([]);
    FakeEventSource.latest().open();
    expect(h.firstOpens).toHaveLength(1);
    expect(h.reopens).toEqual([]);
    expect(h.polls).toEqual([]);
    FakeEventSource.latest().fail();
    vi.advanceTimersByTime(TOWER_POLL_INTERVAL_MS);
    FakeEventSource.latest().open();
    expect(h.firstOpens).toHaveLength(1);
    expect(h.reopens).toHaveLength(1);
  });

  it("events from a closed stream are ignored", () => {
    const h = harness();
    h.live.start();
    const old = FakeEventSource.latest();
    old.open();
    old.fail();
    old.changed({ repository: "a/a", seq: 1 });
    old.open();
    vi.advanceTimersByTime(2_000);
    expect(h.signals).toEqual([]);
    expect(h.live.snapshot().state).toBe("paused");
  });

  it("stop closes the stream and drops a pending batch", () => {
    const h = harness();
    h.live.start();
    const es = FakeEventSource.latest();
    es.open();
    es.changed({ repository: "a/a", seq: 1 });
    h.live.stop();
    vi.advanceTimersByTime(5_000);
    expect(es.closed).toBe(true);
    expect(h.signals).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("RT-14 (seed 232014): 500 random sequences keep the invariants", () => {
    const rand = prng(232014);
    for (let run = 0; run < 500; run += 1) {
      FakeEventSource.all = [];
      const h = harness();
      h.live.start();
      for (let step = 0; step < 40; step += 1) {
        const r = rand();
        const es = FakeEventSource.latest();
        if (r < 0.25) es.open();
        else if (r < 0.5) es.fail();
        else if (r < 0.75) es.changed({ repository: "a/a", seq: step });
        else vi.advanceTimersByTime(TOWER_POLL_INTERVAL_MS);
        const s = h.live.snapshot();
        expect(FakeEventSource.openCount(), `run ${run} step ${step}`).toBeLessThanOrEqual(1);
        expect(s.pollScheduled, `run ${run} step ${step}`).toBe(s.state === "paused");
      }
      h.live.stop();
      expect(vi.getTimerCount()).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// S-232-CF-1, D-81: only an accepted push (and a hide or unhide, D-85) bumps
// `tower_change_markers`. A rejected push is recorded by
// `tower_record_rejection`, which never touches the marker, and a duplicate
// returns from `tower_apply_push` before the marker step. Rejection counters
// and `rejected_since` reach an open page on its next refetch, not live.
// TC-232-11 proves the same over the real stack (STR-I).
// ---------------------------------------------------------------------------

const MIGRATIONS = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));
const sqlOf = (suffix: string) => {
  const file = readdirSync(MIGRATIONS).find((f) => f.endsWith(suffix));
  if (!file) throw new Error(`no migration *${suffix}`);
  return readFileSync(join(MIGRATIONS, file), "utf8")
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
};

/** The body of one `create or replace function <name>(` … `$$;`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`no function ${name}`);
  const open = sql.indexOf("$$", start);
  const close = sql.indexOf("$$", open + 2);
  return sql.slice(open + 2, close);
}

describe("D-81: a rejected push does not bump the change marker (S-232-CF-1)", () => {
  it("every migration that writes tower_change_markers is apply_push or set_hidden", () => {
    const writers = readdirSync(MIGRATIONS)
      .filter((f) => /_tower_[a-z_]+\.sql$/.test(f))
      .filter((f) =>
        /\b(insert\s+into|update)\s+(public\.)?tower_change_markers\b/i.test(
          sqlOf(f.slice(f.indexOf("_"))),
        ),
      )
      .map((f) => f.replace(/^\d+_/, ""));
    expect(writers.sort()).toEqual(["tower_apply_push.sql", "tower_set_hidden.sql"]);
  });

  it("tower_record_rejection never touches the marker", () => {
    const body = functionBody(sqlOf("_tower_ingest.sql"), "public.tower_record_rejection");
    expect(body).toMatch(/tower_pushes/);
    expect(body).not.toMatch(/tower_change_markers/);
  });

  it("in tower_apply_push, the marker is bumped once, after every non-accepted return", () => {
    const body = functionBody(sqlOf("_tower_apply_push.sql"), "public.tower_apply_push");
    const marker = [...body.matchAll(/tower_change_markers/g)].map((m) => m.index!);
    expect(marker.length).toBeGreaterThan(0);
    const firstMarker = Math.min(...marker);
    for (const outcome of ["duplicate", "unknown_repository"]) {
      const returns = [...body.matchAll(new RegExp(`'outcome',\\s*'${outcome}'`, "g"))].map(
        (m) => m.index!,
      );
      expect(returns.length, outcome).toBeGreaterThan(0);
      for (const r of returns) expect(r, outcome).toBeLessThan(firstMarker);
    }
    const accepted = body.search(/'outcome',\s*'accepted'/);
    expect(accepted).toBeGreaterThan(Math.max(...marker));
  });
});
