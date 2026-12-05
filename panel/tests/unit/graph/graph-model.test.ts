import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  COMMUNITY_VIEW_THRESHOLD,
  buildView,
  defaultsToCommunityView,
} from "@/lib/graph/community";
import { buildGraphModel, type GraphDocument } from "@/lib/graph/model";

import { genSized } from "../../helpers/graph-gen";

/**
 * S-227 (#521) — the viewer model (L1; spec §5.1, §8.5; FR-19; D-20, D-46).
 *
 * The model is a graphology `MultiUndirectedGraph`: duplicate, reversed and
 * self-loop links are all kept, each with its original `source` and `target`
 * (D-46). Links with a missing endpoint are dropped and counted. A duplicate
 * node id keeps the first node and is counted once (pinned here, DF-27).
 *
 * RKV TC-227-05, -06, -07, -09, -11 (c).
 */

const fixtures = join(__dirname, "..", "..", "fixtures", "graph");
function fixture(name: string): GraphDocument {
  return JSON.parse(readFileSync(join(fixtures, `${name}.json`), "utf8")) as GraphDocument;
}

describe("RKV TC-227-05 build from communities-7.json", () => {
  const doc = fixture("communities-7");
  const kept = doc.links.filter(
    (l) => doc.nodes.some((n) => n.id === l.source) && doc.nodes.some((n) => n.id === l.target),
  );
  const model = buildGraphModel(doc);

  it("RKV TC-227-05 is an undirected multigraph of order 40 and size = kept links", () => {
    expect(model.graph.type).toBe("undirected");
    expect(model.graph.multi).toBe(true);
    expect(model.graph.order).toBe(40);
    expect(model.graph.size).toBe(kept.length);
  });

  it("RKV TC-227-05 node attributes carry label, file_type, community, source_file, source_location", () => {
    const first = doc.nodes[0]!;
    const attrs = model.graph.getNodeAttributes(first.id);
    expect(attrs).toEqual({
      label: first.label,
      file_type: first.file_type,
      community: first.community,
      source_file: first.source_file,
      source_location: first.source_location ?? null,
    });
  });

  it("RKV TC-227-05 unknown extra fields are ignored", () => {
    const withExtra = structuredClone(doc) as GraphDocument & Record<string, unknown>;
    (withExtra.nodes[0] as unknown as Record<string, unknown>).norm_label = "x";
    (withExtra.links[0] as unknown as Record<string, unknown>).weight = 7;
    withExtra.built_at_commit = "abc";
    const m = buildGraphModel(withExtra);
    expect(Object.keys(m.graph.getNodeAttributes(doc.nodes[0]!.id)).sort()).toEqual([
      "community",
      "file_type",
      "label",
      "source_file",
      "source_location",
    ]);
  });

  it("RKV TC-227-05 the document is not mutated", () => {
    const before = JSON.stringify(doc);
    buildGraphModel(doc);
    expect(JSON.stringify(doc)).toBe(before);
  });
});

describe("RKV TC-227-06 links with a missing endpoint", () => {
  it("RKV TC-227-06 missing source, missing target and both missing are dropped and counted", () => {
    const doc = fixture("communities-7");
    const base = buildGraphModel(doc);
    const a = doc.nodes[0]!.id;
    doc.links.push(
      { source: "ghost-1", target: a, relation: "calls", confidence: "EXTRACTED" },
      { source: a, target: "ghost-2", relation: "calls", confidence: "EXTRACTED" },
      { source: "ghost-3", target: "ghost-4", relation: "calls", confidence: "EXTRACTED" },
    );
    const model = buildGraphModel(doc);
    expect(model.droppedLinks).toBe(base.droppedLinks + 3);
    expect(model.graph.size).toBe(base.graph.size);
  });

  it("RKV TC-227-06 a graph with no dangling link drops nothing", () => {
    const doc = fixture("duplicates");
    doc.links = doc.links.filter((l) => l.target !== "nowhere");
    expect(buildGraphModel(doc).droppedLinks).toBe(0);
  });
});

describe("RKV TC-227-07 duplicates.json (DF-27 pinned)", () => {
  const model = buildGraphModel(fixture("duplicates"));

  it("RKV TC-227-07 builds without throwing; one dangling link dropped", () => {
    expect(model.droppedLinks).toBe(1);
  });

  it("RKV TC-227-07 a duplicate node id keeps the first node and is counted once", () => {
    expect(model.graph.order).toBe(3);
    expect(model.duplicateNodes).toBe(1);
    expect(model.graph.getNodeAttribute("a", "label")).toBe("alpha");
  });

  it("RKV TC-227-07 the same pair with two relations, a reversed pair and a self-loop are all kept", () => {
    expect(model.graph.size).toBe(5);
    const ab = model.graph.edges("a", "b").map((e) => model.graph.getEdgeAttributes(e));
    expect(ab.map((e) => `${e.source}>${e.target}:${e.relation}`).sort()).toEqual([
      "a>b:calls",
      "a>b:imports",
      "b>a:calls",
    ]);
    expect(model.graph.selfLoopCount).toBe(1);
    expect(model.graph.getEdgeAttributes(model.graph.edges("c", "c")[0]!)).toMatchObject({
      source: "c",
      target: "c",
      relation: "calls",
      confidence: "EXTRACTED",
    });
  });

  it("RKV TC-227-07 edge keys follow the link index, so the build is deterministic", () => {
    expect(model.graph.edges()).toEqual(["l0", "l1", "l2", "l3", "l4"]);
  });
});

describe("RKV TC-227-09 the 1,500-node threshold (FR-19, D-20)", () => {
  it("RKV TC-227-09 the threshold is 1,500", () => {
    expect(COMMUNITY_VIEW_THRESHOLD).toBe(1_500);
  });

  it("RKV TC-227-09 n1500 opens the full graph; n1501 the community view", () => {
    expect(defaultsToCommunityView(buildGraphModel(genSized(521_500, 1_500)))).toBe(false);
    expect(defaultsToCommunityView(buildGraphModel(genSized(521_501, 1_501)))).toBe(true);
  });

  it("RKV TC-227-09 the count is taken after the build: duplicate ids count once", () => {
    const doc = genSized(521_500, 1_500);
    doc.nodes.push({ ...doc.nodes[0]! });
    const model = buildGraphModel(doc);
    expect(model.graph.order).toBe(1_500);
    expect(defaultsToCommunityView(model)).toBe(false);
  });
});

describe("RKV TC-227-11 (c) zero nodes", () => {
  it("RKV TC-227-11 an empty graph builds to an empty model, never a throw", () => {
    const model = buildGraphModel(fixture("empty"));
    expect(model.graph.order).toBe(0);
    expect(model.droppedLinks).toBe(0);
    expect(defaultsToCommunityView(model)).toBe(false);
  });
});

describe("RKV CT-06 real graphify output builds a model (spec §5.1)", () => {
  it.each(["valid-200", "graphify-0.9.120-fixture"])(
    "RKV CT-06 %s builds without throwing and collapses into its communities",
    (name) => {
      const doc = fixture(name);
      const model = buildGraphModel(doc);
      expect(model.graph.order).toBe(new Set(doc.nodes.map((n) => n.id)).size);
      expect(model.graph.size + model.droppedLinks).toBe(doc.links.length);
      const view = buildView(model, { collapsed: true, expanded: new Set() });
      expect(view.nodes).toHaveLength(new Set(doc.nodes.map((n) => n.community)).size);
      expect(buildView(model, { collapsed: false, expanded: new Set() }).nodes).toHaveLength(
        model.graph.order,
      );
    },
  );
});
