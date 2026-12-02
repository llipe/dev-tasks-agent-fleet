# Field-guide frame-asset spike fixture (S-223, TC-223-29)

A minimal riel-shaped guide used by `tests/e2e/frame-assets.spike.spec.ts`:
`index.html` loads `style.css`, `screens/a.webp` and (through the stylesheet)
`fonts/a.woff2`, and links `internals.html`.

`fonts/a.woff2` is Geist Latin (Vercel, SIL Open Font License 1.1), copied from
the `next` package's bundled dev-overlay fonts. `screens/a.webp` is a generated
16x12 solid-colour image.
