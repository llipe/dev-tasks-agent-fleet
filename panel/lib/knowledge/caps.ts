/**
 * Size caps and cache windows for the knowledge read path (S-221 / #515).
 *
 * Every size is in MiB (2^20 bytes) and every cap is inclusive: a body of
 * exactly the cap is served (spec §6.1, §6.2, §8.2; DF-13). The artifact LRU
 * total, written "64 MB" in D-25 and spec §8.2, is read as 64 MiB under the
 * same rule (RF-12).
 */

/** One mebibyte. */
export const MIB = 1_048_576;

/** A single field-guide file (spec §6.1): 5 MiB = 5,242,880 bytes. */
export const FIELD_GUIDE_FILE_CAP_BYTES = 5 * MIB;

/** `docs/graph/graph.json` (spec §6.2, D-20): 15 MiB = 15,728,640 bytes. */
export const GRAPH_CAP_BYTES = 15 * MIB;

/** `docs/graph/GRAPH_REPORT.md` (spec §6.2): 1 MiB = 1,048,576 bytes. */
export const GRAPH_REPORT_CAP_BYTES = MIB;

/** The process-wide artifact LRU (D-25, FR-9; RF-12): 64 MiB = 67,108,864 bytes. */
export const ARTIFACT_CACHE_CAP_BYTES = 64 * MIB;

/** A resolved HEAD is reused while `now − fetchedAt < 60 s`, and expired at ≥ 60 s (spec §8.2). */
export const HEAD_CACHE_TTL_MS = 60_000;
