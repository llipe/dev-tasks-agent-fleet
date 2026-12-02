import { describe, it } from "vitest";
import { createArtifactLru, type ArtifactKey } from "@/lib/knowledge/lru";
import { mulberry32, testSeed } from "../../helpers/prng";

// S-221 (#515) — RT-02 (test plan §9). Random set/get/re-set sequences with
// sizes 0…1,200 against an injected 1,000-byte cap and 1–40 keys. The oracle
// is a minimal recency list kept by the test, not a double of the module.
// Replay: TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/knowledge/lru.property.test.ts -t "RT-02"

const CAP = 1_000;
const SEQUENCES = 5_000;
const OPS_PER_SEQUENCE = 12;

type Op = { kind: "set"; key: number; size: number } | { kind: "get"; key: number };

describe("RT-02 LRU properties (seed 515001)", () => {
  it("RT-02 total ≤ cap and equals the sum; over-cap never present; evictions are LRU", () => {
    const seed = testSeed(515001);
    const rand = mulberry32(seed);
    const int = (n: number) => Math.floor(rand() * n);
    const keyOf = (i: number): ArtifactKey => ({ repoId: "r", sha: "s", path: `p${i}` });

    for (let seq = 0; seq < SEQUENCES; seq += 1) {
      const keyCount = 1 + int(40);
      const lru = createArtifactLru(CAP);
      // Oracle: least-recent first.
      let order: { key: number; size: number }[] = [];
      const ops: Op[] = [];

      for (let i = 0; i < OPS_PER_SEQUENCE; i += 1) {
        const key = int(keyCount);
        const op: Op = rand() < 0.6 ? { kind: "set", key, size: int(1_201) } : { kind: "get", key };
        ops.push(op);

        if (op.kind === "get") {
          const hit = order.find((e) => e.key === op.key);
          const got = lru.get(keyOf(op.key));
          if (hit) {
            order = [...order.filter((e) => e.key !== op.key), hit];
          }
          if (Boolean(got) !== Boolean(hit)) {
            throw new Error(
              `RT-02 seed=${seed} seq=${seq} op=${i} get mismatch; ops=${JSON.stringify(ops)}`,
            );
          }
        } else {
          const accepted = lru.set(keyOf(op.key), new Uint8Array(op.size));
          const expectAccepted = op.size <= CAP;
          if (accepted !== expectAccepted) {
            throw new Error(
              `RT-02 seed=${seed} seq=${seq} op=${i} set accepted=${accepted}; ops=${JSON.stringify(ops)}`,
            );
          }
          if (expectAccepted) {
            order = order.filter((e) => e.key !== op.key);
            let total = order.reduce((a, e) => a + e.size, 0);
            while (total + op.size > CAP) {
              const evicted = order.shift();
              total -= evicted?.size ?? 0;
            }
            order.push({ key: op.key, size: op.size });
          }
        }

        const expectedKeys = order.map((e) => `p${e.key}`);
        const actualKeys = lru.keys().map((key) => key.path);
        if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
          throw new Error(
            `RT-02 seed=${seed} seq=${seq} op=${i} order mismatch ` +
              `expected=${JSON.stringify(expectedKeys)} actual=${JSON.stringify(actualKeys)}; ` +
              `ops=${JSON.stringify(ops)}`,
          );
        }
        const sum = order.reduce((a, e) => a + e.size, 0);
        const overCap = lru.keys().some((key) => (lru.peek(key)?.byteLength ?? 0) > CAP);
        if (lru.totalBytes !== sum || lru.totalBytes > CAP || overCap) {
          throw new Error(
            `RT-02 seed=${seed} seq=${seq} op=${i} total=${lru.totalBytes} sum=${sum} ` +
              `overCap=${overCap}; ops=${JSON.stringify(ops)}`,
          );
        }
      }
    }
  });
});
