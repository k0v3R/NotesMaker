#!/usr/bin/env python3
"""
Static checks for the Notes Maker repository (no host needed):

- CSXS manifest / .debug are well-formed XML
- version consistency: the expected version comes from the top released
  CHANGELOG entry; manifest (bundle + extension) == build-zxp.ps1 ==
  index.html cache-buster == README badge == SPEC header == main.js
  CURRENT_VERSION
- README images (markdown + <img>) exist and are non-trivial
- Adobe CSInterface.js header intact
- ES2017 baseline: no optional chaining (?.), no nullish coalescing (??)
- index.html <-> main.js wiring: no duplicate ids; every
  getElementById('...') target exists in the HTML; CSP present
- local resources referenced from index.html / the manifest exist
- every relative markdown link in the docs resolves to a real file,
  and `#anchor` targets in local .md files match a real heading

Usage:  python3 tests/static-checks.py
Exit code 0 = all checks passed.
"""
import pathlib
import re
import sys
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parent.parent
ok = True


def check(name, cond, extra=""):
    global ok
    print(("  ok  " if cond else "FAIL  ") + name +
          ((" :: " + str(extra)) if (extra and not cond) else ""))
    if not cond:
        ok = False


ext = ROOT / "com.notesmaker"
manifest_path = ext / "CSXS" / "manifest.xml"
index_path = ext / "index.html"
main_js_path = ext / "js" / "main.js"

# --- XML well-formedness -------------------------------------------------
for rel in ("com.notesmaker/CSXS/manifest.xml", "com.notesmaker/.debug"):
    try:
        ET.parse(str(ROOT / rel))
        check(f"XML ok: {rel}", True)
    except Exception as e:  # noqa: BLE001 - report any parse failure
        check(f"XML ok: {rel}", False, e)

manifest = manifest_path.read_text(encoding="utf-8")
build = (ROOT / "scripts" / "build-zxp.ps1").read_text(encoding="utf-8")
changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
readme = (ROOT / "README.md").read_text(encoding="utf-8")
spec = (ROOT / "docs" / "SPEC.md").read_text(encoding="utf-8")
index_html = index_path.read_text(encoding="utf-8")
main_js = main_js_path.read_text(encoding="utf-8")

# --- Version source of truth: the top released CHANGELOG entry ---------------
ver_m = re.search(r"^## \[(\d+\.\d+\.\d+)\]", changelog, re.M)
EXPECTED_VERSION = ver_m.group(1) if ver_m else None
check("CHANGELOG has a released `## [X.Y.Z]` entry", EXPECTED_VERSION is not None,
      "(none found)")

# --- Version consistency ---------------------------------------------------
m = re.search(r'ExtensionBundleVersion="([^"]+)"', manifest)
v = m.group(1) if m else None
check(f"bundle version == {EXPECTED_VERSION}", v == EXPECTED_VERSION, v)
check("extension version matches bundle",
      f'Extension Id="com.notesmaker.panel" Version="{v}"' in manifest)
check("build-zxp.ps1 version matches", f"$Version = '{v}'" in build)
check("index.html cache-buster current",
      f"?v={v.replace('.', '')}" in index_html if v else False)
check("README badge current", f"version-{v}-" in readme)
check("SPEC version current", f"Version: {v}" in spec)
cv = re.search(r"var CURRENT_VERSION = '([^']+)'", main_js)
check("main.js CURRENT_VERSION matches bundle", cv is not None and cv.group(1) == v,
      cv.group(1) if cv else "missing")
check("no release-version footer element", 'id="release-version"' not in index_html)

# --- README images ---------------------------------------------------------
imgs = re.findall(r"!\[[^\]]*\]\(([^)]+)\)", readme)
imgs += re.findall(r'<img[^>]+src="([^"]+)"', readme)
local_imgs = [r for r in imgs if not r.startswith(("http://", "https://"))]
check("README references screenshots", len(local_imgs) >= 3, local_imgs)
for rel in local_imgs:
    p = ROOT / rel
    check(f"image exists: {rel}",
          p.is_file() and p.stat().st_size > 1000,
          p.stat().st_size if p.exists() else "missing")

# --- Vendored Adobe file ---------------------------------------------------
csi = (ext / "js" / "CSInterface.js").read_text(encoding="utf-8", errors="replace")
check("CSInterface.js Adobe header intact",
      "ADOBE SYSTEMS INCORPORATED" in csi and "CSInterface - v12.0.0" in csi)

# --- ES2017 baseline ---------------------------------------------------------
check("no optional chaining (?.)", "?." not in main_js,
      [ln for ln in main_js.splitlines() if "?." in ln][:2])
check("no nullish coalescing (??)", "??" not in main_js,
      [ln for ln in main_js.splitlines() if "??" in ln][:2])
check("notices auto-hide after 3000 ms",
      re.search(r"var NOTICE_TIMEOUT_MS = 3000;", main_js) is not None)
check("dialogs go through the CEP fs API, not ExtendScript",
      "showOpenDialogEx(" in main_js and "showSaveDialogEx(" in main_js
      and "File.openDialog(" not in main_js and ".saveDlg(" not in main_js)
def _ext_array(name):
    m = re.search(r'var ' + name + r' = \[(.*?)\];', main_js, re.S)
    return [s.strip().strip("'\"") for s in m.group(1).split(',')] if m else []

