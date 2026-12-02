import { describe, expect, it } from "vitest";
import { checkGraphDocument } from "@/lib/knowledge/graph";
import { graphFixtureText } from "../../helpers/graph-fixtures";
import { mulberry32, testSeed } from "../../helpers/prng";

// S-224 (#518) — RT-06: one or two random mutations of the trimmed D-18 sample.
// Seed 518001, 3,000 cases. Replay a failure with
// TEST_SEED=<seed> pnpm --filter panel exec vitest run tests/unit/knowledge/graph-schema.property.test.ts -t "RT-06"

type Json = Record<string, unknown>;
type Doc = Json & { graph?: Json; nodes?: Json[]; links?: Json[] };

const BASE = graphFixtureText("valid-200");
const NODE_FIELDS = ["id", "label", "file_type", "community", "source_file"] as const;
const LINK_FIELDS = ["source", "target", "relation", "confidence"] as const;

/** Values that are never valid for the field. */
const BAD: Record<string, unknown[]> = {
  id: [5, null, true, [], {}],
  label: [5, null, false, ["x"]],
  source_file: [0, null, true, {}],
  file_type: [null, 3, true, []],
  community: ["3", 1.5, null, true, {}, -0.5],
  source_location: [5, true, {}, ["L1"]],
  source: [1, null, true, {}],
  target: [1, null, false, []],
  relation: [2, null, true, {}],
  confidence: ["BAD", "extracted", 1, null, "Inferred"],
};
const VERSIONS: unknown[] = [1, 2, 0, -1, 1.5, 0.999, "1", "missing", null, true, false, [], {}];

interface Expectation {
  /** Paths any of which may be the first Ajv instancePath. */
  shapePaths: Set<string>;
  added: { at: string[]; key: string; value: unknown }[];
}

function isVersionOne(doc: Doc): boolean {
  const graph = doc.graph;
  if (typeof graph !== "object" || graph === null || Array.isArray(graph)) return false;
  return Number.isInteger(graph.schema_version) && graph.schema_version === 1;
}

function mutate(doc: Doc, rnd: () => number, exp: Expectation): void {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const kind = Math.floor(rnd() * 4);
  const nodes = Array.isArray(doc.nodes) ? doc.nodes : null;
  const links = Array.isArray(doc.links) ? doc.links : null;

  if (kind === 0) {
    // Delete a required field: on the root, or on one node or link.
    const where = Math.floor(rnd() * 3);
    if (where === 0) {
      const field = pick(["nodes", "links"] as const);
      if (!(field in doc)) return;
      delete doc[field];
      exp.shapePaths.add("");
    } else if (where === 1 && nodes && nodes.length > 0) {
      const i = Math.floor(rnd() * nodes.length);
      if (typeof nodes[i] !== "object" || nodes[i] === null) return;
      delete nodes[i][pick(NODE_FIELDS)];
      exp.shapePaths.add(`/nodes/${i}`);
    } else if (where === 2 && links && links.length > 0) {
      const i = Math.floor(rnd() * links.length);
      if (typeof links[i] !== "object" || links[i] === null) return;
      delete links[i][pick(LINK_FIELDS)];
      exp.shapePaths.add(`/links/${i}`);
    }
  } else if (kind === 1) {
    // Change a constrained field to a wrong type or value.
    const where = Math.floor(rnd() * 3);
    if (where === 0) {
      const field = pick(["nodes", "links"] as const);
      doc[field] = pick([{}, "x", 5, null]) as never;
      exp.shapePaths.add(`/${field}`);
    } else if (where === 1 && nodes && nodes.length > 0) {
      const i = Math.floor(rnd() * nodes.length);
      if (typeof nodes[i] !== "object" || nodes[i] === null) return;
      const field = pick([...NODE_FIELDS, "source_location"]);
      nodes[i][field] = pick(BAD[field]);
      exp.shapePaths.add(`/nodes/${i}/${field}`);
    } else if (where === 2 && links && links.length > 0) {
      const i = Math.floor(rnd() * links.length);
      if (typeof links[i] !== "object" || links[i] === null) return;
      const field = pick(LINK_FIELDS);
      links[i][field] = pick(BAD[field]);
      exp.shapePaths.add(`/links/${i}/${field}`);
    }
  } else if (kind === 2) {
    // Add an unknown field somewhere.
    const key = `x_${Math.floor(rnd() * 1e6)}`;
    const value = pick([1, "v", null, { nested: [1, 2] }, [true]]);
    const where = Math.floor(rnd() * 4);
    if (where === 0) {
      doc[key] = value;
      exp.added.push({ at: [], key, value });
    } else if (where === 1 && typeof doc.graph === "object" && doc.graph !== null) {
      doc.graph[key] = value;
      exp.added.push({ at: ["graph"], key, value });
    } else if (where === 2 && nodes && nodes.length > 0) {
      const i = Math.floor(rnd() * nodes.length);
      if (typeof nodes[i] !== "object" || nodes[i] === null) return;
      nodes[i][key] = value;
      exp.added.push({ at: ["nodes", String(i)], key, value });
    } else if (where === 3 && links && links.length > 0) {
      const i = Math.floor(rnd() * links.length);
      if (typeof links[i] !== "object" || links[i] === null) return;
      links[i][key] = value;
      exp.added.push({ at: ["links", String(i)], key, value });
    }
  } else {
    // Change or delete schema_version.
    if (typeof doc.graph !== "object" || doc.graph === null) return;
    if (rnd() < 0.25) delete doc.graph.schema_version;
    else doc.graph.schema_version = pick(VERSIONS);
  }
}

function at(doc: unknown, path: string[]): unknown {
  let cur: unknown = doc;
  for (const p of path) cur = (cur as Record<string, unknown>)[p];
  return cur;
}

describe("graph.json v1 validation — randomized", () => {
  it("RT-06: version first, then the first Ajv instancePath; unknown fields kept; never throws", () => {
    const seed = testSeed(518001);
    const rnd = mulberry32(seed);
    for (let n = 0; n < 3_000; n += 1) {
      const doc = JSON.parse(BASE) as Doc;
      const exp: Expectation = { shapePaths: new Set(), added: [] };
      const mutations = rnd() < 0.5 ? 1 : 2;
      for (let m = 0; m < mutations; m += 1) mutate(doc, rnd, exp);

      const context = `seed ${seed}, case ${n}`;
      let result: ReturnType<typeof checkGraphDocument>;
      try {
        result = checkGraphDocument(doc);
      } catch (err) {
        throw new Error(`${context}: validator threw ${String(err)}`);
      }

      if (!isVersionOne(doc)) {
        const graph = doc.graph;
        const hasVersion =
          typeof graph === "object" &&
          graph !== null &&
          !Array.isArray(graph) &&
          "schema_version" in graph;
        expect(result, context).toEqual({
          ok: false,
          code: "GRAPH_UNSUPPORTED",
          found: hasVersion ? graph.schema_version : "missing",
          supported: [1],
        });
        continue;
      }
      if (exp.shapePaths.size > 0) {
        expect(result.ok, context).toBe(false);
        if (result.ok) continue;
        expect(result.code, context).toBe("GRAPH_MALFORMED");
        if (result.code !== "GRAPH_MALFORMED") continue;
        expect(exp.shapePaths.has(result.path), `${context}: path ${result.path}`).toBe(true);
        continue;
      }
      expect(result, context).toEqual({ ok: true });
      for (const added of exp.added) {
        const holder = at(doc, added.at) as Record<string, unknown>;
        expect(holder[added.key], context).toEqual(added.value);
      }
    }
  });
});
