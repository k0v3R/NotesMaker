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
  var CURRENT_VERSION = '0.3.1';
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
     before a single byte is read. This is the validator's full allow-list;
     the Open dialogs advertise only FILTER_EXT_LIST below. */
  var TEXT_EXT_LIST = [
    'txt', 'text', 'md', 'markdown', 'log', 'srt', 'vtt', 'cue', 'ass',
    'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'ini', 'cfg', 'conf',
    'yaml', 'yml'
  ];
  var TEXT_EXTS = { '': true };
  TEXT_EXT_LIST.forEach(function (ext) { TEXT_EXTS[ext] = true; });

  /* What the Open dialogs' filters advertise — a subset of TEXT_EXT_LIST.
     Formats kept out of the filter stay fully openable: the Chromium
     picker always offers "All Files (*.*)", and drag-and-drop, recents
     and the path sheet validate against the full list above. */
  var FILTER_EXT_LIST = [
    'txt', 'text', 'md', 'markdown', 'srt'
  ];

  var RESERVED_WINDOWS_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)$/i;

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
  var filePicker = document.getElementById('file-picker');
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
       { path|null, name, ext, savedContent, encodingKind, bom, eol,
         diskStamp, saving, pendingAfterSave }
     savedContent is the LF-canonical snapshot taken at open/last save;
     the editor is dirty exactly when its (LF-canonical) text differs.
     saving/pendingAfterSave live on the document, never globally, so a
     write still in flight for an old document can never affect a newer
     one. diskStamp is the mtime/size seen at open/last save (null when
     the backend cannot report one, e.g. the demo filesystem). */
  var current = null;
  var noticeTimer = null;
  var confirmState = null;       // callbacks of the open confirm modal
  var pathModalState = null;     // callbacks of the open path modal
  var openSeq = 0;               // bumped on every open/new/close; a read that
                                 // reports after it moved is stale and dropped
  var storageWarned = false;     // localStorage failure notice shown once
  var statusTimer = null;        // debounced status refresh for large buffers
  var lastFocusedBeforeModal = null; // focus restored when a sheet closes
  var STATUS_DEBOUNCE_CHARS = 128 * 1024;

  var appearance = normalizeAppearance(recall('appearance', null));
  var wrap = recall('wrap', true) !== false;

  // ---------------------------------------------------------- localStorage

  function store(key, value) {
    try {
      window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
      return true;
    } catch (e) {
      if (!storageWarned) {
        storageWarned = true;
        try { showNotice('Settings could not be saved — local storage is unavailable.', true, true); } catch (e2) { /* panel still works */ }
      }
      return false;
    }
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
    notice.setAttribute('role', info ? 'status' : 'alert');
    notice.setAttribute('aria-live', info ? 'polite' : 'assertive');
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

  /* Runs a callback-style backend call so a synchronous throw becomes a
     normal error callback and a double callback is ignored. */
  function callBackend(start, cb) {
    var done = false;
    function once(err, a, b) {
      if (done) { return; }
      done = true;
      cb(err, a, b);
    }
    try {
      start(once);
    } catch (e) {
      once(e || new Error('Backend call failed.'));
    }
  }

  function tooBigError(path, size) {
    return fileError('TOOBIG', '“' + baseName(path) + '” is ' +
      Math.round(size / 1024 / 1024 * 10) / 10 +
      ' MB — the panel opens and saves text files up to 4 MB.');
  }

  function utf8ByteLength(text) {
    var value = String(text || '');
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(value).length;
    }
    var bytes = 0;
    for (var i = 0; i < value.length; i++) {
      var code = value.charCodeAt(i);
      if (code < 0x80) { bytes += 1; }
      else if (code < 0x800) { bytes += 2; }
      else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < value.length &&
               value.charCodeAt(i + 1) >= 0xDC00 && value.charCodeAt(i + 1) <= 0xDFFF) {
        bytes += 4;
        i++;
      } else { bytes += 3; }
    }
    return bytes;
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
      readText(path, cb)            cb(err, { text, encodingKind, bom, stamp })
      writeText(path, lfText, enc, bom, eol, cb)   cb(err, effectiveEncoding, stamp)
      statStamp(path, cb)           cb(err, { mtimeMs, size })
      exists(path, cb)              cb(err, bool)
      ensureParentDir(path, cb)     cb(err)
      reveal(path, cb)              cb(err)   open in the default editor
      defaultDir()                  notes folder suggested for new files
    Text crossing this boundary is always LF-canonical; EOL conversion and
    encoding happen inside the Node backend (and are identity in demo).
    stamp is the file's mtime/size used to detect external edits; it is
    null when the backend cannot provide one (demo filesystem).
  */

  var nodeDefaultDir = null;

  /* Save is atomic where the runtime allows it: bytes land in a unique
     sibling temp file created exclusively (wx), are fsynced to disk, and
     then renamed over the target so a crash mid-write can never truncate
     the note. When the target cannot be renamed over — Windows locks it
     (EPERM/EACCES/EBUSY) or it sits on another device (EXDEV) — the temp
     file is removed (awaited) and an in-place write runs as a fallback.
     The temp file is removed on every failure path. */
  function writeAtomic(path, buffer, effective, cb) {
    var tmp = path + '.notesmaker-' + Date.now().toString(36) + '-' +
      Math.floor(Math.random() * 0x7fffffff).toString(36) + '.tmp';
    function cleanupThen(err, done) {
      nodeFs.unlink(tmp, function () { done(err); });
    }
    nodeFs.writeFile(tmp, buffer, { flag: 'wx' }, function (tmpErr) {
      if (tmpErr) {
        var tmpMapped = mapNodeError(tmpErr, path);
        if (tmpErr.code === 'EEXIST') { cb(tmpMapped, null); return; }
        cleanupThen(tmpMapped, function (err) { cb(err, null); });
        return;
      }
      nodeFs.open(tmp, 'r+', function (openErr, fd) {
        if (openErr) { cleanupThen(mapNodeError(openErr, path), function (err) { cb(err, null); }); return; }
        nodeFs.fsync(fd, function (syncErr) {
          nodeFs.close(fd, function (closeErr) {
            var flushErr = syncErr || closeErr;
            if (flushErr) { cleanupThen(mapNodeError(flushErr, path), function (err) { cb(err, null); }); return; }
            nodeFs.rename(tmp, path, function (renameErr) {
              if (!renameErr) { cb(null, effective); return; }
              nodeFs.unlink(tmp, function () {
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
          });
        });
      });
    });
  }

  function nodeStamp(st) {
    return {
      mtimeMs: (st && typeof st.mtimeMs === 'number') ? st.mtimeMs : 0,
      size: (st && typeof st.size === 'number') ? st.size : 0
    };
  }

  var nodeBackend = {
    readText: function (path, cb) {
      nodeFs.stat(path, function (err, st) {
        if (err) { cb(mapNodeError(err, path), null); return; }
        if (!st.isFile()) { cb(fileError('EISDIR', 'That path is a folder, not a file: ' + path), null); return; }
        if (st.size > MAX_FILE_BYTES) { cb(tooBigError(path, st.size), null); return; }
        var stamp = nodeStamp(st);
        nodeFs.readFile(path, function (readErr, buf) {
          if (readErr) { cb(mapNodeError(readErr, path), null); return; }
          if (buf.length > MAX_FILE_BYTES) { cb(tooBigError(path, buf.length), null); return; }
          var decoded = decodeBytes(buf);
          cb(null, {
            text: decoded.text,
            encodingKind: decoded.encodingKind,
            bom: decoded.bom,
            stamp: stamp
          });
        });
      });
    },
    writeText: function (path, lfText, encodingKind, bom, eol, cb) {
      var self = this;
      self.ensureParentDir(path, function (dirErr) {
        if (dirErr) { cb(mapNodeError(dirErr, path), null, null); return; }
        var converted = (eol === '\r\n') ? lfText.replace(/\n/g, '\r\n') : lfText;
        var encoded = encodeText(converted, encodingKind, bom);
        if (!encoded.buffer) { cb(fileError('IO', 'Node Buffer is unavailable — cannot save.'), null, null); return; }
        if (encoded.buffer.length > MAX_FILE_BYTES) { cb(tooBigError(path, encoded.buffer.length), null, null); return; }
        writeAtomic(path, encoded.buffer, encoded.effective, function (writeErr, effective) {
          if (writeErr) { cb(writeErr, null, null); return; }
          nodeFs.stat(path, function (stErr, st) {
            cb(null, effective, (!stErr && st) ? nodeStamp(st) : null);
          });
        });
      });
    },
    statStamp: function (path, cb) {
      nodeFs.stat(path, function (err, st) {
        if (err) { cb(mapNodeError(err, path), null); return; }
        if (!st.isFile()) { cb(fileError('EISDIR', 'That path is a folder, not a file: ' + path), null); return; }
        cb(null, nodeStamp(st));
      });
    },
    exists: function (path, cb) {
      nodeFs.stat(path, function (err, st) {
        if (err) {
          if (err.code === 'ENOENT') { cb(null, false); return; }
          cb(mapNodeError(err, path), false);
          return;
        }
        cb(null, !!(st && st.isFile()));
      });
    },
    ensureParentDir: function (path, cb) {
      var dir = dirName(path);
      if (!dir || dir === path) { cb(null); return; }
      nodeFs.mkdir(dir, { recursive: true }, function (err) { cb(err || null); });
    },
    reveal: function (path, cb) {
      if (!nodeChild || typeof nodeChild.execFile !== 'function') {
        cb(fileError('IO', 'Opening the default editor is unavailable.'));
        return;
      }
      // No shell: explorer.exe receives the validated path as one argument,
      // so cmd metacharacters and %VARIABLE% expansion never apply.
      try {
        nodeChild.execFile('explorer.exe', [path], function (err) {
          if (err && typeof err.code === 'string' && err.code !== '0') {
            cb(fileError(err.code, 'Could not open the file in the default editor: ' + err.message));
            return;
          }
          cb(null);
        });
      } catch (e) {
        cb(e || fileError('IO', 'Could not open the file in the default editor.'));
      }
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
      if (utf8ByteLength(text) > MAX_FILE_BYTES) {
        cb(tooBigError(path, utf8ByteLength(text)), null);
        return;
      }
      cb(null, { text: text, encodingKind: 'utf8', bom: false, stamp: null });
    },
    writeText: function (path, lfText, encodingKind, bom, eol, cb) {
      if (utf8ByteLength(lfText) > MAX_FILE_BYTES) {
        cb(tooBigError(path, utf8ByteLength(lfText)), null, null);
        return;
      }
      var map = demoLoad();
      map[String(path).toLowerCase()] = lfText;
      demoSave(map);
      cb(null, 'utf8', null);
    },
    statStamp: function (path, cb) { cb(null, null); },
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

  /* Windows-shaped validation shared by every path that enters the panel:
     drive-relative slashes are already normalised by resolvePath(). */
  function pathShapeError(path) {
    if (/["<>|?*\u0000-\u001f\u007f]/.test(path)) {
      return 'The path contains unsupported characters.';
    }
    if (path.slice(0, 2) === '\\\\' &&
        (path.charAt(2) === '?' || path.charAt(2) === '.')) {
      return 'Device-namespace paths (\\\\?\\ and \\\\.\\) are not allowed.';
    }
    var body = path;
    if (/^[A-Za-z]:\\/.test(path)) {
      body = path.slice(3);
    } else if (path.slice(0, 2) === '\\\\') {
      body = path.slice(2);
    }
    if (body.indexOf(':') !== -1) {
      return 'Colons are only allowed after the drive letter — alternate data streams are not supported.';
    }
    var segments = body.split('\\');
    for (var i = 0; i < segments.length; i++) {
      var seg = segments[i];
      if (!seg || seg === '.' || seg === '..') { continue; }
      var last = seg.charAt(seg.length - 1);
      if (last === '.' || last === ' ') {
        return 'File and folder names cannot end with a dot or a space.';
      }
      var base = seg.split('.')[0];
      if (RESERVED_WINDOWS_NAME.test(base)) {
        return 'Reserved Windows device names (CON, NUL, COM1, …) cannot be used.';
      }
    }
    return '';
  }

  /* { ok, path, name, ext } or { ok:false, error } — the only door through
     which a path enters the panel (open input, dialogs, stored recents). */
  function parseTextPath(raw) {
    var resolved = resolvePath(raw);
    if (!resolved) { return { ok: false, error: 'Enter a file path.' }; }
    var path = resolved.replace(/\\+$/, '');
    var shapeError = pathShapeError(path);
    if (shapeError) { return { ok: false, error: shapeError }; }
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
    if (!current) { return false; }
    var value = editor.value;
    // Fast path: differing lengths can never be equal snapshots. A textarea
    // normalises CR/CRLF to LF on value assignment and input, so both sides
    // are LF-canonical here (covered by the browser test suite).
    if (value.length !== current.savedContent.length) { return true; }
    return value !== current.savedContent;
  }

  function updateDirtyUi() {
    var dirty = isDirty();
    var busy = !!(current && current.saving);
    dirtyDot.classList.toggle('hidden', !dirty);
    btnSave.classList.toggle('dirty', dirty);
    btnSave.disabled = !current || busy || (!dirty && !!current.path);
    btnSaveAs.disabled = !current || busy;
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

  /* The status line (line/column + tooltip totals) is O(file) because of
     the split; small buffers refresh immediately, large ones debounce. */
  function scheduleStatusUpdate() {
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
    if (!current || editor.value.length <= STATUS_DEBOUNCE_CHARS) {
      updateStatus();
      return;
    }
    statusTimer = setTimeout(function () {
      statusTimer = null;
      updateStatus();
    }, 80);
  }

  // ----------------------------------------------------------------- opening

  function openFile(pathStr, focusEditor) {
    var parsed = parseTextPath(pathStr);
    if (!parsed.ok) { showNotice(parsed.error, true); return; }
    var seq = ++openSeq;
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
    var slowNotice = setTimeout(function () {
      if (seq === openSeq) { showNotice('Opening “' + parsed.name + '”…', false, true); }
    }, 200);
    callBackend(function (cb) {
      backend.readText(parsed.path, cb);
    }, function (err, data) {
      clearTimeout(slowNotice);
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
        eol: /\r\n/.test(data.text) ? '\r\n' : '\n',
        diskStamp: data.stamp || null,
        saving: false,
        pendingAfterSave: null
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
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
    current = {
      path: null,
      name: UNTITLED_NAME,
      ext: 'txt',
      savedContent: '',
      encodingKind: 'utf8',
      bom: false,
      eol: defaultEol(),
      diskStamp: null,
      saving: false,
      pendingAfterSave: null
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
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
    current = null;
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
    /* A write is already in flight for THIS document: queue the follow-up
       action instead of racing it — the in-flight callback picks it up
       once the bytes have settled. Other documents are independent. */
    if (current.saving) {
      if (afterSave) { current.pendingAfterSave = afterSave; }
      return;
    }
    if (!current.path) { startSaveAs(afterSave || null); return; }
    if (!isDirty()) { if (afterSave) { afterSave(); } return; }
    writeCurrentTo(current.path, afterSave || null);
  }

  function sameStamp(a, b) {
    return !!a && !!b && a.size === b.size && a.mtimeMs === b.mtimeMs;
  }

  function writeCurrentTo(path, afterSave) {
    if (!current) { return; }
    var parsed = parseTextPath(path);
    if (!parsed.ok) { current.pendingAfterSave = null; showNotice(parsed.error, true); return; }
    /* The write is bound to THIS document, but the user may close it or
       switch files while the bytes are in flight — the callback below
       must never adopt another file's identity, snapshot or queued
       follow-up. */
    var doc = current;
    if (doc.saving) {
      if (afterSave) { doc.pendingAfterSave = afterSave; }
      return;
    }
    doc.pendingAfterSave = afterSave || null;
    var samePath = !!doc.path && pathKey(parsed.path) === pathKey(doc.path);
    if (!samePath || !doc.diskStamp || typeof backend.statStamp !== 'function') {
      performWrite(doc, parsed, afterSave || null);
      return;
    }
    /* Before overwriting an existing file, verify it still matches the
       version we opened/last saved. A mismatch (or deletion) raises a
       conflict sheet instead of silently clobbering external edits. */
    doc.saving = true;
    updateDirtyUi();
    callBackend(function (cb) {
      backend.statStamp(parsed.path, cb);
    }, function (err, stamp) {
      if (current !== doc) {
        doc.saving = false;
        doc.pendingAfterSave = null;
        updateDirtyUi();
        return;
      }
      if (err && err.code !== 'ENOENT') {
        doc.saving = false;
        doc.pendingAfterSave = null;
        updateDirtyUi();
        showNotice('Could not save “' + parsed.name + '”: ' + err.message, true);
        return;
      }
      doc.saving = false;
      if (err && err.code === 'ENOENT') {
        showWriteConflict(doc, parsed, doc.pendingAfterSave, true);
        return;
      }
      if (!sameStamp(doc.diskStamp, stamp)) {
        showWriteConflict(doc, parsed, doc.pendingAfterSave, false);
        return;
      }
      performWrite(doc, parsed, doc.pendingAfterSave);
    });
  }

  function showWriteConflict(doc, parsed, afterSave, deleted) {
    doc.saving = false;
    updateDirtyUi();
    showConfirm({
      text: deleted
        ? '“' + parsed.name + '” was deleted from disk while you were editing. Save anyway and recreate it?'
        : '“' + parsed.name + '” changed on disk since it was opened. Overwrite it with your version?',
      primaryLabel: 'Overwrite',
      onPrimary: function () {
        if (current !== doc) { return; }
        performWrite(doc, parsed, doc.pendingAfterSave || afterSave);
      },
      onDiscard: deleted ? null : function () {
        doc.pendingAfterSave = null;
        openFile(parsed.path, false);
      },
      discardLabel: 'Reload from disk',
      onCancel: function () { doc.pendingAfterSave = null; }
    });
  }

  function performWrite(doc, parsed, afterSave) {
    if (current !== doc) { return; }
    var lfText = toLF(editor.value);
    doc.saving = true;
    updateDirtyUi();
    callBackend(function (cb) {
      backend.writeText(parsed.path, lfText, doc.encodingKind, doc.bom, doc.eol, cb);
    }, function (err, effective, stamp) {
      doc.saving = false;
      if (current !== doc) {
        doc.pendingAfterSave = null;
        updateDirtyUi();
        if (err) {
          showNotice('Could not save “' + parsed.name + '”: ' + err.message, true);
        } else {
          upsertFile(parsed.path);   // the bytes landed; list the file
        }
        return;
      }
      if (err) {
        doc.pendingAfterSave = null;
        updateDirtyUi();
        showNotice('Could not save “' + parsed.name + '”: ' + err.message, true);
        return;
      }
      var wasEncoding = doc.encodingKind;
      doc.path = parsed.path;
      doc.name = parsed.name;
      doc.ext = parsed.ext;
      if (effective) { doc.encodingKind = effective; }
      if (effective === 'utf8' && wasEncoding === 'windows-1251') { doc.bom = false; }
      doc.diskStamp = stamp || null;
      doc.savedContent = lfText;
      upsertFile(parsed.path);
      store('lastFile', parsed.path);
      updateDocBar();
      var next = afterSave || doc.pendingAfterSave;
      doc.pendingAfterSave = null;
      if (wasEncoding === 'windows-1251' && effective === 'utf8') {
        showNotice('Saved ' + parsed.name + ' as UTF-8 (the file was Windows-1251).', false, true);
      } else {
        showNotice('Saved ' + parsed.name, false, true);
      }
      if (next) {
        if (toLF(editor.value) !== lfText) {
          // The buffer changed while the write was in flight: save the
          // newer text first, then run the queued action on that result.
          writeCurrentTo(doc.path, next);
        } else {
          next();
        }
      }
    });
  }

  function suggestedSaveName() {
    if (current && current.path) { return current.name; }
    return UNTITLED_FILE;
  }

  function startSaveAs(afterSave) {
    if (!current) { return; }
    var doc = current;
    if (doc.saving) {
      if (afterSave) { doc.pendingAfterSave = afterSave; }
      return;
    }
    doc.pendingAfterSave = afterSave || null;
    if (IS_NODE) {
      nativeSaveDialog(suggestedSaveName(), function (result) {
        if (current !== doc) { return; }
        if (result === null) { showSaveAsModal(); return; }       // dialog unavailable
        if (!result) { doc.pendingAfterSave = null; return; }      // user cancelled
        var parsed = parseTextPath(result);
        if (!parsed.ok) { doc.pendingAfterSave = null; showNotice(parsed.error, true); return; }
        handleSaveAsTarget(withTxtExtension(parsed), doc.pendingAfterSave);
      });
      return;
    }
    showSaveAsModal();
  }

  function showSaveAsModal() {
    var doc = current;
    if (!doc) { return; }
    showPathModal({
      title: 'Save as',
      applyLabel: 'Save',
      initial: defaultDir() + '\\' + suggestedSaveName(),
      hint: 'Full path of the file. A missing extension is added as .txt.',
      onApply: function (parsed) {
        if (current !== doc) { return; }
        handleSaveAsTarget(withTxtExtension(parsed), doc.pendingAfterSave);
      },
      onCancel: function () { doc.pendingAfterSave = null; }
    });
  }

  function handleSaveAsTarget(parsed, afterSave) {
    if (current && current.path && pathKey(parsed.path) === pathKey(current.path)) {
      writeCurrentTo(parsed.path, afterSave);
      return;
    }
    var doc = current;
    callBackend(function (cb) {
      backend.exists(parsed.path, cb);
    }, function (err, exists) {
      if (current !== doc) { return; }
      if (err) {
        if (doc) { doc.pendingAfterSave = null; }
        updateDirtyUi();
        showNotice('Could not check whether “' + parsed.name + '” exists: ' + err.message, true);
        return;
      }
      if (exists) {
        showConfirm({
          text: '“' + parsed.name + '” already exists — overwrite it?',
          primaryLabel: 'Overwrite',
          onPrimary: function () {
            if (current !== doc) { return; }
            writeCurrentTo(parsed.path, afterSave);
          },
          onDiscard: null,
          onCancel: function () { if (doc) { doc.pendingAfterSave = null; } }
        });
        return;
      }
      writeCurrentTo(parsed.path, afterSave);
    });
  }

  // ------------------------------------------------------- native host dialogs

  /* Open goes through Chromium's own file picker (the hidden
     <input type="file"> in the toolbar): on Windows the CEP open dialog
     (window.cep.fs.showOpenDialogEx) renders the legacy Win32 window while
     the save dialog is modern, so the picker is what gives Open the same
     modern OS dialog Save-as shows. The chosen file's absolute path comes
     from CEP's File.path patch — the same property drag-and-drop relies
     on; a runtime without it is detected on the first pick and every later
     Open goes straight to the CEP dialog (pickerNoPath). The picker is
     owned by the panel's own window, so it always sits above the host,
     but unlike the CEP dialogs it is asynchronous: pickerOpen keeps a
     second click from starting a second dialog, and the window focus
     event ends a pick dismissed without a choice (cancel fires no change).

     The CEP dialogs (window.cep.fs) remain for Save-as and as Open's
     fallback, rather than ExtendScript File dialogs. The ExtendScript
     dialogs belong to the host's main window, which Premiere sometimes
     leaves under itself, and they ride an async evalScript bridge — every
     extra click queued one more dialog in the host's ExtendScript engine,
     the dialogs then popping up one by one as each closed. The CEP
     dialogs belong to the panel's own window (always above the host) and
     are synchronous: while one is open no panel code runs, so a second
     click cannot even be delivered.
     Callback protocol everywhere below: '' = user cancelled, null =
     unavailable or errored (caller falls back), otherwise the path. */

  var pickerOpen = false;     // a Chromium picker is up: browseOpen no-ops
  var openPickerCb = null;   // who gets the pick result (cb protocol above)
  var pickerNoPath = false;  // runtime exposes no File.path: skip the picker

  function openPicker(cb) {
    openPickerCb = cb;
    filePicker.value = '';    // re-picking the same file must still fire change
    pickerOpen = true;
    filePicker.click();
  }

  function onPickerChange() {
    pickerOpen = false;
    var cb = openPickerCb;
    openPickerCb = null;
    if (!cb) { return; }                   // stale change, no open pending
    var picked = filePicker.files && filePicker.files[0];
    if (!picked) { cb(''); return; }       // nothing chosen: same as cancel
    var path = (typeof picked.path === 'string' && picked.path) ? picked.path : null;
    if (path === null) {
      /* Remember before reporting, so exactly one broken pick ever
         reaches the user. */
      pickerNoPath = true;
      showNotice('This Premiere build does not report picked file paths — using the built-in dialog instead.');
    }
    cb(path);                              // null = no path support: caller falls back
  }

  function nativeResult(r, cb) {
    var fs = window.cep && window.cep.fs;
    if (!fs || !r || r.err !== fs.NO_ERROR) { cb(null); return; }
    var data = Array.isArray(r.data) ? r.data[0] : r.data;
    cb(data ? String(data) : '');
  }

  function safeNativeSaveName(defaultName) {
    var name = baseName(String(defaultName || UNTITLED_FILE));
    var parsed = parseTextPath(defaultDir() + '\\' + name);
    return (parsed.ok && parsed.name) ? parsed.name : UNTITLED_FILE;
  }

  /* showOpenDialogEx's 6th argument (friendlyFilePrefix, Windows-only) is
     the whole string the dialog shows as the filter entry; without it
     Windows glues the raw patterns into one long run-on line. Commas keep
     it readable; FILTER_EXT_LIST (what the filter actually matches) stays
     the single source of truth for the advertised set. */
  function textFilterLabel() {
    return 'Text files (' + FILTER_EXT_LIST.map(function (ext) { return '*.' + ext; }).join(', ') + ')';
  }

  function nativeOpenDialog(cb) {
    var fs = window.cep && window.cep.fs;
    if (!fs || typeof fs.showOpenDialogEx !== 'function') { cb(null); return; }
    try {
      var r = fs.showOpenDialogEx(false, false, 'Open a text file', '', FILTER_EXT_LIST.slice(), textFilterLabel());
      nativeResult(r, cb);
    } catch (e) { cb(null); return; }
  }

  function nativeSaveDialog(defaultName, cb) {
    var fs = window.cep && window.cep.fs;
    if (!fs || typeof fs.showSaveDialogEx !== 'function') { cb(null); return; }
    var safeName = safeNativeSaveName(defaultName);
    var ext = extOf(safeName);
    if (!ext || !hasOwn(TEXT_EXTS, ext)) { ext = 'txt'; }  // Untitled.txt defaults to *.txt
    try {
      var r = fs.showSaveDialogEx('Save as', '', [ext], safeName);
      nativeResult(r, cb);
    } catch (e) { cb(null); return; }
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

  /* Result of the CEP open dialog: '' = cancelled (silent), null =
     unavailable (path sheet), otherwise the path. Shared by the picker's
     fallback and the pickerNoPath route. */
  function cepOpenResult(result) {
    if (result === null) { showOpenPathModal(); return; }
    if (result) { requestOpenPath(result, true); }
  }

  function browseOpen() {
    if (anyModalOpen() || pickerOpen) { return; }
    if (!IS_NODE) { showOpenPathModal(); return; }
    if (pickerNoPath || !filePicker) { nativeOpenDialog(cepOpenResult); return; }
    openPicker(function (result) {
      if (result === null) { nativeOpenDialog(cepOpenResult); return; }  // no File.path: legacy dialog
      if (result) { requestOpenPath(result, true); }
    });
  }

  function openInDefaultEditor() {
    if (!current || !current.path) {
      showNotice('Save the file first — an untitled note has no file to open yet.');
      return;
    }
    var path = current.path;
    callBackend(function (cb) {
      backend.reveal(path, cb);
    }, function (err) {
      if (err) { showNotice('Could not open the file in the default editor.', true); }
    });
  }

  // -------------------------------------------------------------------- modals

  function anyModalOpen() {
    return !modalOverlay.classList.contains('hidden');
  }

  function modalCard() {
    if (!modalConfirm.classList.contains('hidden')) { return modalConfirm; }
    if (!modalPath.classList.contains('hidden')) { return modalPath; }
    return null;
  }

  function focusableIn(root) {
    var nodes = root.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])');
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].offsetParent !== null) { out.push(nodes[i]); }
    }
    return out;
  }

  function trapModalTab(event) {
    var card = modalCard();
    if (!card) { return; }
    var list = focusableIn(card);
    if (!list.length) {
      event.preventDefault();
      try { card.focus(); } catch (e) { /* noop */ }
      return;
    }
    var first = list[0];
    var last = list[list.length - 1];
    var active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !card.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !card.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  function rememberFocusBeforeModal() {
    if (!anyModalOpen()) { lastFocusedBeforeModal = document.activeElement; }
  }

  function hideModals() {
    var hadOpen = anyModalOpen();
    modalOverlay.classList.add('hidden');
    modalConfirm.classList.add('hidden');
    modalPath.classList.add('hidden');
    confirmState = null;
    pathModalState = null;
    document.body.classList.remove('modal-open');
    var restore = lastFocusedBeforeModal;
    lastFocusedBeforeModal = null;
    if (hadOpen && restore && typeof restore.focus === 'function' &&
        restore !== document.body &&
        (restore === document.documentElement || document.documentElement.contains(restore))) {
      try { restore.focus(); } catch (e) { /* noop */ }
    }
  }

  function showConfirm(options) {
    /* A sheet displacing another sheet counts as cancelling it: its
       onCancel runs (clearing any queued save flow) before the new one
       takes over. */
    rememberFocusBeforeModal();
    if (pathModalState && pathModalState.onCancel) { pathModalState.onCancel(); }
    confirmState = options;
    pathModalState = null;
    confirmText.textContent = options.text;
    btnConfirmPrimary.textContent = options.primaryLabel || 'Save';
    btnConfirmDiscard.textContent = options.discardLabel || 'Discard';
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
    rememberFocusBeforeModal();
    if (confirmState && confirmState.onCancel) { confirmState.onCancel(); }
    pathModalState = options;
    confirmState = null;
    pathModalTitle.textContent = options.title || 'Open a text file';
    pathModalHint.textContent = options.hint || '';
    pathModalError.textContent = '';
    pathModalError.classList.add('hidden');
    pathInput.setAttribute('aria-invalid', 'false');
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
      pathInput.setAttribute('aria-invalid', 'true');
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
      row.setAttribute('tabindex', '0');
      row.setAttribute('aria-label', file.name + ' — ' + file.path);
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
      pin.setAttribute('aria-pressed', file.pinned ? 'true' : 'false');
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
      row.addEventListener('keydown', function (event) {
        if (event.target !== row) { return; }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          requestOpenPath(file.path, true);
        }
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
      var themeOn = swatches[i].getAttribute('data-theme') === appearance.theme;
      swatches[i].classList.toggle('active', themeOn);
      swatches[i].setAttribute('aria-pressed', themeOn ? 'true' : 'false');
    }
    var segs = appearancePop.querySelectorAll('[data-font]');
    for (var j = 0; j < segs.length; j++) {
      var fontOn = segs[j].getAttribute('data-font') === appearance.font;
      segs[j].classList.toggle('active', fontOn);
      segs[j].setAttribute('aria-pressed', fontOn ? 'true' : 'false');
    }
    setToggleState(btnShowStatus, appearance.showStatus);
    updateLineUi();
  }

  /* Toggle buttons in the Aa popover (Word Wrap · Status Bar):
     accent-filled = on, plain = off; the label never changes. */
  function setToggleState(btn, on) {
    btn.classList.toggle('active', !!on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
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
    btnAppearance.setAttribute('aria-expanded', on ? 'true' : 'false');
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
    btnRelease.setAttribute('aria-expanded', on ? 'true' : 'false');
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
      root.setProperty('--fg-dim', dark ? '#8f8f8f' : '#5a5a5a');
      root.setProperty('--danger', dark ? '#e5804b' : '#9a3d0c');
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
    scheduleStatusUpdate();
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
    if (anyModalOpen()) {
      if (event.key === 'Tab') { trapModalTab(event); }
      return;
    }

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

    /* The Chromium picker behind Open: accept advertises FILTER_EXT_LIST —
       the same curated subset the CEP dialog's filter shows. Chromium
       labels the combined entry "Custom Files" itself (a built-in string
       when accept holds several extensions); removed formats stay
       pickable through the dialog's own "All Files (*.*)" entry. */
    filePicker.accept = FILTER_EXT_LIST.map(function (ext) { return '.' + ext; }).join(',');
    filePicker.addEventListener('change', onPickerChange);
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
    editor.addEventListener('input', function () { updateDirtyUi(); scheduleStatusUpdate(); });
    editor.addEventListener('mousemove', onEditorMouseMove);
    editor.addEventListener('mouseleave', function () { editor.style.cursor = ''; });
    editor.addEventListener('click', scheduleStatusUpdate);
    editor.addEventListener('keyup', scheduleStatusUpdate);
    editor.addEventListener('select', scheduleStatusUpdate);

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
    // File drops are ignored while a modal sheet is open.
    document.addEventListener('dragover', function (event) {
      var types = event.dataTransfer && event.dataTransfer.types;
      if (types && types.indexOf && types.indexOf('Files') !== -1) {
        event.preventDefault();
        if (anyModalOpen() && event.dataTransfer) { event.dataTransfer.dropEffect = 'none'; }
      }
    });
    document.addEventListener('drop', function (event) {
      var files = event.dataTransfer && event.dataTransfer.files;
      if (!files || !files.length) { return; }   // not a file drag: default behavior
      event.preventDefault();
      if (anyModalOpen()) { return; }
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

    /* Dismissing the OS picker without a choice fires no change event;
       regaining window focus ends that pick. A late change carrying a
       completed choice is still honored (onPickerChange reads it). */
    window.addEventListener('focus', function () { pickerOpen = false; });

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
