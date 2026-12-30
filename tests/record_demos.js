#!/usr/bin/env node
// Records the GIFs of docs/demos.md and the pictures of docs/screenshots: the
// editor in headless Chrome on a built copy of docs/demo-paper, driven as a
// user would, with a drawn pointer. Needs Node 22, Chrome, latexmk and ffmpeg.
//
//   node tests/record_demos.js                 # everything
//   node tests/record_demos.js game-editor     # those whose name contains a word
//   DEMO_SHARD=2/5 node tests/record_demos.js  # the second of five parts, to run side by side
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { SILENT, CDP, Page, findChrome, freePort, waitHttp, sleep } = require('./e2e.js');

const ROOT = path.dirname(__dirname);
const OUT = path.join(ROOT, 'docs', 'demos');
const W = 1280, H = 820;       // the recordings
const SW = 1400, SH = 860;     // the pictures
const PY = fs.existsSync(path.join(ROOT, '.venv/bin/python')) ? path.join(ROOT, '.venv/bin/python') : 'python3';

// ------------------------------------------------------------ the pointer

const POINTER = `(() => {
  if (document.getElementById('rec-pointer')) return;
  const p = document.createElement('div');
  p.id = 'rec-pointer';
  p.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M2 1 L2 17 L6.5 13 L9.5 20 L12.5 18.7 L9.6 12 L15.5 12 Z" fill="#111" stroke="#fff" stroke-width="1.4"/></svg>';
  p.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(-2px,-1px);';
  document.documentElement.append(p);
})()`;

// every mouse move also moves the drawn pointer
const send = Page.prototype.send;
Page.prototype.send = async function (method, params) {
  if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseMoved') {
    await send.call(this, 'Runtime.evaluate', { expression: `(${POINTER}, (() => { const p = document.getElementById('rec-pointer'); p.style.left = '${params.x}px'; p.style.top = '${params.y}px'; })())` });
  }
  return send.call(this, method, params);
};

// moves the pointer to an element slowly, so a viewer can follow it
async function glide(page, sel) {
  const expr = sel.startsWith('js:') ? sel.slice(3) : `document.querySelector(${JSON.stringify(sel)})`;
  await page.eval(`(() => { const e = ${expr}; const r = e.getBoundingClientRect(); if (r.top < 90 || r.bottom > innerHeight) e.scrollIntoView({ block: 'center' }); })()`);
  await sleep(150);
  await glideTo(page, await page.eval(`(() => { const r = (${expr}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`));
}
async function glideTo(page, to) {
  const from = page.at || { x: W - 150, y: H / 2 };
  for (let k = 1; k <= 14; k++) {
    const t = k / 14, e = t * t * (3 - 2 * t);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e });
    await sleep(22);
  }
  page.at = to;
}
async function click(page, sel, opts = {}) {
  await glide(page, sel);
  await sleep(250);
  await page.click(sel, opts);
  await sleep(opts.wait || 600);
}
async function typeSlowly(page, text, ms = 70) {
  for (const c of text) { await page.type(c); await sleep(ms); }
}
async function key(page, k, mods = {}, wait = 700) { await page.key(k, mods); await sleep(wait); }

// ------------------------------------------------------------ recording

async function record(page, name, fn) {
  const frames = [];
  let on = true;
  const loop = (async () => {
    while (on) {
      const t = Date.now();
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      frames.push({ t, data });
      const left = 90 - (Date.now() - t);
      if (left > 0) await sleep(left);
    }
  })();
  try { await fn(); await sleep(1200); } finally { on = false; await loop; }
  // the frames, each as long as it was on screen, into a GIF with one palette
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
  let list = '';
  frames.forEach((f, i) => {
    const file = path.join(dir, `${String(i).padStart(5, '0')}.png`);
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    const next = frames[i + 1] ? frames[i + 1].t : f.t + 1500;
    list += `file '${file}'\nduration ${((next - f.t) / 1000).toFixed(3)}\n`;
  });
  list += `file '${path.join(dir, String(frames.length - 1).padStart(5, '0') + '.png')}'\n`;
  fs.writeFileSync(path.join(dir, 'list.txt'), list);
  const out = path.join(OUT, name + '.gif');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'),
    '-vf', 'scale=900:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4',
    '-r', '12', out]);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`ok   ${name}.gif (${frames.length} frames, ${Math.round(fs.statSync(out).size / 1024)} KB)`);
}

