# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.1] - 2026-12-17

### Added
- **Modern Open dialog**: Open now goes through Chromium's own file
  picker (a hidden `<input type="file">`), which on Windows shows the
  same modern OS dialog as Save-as — the CEP open dialog it replaces
  rendered the legacy Win32 window. The picked file's path comes from
  CEF's `File.path`, the same patch drag-and-drop relies on; a runtime
  that does not expose it for picked files is detected on the first
  pick (one notice) and every later Open uses the CEP dialog below

### Changed
- The Open dialogs' filter advertises a **curated subset** of the
  supported formats — txt, text, md, markdown, srt (`FILTER_EXT_LIST`);
  the other supported extensions stay fully openable via the picker's
  **All Files (*.*)** entry, drag-and-drop, recents and the path-entry
  sheet (the validator is unchanged)
- The fallback CEP open dialog now passes a `friendlyFilePrefix`, so its
  Windows filter shows a readable **"Text files (*.txt, *.text, …)"**
  label with commas instead of the raw run-on pattern list

## [0.3.0] - 2026-12-17

### Fixed
- Native Open/Save-as dialogs no longer open **behind the Premiere
  window**: they are now the panel's own CEP dialogs
  (`window.cep.fs.showOpenDialogEx` / `showSaveDialogEx`), owned by the
  panel window and always shown above the host
- Clicking Open/Save As repeatedly while a dialog is open used to queue
  **one dialog per click** in the host's ExtendScript engine — they then
  popped up one by one as each was closed; the CEP dialog is synchronous,
  so extra clicks are simply not delivered while it is open
- Test harness: a fresh Edge profile can open its sync-confirmation dialog as
  an extra headless `page` target — the browser suite now picks the page
  served from the local test server instead of the first `page` target

### Changed
- The build script returns to a **documented default certificate password**
  for the personal self-signed cert (a build convenience, exactly as in the
  sibling Effects Finder / Docs Viewer projects — it is not a user-data
  secret). The `NOTESMAKER_CERT_PASSWORD` override is removed and the 0.2.9
  requirement to pass a password is withdrawn; docs updated accordingly.
- The dialog layer no longer uses ExtendScript at all (the `evalScript`
  bridge, its 120 s timeout and the string escaping are gone;
  `CSInterface` remains for theming only). The path-entry sheet stays
  the fallback whenever the dialog API is unavailable.

## [0.2.9] - 2026-12-16

### Added
- **External-change conflict sheet**: when the open file changed or was
  deleted on disk before a save, the panel asks **Overwrite** / **Reload
  from disk** (hidden for deleted files) / **Cancel** instead of silently
  clobbering external edits (mtime/size stamp stored at open/last save)
