/**
 * A byte-bounded LRU for knowledge artifacts (S-221 / #515; FR-9, D-25).
 *
 * - Keyed by the tuple `(repoId, sha, path)`. The tuple is serialised with
 *   `JSON.stringify`, which escapes every separator, so no two distinct tuples
 *   share a key (LR-08).
 * - Bounded by total bytes (`byteLength`), not entry count. The default is
 *   64 MiB (RF-12).
 * - No TTL: an entry is pinned to a commit SHA and never changes (LR-09).
 * - A body larger than the whole cap is never inserted and evicts nothing;
 *   a present entry under that key is left as it was (LR-06).
 * - Recency is the `Map` insertion order: `get` and `set` move a key to the
 *   most-recent end; eviction removes from the least-recent end.
 *
 * Callers must treat returned bytes as read-only: the cache hands out the
 * stored array, not a copy.
 */

import { ARTIFACT_CACHE_CAP_BYTES } from "./caps";

export interface ArtifactKey {
  repoId: string;
  sha: string;
  path: string;
}

export interface ArtifactLru {
  readonly capBytes: number;
  /** Sum of `byteLength` over present entries; never above `capBytes`. */
  readonly totalBytes: number;
  /** Number of present entries. */
  readonly size: number;
  /** The bytes under `key`, marking it most recently used. */
  get(key: ArtifactKey): Uint8Array | undefined;
  /** The bytes under `key`, without touching recency. */
  peek(key: ArtifactKey): Uint8Array | undefined;
  /** Inserts or replaces; returns false (and changes nothing) when the body exceeds the cap. */
  set(key: ArtifactKey, bytes: Uint8Array): boolean;
  /** Present keys, least recently used first. */
  keys(): ArtifactKey[];
}

interface Entry {
  key: ArtifactKey;
  bytes: Uint8Array;
}

const serialise = (key: ArtifactKey): string => JSON.stringify([key.repoId, key.sha, key.path]);

export function createArtifactLru(capBytes: number = ARTIFACT_CACHE_CAP_BYTES): ArtifactLru {
  if (!Number.isSafeInteger(capBytes) || capBytes <= 0) {
    throw new RangeError("capBytes must be a positive integer");
  }
  const entries = new Map<string, Entry>();
  let total = 0;

  function remove(id: string): void {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    total -= entry.bytes.byteLength;
  }

  return {
    capBytes,
    get totalBytes() {
      return total;
    },
    get size() {
      return entries.size;
    },
    get(key) {
      const id = serialise(key);
      const entry = entries.get(id);
      if (!entry) return undefined;
      entries.delete(id);
      entries.set(id, entry);
      return entry.bytes;
    },
    peek(key) {
      return entries.get(serialise(key))?.bytes;
    },
    set(key, bytes) {
      const size = bytes.byteLength;
      if (size > capBytes) return false;
      const id = serialise(key);
      remove(id);
      for (const oldest of entries.keys()) {
        if (total + size <= capBytes) break;
        remove(oldest);
      }
      entries.set(id, { key: { ...key }, bytes });
      total += size;
      return true;
    },
    keys() {
      return [...entries.values()].map((e) => ({ ...e.key }));
    },
  };
}
