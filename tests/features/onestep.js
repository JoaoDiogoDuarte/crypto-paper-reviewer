// Keys that delete or change: one Ctrl+Z takes back just what the key did.
'use strict';
const PAPER = String.raw`\documentclass{article}
\newtheorem{theorem}{Theorem}
\begin{document}
\section{Introduction}\label{sec:intro}

First words of the paper stand here.

Second words of the paper stand here.

\begin{itemize}
  \item Apples are red.
  \item Pears are green.
  \item Plums are blue.
\end{itemize}

\begin{theorem}\label{thm:a}
Every even number is a sum.
\end{theorem}

\section{Model}

Last words of the paper.
\end{document}
`;
module.exports = ({ eq, sleep }) => {
  async function load(env, page) {
    env.write('main.tex', PAPER);
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('First words')`, 8000, 'the paper');
    await page.eval('HISTORY.undo.length = 0; HISTORY.redo.length = 0; 0');
    await sleep(100);
  }
  const text = (page) => page.eval(`(commit(), FILES['main.tex'].text)`);
  const C = { ctrl: true };
  const HERE = { paragraph: 'Second words', item: 'Pears are', statement: 'Every even', heading: 'Introduc' };
  // typed, the key, typed again: each of the three goes and comes by itself
  async function each(env, page, press, places = Object.keys(HERE)) {
    env.write('main.tex', PAPER);
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('First words')`, 8000, 'the paper');
    for (const place of places) {
      await page.eval(`(FILES['main.tex'].text = ${JSON.stringify(PAPER)}, clearTimeout(typingSnap), typingSnap = null, render(), HISTORY.undo.length = 0, HISTORY.redo.length = 0)`);
      const w = HERE[place], typed = PAPER.replace(w, w + ' ab');
      await page.select(w, 'end');
      await page.typeKeys(' ab');
      await press(page); await sleep(40);
      const did = await text(page);
      eq(did !== typed, true, `${place}: the key did something`);
      await page.typeKeys('xy');
      const after = await text(page);
      for (const [k, want, what] of [['z', did, 'one Ctrl+Z takes back what was typed after it'], ['z', typed, 'the next brings back what the key took'],
        ['z', PAPER, 'and then the typing before it'], ['y', typed, 'redo'], ['y', did, 'redo of the key'], ['y', after, 'redo of all']]) {
        await page.key(k, C); await sleep(40);
        eq(await text(page), want, `${place}: ${what}`);
      }
    }
  }
  return {
    async 'onestep: Backspace, Delete and Ctrl+Q are steps of their own'(env, page) {
      await each(env, page, (p) => p.key('Backspace'));
      await each(env, page, (p) => p.key('Delete'));
      await each(env, page, (p) => p.key('q', C));
    },
    async 'onestep: Ctrl+Backspace and Ctrl+Delete are steps of their own'(env, page) {
      await each(env, page, (p) => p.key('Backspace', C));
      await each(env, page, (p) => p.key('Delete', C));
    },
    async 'onestep: deleting, cutting and doubling the line are steps of their own'(env, page) {
      await each(env, page, (p) => p.key('d', C));
      await each(env, page, (p) => p.key('p', C));
      await each(env, page, (p) => p.key('w', { alt: true }));
    },
    async 'onestep: the line of a list item is deleted and doubled with its item'(env, page) {
      await load(env, page);
      await page.select('Pears are', 'end');
      await page.key('d', C); await sleep(60);
      eq(await text(page), PAPER.replace('  \\item Pears are green.\n', ''), 'the item is gone, the one above is as it was');
      await page.key('z', C); await sleep(60);
      eq(await text(page), PAPER, 'one Ctrl+Z');
      await page.select('Pears are', 'end');
      await page.key('p', C); await sleep(60);
      const two = PAPER.replace('  \\item Pears are green.\n', (m) => m + m);
      eq(await text(page), two, 'the item twice');
      await page.typeKeys(' More.'); await sleep(60);
      eq(await text(page), PAPER.replace('  \\item Pears are green.\n', (m) => m + m.replace('green.', 'green. More.')), 'typed at the end of the copy');
      await page.key('z', C); await page.key('z', C); await sleep(60);
      eq(await text(page), PAPER, 'two Ctrl+Z');
    },
    async 'onestep: Ctrl+Q is undone by itself, letter by letter, and not with the typing around it'(env, page) {
      await load(env, page);
      const is = (w) => PAPER.replace('Second words of', w + ' of');
      await page.select('Second words', 'end');
      await page.key('q', C); await page.key('q', C); await sleep(60);
      eq(await text(page), is('Second wor'), 'two letters are gone');
      await page.key('z', C); await sleep(60);
      eq(await text(page), is('Second word'), 'one Ctrl+Z, one letter');
      await page.key('z', C); await sleep(60);
      eq(await text(page), is('Second words'), 'and the other');
      await page.typeKeys(' abc'); await page.key('q', C); await page.typeKeys('xy'); await sleep(60);
      eq(await text(page), is('Second words abxy'), 'typed, deleted, typed');
      await page.key('z', C); await sleep(60);
      eq(await text(page), is('Second words ab'), 'what was typed after it');
      await page.key('z', C); await sleep(60);
      eq(await text(page), is('Second words abc'), 'the letter alone');
      await page.key('s', C); for (let i = 0; i < 80 && env.read('main.tex') !== is('Second words abc'); i++) await sleep(100);
      eq(env.read('main.tex'), is('Second words abc'), 'saved so');
    },
  };
};
