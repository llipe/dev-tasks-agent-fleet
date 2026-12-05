/**
 * Seeded `graph.json` v1 generator for the S-227 viewer model (#521; test plan
 * §9 RT-09). It is the single source of the large graph fixtures: `n1500`,
 * `n1501` and the community-view graphs are built from it with fixed seeds,
 * so any of them can be rebuilt from its seed.
 *
 * Shapes it produces on purpose (EC-27, EC-28): node counts on both sides of
 * the 1,500 threshold, skewed community sizes, dangling links (missing source,
 * target or both), self-loops, the same pair again with another relation, and
 * reversed duplicates. `file_type` and `confidence` cover the known values and
 * a few unknown ones; labels come from a hostile pool (regex characters,
 * markup, Unicode).
 */

import { mulberry32 } from "./prng";

export interface GenNode {
  id: string;
  label: string;
  file_type: string;
  community: number;
  source_file: string;
  source_location?: string | null;
}

export interface GenLink {
  source: string;
  target: string;
  relation: string;
  confidence: string;
}

export interface GenGraph {
  directed: false;
  multigraph: false;
  graph: { schema_version: 1; graphify_version: string };
  nodes: GenNode[];
  links: GenLink[];
}

export interface GenOptions {
  /** Exact node count; drawn when absent (30 % in 1,495…1,505, else 0…`maxNodes`). */
  nodes?: number;
  /** Exact community count; drawn from 1…60 when absent. */
  communities?: number;
  /** Upper bound for a drawn node count (default 3,000). */
  maxNodes?: number;
  /** Links per node, drawn from 0…`linkFactor` (default 3). */
  linkFactor?: number;
}

export const FILE_TYPES = ["code", "rationale", "concept", "module", ""] as const;
export const CONFIDENCES = ["EXTRACTED", "INFERRED", "AMBIGUOUS"] as const;
export const RELATIONS = ["imports", "calls", "contains", "references", "uses"] as const;

/** RT-10's label pool: plain words, camelCase, paths, regex characters, markup, Unicode. */
export const LABEL_POOL = [
  "index",
  "readArtifact",
  "lib/knowledge/graph.ts",
  "a.b*c?",
  "(group)|[set]",
  "^start$",
  "back\\slash",
  "<img src=x onerror=alert(1)>",
  "<script>alert(1)</script>",
  "javascript:alert(1)",
  "İstanbul",
  "café",
  "é",
  "🙂 emoji",
  "",
] as const;

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

function int(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Community sizes that sum to `n`, skewed so one community is large. */
function communitySizes(rng: () => number, n: number, k: number): number[] {
  const weights = Array.from({ length: k }, (_, i) => (i === 0 ? 4 : 1) * (0.2 + rng()));
  const total = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((w) => Math.floor((w / total) * n));
  let rest = n - sizes.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0; i = (i + 1) % k, rest--) sizes[i] = (sizes[i] ?? 0) + 1;
  return sizes;
}

export function genGraph(rng: () => number, opts: GenOptions = {}): GenGraph {
  const maxNodes = opts.maxNodes ?? 3_000;
  const n =
    opts.nodes ?? (rng() < 0.3 ? int(rng, 1_495, 1_505) : int(rng, 0, Math.max(0, maxNodes)));
  const k = Math.max(1, Math.min(opts.communities ?? int(rng, 1, 60), Math.max(n, 1)));
  const sizes = communitySizes(rng, n, k);

  const nodes: GenNode[] = [];
  let c = 0;
  let left = sizes[0] ?? 0;
  for (let i = 0; i < n; i++) {
    while (left === 0 && c < k - 1) left = sizes[++c] ?? 0;
    left--;
    const loc = rng();
    const node: GenNode = {
      id: `n${i}`,
      label: `${pick(rng, LABEL_POOL)}${i}`,
      file_type: pick(rng, FILE_TYPES),
      community: c,
      source_file: rng() < 0.05 ? "" : `src/m${c}/f${i}.ts`,
    };
    if (loc < 0.8) node.source_location = `L${int(rng, 1, 400)}`;
    else if (loc < 0.9) node.source_location = null;
    nodes.push(node);
  }

  const links: GenLink[] = [];
  const linkCount = n === 0 ? int(rng, 0, 3) : int(rng, 0, n * (opts.linkFactor ?? 3));
  const id = () => (n === 0 ? "ghost" : `n${int(rng, 0, n - 1)}`);
  for (let i = 0; i < linkCount; i++) {
    const roll = rng();
    let source = id();
    let target = id();
    if (roll < 0.05) {
      // Dangling: missing source, target or both.
      const which = int(rng, 0, 2);
      if (which !== 1) source = `missing${i}a`;
      if (which !== 0) target = `missing${i}b`;
    } else if (roll < 0.08) {
      target = source;
    }
    links.push({
      source,
      target,
      relation: pick(rng, RELATIONS),
      confidence: pick(rng, CONFIDENCES),
    });
    const extra = rng();
    if (extra < 0.05) {
      links.push({ source, target, relation: "calls", confidence: pick(rng, CONFIDENCES) });
    } else if (extra < 0.07) {
      links.push({ source: target, target: source, relation: "uses", confidence: "EXTRACTED" });
    }
  }

  return {
    directed: false,
    multigraph: false,
    graph: { schema_version: 1, graphify_version: "0.9.120" },
    nodes,
    links,
  };
}

/** A graph of exactly `nodes` nodes from a fixed seed (the `n1500`/`n1501` fixtures). */
export function genSized(seed: number, nodes: number, communities = 40): GenGraph {
  return genGraph(mulberry32(seed), { nodes, communities, linkFactor: 2 });
}
