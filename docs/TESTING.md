# Testing Checklist — Notes Maker

The panel runs inside Premiere, so final verification is manual (§0–§6 are
Premiere-only; §7 is the dev-browser pass that needs no host). Check off in
order; §1–§4 are the core.

## 0. Install

- [ ] `scripts\install.ps1` finishes without errors; files exist under
      `%APPDATA%\Adobe\CEP\extensions\com.notesmaker\` (`CSXS\manifest.xml`,
      `index.html`, `js\`, `css\`, `.debug`)
- [ ] After restarting Premiere Pro: **Window → Extensions → Notes Maker**
      opens the panel on the start page: **no header row, no hint**, just
      a centered two-line empty-state block while the list is empty
- [ ] Visual: the **bottom bar is visible on the start page** — **New ·
      Open** icons at the left edge, the **release (tag) button** at the
      right edge; with a file open the doc bar (icon + name + dirty dot
      right of the name + ×) appears on top and the bottom bar swaps to
      save · save-as · external · status | Aa — **no New/Open and no
      release button in the editor's bottom bar** (they live on the
      start page)

## 1. Open paths (R1)

- [ ] **Open** (folder icon, bottom-left on the start page) shows the
      Windows file dialog **above the Premiere window**, listing
      supported text types only (no `.png`/`.docx`/`.exe` entries);
      picking a `.txt` opens it, showing the file name in the doc bar
- [ ] While the open dialog is up, clicking **Open** (or anything else in
      the panel) again does nothing — no stack of dialogs queues behind
      the host; cancelling the dialog is a silent no-op
- [ ] **Drag-and-drop** a text file onto the panel → it opens (if CEF does
      not expose `file.path`, the notice explains the Open alternative
      instead of failing silently)
- [ ] In the fallback path sheet (dev browser / host dialog unavailable):
      a full path opens; a path wrapped in quotes also works; a bare name
      (`notes.txt`) opens/saves inside `%USERPROFILE%\Documents\NotesMaker`
- [ ] Open a **`.srt`** and a **`.md`** via the dialog → both open, each
      with its colored icon (extension-less files open via the path
      sheet / drag-and-drop — the dialog filter lists extensions only)
- [ ] A **long** file opens at the **top** (scrolled to the first line,
      caret at Ln 1, Col 1) — not scrolled to the end

## 2. Rejection & encoding guards (R1, §4)

- [ ] Open a `.mp4`/`.docx` path → inline notice *Only plain-text files…*,
      nothing loads
- [ ] Open a `.txt` whose content is binary (NUL bytes) → *looks like
      binary data* notice
- [ ] Open a folder path → *That path is a folder, not a file*
- [ ] Open a missing path → *File not found: …*; a file already being
      edited stays open and untouched
- [ ] Open a > 4 MB text file → refused with its size in the notice
- [ ] Try invalid Windows paths in the path sheet → each is rejected
      before any read with its own message: `C:\tmp\a.txt:stream` (ADS
      colon), `C:\tmp\CON.txt` / `NUL` (reserved device name),
      `C:\tmp\dot.` / a folder ending in a space, `\\?\C:\tmp\x.txt` and
      `\\.\C:\tmp\x.txt` (device namespace), `a?b.txt`; `.TXT`, a dotfile
      (`.gitconfig`) and a relative name still open
- [ ] Open a **Windows-1251** `.txt`/`.srt` with Cyrillic → text reads
      correctly (no `ÏÐ¸Ð²ÐµÑ‚` garbage); the Ln/Col tooltip says
      Windows-1251

## 3. Editing, dirty state, saving (R2–R4)

- [ ] Type in the editor → blue dot appears **immediately right of the
      file name** (not at the bar's right edge), **Save** highlights and
      enables, the bottom-bar status (`Ln/Col | chars`, left of Aa) tracks
      the caret and follows the edits
- [ ] **Save** writes the file (check on disk): same path/name, correct
      content, *Saved \<name\>* notice, dot clears
- [ ] Notices (saved / errors) appear as a strip **directly above the
      bottom bar** and **never shift** the doc bar, viewport or bottom
      bar (nothing jumps when they appear/disappear); **every** notice —
      saved confirmations and errors alike — **auto-hides after ~3 s**
- [ ] A **CRLF** file (e.g. Notepad-saved `.txt`/`.srt`) stays CRLF after
      save; an **LF** file (`.md` from a Unix tool) stays LF
- [ ] A **UTF-8 BOM** file keeps its BOM after save; a **UTF-16LE** file
      opens and re-saves as UTF-16LE
- [ ] The Windows-1251 file from §2 re-saves as **UTF-8** and the notice
      says so; the status tooltip no longer claims Windows-1251
- [ ] **Save as…** shows the Windows save dialog **above the Premiere
      window** with the name field prefilled (**Untitled.txt** for a new
      note) and the type set to **Text files (*.txt)**; saving to
      `Documents\NotesMaker\sub\deep.txt` creates the folders
- [ ] Cancelling the Save-as dialog is a silent no-op — the buffer stays
      dirty, nothing is written, no file appears
- [ ] Save-as onto an **existing other file** asks Overwrite/Cancel;
      Cancel keeps both files intact; Save as onto the file's own path
      never prompts
- [ ] A read-only target → *Could not save* notice; buffer stays dirty
      (dot remains)
- [ ] A > 4 MB buffer cannot be saved → *Could not save … 4 MB* notice;
      the file on disk is untouched
- [ ] Edit the open file in another app (or Notepad), then **Save** here →
      conflict sheet **Overwrite / Reload from disk / Cancel**: Cancel
      leaves disk+buffer; Reload loads the external version; Overwrite
      writes the local version. Delete the file externally → conflict
      sheet without Reload; Overwrite recreates it
- [ ] Edit while a slow save is in flight, press × and choose **Save** in
      the guard → the newer edits are on disk and the switch happens only
      after they are saved
- [ ] `Tab` in the editor, then **Ctrl+Z** → the insertion is undone and
      the pre-Tab history still works (assigning the value used to wipe
      the undo stack)
- [ ] Dragging **text** (a selection within the editor) still moves text —
      only file drags are intercepted; a file drop is ignored while a
      modal sheet is open

## 4. New notes & the dirty guard (R2, R3)

- [ ] **New** from the start page opens an untitled buffer;
      first **Save** goes through Save as (`Untitled.txt` suggested)
- [ ] Dirty buffer + **×** → *"has unsaved changes"* sheet (Save / Discard
      / Cancel); **Cancel** and backdrop-click and **Escape** all keep the
      buffer; **Discard** returns to the start page
- [ ] Dirty buffer + **Save** in the sheet (untitled) → Save-as dialog;
      **cancelling that dialog abandons the switch** — the dirty untitled
      buffer is still open afterwards
- [ ] Dirty buffer + open another file (row click / browse) → same sheet;
      Discard switches, Save saves first, then switches
- [ ] `Tab` in the editor inserts a tab at the caret (focus does not leave
      the editor)
- [ ] While a sheet is open (unsaved-changes confirm or path entry), the
      toolbar buttons are inert — no doc-bar/bottom-bar action starts
      behind the sheet's back

## 5. Start page: recents & pins (R5)

- [ ] **×** in the doc bar returns to the start page; the list shows the
      files opened so far — **names, dimmed full paths, no truncated
      buttons**; the full path is in each row's tooltip
- [ ] Open 12+ files → unpinned entries hold at 10 (oldest dropped)
- [ ] Start page: text cannot be selected and **right-click does nothing**
- [ ] Layout: empty list shows the **empty-state block centered** (title +
      formats line); as soon as one file exists it **disappears** (no
      hint block anywhere); with many files the list scrolls
- [ ] Hover a row → **×** and **★** appear **overlaid** at the row's right
      edge (Feather icons), and the path text **truncates right before
      the × button**; unhovered, the path fills the full row width (no
      empty gap where the buttons will appear); click **★** twice →
      pins (filled star) and unpins
- [ ] Narrow the panel (≈240 px): the **file name stays fully visible**
      (priority) while the dimmed path ellipsizes/hides first; the row
      actions stay inside the row
- [ ] Click the row's **×** → the entry disappears from the list and from
      localStorage; **the file on disk is untouched**
- [ ] **Pin** two entries → they stay on top across more opens; a
      **divider line** separates the pinned block (absent when nothing is
      pinned)
- [ ] Pins and recents survive panel reopen and Premiere restart

## 6. Appearance, wrap, resume (R6, N1, N4)

- [ ] Bottom bar order (editor): **save · save-as · external** at the
      left edge, the status `Ln …, Col … | <total> chars`, then **Aa** at
      the right — no New/Open, no release button, no Wrap button, no
      font-size group in the bar (New/Open and the release button are on
      the start page; the rest in the Aa popover)
- [ ] **Release button** (tag icon, bottom right, **start page only**):
      hovering shows *Notes Maker vX.Y.Z*; clicking opens the release
      popover with two side-by-side link buttons — **[k0v3R]** (author's
      GitHub profile) and **[Releases]** — both opening in the default
      browser; no update check, no status line
- [ ] The **Aa** popover switches Light / Sepia / Dark and **Sans / Serif /
      Mono** live; **line spacing** steps 1–3 by 0.25 (buttons disable at
      the ends), the value resets to 1.5 — instant, whole-text
- [ ] Font size (`A−`/`A+` in the Aa popover, **above** the line-spacing
      row) steps 10–32 px, label shows the real size, clicking it
      resets to 12
- [ ] Keyboard shortcuts are host-owned: `Ctrl+N/O/S`, `Ctrl+Shift+S` and
      `Ctrl` `=`/`−`/`0` do nothing in the panel (no new/open/save/font-size
      change — Premiere keeps its own shortcuts)
- [ ] The popover closes on **any click outside it** (chrome and editor)
      and on Escape
- [ ] **Word Wrap** and **Status Bar** sit **side by side** as two toggle
      buttons at the **very bottom** of the Aa popover (below line
      spacing), accent-filled when on: Word Wrap on = lines wrap inside
      the panel, off = long lines scroll horizontally
- [ ] **Status Bar** toggle: off hides the whole `Ln/Col | chars` status
      from the bottom bar (left of Aa); on shows it again; the choice
      persists
- [ ] Long file → the editor scrollbar is thin and **square**, and
      hovering it shows the **standard arrow cursor** (not the editor's
      text I-beam); in the Light theme the thumb darkens to stay visible
- [ ] Close Premiere with a file open → reopen → the same file resumes;
      close it with **×** first → the start page resumes instead
- [ ] **External** button opens the file in its default Windows app
      (Notepad for `.txt`); disabled for untitled notes
- [ ] Keyboard/accessibility: Tab reaches recents rows and **Enter/Space**
      opens them; a modal traps Tab inside its card and returns focus to
      the trigger on close; `Aa`/release report expanded/collapsed, toggles
      report pressed/unpressed, errors are announced as alerts and info
      notices as status (both still hide after ~3 s); Light-host contrast
      of text/accents is readable
- [ ] Appearance and wrap settings survive panel reopen

## 7. Dev-browser pass (no Premiere)

Serve `com.notesmaker/` over any static server and open it in Chrome/Edge:

- [ ] No console errors on load; three seeded files are listed (first one
      pinned, divider below it); no empty-state text while they exist
- [ ] Clicking a row opens the demo file (real disk untouched); editing +
      **Save** persists into the demo storage and clears the dirty dot
- [ ] Browse/Save-as fall back to the path-entry sheet (no native dialogs)
- [ ] Everything in §3–§6 that does not need the host works against the
      demo filesystem; paths shown are the `C:\Users\Demo\…` demo ones
- [ ] Clearing site data restores the three seeded files on next load

## 8. Developer checks

- [ ] With PPRO running and the panel open, open `http://localhost:8099` in
      desktop Chrome → the panel appears in the inspect list → **no console
      errors** on load, open, save, save-as, appearance changes