// ------------------------------------------------------------ the demos

const segWith = (text) => `ORDER.find((s) => s.el && s.src.includes(${JSON.stringify(text)}))`;
const lineHere = (gi, n) => `[...${segWith(GAME)}.el.querySelectorAll('.game')][${gi}].querySelectorAll('.gline')[${n}]`;
const GAME = '\\begin{algorithmic}', TABLE = '\\begin{tabular}', INTRO = 'A block cipher under', LAST = 'shows why a block length';
const openDrawer = (page) => page.waitFor(`!$('#drawer').hidden`, 5000, 'the formula editor');
async function show(page, text) {
  await page.eval(`${segWith(text)}.el.scrollIntoView({ block: 'center' })`);
  await sleep(700);
}
// opens a game or a table where it stands, with a click on its picture
async function openHere(page, text) {
  await show(page, text);
  const has = `${segWith(text)}.el.querySelector('.gline, td[contenteditable=true]')`;
  if (!await page.eval(`!!${has}`)) await click(page, `js:${segWith(text)}.el.querySelector('img')`, { wait: 1000 });
  await page.waitFor(`!!${has}`, 5000, 'the game or the table on the page');
}
async function built(page) {
  await page.waitFor(`!SAVING && editedFiles().length === 0`, 20000, 'the save');
}

