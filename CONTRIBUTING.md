# Contributing — Notes Maker

Pull requests are welcome. The panel is deliberately small: one HTML file,
one CSS file, one JS file, no build step, no npm. Please keep it that way.

## Development setup

1. Clone the repository and install the extension for local debugging:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
   ```

2. Restart Premiere Pro, open **Window → Extensions → Notes Maker**.
3. For UI-only iteration without Premiere, serve `com.notesmaker/` with any
   static file server and open it in Chrome/Edge. File access falls back
   to the localStorage demo filesystem (see
   [ADR-0001](docs/adr/ADR-0001-filesystem-via-embedded-node.md)); native
   dialogs and real-disk paths are Premiere-only.
4. With Premiere running and the panel open, inspect it live at
   `http://localhost:8099` (Chrome DevTools).

To re-install after changes, run the install script again (it overwrites).

## Conventions

- **ES2017 baseline (Chromium 74, CEP 10):** no optional chaining (`?.`),
  no nullish coalescing (`??`), no dependency on newer APIs without a
  fallback. CI enforces the syntax part.
- **No bundler, no dependencies.** If it needs a build step, it does not
  belong in this panel.
- Vanilla JS in a single IIFE (`com.notesmaker/js/main.js`), CSS custom
  properties for theming (host skin for chrome, appearance vars for the
  editor surface) — mirror the existing structure when adding UI.
- Every path that enters the panel goes through `parseTextPath()`; every
  stored entry through `normalizeFiles()`. Do not add side doors.
- **Architectural changes need an ADR** in `docs/adr/` (next number,
  `ADR-NNNN-short-title.md`, following the existing format) and a mention
  in the same PR. Behavior changes belong in `docs/SPEC.md`; user-visible
  changes in `CHANGELOG.md` under `[Unreleased]`.
- Keep versions in sync when bumping: the top released `## [X.Y.Z]`
  heading in `CHANGELOG.md` is the source of truth;
  `tests/static-checks.py` derives the expected version from it and
  enforces the rest — `com.notesmaker/CSXS/manifest.xml` (bundle +
  extension), `scripts/build-zxp.ps1` (`$Version`),
  `com.notesmaker/js/main.js` (`CURRENT_VERSION`, shown by the release
  button's tooltip), `com.notesmaker/index.html` cache-busters (`?v=XYZ`),
  the README version badge, and `docs/SPEC.md`.

## Testing

- Automated tests in `tests/` (see
  [docs/TESTING.md §9](docs/TESTING.md#9-automated-tests-no-premiere-needed)):
  `python tests\static-checks.py` (the CI gate — XML, version sync,
  ES2017 baseline, id wiring, doc links), `node tests\browser-test.mjs`
  (full UI in headless Edge/Chrome against the demo filesystem; also
  refreshes `docs/screenshots/`), and `node tests\node-backend-test.mjs`
  (encodings/EOL/rejections through a `cep_node` shim).
- Manual checklist in [docs/TESTING.md](docs/TESTING.md) — §7 in a dev
  browser, §0–§6 inside Premiere (the host-dialog and real-filesystem
  paths can only be verified there).
- `node --check com.notesmaker/js/main.js` must pass; the XML files must be
  well-formed; `scripts\build-zxp.ps1` must produce a verifiable `.zxp`.

## Security

See [SECURITY.md](SECURITY.md) — please do not open a public issue for
vulnerabilities.
