#!/usr/bin/env node
// End-to-end tests of the editor page: a real server on a throwaway paper,
// a real (headless) Chrome driven through the DevTools protocol, real key
// presses, typing and pasting, and the bytes on disk checked after saving.
// No dependencies beyond Node 22 (built-in WebSocket) and Chrome/Chromium.
//
//   node tests/e2e.js               # every test
//   node tests/e2e.js paste wrap    # only tests whose name contains a word
//   E2E_SHARD=1/6 node tests/e2e.js   # the first of six parts
//   CHROME=/path/to/chrome node tests/e2e.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.dirname(__dirname);
const PY = fs.existsSync(path.join(ROOT, '.venv/bin/python')) ? path.join(ROOT, '.venv/bin/python') : 'python3';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// No sound from a test, ever: Chrome is muted, and neither it nor the servers
// can reach the sound server or the system's speech service, and no text goes
// to a voice on the network.
const SILENT = { PE_NO_FILE_DIALOG: '1', PE_LOCAL_VOICES: '1', PULSE_SERVER: 'unix:/nonexistent', PIPEWIRE_REMOTE: 'nonexistent', SPEECHD_ADDRESS: 'unix_socket:/nonexistent', ALSA_CONFIG_PATH: '/dev/null' };
const CHROME = {};   // the browser, for tests that open another tab

// ------------------------------------------------------------ the paper

const MAIN = String.raw`\documentclass{article}
\usepackage{amsmath}
\newcommand{\Adv}{\mathsf{Adv}}
\begin{document}
\section{Introduction}\label{sec:intro}
The quick brown fox jumps over the lazy dog.
We study $x^2 + y^2$ here.

A second paragraph about encryption schemes.

\section{Related work}
Other papers exist.

\input{sections/body}

\begin{figure}[t]
\centering
\fbox{box}
\caption{A caption here.}\label{fig:one}
\end{figure}

\begin{lstlisting}
code line
\end{lstlisting}

\section{Conclusion}
\begin{quote}
A quoted sentence from another paper.
\end{quote}

Final words of the paper.
\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;
const BIB = String.raw`@inproceedings{GM84,
  author = {Shafi Goldwasser and Silvio Micali},
  title = {Probabilistic Encryption},
  year = {1984},
}
`;
const BODY = String.raw`\section{Body}\label{sec:body}
Body text with a formula $\Adv$ and more words.

\subsection{Details}
Detail text lives here.
`;
const OTHER = '\\documentclass{article}\n\\begin{document}\nThe other document.\n\\end{document}\n';
const FILES = { 'main.tex': MAIN, 'sections/body.tex': BODY, 'other.tex': OTHER, 'refs.bib': BIB };

// A free port, kept for this process among all the test runs of this computer:
// two runs that started together could be given the same one, and then both
// drove the same window.
const PORTS = path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'pe-ports'), MY_PORTS = [];
process.on('exit', () => { for (const f of MY_PORTS) fs.rmSync(f, { force: true }); });
function reserved(port) {
  const file = path.join(PORTS, String(port));
  fs.mkdirSync(PORTS, { recursive: true });
  try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); MY_PORTS.push(file); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  // left by a run that was killed: cleared after an hour, and not used now
  try { if (Date.now() - fs.statSync(file).mtimeMs > 3600e3) { try { process.kill(+fs.readFileSync(file, 'utf8'), 0); } catch (e) { fs.rmSync(file, { force: true }); } } } catch (e) { /* gone meanwhile */ }
  return false;
}
async function freePort() {
  for (;;) {
    const port = await new Promise((res) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
    });
    if (reserved(port)) return port;
  }
}

async function waitHttp(url, tries = 150) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return r; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('no answer from ' + url);
}

// ------------------------------------------------------------ DevTools

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) rej(new Error(m.error.message)); else res(m.result);
      } else if (m.method) for (const h of this.handlers) h(m);
    };
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    return new CDP(ws);
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  on(h) { this.handlers.push(h); }
}

function findChrome() {
  const cands = [process.env.CHROME, 'google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser'];
  for (const c of cands) {
    if (!c) continue;
    try { execFileSync('which', [c], { stdio: 'ignore' }); return c; } catch (e) { /* next */ }
    if (fs.existsSync(c)) return c;
  }
  return null;
}

// One page of the editor, with helpers that act as a user would.
class Page {
  constructor(cdp, sessionId) {
    this.cdp = cdp; this.sid = sessionId; this.dialogs = []; this.dialogAnswer = true; this.errors = []; this.consoleErrors = [];
    cdp.on((m) => {
      if (m.sessionId !== this.sid) return;
      if (m.method === 'Page.javascriptDialogOpening') {
        this.dialogs.push(m.params.message);
        this.send('Page.handleJavaScriptDialog', { accept: this.dialogAnswer }).catch(() => {});
      }
      // a question of the page with yes and no, or for a line of text (sure() and
      // askLine() in app.js): answered as a native one is, with what window.ANSWER says
      if (m.method === 'Runtime.bindingCalled' && m.params.name === 'peAsked') this.answering = this.answer(m.params.payload);
      if (m.method === 'Fetch.requestPaused') {
        const id = m.params.requestId;
        if (m.params.request.url.includes('__probe')) {
          this.probed = true;
          this.send('Fetch.fulfillRequest', { requestId: id, responseCode: 204 }).catch(() => {});
        } else if (this.saveMode === 'fail') {
          this.send('Fetch.fulfillRequest', { requestId: id, responseCode: 500, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
            body: Buffer.from(JSON.stringify({ error: 'disk on fire' })).toString('base64') }).catch(() => {});
        } else if (this.saveMode === 'drop') {
          this.send('Fetch.failRequest', { requestId: id, errorReason: 'ConnectionReset' }).catch(() => {});
        } else if (this.saveMode) this.held.push(id);
        else this.send('Fetch.continueRequest', { requestId: id }).catch(() => {});
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
        this.consoleErrors.push(m.params.args.map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' '));
      if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    });
  }
  send(method, params) { return this.cdp.send(method, params, this.sid); }
  async answerQuestions() {
    const source = `new MutationObserver(() => {
      const box = document.getElementById('askbox');
      if (!box || box.hidden) { window.__asked = null; return; }
      if (window.__asked === box.answer || !window.peAsked) return;
      window.__asked = box.answer;
      peAsked(JSON.stringify({ kind: box.dataset.kind, text: box.textContent, tidy: !!box.querySelector('.tidy') }));
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });`;
    await this.send('Runtime.addBinding', { name: 'peAsked' });
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source });
  }
  async answer(payload) {
    const { kind, text } = JSON.parse(payload);
    if (!kind && !this.askAnswer) return;             // a test answers it itself
    this.dialogs.push(text);
    await this.send('Runtime.evaluate', { expression: `(() => {
      const all = [...document.querySelectorAll('#ask-actions button')], want = ${JSON.stringify(kind ? null : this.askAnswer)};
      if (${JSON.stringify(kind)} === 'line' && window.ANSWER !== undefined) document.getElementById('ask-field').value = window.ANSWER;
      const b = want ? all.find((x) => x.textContent === want) : all[${this.dialogAnswer ? 0 : 1}];
      if (b) b.click();
    })()` }).catch(() => {});
  }
  // saves on their way to the server: 'hold' them (release() lets them go),
  // 'fail' them with a 500, 'drop' the connection; null: normal
  async interceptSaves(mode) {
    this.saveMode = mode; this.held = this.held || [];
    if (mode) {
      await this.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/save*', requestStage: 'Request' }] });
      // under load Chrome can answer Fetch.enable before the interception is
      // in place, and the next save would reach the server: wait until a
      // probe request is caught (one that slips through gets a 403: no token)
      this.probed = false;
      for (let i = 0; i < 50 && !this.probed; i++) {
        await this.eval(`fetch('/api/save?__probe', { method: 'POST' }).catch(() => {}).then(() => 0)`);
        if (!this.probed) await sleep(50);
      }
      if (!this.probed) throw new Error('save interception never became active');
    // (the interception stays on and lets everything through: turned off while a
    // released save is on its way, Chrome now and then ends it with ERR_FAILED)
    } else await this.release();
  }
  async release() {
    const held = this.held || []; this.held = [];
    for (const id of held) await this.send('Fetch.continueRequest', { requestId: id }).catch(() => {});
  }
  async eval(expr) {
    await this.answering;
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + '\n  in ' + expr.slice(0, 200));
    return r.result.value;
  }
  async waitFor(expr, timeout = 8000, what) {
    const t0 = Date.now();
    let missing = null;
    while (Date.now() - t0 < timeout) {
      try {
        missing = null;
        if (await this.eval(expr)) return;
      } catch (e) {
        // asked while the page is reloading: ask again once it is back
        // (or before its scripts have been read; a name that never comes is reported at the end)
        if (/ReferenceError: \S+ is not defined/.test(String(e.message))) missing = e;
        else if (!/navigated or closed|context was destroyed|Cannot find context|not found/i.test(String(e.message))) throw e;
      }
      await sleep(50);
    }
    if (missing) throw missing;
    throw new Error('timed out waiting for ' + (what || expr));
  }
  // a key press; mods: ctrl, alt, shift
  async key(key, mods = {}) {
    const m = (mods.alt ? 1 : 0) | (mods.ctrl ? 2 : 0) | (mods.shift ? 8 : 0);
    const named = { Enter: [13, 'Enter', '\r'], Backspace: [8, 'Backspace', ''], Escape: [27, 'Escape', ''],
      ArrowLeft: [37, 'ArrowLeft', ''], ArrowRight: [39, 'ArrowRight', ''], ArrowUp: [38, 'ArrowUp', ''], ArrowDown: [40, 'ArrowDown', ''], Delete: [46, 'Delete', ''],
      Home: [36, 'Home', ''], End: [35, 'End', ''], Tab: [9, 'Tab', ''], PageUp: [33, 'PageUp', ''], PageDown: [34, 'PageDown', ''] };
    let code, vk, text;
    if (named[key]) [vk, code, text] = named[key];
    else {
      const shifted = { '$': ['Digit4', 52], '(': ['Digit9', 57], ')': ['Digit0', 48], '{': ['BracketLeft', 219],
        '}': ['BracketRight', 221], '"': ['Quote', 222], '[': ['BracketLeft', 219], ']': ['BracketRight', 221],
        "'": ['Quote', 222], '`': ['Backquote', 192], '*': ['Digit8', 56], '_': ['Minus', 189] };
      if (shifted[key]) [code, vk] = shifted[key];
      else if (/^[a-z]$/i.test(key)) {
        code = 'Key' + key.toUpperCase(); vk = key.toUpperCase().charCodeAt(0);
        if (mods.shift) key = key.toUpperCase();
      }
      else if (/^[0-9]$/.test(key)) { code = 'Digit' + key; vk = key.charCodeAt(0); }
      else if (/^F\d+$/.test(key)) { code = key; vk = 111 + +key.slice(1); }
      else { code = ''; vk = 0; }
      text = mods.ctrl || mods.alt || /^F\d+$/.test(key) ? '' : key;
    }
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: m };
    await this.send('Input.dispatchKeyEvent', { ...base, type: text ? 'keyDown' : 'rawKeyDown', text, unmodifiedText: text });
    await this.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
  }
  // a real mouse click in the middle of an element (CSS selector, or a JS
  // expression giving the element when it starts with "js:")
  async click(sel, opts = {}) {
    const expr = sel.startsWith('js:') ? sel.slice(3) : `document.querySelector(${JSON.stringify(sel)})`;
    // scroll it into view, then measure once the blocks around it have their
    // real sizes (off screen they are estimated: the first frame lies)
    // a control in the § menu, on a page of Settings or in a tab of the left
    // column: that is opened first, and Settings closed after, as a user would
    // (a scroll by wheel or key ends the hold of the view after a redraw; this
    // one, by script, has to end it too, or a late block takes the page back)
    const sheet = await this.eval(`(() => { const e = ${expr}; return !!(e && e.closest('#settings') && document.querySelector('#settings').hidden); })()`);
    await this.eval(`(() => { const e = ${expr}; if (e && typeof revealControl === 'function') revealControl(e); if (e && !e.closest('#chrome')) { if (typeof anchorHold === 'function') anchorHold(); e.scrollIntoView({ block: 'center' }); } })()`);
    // until it has stood still for 80 ms: a picture that comes into view loads then, and moves what is below it
    await this.eval(`new Promise((done) => { const t0 = performance.now(); let since = t0, was = null;
      const look = () => { const e = ${expr}, r = e && e.getBoundingClientRect(), now = performance.now(), at = r ? r.left + ' ' + r.top + ' ' + r.width : '';
        if (at !== was) { was = at; since = now; }
        if (now - since >= 80 || now - t0 > 1500) done(); else requestAnimationFrame(look); };
      look(); })`);
    const measure = () => this.eval(`(() => { const e = ${expr}; if (!e) return null;
      const r = e.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) { e.scrollIntoView({ block: 'center' }); }
      let r2 = e.getBoundingClientRect();
      // a chip over two lines: its middle can lie beside it
      const at = document.elementFromPoint(r2.left + r2.width / 2, r2.top + r2.height / 2);
      if (e.matches('.chip') && at && !e.contains(at) && e.getClientRects().length > 1) r2 = e.getClientRects()[0];
      // a block's tools show when the mouse is over the block: come from there
      const seg = e.closest('.tools') && e.closest('.seg');
      const s = seg && seg.firstChild.getBoundingClientRect();
      return { x: r2.left + r2.width / 2, y: r2.top + r2.height / 2, w: r2.width, from: s ? { x: s.left + 10, y: s.top + Math.min(8, s.height / 2) } : null }; })()`);
    const box = await measure();
    if (!box || !box.w) throw new Error('nothing to click: ' + sel);
    const base = { x: box.x, y: box.y, button: 'left', clickCount: opts.count || 1, modifiers: opts.ctrl ? 2 : 0 };
    if (box.from) {
      // over the block, then sideways and down to the button, as a hand would
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.from.x, y: box.from.y });
      // in small steps: a gap on the way (where the tools would vanish) shows
      for (let k = 1; k <= 24; k++) {
        await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved',
          x: box.from.x + (box.x - box.from.x) * Math.min(1, k / 12), y: box.from.y + (box.y - box.from.y) * Math.max(0, (k - 12) / 12) });
      }
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
    // a number that comes from BibTeX or a build changes the lines at any moment: the
    // hand goes after what it points at, and does not press where that was
    for (let k = 0; k < 8; k++) {
      const now = await measure();
      if (!now || !now.w || Math.hypot(now.x - base.x, now.y - base.y) < 1.5) break;
      base.x = now.x; base.y = now.y;
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: now.x, y: now.y });
    }
    for (let c = 1; c <= (opts.count || 1); c++) {
      await this.send('Input.dispatchMouseEvent', { ...base, clickCount: c, type: 'mousePressed' });
      await this.send('Input.dispatchMouseEvent', { ...base, clickCount: c, type: 'mouseReleased' });
    }
    await sleep(30);
    if (sheet && await this.eval(`!$('#settings').hidden`)) { await this.key('Escape'); await sleep(30); }
  }
  // a command by its name, as from the header: Alt+X, the name, Enter
  async command(id) {
    await this.key('x', { alt: true });
    await this.waitFor(`!$('#palette').hidden`, 2000, 'the search of commands');
    await this.type(await this.eval(`ACTION_DEFS.find((d) => d[0] === ${JSON.stringify(id)})[1]`));
    await this.waitFor(`!PAL.busy && document.querySelector('.pal-item.active')`, 4000, 'the command ' + id);
    await this.key('Enter');
    await sleep(60);
  }
  async type(text) { await this.send('Input.insertText', { text }); }
  async typeKeys(text) { for (const c of text) await this.key(c); }
  // select the text `needle` (its n-th occurrence) in the editable text of
  // the page; collapse: 'start' | 'end' to put the caret there instead
  async select(needle, collapse = null, n = 0) {
    const ok = await this.eval(`(() => {
      const needle = ${JSON.stringify(needle)}; let n = ${n};
      for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) {
        const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
        let t;
        while ((t = w.nextNode())) {
          let i = t.data.indexOf(needle);
          while (i >= 0) {
            if (n-- === 0) {
              ed.focus();
              const r = document.createRange();
              r.setStart(t, i); r.setEnd(t, i + needle.length);
              ${collapse === 'start' ? 'r.collapse(true);' : collapse === 'end' ? 'r.collapse(false);' : ''}
              const s = getSelection(); s.removeAllRanges(); s.addRange(r);
              return true;
            }
            i = t.data.indexOf(needle, i + 1);
          }
        }
      }
      return false;
    })()`);
    if (!ok) throw new Error('text not on the page: ' + needle);
  }
  async paste(text, extra = {}) {
    await this.eval(`(() => {
      const dt = new DataTransfer();
      dt.setData('text/plain', ${JSON.stringify(text)});
      for (const [k, v] of Object.entries(${JSON.stringify(extra)})) dt.setData(k, v);
      const target = getSelection().anchorNode;
      const el = target.nodeType === 1 ? target : target.parentElement;
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    })()`);
  }
  // what a copy of the current selection puts on the clipboard
  async copy(kind = 'copy') {
    return this.eval(`(() => {
      const dt = new DataTransfer();
      const target = getSelection().anchorNode;
      const el = target.nodeType === 1 ? target : target.parentElement;
      el.dispatchEvent(new ClipboardEvent(${JSON.stringify(kind)}, { clipboardData: dt, bubbles: true, cancelable: true }));
      return Object.fromEntries(dt.types.map((t) => [t, dt.getData(t)]));
    })()`);
  }
  async save() {
    await this.key('s', { ctrl: true });
    await sleep(150);
    await this.waitFor("typeof SAVING === 'undefined' || !SAVING || !!$('#askbox:not([hidden]) .tidy')", 8000, 'the save to finish');
    // the question about tidying, answered as a confirm() is
    if (await this.eval("!!$('#askbox:not([hidden]) .tidy')")) {
      this.dialogs.push(await this.eval("$('#askbox').textContent"));
      await this.click(`js:$('#ask-actions').children[${this.dialogAnswer ? 0 : 1}]`);
      await this.waitFor('!SAVING', 8000, 'the save to finish');
    }
  }
  pageText() { return this.eval(`document.querySelector('#doc').innerText`); }
  // the strip that says a file changed on disk, and its button, which opens the question
  async clash(ms = 12000) {
    await this.waitFor(`!$('#external').hidden || STRIPS.shown === 'clash'`, ms, 'the strip about the file on disk');
    // (with a clash of words the first button goes to it in the page, and the second opens the question)
    for (let i = 0; i < 3 && await this.eval(`$('#external').hidden`); i++) { await this.eval(`$('#banner .banner-act') && [...document.querySelectorAll('#banner .banner-act')].pop().click()`); await sleep(150); }
    await this.waitFor(`!$('#external').hidden`, 4000, 'the question');
  }
  banner() { return this.eval(`$('#banner').hidden ? '' : $('#banner').textContent`); }
}

// ------------------------------------------------------------ fixture

// A folder that something still writes into: tried again, and left behind in
// the end, so that it never ends the run with the tests that are left.
async function removeDir(dir) {
  for (let i = 0; i < 5; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); return; } catch (e) { await sleep(400); }
  }
  console.log('note: could not delete ' + dir);
}

class Env {
  async start(chrome) {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pe-e2e-'));
    this.paper = path.join(this.dir, 'paper');
    this.state = path.join(this.dir, 'state');
    for (const [n, t] of Object.entries(FILES)) this.write(n, t);
    fs.mkdirSync(this.state, { recursive: true });
    // a build that always succeeds at once, so that every save is followed
    // by a new .aux version and a reload of the page, as with latexmk
    fs.writeFileSync(path.join(this.state, 'config.json'), JSON.stringify({ build: 'true' }));
    this.port = await freePort();
    this.log = '';
    // HOME: keyboard shortcuts are saved in the user's config, never the real one
    this.spawnServer();
    await waitHttp(`http://127.0.0.1:${this.port}/api/state`);
    this.page = await this.openPage(chrome);
    return this.page;
  }
  spawnServer() {
    this.srv = spawn(PY, [path.join(ROOT, 'server.py'), path.join(this.paper, 'main.tex'), '--port', String(this.port),
      '--no-open', '--state', this.state], { stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...SILENT, HOME: this.dir, XDG_CONFIG_HOME: path.join(this.dir, 'config'), PE_NO_RELOAD: '1',
        PE_CRYPTOBIB_URL: path.join(this.dir, 'cryptobib-src'),
        PE_CODE_PROBE: path.join(this.dir, 'code-probe') } });
    this.srv.stdout.on('data', (d) => { this.log += d; });
    this.srv.stderr.on('data', (d) => { this.log += d; });
  }
  async stopServer() {
    if (!this.srv) return;
    const srv = this.srv; this.srv = null;
    srv.kill();
    await new Promise((r) => (srv.exitCode !== null ? r() : srv.once('exit', r)));
  }
  async startServer() {
    this.spawnServer();
    await waitHttp(`http://127.0.0.1:${this.port}/api/state`);
  }
  // another tab of the editor on the same server
  async openPage(chrome) {
    const t = await chrome.cdp.send('Target.createTarget', { url: 'about:blank' });
    (this.targets = this.targets || []).push(t.targetId);
    const { sessionId } = await chrome.cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    const page = new Page(chrome.cdp, sessionId);
    (this.pages = this.pages || []).push(page);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.answerQuestions();
    await page.send('Page.navigate', { url: `http://127.0.0.1:${this.port}/` });
    await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof AUXVER !== 'undefined' && AUXVER > 0 && document.fonts.status === 'loaded'`, 15000, 'the page to load');
    return page;
  }
  write(name, text) {
    const p = path.join(this.paper, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  read(name) { return fs.readFileSync(path.join(this.paper, name), 'utf8'); }
  async stop(chrome) {
    for (const p of this.pages || []) { p.dialogAnswer = true; await p.interceptSaves(null).catch(() => {}); }
    for (const id of this.targets || []) await chrome.cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});
    await this.stopServer();
    try { fs.chmodSync(this.paper, 0o755); } catch (e) { /* gone */ }
    // (a LaTeX run of the stopped server may still be writing into its cache)
    await removeDir(this.dir);
  }
}

// ------------------------------------------------------------ checks

function eq(got, want, what) {
  if (got !== want) throw new Error(`${what}:\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`);
}
function has(text, piece, what) {
  if (!text.includes(piece)) throw new Error(`${what}: ${JSON.stringify(piece)} not in\n    ${JSON.stringify(text)}`);
}
function hasNot(text, piece, what) {
  if (text.includes(piece)) throw new Error(`${what}: ${JSON.stringify(piece)} unexpectedly in\n    ${JSON.stringify(text)}`);
}
// the file is the original with exactly one replacement
function onlyChange(env, name, from, to) {
  const want = FILES[name].replace(from, () => to);   // a function: no $-patterns in `to`
  if (want === FILES[name]) throw new Error(`test bug: ${JSON.stringify(from)} not in ${name}`);
  eq(env.read(name), want, `${name} after saving`);
}
async function waitDiffMarks(page, count, what) {
  try {
    await page.waitFor('DIFF.marks.length === ' + count, 15000, what);
  } catch (e) {
    const state = await page.eval("JSON.stringify({diffOn:DIFF.on,baseline:$('#diffbase').value,marks:DIFF.marks.length,dirtyFiles:Object.keys(FILES).filter(n=>FILES[n].segs&&FILES[n].text!==FILES[n].disk),files:Object.keys(FILES).filter(n=>FILES[n].segs).map(n=>({name:n,currentEqualsDisk:FILES[n].text===FILES[n].disk,segments:FILES[n].segs.filter(s=>s.el&&!s.removed).length}))})");
    throw new Error(e.message + '; diff state: ' + state);
  }
}
function untouched(env, ...names) {
  for (const n of names) eq(env.read(n), FILES[n], `${n} must be unchanged`);
}
const dirty = (page) => page.eval(`editedFiles().length`);

// ------------------------------------------------------------ tests


// A speech engine that never talks: phrases are recorded, and finish() ends
// the one being spoken.  Installed before the page loads, which is reloaded.
async function fakeSpeech(page) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const fake = { spoken: [], cur: null, paused: false, onvoiceschanged: null };
    fake.voices = [];   // a real SpeechSynthesisVoice cannot be made up
    const synth = {
      getVoices: () => fake.voices,
      speak: (u) => { fake.spoken.push(u.text); fake.cur = u; },
      cancel: () => { fake.cur = null; },
      pause: () => { fake.paused = true; }, resume: () => { fake.paused = false; },
    };
    fake.finish = () => { const u = fake.cur; fake.cur = null; if (u && u.onend) u.onend({}); };
    window.__fake = fake;
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    // server voices would arrive late and re-fill the voice list behind the
    // test's back, mid-reading (edge takes seconds to answer); say there are none
    const realfetch = window.fetch;
    window.fetch = (u, o) => String(u).startsWith('/api/voices') ? Promise.resolve(new Response('[]')) : realfetch(u, o);
  })()` });
  await page.eval(`window.__old = true`);
  await page.send('Page.reload');
  await page.waitFor(`!window.__old`, 15000, 'the old page to go');
  await page.waitFor(`document.readyState === 'complete' && typeof TTS !== 'undefined' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof AUXVER !== 'undefined' && AUXVER > 0 && document.fonts.status === 'loaded'`, 15000, 'the page to reload');
  await page.eval(`TTS.fillVoices(); $('#voice').append(new Option('Fake', 'browser|Fake')); $('#voice').value = 'browser|Fake'`);
  eq(await page.eval(`$('#voice').value`), 'browser|Fake', 'fake voice selected');
}

// Merging headings: a paper from these files, a merge asked for, the question answered.
async function mergeFresh(env, page, files) {
  for (const [n, t] of Object.entries(files)) env.write(n, t);
  await page.eval('load(true)');
  const first = Object.values(files).map((t) => /\\(?:sub)*section\{([^}]*)\}/.exec(t)).find(Boolean);
  await page.waitFor(`ORDER.some((s) => s.kind === 'heading' && s.src.includes(${JSON.stringify(first[1])}))`, 8000, 'the headings');
}
async function mergeStart(page, title, question = true) {
  await page.eval(`(mergeHeading(ORDER.find((s) => s.kind === 'heading' && !s.removed && (L.headingParts(s.src) || {}).title === ${JSON.stringify(title)})), 0)`);
  if (question) await page.waitFor(`!$('#askbox').hidden`, 3000, 'the question');
  else await sleep(200);
}
async function mergeAnswer(page, label, keepAsSub = false) {
  await page.eval(`(() => { $('#ask-check').checked = ${keepAsSub}; [...$('#ask-actions').children].find((b) => b.textContent === ${JSON.stringify(label)}).click(); })()`);
  await sleep(150);
}

// Multiple cursors: a paper section with repeated words, Ctrl+Shift+clicks, chords.
const MC_BODY = String.raw`\section{Body}\label{sec:body}
One alpha and alpha.

\subsection{Details}
An alpha here, alphabet not.
`;
async function mcMouse(page, x, y) {
  const base = { x, y, button: 'left', clickCount: 1, modifiers: 10 };
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await page.send('Input.dispatchMouseEvent', { ...base, type: 'mousePressed' });
  await page.send('Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' });
  await sleep(30);
}
// Ctrl+Shift+click just after (or before) the text `needle`
async function mcClickAt(page, needle, where = 'end') {
  // with the fonts of the page: the letters move by some pixels when they arrive
  await page.eval('document.fonts.ready.then(() => 0)');
  const p = await page.eval(`(() => {
    for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) {
      const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let t;
      while ((t = w.nextNode())) {
        const i = t.data.indexOf(${JSON.stringify(needle)});
        if (i < 0) continue;
        t.parentElement.scrollIntoView({ block: 'center' });
        const k = ${where === 'end' ? `i + ${needle.length} - 1` : 'i'};
        const r = document.createRange(); r.setStart(t, k); r.setEnd(t, k + 1);
        const b = r.getBoundingClientRect();
        return { x: ${where === 'end' ? 'b.right - 1' : 'b.left + 1'}, y: (b.top + b.bottom) / 2 };
      }
    }
  })()`);
  if (!p) throw new Error('text not on the page: ' + needle);
  await mcMouse(page, p.x, p.y);
}
// the source view of sections/body.tex
async function mcSource(page) {
  await page.eval('toggleSource(true)');
  await page.waitFor(`SRC.on && SRC.name`, 4000, 'the LaTeX view');
  await page.eval(`openSourceFile('sections/body.tex')`);
  await page.waitFor(`SRC.name === 'sections/body.tex'`, 4000, 'body.tex');
}
// Ctrl+Shift+C, then Ctrl+Shift+<key>
async function mcChord(page, key) {
  await page.key('c', { ctrl: true, shift: true });
  await page.key(key, { ctrl: true, shift: true });
  await sleep(30);
}

// the cursor in line li of game gi of the figure window, at its end
const gline = (page, gi, li) => page.eval(`editGameLine(FV.games[${gi}], ${li})`);
// a paper with one figure of games (after its text), its window open
async function openGame(env, page, lines) {
  env.write('main.tex', env.read('main.tex').replace('\\end{document}', () => ['', '\\begin{figure}', ...lines, '\\caption{The games.}\\label{fig:games}', '\\end{figure}', '\\end{document}'].join('\n')));
  await page.eval('load(true)');
  await page.waitFor(`ORDER.some((s) => s.src.includes('fig:games'))`, 8000, 'the figure');
  await page.eval(`openFigure(ORDER.find((s) => s.src.includes('fig:games')))`);
  await page.waitFor(`document.querySelector('#fv-body .gline')`, 4000, 'the games');
  await sleep(60);
}

const TESTS = {
  async 'completion: the source view completes environments, labels, macros and cite keys'(env, page) {
    await mcSource(page);
    const end = async () => page.eval(`(() => { const ta = $('#srcta'); ta.focus(); const i = ta.value.indexOf('Detail text lives here.') + 23; ta.setSelectionRange(i, i); })()`);
    const shown = () => page.eval(`COMP.open ? COMP.items.map((i) => i.name).join(',') : ''`);
    await end();
    await page.key('Enter');
    await page.typeKeys('\\begin{ite');
    await page.waitFor(`COMP.open && COMP.items[0].name === 'itemize'`, 3000, 'itemize offered');
    await page.key('Enter');
    eq(await page.eval(`COMP.open`), false, 'closed after the choice');
    await page.typeKeys('\\item see \\cref{sec:');
    await page.waitFor(`COMP.open && COMP.kind === 'label'`, 3000, 'the labels');
    has(await shown(), 'sec:intro', 'a label of the paper');
    await page.eval(`COMP.active = COMP.items.findIndex((i) => i.name === 'sec:intro')`);
    await page.key('Tab');
    await page.key('}');
    await page.typeKeys(' and $\\Ad');
    await page.waitFor(`COMP.open && COMP.items.some((i) => i.name === 'Adv')`, 3000, 'the macro of the preamble');
    await page.eval(`COMP.active = COMP.items.findIndex((i) => i.name === 'Adv')`);
    await page.key('Enter');
    await page.typeKeys('$ in \\cite{GM');
    await page.waitFor(`COMP.open && COMP.items.some((i) => i.name === 'GM84')`, 3000, 'a key of refs.bib');
    await page.key('Enter');
    await page.key('}');
    await page.typeKeys('.');
    await page.key('Enter');
    await page.typeKeys('\\sec');
    await page.waitFor(`COMP.open`, 3000, 'macros');
    await page.key('Escape');
    eq(await page.eval(`COMP.open || !SRC.on`), false, 'Escape closes the list, not the LaTeX view');
    const v = await page.eval(`$('#srcta').value`);
    has(v, 'Detail text lives here.\n\\begin{itemize}\n\\item see \\cref{sec:intro} and $\\Adv$ in \\cite{GM84}.\n\\sec\n\\end{itemize}', 'the text');
  },

  async 'spelling: Ctrl+. corrects the word before the cursor and cycles, one undo; never a word in maths'(env, page) {
    if (require('child_process').spawnSync('which', ['hunspell']).status !== 0) return;
    const body = '\\section{Body}\\label{sec:body}\nWe recieve teh message $teh$ here.\n';
    await mergeFresh(env, page, { 'sections/body.tex': body });
    await page.select('here.', 'end', 1);   // (the first is in the introduction)
    await page.key('.', { ctrl: true });
    await page.waitFor(`mcEditables().some((e) => mcText(e).includes('We recieve the message'))`, 5000, 'teh -> the');
    await page.key('.', { ctrl: true });
    // (the second suggestion: hunspell's or the Electron window's)
    await page.waitFor(`SPELL.cycle && SPELL.cycle.idx === 1 && mcEditables().some((e) => mcText(e).includes('We recieve ' + SPELL.cycle.sugg[1] + ' message'))`, 5000, 'the next suggestion');
    await page.key('z', { ctrl: true });
    await page.save();
    eq(env.read('sections/body.tex'), body, 'one undo for the correction and its cycle');
  },

  async 'spelling: Ctrl+, lists the suggestions at the word; Enter or a digit picks; Add goes to the paper dictionary'(env, page) {
    if (require('child_process').spawnSync('which', ['hunspell']).status !== 0) return;
    const body = '\\section{Body}\\label{sec:body}\nWe recieve teh message here.\n';
    await mergeFresh(env, page, { 'sections/body.tex': body });
    await page.select('teh', 'end');
    await page.key(',', { ctrl: true });
    await page.waitFor(`!$('#palette').hidden && PAL.items.length > 1`, 5000, 'the list');
    eq(await page.eval(`$('#pal-title').textContent`), 'Spelling: “teh”', 'the word nearest the cursor');
    // pressed again: the misspelled word before it
    await page.key(',', { ctrl: true });
    await page.waitFor(`$('#pal-title').textContent === 'Spelling: “recieve”' && PAL.items.length > 1`, 5000, 'the word before');
    await page.key('1');
    await page.waitFor(`$('#palette').hidden`, 3000, 'the list to close');
    await page.select('teh', 'end');
    await page.key(',', { ctrl: true });
    await page.waitFor(`!$('#palette').hidden && PAL.items.length > 1`, 5000, 'the list again');
    await page.eval(`PAL.active = PAL.items.length - 1`);
    await page.key('Enter');
    await page.waitFor(`$('#palette').hidden`, 3000, 'added');
    await sleep(200);
    has(env.read(path.join('..', 'state', 'words.txt')), 'teh', 'the paper dictionary');
    await page.key('.', { ctrl: true });
    await page.waitFor(`[...document.querySelectorAll('#toasts > *')].some((t) => t.textContent.includes('No misspelled word'))`, 5000, 'nothing left to correct');
    await page.save();
    eq(env.read('sections/body.tex'), body.replace('recieve', 'receive'), 'the file');
  },

  async 'kill ring: with two cursors the pick goes to both, and the cursors stay while choosing'(env, page) {
    await page.select('quick brown');
    await page.copy();
    await page.select('text', 'start');
    await page.key('>', { ctrl: true, shift: true });
    await page.key('ArrowLeft');
    eq(await page.eval('MC.cursors.length'), 2, 'two cursors');
    await page.key('V', { ctrl: true, shift: true });
    await page.waitFor(`!$('#palette').hidden && PAL.items.length === 1`, 3000, 'the palette');
    await sleep(100);
    eq(await page.eval('MC.cursors.length'), 2, 'the cursors while the palette is open');
    await page.key('Enter');
    await page.waitFor(`$('#palette').hidden`, 3000, 'the palette to close');
    await page.key('Escape');
    await page.save();
    onlyChange(env, 'sections/body.tex', 'Body text with a formula $\\Adv$ and more words.\n\n\\subsection{Details}\nDetail text', 'Body quick browntext with a formula $\\Adv$ and more words.\n\n\\subsection{Details}\nDetail quick browntext');
  },

  async 'kill ring: Ctrl+Shift+V pastes one of the last copies, in the paper and in the source view'(env, page) {
    await page.select('quick brown');
    await page.copy();
    await page.select('second paragraph');
    await page.copy();
    await page.select('Detail text', 'end');
    await page.key('V', { ctrl: true, shift: true });
    await page.waitFor(`!$('#palette').hidden && PAL.items.length === 3`, 3000, 'the two copies and the clipboard as text only');
    eq(await page.eval(`PAL.items.map((k) => k.plain || k.bare).join('|')`), 'second paragraph|quick brown|true', 'newest first');
    await page.key('ArrowDown');
    await page.key('Enter');
    await page.waitFor(`$('#palette').hidden`, 3000, 'the palette to close');
    await page.save();
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail textquick brown');
    // in the source view, with the words of the query
    await mcSource(page);
    await page.eval(`(() => { const ta = $('#srcta'), i = ta.value.indexOf('lives'); ta.focus(); ta.setSelectionRange(i, i); })()`);
    await page.key('V', { ctrl: true, shift: true });
    await page.waitFor(`!$('#palette').hidden`, 3000, 'the palette');
    await page.type('second');
    await page.waitFor(`PAL.items.length === 1 && !PAL.busy`, 3000, 'one match');
    await page.key('Enter');
    await page.waitFor(`$('#srcta').value.includes('second paragraphlives')`, 3000, 'the paste in the source');
  },

  async 'latexindent: the file of the source view indented, one Ctrl+Z takes it back, nothing left in the paper'(env, page) {
    if (require('child_process').spawnSync('which', ['latexindent']).status !== 0) return;
    const nested = '\\section{Body}\\label{sec:body}\n\\begin{itemize}\n\\item a\n\\begin{enumerate}\n\\item b\n\\end{enumerate}\n\\end{itemize}\n';
    await mergeFresh(env, page, { 'sections/body.tex': nested });
    await mcSource(page);
    await page.eval(`(() => { const ta = $('#srcta'); ta.focus(); ta.setSelectionRange(0, 0); })()`);
    await mcChord(page, 'f');
    await page.waitFor(`$('#srcta').value.includes('\\t\\\\item a')`, 8000, 'the indented text');
    const indented = await page.eval(`$('#srcta').value`);
    has(indented, '\t\t      \\item b', 'the inner item');
    await page.key('z', { ctrl: true });
    eq(await page.eval(`$('#srcta').value`), nested, 'one undo');
    await page.key('z', { ctrl: true, shift: true });
    eq(await page.eval(`$('#srcta').value`), indented, 'one redo');
    await page.key('Escape');
    await page.save();
    eq(env.read('sections/body.tex'), indented, 'saved');
    eq(fs.readdirSync(env.paper).filter((n) => /indent|\.log$|\.bak/.test(n)).join(), '', 'no log or backup in the paper');
  },

  async 'latexindent: from the paper, the file of the block at the cursor, one undo'(env, page) {
    if (require('child_process').spawnSync('which', ['latexindent']).status !== 0) return;
    const nested = '\\section{Body}\\label{sec:body}\nText here.\n\\begin{itemize}\n\\item a\n\\end{itemize}\n';
    await mergeFresh(env, page, { 'sections/body.tex': nested });
    await page.select('Text here', 'end');
    await mcChord(page, 'f');
    await page.waitFor(`FILES['sections/body.tex'].text.includes('\\t\\\\item a')`, 8000, 'the indented file');
    await page.save();
    has(env.read('sections/body.tex'), '\t\\item a', 'saved indented');
    untouched(env, 'main.tex');
    await page.key('z', { ctrl: true });
    await page.save();
    eq(env.read('sections/body.tex'), nested, 'one undo');
  },

  async 'pairs: the source view closes brackets as you type, steps over the closing one, Backspace takes an empty pair'(env, page) {
    await mcSource(page);
    const at = (needle) => page.eval(`(() => { const ta = $('#srcta'), i = ta.value.indexOf(${JSON.stringify(needle)}) + ${needle.length}; ta.focus(); ta.setSelectionRange(i, i); })()`);
    await at('Detail text');
    await page.typeKeys(' (x');
    await page.typeKeys(')');
    await page.typeKeys(' \\[');
    await page.typeKeys('y');
    await page.key('ArrowRight'); await page.key('ArrowRight');
    await page.typeKeys(' {');
    await page.key('Backspace');
    // before a letter the bracket stays alone
    await at('Body ');
    await page.typeKeys('[');
    await page.save();
    eq(env.read('sections/body.tex'), BODY.replace('Detail text', 'Detail text (x) \\[y\\] ').replace('Body text', 'Body [text'), 'the file');
  },

  async 'pairs: in the paper view brackets close only when turned on, at every cursor too'(env, page) {
    await page.select('Detail text', 'end');
    await page.typeKeys(' (a');
    await page.eval(`$('#pairsbtn').click()`);
    eq(await page.eval('PAPER_PAIRS'), true, 'on');
    await page.typeKeys(' (b');
    await page.typeKeys(')');
    await page.typeKeys('[');
    await page.key('Backspace');
    await page.select('the paper', 'end');
    await page.key('>', { ctrl: true, shift: true });
    eq(await page.eval('MC.cursors.length'), 2, 'the two "paper"');
    await page.key('ArrowRight');
    await page.typeKeys('(');
    await page.key('Escape');
    await page.eval(`$('#pairsbtn').click()`);
    await page.save();
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text (a (b)');
    has(env.read('main.tex'), 'another paper().', 'a pair at the first cursor');
    has(env.read('main.tex'), 'the paper().', 'and at the second');
  },


  async 'multi: Ctrl+Shift+click adds a cursor in another file; typing goes to both'(env, page) {
    await page.select('fox', 'end');
    await mcClickAt(page, 'text lives', 'start');
    eq(await page.eval('MC.cursors.length'), 2, 'cursors');
    await page.typeKeys('Q');
    await page.save();
    onlyChange(env, 'main.tex', 'brown fox jumps', 'brown foxQ jumps');
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail Qtext');
  },

  async 'multi: Ctrl+> marks the next words; typing replaces them; one undo restores all'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await page.select('alpha', 'start');
    await page.key('>', { ctrl: true, shift: true });
    await page.key('>', { ctrl: true, shift: true });
    eq(await page.eval('MC.cursors.length'), 3, 'cursors after two presses');
    await page.key('>', { ctrl: true, shift: true });
    eq(await page.eval('MC.cursors.length'), 3, '"alphabet" is not the word alpha');
    await page.typeKeys('beta');
    const t = await page.pageText();
    has(t, 'One beta and beta.', 'first paragraph');
    has(t, 'An beta here, alphabet not.', 'second paragraph');
    await page.key('z', { ctrl: true });
    eq(await page.eval('MC.cursors.length'), 0, 'one cursor after the undo');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY, 'one undo restores every cursor\'s word');
  },

  async 'multi: a cursor never goes inside a formula'(env, page) {
    await page.select('Body text', 'start');
    const b = await page.eval(`(() => { const c = [...document.querySelectorAll('#doc .chip.math')].find((x) => (x.dataset.src || '').includes('Adv'));
      c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await mcMouse(page, b.x, b.y);
    eq(await page.eval('MC.cursors.length'), 2, 'cursors');
    await page.typeKeys('Z');
    await page.save();
    const body = env.read('sections/body.tex');
    has(body, 'ZBody text', 'the first cursor');
    has(body, '$\\Adv$', 'the formula is whole');
    eq((body.match(/Z/g) || []).length, 2, 'one Z at each cursor');
  },

  async 'multi: Backspace at the start of a paragraph does not join, and says why'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await page.select('alpha', 'start');
    await mcChord(page, 'a');
    eq(await page.eval('MC.cursors.length'), 3, 'every alpha');
    await page.key('ArrowLeft');
    await page.key('a', { ctrl: true });
    eq(await page.eval('MC.cursors.length'), 2, 'two cursors at line starts (the two in one line meet)');
    await page.key('Backspace');
    has(await page.banner(), 'would join it', 'the banner');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY, 'nothing changed');
  },

  async 'multi: two cursors in one line, edited last to first'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await page.select('alpha', 'start');
    await mcChord(page, 'd');
    eq(await page.eval('MC.cursors.length'), 2, 'the alphas of the paragraph only');
    await page.typeKeys('xy');
    await page.key('Backspace');
    await page.key('ArrowLeft');
    await page.typeKeys('[');
    const v = await page.eval('AUXVER');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY.replace('One alpha and alpha.', 'One [x and [x.'), 'the file');
    // the save, the build and the page read again keep the cursors
    await page.waitFor(`AUXVER > ${v}`, 8000, 'the build');
    await sleep(300);
    eq(await page.eval('MC.cursors.length'), 2, 'the cursors after the save and the build');
    await page.typeKeys('z');
    await page.key('Escape');
    eq(await page.eval(`MC.cursors.length + document.querySelectorAll('#mc-layer *').length + (CSS.highlights.has('mc') ? 1 : 0)`), 0, 'nothing left after Esc');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY.replace('One alpha and alpha.', 'One [zx and [zx.'), 'typed after the build');
  },

  async 'multi: copy takes a line per cursor, a paste of as many lines puts one at each'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await page.select('alpha', 'start');
    await mcChord(page, 'a');
    eq((await page.copy())['text/plain'], 'alpha\nalpha\nalpha', 'the copy');
    await page.paste('1\n2\n3');
    // Ctrl+Shift+C Ctrl+Shift+N: Chrome keeps Ctrl+Shift+N (a new window) even from the test driver
    await page.eval('mcNumbers()');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY.replace('One alpha and alpha.', 'One 10 and 21.').replace('An alpha', 'An 32'), 'the file');
  },

  async 'multi: Ctrl+Shift+C Ctrl+Shift+A in the find bar puts a cursor on every match'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await page.select('One', 'start');
    await page.key('f', { ctrl: true });
    await page.waitFor(`!$('#findbar').hidden && document.activeElement.closest('#findbar')`, 3000, 'the find bar');
    await page.type('alpha');
    await page.waitFor('FIND.matches.length === 4', 3000, 'four matches');
    await mcChord(page, 'a');
    eq(await page.eval('MC.cursors.length'), 4, 'a cursor on every match');
    eq(await page.eval(`$('#findbar').hidden`), true, 'the find bar closed');
    await page.typeKeys('o');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY.replace(/alpha/g, 'o'), 'the file');
  },

  async 'multi: an action at every cursor is one undo step; a structural one is refused'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await page.select('alpha', 'start');
    await mcChord(page, 'a');
    await page.key('b', { ctrl: true });
    await page.key('1', { ctrl: true, alt: true });
    has(await page.banner(), 'works with one cursor', 'the heading is refused');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY.replace(/\balpha\b/g, '\\textbf{alpha}'), 'bold at each');
    await page.key('z', { ctrl: true });
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY, 'one undo');
  },

  async 'multi: source view: Ctrl+> and typing, one Ctrl+Z takes it all back, Esc keeps one cursor'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await mcSource(page);
    await page.eval(`(() => { const ta = $('#srcta'), i = ta.value.indexOf('alpha'); ta.focus(); ta.setSelectionRange(i + 2, i + 2); })()`);
    await page.key('>', { ctrl: true, shift: true });
    await page.key('>', { ctrl: true, shift: true });
    eq(await page.eval('SMC.cursors.length'), 3, 'three cursors (alphabet is not the word)');
    await page.typeKeys('xy');
    eq(await page.eval(`$('#srcta').value`), MC_BODY.replace(/\balpha\b/g, 'xy'), 'typed at each');
    await page.key('Backspace');
    await page.key('z', { ctrl: true });
    eq(await page.eval(`$('#srcta').value`), MC_BODY.replace(/\balpha\b/g, 'xy'), 'one undo for the Backspace at three cursors');
    await page.key('z', { ctrl: true, shift: true });
    eq(await page.eval(`$('#srcta').value`), MC_BODY.replace(/\balpha\b/g, 'x'), 'one redo');
    await page.key('Escape');
    eq(await page.eval('SRC.on && SMC.cursors.length === 0'), true, 'Esc: one cursor, still in the LaTeX view');
    await page.key('Escape');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY.replace(/\balpha\b/g, 'x'), 'the file');
  },

  async 'multi: source view: edit lines, Home, a copy pasted back one line per cursor'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await mcSource(page);
    await page.eval(`(() => { const ta = $('#srcta'), i = ta.value.indexOf('One'), j = ta.value.indexOf('An alpha'); ta.focus(); ta.setSelectionRange(i + 1, j + 1); })()`);
    await mcChord(page, 'c');
    eq(await page.eval('SMC.cursors.length'), 4, 'a cursor on each of the four lines');
    await page.key('Home');
    await page.typeKeys('Z');
    await page.key('End', { shift: true });
    const clip = (type, text) => page.eval(`(() => { const dt = new DataTransfer(); if (${JSON.stringify(text || '')}) dt.setData('text/plain', ${JSON.stringify(text || '')});
      $('#srcta').dispatchEvent(new ClipboardEvent(${JSON.stringify(type)}, { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData('text/plain'); })()`);
    eq((await clip('copy')).split('\n').length, 4, 'one line of the copy per cursor');
    await page.key('End');
    await clip('paste', 'a\nb\nc\nd');
    await page.save();
    const lines = env.read('sections/body.tex').split('\n');
    eq(lines.slice(1, 5).join('|'), 'ZOne alpha and alpha.a|Zb|Z\\subsection{Details}c|ZAn alpha here, alphabet not.d', 'the lines');
  },

  async 'multi: a dead key (a composition) gives its letter to every cursor, in the paper and the source'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await page.select('alpha', 'end');
    await page.key('>', { ctrl: true, shift: true });
    await page.key('>', { ctrl: true, shift: true });
    await page.key('ArrowRight');
    const compose = async () => {
      await page.send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 });
      await page.send('Input.insertText', { text: 'é' });
      await sleep(50);
    };
    await compose();
    await page.typeKeys('s');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY.replace(/\balpha\b/g, 'alphaés'), 'the paper');
    await mcSource(page);
    await page.eval(`(() => { const ta = $('#srcta'), i = ta.value.indexOf('alpha'); ta.focus(); ta.setSelectionRange(i + 1, i + 1); })()`);
    await page.key('>', { ctrl: true, shift: true });
    await page.key('>', { ctrl: true, shift: true });
    eq(await page.eval('SMC.cursors.length'), 3, 'three cursors in the source');
    await page.key('ArrowLeft');
    await compose();
    await page.key('Escape');
    await page.key('Escape');
    await page.save();
    eq(env.read('sections/body.tex'), MC_BODY.replace(/\balpha\b/g, 'éalphaés'), 'the source');
  },

  async 'multi: Ctrl+Shift+C then 0 by keys inserts numbers'(env, page) {
    await page.select('text', 'start');
    await mcChord(page, 'a');
    await page.key('ArrowLeft');
    await page.key('c', { ctrl: true, shift: true });
    await page.key('0');
    await page.save();
    onlyChange(env, 'sections/body.tex', 'Body text with a formula $\\Adv$ and more words.\n\n\\subsection{Details}\nDetail text', 'Body 0text with a formula $\\Adv$ and more words.\n\n\\subsection{Details}\nDetail 1text');
  },

  async 'multi: a cursor on each line of the source (each sentence, one per line) from the paper view'(env, page) {
    const body = '\\section{Body}\\label{sec:body}\nFirst sentence here.\nSecond one follows.\nThird ends it.\n\nAnother paragraph.\n';
    await mergeFresh(env, page, { 'sections/body.tex': body });
    await page.eval(`(() => { const ed = mcEditables().find((e) => mcText(e).startsWith('First')); const a = mcPoint(ed, 0), b = mcPoint(ed, mcText(ed).length);
      ed.focus(); getSelection().setBaseAndExtent(b[0], b[1], a[0], a[1]); })()`);   // backwards: the column of the end is 0
    await mcChord(page, 'l');
    eq(await page.eval('MC.cursors.length'), 3, 'one cursor per source line');
    await page.typeKeys('Q');
    await page.save();
    eq(env.read('sections/body.tex'), body.replace('First', 'QFirst').replace('Second', 'QSecond').replace('Third', 'QThird'), 'Q at the start of each line');
  },

  async 'multi: a cursor on each line of a selection longer than the window'(env, page) {
    const paras = Array.from({ length: 40 }, (_, i) => `Line ${i} of the long text.`);
    await mergeFresh(env, page, { 'sections/body.tex': '\\section{Body}\n' + paras.join('\n\n') + '\n' });
    await page.eval(`(() => { const eds = mcEditables().filter((e) => /^Line \\d+ of/.test(mcText(e)));
      const a = mcPoint(eds[0], 0), b = mcPoint(eds[eds.length - 1], 4); eds[0].scrollIntoView({ block: 'start' }); eds[eds.length - 1].focus();
      getSelection().setBaseAndExtent(a[0], a[1], b[0], b[1]); })()`);
    await mcChord(page, 'c');
    eq(await page.eval('MC.cursors.length'), 40, 'a cursor on each of the 40 lines, most of them out of the window');
    await page.typeKeys('Q');
    await page.save();
    const body = env.read('sections/body.tex');
    eq((body.match(/LineQ \d+ of/g) || []).length, 40, 'Q after "Line" on each');
  },

  async 'multi: a cursor on each line of a selection'(env, page) {
    await mergeFresh(env, page, { 'sections/body.tex': MC_BODY });
    await page.eval(`(() => { const eds = [...document.querySelectorAll('#doc [contenteditable=true]')];
      const t = (s) => { for (const ed of eds) { const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes(s)) return n; } };
      const a = t('One alpha'), b = t('An alpha'); b.parentElement.closest('[contenteditable=true]').focus();
      getSelection().setBaseAndExtent(a, 0, b, 2); })()`);
    await mcChord(page, 'c');
    eq(await page.eval('MC.cursors.length'), 3, 'the paragraph, the heading, the paragraph');
    await page.typeKeys('Q');
    await page.save();
    const body = env.read('sections/body.tex');
    eq((body.match(/Q/g) || []).length, 3, 'a Q on each line');
    has(body, 'AnQ alpha', 'at the column of the end of the selection');
  },

  async 'load: nothing edited, save writes nothing'(env, page) {
    eq(await dirty(page), 0, 'edited files after load');
    await page.save();
    untouched(env, 'main.tex', 'sections/body.tex');
    has(await page.pageText(), 'The quick brown fox', 'page text');
  },

  async 'typing then saving writes exactly the edit'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' Indeed');
    await page.waitFor('editedFiles().length === 1');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog Indeed.');
    untouched(env, 'sections/body.tex');
    eq(await dirty(page), 0, 'edited files after saving');
  },

  async 'two saves in a row both reach the disk'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' one');
    await page.save();
    await page.select('lazy dog one', 'end');
    await page.type(' two');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog one two.');
    eq(await page.banner(), '', 'banner after two saves');
  },

  async 'pressing save twice quickly does not conflict with itself'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' X');
    await page.key('s', { ctrl: true });
    await page.key('s', { ctrl: true });
    await page.waitFor("typeof SAVING === 'undefined' || !SAVING");
    await sleep(300);
    await page.waitFor("typeof SAVING === 'undefined' || !SAVING");
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog X.');
    hasNot(await page.banner(), 'changed on disk', 'banner');
    eq(await page.eval(`$('#external').hidden`), true, 'conflict dialog hidden');
  },

  async 'edits in an input file save to that file only'(env, page) {
    await page.select('Detail text', 'end');
    await page.type(' extra');
    await page.save();
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text extra');
    untouched(env, 'main.tex');
  },

  async 'no self-conflict after a save and the rebuild that follows'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' Z');
    await page.save();
    await sleep(4500);   // build + several polls
    eq(await page.eval(`$('#external').hidden`), true, 'the external-change dialog must not open for our own save');
    eq(await dirty(page), 0, 'edited files');
    has(await page.pageText(), 'lazy dog Z', 'page text');
  },

  async 'edits typed after a save survive the reload after the build'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' A');
    await page.save();
    await page.select('Final words', 'end');
    await page.type(' kept');
    await page.eval(`lastTyping = 0`);     // let the poller reload now
    await sleep(4500);
    has(await page.pageText(), 'Final words kept', 'unsaved edit after the reload');
    await page.save();
    eq(env.read('main.tex'), MAIN.replace('lazy dog.', 'lazy dog A.').replace('Final words', 'Final words kept'), 'main.tex');
  },

  async 'a new build reloads the numbers'(env, page) {
    const v = await page.eval('AUXVER');
    await page.select('lazy dog', 'end');
    await page.type(' B');
    await page.save();
    await page.waitFor(`AUXVER > ${v}`, 8000, 'the page to see the new build');
    await page.waitFor(`DOC.auxver === AUXVER`, 8000, 'the page to reload after the build');
  },

  async 'maths: \\displaylimits puts the limits below in a display and beside inline'(env, page) {
    env.write('sections/body.tex', BODY.replace('Detail text lives here.', String.raw`Inline $\mathop{\Pr}\displaylimits_{x}[a]$ and
\[
  \mathop{\Pr}\displaylimits_{y}[b]
\]
done.`));
    await page.waitFor(`document.querySelector('#doc').innerText.includes('done.')`, 8000, 'the page to reload');
    const r = await page.eval(`[...document.querySelectorAll('#doc .math')].filter((m) => /displaylimits/.test(m.dataset.src || ''))
      .map((m) => ({ under: !!m.querySelector('munder'), sub: !!m.querySelector('msub') }))`);
    eq(JSON.stringify(r), JSON.stringify([{ under: false, sub: true }, { under: true, sub: false }]), 'inline, then display');
  },

  async 'external change to an unedited file reloads silently'(env, page) {
    env.write('sections/body.tex', BODY.replace('Detail text', 'Changed outside'));
    await page.waitFor(`document.querySelector('#doc').innerText.includes('Changed outside')`, 8000, 'the page to reload');
    eq(await page.eval(`$('#external').hidden`), true, 'no dialog when nothing is edited');
    eq(await dirty(page), 0, 'edited files');
  },

  async 'external change to an edited file asks, and Reload takes the disk version'(env, page) {
    await page.select('Detail text', 'end');
    await page.type(' mine');
    await page.eval(`lastTyping = 0`);
    env.write('sections/body.tex', BODY.replace('Detail text', 'Theirs'));
    await page.clash();
    has(await page.eval(`$('#external-files').textContent`), 'sections/body.tex', 'dialog lists the file');
    await page.eval(`$('#external-reload').click()`);
    await page.waitFor(`document.querySelector('#doc').innerText.includes('Theirs')`);
    eq(await dirty(page), 0, 'edited files after reload');
  },

  async 'external change to an edited file: Overwrite writes my version'(env, page) {
    await page.select('Detail text', 'end');
    await page.type(' mine');
    await page.eval(`lastTyping = 0`);
    env.write('sections/body.tex', BODY.replace('Detail text', 'Theirs'));
    await page.clash();
    await page.eval(`$('#external-overwrite').click()`);
    await page.waitFor(`(typeof SAVING === 'undefined' || !SAVING) && $('#external').hidden`);
    await page.waitFor(`editedFiles().length === 0`);
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text mine');
  },

  async 'external change to an edited file: Merge keeps both where they touch different lines'(env, page) {
    await page.select('Detail text', 'end');
    await page.type(' mine');
    await page.eval(`lastTyping = 0`);
    env.write('sections/body.tex', BODY.replace('Body text with', 'Their body text with'));
    await page.clash(); await page.waitFor('!!EXT.view', 8000, 'the preview');
    await page.eval(`$('#external-merge').click()`);
    await page.waitFor(`$('#external').hidden && FILES['sections/body.tex'].text.includes('Their body')`, 8000, 'the merge');
    await page.save();
    await page.waitFor(`editedFiles().length === 0`);
    eq(env.read('sections/body.tex'), BODY.replace('Body text with', 'Their body text with').replace('Detail text', 'Detail text mine'), 'both changes on disk');
  },

  async 'external change to an edited file: Merge asks where both changed the same words'(env, page) {
    await page.select('Detail text', 'end');
    await page.type(' mine');
    await page.eval(`lastTyping = 0`);
    env.write('sections/body.tex', BODY.replace('Detail text', 'Theirs'));
    await page.clash(); await page.waitFor('!!EXT.view', 8000, 'the preview');
    await page.eval(`$('#external-merge').click()`);
    has(await page.eval(`$('#external-merge').textContent`), '1 to choose', 'nothing is merged before the choice');
    has(await page.eval(`$('.mv-where').textContent`), 'line 5', 'where they clash');
    eq(await page.eval(`$('#external').hidden`), false, 'the choices stay');
    has(await page.pageText(), 'Detail text mine', 'my edit is kept');
  },

  async 'a command the page does not know is typeset by LaTeX'(env, page) {
    env.write('sections/body.tex', BODY.replace('Detail text lives here.', 'Detail text \\fbox{boxed words} lives here.'));
    await page.waitFor(`document.querySelector('#doc .chip.snippet')`, 8000, 'the chip');
    await page.waitFor(`document.querySelector('#doc .chip.snippet.drawn img')`, 60000, 'the picture from LaTeX');
    const r = await page.eval(`(() => { const i = document.querySelector('#doc .chip.snippet.drawn img');
      return { src: i.closest('.chip').dataset.src, h: parseFloat(i.style.height), ok: i.complete && i.naturalWidth > 0 }; })()`);
    eq(r.src, '\\fbox{boxed words}', 'the chip keeps its source');
    eq(r.h > 0.5 && r.h < 3, true, 'about a line high: ' + r.h);
    await page.select('Detail text', 'end');
    await page.type(' mine');
    await page.save();
    eq(env.read('sections/body.tex'), BODY.replace('Detail text lives here.', 'Detail text mine \\fbox{boxed words} lives here.'), 'the source after saving');
  },

  async 'external change to an edited file: Later keeps my edits through reloads'(env, page) {
    await page.select('Detail text', 'end');
    await page.type(' mine');
    await page.eval(`lastTyping = 0`);
    env.write('sections/body.tex', BODY.replace('Detail text', 'Theirs'));
    await page.clash();
    await page.eval(`$('#external-later').click()`);
    // another file changes on disk: the page reloads, my edit must stay
    env.write('main.tex', MAIN.replace('Final words', 'Last words'));
    // (#doc is missing for a moment while the page loads again)
    await page.waitFor(`!!document.querySelector('#doc') && document.querySelector('#doc').innerText.includes('Last words')`, 8000, 'the reload');
    has(await page.pageText(), 'Detail text mine', 'my unsaved edit');
    // saving it must not silently overwrite the other version: it asks
    await page.save();
    eq(env.read('sections/body.tex'), BODY.replace('Detail text', 'Theirs'), 'the disk version is kept until I choose');
    await page.clash();
  },

  async 'render: multline and text accents keep their original LaTeX'(env, page) {
    const src = String.raw`\begin{multline*}x=1\\y=2\end{multline*}`;
    const accented = String.raw`\c{C}`;
    const result = await page.eval(`(() => {
      const m = mathChip(${JSON.stringify(src)}, true);
      const c = renderChip(L.tokenize(${JSON.stringify(accented)})[0], {});
      return { bad: m.classList.contains('bad'), katex: !!m.querySelector('.katex'),
        original: m.dataset.src, accent: c.textContent, accentSource: c.dataset.src };
    })()`);
    eq(result.bad, false, 'multline must render without a KaTeX error');
    eq(result.katex, true, 'multline must contain typeset KaTeX');
    eq(result.original, src, 'math source must be unchanged');
    eq(result.accent, 'Ç', 'text accent must be typeset');
    eq(result.accentSource, accented, 'accent source must be unchanged');
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  async 'render: Portuguese acknowledgments keep accents and exact LaTeX'(env, page) {
    const source = 'Funda\\c{c}\\~ao para a Ci\\^encia e a Tecnologia (\\protect\\url{https://doi.org/10.54499/UID/50014/2025})';
    const expression = [
      '(() => {',
      'const source = ' + JSON.stringify(source) + ';',
      'const tokens = L.tokenize(source);',
      'const host = document.createElement("div");',
      'host.className = "para"; host.style.width = "240px"; document.body.append(host);',
      'renderTokens(tokens, host, {});',
      'const url = host.querySelector(".chip.ec");',
      'const result = {',
      ' visible: host.textContent, raw: L.serializeTokens(tokens), source: ser(host),',
      ' protect: [...host.querySelectorAll(".chip.hidden")].filter((c) => c.dataset.src === "\\\\protect").length,',
      ' accents: [...host.querySelectorAll(".chip.char")].map((c) => [c.textContent, c.dataset.src]),',
      ' wrap: url ? getComputedStyle(url).overflowWrap : ""',
      '};',
      'host.remove(); return result;',
      '})()',
    ].join('\n');
    const view = await page.eval(expression);
    has(view.visible, 'Fundação', 'cedilla and unbraced tilde render as Portuguese');
    has(view.visible, 'Ciência', 'unbraced circumflex renders as Portuguese');
    eq(view.visible.includes('\\protect'), false, 'protect command must not be visible');
    eq(view.protect, 1, 'protect must remain in the original source');
    eq(view.raw, source, 'tokens round-trip exactly');
    eq(view.source, source, 'DOM round-trips exactly');
    eq(view.wrap, 'anywhere', 'the DOI should be allowed to wrap');
    eq(view.accents.some(([shown, raw]) => shown === 'ã' && raw === '\\~a'), true,
      'the unbraced accent keeps its exact LaTeX in data-src');
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  async 'render: a quote environment is a block quote, edited in place and saved exactly'(env, page) {
    const view = await page.eval(`(() => {
      const seg = ORDER.find((s) => s.kind === 'quote');
      if (!seg) return { seg: false };
      const bq = seg.el.querySelector('blockquote');
      const cs = bq ? getComputedStyle(bq) : null;
      return { seg: true, tag: bq && bq.tagName, editable: bq && bq.contentEditable, text: bq && bq.textContent,
        marginLeft: cs && parseFloat(cs.marginLeft), border: cs && (cs.borderLeftWidth + ' ' + cs.borderLeftStyle),
        inPara: !!ORDER.find((s) => s.kind === 'para' && s.src.includes('A quoted sentence')) };
    })()`);
    eq(view.seg, true, 'a quote segment exists');
    eq(view.tag, 'BLOCKQUOTE', 'rendered as a blockquote element');
    eq(view.editable, 'true', 'the quote is editable in place');
    has(view.text, 'A quoted sentence from another paper.', 'the quote text is shown');
    eq(view.inPara, false, 'the quote is not inline in a paragraph');
    if (!(view.marginLeft > 0)) throw new Error('the quote is not indented: margin-left=' + view.marginLeft);
    eq(view.border, '3px solid', 'a left rule marks the quote');
    await page.select('A quoted sentence', 'end');
    await page.typeKeys(' (edited)');
    await page.save();
    onlyChange(env, 'main.tex', 'A quoted sentence from another paper.', 'A quoted sentence (edited) from another paper.');
  },

  async 'wrap: $ around a selection makes it maths and keeps the text'(env, page) {
    await page.select('brown');
    await page.key('$', { shift: true });
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick $brown$ fox');
  },

  async 'the page drawn again while it starts keeps an edit just made, and the selection'(env, page) {
    await page.select('brown');
    // in one go, so that nothing else takes the edit up in between
    await page.eval(`mathAtSelection(); RENDER_STAMP = ''; redraw()`);
    await page.select('lazy');
    await page.eval(`RENDER_CACHE.clear(); redraw()`);
    eq(await page.eval(`getSelection().toString()`), 'lazy', 'the selection');
    await page.type('idle');
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox jumps over the lazy dog', 'quick $brown$ fox jumps over the idle dog');
  },

  async 'wrap: brackets, braces and quotes around a selection'(env, page) {
    await page.select('quick');
    await page.key('(', { shift: true });
    await page.select('lazy');
    await page.key(']');
    await page.select('fox');
    await page.key('{', { shift: true });
    await page.select('jumps');
    await page.key('"', { shift: true });
    await page.save();
    onlyChange(env, 'main.tex', 'The quick brown fox jumps over the lazy dog.',
      "The (quick) brown \\{fox\\} ``jumps'' over the [lazy] dog.");
  },

  async 'wrap: the closing key wraps too, and the selection stays on the text'(env, page) {
    await page.select('quick');
    await page.key(')', { shift: true });
    eq(await page.eval(`getSelection().toString()`), 'quick', 'selection after wrapping');
    await page.key('[');
    await page.save();
    onlyChange(env, 'main.tex', 'The quick brown', 'The ([quick]) brown');
  },

  async 'wrap: a selection with maths inside'(env, page) {
    await page.eval(`(() => {
      const seg = ORDER.find((s) => s.kind === 'para' && s.src.includes('We study'));
      const m = seg.edit.querySelector('.chip.math');
      const r = document.createRange();
      r.setStart(m.previousSibling, m.previousSibling.data.indexOf('study'));
      r.setEnd(m.nextSibling, m.nextSibling.data.indexOf('here') + 4);
      seg.edit.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
    })()`);
    await page.key('(', { shift: true });
    await page.save();
    onlyChange(env, 'main.tex', 'We study $x^2 + y^2$ here.', 'We (study $x^2 + y^2$ here).');
  },

  async 'no selection: brackets type normally, quotes open and close, $ opens maths'(env, page) {
    await page.select('lazy dog', 'end');
    await page.typeKeys(' (a) [b] "c"');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog (a) [b] ``c\'\'.');
  },

  async '$ with no selection types a dollar sign when it starts no formula'(env, page) {
    await page.eval('setDollarMaths(false)');
    await page.select('lazy dog', 'end');
    await page.key('$', { shift: true });
    await sleep(100);
    eq(await page.eval(`$('#drawer').hidden`), true, 'no formula editor');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog\\$.');
  },

  async 'Ctrl+M with no selection opens a new formula'(env, page) {
    await page.select('lazy dog', 'end');
    await page.key('m', { ctrl: true });
    await page.waitFor(`!$('#drawer').hidden`);
    await page.eval(`$('#drawer-src').value = '$z$'; $('#drawer-src').dispatchEvent(new Event('input'))`);
    await page.key('Enter', { ctrl: true });
    await page.waitFor(`$('#drawer').hidden`);
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog$z$.');
  },

  async 'paste: $...$ becomes maths'(env, page) {
    const before = await page.eval(`document.querySelectorAll('#doc .chip.math').length`);
    await page.select('lazy dog', 'end');
    await page.paste(' where $a_1 + b$ and $$c^2$$ and \\(d\\) hold');
    eq(await page.eval(`document.querySelectorAll('#doc .chip.math').length`), before + 3, 'maths chips on the page');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog where $a_1 + b$ and $$c^2$$ and \\(d\\) hold.');
  },

  async 'paste: text with special characters is escaped, a lone $ stays a dollar'(env, page) {
    await page.select('lazy dog', 'end');
    await page.paste(' costs 5$ or 50% & a_b');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog costs 5\\$ or 50\\% \\& a\\_b.');
  },

  async 'paste: zero-width spaces from web pages are dropped'(env, page) {
    await page.select('lazy dog', 'end');
    await page.paste(' under $\\pi_1$​, on﻿ it');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog under $\\pi_1$, on it.');
  },

  async 'text characters: \\textless shows as <, a saved \\textbackslash made maths is a backslash'(env, page) {
    env.write('main.tex', FILES['main.tex'].replace('lazy dog.', 'lazy dog \\textless{} \\textbackslash{}G1 end.'));
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src && s.src.includes('textless'))`, 8000, 'the reloaded text');
    has(await page.eval(`ORDER.find((s) => s.src.includes('textless')).edit.textContent`), 'lazy dog < \\G1 end', 'shown as the characters');
    await page.eval(`(() => {
      const ed = ORDER.find((s) => s.src.includes('textless')).edit;
      const c = [...ed.querySelectorAll('.chip.char')].find((x) => x.textContent === '\\\\');
      const r = document.createRange(); r.setStartBefore(c); r.setEnd(c.nextSibling, 2);
      ed.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
    })()`);
    await page.key('$'); await sleep(100);
    await page.save();
    has(env.read('main.tex'), 'lazy dog \\textless{} $\\G1$ end.', 'maths with a backslash');
  },

  async 'paste over a selection replaces it'(env, page) {
    await page.select('brown');
    await page.paste('$\\beta$');
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick $\\beta$ fox');
  },

  async 'copy and paste inside the editor keeps maths and references'(env, page) {
    await page.eval(`(() => {
      const seg = ORDER.find((s) => s.kind === 'para' && s.src.includes('We study'));
      const m = seg.edit.querySelector('.chip.math');
      const r = document.createRange();
      r.setStart(m.previousSibling, m.previousSibling.data.indexOf('We'));
      r.setEnd(m.nextSibling, m.nextSibling.data.length);
      seg.edit.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
    })()`);
    const clip = await page.copy();
    has(clip['text/plain'] || '', '$x^2 + y^2$', 'plain text of a copy');
    await page.select('Final words', 'end');
    await page.paste(clip['text/plain'], Object.fromEntries(Object.entries(clip).filter(([k]) => k !== 'text/plain')));
    await page.save();
    onlyChange(env, 'main.tex', 'Final words', 'Final wordsWe study $x^2 + y^2$ here.');
  },

  async 'paste: LaTeX commands and a tie in plain text become chips'(env, page) {
    await page.select('lazy dog', 'end');
    await page.paste(' see Section~\\ref{sec:body} and \\textbf{bold}');
    const r = await page.eval(`(() => {
      const seg = ORDER.find((s) => s.kind === 'para' && s.src.includes('lazy dog'));
      const ref = seg.edit.querySelector('.chip.ref');
      const tie = seg.edit.querySelector('.chip.tie');
      const strong = seg.edit.querySelector('strong');
      return { ref: ref && ref.dataset.src, tie: tie && tie.dataset.src,
        strong: strong && strong.dataset.prefix, refText: ref && ref.textContent,
        want: labelValue('sec:body') || '??' };
    })()`);
    eq(r.ref, String.raw`\ref{sec:body}`, 'the pasted \\ref is a reference chip');
    eq(r.tie, '~', 'the pasted ~ is a tie chip');
    eq(r.strong, String.raw`\textbf{`, 'the pasted \\textbf wraps its text');
    eq(r.refText, r.want, 'the chip shows the section number from the .aux');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog see Section~\\ref{sec:body} and \\textbf{bold}.');
  },

  async 'typing $...$ makes the typed text maths when the closing $ is typed'(env, page) {
    await page.select('lazy dog', 'end');
    await page.key('$', { shift: true });
    await page.type('x^2');
    await page.key('$', { shift: true });
    const src = await page.eval(`(() => {
      const seg = ORDER.find((s) => s.kind === 'para' && s.src.includes('lazy dog'));
      const m = seg.edit.querySelector('.chip.math');
      return m && m.dataset.src;
    })()`);
    eq(src, '$x^2$', 'the dollars and the text between them are one maths chip');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog$x^2$.');
  },

  async 'typing $ around a price stays a dollar sign'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' costs 5');
    await page.key('$', { shift: true });
    await page.type(' or 10');
    await page.key('$', { shift: true });
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog costs 5\\$ or 10\\$.');
  },

  async 'Enter splits a paragraph, and editing after the save still works'(env, page) {
    await page.select('jumps', 'start');
    await page.key('Enter');
    await page.save();
    onlyChange(env, 'main.tex', 'fox jumps', 'fox \n\njumps');
    eq(await page.eval(`document.querySelectorAll('#doc .chip.parbreak').length`), 0, 'the page is parsed again');
    await page.select('lazy dog', 'end');
    await page.type('s');
    await page.save();
    onlyChange(env, 'main.tex', 'fox jumps over the lazy dog', 'fox \n\njumps over the lazy dogs');
    eq(await page.banner(), '', 'banner');
  },

  async 'Backspace at the start of a paragraph joins it to the one before'(env, page) {
    await page.select('A second', 'start');
    await page.key('Backspace');
    await page.save();
    onlyChange(env, 'main.tex', 'here.\n\nA second', 'here.\nA second');
  },

  async 'adding a paragraph with the + menu'(env, page) {
    await page.eval(`ORDER.find((s) => s.kind === 'para' && s.src.includes('Other papers')).el.querySelector('.tools button').click()`);
    await page.eval(`[...$('#menu').querySelectorAll('button')].find((b) => b.textContent === 'Paragraph').click()`);
    eq(await page.eval(`getSelection().toString()`), 'Write here.', 'the placeholder is selected');
    await page.type('Brand new.');
    await page.save();
    onlyChange(env, 'main.tex', 'Other papers exist.\n', 'Other papers exist.\n\nBrand new.\n');
  },

  async 'find and replace all'(env, page) {
    await page.key('h', { ctrl: true });
    await page.eval(`$('#find-q').value = 'Final'; $('#find-q').dispatchEvent(new Event('input')); $('#find-r').value = 'Last'`);
    await page.eval(`$('#find-all').click()`);
    await page.save();
    onlyChange(env, 'main.tex', 'Final words', 'Last words');
  },

  async 'cut removes the selection and keeps its LaTeX'(env, page) {
    await page.eval(`(() => {
      const seg = ORDER.find((s) => s.kind === 'para' && s.src.includes('We study'));
      const m = seg.edit.querySelector('.chip.math');
      const r = document.createRange();
      r.setStart(m.previousSibling, m.previousSibling.data.indexOf('study'));
      r.setEnd(m.nextSibling, 0);
      seg.edit.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
    })()`);
    const clip = await page.copy('cut');
    eq(clip['text/plain'], 'study $x^2 + y^2$', 'plain text');
    await page.save();
    onlyChange(env, 'main.tex', 'We study $x^2 + y^2$ here.', 'We here.');   // the house rules take out the double space
  },

  async 'figure caption edits save'(env, page) {
    await page.select('A caption here', 'end');
    await page.type(' and more');
    await page.save();
    onlyChange(env, 'main.tex', 'A caption here.', 'A caption here and more.');
  },

  async 'deleting a whole middle sentence leaves no blank line'(env, page) {
    env.write('main.tex', [
      '\\documentclass{article}', '\\begin{document}',
      'First line.', 'Middle line.', 'Last line.', '',
      '\\begin{figure}[t]', '\\fbox{box}', '\\caption{One here.', 'Two here.', 'Three here.}', '\\end{figure}',
      '\\end{document}', ''].join('\n'));
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.kind === 'figure' && s.edit)`, 8000, 'the figure');
    for (const s of ['Middle line.', 'Two here.']) {
      await page.select(s);
      await page.key('Backspace');
    }
    await page.save();
    const text = env.read('main.tex');
    has(text, 'First line.\nLast line.', 'the paragraph keeps one line break');
    has(text, '\\caption{One here.\nThree here.}', 'the caption keeps one line break');
  },

  async 'frontmatter: no deletion takes \\begin{abstract} or \\end{abstract} alone'(env, page) {
    const src = ['\\documentclass{article}', '\\begin{document}', '', '\\maketitle', '',
      'A visible paragraph before.', '', '\\keywords{K}', '', '\\begin{abstract}', 'First abstract sentence.', 'Second abstract sentence.', '\\end{abstract}', '',
      'After the abstract.', '', '\\end{document}', ''].join('\n');
    const fresh = async () => { env.write('main.tex', src); await page.eval('load(true)'); await page.waitFor(`document.querySelector('#doc .chip.runin')`, 8000, 'the abstract'); };
    const nodeOf = (t) => `(() => { for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) { const w = document.createTreeWalker(ed, 4); let n; while ((n = w.nextNode())) if (n.data.includes(${JSON.stringify(t)})) return n; } })()`;
    // Backspace at the start of the abstract: the hidden line break and \begin stay
    await fresh();
    await page.select('First abstract', 'start');
    for (let i = 0; i < 3; i++) await page.key('Backspace');
    await page.save();
    eq(env.read('main.tex'), src, 'Backspace at the start of the abstract');
    // Delete at its end: \end stays
    await page.select('Second abstract sentence.', 'end');
    for (let i = 0; i < 3; i++) await page.key('Delete');
    await page.save();
    eq(env.read('main.tex'), src, 'Delete at the end of the abstract');
    // a selection from the paragraph above into the abstract: the paragraph
    // goes, \keywords (not shown) and \begin{abstract} stay
    await page.eval(`(() => { const r = document.createRange(); r.setStart(${nodeOf('A visible')}, 0); r.setEnd(${nodeOf('First abstract')}, 0); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.key('Backspace');
    await page.save();
    eq(env.read('main.tex'), src.replace('A visible paragraph before.\n\n', ''), 'selection into the abstract');
    // typing over "Abstract. First": the text goes inside the abstract
    await fresh();
    await page.eval(`(() => { const c = document.querySelector('#doc .chip.runin'); const r = document.createRange(); r.setStartBefore(c); r.setEnd(${nodeOf('First abstract')}, 5); c.parentElement.focus(); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.key('x');
    await page.save();
    eq(env.read('main.tex'), src.replace('\\begin{abstract}\nFirst', '\\begin{abstract}\nx'), 'typing over the start of the abstract');
    // a selection from the abstract into the next paragraph keeps \end
    await fresh();
    await page.eval(`(() => { const r = document.createRange(); r.setStart(${nodeOf('Second abstract')}, 0); r.setEnd(${nodeOf('After the')}, 5); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.key('Backspace');
    await page.save();
    const text = env.read('main.tex');
    has(text, '\\begin{abstract}\nFirst abstract sentence.\n', 'the abstract keeps its first sentence');
    has(text, '\\end{abstract}', 'the abstract keeps its end');
    hasNot(text, 'Second abstract', 'the selected text goes');
  },

  async 'frontmatter: a deletion over a hidden \\maketitle takes the text and leaves the command'(env, page) {
    const src = ['\\documentclass{article}', '\\begin{document}', '', 'Some text \\maketitle more text.', '', 'Plain words here.', '', '\\end{document}', ''].join('\n');
    env.write('main.tex', src);
    await page.eval('load(true)');
    await page.waitFor(`[...document.querySelectorAll('#doc [contenteditable=true]')].some((e) => e.textContent.includes('Some text'))`, 8000, 'the paragraph');
    const nodeOf = (t) => `(() => { for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) { const w = document.createTreeWalker(ed, 4); let n; while ((n = w.nextNode())) if (n.data.includes(${JSON.stringify(t)})) return n; } })()`;
    // a selection over the hidden \maketitle, deleted by the browser
    await page.eval(`(() => { const a = ${nodeOf('Some text')}, b = ${nodeOf('more text')}; const r = document.createRange(); r.setStart(a, 5); r.setEnd(b, 4); a.parentElement.closest('[contenteditable=true]').focus(); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.key('Backspace');
    await page.save();
    eq(env.read('main.tex'), src.replace('text \\maketitle mor', '\\maketitle{}'), 'only the selected text went');
    // a deletion that keeps the balance goes through
    await page.select('here.', 'end');
    for (let i = 0; i < 6; i++) await page.key('Backspace');
    await page.save();
    has(env.read('main.tex'), 'Plain words\n', 'a plain deletion is kept');
    has(env.read('main.tex'), '\\maketitle', 'the title stays');
  },

  async 'merge: two sections of one file, then undo'(env, page) {
    const src = ['\\documentclass{article}', '\\begin{document}', '',
      '\\section{Alpha}\\label{sec:a}', 'Alpha text.', '', '\\subsection{A one}', 'A one text.', '',
      '\\section{Beta}\\label{sec:b}', 'Beta text.', '', '\\subsection{B one}', 'B one text.', '',
      'See \\Cref{sec:b}.', '', '\\end{document}', ''].join('\n');
    await mergeFresh(env, page, { 'main.tex': src });
    await mergeStart(page, 'Beta');
    has(await page.eval(`$('#ask-text').textContent`), '1 reference to sec:b', 'the question names the reference');
    await mergeAnswer(page, 'Merge');
    await page.save();
    let text = env.read('main.tex');
    has(text, '\\section{Alpha}\\label{sec:a}\\label{sec:b}\n', 'the label moves to the first heading');
    hasNot(text, '\\section{Beta}', 'the heading goes');
    if (!/A one text\.\n\nBeta text\.\n\n\\subsection\{B one\}/.test(text)) throw new Error('the text does not follow in order:\n' + text);
    await page.select('Alpha text.', 'end');
    await page.key('z', { ctrl: true });
    await page.save();
    eq(env.read('main.tex'), src, 'one undo restores the file');
    // kept as a subsection: everything under it goes one level down
    await mergeStart(page, 'Beta');
    await mergeAnswer(page, 'Merge', true);
    await page.save();
    text = env.read('main.tex');
    has(text, '\\subsection{Beta}\\label{sec:b}\nBeta text.\n\n\\subsubsection{B one}', 'one level down');
    has(text, '\\section{Alpha}\\label{sec:a}\n', 'the first heading keeps its own label only');
  },

  async 'merge: refused for the first heading of a level'(env, page) {
    const src = ['\\documentclass{article}', '\\begin{document}', '', '\\section{Alpha}', 'Alpha text.', '',
      '\\section{Beta}', 'Beta text.', '', '\\subsection{B one}', 'B one text.', '', '\\end{document}', ''].join('\n');
    await mergeFresh(env, page, { 'main.tex': src });
    await mergeStart(page, 'Alpha', false);
    await mergeStart(page, 'B one', false);
    eq(await page.eval(`$('#askbox').hidden`), true, 'no question');
    eq(await page.eval(`FILES['main.tex'].text`), src, 'nothing changes');
  },

  async 'merge: comments behind and between the \\input lines stay when the files are merged'(env, page) {
    const doc = (lines) => ['\\documentclass{article}', '\\begin{document}', '', ...lines, '', '\\end{document}', ''].join('\n');
    const a = '\\section{Ay}\nAy text.\n', b = '\\section{Bee}\nBee text.\n';
    for (const lines of [
      ['\\input{sections/a} % the first', '\\input{sections/b} % the long one'],
      ['\\input{sections/a}', '\\input{sections/b} % the long one'],
      ['\\input{sections/a} % the first', '% between them', '\\input{sections/b}'],
    ]) {
      const files = { 'main.tex': doc(lines), 'sections/a.tex': a, 'sections/b.tex': b };
      const all = () => ['main.tex', 'sections/a.tex'].map((n) => env.read(n)).join('\n');
      await mergeFresh(env, page, files);
      await mergeStart(page, 'Bee');
      await mergeAnswer(page, 'Also merge the files');
      await page.select('Ay text.', 'end');
      await page.key('z', { ctrl: true });
      await page.save();
      for (const [n, t] of Object.entries(files)) eq(env.read(n), t, `undo: ${n}`);
      await mergeStart(page, 'Bee');
      await mergeAnswer(page, 'Also merge the files');
      await page.save();
      await page.waitFor(`!FILES['sections/b.tex']`, 6000, 'b.tex trashed');
      for (const c of lines.join('\n').match(/%.*/g)) eq(all().split(c).length - 1, 1, `${c} is there once`);
      for (const c of ['Ay text.', 'Bee text.']) eq(all().split('\n').filter((l) => l === c).length, 1, `${c} on its own line, not in a comment`);
      hasNot(env.read('main.tex'), 'sections/b', 'b.tex is no longer read');
      has(env.read('main.tex'), '\n\\end{document}', 'the end is on its own line');
    }
  },

  async 'merge: sections in their own files'(env, page) {
    const main = ['\\documentclass{article}', '\\begin{document}', '', '\\input{sections/a}', '\\input{sections/b}', '', '\\end{document}', ''].join('\n');
    const a = '\\section{Ay}\nAy text.\n', b = '\\section{Bee}\\label{sec:b}\nBee text.\n';
    const files = { 'main.tex': main, 'sections/a.tex': a, 'sections/b.tex': b };
    await mergeFresh(env, page, files);
    await mergeStart(page, 'Bee');
    await mergeAnswer(page, 'Also merge the files');
    // undo before saving brings all of it back
    await page.select('Ay text.', 'end');
    await page.key('z', { ctrl: true });
    await page.save();
    for (const [n, t] of Object.entries(files)) eq(env.read(n), t, `undo: ${n}`);
    await mergeStart(page, 'Bee');
    await mergeAnswer(page, 'Also merge the files');
    await page.save();
    await page.waitFor(`!FILES['sections/b.tex']`, 6000, 'b.tex trashed');
    eq(env.read('sections/a.tex'), '\\section{Ay}\\label{sec:b}\nAy text.\n\nBee text.\n', 'a.tex has both texts');
    hasNot(env.read('main.tex'), 'sections/b', 'main.tex no longer reads b.tex');
    eq(fs.existsSync(path.join(env.paper, 'sections/b.tex')), false, 'b.tex moved away');
    if (!fs.readdirSync(path.join(env.state, 'trash')).some((f) => f.endsWith('b.tex'))) throw new Error('b.tex is not in the trash');
    // keep the files: only the heading line goes
    await mergeFresh(env, page, files);
    await mergeStart(page, 'Bee');
    await mergeAnswer(page, 'Keep the files');
    await page.save();
    eq(env.read('main.tex'), main, 'main.tex unchanged');
    eq(env.read('sections/a.tex'), '\\section{Ay}\\label{sec:b}\nAy text.\n', 'the label moves');
    eq(env.read('sections/b.tex').trim(), 'Bee text.', 'b.tex keeps its text');
    // the previous section in the file that reads b.tex: b.tex's text goes in its place
    const main2 = main.replace('\\input{sections/a}\n', a + '\n');
    await mergeFresh(env, page, { 'main.tex': main2, 'sections/b.tex': b });
    await mergeStart(page, 'Bee');
    await mergeAnswer(page, 'Also merge the files');
    await page.save();
    await page.waitFor(`!FILES['sections/b.tex']`, 6000, 'b.tex trashed');
    has(env.read('main.tex'), '\\section{Ay}\\label{sec:b}\nAy text.\n\nBee text.\n\n\\end{document}', 'the text is inlined');
    // a file with two sections: only "Keep the files"
    await mergeFresh(env, page, { ...files, 'sections/b.tex': b + '\n\\section{Cee}\nCee text.\n' });
    await mergeStart(page, 'Bee');
    eq(await page.eval(`[...$('#ask-actions').children].map((x) => x.textContent).join('|')`), 'Keep the files|Cancel', 'only keep');
    await mergeAnswer(page, 'Cancel');
  },

  async 'keys: C-g cancels, M-g goes to a line, the text is checked in en-GB'(env, page) {
    eq(await page.eval(`$('#doc').lang`), 'en-GB', 'the spelling language');
    // C-g drops a selection in the paper
    await selectSpan(page, 'quick', 'brown');
    await page.key('g', { ctrl: true });
    eq(await page.eval(`getSelection().isCollapsed`), true, 'the selection is dropped');
    // and closes the find bar, from its field
    await page.key('f', { ctrl: true });
    await page.waitFor(`!$('#findbar').hidden`, 2000, 'the find bar');
    await page.key('g', { ctrl: true });
    await page.waitFor(`$('#findbar').hidden`, 2000, 'the find bar closed');
    // in the source view: M-g goes to a line, C-g drops the selection and stays
    await page.eval('toggleSource(true)');
    await page.waitFor(`SRC.on && $('#srcta') && $('#srcta').value.length > 0`, 4000, 'the LaTeX view');
    await page.eval(`(() => { window.ANSWER = '3'; const ta = $('#srcta'); ta.focus(); ta.setSelectionRange(0, 5); })()`);
    await page.key('g', { ctrl: true });
    eq(await page.eval(`(() => { const ta = $('#srcta'); return JSON.stringify([SRC.on, ta.selectionStart === ta.selectionEnd]); })()`), '[true,true]', 'C-g stays in the LaTeX view');
    await page.key('g', { alt: true });
    eq(await page.eval(`(() => { const ta = $('#srcta'); return ta.value.slice(0, ta.selectionStart).split('\\n').length; })()`), 3, 'M-g went to line 3');
    await page.eval('toggleSource(false)');
  },

  async 'keys: a chord shows what can follow, and runs its action'(env, page) {
    await page.eval(`(() => { USER_KEYS = { save: ['C-c C-s'], undo: ['C-c u'] }; applyKeymap(); })()`);
    try {
      await typeAt(page, 'lazy dog.', ' Chord');
      await page.key('c', { ctrl: true });
      await page.waitFor(`!$('#whichkey').hidden`, 2000, 'the hint');
      const hint = await page.eval(`$('#whichkey').textContent`);
      has(hint, 'Ctrl+S', 'the next key');
      has(hint, 'Save', 'what it does');
      has(hint, 'Undo', 'the other action');
      await page.key('s', { ctrl: true });
      await page.waitFor(`$('#whichkey').hidden`, 2000, 'the hint closed');
      await page.waitFor(`FILES['main.tex'].disk.includes('lazy dog. Chord')`, 6000, 'the save');
      has(env.read('main.tex'), 'lazy dog. Chord', 'saved by the chord');
      // C-g in the middle of a chord drops it
      await page.key('c', { ctrl: true });
      await page.waitFor(`!$('#whichkey').hidden`, 2000, 'the hint');
      await page.key('g', { ctrl: true });
      eq(await page.eval(`JSON.stringify([$('#whichkey').hidden, PREFIX])`), '[true,null]', 'the chord is dropped');
      // Keys… records two presses less than a second apart as a chord
      await page.eval(`(() => { openKeys(); [...document.querySelectorAll('#keys-list .keyrow')].find((r) => r.firstChild.textContent === 'Find').querySelector('button').click(); })()`);
      await page.key('x', { ctrl: true });
      await page.key('f', { ctrl: true });
      await page.waitFor(`!RECORDING`, 3000, 'the recording to end');
      eq(await page.eval(`JSON.stringify(KEYS_DRAFT.find)`), '["C-x C-f"]', 'the chord recorded');
      await page.eval(`closeSettings()`);
    } finally {
      await page.eval(`(() => { USER_KEYS = {}; applyKeymap(); })()`);
    }
  },

  async 'sidebar: contents, filter, a jump there and back'(env, page) {
    try {
      await page.key('o', { alt: true });
      await page.waitFor(`!$('#sidebar').hidden && document.activeElement === $('#sb-filter')`, 3000, 'the sidebar and its filter');
      const rows = await page.eval(`JSON.stringify([...document.querySelectorAll('#sb-list .sb-item')].map((r) => [r.className.match(/l\\d/)[0], r.querySelector('.sb-text').textContent]))`);
      eq(rows, JSON.stringify([['l0', 'Introduction'], ['l0', 'Related work'], ['l0', 'Body'], ['l1', 'Details'], ['l0', 'Conclusion']]), 'the headings, by level');
      await page.type('det');
      eq(await page.eval(`document.querySelectorAll('#sb-list .sb-item').length`), 1, 'the filter');
      await page.key('Enter');
      await page.waitFor(`caretSeg() && caretSeg().src.includes('Details')`, 3000, 'the caret in the heading');
      eq(await page.eval(`NAV.back.length > 0`), true, 'the way back is kept');
      // the section in view is marked
      const current = `(document.querySelector('#sb-list .sb-item.current .sb-text') || {}).textContent`;
      await page.eval(`(() => { toggleSidebar(true, false); $('#sb-filter').value = ''; drawSidebar(); scrollTo(0, 0); markCurrentSection(); })()`);
      eq(await page.eval(current), 'Introduction', 'the current section at the top');
      await page.eval(`(() => { ORDER.find((s) => s.kind === 'heading' && s.src.includes('Details')).el.scrollIntoView({ block: 'start' }); markCurrentSection(); })()`);
      eq(await page.eval(current), 'Details', 'the current section further down');
    } finally {
      await page.eval(`toggleSidebar(false)`);
    }
  },

  async 'sidebar: results with their numbers, titles and labels, and the source view'(env, page) {
    env.write('main.tex', ['\\documentclass{article}', '\\usepackage{amsthm}', '\\newtheorem{lemma}{Lemma}', '\\newtheorem{theorem}{Theorem}', '\\begin{document}', '',
      '\\section{Games}', 'Text.', '', '\\begin{lemma}[Hybrid two]\\label{lem:h2}', 'A claim.', '\\end{lemma}', '',
      '\\subsection{Main}', '\\begin{theorem}', 'Another claim.', '\\end{theorem}', '', '\\end{document}', ''].join('\n'));
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc .chip.thmhead')`, 8000, 'the lemma');
    try {
      await page.eval(`(() => { toggleSidebar(true); $('#sb-tab-results').click(); })()`);
      const rows = await page.eval(`JSON.stringify([...document.querySelectorAll('#sb-list .sb-item')].map((r) => [r.querySelector('.sb-text').textContent, (r.querySelector('.sb-key') || {}).textContent || '']))`);
      eq(rows, JSON.stringify([['Lemma 1 (Hybrid two)', 'lem:h2'], ['Theorem 1', '']]), 'the results');
      await page.eval(`$('#sb-filter').value = 'h2'; $('#sb-filter').dispatchEvent(new Event('input'))`);
      await page.key('Enter');
      await page.waitFor(`caretSeg() && caretSeg().src.includes('A claim.')`, 3000, 'the caret in the lemma');
      // the source view: the headings of the file, and their lines
      await page.eval(`(() => { toggleSidebar(true, false); $('#sb-filter').value = ''; $('#sb-tab-contents').click(); toggleSource(true); })()`);
      await page.waitFor(`SRC.on && $('#srcta') && $('#srcta').value.includes('Games')`, 4000, 'the LaTeX view');
      await page.waitFor(`SIDEBAR.all.length === 2 && SIDEBAR.all.every((it) => it.line)`, 3000, 'the two headings of the file');
      await page.eval(`[...document.querySelectorAll('#sb-list .sb-item')].find((r) => r.textContent.includes('Main')).click()`);
      eq(await page.eval(`(() => { const ta = $('#srcta'); return ta.value.slice(0, ta.selectionStart).split('\\n').length; })()`), 14, 'the line of Main');
      await page.eval('toggleSource(false)');
    } finally {
      await page.eval(`toggleSidebar(false)`);
    }
  },

  async 'label rename: from the sidebar, in every file and reference, undone at once'(env, page) {
    const main = ['\\documentclass{article}', '\\usepackage{amsthm}', '\\usepackage{cleveref}', '\\newtheorem{lemma}{Lemma}', '\\begin{document}', '',
      '\\section{Games}\\label{sec:games}', 'Text.', '', '\\begin{lemma}[Hybrid two]\\label{lem:h2}', 'A claim.', '\\end{lemma}', '',
      '\\begin{lemma}\\label{lem:h22}', 'Another.', '\\end{lemma}', '',
      'By \\cref{lem:h2} and \\Cref{lem:h22, lem:h2}, \\crefrange{sec:games}{lem:h2}, \\hyperref[lem:h2]{this} and \\ref{lem:h22}.', '',
      '\\input{more}', '', '\\end{document}', ''].join('\n');
    const more = 'See \\eqref{lem:h2} and \\pageref{lem:h2}.\n';
    env.write('main.tex', main);
    env.write('more.tex', more);
    await page.eval('load(true)');
    await page.waitFor(`!!(document.querySelector('#doc .chip.thmhead') && FILES['more.tex'])`, 8000, 'the paper');
    const rename = async (from, to) => {
      await page.eval(`(() => { toggleSidebar(true); $('#sb-tab-results').click(); const row = [...document.querySelectorAll('#sb-list .sb-item')].find((r) => (r.querySelector('.sb-key') || {}).textContent === ${JSON.stringify(from)}); row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); })()`);
      await page.waitFor(`document.activeElement.className === 'rn-to' && RN.what.name === ${JSON.stringify(from)}`, 3000, 'the list of its places');
      await page.typeKeys(to);
      await page.key('Enter', { ctrl: true });
    };
    try {
      // refused: a space, or a key in use; nothing changes
      await rename('lem:h2', 'lem h2');
      await rename('lem:h2', 'lem:h22');
      eq(await page.eval(`FILES['main.tex'].text`), main, 'refused keys change nothing');
      has(await page.eval(`document.querySelector('.rn-says').textContent`), 'lem:h22 is already a label', 'why');
      await rename('lem:h2', 'lem:hybrid2');
      await page.save();
      eq(env.read('main.tex'), main.replace('\\label{lem:h2}', '\\label{lem:hybrid2}').replace('\\cref{lem:h2}', '\\cref{lem:hybrid2}')
        .replace('\\Cref{lem:h22, lem:h2}', '\\Cref{lem:h22, lem:hybrid2}').replace('{sec:games}{lem:h2}', '{sec:games}{lem:hybrid2}')
        .replace('\\hyperref[lem:h2]', '\\hyperref[lem:hybrid2]'), 'main.tex');
      eq(env.read('more.tex'), 'See \\eqref{lem:hybrid2} and \\pageref{lem:hybrid2}.\n', 'more.tex');
      // one undo restores both files
      await page.select('A claim.', 'end');
      await page.key('z', { ctrl: true });
      await page.save();
      eq(env.read('main.tex'), main, 'undo: main.tex');
      eq(env.read('more.tex'), more, 'undo: more.tex');
    } finally {
      await page.eval(`toggleSidebar(false)`);
    }
  },

  async 'find: maths between $…$, by token, whole formula or any, and replaced'(env, page) {
    const src = ['\\documentclass{article}', '\\begin{document}', '',
      'Say hello $x_1 + y$ and $\\max$ and $\\exp$ and $\\mathsf{x}$, then Hello world $z$.', '', '\\end{document}', ''].join('\n');
    env.write('main.tex', src);
    await page.eval('load(true)');
    await page.waitFor(`!!document.querySelector('#doc .chip.math')`, 8000, 'the formulas');
    const count = async (q) => {
      await page.eval(`(() => { $('#find-q').value = ${JSON.stringify(q)}; $('#find-q').dispatchEvent(new Event('input')); })()`);
      return page.eval('FIND.matches.length');
    };
    await page.key('f', { ctrl: true });
    await page.waitFor(`!$('#findbar').hidden`, 2000, 'the find bar');
    eq(await count('$x$'), 2, '$x$: the token x, not \\max or \\exp');
    eq(await page.eval(`$('#find-lit').checked`), true, 'a $ turns maths on');
    eq(await count('$X$'), 0, 'maths keep their case');
    eq(await count('$=z$'), 1, '$=z$: the formula z');
    eq(await count('$= x_1+y $'), 1, 'spaces do not count');
    eq(await count('hello $$'), 1, 'hello followed by a formula, in either case');
    eq(await count('world $z$'), 1, 'text then maths');
    has(await page.eval(`$('#find-list').children[0].textContent`), 'Hello world $z$.', 'the context shows the maths as LaTeX');
    // replaced: the formula z becomes w
    await count('$=z$');
    await page.eval(`(() => { $('#find-r').value = '$w$'; })()`);
    await page.eval('replaceAllMatches()');
    await page.save();
    has(env.read('main.tex'), 'Hello world $w$.', 'the formula replaced');
    // with maths off, only the text is searched, as before
    await page.eval(`(() => { $('#find-lit').checked = false; })()`);
    eq(await count('hello'), 2, 'text only');
    // one row per match with its context; the arrows move, Enter stays there
    eq(await page.eval(`JSON.stringify([...$('#find-list').children].map((r) => r.querySelector('mark').textContent))`), '["hello","Hello"]', 'the list');
    has(await page.eval(`$('#find-list').children[0].textContent`), 'Say hello … and', 'the context (formulas as … with maths off)');
    await page.eval(`$('#find-q').focus()`);
    await page.key('ArrowDown');
    await page.key('ArrowDown');
    await page.key('Enter');
    await page.waitFor(`$('#findbar').hidden`, 2000, 'the bar closed');
    eq(await page.eval(`getSelection().toString().toLowerCase()`), 'hello', 'the match is selected');
  },

  async 'find: Ctrl+Shift+F searches the source of every .tex and .bib file'(env, page) {
    await page.select('lazy dog');
    await page.key('F', { ctrl: true, shift: true });
    await page.waitFor(`!$('#palette').hidden`, 3000, 'the palette');
    const rows = async (q) => {
      await page.eval(`(() => { $('#pal-q').value = ${JSON.stringify(q)}; $('#pal-q').dispatchEvent(new Event('input')); })()`);
      await sleep(300);
      return page.eval(`[...document.querySelectorAll('#pal-list .pal-item .main')].map((m) => m.textContent).join('|')`);
    };
    eq(await rows('dog lazy'), 'main.tex:6', 'words in any order, in main.tex');
    eq(await rows('detail text'), 'sections/body.tex:5', 'in an \\input file');
    eq(await rows('goldwasser'), 'refs.bib:2', 'in the .bib');
    await page.key('Enter');
    await page.waitFor(`SRC.on && SRC.name === 'refs.bib'`, 5000, 'the LaTeX view at the .bib');
    eq(await page.eval(`(() => { const ta = $('#srcta'); return ta.value.slice(0, ta.selectionStart).split('\\n').length; })()`), 2, 'at its line');
    await page.eval('toggleSource(false)');
  },

  async 'a caption or heading never gets a blank line'(env, page) {
    env.write('main.tex', [
      '\\documentclass{article}', '\\begin{document}',
      '\\section{A title}', '',
      '\\begin{figure}[t]', '\\fbox{box}', '\\caption{One here.', 'Two here.}', '\\end{figure}',
      '\\end{document}', ''].join('\n'));
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.kind === 'figure' && s.edit)`, 8000, 'the figure');
    // what Chrome may leave after deleting across a line break: a <br>
    // beside the line break chip, a break typed into a heading
    await page.eval(`(() => {
      const fig = ORDER.find((s) => s.kind === 'figure').edit;
      fig.insertBefore(document.createElement('br'), fig.querySelector('.nl'));
      const h = ORDER.find((s) => s.kind === 'heading').edit;
      h.append(document.createElement('br'), document.createTextNode('more'));
      for (const s of ORDER) if (s.kind === 'figure' || s.kind === 'heading') s.touched = true;
    })()`);
    await page.save();
    const text = env.read('main.tex');
    has(text, '\\caption{One here.\nTwo here.}', 'the caption keeps one line break');
    has(text, '\\section{A title\nmore}', 'the heading keeps one line break');
  },

  async 'heading numbers come from the .aux only while it matches'(env, page) {
    env.write('main.tex', [
      '\\documentclass{article}', '\\begin{document}',
      '\\section{One}', '', '\\subsection{Gone}', '', '\\section{Two}', '', '\\subsection{Kept}', '',
      '\\appendix', '', '\\section{App}', '', '\\end{document}', ''].join('\n'));
    await page.eval('load(true)');
    await page.waitFor(`ORDER.filter((s) => s.kind === 'heading').length === 5`, 8000, 'the headings');
    const nums = () => page.eval(`ORDER.filter((s) => s.kind === 'heading').map((s) => (s.el.querySelector('.num') || {}).textContent || '').join(' ')`);
    // the .aux of a build with a References entry and custom numbers
    const aux = [['section', 'I'], ['subsection', 'I.a'], ['section', 'II'], ['subsection', 'II.a'], ['section', ''], ['section', 'Z']];
    // set again until no reload after the first build replaces it
    const heads = JSON.stringify(aux.map(([level, num]) => ({ level, num, title: '' })));
    await page.waitFor(`(DOC.aux.heads = ${heads}, render(), ORDER.find((s) => s.kind === 'heading').el.querySelector('.num').textContent === 'I')`, 8000, 'the .aux numbers');
    eq(await nums(), 'I I.a II II.a Z', 'the numbers of the .aux, References left out');
    // the subsection deleted before the next build: counted on the page
    await page.eval(`(() => { const t = FILES['main.tex']; t.text = t.text.replace('\\\\subsection{Gone}\\n\\n', ''); render(); })()`);
    eq(await nums(), '1 2 2.1 A', 'counted while the .aux is stale');
  },

  async 'layout declarations are not shown'(env, page) {
    env.write('main.tex', [
      '\\documentclass{article}', '\\begin{document}',
      '{\\raggedright', '\\begin{itemize}', '  \\item An item.', '\\end{itemize}', '}', '',
      '\\end{document}', ''].join('\n'));
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').innerText.includes('An item')`, 8000, 'the list');
    hasNot(await page.eval(`document.querySelector('#doc').innerText`), 'raggedright', 'the page');
  },

  async 'a listing and a figure can be deleted, and undo brings them back'(env, page) {
    page.dialogAnswer = true;
    const before = env.read('main.tex');
    // (the picture of the figure above it comes with the first build and moves the listing down)
    await page.waitFor(`!!document.querySelector('.seg.figure img')`, 15000).catch(() => {});
    // the listing: its ✕ button
    await page.click(`js:ORDER.find((s) => s.kind === 'code').el.querySelector('.tools .deltool')`);
    await page.waitFor(`!ORDER.some((s) => s.kind === 'code' && !s.removed)`, 4000, 'the listing gone');
    // the figure: Ctrl+Alt+X with the cursor in its caption
    await page.select('A caption here');
    await page.key('x', { ctrl: true, alt: true });
    await page.waitFor(`!ORDER.some((s) => s.kind === 'figure' && !s.removed)`, 4000, 'the figure gone');
    await page.save();
    let text = env.read('main.tex');
    hasNot(text, 'code line', 'the listing');
    hasNot(text, 'A caption here', 'the figure');
    hasNot(text, '\n\n\n', 'a run of blank lines');
    has(page.dialogs.join('\n'), 'Delete this listing?', 'the question for the listing');
    has(page.dialogs.join('\n'), 'Delete this figure?', 'the question for the figure');
    await page.key('z', { ctrl: true });
    await page.key('z', { ctrl: true });
    await page.save();
    eq(env.read('main.tex'), before, 'the file after two undos');
  },

  async 'Ctrl+Alt+X in a listing deletes it; declining keeps it'(env, page) {
    page.dialogAnswer = false;
    await page.eval(`(() => { const ta = ORDER.find((s) => s.kind === 'code').edit; ta.focus(); ta.setSelectionRange(0, 0); })()`);
    await page.key('x', { ctrl: true, alt: true });
    has(page.dialogs.join('\n'), 'Delete this listing?', 'the question');
    eq(await page.eval(`ORDER.some((s) => s.kind === 'code' && !s.removed)`), true, 'the listing kept');
    page.dialogAnswer = true;
    await page.key('x', { ctrl: true, alt: true });
    // (the question is in the page: its answer and the deletion follow a moment later)
    await page.waitFor(`!ORDER.some((s) => s.kind === 'code' && !s.removed)`, 6000, 'the listing deleted');
    await page.save();
    hasNot(env.read('main.tex'), 'code line', 'the listing');
  },

  async 'code block edits save'(env, page) {
    await page.eval(`(() => { const ta = ORDER.find((s) => s.kind === 'code').edit; ta.focus(); ta.setSelectionRange(ta.value.indexOf('line') + 4, ta.value.indexOf('line') + 4); })()`);
    await page.type(' two');
    await page.save();
    onlyChange(env, 'main.tex', 'code line', 'code line two');
  },

  async 'Ctrl+M on a selection makes maths from typed text'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' with x^2_i here');
    await page.select('x^2_i');
    await page.key('m', { ctrl: true });
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog with $x^2_i$ here.');
  },

  async 'undo restores the text'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' oops');
    await page.waitFor('editedFiles().length === 1');
    await page.key('z', { ctrl: true });
    await page.waitFor(`!document.querySelector('#doc').innerText.includes('oops')`, 4000, 'undo');
    eq(await dirty(page), 0, 'edited files after undo');
    await page.key('z', { ctrl: true, shift: true });
    await page.waitFor(`document.querySelector('#doc').innerText.includes('oops')`, 4000, 'redo');
  },

  async 'Ctrl+B and Ctrl+I wrap the selection'(env, page) {
    await page.select('quick');
    await page.key('b', { ctrl: true });
    await page.select('lazy');
    await page.key('i', { ctrl: true });
    await page.save();
    onlyChange(env, 'main.tex', 'The quick brown fox jumps over the lazy dog.',
      'The \\textbf{quick} brown fox jumps over the \\emph{lazy} dog.');
  },

  async 'house rules: declining saves the text as typed'(env, page) {
    page.dialogAnswer = false;
    await page.select('lazy dog', 'end');
    await page.type(' see Section ');
    await page.eval(`(() => { const r = getSelection().getRangeAt(0); const c = chip('ref', '\\\\ref{sec:body}', '2'); r.insertNode(c); setCaretAfter(c); })()`);
    await page.save();
    has(page.dialogs.join('\n'), 'Tidy the LaTeX', 'the question');
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog see Section \\ref{sec:body}.');
    eq(await dirty(page), 0, 'edited files after saving');
  },

  async 'house rules: accepting adds the tie'(env, page) {
    page.dialogAnswer = true;
    await page.select('lazy dog', 'end');
    await page.type(' see Section ');
    await page.eval(`(() => { const r = getSelection().getRangeAt(0); const c = chip('ref', '\\\\ref{sec:body}', '2'); r.insertNode(c); setCaretAfter(c); })()`);
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog see Section~\\ref{sec:body}.');
    eq(await dirty(page), 0, 'edited files after saving');
  },

  async 'house rules: one sentence per line splits the changed line only'(env, page) {
    env.write('main.tex', [
      '\\documentclass{article}', '\\begin{document}',
      'Old one. Old two.', 'The lazy dog.', '',
      '\\end{document}', ''].join('\n'));
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').innerText.includes('lazy dog')`, 8000, 'the paragraph');
    await page.eval(`DOC.config.house_rules = { ...(DOC.config.house_rules || {}), one_sentence_per_line: true }`);
    page.dialogAnswer = true;
    await page.select('lazy dog', 'end');
    await page.type(' sleeps. Then e.g. Smith reads. And c.f. this');
    await page.save();
    const text = env.read('main.tex');
    has(text, 'Old one. Old two.\nThe lazy dog sleeps.\nThen e.g. Smith reads.\nAnd c.f. this.\n', 'the split');
    has(page.dialogs.join('\n'), 'Tidy the LaTeX', 'the question');
    has(await page.eval(`document.querySelector('#banner') ? document.querySelector('#banner').innerText : ''`), 'c.f. (cf.)', 'the misspelling named');
  },

  async 'house rules: declining one sentence per line keeps the line'(env, page) {
    env.write('main.tex', ['\\documentclass{article}', '\\begin{document}', 'The lazy dog.', '', '\\end{document}', ''].join('\n'));
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').innerText.includes('lazy dog')`, 8000, 'the paragraph');
    await page.eval(`DOC.config.house_rules = { ...(DOC.config.house_rules || {}), one_sentence_per_line: true }`);
    page.dialogAnswer = false;
    await page.select('lazy dog', 'end');
    await page.type(' sleeps. Then it wakes');
    await page.save();
    has(env.read('main.tex'), 'The lazy dog sleeps. Then it wakes.\n', 'the line as typed');
  },

  async 'move a section down and up keeps blank lines'(env, page) {
    const click = (title, button) => page.click(headBtn(title, button));
    await click('Introduction', 'Move this section down');
    await page.save();
    const t = env.read('main.tex');
    has(t, '\\begin{document}\n\\section{Related work}\nOther papers exist.\n\n\\section{Introduction}', 'the sections swapped');
    has(t, 'encryption schemes.\n\n\\input{sections/body}', 'the input stays, after a blank line');
    await click('Introduction', 'Move this section up');
    await page.save();
    eq(env.read('main.tex'), MAIN, 'moving it back gives the original file');
  },

  async 'moving a section never carries the end of the document; a section file moves as its input'(env, page) {
    const click = (title, button) => page.click(headBtn(title, button));
    await click('Conclusion', 'Move this section up');          // the last one: \end{document} stays
    await page.save();
    const up = env.read('main.tex');
    if (!(up.indexOf('\\section{Conclusion}') < up.indexOf('\\input{sections/body}')) || !up.trimEnd().endsWith('\\end{document}')) throw new Error('the last section did not move alone:\n' + up);
    await page.key('z', { ctrl: true });
    await click('Related work', 'Move this section down');      // next is \input{sections/body}, a whole section
    await page.save();
    const main = env.read('main.tex');
    if (!(main.indexOf('\\input{sections/body}') < main.indexOf('\\section{Related work}'))) throw new Error('the section file did not move:\n' + main);
    has(main, '\\end{document}', 'end of the document kept');
    untouched(env, 'sections/body.tex');
  },

  async 'undo and redo keep the text on screen where it was'(env, page) {
    // a paper long enough to scroll, with numbered paragraphs
    const paras = Array.from({ length: 60 }, (_, i) => `Paragraph number ${i} has enough words to wrap over a couple of lines in the editor, so that its height matters when the page is drawn again after a change.`);
    env.write('main.tex', '\\documentclass{article}\n\\begin{document}\n\\section{Long}\n' + paras.join('\n\n') + '\n\\end{document}\n');
    await page.eval('load(true)');
    await page.waitFor(`/Paragraph number 59/.test($('#doc').textContent)`, 8000, 'the long paper');
    // the server also notices the file changed and the page reloads it once
    // more: let that settle before placing the view
    await sleep(2500);
    const top = (n) => page.eval(`(() => { const s = ORDER.find((x) => x.kind === 'para' && x.src.startsWith('Paragraph number ${n} ')); return Math.round(s.el.getBoundingClientRect().top); })()`);
    const caret = (n, where) => page.eval(`(() => { const s = ORDER.find((x) => x.kind === 'para' && x.src.startsWith('Paragraph number ${n} ')); s.edit.focus({ preventScroll: true });
      const w = document.createTreeWalker(s.edit, NodeFilter.SHOW_TEXT); const t = w.nextNode(); const i = t.data.indexOf(${JSON.stringify(where)}) + ${where.length};
      const r = document.createRange(); r.setStart(t, i); r.collapse(true); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); })()`);
    // as a wheel would: the view held after the reload lets go
    await page.eval(`(() => { if (anchorHold) anchorHold(); const s = ORDER.find((x) => x.kind === 'para' && x.src.startsWith('Paragraph number 30 ')); window.scrollBy(0, s.el.getBoundingClientRect().top - 420); })()`);
    await sleep(300);
    const check = async (what) => {
      if (process.env.UNDO_DEBUG) console.log(what, JSON.stringify(await page.eval(`[scrollY, ...[27,28,29,30,31,32].map((n) => { const s = ORDER.find((x) => x.kind === 'para' && x.src.startsWith('Paragraph number ' + n + ' ')); return n + ':' + Math.round(s.el.getBoundingClientRect().top) + '/' + Math.round(s.el.getBoundingClientRect().height) + '/' + s.el.parentNode.dataset.page; })]`)));
      const y = await top(31);
      if (Math.abs(y - base) > 3) throw new Error(`${what}: paragraph 31 moved from ${base} to ${y}`);
    };
    // typing, a split and a join, each undone and redone, in paragraph 30 (on screen)
    await caret(30, 'enough words');
    const before = await top(30);
    await page.type(' extra');
    await sleep(300);
    const typed = await top(30);
    if (Math.abs(typed - before) > 3) throw new Error(`typing moved the paragraph from ${before} to ${typed}`);
    await sleep(300);
    const base = await top(31);
    if (process.env.UNDO_DEBUG) { const c = check; await c('before').catch(() => {}); }
    await page.key('z', { ctrl: true }); await sleep(500); await check('undo typing');
    await page.key('z', { ctrl: true, shift: true }); await sleep(500); await check('redo typing');
    await caret(29, 'drawn again');
    await page.key('Enter'); await sleep(500);
    const split = await top(31);
    await page.key('z', { ctrl: true }); await sleep(500);
    const y1 = await top(31);
    if (Math.abs(y1 - base) > 3 && Math.abs(y1 - split) > 3) throw new Error(`undo split: paragraph 31 jumped to ${y1} (was ${base}, ${split} after the split)`);
    await page.key('z', { ctrl: true, shift: true }); await sleep(500);
    const y2 = await top(31);
    if (Math.abs(y2 - split) > 3 && Math.abs(y2 - base) > 3) throw new Error(`redo split: paragraph 31 jumped to ${y2}`);
  },

  async 'files: To file moves a section into sections/, Undo takes it back, save writes it'(env, page) {
    await page.click(headBtn('Related work', 'Move this section into a file'));
    await page.waitFor(`!!FILES['sections/related-work.tex']`, 4000, 'the new file');
    has(await page.pageText(), 'Other papers exist.', 'the text still shows');
    await page.key('z', { ctrl: true });
    await page.waitFor(`editedFiles().length === 0`, 4000, 'undo to leave nothing to save');
    await page.click(headBtn('Related work', 'Move this section into a file'));
    await page.save();
    const main = env.read('main.tex');
    has(main, '\\input{sections/related-work}', 'the input');
    hasNot(main, 'Other papers exist.', 'the text left main.tex');
    eq(env.read('sections/related-work.tex'), '\\section{Related work}\nOther papers exist.\n', 'the section file');
    untouched(env, 'sections/body.tex');
  },

  async 'files: one file per section, named after labels and titles'(env, page) {
    await page.eval(`splitAllSections()`);
    await page.save();
    const main = env.read('main.tex');
    has(main, '\\input{sections/intro}', 'named after its label');
    has(main, '\\input{sections/conclusion}', 'named after its title');
    has(main, '\\bibliography{refs}\n\\end{document}', 'the bibliography stays in main.tex');
    has(env.read('sections/intro.tex'), 'quick brown fox', 'the intro file');
    hasNot(env.read('sections/conclusion.tex'), 'bibliography', 'the conclusion file');
    untouched(env, 'sections/body.tex');
  },

  async 'house rules: the banner shows where, and closes'(env, page) {
    await page.eval(`(() => { const s = ORDER.find((x) => x.kind === 'para' && x.src.includes('Other papers')); s.edit.append(' See (', chip('ref', '\\\\cref{sec:intro}', 'Section 1'), ').'); s.touched = true; markEdited(); })()`);
    await page.save();
    await page.waitFor(`/bracketed/.test($('#banner').textContent)`, 4000, 'the warning');
    await page.eval(`[...$('#banner').querySelectorAll('.banner-act')].find((b) => /Show/.test(b.textContent)).click()`);
    await page.waitFor(`!!document.querySelector('#doc .seg.house-flag')`, 2000, 'the block flagged');
    await page.eval(`$('#banner .banner-close').click()`);
    await page.waitFor(`$('#banner').hidden`, 2000, 'the banner closed');
  },

  async 'source view: a new file, read by the document, saved with its input'(env, page) {
    await page.eval(`(() => { window.ANSWER = 'sections/extra.tex'; })()`);
    await page.select('Other papers exist.', 'end');
    await page.eval('toggleSource(true)');
    await page.waitFor(`SRC.on && SRC.name`, 4000, 'the LaTeX view');
    await page.eval('srcNewFile()');
    await page.waitFor(`SRC.name === 'sections/extra.tex'`, 6000, 'the new file open');
    eq(env.read('sections/extra.tex'), '% extra.tex\n', 'made on disk at once');
    if (process.env.SRC_DEBUG) console.log(await page.eval(`JSON.stringify({ main: FILES['main.tex'].text.includes('extra'), at: SRC.paperAt && SRC.paperAt.src.slice(0, 30), doc: !!DOC.files['sections/extra.tex'], files: SRC.files.filter((f) => f.name.includes('extra')) })`));
    // typed in the source view, then saved with the paper
    await page.eval(`(() => { const ta = $('#srcta'); ta.value = 'Extra words.\\n'; ta.dispatchEvent(new Event('input')); })()`);
    await sleep(600);
    await page.save();
    eq(env.read('sections/extra.tex'), 'Extra words.\n', 'its text');
    has(env.read('main.tex'), 'Other papers exist.\n\n\\input{sections/extra}', 'read after the block the cursor was in');
  },

  async 'source view: open in your editor; preview only follows the file on disk'(env, page) {
    const out = path.join(env.dir, 'editor-called');
    fs.writeFileSync(path.join(env.state, 'config.json'), JSON.stringify({ build: 'true',
      external_editor: ['sh', '-c', 'printf "%s:%s" "$1" "$2" > "$3"', 'sh', '{file}', '{line}', out] }));
    await env.stopServer(); await env.startServer();
    await page.select('lazy dog', 'end');
    await page.eval('toggleSource(true)');
    await page.waitFor(`SRC.on && SRC.name === 'main.tex'`, 4000, 'the LaTeX view');
    await page.eval('setSourcePreview(true)');
    eq(await page.eval(`$('#srcta').readOnly`), true, 'read only in preview');
    await page.click('#srcext');
    await page.waitFor(`true`, 100);
    for (let k = 0; k < 40 && !fs.existsSync(out); k++) await sleep(100);
    const called = fs.readFileSync(out, 'utf8');
    has(called, path.join(env.paper, 'main.tex') + ':', 'the editor got the file');
    const want = FILES['main.tex'].split('\n').findIndex((l) => l.includes('lazy dog')) + 1;
    eq(called.split(':').pop(), String(want), 'at the cursor\'s line');
    // the user's editor saves: the preview shows it
    env.write('main.tex', env.read('main.tex').replace('lazy dog.', 'lazy dog, edited outside.'));
    await page.waitFor(`$('#srcta').value.includes('edited outside')`, 15000, 'the preview following the disk');
    await page.eval('setSourcePreview(false)');
    eq(await page.eval(`$('#srcta').readOnly`), false, 'editable again');
  },

  async 'source view: opens at the place the paper shows, and goes back to the place it shows'(env, page) {
    const paras = Array.from({ length: 90 }, (_, i) => `Paragraph number ${i} has some words in it, enough to fill a line or two of the page here.`);
    env.write('main.tex', '\\documentclass{article}\n\\begin{document}\n' + paras.join('\n\n') + '\n\\end{document}\n');
    await page.eval('toggleSource(false)');
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes('number 89'))`, 8000, 'the long text');
    const lineOf = (n) => 3 + 2 * n;      // paragraph n is on this line of main.tex
    // the paper with paragraph 40 at the top, the caret elsewhere (off screen)
    // (a wheel, as the reader's own scroll, ends the hold on the place after the reload)
    // (again until it holds: the blocks out of the window get their measured
    // heights in the frames after a scroll, which moves what is below them)
    // (twice in a row, 100 ms apart)
    for (let i = 0, still = 0; i < 40 && still < 2; i++) {
      const off = await page.eval(`(() => { dispatchEvent(new WheelEvent('wheel')); getSelection().removeAllRanges(); const s = ORDER.find((x) => x.src.includes('number 40 ')); const d = s.el.getBoundingClientRect().top - chromeBottom() - 6; window.scrollBy(0, d); return Math.abs(d); })()`);
      await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
      await sleep(100);
      still = off < 2 ? still + 1 : 0;
    }
    const y0 = await page.eval(`Math.round(ORDER.find((x) => x.src.includes('number 40 ')).el.getBoundingClientRect().top)`);
    await page.eval('toggleSource(true)');
    await page.waitFor(`SRC.on && SRC.name === 'main.tex'`, 4000, 'the LaTeX view');
    const r = await page.eval(`(() => { const ta = $('#srcta'); return { top: srcTopLine(), y: Math.round(ta.getBoundingClientRect().top + srcLineTop(${lineOf(40)}) - ta.scrollTop) }; })()`);
    if (Math.abs(r.top - lineOf(40)) > 2) throw new Error(`source opened at line ${r.top}, the paper showed line ${lineOf(40)}`);
    const taTop = await page.eval(`Math.round($('#srcta').getBoundingClientRect().top)`);
    if (Math.abs(r.y - Math.max(y0, taTop)) > 40) throw new Error(`line ${lineOf(40)} at ${r.y}px, its block was at ${y0}px (text box from ${taTop}px)`);
    // scrolled to paragraph 70 in the source: back in the paper, paragraph 70 is there
    await page.eval(`(() => { const ta = $('#srcta'); ta.blur(); ta.scrollTop = srcLineTop(${lineOf(70)}) - 50; ta.dispatchEvent(new Event('scroll')); })()`);
    const y1 = await page.eval(`Math.round($('#srcta').getBoundingClientRect().top + srcLineTop(${lineOf(70)}) - $('#srcta').scrollTop)`);
    await page.eval('toggleSource(false)');
    await sleep(100);
    const y2 = await page.eval(`Math.round(ORDER.find((x) => x.src.includes('number 70 ')).el.getBoundingClientRect().top)`);
    if (Math.abs(y2 - y1) > 40) throw new Error(`paragraph 70 at ${y2}px in the paper, its line was at ${y1}px`);
  },

  async 'source view: rename a document file and a bibliography; their readers follow'(env, page) {
    env.write('main.tex', env.read('main.tex'));
    await page.eval('toggleSource(true)');
    await page.waitFor(`SRC.on && SRC.name`, 4000, 'the LaTeX view');
    await page.eval(`openSourceFile('sections/body.tex')`);
    await page.eval(`(() => { window.ANSWER = 'sections/the-body.tex'; })()`);
    await page.eval('srcRename()');
    await page.waitFor(`SRC.name === 'sections/the-body.tex'`, 6000, 'the renamed file open');
    has(env.read('main.tex'), '\\input{sections/the-body}', 'the input follows');
    eq(fs.existsSync(path.join(env.paper, 'sections/body.tex')), false, 'the old name is gone');
    has(env.read('sections/the-body.tex'), '\\section{Body}', 'the text moved');
    await page.eval(`openSourceFile('refs.bib')`);
    await page.eval(`window.ANSWER = 'library.bib'`);
    await page.eval('srcRename()');
    await page.waitFor(`SRC.name === 'library.bib'`, 6000, 'the renamed bibliography');
    has(env.read('main.tex'), '\\bibliography{library}', '\\bibliography follows');
  },

  async 'source view: delete an unused file, and a file the document reads'(env, page) {
    await page.eval('toggleSource(true)');
    await page.waitFor(`SRC.on && SRC.name`, 4000, 'the LaTeX view');
    await page.eval(`openSourceFile('other.tex')`);
    await page.eval('srcDelete()');
    await page.waitFor(`SRC.name === DOC.main`, 6000, 'back on the main file');
    eq(fs.existsSync(path.join(env.paper, 'other.tex')), false, 'other.tex moved away');
    const trash = path.join(env.state, 'trash');
    if (!fs.readdirSync(trash).some((f) => f.endsWith('other.tex'))) throw new Error('other.tex is not in the trash');
    await page.eval(`openSourceFile('sections/body.tex')`);
    await page.eval('srcDelete()');
    await page.waitFor(`SRC.name === DOC.main && !FILES['sections/body.tex']`, 8000, 'body.tex deleted');
    hasNot(env.read('main.tex'), '\\input{sections/body}', 'its input taken out');
    eq(fs.existsSync(path.join(env.paper, 'sections/body.tex')), false, 'body.tex moved away');
    // the main file is never deleted or renamed here
    eq(await page.eval(`$('#srcdelete').disabled && $('#srcrename').disabled`), true, 'main file buttons off');
  },

  async 'source view: rename from the file list, in place'(env, page) {
    await page.eval('toggleSource(true)');
    await page.waitFor(`SRC.on && SRC.name === DOC.main && document.querySelector('#srcfiles .srcrow')`, 4000, 'the LaTeX view');
    const rowOf = (name) => `[...document.querySelectorAll('#srcfiles .srcrow')].find((r) => r.querySelector('.srcfile') && r.querySelector('.srcfile').textContent === ${JSON.stringify(name)})`;
    const field = `document.querySelector('#srcfiles .srcfile-edit')`;
    const answer = (value, key) => page.eval(`(() => { const f = ${field}; f.value = ${JSON.stringify(value)}; f.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true })); })()`);
    // a double-click opens the field, with the bare name selected; Esc keeps the name
    await page.eval(`${rowOf('sections/body.tex')}.querySelector('.srcfile').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await page.waitFor(`!!${field}`, 2000, 'the field');
    eq(await page.eval(`(() => { const f = ${field}; return f.value.slice(f.selectionStart, f.selectionEnd); })()`), 'body', 'the bare name selected');
    await answer('sections/other-name.tex', 'Escape');
    await page.waitFor(`!${field} && !!${rowOf('sections/body.tex')}`, 2000, 'the list as it was');
    // a .tex read by \input, while main.tex is shown
    await page.eval(`${rowOf('sections/body.tex')}.querySelector('.srcfile').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await page.waitFor(`!!${field}`, 2000, 'the field');
    await answer('sections/core.tex', 'Enter');
    await page.waitFor(`!!${rowOf('sections/core.tex')}`, 8000, 'the new name in the list');
    eq(fs.existsSync(path.join(env.paper, 'sections/core.tex')) && !fs.existsSync(path.join(env.paper, 'sections/body.tex')), true, 'the file renamed');
    has(env.read('main.tex'), '\\input{sections/core}', 'the \\input follows');
    eq(await page.eval('SRC.name'), 'main.tex', 'the view stays on main.tex');
    eq(await page.eval(`$('#srcta').value.includes('\\\\input{sections/core}')`), true, 'and shows the new \\input');
    // the .bib, with the ✎ button
    await page.eval(`${rowOf('refs.bib')}.querySelector('.srcfile-ren').click()`);
    await page.waitFor(`!!${field}`, 2000, 'the field');
    await answer('library.bib', 'Enter');
    await page.waitFor(`!!${rowOf('library.bib')}`, 8000, 'library.bib in the list');
    has(env.read('main.tex'), '\\bibliography{library}', '\\bibliography follows');
    // saving afterwards keeps both changes
    await page.save();
    has(env.read('main.tex'), '\\input{sections/core}', 'still there after a save');
    await page.eval('toggleSource(false)');
  },

  async 'source view: delete from the file list, a .bib named by \\bibliography too'(env, page) {
    await page.eval('toggleSource(true)');
    await page.waitFor(`SRC.on && SRC.name === DOC.main && document.querySelector('#srcfiles .srcrow')`, 4000, 'the LaTeX view');
    const del = (name) => page.eval(`[...document.querySelectorAll('#srcfiles .srcrow')].find((r) => r.querySelector('.srcfile').textContent === ${JSON.stringify(name)}).querySelector('.srcfile-del').click()`);
    eq(await page.eval(`[...document.querySelectorAll('#srcfiles .srcrow')].filter((r) => r.querySelector('.srcfile-del')).map((r) => r.querySelector('.srcfile').textContent).includes('main.tex')`), false, 'no ✕ on the main file');
    // a file not shown: the view stays on main.tex
    await del('other.tex');
    await page.waitFor(`!SRC.files.some((f) => f.name === 'other.tex')`, 6000, 'other.tex gone from the list');
    eq(await page.eval('SRC.name'), 'main.tex', 'still on main.tex');
    eq(fs.existsSync(path.join(env.paper, 'other.tex')), false, 'other.tex moved away');
    // the .bib: out of \bibliography, saved, then to the trash
    await del('refs.bib');
    await page.waitFor(`!SRC.files.some((f) => f.name === 'refs.bib')`, 8000, 'refs.bib gone from the list');
    hasNot(env.read('main.tex'), '\\bibliography{refs}', '\\bibliography taken out');
    has(env.read('main.tex'), '\\bibliographystyle{plain}\n\\end{document}', 'the rest stays');
    eq(fs.existsSync(path.join(env.paper, 'refs.bib')), false, 'refs.bib moved away');
    if (!fs.readdirSync(path.join(env.state, 'trash')).some((f) => f.endsWith('refs.bib'))) throw new Error('refs.bib is not in the trash');
    // a file read by \input, from the list while main.tex is shown: the \input goes
    await del('sections/body.tex');
    await page.waitFor(`!SRC.files.some((f) => f.name === 'sections/body.tex')`, 8000, 'body.tex gone from the list');
    hasNot(env.read('main.tex'), '\\input{sections/body}', 'its input taken out');
    eq(await page.eval(`$('#srcta').value.includes('sections/body')`), false, 'the view shows main.tex without it');
  },

  async 'drafts: unsaved edits survive a reload and come back by themselves'(env, page) {
    await page.select('brown');
    await page.type('red');
    await sleep(3500);                                  // a draft is kept every 3 s
    await page.send('Page.reload');                     // (the leave warning is accepted)
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && /edits? from .* (is|are) back/.test($('#banner').textContent)`, 15000, 'the message');
    // textContent: just after a reload, blocks not laid out yet have no innerText
    await page.waitFor(`/quick red fox/.test($('#doc').textContent)`, 4000, 'the edit back');
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick red fox');
    eq(await page.eval(`Object.keys(localStorage).filter((k) => k.startsWith('draft:')).length`), 0, 'no draft left after saving');
  },

  async 'drafts: two windows on one paper each keep their own unsaved words, however they end'(env, page) {
    const keys = () => page.eval(`Object.keys(localStorage).filter((k) => k.startsWith('draft:')).length`);
    const doc = (p) => p.eval(`$('#doc').textContent`), strips = (p) => p.eval(`[...STRIPS.all.values()].map((x) => x.text).flat().map((x) => x.textContent || x).join('')`);
    const type = async (p, was, now) => { await p.select(was); await p.type(now); await p.eval('writeDraft()'); };
    // the process that draws a window: the one that works when it is kept busy
    const kids = (p) => { try { return execFileSync('pgrep', ['-P', String(p)], { encoding: 'utf8' }).trim().split('\n').flatMap((x) => [x, ...kids(x)]); } catch (e) { return []; } };
    const work = () => new Map(kids(process.pid).flatMap((p) => { try { if (!fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('--type=renderer')) return []; const f = fs.readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' '); return [[+p, +f[11]]]; } catch (e) { return []; } }));
    const processOf = async (p) => { const was = work(); await p.eval(`(() => { const t = performance.now(); while (performance.now() - t < 600); })()`); return [...work()].map(([k, v]) => [v - (was.get(k) || 0), k]).sort((x, y) => y[0] - x[0])[0][1]; };
    const end = async (n, crash) => {      // the window n, counted in the order they were opened
      if (crash) process.kill(await processOf(env.pages[n]), 'SIGKILL');     // (Page.crash leaves the process hanging, with all it holds)
      else await CHROME.cdp.send('Target.closeTarget', { targetId: env.targets[n] });
      await sleep(700);
    };
    const open = async () => { const p = await env.openPage(CHROME); await sleep(500); return p; };
    // a window opened beside one with unsaved words does not take them
    await type(page, 'brown', 'red');
    const b = await open();
    has(await doc(b), 'quick brown fox', 'the second window shows the file'); eq(await strips(b), '', 'and says nothing');
    await type(b, 'lazy dog', 'sleepy cat');
    eq(await keys(), 2, 'one for each');
    // the second is closed, or crashes: its words come back in the next, the words of the first stay with the first
    for (const crash of [false, true]) {
      await end(env.pages.length - 1, crash);
      const c = await open();
      has(await doc(c), 'sleepy cat', crash ? 'back after a crash' : 'back after closing'); hasNot(await doc(c), 'red fox', 'not those of the open window');
      await c.eval('writeDraft()');
    }
    has(await doc(page), 'quick red fox', 'the first window still has its own'); hasNot(await doc(page), 'sleepy cat');
    // both end with words at different places: together again
    const d = await open(); await type(d, 'brown', 'green');
    const n = env.pages.length;
    await end(n - 1, true); await end(n - 2, true);
    const e = await open();
    has(await doc(e), 'quick green fox', 'the words of one'); has(await doc(e), 'sleepy cat', 'and of the other');
    // both end with other words at the same place: the newer are back, the others wait
    const f = await open(); await type(f, 'brown', 'white');
    await end(n, true); await end(n + 1, false);
    let g = await open();
    has(await doc(g), 'quick white fox', 'the newer ones'); has(await strips(g), 'other unsaved words at the same places', 'the others are named');
    await g.eval('writeDraft()'); await end(n + 2, true);
    g = await open();
    has(await strips(g), 'other unsaved words at the same places', 'also after another end');
    await g.eval(`unstrip('draft'); 0`); await sleep(100);
    await g.eval(`[...STRIPS.all.values()].find((x) => x.key.startsWith('draft-')).actions[0][1]()`); await sleep(300);
    has(await doc(g), 'quick green fox', 'the others in their place'); has(await doc(g), 'sleepy cat');
    await g.key('z', { ctrl: true }); await sleep(200);
    has(await doc(g), 'quick white fox', 'Ctrl+Z gives the newer ones back');
    eq(env.read('main.tex'), MAIN, 'nothing was written');
  },

  async 'drafts: a crashed window whose lock is still held gives its words back at once; one that only slept keeps its own'(env, page) {
    const held = (id) => page.eval(`navigator.locks.query().then((q) => q.held.some((l) => l.name === 'pe-window:${id}'))`);
    const a = await env.openPage(CHROME), id = await a.eval('DRAFT.id');
    await a.select('brown'); await a.type('red'); await a.eval('writeDraft()'); await sleep(200);
    a.send('Page.crash').catch(() => {}); await sleep(300);
    eq(await held(id), true, 'the lock of the crashed window is still there');
    const b = await env.openPage(CHROME);
    await b.waitFor(`/quick red fox/.test($('#doc').textContent)`, 5000, 'the words back, though the lock is held');
    has(await b.eval(`$('#banner').textContent`), 'back', 'and it is said');
    // b does not answer for a while: its words are taken, and it stores them again itself
    await b.eval(`WINDOWS.close(); writeDraft()`);
    const c = await env.openPage(CHROME);
    await c.waitFor(`/quick red fox/.test($('#doc').textContent)`, 5000, 'taken');
    await b.eval('writeDraft()');
    eq(await b.eval(`JSON.parse(localStorage.getItem(DRAFT.key())).files['main.tex'].text.includes('quick red fox')`), true, 'the window that slept has its draft again');
  },

  async 'drafts: a file changed on disk since is not overwritten by a restored draft'(env, page) {
    await page.select('brown');
    await page.type('red');
    await sleep(3500);
    env.write('main.tex', MAIN.replace('lazy dog', 'sleepy dog'));
    await page.send('Page.reload');
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && /changed on disk since/.test($('#banner').textContent)`, 15000, 'the offer, with the warning');
    await page.eval(`[...$('#banner').querySelectorAll('.banner-act')].find((b) => b.textContent === 'Put back').click()`);
    await page.waitFor(`/quick red fox/.test($('#doc').textContent)`, 4000, 'the edit back');
    await page.key('s', { ctrl: true });
    await page.clash();
    has(env.read('main.tex'), 'sleepy dog', 'the other version is still on disk');
    hasNot(env.read('main.tex'), 'quick red fox', 'not overwritten');
  },

  async 'drafts: Discard forgets them'(env, page) {
    await page.select('brown');
    await page.type('red');
    await sleep(3500);
    await page.send('Page.reload');
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && /edits? from .* (is|are) back/.test($('#banner').textContent)`, 15000, 'the message');
    await page.eval(`[...$('#banner').querySelectorAll('.banner-act')].find((b) => b.textContent === 'Drop').click()`);
    has(await page.eval(`$('#doc').textContent`), 'quick brown fox', 'the text on disk again');
    eq(await dirty(page), 0, 'nothing edited');
    eq(await page.eval(`Object.keys(localStorage).filter((k) => k.startsWith('draft:')).length`), 0, 'forgotten');
    await page.eval('window.beforeReload = true; 0');      // (the old page still answers for a moment)
    await page.send('Page.reload');
    await page.waitFor(`!window.beforeReload && typeof ORDER !== 'undefined' && ORDER.length > 0`, 15000, 'reload');
    await sleep(500);
    hasNot(await page.eval(`$('#banner').hidden ? '' : $('#banner').textContent`), 'edit from', 'no message again');
  },

  async 'a11y: every panel has a × that closes it'(env, page) {
    await page.eval('openFind(false)');
    await page.click('#find-close');
    eq(await page.eval(`$('#findbar').hidden`), true, 'find closed by ×');
    await page.eval(`$('#help').click()`);
    await page.waitFor(`!$('#helpbox').hidden`);
    await page.click('#helpclose');
    eq(await page.eval(`$('#helpbox').hidden`), true, 'help closed by ×');
    for (const [open, box, x] of [['openFiles()', '#filesbox', '#files-close'], [`$('#historybtn').click()`, '#historybox', '#history-close'], [`$('#keysbtn').click()`, '#keysbox', '#settings > .xclose']]) {
      await page.eval(open);
      await page.waitFor(`!$('${box}').hidden`, 4000, box);
      eq(await page.eval(`!!$('${x}').querySelector('use') && $('${x}').getAttribute('aria-label').startsWith('Close')`), true, `${x} is a labelled ×`);
      await page.click(x);
      await page.waitFor(`$('${box}').hidden`, 2000, `${box} closed`);
    }
    await page.select('lazy dog', 'end');
    await page.eval('citePalette()');
    await page.waitFor(`!$('#palette').hidden`, 4000, 'the palette');
    await page.click(`js:document.querySelector('#palette .xclose')`);
    eq(await page.eval(`$('#palette').hidden`), true, 'palette closed by ×');
    await page.eval(`banner('A message')`);
    await page.click(`js:document.querySelector('#banner .xclose')`);
    eq(await page.eval(`$('#banner').hidden`), true, 'banner closed by ×');
  },

  async 'a11y: focus goes into a dialog, stays in it with Tab, and comes back'(env, page) {
    await page.select('lazy dog', 'end');
    await page.eval('openFiles()');
    await page.waitFor(`$('#filesbox').contains(document.activeElement)`, 2000, 'focus in Files');
    for (let i = 0; i < 25; i++) await page.key('Tab');
    eq(await page.eval(`$('#filesbox').contains(document.activeElement)`), true, 'Tab stays inside');
    for (let i = 0; i < 5; i++) await page.key('Tab', { shift: true });
    eq(await page.eval(`$('#filesbox').contains(document.activeElement)`), true, 'Shift+Tab stays inside');
    await page.key('Escape');
    await page.waitFor(`$('#filesbox').hidden`, 2000, 'closed');
    await sleep(100);
    eq(await page.eval(`!!segOf(document.activeElement)`), true, 'focus back in the text');
  },

  async 'a11y: skip link, and the keyboard steps from block to block and heading to heading'(env, page) {
    eq(await page.eval(`$('#skiplink').getAttribute('href')`), '#doc', 'skip link');
    eq(await page.eval(`$('#doc').getAttribute('aria-label')`), 'The paper', 'the paper is labelled');
    await page.select('quick brown fox', 'start');
    await page.key('ArrowDown', { alt: true });
    has(await page.eval(`caretSeg().src`), 'A second paragraph', 'next block');
    await page.key('PageDown', { ctrl: true, alt: true });
    has(await page.eval(`caretSeg().src`), '\\section{Related work}', 'next heading');
    await page.key('ArrowUp', { alt: true });
    has(await page.eval(`caretSeg().src`), 'A second paragraph', 'previous block');
    await sleep(100);
    has(await page.eval(`$('#sr-live').textContent`), 'Paragraph: A second paragraph', 'announced');
    await page.key('PageUp', { ctrl: true, alt: true });
    has(await page.eval(`caretSeg().src`), '\\section{Introduction}', 'previous heading');
  },

  async 'trace: Report a problem keeps what was pressed and done, and flags a jump'(env, page) {
    await page.select('brown');
    await page.type('red');
    await page.key('z', { ctrl: true });
    await page.click('#diffbtn'); await sleep(300); await page.click('#diffbtn');
    // a scroll nobody asked for: the page grows above the view and the browser moves it
    await page.eval(`(() => { document.body.style.minHeight = '5000px'; window.scrollTo(0, 400); })()`);
    await sleep(700);
    await page.eval(`(() => { document.documentElement.scrollTop = 1400; })()`);   // not through scrollBy/scrollTo
    await sleep(700);
    await page.eval(`window.ANSWER = 'the view jumped after undo'`);
    await page.eval('REC.report()');
    await page.waitFor(`/The report is kept on this computer/.test($('#banner').textContent)`, 8000, 'the report');
    const dir = path.join(env.state, 'debug');
    const file = fs.readdirSync(dir).find((f) => f.startsWith('report-'));
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    eq(lines[0].note, 'the view jumped after undo', 'the note first');
    const kinds = new Set(lines.map((l) => l.k));
    for (const k of ['key', 'press', 'typed', 'do', 'jump']) if (!kinds.has(k)) throw new Error(`no ${k} in the report: ${[...kinds].join(', ')}`);
    if (!lines.some((l) => l.k === 'key' && l.key === 'C-z')) throw new Error('Ctrl+Z not recorded');
    if (!lines.some((l) => l.k === 'press' && /diffbtn/.test(l.on))) throw new Error('the Diff click not recorded');
    if (!lines.some((l) => l.k === 'do' && l.fn === 'restore')) throw new Error('the undo not recorded');
    if (lines.some((l) => JSON.stringify(l).includes('"red"'))) throw new Error('typed text was kept');
  },

  async 'new code: the page reloads itself where it was, with its unsaved edits'(env, page) {
    await page.select('brown');
    await page.type('red');
    await page.eval(`(() => { openFind(false); $('#find-q').value = 'paper'; $('#find-q').dispatchEvent(new Event('input')); })()`);
    await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('Related work')); window.scrollBy(0, s.el.getBoundingClientRect().top - 300); if (anchorHold) anchorHold(); })()`);
    await sleep(300);
    const before = await page.eval(`Math.round(ORDER.find((x) => x.src.includes('Related work')).el.getBoundingClientRect().top)`);
    await page.eval(`window.__marker = 1`);
    fs.writeFileSync(path.join(env.dir, 'code-probe'), String(Date.now()));   // "new code"
    await sleep(3200);    // the next status poll, then a quiet moment
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && !window.__marker && /new version/.test([...document.querySelectorAll('.toast')].map((t) => t.textContent).join())`, 15000, 'the reload and its toast');
    has(await page.pageText(), 'quick red fox', 'the unsaved edit is back');
    eq(await page.eval(`editedFiles().length`), 1, 'still unsaved');
    eq(await page.eval(`!$('#findbar').hidden && $('#find-q').value`), 'paper', 'the find bar with its query');
    const after = await page.eval(`Math.round(ORDER.find((x) => x.src.includes('Related work')).el.getBoundingClientRect().top)`);
    if (Math.abs(after - before) > 4) throw new Error(`the view moved: ${before} -> ${after}`);
    hasNot(await page.eval(`$('#banner').hidden ? '' : $('#banner').textContent`), ' kept, not yet', 'no offer: they came back by themselves');
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick red fox');
  },

  async 'Open: recent papers, the system dialog\'s folder, and opening another document'(env, page) {
    await page.key('o', { ctrl: true });
    await page.waitFor(`!$('#openbox').hidden && document.querySelector('#open-recent .open-paper')`, 4000, 'the Open window with the recent list');
    has(await page.eval(`$('#open-recent').textContent`), 'open now', 'the paper open now is in the list');
    const scrim = await page.eval(`(() => { const c = getComputedStyle(document.body, '::before'); return c.content !== 'none' && c.position === 'fixed' && c.backgroundColor; })()`);
    if (!scrim || /rgba\(0, 0, 0, 0\)/.test(scrim)) throw new Error('no dimmed backdrop behind the dialog: ' + scrim);
    eq(await page.eval(`!!document.querySelector('#open-dirs, #open-browse-head')`), false, 'no folder browser');
    // the system dialog chose the paper's folder, which has two documents: a button each
    await page.eval(`offerMains(${JSON.stringify(env.paper)}, ['main.tex', 'other.tex'])`);
    eq(await page.eval(`[...document.querySelectorAll('#open-mains button')].map((b) => b.textContent).sort().join()`), 'main.tex,other.tex', 'a button per document');
    await page.click(`js:[...document.querySelectorAll('#open-mains button')].find((b) => b.textContent === 'other.tex')`);
    await page.waitFor(`DOC && DOC.main === 'other.tex' && $('#openbox').hidden`, 8000, 'the other document open');
    // (innerText leaves out a page that the browser has not painted yet)
    await page.waitFor(`$('#doc').innerText.includes('The other document.')`, 4000, 'its text');
    await page.key('o', { ctrl: true });
    await page.waitFor(`document.querySelectorAll('#open-recent .open-paper').length === 2`, 4000, 'two recent papers now');
    await page.key('2');
    await page.waitFor(`DOC && DOC.main === 'main.tex'`, 8000, 'back to main.tex with its number');
  },

  async 'Open: Ctrl+O while the paper chosen is still loading keeps the window open'(env, page) {
    await page.key('o', { ctrl: true });
    await page.waitFor(`!$('#openbox').hidden && document.querySelector('#open-recent .open-paper')`, 4000, 'the Open window');
    // the end of the loading is held up until the key was pressed
    await page.eval(`(() => { const load0 = load; load = async (...a) => { await load0(...a); load = load0; window.__held = true; await new Promise((r) => { window.__goOn = r; }); }; offerMains(${JSON.stringify(env.paper)}, ['main.tex', 'other.tex']); })()`);
    await page.click(`js:[...document.querySelectorAll('#open-mains button')].find((b) => b.textContent === 'other.tex')`);
    await page.waitFor(`window.__held && DOC.main === 'other.tex'`, 8000, 'the paper is there');
    await page.key('o', { ctrl: true }); await sleep(200);
    await page.eval(`window.__goOn(); 0`); await sleep(400);
    eq(await page.eval(`!$('#openbox').hidden && /other\\.tex/.test(document.querySelector('#open-recent .open-paper.current').title)`), true, 'it is open, with the new paper as the one open now');
  },

  async 'Open: Delete takes a recent paper off the list, and its files stay'(env, page) {
    // other.tex on the list, then main.tex open again
    await page.key('o', { ctrl: true });
    await page.waitFor(`!$('#openbox').hidden && document.querySelector('#open-recent .open-paper')`, 4000, 'the Open window');
    await page.eval(`offerMains(${JSON.stringify(env.paper)}, ['main.tex', 'other.tex'])`);
    await page.click(`js:[...document.querySelectorAll('#open-mains button')].find((b) => b.textContent === 'other.tex')`);
    await page.waitFor(`DOC && DOC.main === 'other.tex' && $('#openbox').hidden`, 8000, 'other.tex open');
    await page.key('o', { ctrl: true });
    await page.waitFor(`document.querySelectorAll('#open-recent .open-paper').length >= 2`, 4000, 'two recent papers');
    await page.key('2');
    await page.waitFor(`DOC && DOC.main === 'main.tex'`, 8000, 'main.tex open again');
    await page.key('o', { ctrl: true });
    await page.waitFor(`!$('#openbox').hidden && document.querySelectorAll('#open-recent .open-paper').length >= 2`, 4000, 'the list again');
    const before = await page.eval(`document.querySelectorAll('#open-recent .open-paper').length`);
    eq(await page.eval(`!!document.querySelector('#open-recent .open-paper.current').parentNode.querySelector('.open-forget')`), false, 'no × on the paper open now');
    // Delete on the paper open now does nothing
    await page.eval(`document.querySelector('#open-recent .open-paper.current').focus()`);
    await page.key('Delete');
    await new Promise((r) => setTimeout(r, 300));
    eq(await page.eval(`document.querySelectorAll('#open-recent .open-paper').length`), before, 'the open paper stays');
    // Delete on other.tex takes it off, and the focus stays in the list
    await page.eval(`[...document.querySelectorAll('#open-recent .open-paper')].find((b) => /other\.tex/.test(b.title)).focus()`);
    await page.key('Delete');
    await page.waitFor(`document.querySelectorAll('#open-recent .open-paper').length === ${before - 1}`, 4000, 'one fewer recent paper');
    hasNot(await page.eval(`$('#open-recent').textContent`), 'other.tex', 'other.tex is off the list');
    eq(await page.eval(`!!document.activeElement.closest('#open-recent')`), true, 'the focus stays in the list');
    const saved = JSON.parse(fs.readFileSync(path.join(env.dir, 'config', 'paper-editor', 'recent.json'), 'utf8'));
    eq(saved.recent.some((e) => e.path.endsWith('other.tex')), false, 'off the list on disk');
    eq(fs.existsSync(path.join(env.paper, 'other.tex')), true, 'its file stays');
    await page.key('Escape');
  },

  async 'New paper: opened from the menu and with Ctrl+Alt+Shift+N'(env, page) {
    await page.click('#menubtn');
    await page.click('#newpaperbtn');
    await page.waitFor(`!$('#newbox').hidden && $('#new-venue').options.length > 3`, 4000, 'the dialog from the menu');
    eq(await page.eval(`$('#mainmenu').hidden`), true, 'the menu closes');
    await page.click('#new-cancel');
    await page.waitFor(`$('#newbox').hidden`, 2000, 'cancelled');
    await page.key('N', { ctrl: true, alt: true, shift: true });
    await page.waitFor(`!$('#newbox').hidden`, 4000, 'the dialog from the key');
    await page.click('#new-cancel');
  },

  async 'New paper: a venue, anonymous, sections, authors on the page and cryptobib as a submodule'(env, page) {
    // a local stand-in for cryptobib (PE_CRYPTOBIB_URL): a repository with the two files
    const cb = path.join(env.dir, 'cryptobib-src');
    fs.mkdirSync(cb);
    fs.writeFileSync(path.join(cb, 'abbrev3.bib'), '@string{ec = "EUROCRYPT"}\n');
    fs.writeFileSync(path.join(cb, 'crypto.bib'), '@misc{EC:Test, author = {A}, title = {T}, year = {2020}}\n');
    const git = (args, cwd) => require('child_process').execFileSync('git', args, { cwd, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    git(['init', '-q'], cb); git(['add', '.'], cb); git(['commit', '-qm', 'bib'], cb);
    const parent = path.join(env.dir, 'papers');
    fs.mkdirSync(parent);
    await page.key('o', { ctrl: true });
    await page.waitFor(`!$('#openbox').hidden`, 4000, 'Open');
    await page.click('#open-new');
    await page.waitFor(`!$('#newbox').hidden && $('#new-venue').options.length > 3`, 4000, 'the New paper dialog');
    await page.eval(`(() => {
      $('#new-parent').value = ${JSON.stringify(parent)}; $('#new-name').value = 'fresh';
      $('#new-venue').value = 'llncs'; $('#new-anon').checked = true;
      document.querySelector('input[name=new-cb][value=submodule]').checked = true;
      $('#new-ptitle').value = 'A Fresh Paper';
    })()`);
    await page.click('#new-create');
    await page.waitFor(`DOC && DOC.path && DOC.path.includes('fresh') && $('#newbox').hidden`, 30000, 'the new paper open');
    const dir = path.join(parent, 'fresh');
    const main = fs.readFileSync(path.join(dir, 'main.tex'), 'utf8');
    await page.waitFor(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('cryptobib is here'))`, 15000, 'cryptobib to arrive');
    has(main, '\\anontrue', 'anonymous');
    has(main, '\\documentclass[runningheads]{llncs}', 'the venue\'s class');
    has(main, '\\title{A Fresh Paper}', 'the title');
    has(main, '\\input{sections/01-introduction}', 'the sections');
    has(main, '\\bibliography{cryptobib/abbrev3,cryptobib/crypto,references}', 'cryptobib and references.bib');
    for (const f of ['sections/01-introduction.tex', 'sections/02-conclusion.tex', 'references.bib', 'cryptobib/crypto.bib', '.gitmodules', '.gitignore'])
      eq(fs.existsSync(path.join(dir, f)), true, f);
    has(await page.pageText(), 'Introduction', 'the paper on the page');
    await clickFront(page, '.addauthor'); await page.type('Ada Lovelace, University of Porto, ada@x.org'); await page.key('Enter');
    await page.save();
    has(fs.readFileSync(path.join(dir, 'main.tex'), 'utf8').split('\\else')[1] || '', 'Ada Lovelace', 'the author, in the named version');
    hasNot(fs.readFileSync(path.join(dir, 'main.tex'), 'utf8').split('\\else')[0], 'Ada', 'the anonymous version');
    // a folder that is not empty is refused, with another name to take
    await page.key('o', { ctrl: true });
    await page.click('#open-new');
    await page.waitFor(`!$('#newbox').hidden`, 4000, 'the dialog again');
    await page.eval(`(() => { $('#new-parent').value = ${JSON.stringify(parent)}; $('#new-name').value = 'fresh'; document.querySelector('input[name=new-cb][value=none]').checked = true; })()`);
    await page.click('#new-create');
    await page.waitFor(`/is there already/.test($('#new-status').textContent)`, 6000, 'the refusal');
    eq(await page.eval(`$('#new-name').value + document.activeElement.id`), 'fresh-2new-name', 'the next free name, ready for Enter');
  },

  async 'selection: pressing inside it starts a new one; it survives a redraw'(env, page) {
    await page.select('quick brown fox');
    eq(await page.eval(`getSelection().toString()`), 'quick brown fox', 'selected');
    await page.eval('load(true)');
    await sleep(300);
    eq(await page.eval(`getSelection().toString()`), 'quick brown fox', 'the same text after a redraw');
    const at = await page.eval(`(() => { const r = getSelection().getRangeAt(0).getClientRects()[0]; return { x: r.left + 12, y: r.top + r.height / 2 }; })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    eq(await page.eval(`getSelection().isCollapsed`), true, 'a press inside the selection puts the caret there');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    eq(await page.eval(`(() => { const e = new DragEvent('dragstart', { bubbles: true, cancelable: true }); ORDER.find((s) => s.kind === 'para').edit.firstChild.parentElement.dispatchEvent(e); return e.defaultPrevented; })()`), true, 'no dragging of text');
  },

  async 'game editor: colours, \\BeginBox bands, comments typeset, two-way macros as printed'(env, page) {
    env.write('main.tex', String.raw`\documentclass{article}
\usepackage{xcolor,tikz,algpseudocodex}
\definecolor{gone}{RGB}{0,158,115}
\newcommand{\gc}[2]{\textcolor{g#1}{#2}}
\tikzset{gbox/.style={draw=g#1,line width=.6pt}}
\newcommand{\G}[1]{\mathsf{G}_{#1}}
\newif\ifmobile
\newcommand{\layoutchoice}[2]{\ifmobile#1\else#2\fi}
\newenvironment{gameenv}[1]{\textbf{#1}\begin{algorithmic}[1]}{\end{algorithmic}}
\begin{document}
Text.

\begin{figure}[t]
\begin{gameenv}{Game $\G0$/\gc{one}{$\G1$}}
\State $x\gets 0$ \Comment{$\G0$--$\G1$}
\BeginBox[gbox=one]
\State $y\gets 1$\layoutchoice{\Statex\hfill phone}{ \Comment{$\G1$}}
\EndBox
\end{gameenv}
\caption{Games.}\label{fig:g}
\end{figure}
\end{document}
`);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.kind === 'figure' && /BeginBox/.test(s.src))`, 8000, 'the figure');
    await page.eval(`(() => { openFigure(ORDER.find((s) => s.kind === 'figure')); showFigTab('games'); })()`);
    await page.waitFor(`document.querySelector('#fv-body .gline')`, 4000, 'the game');
    const r = await page.eval(`(() => ({
      title: [...document.querySelectorAll('#fv-body .tcolor')].map((e) => getComputedStyle(e).color),
      banded: document.querySelectorAll('#fv-body .gline.in-gbox:not(.gbox-begin):not(.gbox-end)').length,
      band: getComputedStyle(document.querySelector('#fv-body .gline.in-gbox')).getPropertyValue('--gbox').trim(),
      label: (document.querySelector('#fv-body .gbox-label') || {}).textContent,
      comments: [...document.querySelectorAll('#fv-body .gcomment')].map((e) => e.textContent),
      raw: [...document.querySelectorAll('#fv-body .gline')].map((e) => e.textContent).join(' | '),
    }))()`);
    eq(r.title[0], 'rgb(0, 158, 115)', 'G1 in its colour in the title');
    eq(r.banded, 1, 'one line in the box');
    eq(r.band, '#009e73', 'the box in the colour of gbox=one');
    eq(r.label, 'one', 'the box labelled');
    if (r.comments.some((c) => c.includes('--'))) throw new Error('a dash left as --: ' + r.comments);
    eq(r.comments.length, 2, 'both comments, the one inside \\layoutchoice too');
    hasNot(r.raw, 'layoutchoice', 'no raw \\layoutchoice');
    hasNot(r.raw, 'BeginBox', 'no raw \\BeginBox');
  },

  async 'game editor: a statement followed by \\layoutchoice can be edited'(env, page) {
    env.write('main.tex', String.raw`\documentclass{article}
\usepackage{algpseudocodex}
\newif\ifmobile
\newcommand{\layoutchoice}[2]{\ifmobile#1\else#2\fi}
\newcommand{\sw}[3]{#1_{#2#3}}
\begin{document}
Text.

\begin{figure}[t]
\begin{algorithmic}[1]
\State $L\gets\sw{\theta}{a}{t}$\layoutchoice{\Statex\hfill phone}{ \Comment{$G_1$}}
\State $x\gets 0$
\end{algorithmic}
\caption{Games.}\label{fig:g}
\end{figure}
\end{document}
`);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.kind === 'figure' && /layoutchoice/.test(s.src))`, 8000, 'the figure');
    await page.eval(`(() => { openFigure(ORDER.find((s) => s.kind === 'figure')); showFigTab('games'); })()`);
    await page.waitFor(`document.querySelector('#fv-body .gline')`, 4000, 'the game');
    // the line is its whole LaTeX while the cursor is in it, the macro too
    await gline(page, 0, 1);
    has(await page.eval('FV.at.ta.value'), '\\layoutchoice{\\Statex\\hfill phone}', 'the macro can be edited too');
    await page.eval(`FV.at.ta.setSelectionRange(25, 25)`);
    eq(await page.eval('FV.at.ta.value.slice(0, 25)'), '$L\\gets\\sw{\\theta}{a}{t}$', 'the statement');
    await page.typeKeys(' now');
    await page.click('#fv-apply');
    await page.waitFor(`$('#figview').hidden`);
    await page.save();
    has(env.read('main.tex'), '\\State $L\\gets\\sw{\\theta}{a}{t}$ now\\layoutchoice{\\Statex\\hfill phone}{ \\Comment{$G_1$}}', 'statement edited, macro kept');
  },

  async 'game editor: a % continued \\layoutchoice, boxes and line keys'(env, page) {
    env.write('main.tex', String.raw`\documentclass{article}
\usepackage{xcolor,tikz,algpseudocodex}
\newif\ifmobile
\newcommand{\layoutchoice}[2]{\ifmobile#1\else#2\fi}
\begin{document}
Text.

\begin{figure}[t]
\begin{algorithmic}[1]
\BeginBox[gbox=one]
\State $L\gets L\cup\{t\}$%
  \layoutchoice{\Statex\hfill$\triangleright$ $G_1$}{\Comment{$G_1$, $G_3$}}
\EndBox
\BeginBox[gbox=two]
\State $a\gets 1$ \Comment{$G_2$}
\EndBox
\State $b\gets 2$
\State $c\gets 3$
\end{algorithmic}
\caption{Games.}\label{fig:g}
\end{figure}
\end{document}
`);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.kind === 'figure' && /layoutchoice/.test(s.src))`, 8000, 'the figure');
    await page.eval(`(() => { openFigure(ORDER.find((s) => s.kind === 'figure')); showFigTab('games'); })()`);
    await page.waitFor(`document.querySelector('#fv-body .gline')`, 4000, 'the game');
    const raw = await page.eval(`[...document.querySelectorAll('#fv-body .gline')].map((e) => e.textContent).join(' | ')`);
    hasNot(raw, 'layoutchoice', 'the continued \\layoutchoice shown as printed');
    eq(await page.eval(`[...document.querySelectorAll('#fv-body .gcomment')].length`), 2, 'its comment shown');
    const at = (start) => page.eval(`(() => { const g = FV.games[0]; editGameLine(g, g.lines.findIndex((l) => gameLineText(g, l).text.startsWith(${JSON.stringify(start)}))); })()`);
    const src = () => page.eval('figureWithEdits()');
    const box = (v) => page.eval(`(() => { const s = document.querySelector('#gf-tools select.g-box'); s.value = ${JSON.stringify(v)}; s.onchange(); })()`);
    // put b in a new box of style two, then take it out again
    await at('$b');
    await box('in:gbox=two');
    has(await src(), '\\BeginBox[gbox=two]\n\\State $b\\gets 2$\n\\EndBox', 'b boxed');
    eq(await page.eval('FV.at.ta.value'), '$b\\gets 2$', 'the cursor stays in the line');
    await box('out');
    hasNot(await src(), '\\BeginBox[gbox=two]\n\\State $b', 'b out of its box');
    // Alt+Down moves a out of its box, which goes, being empty
    await at('$a');
    await page.key('ArrowDown', { alt: true });
    has(await src(), '\\EndBox\n\\State $a\\gets 1$ \\Comment{$G_2$}', 'a moved out of the box');
    hasNot(await src(), '\\BeginBox[gbox=two]', 'the empty box is gone');
    // the edge of a box: a click brings its tools; restyle, then remove it with Delete
    await page.click('#fv-body .gline.gbox-begin');
    await page.waitFor(`document.querySelector('#gf-tools select.g-box')`, 2000, 'the tools of the box');
    await box('gbox=two');
    has(await src(), '\\BeginBox[gbox=two]\n\\State $L', 'box restyled');
    await page.key('Delete');
    hasNot(await src(), 'BeginBox', 'box removed');
    has(await src(), '\\State $L\\gets L\\cup\\{t\\}$%\n  \\layoutchoice', 'its line kept, with the macro');
    // Enter makes a new line, Backspace on it deletes it; Ctrl+Shift+K deletes c
    await at('$c');
    await page.key('Enter');
    has(await src(), '\\State $c\\gets 3$\n\\State \n', 'a new statement');
    await page.key('Backspace');
    hasNot(await src(), '\\State \n', 'the empty statement deleted');
    eq(await page.eval('FV.at.ta.value'), '$c\\gets 3$', 'the cursor is back at the line above');
    await page.key('k', { ctrl: true, shift: true });
    hasNot(await src(), '$c\\gets 3$', 'c deleted in one step');
    // the comment of a is part of its line
    await at('$a');
    await page.click(`js:[...document.querySelectorAll('#gf-tools button')].find((b) => b.textContent === 'Comment')`);
    await page.typeKeys(' x');
    has(await src(), '\\Comment{$G_2$ x}', 'comment edited');
  },

  async 'game editor: a formula with a subscript, digits and \\gets is typed in place; words become blocks'(env, page) {
    await openGame(env, page, ['\\begin{algorithmic}[1]', '\\State $x \\sample S$', '\\State \\Return $x$ \\Comment{end}', '\\end{algorithmic}']);
    const src = () => page.eval('figureWithEdits()');
    // the click puts the cursor at the symbol clicked, and Enter there starts a line below
    await page.click(`js:[...gameRowOf(0, 1).querySelectorAll('.katex-html .mathnormal')].find((x) => x.textContent === 'S')`);
    const place = await page.eval('[FV.at.ta.value, FV.at.ta.selectionStart]');
    if (place[0] !== '$x \\sample S$' || place[1] < 11 || place[1] > 12) throw new Error('the cursor is not at S: ' + place);
    const top = await page.eval(`gameRowOf(0, 2).getBoundingClientRect().top`);
    const before = await page.eval(`(() => { editGameLine(FV.games[0], 2); return gameRowOf(0, 1).getBoundingClientRect().bottom; })()`);
    if (Math.abs(top - before) > 3) throw new Error('the lines moved: ' + top + ' ' + before);
    await gline(page, 0, 1);
    await page.key('Enter');
    await page.typeKeys('$x_1 \\gets G_2(\\{0,1\\}^{n})$');
    has(await src(), '\\State $x_1 \\gets G_2(\\{0,1\\}^{n})$', 'typed as it is');
    eq(await page.eval('FV.tab'), 'games', 'a digit does not change the tab');
    eq(await page.eval(`!!$('#gf-show').querySelector('.katex')`), true, 'typeset below while typed');
    // maths without dollars, a condition in words, a comment after //
    await page.key('Enter'); await page.typeKeys('y_1 \\gets x_1');
    await page.key('Enter'); await page.typeKeys('if y_1 = 0 then');
    await page.key('Enter'); await page.typeKeys('return 0 // abort when y_1 is bad');
    await page.key('Enter'); await page.key('Enter');     // an empty last line leaves the block
    await page.typeKeys('else');
    await page.key('Enter'); await page.typeKeys('$z \\gets 1$');
    has(await src(), ['\\State $y_1 \\gets x_1$', '\\If{$y_1 = 0$}', '  \\State \\Return 0 \\Comment{abort when $y_1$ is bad}', '\\Else', '  \\State $z \\gets 1$', '\\EndIf',
      '\\State \\Return $x$ \\Comment{end}'].join('\n'), 'the block');
    // Shift+Tab takes the last line out of the block, Tab puts it back
    const inside = await src();
    await page.key('Tab', { shift: true });
    has(await src(), '\\Else\n\\EndIf\n\\State $z \\gets 1$\n', 'out of the block');
    await page.key('Tab');
    eq(await src(), inside, 'back in it');
    // Ctrl+S saves and leaves the window and the cursor where they are
    await page.save();
    eq(await page.eval(`JSON.stringify([$('#figview').hidden, FV.at && FV.at.ta.value])`), JSON.stringify([false, '$z \\gets 1$']), 'still editing');
    has(env.read('main.tex'), '\\Else\n  \\State $z \\gets 1$\n\\EndIf', 'written');
    // Escape leaves the line, then the window: the edit stays, and the paper's undo takes it back
    await page.key('End'); await page.typeKeys(' x');
    await page.key('Escape');
    eq(await page.eval(`JSON.stringify([$('#figview').hidden, !FV.at])`), '[false,true]', 'out of the line');
    await page.key('Escape');
    await page.waitFor(`$('#figview').hidden`);
    has(await page.eval('commit(), FILES[DOC.main].text'), '\\State $z \\gets 1$ x\n', 'kept');
    await page.key('z', { ctrl: true });
    hasNot(await page.eval('commit(), FILES[DOC.main].text'), '$z \\gets 1$ x', 'taken back');
  },

  async 'game editor: the keys of a text editor on lines'(env, page) {
    await openGame(env, page, ['\\begin{algorithmic}[1]', '  \\State $a$', '  \\If{$b$} % odd', '    \\State $c$', '  \\EndIf', '  \\vspace{1mm}', '  \\State   $d$  ', '\\end{algorithmic}']);
    const src = () => page.eval('FV.games[0].lines.map(gameLineSrc).join("\\n").trim()');
    const all = await src(), here = () => page.eval('FV.at.ta.value');
    await gline(page, 0, 1);
    for (const want of ['\\If{$b$} % odd', '$c$', '\\EndIf', '\\vspace{1mm}', '$d$']) { await page.key('ArrowDown'); eq(await here(), want, 'Down'); }
    await page.key('ArrowUp'); eq(await here(), '\\vspace{1mm}', 'Up');
    eq(await src(), all, 'going through the lines changes nothing');
    eq(await page.eval(`$('#fv-discard').hidden`), true, 'and there is nothing to discard');
    // move $a$ into the block and past it
    await gline(page, 0, 1);
    await page.key('ArrowDown', { alt: true });
    has(await src(), '\\If{$b$} % odd\n  \\State $a$\n    \\State $c$', 'moved into the block');
    await page.key('z', { ctrl: true }); eq(await src(), all, 'undone');
    // a block moves whole
    await gline(page, 0, 2);
    await page.key('ArrowUp', { alt: true });
    eq((await src()).replace(/\s+/g, ' '), '\\If{$b$} % odd \\State $c$ \\EndIf \\State $a$ \\vspace{1mm} \\State $d$', 'the block moved');
    await page.key('z', { ctrl: true });
    // select two lines, copy them, paste them after d
    await gline(page, 0, 5);
    await page.key('ArrowDown', { shift: true });
    eq(await page.eval(`document.querySelectorAll('.gline.gsel').length`), 2, 'two lines selected');
    const clip = await page.eval(`(() => { const dt = new DataTransfer(); FV.at.ta.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData('text/plain'); })()`);
    eq(clip, '  \\vspace{1mm}\n  \\State   $d$  \n', 'copied as in the file');
    await gline(page, 0, 6);
    const paste = (t) => page.eval(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(t)}); FV.at.ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
    await paste('$e$\n$f$\n');
    has(await src(), '\\State   $d$  \n  \\State $e$\n  \\State $f$', 'plain lines pasted as statements');
    // Backspace at the start joins two lines, Enter between two formulas splits them
    await page.key('Home'); await page.key('Backspace');
    has(await src(), '\\State $e$ $f$', 'joined');
    await page.key('Enter');
    has(await src(), '\\State $e$\n  \\State $f$', 'split');
    // delete a selection
    await page.key('ArrowUp', { shift: true }); await page.key('Delete');
    eq(await src(), all, 'both deleted');
    // Ctrl+D deletes the line and Ctrl+P duplicates it, as in the source view
    await gline(page, 0, 3);
    await page.key('p', { ctrl: true });
    has(await src(), '    \\State $c$\n    \\State $c$\n', 'duplicated');
    await page.key('d', { ctrl: true });
    eq(await src(), all, 'deleted');
    // a brace left open is said
    await gline(page, 0, 1); await page.eval(`FV.at.ta.setSelectionRange(3, 3)`); await page.type('{'); await sleep(50);
    has(await page.eval(`$('#gf-show').textContent`), 'not closed', 'said in the strip');
  },

  async 'game editor: a copy for the next hybrid, a new oracle, a title'(env, page) {
    env.write('main.tex', env.read('main.tex').replace('\\begin{document}', '\\newenvironment{gameenv}[1]{\\textbf{#1}\\par}{}\n\\newcommand{\\State}{\\par}\n\\begin{document}'));
    await openGame(env, page, ['\\begin{gameenv}{Game $G_0$}', '  \\State $x \\gets y$', '\\end{gameenv}']);
    const src = () => page.eval('figureWithEdits()');
    await page.click(`js:[...document.querySelectorAll('.game-actions button')].find((b) => b.textContent === 'Copy')`);
    eq(await page.eval('FV.at.ta.value'), 'Game $G_1$', 'the copy has the next number, with the cursor in its title');
    await page.key('ArrowDown'); await page.key('End'); await page.key('ArrowLeft'); await page.key('Backspace'); await page.typeKeys('z');
    has(await src(), '\\begin{gameenv}{Game $G_0$}\n  \\State $x \\gets y$\n\\end{gameenv}\n\\begin{gameenv}{Game $G_1$}\n  \\State $x \\gets z$\n\\end{gameenv}', 'one line changed in the copy');
    await page.click('#fv-add-game');
    await page.typeKeys('Oracle $O(x)$'); await page.key('Enter'); await page.typeKeys('return $x$');
    await page.key('Enter', { ctrl: true });
    await page.waitFor(`$('#figview').hidden`);
    await page.save();
    has(env.read('main.tex'), '\\end{gameenv}\n\\begin{gameenv}{Oracle $O(x)$}\n  \\State \\Return $x$\n\\end{gameenv}\n', 'the oracle after the copy');
  },

  async 'game editor: a cryptocode procedure is edited by lines'(env, page) {
    const proc = ['\\procedure[linenumbering]{$\\mathsf{IND}_0$}{%', '  \\pk \\gets K \\\\', '  c \\gets 0 \\\\', '  \\pcreturn c }'];
    await openGame(env, page, proc);
    const src = () => page.eval('figureWithEdits()');
    await page.eval('editGameLine(FV.games[0], 0)');
    eq(await page.eval('FV.at.ta.value'), '\\pk \\gets K', 'a line without its \\\\');
    await page.key('ArrowDown'); await page.key('ArrowDown'); await page.key('ArrowUp');
    has(await src(), proc.join('\n'), 'looking changes nothing');
    await page.key('End'); await page.key('Enter'); await page.typeKeys('if c = 1');
    await page.key('Enter'); await page.typeKeys('b_2 \\gets 1');
    has(await src(), ['  c \\gets 0 \\\\', '  \\pcif c = 1 \\pcthen \\\\', '  \\pcind b_2 \\gets 1 \\\\', '  \\pcreturn c }'].join('\n'), 'lines added');
    await page.key('ArrowDown'); await page.key('End'); await page.key('Enter'); await page.typeKeys('d');
    has(await src(), '  \\pcreturn c \\\\\n  d }', 'a line after the last one');
    await page.key('k', { ctrl: true, shift: true });
    has(await src(), '  \\pcreturn c }', 'and deleted again');
  },

  async 'comment: a line cut and pasted in a game never stands behind a comment, and one that ends in a comment comes back'(env, page) {
    const clip = (type, text) => page.eval(`(() => { const d = new DataTransfer(); ${text === undefined ? '' : `d.setData('text/plain', ${JSON.stringify(text)});`} FV.at.ta.dispatchEvent(new ClipboardEvent('${type}', { clipboardData: d, bubbles: true, cancelable: true })); return d.getData('text/plain'); })()`);
    const src = () => page.eval('figureWithEdits()'), seen = (s) => s.split('\n').map((l) => l.replace(/(^|[^\\])%.*$/, '$1')).join('\n');
    // algpseudocode: the line with its comment
    await openGame(env, page, ['\\begin{algorithmic}', '  \\State $a \\gets$ one', '  \\State $b \\gets$ tag % why', '  \\State $c \\gets$ hop', '\\end{algorithmic}']);
    const at = (w) => page.eval(`(() => { const g = FV.games[0]; editGameLine(g, g.lines.findIndex((l) => gameLineSrc(l).includes('${w}')), 'end'); })()`);
    await at('tag');
    const cut = await clip('cut');
    has(cut, 'tag % why', 'the whole line'); hasNot(await src(), 'tag', 'it is out');
    await at('hop'); await clip('paste', cut);
    has(await src(), '\\State $c \\gets$ hop\n  \\State $b \\gets$ tag % why\n\\end{algorithmic}', 'back, with its comment');
    // cryptocode with two lines on a row: each line cut or copied, pasted at every other
    const proc = ['\\begin{figure}', '\\procedure{G}{%', '  k \\gets one \\\\ b \\gets two \\\\ % why', '  c \\gets three \\\\', '  \\pcreturn four }', '\\caption{P}', '\\end{figure}'].join('\n');
    const bad = await page.eval(`(() => {
      const bad = [], src = ${JSON.stringify(proc)}, words = ['one', 'two', 'three', 'four'];
      const seen = (s) => s.split('\\n').map((l) => l.replace(/(^|[^\\\\])%.*$/, '$1')).join('\\n');
      for (const cut of [true, false]) for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
        const g = parseGames(src)[0];
        if (g.lines.length !== 4) return ['lines ' + g.lines.length];
        const text = copyGameLines(g, x, x), li = g.lines[y];
        if (cut && x === y) continue;
        if (cut) removeGameLines(g, x, x);
        pasteGameLines(g, g.lines.indexOf(li), text);
        const was = [FV.src, FV.games, FV.tables]; FV.src = src; FV.games = [g]; FV.tables = [];
        const out = figureWithEdits(); [FV.src, FV.games, FV.tables] = was;
        if (words.some((w) => !seen(out).includes(w)) || !/}\\s*\\n\\\\caption/.test(seen(out)) || !out.includes('% why')) bad.push([cut, x, y, out]);
      }
      return bad;
    })()`);
    eq(bad.length, 0, 'every line is seen, and the brace: ' + JSON.stringify(bad[0]));
  },

  async 'comment: a row of a formula cut and pasted in its box does not hide the next one'(env, page) {
    env.write('main.tex', env.read('main.tex').replace('\\end{document}', () => 'Some words.\n\\begin{align*}\n  a &= b \\\\ % why\n  c &= d \\\\\n  e &= f\n\\end{align*}\nMore words.\n\\end{document}'));
    await page.eval('load(true)');
    await page.waitFor(`[...document.querySelectorAll('#doc .chip')].some((c) => (c.dataset.src || '').includes('% why'))`, 8000, 'the formula');
    await page.eval(`[...document.querySelectorAll('#doc .chip')].find((c) => (c.dataset.src || '').includes('% why')).click()`);
    await page.waitFor(`!$('#drawer').hidden`, 4000, 'its box');
    const paste = (row, before) => page.eval(`(() => { const ta = $('#drawer-src'), v = ta.value, i = v.indexOf(${JSON.stringify(row)}); ta.focus(); ta.setSelectionRange(i, i + ${row.length}); document.execCommand('delete');
      const j = ta.value.indexOf(${JSON.stringify(before)}); ta.setSelectionRange(j, j); const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(row)}); ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); return ta.value; })()`);
    const first = await page.eval(`$('#drawer-src').value`);
    has(first, 'a &= b \\\\ % why\nc &= d', 'its rows');
    has(await paste('a &= b \\\\ % why\n', 'e &= f'), 'c &= d \\\\\na &= b \\\\ % why\ne &= f', 'the row after it keeps its own line');
    has(await paste('c &= d \\\\\n', 'e &= f'), '% why\nc &= d \\\\\ne &= f', 'also without a comment');
  },

  async 'drawer: editing a formula'(env, page) {
    await page.eval(`document.querySelector('#doc .chip.math').click()`);
    await page.waitFor(`!$('#drawer').hidden`);
    await page.eval(`$('#drawer-src').value = '$x^3$'`);
    await page.eval(`$('#drawer-apply').click()`);
    await page.save();
    onlyChange(env, 'main.tex', '$x^2 + y^2$', '$x^3$');
  },

  async 'heading tools stay off a long heading title'(env, page) {
    // a title that runs to the end of the line: its buttons must not cover it
    await page.eval(`(() => { const s = ORDER.find((s) => s.kind === 'heading' && s.src.includes('Related work'));
      s.el.querySelector('.htitle').textContent = 'Related work on oracle games and their many long winding variants'; })()`);
    const r = JSON.parse(await page.eval(`(() => { const s = ORDER.find((s) => s.kind === 'heading' && s.src.includes('Related work'));
      const t = s.el.querySelector('.tools'); t.style.opacity = 1;
      const a = s.el.querySelector('.htitle').getBoundingClientRect(), b = t.getBoundingClientRect();
      return JSON.stringify({ toolsBottom: b.bottom, titleTop: a.top, w: b.width }); })()`));
    if (!(r.w > 0)) throw new Error('tools not laid out: ' + JSON.stringify(r));
    if (r.toolsBottom > r.titleTop + 1) throw new Error('heading tools overlap the title: ' + JSON.stringify(r));
  },

  async 'heading edits save'(env, page) {
    await page.select('Conclusion', 'end');
    await page.type('s');
    await page.save();
    onlyChange(env, 'main.tex', '\\section{Conclusion}', '\\section{Conclusions}');
  },

  async 'switching documents drops the old undo history'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' gone');
    await page.waitFor('editedFiles().length === 1');
    page.askAnswer = 'Go on without them';
    await page.eval(`$('#mainsel').value = 'other.tex'; $('#mainsel').dispatchEvent(new Event('change'))`);
    await page.waitFor(`document.querySelector('#doc').innerText.includes('The other document')`, 8000, 'the other document');
    has(page.dialogs.join('\n'), 'edits that are not saved', 'the question before discarding edits');
    page.askAnswer = null;
    await page.key('z', { ctrl: true });
    await page.select('other document.', 'end');
    await page.type(' Yes.');
    await page.save();
    onlyChange(env, 'other.tex', 'other document.', 'other document. Yes.');
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  async 'no script errors'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' x');
    await page.save();
    await sleep(2500);
    if (page.errors.length) throw new Error('script errors: ' + page.errors.join('\n'));
    hasNot(env.log, 'JSERROR', 'server log');
  },
};

// ------------------------------------------------------------ more tests:
// every button, the dialogs, and the combinations people actually hit

const headBtn = (title, button) => `js:ORDER.find((s) => s.kind === 'heading' && s.src.includes(${JSON.stringify(title)})).el.querySelector('button[title^="${button}"]')`;
const paraPlus = (text) => `js:ORDER.find((s) => s.kind === 'para' && s.src.includes(${JSON.stringify(text)})).el.querySelector('.tools button')`;
const menuItem = (label) => `js:[...$('#menu').querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)})`;
const visible = (sel) => `!document.querySelector(${JSON.stringify(sel)}).hidden`;
// a selection from one piece of text to another (possibly in other blocks)
async function selectSpan(page, from, to) {
  await page.eval(`(() => {
    const find = (needle) => {
      for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) {
        const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let t;
        while ((t = w.nextNode())) { const i = t.data.indexOf(needle); if (i >= 0) return [ed, t, i]; }
      }
      throw new Error('not on the page: ' + needle);
    };
    const [ed, a, i] = find(${JSON.stringify(from)});
    const [, b, j] = find(${JSON.stringify(to)});
    const r = document.createRange(); r.setStart(a, i); r.setEnd(b, j + ${JSON.stringify(to)}.length);
    ed.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
  })()`);
}
const unsaved = (page) => page.eval(`editedFiles().length`);

Object.assign(TESTS, {
  // ---- header buttons
  async 'the Save button saves'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' saved');
    await page.click('#save');
    await page.waitFor(`!SAVING && editedFiles().length === 0`, 8000, 'the save');
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog saved.');
  },

  async 'layout: remembered two-column mode opens in a fresh tab'(env, page) {
    await page.click('#cols');
    const fresh = await env.openPage(CHROME);
    eq(await fresh.eval('document.body.classList.contains("two")'), true, 'two-column preference restored');
    eq(await fresh.eval('ORDER.length > 0'), true, 'document loads with stored two-column mode');
    await fresh.click('#cols');
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  async 'layout: table preview cannot overflow a narrow review column'(env, page) {
    await page.click('#cols');
    eq(await page.eval('document.body.classList.contains("two")'), true, 'two columns active');
    const bounds = await page.eval('(async () => {' +
      ' const host = document.querySelector("#doc .page");' +
      ' const box = document.createElement("div"); box.className = "seg table";' +
      ' const inner = document.createElement("div"); const img = document.createElement("img");' +
      ' img.setAttribute("width", "2400"); img.setAttribute("height", "600");' +
      ' img.src = "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%222400%22 height=%22600%22/%3E";' +
      ' inner.append(img); box.append(inner); host.append(box);' +
      ' await img.decode(); await new Promise(requestAnimationFrame);' +
      ' const outer = box.getBoundingClientRect().width;' +
      ' const width = img.getBoundingClientRect().width;' +
      ' const label = host.querySelector(".pagemark").textContent;' +
      ' const columns = getComputedStyle(host).columnCount;' +
      ' box.remove(); return { outer, width, label, columns }; })()');
    eq(bounds.columns, '2', 'CSS columns applied');
    has(bounds.label, 'sheet ', 'two-column view uses sheets of its own');
    eq(bounds.width > 0 && bounds.width <= bounds.outer + 2, true, 'large raster scales inside the column: ' + JSON.stringify(bounds));
    await page.click('#cols');
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  async 'two columns, then editing and saving still work'(env, page) {
    await page.click('#cols');
    eq(await page.eval(`document.body.classList.contains('two')`), true, 'two columns');
    await page.select('Detail text', 'end');
    await page.type(' two');
    await page.save();
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text two');
    await page.click('#cols');
    eq(await page.eval(`document.body.classList.contains('two')`), false, 'one column again');
  },

  async 'theme button cycles, help opens and Escape closes it'(env, page) {
    const seen = [];
    for (const c of ['light', 'dark', 'auto']) { await page.click(`#theme [data-v="${c}"]`); seen.push(await page.eval(`document.documentElement.dataset.theme || 'auto'`)); }
    eq(seen.join(','), 'light,dark,auto', 'themes');
    await page.click('#help');
    await page.waitFor(visible('#helpbox'));
    await page.key('Escape');
    await page.waitFor(`$('#helpbox').hidden`, 2000, 'help to close');
  },

  async 'reading controls never throw, with or without a voice'(env, page) {
    await page.select('lazy dog', 'start');
    for (const b of ['#play', '#tts-next', '#tts-prev', '#pause', '#pause', '#stop', '#play', '#stop']) {
      if (await page.eval(`document.querySelector('${b}').disabled || !document.querySelector('${b}').getClientRects().length`)) continue;
      await page.click(b);
    }
    await page.key('r', { alt: true }); await page.key('p', { alt: true }); await page.key('s', { alt: true });
    await page.key('ArrowRight', { ctrl: true, alt: true }); await page.key('ArrowLeft', { ctrl: true, alt: true });
    await page.key('s', { alt: true });
    await sleep(300);
    eq(await unsaved(page), 0, 'reading edits nothing');
  },

  // ---- reader, driven by a fake speech engine that finishes phrases on demand
  async 'reader: pause and stop are enabled whenever reading, after play, prev, next and a re-render'(env, page) {
    await fakeSpeech(page);
    await page.select('lazy dog', 'start');
    const st = () => page.eval(`({ pause: !$('#pause').disabled, stop: !$('#stop').disabled, state: $('#tts-state').textContent })`);
    const idle = await st();
    eq(idle.pause || idle.stop, false, 'idle: pause and stop disabled');
    await page.click('#play');
    let s = await st();
    eq(s.pause && s.stop && s.state, 'Reading', 'after play');
    await page.click('#tts-next');
    s = await st(); eq(s.pause && s.stop, true, 'after next');
    await page.click('#tts-prev');
    s = await st(); eq(s.pause && s.stop, true, 'after prev');
    await page.click('#pause');
    eq((await st()).state, 'Paused', 'paused');
    eq(await page.eval(`$('#pause').getAttribute('aria-pressed')`), 'true', 'pause pressed');
    eq(await page.eval(`$('#pause .label').textContent`), 'Resume', 'pause reads Resume');
    eq(await page.eval(`$('#play').classList.contains('reading')`), false, 'read not marked while paused');
    await page.click('#play');   // play while paused resumes the same phrase, it does not restart from the caret
    eq((await st()).state, 'Reading', 'play resumes');
    eq(await page.eval(`$('#play').classList.contains('reading')`), true, 'read marked while reading');
    const said = await page.eval(`__fake.spoken`);
    eq(said.length, 4, 'a browser voice reads the phrase again on resume');
    eq(said[3], said[2], 'the same phrase');
    // the page re-renders (a save, a rebuild) while reading: still controllable
    await page.eval(`render()`);
    s = await st(); eq(s.pause && s.stop, true, 'after a re-render');
    await page.click('#stop');
    s = await st(); eq(s.pause || s.stop, false, 'stopped: disabled again');
    eq(s.state, 'Stopped', 'state after stop');
  },

  async 'reader: starts at the phrase with the caret, not the top of the paragraph'(env, page) {
    await fakeSpeech(page);
    await page.select('We study', 'start');
    await page.click('#play');
    has(await page.eval(`__fake.spoken[0]`), 'We study', 'second sentence first');
    await page.click('#stop');
    // caret at the end of the first sentence: that sentence
    await page.select('lazy dog', 'end');
    await page.click('#play');
    has(await page.eval(`__fake.spoken[1]`), 'The quick brown fox', 'first sentence');
    await page.click('#stop');
    // caret in another paragraph: reading starts there, not at the top
    await page.select('encryption schemes', 'end');
    await page.click('#play');
    has(await page.eval(`__fake.spoken[2]`), 'A second paragraph', 'other paragraph');
  },

  async 'reader: with nothing selected or clicked, reading starts at the top of the paper'(env, page) {
    await fakeSpeech(page);
    await page.select('Final words', 'start');
    await page.click('#play');
    await page.click('#stop');
    const n = await page.eval(`__fake.spoken.length`);
    await page.eval(`TTS.reset()`);                    // forgets the caret and the place last clicked
    await page.eval(`document.activeElement.blur(); getSelection().removeAllRanges()`);
    await page.click('#play');
    const spoken = await page.eval(`__fake.spoken`);
    eq(spoken.length, n + 1, 'spoke one phrase');
    has(spoken[n], 'Introduction', 'started at the first heading');
    await page.click('#stop');
  },

  async 'reader: the phrase is one bar per line, as tall as the text, over its formulas'(env, page) {
    await fakeSpeech(page);
    await page.select('We study', 'start');
    await page.click('#play');
    await page.waitFor(`$('#ttsmark') && $('#ttsmark').children.length > 0`, 5000, 'the phrase bar');
    const g = await page.eval(`(() => {
      const bars = [...$('#ttsmark').children].map((d) => d.getBoundingClientRect());
      const m = [...document.querySelectorAll('.math')].find((e) => /x\\^2/.test(e.dataset.src || ''));
      const r = m.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(m.closest('.seg')).fontSize);
      return { n: bars.length, h: bars[0].height, lh, covers: bars[0].left <= r.left + 1 && bars[0].right >= r.right - 1 };
    })()`);
    eq(g.n, 1, 'one bar for a phrase on one line');
    eq(g.h < g.lh * 1.6, true, `bar as tall as a line of text (${g.h} for a ${g.lh}px font)`);
    eq(g.covers, true, 'the bar spans the formula');
    await page.click('#stop');
    eq(await page.eval(`$('#ttsmark').children.length`), 0, 'stop removes the bar');
  },

  async 'reader: an utterance whose end is lost does not wedge the reader'(env, page) {
    await fakeSpeech(page);
    await page.select('Detail text lives here', 'start');
    await page.click('#play');                         // the fake never fires the utterance's onend
    const n = await page.eval(`__fake.spoken.length`);
    await page.waitFor(`__fake.spoken.length > ${n} || $('#tts-state').textContent === 'Stopped'`,
      30000, 'a lost utterance to be noticed');
    has(await page.eval(`$('#tts-state').textContent`), 'Reading', 'still reading after moving on');
    await page.click('#stop');
  },

  async 'reader: read from here, from the section start, and from the beginning'(env, page) {
    await fakeSpeech(page);
    const last = () => page.eval(`__fake.spoken[__fake.spoken.length - 1]`);
    await page.select('Other papers exist', 'start');
    await page.click('#readhere');
    has(await last(), 'Other papers exist', 'read from here');
    await page.click('#stop');
    await page.select('Final words', 'start');            // inside the Conclusion section
    await page.click('#readsection');
    has(await last(), 'Conclusion', 'read from the section start');
    await page.click('#stop');
    await page.select('lazy dog', 'end');
    await page.click('#readtop');
    has(await last(), 'Introduction', 'read from the beginning');
    await page.click('#stop');
  },

  async 'reader: the speed slider takes any value, and the choice survives'(env, page) {
    await fakeSpeech(page);
    await page.eval(`$('#rate').value = '1.1';
      $('#rate').dispatchEvent(new Event('input')); $('#rate').dispatchEvent(new Event('change'))`);
    eq(await page.eval(`localStorage.getItem('rate')`), '1.1', 'the speed is remembered');
    eq(await page.eval(`$('#rateval').textContent`), '1.1×', 'the slider reads out its value');
    await page.select('lazy dog', 'start');
    await page.click('#play');
    const spokenAt = await page.eval(`__fake.cur.rate`);
    eq(Math.abs(spokenAt - 1.1) < 0.001, true, 'the phrase is spoken at the chosen rate');
    await page.click('#stop');
  },

  async 'reader: reading keeps going to the end, then stops by itself'(env, page) {
    await fakeSpeech(page);
    await page.select('Final words', 'start');
    await page.click('#play');
    for (let i = 0; i < 5 && await page.eval(`!$('#stop').disabled`); i++) await page.eval(`__fake.finish()`);
    eq(await page.eval(`$('#tts-state').textContent`), 'Stopped', 'stopped at the end');
    eq(await page.eval(`$('#stop').disabled`), true, 'controls idle at the end');
  },

  async 'css: dark ground, a header of one line, nothing overflows'(env, page) {
    const lum = (c) => { const m = c.match(/\d+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };
    for (const theme of ['light', 'dark']) {
      await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      const m = await page.eval(`(() => {
        const cs = (q, p) => getComputedStyle(document.querySelector(q))[p];
        return { bg: cs('body', 'backgroundColor'), fg: cs('body', 'color'), bar: cs('#title', 'fontSize'),
          tool: cs('#reviewbtn', 'fontSize'), body: cs('#doc', 'fontSize') };
      })()`);
      const dark = theme === 'dark';
      if (dark && lum(m.bg) > 0.12) throw new Error('dark background not dark enough: ' + m.bg);   // dark, not black
      if (!dark && lum(m.bg) > 0.97) throw new Error('light background too bright: ' + m.bg);
      if (Math.abs(lum(m.fg) - lum(m.bg)) < 0.6) throw new Error(`${theme}: text/background contrast too low (${m.fg} on ${m.bg})`);
      eq(m.bar, '14px', 'title'); eq(/^1[23](\.5)?px$/.test(m.tool), true, 'the words of the header'); eq(m.body, '17px', 'the text');
    }
    const g = await page.eval(`(() => {
      const r = (q) => document.querySelector(q).getBoundingClientRect(), all = [...document.querySelectorAll('#bar > *')].filter((e) => e.getClientRects().length && e.className !== 'spacer').map((e) => e.getBoundingClientRect());
      return { barH: r('#bar').height, over: all.some((x, i) => i && x.left < all[i - 1].right - 1), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    })()`);
    eq(g.barH, 52, 'the height of the header');
    eq(g.over, false, 'parts of the header over each other');
    if (g.overflow > 0) throw new Error('page scrolls horizontally by ' + g.overflow);
    await page.eval(`window.scrollTo(0, 400)`);
    eq(await page.eval(`Math.abs($('#bar').getBoundingClientRect().top) <= 1`), true, 'the header stays when scrolled');
  },

  async 'render: a tabular in the text is LaTeX typeset as a picture, its source kept; the float preview is HTML'(env, page) {
    const src = String.raw`\begin{tabular}{lr} A&B\\ C&D\end{tabular}`;
    const result = await page.eval(`(() => {
      const src = ${JSON.stringify(src)};
      const table = previewTabular(src);
      const token = L.tokenize(src)[0];
      const node = renderChip(token, {});
      return { rows: table.querySelectorAll('tr').length,
        cells: table.querySelectorAll('td').length,
        snippet: node.classList.contains('snippet'), source: node.dataset.src, key: node.dataset.snip };
    })()`);
    eq(result.rows, 2, 'two HTML table rows (the preview of a float before its build)');
    eq(result.cells, 4, 'four HTML cells');
    eq(result.snippet, true, 'a tabular in the text is a LaTeX snippet');
    eq(result.source, src, 'tabular source is preserved');
    eq(result.key, src, 'typeset from its own source');
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  async 'snippets: settings before a tabular are typeset with it, hidden, and kept through an edit in the drawer'(env, page) {
    const before = FILES['main.tex'].replace('lazy dog.', 'lazy dog.\n\\renewcommand{\\arraystretch}{1.5}\n\\begin{tabular}{lr} A&B\\\\ C&D\\end{tabular}\nAfter.');
    env.write('main.tex', before);
    await page.eval('load(true)');
    await page.waitFor(`!!document.querySelector('#doc .chip.snippet')`, 8000, 'the tabular snippet');
    const tab = `document.querySelector('#doc .chip.snippet')`;
    has(await page.eval(`${tab}.dataset.snip`), '\\renewcommand{\\arraystretch}{1.5}\n\\begin{tabular}', 'the setting goes with the tabular');
    eq(await page.eval(`(() => { const c = [...document.querySelectorAll('#doc .chip.setting')][0]; return c && getComputedStyle(c).display; })()`), 'none', 'the definition is hidden');
    hasNot(await page.pageText(), 'renewcommand', 'no LaTeX shows');
    await page.click(`js:${tab}`);
    await page.waitFor(`!$('#drawer').hidden`, 3000, 'the drawer');
    await page.eval(`(() => { const t = $('#drawer-src'); t.value = t.value.replace('A&B', 'A&E'); })()`);
    await page.click('#drawer-apply');
    has(await page.eval(`${tab}.dataset.snip`), '\\renewcommand{\\arraystretch}{1.5}\n\\begin{tabular}{lr} A&E', 'the setting stays after the edit');
    await page.save();
    eq(env.read('main.tex'), before.replace('A&B', 'A&E'), 'only the cell changed');
  },

  async 'delete: a cut takes a whole environment shown as one chip (a tabular), none of it stays'(env, page) {
    env.write('main.tex', FILES['main.tex'].replace('lazy dog.', 'lazy dog.\n\nKeep before. Cut \\begin{tabular}{l} x\\end{tabular} this. Keep after.'));
    await page.eval('load(true)');
    await page.waitFor(`!!document.querySelector('#doc .chip.snippet')`, 8000, 'the tabular snippet');
    await page.eval(`(() => {
      const ed = ORDER.find((s) => s.src.includes('Keep before')).edit;
      const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let a, b, t;
      while ((t = w.nextNode())) { if (t.data.includes('Cut')) a = t; if (t.data.includes('this.')) b = t; }
      const r = document.createRange(); r.setStart(a, a.data.indexOf('Cut')); r.setEnd(b, b.data.indexOf('this.') + 5);
      ed.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
    })()`);
    await page.copy('cut');
    await page.save();
    has(env.read('main.tex'), 'Keep before. Keep after.', 'the text and the tabular went together');
    hasNot(env.read('main.tex'), 'tabular', 'no part of the tabular stays');
  },

  async 'lists: each item is a block with a hanging marker; typing in an item and a list from the toolbar save as typed'(env, page) {
    const before = FILES['main.tex'].replace('lazy dog.', 'lazy dog.\n\\begin{itemize}\n  \\item One item.\n  \\item Two item.\n\\end{itemize}\nAfter the list.');
    env.write('main.tex', before);
    await page.eval('load(true)');
    await page.waitFor(`document.querySelectorAll('#doc .li').length === 2`, 8000, 'two item blocks');
    eq(await page.eval(`getComputedStyle(document.querySelector('#doc .li')).display`), 'block', 'an item is a block');
    await page.select('Two item.', 'end');
    await page.type(' More.');
    await page.save();
    eq(env.read('main.tex'), before.replace('Two item.', 'Two item. More.'), 'only the typed words');
    await page.select('After the list.', 'end');
    await page.command('itemize');
    eq(await page.eval(`getSelection().toString()`), 'text', 'the placeholder is selected');
    eq(await page.eval(`[...document.querySelectorAll('#doc .chip.item')].every((c) => c.parentElement.classList.contains('li'))`), true, 'the new item is a block too');
    await page.type('three');
    await page.save();
    has(env.read('main.tex'), 'After the list.\n\\begin{itemize}\n  \\item three\n\\end{itemize}', 'the new list');
  },

  async 'lists: a description label is typeset (maths, \\textbf) and bold; typing after it saves as typed'(env, page) {
    const before = FILES['main.tex'].replace('lazy dog.', 'lazy dog.\n\\begin{description}\n  \\item[$r_T$] is the round.\n  \\item[\\textbf{Sign}${}_k$] runs round.\n  \\item[{a]b}] odd.\n\\end{description}\n\\begin{itemize}\n  \\item[$x$] plain.\n\\end{itemize}\nAfter the list.');
    env.write('main.tex', before);
    await page.eval('load(true)');
    await page.waitFor(`document.querySelectorAll('#doc .li').length === 4`, 8000, 'four item blocks');
    const marks = await page.eval(`[...document.querySelectorAll('#doc .itemmark')].map((m) => [m.textContent.includes('$') || m.textContent.includes('\\\\'), !!m.querySelector('.katex'), m.style.fontWeight])`);
    eq(JSON.stringify(marks.map((m) => m[0])), '[false,false,false,false]', 'no label shows its source');
    eq(JSON.stringify(marks.map((m) => m[1])), '[true,true,false,true]', 'the maths of the labels typeset');
    eq(JSON.stringify(marks.map((m) => m[2])), '["bold","bold","bold",""]', 'bold in a description only');
    eq(await page.eval(`document.querySelectorAll('#doc .itemmark')[2].textContent`), 'a]b', 'a bracket in braces stays in the label');
    await page.select('runs round.', 'end');
    await page.type(' More.');
    await page.save();
    eq(env.read('main.tex'), before.replace('runs round.', 'runs round. More.'), 'only the typed words');
  },

  async 'find: a word inside LaTeX shown as a picture is found; Replace all changes it there too'(env, page) {
    const before = FILES['main.tex'].replace('lazy dog.', 'lazy dog. Bravo here and \\begin{tabular}{l} Bravo\\end{tabular} there.');
    env.write('main.tex', before);
    await page.eval('load(true)');
    await page.waitFor(`!!document.querySelector('#doc .chip.snippet')`, 8000, 'the tabular snippet');
    await page.eval(`(() => { openFind(false); $('#find-q').value = 'Bravo'; $('#find-q').dispatchEvent(new Event('input')); })()`);
    eq(await page.eval(`FIND.matches.length`), 2, 'both found');
    eq(await page.eval(`FIND.snip.filter(Boolean).length`), 1, 'one of them in the picture');
    await page.eval(`$('#find-r').value = 'Charlie'; replaceAllMatches()`);
    await page.save();
    eq(env.read('main.tex'), before.replace(/Bravo/g, 'Charlie'), 'the word in the text and the one in the cell');
  },

  async 'maths: no line break between an inline formula and the comma after it'(env, page) {
    eq(await page.eval(`(() => { const c = document.querySelector('#doc .chip.math:not(.display)'); return c ? getComputedStyle(c, '::after').content : 'none'; })()`), '"⁠"', 'a word joiner after the formula');
  },

  async 'Keys dialog: a new shortcut works, is saved in the config, and the old one stops'(env, page) {
    await page.click('#keysbtn');
    await page.waitFor(visible('#keysbox'));
    await page.click(`js:[...document.querySelectorAll('#keys-list .keyrow')].find((r) => r.textContent.startsWith('Bold')).querySelector('button')`);
    await page.key('k', { ctrl: true });
    await page.waitFor(`!RECORDING`, 3000, 'the recording to end');
    await page.key('Escape');
    await page.waitFor(`$('#keysbox').hidden`);
    const cfg = JSON.parse(fs.readFileSync(path.join(env.dir, 'config', 'paper-editor', 'keys.json'), 'utf8'));
    eq(JSON.stringify(cfg.bold), '["C-k"]', 'saved shortcut');
    await page.select('quick');
    await page.key('k', { ctrl: true });
    await page.select('lazy');
    await page.key('b', { ctrl: true });
    await page.save();
    onlyChange(env, 'main.tex', 'The quick', 'The \\textbf{quick}');
  },

  async 'keys: chrome, block and dialog actions all have working shortcuts'(env, page) {
    // § menu
    await page.key('m', { ctrl: true, alt: true });
    eq(await page.eval(`!$('#mainmenu').hidden`), true, 'Ctrl+Alt+M opens the menu');
    await page.key('Escape');
    eq(await page.eval(`$('#mainmenu').hidden`), true, 'Escape closes the menu');
    // columns and theme
    await page.key('w', { ctrl: true, alt: true });
    eq(await page.eval(`document.body.classList.contains('two')`), true, 'Ctrl+Alt+W: two columns on');
    await page.key('w', { ctrl: true, alt: true });
    eq(await page.eval(`document.body.classList.contains('two')`), false, 'Ctrl+Alt+W: off again');
    const t0 = await page.eval(`document.documentElement.dataset.theme || 'auto'`);
    await page.key('g', { ctrl: true, alt: true });
    eq(await page.eval(`document.documentElement.dataset.theme || 'auto'`) !== t0, true, 'Ctrl+Alt+G cycles the theme');
    // paper text size
    await page.key('-', { ctrl: true, alt: true });
    eq(await page.eval(`$('#textsize').textContent`) === '100%', false, 'Ctrl+Alt+- shrinks the paper text');
    await page.key('=', { ctrl: true, alt: true });
    await page.key('0', { ctrl: true, alt: true });
    eq(await page.eval(`$('#textsize').textContent`), '100%', 'Ctrl+Alt+0 resets the text size');
    // diff on and off
    await page.key('v', { ctrl: true, alt: true });
    eq(await page.eval(`DIFF.on`), true, 'Ctrl+Alt+V shows the diff');
    await page.key('v', { ctrl: true, alt: true });
    eq(await page.eval(`DIFF.on`), false, 'Ctrl+Alt+V leaves the diff');
    // Keys… lists the new shortcuts
    await page.key(',', { ctrl: true, alt: true });
    await page.waitFor(`!$('#keysbox').hidden`);
    const rows = await page.eval(`[...document.querySelectorAll('#keys-list .keyrow')].map((r) => r.textContent)`);
    for (const k of ['Ctrl+Alt+M', 'Ctrl+Alt+W', 'Ctrl+Alt+V', 'Ctrl+Alt+S', 'Ctrl+Alt+A', 'Ctrl+Alt+X', 'Ctrl+Alt+B', 'Ctrl+Alt+↑'])
      if (!rows.some((r) => r.includes(k))) throw new Error('Keys… misses ' + k);
    await page.key('Escape');
    eq(await page.eval(`$('#keysbox').hidden`), true, 'Escape closes Keys…');
    // block actions in the text: split, add after, move, delete
    await page.select('We study', 'start');
    await page.key('s', { ctrl: true, alt: true });
    await page.type('Split');
    await page.save();
    has(env.read('main.tex'), '\\section{Split}', 'Ctrl+Alt+S split the section at the cursor');
    await page.select('We study', 'start');
    await page.key('a', { ctrl: true, alt: true });
    eq(await page.eval(`!$('#menu').hidden`), true, 'Ctrl+Alt+A opens the add menu');
    await page.click(`js:[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'Paragraph')`);
    await page.type('Added');
    await page.save();
    has(env.read('main.tex'), 'Added', 'Ctrl+Alt+A added a paragraph after the block');
    // move the heading we just made up with Ctrl+Alt+Up
    await page.select('Split', 'start');
    await page.key('ArrowUp', { ctrl: true, alt: true });
    await page.save();
    const t2 = env.read('main.tex');
    if (t2.indexOf('\\section{Split}') > t2.indexOf('Added')) throw new Error('Ctrl+Alt+Up did not move the section up');
    // delete the heading with Ctrl+Alt+X (the confirm is auto-accepted)
    await page.select('Split', 'start');
    await page.key('x', { ctrl: true, alt: true });
    await page.save();
    hasNot(env.read('main.tex'), '\\section{Split}', 'Ctrl+Alt+X deleted the heading');
  },

  async 'Paper dialog opens, saves metadata outside the paper, and closes'(env, page) {
    const before = fs.readdirSync(env.paper).sort().join(',');
    await page.click('#paperbtn');
    await page.waitFor(visible('#paperbox'), 8000, 'the paper dialog');
    await page.click('#md-save');
    await sleep(500);
    await page.click('#md-close');
    await page.waitFor(`$('#paperbox').hidden`);
    eq(fs.readdirSync(env.paper).sort().join(','), before, 'files in the paper folder');
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  // ---- toolbar
  async 'toolbar B and I on a selection'(env, page) {
    await page.select('quick');
    await page.command('bold');
    await page.select('lazy');
    await page.command('emph');
    await page.save();
    onlyChange(env, 'main.tex', 'The quick brown fox jumps over the lazy dog.', 'The \\textbf{quick} brown fox jumps over the \\emph{lazy} dog.');
  },

  async 'toolbar B with no selection: a placeholder that typing replaces'(env, page) {
    await page.select('lazy dog', 'end');
    await page.command('bold');
    eq(await page.eval(`getSelection().toString()`), 'text', 'the placeholder is selected');
    await page.type('loud');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog\\textbf{loud}.');
  },

  async 'toolbar $x$ on a selection'(env, page) {
    await page.select('brown');
    await page.command('math');
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick $brown$ fox');
  },

  async 'toolbar equation: the drawer, then Apply'(env, page) {
    await page.select('brown', 'end');
    await page.command('display');
    await page.waitFor(visible('#drawer'));
    await page.eval(`$('#drawer-src').value = '\\\\[\\n  E = mc^2\\n\\\\]'`);
    await page.click('#drawer-apply');
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick brown\n\\[\n  E = mc^2\n\\]\nfox');
  },

  async 'toolbar equation at the end of a line adds no blank line'(env, page) {
    await page.select('lazy dog.', 'end');
    await page.command('display');
    await page.waitFor(visible('#drawer'));
    await page.eval(`$('#drawer-src').value = '\\\\[ y \\\\]'`);
    await page.click('#drawer-apply');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.\nWe', 'lazy dog.\n\\[ y \\]\nWe');
  },

  async 'toolbar equation, Cancel leaves no empty formula'(env, page) {
    await page.select('brown', 'end');
    await page.command('display');
    await page.waitFor(visible('#drawer'));
    await page.click('#drawer-cancel');
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'a new formula applied with Ctrl+Enter: typing goes on after it'(env, page) {
    await page.select('lazy dog', 'end');
    await page.key('m', { ctrl: true });
    await page.waitFor(visible('#drawer'));
    await page.type('z');
    await page.key('Enter', { ctrl: true });
    await page.waitFor(`$('#drawer').hidden`);
    await page.type(' more');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog$z$ more.');
  },

  async 'Ctrl+M with no selection, then Escape, leaves no empty formula'(env, page) {
    await page.select('brown', 'end');
    await page.key('m', { ctrl: true });
    await page.waitFor(visible('#drawer'));
    await page.key('Escape');
    await page.waitFor(`$('#drawer').hidden`);
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'toolbar \\… inserts any LaTeX'(env, page) {
    await page.select('lazy dog', 'end');
    await page.command('latex');
    await page.waitFor(visible('#drawer'));
    eq(await page.eval(`$('#drawer-src').value`), '\\cref{}', 'the drawer starts with');
    await page.eval(`$('#drawer-src').value = '\\\\footnote{A note.}'`);
    await page.key('Enter', { ctrl: true });
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog\\footnote{A note.}.');
  },

  async 'Cite…: search the .bib, Enter inserts the citation with a tie'(env, page) {
    await page.select('lazy dog', 'end');
    await page.command('cite');
    await page.waitFor(visible('#palette'));
    await page.type('goldwasser');
    await page.waitFor(`PAL.items.length > 0`, 8000, 'search results');
    await page.key('Enter');
    await page.waitFor(`$('#palette').hidden`);
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog~\\cite{GM84}.');
  },

  async 'Ref…: search the labels, Enter inserts the reference'(env, page) {
    await page.select('Final words', 'end');
    await page.command('ref');
    await page.waitFor(visible('#palette'));
    await page.type('body');
    await page.waitFor(`PAL.items.length > 0`, 4000, 'labels');
    await page.key('Enter');
    await page.save();
    onlyChange(env, 'main.tex', 'Final words', 'Final words~\\ref{sec:body}');   // this paper does not load cleveref: no \\cref
  },

  async 'Cite… then Escape inserts nothing'(env, page) {
    await page.select('lazy dog', 'end');
    await page.key('c', { ctrl: true, alt: true });
    await page.waitFor(visible('#palette'));
    await page.type('goldwasser');
    await page.key('Escape');
    await page.waitFor(`$('#palette').hidden`);
    await page.save();
    untouched(env, 'main.tex');
  },

  async '§ Section at the cursor splits the paragraph cleanly'(env, page) {
    await page.select('We study', 'start');
    await page.command('section');
    eq(await page.eval(`getSelection().toString()`), 'Write here.', 'placeholder selected');
    await page.type('Middle');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.\nWe study', 'lazy dog.\n\n\\section{Middle}\n\nWe study');
  },

  async 'Ctrl+Alt+2 and ¶ Heading insert a subsection and a \\paragraph'(env, page) {
    await page.select('jumps', 'start');
    await page.key('2', { ctrl: true, alt: true });
    await page.type('Sub');
    await page.select('A second', 'start');
    await page.command('paragraph');
    await page.type('Run-in');
    await page.save();
    const t = env.read('main.tex');
    has(t, '\\subsection{Sub}', 'subsection');
    has(t, '\\paragraph{Run-in}\nA second', 'paragraph heading');
    hasNot(t, 'Write here', 'placeholders');
  },

  async 'Split section uses the level of the section it is in'(env, page) {
    await page.select('Detail text', 'end');
    await page.type(' Before.');
    await page.select(' lives here', 'start');
    await page.command('splitsection');
    await page.type('Second details');
    await page.save();
    has(env.read('sections/body.tex'), '\\subsection{Second details}', 'a subsection, like Details');
  },

  async '¶ New splits the paragraph at the cursor'(env, page) {
    await page.select('We study', 'start');
    await page.command('newpara');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.\nWe study', 'lazy dog.\n\nWe study');
  },

  async 'undo and redo buttons, across a section insert'(env, page) {
    await page.select('We study', 'start');
    await page.command('section');
    await page.type('Middle');
    await page.waitFor(`editedFiles().length === 1`);
    for (let i = 0; i < 4 && await page.eval(`editedFiles().length`); i++) { await page.command('undo'); await sleep(100); }
    eq(await unsaved(page), 0, 'everything undone');
    hasNot(await page.pageText(), 'Middle', 'page text');
    await page.command('redo');
    await page.save();
    has(env.read('main.tex'), '\\section{', 'redo brings the heading back');
  },

  // ---- find bar
  async 'Find: next, previous, Replace one'(env, page) {
    await page.command('find');
    await page.waitFor(visible('#findbar'));
    await page.type('the');
    await page.waitFor(`FIND.matches.length > 0`);
    const n = await page.eval(`FIND.matches.length`);
    await page.click('#find-next'); await page.click('#find-next'); await page.click('#find-prev');
    has(await page.eval(`$('#find-count').textContent`), `of ${n}`, 'count');
    await page.eval(`$('#find-r').value = 'THE'`);
    await page.click('#find-one');
    await page.save();
    const all = env.read('main.tex') + env.read('sections/body.tex');
    eq((all.match(/THE/g) || []).length, 1, 'exactly one replacement');
  },

  async 'Find: regular expression groups, whole words, case'(env, page) {
    await page.key('h', { ctrl: true });
    await page.waitFor(visible('#findbar'));
    await page.eval(`$('#find-re').checked = true; $('#find-q').value = '(\\\\w+) fox'; $('#find-q').dispatchEvent(new Event('input')); $('#find-r').value = 'fox $1'`);
    await page.click('#find-all');
    await page.eval(`$('#find-re').checked = false; $('#find-word').checked = true; $('#find-case').checked = true; $('#find-q').value = 'The'; $('#find-q').dispatchEvent(new Event('input')); $('#find-r').value = 'A'`);
    eq(await page.eval(`FIND.matches.length`), 1, '"The" as a whole word, with its case (not "the")');
    await page.click('#find-all');
    await page.save();
    onlyChange(env, 'main.tex', 'The quick brown fox jumps', 'A quick fox brown jumps');
  },

  async 'Find never matches inside maths, and Replace keeps the formula'(env, page) {
    await page.key('f', { ctrl: true });
    await page.type('y');
    await page.waitFor(`FIND.matches !== undefined`);
    const inMath = await page.eval(`FIND.matches.some((r) => r.startContainer.parentElement && r.startContainer.parentElement.closest('.chip'))`);
    eq(inMath, false, 'no match inside a formula');
    await page.eval(`$('#find-q').value = 'study'; $('#find-q').dispatchEvent(new Event('input')); $('#find-r').value = 'see'`);
    await page.click('#find-all');
    await page.save();
    onlyChange(env, 'main.tex', 'We study $x^2', 'We see $x^2');
  },

  // ---- headings and blocks
  async 'Delete a heading keeps the paragraphs apart'(env, page) {
    await page.click(headBtn('Related work', 'Delete this heading'));
    await page.save();
    onlyChange(env, 'main.tex', 'encryption schemes.\n\n\\section{Related work}\nOther papers exist.', 'encryption schemes.\n\nOther papers exist.');
  },

  async 'Delete a heading, merge a section: Ctrl+Z brings each back'(env, page) {
    await page.click(headBtn('Related work', 'Delete this heading'));
    await page.key('z', { ctrl: true });
    await page.save();
    untouched(env, 'main.tex');
    // the section before it is in sections/body.tex: only the heading can go
    await page.click(headBtn('Conclusion', 'Merge with the previous'));
    await page.waitFor(`!$('#askbox').hidden`, 3000, 'the question');
    await mergeAnswer(page, 'Keep the files');
    await page.key('z', { ctrl: true });
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'Merge with the previous section, and Cancel changes nothing'(env, page) {
    await page.click(headBtn('Related work', 'Merge with the previous'));
    await page.waitFor(`!$('#askbox').hidden`, 3000, 'the question');
    await mergeAnswer(page, 'Cancel');
    await page.save();
    untouched(env, 'main.tex');
    await page.click(headBtn('Related work', 'Merge with the previous'));
    await page.waitFor(`!$('#askbox').hidden`, 3000, 'the question');
    await mergeAnswer(page, 'Merge');
    await page.save();
    hasNot(env.read('main.tex'), 'Related work', 'the heading is gone');
    has(env.read('main.tex'), 'Other papers exist.', 'its text stays');
  },

  async '+ menu: section heading, displayed maths, EasyCrypt listing'(env, page) {
    await page.click(paraPlus('Other papers'));
    await page.click(menuItem('Section heading'));
    await page.type('Added');
    await page.click(paraPlus('Other papers'));
    await page.click(menuItem('Displayed maths'));
    await page.click(paraPlus('Other papers'));
    await page.click(menuItem('EasyCrypt listing'));
    await page.save();
    const t = env.read('main.tex');
    has(t, 'Other papers exist.\n\n\\begin{lstlisting}', 'listing right after, without a box the paper does not have');
    has(t, '\\end{lstlisting}\n\n\\[\n  x\n\\]\n\n\\section{Added}\n\n\\input{sections/body}', 'then the maths, then the heading');
  },

  async 'in a narrow window the block tools can still be reached and clicked'(env, page) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 900, deviceScaleFactor: 1, mobile: false });
    const left = await page.eval(`ORDER.find((s) => s.kind === 'para').el.querySelector('.tools button').getBoundingClientRect().left`);
    if (left < 0) throw new Error('the + button is off screen: left ' + left);
    await page.click(paraPlus('Other papers'));
    await page.click(menuItem('Paragraph'));
    await page.type('Narrow.');
    await page.click(headBtn('Conclusion', 'Delete this heading'));
    await page.save();
    const t = env.read('main.tex');
    has(t, 'Other papers exist.\n\nNarrow.', 'the new paragraph');
    hasNot(t, '\\section{Conclusion}', 'the deleted heading');
    await page.send('Emulation.clearDeviceMetricsOverride');
  },

  async 'the + menu closes when clicking elsewhere'(env, page) {
    await page.click(paraPlus('Other papers'));
    await page.waitFor(visible('#menu'));
    await page.click('#title');
    await page.waitFor(`$('#menu').hidden`);
  },

  // ---- diff view
  async 'Diff: switch between last save and last commit'(env, page) {
    await page.select('brown');
    await page.type('red');
    await page.save();
    await page.select('second');
    await page.type('third');
    await page.click('#diffbtn');
    await waitDiffMarks(page, 1, 'one change since last save');
    eq(await page.eval(`$('#diffbase').value`), 'save', 'default diff baseline is last save');
    await page.eval(`$('#diffbase').value = 'head'; $('#diffbase').dispatchEvent(new Event('change'))`);
    await waitDiffMarks(page, 2, 'two changes since last commit');
    await page.click('#diffbtn');
    await page.save();
    has(env.read('main.tex'), 'quick red fox', 'saved edit remains');
    has(env.read('main.tex'), 'A third paragraph', 'unsaved edit saved after leaving diff');
  },

  async 'Diff: the version changed twice at once: each old word is shown once'(env, page) {
    const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: env.paper, stdio: 'ignore' });
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'first');
    await page.select('brown'); await page.type('red'); await page.save();
    await page.click('#diffbtn');
    await page.eval(`DIFF.bases = null; for (let i = 0; i < 3; i++) { $('#diffbase').value = 'head'; diffOn(); } 1`);
    await waitDiffMarks(page, 1, 'one change'); await sleep(600);
    eq(await page.eval(`DIFF.marks.length + ' ' + ($('#doc').textContent.match(/brown/g) || []).length`), '1 1', 'once');
  },
  async 'Diff: reload reads a commit made outside the editor'(env, page) {
    const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: env.paper, stdio: 'ignore' });
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'first');
    await page.select('brown');
    await page.type('red');
    await page.save();
    await page.click('#diffbtn');
    await page.eval(`$('#diffbase').value = 'head'; $('#diffbase').dispatchEvent(new Event('change'))`);
    await waitDiffMarks(page, 1, 'one change since the first commit');
    eq(await page.eval(`$('#diffcommits').children.length`), 0, 'no earlier commit yet');
    git('commit', '-qam', 'second');
    await page.click('#diffreload');
    await waitDiffMarks(page, 0, 'no change since the new commit');
    eq(await page.eval(`$('#diffcommits').children.length`), 1, 'the first commit is now an earlier one');
    eq(await page.eval(`$('#diffbase').value`), 'head', 'still compared with the last commit');
    await page.eval(`$('#diffbase').value = $('#diffcommits').children[0].value; $('#diffbase').dispatchEvent(new Event('change'))`);
    await waitDiffMarks(page, 1, 'one change since the first commit');
    await page.click('#diffreload');
    await sleep(300);
    eq(await page.eval(`$('#diffbase').value`), await page.eval(`$('#diffcommits').children[0].value`), 'reload keeps the chosen commit');
    await waitDiffMarks(page, 1, 'one change since the first commit, after reload');
  },

  async 'Diff: saving while it is shown writes the document, not the diff'(env, page) {
    await page.select('brown');
    await page.type('red');
    await page.click('#diffbtn');
    await page.waitFor(`!$('#diffnav').hidden && /change/.test($('#diffcount').textContent)`, 8000, 'the diff');
    await page.key('s', { ctrl: true });
    await sleep(200);
    await page.waitFor('!SAVING');
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick red fox');
    eq(await page.eval(`document.querySelectorAll('#doc .d-del, #doc .d-ins, #doc .diff-ghost').length`), 0, 'no diff marks left');
    await page.waitFor(`DIFF.on && DIFF_SHOWN && /no changes/.test($('#diffcount').textContent)`, 8000, 'still in the diff, with nothing changed since the save');
    await page.click('#diffbtn');
    await page.waitFor(`!DIFF.on`);
    await page.select('red', 'end');
    await page.type('dish');
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick reddish fox');
  },

  async 'Diff: Revert puts one change back and leaves the others'(env, page) {
    await page.select('brown');
    await page.type('red');
    await page.select('encryption');
    await page.type('signature');
    await page.click('#diffbtn');
    await page.waitFor(`!$('#diffnav').hidden && /2 changes/.test($('#diffcount').textContent)`, 8000, 'two changes');
    // revert the first change (the fox)
    await page.eval(`[...document.querySelectorAll('#doc .diff-revert')].find((b) => /red/.test(b.parentNode.textContent)).click()`);
    await page.waitFor(`/1 change/.test($('#diffcount').textContent)`, 8000, 'one change left');
    await page.click('#diffbtn');
    await page.waitFor(`$('#diffnav').hidden`);
    await page.save();
    onlyChange(env, 'main.tex', 'encryption schemes', 'signature schemes');
  },

  async 'Diff: waiting through a build, then leaving, keeps the document'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' one');
    await page.save();
    await page.select('lazy dog one', 'end');
    await page.type(' two');
    await page.click('#diffbtn');
    await sleep(4500);
    await page.click('#diffbtn');
    await page.waitFor(`$('#diffnav').hidden`);
    has(await page.pageText(), 'lazy dog one two', 'the unsaved edit');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog one two.');
  },

  async 'Diff: a structure button leaves it, undo stays in it, neither corrupts'(env, page) {
    await page.select('brown');
    await page.type('red');
    await page.click('#diffbtn');
    await page.waitFor(`/change/.test($('#diffcount').textContent)`, 8000, 'the diff');
    await page.click(paraPlus('Other papers'));
    await page.click(menuItem('Paragraph'));
    await page.waitFor(`!DIFF.on`, 3000, 'leaving the diff');
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick red fox');
    await page.click('#diffbtn');
    await page.waitFor(`/change/.test($('#diffcount').textContent)`, 8000, 'the diff');
    await page.key('z', { ctrl: true });            // undoes, and draws the diff again
    await page.waitFor(`DIFF.on && DIFF_SHOWN && !DIFF.busy && DIFF.marks.length === 1`, 8000, 'the undone edit, as a change since the save');
    // the caret is at the undone change, so that block is the one being edited
    has(await page.eval(`diffEditSeg() ? diffEditSeg().edit.textContent : ''`), 'quick brown fox', 'the fox is brown again, in the edited block');
    await page.click('#diffbtn');
    await page.waitFor(`!DIFF.on`);
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'Diff: typing is blocked outside the block being edited'(env, page) {
    await page.click('#diffbtn');
    await page.waitFor(`!$('#diffnav').hidden`, 8000);
    await page.eval(`(() => { const seg = ORDER.find((s) => s.kind === 'para' && s.src.includes('lazy dog')); const r = document.createRange();
      r.selectNodeContents(seg.edit); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.type('XYZ');
    await page.key('$', { shift: true });
    await page.paste('pasted');
    await page.click('#diffbtn');
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'Diff: a click edits a block, and leaving it draws its changes'(env, page) {
    await page.select('brown');
    await page.type('red');
    await page.click('#diffbtn');
    await waitDiffMarks(page, 1, 'one change since the save');
    // an unchanged block: the click puts the caret in it, and typing works
    await page.click(`js:ORDER.find((s) => s.kind === 'para' && s.src.includes('encryption schemes')).edit`);
    await page.waitFor(`!DIFF.busy && diffEditSeg() && diffEditSeg().src.includes('encryption schemes') && document.activeElement === diffEditSeg().edit`, 8000, 'the block being edited');
    await page.eval(`(() => { const e = diffEditSeg().edit, r = document.createRange(); r.selectNodeContents(e); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.type(' Again');
    has(await page.eval(`diffEditSeg().edit.textContent`), 'Again', 'typed into the block');
    eq(await page.eval(`document.querySelectorAll('#doc .d-ins').length > 0`), true, 'the other change keeps its marks');
    // Esc leaves the block: its change is drawn as well
    await page.key('Escape');
    await waitDiffMarks(page, 2, 'two changes after leaving the block');
    eq(await page.eval(`!!diffEditSeg()`), false, 'no block edited');
    // a changed block: the caret goes into the new text, not the deleted one
    await page.click(`js:[...document.querySelectorAll('#doc .d-ins')].find((x) => /red/.test(x.textContent))`);
    await page.waitFor(`!DIFF.busy && diffEditSeg() && document.activeElement === diffEditSeg().edit`, 8000, 'the changed block being edited');
    eq(await page.eval(`diffEditSeg().edit.querySelectorAll('.d-del, .d-ins').length`), 0, 'drawn without marks while edited');
    await page.type('X');
    has(await page.eval(`diffEditSeg().edit.textContent`), 'quick ', 'the block text');
    const word = await page.eval(`diffEditSeg().edit.textContent.match(/quick (\\S+) fox/)[1]`);
    if (!/^r?e?X?r?e?d?$/.test(word) || !word.includes('X') || word.replace('X', '') !== 'red') throw new Error('the caret was not in "red": ' + word);
    // a save keeps the diff view and the block being edited
    await page.save();
    await page.waitFor(`DIFF.on && DIFF_SHOWN && !DIFF.busy && DIFF.marks.length === 0`, 8000, 'no change since the save');
    has(env.read('main.tex'), 'encryption schemes. Again', 'the edit in the diff view is saved');
    has(env.read('main.tex'), `quick ${word} fox`, 'the edit of the changed block is saved');
    await page.click('#diffbtn');
    await page.waitFor(`!DIFF.on`);
    eq(await page.eval(`document.querySelectorAll('#doc [contenteditable="false"][data-diff-edit]').length`), 0, 'every block editable again');
  },

  async 'Diff: a paragraph break while editing, then the focus leaves the text'(env, page) {
    await page.click('#diffbtn');
    await page.waitFor(`DIFF_SHOWN && !$('#diffnav').hidden`, 8000, 'the diff');
    await page.click(`js:ORDER.find((s) => s.kind === 'para' && s.src.includes('encryption schemes')).edit`);
    await page.waitFor(`!DIFF.busy && diffEditSeg() && document.activeElement === diffEditSeg().edit`, 8000, 'the block being edited');
    await page.select('encryption', 'end');
    await page.key('Enter');
    await page.type('Split');
    await page.waitFor(`!DIFF.busy && DIFF_SHOWN`, 8000, 'the diff again');
    // the focus leaving the text (a click beside it) leaves the block
    await page.eval(`(() => { const a = document.activeElement; if (a && a.blur) a.blur(); })()`);
    await page.waitFor(`!DIFF.busy && !diffEditSeg() && DIFF.marks.length >= 1`, 8000, 'the change drawn');
    await page.click('#diffbtn');
    await page.waitFor(`!DIFF.on`);
    await page.save();
    has(env.read('main.tex'), 'encryption\n\nSplit schemes', 'the paragraph break and the text after it');
  },

  // ---- figure viewer
  async 'figure viewer: edit the LaTeX, Apply, save'(env, page) {
    await page.click(`js:ORDER.find((s) => s.kind === 'figure').el.querySelector('div.small, img')`, { count: 2 });
    await page.waitFor(visible('#figview'), 8000, 'the figure viewer');
    await page.click(`.fv-tabs button[data-tab="latex"]`);
    await page.eval(`(() => { const ta = $('#fv-body textarea'); ta.value = ta.value.replace('fbox{box}', 'fbox{boxed}'); ta.dispatchEvent(new Event('input')); })()`);
    await page.click('#fv-apply');
    await page.save();
    onlyChange(env, 'main.tex', '\\fbox{box}', '\\fbox{boxed}');
  },

  async 'figure viewer: a LaTeX edit survives switching tabs, then Apply writes it'(env, page) {
    await page.waitFor(`(() => { const e = ORDER.find((s) => s.kind === 'figure').el.querySelector('div.small, img'); return !!e && e.getBoundingClientRect().width > 0; })()`, 10000, 'the picture');
    await page.click(`js:ORDER.find((s) => s.kind === 'figure').el.querySelector('div.small, img')`, { count: 2 });
    await page.waitFor(visible('#figview'), 8000, 'the figure viewer');
    await page.click(`.fv-tabs button[data-tab="latex"]`);
    await page.eval(`(() => { const ta = $('#fv-body textarea'); ta.value = ta.value.replace('fbox{box}', 'fbox{boxed}'); ta.dispatchEvent(new Event('input')); })()`);
    await page.click(`.fv-tabs button[data-tab="text"]`);          // leave the LaTeX tab
    await page.click(`.fv-tabs button[data-tab="latex"]`);
    has(await page.eval(`$('#fv-body textarea').value`), 'fbox{boxed}', 'the edit is still there');
    await page.click(`.fv-tabs button[data-tab="text"]`);
    await page.click('#fv-apply');                                   // Apply from another tab
    await page.save();
    onlyChange(env, 'main.tex', '\\fbox{box}', '\\fbox{boxed}');
  },

  async 'figure viewer keeps a caption edit made before it opened'(env, page) {
    await page.select('A caption here', 'end');
    await page.type(' edited');
    await page.eval(`lastTyping = 0`);
    await page.click(`js:ORDER.find((s) => s.kind === 'figure').el.querySelector('div.small, img')`, { count: 2 });
    await page.waitFor(visible('#figview'));
    await page.click(`.fv-tabs button[data-tab="latex"]`);
    has(await page.eval(`$('#fv-body textarea').value`), 'A caption here edited.', 'the viewer shows the edited caption');
    await page.eval(`(() => { const ta = $('#fv-body textarea'); ta.value = ta.value.replace('fbox{box}', 'fbox{boxed}'); ta.dispatchEvent(new Event('input')); })()`);
    await page.click('#fv-apply');
    await page.save();
    eq(env.read('main.tex'), MAIN.replace('fbox{box}', 'fbox{boxed}').replace('A caption here.', 'A caption here edited.'), 'main.tex');
  },

  async 'figure viewer: Close and Escape change nothing'(env, page) {
    await page.click(`js:ORDER.find((s) => s.kind === 'figure').el.querySelector('div.small, img')`, { count: 2 });
    await page.waitFor(visible('#figview'));
    await page.key('Escape');
    await page.waitFor(`$('#figview').hidden`);
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'game editor: loops colours undo and game blocks'(env, page) {
    await page.click("js:ORDER.find((s) => s.kind === 'figure').el.querySelector('div.small, img')", { count: 2 });
    await page.waitFor(visible('#figview'));
    const src = ['\\begin{figure}', '\\begin{gameenv}{Game A}', '  \\State $x \\gets y$',
      '\\end{gameenv}', '\\begin{gameenv}{Game B}', '  \\State $z \\gets w$',
      '\\end{gameenv}', '\\end{figure}'].join('\n');
    const state = await page.eval('(() => { const src = ' + JSON.stringify(src) +
      '; FV.src = src; FV.games = parseGames(src); FV.tables = L.parseTabulars(src);' +
      ' showFigTab("games"); return { count: FV.games.length, spans: FV.games.map((g) => [g.start, g.end]) }; })()');
    eq(state.count, 2, 'both gameenv blocks parsed');
    eq(state.spans.every(([a, b]) => b > a), true, 'whole game spans available');
    await gline(page, 0, 1);
    await page.key('Enter');
    await page.typeKeys('while $c$');
    await page.key('Enter');
    has(await page.eval('figureWithEdits()'), '  \\While{$c$}\n    \\State \n  \\EndWhile', 'the words became a while block');
    await page.click('#fv-undo'); await page.click('#fv-undo');
    if (await page.eval('FV.undo.length')) await page.click('#fv-undo');
    eq(await page.eval('figureWithEdits()'), src, 'undo restores exact source');
    while (await page.eval('FV.redo.length')) await page.click('#fv-redo');
    has(await page.eval('figureWithEdits()'), '\\While{$c$}', 'redo restores while block');
    await gline(page, 0, 1);
    await page.eval('(() => { FILES[DOC.main].text += String.fromCharCode(92) + "usepackage{xcolor}";' +
      ' const menu = document.querySelector("#gf-tools select.g-mark");' +
      ' menu.value = "yellow!20"; menu.dispatchEvent(new Event("change")); })()');
    has(await page.eval('figureWithEdits()'), '\\State \\colorbox{yellow!20}{$x \\gets y$}', 'colour mark emits LaTeX');
    await page.eval('gameMove(0, 1)');
    eq(await page.eval('FV.games[0].title'), 'Game B', 'game blocks were reordered');
    await page.click('#fv-undo');
    eq(await page.eval('FV.games[0].title'), 'Game A', 'reorder can be undone');
    await page.click('#fv-add-game');
    eq(await page.eval('FV.games.length'), 3, 'game created');
    eq(await page.eval('FV.at.ta.value.slice(FV.at.ta.selectionStart, FV.at.ta.selectionEnd)'), 'New game', 'its title is selected');
    await page.click('#fv-undo');
    eq(await page.eval('FV.games.length'), 2, 'creation undone');
    page.dialogAnswer = true;
    await page.click('#fv-discard');
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  async 'game editor: games arranged in a grid of cells, written as minipages'(env, page) {
    await page.click("js:ORDER.find((s) => s.kind === 'figure').el.querySelector('div.small, img')", { count: 2 });
    await page.waitFor(visible('#figview'));
    const game = (t) => ['\\begin{gameenv}{' + t + '}', '  \\State $x \\gets y$', '\\end{gameenv}'].join('\n');
    const src = ['\\begin{figure}', '\\begin{multicols}{1}', game('Circuit'), game('Oracle'), game('Adversary'),
      '\\end{multicols}', '\\caption{C.}', '\\end{figure}'].join('\n');
    await page.eval('(() => { const src = ' + JSON.stringify(src) +
      '; FV.src = src; FV.games = parseGames(src); FV.tables = L.parseTabulars(src); FV.undo = []; showFigTab("games"); })()');
    eq(await page.eval(`document.querySelectorAll('#fv-body .gcell').length`), 3, 'one column: a cell per game');
    await page.click("js:[...document.querySelectorAll('#fv-body .games-layout button')].find((b) => b.textContent === '2')");
    const out = await page.eval('figureWithEdits()');
    has(out, '\\begin{minipage}[t]{.48\\linewidth}', 'minipages of half the width');
    has(out, '\\begin{multicols}{1}', 'the wrapper keeps one column');
    const lay = () => page.eval('(() => { const s = figureWithEdits(); const l = L.gameLayout(s, parseGames(s), []); return JSON.stringify(l.rows.map((r) => r.map((c) => c.map((g) => parseGames(s)[g].title)))); })()');
    eq(await lay(), JSON.stringify([[['Circuit'], ['Oracle']], [['Adversary'], []]]), 'oracle beside the circuit, adversary below');
    // the adversary goes under the circuit, in the same cell
    await page.eval('stepGame(2, -1, 0)');
    eq(await lay(), JSON.stringify([[['Circuit', 'Adversary'], ['Oracle']]]), 'stacked in a cell');
    await page.eval('stepGame(1, 0, 1)');   // the adversary (second in the source now) to the right
    eq(await lay(), JSON.stringify([[['Circuit'], ['Oracle', 'Adversary']]]), 'moved right, at the same height in the stack');
    await page.click('#fv-undo');
    eq(await lay(), JSON.stringify([[['Circuit', 'Adversary'], ['Oracle']]]), 'undo');
    await page.click("js:[...document.querySelectorAll('#fv-body .games-layout button')].find((b) => b.textContent === '1')");
    eq(await page.eval('figureWithEdits().includes("minipage")'), false, 'one column: no minipages');
    page.dialogAnswer = true;
    await page.click('#fv-discard');
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  async 'menus: every item of the § menu takes its own clicks; back and forward'(env, page) {
    await page.click('#menubtn');
    const hits = await page.eval(`(() => [...$('#mainmenu').querySelectorAll('button')].filter((b) => b.getClientRects().length).map((b) => {
      const r = b.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return (h && h.closest('button') || {}).id === b.id ? '' : b.id; }).filter(Boolean))()`);
    eq(hits.join(), '', 'items covered by something else');
    await page.key('Escape');
    eq(await page.eval(`$('#mainmenu').hidden`), true, 'Escape closes the menu');
    eq(await page.eval(`$('#navback').disabled`), true, 'nothing to go back to');
    await page.eval(`window.scrollTo(0, 0); jumpTo(ORDER.filter((x) => x.el && x.el.isConnected).pop().el, 'End')`);
    await sleep(200);
    const far = await page.eval(`scrollY`);
    await page.click('#navback');
    await sleep(200);
    eq(await page.eval(`scrollY < ${far}`), true, 'back');
    await page.click('#navfwd');
    await sleep(200);
    eq(await page.eval(`Math.abs(scrollY - ${far}) < 40`), true, 'forward');
  },

  async 'rendering: \\lstinline, \\qedhere and maths in a theorem title'(env, page) {
    const r = await page.eval(String.raw`(() => {
      const d = document.createElement('div');
      renderTokens(L.tokenize('use \\lstinline|x <$ d| and \\lstinline{y}; \\begin{lemma}[At $r$]x $a\\qedhere$\\end{lemma}'), d, {});
      return { text: d.textContent, bad: d.querySelectorAll('.bad').length, title: d.querySelector('.thmtitle .katex') !== null };
    })()`);
    has(r.text, 'use x <$ d and y', 'verbatim text shown, not its source');
    eq(r.bad, 0, 'qedhere typesets');
    eq(r.title, true, 'the title maths is typeset');
  },

  async 'rendering: a proof\'s optional title is typeset, the reference resolved'(env, page) {
    const r = await page.eval(String.raw`(() => {
      const d = document.createElement('div');
      renderTokens(L.tokenize('\\begin{proof}[Proof of Theorem~\\ref{sec:intro}]Body.\\end{proof}'), d, {});
      const runin = d.querySelector('.chip.runin');
      const ref = runin.querySelector('.chip.ref');
      const end = [...d.querySelectorAll('.chip')].find((c) => c.dataset.src.includes('\\end{proof}'));
      return { text: runin.textContent, hasRef: !!ref, ref: ref && ref.textContent,
        want: labelValue('sec:intro') || '??', raw: runin.dataset.src, end: end.textContent, back: ser(d) };
    })()`);
    eq(r.hasRef, true, 'the \\ref in the proof title is a reference chip');
    eq(r.ref, r.want, 'it shows the number from the .aux');
    has(r.text, 'Proof of Theorem', 'the title reads as text');
    eq(r.text.includes('\\ref'), false, 'no raw \\ref in the shown title');
    eq(r.raw, String.raw`\begin{proof}[Proof of Theorem~\ref{sec:intro}]`, 'the whole \\begin..[..] stays as the chip source');
    eq(r.end, ' ∎', 'the end mark is still there');
    eq(r.back, String.raw`\begin{proof}[Proof of Theorem~\ref{sec:intro}]Body.\end{proof}`, 'the DOM round-trips to the exact source');
    // a proof without a title keeps the plain run-in
    const plain = await page.eval(String.raw`(() => {
      const d = document.createElement('div');
      renderTokens(L.tokenize('\\begin{proof}Body.\\end{proof}'), d, {});
      return d.querySelector('.chip.runin').textContent;
    })()`);
    eq(plain, 'Proof. ', 'no optional title: plain Proof.');
    untouched(env, 'main.tex');
  },

  async 'reader: edits are read as they are now; a redraw does not restart the phrase'(env, page) {
    await fakeSpeech(page);
    await page.select('lazy dog', 'start');
    await page.click('#play');
    has(await page.eval(`__fake.spoken[0]`), 'The quick brown fox', 'first phrase');
    // the next phrase is edited while the first is read
    await page.select('We study', 'start');
    await page.type('Here ');
    eq(await page.eval(`$('#tts-state').textContent`), 'Paused', 'the first letter pauses');
    await page.key('p', { alt: true });
    has(await page.eval(`__fake.spoken[1]`), 'The quick brown fox', 'nothing between is lost');
    await page.eval(`__fake.finish()`);
    has(await page.eval(`__fake.spoken[2]`), 'Here We study', 'the edited text is read');
    // a redraw (a save) while reading: the phrase goes on
    await page.eval(`commit(); render()`);
    eq(await page.eval(`__fake.spoken.length`), 3, 'not read again after a redraw');
    eq(await page.eval(`$('#tts-state').textContent`), 'Reading', 'still reading');
    // paused, the phrase is edited: resume reads it as it is now
    await page.click('#pause');
    await page.select('Here We', 'start');
    await page.type('So ');
    await page.click('#pause');
    has(await page.eval(`__fake.spoken[__fake.spoken.length - 1]`), 'So Here We study', 'resumed with the edit');
    await page.click('#stop');
  },

  // ---- combinations
  async 'a selection across two paragraphs: ( wraps nothing and deletes nothing'(env, page) {
    await selectSpan(page, 'lazy', 'A second');
    await page.key('(', { shift: true });
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'a selection across two paragraphs: $ changes nothing'(env, page) {
    await selectSpan(page, 'lazy', 'A second');
    await page.key('$', { shift: true });
    await page.save();
    untouched(env, 'main.tex', 'sections/body.tex');
    has(await page.pageText(), 'A second paragraph', 'page text');
  },

  async 'a selection across two paragraphs: typing replaces it and joins them'(env, page) {
    await selectSpan(page, 'lazy', 'A second');
    await page.type('x');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.\nWe study $x^2 + y^2$ here.\n\nA second paragraph', 'x paragraph');
  },

  async 'a selection across two paragraphs: Backspace deletes it, undo brings it back'(env, page) {
    await selectSpan(page, 'lazy', 'A second');
    await page.key('Backspace');
    eq(await unsaved(page), 1, 'edited after Backspace');
    await page.key('z', { ctrl: true });
    eq(await unsaved(page), 0, 'edited after undo');
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'a selection across two paragraphs: cut copies both and joins them'(env, page) {
    await selectSpan(page, 'lazy', 'A second');
    const got = await page.copy('cut');
    has(got['text/plain'], 'lazy dog.', 'plain text of the first');
    has(got['text/plain'], 'A second', 'plain text of the second');
    has(got['application/x-paper-editor-latex'], '$x^2 + y^2$', 'LaTeX of the first');
    await page.save();
    onlyChange(env, 'main.tex', 'the lazy dog.\nWe study $x^2 + y^2$ here.\n\nA second paragraph', 'the paragraph');
  },

  async 'a selection from a heading into its text: the heading goes, the rest of the text stays'(env, page) {
    await selectSpan(page, 'Conclusion', 'Final');
    await page.type('x');
    await page.save();
    onlyChange(env, 'main.tex', /\\section\{Conclusion\}[^]*Final words/, 'x words');
  },

  async '$ on a selection in a heading'(env, page) {
    await page.select('Details');
    await page.key('$', { shift: true });
    await page.save();
    onlyChange(env, 'sections/body.tex', '\\subsection{Details}', '\\subsection{$Details$}');
  },

  async 'Enter in a heading or a caption adds no paragraph'(env, page) {
    await page.select('Conclusion', 'end');
    await page.key('Enter');
    await page.select('A caption', 'end');
    await page.key('Enter');
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'typing LaTeX special characters escapes them'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' 100% & #1 a_b {x} ~ ^ \\');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog 100\\% \\& \\#1 a\\_b \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}.');
  },

  async 'pasting several lines into a heading keeps it one line'(env, page) {
    await page.select('Conclusion', 'end');
    await page.paste(' and\n\nmore\r\nlines');
    await page.save();
    onlyChange(env, 'main.tex', '\\section{Conclusion}', '\\section{Conclusion and more lines}');
  },

  async 'pasting rich text with no plain text beside it'(env, page) {
    await page.select('lazy dog', 'end');
    await page.paste('', { 'text/html': '<b>x</b>' });
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog\\textbf{x}.');
  },

  async 'wrap the whole paragraph, and wrap inside emphasis'(env, page) {
    await page.eval(`(() => { const seg = ORDER.find((s) => s.kind === 'para' && s.src.startsWith('Other papers'));
      const r = document.createRange(); r.selectNodeContents(seg.edit); seg.edit.focus(); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.key('[');
    await page.select('lazy dog');
    await page.key('i', { ctrl: true });
    await page.select('lazy');
    await page.key('(', { shift: true });
    await page.save();
    eq(env.read('main.tex'), MAIN.replace('Other papers exist.', '[Other papers exist.]').replace('lazy dog', '\\emph{(lazy) dog}'), 'main.tex');
  },

  async 'wrapping a formula alone, and $ on an existing formula'(env, page) {
    await page.eval(`(() => { const m = document.querySelector('#doc .chip.math'); const r = document.createRange(); r.selectNode(m);
      m.parentElement.focus(); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.key('(', { shift: true });
    await page.key('$', { shift: true });
    await page.save();
    onlyChange(env, 'main.tex', 'We study $x^2 + y^2$ here.', 'We study ($x^2 + y^2$) here.');
  },

  async '$ over text with %, #, & and a lone brace keeps the file valid'(env, page) {
    await page.select('Details', 'end');
    await page.type(' 5%% #1 & {');
    await page.select('Details 5%% #1 & {');
    await page.key('$', { shift: true });
    await page.save();
    onlyChange(env, 'sections/body.tex', '\\subsection{Details}', '\\subsection{$Details 5\\%\\% \\#1 \\& \\{$}');
  },

  async 'quote keys over a selection give TeX quotes'(env, page) {
    await page.select('quick');
    await page.key("'");
    await page.select('lazy');
    await page.key('`');
    await page.save();
    onlyChange(env, 'main.tex', 'The quick brown fox jumps over the lazy dog.', "The `quick' brown fox jumps over the `lazy' dog.");
  },

  async 'Ctrl+P duplicates the selection'(env, page) {
    await page.select('brown');
    await page.key('p', { ctrl: true });
    await page.save();
    onlyChange(env, 'main.tex', 'quick brown fox', 'quick brown brown fox');
  },

  async 'Backspace join, then undo gives the two paragraphs back'(env, page) {
    await page.select('A second', 'start');
    await page.key('Backspace');
    await page.waitFor('editedFiles().length === 1');
    await page.key('z', { ctrl: true });
    await page.waitFor('editedFiles().length === 0', 4000, 'undo');
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'redo is cleared by new typing'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' A');
    await sleep(1300);
    await page.key('z', { ctrl: true });
    await page.waitFor(`!document.querySelector('#doc').innerText.includes('lazy dog A')`);
    await page.select('lazy dog', 'end');
    await page.type(' B');
    await page.key('z', { ctrl: true, shift: true });
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog B.');
  },

  async 'undo after a save and the reload that follows the build'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' A');
    const v = await page.eval('AUXVER');
    await page.save();
    await page.waitFor(`AUXVER > ${v} && DOC.auxver === AUXVER`, 8000, 'the reload');
    await page.key('z', { ctrl: true });
    await page.waitFor('editedFiles().length === 1', 4000, 'undo after reload');
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'the drawer open: an outside change waits, and the drawer keeps its text'(env, page) {
    await page.eval(`document.querySelector('#doc .chip.math').click()`);
    await page.waitFor(visible('#drawer'));
    await page.eval(`$('#drawer-src').value = '$x^9$'`);
    env.write('sections/body.tex', BODY.replace('Detail text', 'Changed outside'));
    await sleep(3000);
    eq(await page.eval(`$('#drawer-src').value`), '$x^9$', 'the drawer text');
    await page.click('#drawer-apply');
    await page.waitFor(`document.querySelector('#doc').innerText.includes('Changed outside')`, 8000, 'the reload after the drawer');
    await page.save();
    onlyChange(env, 'main.tex', '$x^2 + y^2$', '$x^9$');
  },

  async 'Ctrl+S with the drawer open applies the formula, saves and goes back to the text'(env, page) {
    await page.eval(`document.querySelector('#doc .chip.math').click()`);
    await page.waitFor(visible('#drawer'));
    await page.eval(`$('#drawer-src').value = '$x^9$'`);
    await page.save();
    onlyChange(env, 'main.tex', '$x^2 + y^2$', '$x^9$');
    eq(await page.eval(`$('#drawer').hidden`), true, 'the drawer is closed');
    await page.type(' on');
    await page.save();
    onlyChange(env, 'main.tex', '$x^2 + y^2$', '$x^9$ on');
  },

  async 'Ctrl+S in the drawer over the figure window applies the formula, the figure and saves'(env, page) {
    await openTable(env, page, TABLE.replace('foo & 3', 'foo & $k$'));
    await page.click('js:document.querySelector("table.cells td .chip.math")');
    await page.waitFor(visible('#drawer'));
    await page.eval(`$('#drawer-src').value = '$k^7$'`);
    await page.save();
    eq(env.read('main.tex'), withTable(TABLE.replace('foo & 3', 'foo & $k^7$')), 'written in the file');
    eq(await page.eval(`$('#drawer').hidden`), true, 'the drawer is closed');
    eq(await page.eval(`$('#figview').hidden`), false, 'the window stays');
  },

  async 'definition: Ctrl+click on a command in the drawer goes to its \\newcommand, Alt+Left comes back to the formula'(env, page) {
    await page.eval(`[...document.querySelectorAll('#doc .chip.math')].find((c) => c.dataset.src === '$\\\\Adv$').click()`);
    await page.waitFor(visible('#drawer'));
    has(await page.eval(`$('#drawer-hint').textContent`), 'Ctrl+click', 'said');
    await page.eval(`(() => { const t = $('#drawer-src'); t.value = '$\\\\Adv + 1$'; t.setSelectionRange(3, 3); t.dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true })); })()`);
    await page.waitFor(`SRC.on && SRC.name === 'main.tex' && NAV.back.length === 1 && document.activeElement.id === 'srcta'`, 4000, 'the LaTeX view');
    await sleep(150);
    const at = MAIN.indexOf('\\Adv}');
    eq(await page.eval(`$('#srcta').selectionStart`), at, 'the cursor at the definition');
    await page.key('ArrowLeft', { alt: true });
    await page.waitFor(`!SRC.on && !$('#drawer').hidden`, 4000, 'back in the formula');
    eq(await page.eval(`$('#drawer-src').value + $('#drawer-src').selectionStart`), '\\Adv + 13', 'as it was');
    await page.save();
    onlyChange(env, 'sections/body.tex', '$\\Adv$', '$\\Adv + 1$');
    untouched(env, 'main.tex');
  },

  async 'definition: Alt+. in the source view, from one file to another and back; a commented one and a LaTeX command'(env, page) {
    env.write('main.tex', MAIN.replace('\\newcommand{\\Adv}', '% \\newcommand{\\Adv}{old}\n\\newcommand{\\Adv}'));
    await page.waitFor(`FILES['main.tex'].text.includes('{old}')`, 8000, 'the reload');
    await page.eval(`toggleSource(true).then(() => openSourceFile('sections/body.tex'))`);
    await page.waitFor(`SRC.name === 'sections/body.tex'`);
    const at = BODY.indexOf('\\Adv') + 2;
    await page.eval(`$('#srcta').focus(); $('#srcta').setSelectionRange(${at}, ${at})`);
    await page.key('.', { alt: true });
    await page.waitFor(`CARD.box && !CARD.box.hidden`, 4000, 'the card first');
    await page.key('.', { alt: true });
    await page.waitFor(`SRC.name === 'main.tex' && document.activeElement.id === 'srcta'`, 4000, 'the other file');
    await sleep(150);
    eq(await page.eval(`$('#srcta').value.slice(0, $('#srcta').selectionStart).split('\\n').length`), 4, 'not the commented line');
    await page.key('ArrowLeft', { alt: true });
    await page.waitFor(`SRC.name === 'sections/body.tex'`, 4000, 'back');
    await sleep(150);
    eq(await page.eval(`$('#srcta').selectionStart`), at, 'the cursor');
    await page.eval(`$('#srcta').setSelectionRange(3, 3)`);
    await page.key('.', { alt: true });
    await page.waitFor(`$('#toasts').textContent.includes('\\\\section is not defined')`, 4000, 'said');
    eq(await page.eval(`SRC.name`), 'sections/body.tex', 'nothing opens');
  },

  async 'Ctrl+S with a brace left open in the drawer saves the rest and keeps the formula there'(env, page) {
    await typeAt(page, 'lazy dog', ' kept');
    await page.eval(`document.querySelector('#doc .chip.math').click()`);
    await page.waitFor(visible('#drawer'));
    await page.eval(`$('#drawer-src').value = '$x^{9$'`);
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog kept.');
    eq(await page.eval(`$('#drawer').hidden`), false, 'the drawer is still open');
    eq(await page.eval(`$('#drawer-src').value`), '$x^{9$', 'with what was written');
  },

  async 'Ctrl+S in the drawer of a new formula: written, it is saved; empty, it goes'(env, page) {
    await page.select('lazy dog', 'end');
    await page.key('m', { ctrl: true, shift: true });
    await page.waitFor(visible('#drawer'));
    await page.save();
    untouched(env, 'main.tex');
    await page.select('lazy dog', 'end');
    await page.key('m', { ctrl: true });
    await page.waitFor(visible('#drawer'));
    await page.type('z');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog$z$.');
  },

  async 'Ctrl+S with the drawer open and nothing changed there saves the rest and closes it'(env, page) {
    await page.select('lazy dog', 'end');
    await page.type(' kept');
    await page.eval(`document.querySelector('#doc .chip.math').click()`);
    await page.waitFor(visible('#drawer'));
    await page.key('s', { ctrl: true });
    await sleep(200);
    await page.waitFor('!SAVING');
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog kept.');
    eq(await page.eval(`$('#drawer').hidden`), true, 'the drawer is closed');
  },

  async 'a click on a citation opens it; Delete removes it'(env, page) {
    await page.select('lazy dog', 'end');
    await page.command('latex');
    await page.eval(`$('#drawer-src').value = '\\\\cite{GM84}'`);
    await page.click('#drawer-apply');
    await page.save();
    await page.click('#doc .chip.cite');
    await page.waitFor(visible('#drawer'));
    eq(await page.eval(`$('#drawer-src').value`), '\\cite{GM84}', 'drawer source');
    await page.click('#drawer-delete');
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'a code edit survives a structure edit elsewhere'(env, page) {
    await page.eval(`(() => { const ta = ORDER.find((s) => s.kind === 'code').edit; ta.focus(); ta.setSelectionRange(ta.value.indexOf('line') + 4, ta.value.indexOf('line') + 4); })()`);
    await page.type(' two');
    await page.click(headBtn('Related work', 'Delete this heading'));
    await page.save();
    has(env.read('main.tex'), 'code line two', 'the code edit');
    hasNot(env.read('main.tex'), 'Related work', 'the heading');
  },

  async 'typing into a block, Ctrl+Z, typing elsewhere, save: only the second edit'(env, page) {
    await page.select('Detail text', 'end');
    await page.type(' first');
    await sleep(1300);
    await page.key('z', { ctrl: true });
    await page.waitFor('editedFiles().length === 0');
    await page.select('lazy dog', 'end');
    await page.type(' second');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog second.');
    untouched(env, 'sections/body.tex');
  },

  async 'Enter twice, then Backspace twice, gives the paragraph back'(env, page) {
    await page.select('jumps', 'start');
    await page.key('Enter');
    await page.key('Enter');
    await page.key('Backspace');
    await page.key('Backspace');
    await page.save();
    untouched(env, 'main.tex');
  },
});

// ------------------------------------------------------------ saving, hard:
// failures, races, other tabs, odd files, and the history of every save

const historyLog = (env) => {
  const p = path.join(env.state, 'history', 'log.jsonl');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const blob = (env, id) => fs.readFileSync(path.join(env.state, 'history', 'blobs', id), 'utf8');
const tmpLeft = (env) => {
  const out = [];
  const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.editor-|\.tmp$/.test(f)) out.push(p); } };
  walk(env.paper);
  return out;
};
async function typeAt(page, needle, text) { await page.select(needle, 'end'); await page.type(text); }

Object.assign(TESTS, {
  async 'save: every save is in the history, with the text before and after'(env, page) {
    await typeAt(page, 'lazy dog', ' one');
    await page.save();
    await typeAt(page, 'Detail text', ' two');
    await typeAt(page, 'lazy dog one', ' three');
    await page.save();
    const log = historyLog(env);
    eq(log.length, 3, 'history lines (one per file written)');
    eq(blob(env, log[0].before), MAIN, 'before the first save');
    eq(blob(env, log[0].after), MAIN.replace('lazy dog.', 'lazy dog one.'), 'after the first save');
    eq(log[1].batch, log[2].batch, 'files saved together are one entry');
    eq(blob(env, log[2].after) === env.read(log[2].name), true, 'the last version is the file on disk');
    has(fs.readFileSync(path.join(env.state, '.gitignore'), 'utf8'), 'history/', 'the history is not tracked by git');
  },

  async 'History UI: delete selected and clear all without touching the manuscript'(env, page) {
    await typeAt(page, 'lazy dog', ' one');
    await page.save();
    await typeAt(page, 'lazy dog one', ' two');
    await page.save();
    const paperBefore = env.read('main.tex');
    await page.click('#historybtn');
    await page.waitFor(`document.querySelectorAll('#history-list .hist-item').length === 2`);
    await page.click('#history-list .hist-item:last-child');
    await page.click('#history-delete');
    await page.waitFor(`document.querySelectorAll('#history-list .hist-item').length === 1`);
    eq(historyLog(env).length, 1, 'one snapshot remains');
    await page.click('#history-clear');
    await page.waitFor(`document.querySelectorAll('#history-list .hist-item').length === 0`);
    eq(historyLog(env).length, 0, 'all snapshots removed');
    eq(env.read('main.tex'), paperBefore, 'paper content was not affected');
    await page.click('#history-close');
  },

  async 'History dialog: shows the saves, restores before a save, and that save is recorded too'(env, page) {
    await typeAt(page, 'lazy dog', ' one');
    await page.save();
    await typeAt(page, 'lazy dog one', ' two');
    await page.save();
    await page.click('#historybtn');
    await page.waitFor(`document.querySelectorAll('#history-list .hist-item').length === 2`, 4000, 'two saves listed');
    await page.click('#history-list .hist-item:last-child');            // the older save
    await page.waitFor(`document.querySelector('#history-detail pre.hist-diff .ins')`, 4000, 'its diff');
    has(await page.eval(`$('#history-detail').textContent`), 'lazy dog one.', 'the diff shows the change');
    eq(await page.eval(`[...document.querySelectorAll('#history-detail .ins, #history-detail .del')].map((e) => e.className + e.textContent).join('|')`), 'ins one', 'the word, not the line');
    await page.click(`js:[...document.querySelectorAll('#history-detail button')].find((b) => b.textContent.includes('before'))`);
    await page.waitFor(`$('#historybox').hidden`);
    eq(await page.eval(`editedFiles().join()`), 'main.tex', 'restored as an unsaved edit');
    eq(env.read('main.tex'), MAIN.replace('lazy dog.', 'lazy dog one two.'), 'nothing written by restoring');
    await page.save();
    eq(env.read('main.tex'), MAIN, 'saved: the original is back');
    eq(historyLog(env).length, 3, 'the restore is in the history too');
    // and undoing the restore brings the newer text back
    await page.key('z', { ctrl: true });
    await page.save();
    eq(env.read('main.tex'), MAIN.replace('lazy dog.', 'lazy dog one two.'), 'undo of the restore');
  },

  async 'History: restoring a save of several files restores them all'(env, page) {
    await typeAt(page, 'lazy dog', ' A');
    await typeAt(page, 'Detail text', ' B');
    await page.save();
    await page.click('#historybtn');
    await page.waitFor(`document.querySelectorAll('#history-list .hist-item').length === 1`);
    await page.click('#history-list .hist-item');
    await page.click(`js:[...document.querySelectorAll('#history-detail button')].find((b) => b.textContent.includes('before'))`);
    // (the text of then is fetched first)
    await page.waitFor(`$('#historybox').hidden`, 8000, 'restored');
    await page.save();
    untouched(env, 'main.tex', 'sections/body.tex');
  },

  async 'History: restoring over unsaved edits asks, and No keeps them'(env, page) {
    await typeAt(page, 'lazy dog', ' saved');
    await page.save();
    await typeAt(page, 'lazy dog saved', ' unsaved');
    await page.click('#historybtn');
    await page.waitFor(`document.querySelectorAll('#history-list .hist-item').length === 1`);
    await page.click('#history-list .hist-item');
    page.dialogAnswer = false;
    await page.click(`js:[...document.querySelectorAll('#history-detail button')].find((b) => b.textContent.includes('before'))`);
    // (the text of then is fetched first)
    for (let k = 0; k < 160 && !page.dialogs.length; k++) await sleep(50);
    page.dialogAnswer = true;
    has(page.dialogs.join('\n'), 'edits that are not saved', 'the question');
    has(await page.pageText(), 'lazy dog saved unsaved', 'the edits are kept');
  },

  async 'History survives a restart of the editor'(env, page) {
    await typeAt(page, 'lazy dog', ' one');
    await page.save();
    await env.stopServer();
    await env.startServer();
    const page2 = await env.openPage(CHROME);
    await page2.click('#historybtn');
    await page2.waitFor(`document.querySelectorAll('#history-list .hist-item').length === 1`, 4000, 'the save after a restart');
  },

  async 'Overwrite keeps the version it overwrote in the history'(env, page) {
    await typeAt(page, 'Detail text', ' mine');
    await page.eval(`lastTyping = 0`);
    const theirs = BODY.replace('Detail text', 'Theirs');
    env.write('sections/body.tex', theirs);
    await page.clash();
    await page.click('#external-overwrite');
    await page.waitFor(`!SAVING && editedFiles().length === 0`);
    const log = historyLog(env);
    eq(blob(env, log[log.length - 1].before), theirs, 'the other version is recoverable');
  },

  async 'a save the server refuses (500) keeps the edits, and the next save works'(env, page) {
    await typeAt(page, 'lazy dog', ' kept');
    await page.interceptSaves('fail');
    await page.save();
    await page.waitFor(`!$('#banner').hidden`, 5000, 'the error banner');
    has(await page.banner(), 'disk on fire', 'the error is shown');
    eq(await page.eval(`editedFiles().join()`), 'main.tex', 'still edited');
    untouched(env, 'main.tex');
    await page.interceptSaves(null);
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog kept.');
    eq(await page.eval(`$('#external').hidden`), true, 'no conflict');
  },

  async 'a save whose connection drops keeps the edits'(env, page) {
    await typeAt(page, 'lazy dog', ' kept');
    await page.interceptSaves('drop');
    await page.save();
    has(await page.banner(), 'still here', 'the error is shown');
    eq(await page.eval(`editedFiles().join()`), 'main.tex', 'still edited');
    await page.interceptSaves(null);
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog kept.');
  },

  async 'the editor server down: save fails safely, and works when it is back'(env, page) {
    await typeAt(page, 'lazy dog', ' offline');
    await env.stopServer();
    await page.save();
    has(await page.banner(), 'still here', 'the error');
    eq(await page.eval(`editedFiles().length`), 1, 'still edited');
    await env.startServer();
    await sleep(2500);       // a poll on the server that came back
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog offline.');
    eq(await page.eval(`$('#external').hidden`), true, 'no conflict');
    hasNot(await page.banner(), 'failed', 'the old failure is not shown after the save worked');
  },

  async 'typing while a save is on its way: the typing stays an edit and the next save writes it'(env, page) {
    await typeAt(page, 'lazy dog', ' first');
    await page.interceptSaves('hold');
    await page.key('s', { ctrl: true });
    await page.waitFor(`SAVING`);
    await typeAt(page, 'lazy dog first', ' second');
    await typeAt(page, 'Detail text', ' third');
    await page.interceptSaves(null);         // releases the save
    await page.waitFor('!SAVING');
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog first.');
    has(await page.pageText(), 'lazy dog first second', 'the typing during the save');
    eq(await page.eval(`editedFiles().sort().join()`), 'main.tex,sections/body.tex', 'still edited');
    await page.save();
    eq(env.read('main.tex'), MAIN.replace('lazy dog.', 'lazy dog first second.'), 'main.tex');
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text third');
  },

  async 'Enter (a re-render after saving) while a save is on its way keeps everything'(env, page) {
    await page.select('jumps', 'start');
    await page.key('Enter');
    await page.interceptSaves('hold');
    await page.key('s', { ctrl: true });
    await page.waitFor(`SAVING`);
    await typeAt(page, 'lazy dog', ' during');
    await page.interceptSaves(null);
    await page.waitFor('!SAVING');
    has(await page.pageText(), 'lazy dog during', 'typing during the save survives the re-render');
    await page.save();
    eq(env.read('main.tex'), MAIN.replace('fox jumps', 'fox \n\njumps').replace('lazy dog.', 'lazy dog during.'), 'main.tex');
  },

  async 'Ctrl+S three times while a save is on its way: one more save, no conflict'(env, page) {
    await typeAt(page, 'lazy dog', ' a');
    await page.interceptSaves('hold');
    await page.key('s', { ctrl: true });
    await page.waitFor(`SAVING`);
    await typeAt(page, 'lazy dog a', ' b');
    for (let i = 0; i < 3; i++) await page.key('s', { ctrl: true });
    await page.interceptSaves(null);
    await sleep(300);
    // the follow-up save is held too until interception is off: release again
    await page.release();
    await page.waitFor('!SAVING', 8000);
    eq(env.read('main.tex'), MAIN.replace('lazy dog.', 'lazy dog a b.'), 'main.tex');
    eq(await page.eval(`$('#external').hidden`), true, 'no conflict');
    eq(historyLog(env).length, 2, 'two saves');
  },

  async 'a file deleted on disk: saving says so, and Write it again writes it'(env, page) {
    await typeAt(page, 'Detail text', ' rescued');
    fs.unlinkSync(path.join(env.paper, 'sections/body.tex'));
    await page.save();
    await page.eval(`[...document.querySelectorAll('#banner button')].find((b) => b.textContent.trim() === 'Write it again').click()`);
    await page.waitFor(`!SAVING && editedFiles().length === 0`, 8000, 'the save');
    eq(env.read('sections/body.tex'), BODY.replace('Detail text', 'Detail text rescued'), 'the file is back, with the edit');
  },

  async 'a folder that cannot be written: the save fails, the edits stay, nothing is left behind'(env, page) {
    if (process.getuid && process.getuid() === 0) return;       // root writes anywhere
    await typeAt(page, 'lazy dog', ' blocked');
    fs.chmodSync(env.paper, 0o555);
    await page.save();
    fs.chmodSync(env.paper, 0o755);
    has(await page.banner(), 'main.tex', 'the error names the file');
    untouched(env, 'main.tex');
    eq(tmpLeft(env).join(), '', 'temporary files');
    eq(await page.eval(`editedFiles().length`), 1, 'still edited');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog blocked.');
  },

  async 'CRLF line endings, a byte-order mark, tabs and no final newline survive an edit'(env, page) {
    const odd = '﻿\\section{Body}\\label{sec:body}\r\nBody\ttext with a formula $\\Adv$ and more words.\r\n\r\n\\subsection{Details}\r\nDetail text lives here.';
    env.write('sections/body.tex', odd);
    await page.waitFor(`document.querySelector('#doc').innerText.includes('Body\\ttext')`, 8000, 'the reload');
    await typeAt(page, 'Detail text', ' edited');
    await page.save();
    eq(env.read('sections/body.tex'), odd.replace('Detail text', 'Detail text edited'), 'byte for byte, but the edit');
  },

  async 'two tabs editing the same file: the second save asks instead of overwriting'(env, page) {
    const other = await env.openPage(CHROME);
    await typeAt(page, 'Detail text', ' from A');
    await typeAt(other, 'Detail text', ' from B');
    await page.save();
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text from A');
    await other.save();
    await other.clash();
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text from A');
    await other.click('#external-overwrite');
    await other.waitFor(`!SAVING && editedFiles().length === 0`);
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text from B');
    const log = historyLog(env);
    eq(blob(env, log[log.length - 1].before), BODY.replace('Detail text', 'Detail text from A'), "A's version is in the history");
  },

  async 'two tabs editing different files: both saves land'(env, page) {
    const other = await env.openPage(CHROME);
    await typeAt(page, 'lazy dog', ' A');
    await typeAt(other, 'Detail text', ' B');
    await page.save();
    await other.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog A.');
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text B');
    eq(await other.eval(`$('#external').hidden`), true, 'no conflict in B');
    await other.waitFor(`document.querySelector('#doc').innerText.includes('lazy dog A')`, 8000, "B sees A's save");
  },

  async 'leaving the page with unsaved edits asks first; with none, it does not'(env, page) {
    page.dialogAnswer = false;
    await typeAt(page, 'lazy dog', ' unsaved');
    await page.waitFor('editedFiles().length === 1');
    await page.send('Page.navigate', { url: 'about:blank' }).catch(() => {});
    await sleep(500);
    has(await page.eval(`location.href`), '127.0.0.1', 'still on the editor');
    await page.save();
    page.dialogAnswer = true;
    const before = page.dialogs.length;
    await page.send('Page.navigate', { url: 'about:blank' });
    await sleep(500);
    eq(page.dialogs.length, before, 'no question once saved');
  },

  async 'after saving, a fresh page shows the saved text and reads every block back exactly'(env, page) {
    await typeAt(page, 'lazy dog', ' $x$ and 50%');
    await page.select('brown'); await page.key('$', { shift: true });
    await page.select('Conclusion', 'end'); await page.type('s');
    await page.save();
    const fresh = await env.openPage(CHROME);
    eq(await fresh.eval(`editedFiles().length`), 0, 'nothing edited on a fresh page');
    eq(await fresh.eval(`ORDER.filter((s) => s.edit && segSource(s, []) !== s.src).length`), 0, 'blocks that do not read back');
    // (the figure's picture reaches each page when it is typeset: compare once both have settled)
    for (let i = 0; i < 100 && await fresh.pageText() !== await page.pageText(); i++) await sleep(100);
    eq(await fresh.pageText(), await page.pageText(), 'the same page');
  },

  async 'Ctrl+S from the find bar, the palette and the drawer saves'(env, page) {
    await typeAt(page, 'lazy dog', ' 1');
    await page.key('f', { ctrl: true });
    await page.key('s', { ctrl: true });
    await sleep(150); await page.waitFor('!SAVING');
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog 1.');
    await page.key('Escape');
    await typeAt(page, 'lazy dog 1', '2');
    await page.key('c', { ctrl: true, alt: true });
    await page.waitFor(visible('#palette'));
    await page.key('s', { ctrl: true });
    await sleep(150); await page.waitFor('!SAVING');
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog 12.');
    await page.key('Escape');
    await typeAt(page, 'lazy dog 12', '3');
    await page.eval(`document.querySelector('#doc .chip.math').click()`);
    await page.waitFor(visible('#drawer'));
    await page.key('s', { ctrl: true });
    await sleep(150); await page.waitFor('!SAVING');
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog 123.');
  },

  async 'undo back to the saved text: nothing to save, nothing in the history'(env, page) {
    await typeAt(page, 'lazy dog', ' oops');
    await page.waitFor('editedFiles().length === 1');
    await page.key('z', { ctrl: true });
    await page.waitFor('editedFiles().length === 0');
    await page.save();
    untouched(env, 'main.tex');
    eq(historyLog(env).length, 0, 'history');
  },

  async 'citation search: slow broad queries never hide the results of the last one'(env, page) {
    // a big bibliography: every short query matches thousands of entries
    let big = BIB;
    for (let i = 0; i < 20000; i++) big += `@misc{K${i},\n  author = {Alice Author${i % 97} and Bob}, title = {A study of thing ${i}}, year = {${1990 + (i % 30)}},\n}\n`;
    env.write('refs.bib', big);
    await page.select('lazy dog', 'end');
    await page.key('c', { ctrl: true, alt: true });
    await page.waitFor(visible('#palette'));
    // type it as a person: a keystroke at a time, with typos fixed
    for (const c of 'gpldw') { await page.key(c); await sleep(40); }
    for (let i = 0; i < 4; i++) { await page.key('Backspace'); await sleep(40); }
    for (const c of 'oldwasser') { await page.key(c); await sleep(40); }
    await page.waitFor(`PAL.items.length === 1 && PAL.items[0].key === 'GM84'`, 6000, 'the result for the last query');
    await page.eval(`$('#pal-q').select()`);
    for (const c of 'a') await page.key(c);
    await page.waitFor(`PAL.items.length > 10`, 6000, 'results for a broad query');
    await page.eval(`$('#pal-q').select()`);
    for (const c of 'zzzz') await page.key(c);
    await page.waitFor(`PAL.items.length === 0 && /Nothing/.test($('#pal-list').textContent)`, 6000, 'no results, said so');
    for (let i = 0; i < 4; i++) await page.key('Backspace');
    for (const c of 'micali') await page.key(c);
    await page.waitFor(`PAL.items.length === 1`, 6000, 'results again after nothing was found');
    await page.key('Enter');
    await page.save();
    onlyChange(env, 'main.tex', 'lazy dog.', 'lazy dog~\\cite{GM84}.');
  },
});

// ------------------------------------------------------------ save torture:
// random sequences of real actions (seeded, so a failure replays), with the
// invariants of saving checked after every save.
//   E2E_SEEDS=1,2,3 E2E_OPS=60 node tests/e2e.js torture

function rng(seed) {
  let x = seed >>> 0 || 1;
  const next = () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  return { f: next, int: (n) => Math.floor(next() * n), pick: (a) => a[Math.floor(next() * a.length)] };
}

// unescaped braces balance and dollars pair up, outside comments and code
function balanced(text) {
  const t = text.replace(/\\begin\{lstlisting\}[^]*?\\end\{lstlisting\}/g, '')
    .replace(/\\\\/g, '').replace(/\\[{}$%]/g, '').replace(/%.*$/gm, '');
  let depth = 0;
  for (const c of t) { if (c === '{') depth++; if (c === '}') depth--; if (depth < 0) return 'a } closes nothing'; }
  if (depth) return `${depth} unclosed {`;
  const dollars = (t.replace(/\$\$/g, '').match(/\$/g) || []).length;
  return dollars % 2 ? 'an odd number of $' : null;
}

async function tortureRun(env, page, seed, ops) {
  const R = rng(seed);
  const trace = [];
  const external = [];      // [time, file] of every outside write
  const say = (s) => { trace.push(s); };
  const files = ['main.tex', 'sections/body.tex'];
  const words = ['alpha', 'x', 'β', '50%', 'a_b', '{c}', '~', 'R&D', '#1', '\\', 'q^2', '“quoted”', '—', 'the', ' ', '  '];
  const pastes = ['$a_1 + b$', ' and $$c$$ ', '\\(d\\)', 'plain 5$ text', 'two\nlines', '$\\alpha$ then $\\beta$', '%', ''];
  // a random caret (or selection of `len`) in a random editable text node
  const place = async (len = 0) => page.eval(`(() => {
    const nodes = [];
    for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) {
      const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let t;
      while ((t = w.nextNode())) if (!t.parentElement.closest('.chip') && t.data.length) nodes.push([ed, t]);
    }
    if (!nodes.length) return false;
    const [ed, t] = nodes[Math.floor(${R.f()} * nodes.length)];
    const a = Math.floor(${R.f()} * (t.data.length + 1));
    const b = Math.min(t.data.length, a + ${len});
    ed.focus();
    const r = document.createRange(); r.setStart(t, a); r.setEnd(t, b);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    return true;
  })()`);
  const settleDialogs = async () => {
    if (!(await page.eval(`$('#external').hidden`))) {
      const b = R.pick(['#external-reload', '#external-overwrite', '#external-later', '#external-backup']);
      say('dialog ' + b);
      await page.click(b);
      await sleep(150);
      await page.waitFor('!SAVING', 8000);
    }
    for (const box of ['#drawer', '#palette', '#menu', '#figview', '#historybox']) {
      if (!(await page.eval(`$('${box}').hidden`))) await page.key('Escape');
    }
    if (await page.eval(`DIFF.on`)) await page.click('#diffbtn');
  };
  const check = async (when) => {
    await page.waitFor('!SAVING', 8000);
    const st = await page.eval(`JSON.stringify(Object.fromEntries(Object.entries(FILES).map(([n, f]) => [n, { disk: f.disk, base: f.base, pending: !!(PENDING_EXTERNAL || []).find((p) => p[0] === n), ignored: n in IGNORED_EXTERNAL }])))`);
    for (const [n, f] of Object.entries(JSON.parse(st))) {
      if (!fs.existsSync(path.join(env.paper, n))) continue;
      const disk = env.read(n);
      const bad = balanced(disk);
      if (bad) throw new Error(`${when}: ${n} on disk: ${bad}\n${disk}`);
      const sha = require('crypto').createHash('sha1').update(disk).digest('hex');
      // what the page believes is on disk is on disk (unless it knows otherwise)
      if (f.base === sha && f.disk !== disk) throw new Error(`${when}: ${n}: the page's copy of the disk is wrong`);
      if (f.base !== sha && !f.pending && !f.ignored && !external.some(([, e]) => e === n)) {
        throw new Error(`${when}: ${n} on disk is not what the page saved, and no one else wrote it`);
      }
    }
    // the history has no gap: each save starts from the text the one before wrote
    const log = historyLog(env);
    const last = {};
    for (const e of log) {
      if (last[e.name] && last[e.name].after !== e.before && !external.some(([t, n]) => n === e.name && t > last[e.name].t * 1000 - 1000)) {
        throw new Error(`${when}: history gap in ${e.name}: a save started from a text no save wrote`);
      }
      last[e.name] = e;
    }
    if (page.errors.length) throw new Error(`${when}: script errors: ${page.errors.join('\n')}`);
  };

  for (let i = 0; i < ops; i++) {
    const op = R.pick(['type', 'type', 'type', 'enter', 'backspace', 'delete', 'wrap', 'format', 'paste', 'undo', 'redo',
      'save', 'save', 'plus', 'move', 'external', 'diff', 'dollar', 'join']);
    say(`${i} ${op}`);
    try {
      if (op === 'type') { if (await place()) await page.type(R.pick(words)); }
      else if (op === 'enter') { if (await place()) await page.key('Enter'); }
      else if (op === 'backspace' || op === 'delete') { if (await place()) for (let k = R.int(3) + 1; k; k--) await page.key(op === 'delete' ? 'Delete' : 'Backspace'); }
      else if (op === 'wrap') { if (await place(R.int(8) + 1)) await page.key(R.pick(['(', ')', '[', '{', '}', '"', "'"]), { shift: true }); }
      else if (op === 'dollar') { if (await place(R.int(6) + 1)) await page.key('$', { shift: true }); }
      else if (op === 'format') { if (await place(R.int(8))) await page.key(R.pick(['b', 'i']), { ctrl: true }); }
      else if (op === 'paste') { if (await place(R.int(3))) await page.paste(R.pick(pastes)); }
      else if (op === 'undo') await page.key('z', { ctrl: true });
      else if (op === 'redo') await page.key('z', { ctrl: true, shift: true });
      else if (op === 'join') {
        await page.eval(`(() => { const ps = ORDER.filter((s) => s.kind === 'para' && s.edit && !s.edit.classList.contains('quiet'));
          const s = ps[Math.floor(${R.f()} * ps.length)]; const r = document.createRange(); r.selectNodeContents(s.edit); r.collapse(true);
          s.edit.focus(); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
        await page.key('Backspace');
      } else if (op === 'plus') {
        const n = await page.eval(`ORDER.filter((s) => s.kind === 'para' && s.el).length`);
        const k = R.int(n);
        await page.click(`js:ORDER.filter((s) => s.kind === 'para' && s.el)[${k}].el.querySelector('.tools button')`);
        await page.click(menuItem(R.pick(['Paragraph', 'Section heading', 'Displayed maths'])));
        await page.type(R.pick(['New text.', 'Heading', 'x']));
      } else if (op === 'move') {
        const n = await page.eval(`ORDER.filter((s) => s.kind === 'heading' && s.el).length`);
        if (n) await page.click(`js:ORDER.filter((s) => s.kind === 'heading' && s.el)[${R.int(n)}].el.querySelector('button[title^="${R.pick(['Move this section up', 'Move this section down'])}"]')`);
      } else if (op === 'external') {
        const n = R.pick(files);
        if (fs.existsSync(path.join(env.paper, n))) {
          env.write(n, env.read(n) + `% outside ${i}\n`);
          external.push([Date.now(), n]);
          await page.eval(`lastTyping = 0`);
          await sleep(2300);       // a poll
        }
      } else if (op === 'diff') {
        await page.click('#diffbtn');
        await sleep(200);
        if (R.f() < 0.5) await page.key('s', { ctrl: true });
        await sleep(100);
      } else if (op === 'save') {
        await page.save();
        await settleDialogs();
        await check(`after op ${i}`);
      }
      await settleDialogs();
    } catch (e) {
      e.message = `seed ${seed}, op ${i} (${op}): ${e.message}\n     trace: ${trace.slice(-12).join(' | ')}`;
      throw e;
    }
  }
  // the end: save everything (mine wins), then a fresh tab must show the same page
  await page.save();
  await settleDialogs();
  if (await page.eval(`editedFiles().length`)) { await page.save(); await settleDialogs(); }
  await check('at the end');
  await sleep(2500);
  if (!(await page.eval(`editedFiles().length`)) && (await page.eval(`$('#external').hidden`))) {
    const fresh = await env.openPage(CHROME);
    eq(await fresh.eval(`ORDER.filter((s) => s.edit && segSource(s, []) !== s.src).length`), 0, `seed ${seed}: blocks that do not read back`);
    // the text of every block (not the figure images, which a newer tab may have)
    // (innerText is empty for a block off screen, which is not laid out: lay out all of them first)
    for (const p of [fresh, page]) await p.eval(`(() => { const st = document.createElement('style'); st.textContent = '.page, .seg > * { content-visibility: visible !important; contain: none !important; }'; document.head.append(st); return document.body.offsetHeight; })()`);
    const texts = `[...document.querySelectorAll('#doc [contenteditable=true], #doc textarea')].map((e) => (e.value !== undefined ? e.value : e.innerText).replace(/\\s+/g, ' ').trim()).join('\\n')`;
    eq(await fresh.eval(texts), await page.eval(texts), `seed ${seed}: a fresh tab shows the same page\n${files.map((n) => fs.existsSync(path.join(env.paper, n)) ? '--- ' + n + '\n' + env.read(n) : '').join('\n')}`);
  }
}

Object.assign(TESTS, {
  async 'word diff: a rewritten sentence is one change, not alternating words'(env, page) {
    const runs = (a, b) => page.eval(`JSON.stringify(wordDiffRuns(${JSON.stringify(a)}, ${JSON.stringify(b)}).map((r) => r.eq ? '=' + r.b.map((u) => u.tok.s || '').join('') : '-' + r.a.map((u) => u.tok.s || '').join('') + '+' + r.b.map((u) => u.tok.s || '').join('')))`).then(JSON.parse);
    eq(JSON.stringify(await runs('The quick brown fox jumps.', 'The quick red fox jumps.')), JSON.stringify(['=The quick ', '-brown+red', '= fox jumps.']), 'one word');
    const r = await runs('Theorem 10 is the separation at one length and two steps relate it to the definition.',
      'The reduction accesses the finder only through the adversary, which submits only tagged copies of the circuits.');
    eq(r.filter((x) => x[0] === '-').length, 1, `a rewritten sentence is a single change: ${JSON.stringify(r)}`);
    eq(await page.eval(`diffSimilarity('the quick brown fox jumps over the dog', 'the quick red fox jumps over the dog') > 0.8`), true, 'a small edit is alike');
    eq(await page.eval(`diffSimilarity('Theorem 10 is the separation at one length', 'The reduction accesses the finder only through it') < 0.5`), true, 'a rewrite is not alike');
  },

  async 'peek: hovering the change bar of an edited block shows the change, and Revert takes it back'(env, page) {
    await page.select('brown'); await page.type('red'); await sleep(600);
    const at = await page.eval(`(() => { const s = ORDER.find((x) => x.el && x.el.classList.contains('edited')); const b = s.el.getBoundingClientRect(); return { x: b.left - 7, y: b.top + 8 }; })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await sleep(300);
    eq(await page.eval(`!!document.getElementById('peek') && !$('#peek').hidden`), false, 'not open after a short pass');
    await page.waitFor(`document.getElementById('peek') && !$('#peek').hidden`, 3000, 'the peek after resting');
    eq(await page.eval(`[...$('#peek').querySelectorAll('.d-del')].map((e) => e.textContent).join()`), 'brown', 'deleted word');
    eq(await page.eval(`[...$('#peek').querySelectorAll('.d-ins')].map((e) => e.textContent).join()`), 'red', 'inserted word');
    await page.click('js:$("#peek button")');
    await sleep(200);
    eq(await dirty(page), 0, 'nothing edited after revert');
    await page.key('z', { ctrl: true }); await sleep(200);
    eq(await dirty(page), 1, 'undo brings the edit back');
  },
  async 'find: replace one and replace all say what they did, and undo'(env, page) {
    await page.key('h', { ctrl: true }); await sleep(150);
    await page.type('paper');
    await page.eval(`$('#find-r').focus()`); await page.type('essay');
    await page.click('#find-one'); await sleep(200);
    has(await page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.textContent).join('|')`), 'Replaced 1', 'toast after one');
    await page.click('#find-all'); await sleep(200);
    has(await page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.textContent).join('|')`), 'Replaced', 'toast after all');
    await page.save();
    hasNot(env.read('main.tex'), 'paper', 'every match replaced');
    has(env.read('main.tex'), 'Final words of the essay.', 'replacement written');
  },
});

Object.assign(TESTS, {
  async 'game editor: underlined title, paper numbering, undo in a line, Done previews the game'(env, page) {
    await page.click("js:ORDER.find((s) => s.kind === 'figure').el.querySelector('div.small, img')", { count: 2 });
    await page.waitFor(visible('#figview'));
    const src = ['\\begin{figure}', '\\begin{algorithmic}[1]', '\\Statex \\underline{$G_0$}', '\\State $x \\gets 1$',
      '\\If{$x = 0$}', '  \\State \\Return $1$', '\\EndIf', '\\end{algorithmic}', '\\caption{A caption here.}\\label{fig:one}', '\\end{figure}'].join('\n');
    await page.eval('(() => { const src = ' + JSON.stringify(src) + '; FV.src = src; FV.orig = src; FV.games = parseGames(src); FV.tables = L.parseTabulars(src); showFigTab("games"); })()');
    eq(await page.eval(`!!document.querySelector('#fv-body .gline .chip.uline .chip.math')`), true, 'the title is underlined maths, not raw LaTeX');
    eq(await page.eval(`[...document.querySelectorAll('#fv-body .gline .gno')].map((n) => n.textContent).join(',')`), ',1,2,3,4', 'numbered as in the paper');
    // a click on a formula edits it in place, where it was clicked; Ctrl+Z takes the typing back
    await page.click(`js:[...gameRowOf(0, 2).querySelectorAll('.katex-html span')].find((x) => !x.children.length && x.textContent === '1')`);
    eq(await page.eval(`$('#drawer').hidden`), true, 'no formula drawer');
    await page.key('End'); await page.key('ArrowLeft');
    await page.typeKeys('+y');
    has(await page.eval('figureWithEdits()'), '\\State $x \\gets 1+y$', 'typed in the formula');
    await page.key('z', { ctrl: true });
    eq(await page.eval('figureWithEdits()'), src, 'undone');
    eq(await page.eval('FV.at.ta.value'), '$x \\gets 1$', 'the cursor stays in the line');
    // add a line, undo: the line goes; redo brings it back
    await page.key('Enter');
    const n = await page.eval(`document.querySelectorAll('#fv-body .gline').length`);
    await page.click('#fv-undo'); await sleep(50);
    eq(await page.eval(`document.querySelectorAll('#fv-body .gline').length`), n - 1, 'undo');
    await page.click('#fv-redo'); await sleep(50);
    eq(await page.eval(`document.querySelectorAll('#fv-body .gline').length`), n, 'redo');
    await page.click('#fv-apply');
    await page.waitFor(`$('#figview').hidden`);
    const fig = `ORDER.find((s) => s.kind === 'figure').el`;
    eq(await page.eval(`!!${fig}.querySelector('.game-preview')`), true, 'the paper previews the edited game');
    eq(await page.eval(`${fig}.querySelectorAll('.game-preview .gline').length`), n, 'every line but the blank ones');
  },

  async 'table cells: Ctrl+Z keeps the cursor in the cell'(env, page) {
    await page.click("js:ORDER.find((s) => s.kind === 'figure').el.querySelector('div.small, img')", { count: 2 });
    await page.waitFor(visible('#figview'));
    const src = ['\\begin{table}', '\\begin{tabular}{lc}', 'Setting & Bound \\\\', 'Both & maybe \\\\', '\\end{tabular}', '\\end{table}'].join('\n');
    await page.eval('(() => { const src = ' + JSON.stringify(src) + '; FV.src = src; FV.orig = src; FV.games = []; FV.tables = L.parseTabulars(src); showFigTab("cells"); })()');
    await page.click(`js:document.querySelectorAll('#fv-body td[contenteditable=true]')[3]`);
    await page.type('X'); await sleep(50);
    await page.key('z', { ctrl: true }); await sleep(50);
    eq(await page.eval(`document.querySelectorAll('#fv-body td[contenteditable=true]')[3].textContent`), 'maybe', 'undone');
    eq(await page.eval(`document.activeElement === document.querySelectorAll('#fv-body td[contenteditable=true]')[3]`), true, 'the cursor stays in the cell');
  },

  async 'displayed equation: the cursor is on the empty line, the preview keeps its height'(env, page) {
    await page.select('lazy dog', 'end');
    await page.key('m', { ctrl: true, shift: true });
    await page.waitFor(visible('#drawer'));
    await page.type('\\frac{a}{b}'); await sleep(50);
    eq(await page.eval(`$('#drawer-src').value`), '\\frac{a}{b}', 'only the formula itself');
    const h = await page.eval(`$('#drawer-preview').getBoundingClientRect().height`);
    await page.key('Backspace'); await page.key('Backspace'); await page.key('Backspace'); await sleep(50);
    eq(await page.eval(`$('#drawer-preview').getBoundingClientRect().height`), h, 'the preview does not shrink');
    await page.key('Escape');
  },

  async 'Ctrl+click a reference goes to its label, Alt+Left comes back'(env, page) {
    env.write('main.tex', MAIN.replace('Final words of the paper.', 'Final words, see \\cref{sec:body}.'));
    await page.send('Page.reload');
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && document.querySelector('#doc .chip.ref')`, 15000, 'reload');
    await page.eval(`scrollTo(0, document.body.scrollHeight)`);
    await page.click(`js:document.querySelector('#doc .chip.ref')`, { ctrl: true });
    await sleep(100);
    eq(await page.eval(`$('#drawer').hidden`), true, 'no editor opened');
    const body = await page.eval(`(() => { const r = ORDER.find((s) => s.src.includes('\\\\label{sec:body}')).el.getBoundingClientRect(); return r.top > 0 && r.top < innerHeight; })()`);
    eq(body, true, 'the labelled heading is on screen');
    const mid = await page.eval(`scrollY`);
    const before2 = await page.eval(`NAV.back[0].y`);   // (the click scrolls the reference into view first)
    await page.key('ArrowLeft', { alt: true }); await sleep(800);
    const now = await page.eval(`scrollY`);
    eq(Math.abs(now - before2) < 5, true, `back where it was (${before2} -> ${mid} -> ${now})`);
  },

  async 'saving far down the page keeps the place'(env, page) {
    await page.eval(`document.documentElement.style.setProperty('--doc-size', '30px')`);
    const seg = `ORDER.find((s) => s.src.includes('Final words'))`;
    await page.eval(`${seg}.el.scrollIntoView({ block: 'start' }); scrollBy(0, -200)`);
    await page.select('Final words', 'end'); await page.type(' more');
    const top = await page.eval(`${seg}.el.getBoundingClientRect().top`);
    await page.save(); await sleep(2500);       // the build and the reload after it
    const after = await page.eval(`${seg}.el.getBoundingClientRect().top`);
    eq(Math.abs(after - top) < 4, true, `the block stays put (${top} -> ${after})`);
  },

  async 'text size changes the paper, not the toolbar'(env, page) {
    const ui = await page.eval(`getComputedStyle($('#save')).fontSize`);
    const p = `getComputedStyle(ORDER.find((s) => s.kind === 'para').edit).fontSize`;
    const t0 = await page.eval(p);
    await page.click('#textbigger'); await page.click('#textbigger');
    eq(await page.eval(`getComputedStyle($('#save')).fontSize`), ui, 'toolbar unchanged');
    eq(parseFloat(await page.eval(p)) > parseFloat(t0), true, 'paper text larger');
    await page.click('#textsize');
    eq(await page.eval(p), t0, 'reset');
  },

  async 'text size, width, columns and diff base are kept per paper'(env, page) {
    await page.click('#textbigger'); await page.click('#textbigger');
    await page.eval(`(() => { const w = $('#docwidth'); w.value = 70; w.dispatchEvent(new Event('input')); })()`);
    await page.click('#cols');
    await page.eval(`(() => { const s = $('#diffbase'); s.value = 'head'; s.dispatchEvent(new Event('change')); })()`);
    const kept = JSON.parse(await page.eval(`localStorage.getItem('view:' + DOC.path)`));
    eq(JSON.stringify(kept), JSON.stringify({ textsize: 20, linewidth: 70, cols: '2', diff: 'head' }), 'kept under the paper');
    await page.eval(`window.beforeReload = 1`);
    await page.send('Page.reload', {});
    await page.waitFor(`!window.beforeReload && typeof DOC !== 'undefined' && DOC && ORDER.length > 0`);
    eq(await page.eval(`$('#textsize').textContent`), '118%', 'text size back');
    eq(await page.eval(`$('#docwidth').value`), '70', 'width back');
    eq(await page.eval(`document.body.classList.contains('two')`), true, 'two columns back');
    eq(await page.eval(`$('#diffbase').value`), 'head', 'diff base back');
    // a paper never opened before starts from the last choices (made in
    // another paper, here)
    await page.eval(`(() => { localStorage.setItem('textsize', '17'); localStorage.setItem('linewidth', '50'); localStorage.setItem('cols', '1'); localStorage.removeItem('view:' + DOC.path); })()`);
    await page.eval(`window.beforeReload = 1`);
    await page.send('Page.reload', {});
    await page.waitFor(`!window.beforeReload && typeof DOC !== 'undefined' && DOC && ORDER.length > 0`);
    eq(await page.eval(`$('#textsize').textContent`), '100%', 'start text size');
    eq(await page.eval(`$('#docwidth').value`), '50', 'start width');
    eq(await page.eval(`document.body.classList.contains('two')`), false, 'start columns');
  },
});

const SEEDS = (process.env.E2E_SEEDS || '1,2,3,4').split(',').map(Number);
for (const seed of SEEDS) {
  TESTS[`save torture: seed ${seed}`] = async (env, page) => { await tortureRun(env, page, seed, Number(process.env.E2E_OPS || 40)); };
}

// ------------------------------------------------------------ runner

// ------------------------------------------------------------ rendering:
// block tools from the margin, formulas KaTeX writes oddly, listings in colour

Object.assign(TESTS, {
  async 'block tools: the + shows when the mouse comes in from the margin'(env, page) {
    const r = await page.eval(`(() => { const s = ORDER.find((x) => x.kind === 'para' && x.src.includes('lazy dog'));
      s.el.scrollIntoView({ block: 'center' }); const b = s.el.getBoundingClientRect(); return { l: b.left, t: b.top }; })()`);
    const shown = () => page.eval(`getComputedStyle(ORDER.find((x) => x.kind === 'para' && x.src.includes('lazy dog')).el.querySelector(':scope > .tools')).opacity`);
    const move = (x, y) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await move(r.l - 300, r.t + 8); await sleep(80);
    eq(await shown(), '0', 'tools far from the block');
    for (let x = r.l - 300; x <= r.l - 12; x += 6) await move(x, r.t + 8);
    await sleep(80);
    eq(await shown(), '1', 'tools with the mouse in the margin beside the block');
    await move(r.l + 40, r.t + 8); await sleep(80);
    eq(await shown(), '1', 'tools with the mouse over the text');
  },

  async 'a braced multline with \\sample in a \\substack renders'(env, page) {
    // cryptocode-like \sample, as papers define it: KaTeX nests an <mo> in an <mo> for it
    env.write('main.tex', MAIN.replace('\\begin{document}', '\\newcommand{\\sample}{\\mathrel{\\leftarrow\\!\\!\\mathrel{\\$}}}\n\\begin{document}'));
    env.write('sections/body.tex', BODY.replace('Detail text lives here.', String.raw`Detail text lives here, if
{\setlength{\multlinegap}{0pt}%
\begin{multline}\label{eq:bb}
  \Pr\left[x\middle|\,\substack{\sigma\leftarrow\mathsf{Gen}\\x\sample\Adv(\sigma)}\right]\ge\tfrac12\\
  \implies y
\end{multline}}
for every adversary.`));
    await page.waitFor(`document.querySelector('#doc').innerText.includes('for every adversary')`, 8000, 'the page to reload');
    const got = await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('multlinegap'));
      const m = s.el.querySelector('.chip.math.display'), h = m && m.querySelector('.katex-html');
      return { html: !!h, inMathml: !!(h && h.closest('.katex-mathml')), height: m ? m.getBoundingClientRect().height : 0,
        raw: [...s.el.querySelectorAll('.chip.src')].map((c) => c.dataset.src) }; })()`);
    eq(got.html && !got.inMathml, true, 'the visible formula outside the MathML');
    eq(got.height > 30, true, 'the formula has its two lines (' + got.height + 'px)');
    eq(got.raw.length, 0, 'no raw LaTeX shown (\\setlength prints nothing)');
    eq(await dirty(page), 0, 'edited files');
  },

  async 'a listing written in the paper is coloured with the paper\'s language'(env, page) {
    env.write('main.tex', MAIN.replace('\\begin{document}', String.raw`\usepackage{listings}
\lstdefinelanguage{easycrypt}{morekeywords={proc,var,lemma},morecomment=[n]{(*}{*)}}
\lstset{language=easycrypt}
\begin{document}`).replace('code line', 'lemma foo (* why *) : proc var.'));
    await page.waitFor(`document.querySelector('.seg.code .code-hl .lst-kw')`, 8000, 'a highlighted listing');
    const got = await page.eval(`(() => { const hl = document.querySelector('.seg.code .code-hl');
      return { kw: [...hl.querySelectorAll('.lst-kw')].map((k) => k.textContent), comment: (hl.querySelector('.lst-comment') || {}).textContent }; })()`);
    eq(got.kw.join(','), 'lemma,proc,var', 'keywords');
    eq(got.comment, '(* why *)', 'comment');
    // typing in the code repaints the colours, and saves as typed
    await page.eval(`(() => { const ta = document.querySelector('.seg.code textarea'); ta.focus(); ta.setSelectionRange(ta.value.indexOf('foo'), ta.value.indexOf('foo')); })()`);
    await page.type('var ');
    await page.waitFor(`document.querySelectorAll('.seg.code .code-hl .lst-kw').length === 4`, 4000, 'the new keyword coloured');
    await page.save();
    has(env.read('main.tex'), 'lemma var foo (* why *) : proc var.', 'the edit on disk');
  },
});

// ------------------------------------------------------------ list items, references without a number

const LIST = 'lazy dog.\n\\begin{itemize}\n  \\item One item.\n  \\item Two item.\n\\end{itemize}\nAfter the list.';
async function withList(env, page, list = LIST, items = 2) {
  const text = FILES['main.tex'].replace('lazy dog.', () => list);
  env.write('main.tex', text);
  await page.eval('load(true)');
  await page.waitFor(`document.querySelectorAll('#doc .li').length === ${items}`, 8000, 'the items');
  return async (want, what) => { await page.save(); eq(env.read('main.tex'), FILES['main.tex'].replace('lazy dog.', () => want), what); };
}
const itemMarks = (page) => page.eval(`[...document.querySelectorAll('#doc .li .itemmark')].map((m) => m.textContent.trim()).join(' ')`);

Object.assign(TESTS, {
  async 'list items: Enter at the end adds an item, typed text goes in it, Enter twice leaves the list'(env, page) {
    const saved = await withList(env, page);
    await page.select('Two item.', 'end');
    await page.key('Enter');
    eq(await itemMarks(page), '• • •', 'a third marker at once');
    await page.typeKeys('Three.');
    await page.key('Enter'); await page.key('Enter');
    eq(await itemMarks(page), '• • •', 'the empty item is gone');
    await page.typeKeys('Then');   // on a line of its own, above the text after the list
    await saved('lazy dog.\n\\begin{itemize}\n  \\item One item.\n  \\item Two item.\n  \\item Three.\n\\end{itemize}\nThen\n\nAfter the list.', 'the file');
  },
  async 'list items: Enter in the middle splits, Backspace joins again; undo restores'(env, page) {
    const saved = await withList(env, page);
    await page.select('One ', 'end');
    await page.key('Enter');
    await saved('lazy dog.\n\\begin{itemize}\n  \\item One\n  \\item item.\n  \\item Two item.\n\\end{itemize}\nAfter the list.', 'split');
    await page.select('Two item.', 'start');
    await page.key('Backspace');
    await page.typeKeys('X');
    await saved('lazy dog.\n\\begin{itemize}\n  \\item One\n  \\item item.\n  XTwo item.\n\\end{itemize}\nAfter the list.', 'joined');
    for (let i = 0; i < 3; i++) await page.key('z', { ctrl: true });
    await saved(LIST, 'undone');
  },
  async 'list items: Backspace in an empty item removes it; in the only item the list goes'(env, page) {
    const saved = await withList(env, page);
    await page.select('One item.', 'end');
    await page.key('Enter'); await page.key('Backspace');
    await page.typeKeys('!');
    await saved(LIST.replace('One item.', 'One item.!'), 'the item added is gone, the caret back in the one before');
    await page.select('Two item.'); await page.key('Backspace'); await page.key('Backspace');
    await page.select('One item.!'); await page.key('Backspace'); await page.key('Backspace');
    await saved('lazy dog.\nAfter the list.', 'no empty list left');
  },
  async 'list items: Enter before the first word adds an empty item above; Delete at an end joins the next'(env, page) {
    const saved = await withList(env, page);
    await page.select('One item.', 'start');
    await page.key('Enter');
    eq(await itemMarks(page), '• • •', 'a marker for the empty one');
    await page.key('Backspace');
    await page.select('One item.', 'end');
    await page.key('Delete');
    await page.typeKeys('+');
    await saved('lazy dog.\n\\begin{itemize}\n  \\item One item.+\n  Two item.\n\\end{itemize}\nAfter the list.', 'the file');
  },
  async 'list items: Backspace at the first item takes it out of the list'(env, page) {
    const saved = await withList(env, page);
    await page.select('One item.', 'start');
    await page.key('Backspace');
    await saved('lazy dog.\nOne item.\n\\begin{itemize}\n  \\item Two item.\n\\end{itemize}\nAfter the list.', 'the file');
    await page.select('Two item.', 'start');
    await page.key('Backspace');
    await saved('lazy dog.\nOne item.\nTwo item.\nAfter the list.', 'the last one takes the list with it');
  },
  async 'list items: numbers follow; an empty nested item goes out to the list around it'(env, page) {
    const saved = await withList(env, page, 'lazy dog.\n\\begin{enumerate}\n  \\item Aa.\n  \\begin{enumerate}\n    \\item Bb.\n  \\end{enumerate}\n  \\item Cc.\n\\end{enumerate}\nAfter.', 3);
    await page.select('Bb.', 'end');
    await page.key('Enter');
    eq(await itemMarks(page), '1. (a) (b) 2.', 'numbered as LaTeX does');
    await page.key('Enter');
    eq(await itemMarks(page), '1. (a) 2. 3.', 'an item of the outer list');
    await page.typeKeys('New.');
    await saved('lazy dog.\n\\begin{enumerate}\n  \\item Aa.\n  \\begin{enumerate}\n    \\item Bb.\n  \\end{enumerate}\n  \\item New.\n  \\item Cc.\n\\end{enumerate}\nAfter.', 'the file');
  },
  async 'list items: deleting or typing over several items leaves one well-formed item'(env, page) {
    const saved = await withList(env, page, LIST.replace('Two item.', 'Two item.\n  \\item Three item.'), 3);
    const from = (a, b) => page.eval(`(() => { const f = (s) => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) { const i = t.data.indexOf(s); if (i >= 0) return [t, i]; } };
      const x = f(${JSON.stringify(a)}), y = f(${JSON.stringify(b)}); x[0].parentElement.closest('[contenteditable=true]').focus(); getSelection().setBaseAndExtent(x[0], x[1], y[0], y[1]); })()`);
    await from('item.', 'Two');
    await from('item.', 'Three');
    await page.key('Delete');
    eq(await itemMarks(page), '•', 'one marker');
    await saved('lazy dog.\n\\begin{itemize}\n  \\item One Three item.\n\\end{itemize}\nAfter the list.', 'joined');
    await from('lazy', 'Three');
    await page.key('q');
    await page.save();
    const got = env.read('main.tex');
    eq(/\\begin\{itemize\}\s*\\item /.test(got), true, 'the list still starts with an item: ' + got.slice(got.indexOf('quick'), got.indexOf('After')));
  },
  async 'list items: items with blank lines between them, and bold text split by Enter'(env, page) {
    const saved = await withList(env, page, 'lazy dog.\n\\begin{itemize}\n\\item One \\textbf{bold words} here.\n\n\\item Two item.\n\\end{itemize}');
    await page.select('bold ', 'end');
    await page.key('Enter');
    await page.select('Two item.', 'start');
    await page.key('Backspace');
    await saved('lazy dog.\n\\begin{itemize}\n\\item One \\textbf{bold }\n\\item \\textbf{words} here.\nTwo item.\n\\end{itemize}', 'the file');
  },

  async 'list items: Tab nests an item, Shift+Tab takes it out; both ways give the file back'(env, page) {
    const three = LIST.replace('Two item.', 'Two item.\n  \\item Three item.');
    const saved = await withList(env, page, three, 3);
    await page.select('Two item.', 'end');
    await page.key('Tab');
    await page.select('Three item.', 'end');
    await page.key('Tab');
    await page.typeKeys('!');
    await saved('lazy dog.\n\\begin{itemize}\n  \\item One item.\n  \\begin{itemize}\n    \\item Two item.\n    \\item Three item.!\n  \\end{itemize}\n\\end{itemize}\nAfter the list.', 'nested');
    eq(await page.eval(`[...document.querySelectorAll('#doc .li')].map((l) => l.style.getPropertyValue('--depth')).join()`), '1,2,2', 'depths');
    await page.select('Three item.!', 'end'); await page.key('Tab', { shift: true });
    await page.select('Two item.', 'end'); await page.key('Tab', { shift: true });
    await saved(three.replace('Three item.', 'Three item.!'), 'flat again');
  },
  async 'list items: "- " in a new paragraph starts a list; a bullet clicked puts the caret in its item'(env, page) {
    await page.select('lazy dog.', 'end');
    await page.select('encryption schemes.', 'end');
    await page.key('Enter');
    await page.typeKeys('- one'); await page.key('Enter'); await page.typeKeys('two');
    await page.click('js:document.querySelector("#doc .itemmark")');
    eq(await page.eval(`$('#drawer').hidden`), true, 'no LaTeX drawer');
    await page.typeKeys('X');
    await page.save();
    onlyChange(env, 'main.tex', 'encryption schemes.', 'encryption schemes.\n\n\\begin{itemize}\n  \\item Xone\n  \\item two\n\\end{itemize}');
  },
  async 'a proof right after its theorem is a block of its own, upright; an unedited file stays as it is'(env, page) {
    const text = MAIN.replace('Other papers exist.', 'Other papers exist.\n\\begin{theorem}\nIt holds.\n\\end{theorem}\n\\begin{proof}\nClear.\n\\end{proof}\nMore text.').replace('\\begin{document}', '\\newtheorem{theorem}{Theorem}\n\\begin{document}');
    env.write('main.tex', text);
    await page.waitFor(`document.querySelector('#doc').innerText.includes('Clear.')`, 8000, 'the proof');
    const seg = (s) => `ORDER.find((x) => x.edit && x.edit.textContent.includes('${s}'))`;
    eq(await page.eval(`${seg('It holds.')} !== ${seg('Clear.')} && ${seg('Clear.')} !== ${seg('More text')} && ${seg('Other papers')} !== ${seg('It holds')}`), true, 'four blocks');
    eq(await page.eval(`getComputedStyle(${seg('Clear.')}.edit).fontStyle`), 'normal', 'the proof upright');
    await page.select('Clear.', 'end'); await page.typeKeys('ly'); await page.save();
    eq(env.read('main.tex'), text.replace('Clear.', 'Clear.ly'), 'only the typed letters');
  },
  async 'the authors show under the title; Esc in a search gives the caret back'(env, page) {
    env.write('main.tex', MAIN.replace('\\begin{document}', '\\title{T}\n\\author{Ann One\\inst{1} \\and Bo Two\\inst{2}}\n\\institute{Uni A \\and Uni B}\n\\begin{document}').replace('{article}', '{llncs}'));
    await page.waitFor(`!!document.querySelector('#doc .docauthors')`, 8000, 'the authors');
    eq(await page.eval(`[...document.querySelectorAll('#doc > *')].slice(0, 3).map((e) => e.classList[0]).join()`), 'doctitle,docauthors,page', 'their place');
    eq(await page.eval(`document.querySelector('#doc .docauthors').textContent`), 'Ann One1 and Bo Two21 Uni A2 Uni B', 'names and affiliations');
    await page.select('lazy ', 'end');
    await page.key('r', { ctrl: true, alt: true });
    await page.waitFor(`!$('#palette').hidden`);
    await page.key('Escape');
    await sleep(100);
    await page.typeKeys('old ');
    await page.save();
    has(env.read('main.tex'), 'lazy old dog.', 'typing goes on in the text');
  },
  async 'a link shows its text, \\emergencystretch=1em shows nothing, and both are saved as they were'(env, page) {
    const text = MAIN.replace('lazy dog.', '\\emergencystretch=1em lazy dog, see \\href{https://a.org/x_y}{\\mbox{the site}}.');
    env.write('main.tex', text);
    await page.waitFor(`(document.querySelector('#doc .chip.link') || {}).textContent === 'the site'`, 8000, 'the link');
    hasNot(await page.pageText(), '1em', 'the page');
    eq(await page.eval(`document.querySelectorAll('#doc .chip.nonum').length`), 0, 'a link is not a reference');
    await page.select('lazy', 'end'); await page.typeKeys('er'); await page.save();
    eq(env.read('main.tex'), text.replace('lazy', 'lazyer'), 'only the typed letters');
  },
  async 'references: one in a branch the paper skips is neither new nor undefined'(env, page) {
    env.write('main.tex', MAIN.replace('\\begin{document}', '\\newif\\iffull\\fullfalse\n\\begin{document}').replace('lazy dog.', 'lazy dog. \\iffull See \\cref{app:x}.\\fi'));
    await page.waitFor(`!!document.querySelector('#doc .chip.nonum.skipped')`, 8000, 'the reference');
    eq(await page.eval(`$('#refswait').hidden && $('#refslost').hidden`), true, 'no reminder');
  },

  async 'references: a new label waits for a build, a wrong one is called undefined'(env, page) {
    env.write('main.tex', MAIN.replace('lazy dog.', 'lazy dog. See \\cref{sec:intro} and \\cref{sec:nowhere} and \\cite{GM84}.'));
    await page.waitFor(`document.querySelectorAll('#doc .chip.waits').length === 2`, 12000, 'the section and the citation wait for a build, with their numbers');
    eq(await page.eval(`$('#refswait').hidden`), true, 'no reminder: the numbers are known');
    eq(await page.eval(`$('#refslost').textContent`), '1 undefined reference', 'the undefined one');
    has(await page.eval(`document.querySelector('#doc .chip.undef').title`), 'no \\label of this name', 'its reason');
    eq(await dirty(page), 0, 'marking edits nothing');
    env.write('main.aux', '\\relax\n\\newlabel{sec:intro}{{1}{1}}\n\\newlabel{sec:intro@cref}{{[section][1][]1}{[1][1][]1}}\n\\bibcite{GM84}{1}\n');
    await page.eval(`requestBuild(false)`);
    await page.waitFor(`!document.querySelector('#doc .chip.waits')`, 12000, 'confirmed by the build');
    eq(await page.eval(`document.querySelectorAll('#doc .chip.nonum').length`), 1, 'only the wrong one is left');
  },

  async 'title: shown from a preamble file, edited in place, and the metadata follows'(env, page) {
    env.write('main.tex', MAIN.replace('\\begin{document}', '\\input{pre}\n\\begin{document}\n\\maketitle'));
    const pre = '\\usepackage[pdftitle={Old Title}]{hyperref}\n% \\title{Not this}\n\\ifdefined\\other\n\\title[running={Old}]{Old Title}\n\\else\n\\title{Old Title}\n\\fi\n';
    env.write('pre.tex', pre);
    await page.eval('load(true)');
    await page.waitFor(`(document.querySelector('#doc h1.doctitle') || {}).textContent === 'Old Title'`, 8000, 'the title on the page');
    // a correction made in the Paper dialog before
    await page.eval(`fetch('/api/metadata', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ title: 'Corrected' }) }).then((r) => r.status)`);
    const edit = async (text, key) => { await page.click('#doc h1.doctitle'); await page.type(text); await page.key(key); };
    await edit('Nope', 'Escape');
    eq(await dirty(page), 0, 'Esc changes nothing');
    await edit('Broken {', 'Enter');
    eq(await page.eval(`!!document.querySelector('.titleedit')`), true, 'a lone brace is refused');
    await page.key('a', { ctrl: true }); await page.type('New $x^2$ & More'); await page.key('Enter');
    eq(await page.eval(`!!document.querySelector('#doc h1.doctitle .katex')`), true, 'typeset again');
    await page.key('z', { ctrl: true });
    eq(await page.eval(`document.querySelector('#doc h1.doctitle').textContent`), 'Old Title', 'undone');
    await edit('Fresh Title', 'Enter');
    await page.save();
    eq(env.read('pre.tex'), pre.replaceAll('Old Title', 'Fresh Title'), 'both \\title and pdftitle, nothing else');
    eq(await page.eval(`fetch('/api/metadata').then((r) => r.json()).then((m) => m.metadata.title)`), 'Fresh Title', 'the metadata');
  },
  async 'the block tools of a file\'s first block stay in the margin; \\pagestyle shows nothing'(env, page) {
    env.write('main.tex', MAIN.replace('\\input{sections/body}', '\\pagestyle{plain}\n\n\\input{sections/body}'));
    env.write('sections/body.tex', 'A first paragraph of a file with a rather long name.\n\n' + BODY);
    await page.waitFor(`!!document.querySelector('#doc .seg.para .filetool')`, 8000, 'the file button');
    const got = await page.eval(`(() => { const s = document.querySelector('#doc .seg.para .filetool').closest('.seg'); s.scrollIntoView({ block: 'center' });
      const text = s.seg.edit.getBoundingClientRect().left; return [...s.querySelectorAll('.tools button')].every((b) => b.getBoundingClientRect().right <= text + 1); })()`);
    eq(got, true, 'no button over the text');
    hasNot(await page.pageText(), 'pagestyle', 'the page');
  },
});

// ---- the source view, find and replace
const srcAt = (page) => page.eval(`(() => { const ta = $('#srcta'), a = ta.selectionStart; return SRC.name + ' ' + ta.value.slice(Math.max(0, a - 8), a) + '|' + ta.value.slice(a, a + 5); })()`);
const openSrc = async (page) => { await page.key('e', { ctrl: true, alt: true }); await page.waitFor(`SRC.on && !$('#srcview').hidden && document.activeElement.id === 'srcta'`, 5000, 'the LaTeX view'); await sleep(80); };
const leaveSrc = async (page) => { await page.key('e', { ctrl: true, alt: true }); await page.waitFor(`!SRC.on`, 5000, 'the paper'); await sleep(80); };
const field = async (page, id, text) => { await page.eval(`$('${id}').focus(); $('${id}').select()`); await page.typeKeys(text); await sleep(30); };
Object.assign(TESTS, {
  async 'source: a paper edit made after the source view was closed is kept when it opens again'(env, page) {
    await openSrc(page);
    await leaveSrc(page);
    await page.select('Final words', 'end');
    await page.typeKeys(' kept');
    await openSrc(page);
    await leaveSrc(page);
    await page.save();
    onlyChange(env, 'main.tex', 'Final words', 'Final words kept');
  },

  async 'source: the cursor keeps its place from the paper to the source and back'(env, page) {
    await page.eval(`ORDER.find((s) => s.src.includes('Detail text')).el.scrollIntoView({ block: 'center' })`);
    await page.select('Detail text', 'end');
    await openSrc(page);
    eq(await srcAt(page), 'sections/body.tex ail text| live', 'in the source');
    await page.typeKeys(' one');
    await leaveSrc(page);
    await page.typeKeys(' two');
    await page.save();
    onlyChange(env, 'sections/body.tex', 'Detail text', 'Detail text one two');
  },

  async 'source: only looked at, the paper comes back exactly as it was, with its contents at the left'(env, page) {
    for (const y of [0, 260]) {
      await page.eval(`(window.scrollTo(0, ${y}), 0)`); await sleep(200);
      const at = await page.eval('Math.round(scrollY)');
      await page.click('#sourcebtn');
      await page.waitFor(`SRC.on && $('#srcta').value.length > 0`, 5000, 'the LaTeX view'); await sleep(400);
      eq(await page.eval(`(async () => { await toggleSource(false); return [Math.abs(Math.round(scrollY) - ${at}) < 3, $('#sb-list').children.length > 1].join(); })()`), 'true,true', 'from ' + at);
      await sleep(300);
    }
  },
  async 'source: after a file the paper does not show, the paper is where it was'(env, page) {
    await page.eval(`ORDER.find((s) => s.src.includes('Final words')).el.scrollIntoView({ block: 'center' })`);
    await page.select('Final words', 'end');
    await sleep(100);
    const y = await page.eval('scrollY');
    await openSrc(page);
    await page.eval(`openSourceFile('refs.bib')`);
    await page.waitFor(`SRC.name === 'refs.bib'`, 4000, 'the .bib');
    await leaveSrc(page);
    await sleep(200);
    eq(Math.abs(await page.eval('scrollY') - y) < 30, true, 'the page has not moved');
    await page.typeKeys('!');
    await page.save();
    onlyChange(env, 'main.tex', 'Final words', 'Final words!');
  },

  async 'source: each file keeps its cursor, and Ctrl+Z goes on past the opening of a file'(env, page) {
    await mcSource(page);
    eq(await page.eval(`$('#srcta').selectionStart`), 0, 'a file opens at its start');
    await page.eval(`(() => { const ta = $('#srcta'), i = ta.value.indexOf('Detail text') + 11; ta.setSelectionRange(i, i); })()`);
    await page.typeKeys(' q');
    await page.eval(`openSourceFile('main.tex')`);
    await page.waitFor(`SRC.name === 'main.tex'`, 4000, 'main.tex');
    await page.key('z', { ctrl: true });
    await page.waitFor(`SRC.name === 'sections/body.tex'`, 4000, 'the file that changes is shown');
    eq(await page.eval(`$('#srcta').value`), BODY, 'undone');
    await page.key('y', { ctrl: true });
    await sleep(100);
    has(await page.eval(`$('#srcta').value`), 'Detail text q', 'redone');
    await page.eval(`openSourceFile('main.tex')`);
    await page.waitFor(`SRC.name === 'main.tex'`, 4000, 'main.tex');
    await page.eval(`openSourceFile('sections/body.tex')`);
    await page.waitFor(`SRC.name === 'sections/body.tex'`, 4000, 'body.tex');
    eq(await page.eval(`$('#srcta').selectionStart > 0`), true, 'the cursor where it was');
  },

  async 'source: Enter after a command typed in full is a new line, after a \\begin adds the \\end; Ctrl+/ keeps the cursor'(env, page) {
    await mcSource(page);
    await page.eval(`(() => { const ta = $('#srcta'), i = ta.value.indexOf('\\n', ta.value.indexOf('Detail text')); ta.setSelectionRange(i, i); })()`);
    await page.key('Enter');
    await page.typeKeys('\\begin{itemize}');
    await page.key('Enter');
    await page.eval(`FILES['main.tex'].text.length`);
    await page.typeKeys('\\item');
    await sleep(300);
    await page.key('Enter');
    await page.typeKeys('one');
    await page.key('/', { ctrl: true });
    await page.typeKeys(' two');
    has(await page.eval(`$('#srcta').value`), '\n\\begin{itemize}\n\\item\n% one two\n\\end{itemize}', 'the text');
  },

  async 'source: Ctrl+F finds in the file shown, Esc selects the match, Ctrl+Shift+F opens the search of all files'(env, page) {
    await mcSource(page);
    await page.key('f', { ctrl: true });
    eq(await page.eval(`document.activeElement.id + ' ' + $('#find-q').placeholder`), 'find-q Find in sections/body.tex', 'the bar');
    await page.typeKeys('text');
    eq(await page.eval(`$('#find-count').textContent`), `1 of ${BODY.match(/text/gi).length}`, 'the matches');
    await page.key('Enter');
    await page.key('Escape');
    eq(await page.eval(`(() => { const ta = $('#srcta'); return [SRC.on, $('#findbar').hidden, document.activeElement.id, ta.value.slice(ta.selectionStart, ta.selectionEnd).toLowerCase()].join(' '); })()`), 'true true srcta text', 'at the match');
    await page.key('f', { ctrl: true, shift: true });
    await page.waitFor(`!$('#palette').hidden`, 5000, 'the search of all files');
    await page.key('Escape');
    eq(await page.eval(`$('#srcta').value`), BODY, 'nothing typed into the file');
  },

  async 'source: replace one, all, with groups; Ctrl+Z in the bar takes each back'(env, page) {
    await mcSource(page);
    await page.key('h', { ctrl: true });
    await field(page, '#find-q', 'text');
    await field(page, '#find-r', 'textual');
    await page.key('Enter');
    await page.key('Enter');
    let k = 0;
    eq(await page.eval(`$('#srcta').value`), BODY.replace(/text/gi, (m) => (k++ < 2 ? 'textual' : m)), 'two different matches');
    await page.key('z', { ctrl: true });
    await page.key('z', { ctrl: true });
    eq(await page.eval(`$('#srcta').value + $('#find-r').value`), BODY + 'textual', 'both back, the field as it was');
    await page.eval(`$('#find-all').click()`);
    eq(await page.eval(`$('#srcta').value`), BODY.replace(/text/gi, 'textual'), 'all');
    await page.eval(`$('#find-r').focus()`);
    await page.key('z', { ctrl: true });
    eq(await page.eval(`$('#srcta').value`), BODY, 'one undo');
    await page.click('#find-re');
    await field(page, '#find-q', '(?<=\\{)(sec):(\\w+)');
    await field(page, '#find-r', '$2:$1');
    await page.key('Enter');
    await page.key('Escape');
    await page.save();
    eq(env.read('sections/body.tex'), BODY.replace(/(?<=\{)(sec):(\w+)/, '$2:$1'), 'the file');
  },

  async 'find: Enter in Replace goes to the next match when the new text holds the old; Ctrl+Z in the bar'(env, page) {
    env.write('main.tex', MAIN.replace('Final words', 'One gnu, two gnu, three gnu. Final words'));
    await page.eval('load(true)');
    await page.waitFor(`$('#doc').innerText.includes('three gnu')`, 5000, 'the page');
    await page.key('h', { ctrl: true });
    await field(page, '#find-q', 'gnu');
    await field(page, '#find-r', 'gnus');
    await page.key('Enter');
    await page.key('Enter');
    has(await page.pageText(), 'One gnus, two gnus, three gnu.', 'two replaced');
    await page.key('z', { ctrl: true });
    has(await page.pageText(), 'One gnus, two gnu, three gnu.', 'the last one back');
    eq(await page.eval(`document.activeElement.id + $('#find-r').value`), 'find-rgnus', 'still in the field');
  },

  async 'find: Esc puts the cursor back, or at what was found; an unfinished expression says so'(env, page) {
    await page.select('Final words', 'end');
    await page.key('f', { ctrl: true });
    await page.key('Escape');
    await page.typeKeys('!');
    has(await page.pageText(), 'Final words!', 'the cursor back');
    await page.key('f', { ctrl: true });
    await page.typeKeys('Detail');
    await page.key('Escape');
    eq(await page.eval(`getSelection().toString()`), 'Detail', 'the match selected');
    eq(await page.eval(`(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return r.top >= chromeBottom() && r.bottom <= innerHeight; })()`), true, 'on screen');
    await page.key('f', { ctrl: true });
    await page.click('#find-re');
    await field(page, '#find-q', '(');
    eq(await page.eval(`$('#find-count').textContent`), 'expression not finished', 'the bar');
  },

  async 'find: maths in the replacement alone; whole words with accents'(env, page) {
    env.write('main.tex', MAIN.replace('Final words', 'The equal budget of Gonçalves and Gonç. Final words'));
    await page.eval('load(true)');
    await page.waitFor(`$('#doc').innerText.includes('equal budget')`, 5000, 'the page');
    await page.key('h', { ctrl: true });
    await field(page, '#find-q', 'equal budget');
    await field(page, '#find-r', 'budget $q$');
    await page.key('Enter');
    await page.key('Escape');
    await page.key('f', { ctrl: true });
    await page.eval(`$('#find-lit').checked = false; $('#find-word').checked = true; $('#find-q').value = 'Gonç'; runFind()`);
    eq(await page.eval('FIND.matches.length'), 1, 'not inside the longer name');
    await page.key('Escape');
    await page.save();
    eq(env.read('main.tex'), MAIN.replace('Final words', 'The budget $q$ of Gonçalves and Gonç. Final words'), 'the file');
  },
});

// ---- reviewing and safety: build errors, the bar of the changes view, choices and messages
// a build that fails and leaves this LaTeX log
async function failingBuild(env, page, log) {
  env.write('fake.log', log);
  await env.stopServer();
  fs.writeFileSync(path.join(env.state, 'config.json'), JSON.stringify({ build: 'test -f good && exit 0; cat fake.log > main.log; exit 1' }));
  await env.startServer();
  await page.eval('load(true)');
}
const lineOf = (text, piece) => text.slice(0, text.indexOf(piece)).split('\n').length;
Object.assign(TESTS, {
  async 'build error: the message names the place, a click goes to the block, a good build clears it'(env, page) {
    const line = lineOf(MAIN, 'quick brown fox') + 1;     // (one line is added above, below)
    await failingBuild(env, page, `(./main.tex\n! Undefined control sequence.\nl.${line} The \\quik\n                 brown fox\n!  ==> Fatal error occurred, no output PDF file produced!\n`);
    env.write('main.tex', MAIN.replace('\\begin{document}', '% one more line\n\\begin{document}'));
    await sleep(3000);
    await page.select('lazy dog', 'end');
    await page.type(' again');
    await page.save();
    await page.waitFor(`$('#build').classList.contains('error')`, 10000, 'the failure');
    const said = await page.eval(`$('#build').textContent`);
    has(said, '\\quik is not defined', 'the message in plain words');
    has(said, `main.tex, line ${line}`, 'the place');
    has(await page.eval(`$('#build').title`), 'Undefined control sequence', 'the words of LaTeX');
    has(await page.banner(), `PDF not built: main.tex line ${line}, `, 'the failure is told in the strip');
    has(await page.eval(`document.querySelector('#doc .seg.builderr').textContent`), 'quick brown fox', 'the block with the mark');
    await page.eval('scrollTo(0, document.body.scrollHeight)');
    await page.click('#build');
    await page.waitFor(`!!document.querySelector('.seg.builderr.boxflash')`, 3000, 'the block shown');
    await page.waitFor(`(() => { const r = document.querySelector('.seg.builderr').getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; })()`, 3000, 'the block on screen');
    eq(env.read('main.tex'), MAIN.replace('\\begin{document}', '% one more line\n\\begin{document}').replace('lazy dog', 'lazy dog again'), 'only the edit is written');
    env.write('good', '');
    await page.eval(`$('#rebuildbtn').click()`);
    await page.waitFor(`/rebuilt/.test($('#build').textContent) && !document.querySelector('#doc .errbadge')`, 10000, 'the message and the mark gone');
  },
  async 'build error: in the preamble, a click opens the source at the line'(env, page) {
    const line = lineOf(MAIN, '\\begin{document}') - 1;
    await failingBuild(env, page, `(./main.tex\n! Undefined control sequence.\nl.${line} \\usepakage\n               {amsmath}\n`);
    await page.eval(`$('#rebuildbtn').click()`);
    await page.waitFor(`$('#build').classList.contains('error')`, 10000, 'the failure');
    eq(await page.eval(`document.querySelectorAll('#doc .errbadge').length`), 0, 'no mark in the page');
    await page.click('#build');
    await page.waitFor(`SRC.on && SRC.name === 'main.tex' && $('#srcta').value.slice(0, $('#srcta').selectionStart).split('\\n').length === ${line}`, 5000, 'the line in the LaTeX view');
  },
  async 'build error: /log gives what LaTeX printed'(env, page) {
    await failingBuild(env, page, 'This is the log of a build.\n');
    await page.eval(`$('#rebuildbtn').click()`);
    await page.waitFor(`$('#build').classList.contains('error')`, 10000, 'the failure');
    has(await page.eval(`$('#build').title`), 'Click to see what to do', 'no line known: the panel');
    has(await page.eval(`fetch('/log').then((r) => r.text())`), 'This is the log of a build.', 'the log');
  },
  async 'Diff: its bar has every control in sight; Esc leaves; Next goes on after a Revert'(env, page) {
    for (const [a, b] of [['brown', 'red'], ['encryption', 'signature']]) { await page.select(a); await page.type(b); }
    await page.click('#diffbtn');
    await page.waitFor(`DIFF_SHOWN && DIFF.marks.length === 2 && !$('#diffnav').hidden`, 8000, 'the changes');
    eq(await page.eval(`['#diffbase', '#diffprev', '#diffnext', '#diffleave'].every((s) => { const r = $(s).getBoundingClientRect(); return r.width > 0 && $(s).contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })`), true, 'the controls are in sight');
    eq(await page.banner(), '', 'no message besides the bar');
    await page.click('#diffnext');
    await page.eval(`document.querySelector('.diff-current > .diff-revert').click()`);
    await page.waitFor(`DIFF.marks.length === 1 && /1 change$/.test($('#diffcount').textContent)`, 8000, 'one left');
    await page.click('#diffnext');
    eq(await page.eval(`$('#diffcount').textContent`), '1 of 1', 'the next change');
    await page.key('Escape');
    eq(await page.eval(`DIFF.on || !$('#diffbar').hidden`), false, 'Esc leaves the changes');
    await page.click('#diffbtn');
    await page.waitFor(`DIFF_SHOWN && !$('#diffnav').hidden`, 8000);
    await page.click('#diffleave');
    eq(await page.eval(`DIFF.on || !$('#diffbar').hidden`), false, 'Done leaves the changes');
  },
  async 'Diff: a folder without commits does not offer the last commit'(env, page) {
    await page.click('#diffbtn');
    await page.waitFor(`DIFF_SHOWN && COMMITS !== null`, 8000);
    eq(await page.eval(`$('#diffbase option[value=head]').disabled`), true, 'no last commit');
    await page.eval(`ACTIONS.diff(), setDiffBase('head'), ACTIONS.diff()`);
    await page.waitFor(`DIFF_SHOWN && $('#diffbase').value === 'session'`, 8000, 'since the editor opened instead');
  },
  async 'saving works after the editor was started again'(env, page) {
    await page.select('brown');
    await page.type('red');
    await env.stopServer();
    await page.key('s', { ctrl: true });
    await page.waitFor(`/the editor is not running/.test($('#banner').textContent) && !$('#banner').hidden`, 5000, 'the message');
    await env.startServer();
    await page.save();
    eq(await page.banner(), '', 'the message is gone');
    onlyChange(env, 'main.tex', 'brown', 'red');
  },
  async 'history: the newest save is shown at once; restoring can show its changes'(env, page) {
    await page.select('brown');
    await page.type('red');
    await page.save();
    await page.eval(`$('#historybtn').click()`);
    await page.waitFor(`!!document.querySelector('#history-detail .hist-diff .ins')`, 5000, 'the changes of the newest save');
    await page.click('#history-list .hist-item');
    eq(await page.eval(`document.querySelectorAll('#history-detail .hist-diff').length`), 1, 'a click on the save shown does not draw it twice');
    has(await page.eval(`document.activeElement.className`), 'hist-item', 'the focus is on the save, not on Clear history');
    await page.click('#history-detail .hist-actions button');
    await page.waitFor(`$('#historybox').hidden && /quick brown fox/.test($('#doc').textContent)`, 5000, 'restored');
    await page.click(`js:[...document.querySelectorAll('.banner-act')].find((b) => b.textContent === 'Show the changes')`);
    await page.waitFor(`DIFF_SHOWN && DIFF.marks.length === 1`, 8000, 'the change');
  },
});
const headingTop = (page, re) => page.eval(`Math.round(ORDER.find((s) => s.kind === 'heading' && ${re}.test(s.src)).el.getBoundingClientRect().top)`);
const headingOrder = (page) => page.eval(`ORDER.filter((s) => s.kind === 'heading').map((s) => s.edit.textContent).join(',')`);
const near = (got, want, what) => { if (Math.abs(got - want) > 6) throw new Error(`${what}: ${got}, not about ${want}`); };
Object.assign(TESTS, {
  async 'a LaTeX error says what and where, a click goes there, and mending it clears it'(env, page) {
    // the main file with a mark in it fails, as LaTeX does, with a log
    const log = 'This is pdfTeX\n(./main.tex\n(./sections/body.tex\n! Undefined control sequence.\nl.5 Detail text \\nosuch\n                       lives here.\n';
    env.write('fail.log', log);
    fs.writeFileSync(path.join(env.state, 'config.json'), JSON.stringify({ build: 'if grep -q nosuch sections/body.tex; then cp fail.log main.log; echo "! Undefined control sequence."; exit 1; fi' }));
    await env.stopServer(); await env.startServer();
    await page.eval('load(true)');
    env.write('sections/body.tex', BODY.replace('Detail text', 'Detail text \\nosuch'));
    await page.waitFor(`FILES['sections/body.tex'].text.includes('nosuch')`, 8000, 'the change read');
    await page.eval('requestBuild(false)');
    await page.waitFor(`$('#build').className === 'error'`, 12000, 'the failed build');
    eq(await page.eval(`$('#build').textContent`), 'PDF not built: \\nosuch is not defined: a typing slip, or its package is not loaded (sections/body.tex, line 5)', 'what and where');
    await page.click('#build');
    await page.waitFor(`!!document.querySelector('.boxflash')`, 2000, 'the block marked');
    has(await page.eval(`document.querySelector('.boxflash').textContent`), 'lives here', 'the block');
    await page.click(`js:[...document.querySelectorAll('.banner-act')].find((b) => b.textContent === 'Show the LaTeX')`);
    await page.waitFor(`SRC.on && SRC.name === 'sections/body.tex' && $('#srcpos')`, 4000, 'the source');
    eq(await page.eval(`$('#srcta').value.slice(0, $('#srcta').selectionStart).split('\\n').length`), 5, 'its line');
    // replaced in the source: one undoable change, only those bytes
    await page.key('h', { ctrl: true });
    await page.waitFor(visible('#findbar'), 2000, 'the find bar in the LaTeX view');
    await page.eval(`$('#find-q').focus(); $('#find-q').select()`);
    await page.type(' \\nosuch');
    await page.click('#find-one');
    await page.key('Escape');
    eq(await page.eval(`$('#findbar').hidden && SRC.on && document.activeElement.id`), 'srcta', 'Esc closes the bar first');
    await page.save();
    eq(env.read('sections/body.tex'), BODY, 'the file as it was');
    eq(await page.eval(`BUILD.state === 'error'`), false, 'the old error is not shown for the new build');
    await page.waitFor(`$('#build').className !== 'error' && BUILD.state === 'ok'`, 12000, 'built');
  },
  async 'find: Esc selects the match, or puts the cursor back when nothing was searched'(env, page) {
    await page.select('Other papers', 'end');
    await page.key('f', { ctrl: true }); await page.key('Escape');
    await page.typeKeys('!');
    has(await page.pageText(), 'Other papers! exist', 'the cursor back');
    await page.key('f', { ctrl: true });
    await page.eval(`$('#find-q').select()`); await page.type('encryption');
    await page.key('Escape');
    await page.typeKeys('signature');
    await page.save();
    eq(env.read('main.tex'), MAIN.replace('Other papers', 'Other papers!').replace('encryption', 'signature'), 'typed over the match');
  },
  async 'source view: find goes through the file shown, and All replaces in it with one undo'(env, page) {
    await page.click('#sourcebtn');
    await page.waitFor(`SRC.on && SRC.name`, 4000);
    await page.eval(`openSourceFile('main.tex')`);
    await page.waitFor(`SRC.name === 'main.tex'`, 4000);
    await page.eval(`$('#srcta').focus()`);
    await page.key('f', { ctrl: true }); await page.type('section{');
    eq(await page.eval(`$('#find-count').textContent`), '1 of 3', 'the matches');
    await page.key('Enter');
    eq(await page.eval(`$('#find-count').textContent`), '2 of 3', 'the next one');
    await page.eval(`$('#find-r').value = 'subsection{'`);
    await page.click('#find-all');
    eq(await page.eval(`$('#srcta').value`), MAIN.replaceAll('\\section{', '\\subsection{'), 'all replaced');
    await page.key('Escape');
    await page.key('z', { ctrl: true });
    eq(await page.eval(`$('#srcta').value`), MAIN, 'undone at once');
  },
  async 'a section moved up or down stays under the pointer with the cursor, and undo follows it'(env, page) {
    const text = MAIN.replace('Other papers exist.', Array(30).fill('Other papers exist.').join('\n\n')).replace('A second', Array(30).fill('A filler.').join('\n\n') + '\n\nA second');
    env.write('main.tex', text);
    await page.waitFor(`FILES['main.tex'].text.includes('exist.\\n\\nOther')`, 8000);
    await page.select('Body', 'end');
    await sleep(300);
    await page.waitFor(`(() => { if (anchorHold) anchorHold(); const e = ORDER.find((s) => s.kind === 'heading' && /Body/.test(s.src)).el; e.scrollIntoView({ block: 'center' });
      const t = e.getBoundingClientRect().top; return t > 200 && t < innerHeight - 100; })()`, 4000, 'the heading in the middle');
    await sleep(300);
    const at = await headingTop(page, '/Body/');
    await page.key('ArrowUp', { ctrl: true, alt: true });
    const one = await headingOrder(page);
    near(await headingTop(page, '/Body/'), at, 'the heading after a move');
    await page.key('ArrowUp', { ctrl: true, alt: true });
    if (await headingOrder(page) === one) throw new Error('the second press moved nothing: ' + one);
    // (now the first section: the paper's top is as far as the page goes)
    const now = await headingTop(page, '/Body/');
    await page.key('z', { ctrl: true });
    eq(await headingOrder(page), one, 'one move undone');
    near(await headingTop(page, '/Body/'), now, 'the heading after undo');
    await page.key('z', { ctrl: true });
    await page.typeKeys('X');
    await page.save();
    eq(env.read('main.tex'), text, 'the sections as they were');
    eq(env.read('sections/body.tex'), BODY.replace('{Body}', '{XBody}'), 'the cursor was in the heading');
  },
  async 'menus: the arrows and Enter choose, and the cursor stays in the text'(env, page) {
    await page.select('lazy dog', 'end');
    await page.click('#menubtn');
    await page.key('ArrowDown'); await page.key('ArrowDown'); await page.key('ArrowUp');
    eq(await page.eval(`document.querySelector('.menu-at').id`), 'openbtn', 'the entry marked');
    await page.key('Escape');
    await page.key('m', { ctrl: true, alt: true });
    await page.key('ArrowUp');
    eq(await page.eval(`document.querySelectorAll('.menu-at').length + document.querySelector('.menu-at').id`), '1help', 'up from nowhere: the last');
    await page.key('ArrowUp'); await page.key('ArrowDown'); await page.key('Enter');
    await page.waitFor(visible('#helpbox'), 2000, 'Help opened');
    await page.key('Escape');
    await page.typeKeys('gy');
    has(await page.pageText(), 'lazy doggy', 'typing goes on where it was');
  },
  async 'the changes view keeps its controls in sight, and the header its places'(env, page) {
    const seen = (id) => page.eval(`(() => { const r = $('${id}').getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth; })()`);
    const places = () => page.eval(`JSON.stringify([...document.querySelectorAll('#bar button')].filter((b) => b.getClientRects().length).map((b) => [b.id, Math.round(b.getBoundingClientRect().left)]))`);
    try {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1110, height: 800, deviceScaleFactor: 1, mobile: false });
      await typeAt(page, 'lazy dog', ' too');
      const before = await places();
      await page.key('v', { ctrl: true, alt: true });
      await page.waitFor(`!$('#diffnav').hidden`, 5000, 'the diff');
      await sleep(150);
      for (const id of ['#diffleave', '#diffnext', '#diffbase']) eq(await seen(id), true, id + ' in sight');
      await page.click('#diffleave');
      await page.waitFor('!DIFF.on', 3000, 'the way out');
      await page.eval('toggleSidebar(true)'); await sleep(200);
      eq(await places(), before, 'with the left column');
      await page.eval('toggleSidebar(false)');
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1110, height: 800, deviceScaleFactor: 1, mobile: false });
      await sleep(200);
      eq(await places(), before, 'the places of the controls');
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); await page.eval('toggleSidebar(false)'); }
  },
  async 'sidebar: the entry clicked is the one marked, and Back brings the cursor back too'(env, page) {
    try {
      await page.select('lazy dog', 'end');
      await page.eval('toggleSidebar(true)');
      for (const name of ['Body', 'Conclusion', 'Introduction', 'Related work']) {
        await page.click(`js:[...document.querySelectorAll('.sb-item')].find((r) => r.querySelector('.sb-text').textContent === '${name}')`);
        await sleep(150);
        eq(await page.eval(`document.querySelector('.sb-item.current .sb-text').textContent`), name, 'the entry marked');
      }
      for (let i = 0; i < 4; i++) await page.key('ArrowLeft', { alt: true });
      await page.typeKeys('gy');
      has(await page.pageText(), 'lazy doggy', 'typed where the reading was left');
    } finally { await page.eval('toggleSidebar(false)'); }
  },
  async 'section tools: a heading goes without a question, Enter merges, To file only where it does something'(env, page) {
    eq(await page.eval(`ORDER.filter((s) => s.kind === 'heading').map((s) => [...s.el.querySelectorAll('.tools button')].some((b) => b.textContent === 'To file' && !b.hidden)).join()`),
      'true,true,false,false,true', 'To file (Body has its file, a subsection gets none)');
    await page.select('Conclusion', 'end');
    await page.key('x', { ctrl: true, alt: true });
    hasNot(await headingOrder(page), 'Conclusion', 'the heading');
    eq(page.dialogs.length, 0, 'questions');
    await page.key('z', { ctrl: true });
    await page.select('Related work', 'end');
    await page.key('j', { ctrl: true, alt: true });
    await page.waitFor(visible('#askbox'), 2000, 'the merge question');
    await sleep(100);
    await page.key('Enter');
    await page.waitFor(`$('#askbox').hidden`, 2000, 'answered');
    await page.save();
    eq(env.read('main.tex'), MAIN.replace('\\section{Related work}\n', ''), 'only the heading went');
  },
  async 'a block\'s menu stays inside the window, and the arrows choose in it'(env, page) {
    try {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 520, deviceScaleFactor: 1, mobile: false });
      await sleep(200);
      await page.select('A second paragraph', 'end');
      await page.key('a', { ctrl: true, alt: true });
      await page.waitFor(`!$('#menu').hidden`, 2000, 'the menu');
      const r = await page.eval(`(() => { const r = $('#menu').getBoundingClientRect(); return JSON.stringify([r.top >= chromeBottom(), r.bottom <= innerHeight, r.right <= innerWidth]); })()`);
      eq(r, '[true,true,true]', 'inside the window');
      await page.key('ArrowDown'); await page.key('Enter');
      await page.waitFor(`$('#menu').hidden`, 2000, 'chosen');
      await page.type('Added by the keyboard.');
      await page.save();
      eq(env.read('main.tex'), MAIN.replace('encryption schemes.\n', 'encryption schemes.\n\nAdded by the keyboard.\n'), 'a new paragraph');
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  },
  async 'Files: a click on a name goes to it, and Back with nowhere to go stays in the paper'(env, page) {
    const href = await page.eval('location.href');
    await page.key('ArrowLeft', { alt: true });
    await page.select('lazy dog', 'end');
    await page.key('ArrowLeft', { alt: true });
    await sleep(300);
    eq(await page.eval('location.href'), href, 'still the paper');
    await page.eval('openFiles()');
    await page.waitFor(`document.querySelectorAll('#files-list .file-name.go').length > 1`, 3000, 'the files');
    await page.click(`js:[...document.querySelectorAll('#files-list .file-name.go')].find((n) => n.textContent === 'sections/body.tex')`);
    eq(await page.eval(`$('#filesbox').hidden && NAV.back.length`), 1, 'gone there, with a way back');
  },
  async 'one file per section: a section below a \\FloatBarrier has its file already, and undo does not move the page'(env, page) {
    const body = '\\FloatBarrier\n' + BODY;
    fs.writeFileSync(path.join(env.paper, 'sections/body.tex'), body);
    await page.eval(`location.reload()`);
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.some((s) => s.src.includes('FloatBarrier'))`, 8000, 'the paper read again');
    await sleep(400);
    await page.eval('splitAllSections()');
    const plan = page.dialogs.join('\n');
    has(plan, 'Related work', 'a section of main.tex gets a file');
    hasNot(plan, 'Body', 'the section below the barrier keeps its own');
    const y = await page.eval('scrollY');
    await page.key('z', { ctrl: true });
    await sleep(400);
    near(await page.eval('scrollY'), y, 'the place after undo');
    await page.save();
    untouched(env, 'main.tex');
    eq(env.read('sections/body.tex'), body, 'its file');
    // and it moves with its file
    await page.select('Body', 'end');
    await page.key('ArrowUp', { ctrl: true, alt: true });
    await page.save();
    eq(env.read('sections/body.tex'), body, 'its file after a move');
    const t = env.read('main.tex');
    if (t.indexOf('\\input{sections/body}') > t.indexOf('{Related work}')) throw new Error('the \\input did not move up');
  },
  async 'history opens on the last save, and Keys on a search'(env, page) {
    await typeAt(page, 'lazy dog', ' one'); await page.save();
    await page.eval('openHistory()');
    await page.waitFor(`document.activeElement.classList.contains('hist-item') && document.querySelectorAll('#history-detail .hist-actions button').length === 2`, 4000, 'the last save shown, with its row focused');
    await page.key('Escape');
    await page.eval('openKeys()');
    await page.waitFor(`document.activeElement === $('#keys-q')`, 2000, 'the search');
    await page.type('merge');
    const rows = await page.eval(`[...document.querySelectorAll('#keys-list .keyrow')].map((r) => r.textContent.toLowerCase())`);
    if (!rows.length || rows.length > 6 || !rows.every((r) => r.includes('merge'))) throw new Error('rows: ' + rows.join(' | '));
    await page.key('Escape');
  },
});

// how the page looks beside the PDF
Object.assign(TESTS, {
  async 'look: a part that this version leaves out is greyed and tagged, takes no number, and is edited as any text'(env, page) {
    const text = MAIN.replace('\\begin{document}', '\\newif\\iffull\\fullfalse\n\\newif\\ifsub\\subtrue\n\\begin{document}')
      .replace('lazy dog.', 'lazy dog\\iffull, long tail\\else, short tail\\fi. \\ifsub Kept words.\\else Dropped words.\\fi')
      .replace('\\input{sections/body}', '\\iffull\n\\section{Only Full}\n\nWhole block out.\n\\fi\n\n\\section{Next One}\n\n\\input{sections/body}');
    env.write('main.tex', text);
    await page.waitFor(`document.querySelectorAll('#doc .chip.offmark').length === 3`, 8000, 'three tags');
    eq(await page.eval(`JSON.stringify(DOC.flags)`), '{"full":false,"sub":true}', 'the switches');
    eq(await page.eval(`[...CSS.highlights.get('leftout')].map((r) => r.toString().trim()).filter((s) => s.length > 3).slice(0, 2).join('|')`), ', long tail|Dropped words.', 'the greyed text');
    has(await page.eval(`document.querySelector('#doc .chip.offmark').title`), '\\iffull is off', 'the reason');
    const head = (t) => page.eval(`(() => { const h = [...document.querySelectorAll('#doc .seg.heading')].find((e) => e.textContent.includes('${t}')); return (h.querySelector('.num') || {}).textContent + ' ' + h.classList.contains('leftout'); })()`);
    eq(await head('Only Full'), 'undefined true', 'its heading has no number');
    has(await head('Next One'), ' false', 'the next heading is printed');
    eq(await dirty(page), 0, 'marking edits nothing');
    await page.select('long tail', 'end'); await page.typeKeys('s'); await page.save();
    eq(env.read('main.tex'), text.replace('long tail', 'long tails'), 'only the typed letter');
  },
  async 'look: a switch without its \\fi greys nothing, and one set again in the body is left alone'(env, page) {
    env.write('main.tex', MAIN.replace('\\begin{document}', '\\newif\\iffull\\fullfalse\n\\newif\\ifb\\bfalse\n\\begin{document}\n\\btrue')
      .replace('lazy dog.', 'lazy dog. \\ifb Words.\\fi \\iffull And on'));
    await page.waitFor(`DOC.flags && 'full' in DOC.flags`, 8000, 'the switches');
    eq(await page.eval(`JSON.stringify(DOC.flags)`), '{"full":false}', 'b has no single value');
    eq(await page.eval(`document.querySelectorAll('#doc .offmark, #doc .leftout').length`), 0, 'nothing greyed');
  },
  async 'look: a hand-written bibliography is a list under its heading, edited in place'(env, page) {
    const text = MAIN.replace('\\end{document}', '\\begin{thebibliography}{9}\n\\bibitem{A} A. Author. A book. 2020.\n\\bibitem{B} B. Author. Other. 2021.\n\\end{thebibliography}\n\\end{document}');
    env.write('main.tex', text);
    await page.waitFor(`!!document.querySelector('#doc .chip.bibhead')`, 8000, 'the heading');
    eq(await page.eval(`document.querySelector('#doc .bibhead').closest('.para').querySelectorAll('.li').length`), 2, 'two entries');
    hasNot(await page.pageText(), 'thebibliography', 'the page');
    await page.select('A book', 'end'); await page.typeKeys('let'); await page.save();
    eq(env.read('main.tex'), text.replace('A book', 'A booklet'), 'only the typed letters');
  },
  async 'look: the keywords of an abstract, and a macro defined in a table'(env, page) {
    env.write('main.tex', MAIN.replace('lazy dog.', 'lazy dog.\n\n\\begin{abstract}\nWe do. \\keywords{alpha \\and beta}\n\\end{abstract}\n\n\\begin{table}\n\\newcommand{\\TUf}[1]{\\mbox{\\textsf{UF-}#1}}\n\\begin{tabular}{ll}\na & \\TUf{1} \\\\\n\\end{tabular}\n\\caption{Mine}\n\\end{table}'));
    await page.waitFor(`!!document.querySelector('#doc .chip.kwds')`, 8000, 'the keywords');
    eq(await page.eval(`document.querySelector('#doc .kwds').textContent`), 'Keywords: alpha · beta', 'as printed');
    await page.waitFor(`(document.querySelector('#doc .seg.table .textmacro') || {}).textContent === 'UF-1'`, 8000, 'the macro');
  },
  async 'look: page marks follow the text, not the floats, and a phrase repeated later does not move them'(env, page) {
    const w = (s) => (s + ' ').repeat(3).trim();
    const paras = ['alpha beta gamma delta epsilon', 'one two three four five six', 'red green blue yellow black', 'north south east west centre'].map(w);
    const float = '\\begin{table}\n\\begin{tabular}{l}\na\n\\end{tabular}\n\\caption{Far away caption with quite a few words in it to be found}\n\\end{table}';
    env.write('main.tex', MAIN.replace(/(\\begin\{document\})[^]*(\\end\{document\})/, (m, a, b) => [a, paras[0], float, paras[1], paras[2], paras[3], b].join('\n\n')));
    await page.waitFor(`ORDER.some((s) => s.edit && s.edit.textContent.startsWith('north'))`, 8000, 'the text');
    const at = await page.eval(`(() => { const l = (s) => s.toLowerCase().replace(/[^a-z]/g, ''); const p = ${JSON.stringify(paras)};
      DOC.pages = {}; DOC.pdftext = [l(p[0] + p[1]), l(p[2]), l('Far away caption with quite a few words in it to be found'), '', '', '', l(p[3] + p[0] + p[1])];
      layoutPages($('#doc')); return ORDER.filter((s) => s.el && s.page).map((s) => s.page).join(); })()`);
    eq(at, '1,1,1,2,7', 'the pages');
  },
  async 'look: the mark of an underfull box covers no text, in one column and in two'(env, page) {
    const free = `(async () => { const s = ORDER.find((x) => x.edit && x.edit.textContent.includes('lazy'));
      // (the report of a build that ends meanwhile takes the mark away: again)
      for (let i = 0; i < 50 && !s.el.querySelector('.boxbadge'); i++) {
        markBoxes([{ file: s.file, from: s.line, to: s.lastLine || s.line, kind: 'underfull', box: 'hbox', amount: 'badness 3118' }]);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));   // the mark is drawn with the next frame
      }
      const r = s.el.querySelector('.boxbadge').getBoundingClientRect(), t = s.edit.getBoundingClientRect(); return r.width > 0 && r.left >= t.right; })()`;
    eq(await page.eval(free), true, 'one column');
    await page.eval('setCols(true)');
    await sleep(200);
    eq(await page.eval(free), true, 'two columns');
  },
  async 'look: an item that ends in a displayed formula leaves no empty line, and text can follow it'(env, page) {
    const text = MAIN.replace('lazy dog.', 'lazy dog.\n\n\\begin{enumerate}\n  \\item First\n  \\[ x \\le y \\]\n  \\item Second\n\\end{enumerate}');
    env.write('main.tex', text);
    await page.waitFor(`document.querySelectorAll('#doc .li').length >= 2 && !!document.querySelector('#doc .li .katex-display, #doc .li .display')`, 8000, 'the list');
    eq(await page.eval(`(() => { const d = document.querySelector('#doc .li .display'), li = d.closest('.li'); return li.getBoundingClientRect().bottom - d.getBoundingClientRect().bottom < 14; })()`), true, 'no empty line');
    await page.select('Second', 'start'); await page.key('ArrowLeft'); await page.typeKeys('Z');
    await page.save();
    eq(env.read('main.tex'), text.replace('\\]\n  \\item', '\\]\n  Z\\item'), 'one letter added, after the formula');
  },
});

// a click on a piece of the authors: again if the page moved under it (it
// still settles after its first drawing on a loaded machine)
async function clickFront(page, sel) {
  for (let i = 0; i < 5 && !(await page.eval(`!!document.querySelector('.authoredit')`)); i++) { await page.click(sel); await sleep(100); }
  await page.waitFor(`!!document.querySelector('.authoredit')`, 1000, 'the field');
}
Object.assign(TESTS, {
  async 'authors: a name, an affiliation and an address are edited on the page, one is added and one removed'(env, page) {
    const text = MAIN.replace('{article}', '{llncs}').replace('\\begin{document}', '\\title{T}\n\\author{Ann One\\inst{1} \\and\n  Bo Two\\inst{2}}\n\\institute{Uni A\\\\ \\email{ann@a.org} \\and Uni B}\n\\begin{document}');
    env.write('main.tex', text);
    await page.waitFor(`document.querySelectorAll('#doc .docauthors .name').length === 2`, 8000, 'the authors');
    const edit = async (sel, typed, key = 'Enter') => { await clickFront(page, sel); await page.key('a', { ctrl: true }); if (typed) await page.type(typed); else await page.key('Delete'); await page.key(key); };
    await edit('.docauthors .name', 'Nobody', 'Escape');
    eq(await dirty(page), 0, 'Esc changes nothing');
    await edit('.docauthors .name', 'Ann Won');
    await edit(`js:[...document.querySelectorAll('.docauthors .affil')].pop()`, 'Uni Z');
    await edit('.docauthors .email', 'won@a.org');
    await page.save();
    const want = text.replace('Ann One', 'Ann Won').replace('Uni B', 'Uni Z').replace('ann@a.org', 'won@a.org');
    eq(env.read('main.tex'), want, 'only the pieces edited');
    const before = env.read('main.tex');
    await clickFront(page, '.docauthors .addauthor');
    await page.type('Cy New, Uni N, cy@n.org'); await page.key('Enter');
    eq(await page.eval(`[...document.querySelectorAll('.docauthors .name')].map((n) => n.textContent).join()`), 'Ann Won,Bo Two,Cy New', 'three authors');
    await page.save();
    eq(env.read('main.tex'), before.replace('Bo Two\\inst{2}}', 'Bo Two\\inst{2} \\and Cy New\\inst{3}}').replace(' \\and Uni Z}', ' \\and Uni Z \\and Uni N \\email{cy@n.org}}'), 'the new author in the LaTeX');
    await edit(`js:[...document.querySelectorAll('.docauthors .name')].pop()`, '');
    await page.save();
    eq(env.read('main.tex'), before, 'taken out with their affiliation');
    await page.key('z', { ctrl: true });
    eq(await page.eval(`document.querySelectorAll('.docauthors .name').length`), 3, 'Undo brings the author back');
  },
  async 'authors: in an IEEE paper only the clicked copy of an affiliation changes'(env, page) {
    const text = MAIN.replace('{article}', '{IEEEtran}').replace('\\begin{document}', '\\begin{document}\n\\title{T}\n\\author{\\IEEEauthorblockN{Ann}\n\\IEEEauthorblockA{Uni, Town \\\\ a@x.org}\n\\and\n\\IEEEauthorblockN{Bo}\n\\IEEEauthorblockA{Uni, Town}}\n\\maketitle');
    env.write('main.tex', text);
    await page.waitFor(`document.querySelectorAll('#doc .docauthors .affil').length === 2`, 8000, 'both affiliations show');
    await clickFront(page, `js:[...document.querySelectorAll('.docauthors .affil')].pop()`);
    await page.key('End'); await page.type('ship'); await page.key('Enter');
    eq(await page.eval(`[...document.querySelectorAll('.docauthors .affil')].map((n) => n.textContent).join('|')`), 'Uni, Town|Uni, Township', 'on the page');
    await page.save();
    eq(env.read('main.tex'), text.replace('{Uni, Town}', '{Uni, Township}'), 'in the file');
  },
  async 'New paper: Enter creates it, a % in the title is escaped, the caret is in the introduction, authors can be added'(env, page) {
    const parent = path.join(env.dir, 'papers2');
    fs.mkdirSync(parent);
    await page.eval('openNewPaper()');
    await page.waitFor(`!$('#newbox').hidden && $('#new-venue').options.length > 3`, 4000, 'the dialog');
    await page.eval(`$('#new-parent').value = ${JSON.stringify(parent)}; $('#new-venue').value = 'ieee'; document.querySelector('input[name=new-cb][value=none]').checked = true; $('#new-ptitle').value = '100% & more'; $('#new-name').focus()`);
    await page.key('Enter');
    await page.waitFor(`DOC && /100-more/.test(DOC.path) && $('#newbox').hidden`, 15000, 'made without a name: the folder follows the title');
    await page.eval('openNewPaper()');
    await page.waitFor(`!$('#newbox').hidden && $('#new-venue').options.length > 3`, 4000, 'the dialog again');
    await page.eval(`$('#new-parent').value = ${JSON.stringify(parent)}; $('#new-venue').value = 'ieee'; document.querySelector('input[name=new-cb][value=none]').checked = true; $('#new-ptitle').value = '100% & more'; $('#new-more').hidden = false; $('#new-name').focus()`);
    await page.type('pct'); await page.key('Enter');
    await page.waitFor(`DOC && DOC.path && DOC.path.includes('pct') && $('#newbox').hidden && !!document.querySelector('.doctitle')`, 15000, 'the paper');
    const file = path.join(parent, 'pct', 'main.tex');
    has(fs.readFileSync(file, 'utf8'), '\\title{100\\% \\& more}', 'escaped');
    eq(await page.eval(`document.querySelector('.doctitle').textContent + '|' + $('#title').textContent`), '100% & more|100% & more', 'the title');
    await page.type('First words.');
    await clickFront(page, '.noauthors'); await page.type('Ann Author, Uni A, a@x.org'); await page.key('Enter');
    await page.save();
    has(fs.readFileSync(path.join(parent, 'pct', 'sections', '01-introduction.tex'), 'utf8'), '\n\nFirst words.\n', 'typed over the placeholder');
    has(fs.readFileSync(file, 'utf8'), '\\else\n\\author{\\IEEEauthorblockN{Ann Author}\n\\IEEEauthorblockA{Uni A \\\\ a@x.org}}\n\\fi', 'the author in the named branch');
    has(await page.eval(`document.querySelector('.docauthors').textContent`), 'Ann Author', 'and on the page, not the anonymous one');
  },
  async 'Keys: a change works without Save, a plain letter is refused, a clash names the other action'(env, page) {
    const row = (t) => `js:[...document.querySelectorAll('#keys-list .keyrow')].find((r) => r.textContent.startsWith('${t}')).querySelector('button')`;
    await page.eval('openKeys()');
    await page.waitFor(`document.activeElement.id === 'keys-q'`, 2000, 'the search box has the focus');
    await page.type('footnote');
    eq(await page.eval(`[...document.querySelectorAll('#keys-list .keyrow')].every((r) => /footnote/i.test(r.textContent))`), true, 'filtered');
    await page.click(row('Footnote'));
    await page.key('k');
    has(await page.eval(`$('#toasts').textContent`), 'alone is for writing', 'the reason');
    await page.key('b', { ctrl: true });
    await page.waitFor(`/Same key as: Bold/.test($('#keys-list').textContent)`, 4000, 'the clash');
    await page.key('Escape');
    await page.waitFor(`$('#keysbox').hidden`);
    await sleep(200);
    const cfg = () => JSON.parse(fs.readFileSync(path.join(env.dir, 'config', 'paper-editor', 'keys.json'), 'utf8'));
    eq(JSON.stringify(cfg()), '{"footnote":["C-b"]}', 'kept though closed with Esc');
    hasNot(await page.eval(`$('#toasts').textContent`), 'closed', 'closing a dialog says nothing');
    await page.eval('openKeys()');
    await page.click(`js:document.querySelector('#keys-list .keyback:not([style*=hidden])')`);
    await sleep(200);
    eq(JSON.stringify(cfg()), '{}', 'Default takes it back');
  },
  async 'Paper dialog: opens on the title also with earlier versions, Ctrl+S saves it, a venue keeps the place'(env, page) {
    await page.eval(`fetch('/api/metadata', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ title: 'Corrected' }) }).then(() => openPaper())`);
    await page.waitFor(`!$('#paperbox').hidden`);
    await page.key('End'); await page.type('!');
    eq(await page.eval(`MD.data.title + document.activeElement.type`), 'Corrected!text', 'typing goes to the title');
    await page.key('s', { ctrl: true });
    await page.waitFor(`!MD.dirty`, 4000, 'saved');
    await page.eval(`$('#paperbox').style.maxHeight = '300px'; $('#md-body').scrollTop = 9999`);
    const y = await page.eval(`$('#md-body').scrollTop`);
    await page.eval(`(() => { const s = document.querySelector('#md-body .target'); s.value = 'iacrcc'; s.dispatchEvent(new Event('change')); })()`);
    if (Math.abs(await page.eval(`$('#md-body').scrollTop`) - y) > 80 || !y) throw new Error('the dialog jumped to its top');
    untouched(env, 'main.tex', 'sections/body.tex');
  },
  async 'Open: a title in a preamble file is listed, Enter opens the paper before; a dialog leaves the toolbar in place'(env, page) {
    env.write('pre.tex', '\\title{From \\emph{the} Preamble}\n');
    env.write('main.tex', MAIN.replace('\\begin{document}', '\\input{pre}\n\\begin{document}'));
    const open = async (n) => { await page.eval(`openProject(${JSON.stringify(env.paper)}, '${n}')`); await page.waitFor(`DOC && DOC.main === '${n}' && $('#openbox').hidden`, 8000, n); };
    await open('other.tex'); await open('main.tex');
    await page.eval('scrollTo(0, 200)');
    await page.key('o', { ctrl: true });
    await page.waitFor(`!$('#openbox').hidden && !!document.activeElement.closest('.open-paper')`, 4000, 'the list');
    eq(await page.eval(`Math.round($('#chrome').getBoundingClientRect().top)`), 0, 'the toolbar');
    has(await page.eval(`document.querySelector('.open-paper.current').textContent`), 'From the Preamble', 'the title');
    await page.key('Enter');
    await page.waitFor(`DOC && DOC.main === 'other.tex' && $('#openbox').hidden`, 8000, 'Enter opens the other one');
    eq(await page.eval('scrollY'), 0, 'from its top');
  },
  async 'reading: the bullets of a list are not read'(env, page) {
    env.write('main.tex', MAIN.replace('lazy dog.', 'lazy dog.\n\n\\begin{itemize}\n\\item First one\n\\item Second one\n\\end{itemize}\n'));
    await page.waitFor(`document.querySelectorAll('#doc .itemmark').length === 2`, 8000, 'the list');
    const t = await page.eval(`speechMap(ORDER.find((s) => s.edit && s.edit.textContent.includes('First one')).edit).text.replace(/\\s+/g, ' ').trim()`);
    eq(t.startsWith('First one ; Second one'), true, 'what is read: ' + t);
  },
});

// Figures, images, captions and tables, as a paper author uses them.
const TABLE = ['\\begin{table}[t]', '\\centering', '\\begin{tabular}{l|c}', '  \\toprule', '  Name & Size \\\\', '  \\midrule',
  '  foo & 3 \\\\', '  bar & 4 \\\\', '  \\bottomrule', '\\end{tabular}', '\\caption{Sizes.}', '\\end{table}'].join('\n');
const withTable = (t = TABLE) => MAIN.replace('Final words of the paper.', t + '\n\nFinal words of the paper.');
async function openTable(env, page, t) {
  env.write('main.tex', withTable(t));
  await page.waitFor(`ORDER.some((s) => s.kind === 'table' && s.el)`, 8000, 'the table');
  await page.click(`js:ORDER.find((s) => s.kind === 'table').el.querySelector('.tools button[title^="Edit"]')`);
  await page.waitFor(`document.activeElement.closest('table.cells td')`, 4000, 'the cursor in a cell');
}
const tool = (row, text) => `js:[...document.querySelectorAll('table.cells tr')].filter((r) => r.querySelector('td[contenteditable=true]'))[${row}].querySelector('.rowtools').querySelectorAll('button')[${['+ row', 'Line', '↑', '↓', 'Delete'].indexOf(text)}]`;
Object.assign(TESTS, {
  async 'table cells: digits are typed, Tab and Enter move and add rows, only edited bytes change'(env, page) {
    await openTable(env, page);
    await page.key('Tab'); await page.typeKeys('15'); await page.key('Enter'); await page.typeKeys('62');
    eq(await page.eval('FV.tab'), 'cells', 'a digit does not change the tab');
    await page.key('Enter'); await page.key('Tab');   // from the last cell: a new row
    await page.typeKeys('baz'); await page.key('Tab'); await page.typeKeys('7 % &'); await page.key('Enter');
    await page.key('z', { ctrl: true });              // the row that Enter added
    await page.key('Enter', { ctrl: true }); await page.save();
    eq(env.read('main.tex'), withTable(TABLE.replace('Name & Size', 'Name & 15').replace('foo & 3', 'foo & 62').replace('  bar & 4 \\\\', '  bar & 4 \\\\\n  baz & 7 \\% \\& \\\\')), 'saved');
  },
  async 'table cells: a formula and a command typed in a cell are not escaped'(env, page) {
    await openTable(env, page);
    await page.typeKeys('$x_1$ is '); await page.typeKeys('\\emph{big}');
    has(await page.eval('figureWithEdits()'), '  $x_1$ is \\emph{big} & Size', 'the cell');
  },
  async 'table cells: columns, alignment, lines and rows from their buttons'(env, page) {
    await openTable(env, page);
    const src = () => page.eval('figureWithEdits()');
    await page.click(`js:document.querySelector('.coltools button')`);        // + after the first column
    await page.typeKeys('new');
    has(await src(), '{l|l|c}', 'the spec'); has(await src(), 'Name & new & Size \\\\', 'the row');
    await page.eval(`(() => { const s = document.querySelectorAll('.coltools select')[1]; s.value = 'r'; s.onchange(); })()`);
    has(await src(), '{l|r|c}', 'aligned right');
    await page.click(`js:document.querySelectorAll('.coltools button')[3]`);  // ✕ of the second
    eq(await src(), TABLE, 'the column is gone, the rest as it was');
    await page.click(tool(1, 'Line')); has(await src(), 'foo & 3 \\\\\n  \\midrule\n  bar', 'a line under the row');
    await page.click(tool(1, 'Line')); eq(await src(), TABLE, 'and off again');
    await page.click(tool(1, '↓')); has(await src(), '\\midrule\n  bar & 4 \\\\\n  foo & 3', 'the row moved, the line did not');
    await page.key('ArrowUp', { alt: true }); await page.click(tool(0, 'Delete'));
    has(await src(), '\\toprule\n  ', 'the top line stays'); hasNot(await src(), 'Name', 'the header row');
    eq(await page.eval(`!!document.activeElement.closest('table.cells td')`), true, 'the cursor is still in a cell');
    for (let i = 0; i < 12; i++) await page.key('z', { ctrl: true });
    eq(await src(), TABLE, 'Ctrl+Z takes every step back');
    await page.key('y', { ctrl: true }); has(await src(), '{l|l|c}', 'Ctrl+Y does the first again');
  },
  async 'table cells: \\multicolumn shows its text and follows a new column'(env, page) {
    await openTable(env, page, TABLE.replace('foo & 3', '\\multicolumn{2}{c}{wide}').replace('  bar', '  \\cmidrule{1-2}\n  bar'));
    eq(await page.eval(`document.querySelector('table.cells td[colspan="2"][contenteditable]').textContent`), 'wide', 'its text');
    await page.click(`js:document.querySelector('.coltools button')`);
    const s = await page.eval('figureWithEdits()');
    has(s, '\\multicolumn{3}{c}{wide}', 'over three columns'); has(s, '\\cmidrule{1-3}', 'the partial line too');
  },
  async 'table cells: cells pasted from a spreadsheet fill the grid'(env, page) {
    await openTable(env, page);
    await page.key('ArrowDown'); await page.key('ArrowDown');
    await page.eval(`(() => { const d = new DataTransfer(); d.setData('text/plain', 'a\\tb\\t$x^2$\\nc\\td\\t5%\\n');
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
    const s = await page.eval('figureWithEdits()');
    has(s, '  a & b & $x^2$ \\\\\n  c & d & 5\\% \\\\\n  \\bottomrule', 'the pasted rows'); has(s, 'foo & 3', 'the row above is not touched');
  },
  async 'a new table has lines and a label of its own, and tables without a label are numbered'(env, page) {
    env.write('main.tex', withTable());
    await page.waitFor(`ORDER.some((s) => s.kind === 'table' && s.el)`, 8000, 'the table');
    eq(await page.eval(`ORDER.find((s) => s.kind === 'table').el.querySelector('.capnum').textContent`), 'Table 1. ', 'numbered by its place');
    await page.eval(`(() => { const s = ORDER.find((s) => s.kind === 'table'); for (let i = 0; i < 2; i++) structural(() => { insertAfter(ORDER.find((s) => s.kind === 'table'), TABLEPAGE.source()); return null; }); })()`);
    await page.save();
    const text = env.read('main.tex');
    has(text, '\\label{tab:table}', 'a label'); has(text, '\\label{tab:table-2}', 'another one'); has(text, '\\toprule\n    &', 'lines');
  },
  async 'a figure moves past a block and back, with the cursor in its caption'(env, page) {
    env.write('main.tex', withTable());
    await page.waitFor(`ORDER.some((s) => s.kind === 'table' && s.el)`, 8000, 'the table');
    const quote = '\\begin{quote}\nA quoted sentence from another paper.\n\\end{quote}\n\n';
    await page.select('Sizes.', 'end');
    await page.key('ArrowDown', { ctrl: true, alt: true });
    eq(await dirty(page), 0, 'it does not pass the block with the bibliography');
    await page.key('ArrowUp', { ctrl: true, alt: true });
    await page.typeKeys('!');
    await page.save();
    const typed = withTable(TABLE.replace('Sizes.', 'Sizes.!')), table = TABLE.replace('Sizes.', 'Sizes.!') + '\n\n';
    eq(env.read('main.tex'), typed.replace(quote + table, table + quote), 'before the quotation');
    await page.key('ArrowDown', { ctrl: true, alt: true });
    await page.save();
    eq(env.read('main.tex'), typed, 'and back');
  },
  async 'a figure without a caption gets one from its + menu'(env, page) {
    const bare = '\\begin{figure}[t]\n  \\centering\n  \\fbox{x}\n\\end{figure}';
    env.write('main.tex', withTable(bare));
    await page.waitFor(`ORDER.filter((s) => s.kind === 'figure' && s.el).length === 2`, 8000, 'the figure');
    await page.click(`js:ORDER.filter((s) => s.kind === 'figure')[1].el.querySelector('.tools button[title^="Add after"]')`);
    await page.click(`js:[...$('#menu').children].find((b) => b.textContent === 'Caption for this figure')`);
    await page.typeKeys('A box.');
    await page.save();
    eq(env.read('main.tex'), withTable(bare.replace('\n\\end', '\n  \\caption{A box.}\n  \\label{fig:figure}\n\\end')), 'the caption and a label');
  },
  async 'images: shown at once, width set in the window, SVG made a PDF, nothing outside the paper served'(env, page) {
    env.write('main.tex', MAIN.replace('\\usepackage{amsmath}', '\\usepackage{amsmath,graphicx}'));
    await page.waitFor(`FILES[DOC.main].text.includes('graphicx')`, 8000, 'the new preamble');
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await page.select('Final words', 'end');
    await page.eval(`addImages([new File([Uint8Array.from(atob('${png}'), (c) => c.charCodeAt(0))], 'my dot.png', { type: 'image/png' })], caretSeg())`);
    await page.waitFor(`(document.querySelector('.image-preview img') || {}).naturalWidth === 1`, 5000, 'the image itself');
    await page.typeKeys('A dot.');
    await page.click(`js:document.querySelector('.image-preview').closest('.seg').querySelector('.tools button[title^="Edit"]')`);
    await page.waitFor(`!!document.querySelector('.figwidth input')`, 4000, 'the width');
    await page.eval(`(() => { const i = document.querySelector('.figwidth input'); i.value = 40; i.oninput(); i.onchange(); })()`);
    await page.key('Enter', { ctrl: true });
    eq(await page.eval(`document.querySelector('.image-preview img').style.width`), '40%', 'the page follows');
    await page.save();
    has(env.read('main.tex'), '  \\includegraphics[width=0.4\\linewidth]{figures/my-dot.png}\n  \\caption{A dot.}\n  \\label{fig:my-dot}', 'saved');
    const get = (p) => page.eval(`fetch('/image?path=' + encodeURIComponent('${p}')).then((r) => r.status)`);
    eq(await get('figures/my-dot'), 200, 'without its extension');
    eq(await get('main.tex'), 404, 'not an image'); eq(await get('../../../../../usr/share/pixmaps/x.png'), 404, 'outside');
    const svg = await page.eval(`fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ name: 'a.svg', data: btoa('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><circle r="4"/></svg>') }) }).then((r) => r.json())`);
    eq(svg.path ? svg.path : /rsvg-convert/.test(svg.error) && 'figures/a.pdf', 'figures/a.pdf', 'a PDF, or what is missing');
  },
  async 'dropping a file: a line shows where the figure will go'(env, page) {
    const drag = (type, extra = '') => page.eval(`(() => { const s = ORDER.find((s) => s.edit && s.edit.textContent.includes('Other papers')); s.el.scrollIntoView({ block: 'center' });
      const r = s.edit.getBoundingClientRect(), d = new DataTransfer(); d.items.add(new File(['x'], 'a.png', { type: 'image/png' }));
      s.edit.dispatchEvent(new DragEvent('${type}', { dataTransfer: d, bubbles: true, cancelable: true, clientX: r.left + 9, clientY: r.top + 5 }));
      return [s.el.classList.contains('drop-after'), $('#doc').classList.contains('dropping')].join(); })()`);
    eq(await drag('dragover'), 'true,true', 'under the block');
    eq(await drag('dragleave'), 'false,false', 'gone when the file leaves the window');
  },
});

// ------------------------------------------------ inserting and editing text
const INSERT_TEX = String.raw`\documentclass{article}
\usepackage{amsmath}
\newtheorem{theorem}{Theorem}
\begin{document}
\section{Start}
The quick brown fox jumps over the lazy dog and $x^2$ is here.

\section{Middle part}\label{sec:mid}
\begin{theorem}
Every fox jumps.
\end{theorem}

\begin{theorem}\label{thm:two}
Every dog sleeps, see \cite{A}.
\end{theorem}

\begin{table}[t]
  \centering
  \begin{tabular}{lr}
    \hline
    one & 1 \\
    two & 2 \\
    \hline
  \end{tabular}
  \caption{Some numbers}
\end{table}

Final words here.

\begin{thebibliography}{1}
\bibitem{A} A. Author. A book on foxes. 2020.
\bibitem{B} B. Writer. A book on dogs. 2021.
\end{thebibliography}
\end{document}
`;
const insertFresh = async (env, page) => { await mergeFresh(env, page, { 'main.tex': INSERT_TEX }); };
function insertChange(env, ...pairs) {
  let want = INSERT_TEX;
  for (const [a, b] of pairs) { if (!want.includes(a)) throw new Error('test bug: ' + a); want = want.replace(a, () => b); }
  eq(env.read('main.tex'), want, 'main.tex after saving');
}
const chipAt = (src) => `js:[...document.querySelectorAll('#doc .chip')].find((c) => c.dataset.src === ${JSON.stringify(src)})`;
const drawerOpen = (page) => page.waitFor(visible('#drawer'), 4000, 'the drawer');
const drawerShut = (page) => page.waitFor(`$('#drawer').hidden`, 4000, 'the drawer to close');
Object.assign(TESTS, {
  async 'insert: Ctrl+B, words, Ctrl+B, more words: only the first are bold'(env, page) {
    await insertFresh(env, page);
    await page.select('lazy dog', 'end');
    await page.typeKeys(' so ');
    await page.key('b', { ctrl: true });
    await page.typeKeys('very bold');
    await page.key('b', { ctrl: true });
    await page.typeKeys(' plain');
    await page.save();
    insertChange(env, ['lazy dog', 'lazy dog so \\textbf{very bold} plain']);
  },

  async 'insert: Ctrl+B among bold words takes the bold off and keeps the caret; twice in a row leaves nothing; in a word, the word'(env, page) {
    await insertFresh(env, page);
    await page.select('quick brown');
    await page.key('b', { ctrl: true });
    await page.select('quick b', 'end');
    await page.key('b', { ctrl: true });
    await page.typeKeys('X');
    await page.select('Final words', 'end');
    await page.key('b', { ctrl: true });
    await page.key('b', { ctrl: true });
    await page.select('sle', 'end');
    await page.key('i', { ctrl: true });
    await page.save();
    insertChange(env, ['quick brown', 'quick bXrown'], ['sleeps', '\\emph{sleeps}']);
  },

  async 'insert: Enter applies a formula, and typing goes on after it'(env, page) {
    await insertFresh(env, page);
    await page.select('Final words ', 'end');
    await page.key('m', { ctrl: true });
    await drawerOpen(page);
    await page.typeKeys('a+b');
    has(await page.eval(`$('#drawer-hint').textContent`), 'Enter applies', 'said');
    await page.key('Enter');
    await drawerShut(page);
    await page.typeKeys(' and ');
    await page.save();
    insertChange(env, ['Final words ', 'Final words $a+b$ and ']);
  },

  async 'insert: a click elsewhere keeps the edit of a formula; Escape drops it; an empty new one goes'(env, page) {
    await insertFresh(env, page);
    await page.click(chipAt('$x^2$'));
    await drawerOpen(page);
    await page.typeKeys('+1');
    await page.click(`js:ORDER.find((s) => s.src.includes('{Start}')).edit`);
    await drawerShut(page);
    await page.click(chipAt('$x^2+1$'));
    await drawerOpen(page);
    await page.typeKeys('+7');
    await page.key('Escape');
    await page.select('Final', 'end');
    await page.key('m', { ctrl: true });
    await drawerOpen(page);
    await page.click(`js:ORDER.find((s) => s.src.includes('{Start}')).edit`);
    await drawerShut(page);
    await page.save();
    insertChange(env, ['$x^2$', '$x^2+1$']);
  },

  async 'insert: Ctrl+M beside a formula edits it; the dollars typed over come back; an open brace is not applied'(env, page) {
    await insertFresh(env, page);
    await page.eval(`(() => { const c = ${chipAt('$x^2$').slice(3)}; c.closest('[contenteditable=true]').focus(); setCaretAfter(c); })()`);
    await page.key('m', { ctrl: true });
    await drawerOpen(page);
    eq(await page.eval(`$('#drawer-src').value`), 'x^2', 'the formula at the caret');
    await page.eval(`$('#drawer-src').select()`);
    await page.typeKeys('y^{3');
    await page.key('Delete');      // the } that came with the {
    await page.key('Enter');
    eq(await page.eval(`$('#drawer').hidden`), false, 'an open brace: still open');
    has(await page.eval(`$('#toasts').textContent`), 'not closed', 'said why');
    await page.typeKeys('}');
    await page.key('Enter');
    await drawerShut(page);
    await page.save();
    insertChange(env, ['$x^2$', '$y^{3}$']);
  },

  async 'insert: after a displayed equation, typing goes under it, at the end and in the middle of a paragraph'(env, page) {
    await insertFresh(env, page);
    await page.select('Final words here.', 'end');
    await page.key('m', { ctrl: true, shift: true });
    await drawerOpen(page);
    await page.typeKeys('E');
    await page.key('Enter', { ctrl: true });
    await page.typeKeys('By this.');
    await page.select('quick', 'end');
    await page.key('m', { ctrl: true, shift: true });
    await drawerOpen(page);
    await page.typeKeys('F');
    await page.key('Enter', { ctrl: true });
    await page.typeKeys('so ');
    await page.save();
    insertChange(env, ['words here.', 'words here.\n\\[\n  E\n\\]\nBy this.'], ['quick brown', 'quick\n\\[\n  F\n\\]\nso brown']);
  },

  async 'insert: the page scrolls so that the drawer does not cover the new formula'(env, page) {
    const paras = Array.from({ length: 30 }, (_, i) => `Line number ${i} of the text.`).join('\n\n');
    await mergeFresh(env, page, { 'main.tex': INSERT_TEX.replace('Final words here.', () => paras) });
    await page.eval('scrollTo(0, 0)');
    await sleep(200);
    const low = await page.eval(`(() => { const s = ORDER.filter((x) => /^Line number/.test(x.src) && x.el.getBoundingClientRect().bottom < innerHeight - 30).pop(); return s ? s.src : ''; })()`);
    const at = low || 'Line number 0 of the text.';
    await page.eval(`(() => { const s = ORDER.find((x) => x.src === ${JSON.stringify(at)}); const b = s.el.getBoundingClientRect().bottom; scrollBy(0, b - innerHeight + 40); s.edit.focus({ preventScroll: true }); const r = document.createRange(); r.selectNodeContents(s.edit); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.key('m', { ctrl: true });
    await drawerOpen(page);
    await page.typeKeys('x');
    const box = await page.eval(`(() => { const b = $('#drawer-src').getBoundingClientRect(), p = $('#drawer-preview').getBoundingClientRect(), c = drawerChip.getBoundingClientRect(); return { over: Math.round(p.bottom - innerHeight), off: Math.round(Math.abs(b.top - c.top)), under: p.top >= b.bottom, top: b.top - chromeBottom() }; })()`);
    if (box.over > 0 || box.off > 2 || !box.under || box.top < 0) throw new Error('the box is not in its line, or not in the window: ' + JSON.stringify(box));
  },

  async 'insert: a footnote of the selection, cancelled, gives the text back; its preview shows its text'(env, page) {
    await insertFresh(env, page);
    await page.select('fox jumps over');
    await page.command('footnote');
    await drawerOpen(page);
    await page.typeKeys('!');
    eq(await page.eval(`$('#drawer-src').value`), '\\footnote{fox jumps over!}', 'typed at its end');
    has(await page.eval(`$('#drawer-preview').textContent`), 'fox jumps over!', 'the preview');
    await page.key('Escape');
    await drawerShut(page);
    await page.save();
    eq(env.read('main.tex'), INSERT_TEX, 'main.tex');
  },

  async 'insert: the title of a theorem and of a proof, between brackets; none leaves the source alone'(env, page) {
    await insertFresh(env, page);
    const head = (n) => `js:document.querySelectorAll('#doc .chip.thmhead')[${n}]`;
    await page.click(head(1));
    await drawerOpen(page);
    eq(await page.eval(`$('#drawer-delete').hidden`), true, 'a \\begin cannot be deleted alone');
    await page.typeKeys('Sleep');
    await page.key('Enter');
    await drawerShut(page);
    has(await page.eval(`document.querySelectorAll('#doc .chip.thmhead')[1].textContent`), 'Theorem 2 (Sleep)', 'the head keeps its number');
    await page.click(head(0));
    await drawerOpen(page);
    await page.key('Enter');
    await drawerShut(page);
    await page.save();
    insertChange(env, ['\\begin{theorem}\\label{thm:two}', '\\begin{theorem}[Sleep]\\label{thm:two}']);
  },

  async 'insert: LaTeX commands typed by hand become what they say'(env, page) {
    await insertFresh(env, page);
    await page.select('Final words', 'end');
    await page.typeKeys(' \\emph{so} \\ref{thm:two}\\footnote{see $x$ \\textbf{y}} \\nosuch{z}');
    await page.save();
    insertChange(env, ['Final words', 'Final words \\emph{so} \\ref{thm:two}\\footnote{see $x$ \\textbf{y}} \\textbackslash{}nosuch\\{z\\}']);
  },

  async 'insert: a reference to what has no label gives it one, and the caret stays after the reference'(env, page) {
    await insertFresh(env, page);
    const ref = async (q) => {
      await page.command('ref');
      await page.waitFor(visible('#palette'));
      await page.type(q);
      await page.waitFor(`!PAL.busy && PAL.items.length > 0`, 4000, 'something to reference');
      await page.key('Enter');
      await page.waitFor(`$('#palette').hidden`);
      await sleep(100);
    };
    await page.select('Final words', 'end');
    await ref('fox jumps');
    await page.typeKeys(' and');
    await ref('start');
    await page.typeKeys(' ok');
    await page.save();
    insertChange(env, ['Final words', 'Final words \\cref{thm:every-fox-jumps} and \\cref{sec:start} ok'.replace(/\\cref/g, () => '\\ref').replace('words \\ref', 'words~\\ref').replace('and \\ref', 'and~\\ref')],
      ['\\begin{theorem}\nEvery fox', '\\begin{theorem}\\label{thm:every-fox-jumps}\nEvery fox'], ['\\section{Start}', '\\section{Start}\\label{sec:start}']);
  },

  async 'insert: a citation picked beside another joins it; the entries of thebibliography are found'(env, page) {
    await insertFresh(env, page);
    await page.eval(`(() => { const c = document.querySelector('#doc .chip.cite'); c.closest('[contenteditable=true]').focus(); setCaretAfter(c); })()`);
    await page.command('cite');
    await page.waitFor(visible('#palette'));
    await page.type('dogs');
    await page.waitFor(`!PAL.busy && PAL.items.length > 0`, 8000, 'the entry');
    await page.key('Enter');
    await page.waitFor(`$('#palette').hidden`);
    await page.save();
    insertChange(env, [' \\cite{A}', '~\\cite{A,B}']);
  },

  async 'insert: with the drawer open on a reference, Ref changes that reference; on a citation, Cite adds to it'(env, page) {
    await mergeFresh(env, page, { 'main.tex': INSERT_TEX.replace('Final words', () => 'See \\ref{thm:two} for final words') });
    await page.click(chipAt('\\ref{thm:two}'));
    await drawerOpen(page);
    has(await page.eval(`$('#drawer-hint').textContent`), 'picks another', 'said');
    await page.key('r', { ctrl: true, alt: true });
    await page.waitFor(visible('#palette'));
    await page.type('middle');
    await page.waitFor(`!PAL.busy && PAL.items.length > 0`, 4000, 'the section');
    await page.key('Enter');
    await page.waitFor(`$('#palette').hidden && $('#drawer').hidden`);
    await page.typeKeys('!');
    await page.click(chipAt('\\cite{A}'));
    await drawerOpen(page);
    await page.command('cite');
    await page.waitFor(visible('#palette'));
    await page.type('dogs');
    await page.waitFor(`!PAL.busy && PAL.items.length > 0`, 8000, 'the entry');
    await page.key('Enter');
    await page.waitFor(`$('#palette').hidden`);
    await page.save();
    const got = env.read('main.tex');
    has(got, '\\ref{sec:mid}! for final words', 'the reference');
    has(got, '\\cite{A,B}', 'the citation');
  },

  async 'insert: \\( \\), \\[ \\] and $$ $$ typed by hand become formulas; amounts in dollars stay'(env, page) {
    await insertFresh(env, page);
    await page.select('lazy dog', 'end');
    await page.typeKeys(' \\(a_1\\) for $5 or $6');
    await page.select('Every fox jumps.', 'end');
    await page.typeKeys(' \\[ E \\]');
    await sleep(150);        // (after a pause the browser gives another place for the caret)
    await page.typeKeys('so');
    await page.select('words here.', 'end');
    await page.typeKeys(' $$F$$and');
    await page.save();
    insertChange(env, ['lazy dog', 'lazy dog $a_1$ for \\$5 or \\$6'], ['fox jumps.', 'fox jumps.\n\\[\n  E\n\\]\nso'], ['words here.', 'words here.\n\\[\n  F\n\\]\nand']);
  },

  async 'insert: emphasis over words partly emphasised is not nested; a formula deleted in the drawer leaves the caret there'(env, page) {
    await insertFresh(env, page);
    await page.select('quick brown');
    await page.key('i', { ctrl: true });
    await page.eval(`(() => { const em = document.querySelector('#doc .para em[data-prefix]'); const r = document.createRange(); r.setStart(em.previousSibling, 0); r.setEnd(em.nextSibling, 4); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await page.key('i', { ctrl: true });
    await page.click(chipAt('$x^2$'));
    await drawerOpen(page);
    await page.click('#drawer-delete');
    await page.typeKeys('this');
    await page.save();
    insertChange(env, ['The quick brown fox', '\\emph{The quick brown fox}'], ['$x^2$', 'this']);
  },

  async 'insert: one undo takes back LaTeX inserted with the drawer, and footnotes are numbered'(env, page) {
    await insertFresh(env, page);
    await page.select('lazy dog', 'end');
    await page.key('\\', { ctrl: true });
    await drawerOpen(page);
    await page.typeKeys('\\textsc{x}');
    await page.key('Enter', { ctrl: true });
    await drawerShut(page);
    await page.key('z', { ctrl: true });
    await page.save();
    eq(env.read('main.tex'), INSERT_TEX, 'after the undo');
    for (const w of ['Final words', 'lazy dog']) { await page.select(w, 'end'); await page.typeKeys('\\footnote{About ' + w + '.}'); }
    await page.waitFor(`[...document.querySelectorAll('#doc .chip.fnote')].map((c) => c.textContent).join() === '1,2'`, 4000, 'the numbers');
  },

  async 'insert: an undo step asked for while the drawer is open does not keep the empty \\cref{}'(env, page) {
    await insertFresh(env, page);
    await page.select('lazy dog', 'end');
    await page.key('\\', { ctrl: true });
    await drawerOpen(page);
    await page.eval('snapshot()');
    await page.typeKeys('\\textsc{x}');
    await page.eval('snapshot()');
    await page.key('Enter', { ctrl: true });
    await drawerShut(page);
    has(await page.pageText(), 'lazy dog', 'the page');
    await page.key('z', { ctrl: true });
    await page.save();
    eq(env.read('main.tex'), INSERT_TEX, 'after one undo');
  },

  async 'insert: table cells take digits; Tab and Enter move, and add a row; a column goes'(env, page) {
    await insertFresh(env, page);
    await page.eval(`openFigure(ORDER.find((s) => s.kind === 'table'))`);
    await page.waitFor(visible('#figview'));
    await page.typeKeys('12');
    eq(await page.eval('FV.tab'), 'cells', 'a digit is typed, not a tab chosen');
    await page.key('Enter'); await page.key('Tab'); await page.key('Tab');
    await page.typeKeys('new');
    await page.key('Tab');
    await page.typeKeys('3');
    await page.key('Enter', { ctrl: true });
    await page.waitFor(`$('#figview').hidden`);
    await page.save();
    insertChange(env, ['    one & 1 \\\\\n    two & 2 \\\\\n', '    12 & 1 \\\\\n    two & 2 \\\\\n    new & 3 \\\\\n']);
    await page.eval(`openFigure(ORDER.find((s) => s.kind === 'table'))`);
    await page.waitFor(visible('#figview'));
    await page.click(`js:document.querySelector('#fv-body td.rowtools button[title="Delete this row"]')`);
    await page.click(`js:document.querySelector('#fv-body .coltools button[title="Delete this column"]')`);
    await page.key('Enter', { ctrl: true });
    await page.waitFor(`$('#figview').hidden`);
    await page.save();
    insertChange(env, ['{lr}', '{r}'], ['    one & 1 \\\\\n    two & 2 \\\\\n', '    2 \\\\\n    3 \\\\\n']);
  },

  async 'insert: an added image shows at once; the + menu stays on the screen'(env, page) {
    await insertFresh(env, page);
    page.dialogAnswer = false;
    await page.eval(`addImages([new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], 'dot.png', { type: 'image/png' })], ORDER.find((s) => s.src.includes('quick')))`);
    await page.waitFor(`ORDER.some((s) => s.kind === 'figure' && s.el.querySelector('img'))`, 4000, 'the image');
    await page.eval(`addMenu(ORDER[0], { getBoundingClientRect: () => ({ right: 100, top: innerHeight - 20 }) })`);
    eq(await page.eval(`$('#menu').getBoundingClientRect().bottom <= innerHeight`), true, 'the menu ends on the screen');
  },
});

// Writing: the keys at every boundary, moving, undo.  WRITE_BODY replaces the
// first section's text; writeCase puts the cursor, presses keys, and compares the file.
const WRITE_BODY = String.raw`Alpha one is here.
Alpha two has $x^2$ in it.

Beta has \emph{stress} and a note.\footnote{A small note.}

\begin{theorem}\label{thm:a}
Every thing holds.
\end{theorem}

Before the list:
\begin{itemize}
  \item First item.
  \item Second item.
  \item Third item.
\end{itemize}
After the list.

\section{Results}
Epsilon starts.`;
async function writePaper(env, page) {
  const full = FILES['main.tex'].replace(/\\begin\{document\}/, () => '\\newtheorem{theorem}{Theorem}\n\\begin{document}')
    .replace(/The quick brown[\s\S]*?(?=\n\n\\input)/, () => WRITE_BODY);
  if (!full.includes(WRITE_BODY)) throw new Error('test bug: the text was not put in');
  env.write('main.tex', full);
  await page.eval('location.reload()');
  await sleep(300);
  await page.waitFor(`typeof ORDER !== 'undefined' && document.querySelector('#doc') && document.querySelector('#doc').innerText.includes('Epsilon starts')`, 15000, 'the test paper');
  // one case: from the paper as it was; keys are names, [name, mods] or 't:text'
  return async (what, [text, side], keys, from, to) => {
    await page.eval(`(() => { mcClear(); commit(false); FILES['main.tex'].text = ${JSON.stringify(full)}; render(); clearTimeout(typingSnap); typingSnap = null; HISTORY.undo = []; HISTORY.redo = []; })()`);
    await page.select(text, side);
    for (const k of keys) {
      if (Array.isArray(k)) await page.key(k[0], k[1]);
      else if (k.startsWith('t:')) await page.typeKeys(k.slice(2));
      else await page.key(k);
    }
    const got = await page.eval(`(commit(false), FILES['main.tex'].text)`);
    if (from && !full.includes(from)) throw new Error('test bug: ' + from);
    eq(got, from ? full.replace(from, () => to) : full, what);
  };
}
const CTRL = { ctrl: true }, SHIFT = { shift: true }, ALTSHIFT = { alt: true, shift: true };
Object.assign(TESTS, {
  async 'writing: Home, End and the arrows keep the cursor in the text of a list item'(env, page) {
    const t = await writePaper(env, page);
    await t('Home', ['Second', 'end'], ['Home', 't:Z'], '\\item Second', '\\item ZSecond');
    await t('Home twice', ['First', 'end'], ['Home', 'Home', 't:Z'], '\\item First', '\\item ZFirst');
    await t('End', ['First', 'end'], ['End', 't:Z'], 'First item.', 'First item.Z');
    await t('End in the last item', ['Third', 'end'], ['End', 't:Z'], 'Third item.', 'Third item.Z');
    await t('left arrow', ['Second', 'start'], ['ArrowLeft', 't:Z'], 'First item.', 'First item.Z');
    await t('right arrow', ['First item.', 'end'], ['ArrowRight', 't:Z'], '\\item Second', '\\item ZSecond');
    await t('Shift+Home, Delete', ['Second', 'end'], [['Home', SHIFT], 'Delete'], '\\item Second item', '\\item  item');
    await t('Shift+End, Delete', ['Second', 'end'], [['End', SHIFT], 'Delete'], 'Second item.', 'Second');
    await t('left of "Theorem 1."', ['Every', 'start'], ['ArrowLeft', 'ArrowLeft', 't:Zz'], 'Every', 'ZzEvery');
    await t('Home in a theorem', ['thing', 'end'], ['Home', 't:Z'], 'Every', 'ZEvery');
  },
  async 'writing: Delete at the end of a paragraph takes the next one in; theorems keep their start'(env, page) {
    const t = await writePaper(env, page);
    await t('Delete', [' in it.', 'end'], ['Delete'], 'in it.\n\nBeta', 'in it.\nBeta');
    await t('Delete, undone', [' in it.', 'end'], ['Delete', ['z', CTRL]]);
    await t('Delete before a theorem', ['and a note.', 'end'], ['End', 'Delete']);
    has(await page.eval(`[...document.querySelectorAll('.toast')].pop().textContent`), 'the theorem', 'the message');
    await t('Ctrl+Backspace at the start of a theorem', ['Every', 'start'], [['Backspace', CTRL]]);
    await t('Ctrl+Backspace at the start of a sentence', ['Alpha two', 'start'], [['Backspace', CTRL]], 'is here.\nAlpha two', 'is Alpha two');
    await t('Ctrl+Delete at the end of an item', ['First item.', 'end'], [['Delete', CTRL]], '\\item Second', 'Second');
    await t('Tab stays in the text', ['Epsilon', 'end'], ['Tab', ['Tab', SHIFT], 't:!'], 'Epsilon', 'Epsilon!');
  },
  async 'writing: Enter on an empty line leaves a theorem or a list; breaks never glue commands'(env, page) {
    const t = await writePaper(env, page);
    await t('in the theorem', ['holds.', 'end'], ['Enter', 't:More.'], 'holds.\n', 'holds.\n\nMore.\n');
    await t('out of the theorem', ['holds.', 'end'], ['Enter', 'Enter', 't:Out.'], '\\end{theorem}\n', '\\end{theorem}\n\nOut.\n');
    await t('Shift+Enter in an item', ['First item.', 'end'], [['Enter', SHIFT], 't:More.'], 'First item.\n', 'First item.\n\nMore.\n');
    await t('Enter in emphasis', ['stre', 'end'], ['Enter'], '\\emph{stress}', '\\emph{stre}\n\n\\emph{ss}');
    await t('and Backspace', ['stre', 'end'], ['Enter', 'Backspace']);
    await t('Enter at the start of a heading', ['Results', 'start'], ['Enter', 't:Above.'], '\\section{Results}', 'Above.\n\n\\section{Results}');
  },
  async 'writing: Tab nests every selected item; "- " and "1) " make a list of a paragraph'(env, page) {
    const t = await writePaper(env, page);
    const keys = [['ArrowDown', SHIFT], 'Tab'];
    await t('two items', ['Second', 'end'], keys, '  \\item Second item.\n  \\item Third item.\n', '  \\begin{itemize}\n    \\item Second item.\n    \\item Third item.\n  \\end{itemize}\n');
    await t('and out again', ['Second', 'end'], [...keys, ['Tab', SHIFT]]);
    await t('a dash before text', ['Epsilon', 'start'], ['t:- '], 'Epsilon starts.', '\\begin{itemize}\n  \\item Epsilon starts.\n\\end{itemize}');
    await t('undone', ['Epsilon', 'start'], ['t:- ', ['z', CTRL]], 'Epsilon', '- Epsilon');
    await t('1) in a theorem', ['holds.', 'end'], ['Enter', 't:1) a'], 'holds.\n', 'holds.\n\n\\begin{enumerate}\n  \\item a\n\\end{enumerate}\n');
  },
  async 'writing: Alt+Shift+arrows move a paragraph or an item, and back'(env, page) {
    const t = await writePaper(env, page);
    const down = ['ArrowDown', ALTSHIFT], up = ['ArrowUp', ALTSHIFT];
    await t('an item', ['First', 'end'], [down, 't:!'], '  \\item First item.\n  \\item Second item.\n', '  \\item Second item.\n  \\item First! item.\n');
    await t('an item and back', ['First', 'end'], [down, up]);
    await t('over a heading and back', ['After', 'end'], [down, up]);
    const beta = 'Beta has \\emph{stress} and a note.\\footnote{A small note.}', thm = '\\begin{theorem}\\label{thm:a}\nEvery thing holds.\n\\end{theorem}';
    await t('a paragraph over a theorem', ['Beta', 'end'], [down], beta + '\n\n' + thm, thm + '\n\n' + beta);
    await t('one undo', ['Beta', 'end'], [down, ['z', CTRL]]);
  },
  async 'writing: the arrows go on from one block into the next'(env, page) {
    const t = await writePaper(env, page);
    await t('Down', ['Beta', 'start'], ['ArrowDown', 'ArrowDown', 'ArrowDown', 't:Z'], 'First item', 'ZFirst item');
    await t('Up', ['Beta', 'start'], ['ArrowUp', 't:Z'], 'Alpha one', 'ZAlpha one');
    await t('Right', ['Epsilon starts.', 'start'], ['ArrowLeft', 't:Z'], '{Results}', '{ResultsZ}');
    await t('Left and Right', ['Results', 'end'], ['ArrowRight', 't:Z'], 'Epsilon', 'ZEpsilon');
  },
  async 'writing: Down and Up go one line at a time through long paragraphs with formulas'(env, page) {
    const long = Array.from({ length: 70 }, (_, i) => i % 9 === 4 ? `$x_{${i}} + y$` : ['word', 'signature', 'a', 'threshold'][i % 4] + i).join(' ') + '.';
    env.write('main.tex', `\\documentclass{article}\n\\begin{document}\n${long}\n\n${long}\n\n${long}\n\\end{document}\n`);
    await page.eval('location.reload()');
    await sleep(300);
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.filter((s) => s.kind === 'para').length === 3`, 15000, 'the paper');
    const top = () => page.eval(`Math.round(caretRect(getSelection()).top + scrollY)`);
    const height = await page.eval(`(() => { const p = ORDER.filter((s) => s.kind === 'para'); return p[2].el.getBoundingClientRect().bottom - p[0].el.getBoundingClientRect().top; })()`);
    for (const start of [0, 25]) {
      await page.eval(`(() => { const e = ORDER.find((s) => s.kind === 'para').edit, q = getSelection(); e.focus(); q.selectAllChildren(e); q.collapseToStart(); for (let i = 0; i < ${start}; i++) q.modify('move', 'forward', 'character'); })()`);
      const first = await top();
      let y = first, n = 0;
      for (; n < 60 && y - first < height - 50; n++) {
        await page.key('ArrowDown');
        const now = await top();
        if (now <= y || now - y > 60) throw new Error(`Down went from ${y} to ${now} (press ${n + 1})`);
        y = now;
      }
      for (let i = 0; i < n; i++) await page.key('ArrowUp');
      if (Math.abs(await top() - first) > 6) throw new Error(`Up did not come back: ${await top()}, not ${first}`);
    }
  },
  async 'writing: the line before a list can be typed over, and text goes in the item at its marker'(env, page) {
    const t = await writePaper(env, page);
    await t('Shift+End', ['Before the', 'start'], [['End', SHIFT], 't:ab'], 'Before the list:', 'ab');
    await t('a part of it', ['the list:', 'start'], [['End', SHIFT], 't:ab'], 'Before the list:', 'Before ab');
    await t('selected', ['Before the list:', null], ['t:ab'], 'Before the list:', 'ab');
    await t('deleted, then typed', ['Before the', 'start'], [['End', SHIFT], 'Delete', 't:ab'], 'Before the list:', 'ab');
    await t('one undo', ['Before the', 'start'], [['End', SHIFT], 't:ab', ['z', CTRL]]);
  },
  async 'writing: a click under a heading without text starts its first paragraph'(env, page) {
    env.write('main.tex', '\\documentclass{article}\n\\begin{document}\nSome text.\n\n\\section{Empty}\n\\end{document}\n');
    await page.eval('location.reload()');
    await sleep(300);
    await page.waitFor(`typeof ORDER !== 'undefined' && document.querySelector('#doc') && document.querySelector('#doc').innerText.includes('Empty')`, 15000, 'the paper');
    const [x, y] = await page.eval(`(() => { const r = ORDER.find((s) => s.kind === 'heading').el.getBoundingClientRect(); return [r.left + r.width / 2, r.bottom + 14]; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await page.typeKeys('First words.');
    has(await page.eval(`(commit(false), FILES['main.tex'].text)`), '\\section{Empty}\n\nFirst words.', 'the new paragraph');
  },
  async 'writing: Ctrl+S or a reload in a new paragraph keeps the cursor in it'(env, page) {
    await writePaper(env, page);
    const file = () => page.eval(`(commit(false), FILES['main.tex'].text)`);
    const was = await file();
    await page.select('and a note.', 'end');
    await page.key('End'); await page.key('Enter');
    await page.typeKeys('New');
    await page.save();
    await page.typeKeys(' words.');
    has(await file(), 'small note.}\n\nNew words.\n\n', 'typed on after the save');
    await page.key('Enter');
    const before = await file();
    await page.save();
    eq(await file(), before, 'an empty paragraph adds nothing to the file');
    await page.typeKeys('More.');
    has(await file(), 'New words.\n\nMore.\n\n', 'typed in the empty paragraph after the save');
    // keys pressed while the page is being read again from the server
    await page.select('Epsilon starts.', 'end');
    await page.eval(`(() => { const f = window.fetch; window.fetch = async (...a) => { const r = await f(...a); if (String(a[0]).startsWith('/api/doc')) { await new Promise((ok) => setTimeout(ok, 400)); window.fetch = f; window.LOADED = 1; } return r; }; load(true); })()`);
    await page.key('Enter'); await page.typeKeys('During');
    await page.waitFor('window.LOADED', 5000, 'the reload');
    await sleep(150);
    await page.typeKeys(' it.');
    has(await file(), 'Epsilon starts.\n\nDuring it.', 'typed during and after a reload');
    if (was === before) throw new Error('test bug: nothing was typed');
  },
  async 'writing: keys pressed while the paper is read again from the server are not lost'(env, page) {
    // the page reads the paper again when a file changed or a build ended;
    // the answer is held here until after each of the keys in turn
    for (const after of [0, 1, 2]) {
      const saved = await withList(env, page);
      await page.eval(`(() => {
        const f = window.fetch;
        window.fetch = async (...a) => { const r = await f(...a); if (String(a[0]).startsWith('/api/doc')) { window.fetch = f; await new Promise((ok) => { window.GO = ok; }); } return r; };
        getSelection().removeAllRanges(); document.activeElement.blur();
        window.GO = null; window.READ = load(true);
      })()`);
      await page.waitFor('window.GO', 5000, 'the answer of the server');
      const keys = ['Enter', 'Backspace', '!'];
      await page.select('One item.', 'end');
      for (let i = 0; i < keys.length; i++) {
        if (keys[i].length > 1) await page.key(keys[i]); else await page.typeKeys(keys[i]);
        if (i === after) await page.eval('(async () => { window.GO(); await window.READ; })()');
      }
      await saved(LIST.replace('One item.', 'One item.!'), `the answer after key ${after + 1}`);
    }
  },
  async 'writing: after an undo or a redraw the cursor is where the text changed'(env, page) {
    const t = await writePaper(env, page);
    await t('undo of a join', ['Beta', 'start'], ['Backspace', ['z', CTRL], 't:!'], 'Beta', '!Beta');
    await t('undo of an item', ['First item.', 'end'], ['Enter', ['z', CTRL], 't:!'], 'First item.', 'First item.!');
    await t('undo of an empty paragraph', ['Epsilon starts.', 'end'], ['t:X', 'Enter', ['z', CTRL], 't:!'], 'Epsilon starts.', 'Epsilon starts.X!');
    await t('undo of a word deleted', ['Epsilon starts.', 'end'], [['Backspace', CTRL], ['z', CTRL], 't:!'], 'Epsilon starts.', 'Epsilon starts.!');
    await t('undo of the next word deleted', ['Epsilon', 'end'], [['Delete', CTRL], ['z', CTRL], 't:!'], 'Epsilon', 'Epsilon!');
    await t('undo of a heading', ['Epsilon', 'end'], [['1', { ctrl: true, alt: true }], ['z', CTRL], 't:!'], 'Epsilon', 'Epsilon!');
    await t('undo of typing over a word', ['Epsilon', null], ['t:X', ['z', CTRL], 't:Y'], 'Epsilon', 'Y');
    await t('undo and redo', ['Epsilon', 'end'], ['t:X', ['z', CTRL], ['y', CTRL], 't:Y'], 'Epsilon', 'EpsilonXY');
    await t('undo of a deletion across paragraphs', ['Beta', 'start'], [['ArrowDown', SHIFT], ['ArrowDown', SHIFT], 'Delete', ['z', CTRL]]);
    await page.select('and a note.', 'end');
    await page.key('ArrowRight');
    await page.eval(`(() => { commit(); const c = captureEditorState(); render(); restoreEditorState(c); })()`);
    await page.typeKeys('X');
    has(await page.eval(`(commit(false), FILES['main.tex'].text)`), '\\footnote{A small note.}X', 'typed after the footnote');
  },
});

// ---- selecting, copying and pasting
const mainSrc = (page) => page.eval(`(commit(false), FILES[DOC.main].text)`);
// a paste at the end of `where`: what came in, and one undo takes it back
async function pasted(page, where, text, extra, want, name) {
  const before = await mainSrc(page);
  await page.select(where, 'end');
  await page.paste(text, extra || {});
  await sleep(60);
  const after = await mainSrc(page);
  has(after, want, name);
  await page.key('z', { ctrl: true });
  await sleep(60);
  eq(await mainSrc(page), before, name + ': one undo');
}
// a point of the window at the start (or the end) of a text on the page
const pointOf = (page, needle, end = false) => page.eval(`(() => {
  for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) {
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let t;
    while ((t = w.nextNode())) {
      const i = t.data.indexOf(${JSON.stringify(needle)});
      if (i < 0) continue;
      const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + ${needle.length});
      const q = [...r.getClientRects()], b = ${end} ? q[q.length - 1] : q[0];
      return { x: ${end} ? b.right - 1 : b.left + 1, y: b.top + b.height / 2 };
    }
  }
})()`);
async function mouseDrag(page, a, b) {
  const ev = (type, p, buttons) => page.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons, clickCount: 1 });
  await ev('mouseMoved', a, 0);
  await ev('mousePressed', a, 1);
  for (let i = 1; i <= 6; i++) { await ev('mouseMoved', { x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6 }, 1); await sleep(20); }
  await sleep(60);
  await ev('mouseReleased', b, 0);
  await sleep(60);
}
const CLIP_LATEX = 'application/x-paper-editor-latex';

Object.assign(TESTS, {
  async 'clipboard: plain text pasted keeps its paragraphs, and the broken lines of a PDF are joined'(env, page) {
    await pasted(page, 'Final words', ' One.\n\nTwo a.', null, 'Final words One.\n\nTwo a.', 'paragraphs');
    await pasted(page, 'Final words', ' the con-\nstruction is ef\ufb01cient and\nwell-\nknown', null, 'Final words the construction is efficient and well-known', 'PDF');
    await pasted(page, 'Final words', ' \ud835\udc65\u2081 and n\u00b2', null, '$x_{1}$ and $n^{2}$', 'letters of formulas');
    await page.select('Final words', 'end');
    await page.paste(' One.\n\nTwo a.');
    await page.save();
    onlyChange(env, 'main.tex', 'Final words', 'Final words One.\n\nTwo a.');
  },

  async 'clipboard: lists and Markdown in plain text'(env, page) {
    await pasted(page, 'Final words', '- one\n- two\n', null, '\\begin{itemize}\n  \\item one\n  \\item two\n\\end{itemize}', 'a bulleted list');
    await pasted(page, 'Final words', '1. one\n2. two', null, '\\begin{enumerate}\n  \\item one\n  \\item two\n\\end{enumerate}', 'a numbered list');
    await pasted(page, 'Final words', '# Title\n\nSome **bold**, *it* and `a_b`.', null, '\\section{Title}\n\nSome \\textbf{bold}, \\emph{it} and \\texttt{a\\_b}.', 'Markdown');
    await pasted(page, 'Final words', ' with G* and H* and 2 * 3 - 1', null, 'Final words with G* and H* and 2 * 3 - 1', 'stars that are no emphasis');
  },

  async 'clipboard: rich text keeps bold, lists, tables, headings and formulas'(env, page) {
    const html = (h) => ({ 'text/html': '<meta charset="utf-8">' + h });
    await pasted(page, 'Final words', 'x', html('<p>some <b>bold</b> and <i>it</i>, <code>f_x</code></p>'), 'some \\textbf{bold} and \\emph{it}, \\texttt{f\\_x}', 'a web page');
    await pasted(page, 'Final words', 'x', html('<b style="font-weight:normal" id="docs-internal-guid-1"><p><span style="font-weight:400">Hi </span><span style="font-weight:700">bold</span></p></b>'), 'Hi \\textbf{bold}', 'Google Docs');
    await pasted(page, 'Final words', 'x', html('<ul><li>a<ol><li>b</li></ol></li><li>c</li></ul>'), '\n  \\item a\n  \\begin{enumerate}\n    \\item b\n  \\end{enumerate}\n  \\item c', 'nested lists');
    await pasted(page, 'Final words', 'x', html('<p class=MsoListParagraph style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">\u00b7<span>&nbsp;</span></span>one</p><p class=MsoListParagraph style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">\u00b7</span>two</p>'),
      '\\begin{itemize}\n  \\item one\n  \\item two\n\\end{itemize}', 'a list of Word');
    await pasted(page, 'Final words', 'x', html('<table><tr><td>a</td><td>b</td></tr><tr><td>1%</td><td>2</td></tr></table>'), '    a & b \\\\\n    1\\% & 2 \\\\', 'a table');
    await pasted(page, 'Final words', 'x', html('<p>Let <span class="katex"><span class="katex-mathml"><math><semantics><mi>f</mi><annotation encoding="application/x-tex">f(x)=1</annotation></semantics></math></span><span class="katex-html">f(x)=1</span></span> be.</p>'), 'Let $f(x)=1$ be.', 'KaTeX');
    await pasted(page, 'Final words', '\\emph{a} is\n\nb', html('<div style="font-family: monospace; white-space: pre"><span>\\emph{a} is</span></div>'), '\\emph{a} is\n\nb', 'LaTeX copied from a code editor');
  },

  async 'clipboard: pasted LaTeX keeps its lines and is made to build'(env, page) {
    await pasted(page, 'Final words', '\\begin{align}\n a &= b \\\\\n c &= d\n\\end{align}', null, 'Final words\n\\begin{align}\n a &= b \\\\\n c &= d\n\\end{align}', 'a formula of several lines');
    await pasted(page, 'Final words', ' \\textbf{oops and \\begin{theorem} x', null, '\\textbf\\{oops and \\textbackslash{}begin\\{theorem\\} x', 'half a command');
    await pasted(page, 'Final words', '\\documentclass{article}\n\\begin{document}\nBody \\emph{x}.\n\\end{document}', null, 'Final wordsBody \\emph{x}.', 'only the body of a whole paper');
    await pasted(page, 'Final words', '\\item a\n\\item b', null, '\\begin{itemize}\n  \\item a\n\\item b\n\\end{itemize}', 'items without their list');
    await pasted(page, 'Conclusion', ' a\n\\begin{itemize}\n\\item b\n\\end{itemize}', null, '\\section{Conclusion a b', 'a list in a heading is one line');
  },

  async 'clipboard: a label that the paper has is not pasted twice'(env, page) {
    await page.select('Final words', 'end');
    await page.paste('', { [CLIP_LATEX]: '\\section{Copy}\\label{sec:body}\nText \\label{new:one}.' });
    const src = await mainSrc(page);
    hasNot(src, '\\section{Copy}\\label{sec:body}', 'the old label');
    has(src, '\\label{new:one}', 'a new label');
  },

  async 'clipboard: a copy carries the definitions of the macros it uses, and a paste adds those that lack'(env, page) {
    await page.select('Final words', 'end');
    await page.paste('', { [CLIP_LATEX]: ' by $\\AdvX$', 'application/x-paper-editor-defs': JSON.stringify({ '\\AdvX': { def: '\\newcommand{\\AdvX}{\\mathcal{A}}', body: '\\mathcal{A}' } }) });
    const src = await mainSrc(page);
    has(src, '\\newcommand{\\AdvX}{\\mathcal{A}}\n\\begin{document}', 'the definition');
    has(src, 'Final words by $\\AdvX$', 'the text');
    await page.key('z', { ctrl: true });
    eq(await mainSrc(page), FILES['main.tex'], 'one undo takes both back');
  },

  async 'clipboard: a paste over a selection across paragraphs replaces it, one undo'(env, page) {
    await selectSpan(page, 'lazy', 'A second');
    await page.paste('pasted');
    has(await mainSrc(page), 'the pasted paragraph', 'replaced');
    await page.key('z', { ctrl: true });
    eq(await mainSrc(page), FILES['main.tex'], 'one undo');
  },

  async 'clipboard: a list pasted into an item gives items of that list'(env, page) {
    env.write('main.tex', FILES['main.tex'].replace('Final words', 'Final words\n\\begin{itemize}\n  \\item alpha\n  \\item beta\n\\end{itemize}\n'));
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src && s.src.includes('alpha'))`, 8000, 'the list');
    await pasted(page, 'alpha', 'x', { 'text/html': '<ul><li>aa</li><li>bb</li></ul>' }, '\\item alpha\n  \\item aa\n  \\item bb\n  \\item beta', 'after the item');
    await page.select('alpha', 'end');
    await page.paste('- aa\n- bb');
    await page.type('!');
    has(await mainSrc(page), '\\item bb!\n  \\item beta', 'the cursor is at the end of what was pasted');
  },

  async 'clipboard: a drag from the start of a line, or from the margin, selects over blocks'(env, page) {
    await page.eval(`scrollTo(0, 0)`);
    const a = await pointOf(page, 'We study'), b = await pointOf(page, 'A second', true);
    eq(await page.eval(`!!document.elementFromPoint(${a.x}, ${a.y}).closest('[contenteditable=true]')`), true, 'no button lies over the first letter');
    await mouseDrag(page, a, b);
    let got = await page.copy();
    eq(got['text/plain'], 'We study $x^2 + y^2$ here.\n\nA second', 'down');
    await mouseDrag(page, b, a);
    got = await page.copy();
    eq(got['text/plain'], 'We study $x^2 + y^2$ here.\n\nA second', 'up');
    const first = await pointOf(page, 'The quick');
    await mouseDrag(page, { x: first.x - 45, y: first.y }, b);
    eq((await page.copy())['text/plain'], 'The quick brown fox jumps over the lazy dog. We study $x^2 + y^2$ here.\n\nA second', 'from the margin');
  },

  async 'clipboard: a triple click takes the paragraph with its formulas; a formula taken in part is taken whole'(env, page) {
    await page.eval(`scrollTo(0, 0)`);
    const a = await pointOf(page, 'We study');
    for (let c = 1; c <= 3; c++) for (const type of ['mousePressed', 'mouseReleased'])
      await page.send('Input.dispatchMouseEvent', { type, x: a.x + 10, y: a.y, button: 'left', clickCount: c });
    await sleep(50);
    const got = (await page.copy())['text/plain'];
    has(got, '$x^2 + y^2$ here.', 'the whole paragraph');
    hasNot(got, 'A second', 'only this one');
    const m = await page.eval(`(() => { const r = [...document.querySelectorAll('#doc .chip.math')].find((x) => x.dataset.src === '$x^2 + y^2$').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await mouseDrag(page, a, m);
    eq(await page.eval(`(() => { const r = getSelection().getRangeAt(0); return !!(r.endContainer.nodeType === 1 ? r.endContainer : r.endContainer.parentElement).closest('.chip'); })()`), false, 'the selection ends beside the formula');
  },

  async 'clipboard: Ctrl+Shift+End and Home select to the end and the start of the paper; the title stays'(env, page) {
    await page.select('Final words', 'start');
    await page.key('Home', { ctrl: true, shift: true });
    await sleep(50);
    await page.key('Delete');
    const src = await mainSrc(page);
    for (const k of ['\\begin{document}', 'Final words', '\\end{document}', ...(FILES['main.tex'].match(/\\(?:maketitle|title\{|author\{)/g) || [])]) has(src, k, 'kept');
    hasNot(src, 'lazy dog', 'the text before');
    await page.key('z', { ctrl: true });
    eq(await mainSrc(page), FILES['main.tex'], 'one undo');
  },

  async 'clipboard: Copy as LaTeX (Ctrl+Shift+X) puts the source on the clipboard as plain text'(env, page) {
    await page.eval(`(() => { window.__clip = null; document.addEventListener('copy', (e) => { __clip = { plain: e.clipboardData.getData('text/plain'), types: [...e.clipboardData.types] }; }); })()`);
    await selectSpan(page, 'We study', 'A second');
    await page.key('x', { ctrl: true, shift: true });
    await sleep(50);
    const got = await page.eval('__clip');
    eq(got.plain, 'We study $x^2 + y^2$ here.\n\nA second', 'the source');
    eq(got.types.includes('text/html'), false, 'no rich text: every program pastes the source');
    await page.save();
    untouched(env, 'main.tex');
  },

  async 'clipboard: bold over two paragraphs is bold in each, one undo; a footnote there deletes nothing'(env, page) {
    await selectSpan(page, 'We study', 'A second');
    await page.key('b', { ctrl: true });
    has(await mainSrc(page), '\\textbf{We study $x^2 + y^2$ here.}\n\n\\textbf{A second} paragraph', 'each paragraph');
    await page.key('z', { ctrl: true });
    eq(await mainSrc(page), FILES['main.tex'], 'one undo');
    await selectSpan(page, 'We study', 'A second');
    await page.eval(`ACTIONS.footnote()`);
    eq(await mainSrc(page), FILES['main.tex'], 'a footnote over two paragraphs');
  },

  async 'clipboard: the list button makes the selected paragraphs the items of a list, one undo'(env, page) {
    await selectSpan(page, 'We study', 'A second');
    await page.eval(`ACTIONS.itemize()`);
    has(await mainSrc(page), '\\begin{itemize}\n  \\item The quick brown fox jumps over the lazy dog.\nWe study $x^2 + y^2$ here.\n  \\item A second paragraph about encryption schemes.\n\\end{itemize}', 'the list');
    await page.key('z', { ctrl: true });
    eq(await mainSrc(page), FILES['main.tex'], 'one undo');
  },

  async 'clipboard: a copy carries rich text for other programs'(env, page) {
    await selectSpan(page, 'Conclusion', 'Final words');
    const got = await page.copy();
    has(got['text/html'], 'Conclusion</h', 'a heading');
    has(got['text/html'], '<p>Final words</p>', 'a paragraph');
    has(got[CLIP_LATEX], '\\section{Conclusion}', 'the LaTeX of the heading');
  },
});

async function main() {
  const chromeBin = findChrome();
  if (!chromeBin) { console.log('SKIP: no Chrome/Chromium (set CHROME=...)'); process.exit(0); }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pe-chrome-'));
  const dport = await freePort();
  const proc = spawn(chromeBin, ['--headless=new', '--mute-audio', `--remote-debugging-port=${dport}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-component-update', '--disable-background-networking', '--window-size=1400,1000', 'about:blank'], { stdio: 'ignore', env: { ...process.env, ...SILENT } });
  // stopped from outside (a time limit, Ctrl+C): the browser and its profile, some 200 MB in /tmp, go too
  for (const [sig, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) process.once(sig, () => {
    proc.kill('SIGKILL');
    setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* the next clean-up */ } process.exit(code); }, 200);
  });
  const chrome = CHROME;
  try {
    const ver = await (await waitHttp(`http://127.0.0.1:${dport}/json/version`)).json();
    chrome.cdp = await CDP.connect(ver.webSocketDebuggerUrl);
    if (process.env.E2E_PROBE) TESTS['probe'] = require(path.resolve(process.env.E2E_PROBE));
    const filters = process.env.E2E_PROBE ? ['probe'] : process.argv.slice(2);
    const names = Object.keys(TESTS).filter((n) => !filters.length || filters.some((f) => n.includes(f)));
    // E2E_SHARD=2/6: the second of six parts, to run the parts side by side
    const shard = /^(\d+)\/(\d+)$/.exec(process.env.E2E_SHARD || '');
    if (shard) names.splice(0, names.length, ...names.filter((n, i) => i % +shard[2] === +shard[1] - 1));
    let failed = 0;
    for (const name of names) {
      const env = new Env();
      const t0 = Date.now();
      try {
        const page = await env.start(chrome);
        await TESTS[name](env, page);
        if (page.errors.length) throw new Error('script errors: ' + page.errors.join('\n'));
        console.log(`ok   ${name} (${Date.now() - t0} ms)`);
      } catch (e) {
        failed++;
        console.log(`FAIL ${name}\n     ${String(e.message).replace(/\n/g, '\n     ')}`);
        if (process.env.E2E_LOG) console.log(env.log);
      } finally {
        await env.stop(chrome);
      }
    }
    console.log(`${names.length - failed}/${names.length} passed`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    proc.kill();
    if (chrome.cdp) chrome.cdp.ws.close();
    await sleep(200);
    await removeDir(profile);
  }
}

// the tests of the features that live in files of their own
for (const f of fs.readdirSync(path.join(__dirname, 'features')).filter((n) => n.endsWith('.js')).sort()) {
  const own = require(path.join(__dirname, 'features', f))({ sleep, eq, fakeSpeech, has, hasNot, onlyChange, untouched, visible, selectSpan, typeAt,
    mainSrc, openTable, openGame, waitHttp, freePort, MAIN, BODY, BIB, FILES, ROOT: path.dirname(__dirname) });
  for (const name of Object.keys(own)) if (TESTS[name]) throw new Error(`${f}: a test named "${name}" exists already`);
  Object.assign(TESTS, own);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(2); });
module.exports = { SILENT, TESTS, main, fakeSpeech, CDP, Page, Env, findChrome, freePort, waitHttp, sleep, eq, has };
