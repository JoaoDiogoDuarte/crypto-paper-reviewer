// Commands that did something else than their name says: into a figure, a
// listing without its package, a reduction that is a copy, "/" in a list item.
'use strict';
const { execFileSync } = require('child_process');
const path = require('path'), fs = require('fs');
const PAPER = String.raw`\documentclass{article}
\usepackage{amsmath,amsthm,algorithm,algpseudocode}
\newtheorem{theorem}{Theorem}
\theoremstyle{definition}
\newtheorem{definition}[theorem]{Definition}
\newcommand{\G}[1]{\mathsf{G}_{#1}}
\begin{document}
\section{Introduction}\label{sec:intro}

First words of the paper.

\begin{equation}\label{eq:a}
  a = b
\end{equation}

Second words of the paper.

\begin{itemize}
  \item Apples are red.
  \item Pears are green.
  \item Plums are blue.
\end{itemize}

\begin{table}
\caption{A table.}\label{tab:a}
\begin{tabular}{cc}a & b\end{tabular}
\end{table}

\section{Model}

Third words of the paper.

\begin{figure}[t]
\begin{algorithmic}[1]
\Statex \underline{Game $\G{0}$, oracle $\mathcal{O}(x)$}
\State $y \gets 1$
\State \Return $y$
\end{algorithmic}
\caption{A game.}\label{fig:g}
\end{figure}

Last words of the paper.
\end{document}
`;
module.exports = ({ eq, has, hasNot, sleep }) => {
  const C = { ctrl: true };
  async function load(env, page, text = PAPER) {
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('First words')`, 8000, 'the paper');
    await sleep(150);
  }
  const text = (page) => page.eval(`(commit(), FILES['main.tex'].text)`);
  const toastSaid = (page) => page.eval(`document.querySelector('#toasts').textContent`);
  const run = (page, id) => page.eval(`(ACTION_DEFS.find((a) => a[0] === '${id}')[4](), 0)`);
  const type = async (page, t) => { for (const c of t) await page.key(c); await sleep(60); };
  async function builds(env, page) {
    const dir = path.join(path.dirname(env.paper), 'tex-b'), src = await text(page);
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'x.tex'), src);
    try { execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', 'x.tex'], { cwd: dir, timeout: 60000, stdio: 'pipe' }); }
    catch (e) { throw new Error('LaTeX: ' + (/^![^]{0,200}/m.exec(String(e.stdout)) || [e.message])[0]); }
  }
  async function openGame(env, page) {
    await load(env, page);
    await page.click('#doc .seg.figure .gline'); await sleep(200);
    if (!await page.eval('!!FV.page')) await page.key('Enter');
    await page.waitFor('FV.page && FV.games && FV.games.length === 1', 5000, 'the game'); await sleep(200);
  }
  const press = (page, name) => page.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('${name}') && x.getClientRects().length); if (!b) throw new Error('no ${name}'); b.click(); })()`);
  return {
    async 'commands: Turn into offers statements only, not a figure, an equation or a table'(env, page) {
      await load(env, page);
      await page.select('Second words', 'end');
      await page.key('Enter', { alt: true }); await sleep(150);
      const rows = await page.eval(`LIST.rows.map((r) => r.label).join('|')`);
      has(rows, 'Definition', 'the statements'); hasNot(rows, 'Figure', 'no figure'); hasNot(rows, 'Equation', 'no equation'); hasNot(rows, 'Table', 'no table');
    },
    async 'commands: a paragraph turned into a remark is upright at once, as it is printed'(env, page) {
      await load(env, page);
      await page.select('Second words', 'end');
      await page.key('Enter', { alt: true }); await sleep(100); await page.key('r'); await sleep(300);
      has(await text(page), '\\begin{remark}\nSecond words', 'a remark');
      const style = () => page.eval(`getComputedStyle(ORDER.find((s) => /begin.remark/.test(s.src)).edit).fontStyle`);
      eq(await style(), 'normal', 'before the save');
      await page.key('s', C);
      for (let i = 0; i < 80 && !env.read('main.tex').includes('{remark}'); i++) await sleep(100);
      await page.eval('load(true)'); await sleep(500);
      eq(await style(), 'normal', 'and after it');
    },
    async 'commands: an EasyCrypt listing builds in a paper without listings, one undo'(env, page) {
      await load(env, page);
      await page.select('Second words', 'end');
      await run(page, 'addblock');
      await page.eval(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'EasyCrypt listing').click()`); await sleep(300);
      const t = await text(page);
      has(t, '\\usepackage{listings}\n', 'its package'); hasNot(t, 'ecblock', 'no box that the paper does not have');
      await builds(env, page);
      await page.key('z', C); await sleep(100);
      eq(await text(page), PAPER, 'one Ctrl+Z');
      await load(env, page, PAPER.replace('\\begin{document}', '\\usepackage{listings}\n\\newenvironment{ecblock}{}{}\n\\begin{document}'));
      await page.select('Second words', 'end');
      await run(page, 'addblock');
      await page.eval(`[...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'EasyCrypt listing').click()`); await sleep(300);
      has(await text(page), '\\begin{ecblock}\n\\begin{lstlisting}', 'the paper has the box');
      await builds(env, page);
    },
    async 'commands: Next game, where the title is a line, gives the copy the next number'(env, page) {
      await openGame(env, page); await press(page, '+ Next game'); await sleep(200);
      const src = await page.eval('figureWithEdits()');
      has(src, '\\underline{Game $\\G{0}$, oracle'); has(src, '\\underline{Game $\\G{1}$, oracle $\\mathcal{O}(x)$}', 'the next number');
    },
    async 'commands: Reduction, where the title is a line, names the copy a reduction'(env, page) {
      await openGame(env, page); await press(page, 'Reduction'); await sleep(200);
      const src = await page.eval('figureWithEdits()');
      has(src, '\\underline{Reduction $\\mathcal{B}$}', 'its own name'); eq(src.split('Game $\\G{0}$').length, 2, 'one game G0');
    },
    async 'commands: Copy of a game, where the title is a line, has the next number too'(env, page) {
      await openGame(env, page); await page.eval('(gameDuplicate(0), 0)'); await sleep(200);
      has(await page.eval('figureWithEdits()'), '\\underline{Game $\\G{1}$, oracle', 'the next number');
    },
    async 'commands: in the short version only, in a list item, takes the item'(env, page) {
      const two = PAPER.replace('\\begin{document}', '\\newif\\iffull \\fulltrue\n\\begin{document}');
      await load(env, page, two);
      await page.select('Pears are', 'end');
      await run(page, 'versionshort'); await sleep(500);
      const t = await text(page);
      has(t, '\\item Apples are red.\n', 'the item above'); eq(/\\iffull\s*\\else\s*\\item Pears are green\.\s*\\fi\s*\\item Plums are blue\./.test(t), true, 'the item alone: ' + t.slice(t.indexOf('\\begin{itemize}'), t.indexOf('\\end{itemize}')));
      has(await toastSaid(page), 'The list item: in the short version only');
      await page.key('z', C); await sleep(150);
      eq(await text(page), two, 'one Ctrl+Z');
      const one = two.replace(/  \\item (Apples|Plums).*\n/g, '');
      await load(env, page, one);
      await page.select('Pears are', 'end');
      await run(page, 'versionshort'); await sleep(500);
      eq(/\\else\s*\\begin\{itemize\}\s*\\item Pears are green\.\s*\\end\{itemize\}\s*\\fi/.test(await text(page)), true, 'the only item: its list');
      has(await toastSaid(page), 'The list: in the short version only');
    },
    async 'commands: a paragraph moved over a heading says so'(env, page) {
      await load(env, page);
      await page.select('Third words', 'end');
      await page.key('ArrowUp', { alt: true, shift: true }); await sleep(200);
      has(await toastSaid(page), 'Out of “Model”: now above its heading');
      await page.key('ArrowDown', { alt: true, shift: true }); await sleep(200);
      has(await toastSaid(page), 'Now in “Model”, under its heading');
      eq(await text(page), PAPER, 'back where it was');
    },
    async 'commands: Bold without a selection leaves no word behind that nobody typed'(env, page) {
      await load(env, page);
      for (const id of ['bold', 'emph', 'italic', 'mono']) {
        await page.select('Second words ', 'end'); await run(page, id); await sleep(40);
        await page.select('Third words', 'end'); await sleep(60);
        eq(await text(page), PAPER, id + ': left without typing');
      }
      await page.select('Second words ', 'end'); await page.key('b', C); await type(page, 'text'); await page.select('Third words', 'end'); await sleep(60);
      has(await text(page), 'Second words \\textbf{text}of the', 'typed, the word stays');
    },
    async 'commands: the example word of Bold is not saved'(env, page) {
      await load(env, page);
      await page.select('Third words', 'end'); await type(page, 'x');
      await page.select('Second words ', 'end'); await page.key('b', C); await sleep(60);
      has(await text(page), '\\textbf{text}', 'there to be typed over');
      await page.key('s', C);
      for (let i = 0; i < 50 && env.read('main.tex') === PAPER; i++) await sleep(100);
      eq(env.read('main.tex'), PAPER.replace('Third words', 'Third wordsx'), 'the file');
    },
    async 'commands: a new paragraph heading has no text of its own'(env, page) {
      await load(env, page);
      await page.select('Second words', 'end');
      await run(page, 'addblock');
      await page.eval(`[...document.querySelectorAll('#menu button')].find((b) => /^Paragraph heading/.test(b.textContent)).click()`); await sleep(200);
      await type(page, 'Goal'); await page.key('Enter'); await type(page, 'We ask.');
      const t = await text(page);
      eq(/Second words of the paper\.\n\n\\paragraph\{Goal\}\s*We ask\.\s*\\begin\{itemize\}/.test(t), true, 'heading, then the text typed: ' + t.slice(t.indexOf('Second'), t.indexOf('Apples')));
    },
    async 'commands: "/" in a new list item offers a citation, a reference and a formula'(env, page) {
      await load(env, page);
      await page.select('Pears are green.', 'end');
      await page.key('Enter'); await page.key('/'); await sleep(100);
      eq(await page.eval(`LIST.open ? LIST.rows.map((r) => r.label).join('|') : 'closed'`), 'Equation|Citation|Reference|Something to do later', 'what goes into an item');
      await type(page, 'ref'); await page.key('Enter'); await sleep(200);
      eq(await page.eval(`document.querySelector('#palette').hidden`), false, 'the search for a label');
      await type(page, 'sec:intro'); await sleep(300); await page.key('Enter'); await sleep(300);
      const t = await text(page);
      eq(/\\item Pears are green\.\n  \\item \\\w*ref\{sec:intro\}\s*\\item Plums/.test(t), true, 'the reference in the item: ' + t.slice(t.indexOf('\\item Pears'), t.indexOf('\\end{itemize}')));
      await page.select('Plums are blue.', 'end');
      await page.key('Enter'); await type(page, '/lemma'); await page.key('Enter'); await sleep(100);
      has(await text(page), '\\item /lemma', 'no statement in an item');
    },
  };
};
