# Security Policy — Notes Maker

## Reporting a vulnerability

Please report security issues privately by opening a **GitHub Security
Advisory** (repository → Security → Advisories) rather than a public
issue. Include reproduction steps and the affected version (hover the
release button on the start page). Expect an acknowledgement within a few
days; fixes ship as a new release with a changelog entry.

## Supported versions

Only the latest release receives fixes. Notes Maker is a personal panel
distributed either as installable source (debug mode via the install
script) or as a **self-signed** `.zxp` you can build yourself — review
the source; it is short on purpose.

| Version | Supported |
|---|---|
| 0.2.x | yes |
| < 0.2 | no |

## What is in scope

Notes Maker runs inside Premiere Pro's Chromium with access to Premiere's
embedded Node runtime, i.e. to your files. Security issues that matter
here include, among others:

- **Path-validation bypass** — a crafted input (typed path, drag-and-drop,
  dialog result, or stored recents entry) that makes the panel read or
  write something outside the validated plain-text rules
  (`parseTextPath()` / `normalizeFiles()` in `js/main.js`).
- **Write integrity** — a save that can truncate or corrupt the target
  file (writes are atomic: a unique sibling temp file created exclusively,
  `fsync`, then `fs.rename`, with an in-place fallback only when the
  target is locked; external changes/deletion are detected before
  overwriting).
- **Local state injection** — a hand-edited `notesmaker.*` localStorage
  entry causing script execution or an unexpected file access.
- **XSS in panel chrome** — file names, notices or appearance state
  reaching the panel DOM unescaped.

## What is not in scope

- Issues that require a malicious local extension or profile already
  installed (the panel's own `localStorage` entries are re-validated on
  every read, but a hostile CEP environment is already game over by
  design).
- Vulnerabilities in Adobe Premiere Pro, CEP, Chromium or Node
  themselves — report those to Adobe.
- Malicious *content* of plain-text files the user deliberately opens —
  text is displayed, never executed, and the panel performs **no network
  activity** and loads **no remote code**.

## Design notes for reviewers

The file path is deliberately narrow:

1. Every path enters through one validator (`parseTextPath()`) — typed
   paths, dialog results, drag-and-drop and stored recents alike. It
   rejects control/invalid Windows characters (`< > : " | ? *`), NTFS
   alternate-data-stream colons, trailing dots/spaces, reserved device
   names (`CON`, `NUL`, `COM1`…), and `\\?\` / `\\.\` device namespaces;
   drive-relative and UNC paths are normalized/validated too.
2. Only plain-text extensions from the allow-list are opened, a
   binary-content check refuses non-text files, and **both reads and
   writes** are capped at 4 MB (byte counts, checked again after reading
   and before writing encoded bytes).
3. Bytes are decoded UTF-16LE (BOM) → strict UTF-8 → Windows-1251; saves
   restore the original encoding, EOL style and BOM.
4. Saves are atomic (unique `wx` temp file → `fsync` → `fs.rename`), so
   a crash mid-write cannot truncate the file. Before overwriting an
   existing file the panel compares its mtime/size with the stamp taken at
   open/last save and asks Overwrite / Reload from disk / Cancel when the
   file changed or disappeared externally.
5. The panel runs under a restrictive CSP (`default-src 'none'`;
   scripts/styles only from the extension itself; no network), launches
   the default editor via `execFile` without a shell, escapes ExtendScript
   string literals on both quote styles, treats host `EvalScript error.`
   replies as dialog failure (falling back to the path sheet), and bounds
   native dialogs with a timeout.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
[ADR-0001](docs/adr/ADR-0001-filesystem-via-embedded-node.md) /
[ADR-0002](docs/adr/ADR-0002-explicit-save-and-encoding.md).
