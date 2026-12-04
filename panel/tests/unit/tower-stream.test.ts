import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { classifyRoute } from "@/lib/auth/route-policy";
import {
  TOWER_STREAM_HEARTBEAT_MS,
  TOWER_STREAM_LOOKUP_TIMEOUT_MS,
  TOWER_STREAM_SUBSCRIBE_TIMEOUT_MS,
  openTowerStream,
  type TowerStreamDeps,
  type TowerStreamLog,
} from "@/lib/tower/stream";

/**
 * Layer 1 — S-232 (#500): the stream relay behind `GET /api/tower/stream`
 * (`lib/tower/stream.ts`), with a fake Realtime channel and a fake name
 * lookup. The route adapter (`app/api/tower/stream/route.ts`) only wires the
 * service-role Supabase client to it, so every behaviour is proven here; the
 * Layer 2.5 suite (`tests/integration/tower-stream.test.ts`) proves the same
 * relay over the real stack.
 *
 * Test plan `workstream/test-plan-control-tower-wave-b.md` v1.2 §3.4 (STR-U):
 * TC-232-05 to -09, -12 (POL), -22; §4 CT-B-02; §5 SN-16.
 */

const ROUTE_FILE = fileURLToPath(new URL("../../app/api/tower/stream/route.ts", import.meta.url));

type Handlers = Parameters<TowerStreamDeps["subscribe"]>[0];

const OPEN = ": open\n\n";

function fakeRealtime() {
  const state = {
    handlers: null as Handlers | null,
    subscribed: 0,
    unsubscribed: 0,
  };
  const subscribe: TowerStreamDeps["subscribe"] = (h) => {
    state.handlers = h;
    state.subscribed += 1;
    return {
      unsubscribe: () => {
        state.unsubscribed += 1;
      },
    };
  };
  return { state, subscribe };
}

const NAMES: Record<string, string> = {
  "id-console": "acme/console",
  "id-new": "acme/new",
};

function setup(over: Partial<TowerStreamDeps> = {}) {
  const rt = fakeRealtime();
  const logs: TowerStreamLog[] = [];
  const lookups: string[] = [];
  const controller = new AbortController();
  const deps: TowerStreamDeps = {
    subscribe: rt.subscribe,
    repositoryName: async (id) => {
      lookups.push(id);
      return NAMES[id] ?? null;
    },
    log: (line) => logs.push(line),
    ...over,
  };
  const response = openTowerStream(deps, controller.signal);
  return { rt, logs, lookups, controller, response };
}

/** Collects everything the body has written so far, without waiting for the end. */
function collector(res: Response) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let done = false;
  const pump = (async () => {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      text += decoder.decode(r.value, { stream: true });
    }
    done = true;
  })();
  return {
    /** Everything after the leading `: open` comment (asserted on its own). */
    text: () => (text.startsWith(OPEN) ? text.slice(OPEN.length) : text),
    raw: () => text,
    done: () => done,
    pump,
  };
}

/** Let queued promise callbacks (the lookup chain, the reader) run. */
const settle = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};

/**
 * A minimal parser following the WHATWG event-stream rules (HTML §9.2.6):
 * lines end in LF; a line starting with `:` is a comment; `field: value`
 * strips one leading space; a blank line dispatches the event when the data
 * buffer is not empty; the event type defaults to `message`.
 */