- **Path validation for Windows-unsafe inputs**: rejects ADS colons
  (`file.txt:stream`), reserved device names (`CON`, `NUL`, `COM1`…),
  trailing dots/spaces in any segment, invalid characters and `\\?\` /
  `\\.\` device namespaces; `.TXT`, dotfiles, relative and UNC paths still
  work
- **Hardened saves**: unique `wx` temp file, `fsync` before `rename`,
  awaited temp cleanup before the locked-target fallback; the 4 MB limit
  now applies to **writes** too (byte-counted, including BOM/CRLF, in both
  backends); `exists` errors surface instead of skipping overwrite
  confirmation; file size is rechecked after reading
- **Accessibility**: recents rows are keyboard-focusable (Enter/Space),
  modal sheets trap Tab and restore focus to their trigger, `aria-expanded`
  / `aria-pressed` / label / `aria-describedby` wiring, notice
  `role="status"` / `role="alert"`, `:focus-visible` styles, contrast-safe
  accent/dim/danger tones on light hosts
- **CSP** in `index.html` (`default-src 'none'`, `script-src 'self'`,
  `style-src 'self'`, `connect-src 'none'`)
- **Tests**: regressions for save races, external conflicts, path
  validation, 4 MB read/write boundaries, fsync/unlink ordering,
  `EvalScript error.` fallback, sync throws, drop-vs-modal, keyboard/ARIA,
  CSP violations, demo UTF-8 byte cap; CI now runs both host suites on a
  Windows runner and pins Actions by SHA
- **Build**: `scripts/build-zxp.ps1` verifies the pinned ZXPSignCmd
  SHA-256, requires the certificate password via
  `-CertPassword`/`NOTESMAKER_CERT_PASSWORD`, validates `-Version` against
  the manifest and always removes its staging folder; `.gitignore` covers
  `*.p12`/`*.pfx`/`*.pem`/`*.key`/`.env*`

### Fixed
- **Data loss during an in-flight save**: edits typed while a slow write
  was running are now saved before a queued close/open/new proceeds; a
  save clicked for a newly opened document is no longer swallowed by an
  old document's in-flight write (write/queue state is per-document)
- `EvalScript error.` replies are treated as dialog failure (path-sheet
  fallback) rather than a bogus file path; ExtendScript string literals
  escape both quote styles, `defaultName` is validated and native dialogs
  are once-guarded with a timeout
- Default-editor launch uses `execFile('explorer.exe', [path])` with no
  shell (no `%VAR%`/cmd metacharacter issues)
- Synchronous backend throws become error callbacks (no stuck `saving`
  state); localStorage write failures show a one-time notice
- File drops are ignored while a modal sheet is open
- Status update is debounced for large buffers and the dirty check takes a
  length fast path; slow opens show an *Opening …* info notice
- Test harness: browser suite no longer rewrites `docs/screenshots/` unless
  `NOTESMAKER_UPDATE_SCREENSHOTS=1`, ports/profiles are isolated per run,
  and headless Edge test processes are reliably terminated on Windows

### Changed
- Documentation synced with actual behavior (SPEC, ARCHITECTURE, SECURITY,
  INSTALL, TESTING, RELEASING, README): path rules, 4 MB read+write,
  external-change conflicts, atomic write pipeline, build security,
  annotated release tags

## [0.2.8] - 2026-12-13

### Changed
- The project is renamed to **Notes Maker** (repo `k0v3R/NotesMaker`):
  extension ID `com.notesmaker.panel`, default notes folder
  `Documents\NotesMaker`, package asset `NotesMaker-0.2.8.zxp`. Uninstall
  the old `com.cepnotes` build before installing this one; panel state
  (recents, pins, appearance) starts fresh — files on disk are untouched
- The empty start page now says what to do and which file types the panel
  reads: **Create or open a file to get started** with a dimmed *Supports
  plain text, markdown, subtitles and other.* line replaces the bare
  *No files yet.*

## [0.2.7] - 2026-12-13

Release-readiness pass: correctness hardening in the save path, a
documentation accuracy audit against Adobe's CEP cookbook, and community
files for the first public GitHub release.

### Fixed
- Saving is now **atomic** inside Premiere: the bytes land in a sibling
  temp file that is renamed over the target, so a crash mid-write can no
  longer truncate the note; when the target is locked
  (EPERM/EACCES/EBUSY/EXDEV) the panel falls back to an in-place write,
  and the temp file is removed on every failure path
- A save that finishes after the file was closed or switched no longer
  re-targets the newly open document: the bytes still land (the file is
  listed in recents), but the open file keeps its own identity,
  snapshot and queued follow-up. A second Save clicked while a write is
  in flight is deferred until the first settles
- A slow open can no longer clobber a newer document: starting a new
  note, closing, or opening another file cancels the stale read
- `EPERM`/`EBUSY` file errors now report *Access denied or the file is
  in use* instead of the false *That path is a folder* diagnosis
  (reserved for `EISDIR`)
- Modal sheets now make the toolbars inert — clicks on the doc bar and
  the bottom bar can no longer start actions behind a sheet's back — and
  a sheet displacing another sheet runs the displaced one's cancel
  handler, so no stale queued action survives
- `Tab` in the editor inserts through the native editing command:
  **Ctrl+Z keeps working** across tab insertions (assigning the value
  used to wipe the undo history)
- Dragging **text** (e.g. moving a selection inside the editor) is no
  longer swallowed by the file drop handler — only file drags are
  intercepted
- A stray token in `upsertFile` (` 32 `) removed; stale comments fixed
  (release-check header, row-actions width, doc-bar status, Chromium 76)

### Changed
- Version bookkeeping reduced by one spot: `tests/static-checks.py` now
  derives the expected version from the top released CHANGELOG entry
  instead of its own constant
- The `.zxp` package now ships `LICENSE` and `NOTICE` next to the
  extension files, and validates the `-Version` parameter format
- CI: explicit `permissions`, Node 22 (20 is end of life); static
  checks also validate `#anchor` targets in local markdown files now
