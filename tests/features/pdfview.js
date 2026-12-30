// The PDF beside the text: static/features/pdfview.js, features/pdfview.py.
'use strict';
const { spawnSync } = require('child_process');
const ALT = { ctrl: true, alt: true };
const FILL = Array.from({ length: 14 }, (_, i) => `\\section{Part ${'abcdefghijklmn'[i]}}\nThe same words open every part of this paper, and they say little.\nOnly here stands the ${['red', 'green', 'blue', 'white', 'black', 'brown', 'grey', 'pink', 'gold', 'silver', 'violet', 'orange', 'yellow', 'purple'][i]} colour, in a sentence long enough to fill more than one line of a page that LaTeX makes, so that it is broken.\nThe sum $\\sum_{i=1}^{n} x_i$ is tall.\n\\[ a^2 + b^2 = c^2 \\]\nThe last words of the part follow the formula.\n`).join('\n');
const TEXT = `\\documentclass{article}\n\\begin{document}\n${FILL}\n\\end{document}\n`;

const RICH = `\\documentclass{article}
\\usepackage{amsmath}
\\usepackage[n,advantage,operators,sets,adversary,landau,probability,notions,logic,ff,mm,primitives,events,complexity,oracles,asymptotics,keys]{cryptocode}
\\title{Counting Walnuts Without Clocks}
\\author{Ada Example \\and Bob Sample}
\\begin{document}
\\maketitle
\\section{Introduction}
Counters are common in practice, and we study what happens when two parties share one.\\footnote{They may write letters, which are slow.}

\\begin{figure}[ht]
\\centering
\\procedure[linenumbering]{Game $G_0(\\adv)$}{%
  k \\sample \\bin^n \\\\
  c \\gets E_k(m) \\\\
  \\pcif c \\in S \\pcthen \\\\
  \\pcreturn b = b'}
\\caption{The game that hides a message.}
\\end{figure}

\\begin{table}[ht]
\\centering
\\begin{tabular}{lr}
Walnut & 128 \\\\
Chestnut & 256
\\end{tabular}
\\caption{Speed of the invented schemes.}
\\end{table}

Clocks should be read by one person only, as the last words of this paper say.
\\end{document}
`;

