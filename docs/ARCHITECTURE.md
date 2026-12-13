# Architecture — Cep Notes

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
        ├── js/CSInterface.js Adobe's official API wrapper (theming, dialogs)
        ├── cep_node          embedded Node (fs/path/os/buffer/child_process)
        └── ExtendScript      File.openDialog(filter) / new File(name).saveDlg(filter) (via evalScript)
```

## 2. Extension anatomy

### 2.1 `CSXS/manifest.xml`
Registers the panel: bundle `com.cepnotes`, one panel extension
`com.cepnotes.panel`, host `PPRO [14.4, 99.9]`, CSXS manifest version 5.0
with `RequiredRuntime` 6.0 (understood by every CEP ≥ 6, so one manifest
covers all target hosts). The only CEF flag is `--enable-nodejs`.

### 2.2 `.debug`
Maps the extension to a Chrome DevTools remote-debugging port
(`PPRO → 8099`, chosen to sit next to Docs Viewer's 8098). Remote debugging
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
| Path pipeline | `parseTextPath()`/`resolvePath()` — the only door for paths: slash normalization, relative → notes-folder resolution, extension allow-list, character rejection |
| Filesystem backends | `nodeBackend` (real `fs`) and `demoBackend` (localStorage, dev browser only) behind one callback interface (§3) |
| Encoding/EOL | `decodeBytes()`/`encodeText()` — UTF-16LE/UTF-8 BOM, strict-UTF-8 → Windows-1251 fallback; LF-canonical editor text, original EOL restored on write |
| Session | `current` — the open file's `{path, name, ext, savedContent, encodingKind, bom, eol}`; dirty = editor text ≠ saved snapshot |
| Files store | `getFiles/persistFiles/normalizeFiles` — `{path, name, pinned, openedAt}`; pinned first, most-recent rest, unpinned capped at 10 |
| Save flows | `saveCurrent/writeCurrentTo/startSaveAs/handleSaveAsTarget` — native `new File(name).saveDlg(prompt, filter)` first (name preset + `*.txt`-style type), path-sheet fallback, overwrite confirmation (§4) |
| Dirty guard | `guardUnsaved()` — one confirmation sheet for close/open/new; a cancelled Save-as abandons the queued switch |
| Appearance | `applyAppearance()` — theme presets, Sans/Serif/Mono, font size 10–32, line spacing 1–3, [Word Wrap]/[Status Bar] toggles at the popover bottom, CSS vars on `#editor-wrap`; `applyWrap()`/`updateStatus()` render the toggles' effects |
| Theming | `applyHostTheme()` via CSInterface — uniform chrome, live on `ThemeColorChanged` |
| Host dialogs | `nativeOpenDialog/nativeSaveDialog` — ExtendScript `File.openDialog(prompt, filter)` (supported extensions only) and `new File(name).saveDlg(prompt, filter)` (name preset + type) via `evalScript`; protocol `''` = cancelled, `null` = unavailable (fallback) |
| Release popover | `toggleReleasePop()` (start page only) + `openAuthor()`/`openReleases()` — two plain links (author profile, releases page) opened in the default browser via `cep.util.openURLInDefaultBrowser`; no update check, no network from the panel |

`CSInterface.js` is Adobe's wrapper over the CEP runtime's `window.cep` /
`window.__adobe_cep__` objects, used for theming and the native dialogs.

## 3. The filesystem model (core design)

All file access goes through one small callback interface with two
implementations, selected once at startup by whether `cep_node` answered:

```
readText(path, cb)                          cb(err, { text, encodingKind, bom })
writeText(path, lfText, enc, bom, eol, cb)  cb(err, effectiveEncoding)
exists(path, cb)                            cb(null, bool)
ensureParentDir(path, cb)                   cb(err)      ← mkdir recursive
reveal(path, cb)                            cb(err)      ← default editor
defaultDir()                                notes folder for relative paths
```

