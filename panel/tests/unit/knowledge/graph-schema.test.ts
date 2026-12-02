import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import {
  SUPPORTED_GRAPH_SCHEMA_VERSIONS,
  checkGraphBytes,
  checkGraphDocument,
} from "@/lib/knowledge/graph";
import { graphFixture, graphFixtureBytes, graphFixtureText } from "../../helpers/graph-fixtures";

// S-224 (#518) — `graph.json` v1 validation (spec §5.1, §6.2; D-08, D-18; FR-17, AC-8).
// L1: TC-224-08…16, TC-224-21 (schema side), and the RF-03 / RF-04 choices.

const SCHEMA_PATH = join(__dirname, "..", "..", "..", "lib", "schema", "graph-v1.schema.json");

type Doc = Record<string, unknown> & {
  graph?: Record<string, unknown>;
  nodes: Record<string, unknown>[];
  links: Record<string, unknown>[];
};

const fixture = () => graphFixture("graphify-0.9.120-fixture") as Doc;

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

const unsupported = (found: unknown) => ({
  ok: false,
  code: "GRAPH_UNSUPPORTED",
  found,
  supported: [1],
});
const malformed = (path: string) => ({ ok: false, code: "GRAPH_MALFORMED", path });

describe("graph-v1 schema — contract cases CT-G01…CT-G06", () => {
  it("TC-224-08 / CT-G01: the trimmed D-18 sample and the CT-02 graphify fixture are valid", () => {
    const sample = graphFixture("valid-200") as Doc;
    expect(sample.nodes).toHaveLength(200);
    expect(checkGraphDocument(sample)).toEqual({ ok: true });
    expect(checkGraphDocument(fixture())).toEqual({ ok: true });
  });

  it("TC-224-08: real graphify output carries `source_location: null` on some nodes, and stays valid", () => {
    const sample = graphFixture("valid-200") as Doc;
    expect(sample.nodes.some((n) => "source_location" in n && n.source_location === null)).toBe(
      true,
    );
    expect(sample.nodes.some((n) => n.source_file === "")).toBe(true);
  });

  it("TC-224-09 / CT-G02: schema_version 2 is GRAPH_UNSUPPORTED {found: 2, supported: [1]}", () => {
    expect(checkGraphDocument(graphFixture("v2"))).toEqual(unsupported(2));
    expect(SUPPORTED_GRAPH_SCHEMA_VERSIONS).toEqual([1]);
  });

  it("TC-224-10 / CT-G03: node 3 without `community` is GRAPH_MALFORMED at /nodes/3 (RF-03)", () => {
    expect(checkGraphDocument(graphFixture("no-community"))).toEqual(malformed("/nodes/3"));
  });

  it("TC-224-11 / CT-G04: unknown fields at every level and `hyperedges` are valid", () => {
    const doc = graphFixture("extra-fields");
    expect(checkGraphDocument(doc)).toEqual({ ok: true });
    // Not stripped: validation leaves the document as parsed.
    expect(doc).toEqual(graphFixture("extra-fields"));
    expect(doc.x_top).toEqual({ any: [1, 2] });
    expect((doc.graph as Record<string, unknown>).x_graph).toBe("kept");
  });

  it("TC-224-12 / CT-G05: links naming missing node ids are valid (the viewer drops them)", () => {
    expect(checkGraphDocument(graphFixture("dangling-links"))).toEqual({ ok: true });
  });

  it("TC-224-13 / CT-G06: empty `nodes` and `links` are valid", () => {
    expect(checkGraphDocument(graphFixture("empty"))).toEqual({ ok: true });
  });
});

