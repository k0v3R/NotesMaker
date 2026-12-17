# Architecture — Notes Maker

How the panel is put together and why. Decision *rationale* lives in the
[ADRs](adr/); this document describes the resulting structure.

## 1. Runtime model

A CEP panel is an HTML page rendered by the host application's embedded
browser, the **Chromium Embedded Framework (CEF)**. Premiere Pro ships:

| PPRO | CEP | Chromium | Node.js |
|---|---|---|---|
| 14.4 (2020) | 10 | 74 | 12.3 |
| 15.4 (2021) | 11 / 11.1 | 88 | 15.9 |
| 25 (2024+) | 12 | 99 | 17.7 |

(Values from Adobe's CEP 12 HTML Extension Cookbook; Premiere versions
between 15.4 and 25.0 are not listed there and ship a mix of CEP 11/12.)

The extension is plain HTML/CSS/JS loaded from disk — no bundler, no npm, no
third-party binaries. The panel **uses Premiere's embedded Node runtime**
(`--enable-nodejs`) for local file access
([ADR-0001](adr/ADR-0001-filesystem-via-embedded-node.md)). It is exposed in
a *separate context*: the panel sees it only as `window.cep_node` (never a
bare global `require`, deliberately no `--mixed-context`). There is no
remote content in this panel — no iframes — so none of the cross-site/CEF
workarounds a web-viewer panel needs apply here.

```
Premiere Pro
└── CEP runtime (CEF / Chromium + embedded Node)
    └── panel window  =  index.html
        ├── js/main.js        panel logic (vanilla ES2017)
        ├── js/CSInterface.js Adobe's official API wrapper (theming)
        ├── cep_node          embedded Node (fs/path/os/buffer/child_process)
        ├── file-picker        hidden <input type=file>: Chromium's OS Open dialog
        └── window.cep.fs      native Save dialog + Open fallback (panel-owned window)
```

## 2. Extension anatomy

### 2.1 `CSXS/manifest.xml`
Registers the panel: bundle `com.notesmaker`, one panel extension
`com.notesmaker.panel`, host `PPRO [14.4, 99.9]`, CSXS manifest version 5.0
with `RequiredRuntime` 6.0 (understood by every CEP ≥ 6, so one manifest
covers all target hosts). The only CEF flag is `--enable-nodejs`.

