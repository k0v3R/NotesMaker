<!-- Thank you for the PR. Please fill in every section; a PR that does not
     say what it changes and how it was tested is hard to merge. -->

## What

<!-- One paragraph: what this PR changes, and why. Link issues with Fixes #N. -->

## Type

- [ ] Bug fix
- [ ] Feature
- [ ] Docs / screenshots
- [ ] Refactor (no behavior change)
- [ ] Chore / CI

## Ground rules check

- [ ] No bundler / npm / framework added
- [ ] JS stays ES2017 (no `?.`, no `??`) — required for Chromium 74 / CEP 10
- [ ] `js/CSInterface.js` untouched
- [ ] Every path still goes through `parseTextPath()` / `normalizeFiles()` — no side doors
- [ ] Architectural changes come with an ADR under `docs/adr/`

## How it was tested

<!-- Walk the relevant sections of docs/TESTING.md. Paste the result:
     what you ran, what passed, what you skipped and why.
     "It should work" is not a test result. -->

- Premiere Pro version:
- [ ] `node --check com.notesmaker/js/main.js` passes
- [ ] `python tests\static-checks.py` passes (CI gate)
- [ ] docs/TESTING.md §7 (dev browser) and/or §0–§6 (inside Premiere)
- [ ] Sections touched by this change: §__
- [ ] Panel console clean via http://localhost:8099 (Premiere running) — or
      dev-browser check (`index.html` opened directly)

## Checklist

- [ ] `docs/SPEC.md` updated if behavior changed
- [ ] `CHANGELOG.md` entry added under `[Unreleased]`
- [ ] Versions kept in sync (the top released CHANGELOG entry is the source — static-checks enforces the rest)

**Notes / screenshots**

<!-- UI changes: before/after screenshots. -->
