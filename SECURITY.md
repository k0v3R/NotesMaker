# Security Policy — Notes Maker

## Supported versions

Only the latest release receives fixes. Notes Maker is a personal panel
distributed either as installable source (debug mode via the install
script) or as a **self-signed** `.zxp` you can build yourself — review
the source; it is short on purpose.

## Threat model in one paragraph

The panel runs inside Premiere Pro's Chromium with access to Premiere's
embedded Node runtime, i.e. to your files. It performs **no network
activity**, loads **no remote code**, and only ever reads or writes the
plain-text files you explicitly open or save through it (extension
allow-list, 4 MB cap, binary-content refusal, one validator for every
path — input, dialogs, drag-and-drop, and stored recents alike).

## Reporting a vulnerability

Please report security issues privately by opening a **GitHub Security
Advisory** (repository → Security → Advisories) rather than a public
issue. Include reproduction steps and the affected version. Expect an
acknowledgement within a few days; fixes ship as a new release with a
changelog entry.

Out of scope: issues that require a malicious local extension/profile
already installed (the panel's own `localStorage` entries are
re-validated on every read, but a hostile CEP environment is already
game over by design), and host (Premiere/Windows) vulnerabilities.
