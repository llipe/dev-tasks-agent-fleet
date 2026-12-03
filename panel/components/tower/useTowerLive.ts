"use client";

import { useEffect, useRef, useState } from "react";

import { createTowerLive, type TowerLiveState } from "@/lib/tower/live";

/**
 * S-232 (issue 500) — `/tower`'s live connection (spec §9, §10.3; control-tower
 * D-24, D-84, D-86). Opens one `EventSource` on `GET /api/tower/stream` for
 * the page's life and drives the state machine of `lib/tower/live.ts`:
 *
 * - `onSignals(names)`: once per one-second window, the repositories whose
 *   change marker moved (S-232-AC-4);
 * - `onPoll()`: every 30 s while the stream is down (S-232-AC-6);
 * - `onReopen()`: the stream is back after a drop; nothing missed is
 *   replayed, so the page catches up once;
 * - `onFirstOpen()`: the stream opened for the first time; the page catches
 *   up on anything pushed since the server rendered it (verifier DR-1).
 *
 * `enabled` false closes the stream and stops every timer for good: the page
 * sets it when a read answers 401, so a signed-out page stops polling and
 * retrying (verifier DR-6) and asks the user to sign in again.
 *
 * Returns `off` until the stream is first tried, and stays `off` where the
 * browser has no `EventSource` (the page then behaves as before S-232),
 * then `connecting`, `live` or `paused`. The handlers may change on every
 * render; the latest ones are called. Client-only: no action, no Supabase.
 * Imported by `TowerClient` (S-220 D-4 guard unchanged).
 */
export type TowerLiveView = TowerLiveState | "off";

export interface TowerLiveHandlers {
  onSignals: (repositories: string[]) => void;
  onPoll: () => void;
  onReopen: () => void;
  onFirstOpen: () => void;
}

export function useTowerLive(handlers: TowerLiveHandlers, enabled = true): TowerLiveView {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  const [state, setState] = useState<TowerLiveView>("off");

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === "undefined" || typeof window.EventSource !== "function") return;
    const ES = window.EventSource;
    const live = createTowerLive({
      createEventSource: (url) => new ES(url),
      onState: setState,
      onSignals: (names) => latest.current.onSignals(names),
      onPoll: () => latest.current.onPoll(),
      onReopen: () => latest.current.onReopen(),
      onFirstOpen: () => latest.current.onFirstOpen(),
    });
    live.start();
    return () => live.stop();
  }, [enabled]);

  return state;
}