function parseEventStream(wire: string): { type: string; data: string }[] {
  const events: { type: string; data: string }[] = [];
  let type = "";
  let data: string[] = [];
  for (const line of wire.split("\n")) {
    if (line === "") {
      if (data.length > 0) events.push({ type: type || "message", data: data.join("\n") });
      type = "";
      data = [];
      continue;
    }
    if (line.startsWith(":")) continue;
    const i = line.indexOf(":");
    const field = i < 0 ? line : line.slice(0, i);
    let value = i < 0 ? "" : line.slice(i + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") type = value;
    else if (field === "data") data.push(value);
  }
  return events;
}

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Realtime's confirmation that the postgres_changes subscription is live. */
const CONFIRMED = {
  extension: "postgres_changes",
  status: "ok",
  message: "Subscribed to PostgreSQL",
  channel: "tower-stream:x",
};
/** What Realtime sends when the table is not in the publication. */
const REFUSED = {
  extension: "postgres_changes",
  status: "error",
  message:
    "Unable to subscribe to changes with given parameters. Please check Realtime is enabled for the given connect parameters: [schema: public, table: tower_change_markers, filters: []]",
  channel: "tower-stream:x",
};

/** The channel joined and the postgres_changes subscription is confirmed. */
function ready(s: ReturnType<typeof setup>) {
  s.rt.state.handlers!.onStatus("SUBSCRIBED");
  s.rt.state.handlers!.onSystem(CONFIRMED);
}

async function opened(over: Partial<TowerStreamDeps> = {}) {
  const s = setup(over);
  ready(s);
  const res = await s.response;
  const body = collector(res);
  await settle();
  return { ...s, res, body };
}

describe("TC-232-05: one changed frame per marker change (S-232-AC-2)", () => {
  it("answers text/event-stream, uncached, only once the channel is subscribed", async () => {
    const s = setup();
    let resolved = false;
    void s.response.then(() => {
      resolved = true;
    });
    await settle();
    expect(resolved).toBe(false);
    ready(s);
    const res = await s.response;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    expect(s.logs).toEqual([{ event: "tower_stream_open" }]);
    s.controller.abort();
  });

  it("the body starts with an `: open` comment, so the headers are flushed at once", async () => {
    const s = await opened();
    expect(s.body.raw()).toBe(OPEN);
    expect(parseEventStream(s.body.raw())).toEqual([]);
    s.controller.abort();
  });

  it("a marker UPDATE for acme/console at seq 5 is one changed frame with exactly that data", async () => {
    const s = await opened();
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 5, changed_at: "x" });
    await settle();
    expect(s.body.text()).toBe('event: changed\ndata: {"repository":"acme/console","seq":5}\n\n');
    s.controller.abort();
  });

  it("CT-B-02: an SSE parser sees one changed event with the JSON data; heartbeats dispatch nothing", async () => {
    const s = await opened();
    vi.advanceTimersByTime(TOWER_STREAM_HEARTBEAT_MS);
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 5 });
    await settle();
    vi.advanceTimersByTime(TOWER_STREAM_HEARTBEAT_MS);
    await settle();
    const events = parseEventStream(s.body.text());
    expect(events).toEqual([{ type: "changed", data: '{"repository":"acme/console","seq":5}' }]);
    expect(JSON.parse(events[0]!.data)).toEqual({ repository: "acme/console", seq: 5 });
    s.controller.abort();
  });

  it("a bigint seq Realtime sends as a digit string is a number in the frame", async () => {
    const s = await opened();
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: "12" });
    await settle();
    expect(parseEventStream(s.body.text())[0]!.data).toBe('{"repository":"acme/console","seq":12}');
    s.controller.abort();
  });

  it("the name is looked up once per repository; frames keep the marker order", async () => {
    const s = await opened();
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 1 });
    s.rt.state.handlers!.onMarker({ repository_id: "id-new", seq: 1 });
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 2 });
    await settle();
    expect(parseEventStream(s.body.text()).map((e) => JSON.parse(e.data))).toEqual([
      { repository: "acme/console", seq: 1 },
      { repository: "acme/new", seq: 1 },
      { repository: "acme/console", seq: 2 },
    ]);
    expect(s.lookups).toEqual(["id-console", "id-new"]);
    s.controller.abort();
  });

  it("TC-232-05: the route declares its segment config inline", () => {
    const src = readFileSync(ROUTE_FILE, "utf8");
    expect(src).toMatch(/^export const dynamic = "force-dynamic";$/m);
    expect(src).toMatch(/^export const revalidate = 0;$/m);
    expect(src).toMatch(/^export const fetchCache = "force-no-store";$/m);
    expect(src).toMatch(/^export const runtime = "nodejs";$/m);
    expect(src).not.toMatch(/export\s*\{[^}]*\}\s*from\s*"@\/lib\/supabase\/route-config"/);
    expect(src).toMatch(/export async function GET\(/);
    expect(src).not.toMatch(/export (async )?function (POST|PUT|PATCH|DELETE)\b/);
  });
});

