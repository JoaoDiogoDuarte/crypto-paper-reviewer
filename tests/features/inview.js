// The cards of references and symbols, "used in", and the statement held in
// view (static/features/inview.js).  Real keys and a real mouse.
'use strict';
const R = String.raw;
const LONG = Array.from({ length: 24 }, (_, i) => `Step ${i + 1} of the proof bounds one more term of the sum.`).join('\n\n');
const MAIN = R`\documentclass{article}
\usepackage{amsthm,amsmath,cleveref}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}{Lemma}
\newcommand{\A}{\mathcal{A}}
\begin{document}
\section{Setting}\label{sec:set}

Let $\sigma$ be the total number of blocks queried. We use $\tau$ in \cref{eq:x} and \cref{lem:one,thm:main} and \cref{nowhere}, see \cite{A}.

Then we have
\begin{equation}\label{eq:x}
  \sigma \le \tau + 1
\end{equation}

Let $q$ be a prime order of the group.

\section{Results}

\begin{lemma}[Overlap]\label{lem:one}
The values overlap with probability at most $\sigma^2$. % a note
\end{lemma}

\begin{proof}
Clear, as \cref{lem:one} says.
\end{proof}

\begin{theorem}\label{thm:main}
For all $\sigma$ the scheme is secure.
\end{theorem}

\begin{proof}
By \cref{lem:one} we have $\sigma^2$.

${LONG}

This ends it.
\end{proof}

\input{more}

\begin{thebibliography}{1}
\bibitem{A} Ada Author. A paper on cards. 2020.
\end{thebibliography}
\end{document}
`;
const MORE = R`\section{Queries}

Let $q$ be the number of oracle calls. Then $q+1$ is more, by \cref{lem:one}.

\section{Omitted}

\begin{proof}[Second proof of \cref{thm:main}]
Another way.
\end{proof}
`;
module.exports = ({ eq, has, hasNot, sleep }) => {
  async function start(env, page) {
    env.write('main.tex', MAIN); env.write('more.tex', MORE);
    await page.eval('load(true)');
    await page.waitFor(`FILES['more.tex'] && FILES['more.tex'].text === ${JSON.stringify(MORE)} && FILES['main.tex'].text === ${JSON.stringify(MAIN)} && !!document.querySelector('#doc .chip.math')`, 9000, 'the paper');
    await sleep(300);
  }
  const chip = (src, n = 0) => `[...document.querySelectorAll('#doc .chip')].filter((c) => c.dataset.src === ${JSON.stringify(src)} && hostOf(c))[${n}]`;
  const after = (page, src, n) => page.eval(`(() => { const c = ${chip(src, n)}, r = document.createRange(); c.scrollIntoView({ block: 'center' }); r.setStartAfter(c); r.collapse(true); hostOf(c).focus({ preventScroll: true }); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
  const said = (page) => page.eval(`CARD.box && !CARD.box.hidden ? cardSaid(CARD.box) : ''`);
  const show = async (page) => { await page.key('.', { alt: true }); await page.waitFor(`CARD.box && !CARD.box.hidden`, 4000, 'the card'); return said(page); };
  const same = async (env, page) => { await page.eval('commit()'); eq(await page.eval(`FILES['main.tex'].text + FILES['more.tex'].text`), MAIN + MORE, 'the paper is not changed'); };
  const mouse = async (page, src, n) => {
    const [x, y] = JSON.parse(await page.eval(`(() => { const c = ${chip(src, n)}; c.scrollIntoView({ block: 'center' }); const b = (c.querySelector('.katex-html') || c).getBoundingClientRect(); return JSON.stringify([b.left + 4, b.top + b.height / 2]); })()`));
    await sleep(200);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 60, y: y - 40 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  };

  return {
    async 'inview: Alt+. shows the lemma and where it is used, again goes there, Alt+Left comes back; Esc and typing close it'(env, page) {
      await start(env, page);
      await after(page, '\\cref{lem:one}', 1);
      const t = await show(page);
      has(t, 'Lemma 1 (Overlap). The values overlap', 'the statement'); hasNot(t, 'a note', 'without comments');
      has(t, 'Used in the proof of Theorem 1, and in Section 1 and Section 3', 'its uses, not its own proof');
      const top = await page.eval('scrollY');
      await page.key('Escape');
      eq(await said(page), '', 'Esc closes it');
      await show(page); await page.key('.', { alt: true });
      await page.waitFor(`caretSeg() && caretSeg().src.includes('label{lem:one}')`, 4000, 'the cursor is at the lemma');
      await page.key('ArrowLeft', { alt: true });
      await page.waitFor(`Math.abs(scrollY - ${top}) < 4`, 4000, 'and back');
      await show(page);
      await page.type('x'); eq(await said(page), '', 'typing closes it');
      await page.key('Backspace'); await same(env, page);
    },
    async 'inview: the card of two labels, an equation, a citation, a label that is nowhere, and the words of a lemma'(env, page) {
      await start(env, page);
      await after(page, '\\cref{lem:one,thm:main}');
      let t = await show(page);
      has(t, 'Lemma 1 (Overlap)', 'the first'); has(t, 'Theorem 1. For all', 'the second');
      await page.key('Escape'); await after(page, '\\cref{eq:x}');
      has(await show(page), 'σ≤τ+1', 'the equation');
      await page.key('Escape'); await after(page, '\\cite{A}');
      has(await show(page), 'A paper on cards', 'the entry');
      await page.key('Escape'); await after(page, '\\cref{nowhere}');
      has(await show(page), 'No label nowhere in this paper', 'said plainly');
      await page.key('Escape'); await page.select('values overlap', 'end');
      has(await show(page), 'Lemma 1Used in the proof of Theorem 1', 'the lemma itself');
      await page.key('Escape'); await page.select('Clear', 'end');
      await page.key('.', { alt: true });
      await page.waitFor(`$('#toasts').textContent.includes('Nothing to show here')`, 3000, 'nothing at plain words');
      await same(env, page);
    },
    async 'inview: a symbol with its definition, with none, with two; the count is that of Rename; at most four lines'(env, page) {
      await start(env, page);
      const count = async (name) => { await page.key('F2'); await page.waitFor(`RN.what && RN.what.name === ${JSON.stringify(name)} && !$('#panel').hidden`, 4000, 'Rename'); await sleep(500); const n = await page.eval(`RN.places.filter(ticked).length`); await page.key('Escape'); await page.waitFor(`$('#panel').hidden`); return n; };
      const lines = () => page.eval(`Math.round((CARD.box.clientHeight - 20) / 19)`);
      for (const [src, name, n, words] of [['$\\sigma$', '\\sigma', 0, ['Let σ be the total number of blocks queried.', 'defined in Section 1', 'one definition']], ['$\\tau$', '\\tau', 0, ['No definition found for τ in this paper']], ['$q$', 'q', 1, ['the number of oracle calls', 'prime order', '2 possible definitions']]]) {
        await after(page, src, n);
        const t = await show(page);
        for (const w of words) has(t, w, name);
        eq(await lines() <= 4, true, 'four lines');
        await page.key('Escape');
        await after(page, src, n);
        const uses = await count(name);
        has(t, uses === 1 ? 'one use' : `${uses} uses`, 'as many as Rename changes');
      }
      // the nearest of two comes first
      await after(page, '$q$', 1); has(await show(page), 'qLet q be the number of oracle calls', 'that of its own section');
      await page.key('.', { alt: true });
      await page.waitFor(`caretSeg() && caretSeg().file === 'more.tex'`, 4000, 'and Alt+. goes to it');
      await same(env, page);
    },
    async 'inview: the symbols of one formula by Tab and the arrows, and the formula box'(env, page) {
      await start(env, page);
      await page.select('Then we have', 'end'); await page.key('ArrowRight');       // beside the displayed formula
      has(await show(page), 'blocks queried', 'the first with a definition');
      await page.key('Tab'); await page.key('ArrowRight');
      await page.waitFor(`cardSaid(CARD.box).includes('No definition found for τ')`, 3000, 'the next symbol');
      await page.key('Escape');
      eq(await page.eval(`!!document.activeElement.closest('#doc')`), true, 'back in the text');
      await page.eval(`${chip('$\\sigma$')}.click()`);
      await page.waitFor(`!$('#drawer').hidden && document.activeElement.id === 'drawer-src'`, 3000, 'the box');
      await page.key('End');
      has(await show(page), 'blocks queried', 'in the box');
      await page.key('Escape');
      eq(await page.eval(`$('#drawer').hidden`), false, 'Esc closes the card first');
      await page.key('Escape'); await same(env, page);
    },
    async 'inview: the mouse at rest opens a card, moving away closes it, and the setting turns it off'(env, page) {
      await start(env, page);
      await mouse(page, '\\cref{lem:one}', 1);
      await sleep(150); eq(await said(page), '', 'not at once');
      await page.waitFor(`cardSaid(cardBox()).includes('Lemma 1 (Overlap)')`, 3000, 'at rest');
      eq(await page.eval(`${chip('\\cref{lem:one}', 1)}.title`), '', 'one card, not two');
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 890 });
      await page.waitFor(`cardBox().hidden`, 3000, 'gone');
      await mouse(page, '$\\sigma$');
      await page.waitFor(`cardSaid(cardBox()).includes('blocks queried')`, 3000, 'a symbol');
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 890 });
      await page.waitFor(`cardBox().hidden`, 3000, 'gone');
      await page.eval('setCards(false)'); await mouse(page, '\\cref{lem:one}', 1); await sleep(700);
      eq(await said(page), '', 'off'); await page.eval('setCards(true)');
    },
    async 'inview: Alt+H holds the statement in its proof, never over the line with the cursor, and lets it go'(env, page) {
      await start(env, page);
      const held = () => page.eval(`HELD.box && !HELD.box.hidden ? cardSaid(HELD.box) : ''`);
      const clear = async (when) => eq(await page.eval(`(() => { const c = caretLine(), h = HELD.box.hidden ? null : HELD.box.getBoundingClientRect(); return !h || c.top >= h.bottom || c.bottom <= h.top; })()`), true, `the line is free: ${when}`);
      await page.select('scheme is secure', 'end');
      await page.key('h', { alt: true });
      await page.waitFor(`$('#toasts').textContent.includes('Put the cursor in a proof')`, 3000, 'not in a proof');
      await page.select('Step 20 of', 'end');
      await page.eval(`scrollBy(0, caretLine().top - chromeBottom() - 12)`); await sleep(200);   // the first line under the bars
      await page.key('h', { alt: true }); await sleep(300);
      has(await held(), 'Being proved', 'held'); has(await held(), 'Theorem 1. For all', 'what is proved');
      await clear('at the top');
      for (let i = 0; i < 6; i++) { await page.key('ArrowUp'); await sleep(90); await clear('going up'); }
      has(await held(), 'Theorem 1', 'still held');
      const y = await page.eval('scrollY');
      await page.key('f', { ctrl: true }); await page.waitFor(`!$('#findbar').hidden`); await sleep(300);
      eq(Math.abs(await page.eval('scrollY') - y) < 80, true, 'Find leaves the page where it is');
      await page.key('Escape'); await sleep(300);
      await page.type(' and'); await clear('typing'); for (let i = 0; i < 4; i++) await page.key('Backspace');
      await page.select('Clear', 'end'); await sleep(400);
      hasNot(await held(), 'Theorem 1', 'another proof has another statement');
      await page.select('Another way', 'end'); await sleep(400);
      has(await held(), 'Theorem 1', 'a proof elsewhere that names its theorem');
      await page.key('h', { alt: true }); await sleep(200);
      eq(await held(), '', 'let go'); eq(await page.eval('heldHeight'), 0, 'and its room');
      await same(env, page);
    },
  };
};
