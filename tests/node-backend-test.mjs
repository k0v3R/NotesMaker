/*
  Node-backend test: serves com.notesmaker/ and injects a cep_node shim
  (callback-style fake fs over a Map, Buffer/TextEncoder helpers) BEFORE
  the panel loads, so the real Node backend branch runs end-to-end in a
  dev browser: encodings (UTF-8 BOM, Windows-1251, UTF-16LE), EOL
  round-trips, size/binary/folder rejections, save-as fallbacks and the
  overwrite confirmation. Needs Node >= 22 (global WebSocket) and Edge or
  Chrome installed
  (override with NOTESMAKER_BROWSER=/path/to/browser). Run:
    node tests\node-backend-test.mjs
*/
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = path.join(ROOT, 'com.notesmaker');
const BROWSER_CANDIDATES = [
  process.env.NOTESMAKER_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].filter(Boolean);
const BROWSER = BROWSER_CANDIDATES.find(p => fs.existsSync(p));
if (!BROWSER) {
  console.error('No Edge/Chrome found. Set NOTESMAKER_BROWSER to the executable path.');
  process.exit(2);
}
// Ports are overridable: a live panel's CEPHtmlEngine can occupy the
// defaults (run e.g. NOTESMAKER_TEST_PORT=8090 node tests/node-backend-test.mjs).
const PORT = Number(process.env.NOTESMAKER_TEST_PORT) || 8098;
const CDP = Number(process.env.NOTESMAKER_TEST_CDP) || 9334;
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const fp = path.join(EXT, p === '/' ? 'index.html' : p);
  if (!fp.startsWith(EXT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'text/plain' });
  fs.createReadStream(fp).pipe(res);
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
const profile = path.join(os.tmpdir(), 'cn-edge-profile-node-' + process.pid + '-' + Date.now());
fs.rmSync(profile, { recursive: true, force: true });
const edge = spawn(BROWSER,
  ['--headless', '--disable-gpu', '--remote-debugging-port=' + CDP, '--user-data-dir=' + profile, '--window-size=420,560', 'about:blank'],
  { stdio: 'ignore' });
function stopBrowser() {
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
      const profileName = path.basename(profile);
      spawnSync('powershell', ['-NoProfile', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -like '*" + profileName + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
      ], { stdio: 'ignore' });
    } else {
      edge.kill('SIGKILL');
    }
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch (e) { /* best effort */ }
  } catch (e) { /* best effort */ }
}

