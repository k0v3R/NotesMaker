# ADR-0001: Filesystem access through Premiere's embedded Node, with validated paths and dialog fallbacks

Status: accepted (0.1.0) · Amended: Unreleased (Windows path hardening, timestamp stamps / external-change conflict, `execFile` launch, CEP-native dialogs instead of ExtendScript dialogs, Chromium picker in front of the CEP open dialog) · Supersedes: none

## Context

A CEP panel has no file API of its own. The realistic ways to touch the
user's files from inside Premiere Pro are:

1. **Premiere's embedded Node runtime** (`--enable-nodejs`): real `fs`,
   available in every targeted host (CEP 10 ships Node 12, CEP 12 Node 17).
   Exposed to the panel as `window.cep_node` in a *separate context* —
   the panel must call `cep_node.require('fs')`, never a bare global
   `require` (that would need `--mixed-context`, which also weakens the
   isolation the separate context exists for).
2. **ExtendScript** (`File.openDialog` / `new File(name).saveDlg` via
   `CSInterface.evalScript`): gives native Windows dialogs with no extra
   flags, but its availability/result shape varies by host version and it
   cannot be exercised outside Premiere at all.
3. **Hand-rolled everything**: ask the user to type paths into the panel
   and do the rest with Node. Reliable everywhere, worst UX.

File identity also matters: a notepad must never silently open a binary
`.docx` by mistake or, worse, overwrite it on save. And the panel should
remain developable/testable in a plain browser, where neither (1) nor (2)
exists.

## Decision

- **All disk I/O goes through one small callback interface**
  (`readText/writeText/statStamp/exists/ensureParentDir/reveal/defaultDir`)
  with two implementations selected at startup: the Node backend when
  `cep_node` answers, a localStorage demo backend otherwise. The demo
  backend exists only so the whole UI can be exercised in a dev browser;
  inside Premiere it is unreachable. Reads/writes carry a `{mtimeMs, size}`
  stamp used to detect external changes before overwriting (demo stamps
  are `null`).
- **Chromium picker first for Open, then the CEP dialog, then the path
  sheet.** On Windows the CEP open dialog (`showOpenDialogEx`) renders
  the legacy Win32 window while the save dialog is modern, so Open is
  served by Chromium's own picker — a hidden `<input type="file">`
  that shows the same modern OS dialog family Save-as uses. Its
  `accept` advertises a curated subset of the validator's allow-list
  (`FILTER_EXT_LIST`); formats kept out of the filter stay openable
  via the dialog's All Files entry, drag-and-drop, recents and the
  path sheet. Chromium itself
  labels the combined filter entry "Custom Files" (a built-in string
  whenever `accept` holds several extensions), which the panel cannot
  override. The chosen file's
  absolute path comes from CEF's `File.path` (the same patch
  drag-and-drop relies on); a runtime that does not expose it for picked
  files is detected on the first pick (one notice) and every later Open
  goes to the CEP dialog, whose Windows filter label is then a readable
  comma-separated list over the same subset (`friendlyFilePrefix`).
  Trade-offs: the picker's
  title is "Open" rather than a custom one, and unlike the CEP dialogs
  it is asynchronous — re-entry is blocked by focus tracking rather than
  by the panel being blocked.
- **Save-as and the Open fallback use the CEP dialogs**
  (`window.cep.fs.showSaveDialogEx` / `showOpenDialogEx`), which belong
  to the panel's own window and always show above the host. The earlier
  route — ExtendScript `File.openDialog` / `new File(name).saveDlg` over
  an async `evalScript` bridge — produced dialogs owned by the host's
  main window (Premiere sometimes left them under itself), and the
  bridge let every extra click queue one more dialog in the host's
  ExtendScript engine, the dialogs popping up one by one as each closed.
  The CEP dialogs are synchronous: while one is open no panel code runs,
  so a second click cannot even be delivered. Cancelled = silent no-op,
  unavailable/errored = a panel-internal path-entry sheet with sensible
  prefilled defaults. The two-step protocol (`''` vs `null`) keeps "user
  said no" distinct from "the dialog could not".
- **Drag-and-drop** uses `file.path` when CEF provides it and otherwise
  explains itself instead of failing silently.
- **Every path funnels through one validator** before any byte is read:
  slash normalization, relative paths resolved against the notes folder
  (`%USERPROFILE%\Documents\NotesMaker`), rejection of invalid Windows
  characters, ADS colons, trailing dots/spaces, reserved device names and
  `\\?\`/`\\.\` namespaces, and a plain-text extension allow-list (plus
  extension-less files). Stored recents are re-validated through the same
  function on every read. A 4 MB **byte** cap applies to reads and writes
  (a folder/size check happens at `stat` time, the buffer is rechecked
  after reading, and encoded bytes are capped before writing); decoded NUL
  bytes refuse the file as binary. Saves are atomic (unique `wx` temp
  file → `fsync` → `rename`, with an awaited temp cleanup before the
  locked-target in-place fallback).
- `--enable-nodejs` is the **only** CEF flag in the manifest: there is no
  remote content, so no iframe/cookie workarounds are needed, and no
  `--mixed-context` — Node stays in its separate context.

## Consequences

- Inside Premiere the panel behaves like a real notepad: native dialogs,
  recursive folder creation on save, open-in-default-app via
  `execFile('explorer.exe', [path])` — no shell, so cmd metacharacters and
  `%VARIABLE%` expansion cannot apply.
- Host quirks degrade gracefully: a broken/missing CEP dialog API becomes
  a path sheet, never a dead button; a runtime without `File.path` on
  picked files costs one notice, after which Open uses the CEP dialog.
- The same UI is fully testable in Edge/Chrome against the demo backend
  (open/edit/save/recents/appearance all work; only native dialogs and
  real-disk paths are host-only) — which also means the panel can be
  screenshot-verified without launching Premiere.
- Cost: the demo backend is extra code that production never runs, and
  Windows-shaped paths (`Documents\NotesMaker`, `explorer.exe` launch) are
  baked into the Node backend. Both are deliberate: developing blind inside
  Premiere is worse, and the target platform is Windows-only anyway (see
  ARCHITECTURE §7).