module.exports = ({ eq, has, hasNot, sleep }) => {
  // a paper with a title, a game and a table, built, with its PDF beside it
  const rich = async (env, page) => {
    env.write('main.tex', RICH); latex(env);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes('last words'))`, 8000, 'the paper');
    await page.key('d', ALT); await drawn(page); await sleep(300);
  };
  const mouse = async (page, x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }); };
  // where the line of the PDF with these words is on the screen, once in view
  const rowAt = (page, text) => page.eval(`(async () => { const V = PDFVIEW, l = document.querySelector('.pdf-pages');
    for (const [k, p] of V.doc.pages.entries()) for (const r of p.rows) { if (!p.words.slice(r.from, r.to).map((w) => w[4]).join(' ').includes(${JSON.stringify(text)})) continue;
      const d = l.children[k]; l.scrollTop = d.offsetTop + (r.y0 - p.top) * V.scale - 250; await new Promise((q) => setTimeout(q, 80)); const b = d.getBoundingClientRect(), w = p.words[r.from];
      return { x: b.left + ((w[0] + w[2]) / 2 - V.crop.x) * V.scale, y: b.top + ((r.y0 + r.y1) / 2 - p.top) * V.scale }; } })()`);
  const latex = (env) => {
    const r = spawnSync('pdflatex', ['-synctex=1', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'], { cwd: env.paper, encoding: 'latin1' });
    eq(r.status, 0, 'pdflatex');
  };
  const fresh = async (env, page, build = true) => {
    env.write('main.tex', TEXT);
    if (build) latex(env);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes('violet'))`, 8000, 'the paper');
  };
  const drawn = (page) => page.waitFor(`PDFVIEW.doc && document.querySelector('.pdf-page.drawn')`, 15000, 'the pages');
  // the words of the marked line, and whether the mark lies in the pane
  const marked = (page) => page.eval(`(() => { const m = PDFVIEW.mark; if (!m) return ''; const p = PDFVIEW.doc.pages[m.page - 1], r = p.rows[m.row]; return p.words.slice(r.from, r.to).map((w) => w[4]).join(' '); })()`);
  const IN_VIEW = `(() => { const m = document.querySelector('.pdf-mark').getBoundingClientRect(), l = document.querySelector('.pdf-pages').getBoundingClientRect(); return m.top >= l.top && m.bottom <= l.bottom; })()`;
  const at = async (page, word) => { await page.select(word, 'end'); await sleep(450); };
  return {
    async 'pdf: the PDF stands beside the text, and the line of the cursor is marked in it'(env, page) {
      await fresh(env, page);
      await page.key('d', ALT);
      await drawn(page);
      eq(await page.eval(`$('#view-pdf').getAttribute('aria-checked') + ' ' + $('#view-continuous').getAttribute('aria-checked')`), 'true false', 'the view');
      eq(await page.eval(`$('#doc').getBoundingClientRect().right <= $('#pdfside').getBoundingClientRect().left`), true, 'the text beside it, not under it');
      for (const w of ['green', 'orange', 'black', 'purple', 'red']) {
        await at(page, w);
        has(await marked(page), w, 'the line marked');
        await page.waitFor(IN_VIEW, 4000, 'the mark in view: ' + w);
      }
      eq(await page.eval(`CSS.highlights.has('pdf-here')`), true, 'the sentence is marked in the text');
      await page.select('Part c', 'end'); await sleep(450);
      eq(await marked(page), '3 Part c', 'a heading with its number');
      // typing marks on, and what no build has seen is said
      await page.key('d', ALT);
      eq(await page.eval(`$('#pdfside').hidden + ' ' + $('#view-continuous').getAttribute('aria-checked') + ' ' + CSS.highlights.has('pdf-here')`), 'true true false', 'hidden again');
    },
    async 'pdf: a click on a page puts the cursor there, at the height of the click; Enter and Escape in the pane'(env, page) {
      await fresh(env, page);
      await page.click('#view-pdf');
      await drawn(page);
      for (const w of ['silver', 'blue', 'white']) {
        const q = await page.eval(`(() => { const V = PDFVIEW, k = V.doc.pages.findIndex((p) => p.words.some((x) => x[4] === '${w}')), p = V.doc.pages[k], x = p.words.find((y) => y[4] === '${w}');
          const l = document.querySelector('.pdf-pages'), d = l.children[k]; l.scrollTop = d.offsetTop + (x[1] - p.top) * V.scale - 250; const b = d.getBoundingClientRect();
          return { x: b.left + ((x[0] + x[2]) / 2 - V.crop.x) * V.scale, y: b.top + ((x[1] + x[3]) / 2 - p.top) * V.scale }; })()`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: q.x, y: q.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
        await sleep(100);
        const got = await page.eval(`(() => { const s = getSelection(), r = s.getRangeAt(0).getClientRects()[0]; return { t: s.anchorNode.data.slice(Math.max(0, s.anchorOffset - 8), s.anchorOffset + 8), y: r.top + r.height / 2, on: document.activeElement.isContentEditable }; })()`);
        has(got.t, w, 'the word clicked');
        eq(got.on, true, 'the text has the keyboard');
        if (Math.abs(got.y - q.y) > 30) throw new Error(`${w}: clicked at ${q.y}, the cursor at ${got.y}`);
      }
      const before = env.read('main.tex');
      await page.eval(`document.querySelector('.pdf-pages').focus()`);
      await page.key('Escape');
      await page.typeKeys('Z');
      await page.save();
      eq(env.read('main.tex').length, before.length + 1, 'Escape goes back to the text: one letter typed');
    },
    async 'pdf: a click on the title, a name, a line of a game or a number in a table goes there, without a message'(env, page) {
      await rich(env, page);
      for (const [row, el] of [['Counting Walnuts Without', 'h1.doctitle'], ['Ada Example', '.docauthors .name'], ['return b = b', '.seg.figure, .seg.figure *'], ['if c', '.seg.figure, .seg.figure *'], ['256', '.seg.table, .seg.table *'], ['They may write letters', '.chip.fnote']]) {
        const q = await rowAt(page, row);
        await page.eval(`(() => { for (const t of document.querySelectorAll('#toasts > *')) t.remove(); for (const e of document.querySelectorAll('.boxflash')) e.classList.remove('boxflash'); })()`);
        await mouse(page, q.x, q.y); await sleep(120);
        eq(await page.eval(`$('#toasts') ? $('#toasts').textContent : ''`), '', 'said at ' + row);
        eq(await page.eval(`(() => { const e = document.querySelector('.boxflash'); return !!e && e.matches(${JSON.stringify(el)}); })()`), true, 'shown for ' + row);
        eq(await page.eval(`(() => { const r = document.querySelector('.boxflash').getBoundingClientRect(); return (r.top < ${q.y} + 40 && r.bottom > ${q.y} - 40) || (scrollY === 0 && r.bottom < ${q.y} && r.top > 0); })()`), true, 'at the height of the click: ' + row);
        has(await marked(page), row, 'the line stays marked');
        await sleep(700);
        has(await marked(page), row, 'and is so a while later');
      }
      // a second click on the same block shows it as long as the first did
      const again = await rowAt(page, 'return b = b');
      await mouse(page, again.x, again.y); await sleep(800);
      await mouse(page, again.x, again.y); await sleep(700);
      eq(await page.eval(`!!document.querySelector('.boxflash')`), true, 'the frame of the second click');
      eq(await page.eval(`(() => { const l = document.querySelector('.pdf-pages'); return l.offsetHeight - l.clientHeight; })()`), 0, 'no bar at the foot of the pages');
      eq(env.read('main.tex'), RICH, 'the file');
    },
    async 'pdf: the title, a name and a line of a game clicked in the text are marked in the PDF'(env, page) {
      await rich(env, page);
      const state = () => page.eval(`document.querySelector('.pdf-state').textContent`);
      const press = async (js) => { await page.eval(`(${js}).scrollIntoView({ block: 'center' })`); await sleep(150); const b = await page.eval(`(() => { const r = (${js}).getBoundingClientRect(); return { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 }; })()`); await mouse(page, b.x, b.y); await sleep(500); };
      for (const [js, row] of [[`$('#doc h1.doctitle')`, 'Counting Walnuts'], [`document.querySelectorAll('.docauthors .name')[1]`, 'Bob Sample']]) {
        await press(js);
        has(await marked(page), row); hasNot(await state(), 'not in this PDF');
        await page.key('Escape'); await sleep(200);
      }
      await page.eval(`(() => { const s = ORDER.find((x) => x.kind === 'figure'), r = document.createRange(); r.selectNodeContents(s.edit || s.el.querySelector('[contenteditable=true]')); r.collapse(true); s.el.querySelector('[contenteditable=true]').focus(); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
      await sleep(500);
      eq(await page.eval(`PDFVIEW.mark && PDFVIEW.doc.pages[PDFVIEW.mark.page - 1].rows[PDFVIEW.mark.row] !== undefined`), true, 'the figure is marked');
      hasNot(await state(), 'not in this PDF');
    },
    async 'pdf: words that no build has seen are said so; a new PDF takes the place of the old one'(env, page) {
      await fresh(env, page);
      await page.click('#view-pdf');
      await drawn(page);
      await page.select('follow the formula.', 'end');
      await page.key('Enter');
      await page.typeKeys('Zebras graze quietly beneath tall acacia trees tonight');
      await sleep(500);
      eq(await page.eval(`document.querySelector('.pdf-state').textContent`), 'not in this PDF yet', 'said');
      eq(await page.eval(`!document.querySelector('.pdf-mark')`), true, 'no line is marked');
      await page.save();
      latex(env);
      const old = await page.eval(`PDFVIEW.doc.stamp`);
      await page.eval(`document.dispatchEvent(new CustomEvent('build-state', { detail: { state: 'ok' } }))`);
      await page.waitFor(`PDFVIEW.doc.stamp !== ${JSON.stringify(old)}`, 8000, 'the new PDF');
      await at(page, 'graze');
      has(await marked(page), 'Zebras', 'its line');
      await page.waitFor(`/^built/.test(document.querySelector('.pdf-state').textContent)`, 8000, 'when it was built');
    },
    async 'pdf: without a PDF the pane says so and offers to build; it comes back after a reload'(env, page) {
      await fresh(env, page, false);
      await page.key('d', ALT);
      await page.waitFor(`/No PDF yet/.test($('#pdfside').innerText)`, 5000, 'No PDF yet');
      eq(await page.eval(`!![...document.querySelectorAll('#pdfside button')].find((b) => b.textContent === 'Build now' && b.getClientRects().length)`), true, 'Build now');
      await page.eval(`window.__before = 1`);
      await page.send('Page.reload');
      await page.waitFor(`!window.__before && typeof PDFVIEW !== 'undefined' && PDFVIEW.on && !$('#pdfside').hidden`, 10000, 'the pane after a reload');
      await page.click('#view-pages');
      eq(await page.eval(`$('#pdfside').hidden + ' ' + document.body.classList.contains('pages')`), 'true true', 'Pages closes it');
    },
    async 'pdf: in a narrow window the pane has all its controls'(env, page) {
      await fresh(env, page);
      await page.click('#view-pdf');
      await drawn(page);
      const { PROBE } = require('./layout.js');
      for (const w of [1400, 900, 700]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 700, deviceScaleFactor: 1, mobile: false });
        await sleep(200);
        eq((await page.eval(`${PROBE}('#pdfside')`)).join('; '), '', 'at ' + w);
        eq((await page.eval(`${PROBE}('#bar')`)).join('; '), '', 'header at ' + w);
      }
    },
  };
};