### 2.2 `.debug`
Maps the extension to a Chrome DevTools remote-debugging port
(`PPRO → 8099`). Remote debugging
takes effect when the host runs with debug mode enabled
(`PlayerDebugMode`, see [INSTALL.md](INSTALL.md#6-debug-mode)); opening
`http://localhost:8099` in Chrome inspects the live panel.

### 2.3 `index.html` + `css/style.css`
One screen, no framework. There is no header row on the start page; the
document bar (row 1) exists only in editor mode. The bottom bar is always
visible and swaps its clusters by mode (`setControlsMode`):

```
#app (column flex)
├── #doc-bar     (row 1, editor)      icon · name · dirty dot · spacer · ×
├── #viewport (position:relative)
│   ├── #home    (start page)         #file-list rows (icon · name · path ·
│   │                                 hover ×/★); empty list → centered empty-state
│   │                                 block (title + supported formats)
│   ├── #editor-wrap > textarea       the editing surface (appearance-themed)
│   ├── #notice                       overlay strip pinned to the viewport bottom
│   │                                 (above the bottom bar; never reflows layout)
│   └── #modal-overlay                confirm sheet / path-entry sheet
├── #controls-row (bottom bar, always)
│     start page: New · Open (left) — release button (right)
│     editor:     save · save-as · external — status — Aa
├── #appearance-pop (editor only)     theme swatches · Sans/Serif/Mono · font size · line spacing
│                                     [Word Wrap][Status Bar] at the bottom (rows fill the width)
└── #release-pop    (start page)      [k0v3R] [Releases] link buttons
```

Theming: CSS custom properties (`--bg`, `--fg`, `--accent`, …) re-skinned by
`js/main.js` from `CSInterface.getHostEnvironment().appSkinInfo` —
**uniform chrome surfaces** share the host panel color; the *editing
surface* instead carries the appearance theme (`--ed-bg`, `--ed-fg`,
`--ed-size`, `--ed-line`, `--ed-font`, plus scrollbar thumb colors) set from
the Aa settings. The path-sheet input and separators stay fixed dark.

### 2.4 `js/main.js`
Single vanilla ES2017 module, no dependencies. Areas:

| Area | Notes |
|---|---|
| Path pipeline | `parseTextPath()`/`resolvePath()` — the only door for paths: slash normalization, relative → notes-folder resolution, extension allow-list, character rejection, and Windows-shape checks (no invalid chars/colons/ADS, no trailing dot/space segments, no reserved device names, no `\\?\`/`\\.\` namespaces) |
| Filesystem backends | `nodeBackend` (real `fs`) and `demoBackend` (localStorage, dev browser only) behind one callback interface (§3); `callBackend()` turns synchronous backend throws into error callbacks and guards against double callbacks |
| Encoding/EOL | `decodeBytes()`/`encodeText()` — UTF-16LE/UTF-8 BOM, strict-UTF-8 → Windows-1251 fallback; LF-canonical editor text, original EOL restored on write |
| Session | `current` — the open file's `{path, name, ext, savedContent, encodingKind, bom, eol, diskStamp, saving, pendingAfterSave}`; dirty = editor text ≠ saved snapshot; write/save state is per-document |
| Files store | `getFiles/persistFiles/normalizeFiles` — `{path, name, pinned, openedAt}`; pinned first, most-recent rest, unpinned capped at 10; localStorage write failures surface once |
| Save flows | `saveCurrent/writeCurrentTo/performWrite/startSaveAs/handleSaveAsTarget` — native CEP save dialog first (name preset + `*.txt`-style type), path-sheet fallback, overwrite confirmation, external-change conflict sheet (§4) |
| Dirty guard | `guardUnsaved()` — one confirmation sheet for close/open/new; a cancelled Save-as abandons the queued switch |
| Appearance | `applyAppearance()` — theme presets, Sans/Serif/Mono, font size 10–32, line spacing 1–3, [Word Wrap]/[Status Bar] toggles at the popover bottom, CSS vars on `#editor-wrap`; `applyWrap()`/`updateStatus()` render the toggles' effects |
| Performance | `isDirty()` compares lengths first; `scheduleStatusUpdate()` debounces the O(file) status calculation for large buffers |
| Theming | `applyHostTheme()` via CSInterface — uniform chrome, live on `ThemeColorChanged`; contrast-safe accent/dim/danger tones per dark/light host |
| Host dialogs | `browseOpen` → Chromium picker (hidden `<input type="file">`, `accept` = `FILTER_EXT_LIST` — curated subset of `TEXT_EXT_LIST`; the modern OS dialog, async, absolute path via `File.path`, `pickerNoPath` latches after one failed pick; Chromium labels the combined entry "Custom Files" itself) → `nativeOpenDialog` (`window.cep.fs.showOpenDialogEx(false, false, 'Open a text file', '', exts, textFilterLabel())` — the Windows-legacy dialog with a readable comma-separated filter label over the same subset) → path sheet. Formats outside the subset stay openable via the picker's All Files entry, drag-and-drop, recents and the path sheet (validator unchanged). `nativeSaveDialog` — `showSaveDialogEx('Save as', '', [ext], name)` (name preset + type), unchanged. All are owned by the panel's own window so always above the host; protocol `''` = cancelled, `null` = unavailable (fallback). CEP dialogs are synchronous (panel blocked, a click cannot queue a second dialog); the picker blocks re-entry via `pickerOpen` + window focus |
| Release popover | `toggleReleasePop()` (start page only) + `openAuthor()`/`openReleases()` — two plain links (author profile, releases page) opened in the default browser via `cep.util.openURLInDefaultBrowser`; no update check, no network from the panel |

`CSInterface.js` is Adobe's wrapper over the CEP runtime's `window.cep` /
`window.__adobe_cep__` objects, used for theming (the native dialogs read
`window.cep.fs` directly).

## 3. The filesystem model (core design)

All file access goes through one small callback interface with two
implementations, selected once at startup by whether `cep_node` answered:

```
readText(path, cb)                          cb(err, { text, encodingKind, bom, stamp })
writeText(path, lfText, enc, bom, eol, cb)  cb(err, effectiveEncoding, stamp)
statStamp(path, cb)                         cb(err, { mtimeMs, size })
exists(path, cb)                            cb(err, bool)
ensureParentDir(path, cb)                   cb(err)      ← mkdir recursive
reveal(path, cb)                            cb(err)      ← default editor
defaultDir()                                notes folder for relative paths
```

- **Node backend** (inside Premiere): `fs.stat` guards (is-file, ≤ 4 MB)
  before `fs.readFile`; the size is checked again on the actual buffer
  after reading (TOCTOU). Writes are **atomic** — `fs.mkdir(dir,
  {recursive:true})`, an encoded `Buffer` checked against the same 4 MB
  cap, then a unique sibling temp file created with `flag: 'wx'`, written,
  `fsync`ed, closed and `fs.rename`d over the target (a locked target
  removes the temp file — awaited — and falls back to an in-place write).
  Every read/write also carries a `{mtimeMs, size}` stamp; `statStamp()`
  feeds the external-change check before overwriting (§4), and
  `exists()` propagates real errors instead of treating them as `false`.
  A save is bound to the document that started it: closing or switching
  the file mid-write never adopts another file's identity or resets a
  newer document's save state, edits arriving mid-write are saved before
  a queued switch, and a slow open cannot clobber a newer document.
  `reveal` launches `explorer.exe` via `execFile` with the validated path
  as a single argument — no shell, so cmd metacharacters and `%VAR%`
  expansion never apply.
- **Demo backend** (dev browser only): the same interface over a
  path→text map in localStorage, seeded once with three sample files so
  the start page is clickable without a host. It is never used inside
  Premiere, encoding/EOL are identity there, and its 4 MB cap counts
  UTF-8 bytes via `TextEncoder` (not JS characters); stamps are `null`
  so external-change detection is inactive in the dev browser.

Text crossing the interface is always **LF-canonical**; EOL conversion
happens inside the Node backend's write, so the editor, the dirty check
and the demo backend never think about `\r\n`.

## 4. Save flows

```
Save button
  ├─ untitled ──────────────► startSaveAs ─► native CEP save dialog
  │                                          └─ unavailable ─► path sheet
  │                                          └─ cancelled ───► abort (pending switch dropped)
  ├─ clean buffer ──────────► no-op (Save button disabled)
  └─ dirty, has path ───────► writeCurrentTo(path)
                                   ├─ stamp differs / file missing ─► Overwrite / Reload / Cancel
                                   ├─ err ─► notice (auto-hides in 3 s), stays dirty
                                   └─ ok ─► snapshot := written text, stamp := new stamp,
                                            recents+resume, notice; if the buffer changed
                                            mid-write and a switch is queued, save it first

Save as… (target chosen)
  ├─ target == own path ────► writeCurrentTo (no prompt)
  ├─ target exists ─────────► confirm sheet (Overwrite / Cancel)
  │                            └─ cancelled ─► pending switch dropped
  └─ otherwise ─────────────► writeCurrentTo (parent dirs via mkdir recursive)
```

The unsaved-changes guard reuses the same confirmation sheet with a
Save/Discard/Cancel form; **Save** there calls `saveCurrent(proceed)`, so
`proceed` (open the other file / create new / go home) runs only after a
*successful* write — including through a chained Save-as dialog. A cancelled
dialog clears the queue and leaves the dirty buffer untouched
([ADR-0002](adr/ADR-0002-explicit-save-and-encoding.md)).
In an external-change conflict sheet, **Overwrite** writes the local buffer
and continues any queued switch, **Reload from disk** replaces the buffer
with the disk version (cancelling the queued switch), and **Cancel** keeps
the buffer dirty and the disk file untouched.

## 5. Data & persistence

All state is in the extension's CEP localStorage profile (per-user, on disk):

| Key | Content |
|---|---|
| `notesmaker.files` | JSON array of `{ path, name, pinned, openedAt }`; pinned first, most-recent rest, unpinned capped at 10 |
| `notesmaker.lastFile` | path of the file to resume on panel open (cleared by ×/close and by creating an untitled note) |
| `notesmaker.appearance` | editor settings `{ theme, font, fontSize, lineHeight, showStatus }`, defaults `{ dark, sans, 12, 1.5, true }` |
| `notesmaker.wrap` | word-wrap boolean (default on) |
| `notesmaker.demoFiles`, `notesmaker.demoSeeded` | dev-browser demo filesystem only (never set in Premiere) |

Network activity: **none.** The panel itself makes no requests of any
kind (the release popover's two links open in the default browser when
clicked). Everything is local files and this localStorage state. A
localStorage write failure (quota / unavailable) shows one non-blocking
notice and leaves the panel working in memory.

## 6. Distribution model

Two paths, both from the same source:

1. **Debug install** — `scripts/install.ps1` copies `com.notesmaker/` to
   `%APPDATA%\Adobe\CEP\extensions\com.notesmaker` (folder name = extension
   ID) and sets `PlayerDebugMode=1` (HKCU, CSXS 9–14), the standard way to
   run personal unsigned panels.
2. **ZXP** — `scripts/build-zxp.ps1` validates `-Version` against
   `CSXS/manifest.xml`, downloads Adobe's ZXPSignCmd from a pinned commit
   only after matching a pinned SHA-256 (cached in `%TEMP%`), and signs a
   `%TEMP%` staging copy of `com.notesmaker/` (the `.debug`
   file stays out of the package, and the signer's leftovers land in the
   staging copy, not the repository) into a `dist\NotesMaker-<version>.zxp`
   with a self-signed cert cached in `%TEMP%` for machines where debug
   mode is not an option. The staging copy is removed even on failure.

## 7. Compatibility notes

- JS is written for **Chromium 74** (CEP 10, the oldest supported host):
  ES2017 syntax, no optional chaining (`?.`), no nullish coalescing (`??`).
  `TextDecoder` (UTF-8 strict, UTF-16LE, Windows-1251) is available in
  every targeted Chromium; Node's `Buffer` is the encoding fallback.
- The manifest is deliberately conservative (version 5.0 / runtime 6.0) so
  the same build loads across PPRO 14.4 → current releases.
- `fs.mkdir(..., {recursive:true})`, `fs.fsync`, `fs.rename`, `fs.open` and
  `fs.writeFile` with `flag: 'wx'` are supported by the embedded Node
  versions (12/15/17) this panel targets.
- `window.cep.fs.showOpenDialogEx` / `showSaveDialogEx` are CEP ≥ 6 APIs
  available in every targeted host. They are synchronous, so the panel
  cannot react to anything while one is open — that blocking is what
  keeps a second dialog from being queued. The Chromium picker used for
  Open is asynchronous instead; `pickerOpen` plus the window focus event
  play the same no-second-dialog role there, and `File.path` — the same
  CEF patch drag-and-drop uses — is how it yields absolute paths
  (a runtime without it latches to the CEP dialog after one notice).
- Windows-shaped assumptions are explicit: backslash paths, drive letters,
  `Documents\NotesMaker` default folder, `explorer.exe` via `execFile` for
  the default editor. The panel code would run on macOS only after
  path/command adaptation; the scripts are PowerShell regardless.
- The panel page carries a restrictive CSP (`default-src 'none'`,
  `script-src 'self'`, `style-src 'self'`, `connect-src 'none'`) and
  relies on no inline scripts or remote resources.
