# Field-guide frame fixture (S-223, TC-223-29 / TC-223-42)

A minimal riel-shaped guide served through the real field-guide route by
`tests/e2e/frame-assets.spec.ts` (with `tests/e2e/fixtures/github-stub.preload.mjs`
standing in for GitHub). `index.html` loads `style.css`, `screens/a.webp`,
(through the stylesheet) `fonts/a.woff2` and one CDN script
(`https://cdn.jsdelivr.net/npm/fg-probe@1/probe.js`, answered by the test, never
fetched from the network), and links `internals.html`.

`fonts/a.woff2` is Geist Latin (Vercel, SIL Open Font License 1.1), copied from
the `next` package's bundled dev-overlay fonts. `screens/a.webp` is a generated
16x12 solid-colour image.
