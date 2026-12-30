// Tests of static/features/repair-scan.js, repair.js and features/repair.py:
// no edit leaves half of a pair, a save says what is missing, and a build
// that fails is explained and can be mended on the page.
//   REPAIR_SEEDS=1,2,3 REPAIR_OPS=80 REPAIR_BUILD=1 node tests/e2e.js 'repair: random'
// (REPAIR_BUILD=1 runs LaTeX after every step, else on a sample)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const STRUCT = require('../../static/features/repair-scan.js');

// a small paper with every fragile thing beside plain words
const PAPER = String.raw`\documentclass{article}
\usepackage{amsmath,amsthm}
\newtheorem{theorem}{Theorem}
\newif\iffull\fulltrue
\newif\ifanon
\newcommand{\Adv}{\mathsf{Adv}}
\begin{document}
\section{Introduction}\label{sec:intro}
Alpha one begins here.
Alpha two goes on. % a remark at the line end
Alpha three has \emph{some stress} and \textbf{bold words} in it.
\iffull
Beta one is long.
\else
Beta two is short.
\fi
Beta three ends it.

Gamma one stands before.
\iffull
Gamma two is inside.

Gamma three is a paragraph of its own.
\ifanon
Gamma four is anonymous.
\else
Gamma five is named.
\fi
Gamma six goes on.
\fi
Gamma seven comes after.

\begingroup
Delta one is in a group.
\endgroup
Delta two has $\left( x + y \right)$ and \verb|a%b{c| in it.
Delta three has {\itshape a braced part} here.

\subsection{Second \emph{heading} here}
\begin{theorem}\label{thm:one}
Epsilon one is a claim with $\Adv$.
Epsilon two follows by \cref{thm:one}.
\end{theorem}
\begin{proof}
Zeta one proves it.
\[ a = b + c \]
Zeta two concludes.
\end{proof}

Eta one opens a list:
\begin{itemize}
  \item Eta two is an item.
  \item Eta three is another.
\end{itemize}
Eta four closes it.\footnote{Eta five is below.}

\iffull
\section{Only full}
Theta one is in the full version.

\input{part}
\fi

\begin{table}[t]
\centering
\begin{tabular}{l|c}
Iota & one \\ \hline
Iota & two \\
\end{tabular}
\caption{Iota three is a caption.}\label{tab:one}
\end{table}

Kappa one is the last paragraph.
Kappa two ends the paper.
\end{document}
`.replace('\\cref{thm:one}', '\\ref{thm:one}');
const PART = 'Lambda one lives in a file of its own.\n\\iffull\nLambda two is in it too.\n\\fi\nLambda three ends the file.\n';

