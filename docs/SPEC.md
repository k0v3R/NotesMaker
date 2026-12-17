# Functional Specification — Notes Maker

Version: 0.3.1 · Status: implemented · Panel ID: `com.notesmaker.panel`

## 1. Purpose

A minimal CEP panel for Adobe Premiere Pro (Windows, PPRO 14.4+) that edits
**plain-text files on disk** inside the application UI. The goal is *keeping
scripts, shot notes, subtitle drafts and checklists next to the timeline —
opened, edited and saved without leaving Premiere*. The panel is deliberately
narrow: one file at a time, plain text only, explicit saving, no network.

## 2. Requirements

### 2.1 Must have
| # | Requirement |
|---|---|
| R1 | Open a text file from disk: native browse dialog (bottom-bar **Open**), drag-and-drop onto the panel, or a typed path in the fallback path-entry sheet ([ADR-0001](adr/ADR-0001-filesystem-via-embedded-node.md)) |
| R2 | Create a new untitled note in the panel and save it to a chosen path |
| R3 | Edit the open file in a text editor surface with an honest dirty state: unsaved changes are marked, and closing/opening/creating over them asks first (Save / Discard / Cancel) |
| R4 | Save in place preserving path, line endings (CRLF/LF), UTF-8 BOM and UTF-16LE encoding; Save as to a new path, creating parent folders, confirming overwrites ([ADR-0002](adr/ADR-0002-explicit-save-and-encoding.md)) |
| R5 | Start page listing recent files by name and path (last 10 unpinned, plus pins that never expire and always sort first) |
| R6 | Editor appearance: background theme presets, font family, font size and line spacing — adjustable live and persisted |

### 2.2 Also included (per product decision)
| # | Requirement |
|---|---|
| N1 | Bottom control bar (always visible): start page — New · Open (left) · release button (right, start page only); editor — save · save-as · open-in-system-editor (left) · status `Ln/Col \| chars` · appearance (Aa) (right); the Word Wrap / Status Bar toggles and font size live in the Aa popover |
| N2 | Uniform surface palette for chrome: toolbars and page share one host-matched background |
| N3 | Local debug install script + signed ZXP build script |
| N4 | `Ln/Col \| total chars` status in the bottom bar, left of Aa (toggleable via *Status Bar* in the Aa popover); `Tab` inserts a tab; resume of the last open file on panel reopen |

