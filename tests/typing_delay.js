#!/usr/bin/env node
// How long a typed letter takes to show, on a paper of about 50 pages: from the
// key press to the frame that has the letter, for 300 letters typed in the
// middle of the paper with real key presses. An author feels it from 50 ms on.
//
//   node tests/typing_delay.js            # median, 95 of 100, the worst
//   node tests/typing_delay.js 100 40     # 100 pages, one letter every 40 ms
//   node tests/typing_delay.js 50 90 reading   # the paper is read aloud (a stand-in without sound): each
//                                         # word stops the voice, Alt+P goes on; the first letters apart
'use strict';
const { SILENT, CDP, Env, findChrome, freePort, waitHttp, sleep } = require('./e2e.js');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const pages = +process.argv[2] || 50, every = +process.argv[3] || 90, reading = process.argv[4] === 'reading';
const words = 'the adversary makes at most queries to oracle and each answer is uniform unless a counter value repeats which happens with small probability so that both games are identical until the bad event is set'.split(' ');
function paragraph(k) {
  let s = '';
  for (let i = 0; i < 90; i++) s += (i ? (i % 18 ? ' ' : '.\n') : '') + (i % 11 === 5 ? `$x_{${(i * k) % 97}} \\le 2^{n}$` : words[(i * 7 + k) % words.length]);
  return s + '.';
}
function paper() {
  let s = '\\documentclass{article}\n\\usepackage{amsmath,amsthm}\n\\newtheorem{theorem}{Theorem}\n\\begin{document}\n';
  for (let p = 0; p < pages; p++) {
    if (p % 4 === 0) s += `\\section{Part ${p / 4 + 1}}\\label{sec:${p}}\n\n`;
    s += `\\begin{theorem}\\label{thm:${p}}\n${paragraph(p)}\n\\[ \\Pr[G_{${p}}] \\le \\frac{q^2}{2^n} \\]\n\\end{theorem}\n\n`;
    s += `\\begin{proof}\n${paragraph(p + 1)}\nSee Theorem~\\ref{thm:${p}}.\n\\end{proof}\n\n`;
    for (let k = 0; k < 2; k++) s += paragraph(p * 3 + k) + '\n\n';
  }
  return s + '\\end{document}\n';
}
(async () => {
  const text = paper(), env = new Env();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pe-delay-')), port = await freePort();
  const chrome = spawn(findChrome(), ['--headless=new', '--mute-audio', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', '--window-size=1400,900', 'about:blank'],
    { stdio: 'ignore', env: { ...process.env, ...SILENT } });
  try {
    const v = await (await waitHttp(`http://127.0.0.1:${port}/json/version`)).json();
    const cdp = await CDP.connect(v.webSocketDebuggerUrl);
    const page = await env.start({ cdp });
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    env.write('main.tex', text);
    if (reading) {                         // the reader takes the voices of the browser when the page starts
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        let t = 0; const end = (u) => { synth.speaking = false; if (u.onend) u.onend({}); };
        const synth = { getVoices: () => [], speaking: false, pending: false, paused: false, pause() {}, resume() {},
          speak(u) { synth.speaking = true; setTimeout(() => u.onstart && u.onstart({}), 5); clearTimeout(t); t = setTimeout(end, 700, u); },
          cancel() { clearTimeout(t); synth.speaking = false; } };
        Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true }); })()` });
      await page.send('Page.reload');
      await sleep(1000);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0`, 20000, 'the page');
    } else await page.eval('load(true)');
    await page.waitFor('ORDER.length > 100', 20000, 'the long paper');
    await sleep(1500);
    await page.eval(`(() => {
      const all = ORDER.filter((s) => s.kind === 'para' && s.edit && s.src.length > 300 && !s.src.startsWith('\\\\begin'));
      const ed = all[all.length >> 1].edit; ed.scrollIntoView({ block: 'center' }); ed.focus();
      const w = document.createTreeWalker(ed, 4); const t = w.nextNode(); getSelection().collapse(t, t.data.indexOf(' ') + 1);
      window.__d = []; window.__go = [];
      document.addEventListener('keydown', (e) => { const t0 = e.timeStamp; requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => __d.push(performance.now() - t0); c.port2.postMessage(0); }); }, true);
    })()`);
    await sleep(1500);
    const line = 'we bound the probability of this event in the next lemma. ';
    if (reading) await page.eval(`$('#voice').append(new Option('Stand-in', 'browser|Stand-in')); $('#voice').value = 'browser|Stand-in'; 0`);
    const first = [];                      // the letters that stop the voice, by their number
    for (let i = 0; i < 300; i++) {
      if (reading && i % 10 === 0) {
        await page.key(i ? 'p' : 'r', { alt: true }); await sleep(900);
        await page.eval('__go.push(...__d.splice(-1)); 0');   // (Alt+P is no letter)
        if (!await page.eval(`$('#ttsbar').classList.contains('active') && $('#pause').getAttribute('aria-pressed') === 'false'`)) throw new Error('it does not read');
        first.push(await page.eval('__d.length'));
      }
      await page.key(line[i % line.length]); await sleep(every);
    }
    await sleep(500);
    const all = await page.eval('__d');
    const say = (what, d) => {
      d.sort((a, b) => a - b);
      const at = (q) => d[Math.min(d.length - 1, Math.floor(d.length * q))].toFixed(1);
      console.log(`${pages} pages, ${(text.length / 1000).toFixed(0)} kB, ${d.length} ${what}: median ${at(0.5)} ms, 95 of 100 within ${at(0.95)} ms, worst ${at(1)} ms`);
    };
    if (reading) { say('letters that stop the voice', first.map((i) => all[i])); say('times Alt+P', await page.eval('__go')); }
    say('letters', all.slice());
  } finally {
    await env.stop({ cdp: { send: async () => {} } }).catch(() => {});
    chrome.kill();
    await sleep(300);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    process.exit();
  }
})();
