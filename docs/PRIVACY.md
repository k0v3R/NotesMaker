# Privacy — Notes Maker

Short version: **the panel makes no network requests at all.** There are no
accounts, no analytics, no telemetry, no crash reporting, and nothing to
opt out of.

## What the panel touches

- **Your text files** — only the exact paths you open, save, or save-as in
  the panel (browse dialog, drag-and-drop, or typed path). Files are read
  and written through Premiere's embedded Node runtime on this machine.
  Plain-text extensions only (allow-list in [SPEC.md](SPEC.md) §3.1),
  4 MB maximum on read and write, binary-looking content refused.
- **Its own local state** (below), stored in the extension's CEP profile
  (`localStorage` for `com.notesmaker`) on this machine. It never leaves the
  machine: no sync, no upload.

## Network activity

**None.** The panel sends no requests of its own — nothing carries
identifiers, cookies or file data. The only outbound action: the release
popover's *k0v3R* and *Releases* buttons open GitHub pages in your default
browser when clicked.

## Local state inventory

| Key | Content |
|---|---|
| `notesmaker.files` | Recent files: path, name, pinned flag, opened timestamp (last 10 unpinned + all pinned) |
| `notesmaker.lastFile` | Path of the file to resume on panel open |
| `notesmaker.appearance` | Editor theme/font/size/line-spacing and status-toggle settings |
| `notesmaker.wrap` | Word-wrap on/off |
| `notesmaker.demoFiles`, `notesmaker.demoSeeded` | **Dev browser only** — the demo filesystem used when the panel runs outside Premiere (never set inside Premiere) |

## What is *not* collected

- No file contents beyond the file currently open in the editor (and the
  demo files in your own browser storage during development).
- No paths or file contents are transmitted anywhere — there is no network
  code to transmit them with.
- No usage statistics, identifiers, or device information.
- The native open/save dialogs are the host's (Premiere/Windows) own UI;
  whatever they show is between you and your operating system.

## Removing state

Uninstalling the extension (`scripts\uninstall.ps1`) removes the copied
extension folder. The CEP-profile localStorage state remains harmlessly on
disk (paths and appearance only); clear the extension's site data in the
same profile, or simply leave it — a reinstall reuses it. Your text files
are never touched by install/uninstall.