const DEMOS = {
  async 'typing-and-saving'(page) {
    await page.select('independent', 'end');
    await sleep(700);
    await typeSlowly(page, ', which keeps the argument short');
    await sleep(500);
    await page.select('simpler');
    await sleep(500);
    await key(page, 'b', { ctrl: true }, 900);
    await key(page, 's', { ctrl: true }, 500);
    await built(page);
    await sleep(2500);
  },

  async 'undo-redo'(page) {
    await page.select('independent', 'end');
    await sleep(600);
    await typeSlowly(page, ' of each other');
    await page.select('simpler');
    await key(page, 'i', { ctrl: true }, 900);
    for (const [k, m] of [['z', {}], ['z', {}], ['z', { shift: true }], ['z', { shift: true }]]) await key(page, k, { ctrl: true, ...m }, 1000);
  },

  async 'inline-maths'(page) {
    await show(page, LAST);
    await page.select('games apart', 'end');
    await sleep(500);
    await typeSlowly(page, ' once ');
    // $ opens the formula and $ closes it
    await key(page, '$', { shift: true }, 700);
    await typeSlowly(page, 'q \\approx 2^{n/2}', 100);
    await sleep(700);
    await key(page, '$', { shift: true }, 1800);
  },

  async 'displayed-equation'(page) {
    await show(page, LAST);
    await page.select('games apart.', 'end');
    await sleep(500);
    await typeSlowly(page, ' More precisely,');
    await key(page, 'm', { ctrl: true, shift: true }, 900);
    await typeSlowly(page, '\\Pr[\\Bad] \\ge 1 - e^{-q(q-1)/2^{n+1}}', 80);
    await sleep(900);
    // Ctrl+S: the formula is applied and the paper is saved
    await key(page, 's', { ctrl: true }, 500);
    await built(page);
    await sleep(1500);
  },

  async 'definition'(page) {
    await show(page, 'the games agree until');
    await click(page, `js:[...document.querySelectorAll('#doc .chip.math')].find((c) => c.dataset.src === '$\\\\Bad$')`, { wait: 900 });
    await openDrawer(page);
    // Ctrl+click on the command: its \newcommand in the preamble
    const at = await page.eval(`(() => { const t = $('#drawer-src'), r = t.getBoundingClientRect(), s = getComputedStyle(t); return { x: r.left + parseFloat(s.paddingLeft) + 28, y: r.top + parseFloat(s.paddingTop) + 10 }; })()`);
    await glideTo(page, at);
    await sleep(700);
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1, modifiers: 2 });
    await page.waitFor(`SRC.on && SRC.name === 'preamble.tex'`, 5000, 'the definition');
    await sleep(2800);
    await key(page, 'ArrowLeft', { alt: true }, 500);
    await openDrawer(page);
    await sleep(1800);
    await key(page, 'Escape', {}, 600);
  },

  async 'citation'(page) {
    await page.select('follow their approach', 'end');
    await sleep(500);
    await typeSlowly(page, '; a direct proof is also known');
    await key(page, 'c', { ctrl: true, alt: true }, 700);
    await typeSlowly(page, 'chang short', 110);
    await page.waitFor('PAL.items.length > 0', 8000, 'the results');
    await sleep(1200);
    await key(page, 'Enter', {}, 1600);
  },

  async 'reference'(page) {
    await show(page, LAST);
    await page.select('under one key', 'end');
    await sleep(500);
    await typeSlowly(page, ', by ');
    await key(page, 'r', { ctrl: true, alt: true }, 700);
    await typeSlowly(page, 'switching lemma', 90);
    await page.waitFor('PAL.items.length > 0', 8000, 'the results');
    await sleep(1200);
    await key(page, 'Enter', {}, 1600);
  },

  async 'reference-jump'(page) {
    const intro = segWith(INTRO), chipIn = (text, kind) => `js:${segWith(text)}.el.querySelector('.chip.${kind}')`;
    await page.eval(`${intro}.el.scrollIntoView({ block: 'center' })`);
    await sleep(500);
    await click(page, chipIn(INTRO, 'ref'), { ctrl: true, wait: 2000 });
    await key(page, 'ArrowLeft', { alt: true }, 1400);
    await click(page, chipIn(INTRO, 'cite'), { ctrl: true, wait: 2000 });
    await key(page, 'ArrowLeft', { alt: true }, 1400);
  },

  async 'multiple-cursors'(page) {
    await page.select('games', 'start', 1);
    await sleep(600);
    await key(page, '>', { ctrl: true, shift: true }, 900);
    await key(page, '>', { ctrl: true, shift: true }, 1100);
    for (const c of 'experiments') await key(page, c, {}, 90);
    await sleep(1200);
    await key(page, 'z', { ctrl: true }, 1200);
  },

  async 'find-and-replace'(page) {
    await key(page, 'h', { ctrl: true }, 700);
    await typeSlowly(page, 'adversary', 90);
    await sleep(900);
    await click(page, '#find-r', { wait: 300 });
    await typeSlowly(page, 'attacker', 90);
    await key(page, 'Enter', {}, 1300);
    await click(page, '#find-all', { wait: 1600 });
    await key(page, 'Escape', {}, 700);
  },

  async 'section-heading'(page) {
    await show(page, LAST);
    await page.select('under one key.', 'end');
    await sleep(600);
    await key(page, '1', { ctrl: true, alt: true }, 900);
    await typeSlowly(page, 'Discussion');
    await sleep(1500);
  },

  async 'game-editor-editing'(page) {
    await openHere(page, GAME);
    // a conditional after the sampling line, typed in words
    await click(page, `js:${lineHere(0, 1)}.querySelector('.gtext')`, { wait: 700 });
    await key(page, 'End', {}, 200);
    await key(page, 'Enter', {}, 400);
    for (const c of 'if $c > q$') await key(page, c, {}, 80);
    await key(page, 'Enter', {}, 700);
    for (const c of 'return \\bot') await key(page, c, {}, 80);
    await sleep(900);
    await key(page, 'Escape', {}, 1200);
    // the build after the save brings the typeset picture
    await key(page, 's', { ctrl: true }, 500);
    await built(page);
    await sleep(3500);
  },

  async 'table-cells'(page) {
    await openHere(page, TABLE);
    const cells = `[...${segWith(TABLE)}.el.querySelectorAll('td[contenteditable=true]')]`;
    await click(page, `js:${cells}.pop()`, { wait: 700 });
    await key(page, 'Tab', {}, 700);      // from the last cell: a new row
    for (const c of '$n=256$') await key(page, c, {}, 90);
    await key(page, 'Tab', {}, 400);
    for (const c of '$2^{64}$') await key(page, c, {}, 90);
    await key(page, 'Tab', {}, 400);
    for (const c of '$2^{-129}$') await key(page, c, {}, 90);
    await sleep(900);
    await key(page, 'Escape', {}, 2000);
  },

  async 'contents-sidebar'(page) {
    await key(page, 'o', { alt: true }, 1200);
    await typeSlowly(page, 'bound', 110);
    await sleep(900);
    await key(page, 'Enter', {}, 1800);
    await key(page, 'ArrowLeft', { alt: true }, 1400);
    await click(page, '#sb-tab-results', { wait: 600 });
    await page.eval(`(() => { const f = $('#sb-filter'); f.value = ''; f.dispatchEvent(new Event('input')); })()`);
    await sleep(1800);
    await page.eval('toggleSidebar(false)');
  },

  async 'source-editing'(page) {
    await page.select('independent', 'end');
    await sleep(700);
    await key(page, 'e', { ctrl: true, alt: true }, 1800);
    await typeSlowly(page, ' of each other');
    await sleep(900);
    await key(page, 'Escape', {}, 2000);
  },

  async 'look'(page) {
    await page.eval(`scrollTo(0, 0)`);
    await click(page, '#menubtn', { wait: 600 });
    await click(page, '#settingsbtn', { wait: 800 });
    await click(page, `js:[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent.trim() === 'Look')`, { wait: 900 });
    for (const c of ['dark', 'light']) await click(page, `#theme [data-v="${c}"]`, { wait: 1200 });
    for (const b of ['bigger', 'bigger', 'size']) await click(page, '#text' + b, { wait: 800 });
    await click(page, '#cols', { wait: 1500 });
    await key(page, 'Escape', {}, 2000);
  },

  async 'writing-by-typing'(page) {
    await show(page, LAST);
    await page.select('games apart', 'end');
    await key(page, 'End', {}, 400);
    await key(page, 'Enter', {}, 700);
    for (const c of '## Other block sizes') await key(page, c, {}, 80);
    await key(page, 'Enter', {}, 700);
    for (const c of 'Lemma (Short blocks). For $n=64$') await key(page, c, {}, 80);
    for (const c of ' the bound is weak.') await key(page, c, {}, 80);
    await sleep(1800);
  },

  async 'comment'(page) {
    await page.select('independent');
    await sleep(700);
    await key(page, 'C', { ctrl: true, alt: true, shift: true }, 900);
    await typeSlowly(page, 'Say why.', 90);
    await key(page, 'Enter', { ctrl: true }, 2500);
  },

  async 'diff'(page) {
    await page.select('simpler');
    await sleep(400);
    await typeSlowly(page, 'shorter');
    await page.select('move from one to the other');
    await sleep(400);
    await typeSlowly(page, 'use either of the two');
    await sleep(500);
    await key(page, 'v', { ctrl: true, alt: true }, 2200);
    await click(page, '#diffnext', { wait: 1200 });
    await click(page, '#diffleave', { wait: 1000 });
  },

  async 'outside-change'(page, paper) {
    await page.select('simpler');
    await sleep(400);
    await typeSlowly(page, 'shorter');
    // another program changes another line of the same file
    const f = path.join(paper, 'sections/introduction.tex');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('The bound is due to', 'The bound was first proved by'));
    // a line under the header says it; its button shows both
    await page.waitFor(`STRIPS.shown === 'clash' && !$('#banner').hidden`, 15000, 'the line under the header');
    await sleep(1800);
    await click(page, '#banner .banner-act', { wait: 400 });
    await page.waitFor(`!$('#external').hidden`, 15000, 'the question');
    await sleep(2200);
    await click(page, '#external-merge', { wait: 2200 });
  },

  async 'venue-conversion'(page) {
    await click(page, '#menubtn', { wait: 600 });
    await click(page, '#paperbtn', { wait: 1200 });
    await glide(page, '#md-body select.target');
    await page.eval(`(() => { const s = document.querySelector('#md-body select.target'); s.value = 'llncs'; s.dispatchEvent(new Event('change')); })()`);
    await sleep(900);
    await click(page, `js:document.querySelector('#md-body .convert input[type=checkbox]')`, { wait: 900 });
    const button = (t) => `js:[...document.querySelectorAll('#md-body .convert button')].find((b) => b.textContent === '${t}')`;
    await click(page, button('Convert and build'), { wait: 500 });
    await page.waitFor(`!!(${button('Open it in the editor').slice(3)})`, 120000, 'the converted paper');
    await sleep(1500);
    await click(page, button('Open it in the editor'), { wait: 3500 });
  },
};

