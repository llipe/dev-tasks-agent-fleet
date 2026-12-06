# Repository-knowledge E2E fixtures (S-229 / #523)

Files served by the E2E GitHub stub (`tests/e2e/github-stub.ts`) as the
contents of the fixture repositories `fixture/{name}`. Each folder is laid out
like a real repository root, so `docs/field-guide/**` and `docs/graph/**` are
read at the exact paths the panel asks for.

| Folder  | Serves                                                                                                                                                                                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `guide` | riel-shaped guide: `index.html` (two WebP screens, `style.css`), `internals.html`, and `sec/escape.html`, the sandbox probe used by the security-negative scenarios; `docs/graph/graph.json` (200 nodes, a copy of `tests/fixtures/graph/valid-200.json`) and `GRAPH_REPORT.md` (a copy of the graphify fixture report). |
| `big`   | `docs/graph/graph.json`: 2,000 nodes in 24 communities, generated from seed 529002 by `tests/helpers/graph-gen.ts`.                                                                                                                                                                                                      |
| `v2`    | `docs/graph/graph.json` with `graph.schema_version: 2` (a copy of `tests/fixtures/graph/v2.json`).                                                                                                                                                                                                                       |

`tests/unit/graph/graph-fixtures.test.ts` checks that the copies and the
generated graph still match their sources; rebuild with
`UPDATE_GRAPH_FIXTURES=1`. The JSON and Markdown files are in
`panel/.prettierignore` so they stay byte-identical.

The two screens are generated WebP images (48x32 and 40x24, Chromium canvas
encoder). Which fixture repository uses which folder, its HEAD SHA, guide age
and commits behind are defined in `FIXTURE_REPOS` in `github-stub.ts`.