describe("TC-232-06: a heartbeat every 25 seconds", () => {
  it("none at 24.9 s, one at 25 s, two at 50 s; each is an SSE comment line", async () => {
    expect(TOWER_STREAM_HEARTBEAT_MS).toBe(25_000);
    const s = await opened();
    const beats = () =>
      s.body
        .text()
        .split("\n\n")
        .filter((f) => f.startsWith(":")).length;
    vi.advanceTimersByTime(24_900);
    await settle();
    expect(beats()).toBe(0);
    vi.advanceTimersByTime(100);
    await settle();
    expect(beats()).toBe(1);
    vi.advanceTimersByTime(25_000);
    await settle();
    expect(beats()).toBe(2);
    for (const frame of s.body.text().split("\n\n").filter(Boolean)) {
      expect(frame).toMatch(/^:/);
    }
    s.controller.abort();
  });
});

describe("TC-232-07: repositories registered after the start, or gone", () => {
  it("a new repository is looked up and emitted; a gone one emits nothing and the stream goes on", async () => {
    const s = await opened();
    s.rt.state.handlers!.onMarker({ repository_id: "id-new", seq: 1 });
    s.rt.state.handlers!.onMarker({ repository_id: "id-gone", seq: 9 });
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 3 });
    await settle();
    expect(parseEventStream(s.body.text()).map((e) => JSON.parse(e.data))).toEqual([
      { repository: "acme/new", seq: 1 },
      { repository: "acme/console", seq: 3 },
    ]);
    expect(s.body.done()).toBe(false);
    s.controller.abort();
  });

  it("a lookup that throws emits nothing and does not break the stream", async () => {
    let calls = 0;
    const s = await opened({
      repositoryName: async (id) => {
        calls += 1;
        if (calls === 1) throw new Error("boom acme/secret");
        return NAMES[id] ?? null;
      },
    });
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 1 });
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 2 });
    await settle();
    expect(parseEventStream(s.body.text()).map((e) => JSON.parse(e.data))).toEqual([
      { repository: "acme/console", seq: 2 },
    ]);
    expect(JSON.stringify(s.logs)).not.toContain("acme");
    s.controller.abort();
  });

  it("DR-5: a hung lookup times out, is logged by name only, and does not stall later frames", async () => {
    const s = await opened({
      repositoryName: (id) =>
        id === "id-hung"
          ? new Promise<string | null>(() => {})
          : Promise.resolve(NAMES[id] ?? null),
    });
    s.rt.state.handlers!.onMarker({ repository_id: "id-hung", seq: 1 });
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 2 });
    await settle();
    expect(s.body.text()).toBe("");
    vi.advanceTimersByTime(TOWER_STREAM_LOOKUP_TIMEOUT_MS - 1);
    await settle();
    expect(s.body.text()).toBe("");
    vi.advanceTimersByTime(1);
    await settle();
    expect(parseEventStream(s.body.text()).map((e) => JSON.parse(e.data))).toEqual([
      { repository: "acme/console", seq: 2 },
    ]);
    expect(s.logs).toEqual([
      { event: "tower_stream_open" },
      { event: "tower_stream_lookup_failed", error: "LOOKUP_TIMEOUT" },
    ]);
    expect(TOWER_STREAM_LOOKUP_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
    s.controller.abort();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("DR-5: a lookup that throws is logged as LOOKUP_ERROR, never with its message", async () => {
    const s = await opened({
      repositoryName: async () => {
        throw new Error("boom acme/secret");
      },
    });
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 1 });
    await settle();
    expect(s.logs).toEqual([
      { event: "tower_stream_open" },
      { event: "tower_stream_lookup_failed", error: "LOOKUP_ERROR" },
    ]);
    expect(vi.getTimerCount()).toBe(1);
    s.controller.abort();
  });

  it.each([
    ["no repository_id", { seq: 1 }],
    ["no seq", { repository_id: "id-console" }],
    ["a negative seq", { repository_id: "id-console", seq: -1 }],
    ["a non-numeric seq", { repository_id: "id-console", seq: "five" }],
    ["not an object", "id-console"],
    ["null", null],
  ])("a marker row with %s emits nothing", async (_label, row) => {
    const s = await opened();
    s.rt.state.handlers!.onMarker(row);
    await settle();
    expect(s.body.text()).toBe("");
    expect(s.lookups).toEqual([]);
    s.controller.abort();
  });
});