// The pictures of the README, at twice the resolution.
const SHOTS = {
  async 'editor-light'(page) { await page.eval(`setTheme('light')`); },
  async 'editor-dark'(page) { await page.eval(`setTheme('dark')`); },
  async 'formula-editor'(page) {
    await page.eval(`setTheme('light')`);
    await page.eval(`${segWith('eq:union')}.el.scrollIntoView({ block: 'center' })`);
    await page.click(`js:[...document.querySelectorAll('#doc .chip.math')].find((c) => c.dataset.src.includes('eq:union'))`);
    await openDrawer(page);
  },
  async 'game-editor'(page) {
    await page.eval(`setTheme('light')`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: SW, height: 540, deviceScaleFactor: 2, mobile: false });
    await openHere(page, GAME);
    await page.click(`js:${lineHere(1, 3)}.querySelector('.gtext')`);
  },
  async 'source-view'(page) {
    await page.eval(`setTheme('light')`);
    await page.select('independent', 'end');
    await page.key('e', { ctrl: true, alt: true });
    await page.waitFor('SRC.on', 5000, 'the LaTeX view');
  },
  async 'pdf-beside'(page) {
    await page.eval(`setTheme('light')`);
    await page.select('independent', 'end');
    await page.key('d', { ctrl: true, alt: true });
    await sleep(4000);
  },
};

