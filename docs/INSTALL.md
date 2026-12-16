# Installation & Packaging — Notes Maker

## 1. Requirements

- Windows 10/11
- Adobe Premiere Pro 2020 (14.4) or newer (CEP 10–12)
- PowerShell 5.1 (built into Windows; no admin rights needed)
- For ZXP signing only: Adobe `ZXPSignCmd` — downloaded automatically on the
  first build (see §4)

## 2. Quick install (recommended for personal use)

Run from the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

What it does:

1. Replaces `%APPDATA%\Adobe\CEP\extensions\com.notesmaker` with a fresh copy
   of the extension (`CSXS/`, `index.html`, `css/`, `js/`, `.debug`) — the
   folder is named after the extension ID, per CEP convention; a previous
   copy is removed first, so no stale files linger.
2. Sets `PlayerDebugMode = "1"` (string) under
   `HKEY_CURRENT_USER\Software\Adobe\CSXS.9` … `CSXS.14`, which allows
   unsigned extensions to load.

Then **restart Premiere Pro** and open the panel:
**Window → Extensions → Notes Maker**.

To re-install after pulling changes, just run the script again — it
overwrites. To remove the panel:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\uninstall.ps1
```

(removes the copied folder; leaves `PlayerDebugMode` registry values alone
because other personal extensions may rely on them, and never touches your
text files — manual removal shown in §3.2).

## 3. Manual steps (reference)

### 3.1 Copy the extension

Any of these locations works; the per-user one needs no admin rights:

```
%APPDATA%\Adobe\CEP\extensions\com.notesmaker\    (per-user, recommended)
C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\com.notesmaker\   (all users)
```

Copy `CSXS/`, `index.html`, `css/`, `js/`, `.debug` from `com.notesmaker/`
into that folder (if a ZXP was built in this tree, skip the `META-INF/` and
`mimetype` leftovers the signer writes into the source folder).

### 3.2 Enable debug mode (unsigned extensions)

`regedit` → for each version your Premiere uses:

```
HKEY_CURRENT_USER\Software\Adobe\CSXS.10   (PPRO 14.4 / 2020)
HKEY_CURRENT_USER\Software\Adobe\CSXS.11   (PPRO 15.4 / 2021+)
HKEY_CURRENT_USER\Software\Adobe\CSXS.12   (PPRO 25 / current)
```

New → **String Value** → name `PlayerDebugMode`, value `1`.
macOS equivalent (for reference):
`defaults write com.adobe.CSXS.12 PlayerDebugMode 1`.

Which CSXS version matches your Premiere: check `%APPDATA%\Adobe\CEP\` logs
(`CEP*-PPRO.log`) or simply set all of them — it is harmless.

## 4. ZXP packaging (distribution without debug mode)

A `.zxp` is a signed ZIP that installs via the Extensions system, so target
machines do **not** need `PlayerDebugMode`.

### 4.1 Build

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-zxp.ps1
```

The default certificate password is a build convenience for a **personal
self-signed** cert (it is in the public repository and is not a user-data
secret; it only signs the package). The script:

1. Downloads Adobe `ZXPSignCmd` (4.1.103, win64) to `%TEMP%` on the first
   run (and re-downloads if a cached copy exists) and **verifies its pinned
   SHA-256** before executing it; a mismatch fails the build.
2. Validates that `-Version` matches both the bundle and panel versions in
   `CSXS/manifest.xml`.
3. Creates a self-signed certificate once (`%TEMP%\cn-signing.p12`).
4. Signs a staging copy of `com.notesmaker/` (`.debug` excluded — the
   remote-debug port mapping never ships; `LICENSE` and `NOTICE` are
   copied in — the license must travel with the package) into
   `dist\NotesMaker-<version>.zxp`
   and verifies the signature with `-verify`; a signing or verification
   failure fails the build, and the staging copy is always removed.

The panel does not need the certificate at runtime. Keep `*.p12`/`*.pfx`
files out of version control (they are git-ignored).

Note: the script signs a **staging copy** in `%TEMP%`, so the signer's
`mimetype`/`META-INF/` leftovers land there, never in the source folder
(they are git-ignored anyway, for manual signing runs). No `-tsa`
timestamp is applied: ZXPSignCmd 4.1.103 aborts signing when the timestamp
step fails, and a self-signed personal cert does not need one.

### 4.2 Install the ZXP

Options on a target machine:
- **ExManCmd** (Adobe Extension Manager command line): `ExManCmd.exe /install dist\NotesMaker-<version>.zxp`
- Any third-party ZXP installer (e.g. Anastasiy's Extension Manager)
- Manual: a `.zxp` is a ZIP — for personal debug installs §2 is simpler.

### 4.3 A note on trust

Self-signed certificates trigger an "unverified publisher" warning on other
people's machines. For public distribution you would buy a code-signing
certificate and re-run the same script — nothing else changes.

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| Panel not in Window → Extensions | Restart PPRO after install; check the folder was copied to the right `extensions\` dir; check `PlayerDebugMode` under the CSXS version your PPRO uses |
| Panel shows blank/white | Open `http://localhost:8099` in Chrome (`.debug` port) and check the console |
| Browse/Save-as native dialog does not appear | The dialogs are the panel's own windows (`window.cep.fs`) and always show above Premiere; if that API is missing the panel falls back to a path-entry sheet — type the full path there; also verify in DevTools console that `window.cep` and `window.cep_node` exist |
| "File not found" for a file that exists | Use the full path with drive letter (bare names resolve to `%USERPROFILE%\Documents\NotesMaker`); check the extension is in the plain-text allow-list |
| Path rejected as unsupported/invalid | The validator blocks ADS colons (`file.txt:stream`), reserved device names (`CON`, `NUL`, `COM1`…), segments ending in a dot/space and `\\?\`/`\\.\` prefixes — rename the file or pick a normal path |
| Save asks Overwrite / Reload / Cancel | The file changed or disappeared on disk since it was opened/last saved; choose Overwrite to keep your version, Reload to load the disk version, or Cancel to keep editing |
| Save fails with access denied | The folder/file is read-only or locked by another app; save-as to a writable path (`Documents\NotesMaker` always works) |
| Cyrillic text garbled | Legacy Windows-1251 decodes automatically — if the text is garbled, the file is likely in another legacy code page (cp1252, Latin-2, …) that the panel decodes as Windows-1251; check the bottom-bar status tooltip (left of Aa) to see which encoding was detected |

## 6. Debug mode

`PlayerDebugMode` does two things, both standard for CEP development:
allows **unsigned** extensions to load, and activates the `.debug` file so the
panel can be inspected from a desktop Chrome via `http://localhost:8099`
(DevTools work on the panel exactly as on a normal page).

Outside Premiere, the panel also runs in a plain browser
(`com.notesmaker/index.html` via any static server): file access falls back
to a localStorage demo filesystem seeded with sample notes — sufficient to
exercise the entire UI (see [TESTING.md](TESTING.md)).
