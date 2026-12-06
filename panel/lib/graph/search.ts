/**
 * Label search for the graph toolbar (S-228 / issue 522; story AC1; FR-18;
 * spec §8.5 "Search"; DF-30 pinned here).
 *
 *   - Case folding is `String.prototype.toLowerCase()`: no locale, no Unicode
 *     normalisation, so the same query gives the same answer in every browser
 *     locale.
 *   - A query that is empty or only whitespace has no results. Any other
 *     query is matched exactly as typed, untrimmed.
 *   - Matching is literal (`startsWith`, `includes`): no character in the
 *     query has a regex meaning, and nothing can throw.
 *   - Prefix matches come first, then substring-only matches; inside each
 *     group the order is the graph's node order (document order). At most 20
 *     results (`SEARCH_LIMIT`).
 *
 * The index folds every label once, so a search over this repository's
 * ~6,000 labels is a single linear scan.
 */

export const SEARCH_LIMIT = 20;

export interface SearchEntry {
  key: string;
  label: string;
}

export interface SearchHit {
  key: string;
  label: string;
  match: "prefix" | "substring";
}

export interface SearchIndex {
  search(query: string, limit?: number): SearchHit[];
}

export function createSearchIndex(entries: readonly SearchEntry[]): SearchIndex {
  const folded = entries.map((e) => ({ key: e.key, label: e.label, lower: e.label.toLowerCase() }));
  return {
    search(query: string, limit: number = SEARCH_LIMIT): SearchHit[] {
      if (query.trim() === "" || limit <= 0) return [];
      const q = query.toLowerCase();
      const prefix: SearchHit[] = [];
      const substring: SearchHit[] = [];
      for (const e of folded) {
        if (e.lower.startsWith(q)) {
          prefix.push({ key: e.key, label: e.label, match: "prefix" });
          // Enough prefix hits to fill the list: no substring hit can make it in.
          if (prefix.length >= limit) break;
        } else if (substring.length < limit && e.lower.includes(q)) {
          substring.push({ key: e.key, label: e.label, match: "substring" });
        }
      }
      return [...prefix, ...substring].slice(0, limit);
    },
  };
}

/** One-off search; build a `createSearchIndex` once for repeated queries. */
export function searchLabels(
  entries: readonly SearchEntry[],
  query: string,
  limit: number = SEARCH_LIMIT,
): SearchHit[] {
  return createSearchIndex(entries).search(query, limit);
}
