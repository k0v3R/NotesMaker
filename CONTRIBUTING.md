# Contributing — Notes Maker

Pull requests are welcome. The panel is deliberately small: one HTML file,
one CSS file, one JS file of our own (plus Adobe's vendored
`CSInterface.js`), no build step, no npm. Please keep it that way.

## Code of conduct

Be civil. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Development setup

Requirements: Windows 10/11, Premiere Pro 14.4+ (CEP 10–12), PowerShell 5.1.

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

## Ground rules

- **ES2017 baseline (Chromium 74, CEP 10):** no optional chaining (`?.`),
  no nullish coalescing (`??`), no dependency on newer APIs without a
  fallback. CI enforces the syntax part.
- **No bundler, no dependencies.** If it needs a build step, it does not
  belong in this panel.
- **Do not modify `js/CSInterface.js`.** It is Adobe's file, vendored
  unmodified (see NOTICE).
- Vanilla JS in a single IIFE (`com.notesmaker/js/main.js`), CSS custom
  properties for theming (host skin for chrome, appearance vars for the
  editor surface) — mirror the existing structure when adding UI.
- Every path that enters the panel goes through `parseTextPath()`; every
  stored entry through `normalizeFiles()`. Do not add side doors.
- Keep versions in sync when bumping: the top released `## [X.Y.Z]`
  heading in `CHANGELOG.md` is the source of truth;
  `tests/static-checks.py` derives the expected version from it and
  enforces the rest — `com.notesmaker/CSXS/manifest.xml` (bundle +
  extension), `scripts/build-zxp.ps1` (`$Version`),
  `com.notesmaker/js/main.js` (`CURRENT_VERSION`, shown by the release
  button's tooltip), `com.notesmaker/index.html` cache-busters (`?v=XYZ`),
  the README version badge, and `docs/SPEC.md`.

## Architectural changes

If a PR changes *how* the panel works (file backend, encoding/EOL
handling, save model, distribution), add an ADR under `docs/adr/`
following the existing numbering and format
(`ADR-NNNN-short-title.md`, Context / Decision / Rationale /
Consequences) and link it from the affected docs. Behavior changes belong
in `docs/SPEC.md`; user-visible changes in `CHANGELOG.md` under
`[Unreleased]`. Cosmetic and bug-fix PRs do not need an ADR.

## Testing

- Automated tests in `tests/` (see
  [docs/TESTING.md §9](docs/TESTING.md#9-automated-tests-no-premiere-needed)):
  `python tests\static-checks.py` (the CI gate — XML, version sync,
  ES2017 baseline, CSP/id wiring, doc links), `node tests\browser-test.mjs`
  (full UI in headless Edge/Chrome against the demo filesystem; does not
  modify `docs/screenshots/` unless `NOTESMAKER_UPDATE_SCREENSHOTS=1`),
  and `node tests\node-backend-test.mjs` (encodings/EOL/rejections/save
  races through a `cep_node` shim; needs Edge or Chrome installed as well).
  CI runs static checks on Ubuntu and both host suites on Windows.
- Manual checklist in [docs/TESTING.md](docs/TESTING.md) — §7 in a dev
  browser, §0–§6 inside Premiere (the host-dialog and real-filesystem
  paths can only be verified there). Before opening a PR, walk at minimum
  the sections your change touches and paste the result in the PR
  description: what you ran, what passed, what you skipped and why.
- `node --check com.notesmaker/js/main.js` must pass; the XML files must be
  well-formed; `scripts\build-zxp.ps1` must produce a verifiable `.zxp`.

## Commit messages

History follows Conventional Commits in spirit:

```
feat: empty state with supported formats on the start page
fix: atomic saves, save/open race guards
docs: sync INSTALL with the signer flow
chore: release 0.2.8
```

## Pull requests

Use the PR template. Keep the diff focused; do not mix a feature with a
reformat of unrelated files. Screenshots or a short capture help a lot for
UI changes.

## Reporting bugs / proposing features

Use the issue templates. For security issues, follow
[SECURITY.md](SECURITY.md) — please do not open a public issue.