// ------------------------------------------------------------ main

async function main() {
  const chromeBin = findChrome();
  if (!chromeBin) throw new Error('no Chrome (set CHROME=...)');
  const filters = process.argv.slice(2);
  const shard = /^(\d+)\/(\d+)$/.exec(process.env.DEMO_SHARD || '');
  // (the conversion last: it leaves its copy open)
  const names = [...Object.keys(SHOTS), ...Object.keys(DEMOS)].filter((n) => !filters.length || filters.some((f) => n.includes(f)))
    .filter((n, i) => !shard || i % +shard[2] === +shard[1] - 1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-paper-'));
  const paper = path.join(dir, 'paper'), state = path.join(dir, 'state');
  fs.cpSync(path.join(ROOT, 'docs/demo-paper'), paper, { recursive: true });
  fs.mkdirSync(state);
  fs.writeFileSync(path.join(dir, '.gitconfig'), '[user]\n\tname = Ada Example\n\temail = ada@example.org\n');
  // the PDF first (numbers, references), then the server, which cuts the figures
  console.log('building the paper…');
  execFileSync('latexmk', ['-pdf', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'], { cwd: paper, stdio: 'ignore' });
  const port = await freePort(), dport = await freePort();
  let log = '';
  const srv = spawn(PY, [path.join(ROOT, 'server.py'), path.join(paper, 'main.tex'), '--port', String(port), '--no-open', '--state', state],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...SILENT, HOME: dir, XDG_CONFIG_HOME: path.join(dir, 'config') } });
  srv.stdout.on('data', (d) => { log += d; });
  srv.stderr.on('data', (d) => { log += d; });
  const profile = path.join(dir, 'chrome');
  const chrome = spawn(chromeBin, ['--headless=new', '--mute-audio', `--remote-debugging-port=${dport}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--hide-scrollbars', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore', env: { ...process.env, ...SILENT } });
  try {
    await waitHttp(`http://127.0.0.1:${port}/api/state`);
    for (let i = 0; ; i++) {
      const d = await (await fetch(`http://127.0.0.1:${port}/api/doc`)).json();
      if (Object.keys(d.figs || {}).length >= 2) break;
      if (i > 300) throw new Error('no figures from the server:\n' + log);
      await sleep(1000);
    }
    const ver = await (await waitHttp(`http://127.0.0.1:${dport}/json/version`)).json();
    const cdp = await CDP.connect(ver.webSocketDebuggerUrl);
    const pristine = Object.fromEntries(fs.readdirSync(paper, { recursive: true }).filter((f) => f.endsWith('.tex'))
      .map((f) => [f, fs.readFileSync(path.join(paper, f), 'utf8')]));
    for (const name of names) {
      // each demo on the untouched paper, built
      for (const [f, t] of Object.entries(pristine)) fs.writeFileSync(path.join(paper, f), t);
      for (const f of ['comments.jsonl', '.gitattributes']) fs.rmSync(path.join(paper, f), { force: true });
      const t = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      const page = new Page(cdp, sessionId);
      await page.send('Page.enable'); await page.send('Runtime.enable');
      await page.send('Emulation.setDeviceMetricsOverride', SHOTS[name] ? { width: SW, height: SH, deviceScaleFactor: 2, mobile: false } : { width: W, height: H, deviceScaleFactor: 1, mobile: false });
      // nothing kept from the demo before (its unsaved edits would be offered back)
      await page.send('Storage.clearDataForOrigin', { origin: `http://127.0.0.1:${port}`, storageTypes: 'all' });
      await page.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && AUXVER > 0 && document.querySelectorAll('.seg.figure img, .seg.table img').length >= 2`,
        180000, 'the built paper').catch(async (e) => {
        throw new Error(e.message + ': ' + JSON.stringify(await page.eval(`({ order: typeof ORDER !== 'undefined' && ORDER.length, aux: typeof AUXVER !== 'undefined' && AUXVER, imgs: document.querySelectorAll('.seg.figure img, .seg.table img').length, build: $('#build') && $('#build').textContent })`)));
      });
      await page.eval(`try { localStorage.clear(); } catch (e) {} document.documentElement.style.removeProperty('--doc-size')`);
      // no scroll bar is drawn: no empty strip where it would be
      await page.eval(`(() => { const s = document.createElement('style'); s.textContent = 'html { scrollbar-gutter: auto !important; overflow-y: auto !important; }'; document.head.append(s); })()`);
      await page.eval(`document.querySelectorAll('.toast').forEach((t) => t.remove())`);
      await sleep(800);
      // a new browser profile gets its hyphenation about a minute later, and only
      // text laid out after that has it: without it lines have wide gaps
      if (name === names[0]) {
        await page.waitFor(`(() => {
          const d = document.createElement('div'), r = document.createRange();
          d.lang = 'en-GB'; d.textContent = 'permutations permutations';
          d.style.cssText = 'position:absolute;visibility:hidden;width:19ch;hyphens:auto;font:16px/20px monospace';
          document.body.append(d); r.setStart(d.firstChild, 13); r.setEnd(d.firstChild, 25);
          const cut = r.getClientRects().length > 1; d.remove(); return cut; })()`, 120000, 'hyphenation').catch(() => console.log('no hyphenation in this browser'));
        await page.eval(`load(true)`);
        await sleep(1500);
      }
      if (SHOTS[name]) {
        try {
          await SHOTS[name](page);
          await page.eval(`document.querySelectorAll('.toast, #rec-pointer').forEach((t) => t.remove())`);
          await sleep(1200);
          const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(ROOT, 'docs', 'screenshots', name + '.png'), Buffer.from(data, 'base64'));
          console.log(`ok   ${name}.png`);
        } catch (e) { console.log(`FAIL ${name}: ${e.message}`); process.exitCode = 1; }
        await cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
        continue;
      }
      await page.eval(POINTER);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: W - 150, y: H / 2 });
      page.at = { x: W - 150, y: H / 2 };
      try { await record(page, name, () => DEMOS[name](page, paper)); }
      catch (e) { console.log(`FAIL ${name}: ${e.message}`); process.exitCode = 1; }
      await cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
    }
    cdp.ws.close();
  } finally {
    srv.kill(); chrome.kill();
    await sleep(300);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
}

main().catch((e) => { console.error(e); process.exit(2); });