describe("version guard — checked before shape (TC-224-14)", () => {
  it("named fixtures: missing, null, string, float, no graph object", () => {
    expect(checkGraphDocument(graphFixture("no-version"))).toEqual(unsupported("missing"));
    expect(checkGraphDocument(graphFixture("version-null"))).toEqual(unsupported(null));
    expect(checkGraphDocument(graphFixture("version-string"))).toEqual(unsupported("1"));
    expect(checkGraphDocument(graphFixture("version-float"))).toEqual(unsupported(1.5));
    expect(checkGraphDocument(graphFixture("no-graph-object"))).toEqual(unsupported("missing"));
  });

  it.each([
    [0, 0],
    [-1, -1],
    [true, true],
    [false, false],
    [2, 2],
    [[1], [1]],
    [{ v: 1 }, { v: 1 }],
  ])("schema_version %j → GRAPH_UNSUPPORTED found %j", (value, found) => {
    const doc = fixture();
    doc.graph = { ...doc.graph, schema_version: value };
    expect(checkGraphDocument(doc)).toEqual(unsupported(found));
  });

  it("`1.0` in the JSON text parses to the integer 1 and is valid", () => {
    const text = graphFixtureText("graphify-0.9.120-fixture").replace(
      '"schema_version":1,',
      '"schema_version":1.0,',
    );
    expect(text).toContain('"schema_version":1.0,');
    expect(checkGraphBytes(new TextEncoder().encode(text))).toEqual({ ok: true, text });
  });

  it("a `graph` member that is not an object counts as a missing version", () => {
    for (const graph of ["x", 1, null, [], true]) {
      const doc = fixture();
      doc.graph = graph as unknown as Record<string, unknown>;
      expect(checkGraphDocument(doc)).toEqual(unsupported("missing"));
    }
  });

  it("schema_version 2 with broken nodes and links is UNSUPPORTED, never MALFORMED", () => {
    const doc = fixture();
    doc.graph = { schema_version: 2 };
    delete (doc as Record<string, unknown>).nodes;
    doc.links = [{ nope: true }];
    expect(checkGraphDocument(doc)).toEqual(unsupported(2));
  });

  it("RF-04: a non-object root (`[]`, `null`, a scalar) has no version → UNSUPPORTED found 'missing'", () => {
    for (const root of [[], null, 1, "graph", true]) {
      expect(checkGraphDocument(root)).toEqual(unsupported("missing"));
    }
  });
});

describe("shape — GRAPH_MALFORMED with the first Ajv instancePath (TC-224-15, TC-224-16; RF-03)", () => {
  it.each(["nodes", "links"])("root `%s` removed → path ''", (field) => {
    const doc = fixture();
    delete (doc as Record<string, unknown>)[field];
    expect(checkGraphDocument(doc)).toEqual(malformed(""));
  });

  it.each(["id", "label", "file_type", "community", "source_file"])(
    "node field `%s` removed → path '/nodes/2'",
    (field) => {
      const doc = fixture();
      delete doc.nodes[2][field];
      expect(checkGraphDocument(doc)).toEqual(malformed("/nodes/2"));
    },
  );

  it.each(["source", "target", "relation", "confidence"])(
    "link field `%s` removed → path '/links/1'",
    (field) => {
      const doc = fixture();
      delete doc.links[1][field];
      expect(checkGraphDocument(doc)).toEqual(malformed("/links/1"));
    },
  );

  it.each([
    ["nodes", 4, "community", "3"],
    ["nodes", 4, "community", 1.5],
    ["nodes", 4, "id", 7],
    ["nodes", 4, "label", null],
    ["nodes", 4, "file_type", null],
    ["nodes", 4, "source_file", 0],
    ["nodes", 4, "source_location", 5],
    ["links", 3, "confidence", "UNKNOWN"],
    ["links", 3, "confidence", "extracted"],
    ["links", 3, "source", 1],
    ["links", 3, "relation", []],
  ])("%s[%i].%s = %j → the JSON Pointer of the bad value", (list, index, field, value) => {
    const doc = fixture();
    (doc[list as "nodes" | "links"][index] as Record<string, unknown>)[field] = value;
    expect(checkGraphDocument(doc)).toEqual(malformed(`/${list}/${index}/${field}`));
  });

  it("an item that is not an object, and a list that is not an array", () => {
    let doc = fixture();
    doc.nodes[0] = "x" as unknown as Record<string, unknown>;
    expect(checkGraphDocument(doc)).toEqual(malformed("/nodes/0"));
    doc = fixture();
    (doc as Record<string, unknown>).links = {};
    expect(checkGraphDocument(doc)).toEqual(malformed("/links"));
  });

  it("graphify_version, when present, must be a string", () => {
    const doc = fixture();
    doc.graph = { schema_version: 1, graphify_version: 9 };
    expect(checkGraphDocument(doc)).toEqual(malformed("/graph/graphify_version"));
  });

  it("valid values: file_type 'module' (maps to other later), source_location null or absent", () => {
    const doc = fixture();
    doc.nodes[0].file_type = "module";
    doc.nodes[1].source_location = null;
    delete doc.nodes[2].source_location;
    delete doc.graph?.graphify_version;
    expect(checkGraphDocument(doc)).toEqual({ ok: true });
  });

  it("'first' is deterministic: with nodes 2 and 5 broken, the path is /nodes/2", () => {
    const doc = fixture();
    delete doc.nodes[5].label;
    delete doc.nodes[2].label;
    expect(checkGraphDocument(doc)).toEqual(malformed("/nodes/2"));
  });

  it("never mutates the document (deep-frozen input validates without throwing)", () => {
    const doc = deepFreeze(fixture());
    expect(checkGraphDocument(doc)).toEqual({ ok: true });
    const broken = fixture();
    delete broken.nodes[3].community;
    expect(checkGraphDocument(deepFreeze(broken))).toEqual(malformed("/nodes/3"));
  });
});

