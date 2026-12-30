// Rename (static/features/rename.js): a symbol, a macro or a label in all files,
// the places listed first, one step of undo.  Real keys; the files on disk are compared.
'use strict';
const R = String.raw;
const MAIN = R`\documentclass{article}
\usepackage{amsthm,amsmath,cleveref,algorithmic}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}{Lemma}
\input{notation}
\begin{document}
\title{On $q$ queries}
\maketitle

\section{Asking $q$ times}\label{sec:ask}

An adversary makes $q$ queries, by \cref{lem:a,lem:ab}. % once $q$ or \Adv{x} at \ref{lem:a}

\begin{theorem}[With $q$ queries]\label{lem:ab}
We have $\Adv{q}{q}\le\bound$, and $x^q+\frac q2+\mathcal{q}+q_{enc}+aq+q_i$.
\end{theorem}

\begin{lemma}\label{lem:a}
As in \lemref{ab} and \crefrange{lem:a}{lem:ab}, \Advx too, and \verb|\Adv lem:a|.
\end{lemma}

\input{more}

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;
const NOTATION = R`\newcommand{\Adv}[2]{\mathbf{Adv}^{\mathsf{#1}}(#2)}
\newcommand{\Advx}{advantage}
\newcommand{\bound}{q^2/2^n}
\newcommand{\lemref}[1]{\cref{lem:#1}}
`;
const MORE = R`\begin{equation}\label{eq:q}
  \Adv{cpa}{q} \le q + 1
\end{equation}

\begin{table}[t]
\caption{For $q$}\label{tab:q}
\begin{tabular}{c} $q$ \\ $2q$ \end{tabular}
\end{table}

\begin{figure}[t]
\begin{algorithmic}
\State $i\gets q$
\end{algorithmic}
\caption{Game}
\end{figure}

\iffalse old $q$ \fi

Then \cref{lem:a} ends it.
`;
const BIB = R`@article{A, author={Ada A}, title={On $\Adv{x}{y}$}, journal={J}, year=2020}
`;
module.exports = ({ eq, has, hasNot, sleep }) => {
  async function start(env, page, files = {}) {
    const all = { 'main.tex': MAIN, 'notation.tex': NOTATION, 'more.tex': MORE, 'refs.bib': BIB, ...files };
    for (const [n, t] of Object.entries(all)) env.write(n, t);
    await page.eval('load(true)');
    await page.waitFor(`FILES['more.tex'] && FILES['more.tex'].text === ${JSON.stringify(all['more.tex'])} && FILES['main.tex'].text === ${JSON.stringify(all['main.tex'])} && !!document.querySelector('#doc .chip.math')`, 9000, 'the paper');
    return all;
  }
  // the cursor right after a formula, a reference
  const after = (page, src) => page.eval(`(() => { const c = [...document.querySelectorAll('#doc .chip')].find((c) => c.dataset.src === ${JSON.stringify(src)} && hostOf(c) && !c.closest('.heading')), r = document.createRange(); r.setStartAfter(c); r.collapse(true); hostOf(c).focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
  const f2 = async (page, name) => { await page.key('F2'); await page.waitFor(`RN.what && RN.what.name === ${JSON.stringify(name)} && document.activeElement.className === 'rn-to'`, 4000, `F2 takes ${name}`); await page.waitFor(`document.querySelectorAll('.rn-group').length`, 3000, 'the groups'); };
  const groups = (page) => page.eval(`Object.fromEntries([...document.querySelectorAll('.rn-group')].map((g) => [g.querySelector('.rn-name').firstChild.data, g.querySelector('.rn-count').textContent + (g.getAttribute('aria-checked') === 'false' ? ' left' : '')]))`);
  const says = (page) => page.eval(`document.querySelector('.rn-says').textContent`);
  const swap = (t, pairs) => { for (const [a, b] of pairs) { if (!t.includes(a)) throw new Error('not in the text: ' + a); t = t.replace(a, b); } return t; };
  const go = async (page) => { await page.key('Enter', { ctrl: true }); await page.waitFor(`$('#panel').hidden`, 4000, 'done'); };
  const same = (env, all, what) => { for (const [n, t] of Object.entries(all)) eq(env.read(n), t, `${what}: ${n}`); };
  async function undone(env, page, all) { await page.key('z', { ctrl: true }); await page.save(); same(env, all, 'one undo brings back'); }

  return {
    async 'rename: a symbol in titles, names, formulas, tables, games and macros, and nothing that only looks like it'(env, page) {
      const all = await start(env, page);
      await after(page, '$q$'); await f2(page, 'q');
      await page.typeKeys('Q');
      await sleep(300);
      eq(JSON.stringify(await groups(page)), JSON.stringify({ 'Macros of the preamble': '1', 'Titles and captions': '4', 'Statements and proofs': '5', 'Displayed equations': '2', Text: '1', 'Games and algorithms': '1', 'Table 1': '2',
        Comments: '2 left', 'With a name at its foot': '1 left', 'Beside another letter': '1 left', 'In another font': '1 left' }), 'the list');
      eq(await page.eval(`FILES['main.tex'].text`), MAIN, 'nothing changes before the key');
      await go(page); await page.save();
      const now = { ...all,
        'main.tex': swap(MAIN, [['On $q$', 'On $Q$'], ['Asking $q$', 'Asking $Q$'], ['makes $q$', 'makes $Q$'], ['With $q$', 'With $Q$'], ['\\Adv{q}{q}', '\\Adv{Q}{Q}'], ['x^q+\\frac q2', 'x^Q+\\frac Q2'], ['aq+q_i', 'aq+Q_i']]),
        'notation.tex': swap(NOTATION, [['{q^2', '{Q^2']]),
        'more.tex': swap(MORE, [['{cpa}{q} \\le q', '{cpa}{Q} \\le Q'], ['For $q$', 'For $Q$'], ['$q$ \\\\ $2q$', '$Q$ \\\\ $2Q$'], ['\\gets q', '\\gets Q']]) };
      same(env, now, 'renamed');
      has(await page.eval(`[...document.querySelectorAll('#doc .chip.math')].find((c) => c.dataset.src.includes('\\\\bound')).querySelector('.katex-html').textContent`), 'Q2/2n', 'the page shows the macro as it is now');
      await undone(env, page, all);
      has(await page.eval(`[...document.querySelectorAll('#doc .chip.math')].find((c) => c.dataset.src.includes('\\\\bound')).querySelector('.katex-html').textContent`), 'q2/2n', 'and as it was, after the undo');
    },
    async 'rename: the cursor stays at the formula, after the renaming and after its undo'(env, page) {
      const many = Array.from({ length: 40 }, (_, i) => `Case ${i} with $z_{${i}}$ for $q$ here.`).join('\n\n');
      await start(env, page, { 'main.tex': MAIN.replace('\\input{more}', () => many + '\n\n\\input{more}') });
      const at = () => page.eval(`(() => { const s = getSelection(), h = s.rangeCount && hostOf(s.focusNode); return h && document.activeElement === h ? h.textContent.slice(0, 7) + ' ' + (caretLine() && caretLine().top > 0 && caretLine().bottom < innerHeight ? 'in sight' : 'out of sight') : 'nowhere: ' + document.activeElement.id; })()`);
      for (const inBox of [false, true]) {
        await page.select('Case 7 with', 'end');
        await page.eval(`(() => { const c = [...hostOf(getSelection().focusNode).querySelectorAll('.chip.math')].pop(), r = document.createRange(); r.setStartAfter(c); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); if (${inBox}) c.click(); })()`);
        await sleep(300);
        await f2(page, 'q');
        await page.typeKeys('Q'); await sleep(300);
        await go(page); await sleep(200);
        eq(await at(), 'Case 7  in sight', 'after the renaming, formula box ' + inBox);
        await page.key('z', { ctrl: true }); await sleep(300);
        eq(await at(), 'Case 7  in sight', 'after the undo, formula box ' + inBox);
      }
    },
    async 'rename: a macro with its definition and in the .bib, not a longer name, a comment or verbatim'(env, page) {
      const all = await start(env, page);
      await after(page, '$\\Adv{q}{q}\\le\\bound$'); await f2(page, '\\Adv');
      await page.typeKeys('Advx'); await sleep(200);
      eq(await says(page), '\\Advx is already a macro of the paper', 'a name in use');
      await page.key('Enter', { ctrl: true });
      eq(await page.eval(`FILES['main.tex'].text`), MAIN, 'and nothing is renamed');
      await page.key('a', { ctrl: true }); await page.typeKeys('\\Pr'); await sleep(200);
      eq(await says(page), '\\Pr is already a command of LaTeX', 'a name of LaTeX');
      await page.key('a', { ctrl: true }); await page.typeKeys('\\Gain');
      await page.waitFor(`document.querySelector('#panel-rename').textContent.includes('Other files')`, 4000, 'the .bib');
      await go(page); await page.save();
      same(env, { ...all, 'main.tex': swap(MAIN, [['$\\Adv{q}', '$\\Gain{q}']]), 'notation.tex': swap(NOTATION, [['{\\Adv}', '{\\Gain}']]), 'more.tex': swap(MORE, [['\\Adv{cpa}', '\\Gain{cpa}']]), 'refs.bib': swap(BIB, [['\\Adv', '\\Gain']]) }, 'renamed');
      hasNot(await page.eval(`[...document.querySelectorAll('#doc .katex-error')].map((e) => e.textContent).join()`), 'Gain', 'the page knows it');
      await undone(env, page, all);
    },
    async 'rename: a label, by its references of every kind and a macro that writes part of it'(env, page) {
      const all = await start(env, page);
      await page.eval(`toggleSidebar(false)`);
      await after(page, '\\cref{lem:a}'); await f2(page, 'lem:a');
      await page.typeKeys('lem:first'); await sleep(200);
      await go(page); await page.save();
      const now = { ...all, 'main.tex': swap(MAIN, [['\\cref{lem:a,', '\\cref{lem:first,'], ['\\label{lem:a}\n', '\\label{lem:first}\n'], ['\\crefrange{lem:a}', '\\crefrange{lem:first}']]), 'more.tex': swap(MORE, [['\\cref{lem:a}', '\\cref{lem:first}']]) };
      same(env, now, 'renamed');
      eq(await page.eval(`document.querySelectorAll('#doc .chip.ref.undef').length`), 0, 'no reference is lost');
      await undone(env, page, all);
      // \lemref{ab} writes lem: itself
      await after(page, '\\cref{lem:a,lem:ab}'); await page.key('F2');
      await page.waitFor(`RN.choices.length === 2`, 3000, 'which of the two');
      await page.click('.rn-pick button:nth-child(2)');
      await page.typeKeys('lem:other'); await sleep(200);
      await go(page); await page.save();
      has(env.read('main.tex'), '\\lemref{other}', 'the part of it');
      has(env.read('main.tex'), '\\cref{lem:a,lem:other}', 'the others');
    },
    async 'rename: a group and a place are left out with Space, a comment is taken when ticked'(env, page) {
      const all = await start(env, page);
      await after(page, '$q$'); await f2(page, 'q');
      await page.typeKeys('p'); await sleep(200);
      await page.key('Enter');
      const row = async (name) => { await page.key('Home'); for (let i = 0; i < 60; i++) { if ((await page.eval(`document.activeElement.textContent`)).startsWith(name)) return; await page.key('ArrowDown'); } throw new Error('no row ' + name); };
      await row('Statements'); await page.key(' ');
      await row('Table 1'); await page.key('ArrowRight'); await page.key('ArrowRight'); await page.key(' ');
      await row('Comments'); await page.key('ArrowRight'); await page.key('ArrowRight'); await page.key(' ');
      const g = await groups(page);
      eq([g['Statements and proofs'], g['Table 1'], g.Comments].join(), '5 left,1 of 2,1 of 2', 'the list');
      await go(page); await page.save();
      const main = env.read('main.tex'), more = env.read('more.tex');
      has(main, '\\Adv{q}{q}', 'the statement stays'); has(main, '% once $p$', 'the comment'); has(main, 'makes $p$', 'the text');
      has(more, '$q$ \\\\ $2p$', 'one cell'); has(more, 'old $q$ \\fi', 'the other comment');
      await undone(env, page, all);
    },
    async 'rename: another meaning in another section is listed, not ticked, and a name in use is said before'(env, page) {
      await start(env, page, { 'more.tex': MORE + '\n\\section{Groups}\n\nLet $q$ be a prime, the order of the group. Then $q$ is odd, and $z$ as well.\n' });
      await after(page, '$q$'); await f2(page, 'q');
      await page.waitFor(`document.querySelector('#panel-rename').textContent.includes('perhaps another q')`, 5000, 'the other q');
      eq((await groups(page))['Section 2'], '2 left', 'its places');
      await page.typeKeys('z'); await sleep(200);
      eq(await says(page), 'z already stands for something: one place, in Section 2', 'said before');
      await go(page); await page.save();
      has(env.read('more.tex'), 'Let $q$ be a prime, the order of the group. Then $q$ is odd', 'not touched');
    },
    async 'rename: F2 in an open formula, and in the LaTeX view, takes the symbol at the cursor'(env, page) {
      const all = await start(env, page);
      await page.click(`#doc .chip.math.display`);
      await page.waitFor(`!$('#drawer').hidden`, 4000, 'the formula box');
      await page.eval(`(() => { const t = $('#drawer-src'); t.setSelectionRange(t.value.indexOf('\\\\le q') + 5, t.value.indexOf('\\\\le q') + 5); })()`);
      await f2(page, 'q');
      eq(await page.eval(`$('#drawer').hidden`), true, 'the box is closed');
      await page.key('Escape');
      await page.eval(`toggleSource(true)`);
      await page.waitFor(`SRC.on && $('#srcta').value.length > 50`, 5000, 'the LaTeX');
      await page.eval(`openSourceFile('notation.tex')`);
      await page.waitFor(`SRC.name === 'notation.tex'`, 5000, 'the file');
      await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf('\\\\Adv}'); t.focus(); t.setSelectionRange(i + 2, i + 2); })()`);
      await f2(page, '\\Adv');
      await page.typeKeys('Gain'); await sleep(200);
      await go(page);
      has(await page.eval(`$('#srcta').value`), '\\newcommand{\\Gain}[2]', 'the LaTeX shows it');
      await page.eval(`$('#srcta').focus()`);
      await page.key('z', { ctrl: true });
      eq(await page.eval(`$('#srcta').value`), NOTATION, 'and one undo');
      eq(await page.eval(`FILES['main.tex'].text`), MAIN, 'in all files');
      await page.eval(`toggleSource(false)`);
      await page.save(); same(env, all, 'as before');
    },
    async 'rename: a macro of a .sty file is not renamed without its definition'(env, page) {
      env.write('own.sty', '\\ProvidesPackage{own}\n\\newcommand{\\Win}{\\mathsf{Win}}\n');
      await start(env, page, { 'main.tex': MAIN.replace('\\input{notation}', '\\usepackage{own}\n\\input{notation}').replace('makes $q$', 'gets $\\Win$ of $q$') });
      await after(page, '$\\Win$'); await f2(page, '\\Win');
      await page.typeKeys('Loss'); await sleep(200);
      has(await says(page), 'defined in a .sty file', 'why not');
      eq(await page.eval(`document.querySelector('#panel-rename .primary').disabled`), true, 'no button');
    },
  };
};