check("Open dialogs advertise a curated subset of the supported extensions",
      "FILTER_EXT_LIST.slice()" in main_js
      and bool(_ext_array('FILTER_EXT_LIST'))
      and set(_ext_array('FILTER_EXT_LIST')) <= set(_ext_array('TEXT_EXT_LIST')),
      sorted(set(_ext_array('FILTER_EXT_LIST')) - set(_ext_array('TEXT_EXT_LIST'))))
check("save dialog presets the validated name with a *.txt type fallback",
      "'Save as', '', [ext], safeName)" in main_js)
check("dialog protocol checks NO_ERROR and unwraps array data",
      "r.err !== fs.NO_ERROR" in main_js and "Array.isArray(r.data)" in main_js)
check("Chromium picker wired behind Open (hidden input + change handler)",
      'id="file-picker"' in index_html and 'type="file"' in index_html
      and "onPickerChange" in main_js and "filePicker.accept = " in main_js)
check("CEP open dialog passes a readable Windows filter label",
      re.search(r"showOpenDialogEx\(.+textFilterLabel\(\)\)", main_js) is not None)
css = (ext / "css" / "style.css").read_text(encoding="utf-8")
check("scrollbar parts use the standard arrow cursor",
      re.search(r"::-webkit-scrollbar-thumb\s*\{[^}]*cursor:\s*default", css, re.S) is not None)
check("editor tracks pointer over scrollbar gutter for cursor swap",
      "onEditorMouseMove" in main_js and "clientWidth" in main_js and "clientHeight" in main_js)
check("row title has name priority (never shrinks, path yields)",
      re.search(r"\.row-title\s*\{[^}]*flex:\s*0\s+0\s+auto", css, re.S) is not None)
check("row actions overlay the path instead of reserving space",
      re.search(r"\.row-actions\s*\{[^}]*position:\s*absolute", css, re.S) is not None
      and re.search(r"\.file-row:hover \.row-path[^{]*\{[^}]*padding-right:\s*57px", css, re.S) is not None
      and "mask-image" not in css)

# --- index.html <-> main.js wiring -------------------------------------------
ids = re.findall(r'\bid="([^"]+)"', index_html)
check("no duplicate ids in index.html", len(ids) == len(set(ids)),
      [i for i in ids if ids.count(i) > 1])
wanted = sorted(set(re.findall(r"getElementById\('([^']+)'\)", main_js)))
missing = [i for i in wanted if i not in ids]
check(f"all {len(wanted)} JS getElementById targets exist in index.html",
      not missing, missing)
check("popover data-theme buttons present", 'data-theme="' in index_html)
check("popover data-font buttons present", 'data-font="' in index_html)
check("index.html declares a no-network CSP",
      'Content-Security-Policy' in index_html and "default-src 'none'" in index_html
      and "script-src 'self'" in index_html and "connect-src 'none'" in index_html)
check("reveal launches without a shell (execFile, no cmd /c start)",
      "cmd /c start" not in main_js and "execFile('explorer.exe'" in main_js)
check("read and write paths both enforce MAX_FILE_BYTES",
      main_js.count("MAX_FILE_BYTES") >= 4 and "tooBigError" in main_js)

# --- Local resources referenced by index.html / manifest ---------------------
refs = re.findall(r'(?:href|src)="([^"]+)"', index_html)
for ref in refs:
    if ref.startswith(("http://", "https://", "#")):
        continue
    rel = ref.split("?")[0].split("#")[0]
    check(f"index.html ref exists: {ref}", (ext / rel).is_file())

mm = re.search(r"<MainPath>([^<]+)</MainPath>", manifest)
check("manifest MainPath found", mm is not None)
if mm:
    rel = mm.group(1).replace("./", "")
    check(f"manifest MainPath exists: {rel}", (ext / rel).is_file())

# --- Relative markdown links resolve, anchors match real headings ------------
def github_slug(text):
    """GitHub-style anchor slug for a markdown heading."""
    s = text.strip().lower()
    s = re.sub(r"[^\w\- ]+", "", s)
    return s.replace(" ", "-")

def heading_slugs(md_path):
    slugs = set()
    in_fence = False
    for line in md_path.read_text(encoding="utf-8").splitlines():
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        m = re.match(r"\s*#{1,6}\s+(.*?)\s*#*\s*$", line)
        if m:
            slugs.add(github_slug(m.group(1)))
    return slugs

md_files = [ROOT / "README.md", ROOT / "CHANGELOG.md",
            ROOT / "CONTRIBUTING.md", ROOT / "SECURITY.md"]
if (ROOT / "CODE_OF_CONDUCT.md").is_file():
    md_files.append(ROOT / "CODE_OF_CONDUCT.md")
md_files += sorted((ROOT / "docs").rglob("*.md"))
broken = []
slug_cache = {}
for md in md_files:
    text = md.read_text(encoding="utf-8")
    for target in re.findall(r"\]\(([^)]+)\)", text):
        target = target.strip()
        if not target or target.startswith(("http://", "https://", "mailto:")):
            continue
        file_part, _, frag = target.partition("#")
        rel = file_part.split("?")[0]
        dest = md if not rel else md.parent / rel
        if not dest.exists():
            broken.append(f"{md.relative_to(ROOT)} -> {target}")
            continue
        if frag and dest.suffix == ".md":
            if dest not in slug_cache:
                slug_cache[dest] = heading_slugs(dest)
            if frag not in slug_cache[dest]:
                broken.append(f"{md.relative_to(ROOT)} -> {target} (missing anchor)")
check(f"relative links + anchors resolve in {len(md_files)} markdown files",
      not broken, broken[:6])

print()
sys.exit(0 if ok else 1)