- Tests: the Node suites use the global `WebSocket` and require
  **Node ≥ 22** (docs said ≥ 18); new coverage for the atomic save,
  error mapping, save/open races and modal locking; the dead
  `window.__errs` assertion replaced with real CDP exception tracking;
  the stray `start-page-pinned.png` shot removed
- Documentation audit: Chromium/Node versions corrected per Adobe's CEP
  cookbook (CEP 10 = Chromium 74 / Node 12, CEP 11 = 88 / 15, CEP 12 =
  99 / 17), the PPRO↔CEP table fixed (15.4 → CEP 11, 25.0 → CEP 12),
  the broken `INSTALL.md#debug-mode` anchor repaired, NOTICE's Feather
  attribution completed (save/new-file/folder glyphs are Feather too),
  ADR references in SPEC corrected

### Added
- `CODE_OF_CONDUCT.md` (Contributor Covenant 3.0)
- `docs/RELEASING.md` — the release checklist

## [0.2.6] - 2026-12-12

### Fixed
- Files now open at the **top** (caret at Ln 1, Col 1): selection and
  scroll are reset after the editor becomes visible — setting them
  while it was `display:none` was discarded, and the caret landed at
  the end of the file

### Changed
- Start-page rows: the **file name has layout priority** and is shown
  in full whenever it fits; the dimmed path ellipsizes/hides first on
  narrow panels. The ×/★ row actions no longer reserve empty space —
  they overlay the row's right edge on hover, and the path text
  truncates right before the × button while hovered

## [0.2.5] - 2026-12-12

### Fixed
- Notices (saved confirmations, errors, …) no longer push the layout
  down: the notice strip is now an overlay pinned to the bottom of the
  viewport, directly above the bottom bar, instead of sitting under the
  document bar in the flow — and **all** notices auto-hide after 3 s
  (the sticky mode is gone)
- Native **Open** dialog now filters to the supported text types only
- **Save as…** dialog now presets the name field (`Untitled.txt` for new
  notes) with the type set to `Text files:*.txt` — via the instance
  `new File(name).saveDlg(...)` form, instead of echoing the name into
  the type field
- Hovering the editor's scrollbar now shows the standard arrow cursor
  instead of the textarea's text I-beam: the panel swaps the editor
  cursor to `default` while the pointer is over the scrollbar gutter
  (CEF derives the scrollbar cursor from the element, ignoring
  pseudo-element cursor styles)

## [0.2.4] - 2026-12-11

### Added
- **Release button** on the start page (bottom bar, right side; hidden
  while editing): its tooltip shows the running version, and a click
  opens a small popover (like Aa) with two link buttons — **k0v3R** and
  **Releases** — opening the author's GitHub profile and the releases
  page in the default browser

### Changed
- Start page decluttered: the hints are gone, the address row (path
  input + Open text button) removed from the header; **No files yet.**
  sits centered only while the list is empty. **New** and **Open** moved
  to the bottom bar's left edge (start page); the bottom bar is now
  visible in both modes, with mode-specific button clusters

## [0.2.3] - 2026-12-11

### Added
- Automated tests in `tests/`: `static-checks.py` (now the CI gate —
  XML, version sync, ES2017 baseline, HTML↔JS id wiring, doc-link
  resolution), `browser-test.mjs` (full UI in headless Edge/Chrome via
  CDP against the demo filesystem; regenerates `docs/screenshots/`),
  and `node-backend-test.mjs` (encodings/EOL/rejections through a
  `cep_node` shim). See TESTING.md §9.

### Fixed
- Documentation audit: dropped stale references to the bottom-bar
  center group and the document-bar status tooltip

## [0.2.2] - 2026-12-11

### Changed
- The **Word Wrap / Status Bar** toggle row moved to the very bottom of
  the Aa popover, below line spacing

## [0.2.1] - 2026-12-11

