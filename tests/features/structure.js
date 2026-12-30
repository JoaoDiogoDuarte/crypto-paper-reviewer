// Structure: names and labels in the margin (static/features/structure.js).
'use strict';
const TEXT = `\\documentclass{article}\n\\usepackage{amsmath}\n\\newtheorem{lemma}{Lemma}\n\\begin{document}\n\\section{One}\\label{sec:one}\nWords before the lemma fill a line of the page and then a part of the next one, so that the text is justified.\n\\begin{lemma}\\label{lem:a}\nA short one.\n\\end{lemma}\n\\begin{itemize}\n\\item First.\n\\item Second.\n\\end{itemize}\n\n\\begin{equation}\\label{eq:b}\na = b\n\\end{equation}\n\nLast words.\n\\end{document}\n`;
module.exports = ({ eq, has, sleep }) => ({
  async 'structure: names and labels stand in the margin, and no line of the text moves'(env, page) {
    env.write('main.tex', TEXT);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes('Last words'))`, 8000, 'the paper');
    const lines = () => page.eval(`(() => { const r = document.createRange(); r.selectNodeContents($('#doc')); return [...r.getClientRects()].filter((x) => x.width > 2 && x.height > 4).map((x) => [x.left, x.top, x.width].map(Math.round).join()).join(' '); })()`);
    for (const w of [1400, 1100, 900]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
      await sleep(250);
      const before = await lines();
      await page.key('i', { ctrl: true, alt: true });
      await sleep(250);
      eq(await lines() === before, true, 'every line where it was, at ' + w);
      const m = await page.eval(`(() => { const d = $('#doc').getBoundingClientRect(), b = $('#sidebar').getBoundingClientRect(); return { names: [...document.querySelectorAll('#structure button')].map((b) => b.textContent).join(' '),
        bad: [...document.querySelectorAll('#structure button')].filter((e) => { const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t !== e || r.left < 0 || r.right > innerWidth || (r.right > FRAME.x - 4 && r.left < FRAME.x + FRAME.w + 4); }).map((e) => e.textContent).join() }; })()`);
      for (const n of ['lemma', 'lem:a', 'itemize', 'equation', 'eq:b', 'sec:one']) has(m.names, n, 'at ' + w);
      eq(m.bad, '', 'none covered or over the text at ' + w);
      await page.key('i', { ctrl: true, alt: true });
      await sleep(60);
      eq(await page.eval(`$('#structure').hidden`), true, 'gone again');
    }
  },
  async 'structure: the marks follow the typing, and a name puts the cursor at its start'(env, page) {
    env.write('main.tex', TEXT);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes('Last words'))`, 8000, 'the paper');
    await page.click('#structbtn');
    const away = `(() => { const b = [...document.querySelectorAll('.st-name')].find((x) => x.textContent === 'lemma').getBoundingClientRect(), h = document.querySelector('.thmhead').getBoundingClientRect(); return Math.abs(b.top - h.top) < 14; })()`;
    eq(await page.eval(away), true, 'beside its line');
    await page.select('justified', 'end');
    await page.typeKeys(' and more words that make one line more of this paragraph than before it was so typed here');
    await sleep(400);
    eq(await page.eval(away), true, 'beside its line after typing');
    await page.click(`js:[...document.querySelectorAll('.st-name')].find((x) => x.textContent === 'lemma')`);
    await page.typeKeys('Z');
    await page.save();
    has(env.read('main.tex').replace(/\s+/g, ' '), 'ZA short one.', 'the cursor was at its start');
    await page.click('#structbtn');
  },
  async 'LaTeX view: none of the three views is marked while it is open; a line number stands beside its line'(env, page) {
    const views = () => page.eval(`['continuous', 'pages', 'pdf'].map((v) => $('#view-' + v).getAttribute('aria-checked')).join()`);
    eq(await views(), 'true,false,false', 'before');
    await page.key('e', { ctrl: true, alt: true });
    await page.waitFor(`SRC.on && $('#srchl').children.length > 3`, 4000, 'the LaTeX view');
    await sleep(400);
    eq(await views(), 'false,false,false', 'open');
    eq(await page.eval(`[...$('#srcgutter').children].every((g, i) => Math.abs(g.getBoundingClientRect().top - $('#srchl').children[i].getBoundingClientRect().top) < 1)`), true, 'the numbers');
    await page.key('e', { ctrl: true, alt: true });
    await sleep(60);
    eq(await views(), 'true,false,false', 'after');
  },
});
