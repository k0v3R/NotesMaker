/*
  Browser UI test (dev-browser demo mode): serves com.notesmaker/ over local
  HTTP, drives headless Edge/Chrome via CDP, exercises the whole panel
  against the localStorage demo filesystem, and refreshes
  docs/screenshots/. Needs Node >= 22 (global WebSocket) and Edge or Chrome
  installed (override with NOTESMAKER_BROWSER=/path/to/browser). Run:
    node tests\browser-test.mjs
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
const PORT = Number(process.env.NOTESMAKER_TEST_PORT) || 8097;
const CDP = Number(process.env.NOTESMAKER_TEST_CDP) || 9333;
const UPDATE_SHOTS = process.env.NOTESMAKER_UPDATE_SCREENSHOTS === '1';
const SHOTS = path.join(ROOT, 'docs', 'screenshots');

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.xml': 'text/xml; charset=utf-8' };
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const filePath = path.join(EXT, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(EXT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));

const profile = path.join(os.tmpdir(), 'cn-edge-profile-test-' + process.pid + '-' + Date.now());
fs.rmSync(profile, { recursive: true, force: true });
const edge = spawn(BROWSER, [
  '--headless', '--disable-gpu', '--no-sandbox',
  '--remote-debugging-port=' + CDP,
  '--user-data-dir=' + profile,
  '--window-size=420,560',
  'http://127.0.0.1:' + PORT + '/index.html'
], { stdio: 'ignore' });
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
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); }
}

let ws, seq = 0;
const pageErrors = [];   // uncaught page exceptions reported via CDP
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('evaluate failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 600) + ' expr: ' + expr.slice(0, 120));
  return r.result && r.result.value;
}
async function shot(name) {
  if (!UPDATE_SHOTS) return;
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, 'base64'));
  console.log('  shot ' + name);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function openViaPathModal(p) {
  await ev(`document.getElementById('btn-open').click()`);
  await sleep(150);
  await ev(`(() => { document.getElementById('path-input').value = ${JSON.stringify(p)}; })()`);
  await ev(`document.getElementById('btn-path-apply').click()`);
  await sleep(300);
}

try {
  // wait for CDP
  let targets = null;
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch('http://127.0.0.1:' + CDP + '/json/list');
      targets = await res.json();
      if (targets && targets.length) break;
    } catch (e) { /* not up yet */ }
    await sleep(300);
  }
  // A fresh Edge profile can open first-run pages (e.g.
  // edge://sync-confirmation-dialog) as an extra "page" target before the
  // panel — the panel is always the target served from our local http.
  const page = targets.find(t => t.type === 'page' && t.url.startsWith('http://127.0.0.1:')) ||
               targets.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params && msg.params.exceptionDetails;
      pageErrors.push(String((d && d.exception && d.exception.description) || (d && d.text) || 'unknown').slice(0, 300));
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  for (let i = 0; i < 40; i++) {
    const st = await ev(`document.readyState === 'complete' && !!document.getElementById('home')`).catch(() => null);
    if (st === true) break;
    await sleep(250);
  }
  await sleep(600);
  await ev(`window.__cspViolations = []; document.addEventListener('securitypolicyviolation', function (e) { window.__cspViolations.push(e.violatedDirective || e.effectiveDirective || 'unknown'); });`);
  check('CSP meta present with a no-network policy', await ev(`(() => { const m = document.querySelector('meta[http-equiv="Content-Security-Policy"]'); return !!m && /default-src 'none'/.test(m.content) && /script-src 'self'/.test(m.content) && /connect-src 'none'/.test(m.content); })()`));

  check('page loaded, start page visible', await ev(`!document.getElementById('home').classList.contains('hidden')`));
  check('no address row / path input / hint on start page', await ev(`document.getElementById('address') === null && document.getElementById('btn-go') === null && document.getElementById('address-row') === null && !document.querySelector('.home-hint')`));
  check('bottom bar on start page: New/Open left, release right, editor buttons hidden', await ev(`(() => { const cr = document.getElementById('controls-row'); const nw = document.getElementById('btn-new').getBoundingClientRect(); const op = document.getElementById('btn-open').getBoundingClientRect(); const rel = document.getElementById('btn-release').getBoundingClientRect(); return !cr.classList.contains('hidden') && nw.right <= op.left + 1 && document.getElementById('btn-save').classList.contains('hidden') && document.getElementById('btn-appearance').classList.contains('hidden') && rel.right > window.innerWidth - 40; })()`));
  check('release button tooltip shows the running version', /Notes Maker v\d+\.\d+\.\d+/.test(await ev(`document.getElementById('btn-release').title`)));
  check('no empty-state text while seeded files exist', await ev(`!document.querySelector('.home-empty')`));
  const rows = await ev(`document.querySelectorAll('.file-row').length`);
  check('3 seeded files listed', rows === 3, rows);
  const firstName = await ev(`document.querySelectorAll('.file-row')[0].querySelector('.row-title').textContent`);
  check('first row is pinned shoot-notes.txt', firstName === 'shoot-notes.txt', firstName);
  check('divider after pinned block', await ev(`!!document.querySelector('.file-list-divider')`));
  const firstPath = await ev(`document.querySelectorAll('.file-row')[0].querySelector('.row-path').textContent`);
  check('row shows full path', /shoot-notes\.txt$/.test(firstPath), firstPath);
  await shot('start-page.png');

  // open first row
  await ev(`document.querySelectorAll('.file-row')[0].click()`);
  await sleep(300);
  check('editor visible after open', await ev(`!document.getElementById('editor-wrap').classList.contains('hidden')`));
  check('doc title is shoot-notes.txt', (await ev(`document.getElementById('doc-title').textContent`)) === 'shoot-notes.txt');
  const content = await ev(`document.getElementById('editor').value`);
  check('editor content loaded', content.includes('Shoot notes'), content.slice(0, 40));
  check('bottom bar visible in editor', await ev(`!document.getElementById('controls-row').classList.contains('hidden')`));
  check('editor scrollbar uses the standard arrow cursor, not I-beam', await ev(`(() => { const e = document.getElementById('editor'); return getComputedStyle(e, '::-webkit-scrollbar').cursor === 'default' && getComputedStyle(e, '::-webkit-scrollbar-thumb').cursor === 'default' && getComputedStyle(e, '::-webkit-scrollbar-track').cursor === 'default'; })()`));
  check('save disabled when clean', await ev(`document.getElementById('btn-save').disabled === true`));
  await shot('editor.png');

  // edit -> dirty -> Ctrl+S
  await ev(`(() => { const e = document.getElementById('editor'); e.focus(); e.value += '\\nEdited line.'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  check('dirty dot visible', await ev(`!document.getElementById('dirty-dot').classList.contains('hidden')`));
  check('save enabled+dirty class when dirty', await ev(`document.getElementById('btn-save').disabled === false && document.getElementById('btn-save').classList.contains('dirty')`));
  check('status shows Ln/Col', /Ln \d+, Col \d+/.test(await ev(`document.getElementById('doc-status').textContent`)));
  check('status shows Ln/Col | chars with pipe separator', /Ln \d+, Col \d+ \| \d+ chars/.test(await ev(`document.getElementById('doc-status').textContent`)));
  check('status lives in bottom bar, left of Aa', await ev(`(() => { const st = document.getElementById('doc-status'); const aa = document.getElementById('btn-appearance').getBoundingClientRect(); const r = st.getBoundingClientRect(); return document.getElementById('controls-row').contains(st) && !document.getElementById('doc-bar').contains(st) && r.right <= aa.left + 1 && r.width > 0; })()`));
  check('dirty dot sits immediately right of the file name', await ev(`(() => { const t = document.getElementById('doc-title').getBoundingClientRect(); const d = document.getElementById('dirty-dot').getBoundingClientRect(); const c = document.getElementById('btn-close-doc').getBoundingClientRect(); return d.left >= t.right - 1 && (d.left - t.right) < 16 && d.right < c.left; })()`));
  check('New/Open hidden in the editor bottom bar (start page only)', await ev(`document.getElementById('btn-new').classList.contains('hidden') && document.getElementById('btn-open').classList.contains('hidden') && !document.getElementById('btn-save').classList.contains('hidden')`));
  check('release button hidden in editor mode (start page only)', await ev(`document.getElementById('btn-release').classList.contains('hidden')`));
  check('bottom bar has no Wrap button', await ev(`!document.getElementById('controls-row').contains(document.getElementById('btn-wrap'))`));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'s', ctrlKey:true, bubbles:true, cancelable:true}))`);
  await sleep(200);
  check('Ctrl+S is NOT intercepted (still dirty)', await ev(`!document.getElementById('dirty-dot').classList.contains('hidden')`));
  const layoutBefore = await ev(`(() => { const v = document.getElementById('viewport').getBoundingClientRect(); const c = document.getElementById('controls-row').getBoundingClientRect(); const d = document.getElementById('doc-bar').getBoundingClientRect(); return v.top + ',' + v.height + ',' + c.top + ',' + d.height; })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  check('dirty cleared after Save button', await ev(`document.getElementById('dirty-dot').classList.contains('hidden')`));
  check('saved notice shown', (await ev(`document.getElementById('notice').textContent`)).includes('Saved shoot-notes.txt'));
  const layoutAfter = await ev(`(() => { const v = document.getElementById('viewport').getBoundingClientRect(); const c = document.getElementById('controls-row').getBoundingClientRect(); const d = document.getElementById('doc-bar').getBoundingClientRect(); return v.top + ',' + v.height + ',' + c.top + ',' + d.height; })()`);
  check('notice overlays without reflowing layout', layoutAfter === layoutBefore, { layoutBefore, layoutAfter });
  check('notice pinned directly above the bottom bar', await ev(`(() => { const n = document.getElementById('notice'); const cs = getComputedStyle(n); const nr = n.getBoundingClientRect(); const cr = document.getElementById('controls-row').getBoundingClientRect(); const vr = document.getElementById('viewport').getBoundingClientRect(); return cs.position === 'absolute' && Math.abs(nr.bottom - cr.top) < 2 && Math.abs(nr.bottom - vr.bottom) < 2 && n.parentElement === document.getElementById('viewport'); })()`));
  await sleep(3400);
  check('notice auto-hides after ~3 seconds', await ev(`document.getElementById('notice').classList.contains('hidden')`));
  const savedDemo = await ev(`(JSON.parse(localStorage.getItem('notesmaker.demoFiles')||'{}'))['c:\\\\users\\\\demo\\\\documents\\\\notesmaker\\\\shoot-notes.txt']`);
  check('demo fs persisted edited text', typeof savedDemo === 'string' && savedDemo.includes('Edited line.'), savedDemo && savedDemo.slice(-30));

  // font size controls live in the Aa popover now, not the bottom bar
  check('font group NOT in bottom bar', await ev(`!document.getElementById('controls-row').contains(document.getElementById('btn-font-in'))`));
  check('font group inside appearance popover', await ev(`document.getElementById('appearance-pop').contains(document.getElementById('btn-font-in'))`));

  // appearance popover: theme + mono + font size
  await ev(`document.getElementById('btn-appearance').click()`);
  check('appearance popover open', await ev(`!document.getElementById('appearance-pop').classList.contains('hidden')`));
  check('font size row sits above line spacing row', await ev(`(() => { const f = document.getElementById('btn-font-in').getBoundingClientRect(); const l = document.getElementById('line-down').getBoundingClientRect(); return f.bottom <= l.top + 1; })()`));
  await shot('appearance-popover.png');
  await ev(`document.getElementById('btn-font-in').click()`);
  check('font label 13px after +', (await ev(`document.getElementById('btn-font-label').textContent`)).includes('13 px'));
  await ev(`document.getElementById('btn-font-label').click()`);
  check('font label resets to 12px', (await ev(`document.getElementById('btn-font-label').textContent`)).includes('12 px'));
  await ev(`document.querySelector('[data-theme="light"]').click()`);
  const edBg = await ev(`getComputedStyle(document.getElementById('editor-wrap')).getPropertyValue('--ed-bg')`);
  check('light theme bg applied', /#ffffff|255/.test(edBg), edBg);
  await ev(`document.querySelector('[data-font="mono"]').click()`);
  const edFont = await ev(`document.getElementById('editor-wrap').style.getPropertyValue('--ed-font')`);
  check('mono font applied', /Consolas/.test(edFont), edFont);
  await ev(`document.querySelector('[data-theme="dark"]').click()`);
  await ev(`document.querySelector('[data-font="sans"]').click()`);
  await ev(`document.getElementById('line-up').click()`);
  check('line spacing 1.75 after +', (await ev(`document.getElementById('line-value').textContent`)) === '1.75');
  await ev(`document.getElementById('line-value').click()`);
  check('line spacing resets 1.5', (await ev(`document.getElementById('line-value').textContent`)) === '1.5');
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}))`);
  check('Escape closes popover', await ev(`document.getElementById('appearance-pop').classList.contains('hidden')`));

  // Word Wrap + Status Bar: two toggle buttons side by side in the Aa popover
  check('Word Wrap + Status Bar buttons inside popover', await ev(`document.getElementById('appearance-pop').contains(document.getElementById('btn-wrap')) && document.getElementById('appearance-pop').contains(document.getElementById('btn-show-status'))`));
  check('old separate caret/count toggles are gone', await ev(`document.getElementById('btn-show-caret') === null && document.getElementById('btn-show-count') === null`));
  await ev(`document.getElementById('btn-appearance').click()`);
  check('Word Wrap and Status Bar side by side, at the very bottom below line spacing', await ev(`(() => { const w = document.getElementById('btn-wrap').getBoundingClientRect(); const s = document.getElementById('btn-show-status').getBoundingClientRect(); const l = document.getElementById('line-down').getBoundingClientRect(); return w.right <= s.left + 1 && Math.abs(w.top - s.top) < 3 && w.top >= l.bottom - 1; })()`));
  check('toggle labels are Word Wrap / Status Bar', (await ev(`document.getElementById('btn-wrap').textContent.trim()`)) === 'Word Wrap' && (await ev(`document.getElementById('btn-show-status').textContent.trim()`)) === 'Status Bar');
  await ev(`document.getElementById('btn-wrap').click()`);
  check('wrap off state', (await ev(`document.getElementById('editor').getAttribute('wrap')`)) === 'off');
  check('Word Wrap button loses active state, label unchanged', await ev(`!document.getElementById('btn-wrap').classList.contains('active') && document.getElementById('btn-wrap').textContent.trim() === 'Word Wrap'`));
  await ev(`document.getElementById('btn-wrap').click()`);
  check('wrap back on', (await ev(`document.getElementById('editor').getAttribute('wrap')`)) === 'soft');
  // Status Bar toggle off: whole bottom-bar status hides; on: returns with |
  await ev(`document.getElementById('btn-show-status').click()`);
  check('Status Bar off hides the bottom-bar status', await ev(`document.getElementById('doc-status').classList.contains('hidden')`));
  check('showStatus=false persisted in appearance', (await ev(`JSON.parse(localStorage.getItem('notesmaker.appearance')||'{}').showStatus`)) === false);
  await ev(`document.getElementById('btn-show-status').click()`);
  check('showStatus=true persisted back', (await ev(`JSON.parse(localStorage.getItem('notesmaker.appearance')||'{}').showStatus`)) === true);
  check('Status Bar on brings back Ln/Col | chars', await ev(`!document.getElementById('doc-status').classList.contains('hidden')`) && /Ln \d+, Col \d+ \| \d+ chars/.test(await ev(`document.getElementById('doc-status').textContent`)));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}))`);
  check('Escape closes popover after toggles', await ev(`document.getElementById('appearance-pop').classList.contains('hidden')`));

  // new untitled (via the start page now) -> save as modal (demo)
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(200);
  await ev(`document.getElementById('btn-new').click()`);
  await sleep(200);
  check('untitled doc bar', (await ev(`document.getElementById('doc-title').textContent`)) === 'Untitled');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'hello\\nworld'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(200);
  check('save-as modal opens for untitled', await ev(`!document.getElementById('modal-path').classList.contains('hidden')`));
  check('toolbar inert while the path sheet is open (New cannot steal the flow)', await ev(`(() => { document.getElementById('btn-new').click(); return !document.getElementById('modal-path').classList.contains('hidden') && document.getElementById('modal-confirm').classList.contains('hidden'); })()`));
  const suggested = await ev(`document.getElementById('path-input').value`);
  check('save-as suggests Untitled.txt in notes folder', /Untitled\.txt$/.test(suggested) && /NotesMaker/.test(suggested), suggested);
  await ev(`(() => { document.getElementById('path-input').value = 'C:\\\\Users\\\\Demo\\\\Documents\\\\NotesMaker\\\\todo.txt'; })()`);
  await ev(`document.getElementById('btn-path-apply').click()`);
  await sleep(300);
  check('saved as todo.txt', (await ev(`document.getElementById('doc-title').textContent`)) === 'todo.txt');
  check('todo.txt in demo fs', await ev(`!!JSON.parse(localStorage.getItem('notesmaker.demoFiles')||'{}')['c:\\\\users\\\\demo\\\\documents\\\\notesmaker\\\\todo.txt']`));

  // dirty close guard -> discard -> home
  await ev(`(() => { const e = document.getElementById('editor'); e.value += '!'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(200);
  check('unsaved-changes confirm appears', await ev(`!document.getElementById('modal-confirm').classList.contains('hidden')`));
  await shot('confirm-discard.png');
  // Escape cancels the guard: editor stays open and dirty
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}))`);
  await sleep(150);
  check('Escape cancels confirm, buffer untouched', await ev(`document.getElementById('modal-overlay').classList.contains('hidden') && document.getElementById('doc-title').textContent === 'todo.txt' && !document.getElementById('dirty-dot').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(200);
  check('confirm reappears on second close', await ev(`!document.getElementById('modal-confirm').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(200);
  check('discard returns home', await ev(`!document.getElementById('home').classList.contains('hidden')`));
  const listNames = await ev(`Array.from(document.querySelectorAll('.file-row .row-title')).map(e => e.textContent).join(',')`);
  check('todo.txt in recents right after pinned block', listNames.startsWith('shoot-notes.txt,todo.txt,'), listNames);

  // a cancelled save-as must not leave a queued action behind
  await ev(`document.getElementById('btn-new').click()`);
  await sleep(200);
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'q'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(200);
  await ev(`document.getElementById('btn-path-cancel').click()`);
  await sleep(150);
  check('cancelled save-as keeps the dirty untitled buffer', await ev(`document.getElementById('doc-title').textContent === 'Untitled' && !document.getElementById('dirty-dot').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(150);
  await openViaPathModal('C:\\Users\\Demo\\Documents\\NotesMaker\\todo.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value += '!'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(300);
  check('plain Save after a cancelled save-as stays on the file', (await ev(`document.getElementById('doc-title').textContent`)) === 'todo.txt');
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);

  // invalid extension rejected inside the path-entry sheet (modal stays open)
  await openViaPathModal('C:\\media\\movie.mp4');
  check('mp4 rejected in path sheet error', /plain-text/.test(await ev(`document.getElementById('path-modal-error').textContent`)));
  check('path sheet still open after reject', await ev(`!document.getElementById('modal-path').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-path-cancel').click()`);
  await sleep(150);
  check('still on home after reject', await ev(`!document.getElementById('home').classList.contains('hidden')`));

  // missing file notice (via the path sheet)
  await openViaPathModal('C:\\Users\\Demo\\Documents\\NotesMaker\\missing.txt');
  check('missing file notice', /not found/i.test(await ev(`document.getElementById('notice').textContent`)));

  // open by relative name (notes folder) via the path sheet
  await openViaPathModal('voiceover.srt');
  check('relative path opens from notes folder', (await ev(`document.getElementById('doc-title').textContent`)) === 'voiceover.srt');
  check('srt icon/content ok', (await ev(`document.getElementById('editor').value`)).includes('00:00:01,000'));

  // back home clean; a quoted path unwraps and opens
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(200);
  await openViaPathModal('"C:\\Users\\Demo\\Documents\\NotesMaker\\ideas.md"');
  check('quoted path opens', (await ev(`document.getElementById('doc-title').textContent`)) === 'ideas.md');
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(200);

  // a long file opens at the very top (caret at start, no end-scroll)
  await ev(`(() => { const m = JSON.parse(localStorage.getItem('notesmaker.demoFiles') || '{}'); m['c:\\\\users\\\\demo\\\\documents\\\\notesmaker\\\\long.txt'] = new Array(301).join('a long line of text for scrolling\\n'); localStorage.setItem('notesmaker.demoFiles', JSON.stringify(m)); })()`);
  await openViaPathModal('C:\\Users\\Demo\\Documents\\NotesMaker\\long.txt');
  await sleep(200);
  check('long file opens scrolled to the top with caret at start', await ev(`(() => { const e = document.getElementById('editor'); return e.scrollTop === 0 && e.scrollLeft === 0 && e.selectionStart === 0; })()`), await ev(`document.getElementById('editor').scrollTop + '/' + document.getElementById('editor').selectionStart`));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(200);

  // back home clean, pin toggle persists
  await sleep(200);
  await ev(`(() => { const rows = document.querySelectorAll('.file-row'); for (const r of rows) { if (r.querySelector('.row-title').textContent === 'voiceover.srt') r.querySelectorAll('.row-btn')[1].click(); } })()`);
  await sleep(200);
  const pinnedNames = await ev(`JSON.parse(localStorage.getItem('notesmaker.files')||'[]').filter(f=>f.pinned).map(f=>f.name).join(',')`);
  check('pin persists in store', pinnedNames.includes('voiceover.srt') && pinnedNames.includes('shoot-notes.txt'), pinnedNames);

  // Narrow panel: the file NAME keeps priority, the path yields/hides first
  await ev(`document.getElementById('app').style.width = '240px';`);
  await sleep(400);
  check('narrow panel: file names shown in full (no ellipsis)', await ev(`document.querySelectorAll('.file-row').length > 0 && Array.from(document.querySelectorAll('.file-row')).every(r => { const t = r.querySelector('.row-title'); return t.scrollWidth <= t.clientWidth + 1; })`));
  check('narrow panel: path yields before the name (ellipsized or hidden)', await ev(`(() => { const r = document.querySelector('.file-row'); if (!r) return false; const p = r.querySelector('.row-path'); return p.clientWidth < p.scrollWidth; })()`), await ev(`(() => { const r = document.querySelector('.file-row'); if (!r) return 'no rows'; const t = r.querySelector('.row-title'); const p = r.querySelector('.row-path'); const a = document.getElementById('app').getBoundingClientRect(); return 'appW=' + a.width + ' rowW=' + r.getBoundingClientRect().width + ' title=' + t.clientWidth + '/' + t.scrollWidth + ' path=' + p.clientWidth + '/' + p.scrollWidth; })()`));
  await ev(`document.getElementById('app').style.width = '';`);
  await sleep(300);

  // Row actions overlay: unhovered the path fills the full row width;
  // hovered, the buttons appear on top and the path fades beneath them.
  check('unhovered: path extends under the (invisible) actions zone', await ev(`(() => { const r = document.querySelector('.file-row'); const p = r.querySelector('.row-path').getBoundingClientRect(); const a = r.querySelector('.row-actions').getBoundingClientRect(); return p.right > a.left && getComputedStyle(r.querySelector('.row-actions')).opacity === '0' && getComputedStyle(r.querySelector('.row-actions')).position === 'absolute'; })()`));
  const rowPt = await ev(`(() => { const r = document.querySelector('.file-row').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rowPt.x, y: rowPt.y });
  await sleep(250);
  check('hovered: row actions appear over the path', await ev(`getComputedStyle(document.querySelector('.file-row .row-actions')).opacity === '1'`));
  check('hovered: path truncates before the × button (padding reserves buttons zone)', await ev(`(() => { const p = document.querySelector('.file-row .row-path'); return getComputedStyle(p).paddingRight === '57px'; })()`));
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rowPt.x, y: rowPt.y + 300 });
  await sleep(150);

  // Scrollbar cursor: over the gutter -> standard arrow, over text -> text cursor (inline cleared)
  await ev(`document.querySelectorAll('.file-row')[0].click()`);
  await sleep(200);
  await ev(`(() => { const e = document.getElementById('editor'); e.value = new Array(300).join('a long line of text for scrolling\\n'); e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await sleep(200);
  check('editor has a vertical scrollbar with overflowing content', await ev(`document.getElementById('editor').clientWidth < document.getElementById('editor').offsetWidth`));
  await ev(`(() => { const e = document.getElementById('editor'); const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('mousemove', {bubbles:true, clientX: r.right - 3, clientY: r.top + 12})); })()`);
  check('cursor over the scrollbar gutter is the standard arrow', (await ev(`document.getElementById('editor').style.cursor`)) === 'default');
  await ev(`(() => { const e = document.getElementById('editor'); const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('mousemove', {bubbles:true, clientX: r.left + 24, clientY: r.top + 12})); })()`);
  check('cursor over the text area is restored (UA text cursor)', (await ev(`document.getElementById('editor').style.cursor`)) === '');

  // Tab inserts tab
  await ev(`(() => { const e = document.getElementById('editor'); e.value = 'x'; })()`);
  await ev(`(() => { const e = document.getElementById('editor'); e.focus(); e.setSelectionRange(0,0); e.dispatchEvent(new KeyboardEvent('keydown', {key:'Tab', bubbles:true, cancelable:true})); })()`);
  check('Tab inserted at caret', (await ev(`document.getElementById('editor').value`)).startsWith('\t'));
  await ev(`document.execCommand('undo')`);
  check('Tab insertion is undoable (native undo stack kept)', (await ev(`document.getElementById('editor').value`)) === 'x');

  // Empty start page: empty-state block (title + formats) centered; gone when files exist (checked above)
  await ev(`localStorage.removeItem('notesmaker.files'); localStorage.removeItem('notesmaker.lastFile');`);
  await send('Page.reload');
  for (let i = 0; i < 40; i++) { if ((await ev('document.readyState').catch(() => null)) === 'complete') break; await sleep(250); }
  await sleep(500);
  await ev(`window.__cspViolations = []; document.addEventListener('securitypolicyviolation', function (e) { window.__cspViolations.push(e.violatedDirective || e.effectiveDirective || 'unknown'); });`);
  check('empty list shows centered empty-state block.', await ev(`(() => { const el = document.querySelector('.home-empty'); if (!el) return false; const r = el.getBoundingClientRect(); const cy = r.top + r.height / 2; const vy = window.innerHeight / 2; return el.textContent.includes('Create or open a file to get started') && Math.abs(cy - vy) < 40 && document.querySelectorAll('.file-row').length === 0; })()`));

  // Release popover: two link buttons, no version check anywhere
  check('no update-check machinery remains', await ev(`document.getElementById('btn-check-update') === null && document.getElementById('release-status') === null && !document.getElementById('btn-release').classList.contains('update-available')`));
  await ev(`document.getElementById('btn-release').click()`);
  await sleep(200);
  check('release popover opens from start page', await ev(`!document.getElementById('release-pop').classList.contains('hidden')`));
  check('popover has [k0v3R] and [Releases] side by side', await ev(`(() => { const a = document.getElementById('btn-author'); const r = document.getElementById('btn-releases'); if (!a || !r) return false; const ra = a.getBoundingClientRect(); const rr = r.getBoundingClientRect(); return a.textContent.trim() === 'k0v3R' && r.textContent.trim() === 'Releases' && ra.right <= rr.left + 1 && Math.abs(ra.top - rr.top) < 3; })()`));
  await ev(`(() => { window.__opened = null; window.open = function (u) { window.__opened = u; return null; }; })()`);
  await ev(`document.getElementById('btn-author').click()`);
  check('k0v3R button opens the author profile', String(await ev(`window.__opened`)) === 'https://github.com/k0v3R');
  await ev(`document.getElementById('btn-releases').click()`);
  check('Releases button opens the releases page', String(await ev(`window.__opened`)) === 'https://github.com/k0v3R/NotesMaker/releases');
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}))`);
  check('Escape closes release popover', await ev(`document.getElementById('release-pop').classList.contains('hidden')`));

  // ---- textarea EOL normalisation matches the fast dirty check
  await ev(`document.getElementById('btn-new').click()`);
  await sleep(150);
  const norm = await ev(`(() => { const e = document.getElementById('editor'); e.value = 'a\\r\\nb\\rc'; e.dispatchEvent(new Event('input', {bubbles:true})); return e.value; })()`);
  check('textarea normalises CRLF/CR to LF for dirty comparisons', norm === 'a\nb\nc', JSON.stringify(norm));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(120);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(120);

  // ---- Windows path validation in the path sheet
  await ev(`document.getElementById('btn-open').click()`);
  await sleep(150);
  check('path sheet has a label and aria-describedby wiring', await ev(`!!document.querySelector('label[for="path-input"]') && (document.getElementById('path-input').getAttribute('aria-describedby') || '').indexOf('path-modal-hint') !== -1 && (document.getElementById('path-input').getAttribute('aria-describedby') || '').indexOf('path-modal-error') !== -1`));
  const badPaths = [
    ['C:\\Users\\Demo\\Documents\\NotesMaker\\evil.txt:stream', /Colons are only allowed/, 'ADS colon rejected'],
    ['C:\\Users\\Demo\\Documents\\NotesMaker\\CON.txt', /Reserved Windows device names/, 'reserved device name rejected'],
    ['NUL', /Reserved Windows device names/, 'bare reserved name rejected'],
    ['C:\\Users\\Demo\\Documents\\NotesMaker\\dot.', /cannot end with a dot or a space/, 'trailing dot rejected'],
    ['C:\\Users\\Demo\\Documents\\NotesMaker\\bad \\file.txt', /cannot end with a dot or a space/, 'trailing space in a segment rejected'],
    ['\\\\?\\C:\\Users\\Demo\\Documents\\NotesMaker\\x.txt', /unsupported characters/, 'extended namespace path rejected'],
    ['\\\\.\\C:\\Users\\Demo\\Documents\\NotesMaker\\x.txt', /Device-namespace/, 'device namespace path rejected'],
    ['C:\\Users\\Demo\\Documents\\NotesMaker\\a?b.txt', /unsupported characters/, 'wildcard character rejected']
  ];
  for (const [badPath, rx, label] of badPaths) {
    await ev(`(() => { document.getElementById('path-input').value = ${JSON.stringify(badPath)}; document.getElementById('btn-path-apply').click(); })()`);
    await sleep(80);
    const errText = await ev(`document.getElementById('path-modal-error').textContent`);
    const stillOpen = await ev(`!document.getElementById('modal-path').classList.contains('hidden')`);
    check('path validation: ' + label, rx.test(errText) && stillOpen, errText);
  }
  check('invalid path marks the input aria-invalid', await ev(`document.getElementById('path-input').getAttribute('aria-invalid') === 'true'`));
  await ev(`document.getElementById('btn-path-cancel').click()`);
  await sleep(100);

  await ev(`(() => {
    const m = JSON.parse(localStorage.getItem('notesmaker.demoFiles') || '{}');
    m['c:\\\\users\\\\demo\\\\documents\\\\notesmaker\\\\upper.txt'] = 'upper';
    m['c:\\\\users\\\\demo\\\\documents\\\\notesmaker\\\\.gitconfig'] = '[core]\\n';
    m['c:\\\\users\\\\demo\\\\documents\\\\notesmaker\\\\dropme.txt'] = 'drop';
    m['c:\\\\users\\\\demo\\\\documents\\\\notesmaker\\\\big-demo.txt'] = 'seed';
    localStorage.setItem('notesmaker.demoFiles', JSON.stringify(m));
  })()`);
  await openViaPathModal('UPPER.TXT');
  check('uppercase extension is accepted', (await ev(`document.getElementById('doc-title').textContent`)) === 'UPPER.TXT');
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await openViaPathModal('.gitconfig');
  check('dotfile opens as an extension-less text file', (await ev(`document.getElementById('doc-title').textContent`)) === '.gitconfig');
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await openViaPathModal('\\\\server\\share\\notes.txt');
  const missingNotice = await ev(`({ text: document.getElementById('notice').textContent, role: document.getElementById('notice').getAttribute('role'), live: document.getElementById('notice').getAttribute('aria-live') })`);
  check('UNC path passes validation and fails only as a missing file', /File not found/.test(missingNotice.text) && await ev(`!document.getElementById('home').classList.contains('hidden')`), missingNotice.text);
  check('error notice uses role=alert and assertive live region', missingNotice.role === 'alert' && missingNotice.live === 'assertive', missingNotice);

  // ---- a file drop is ignored while a modal sheet is open
  await ev(`document.getElementById('btn-open').click()`);
  await sleep(150);
  await ev(`(() => {
    const evt = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(evt, 'dataTransfer', { value: { files: [{ path: 'C:\\\\Users\\\\Demo\\\\Documents\\\\NotesMaker\\\\dropme.txt' }] } });
    document.dispatchEvent(evt);
  })()`);
  await sleep(200);
  check('drop is ignored while a modal sheet is open', await ev(`!document.getElementById('modal-path').classList.contains('hidden') && document.getElementById('editor-wrap').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-path-cancel').click()`);
  await sleep(100);

  // ---- demo backend enforces the 4 MB cap in UTF-8 bytes, not JS characters
  await openViaPathModal('big-demo.txt');
  await ev(`(() => { const e = document.getElementById('editor'); e.value = new Array(2097154).join(String.fromCharCode(1103)); e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(400);
  const demoNotice = await ev(`document.getElementById('notice').textContent`);
  const demoStored = await ev(`(JSON.parse(localStorage.getItem('notesmaker.demoFiles') || '{}'))['c:\\\\users\\\\demo\\\\documents\\\\notesmaker\\\\big-demo.txt']`);
  check('demo backend rejects a >4 MB UTF-8 buffer even below 4M chars', /4 MB/.test(demoNotice) && demoStored === 'seed', demoNotice);
  check('demo oversized write keeps the buffer dirty', await ev(`!document.getElementById('dirty-dot').classList.contains('hidden')`));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(150);

  // ---- recents row keyboard access, Aa/Release ARIA, modal focus trap/restore
  const rowInfo = await ev(`(() => { const rows = Array.from(document.querySelectorAll('.file-row')); const r = rows.find(function (x) { return x.querySelector('.row-title').textContent === 'UPPER.TXT'; }); if (!r) return null; const pin = r.querySelectorAll('.row-btn')[1]; return { tab: r.getAttribute('tabindex'), aria: r.getAttribute('aria-label'), pinPressed: pin && pin.getAttribute('aria-pressed') }; })()`);
  check('recents row is keyboard-focusable with an accessible label', !!rowInfo && rowInfo.tab === '0' && /UPPER\.TXT/.test(rowInfo.aria) && rowInfo.pinPressed === 'false', rowInfo);
  await ev(`(() => { const rows = Array.from(document.querySelectorAll('.file-row')); const r = rows.find(function (x) { return x.querySelector('.row-title').textContent === 'UPPER.TXT'; }); r.focus(); r.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
  await sleep(250);
  check('recents row opens with Enter', (await ev(`document.getElementById('doc-title').textContent`)) === 'UPPER.TXT');
  await ev(`document.getElementById('btn-appearance').click()`);
  check('Aa popover exposes aria-expanded and aria-pressed', await ev(`document.getElementById('btn-appearance').getAttribute('aria-expanded') === 'true' && document.getElementById('btn-wrap').getAttribute('aria-pressed') === 'true'`));
  await ev(`document.getElementById('btn-wrap').click()`);
  check('Word Wrap toggle updates aria-pressed', await ev(`document.getElementById('btn-wrap').getAttribute('aria-pressed') === 'false'`));
  await ev(`document.getElementById('btn-wrap').click()`);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  await sleep(100);
  await ev(`(() => { const e = document.getElementById('editor'); e.value += '!'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await ev(`document.getElementById('btn-save').click()`);
  await sleep(250);
  check('saved info notice uses role=status and polite live region', await ev(`document.getElementById('notice').getAttribute('role') === 'status' && document.getElementById('notice').getAttribute('aria-live') === 'polite'`));
  check('dirty cleared after the keyboard-opened file save', await ev(`document.getElementById('dirty-dot').classList.contains('hidden')`));
  await ev(`(() => { const e = document.getElementById('editor'); e.value += '?'; e.dispatchEvent(new Event('input', {bubbles:true})); const b = document.getElementById('btn-close-doc'); b.focus(); b.click(); })()`);
  await sleep(150);
  check('confirm sheet focuses its primary action', await ev(`document.activeElement.id === 'btn-confirm-primary'`));
  await ev(`(() => { document.getElementById('btn-confirm-cancel').focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); })()`);
  check('modal Tab wraps from last to first control', await ev(`document.activeElement.id === 'btn-confirm-primary'`));
  await ev(`(() => { document.getElementById('btn-confirm-primary').focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, shiftKey: true })); })()`);
  check('modal Shift+Tab wraps from first to last control', await ev(`document.activeElement.id === 'btn-confirm-cancel'`));
  await ev(`document.getElementById('btn-confirm-cancel').click()`);
  await sleep(150);
  check('closing a modal returns focus to its trigger', await ev(`document.activeElement && document.activeElement.id === 'btn-close-doc'`));
  await ev(`document.getElementById('btn-close-doc').click()`);
  await sleep(150);
  await ev(`document.getElementById('btn-confirm-discard').click()`);
  await sleep(150);

  await ev(`document.getElementById('btn-release').click()`);
  await sleep(120);
  check('release popover toggles aria-expanded', await ev(`document.getElementById('btn-release').getAttribute('aria-expanded') === 'true'`));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  check('release popover aria-expanded resets on close', await ev(`document.getElementById('btn-release').getAttribute('aria-expanded') === 'false'`));

  // ---- localStorage write failures surface once instead of failing silently
  await ev(`(() => { window.__origSetItem = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error('quota'); }; const row = document.querySelector('.file-row'); row.querySelectorAll('.row-btn')[1].click(); })()`);
  await sleep(150);
  check('localStorage failure shows a one-time settings warning', /local storage/i.test(await ev(`document.getElementById('notice').textContent`)), await ev(`document.getElementById('notice').textContent`));
  await ev(`Storage.prototype.setItem = window.__origSetItem;`);

  const cspViolations = await ev(`window.__cspViolations || []`);
  check('no CSP violations during the run', cspViolations.length === 0, cspViolations);

  check('no uncaught page exceptions during the run', pageErrors.length === 0, pageErrors.slice(0, 3));

  console.log(`\n${passed} passed, ${failed} failed`);
} finally {
  stopBrowser();
  server.close();
}
process.exit(failed ? 1 : 0);
