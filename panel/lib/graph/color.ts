/**
 * Graph colours and edge styles (S-227 / issue 521; FR-21, D-21; spec §10).
 *
 * Node colour follows `file_type`, edge style follows `confidence`, and every
 * colour is a `/DESIGN.md` token read at runtime. No colour value lives in the
 * graph code: tokens.css holds them (dark only, D-21), as plain hex because
 * sigma's WebGL colour parser reads hex, `rgb(a)` and named colours only.
 *
 * Case rule (pinned): `file_type` matches exactly, lower case; anything else,
 * `"CODE"` included, is `other`. An unknown confidence is styled as
 * AMBIGUOUS, the most cautious class.
 *
 * Dashes (DF-33, pinned): sigma 4's WebGL edge programs draw solid lines only.
 * `dash` records the intended style for a later custom edge program; until
 * then the canvas tells the classes apart by their colour token and by width.
 */

export const GRAPH_NODE_TOKENS = [
  "--graph-node-code",
  "--graph-node-rationale",
  "--graph-node-concept",
  "--graph-node-other",
] as const;

export const GRAPH_EDGE_TOKENS = [
  "--graph-edge-extracted",
  "--graph-edge-inferred",
  "--graph-edge-ambiguous",
] as const;

export const GRAPH_TOKENS = [
  ...GRAPH_NODE_TOKENS,
  ...GRAPH_EDGE_TOKENS,
  "--graph-focus",
  "--graph-dim",
] as const;

/** The panel's text colour, used for canvas labels. */
export const LABEL_TOKEN = "--color-text";

export type NodeColorToken = (typeof GRAPH_NODE_TOKENS)[number];
export type EdgeColorToken = (typeof GRAPH_EDGE_TOKENS)[number];
export type GraphToken = (typeof GRAPH_TOKENS)[number] | typeof LABEL_TOKEN;
export type GraphColors = Record<GraphToken, string>;

export interface EdgeStyle {
  token: EdgeColorToken;
  dash: "solid" | "dashed" | "dotted";
  /** Relative edge width (EXTRACTED widest). */
  width: number;
}

const NODE_TOKEN: Readonly<Record<string, NodeColorToken>> = {
  code: "--graph-node-code",
  rationale: "--graph-node-rationale",
  concept: "--graph-node-concept",
};

const EXTRACTED: EdgeStyle = { token: "--graph-edge-extracted", dash: "solid", width: 1 };
const INFERRED: EdgeStyle = { token: "--graph-edge-inferred", dash: "dashed", width: 0.7 };
const AMBIGUOUS: EdgeStyle = { token: "--graph-edge-ambiguous", dash: "dotted", width: 0.45 };

export function nodeColorToken(fileType: string): NodeColorToken {
  return Object.hasOwn(NODE_TOKEN, fileType) ? NODE_TOKEN[fileType]! : "--graph-node-other";
}

export function edgeStyle(confidence: string | null): EdgeStyle {
  if (confidence === "EXTRACTED") return EXTRACTED;
  if (confidence === "INFERRED") return INFERRED;
  return AMBIGUOUS;
}

/** Reads every graph token and the label colour through `read` (e.g. `getComputedStyle`). */
export function resolveGraphColors(read: (name: string) => string): GraphColors {
  const out = {} as GraphColors;
  const names: GraphToken[] = [...GRAPH_TOKENS, LABEL_TOKEN];
  for (const name of names) out[name] = read(name).trim();
  return out;
}