let passed = 0, failed = 0;
const check = (n, c, x) => { if (c) { passed++; console.log('  ok  ' + n); } else { failed++; console.log('FAIL  ' + n + ' :: ' + JSON.stringify(x)); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function openViaPathModal(p) {
  await ev(`document.getElementById('btn-open').click()`);
  /* A plain browser is a runtime without File.path, so feed the picker a
     pathless file once: the panel latches onto the CEP-dialog route
     (pickerNoPath) and, with window.cep absent, that route falls straight
     through to the path sheet this helper types into. Later calls find
     files already set, skip this, and reach the sheet synchronously. */
  await ev(`(() => {
    const inp = document.getElementById('file-picker');
    if (inp.files && inp.files.length === 0) {
      const dt = new DataTransfer();
      dt.items.add(new File([''], 'prime.txt'));
      inp.files = dt.files;
      inp.dispatchEvent(new Event('change'));
    }
  })()`);
  await sleep(150);
  await ev(`(() => { document.getElementById('path-input').value = ${JSON.stringify(p)}; })()`);
  await ev(`document.getElementById('btn-path-apply').click()`);
  await sleep(300);
}

/* Simulates the user choosing a file in the Chromium picker. The page's
   File objects carry no .path unless the test installs a getter on
   File.prototype — which is exactly the two runtime flavors under test. */
async function pickPickerFile(name) {
  await ev(`(() => {
    const inp = document.getElementById('file-picker');
    const dt = new DataTransfer();
    dt.items.add(new File([''], ${JSON.stringify(name)}));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change'));
  })()`);
}
let ws, seq = 0; const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
}
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('eval failed: ' + expr.slice(0, 100) + ' :: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result && r.result.value;
}

const SHIM = `
(function () {
  var store = new Map();   // lower path -> Uint8Array
  var dirs = new Set();
  var mtimes = new Map();  // lower path -> mtimeMs
  var fds = new Map();
  var nextFd = 1;
  window.__fs = store; window.__dirs = dirs;
  window.__execCmd = ''; window.__execFile = ''; window.__execArgs = null;
  window.__events = []; window.__fsyncCount = 0; window.__openCount = 0;
  window.__failStat = null;    // error code to fail fs.stat with
  window.__failRename = null;  // error code to fail fs.rename with
  window.__throwWrite = false; // throw synchronously from fs.writeFile
  window.__delayRead = 0;      // ms to delay fs.readFile
  window.__delayRename = 0;    // ms to delay fs.rename
  window.__delayUnlink = 0;    // ms to delay fs.unlink
  window.__statSizeOverride = {}; // lower path -> size reported by stat
  window.__clock = 1000;
  function nextMtime() { window.__clock += 1; return window.__clock; }
  function key(p) { return String(p).toLowerCase(); }
  function enoent() { var e = new Error('ENOENT'); e.code = 'ENOENT'; return e; }
  function errCode(code) { var e = new Error(code); e.code = code; return e; }
  function enc16(s) { var b = new Uint8Array(s.length * 2); for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); b[i*2] = c & 255; b[i*2+1] = c >> 8; } return b; }
  function setBytes(p, bytes) {
    var k = key(p);
    store.set(k, bytes);
    mtimes.set(k, nextMtime());
  }
  function FakeBuffer() {}
  FakeBuffer.from = function (input, enc) {
    if (Array.isArray(input)) return Uint8Array.from(input);
    if (input instanceof Uint8Array) return Uint8Array.from(input);
    if (typeof input === 'string') {
      if (enc === 'utf16le') return enc16(input);
      return new TextEncoder().encode(input);
    }
    return new Uint8Array(0);
  };
  FakeBuffer.concat = function (list) {
    var n = 0; list.forEach(function (b) { n += b.length; });
    var out = new Uint8Array(n), o = 0;
    list.forEach(function (b) { out.set(b, o); o += b.length; });
    return out;
  };
  var fsMod = {
    stat: function (p, cb) {
      if (window.__failStat) { cb(errCode(window.__failStat)); return; }
      var k = key(p);
      if (dirs.has(k)) { cb(null, { isFile: function () { return false; }, isDirectory: function () { return true; }, size: 0, mtimeMs: mtimes.get(k) || 0 }); return; }
      if (store.has(k)) {
        var size = Object.prototype.hasOwnProperty.call(window.__statSizeOverride, k) ? window.__statSizeOverride[k] : store.get(k).length;
        cb(null, { isFile: function () { return true; }, size: size, mtimeMs: mtimes.get(k) || 0 });
        return;
      }
      cb(enoent());
    },
    readFile: function (p, cb) {
      var k = key(p);
      function run() {
        if (store.has(k)) { cb(null, Uint8Array.from(store.get(k))); return; }
        cb(enoent());
      }
      if (window.__delayRead) { setTimeout(run, window.__delayRead); return; }
      run();
    },
    writeFile: function (p, buf, opts, cb) {
      if (typeof opts === 'function') { cb = opts; opts = null; }
      if (window.__throwWrite) { throw new Error('sync boom'); }
      var k = key(p);
      if (opts && opts.flag === 'wx' && store.has(k)) { cb(errCode('EEXIST')); return; }
      setBytes(p, Uint8Array.from(buf));
      window.__events.push('write:' + (/\\.tmp$/.test(k) ? 'tmp' : 'target'));
      cb(null);
    },
    open: function (p, flags, cb) {
      var k = key(p);
      window.__openCount += 1;
      if (!store.has(k)) { cb(enoent()); return; }
      var fd = nextFd++;
      fds.set(fd, k);
      window.__events.push('open');
      cb(null, fd);
    },
    fsync: function (fd, cb) {
      window.__fsyncCount += 1;
      window.__events.push('fsync');
      if (!fds.has(fd)) { cb(errCode('EBADF')); return; }
      cb(null);
    },
    close: function (fd, cb) {
      fds.delete(fd);
      window.__events.push('close');
      cb(null);
    },
    rename: function (from, to, cb) {
      function run() {
        if (window.__failRename) { cb(errCode(window.__failRename)); return; }
        if (!store.has(key(from))) { cb(enoent()); return; }
        store.set(key(to), store.get(key(from)));
        mtimes.set(key(to), mtimes.get(key(from)) || nextMtime());
        store.delete(key(from));
        mtimes.delete(key(from));
        window.__events.push('rename');
        cb(null);
      }
      if (window.__delayRename) { setTimeout(run, window.__delayRename); return; }
      run();
    },
    unlink: function (p, cb) {
      function run() {
        store.delete(key(p));
        mtimes.delete(key(p));
        window.__events.push('unlink');
        cb(null);
      }
      if (window.__delayUnlink) { setTimeout(run, window.__delayUnlink); return; }
      run();
    },
    mkdir: function (p, opts, cb) {
      var parts = String(p).split('\\\\'); var cur = '';
      parts.forEach(function (part, i) { cur = i === 0 ? part : cur + '\\\\' + part; if (i > 0) dirs.add(key(cur)); });
      cb(null);
    }
  };
  var pathMod = {
    join: function () {
      var parts = Array.prototype.slice.call(arguments).join('\\\\');
      return parts.replace(/\\/{2,}/g, '\\\\').replace(/\\\\+/g, '\\\\');
    }
  };
  var mods = {
    fs: fsMod, path: pathMod,
    os: { homedir: function () { return 'C:\\\\Users\\\\Test'; } },
    buffer: { Buffer: FakeBuffer },
    child_process: {
      exec: function (cmd, cb) { window.__execCmd = cmd; cb(null); },
      execFile: function (file, args, cb) {
        window.__execFile = file;
        window.__execArgs = Array.isArray(args) ? args.slice() : [];
        window.__execCmd = file + ' ' + (Array.isArray(args) ? args.join(' ') : '');
        if (typeof cb === 'function') { cb(null); }
      }
    }
  };
  window.cep_node = { require: function (name) { return mods[name] || null; } };
  window.__seedBytes = function (p, arr) { setBytes(p, Uint8Array.from(arr)); };
  window.__seedText = function (p, text, bomPrefix) {
    var body = new TextEncoder().encode(text);
    var out = body;
    if (bomPrefix) { out = new Uint8Array(body.length + 3); out[0] = 0xEF; out[1] = 0xBB; out[2] = 0xBF; out.set(body, 3); }
    setBytes(p, out);
  };
  window.__seedUtf16 = function (p, text) {
    var body = enc16(text); var out = new Uint8Array(body.length + 2);
    out[0] = 0xFF; out[1] = 0xFE; out.set(body, 2); setBytes(p, out);
  };
  window.__setMtime = function (p, ms) { mtimes.set(key(p), ms); };
  window.__delete = function (p) { store.delete(key(p)); mtimes.delete(key(p)); };
  window.__getBytes = function (p) { var b = store.get(key(p)); return b ? Array.from(b) : null; };
  window.__hasKey = function (p) { return store.has(key(p)); };
})();
`;

try {
  let targets = null;
  for (let i = 0; i < 60; i++) {
    try { targets = await (await fetch('http://127.0.0.1:' + CDP + '/json/list')).json(); if (targets && targets.length) break; } catch (e) {}
    await sleep(300);
  }
  const page = targets.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = m => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); } };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: SHIM });
  await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html' });
  for (let i = 0; i < 40; i++) { if ((await ev('document.readyState').catch(() => null)) === 'complete') break; await sleep(250); }
  await sleep(500);

  check('node mode: footer New/Open visible on start page, Save hidden', await ev(`!document.getElementById('btn-new').classList.contains('hidden') && !document.getElementById('btn-open').classList.contains('hidden') && document.getElementById('btn-save').classList.contains('hidden')`));
  check('node mode: no seeded files', (await ev(`document.querySelectorAll('.file-row').length`)) === 0);
  check('node mode: empty-list text', (await ev(`document.querySelector('.home-empty').textContent`)).includes('Create or open a file to get started'));

  // BOM + CRLF utf8
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\notes\\\\a.txt', 'line1\\r\\nline2\\r\\n', true)`);
  await openViaPathModal('C:\\Users\\Test\\notes\\a.txt');
  check('BOM/CRLF file opens LF-normalized', (await ev(`document.getElementById('editor').value`)) === 'line1\nline2\n');
  await ev(`(() => { const e = document.getElementById('editor'); e.value += 'line3'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  const aBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\notes\\\\a.txt')`);
  check('saved bytes keep UTF-8 BOM', aBytes[0] === 0xEF && aBytes[1] === 0xBB && aBytes[2] === 0xBF, aBytes.slice(0, 6));
  const aText = Buffer.from(aBytes.slice(3)).toString('utf8');
  check('saved bytes keep CRLF + new line', aText === 'line1\r\nline2\r\nline3', aText);

  // reveal/open external command
  await ev(`document.getElementById('btn-external').click()`);
  const ex = await ev(`({ file: window.__execFile, args: window.__execArgs })`);
  check('external uses execFile without a shell',
    ex.file === 'explorer.exe' && Array.isArray(ex.args) && ex.args.length === 1 && /a\.txt$/.test(ex.args[0]), ex);

  // windows-1251 file: "Privet" cyrillic bytes + CRLF
  await ev(`__seedBytes('C:\\\\Users\\\\Test\\\\legacy.txt', [0xCF,0xF0,0xE8,0xE2,0xE5,0xF2, 0x0D,0x0A])`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await openViaPathModal('C:\\Users\\Test\\legacy.txt');
  check('windows-1251 decoded', (await ev(`document.getElementById('editor').value`)) === 'Привет\n', await ev(`document.getElementById('editor').value`));
  check('status tooltip notes Windows-1251', (await ev(`document.getElementById('doc-status').title`)).includes('Windows-1251'));
  await ev(`(() => { const e = document.getElementById('editor'); e.value += 'x'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  check('1251 re-save notice', /UTF-8/.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));
  const legBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\legacy.txt')`);
  check('1251 file re-saved as UTF-8', Buffer.from(legBytes).toString('utf8') === 'Привет\r\nx', Buffer.from(legBytes).toString('utf8'));

  // UTF-16LE with BOM
  await ev(`__seedUtf16('C:\\\\Users\\\\Test\\\\u16.txt', 'Utf16 line\\r\\n')`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await openViaPathModal('C:\\Users\\Test\\u16.txt');
  check('utf16le opens', (await ev(`document.getElementById('editor').value`)) === 'Utf16 line\n', await ev(`document.getElementById('editor').value`));
  await ev(`(() => { const e = document.getElementById('editor'); e.value += '2'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  const uBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\u16.txt')`);
  check('utf16le saved with BOM + CRLF', uBytes[0] === 0xFF && uBytes[1] === 0xFE && Buffer.from(uBytes.slice(2)).toString('utf16le') === 'Utf16 line\r\n2', Buffer.from(uBytes.slice(2)).toString('utf16le'));

  // binary rejection
  await ev(`__seedBytes('C:\\\\Users\\\\Test\\\\bin.txt', [0x00, 0x01, 0x02, 0x41])`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await openViaPathModal('C:\\Users\\Test\\bin.txt');
  check('binary-looking file rejected', /binary/.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));

  // folder rejection
  await ev(`__dirs.add('c:\\\\users\\\\test\\\\folder.txt')`);
  await openViaPathModal('C:\\Users\\Test\\folder.txt');
  check('folder path rejected', /folder/.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));

  // too big (>4MB)
  await ev(`__seedBytes('C:\\\\Users\\\\Test\\\\big.txt', new Array(4*1024*1024+1).fill(65))`);
  await openViaPathModal('C:\\Users\\Test\\big.txt');
  check('>4MB file rejected', /MB/.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));

  // save-as fallback modal in node mode (no CSInterface dialog) + nested dir + .txt append
  await ev(`document.getElementById('btn-new').click()`);
  await sleep(200);
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'deep note'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  check('node save-as falls back to path modal', await ev(`!document.getElementById('modal-path').classList.contains('hidden')`));
  await ev(`(() => { document.getElementById('path-input').value = 'C:\\\\Users\\\\Test\\\\newdir\\\\deep\\\\note'; })()`);
  await ev(`document.getElementById('btn-path-apply').click()`);
  await sleep(400);
  check('saved with .txt appended', (await ev(`document.getElementById('doc-title').textContent`)) === 'note.txt');
  check('parent dirs created', await ev(`__dirs.has('c:\\\\users\\\\test\\\\newdir\\\\deep')`));
  const deepBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\newdir\\\\deep\\\\note.txt')`);
  check('deep file content (CRLF default, no trailing newline added)', Buffer.from(deepBytes).toString('utf8') === 'deep note', Buffer.from(deepBytes).toString('utf8'));

  // overwrite confirm on save-as to existing other file
  await ev(`(() => { const e = document.getElementById('editor'); e.value += '!'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-saveas').click()`);
  await sleep(300);
  await ev(`(() => { document.getElementById('path-input').value = 'C:\\\\Users\\\\Test\\\\notes\\\\a.txt'; })()`);
  await ev(`document.getElementById('btn-path-apply').click()`);
  await sleep(300);
  check('overwrite confirm appears', await ev(`!document.getElementById('modal-confirm').classList.contains('hidden')`) && /overwrite/.test(await ev(`document.getElementById('confirm-text').textContent`)));
  await ev(`document.getElementById('btn-confirm-cancel').click()`);
  await sleep(200);
  check('overwrite cancelled keeps editor', (await ev(`document.getElementById('doc-title').textContent`)) === 'note.txt');

  // discard the dirty leftover from the overwrite-cancel block
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(150);

  // ---- atomic save: temp file + rename, nothing left behind
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\atomic.txt', 'before\\r\\n', false)`);
  await openViaPathModal('C:\\Users\\Test\\atomic.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'after'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  check('atomic save: saved notice', /Saved atomic.txt/.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));
  check('atomic save: no temp file left behind', (await ev(`Array.from(window.__fs.keys()).filter(function (k) { return /\\.tmp$/.test(k); }).length`)) === 0);
  check('atomic save: fsync ran before rename', await ev(`(() => { const e = window.__events; const f = e.lastIndexOf('fsync'), r = e.lastIndexOf('rename'); return f !== -1 && r !== -1 && f < r; })()`));
  const atomicBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\atomic.txt')`);
  check('atomic save: target bytes correct (CRLF restored)', Buffer.from(atomicBytes).toString('utf8') === 'after', Buffer.from(atomicBytes).toString('utf8'));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // ---- rename failure (locked target) falls back to an in-place write
  await ev(`window.__failRename = 'EPERM'`);
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\locked.txt', 'v1\\n', false)`);
  await openViaPathModal('C:\\Users\\Test\\locked.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'v2'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`window.__events = []; window.__delayUnlink = 200`);
  const tLock = Date.now();
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(350);
  const lockElapsed = Date.now() - tLock;
  check('rename refused: save still succeeds via in-place fallback', /Saved locked.txt/.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));
  check('rename refused: temp file cleaned up', (await ev(`Array.from(window.__fs.keys()).filter(function (k) { return /\\.tmp$/.test(k); }).length`)) === 0);
  check('rename refused: unlink awaited before fallback write', await ev(`(() => { const e = window.__events; const u = e.indexOf('unlink'), w = e.indexOf('write:target'); return u !== -1 && w !== -1 && u < w; })()`));
  check('rename refused: waited for delayed unlink', lockElapsed >= 200, lockElapsed);
  const lockBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\locked.txt')`);
  check('rename refused: bytes written in place', Buffer.from(lockBytes).toString('utf8') === 'v2', Buffer.from(lockBytes).toString('utf8'));
  await ev(`window.__failRename = null; window.__delayUnlink = 0`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // ---- EPERM on open reports access denied, not "folder"
  await ev(`window.__failStat = 'EPERM'`);
  await openViaPathModal('C:\\Users\\Test\\secured.txt');
  check('EPERM reported as access denied / in use', /denied|in use/i.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));
  await ev(`window.__failStat = null`);

  // ---- a second Save during an in-flight write is deferred, then runs
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\slow-save.txt', 'x\\n', false)`);
  await openViaPathModal('C:\\Users\\Test\\slow-save.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'x2'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`window.__delayRename = 500`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(80);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  check('guard sheet appears while the write is in flight', await ev(`!document.getElementById('modal-confirm').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-confirm-primary').click()`);
  await sleep(900);
  check('deferred proceed ran once the write settled (back home)', await ev(`!document.getElementById('home').classList.contains('hidden')`));
  const slowBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\slow-save.txt')`);
  check('deferred flow wrote the file exactly once, no temp left', Buffer.from(slowBytes).toString('utf8') === 'x2' && (await ev(`__hasKey('C:\\\\Users\\\\Test\\\\slow-save.txt.notesmaker-tmp')`)) === false, Buffer.from(slowBytes).toString('utf8'));
  await ev(`window.__delayRename = 0`);

  // ---- a slow read cannot clobber a newer document
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\slow-open.txt', 'slow content', false)`);
  await ev(`window.__delayRead = 600`);
  await openViaPathModal('C:\\Users\\Test\\slow-open.txt');
  check('slow open shows an info notice while reading', /Opening/.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));
  await ev(`document.getElementById('btn-new').click()`);
  await sleep(200);
  check('untitled created while the open is still in flight', (await ev(`document.getElementById('doc-title').textContent`)) === 'Untitled');
  await sleep(800);
  check('stale read discarded: untitled buffer untouched', (await ev(`document.getElementById('doc-title').textContent`)) === 'Untitled' && (await ev(`document.getElementById('editor').value`)) === '');
  await ev(`window.__delayRead = 0`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // ---- a synchronous backend throw is reported and does not leave saving stuck
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\throw.txt', 'base\\n', false)`);
  await openViaPathModal('C:\\Users\\Test\\throw.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'changed'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`window.__throwWrite = true`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(200);
  check('sync backend throw shows a notice and keeps the buffer dirty',
    /Could not save/.test(await ev(`document.getElementById('notice').textContent`)) && await ev(`!document.getElementById('dirty-dot').classList.contains('hidden')`),
    await ev(`document.getElementById('notice').textContent`));
  check('sync backend throw clears the saving state (Save enabled again)', await ev(`!document.getElementById('btn-save').disabled`));
  await ev(`window.__throwWrite = false`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  const throwBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\throw.txt')`);
  check('save works again after a synchronous backend throw', Buffer.from(throwBytes).toString('utf8') === 'changed', Buffer.from(throwBytes).toString('utf8'));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // ---- H-1: edits made while a write is in flight are saved before a queued switch
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\race1.txt', 'start\\n', false)`);
  await openViaPathModal('C:\\Users\\Test\\race1.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'A'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`window.__delayRename = 500`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(80);
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'AB'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  check('race1: guard sheet appears while saving', await ev(`!document.getElementById('modal-confirm').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-confirm-primary').click()`);
  await sleep(1500);
  check('race1: queued close ran after the newer text was saved', await ev(`!document.getElementById('home').classList.contains('hidden')`));
  const race1Bytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\race1.txt')`);
  check('race1: edits made during the write are on disk', Buffer.from(race1Bytes).toString('utf8') === 'AB', Buffer.from(race1Bytes).toString('utf8').slice(0, 60));
  await ev(`window.__delayRename = 0`);

  // ---- H-2: saving a new document while an old document's write is still in flight
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\race-old.txt', 'old\\n', false)`);
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\race-new.txt', 'new\\n', false)`);
  await openViaPathModal('C:\\Users\\Test\\race-old.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'old-edit'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`window.__delayRename = 1200`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(80);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(120);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(120);
  await openViaPathModal('C:\\Users\\Test\\race-new.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'new-edit'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(1600);
  const raceOldBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\race-old.txt')`);
  const raceNewBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\race-new.txt')`);
  check('race2: old write landed even after switching files', Buffer.from(raceOldBytes).toString('utf8') === 'old-edit', Buffer.from(raceOldBytes).toString('utf8').slice(0, 60));
  check('race2: save of the new document is not swallowed by the old write', Buffer.from(raceNewBytes).toString('utf8') === 'new-edit', Buffer.from(raceNewBytes).toString('utf8').slice(0, 60));
  check('race2: new document stays open and clean', await ev(`document.getElementById('doc-title').textContent === 'race-new.txt' && document.getElementById('dirty-dot').classList.contains('hidden')`));
  await ev(`window.__delayRename = 0`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // ---- external change conflict: Cancel, Reload, Overwrite
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\ext.txt', 'v1\\n', false)`);
  await openViaPathModal('C:\\Users\\Test\\ext.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'local'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\ext.txt', 'external\\n', false)`);
  await ev(`__setMtime('C:\\\\Users\\\\Test\\\\ext.txt', 99999)`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(250);
  check('conflict sheet appears for an external edit',
    await ev(`!document.getElementById('modal-confirm').classList.contains('hidden') && /changed on disk/.test(document.getElementById('confirm-text').textContent)`));
  check('conflict offers Overwrite / Reload / Cancel',
    await ev(`document.getElementById('btn-confirm-primary').textContent === 'Overwrite' && document.getElementById('btn-confirm-discard').textContent === 'Reload from disk' && !document.getElementById('btn-confirm-discard').classList.contains('hidden') && document.getElementById('btn-confirm-cancel').textContent === 'Cancel'`));
  await ev(`document.getElementById('btn-confirm-cancel').click()`);
  await sleep(150);
  const extCancel = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\ext.txt')`);
  check('conflict cancel keeps the external file untouched', Buffer.from(extCancel).toString('utf8') === 'external\n', Buffer.from(extCancel).toString('utf8'));
  check('conflict cancel keeps the buffer dirty', await ev(`!document.getElementById('dirty-dot').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(150);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(300);
  check('conflict reload loads disk content and clears dirty', await ev(`document.getElementById('editor').value === 'external\\n' && document.getElementById('dirty-dot').classList.contains('hidden')`), await ev(`document.getElementById('editor').value`));
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'mine'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\ext.txt', 'external2\\n', false)`);
  await ev(`__setMtime('C:\\\\Users\\\\Test\\\\ext.txt', 123456)`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(200);
  await ev(`document.getElementById('btn-confirm-primary').click()`);
  await sleep(300);
  const extOver = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\ext.txt')`);
  check('conflict overwrite writes the local version', Buffer.from(extOver).toString('utf8') === 'mine', Buffer.from(extOver).toString('utf8'));
  check('conflict overwrite clears dirty', await ev(`document.getElementById('dirty-dot').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // ---- deleted file conflict
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\deleted.txt', 'keep\\n', false)`);
  await openViaPathModal('C:\\Users\\Test\\deleted.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'recreated'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`__delete('C:\\\\Users\\\\Test\\\\deleted.txt')`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(250);
  check('deleted file conflict appears',
    await ev(`!document.getElementById('modal-confirm').classList.contains('hidden') && /deleted from disk/.test(document.getElementById('confirm-text').textContent)`));
  check('deleted file conflict hides Reload', await ev(`document.getElementById('btn-confirm-discard').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-confirm-primary').click()`);
  await sleep(300);
  const deletedBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\deleted.txt')`);
  check('deleted file overwrite recreates the file', Buffer.from(deletedBytes).toString('utf8') === 'recreated', Buffer.from(deletedBytes).toString('utf8'));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // ---- file picking: Chromium picker (primary) -> CEP dialog (fallback) -> path sheet
  /* Fresh panel state: the path-sheet priming above latched pickerNoPath,
     and the picker-first route needs it off. The node shim re-injects with
     the page (addScriptToEvaluateOnNewDocument), the fake fs store starts
     empty, and everything this section opens is seeded below. */
  await send('Page.reload');
  for (let i = 0; i < 40; i++) { if ((await ev('document.readyState').catch(() => null)) === 'complete') break; await sleep(250); }
  await sleep(500);
  await ev(`(() => {
    window.__openResult = { err: 0, data: [] };
    window.__saveResult = { err: 0, data: '' };
    window.__openArgs = null;
    window.__saveArgs = null;
    window.__cepErr = 0;   // nonzero = simulate a dialog API error
    window.__installCepFs = function () {
      window.cep = { fs: {
        NO_ERROR: 0,
        showOpenDialogEx: function (multi, chooseDir, title, initial, types, filterLabel) {
          window.__openArgs = [multi, chooseDir, title, initial, types ? types.slice() : types, filterLabel];
          return window.__cepErr ? { err: window.__cepErr } : window.__openResult;
        },
        showSaveDialogEx: function (title, initial, types, name) {
          window.__saveArgs = [title, initial, types ? types.slice() : types, name];
          return window.__cepErr ? { err: window.__cepErr } : window.__saveResult;
        }
      } };
    };
    window.__installCepFs();
  })()`);

  // A. runtime with File.path: Open travels the Chromium picker alone
  /* Wrapped to return null: bare Object.defineProperty returns the File
     constructor, which CDP returnByValue cannot clone. */
  await ev(`(() => { Object.defineProperty(File.prototype, 'path', { configurable: true, get: function () { return 'C:\\\\Users\\\\Test\\\\' + this.name; } }); return null; })()`);
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\picked.txt', 'via picker\\n', false)`);
  await ev(`document.getElementById('btn-open').click()`);
  await pickPickerFile('picked.txt');
  await sleep(250);
  check('Chromium picker opens the picked file', (await ev(`document.getElementById('doc-title').textContent`)) === 'picked.txt');
  const acceptAttr = await ev(`document.getElementById('file-picker').accept`);
  check('picker accept advertises the curated subset only',
    acceptAttr.indexOf('.txt') !== -1 && acceptAttr.indexOf('.md') !== -1 &&
    acceptAttr.indexOf('.srt') !== -1 &&
    acceptAttr.indexOf('.json') === -1 && acceptAttr.indexOf('.csv') === -1 &&
    acceptAttr.indexOf('.yaml') === -1 && acceptAttr.indexOf('.cfg') === -1, acceptAttr);
  check('picker route: the CEP dialog is not consulted', (await ev(`window.__openArgs`)) === null);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // B. re-picking the same file still opens it (the picker value is reset)
  await ev(`document.getElementById('btn-open').click()`);
  await pickPickerFile('picked.txt');
  await sleep(250);
  check('re-picking the same file opens it again', (await ev(`document.getElementById('doc-title').textContent`)) === 'picked.txt');
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // C. runtime without File.path: one notice, then the CEP dialog takes over
  await ev(`delete File.prototype.path`);
  await ev(`window.__openResult = { err: 0, data: ['C:\\\\Users\\\\Test\\\\picked.txt'] }`);
  await ev(`document.getElementById('btn-open').click()`);
  await pickPickerFile('picked.txt');
  await sleep(250);
  const noPathNotice = await ev(`document.getElementById('notice').textContent`);
  check('pick without File.path explains it once and falls back to the CEP dialog',
    (await ev(`document.getElementById('doc-title').textContent`)) === 'picked.txt' &&
    Array.isArray(await ev(`window.__openArgs`)) &&
    /does not report picked file paths/.test(noPathNotice), noPathNotice);
  const openArgs = await ev(`window.__openArgs`);
  check('CEP open dialog: single file, empty start folder, advertised extensions',
    Array.isArray(openArgs) && openArgs[0] === false && openArgs[1] === false &&
    openArgs[3] === '' && Array.isArray(openArgs[4]) && openArgs[4].length === 5 &&
    openArgs[4].indexOf('txt') !== -1 && openArgs[4].indexOf('srt') !== -1 &&
    openArgs[4].indexOf('csv') === -1 && openArgs[4].indexOf('yaml') === -1 &&
    openArgs[4].indexOf('cfg') === -1,
    openArgs);
  check('CEP open dialog filter label: named, comma-separated, curated',
    typeof openArgs[5] === 'string' && /^Text files \(/.test(openArgs[5]) &&
    openArgs[5].indexOf('*.txt') !== -1 && openArgs[5].indexOf(', ') !== -1 &&
    openArgs[5].indexOf('*.srt)') !== -1 && openArgs[5].indexOf('*.cfg') === -1,
    openArgs && openArgs[5]);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // D. the failed pick is remembered: Open now skips the picker entirely
  await ev(`window.__openArgs = null`);
  await ev(`document.getElementById('btn-open').click()`);
  await sleep(150);
  check('remembered no-path runtime goes straight to the CEP dialog',
    (await ev(`document.getElementById('doc-title').textContent`)) === 'picked.txt' &&
    Array.isArray(await ev(`window.__openArgs`)));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // E. CEP dialog itself: cancel, error, missing — as before
  await ev(`window.__openResult = { err: 0, data: [] }`);
  await ev(`document.getElementById('btn-open').click()`);
  await sleep(150);
  check('CEP open dialog cancel is a silent no-op (no path sheet, stays home)',
    await ev(`document.getElementById('modal-path').classList.contains('hidden') && !document.getElementById('home').classList.contains('hidden')`));

  await ev(`window.__cepErr = 1`);
  await ev(`document.getElementById('btn-open').click()`);
  await sleep(200);
  check('CEP dialog error falls back to the path sheet',
    await ev(`!document.getElementById('modal-path').classList.contains('hidden') && /Open a text file/.test(document.getElementById('path-modal-title').textContent)`));
  await ev(`document.getElementById('btn-path-cancel').click()`);
  await sleep(100);
  await ev(`window.__cepErr = 0`);

  await ev(`delete window.cep`);
  await ev(`document.getElementById('btn-open').click()`);
  await sleep(200);
  check('missing window.cep.fs falls back to the path sheet',
    await ev(`!document.getElementById('modal-path').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-path-cancel').click()`);
  await sleep(100);
  await ev(`window.__installCepFs()`);

  await ev(`document.getElementById('btn-new').click()`);
  await sleep(150);
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'via dialog'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`window.__saveResult = { err: 0, data: 'C:\\\\Users\\\\Test\\\\viadialog\\\\note.txt' }`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  const saveArgs = await ev(`window.__saveArgs`);
  check('CEP save dialog presets Untitled.txt with a *.txt type',
    Array.isArray(saveArgs) && saveArgs[3] === 'Untitled.txt' &&
    Array.isArray(saveArgs[2]) && saveArgs[2][0] === 'txt', saveArgs);
  check('CEP save dialog result writes the file',
    (await ev(`document.getElementById('doc-title').textContent`)) === 'note.txt' &&
    Buffer.from(await ev(`__getBytes('C:\\\\Users\\\\Test\\\\viadialog\\\\note.txt')`)).toString('utf8') === 'via dialog');
  await ev(`(() => { const e = document.getElementById('editor'); e.value += '!'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`window.__saveResult = { err: 0, data: '' }`);
  await ev(`document.getElementById('btn-saveas').click()`);
  await sleep(250);
  check('CEP save dialog cancel keeps the buffer dirty and the file untouched',
    await ev(`!document.getElementById('dirty-dot').classList.contains('hidden')`) &&
    Buffer.from(await ev(`__getBytes('C:\\\\Users\\\\Test\\\\viadialog\\\\note.txt')`)).toString('utf8') === 'via dialog');
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(150);
  await ev(`delete window.cep`);   // later tests exercise the path-sheet fallback again

  // ---- write beyond 4 MB is rejected before touching disk
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\bigsave.txt', 'seed', false)`);
  await openViaPathModal('C:\\Users\\Test\\bigsave.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = new Array(4 * 1024 * 1024 + 2).join('a'); e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(500);
  const bigSaveBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\bigsave.txt')`);
  const bigSaveNotice = await ev(`document.getElementById('notice').textContent`);
  check('oversized write rejected with a 4 MB notice', /4 MB/.test(bigSaveNotice), bigSaveNotice);
  check('oversized write leaves the disk file untouched', Buffer.from(bigSaveBytes).toString('utf8') === 'seed', Buffer.from(bigSaveBytes).toString('utf8'));
  check('oversized write keeps the buffer dirty', await ev(`!document.getElementById('dirty-dot').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(150);

  // ---- file that grows between stat and read is rejected after reading
  await ev(`__seedBytes('C:\\\\Users\\\\Test\\\\grow.txt', new Array(4 * 1024 * 1024 + 1).fill(65))`);
  await ev(`window.__statSizeOverride[('C:\\\\Users\\\\Test\\\\grow.txt').toLowerCase()] = 10`);
  await openViaPathModal('C:\\Users\\Test\\grow.txt');
  const growNotice = await ev(`document.getElementById('notice').textContent`);
  check('file grown after stat is rejected on the post-read size check', /4 MB/.test(growNotice) && await ev(`!document.getElementById('home').classList.contains('hidden')`), growNotice);
  await ev(`window.__statSizeOverride = {}`);

  // ---- exists errors are surfaced instead of skipping the overwrite prompt
  await ev(`document.getElementById('btn-new').click()`);
  await sleep(150);
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'x'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`window.__failStat = 'EACCES'`);
  await ev(`document.getElementById('btn-saveas').click()`);
  await sleep(200);
  await ev(`(() => { document.getElementById('path-input').value = 'C:\\\\Users\\\\Test\\\\notes\\\\a.txt'; document.getElementById('btn-path-apply').click(); })()`);
  await sleep(250);
  const existsNotice = await ev(`document.getElementById('notice').textContent`);
  check('save-as exists EACCES shows a notice and no overwrite sheet',
    /Could not check/.test(existsNotice) && await ev(`document.getElementById('modal-confirm').classList.contains('hidden')`), existsNotice);
  await ev(`window.__failStat = null`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(150);

  console.log(`\n${passed} passed, ${failed} failed`);
} finally {
  stopBrowser();
  server.close();
}
process.exit(failed ? 1 : 0);
