// Replace all: the list of what it left, and the LaTeX view over all files
// (static/features/replaceleft.js).
'use strict';
module.exports = ({ eq, has, hasNot, sleep }) => {
  const MAIN = String.raw`\documentclass{article}
\usepackage{amsmath,amsthm}
\newtheorem{lemma}{Lemma}
\newcommand{\bound}{q^2/2^n}
\newcommand{\who}{the oracle}
\title{The oracle}
\author{Oracle Smith}
\begin{document}
\maketitle
\section{Start}\label{sec:oracle}
An oracle answers $q$ queries. % the oracle and $q$
See \cref{sec:oracle}.
\input{sections/more}
\end{document}
`, MORE = String.raw`\section{More}
The Oracle is asked $q+1$ times, or $\mathcal{q}$.
\verb|oracle| stays.

\begin{lemma}[The oracle]\label{lem:o}
It has $q^2$ states.
\end{lemma}
`;
  const capitals = async (env, page) => {
    await open(env, page);
    await page.key('h', { ctrl: true });
    await page.eval(`(() => { $('#find-case').checked = false; $('#find-q').value = 'oracle'; $('#find-r').value = 'black box'; $('#find-q').dispatchEvent(new Event('input')); })()`); await sleep(400);
    await page.eval('replaceAllMatches()'); await sleep(200);
    const text = await page.pageText();
    has(text, 'The Black box is asked', 'a capital stays one'); has(text, 'An black box answers', 'and a small letter');
    await page.eval(`(() => { $('#find-q').value = 'black box'; $('#find-r').value = 'ORAM'; $('#find-q').dispatchEvent(new Event('input')); })()`); await sleep(400);
    await page.eval('replaceAllMatches()'); await sleep(200);
    has(await page.pageText(), 'The ORAM is asked', 'a name typed with capitals is put in as it is');
  };
  async function open(env, page) {
    env.write('main.tex', MAIN); env.write('sections/more.tex', MORE);
    await page.eval('load(true)');
    await page.waitFor(`$('#doc').innerText.includes('is asked')`, 8000, 'the paper');
    await sleep(200);
  }
  async function field(page, id, text) { await page.eval(`(() => { $('${id}').focus(); $('${id}').select(); })()`); await page.typeKeys(text); await sleep(60); }
  async function replaceAll(page, q, r) {
    await page.key('h', { ctrl: true }); await sleep(80);
    await field(page, '#find-q', q); await field(page, '#find-r', r);
    await page.key('Enter', { ctrl: true }); await sleep(250);
  }
  const toast = (page) => page.eval(`[...document.querySelectorAll('.toast')].pop().textContent`);
  const heads = (page) => page.eval(`[...document.querySelectorAll('#find-left .left-head')].map((h) => h.textContent).join(' | ')`);
  const files = (env) => env.read('main.tex') + env.read('sections/more.tex');

  return {
    'replace: without Aa a capital at the start of a word stays': capitals,
    async 'replaceleft: what a replacement left is listed by the reason, and Enter goes there'(env, page) {
      await open(env, page);
      await replaceAll(page, 'oracle', 'box');
      has(await toast(page), 'Replaced 4 occurrences', 'the title, the text of both files, the name of the lemma');
      eq(await heads(page), '1In the preamble | 1In the authors | 1In listings and verbatim text | 1In comments', 'the rest, by the reason');
      has(await page.eval(`$('.left-rest').textContent`), '2 in labels, citations and commands', 'names are counted');
      await page.save();
      eq(files(env), (MAIN.replace('title{The oracle', 'title{The box').replace('An oracle', 'An box') + MORE.replace('The Oracle', 'The Box').replace('[The oracle', '[The box')), 'the files');
      // from the field into the list, to the macro of the preamble: the LaTeX view at it
      await page.key('ArrowDown'); await page.key('ArrowDown');
      has(await page.eval(`document.activeElement.textContent`), '\\newcommand{\\who}{the oracle}', 'the line');
      await page.key('Enter');
      await page.waitFor(`SRC.on && document.activeElement.id === 'srcta'`, 5000, 'the LaTeX view');
      eq(await page.eval(`$('#srcta').value.slice($('#srcta').selectionStart, $('#srcta').selectionEnd) + SRC.name`), 'oraclemain.tex', 'selected');
      // changed by hand: the list gets shorter
      await page.typeKeys('box'); await sleep(1300);
      eq(await heads(page), '1In the authors | 1In listings and verbatim text | 1In comments', 'one less');
      await page.save();
      has(env.read('main.tex'), '\\newcommand{\\who}{the box}', 'by hand');
    },
    async 'replaceleft: a symbol is changed inside formulas of all files, what stays is named, one undo'(env, page) {
      await open(env, page);
      await replaceAll(page, '$q$', '$Q$');
      eq(await heads(page), '1In the preamble | 1In comments | 1In another font, where it is another symbol', 'left');
      await page.save();
      eq(files(env), MAIN.replace('answers $q$', 'answers $Q$') + MORE.replace('$q+1$', '$Q+1$').replace('$q^2$', '$Q^2$'), 'only the symbol');
      await page.key('z', { ctrl: true }); await sleep(900);
      eq(await page.eval(`$('#find-left').hidden`), true, 'the list goes with the replacement');
      await page.save();
      eq(files(env), MAIN + MORE, 'one undo');
      // the new text holds the old one: it is not called left
      await replaceAll(page, '$q$', '$q_0$');
      eq(await heads(page), '1In the preamble | 1In comments | 1In another font, where it is another symbol', 'nothing of the new text');
      await page.key('Escape'); await sleep(100);
      eq(await page.eval(`$('#findbar').hidden && $('#find-left').hidden`), true, 'closed');
    },
    async 'replaceleft: a symbol in the lines of a game, where no $ stands, is changed too, in the same undo'(env, page) {
      const main = MAIN.replace('\\usepackage{amsmath,amsthm}', '\\usepackage{amsmath,amsthm}\n\\usepackage[advantage]{cryptocode}').replace('See \\cref', `\\begin{figure}[t]
\\procedure{Game $q$}{
  x \\sample \\bin^q \\\\
  \\pcreturn x + q
}
\\caption{The game with $q$.}
\\end{figure}

See \\cref`);
      env.write('main.tex', main); env.write('sections/more.tex', MORE);
      await page.eval('load(true)'); await page.waitFor(`ORDER.some((s) => s.kind === 'figure')`, 8000, 'the figure'); await sleep(200);
      await replaceAll(page, '$q$', '$Q$');
      eq(await heads(page), '1In the preamble | 1In comments | 1In another font, where it is another symbol', 'left');
      await page.save();
      eq(env.read('main.tex'), main.replace('answers $q$', 'answers $Q$').replace('Game $q$', 'Game $Q$').replace('^q \\\\', '^Q \\\\').replace('x + q', 'x + Q').replace('with $q$', 'with $Q$'), 'the game');
      await page.key('z', { ctrl: true }); await sleep(300); await page.save();
      eq(env.read('main.tex'), main, 'one undo');
    },
    async 'replaceleft: a file that the paper reads twice is searched and changed once'(env, page) {
      await open(env, page);
      const main = MAIN.replace('\\input{sections/more}', '\\input{sections/more}\n\\input{sections/more}');
      env.write('main.tex', main); await page.eval('load(true)'); await sleep(500);
      await replaceAll(page, 'asked', 'told');
      has(await toast(page), 'Replaced 1 occurrence ', 'once');
      await page.save();
      eq(files(env), main + MORE.replace('asked', 'told'), 'the files');
    },
    async 'replaceleft: a word that stands only in the preamble is not in the text, and is named'(env, page) {
      await open(env, page);
      await replaceAll(page, 'Smith', 'Jones');
      const t = await toast(page);
      eq(/No match|Nothing changed/.test(t) && /One|1 place/.test(t), true, t);
      eq(await heads(page), '1In the authors', 'where it is');
      await page.save();
      eq(files(env), MAIN + MORE, 'nothing changed');
    },
    async 'replaceleft: the LaTeX view searches and replaces in all files with one undo'(env, page) {
      await open(env, page);
      await page.key('e', { ctrl: true, alt: true });
      await page.waitFor(`SRC.on && SRC.name`, 5000);
      await page.eval(`openSourceFile('main.tex')`); await sleep(150);
      await page.eval(`(() => { const t = $('#srcta'); t.setSelectionRange(0, 0); t.scrollTop = 0; t.focus(); })()`);
      await page.key('h', { ctrl: true }); await sleep(80);
      await field(page, '#find-q', 'oracle');
      eq(await page.eval(`$('#find-count').textContent`), '1 of 7', 'this file');
      await page.click('#find-files');
      eq(await page.eval(`$('#find-count').textContent`), '1 of 10', 'all files');
      has(await page.eval(`$('#find-list').textContent`), 'sections/more.tex:2', 'the file and the line');
      await page.eval(`$('#find-q').focus()`);
      await page.key('Enter', { shift: true }); await sleep(250);
      eq(await page.eval(`[SRC.name, $('#srcta').value.slice($('#srcta').selectionStart, $('#srcta').selectionEnd), document.activeElement.id, $('#find-count').textContent].join(' ')`), 'sections/more.tex oracle find-q 10 of 10', 'the last one, in the other file');
      await field(page, '#find-r', 'box');
      await page.key('Enter'); await sleep(250);
      eq(await page.eval(`SRC.name + ' ' + $('#find-count').textContent`), 'main.tex 1 of 9', 'one replaced, round to the first file');
      await page.key('Enter', { ctrl: true }); await sleep(300);
      has(await toast(page), 'Replaced 9 occurrences in 2 files', 'counted');
      await page.save();
      const box = (t) => t.replace(/oracle/g, 'box').replace(/Oracle/g, 'Box');
      eq(files(env), box(MAIN) + box(MORE), 'both files');
      await page.key('z', { ctrl: true }); await sleep(300);
      await page.save();
      eq(files(env), MAIN + MORE.replace('[The oracle', '[The box'), 'the files, as after the first replacement');
      await field(page, '#find-q', 'more'); await field(page, '#find-r', 'rest');
      await page.key('Enter', { ctrl: true }); await sleep(300);
      has(await toast(page), '1 left in the names of files', 'the name of a file stays');
      await page.save();
      eq(files(env), MAIN + MORE.replace('[The oracle', '[The box').replace('More', 'Rest'), 'the word, not the \\input');
      await page.key('Escape'); await sleep(100);
      await page.key('e', { ctrl: true, alt: true });
      await page.waitFor(`!SRC.on`, 4000);
      has(await page.pageText(), 'The oracle', 'the page follows');
    },
    async 'replaceleft: an undo of All puts the cursor back where it was before the bar'(env, page) {
      await open(env, page);
      await page.select('See', 'end');
      const at = () => page.eval(`(() => { const s = captureEditorState(); return s ? s.index + ' ' + s.offset + ' ' + (hostOf(document.activeElement) ? 'in the paper' : document.activeElement.id) : 'nowhere'; })()`);
      const was = await at();
      await page.key('h', { ctrl: true }); await sleep(150);
      await field(page, '#find-q', '$q$'); await field(page, '#find-r', '$Q$');
      await page.key('Enter', { ctrl: true }); await sleep(300);
      await page.key('Escape'); await sleep(150);
      await page.key('z', { ctrl: true }); await sleep(300);
      eq(await at(), was, 'the cursor');
      await page.save();
      eq(files(env), MAIN + MORE, 'the files');
    },
    async 'replaceleft: ArrowUp brings the whole line under the header into sight'(env, page) {
      env.write('main.tex', MAIN.replace('See \\cref', Array.from({ length: 60 }, (_, i) => `Paragraph ${i} of many.`).join('\n\n') + '\n\nSee \\cref'));
      await page.eval('load(true)'); await page.waitFor(`$('#doc').textContent.includes('Paragraph 59')`, 8000, 'the paper');
      await page.select('Paragraph 45', 'end'); await sleep(200);
      let low = 1e9;
      for (let i = 0; i < 40; i++) { await page.key('ArrowUp'); await sleep(60); low = Math.min(low, await page.eval(`(() => { const b = caretLine(); return b ? Math.round(b.top - chromeBottom()) : 1e9; })()`)); }
      eq(low >= 0, true, `the line is ${low} px from the header at least`);
    },
  };
};
