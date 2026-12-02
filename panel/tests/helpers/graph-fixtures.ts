/**
 * `graph.json` fixtures for the graph route and schema tests (S-224 / #518).
 * See `tests/fixtures/graph/README.md` for where each file comes from.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const graphDir = join(__dirname, "..", "fixtures", "graph");
const githubDir = join(__dirname, "..", "fixtures", "github");

export type GraphFixtureName =
  | "valid-200"
  | "graphify-0.9.120-fixture"
  | "v2"
  | "no-community"
  | "extra-fields"
  | "empty"
  | "dangling-links"
  | "no-version"
  | "version-null"
  | "version-string"
  | "version-float"
  | "no-graph-object";

/** The fixture's bytes exactly as stored (graphify writes compact JSON). */
export function graphFixtureBytes(name: GraphFixtureName): Uint8Array {
  return new Uint8Array(readFileSync(join(graphDir, `${name}.json`)));
}

export function graphFixtureText(name: GraphFixtureName): string {
  return readFileSync(join(graphDir, `${name}.json`), "utf8");
}

/** A fresh parsed copy; tests may mutate it. */
export function graphFixture(name: GraphFixtureName): Record<string, unknown> {
  return JSON.parse(graphFixtureText(name)) as Record<string, unknown>;
}

/** The `GRAPH_REPORT.md` graphify 0.9.120 wrote next to the CT-02 fixture. */
export const FIXTURE_REPORT = readFileSync(
  join(graphDir, "graphify-0.9.120-fixture-report.md"),
  "utf8",
);

/** The recorded `GET /repos/{o}/{r}/commits/{sha}` answer (CT-03 shape). */
export function commitBody(sha: string, committerDate: string, authorDate?: string) {
  const recorded = JSON.parse(readFileSync(join(githubDir, "commit-response.json"), "utf8")) as {
    sha: string;
    commit: { author: { date: string }; committer: { date: string } };
  };
  recorded.sha = sha;
  recorded.commit.committer.date = committerDate;
  recorded.commit.author.date = authorDate ?? "2020-01-01T00:00:00Z";
  return recorded;
}