### 2.3 Out of scope
- Rich/binary formats (.docx, .pdf, images) — plain text only, enforced by an extension allow-list and a binary-content check
- Multiple simultaneously open files / tabs — switching goes through the start page
- Find & replace, spell-checking, syntax highlighting — a notepad, not an IDE
- Encoding conversion UI beyond the automatic Windows-1251 → UTF-8 re-save (with a notice)
- Any network access — the panel itself performs **zero** network requests (the release popover's links open in the default browser, §3.11)
- Support for hosts other than Premiere Pro

## 3. Functional behavior

> **Notices** (saved confirmations, errors, warnings) render as a strip
> **overlaying the bottom of the viewport, directly above the bottom
> bar** — never under the document bar, never reflowing/shifting the
> toolbars or the editing area — and **auto-hide after 3 seconds**, all
> of them (there is no sticky mode).

### 3.1 Opening files
- **Browse** (folder button in the bottom bar on the start page) opens
  the Chromium file picker (a hidden `<input type="file">`) — on Windows
  this is the same modern OS dialog Save-as shows, unlike the legacy
  Win32 one `window.cep.fs.showOpenDialogEx` renders. Its `accept`
  advertises a **curated subset** of the supported extensions (txt,
  text, md, markdown, srt — `FILTER_EXT_LIST`); the rest remain fully
  openable through the
  dialog's own **All Files (*.*)** entry, drag-and-drop, recents and
  the path sheet, with the validator unchanged. The combined filter
  entry is labeled **“Custom Files”** by Chromium itself — a built-in
  string when `accept` holds several extensions, not something the
  panel can override. The picked file's path comes from CEF's
  `File.path`; if the runtime does not expose it for picked files, the
  panel notices once and falls back to the CEP dialog, whose readable
  comma-separated filter label covers the same curated subset. Both the
  picker and the CEP dialog are owned by the panel's own window, so
  they always display **above the Premiere window**. If the dialog API
  is also unavailable or errors, a path-entry sheet appears instead.
  Cancelling either dialog is a silent no-op; while the CEP dialog is
  open the panel is blocked, and the picker blocks re-entry via focus
  tracking, so extra clicks cannot queue more dialogs.
- **Drag-and-drop** a file onto the panel uses `file.path` when CEF exposes
  it; when it does not, a notice explains the Open alternative.
- The **path-entry sheet** accepts a full Windows path (a value wrapped in
  quotes is unwrapped; `/` is treated as `\`). A **bare file name** or
  relative path resolves inside the default notes folder —
  `%USERPROFILE%\Documents\NotesMaker` in Premiere, the demo equivalent in a
  dev browser. Enter or the apply button submits; invalid paths are
  reported inside the sheet.
- Every path — from dialog, drop, sheet, or the stored recents — passes
  through one validator (`parseTextPath`): unsupported characters and
  folder-shaped inputs are rejected with an inline notice before any read.
  The Windows-shaped checks reject `< > : " | ? *`, control characters,
  NTFS alternate-data-stream colons (`file.txt:stream`), path segments
  ending in a dot or space, reserved device names (`CON`, `PRN`, `AUX`,
  `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, `CONIN$`/`CONOUT$`, with or without
  an extension), and `\\?\` / `\\.\` device-namespace prefixes. Relative
  paths (resolved against the notes folder), drive-relative forms,
  extension-less files and dotfiles (`.gitconfig`) remain supported.
- Accepted extensions: `txt text md markdown log srt vtt cue ass csv tsv
  json xml html htm ini cfg conf yaml yml` — and extension-less files.
  Other extensions are rejected (*Only plain-text files…*); a file whose
  decoded text contains NUL bytes is rejected as binary; folders and
  files over **4 MB** are rejected with a specific notice (the same byte
  cap applies when saving, including BOM and CRLF expansion).
- A failed open never disturbs the currently edited file.

### 3.2 Reading: encoding and line endings
- Bytes are decoded as **UTF-16LE** (BOM), **UTF-8** (BOM honored), or —
  when strict UTF-8 decoding fails — **Windows-1251** (legacy Russian
  text/subtitle files). The detected encoding is shown in the bottom-bar
  status tooltip when it is not plain UTF-8.
- The editor works with LF-canonical text; the file's dominant line ending
  style is detected (`CRLF` if any CRLF is present, else `LF`) and
  restored on save, so a Windows `.srt` stays CRLF and a Unix `.md` stays LF.

### 3.3 Editor surface
- The editing area is a `<textarea>` over the whole viewport. **Tab**
  inserts a tab character at the caret (selection is replaced) through
  the textarea's native insert command, so **Ctrl+Z keeps working**
  across insertions; spellcheck
  is off (the panel has no dictionary worth trusting for multilingual notes).
- The document bar shows a type-colored file icon, the **file name**, a
  blue dot **immediately right of the name** while there are unsaved
  changes, and **×** to close back to the start page.
- **Word Wrap** (Aa popover toggle, on by default, persisted) switches
  between wrapped lines and a horizontally scrolling long-line mode.
  New/Open are **not** in the editor's bottom bar — they live on the
  start page; close the file (×) to get back there.
- The bottom bar is **always visible**. On the start page its left edge
  holds **New** and **Open**; in the editor, save · save-as ·
  open-in-system-editor. At the right edge, just left of **Aa**, the
  editor's **status** shows `Ln …, Col … | <total> chars` (separator `|`),
  unless the *Status Bar* toggle is off (tooltip: total lines/characters
  and non-UTF-8 source encoding). The **release button** (§3.11) is on
  the start page only (far right of the bottom bar); it is hidden while
  editing.

### 3.4 Saving
- **Save** writes the buffer to the file's path when it has one;
  it is disabled while the buffer is clean (an untitled note keeps Save
  enabled to start Save as). For an untitled note, Save goes
  through Save as.
- **Save as…** opens the panel's own native dialog
  (`window.cep.fs.showSaveDialogEx`) with the name field preset
  (`Untitled.txt` for new notes; an existing file keeps its own name) and
  the type set to that extension (`Text files:*.txt` by default). It
  falls back to a path-entry sheet with the suggested
  full path prefilled. A missing
  extension is added as `.txt`. Parent folders are created recursively.
  Saving over an *existing different* file asks **Overwrite / Cancel**;
  saving onto the file's own path never prompts.
- Encodings round-trip: UTF-8 BOM and UTF-16LE are re-encoded faithfully;
  a Windows-1251 source is re-saved as **UTF-8** (JavaScript cannot encode
  Windows-1251) and the saved notice says so.
- **Writes are atomic**: the bytes land in a unique sibling temp file
  created exclusively, are flushed with `fsync`, and then renamed over the
  target, so an interrupted save cannot truncate the file (a locked
  target falls back to an in-place write after the temp file is removed).
- **External changes are detected**: the panel remembers the target's
  mtime/size from open/last save. If the file changed on disk before a
  save, a sheet asks **Overwrite** / **Reload from disk** / **Cancel**;
  if it was deleted, the sheet offers Overwrite (recreate) or Cancel.
  Reload replaces the buffer with the disk contents and drops the local
  edits; Cancel keeps the buffer dirty and the disk file untouched.
- A save is bound to the document that started it — closing or switching
  the file while a write is in flight never applies the result to the
  wrong document, and an old document's write cannot suppress a newer
  document's save. If edits arrive in the current document while its
  write is in flight and a follow-up switch is queued (Save in the
  unsaved-changes sheet), the newer buffer is saved first and the switch
  runs only after that succeeds. A slow open likewise cannot clobber a
  newer document: a stale read is discarded, and a read taking longer
  than ~200 ms shows an *Opening …* info notice.
- Every successful save confirms inline (*Saved \<name\>*), updates the
  recents list and the resume pointer, and clears the dirty state.
  Write errors (denied, disk full, missing folder) surface as a notice
  with the reason (auto-hides after 3 s like every notice).
- **No autosave.** The buffer lives in the panel only; see the dirty guard.

### 3.5 Unsaved-changes guard
- Closing (**×**), opening another file, and creating a new note while the
  buffer is dirty open one confirmation sheet: *"\<name\>" has unsaved
  changes. Save before closing the file / opening another file / starting
  a new note?"* with **Save**, **Discard** and **Cancel**. Escape and
  backdrop click cancel. While a sheet is open the toolbars are inert —
  no toolbar action can start behind its back.
- Choosing **Save** for an untitled note chains into the Save as flow; if
  the user cancels that dialog, the pending switch is abandoned and the
  buffer stays open and dirty — nothing is silently dropped.

### 3.6 Start page, recents and pins
- The start page (shown when no file is open) lists recent files:
  type-colored icon + **file name** + dimmed **full path** (the tooltip
  carries the whole path). The file name has layout priority and is
  shown in full whenever it fits; the path ellipsizes/hides first on
  narrow panels. Clicking a row opens the file. There is no
  header row and no hint block; while the list is empty, a two-line block
  — **Create or open a file to get started** + a dimmed *Supports plain
  text, markdown, subtitles and other.* — sits **centered** in the page,
  and it disappears as soon as a first file is added.
- The start page is chrome: its text **cannot be selected** and
  **right-click does nothing**.
- Every opened/saved file is stored as `{ path, name, pinned, openedAt }`
  (deduplicated by case-insensitive path) in localStorage under a
  `notesmaker.`-prefixed key. Unpinned entries are capped at **10**;
  **pinned** entries never expire and always sort first, separated from the
  rest by a divider line. Row actions appear **on hover only**, overlaid
  at the row's right edge: unhovered, the path fills the full row width;
  hovered, **×** (remove the entry from recents — the file on disk is
  untouched) and **★** (toggle pin, filled accent when pinned) appear
  over the path's right end, and the path text truncates (ellipsizes)
  right before the × button.
  Stored entries are re-validated through the same path parser on every
  read, so a hand-edited store cannot smuggle a binary extension in.
- **× / close** returns to the start page and clears the resume pointer.
- On reopen the panel resumes the last opened file (if still in the store);
  a file that meanwhile vanished leaves the panel on the start page with a
  *File not found* notice, and its recents entry stays (remove it with ×).

### 3.7 Editor appearance (Aa)
- A reading-app-style appearance model, applied to the editing
  surface only (chrome keeps the host palette): **Theme** — Dark (default),
  Light, Sepia fixed presets (background/foreground/scrollbar colors);
  **Font** — Sans (default), Serif (Georgia), Mono (Consolas); **font
  size** 10–32 px in 1 px steps (default 12, `A−/label/A+` in the Aa
  popover above line spacing, label resets); **line spacing** 1–3 in
  0.25 steps (default 1.5, `−`/value/`+` in the Aa popover, value resets);
  then, at the very bottom, two toggle buttons side by side: **Word Wrap**
  (default on) and **Status Bar** (default on — shows `Ln/Col | chars` in
  the bottom bar left of Aa; off hides the whole status).
- The popover closes on any click outside it, on the modal sheets, and on
  Escape. Settings persist under `notesmaker.appearance` and apply to every
  file. The editor scrollbar follows the active theme (thin, square).

### 3.8 Theming (chrome)
- The panel follows the host appearance: on load (and live, on
  `ThemeColorChanged`) it reads `CSInterface.getHostEnvironment().appSkinInfo`
  and re-skins itself — **all chrome surfaces share one background** (the host
  panel color), while text/dim tones derive from the skin's luminance.
- Two chrome elements are **fixed dark**, independent of the theme: the
  path/modal inputs (fill `#000000`, text `#d0d0d0`, outline `#303030`,
  `#4b4b4b` on hover, 2 px accent ring on focus) and all separators
  (`--border: #0e0e0e`).

### 3.9 Open in the system editor
- The external-link button opens the current file in its default Windows
  application (launched without a shell: `execFile('explorer.exe', [path])`,
  so no cmd metacharacter or `%VARIABLE%` expansion applies), so a note
  can jump to Notepad/VS Code with one click. Disabled for untitled notes
  (nothing on disk yet). Outside Premiere it shows an error notice — the
  demo backend cannot reach the system's file associations.

### 3.10 Keyboard
- The panel defines **no keyboard shortcuts** — `Ctrl+N/O/S` and friends
  belong to Premiere while the panel has focus, and hijacking them would
  break the host. Every action is a toolbar button.
- What remains is basic input behavior, not shortcuts: **Enter** submits
  the path sheet, **Escape** closes the modal sheets (cancelling their
  pending action) or either popover (Aa / release), and **Tab** in the
  editor inserts a tab at the caret. Recents rows are focusable and open
  on **Enter**/**Space**; modal sheets trap Tab inside the card and
  return focus to their trigger when closed. Toggle/expansion states are
  exposed via `aria-pressed` / `aria-expanded`, and notices via
  `role="status"` (info) or `role="alert"` (errors, still auto-hidden
  after 3 s).

### 3.11 Release button & links
- On the **start page only**, the bottom bar's right side holds a
  **release button** (tag icon; hidden while editing). Its tooltip shows
  the running version (*Notes Maker vX.Y.Z*). Clicking it opens a small
  popover (like the Aa one, anchored bottom-right) — it does not navigate
  anywhere by itself.
- The popover holds two link buttons side by side: **k0v3R** (the
  author's GitHub profile, `github.com/k0v3R`) and **Releases**
  (`github.com/k0v3R/NotesMaker/releases`). Both open in the default
  browser. There is no update check and no network request from the
  panel itself.

## 4. Error & edge behavior

| Situation | Behavior |
|---|---|
| Non-text extension (`.mp4`, `.docx`, …) | Inline notice *Only plain-text files…*, nothing reads |
| Invalid Windows path (ADS colon, trailing dot/space, reserved name, `\\?\`) | Inline notice explaining the rule; nothing reads or writes |
| Binary content in a `.txt` | Notice *looks like binary data*, nothing opens |
| File over 4 MB (read or write) | Notice with the size; refused before reading/saving |
| Folder path | Notice *That path is a folder, not a file* |
| Missing file | Notice *File not found: \<path\>*; edited file (if any) untouched |
| File changed or deleted externally before save | Overwrite / Reload from disk / Cancel sheet; disk file untouched until Overwrite |
| Access denied / file in use / disk full on save | Notice with the reason (auto-hides after 3 s); buffer stays dirty |
| Crash mid-write | The save is atomic (unique temp file + fsync + rename): the previous file contents survive |
| Native dialog unavailable (dev browser / host quirk) | Path-entry sheet fallback with sensible defaults |
| Runtime without `File.path` on picked files | One notice, then every Open uses the CEP dialog (readable comma-separated filter) |
| User cancels native Save/Open dialog | Silent no-op; a queued switch (after Save) is abandoned, buffer stays dirty |
| Unsaved buffer + close/open/new | Save / Discard / Cancel sheet; Cancel keeps everything |
| localStorage unavailable | Panel works; a one-time notice says settings could not be saved; recents/appearance/wrap persistence disabled |
| Windows-1251 file | Opens decoded; next save writes UTF-8 and the notice says so |
| Panel too narrow | Toolbar icons stay; titles/paths ellipsis-truncate; the 240 px minimum keeps the bottom-bar status, release button and Aa clear of the edge buttons |

## 5. Target environment

| Item | Value |
|---|---|
| Host | Premiere Pro (PPRO) `[14.4, 99.9]` (CEP 10–12) |
| Manifest | CSXS version 5.0, `RequiredRuntime` CSXS 6.0 |
| Engine | CEP's CEF: Chromium 74 (CEP 10) … Chromium 99 (CEP 12) + embedded Node 12–17 (`--enable-nodejs`) |
| JS baseline | ES2017 — no optional chaining / nullish coalescing (Chromium < 80) |
| OS | Windows 10/11 (PowerShell install/build scripts; Windows paths, `explorer.exe` via `execFile` for the default editor) |

## 6. Privacy

The panel performs **no network requests at all** — no analytics, no
accounts (the release popover's links open in the default browser, as in
any browser). Its only I/O is local: reading and writing the text
files the user explicitly opens or saves, through Premiere's embedded
Node runtime, plus its own CEP-profile localStorage state (recents, pins,
appearance, wrap, resume pointer). Outside Premiere, the dev-browser
fallback keeps demo files in localStorage instead of touching a disk.
See [PRIVACY.md](PRIVACY.md).