- **Node backend** (inside Premiere): `fs.stat` guards (is-file, ≤ 4 MB)
  before `fs.readFile`; writes are **atomic** — `fs.mkdir(dir, {recursive:true})`,
  then a sibling temp file + `fs.rename` over the target (a locked target
  falls back to an in-place write; the temp file never survives a
  failure), with a Node `Buffer` encoded per the source file. A save is
  bound to the document that started it: closing or switching the file
  mid-write never adopts another file's identity, and a slow open cannot
  clobber a newer document.
  `reveal` runs `cmd /c start "" "<path>"` — safe because the path
  validator rejects embedded quotes, so the path is exactly one argument.
- **Demo backend** (dev browser only): the same interface over a
  path→text map in localStorage, seeded once with three sample files so
  the start page is clickable without a host. It is never used inside
  Premiere, and encoding/EOL are identity there.

Text crossing the interface is always **LF-canonical**; EOL conversion
happens inside the Node backend's write, so the editor, the dirty check
and the demo backend never think about `\r\n`.

## 4. Save flows

```
Save button
  ├─ untitled ──────────────► startSaveAs ─► native File(name).saveDlg
  │                                          └─ unavailable ─► path sheet
  │                                          └─ cancelled ───► abort (pending switch dropped)
  ├─ clean buffer ──────────► no-op (Save button disabled)
  └─ dirty, has path ───────► writeCurrentTo(path)
                                   └─ err ─► notice (auto-hides in 3 s), stays dirty
                                   └─ ok ─► snapshot := buffer, recents+resume, notice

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

## 5. Data & persistence

All state is in the extension's CEP localStorage profile (per-user, on disk):

| Key | Content |
|---|---|
| `cepnotes.files` | JSON array of `{ path, name, pinned, openedAt }`; pinned first, most-recent rest, unpinned capped at 10 |
| `cepnotes.lastFile` | path of the file to resume on panel open (cleared by ×/close and by creating an untitled note) |
| `cepnotes.appearance` | editor settings `{ theme, font, fontSize, lineHeight, showStatus }`, defaults `{ dark, sans, 12, 1.5, true }` |
| `cepnotes.wrap` | word-wrap boolean (default on) |
| `cepnotes.demoFiles`, `cepnotes.demoSeeded` | dev-browser demo filesystem only (never set in Premiere) |

Network activity: **none.** The panel itself makes no requests of any
kind (the release popover's two links open in the default browser when
clicked). Everything is local files and this localStorage state.

## 6. Distribution model

Two paths (following the Docs Viewer layout), both from the same source:

1. **Debug install** — `scripts/install.ps1` copies `com.cepnotes/` to
   `%APPDATA%\Adobe\CEP\extensions\com.cepnotes` (folder name = extension
   ID) and sets `PlayerDebugMode=1` (HKCU, CSXS 9–14), the standard way to
   run personal unsigned panels.
2. **ZXP** — `scripts/build-zxp.ps1` signs a `%TEMP%` staging copy of
   `com.cepnotes/` (the `.debug` file stays out of the package, and the
   signer's leftovers land in the staging copy, not the repository) into a
   `dist\CepNotes-<version>.zxp` with Adobe's ZXPSignCmd (auto-downloaded
   from a pinned commit, self-signed cert cached in `%TEMP%`) for machines
   where debug mode is not an option.

## 7. Compatibility notes

- JS is written for **Chromium 74** (CEP 10, the oldest supported host):
  ES2017 syntax, no optional chaining (`?.`), no nullish coalescing (`??`).
  `TextDecoder` (UTF-8 strict, UTF-16LE, Windows-1251) is available in
  every targeted Chromium; Node's `Buffer` is the encoding fallback.
- The manifest is deliberately conservative (version 5.0 / runtime 6.0) so
  the same build loads across PPRO 14.4 → current releases.
- `fs.mkdir(..., {recursive:true})` and `fs.rename` are supported by the
  embedded Node versions (12/15/17) this panel targets.
- Windows-shaped assumptions are explicit: backslash paths, drive letters,
  `Documents\CepNotes` default folder, `cmd /c start` for the default
  editor. The panel code would run on macOS only after path/command
  adaptation; the scripts are PowerShell regardless.
