# Releasing — Notes Maker

The checklist for cutting a release. Notes Maker keeps no release branches:
a release is a commit on `main` (with every version spot in sync), a
`vX.Y.Z` tag, and a GitHub Release carrying the built `.zxp`.

## 1. Prepare

- [ ] Merge the release work into `CHANGELOG.md` under a new
      `## [X.Y.Z] - YYYY-MM-DD` heading (Keep a Changelog format). That
      heading is the **source of truth** for the version:
      `tests/static-checks.py` derives the expected version from it.
- [ ] Keep the version spots in sync — CI enforces them:
      `com.notesmaker/CSXS/manifest.xml` (bundle + extension),
      `scripts/build-zxp.ps1` (`$Version` default),
      `com.notesmaker/js/main.js` (`CURRENT_VERSION`),
      `com.notesmaker/index.html` cache-busters (`?v=XYZ`),
      the README version badge, `docs/SPEC.md`.

## 2. Verify

```powershell
node --check com.notesmaker/js/main.js
python tests/static-checks.py
node tests/browser-test.mjs       # rewrites docs/screenshots/ — commit if the UI changed
node tests/node-backend-test.mjs
```

(All four also run the first two on every push via CI. The Node suites
need Node ≥ 22 and a local Edge/Chrome.)

- [ ] All four commands pass.
- [ ] Manual pass inside Premiere: [TESTING.md](TESTING.md) §0–§6
      (host dialogs and real-disk behavior cannot be automated).
- [ ] `docs/screenshots/` in the commit match the release UI (the
      browser suite regenerates them; restore them if the bytes changed
      without a visual change).

## 3. Build

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-zxp.ps1
```

Produces `dist\NotesMaker-<version>.zxp` (gitignored). The script
verifies the signature itself; for an extra check, unpack the `.zxp`
(it is a ZIP) and confirm: `LICENSE` and `NOTICE` present, **no**
`.debug`, and the manifest carries the release version.

## 4. Publish

- [ ] Commit the release (`docs/`, `CHANGELOG.md`, version spots,
      screenshots if intended), e.g. `chore: release X.Y.Z`.
- [ ] Tag: `git tag vX.Y.Z && git push origin main --tags`.
- [ ] GitHub Release: `gh release create vX.Y.Z dist\NotesMaker-X.Y.Z.zxp
      --title "X.Y.Z" --notes-file <notes>` with the notes taken from the
      matching CHANGELOG section.
- [ ] Optional: attach a SHA-256 checksum file next to the `.zxp`.

## 5. One-time repository settings

After the repository goes public:

- [ ] Description + topics (e.g. `premiere-pro`, `cep`, `notepad`).
- [ ] **Private vulnerability reporting** enabled (Security → Advisories) —
      [SECURITY.md](../SECURITY.md) points reporters there.
- [ ] Social preview image (Repo settings → Social preview).
- [ ] Issues enabled (the templates live in `.github/ISSUE_TEMPLATE/`).
