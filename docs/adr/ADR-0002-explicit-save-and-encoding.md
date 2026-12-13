# ADR-0002: Explicit saving with a dirty guard, and encoding/EOL preservation

Status: accepted (0.1.0) · Supersedes: none

## Context

A text editor inside someone else's application has two ways to betray the
user: silently discarding unsaved work when the workspace changes, and
silently rewriting a file's bytes (line endings, BOM, encoding) so other
tools downstream — subtitle players, Premiere's own import, a colleague's
Windows-1251-era workflow — trip over it.

The files this panel exists for are Windows-flavored text: `.srt` files
with CRLF endings (and sometimes Windows-1251 Cyrillic), `.txt` notes from
Notepad (CRLF, occasionally UTF-16LE from legacy dialogs), `.md`/`.log`
from Unix tooling (LF). A `<textarea>` normalizes everything it holds to
LF, so byte fidelity has to be reconstructed deliberately at save time.

Autosave (write on every keystroke, or on panel close) was considered and
rejected: it makes the panel a co-author of the user's files without
consent, races with whatever else has the file open, and removes the
notion of "my edits aren't committed yet" that the dirty dot exists to
communicate.

## Decision

- **Explicit save only.** The buffer is dirty exactly when the
  LF-canonical editor text differs from the snapshot taken at open/last
  save. A blue dot marks it; switching away (close ×, open another file,
  new note) goes through one confirmation sheet — Save / Discard / Cancel.
  Save in that sheet chains through the normal save flow, *including* a
  possible Save-as dialog for untitled notes; cancelling that dialog
  abandons the queued switch and leaves the dirty buffer open. Nothing is
  ever discarded implicitly.
- **Encoding is detected on read, preserved on write.** UTF-16LE (BOM)
  and UTF-8 (BOM honored) round-trip byte-faithfully. Anything that is
  not strict UTF-8 is decoded as Windows-1251 (the legacy encoding of
  Russian `.txt`/`.srt` files) — and because JavaScript has no
  Windows-1251 *encoder*, the next save writes UTF-8 and the confirmation
  notice says so explicitly instead of pretending otherwise.
- **Line endings are detected on read, restored on write** (CRLF if the
  file contains any CRLF, else LF; editor text is converted back at save
  time inside the filesystem backend). Mixed-ending files normalize to
  the detected style — a deliberate, bounded lossiness, invisible for the
  homogeneous files text tools produce.
- New files default to UTF-8 without BOM and the platform EOL (CRLF on
  Windows).

## Consequences

- Users can trust the panel with real production files: a `.srt` edited
  here stays a valid CRLF subtitle file; a UTF-16LE note stays UTF-16LE;
  the single conversion that does happen (Windows-1251 → UTF-8) is the
  only one, it is announced, and UTF-8 is what every modern consumer
  wants anyway.
- Loss of work requires an explicit Discard click; closing the file (×)
  with a dirty buffer is guarded the same way as any in-panel switch.
  (Unloading the panel or killing Premiere itself mid-edit still loses the
  buffer — inherent to any in-panel editor without autosave, and accepted.)
- The dirty check is a whole-text comparison against the snapshot, and
  the status line recomputes line/column on caret moves — both O(file)
  on a ≤ 4 MB file, which is immaterial at panel scale.
- Cost: the session record carries `encodingKind/bom/eol` next to the
  path, and the filesystem backend owns encode/decode. That complexity is
  the price of not corrupting files, and it is confined to
  `decodeBytes()`/`encodeText()` plus the backend boundary.
