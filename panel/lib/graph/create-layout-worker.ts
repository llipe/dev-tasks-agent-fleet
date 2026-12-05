/**
 * Starts the layout worker (S-227 / issue 521; D-26). The `new URL(…,
 * import.meta.url)` form makes the bundler emit `layout.worker.ts` as its own
 * chunk. Returns `null` where `Worker` does not exist; the viewer then keeps
 * its deterministic seed positions.
 */

import type { LayoutWorker } from "./layout";

export function createLayoutWorker(): LayoutWorker | null {
  if (typeof Worker === "undefined") return null;
  return new Worker(new URL("./layout.worker.ts", import.meta.url), {
    type: "module",
  }) as unknown as LayoutWorker;
}