- [ ] In DevTools console: `window.cep_node` exists and
      `cep_node.require('fs')` works (Premiere's embedded Node 12/15/17);
      no bare global `require` is used by the panel
- [ ] `scripts\build-zxp.ps1` rejects a mismatched `-Version`, verifies the pinned
      ZXPSignCmd SHA-256, produces `dist\NotesMaker-<version>.zxp`, passes
      the script's `-verify` check, leaves no staging folder behind, and
      unpacks as a valid ZIP with the same files (and **no** `.debug`)

## 9. Automated tests (no Premiere needed)

Three test scripts live in `tests/` and run against the repository as-is
(Node ≥ 22 — the suites use the global `WebSocket`; the browser tests also
need Edge or Chrome — set `NOTESMAKER_BROWSER` to override the
auto-detected executable):

```powershell
node --check com.notesmaker\js\main.js        # syntax
python tests\static-checks.py               # XML, versions, images, ES2017, CSP, id wiring, doc links (also runs in CI)
node tests\browser-test.mjs                 # full UI against the demo filesystem (CDP); does not touch docs\screenshots\ by default
node tests\node-backend-test.mjs            # Node backend via a cep_node shim: encodings, EOL, rejections, save-as, races
```

CI runs the static checks on Ubuntu and both host suites on a Windows
runner. Ports are overridable via `NOTESMAKER_TEST_PORT` /
`NOTESMAKER_TEST_CDP` (defaults: browser suite 8097/9333, node suite
8098/9334). To regenerate `docs/screenshots/` deliberately, run the
browser suite with `NOTESMAKER_UPDATE_SCREENSHOTS=1` and commit the
changed PNGs.

- `tests/static-checks.py` — the CI gate: manifest/`.debug` XML, version
  consistency (the expected version is derived from the top released
  CHANGELOG entry; manifest/build script/index cache-buster/README badge/
  SPEC/`main.js` `CURRENT_VERSION` must match it), screenshot presence,
  CSInterface header, no `?.`/`??`, notice timeout (3000 ms) and
  dialog-construction guards, CSP/reveal/4 MB static guards, scrollbar
  cursor rules, every `getElementById` target present in `index.html` (no
  duplicate ids), referenced resources exist, and every relative markdown
  link — including `#anchor` targets — resolves to a real file/heading.
- `tests/browser-test.mjs` — serves the panel locally and drives headless
  Edge/Chrome via CDP: open/edit/save against the demo filesystem,
  dirty guard (incl. Escape), recents/pins, Aa popover (themes, fonts,
  font size, line spacing, Word Wrap/Status Bar toggles), notice overlay
  (position, no reflow, 3 s auto-hide, ARIA roles), scrollbar cursor swap,
  path validation (Windows-invalid shapes, `.TXT`, dotfile, UNC),
  keyboard access (Enter/Space on recents, modal focus trap/return),
  drop ignored while a sheet is open, demo UTF-8 byte cap, CSP violations,
  release popover links, centered empty state, Tab insertion (and its
  undoability), inert toolbars while a modal sheet is open, and a CDP
  check that no uncaught page exceptions occur.
- `tests/node-backend-test.mjs` — injects a callback-style `cep_node`
  shim before load so the real Node backend branch runs end-to-end:
  UTF-8 BOM / Windows-1251 → UTF-8 / UTF-16LE round-trips, CRLF/LF
  preservation, > 4 MB (read and write) / folder / binary rejections,
  post-read size recheck, nested-folder creation, overwrite
  confirmation, atomic save (unique temp file, fsync before rename, no
  temp leftovers, awaited unlink before locked-target fallback),
  external-change/deletion conflict sheet (Cancel/Reload/Overwrite),
  save-race regressions (edits during an in-flight write, saving a new
  document while an old write is in flight), sync backend throws, the
  CEP dialog layer via a fake `window.cep.fs` (open pick/cancel, save-as
  name preset + write, cancel keeps the buffer dirty, dialog errors and
  a missing API fall back to the path sheet), `exists` EACCES handling,
  and stale-open discard.
- What automation cannot cover: the real native dialog on screen inside
  Premiere — its z-order, filter display and platform cancel semantics
  (the dialog layer itself is covered by the fake `window.cep.fs` in the
  node suite) and real-disk behavior — §0–§6 above remain the manual
  host checklist, and §8 the in-host developer checks.

## 10. Matrix note

The panel targets PPRO 14.4–current (CEP 10–12). If you have several
Premiere versions available, repeat §1 and §3 on the oldest (2020) and the
newest: the native dialog and embedded-Node behaviors are the parts
most likely to differ.
