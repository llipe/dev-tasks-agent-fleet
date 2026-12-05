import { describe, expect, it } from "vitest";

import { GRAPH_TOKENS, edgeStyle, nodeColorToken, resolveGraphColors } from "@/lib/graph/color";

/**
 * S-227 (#521) — colour by `file_type`, edge style by `confidence` (L1; FR-21,
 * D-21; spec §10).
 *
 * Case rule (pinned): `file_type` matches exactly, lower case; `"CODE"` is
 * `other`. An unknown confidence is styled as AMBIGUOUS.
 *
 * Dash rendering (DF-33, pinned): sigma 4's WebGL edge programs draw solid
 * lines only. The mapping keeps the intended dash for a later custom program,
 * and the canvas tells the three classes apart by their own colour token and
 * by width (EXTRACTED widest, AMBIGUOUS thinnest).
 *
 * RKV TC-227-19.
 */

describe("RKV TC-227-19 node colour by file_type", () => {
  it.each([
    ["code", "--graph-node-code"],
    ["rationale", "--graph-node-rationale"],
    ["concept", "--graph-node-concept"],
    ["module", "--graph-node-other"],
    ["", "--graph-node-other"],
    ["CODE", "--graph-node-other"],
  ])("RKV TC-227-19 %j → %s", (fileType, token) => {
    expect(nodeColorToken(fileType)).toBe(token);
  });
});

describe("RKV TC-227-19 edge style by confidence (DF-33)", () => {
  it("RKV TC-227-19 EXTRACTED solid, INFERRED dashed, AMBIGUOUS dotted, each with its token", () => {
    expect(edgeStyle("EXTRACTED")).toMatchObject({
      token: "--graph-edge-extracted",
      dash: "solid",
    });
    expect(edgeStyle("INFERRED")).toMatchObject({ token: "--graph-edge-inferred", dash: "dashed" });
    expect(edgeStyle("AMBIGUOUS")).toMatchObject({
      token: "--graph-edge-ambiguous",
      dash: "dotted",
    });
  });

  it("RKV TC-227-19 widths order the three classes: EXTRACTED > INFERRED > AMBIGUOUS", () => {
    expect(edgeStyle("EXTRACTED").width).toBeGreaterThan(edgeStyle("INFERRED").width);
    expect(edgeStyle("INFERRED").width).toBeGreaterThan(edgeStyle("AMBIGUOUS").width);
  });

  it("RKV TC-227-19 an unknown or null confidence is styled as AMBIGUOUS", () => {
    expect(edgeStyle("extracted")).toEqual(edgeStyle("AMBIGUOUS"));
    expect(edgeStyle(null)).toEqual(edgeStyle("AMBIGUOUS"));
  });
});

describe("RKV TC-227-19 resolving the tokens at runtime", () => {
  it("RKV TC-227-19 reads every graph token and the label colour through the reader", () => {
    const seen: string[] = [];
    const colors = resolveGraphColors((name) => {
      seen.push(name);
      return ` value-of${name} `;
    });
    expect(seen.sort()).toEqual([...GRAPH_TOKENS, "--color-text"].sort());
    expect(colors["--graph-node-code"]).toBe("value-of--graph-node-code");
  });
});
