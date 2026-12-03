"use client";

import { useState, useSyncExternalStore } from "react";

/**
 * S-231 (issue 499) — the one clock `/tower` ticks its times from (FR-30, spec
 * §10.3). The read contract sends open-ended durations as anchors, so elapsed
 * and waiting advance in the browser with no refetch: the page holds one
 * clock and every row reads `nowMs` from it, so 200 rows still mean one timer.
 *
 * - **Hydration.** The server render and the first client render use the
 *   server's `nowMs` (`getServerSnapshot`), so they match; right after
 *   mounting, the clock reads the browser's time and re-renders once.
 * - **Ticks.** Every `TOWER_CLOCK_INTERVAL_MS` (at most 30 s, S-231-AC-4).
 * - **Hidden tab.** A tick while the document is hidden does nothing, so
 *   missed ticks are never replayed; when the tab is shown again the clock
 *   re-syncs at once (EC-46).
 *
 * Client-only and presentational: it reaches no action, no Supabase and no
 * network. Imported by `TowerClient` (S-220 D-4 guard unchanged).
 */

/** How often the clock ticks. The times show minutes, so 15 s is ample. */
export const TOWER_CLOCK_INTERVAL_MS = 15_000;

interface TowerClockStore {
  subscribe: (onChange: () => void) => () => void;
  getSnapshot: () => number;
}

/**
 * A clock that starts at `initialMs` and, while it has a subscriber, follows
 * `Date.now()` every `intervalMs` (and whenever the tab is shown again).
 */
export function createTowerClock(initialMs: number, intervalMs: number): TowerClockStore {
  let now = initialMs;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | undefined;

  const sync = () => {
    const t = Date.now();
    if (t === now) return;
    now = t;
    for (const l of listeners) l();
  };
  const tick = () => {
    if (document.visibilityState !== "hidden") sync();
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") sync();
  };

  return {
    getSnapshot: () => now,
    subscribe(onChange) {
      listeners.add(onChange);
      if (listeners.size === 1) {
        timer = setInterval(tick, intervalMs);
        document.addEventListener("visibilitychange", onVisibility);
        tick();
      }
      return () => {
        listeners.delete(onChange);
        if (listeners.size === 0) {
          clearInterval(timer);
          timer = undefined;
          document.removeEventListener("visibilitychange", onVisibility);
        }
      };
    },
  };
}

/** The page's clock in epoch milliseconds, starting from the server's `serverNowMs`. */
export function useTowerClock(
  serverNowMs: number,
  intervalMs: number = TOWER_CLOCK_INTERVAL_MS,
): number {
  const [clock] = useState(() => createTowerClock(serverNowMs, intervalMs));
  return useSyncExternalStore(clock.subscribe, clock.getSnapshot, () => serverNowMs);
}
