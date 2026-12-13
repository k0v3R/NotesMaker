/*
  Notes Maker — panel logic (vanilla ES2017, no external dependencies).

  A plain-text notepad inside Premiere Pro: open, create, edit and save
  text files on disk without leaving the editing UI. File access goes
  through Premiere's embedded Node runtime (cep_node, named modules only);
  outside CEP (dev browser) a localStorage-backed demo filesystem stands in
  so the whole UI can be exercised without Premiere. Appearance (theme,
  font, size, line spacing) and the recents/pins model mirror Docs Viewer.
  The panel makes no network requests of its own (the release popover's
  links open in the default browser). Saves are atomic: bytes land in a
  sibling temp file and are renamed over the target. JS baseline is
  Chromium 74 (CEP 10): no optional chaining, no nullish coalescing.
*/
(function () {
  'use strict';

  // ---------------------------------------------------------------- constants

  var STORAGE_PREFIX = 'notesmaker.';
  var RECENTS_MAX = 10;              // unpinned entries kept (pinned never pruned)
  var MAX_FILE_BYTES = 4 * 1024 * 1024;
  var UNTITLED_NAME = 'Untitled';
  var UNTITLED_FILE = 'Untitled.txt';

  /* Footer tag button tooltip: keep in sync with the manifest bundle
     version — tests/static-checks.py enforces it. */
  var CURRENT_VERSION = '0.2.8';
  var AUTHOR_URL = 'https://github.com/k0v3R';
  var RELEASES_URL = 'https://github.com/k0v3R/NotesMaker/releases';

  var FONT_MIN = 10;                 // editor font size range, px
  var FONT_MAX = 32;
  var FONT_DEFAULT = 12;
  var LINE_MIN = 1;                  // editor line spacing range (Aa popover)
  var LINE_MAX = 3;
  var LINE_STEP = 0.25;
  var LINE_DEFAULT = 1.5;

  var EDITOR_THEMES = {
    light: { bg: '#ffffff', fg: '#202124',
             thumb: 'rgba(0,0,0,0.22)', thumbHover: 'rgba(0,0,0,0.34)' },
    sepia: { bg: '#f6efdd', fg: '#5b4636',
             thumb: 'rgba(91,70,54,0.30)', thumbHover: 'rgba(91,70,54,0.45)' },
    dark:  { bg: '#1d1d1d', fg: '#d0d0d0',
             thumb: 'rgba(255,255,255,0.22)', thumbHover: 'rgba(255,255,255,0.34)' }
  };

  var EDITOR_FONTS = {
    sans:  '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    mono:  'Consolas, "Cascadia Mono", "Lucida Console", monospace'
  };

  /* Plain-text extensions the panel will open/save (plus extension-less
     files, which text tools often produce). Everything else is rejected
     before a single byte is read. The list also drives the native Open
     dialog filter, so dialog and validator can never drift apart. */
  var TEXT_EXT_LIST = [
    'txt', 'text', 'md', 'markdown', 'log', 'srt', 'vtt', 'cue', 'ass',
    'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'ini', 'cfg', 'conf',
    'yaml', 'yml'
  ];
  var TEXT_EXTS = { '': true };
  TEXT_EXT_LIST.forEach(function (ext) { TEXT_EXTS[ext] = true; });

  var EXT_COLORS = {
    txt: '#2d8ceb', text: '#2d8ceb', '': '#2d8ceb',
    md: '#6e56cf', markdown: '#6e56cf',
    srt: '#0f9d58', vtt: '#0f9d58', cue: '#0f9d58', ass: '#0f9d58',
    csv: '#e8710a', tsv: '#e8710a',
    json: '#b06000', xml: '#e5804b', html: '#e5804b', htm: '#e5804b',
    log: '#8f8f8f', ini: '#8f8f8f', cfg: '#8f8f8f', conf: '#8f8f8f',
    yaml: '#8f8f8f', yml: '#8f8f8f'
  };

  // ------------------------------------------------------------------ DOM refs

  var docBar = document.getElementById('doc-bar');
  var docIcon = document.getElementById('doc-icon');
  var docTitle = document.getElementById('doc-title');
  var dirtyDot = document.getElementById('dirty-dot');
  var docStatus = document.getElementById('doc-status');
  var btnCloseDoc = document.getElementById('btn-close-doc');
  var notice = document.getElementById('notice');
  var appEl = document.getElementById('app');
  var btnNew = document.getElementById('btn-new');
  var btnOpen = document.getElementById('btn-open');
  var btnSave = document.getElementById('btn-save');
  var btnSaveAs = document.getElementById('btn-saveas');
  var btnExternal = document.getElementById('btn-external');
  var btnFontOut = document.getElementById('btn-font-out');
  var btnFontLabel = document.getElementById('btn-font-label');
  var btnFontIn = document.getElementById('btn-font-in');
  var btnWrap = document.getElementById('btn-wrap');
  var btnShowStatus = document.getElementById('btn-show-status');
  var btnRelease = document.getElementById('btn-release');
  var releasePop = document.getElementById('release-pop');
  var btnAuthor = document.getElementById('btn-author');
  var btnReleases = document.getElementById('btn-releases');
  var btnAppearance = document.getElementById('btn-appearance');
  var appearancePop = document.getElementById('appearance-pop');
  var btnLineDown = document.getElementById('line-down');
  var btnLineUp = document.getElementById('line-up');
  var btnLineValue = document.getElementById('line-value');
  var viewport = document.getElementById('viewport');
  var homePanel = document.getElementById('home');
  var fileList = document.getElementById('file-list');
  var editorWrap = document.getElementById('editor-wrap');
  var editor = document.getElementById('editor');
  var modalOverlay = document.getElementById('modal-overlay');
  var modalConfirm = document.getElementById('modal-confirm');
  var confirmText = document.getElementById('confirm-text');
  var btnConfirmPrimary = document.getElementById('btn-confirm-primary');
  var btnConfirmDiscard = document.getElementById('btn-confirm-discard');
  var btnConfirmCancel = document.getElementById('btn-confirm-cancel');
  var modalPath = document.getElementById('modal-path');
  var pathModalTitle = document.getElementById('path-modal-title');
  var pathInput = document.getElementById('path-input');
  var pathModalHint = document.getElementById('path-modal-hint');
  var pathModalError = document.getElementById('path-modal-error');
  var btnPathApply = document.getElementById('btn-path-apply');
  var btnPathCancel = document.getElementById('btn-path-cancel');

  // --------------------------------------------------------------------- state

  /* The file in the editor (null = start page):
       { path|null, name, ext, savedContent, encodingKind, bom, eol }
     savedContent is the LF-canonical snapshot taken at open/last save;
     the editor is dirty exactly when its (LF-canonical) text differs. */
  var current = null;
  var noticeTimer = null;
  var pendingAfterSave = null;   // action queued behind an untitled save
  var confirmState = null;       // callbacks of the open confirm modal
  var pathModalState = null;     // callbacks of the open path modal
  var saving = false;            // a backend write for `current` is in flight
  var openSeq = 0;               // bumped on every open/new/close; a read that
                                 // reports after it moved is stale and dropped

  var appearance = normalizeAppearance(recall('appearance', null));
  var wrap = recall('wrap', true) !== false;

  // ---------------------------------------------------------- localStorage

  function store(key, value) {
    try { window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value)); } catch (e) { /* panel still works */ }
  }

  function recall(key, fallback) {
    try {
      var raw = window.localStorage.getItem(STORAGE_PREFIX + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  // ------------------------------------------------------------------- notices

  /* Every notice auto-hides after 3 seconds — no exceptions. The former
     "sticky" flag is accepted but ignored, so existing call sites (errors
     used to pass sticky=true) keep working unchanged. */
  var NOTICE_TIMEOUT_MS = 3000;

  function showNotice(message, sticky, info) {
    notice.textContent = message;
    notice.classList.toggle('notice-info', !!info);
    notice.classList.remove('hidden');
    if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
    noticeTimer = setTimeout(function () {
      notice.classList.add('hidden');
      noticeTimer = null;
    }, NOTICE_TIMEOUT_MS);
  }

  function hideNotice() {
    if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
    notice.classList.add('hidden');
  }

  // --------------------------------------------------------------- Node access

  /* Premiere embeds its own Node runtime (CEP 12 = Node 17); --enable-nodejs
     exposes it to this frame as window.cep_node (separate context — never a
     bare global require). Outside CEP (dev browser) every call returns null
     and the demo filesystem below takes over. */
  function nodeRequire(module) {
    try {
      if (window.cep_node && typeof window.cep_node.require === 'function') {
        return window.cep_node.require(module);
      }
    } catch (e) { /* not running under CEP */ }
    return null;
  }

  var nodeFs = nodeRequire('fs');
  var nodePath = nodeRequire('path');
  var nodeOs = nodeRequire('os');
  var nodeBuffer = nodeRequire('buffer');
  var nodeChild = nodeRequire('child_process');
  var IS_NODE = !!(nodeFs && nodePath);

  function fileError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function mapNodeError(err, path) {
    var code = err && err.code;
    if (code === 'ENOENT') { return fileError(code, 'File not found: ' + path); }
    if (code === 'EISDIR') {
      return fileError(code, 'That path is a folder, not a file: ' + path);
    }
    if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
      return fileError(code, 'Access denied or the file is in use: ' + path);
    }
    if (code === 'ENOSPC') { return fileError(code, 'Disk full — could not save: ' + path); }
    return fileError(code || 'IO', 'Could not access ' + path + (err && err.message ? ' (' + err.message + ')' : ''));
  }

  /* Bytes → text. UTF-16LE and UTF-8 BOMs are honored; anything else is
     tried as strict UTF-8 first and falls back to Windows-1251 (the legacy
     encoding of Russian .txt/.srt files) — the panel then reports the
     fallback and re-saves as UTF-8, since JS cannot encode Windows-1251. */
  function decodeBytes(buf) {
    var bufMod = (nodeBuffer && nodeBuffer.Buffer) ? nodeBuffer.Buffer : null;
    var bytes = buf;
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
      var utf16 = decodeWith('utf-16le', sliceBytes(bytes, 2));
      if (utf16 === null && bufMod) { utf16 = bufMod.from(bytes).toString('utf16le').slice(1); }
      return { text: utf16 === null ? '' : utf16, encodingKind: 'utf16le', bom: true };
    }
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return { text: decodeWith('utf-8', sliceBytes(bytes, 3)), encodingKind: 'utf8', bom: true };
    }
    try {
      return { text: decodeStrictUtf8(bytes), encodingKind: 'utf8', bom: false };
    } catch (e) { /* not UTF-8: legacy single-byte encoding */ }
    var legacy = decodeWith('windows-1251', bytes);
    if (legacy !== null) { return { text: legacy, encodingKind: 'windows-1251', bom: false }; }
    return { text: bufMod ? bufMod.from(bytes).toString('utf8') : String(bytes), encodingKind: 'utf8', bom: false };
  }

  function sliceBytes(buf, from) {
    if (typeof buf.slice === 'function') { return buf.slice(from); }
    return buf.subarray(from);
  }

  function decodeWith(label, bytes) {
    try {
      if (typeof TextDecoder === 'function') {
        return new TextDecoder(label).decode(bytes);
      }
    } catch (e) { /* label unsupported in this runtime */ }
    return null;
  }

  function decodeStrictUtf8(bytes) {
    if (typeof TextDecoder === 'function') {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    // No TextDecoder at all: accept whatever Node produces.
    var bufMod = (nodeBuffer && nodeBuffer.Buffer) ? nodeBuffer.Buffer : null;
    if (!bufMod) { throw new Error('no decoder'); }
    return bufMod.from(bytes).toString('utf8');
  }

  function encodeText(text, encodingKind, bom) {
    var bufMod = nodeBuffer && nodeBuffer.Buffer;
    var effective = encodingKind;
    if (encodingKind === 'windows-1251') { effective = 'utf8'; }  // see decodeBytes
    if (encodingKind === 'utf16le' && bufMod) {
      var body = bufMod.from(text, 'utf16le');
      return { buffer: bufMod.concat([bufMod.from([0xFF, 0xFE]), body]), effective: 'utf16le' };
    }
    var utf8 = bufMod ? bufMod.from(text, 'utf8') : null;
    if (bom && effective === 'utf8' && bufMod) {
      utf8 = bufMod.concat([bufMod.from([0xEF, 0xBB, 0xBF]), utf8]);
    }
    return { buffer: utf8, effective: effective };
  }

  // ---------------------------------------------------------- filesystem backends
  /*
    One interface, two implementations:
      readText(path, cb)            cb(err, { text, encodingKind, bom })
      writeText(path, lfText, enc, bom, eol, cb)   cb(err, effectiveEncoding)
      exists(path, cb)              cb(null, bool)
      ensureParentDir(path, cb)     cb(err)
      reveal(path, cb)              cb(err)   open in the default editor
      defaultDir()                  notes folder suggested for new files
    Text crossing this boundary is always LF-canonical; EOL conversion and
    encoding happen inside the Node backend (and are identity in demo).
  */

  var nodeDefaultDir = null;

  /* Save is atomic where the runtime allows it: the bytes land in a
     sibling temp file first and are then renamed over the target, so a
     crash mid-write can never truncate the note (fs.writeFile opens the
     target with truncation — a killed Premiere or a power cut between
     truncate and write used to leave an empty or partial file). When the
     target cannot be renamed over — Windows locks it (EPERM/EACCES/EBUSY)
     or it sits on another device (EXDEV) — the pre-0.2.7 in-place write
     runs instead. The temp file is removed on every failure path. */
  function writeAtomic(path, buffer, effective, cb) {
    var tmp = path + '.notesmaker-tmp';
    nodeFs.writeFile(tmp, buffer, function (tmpErr) {
      if (tmpErr) { cb(mapNodeError(tmpErr, path), null); return; }
      nodeFs.rename(tmp, path, function (renameErr) {
        if (!renameErr) { cb(null, effective); return; }
        nodeFs.unlink(tmp, function () { /* best effort — nothing to report */ });
        if (renameErr.code !== 'EPERM' && renameErr.code !== 'EACCES' &&
            renameErr.code !== 'EBUSY' && renameErr.code !== 'EXDEV') {
          cb(mapNodeError(renameErr, path), null);
          return;
        }
        nodeFs.writeFile(path, buffer, function (writeErr) {
          if (writeErr) { cb(mapNodeError(writeErr, path), null); return; }
          cb(null, effective);
        });
      });
    });
  }

  var nodeBackend = {
    readText: function (path, cb) {
      nodeFs.stat(path, function (err, st) {
        if (err) { cb(mapNodeError(err, path), null); return; }
        if (!st.isFile()) { cb(fileError('EISDIR', 'That path is a folder, not a file: ' + path), null); return; }
        if (st.size > MAX_FILE_BYTES) {
          cb(fileError('TOOBIG', '“' + baseName(path) + '” is ' + Math.round(st.size / 1024 / 1024 * 10) / 10 +
            ' MB — the panel opens text files up to 4 MB.'), null);
          return;
        }
        nodeFs.readFile(path, function (readErr, buf) {
          if (readErr) { cb(mapNodeError(readErr, path), null); return; }
          var decoded = decodeBytes(buf);
          cb(null, { text: decoded.text, encodingKind: decoded.encodingKind, bom: decoded.bom });
        });
      });
    },
    writeText: function (path, lfText, encodingKind, bom, eol, cb) {
      var self = this;
      self.ensureParentDir(path, function (dirErr) {
        if (dirErr) { cb(mapNodeError(dirErr, path), null); return; }
        var converted = (eol === '\r\n') ? lfText.replace(/\n/g, '\r\n') : lfText;
        var encoded = encodeText(converted, encodingKind, bom);
        if (!encoded.buffer) { cb(fileError('IO', 'Node Buffer is unavailable — cannot save.'), null); return; }
        writeAtomic(path, encoded.buffer, encoded.effective, cb);
      });
    },
    exists: function (path, cb) {
      nodeFs.stat(path, function (err, st) {
        cb(null, !err && !!st && st.isFile());
      });
    },
    ensureParentDir: function (path, cb) {
      var dir = dirName(path);
      if (!dir || dir === path) { cb(null); return; }
      nodeFs.mkdir(dir, { recursive: true }, function (err) { cb(err || null); });
    },
    reveal: function (path, cb) {
      if (!nodeChild || typeof nodeChild.exec !== 'function') {
        cb(fileError('IO', 'Opening the default editor is unavailable.'));
        return;
      }
      // Paths are validated to contain no quotes, so this stays one argument.
      nodeChild.exec('cmd /c start "" "' + path + '"', function (err) { cb(err || null); });
    },
    defaultDir: function () {
      if (nodeDefaultDir) { return nodeDefaultDir; }
      var home = null;
      try { home = (nodeOs && typeof nodeOs.homedir === 'function') ? nodeOs.homedir() : null; } catch (e) { home = null; }
      nodeDefaultDir = home ? nodePath.join(home, 'Documents', 'NotesMaker')
                            : 'C:\\Users\\Public\\Documents\\NotesMaker';
      return nodeDefaultDir;
    }
  };

  /* Dev-browser demo filesystem: path → text in localStorage. Seeded once
     so the start page has clickable files; never used inside Premiere. */
  var DEMO_DEFAULT_DIR = 'C:\\Users\\Demo\\Documents\\NotesMaker';
  var DEMO_SEED = [
    {
      name: 'shoot-notes.txt',
      text: 'Shoot notes — episode 12\n' +
        'Scene 4: dolly-in on the window light before sunset.\n' +
        'B-roll still missing: harbour cranes, gulls, ferry horn.\n\n' +
        'Reminder: export the teaser cut before Friday.\n'
    },
    {
      name: 'voiceover.srt',
      text: '1\n00:00:01,000 --> 00:00:04,200\nEvery edit begins with a voice.\n\n' +
        '2\n00:00:05,000 --> 00:00:08,400\nThis one tells the story of a harbour town.\n'
    },
    {
      name: 'ideas.md',
      text: '# Video ideas\n\n- One-take walk through the old town\n- Sound design breakdown of the teaser\n- [ ] Ask Marina about the archive footage\n'
    }
  ];

  function demoLoad() {
    var raw = recall('demoFiles', {});
    return (raw && typeof raw === 'object') ? raw : {};
  }

  function demoSave(map) { store('demoFiles', map); }

  var demoBackend = {
    readText: function (path, cb) {
      var map = demoLoad();
      var key = String(path).toLowerCase();
      if (!hasOwn(map, key)) {
        cb(fileError('ENOENT', 'File not found: ' + path), null);
        return;
      }
      var text = String(map[key]);
      if (text.length > MAX_FILE_BYTES) {
        cb(fileError('TOOBIG', 'The file is too large for the panel (4 MB max).'), null);
        return;
      }
      cb(null, { text: text, encodingKind: 'utf8', bom: false });
    },
    writeText: function (path, lfText, encodingKind, bom, eol, cb) {
      var map = demoLoad();
      map[String(path).toLowerCase()] = lfText;
      demoSave(map);
      cb(null, 'utf8');
    },
    exists: function (path, cb) {
      cb(null, hasOwn(demoLoad(), String(path).toLowerCase()));
    },
    ensureParentDir: function (path, cb) { cb(null); },
    reveal: function (path, cb) {
      cb(fileError('IO', 'Opening the default editor is available inside Premiere only.'));
    },
    defaultDir: function () { return DEMO_DEFAULT_DIR; }
  };

  var backend = IS_NODE ? nodeBackend : demoBackend;

  function defaultDir() { return backend.defaultDir(); }

  function defaultEol() {
    // Windows text tools (Notepad, subtitle editors) expect CRLF.
    return IS_NODE ? '\r\n' : '\n';
  }

  function seedDemo() {
    if (IS_NODE || recall('demoSeeded', false)) { return; }
    var map = demoLoad();
    DEMO_SEED.forEach(function (seed) {
      var path = DEMO_DEFAULT_DIR + '\\' + seed.name;
      map[String(path).toLowerCase()] = seed.text;
      upsertFile(path);
    });
    demoSave(map);
    // Pin the first seed so the pinned block is visible in the demo too.
    var files = getFiles();
    files.forEach(function (f) {
      if (f.name === DEMO_SEED[0].name) { f.pinned = true; }
    });
    persistFiles(files);
    store('demoSeeded', true);
  }

  // ---------------------------------------------------------------- path utils

  function cleanPathInput(raw) {
    var text = String(raw || '').trim();
    if (text.length >= 2 && text.charAt(0) === '"' && text.charAt(text.length - 1) === '"') {
      text = text.slice(1, -1).trim();
    }
    return text;
  }

  function normalizeSlashes(p) {
    var s = String(p).replace(/\//g, '\\');
    var prefix = '';
    if (s.slice(0, 2) === '\\\\') { prefix = '\\\\'; s = s.slice(2); }
    s = s.replace(/\\+/g, '\\');
    return prefix + s;
  }

  function baseName(p) {
    var s = String(p || '');
    var idx = s.lastIndexOf('\\');
    return idx >= 0 ? s.slice(idx + 1) : s;
  }

  function dirName(p) {
    var s = String(p || '');
    var idx = s.lastIndexOf('\\');
    if (idx < 0) { return ''; }
    if (idx === 2 && /^[A-Za-z]:/.test(s)) { return s.slice(0, 3); }  // C:\
    return s.slice(0, idx) || s.slice(0, idx + 1);
  }

  function extOf(name) {
    var idx = String(name || '').lastIndexOf('.');
    if (idx <= 0) { return ''; }
    return String(name).slice(idx + 1).toLowerCase();
  }

  function pathKey(p) { return String(p || '').toLowerCase(); }

  /* Relative paths resolve against the notes folder; a bare file name is
     therefore enough to open/save inside Documents\NotesMaker. */
  function resolvePath(raw) {
    var s = normalizeSlashes(cleanPathInput(raw));
    if (!s) { return s; }
    if (/^[A-Za-z]:\\/.test(s) || s.slice(0, 2) === '\\\\') { return s; }
    var drive = /^([A-Za-z]:)(.+)$/.exec(s);
    if (drive) { return drive[1] + '\\' + drive[2]; }
    if (s.charAt(0) === '\\') { s = s.slice(1); }
    return defaultDir() + '\\' + s;
  }

  /* { ok, path, name, ext } or { ok:false, error } — the only door through
     which a path enters the panel (open input, dialogs, stored recents). */
  function parseTextPath(raw) {
    var resolved = resolvePath(raw);
    if (!resolved) { return { ok: false, error: 'Enter a file path.' }; }
    if (/["\u0000-\u001f\u007f]/.test(resolved)) {
      return { ok: false, error: 'The path contains unsupported characters.' };
    }
    var path = resolved.replace(/\\+$/, '');
    var name = baseName(path);
    if (!name || name === '.' || name === '..') {
      return { ok: false, error: 'Enter a file name, not just a folder.' };
    }
    var ext = extOf(name);
    if (!hasOwn(TEXT_EXTS, ext)) {
      return { ok: false, error: 'Only plain-text files can be used here (.txt, .md, .srt, .log, .csv, .json, …).' };
    }
    return { ok: true, path: path, name: name, ext: ext };
  }

  function withTxtExtension(parsed) {
    if (parsed.ext) { return parsed; }
    return { path: parsed.path + '.txt', name: parsed.name + '.txt', ext: 'txt' };
  }

  function toLF(text) {
    return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  }

  // --------------------------------------------------------------- files store
  /*
    Entries: { path, name, pinned, openedAt }. Canonical order: pinned
    first, then most recently opened; unpinned entries are capped at
    RECENTS_MAX, pinned entries stay forever (mirrors Docs Viewer).
    normalizeFiles() runs on every read AND write and re-validates every
    path through parseTextPath(), so a hand-edited store cannot smuggle a
    binary extension or a malformed path into the panel.
  */

  function sortFiles(list) {
    return list.slice().sort(function (a, b) {
      if (a.pinned !== b.pinned) { return a.pinned ? -1 : 1; }
      return (b.openedAt || 0) - (a.openedAt || 0);
    });
  }

  function normalizeFiles(list) {
    if (!Array.isArray(list)) { return []; }
    var seen = {};
    var valid = [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (!f || typeof f !== 'object') { continue; }
      var parsed = parseTextPath(f.path);
      if (!parsed.ok) { continue; }
      var key = pathKey(parsed.path);
      if (seen[key]) { continue; }
      seen[key] = true;
      valid.push({
        path: parsed.path,
        name: parsed.name,
        pinned: !!f.pinned,
        openedAt: isFinite(f.openedAt) ? f.openedAt : 0
      });
    }
    var pinned = valid.filter(function (d) { return d.pinned; });
    var unpinned = sortFiles(valid.filter(function (d) { return !d.pinned; })).slice(0, RECENTS_MAX);
    return sortFiles(pinned.concat(unpinned));
  }

  function persistFiles(list) { store('files', normalizeFiles(list)); }

  function getFiles() { return normalizeFiles(recall('files', [])); }

  function findFile(path) {
    var key = pathKey(path);
    var list = getFiles();
    for (var i = 0; i < list.length; i++) {
      if (pathKey(list[i].path) === key) { return list[i]; }
    }
    return null;
  }

  function upsertFile(path) {
    var parsed = parseTextPath(path);
    if (!parsed.ok) { return; }
    var key = pathKey(parsed.path);
    var list = getFiles();
    var now = Date.now();
    for (var i = 0; i < list.length; i++) {
      if (pathKey(list[i].path) === key) {
        list[i].path = parsed.path;
        list[i].name = parsed.name;
        list[i].openedAt = now;
        persistFiles(list);
        return;
      }
    }
    list.push({ path: parsed.path, name: parsed.name, pinned: false, openedAt: now });
    persistFiles(list);
  }

  function togglePin(path) {
    var key = pathKey(path);
    var list = getFiles();
    for (var i = 0; i < list.length; i++) {
      if (pathKey(list[i].path) === key) { list[i].pinned = !list[i].pinned; }
    }
    persistFiles(list);
    renderHome();
  }

  /* × on a start-page row: forget the entry (the file on disk is untouched). */
  function removeFile(path) {
    var key = pathKey(path);
    var list = getFiles().filter(function (d) { return pathKey(d.path) !== key; });
    persistFiles(list);
    var last = recall('lastFile', null);
    if (last && pathKey(last) === key) { store('lastFile', null); }
    renderHome();
  }

  // -------------------------------------------------------------------- modes

  /* The bottom bar is always visible; its left/right clusters swap by
     mode: start page shows New/Open and the release button, the editor
     shows save actions, the status and Aa. */
  function setControlsMode(editorMode) {
    btnNew.classList.toggle('hidden', editorMode);
    btnOpen.classList.toggle('hidden', editorMode);
    btnSave.classList.toggle('hidden', !editorMode);
    btnSaveAs.classList.toggle('hidden', !editorMode);
    btnExternal.classList.toggle('hidden', !editorMode);
    btnAppearance.classList.toggle('hidden', !editorMode);
    btnRelease.classList.toggle('hidden', editorMode);
  }

  function showEditor() {
    toggleReleasePop(false);
    docBar.classList.remove('hidden');
    homePanel.classList.add('hidden');
    editorWrap.classList.remove('hidden');
    setControlsMode(true);
  }

  function showHome() {
    toggleAppearancePop(false);
    docBar.classList.add('hidden');
    homePanel.classList.remove('hidden');
    editorWrap.classList.add('hidden');
    setControlsMode(false);
    updateStatus();
    renderHome();
  }

  function editorVisible() {
    return !editorWrap.classList.contains('hidden');
  }

  // ------------------------------------------------------------------ doc bar

  function fileIconSvg(ext) {
    var color = hasOwn(EXT_COLORS, ext) ? EXT_COLORS[ext] : EXT_COLORS.txt;
    return '<svg viewBox="0 0 16 16" width="16" height="16">' +
      '<path fill="' + color + '" d="M3 1.5h6.2L13 5.3V14a.9.9 0 0 1-.9.9H3.9A.9.9 0 0 1 3 14V1.5z"/>' +
      '<path fill="#fff" opacity=".35" d="M9.2 1.5 13 5.3H9.2z"/>' +
      '<path stroke="#fff" stroke-width="1.1" fill="none" stroke-linecap="round" d="M5.4 8.4h5.2M5.4 10.6h5.2M5.4 6.2h2.6"/>' +
      '</svg>';
  }

  function isDirty() {
    return !!current && toLF(editor.value) !== current.savedContent;
  }

  function updateDirtyUi() {
    var dirty = isDirty();
    dirtyDot.classList.toggle('hidden', !dirty);
    btnSave.classList.toggle('dirty', dirty);
    btnSave.disabled = !current || saving || (!dirty && !!current.path);
    btnSaveAs.disabled = !current || saving;
    btnExternal.disabled = !current || !current.path;
  }

  /* Cursor over the editor's own scrollbar: Blink/CEF derives the cursor
     there from the textarea element itself (text I-beam), and ignores
     `cursor` set on the ::-webkit-scrollbar pseudo-elements. So track
     the pointer: beyond clientWidth/clientHeight is the scrollbar
     gutter — swap the element cursor to the standard arrow there, and
     restore the normal text cursor everywhere else. */
  function onEditorMouseMove(event) {
    var overBar = event.offsetX > editor.clientWidth ||
                  event.offsetY > editor.clientHeight;
    editor.style.cursor = overBar ? 'default' : '';
  }

  function updateDocBar() {
    if (!current) { return; }
    docIcon.innerHTML = fileIconSvg(current.ext);
    docTitle.textContent = current.name;
    docTitle.title = current.path || 'Not saved yet';
    updateDirtyUi();
    updateStatus();
  }

  function updateStatus() {
    if (!current) {
      docStatus.textContent = '';
      docStatus.title = '';
      docStatus.classList.add('hidden');
      return;
    }
    var value = editor.value;
    var lines = value.split('\n').length;
    docStatus.title = lines + (lines === 1 ? ' line' : ' lines') + ' · ' +
      value.length + ' characters' +
      (current.encodingKind === 'windows-1251' ? ' · Windows-1251' : '') +
      (current.encodingKind === 'utf16le' ? ' · UTF-16' : '');
    if (!appearance.showStatus) {
      docStatus.textContent = '';
      docStatus.classList.add('hidden');
      return;
    }
    docStatus.classList.remove('hidden');
    var caret = 0;
    try { caret = editor.selectionStart || 0; } catch (e) { caret = 0; }
    var before = value.slice(0, caret);
    var line = before.split('\n').length;
    var col = caret - before.lastIndexOf('\n');
    docStatus.textContent = 'Ln ' + line + ', Col ' + col + ' | ' +
      value.length + (value.length === 1 ? ' char' : ' chars');
  }

  // ----------------------------------------------------------------- opening

  function openFile(pathStr, focusEditor) {
    var parsed = parseTextPath(pathStr);
    if (!parsed.ok) { showNotice(parsed.error, true); return; }
    var seq = ++openSeq;
    backend.readText(parsed.path, function (err, data) {
      if (seq !== openSeq) { return; }   // superseded: a newer open/new/close won
      if (err) { showNotice(err.message, true); return; }
      var lfText = toLF(data.text);
      if (lfText.indexOf('\u0000') >= 0) {
        showNotice('“' + parsed.name + '” looks like binary data, not plain text.', true);
        return;
      }
      current = {
        path: parsed.path,
        name: parsed.name,
        ext: parsed.ext,
        savedContent: lfText,
        encodingKind: data.encodingKind || 'utf8',
        bom: !!data.bom,
        eol: /\r\n/.test(data.text) ? '\r\n' : '\n'
      };
      editor.value = lfText;
      showEditor();
      /* Land at the file start: assigning value leaves the caret at the
         end, and scroll offsets set while the textarea is display:none
         are discarded — so reset selection/scroll AFTER it is visible
         (and again after focus, which can restore the caret position). */
      try { editor.setSelectionRange(0, 0); } catch (e) { /* noop */ }
      try { editor.scrollTop = 0; editor.scrollLeft = 0; } catch (e) { /* noop */ }
      upsertFile(parsed.path);
      store('lastFile', parsed.path);
      hideNotice();
      updateDocBar();
      if (focusEditor) {
        editor.focus();
        try { editor.setSelectionRange(0, 0); } catch (e) { /* noop */ }
        try { editor.scrollTop = 0; editor.scrollLeft = 0; } catch (e) { /* noop */ }
      }
    });
  }

  function createUntitled() {
    openSeq++;   // a still-running read of a previous open must not win
    current = {
      path: null,
      name: UNTITLED_NAME,
      ext: 'txt',
      savedContent: '',
      encodingKind: 'utf8',
      bom: false,
      eol: defaultEol()
    };
    editor.value = '';
    store('lastFile', null);
    showEditor();
    hideNotice();
    updateDocBar();
    editor.focus();
  }

  function goHomeState() {
    openSeq++;   // a still-running read of a previous open must not win
    current = null;
    pendingAfterSave = null;
    editor.value = '';
    store('lastFile', null);
    showHome();
    hideNotice();
  }

  /* Dirty guard shared by open / new / close: `proceed` runs once the
     current buffer is safely saved or explicitly discarded. */
  function guardUnsaved(proceed, verb) {
    if (!current || !isDirty()) { proceed(); return; }
    showConfirm({
      text: '“' + current.name + '” has unsaved changes. Save before ' + verb + '?',
      primaryLabel: 'Save',
      onPrimary: function () { saveCurrent(proceed); },
      onDiscard: proceed,
      onCancel: null
    });
  }

  function requestOpenPath(pathStr, focusEditor) {
    guardUnsaved(function () { openFile(pathStr, focusEditor); }, 'opening another file');
  }

  function requestNew() {
    guardUnsaved(createUntitled, 'starting a new note');
  }

  function requestClose() {
    guardUnsaved(goHomeState, 'closing the file');
  }

  // -------------------------------------------------------------------- saving

  function saveCurrent(afterSave) {
    if (!current) { return; }
    /* A write is already in flight for this document: queue the follow-up
       action instead of racing it — the in-flight callback picks it up
       (afterSave || pendingAfterSave) once the bytes have settled. */
    if (saving) { pendingAfterSave = afterSave || pendingAfterSave; return; }
    if (!current.path) { startSaveAs(afterSave || null); return; }
    if (!isDirty()) { if (afterSave) { afterSave(); } return; }
    writeCurrentTo(current.path, afterSave || null);
  }

  function writeCurrentTo(path, afterSave) {
    if (!current) { return; }
    var parsed = parseTextPath(path);
    if (!parsed.ok) { pendingAfterSave = null; showNotice(parsed.error, true); return; }
    /* The write is bound to THIS document, but the user may close it or
       switch files while the bytes are in flight — the callback below
       must never adopt another file's identity, snapshot or queued
       follow-up. */
    var doc = current;
    var lfText = toLF(editor.value);
    saving = true;
    updateDirtyUi();
    backend.writeText(parsed.path, lfText, doc.encodingKind, doc.bom, doc.eol,
      function (err, effective) {
        saving = false;
        if (current !== doc) {
          pendingAfterSave = null;   // queued for a document that is gone
          updateDirtyUi();
          if (err) {
            showNotice('Could not save “' + parsed.name + '”: ' + err.message, true);
          } else {
            upsertFile(parsed.path);   // the bytes landed; list the file
          }
          return;
        }
        if (err) {
          pendingAfterSave = null;
          updateDirtyUi();
          showNotice('Could not save “' + parsed.name + '”: ' + err.message, true);
          return;
        }
        var wasEncoding = doc.encodingKind;
        current.path = parsed.path;
        current.name = parsed.name;
        current.ext = parsed.ext;
        if (effective) { current.encodingKind = effective; }
        if (effective === 'utf8' && wasEncoding === 'windows-1251') { current.bom = false; }
        current.savedContent = lfText;
        upsertFile(parsed.path);
        store('lastFile', parsed.path);
        updateDocBar();
        var next = afterSave || pendingAfterSave;
        pendingAfterSave = null;
        if (wasEncoding === 'windows-1251' && effective === 'utf8') {
          showNotice('Saved ' + parsed.name + ' as UTF-8 (the file was Windows-1251).', false, true);
        } else {
          showNotice('Saved ' + parsed.name, false, true);
        }
        if (next) { next(); }
      });
  }

  function suggestedSaveName() {
    if (current && current.path) { return current.name; }
    return UNTITLED_FILE;
  }

  function startSaveAs(afterSave) {
    if (!current || saving) { return; }
    pendingAfterSave = afterSave || null;
    if (IS_NODE) {
      nativeSaveDialog(suggestedSaveName(), function (result) {
        if (result === null) { showSaveAsModal(); return; }       // dialog unavailable
        if (!result) { pendingAfterSave = null; return; }          // user cancelled
        var parsed = parseTextPath(result);
        if (!parsed.ok) { pendingAfterSave = null; showNotice(parsed.error, true); return; }
        handleSaveAsTarget(withTxtExtension(parsed), afterSave || null);
      });
      return;
    }
    showSaveAsModal();
  }

  function showSaveAsModal() {
    showPathModal({
      title: 'Save as',
      applyLabel: 'Save',
      initial: defaultDir() + '\\' + suggestedSaveName(),
      hint: 'Full path of the file. A missing extension is added as .txt.',
      onApply: function (parsed) {
        handleSaveAsTarget(withTxtExtension(parsed), pendingAfterSave);
      },
      onCancel: function () { pendingAfterSave = null; }
    });
  }

  function handleSaveAsTarget(parsed, afterSave) {
    if (current && current.path && pathKey(parsed.path) === pathKey(current.path)) {
      writeCurrentTo(parsed.path, afterSave);
      return;
    }
    backend.exists(parsed.path, function (err, exists) {
      if (exists) {
        showConfirm({
          text: '“' + parsed.name + '” already exists — overwrite it?',
          primaryLabel: 'Overwrite',
          onPrimary: function () { writeCurrentTo(parsed.path, afterSave); },
          onDiscard: null,
          onCancel: function () { pendingAfterSave = null; }
        });
        return;
      }
      writeCurrentTo(parsed.path, afterSave);
    });
  }

  // ------------------------------------------------------- native host dialogs

  /* CSInterface + ExtendScript File dialogs (Premiere hosts the ExtendScript
     engine). Callback protocol: '' = user cancelled, null = unavailable or
     errored (caller falls back to the path modal), otherwise the fsName. */
  function evalScript(script, cb) {
    var cs = getCSInterface();
    if (!cs) { cb(null); return; }
    try {
      cs.evalScript(script, function (result) {
        cb(typeof result === 'string' ? result : '');
      });
    } catch (e) { cb(null); }
  }

  function escapeForScriptString(s) {
    return String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\r\n]/g, ' ');
  }

  function nativeResult(result, cb) {
    if (typeof result === 'string' && result.slice(0, 4) === 'ERR:') { cb(null); return; }
    cb(result || '');
  }

  /* Windows filter expression for the Open dialog: ONE description
     followed by every supported pattern, semicolon-separated
     ("Text files:*.txt;*.md;*.srt;…") — the dialog then shows a single
     clean "Text files (*.txt;*.md;…)" entry covering supported files
     only. (Repeating "Text files:" per extension would leak those words
     into the pattern list — seen in Premiere as a mangled entry.) */
  function textFileFilter() {
    var patterns = [];
    for (var i = 0; i < TEXT_EXT_LIST.length; i++) {
      patterns.push('*.' + TEXT_EXT_LIST[i]);
    }
    return 'Text files:' + patterns.join(';');
  }

  /* Save dialog type entry for the suggested name's extension
     (Untitled.txt defaults to *.txt). */
  function saveDialogFilter(defaultName) {
    var ext = extOf(defaultName);
    if (!ext || !hasOwn(TEXT_EXTS, ext)) { ext = 'txt'; }
    return 'Text files:*.' + ext;
  }

  function nativeOpenDialog(cb) {
    var script = '(function(){try{var f=File.openDialog("Open a text file","' +
      escapeForScriptString(textFileFilter()) + '");' +
      'if(!f||!f.fsName)return "";return f.fsName;}catch(e){return "ERR:"+e.message;}})()';
    evalScript(script, function (result) {
      if (result === null) { cb(null); return; }
      nativeResult(result, cb);
    });
  }

  function nativeSaveDialog(defaultName, cb) {
    // File.saveDialog(prompt, filter) takes a FILTER as its 2nd argument —
    // passing a file name there puts it into the dialog's "type" field
    // instead of the name field. The instance form saveDlg() is the one
    // that presets the file name: new File(name).saveDlg(prompt, filter).
    var script = '(function(){try{var f=new File("' +
      escapeForScriptString(defaultName) + '");' +
      'var r=f.saveDlg("Save as","' + escapeForScriptString(saveDialogFilter(defaultName)) + '");' +
      'if(!r||!r.fsName)return "";return r.fsName;}catch(e){return "ERR:"+e.message;}})()';
    evalScript(script, function (result) {
      if (result === null) { cb(null); return; }
      nativeResult(result, cb);
    });
  }

  function showOpenPathModal() {
    showPathModal({
      title: 'Open a text file',
      applyLabel: 'Open',
      initial: '',
      hint: 'Full path, e.g. ' + defaultDir() + '\\notes.txt',
      onApply: function (parsed) { requestOpenPath(parsed.path, true); },
      onCancel: null
    });
  }

  function browseOpen() {
    if (anyModalOpen()) { return; }
    if (!IS_NODE) { showOpenPathModal(); return; }
    nativeOpenDialog(function (result) {
      if (result === null) { showOpenPathModal(); return; }
      if (!result) { return; }
      requestOpenPath(result, true);
    });
  }

  function openInDefaultEditor() {
    if (!current || !current.path) {
      showNotice('Save the file first — an untitled note has no file to open yet.');
      return;
    }
    backend.reveal(current.path, function (err) {
      if (err) { showNotice('Could not open the file in the default editor.', true); }
    });
  }

  // -------------------------------------------------------------------- modals

  function anyModalOpen() {
    return !modalOverlay.classList.contains('hidden');
  }

  function hideModals() {
    modalOverlay.classList.add('hidden');
    modalConfirm.classList.add('hidden');
    modalPath.classList.add('hidden');
    confirmState = null;
    pathModalState = null;
    document.body.classList.remove('modal-open');
  }

  function showConfirm(options) {
    /* A sheet displacing another sheet counts as cancelling it: its
       onCancel runs (clearing any queued save flow) before the new one
       takes over. */
    if (pathModalState && pathModalState.onCancel) { pathModalState.onCancel(); }
    confirmState = options;
    pathModalState = null;
    confirmText.textContent = options.text;
    btnConfirmPrimary.textContent = options.primaryLabel || 'Save';
    btnConfirmDiscard.classList.toggle('hidden', !options.onDiscard);
    modalPath.classList.add('hidden');
    modalConfirm.classList.remove('hidden');
    modalOverlay.classList.remove('hidden');
    document.body.classList.add('modal-open');
    toggleAppearancePop(false);
    btnConfirmPrimary.focus();
  }

  function closeConfirm(action) {
    var state = confirmState;
    hideModals();
    if (!state) { return; }
    if (action === 'primary' && state.onPrimary) { state.onPrimary(); }
    else if (action === 'discard' && state.onDiscard) { state.onDiscard(); }
    else if (action === 'cancel' && state.onCancel) { state.onCancel(); }
  }

  function showPathModal(options) {
    /* Displaced confirm sheet: a sheet replacing another sheet cancels it. */
    if (confirmState && confirmState.onCancel) { confirmState.onCancel(); }
    pathModalState = options;
    confirmState = null;
    pathModalTitle.textContent = options.title || 'Open a text file';
    pathModalHint.textContent = options.hint || '';
    pathModalError.textContent = '';
    pathModalError.classList.add('hidden');
    btnPathApply.textContent = options.applyLabel || 'Open';
    pathInput.value = options.initial || '';
    modalConfirm.classList.add('hidden');
    modalPath.classList.remove('hidden');
    modalOverlay.classList.remove('hidden');
    document.body.classList.add('modal-open');
    toggleAppearancePop(false);
    pathInput.focus();
    try { pathInput.select(); } catch (e) { /* noop */ }
  }

  function closePathModal(apply) {
    var state = pathModalState;
    if (!apply) {
      hideModals();
      if (state && state.onCancel) { state.onCancel(); }
      return;
    }
    var parsed = parseTextPath(pathInput.value);
    if (!parsed.ok) {
      pathModalError.textContent = parsed.error;
      pathModalError.classList.remove('hidden');
      pathInput.focus();
      return;
    }
    hideModals();
    if (state && state.onApply) { state.onApply(parsed); }
  }

  function cancelOpenModal() {
    if (confirmState) { closeConfirm('cancel'); return; }
    if (pathModalState) { closePathModal(false); }
  }

  // --------------------------------------------------------------- home list

  function renderHome() {
    var list = getFiles();
    fileList.textContent = '';

    if (!list.length) {
      var empty = document.createElement('div');
      empty.className = 'home-empty';
      var emptyTitle = document.createElement('div');
      emptyTitle.className = 'home-empty-title';
      emptyTitle.textContent = 'Create or open a file to get started';
      empty.appendChild(emptyTitle);
      var emptySub = document.createElement('div');
      emptySub.className = 'home-empty-sub';
      emptySub.innerHTML =
        'Supports <em>plain text</em>, <em>markdown</em>, <em>subtitles</em> and other.';
      empty.appendChild(emptySub);
      fileList.appendChild(empty);
      return;
    }

    // Pinned block first, then a divider, then the rest (the list is already
    // normalized: pinned first, most recent next).
    var pinnedLeft = list.filter(function (d) { return d.pinned; }).length;
    var pinnedTotal = pinnedLeft;

    list.forEach(function (file) {
      var row = document.createElement('div');
      row.className = 'file-row';
      row.setAttribute('role', 'listitem');
      row.title = file.path;

      var icon = document.createElement('span');
      icon.className = 'row-icon';
      icon.innerHTML = fileIconSvg(extOf(file.name));
      row.appendChild(icon);

      var name = document.createElement('span');
      name.className = 'row-title';
      name.textContent = file.name;
      row.appendChild(name);

      var path = document.createElement('span');
      path.className = 'row-path';
      path.textContent = file.path;
      row.appendChild(path);

      // Row actions (Feather icons) — OVERLAY the row's right edge on
      // hover/focus and reserve no layout space (see .row-actions in the
      // CSS). × (left) removes the entry from recents (the file itself
      // is untouched), ★ toggles the pin.
      var actions = document.createElement('span');
      actions.className = 'row-actions';

      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'row-btn';
      remove.title = 'Remove from recent';
      remove.setAttribute('aria-label', remove.title);
      remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
      remove.addEventListener('click', function (event) {
        event.stopPropagation();
        removeFile(file.path);
      });
      actions.appendChild(remove);

      var pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'row-btn' + (file.pinned ? ' pinned' : '');
      pin.title = file.pinned ? 'Unpin' : 'Pin (keep at the top of the list)';
      pin.setAttribute('aria-label', pin.title);
      pin.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
      pin.addEventListener('click', function (event) {
        event.stopPropagation();
        togglePin(file.path);
      });
      actions.appendChild(pin);

      row.appendChild(actions);

      row.addEventListener('click', function () {
        requestOpenPath(file.path, true);
      });

      fileList.appendChild(row);

      if (file.pinned) {
        pinnedLeft--;
        if (pinnedLeft === 0 && pinnedTotal < list.length) {
          var divider = document.createElement('div');
          divider.className = 'file-list-divider';
          divider.setAttribute('role', 'separator');
          fileList.appendChild(divider);
        }
      }
    });
  }

  // ---------------------------------------------------------------- appearance

  /* Mirrors the Docs Viewer reading appearance: three fixed theme presets,
     one global font size, one global line spacing — plus a Mono family,
     the natural third choice for a text editor. Applied live to the
     editor area via CSS custom properties on #editor-wrap. */
  function normalizeAppearance(raw) {
    var a = (raw && typeof raw === 'object') ? raw : {};
    var fontSize = (a.fontSize === null || a.fontSize === undefined)
      ? FONT_DEFAULT
      : Math.round(Number(a.fontSize));
    if (!isFinite(fontSize)) { fontSize = FONT_DEFAULT; }
    var lineHeight = (a.lineHeight === null || a.lineHeight === undefined)
      ? LINE_DEFAULT
      : Number(a.lineHeight);
    if (!isFinite(lineHeight)) { lineHeight = LINE_DEFAULT; }
    lineHeight = Math.min(LINE_MAX, Math.max(LINE_MIN,
      Math.round(lineHeight / LINE_STEP) * LINE_STEP));
    var theme = hasOwn(EDITOR_THEMES, a.theme) ? a.theme : 'dark';
    var font = hasOwn(EDITOR_FONTS, a.font) ? a.font : 'sans';
    return {
      theme: theme,
      font: font,
      fontSize: Math.min(FONT_MAX, Math.max(FONT_MIN, fontSize)),
      lineHeight: lineHeight,
      // Bottom-bar status toggle (Aa popover): shown by default.
      showStatus: a.showStatus !== false
    };
  }

  function editorThemeColors() {
    return hasOwn(EDITOR_THEMES, appearance.theme)
      ? EDITOR_THEMES[appearance.theme] : EDITOR_THEMES.dark;
  }

  function applyAppearance() {
    var colors = editorThemeColors();
    var root = editorWrap.style;
    root.setProperty('--ed-bg', colors.bg);
    root.setProperty('--ed-fg', colors.fg);
    root.setProperty('--ed-size', appearance.fontSize + 'px');
    root.setProperty('--ed-line', String(appearance.lineHeight));
    root.setProperty('--ed-font', EDITOR_FONTS[appearance.font]);
    // The editor's own scrollbar follows the appearance theme (square thumb).
    root.setProperty('--thumb', colors.thumb);
    root.setProperty('--thumb-hover', colors.thumbHover);
    // Chrome keeps the host palette; only the editing surface changes.
    btnFontLabel.textContent = appearance.fontSize + ' px';
    renderAppearanceUi();
  }

  function setFontSize(value) {
    var next = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(value)));
    if (next === appearance.fontSize) { return; }
    appearance.fontSize = next;
    store('appearance', appearance);
    applyAppearance();
  }

  function formatLine(value) {
    return String(Math.round(value * 100) / 100);
  }

  function setLineHeight(value) {
    var next = Math.min(LINE_MAX, Math.max(LINE_MIN,
      Math.round(value / LINE_STEP) * LINE_STEP));
    if (next === appearance.lineHeight) { return; }
    appearance.lineHeight = next;
    store('appearance', appearance);
    applyAppearance();
  }

  function updateLineUi() {
    btnLineValue.textContent = formatLine(appearance.lineHeight);
    btnLineDown.disabled = appearance.lineHeight <= LINE_MIN + 0.001;
    btnLineUp.disabled = appearance.lineHeight >= LINE_MAX - 0.001;
  }

  function setEditorTheme(theme) {
    if (!hasOwn(EDITOR_THEMES, theme)) { theme = 'dark'; }
    appearance.theme = theme;
    store('appearance', appearance);
    applyAppearance();
  }

  function setEditorFont(font) {
    if (!hasOwn(EDITOR_FONTS, font)) { font = 'sans'; }
    appearance.font = font;
    store('appearance', appearance);
    applyAppearance();
  }

  function renderAppearanceUi() {
    var swatches = appearancePop.querySelectorAll('[data-theme]');
    for (var i = 0; i < swatches.length; i++) {
      swatches[i].classList.toggle('active', swatches[i].getAttribute('data-theme') === appearance.theme);
    }
    var segs = appearancePop.querySelectorAll('[data-font]');
    for (var j = 0; j < segs.length; j++) {
      segs[j].classList.toggle('active', segs[j].getAttribute('data-font') === appearance.font);
    }
    setToggleState(btnShowStatus, appearance.showStatus);
    updateLineUi();
  }

  /* Toggle buttons in the Aa popover (Word Wrap · Status Bar):
     accent-filled = on, plain = off; the label never changes. */
  function setToggleState(btn, on) {
    btn.classList.toggle('active', !!on);
  }

  function setShowStatus(on) {
    appearance.showStatus = !!on;
    store('appearance', appearance);
    renderAppearanceUi();
    updateStatus();
  }

  function toggleAppearancePop(show) {
    if (anyModalOpen() && show !== false) { return; }
    var on = (typeof show === 'boolean') ? show : appearancePop.classList.contains('hidden');
    appearancePop.classList.toggle('hidden', !on);
    btnAppearance.classList.toggle('active', on);
  }

  function applyWrap() {
    editor.setAttribute('wrap', wrap ? 'soft' : 'off');
    editorWrap.setAttribute('data-wrap', wrap ? 'soft' : 'off');
    setToggleState(btnWrap, wrap);
    btnWrap.title = wrap ? 'Word wrap on — click to scroll horizontally' : 'Word wrap off — click to wrap lines';
  }

  function setWrap(on) {
    wrap = !!on;
    store('wrap', wrap);
    applyWrap();
  }

  // ------------------------------------------------- release popover & links

  /* The footer's tag button (start page only) shows the running version
     on hover and opens the release popover on click: two plain links —
     the author's GitHub profile and the releases page. No version check,
     no network requests from the panel itself. */

  function toggleReleasePop(show) {
    if (editorVisible()) { return; }   // start page only
    var on = (typeof show === 'boolean') ? show : releasePop.classList.contains('hidden');
    releasePop.classList.toggle('hidden', !on);
    btnRelease.classList.toggle('active', on);
    if (on) { toggleAppearancePop(false); }
  }

  function openExternalUrl(url) {
    if (window.cep && window.cep.util && typeof window.cep.util.openURLInDefaultBrowser === 'function') {
      window.cep.util.openURLInDefaultBrowser(url);
    } else if (typeof window.open === 'function') {
      window.open(url, '_blank');
    } else {
      showNotice(url, true, true);
    }
  }

  function openReleases() {
    openExternalUrl(RELEASES_URL);
  }

  function openAuthor() {
    openExternalUrl(AUTHOR_URL);
  }

  // ------------------------------------------------------------------- theming

  /* One CSInterface instance for the panel's lifetime. */
  var csInterface = null;

  function getCSInterface() {
    if (!csInterface && typeof CSInterface === 'function') {
      try { csInterface = new CSInterface(); } catch (e) { /* not under CEP */ }
    }
    return csInterface;
  }

  function clamp255(value) { return Math.max(0, Math.min(255, Math.round(value))); }

  function cssColor(color) {
    return 'rgb(' + clamp255(color.red) + ',' + clamp255(color.green) + ',' + clamp255(color.blue) + ')';
  }

  function luminance(color) {
    return (0.299 * color.red + 0.587 * color.green + 0.114 * color.blue) / 255;
  }

  /* appSkinInfo panel colors may arrive as a plain RGBColor or wrapped in a
     UIColor ({type, color}); accept both. */
  function toRgb(value) {
    if (!value) { return null; }
    var c = (typeof value.red === 'number') ? value : value.color;
    return (c && typeof c.red === 'number') ? c : null;
  }

  function applyHostTheme() {
    try {
      var cs = getCSInterface();
      if (!cs) { return; }
      var hostEnv = cs.getHostEnvironment();
      if (!hostEnv || !hostEnv.appSkinInfo) { return; }
      var skin = hostEnv.appSkinInfo;
      var panel = toRgb(skin.panelBackgroundColorSRGB) || toRgb(skin.panelBackgroundColor);
      if (!panel) { return; }

      var dark = luminance(panel) < 0.5;
      var root = document.documentElement.style;

      // Uniform surfaces: page and toolbars share ONE background — the host
      // panel color. The path inputs keep their black inset and separators
      // stay at #0e0e0e — all FIXED values, independent of the host skin.
      root.setProperty('--bg', cssColor(panel));
      root.setProperty('--bg-toolbar', cssColor(panel));
      root.setProperty('--fg', dark ? '#d0d0d0' : '#2b2b2b');
      root.setProperty('--fg-dim', dark ? '#8f8f8f' : '#6e6e6e');
      root.setProperty('--overlay', dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)');
      root.setProperty('--overlay-soft', dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)');
      root.setProperty('--overlay-strong', dark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)');
      root.setProperty('--thumb', dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.25)');
      root.setProperty('--thumb-hover', dark ? 'rgba(255,255,255,0.32)' : 'rgba(0,0,0,0.40)');
    } catch (e) { /* defaults already dark */ }
  }

  // ------------------------------------------------------------------ keyboard

  function insertAtCaret(text) {
    var start = 0;
    var end = 0;
    try { start = editor.selectionStart || 0; end = editor.selectionEnd || 0; } catch (e) { /* noop */ }
    /* insertText goes through the textarea's native editing command, so
       Ctrl+Z keeps undoing across the insertion; assigning editor.value
       would reset the undo stack and wipe the history before the Tab. */
    var inserted = false;
    try { inserted = document.execCommand('insertText', false, text); } catch (e) { inserted = false; }
    if (!inserted) {
      var value = editor.value;
      editor.value = value.slice(0, start) + text + value.slice(end);
      try { editor.setSelectionRange(start + text.length, start + text.length); } catch (e2) { /* noop */ }
    }
    updateDirtyUi();
    updateStatus();
  }

  /* No keyboard shortcuts by design: Ctrl+N/O/S and friends belong to
     Premiere while the panel has focus, and hijacking them (or preventing
     their default) breaks the host. Everything is reachable from the
     toolbars. What remains is basic input behavior, not shortcuts:
     Escape dismisses the popover/modal, Tab inserts a tab in the editor. */
  function onKeyDown(event) {
    if (event.key === 'Escape') {
      if (anyModalOpen()) { cancelOpenModal(); return; }
      if (!appearancePop.classList.contains('hidden')) { toggleAppearancePop(false); return; }
      if (!releasePop.classList.contains('hidden')) { toggleReleasePop(false); return; }
    }
    if (anyModalOpen()) { return; }

    // Tab inserts a tab character instead of moving focus out of the editor.
    if (event.key === 'Tab' && event.target === editor) {
      event.preventDefault();
      insertAtCaret('\t');
    }
  }

  // ---------------------------------------------------------------------- wire up

  function init() {
    seedDemo();
    applyHostTheme();
    applyAppearance();
    applyWrap();
    showHome();

    btnRelease.title = 'Notes Maker v' + CURRENT_VERSION;

    /* Toolbar buttons are inert while a modal sheet is open: the CSS
       pointer-events rule blocks real clicks, these guards also block
       programmatic .click() and keyboard activation. (browseOpen guards
       itself; the popover toggles guard their opening.) */
    btnNew.addEventListener('click', function () { if (anyModalOpen()) { return; } requestNew(); });
    btnOpen.addEventListener('click', browseOpen);
    btnRelease.addEventListener('click', function (event) {
      event.stopPropagation();
      toggleReleasePop();
    });
    btnAuthor.addEventListener('click', openAuthor);
    btnReleases.addEventListener('click', openReleases);
    btnCloseDoc.addEventListener('click', function () { if (anyModalOpen()) { return; } requestClose(); });

    btnSave.addEventListener('click', function () { if (anyModalOpen()) { return; } saveCurrent(null); });
    btnSaveAs.addEventListener('click', function () { if (anyModalOpen()) { return; } startSaveAs(null); });
    btnExternal.addEventListener('click', function () { if (anyModalOpen()) { return; } openInDefaultEditor(); });

    btnFontIn.addEventListener('click', function () { setFontSize(appearance.fontSize + 1); });
    btnFontOut.addEventListener('click', function () { setFontSize(appearance.fontSize - 1); });
    btnFontLabel.addEventListener('click', function () { setFontSize(FONT_DEFAULT); });
    btnWrap.addEventListener('click', function () { setWrap(!wrap); });
    btnShowStatus.addEventListener('click', function () { setShowStatus(!appearance.showStatus); });

    btnLineUp.addEventListener('click', function () { setLineHeight(appearance.lineHeight + LINE_STEP); });
    btnLineDown.addEventListener('click', function () { setLineHeight(appearance.lineHeight - LINE_STEP); });
    btnLineValue.addEventListener('click', function () { setLineHeight(LINE_DEFAULT); });
    btnAppearance.addEventListener('click', function (event) {
      event.stopPropagation();
      toggleAppearancePop();
    });

    var themeBtns = appearancePop.querySelectorAll('[data-theme]');
    for (var i = 0; i < themeBtns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () { setEditorTheme(btn.getAttribute('data-theme')); });
      })(themeBtns[i]);
    }
    var fontBtns = appearancePop.querySelectorAll('[data-font]');
    for (var j = 0; j < fontBtns.length; j++) {
      (function (btn) {
        btn.addEventListener('click', function () { setEditorFont(btn.getAttribute('data-font')); });
      })(fontBtns[j]);
    }
    document.addEventListener('click', function (event) {
      if (!appearancePop.classList.contains('hidden') &&
          !appearancePop.contains(event.target) && !btnAppearance.contains(event.target)) {
        toggleAppearancePop(false);
      }
      if (!releasePop.classList.contains('hidden') &&
          !releasePop.contains(event.target) && !btnRelease.contains(event.target)) {
        toggleReleasePop(false);
      }
    });

    // Start page: no right-click (context) menu.
    homePanel.addEventListener('contextmenu', function (event) { event.preventDefault(); });

    // Editor: dirty state + caret position follow every edit and move.
    editor.addEventListener('input', function () { updateDirtyUi(); updateStatus(); });
    editor.addEventListener('mousemove', onEditorMouseMove);
    editor.addEventListener('mouseleave', function () { editor.style.cursor = ''; });
    editor.addEventListener('click', updateStatus);
    editor.addEventListener('keyup', updateStatus);
    editor.addEventListener('select', updateStatus);

    // Modals: buttons, Enter in the path field, backdrop click = cancel.
    btnConfirmPrimary.addEventListener('click', function () { closeConfirm('primary'); });
    btnConfirmDiscard.addEventListener('click', function () { closeConfirm('discard'); });
    btnConfirmCancel.addEventListener('click', function () { closeConfirm('cancel'); });
    btnPathApply.addEventListener('click', function () { closePathModal(true); });
    btnPathCancel.addEventListener('click', function () { closePathModal(false); });
    pathInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); closePathModal(true); }
    });
    modalOverlay.addEventListener('click', function (event) {
      if (event.target === modalOverlay) { cancelOpenModal(); }
    });

    document.addEventListener('keydown', onKeyDown);

    // Drag-and-drop a file onto the panel: CEF may expose file.path; when it
    // does not, tell the user to use Open (its path sheet accepts a typed
    // path). Only FILE drags are intercepted — text drags (e.g. moving a
    // selection inside the editor) keep the browser's default behavior.
    document.addEventListener('dragover', function (event) {
      var types = event.dataTransfer && event.dataTransfer.types;
      if (types && types.indexOf && types.indexOf('Files') !== -1) { event.preventDefault(); }
    });
    document.addEventListener('drop', function (event) {
      var files = event.dataTransfer && event.dataTransfer.files;
      if (!files || !files.length) { return; }   // not a file drag: default behavior
      event.preventDefault();
      var dropped = files[0];
      var droppedPath = dropped && (dropped.path || '');
      if (droppedPath) {
        requestOpenPath(droppedPath, true);
        return;
      }
      if (editorVisible()) {
        showNotice('Drag-and-drop cannot resolve this file’s path here — close the file and use Open on the start page.', true);
      } else {
        showNotice('Drag-and-drop cannot resolve this file’s path here — use Open (bottom left) instead.', true);
      }
    });

    // Re-apply host palette when Premiere's appearance changes live.
    try {
      var cs = getCSInterface();
      if (cs) { cs.addEventListener(CSInterface.THEME_COLOR_CHANGED_EVENT, applyHostTheme); }
    } catch (e) { /* event unavailable in this host */ }

    // Resume: reopen the last file, if it is still in the store.
    var lastPath = recall('lastFile', null);
    if (lastPath && findFile(lastPath)) {
      openFile(lastPath, false);
    }
  }

  init();
})();