describe("TC-232-08: a client abort cleans up", () => {
  it("the Realtime channel is removed once and the heartbeat cleared: no pending timer, no open channel", async () => {
    const s = await opened();
    expect(vi.getTimerCount()).toBe(1);
    s.controller.abort();
    await settle();
    expect(s.rt.state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(s.body.done()).toBe(true);
    expect(s.logs).toEqual([{ event: "tower_stream_open" }, { event: "tower_stream_close" }]);
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 9 });
    await settle();
    expect(s.body.text()).toBe("");
  });

  it("an abort while subscribing removes the channel and never opens the stream", async () => {
    const s = setup();
    s.controller.abort();
    const res = await s.response;
    expect(res.status).toBe(503);
    expect(s.rt.state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a reader that cancels cleans up the same way", async () => {
    const s = setup();
    ready(s);
    const res = await s.response;
    await res.body!.cancel();
    expect(s.rt.state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    s.controller.abort();
    expect(s.rt.state.unsubscribed).toBe(1);
  });
});

describe("TC-232-09: a channel error ends the stream cleanly", () => {
  it.each(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"])(
    "%s after the start: the stream ends with no partial frame and one log line naming the error",
    async (status) => {
      const s = await opened();
      s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 1 });
      await settle();
      s.rt.state.handlers!.onStatus(status);
      await s.body.pump;
      expect(s.body.done()).toBe(true);
      expect(s.body.text()).toBe('event: changed\ndata: {"repository":"acme/console","seq":1}\n\n');
      expect(s.logs).toEqual([
        { event: "tower_stream_open" },
        { event: "tower_stream_error", error: status },
      ]);
      expect(s.rt.state.unsubscribed).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"])(
    "%s before the start: 503 JSON, not a stream, and one log line",
    async (status) => {
      const s = setup();
      s.rt.state.handlers!.onStatus(status);
      const res = await s.response;
      expect(res.status).toBe(503);
      expect(res.headers.get("content-type")).toMatch(/^application\/json/);
      expect(await res.json()).toEqual({ error: "STREAM_UNAVAILABLE" });
      expect(s.logs).toEqual([{ event: "tower_stream_error", error: status }]);
      expect(s.rt.state.unsubscribed).toBe(1);
    },
  );

  it("no SUBSCRIBED within the timeout: 503 and SUBSCRIBE_TIMEOUT", async () => {
    const s = setup();
    vi.advanceTimersByTime(TOWER_STREAM_SUBSCRIBE_TIMEOUT_MS);
    const res = await s.response;
    expect(res.status).toBe(503);
    expect(s.logs).toEqual([{ event: "tower_stream_error", error: "SUBSCRIBE_TIMEOUT" }]);
    expect(s.rt.state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an unknown status string is logged as OTHER, never echoed", async () => {
    const s = setup();
    s.rt.state.handlers!.onStatus("CHANNEL_ERROR: acme/secret token=abc");
    await s.response;
    expect(s.logs).toEqual([{ event: "tower_stream_error", error: "OTHER" }]);
  });
});

describe("S-234 DR-1: the stream opens only once Realtime confirms postgres_changes", () => {
  it("SUBSCRIBED alone does not open it; the system ok confirmation does", async () => {
    const s = setup();
    let resolved = false;
    void s.response.then(() => {
      resolved = true;
    });
    s.rt.state.handlers!.onStatus("SUBSCRIBED");
    await settle();
    expect(resolved).toBe(false);
    s.rt.state.handlers!.onSystem(CONFIRMED);
    const res = await s.response;
    expect(res.status).toBe(200);
    expect(s.logs).toEqual([{ event: "tower_stream_open" }]);
  });

  it("the confirmation may arrive before SUBSCRIBED", async () => {
    const s = setup();
    s.rt.state.handlers!.onSystem(CONFIRMED);
    await settle();
    s.rt.state.handlers!.onStatus("SUBSCRIBED");
    expect((await s.response).status).toBe(200);
  });

  it("a system error (no publication) is CHANNEL_ERROR: 503 JSON, channel removed, no message logged", async () => {
    const s = setup();
    s.rt.state.handlers!.onStatus("SUBSCRIBED");
    s.rt.state.handlers!.onSystem(REFUSED);
    const res = await s.response;
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "STREAM_UNAVAILABLE" });
    expect(s.logs).toEqual([{ event: "tower_stream_error", error: "CHANNEL_ERROR" }]);
    expect(JSON.stringify(s.logs)).not.toMatch(/tower_change_markers|Unable/);
    expect(s.rt.state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a system error before SUBSCRIBED is refused the same way", async () => {
    const s = setup();
    s.rt.state.handlers!.onSystem(REFUSED);
    expect((await s.response).status).toBe(503);
    expect(s.logs).toEqual([{ event: "tower_stream_error", error: "CHANNEL_ERROR" }]);
    expect(s.rt.state.unsubscribed).toBe(1);
  });

  it("SUBSCRIBED with no confirmation within the timeout: 503 and SUBSCRIBE_TIMEOUT", async () => {
    const s = setup();
    s.rt.state.handlers!.onStatus("SUBSCRIBED");
    await settle();
    vi.advanceTimersByTime(TOWER_STREAM_SUBSCRIBE_TIMEOUT_MS);
    const res = await s.response;
    expect(res.status).toBe(503);
    expect(s.logs).toEqual([{ event: "tower_stream_error", error: "SUBSCRIBE_TIMEOUT" }]);
    expect(s.rt.state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("system messages of another extension, or malformed, are ignored", async () => {
    const s = setup();
    s.rt.state.handlers!.onStatus("SUBSCRIBED");
    for (const m of [
      null,
      "ok",
      { status: "ok" },
      { extension: "broadcast", status: "error", message: "x" },
      { extension: "presence", status: "ok" },
    ]) {
      s.rt.state.handlers!.onSystem(m);
    }
    await settle();
    vi.advanceTimersByTime(TOWER_STREAM_SUBSCRIBE_TIMEOUT_MS);
    expect((await s.response).status).toBe(503);
    expect(s.logs).toEqual([{ event: "tower_stream_error", error: "SUBSCRIBE_TIMEOUT" }]);
  });

  it("a system error after the start ends the stream at a frame boundary, logged CHANNEL_ERROR", async () => {
    const s = await opened();
    s.rt.state.handlers!.onSystem(REFUSED);
    await s.body.pump;
    expect(s.body.done()).toBe(true);
    expect(s.logs).toEqual([
      { event: "tower_stream_open" },
      { event: "tower_stream_error", error: "CHANNEL_ERROR" },
    ]);
    expect(s.rt.state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the route adapter listens for system messages on the channel", () => {
    const src = readFileSync(ROUTE_FILE, "utf8");
    expect(src).toMatch(/\.on\(\s*"system"/);
    expect(src).toMatch(/onSystem\(/);
  });
});

describe("TC-232-22 / SN-16: the stream carries no tower content (S-232-AC-7)", () => {
  it("extra columns and an injected title never reach the frame; changed is the only event type", async () => {
    const s = await opened();
    s.rt.state.handlers!.onMarker({
      repository_id: "id-console",
      seq: 7,
      changed_at: "2026-12-03T00:00:00Z",
      title: "<script>alert(1)</script>",
      token: "twr_abc.def",
    });
    await settle();
    vi.advanceTimersByTime(TOWER_STREAM_HEARTBEAT_MS);
    await settle();
    const events = parseEventStream(s.body.text());
    expect(events.map((e) => e.type)).toEqual(["changed"]);
    expect(Object.keys(JSON.parse(events[0]!.data)).sort()).toEqual(["repository", "seq"]);
    expect(s.body.text()).not.toMatch(/script|twr_|changed_at|id-console/);
    s.controller.abort();
  });

  it("SN-16: every log line holds only an event name and, on error, an error name", async () => {
    const s = await opened();
    s.rt.state.handlers!.onMarker({ repository_id: "id-console", seq: 1, title: "secret" });
    await settle();
    s.rt.state.handlers!.onStatus("CHANNEL_ERROR");
    await s.body.pump;
    for (const line of s.logs) {
      expect(Object.keys(line).every((k) => k === "event" || k === "error")).toBe(true);
    }
    expect(JSON.stringify(s.logs)).not.toMatch(/acme|secret|id-console/);
  });
});

describe("TC-232-12: the stream is a session-gated api route (S-232-AC-2, ADR-008)", () => {
  it("classifyRoute('/api/tower/stream') is api: proxy.ts answers 401 JSON before the handler", () => {
    expect(classifyRoute("/api/tower/stream")).toBe("api");
    expect(classifyRoute("/api/tower/stream/")).toBe("api");
  });
});
