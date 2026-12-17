<div align="center">

# Notes Maker

**A plain-text notepad panel for Adobe Premiere Pro.**

Open, create, edit and save text files — scripts, shot lists, subtitle
drafts, voiceover notes — right inside the editing UI, without switching
windows.

[![Version](https://img.shields.io/badge/version-0.3.1-2d8ceb?style=flat-square)](https://github.com/k0v3R/NotesMaker/releases)
[![CI](https://github.com/k0v3R/NotesMaker/actions/workflows/ci.yml/badge.svg)](https://github.com/k0v3R/NotesMaker/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-2d8ceb?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D4?style=flat-square)](docs/INSTALL.md)
[![Premiere Pro](https://img.shields.io/badge/Premiere%20Pro-14.4%2B-2d8ceb?style=flat-square)](docs/INSTALL.md)
[![CEP](https://img.shields.io/badge/CEP-10--12-8f8f8f?style=flat-square)](docs/ARCHITECTURE.md)
[![No dependencies](https://img.shields.io/badge/dependencies-none-3fb950?style=flat-square)](com.notesmaker/js/main.js)
[![No network](https://img.shields.io/badge/network-none-3fb950?style=flat-square)](docs/PRIVACY.md)

[Quick start](#quick-start) ·
[Screenshots](#screenshots) ·
[Usage](#usage) ·
[How it works](#how-it-works) ·
[Privacy](#privacy--security) ·
[Documentation](#documentation) ·
[Contributing](#contributing)

</div>

## Why

Editing sessions accumulate text: dialogue lines, timing notes, export
checklists, subtitle drafts. Keeping them in a separate Notepad window means
constant alt-tabbing and losing the note behind Premiere. Notes Maker docks
the note **inside Premiere Pro**, next to the timeline or the project panel —
files on disk, edited in place, with the recents list one click away.

## Features

| | Feature | What you get |
|---|---|---|
| 📝 | **Real text files** | Open any plain-text file via the browse dialog (supported types only), drag-and-drop, or a typed path; create new notes in the panel. `.txt .md .srt .vtt .cue .log .csv .json .xml` and friends (≤ 4 MB). |
| 🕐 | **Start page with recents & pins** | Last 10 unpinned files, most recent first; pinned files never expire and stay on top. Hover a row for **×** (remove from recents — the file is untouched) and **★** (pin). |
| 💾 | **Honest saving** | Explicit save from the toolbar; unsaved changes are marked with a dot and guarded — closing, opening or creating over a dirty buffer asks first. Saves are atomic (`wx` temp file + `fsync` + rename; a crash mid-write cannot truncate the file), and a file changed or deleted on disk before Save triggers an Overwrite / Reload / Cancel sheet instead of being clobbered. Line endings (CRLF/LF), UTF-8 BOM and UTF-16LE are preserved; legacy Windows-1251 files open correctly and are re-saved as UTF-8 with a notice. |
| 🎨 | **Editor appearance** | The **Aa** popover: Dark (default) / Light / Sepia themes, Sans / Serif / Mono fonts, Word Wrap + Status Bar toggles, font size 10–32 px, line spacing 1–3 — applied live, persisted between sessions. |
| 🧭 | **Premiere look** | Panel chrome auto-matches the host theme (uniform surfaces); the editor scrollbar is thin and square like Premiere's. `Ln/Col | chars` status in the bottom bar, one-click open in the system editor. |
| 🔒 | **Zero network** | No requests, no accounts, no telemetry. The panel only ever touches files you point it at, through Premiere's embedded Node runtime. (The start page's tag button just links to the author and releases pages.) |
| 📦 | **Zero dependencies** | Pure HTML/CSS/JS on CEP's built-in Chromium. No npm, no bundler, no native binaries. |

## Quick start

Requirements: **Windows 10/11**, **Premiere Pro 2020 (14.4) or newer**.

**Option A — install from source (recommended):**

```powershell
git clone https://github.com/k0v3R/NotesMaker.git
cd NotesMaker
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

The script copies the panel to `%APPDATA%\Adobe\CEP\extensions\com.notesmaker`
and enables `PlayerDebugMode` for CEP 9–14 (required to run unsigned
extensions). Then **restart Premiere Pro** and open
**Window → Extensions → Notes Maker**.

**Option B — install a `.zxp` package:** download the latest `.zxp` from
[GitHub Releases](https://github.com/k0v3R/NotesMaker/releases) and install it
with a ZXP installer (e.g. `ExManCmd` or Anastasiy's Extension Manager).
The package is signed with a **self-signed** certificate — expect an
*unverified publisher* warning (details in [docs/INSTALL.md](docs/INSTALL.md) §4.3).

To remove: `scripts\uninstall.ps1`. For ZXP packaging details see
[docs/INSTALL.md](docs/INSTALL.md).

## Screenshots

*Panel UI*

| Start page | Editor |
|---|---|
| <img src="docs/screenshots/start-page.png" width="400" alt="Start page with recent files and pins"> | <img src="docs/screenshots/editor.png" width="400" alt="Text editor inside the panel"> |

| Appearance popover | Unsaved-changes guard |
|---|---|
| <img src="docs/screenshots/appearance-popover.png" width="400" alt="Appearance popover: theme, font, font size, line spacing, Word Wrap/Status Bar"> | <img src="docs/screenshots/confirm-discard.png" width="400" alt="Unsaved changes confirmation"> |

## Usage

1. **New** (bottom-left icon) starts an untitled note; **Open** opens a
   text file — browse with the native dialog, drag-and-drop onto the
   panel, or click a recent file. (The fallback path sheet accepts a
   typed path; a bare name resolves inside `Documents\NotesMaker`.)
2. Type in the editor. The doc bar shows the file name with a blue dot
   right of it while there are unsaved changes; the bottom bar (left of
   **Aa**) shows `Ln/Col | total chars`.
3. **Save** writes the file back — same folder, same name, same
   line endings and encoding. **Save as…** picks a new
   path (parent folders are created; existing files ask before overwrite).
   An untitled note saves through Save as on the first save.
4. Closing, opening or creating while the buffer is dirty asks
   **Save / Discard / Cancel** first — nothing is lost silently while the
   panel is open (while a sheet is up, the toolbars are inert).
5. The **Aa** popover switches the editing surface between Dark / Light /
   Sepia, Sans / Serif / Mono, `A−`/`A+` font size, line spacing 1–3, and
   — at its very bottom — the side-by-side **Word Wrap** / **Status Bar**
   toggles. New/Open live on the start page — close the file (×) to get
   back there.
6. Pin the files you always need — they stay on the start page no matter
   how many others you open. On reopen the panel resumes the last file.

> Only plain-text files are opened (by extension allow-list, plus a
> binary-content check): up to 4 MB bytes on read **and** write. Files are
> read and written as UTF-8, UTF-16LE (BOM) or Windows-1251 (decoded on
> open, re-saved as UTF-8). Windows-unsafe paths (ADS colons, reserved
> device names, trailing dots/spaces, `\\?\`) are rejected, and if the
> file changes on disk before a save the panel asks Overwrite / Reload /
> Cancel instead of clobbering it.

## How it works

A CEP panel is an HTML page in Premiere's embedded Chromium. Notes Maker
keeps its own UI (start page, document bar, editor, controls) and does file
access through Premiere's **embedded Node runtime** (`--enable-nodejs`,
separate context — the panel only ever sees `window.cep_node`):

- **Open** — the panel's own native file dialog (`window.cep.fs`), always
  shown above the Premiere window, falling back to a path-entry sheet;
  drag-and-drop uses `file.path` when CEF provides it. Every path is
  validated (plain-text extension, no stray characters, no
  Windows-unsafe path shapes) before a single byte is read.
- **Read** — `fs.stat` (folder/size guards) + `fs.readFile` with a
  post-read size check, decoded as UTF-16LE / UTF-8 (BOM honored) /
  Windows-1251. Line endings are detected and restored on save.
- **Save** — `fs.mkdir` (recursive) + an **atomic write** (unique `wx`
  temp file + `fsync` + `fs.rename`; in-place fallback only if the target
  is locked) with the original encoding/EOL/BOM and a 4 MB byte cap. A
  pre-save stamp check asks Overwrite / Reload from disk / Cancel if the
  file changed or was deleted externally. Outside Premiere (dev browser) a
  localStorage demo filesystem stands in so the whole UI can be exercised
  without the host.

There is no remote content and **no network activity at all** (the release
popover's links open in your default browser when clicked). The full
design, including the ADRs that record *why*, lives in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Privacy & security

**No analytics, no telemetry, no accounts, no network.** State (recents,
pins, appearance, wrap) stays in the extension's local CEP profile. The
panel reads and writes only the files you explicitly open or save to —
validated plain-text paths within a 4 MB cap.

See [docs/PRIVACY.md](docs/PRIVACY.md) for the exact local-state inventory.

## Known limitations

- No autosave: quitting Premiere (or the panel being unloaded) with
  unsaved changes discards the buffer — the dirty guard only protects
  in-panel switches (close/open/new).
- Encoding detection covers UTF-8, UTF-16LE and, as a fallback for
  anything that is not strict UTF-8, Windows-1251. Other legacy code
  pages (cp1252, Latin-2, …) decode as Windows-1251 (mojibake) and are
  re-saved as UTF-8 on save.
- External-change detection compares mtime/size, not file content hashes:
  an external edit that preserves both size and timestamp is not detected.
- Windows only (the install/build scripts are PowerShell). The panel itself
  is plain HTML/JS and would load on macOS with a manual copy + debug mode,
  except for paths, the default notes folder and the system-editor command,
  which are Windows-shaped.
- Plain text only, by design: binary formats (.docx, .pdf, …) are rejected.
  Rich formatting lives in the originating app; Notes Maker edits the text.
- Windows-1251 files are re-saved as UTF-8 (JavaScript cannot encode the
  legacy code page); the panel says so in the saved notice.
- One file at a time (like a notepad, not an IDE): switching files goes
  through the start page recents.

## Documentation

| Document | Purpose |
|---|---|
| [docs/SPEC.md](docs/SPEC.md) | Functional specification & known limitations |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the panel works inside CEP/CEF |
| [docs/INSTALL.md](docs/INSTALL.md) | Install, debug mode, ZXP packaging & signing |
| [docs/TESTING.md](docs/TESTING.md) | Manual verification checklist |
| [docs/PRIVACY.md](docs/PRIVACY.md) | Local state, what is *not* collected (no network) |
| [docs/adr/](docs/adr/) | Architecture Decision Records (0001–0002) |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Development setup, conventions, ADR process |
| [SECURITY.md](SECURITY.md) | Reporting a vulnerability; supported scope |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Community standards |
| [docs/RELEASING.md](docs/RELEASING.md) | Release checklist (for the maintainer) |

## Project structure

```
├── com.notesmaker/          # the extension itself — folder name = extension ID
│   ├── CSXS/manifest.xml  # CEP extension manifest (panel registration)
│   ├── .debug             # remote-debugging ports (Chrome DevTools)
│   ├── index.html         # panel UI
│   ├── css/style.css      # host-matched theme, uniform surfaces, editor themes
│   └── js/                # CSInterface.js (Adobe API) + main.js (all logic)
├── scripts/               # install / uninstall / ZXP build (PowerShell)
├── tests/                 # automated tests (static checks + browser CDP suites)
├── docs/                  # documentation set, ADRs, RELEASING.md + screenshots
├── .github/               # issue/PR templates, CI
└── LICENSE · NOTICE · CHANGELOG · CONTRIBUTING · SECURITY · CODE_OF_CONDUCT
```

## Contributing

Pull requests are welcome. Please read
[CONTRIBUTING.md](CONTRIBUTING.md) first — it covers the ES2017/Chromium-74
baseline, the no-bundler rule, the ADR process for architectural changes and
the manual test checklist. For security issues, see
[SECURITY.md](SECURITY.md) — please do not open a public issue.

## Legal

Notes Maker is an independent open-source panel. It is **not affiliated with,
endorsed by, or sponsored by Adobe Inc.**

Adobe, Premiere Pro, Chrome and Chromium are trademarks of their respective
owners.

Third-party components remain under their own terms — see [NOTICE](NOTICE).
`js/CSInterface.js` is Adobe's file, included unmodified from
[Adobe-CEP/CEP-Resources](https://github.com/Adobe-CEP/CEP-Resources).

## License

Copyright (c) 2026 [k0v3R](https://github.com/k0v3R).
Original code is released under the [MIT License](LICENSE).

## Acknowledgements

- [Adobe-CEP/CEP-Resources](https://github.com/Adobe-CEP/CEP-Resources) —
  official docs, CSInterface.js, ZXPSignCmd
- [CEP 12 HTML Extension Cookbook](https://github.com/Adobe-CEP/CEP-Resources/blob/master/CEP_12.x/Documentation/CEP%2012%20HTML%20Extension%20Cookbook.md)
- [Adobe-CEP/Samples](https://github.com/Adobe-CEP/Samples) — PProPanel sample
- [Feather](https://feathericons.com/) — row and toolbar icons (MIT)
