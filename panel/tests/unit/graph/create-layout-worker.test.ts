import { afterEach, describe, expect, it, vi } from "vitest";

import { createLayoutWorker } from "@/lib/graph/create-layout-worker";

/**
 * S-227 (#521) QA — the layout worker factory (L1; D-26). The static scan in
 * `tests/unit/static/graph-imports.test.ts` pins the `new URL(…,
 * import.meta.url)` form; this runs it: a module worker on `layout.worker.ts`
 * where `Worker` exists, and `null` (the seed-position fallback) where it does
 * not.
 *
 * RKV TC-227-15, TC-227-17.
 */

afterEach(() => vi.unstubAllGlobals());

describe("RKV TC-227-15 / -17 createLayoutWorker", () => {
  it("RKV TC-227-15 starts one module worker from layout.worker.ts", () => {
    const calls: { url: unknown; options: unknown }[] = [];
    class FakeWorker {
      constructor(url: unknown, options: unknown) {
        calls.push({ url, options });
      }
    }
    vi.stubGlobal("Worker", FakeWorker);
    const worker = createLayoutWorker();
    expect(worker).toBeInstanceOf(FakeWorker);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBeInstanceOf(URL);
    expect((calls[0]!.url as URL).pathname.endsWith("/lib/graph/layout.worker.ts")).toBe(true);
    expect(calls[0]!.options).toEqual({ type: "module" });
  });

  it("RKV TC-227-17 Worker undefined → null, never a throw", () => {
    vi.stubGlobal("Worker", undefined);
    expect(createLayoutWorker()).toBeNull();
  });
});