### Changed
- The Aa popover's display controls are now two side-by-side toggle
  buttons, **[Word Wrap]** and **[Status Bar]** (above font size),
  replacing the three separate On/Off rows
- The status moved from the document bar into the **bottom bar, left of
  Aa**, and the Ln/Col ↔ character-count separator is now `|`
  (`Ln 2, Col 7 | 12 chars`); the single *Status Bar* toggle shows/hides
  the whole thing

## [0.2.0] - 2026-12-11

### Added
- **Status toggles in the Aa popover**: *Line/column* shows/hides the
  `Ln/Col` caret position; *Total characters* shows the character count
  right of it in the document bar. Both on by default, persisted.

### Changed
- The editor's bottom bar is slimmer: **New** and **Open** removed from
  the left cluster (they live on the start page), **Word wrap** moved
  into the Aa popover above font size as an On/Off toggle. The bottom
  bar is now Save · Save as · external (left) and Aa (right)
- The unsaved-changes dot now sits **immediately right of the file
  name** in the document bar instead of at the bar's right edge

## [0.1.2] - 2026-12-11

### Changed
- Font-size controls moved from the bottom bar into the **Aa**
  appearance popover, directly above the line-spacing row. The bottom
  bar is now just the file actions (left) and Wrap · Aa (right).

## [0.1.1] - 2026-12-10

### Removed
- Panel keyboard shortcuts (`Ctrl+N/O/S`, `Ctrl+Shift+S`,
  `Ctrl` `=`/`−`/`0`): they conflicted with Premiere Pro's own shortcuts
  while the panel has focus. All actions stay on the toolbar buttons.
  Basic input behavior is kept: Enter submits the path inputs, Escape
  dismisses the popover/modals, Tab inserts a tab in the editor.

## [0.1.0] - 2026-12-10

Initial release: a plain-text notepad panel for Adobe Premiere Pro, built
on the Docs Viewer project's appearance model, recents/pins implementation
and project layout.

### Added
- **Open text files** three ways: native browse dialog (`Ctrl+O`, host
  ExtendScript dialog with a path-entry fallback), drag-and-drop onto the
  panel, or a pasted full path on the start page (bare names resolve to
  `%USERPROFILE%\Documents\CepNotes`). Plain-text extensions only
  (`.txt .md .srt .vtt .cue .log .csv .json .xml` …, plus extension-less
  files), 4 MB cap, folders and binary-looking content rejected with
  specific notices
- **Create & edit**: untitled notes (`Ctrl+N`), a textarea editor with
  Tab-to-insert, caret position (`Ln/Col`), word-wrap toggle and a
  Docs-Viewer-style `Aa` appearance popover (Dark/Light/Sepia themes,
  Sans/Serif/Mono, font size 10–32 px, line spacing 1–3) — persisted
- **Honest saving**: explicit `Ctrl+S` / Save-as (`Ctrl+Shift+S`) through
  the embedded Node runtime; dirty-state dot; a Save/Discard/Cancel guard
  when closing, opening or creating over unsaved changes (a cancelled
  Save-as abandons the switch instead of dropping work); parent folders
  created on save; overwrite confirmation
- **Encoding/EOL fidelity**: line endings (CRLF/LF), UTF-8 BOM and
  UTF-16LE preserved on save; Windows-1251 files decoded on open and
  re-saved as UTF-8 with an explicit notice
- **Start page with recents & pins**: last 10 unpinned files by recency,
  pinned files never expire and sort first behind a divider, hover
  × (remove from recents — file untouched) and ★ (pin) row actions,
  resume of the last open file on panel reopen
- **Host theming**: chrome follows the Premiere skin live
  (`ThemeColorChanged`), uniform surfaces, fixed dark inputs/separators;
  editor scrollbar thin and square, following the appearance theme
- **Open in the system editor** button (`cmd /c start`) for the current file
- **Zero network, zero dependencies**: no requests of any kind; pure
  HTML/CSS/JS on CEP's Chromium + embedded Node. Outside Premiere a
  localStorage demo filesystem exercises the whole UI in a dev browser
- Install/uninstall PowerShell scripts (`PlayerDebugMode` CSXS 9–14) and a
  ZXPSignCMD-based signed `.zxp` build, following the Docs Viewer layout