function rng(seed) {
  let x = seed >>> 0 || 1;
  const next = () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  return { f: next, int: (n) => Math.floor(next() * n), pick: (a) => a[Math.floor(next() * a.length)] };
}
// what LaTeX says of the paper; null when it builds
function latex(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pe-repair-'));
  try {
    for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), t);
    const r = spawnSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', 'main.tex'], { cwd: dir, encoding: 'latin1', timeout: 60000 });
    if (r.status === 0) return null;
    return (r.stdout || String(r.error)).split('\n').filter((l, i, a) => /^!/.test(l) || /^l\.\d/.test(l) || /^!/.test(a[i - 1] || '')).slice(0, 4).join(' / ');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = ({ eq, sleep, MAIN }) => {
  const tests = {};
  const open = async (env, page) => {
    env.write('part.tex', PART); env.write('main.tex', PAPER);
    await page.waitFor(`document.querySelector('#doc').innerText.includes('Lambda three') && document.querySelector('#doc').innerText.includes('Kappa two')`, 10000, 'the paper');
    await sleep(200);
  };
  const texts = (page) => page.eval(`(commit(false), { 'main.tex': FILES['main.tex'].text, 'part.tex': FILES['part.tex'].text })`);
  // the words the page shows now, and those it shows when the same text is read again
  const shown = `[...document.querySelectorAll('#doc .seg')].filter((s) => s.offsetParent).map((s) => { const c = s.cloneNode(true); c.querySelectorAll('.tools, .boxbadge, .chip, .li-mark, .katex, .num').forEach((x) => x.replaceWith(' ')); return c.textContent; }).join(' ').replace(/[\\s\\u00a0“”‘’\`']+/g, ' ').trim()`;

  async function run(env, page, seed, ops, everyBuild) {
    await open(env, page);
    const R = rng(seed), trace = [];
    const place = (len, back) => page.eval(`(() => {
      const nodes = [];
      for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) {
        const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let t;
        while ((t = w.nextNode())) if (!t.parentElement.closest('.chip') && t.data.trim()) nodes.push([ed, t]);
      }
      if (!nodes.length) return null;
      const k = Math.floor(${R.f()} * nodes.length), [ed, t] = nodes[k], f = ${R.f()};
      // mostly at an edge, where the hidden marks are
      const lead = t.data.length - t.data.trimStart().length, tail = t.data.trimEnd().length;
      const a = f < 0.35 ? lead : f < 0.7 ? tail : lead + Math.floor((f - 0.7) / 0.3 * (tail - lead));
      ed.focus();
      const s = getSelection();
      if (${len} < 0) {             // a selection to another piece of text, near or in another block
        const [ed2, t2] = nodes[Math.min(nodes.length - 1, k + 1 + Math.floor(${R.f()} * 3))];
        const b = Math.floor(${R.f()} * (t2.data.length + 1));
        s.setBaseAndExtent(t, a, t2, b);
      } else s.setBaseAndExtent(t, a, t, Math.min(t.data.length, a + ${len}));
      return t.data.slice(Math.max(0, a - 12), a) + '|' + t.data.slice(a, a + 12) + (s.isCollapsed ? '' : ' [' + s.toString().slice(0, 80) + ']');
    })()`);
    const keyed = async (k, m, n = 1) => { for (let i = 0; i < n; i++) await page.key(k, m); };
    const acts = {
      type: async () => { await place(0); await page.type(R.pick([' word', 'x', '. New', ' a'])); },
      typeOver: async () => { await place(R.int(20) + 1); await page.type(R.pick(['word', 'x'])); },
      typeAcross: async () => { await place(-1); await page.key(R.pick(['x', 'Enter', 'q'])); },
      enter: async () => { await place(0); await page.key('Enter'); if (R.int(2)) await page.type('New words.'); },
      shiftEnter: async () => { await place(0); await page.key('Enter', { shift: true }); },
      backspace: async () => { await place(0); await keyed('Backspace', {}, 1 + R.int(6)); },
      delete: async () => { await place(0); await keyed('Delete', {}, 1 + R.int(6)); },
      ctrlBackspace: async () => { await place(0); await keyed('Backspace', { ctrl: true }, 1 + R.int(3)); },
      ctrlDelete: async () => { await place(0); await keyed('Delete', { ctrl: true }, 1 + R.int(3)); },
      deleteOver: async () => { await place(-1); await page.key(R.pick(['Backspace', 'Delete'])); },
      cut: async () => { await place(R.int(2) ? -1 : 9); await page.copy('cut'); },
      cutPaste: async () => { await place(-1); const c = await page.copy('cut'); await place(0); await page.paste(c['text/plain'] || '', c); },
      copyPaste: async () => { await place(-1); const c = await page.copy(); await place(0); await page.paste(c['text/plain'] || '', c); },
      paste: async () => { await place(0); await page.paste(R.pick(['plain words', 'two\nlines', 'par one\n\npar two', '$x$ in it'])); },
      deleteLine: async () => { await place(0); await page.key('d', { ctrl: true }); },
      duplicate: async () => { await place(0); await page.key('p', { ctrl: true }); },
      bold: async () => { await place(R.int(3) ? 9 : -1); await page.key(R.pick(['b', 'i']), { ctrl: true }); },
      wrap: async () => { await place(9); await page.key(R.pick(['(', '"'])); },
      list: async () => { await place(R.int(2) ? 9 : -1); await page.eval(`insertList(${JSON.stringify(R.pick(['itemize', 'enumerate']))})`); },
      action: async () => {
        const id = R.pick(await page.eval(`ACTION_DEFS.filter((d) => /^(move|block|delete|join|merge|split|item|list|section|heading)/.test(d[0]) && !/file|panel|note/.test(d[0])).map((d) => d[0])`));
        await place(0);
        await page.eval(`(() => { const d = ACTION_DEFS.find((x) => x[0] === ${JSON.stringify(id)}); d[4](); })()`);
        return id;
      },
      cursors: async () => {
        const w = R.pick(['one', 'two', 'three', 'is', 'Gamma', 'Beta']);
        await page.eval(`(() => { const list = []; for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) { if (ed.tagName === 'TEXTAREA') continue; const t = mcText(ed); let i = t.indexOf(${JSON.stringify(w)}); if (i >= 0 && list.length < 3) list.push({ ed, a: i, f: i + ${w.length} }); } if (list.length > 1) { mcSelect(list[0]); MC.cursors = list; MC.primary = 0; mcDraw && mcDraw(); } })()`).catch((e) => trace.push('no cursors: ' + e.message.slice(0, 80)));
        await page.key(R.pick(['Backspace', 'x', 'Delete'])); await page.key(R.pick(['Backspace', 'y', 'Delete'])); await page.key('Escape');
      },
      replace: async () => { await page.eval(`replaceAll(${JSON.stringify(R.pick(['one', ' two ', 'three\\b', 'is\\s', '^\\s+', '\\.$', 'words']))}, ${JSON.stringify(R.pick(['', 'x', ' ']))})`); },
      drag: async () => {
        await place(R.int(2) ? 9 : -1);
        await page.eval(`(() => { const s = getSelection(); if (s.isCollapsed) return; const src = (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement);
          const dt = new DataTransfer(); src.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true, cancelable: true }));
          const eds = [...document.querySelectorAll('#doc [contenteditable=true]')].filter((e) => e.tagName !== 'TEXTAREA' && e.offsetParent), ed = eds[Math.floor(${R.f()} * eds.length)];
          ed.scrollIntoView({ block: 'center' }); const b = ed.getBoundingClientRect(), at = { clientX: b.left + b.width * ${R.f()}, clientY: b.top + 8, dataTransfer: dt, bubbles: true, cancelable: true };
          ed.dispatchEvent(new DragEvent('dragover', at)); ed.dispatchEvent(new DragEvent('drop', at)); src.dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true })); })()`);
      },
      undo: async () => { await keyed('z', { ctrl: true }, 1 + R.int(3)); },
      redo: async () => { await keyed('z', { ctrl: true }, 2); await page.key('y', { ctrl: true }); },
    };
    const only = process.env.REPAIR_ONLY ? process.env.REPAIR_ONLY.split(',') : null;
    const names = Object.keys(acts).filter((n) => !only || only.includes(n));
    let was = await texts(page);
    const found = [];
    for (let i = 0; i < ops; i++) {
      const name = R.pick(names);
      let note = '';
      try { note = await acts[name]() || ''; } catch (e) { note = 'threw ' + e.message.slice(0, 200); found.push(`${i} ${name}: ${note}`); }
      const at = await page.eval(`(() => { const s = getSelection(); const n = s.anchorNode; return n && n.data ? n.data.slice(Math.max(0, s.anchorOffset - 15), s.anchorOffset) + '|' + n.data.slice(s.anchorOffset, s.anchorOffset + 15) : ''; })()`);
      trace.push(`${i} ${name} ${note} @ ${at}`);
      await sleep(30);
      // what an action opened is closed, as a reader would
      await page.eval(`(() => { for (let k = 0; k < 4 && ['#drawer', '#askbox', '#palette', '#figview', '#filesbox', '#findbar', '#paperbox'].some((x) => !$(x).hidden); k++) closeCurrentMenu(); $('#banner').hidden = true; })()`);
      if (i % 5 === 4) await sleep(420);
      const now = await texts(page);
      let bad = Object.keys(now).flatMap((n) => STRUCT.broken(n === 'main.tex' ? PAPER : PART, now[n]).map((k) => `${n}: ${k.t} alone`)).join(', ');
      if (!bad) {
        const words = await page.eval(shown), again = await page.eval(`(() => { const c = captureEditorState(); render(); restoreEditorState(c); return ${shown}; })()`);
        if (words !== again) { let p = 0; while (words[p] === again[p]) p++; bad = `the page shows "${words.slice(Math.max(0, p - 25), p + 40)}", read again "${again.slice(Math.max(0, p - 25), p + 40)}"`; }
      }
      if (!bad && (everyBuild || i % 12 === 11 || i === ops - 1) && (now['main.tex'] !== was['main.tex'] || now['part.tex'] !== was['part.tex'])) { const e = latex(now); if (e) bad = 'LaTeX: ' + e; }
      if (bad) {
        const a = Object.keys(now).map((n) => STRUCT.changes(was[n], now[n]).map((h) => `${n} ${JSON.stringify(was[n].slice(Math.max(0, h.a - 25), h.a))} -${JSON.stringify(was[n].slice(h.a, h.a2).slice(0, 160))} +${JSON.stringify(now[n].slice(h.b, h.b2).slice(0, 160))} ${JSON.stringify(now[n].slice(h.b2, h.b2 + 20))}`).slice(0, 6).join('\n      ')).join('');
        found.push(`${trace[trace.length - 1]}\n      ${bad}\n      ${a}`);
        await open(env, page).catch(() => {});       // from the start again: one fault is told once
        await page.eval(`(async () => { for (const [n, t] of Object.entries(${JSON.stringify({ 'main.tex': PAPER, 'part.tex': PART })})) FILES[n].text = t; HISTORY.undo = []; HISTORY.redo = []; render(); })()`);
        was = await texts(page);
        continue;
      }
      was = now;
    }
    if (page.errors.length) found.push('page errors: ' + page.errors.slice(0, 3).join(' | ').slice(0, 600));
    if (found.length) throw new Error(`seed ${seed}: ${found.length} faults\n    ` + found.join('\n    '));
  }
  for (const seed of (process.env.REPAIR_SEEDS || '11,12').split(',')) {
    tests[`repair: random edits beside fragile marks, seed ${seed}`] = async (env, page) => run(env, page, Number(seed), Number(process.env.REPAIR_OPS || 40), !!process.env.REPAIR_BUILD);
  }
  // ---- one behaviour each
  const start = async (env, page, build) => {
    fs.writeFileSync(path.join(env.state, 'config.json'), JSON.stringify({ build }));
    await env.stopServer();
    env.write('part.tex', PART); env.write('main.tex', PAPER);
    await env.startServer();
    await page.send('Page.reload');
    await page.waitFor(`typeof BUILD !== 'undefined' && typeof STRUCT !== 'undefined' && document.querySelector('#doc').innerText.includes('Lambda three')`, 12000, 'the paper');
    await sleep(300);
  };
  const LATEX = ['pdflatex', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'];
  const main = async (page) => (await texts(page))['main.tex'];
  const press = (page, words, root = 'body') => page.click(`js:[...document.querySelectorAll('${root} button')].find((b) => b.textContent.startsWith(${JSON.stringify(words)}) && b.offsetParent)`);
  const inSource = async (page, from, to) => {
    await page.eval(`toggleSource(true)`);
    await page.waitFor(`SRC.on && $('#srcta').value.includes(${JSON.stringify(from)})`, 5000, 'the LaTeX view');
    await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf(${JSON.stringify(from)}); t.focus(); t.setSelectionRange(i, i + ${from.length}); document.execCommand(${to ? `'insertText', false, ${JSON.stringify(to)}` : `'delete'`}); })()`);
    await page.eval(`toggleSource(false)`);
    await sleep(200);
  };
  const swap = (a, b) => { if (!PAPER.includes(a)) throw new Error('test bug: ' + a); return PAPER.replace(a, () => b); };

  tests['repair: a save that leaves an \\iffull without its \\fi is written, says so, and puts it back in one step'] = async (env, page) => {
    await open(env, page);
    const cut = 'Beta two is short.\n\\fi\n';
    await inSource(page, cut, 'Beta two is short.\n');
    await page.save();
    const broken = PAPER.replace(cut, () => 'Beta two is short.\n');
    eq(env.read('main.tex'), broken, 'nothing is lost: the file as edited');
    await page.waitFor(`/may not build/.test($('#banner').textContent)`, 3000, 'the message');
    const said = await page.banner();
    eq(/\\iffull has no \\fi \(main\.tex, line \d+\)/.test(said), true, said);
    await press(page, 'Put it back', '#banner');
    eq(await page.eval(`$('#repairbox .ins').textContent.trim()`), '\\fi', 'shown before it is applied');
    eq(await main(page), broken, 'nothing changed yet');
    await page.key('Escape');
    eq(await page.eval(`$('#repairbox').hidden`), true, 'Esc closes it');
    eq(await main(page), broken, 'Esc changes nothing');
    await press(page, 'Put it back', '#banner');
    await page.key('Enter');
    eq(await main(page), PAPER, 'put back');
    eq(env.read('main.tex'), broken, 'not written before a save');
    await page.eval(`document.activeElement.blur()`);
    await page.key('z', { ctrl: true });
    eq(await main(page), broken, 'one Ctrl+Z');
    await page.key('y', { ctrl: true });
    await page.save();
    eq(env.read('main.tex'), PAPER, 'saved whole');
    eq(await page.banner(), '', 'and the message is gone');
  };
  tests['repair: "Undo that edit" takes back the edit that broke the pair and keeps later ones'] = async (env, page) => {
    await open(env, page);
    await page.select('Alpha one begins', 'start');
    await page.eval(`insertNodes([chip('hidden', '\\\\iffull', '')])`);        // as a piece of LaTeX typed in the LaTeX box
    await sleep(500);
    await page.select('Kappa two ends', 'end'); await page.type(' at last');
    await page.save();
    await page.waitFor(`/may not build/.test($('#banner').textContent)`, 3000, 'the message');
    await press(page, 'Undo that edit', '#banner');
    await page.key('Enter');
    eq(await main(page), swap('Kappa two ends', 'Kappa two ends at last'), 'only the \\iffull went');
  };
  tests['repair: a failed build says what is wrong, corrects a slip, and goes back on one change or on all'] = async (env, page) => {
    await start(env, page, LATEX);
    await page.select('Eta four closes', 'end'); await page.type(' indeed');
    await page.save();
    await page.waitFor(`BUILD.state === 'ok' && GOOD && GOOD.files['main.tex'].includes('closes indeed')`, 20000, 'a build that works');
    const good = await main(page);
    await page.select('Zeta one proves', 'end'); await page.type(' again');
    await sleep(500);
    await inSource(page, '\\emph{some stress}', '\\emhp{some stress}');
    await page.save();
    await page.waitFor(`BUILD.state === 'error'`, 20000, 'the failure');
    await page.click('#build');
    await page.waitFor(`!$('#panel').hidden && /Emhp|emhp/.test($('#panel-repair').textContent) && $('#panel-repair .repair-change')`, 5000, 'the panel');
    const said = await page.eval(`$('#panel-repair').innerText`);
    for (const w of ['\\emhp is not defined', 'Change \\emhp to \\emph', 'Most likely the cause', 'again', 'LaTeX says: Undefined control sequence']) eq(said.includes(w), true, `${w} in ${said}`);
    eq(await page.eval(`/emhp|emph/.test($('#panel-repair .repair-change').textContent)`), true, 'the change the error is in comes first');
    await press(page, 'Change \\emhp', '#panel-repair');
    await page.key('Enter');
    const fixed = good.replace('Zeta one proves', () => 'Zeta one proves again');
    eq(await main(page), fixed, 'the slip corrected, the other change kept');
    await page.eval(`document.activeElement.blur()`);
    await page.key('z', { ctrl: true });
    await sleep(200);
    await page.eval(`openPanel('repair')`);
    await page.waitFor(`document.querySelectorAll('#panel-repair .repair-change').length === 2`, 5000, 'both changes');
    await press(page, 'Go back', '#panel-repair .repair-change');
    await page.key('Enter');
    eq(await main(page), fixed, 'back on the first change only');
    await page.waitFor(`document.querySelectorAll('#panel-repair .repair-change').length === 1`, 5000, 'one change left');
    await press(page, 'Go back to the last version', '#panel-repair');
    await page.key('Enter');
    eq(await main(page), good, 'the last version that built');
    await page.save();
    await page.waitFor(`BUILD.state === 'ok'`, 20000, 'it builds again');
  };
  tests['repair: a .aux that stops the build is set aside, and nobody is asked'] = async (env, page) => {
    await start(env, page, ['latexmk', '-pdf', '-interaction=nonstopmode', '-halt-on-error', 'main.tex']);
    await page.key('b', { ctrl: true, alt: true });
    await page.waitFor(`BUILD.state === 'ok' && BUILD.message !== ''`, 30000, 'a build');
    env.write('main.aux', '\\relax\n\\nosuchcommand\n');
    await page.select('Alpha one begins', 'end'); await page.type(' now');
    await page.save();
    await page.waitFor(`BUILD.state !== 'running'`, 30000, 'the build');
    eq(await page.eval(`BUILD.state + ' ' + BUILD.message`), 'ok PDF rebuilt', 'built');
  };
  const step = (name, fn, want, undone = true) => {
    tests[`repair: ${name}`] = async (env, page) => {
      await open(env, page);
      await fn(page);
      await sleep(500);
      const now = await main(page);
      eq(STRUCT.broken(PAPER, now).map((k) => k.t).join(), '', 'whole in\n' + now);
      if (want) want(now);
      if (!undone) return;
      await page.key('z', { ctrl: true });
      eq(await main(page), PAPER, 'one Ctrl+Z takes all of it back');
    };
  };
  const across = (page, a, b) => page.eval(`(() => { const at = (t) => { for (const ed of document.querySelectorAll('#doc [contenteditable=true]')) { const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes(t)) return [ed, n, n.data.indexOf(t)]; } };
    const x = at(${JSON.stringify(a)}), y = at(${JSON.stringify(b)}); x[0].focus(); getSelection().setBaseAndExtent(x[1], x[2], y[1], y[2] + ${b.length}); })()`);
  step('bold over \\else stops at it and starts again after it', async (page) => { await across(page, 'Beta one is long.', 'Beta two is'); await page.key('b', { ctrl: true }); },
    (now) => eq(now.includes('\\textbf{Beta one is long.}') && now.includes('\\textbf{Beta two is}'), true, now.slice(now.indexOf('\\begin{document}'), now.indexOf('Gamma one'))));
  step('a line copied in place leaves half a pair out', async (page) => { await across(page, 'Beta two is short.', 'Beta three ends it.'); await page.key('p', { ctrl: true }); });
  step('typing over the start of a group keeps the group', async (page) => { await across(page, 'Delta one', 'Delta two has'); await page.key('x'); }, (now) => eq(/x/.test(now) && !now.includes('Delta one'), true, 'the words went'));
  step('a paragraph moved past a \\fi leaves the \\iffull where it was', async (page) => { await page.select('Gamma one stands', 'start'); for (let i = 0; i < 3; i++) await page.eval(`ACTION_DEFS.find((d) => d[0] === 'moveparadown')[4]()`); }, null, false);
  step('paragraphs pasted among stressed words part them', async (page) => { await page.select('stress', 'start'); await page.paste('one.\n\nTwo '); }, (now) => eq(now.includes('\\emph{some }') && now.includes('\\emph{stress}'), true, now.slice(now.indexOf('Alpha three'), now.indexOf('Beta one'))));
  step('a line copied in place leaves an \\endgroup out', async (page) => { await across(page, 'is in a group', 'Delta two has'); await page.key('p', { ctrl: true }); }, (now) => eq(now.split('\\endgroup').length, 2, 'one \\endgroup'));
  step('a caption pasted outside its figure is text', async (page) => { await page.select('Kappa one', 'start'); await page.paste('\\centering Seen. \\caption{Words of it.} '); }, (now) => eq(now.includes('\\caption{Words') || !now.includes('Words of it.'), false, now.slice(-160)));
  step('no heading inside a theorem', async (page) => { await page.select('Epsilon two follows', 'start'); await page.key('s', { ctrl: true, alt: true }); }, (now) => eq(now, PAPER, 'nothing changed'), false);
  tests['repair: the reader of the structure'] = async () => {
    const broken = (a, b) => STRUCT.broken(a, b).map((k) => k.t).join(), mended = (a, b) => (STRUCT.mend(a, b) || {}).text;
    eq(STRUCT.scan(PAPER).lone.length, 0, 'a sound paper');
    eq(broken('', '\\verb|{| \\url{a%b} \\{ % {\n\\begin{verbatim}\n{ $ \\fi\n\\end{verbatim}\n\\iffalse $ \\begin{x} \\fi'), '', 'what LaTeX does not read as marks');
    eq(broken('', '\\newcommand{\\be}{\\begin{equation}}\\def\\x#1{\\fi}'), '', 'half pairs in a definition');
    eq(broken('', '\\iftoggle{a}{b}{c} \\ifthenelse{a}{b}{c}'), '', 'tests that take arguments');
    eq(mended('a {b} c', 'a {b c'), 'a {b} c', 'a brace');
    eq(mended('\\iffull\nThird\n\\fi', '\\iffullThird\n\\fi'), '\\iffull\nThird\n\\fi', 'a line break');
    eq(mended('x\n\\[ a\nb \\]', 'x\n\\[ a\n\nb \\]'), 'x\n\\[ a\nb \\]', 'an empty line in a formula');
  };
  return tests;
};
