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
import { spawn } from 'node:child_process';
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
const profile = path.join(os.tmpdir(), 'cn-edge-profile-node');
fs.rmSync(profile, { recursive: true, force: true });
const edge = spawn(BROWSER,
  ['--headless', '--disable-gpu', '--remote-debugging-port=' + CDP, '--user-data-dir=' + profile, '--window-size=420,560', 'about:blank'],
  { stdio: 'ignore' });

let passed = 0, failed = 0;
const check = (n, c, x) => { if (c) { passed++; console.log('  ok  ' + n); } else { failed++; console.log('FAIL  ' + n + ' :: ' + JSON.stringify(x)); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function openViaPathModal(p) {
  await ev(`document.getElementById('btn-open').click()`);
  await sleep(150);
  await ev(`(() => { document.getElementById('path-input').value = ${JSON.stringify(p)}; })()`);
  await ev(`document.getElementById('btn-path-apply').click()`);
  await sleep(300);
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
  window.__fs = store; window.__dirs = dirs; window.__execCmd = '';
  window.__failStat = null;    // error code to fail fs.stat with
  window.__failRename = null;  // error code to fail fs.rename with
  window.__delayRead = 0;      // ms to delay fs.readFile
  window.__delayRename = 0;    // ms to delay fs.rename
  function key(p) { return String(p).toLowerCase(); }
  function enoent() { var e = new Error('ENOENT'); e.code = 'ENOENT'; return e; }
  function enc16(s) { var b = new Uint8Array(s.length * 2); for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); b[i*2] = c & 255; b[i*2+1] = c >> 8; } return b; }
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
  // Buffer.from(...).toString(enc) is used through these helpers:
  var fsMod = {
    stat: function (p, cb) {
      if (window.__failStat) { var fe = new Error(window.__failStat); fe.code = window.__failStat; cb(fe); return; }
      var k = key(p);
      if (dirs.has(k)) { cb(null, { isFile: function () { return false; }, isDirectory: function () { return true; }, size: 0 }); return; }
      if (store.has(k)) { var size = store.get(k).length; cb(null, { isFile: function () { return true; }, size: size }); return; }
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
    writeFile: function (p, buf, cb) { store.set(key(p), Uint8Array.from(buf)); cb(null); },
    rename: function (from, to, cb) {
      function run() {
        if (window.__failRename) { var fe = new Error(window.__failRename); fe.code = window.__failRename; cb(fe); return; }
        if (!store.has(key(from))) { cb(enoent()); return; }
        store.set(key(to), store.get(key(from)));
        store.delete(key(from));
        cb(null);
      }
      if (window.__delayRename) { setTimeout(run, window.__delayRename); return; }
      run();
    },
    unlink: function (p, cb) { store.delete(key(p)); cb(null); },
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
    child_process: { exec: function (cmd, cb) { window.__execCmd = cmd; cb(null); } }
  };
  window.cep_node = { require: function (name) { return mods[name] || null; } };
  window.__seedBytes = function (p, arr) { store.set(key(p), Uint8Array.from(arr)); };
  window.__seedText = function (p, text, bomPrefix) {
    var body = new TextEncoder().encode(text);
    var out = body;
    if (bomPrefix) { out = new Uint8Array(body.length + 3); out[0] = 0xEF; out[1] = 0xBB; out[2] = 0xBF; out.set(body, 3); }
    store.set(key(p), out);
  };
  window.__seedUtf16 = function (p, text) {
    var body = enc16(text); var out = new Uint8Array(body.length + 2);
    out[0] = 0xFF; out[1] = 0xFE; out.set(body, 2); store.set(key(p), out);
  };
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
  const cmd = await ev(`window.__execCmd`);
  check('external uses cmd start with quoted path', /cmd \/c start/.test(cmd) && cmd.includes('a.txt'), cmd);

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
  check('atomic save: no temp file left behind', (await ev(`__hasKey('C:\\\\Users\\\\Test\\\\atomic.txt.notesmaker-tmp')`)) === false);
  const atomicBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\atomic.txt')`);
  check('atomic save: target bytes correct (CRLF restored)', Buffer.from(atomicBytes).toString('utf8') === 'after', Buffer.from(atomicBytes).toString('utf8'));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // ---- rename failure (locked target) falls back to an in-place write
  await ev(`window.__failRename = 'EPERM'`);
  await ev(`__seedText('C:\\\\Users\\\\Test\\\\locked.txt', 'v1\\n', false)`);
  await openViaPathModal('C:\\Users\\Test\\locked.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'v2'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  check('rename refused: save still succeeds via in-place fallback', /Saved locked.txt/.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));
  check('rename refused: temp file cleaned up', (await ev(`__hasKey('C:\\\\Users\\\\Test\\\\locked.txt.notesmaker-tmp')`)) === false);
  const lockBytes = await ev(`__getBytes('C:\\\\Users\\\\Test\\\\locked.txt')`);
  check('rename refused: bytes written in place', Buffer.from(lockBytes).toString('utf8') === 'v2', Buffer.from(lockBytes).toString('utf8'));
  await ev(`window.__failRename = null`);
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
  await ev(`document.getElementById('btn-new').click()`);
  await sleep(200);
  check('untitled created while the open is still in flight', (await ev(`document.getElementById('doc-title').textContent`)) === 'Untitled');
  await sleep(800);
  check('stale read discarded: untitled buffer untouched', (await ev(`document.getElementById('doc-title').textContent`)) === 'Untitled' && (await ev(`document.getElementById('editor').value`)) === '');
  await ev(`window.__delayRead = 0`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  console.log(`\n${passed} passed, ${failed} failed`);
} finally {
  try { edge.kill(); } catch (e) {}
  server.close();
}
process.exit(failed ? 1 : 0);