describe("bytes → text (RF-04)", () => {
  it("valid bytes return the decoded text unchanged", () => {
    const bytes = graphFixtureBytes("valid-200");
    const before = bytes.slice();
    const result = checkGraphBytes(bytes);
    expect(result).toEqual({ ok: true, text: graphFixtureText("valid-200") });
    // DR-05: reader bytes may be shared cache entries — never mutated.
    expect(bytes).toEqual(before);
  });

  it("unparseable JSON (truncated text, empty body) is GRAPH_MALFORMED at the root ''", () => {
    const text = graphFixtureText("graphify-0.9.120-fixture");
    const truncated = new TextEncoder().encode(text.slice(0, text.length / 2));
    expect(checkGraphBytes(truncated)).toEqual(malformed(""));
    expect(checkGraphBytes(new Uint8Array(0))).toEqual(malformed(""));
  });

  it("invalid UTF-8 is GRAPH_MALFORMED at the root ''", () => {
    const bytes = new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]);
    expect(checkGraphBytes(bytes)).toEqual(malformed(""));
  });

  it("`[]` and `null` texts are UNSUPPORTED with found 'missing'", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(checkGraphBytes(enc("[]"))).toEqual(unsupported("missing"));
    expect(checkGraphBytes(enc("null"))).toEqual(unsupported("missing"));
  });
});

describe("TC-224-21: the schema file", () => {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as Record<string, unknown>;

  it("compiles under Ajv strict mode", () => {
    const ajv = new Ajv({ strict: true, allErrors: false, allowUnionTypes: true });
    expect(() => ajv.compile(schema)).not.toThrow();
  });

  it("never forbids unknown fields (no additionalProperties: false anywhere)", () => {
    expect(JSON.stringify(schema)).not.toMatch(/"additionalProperties":\s*false/);
  });

  it("requires exactly the §5.1 fields", () => {
    const props = schema.properties as Record<string, Record<string, unknown>>;
    expect(schema.required).toEqual(["graph", "nodes", "links"]);
    expect(props.graph.required).toEqual(["schema_version"]);
    const node = (props.nodes.items as Record<string, unknown>).required;
    const link = (props.links.items as Record<string, unknown>).required;
    expect(node).toEqual(["id", "label", "file_type", "community", "source_file"]);
    expect(link).toEqual(["source", "target", "relation", "confidence"]);
  });
});
