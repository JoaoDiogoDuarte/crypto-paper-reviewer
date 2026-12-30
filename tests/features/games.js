// Games written on the page (static/features/games.js): "/game" with each
// package, leaving with Esc and Enter, the caption, undo, and that the PDF builds.
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');

const paper = (pre) => String.raw`\documentclass{article}
\usepackage{amsmath,amssymb,amsthm}
${pre}\begin{document}
\section{Introduction}\label{sec:intro}

First words.

Last words.
\end{document}
`;
module.exports = ({ eq, has, hasNot, sleep }) => {
  async function start(env, page, pre) {
    env.write('main.tex', paper(pre));
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('First words')`, 8000, 'the paper');
    await sleep(150);
    await page.select('First words.', 'end');
    await page.key('Enter');
  }
  async function type(page, text) {
    for (const c of text) await page.key(c === '\n' ? 'Enter' : c === '\t' ? 'Tab' : c);
    await sleep(60);
  }
  const between = (env) => /First words\.([^]*)Last words/.exec(env.read('main.tex'))[1].trim();
  const editing = (page) => page.eval(`(FV.page && document.activeElement.className === 'gsrc') ? document.activeElement.value : null`);
  function builds(env) {
    const dir = path.dirname(env.file ? env.file('main.tex') : path.join(env.paper, 'main.tex'));
    const tex = require('path').join(require('path').dirname(env.paper), 'tex'); require('fs').mkdirSync(tex, { recursive: true });      // (the shared /tmp changes while TeX reads it)
    try { execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-output-directory=' + tex, '-jobname=pe-games-' + process.pid, 'main.tex'], { cwd: dir, timeout: 60000, stdio: 'pipe' }); }
    catch (e) { throw new Error('LaTeX: ' + (/^![^]{0,200}/m.exec(String(e.stdout)) || [e.message])[0]); }
    return execFileSync('pdftotext', ['-layout', `${tex}/pe-games-${process.pid}.pdf`, '-'], { encoding: 'utf8' });
  }
  const CC = '\\usepackage[operators,sets,adversary]{cryptocode}\n';
  return {
    async 'games: /game with cryptocode: lines, Tab, no $, Esc and Enter, the caption, and it builds'(env, page) {
      await start(env, page, CC);
      await type(page, '/game\n');
      eq(await editing(page), '', 'the cursor is in the first line');
      await type(page, 'K \\sample \\bin^k\nabort if b = 0\n\tb \\gets $x$\nreturn b');
      await page.key('Escape');
      await sleep(80);
      eq(await page.eval(`document.activeElement.classList.contains('figfocus') && !FV.page`), true, 'Esc stops on the figure');
      await page.key('ArrowDown');
      await type(page, 'The real game.\nAfter it.');
      await page.save();
      eq(between(env), String.raw`\begin{figure}[t]
  \centering
  \procedure[linenumbering]{$\mathsf{G}_0$}{%
    K \sample \bin^k \\
    \text{abort if } b = 0 \\
    \pcind b \gets x \\
    \pcind \pcreturn b
  }
  \caption{The real game.}
  \label{fig:games}
\end{figure}

After it.`, 'the source');
      has(builds(env), 'The real game.', 'the PDF');
    },
    async 'games: the line typeset while typing stands under its game, from its left edge'(env, page) {
      await start(env, page, CC);
      await type(page, '/game\nK \\sample \\bin^k');
      const off = () => page.eval(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), g = r('.figpage .game'), f = r('#gf-show'), t = r('#gf-tools');
        return { left: Math.abs(Math.round(f.left - g.left)), right: Math.abs(Math.round(t.right - g.right)), under: f.top >= g.bottom - 1, centred: g.left - r('.figpage').left > 40, inside: t.right <= r('.figpage').right + 1 }; })()`);
      eq(JSON.stringify(await off()), '{"left":0,"right":0,"under":true,"centred":true,"inside":true}', 'a short line');
      await type(page, ' \\gets \\adv(K, x_1, x_2, x_3, x_4, x_5, x_6)');
      const o = await off();
      eq(JSON.stringify([o.left, o.under, o.inside]), '[0,true,true]', 'the game grew with the line');
    },
    async 'games: < > and |S| typed without dollars are maths, words stay words'(env, page) {
      await start(env, page, '\\usepackage{algorithm,algpseudocode}\n');
      await type(page, '/game\nabort if |S| > 2\nstop, a > b\nx = 0\na word on yes|no\nif c > q\nreturn 0 < q');
      await page.key('Escape');
      await page.save();
      const got = between(env);
      for (const l of ['\\State abort if $|S| > 2$\n', '\\State stop, $a > b$\n', '\\State $x = 0$\n', '\\State a word on yes$|$no\n', '\\If{$c > q$}\n', '\\State \\Return $0 < q$\n']) has(got, l, l.trim());
      const was = env.read('main.tex');
      await page.key('z', { ctrl: true });
      await page.key('Z', { ctrl: true, shift: true });
      await page.save();
      eq(env.read('main.tex'), was, 'undo and redo give the same');
    },
    async 'games: /game in a paper with algpseudocode writes an algorithmic'(env, page) {
      await start(env, page, '\\usepackage{algorithm,algpseudocode}\n');
      await type(page, '/game\nx_1 \\gets 1\nif x_1 = 0\ny \\gets 2');
      await page.key('Escape');
      await page.key('Enter');
      await type(page, 'After it.');
      await page.save();
      eq(between(env), String.raw`\begin{figure}[t]
  \textbf{$\mathsf{G}_0$}
  \begin{algorithmic}[1]
    \State $x_1 \gets 1$
    \If{$x_1 = 0$}
      \State $y \gets 2$
    \EndIf
  \end{algorithmic}
  \caption{}
  \label{fig:games}
\end{figure}

After it.`, 'the source');
      hasNot(env.read('main.tex'), 'cryptocode', 'no other package');
      builds(env);
    },
    async 'games: a paper without a package is asked once, in the list at the cursor'(env, page) {
      await start(env, page, '\\newcommand{\\sample}{\\leftarrow}\n');
      await type(page, '/game\n');
      has(await page.eval(`document.querySelector('#typelist').hidden ? '' : document.querySelector('#typelist').textContent`), 'no package for games yet', 'the question');
      await page.key('Enter');
      await type(page, 'x \\sample \\bin');
      await page.key('Escape');
      await page.key('Enter');
      await type(page, '/game\ny');
      eq(await editing(page), 'y', 'the second is not asked about');
      await page.key('Escape');
      await page.save();
      const tex = env.read('main.tex');
      eq(tex.split('{cryptocode}').length, 2, 'loaded once');
      has(tex, '\\leftarrow}\n\n\\usepackage[operators,sets,adversary]{cryptocode}\n\n\\begin{document}', 'after the command of the paper with the same name');
      has(tex, '\\label{fig:games-2}', 'a label of its own');
      builds(env);
    },
    async 'games: each step is one undo, also after leaving, back to the paper as it was'(env, page) {
      await start(env, page, CC);
      const was = env.read('main.tex');
      await type(page, '/game\nx\ny');
      await page.key('Escape');
      await sleep(60);
      const lines = () => page.eval(`(ORDER.find((s) => s.kind === 'figure') ? parseGames(segSource(ORDER.find((s) => s.kind === 'figure')))[0].lines.map((l) => gameLineText({ kind: 'proc' }, l).text).join('|') : null)`);
      eq(await lines(), 'x|y', 'written');
      const back = async (want, what) => { await page.key('z', { ctrl: true }); await sleep(80); eq(await lines(), want, what); };
      await back('x|', 'the y');
      eq(await editing(page), '', 'the cursor is back in its line');
      await back('x', 'the new line');
      await back('', 'the x');
      await back(null, 'the game');
      has(await page.eval(`document.querySelector('#doc').textContent`), '/game', 'what was typed is back');
      await page.key('Z', { ctrl: true, shift: true }); await page.key('Z', { ctrl: true, shift: true }); await sleep(80);
      eq(await lines(), 'x', 'redone');
      for (let k = 0; k < 9; k++) await page.key('z', { ctrl: true });
      await page.save();
      eq(env.read('main.tex'), was, 'the file as it was');
    },
    async 'games: Enter in a caption goes on below; left empty it writes nothing, and one Ctrl+Z takes it back'(env, page) {
      const fig = '\\begin{figure}[t]\n\\centering\n\\procedure{$G$}{ a }\n\\caption{One game.}\n\\end{figure}\n\n';
      env.write('main.tex', paper(CC).replace('Last words', () => fig + 'Last words'));
      await page.eval('load(true)');
      await page.waitFor(`document.querySelector('.game-preview .gline')`, 8000, 'the game');
      const was = env.read('main.tex');
      await page.select('One game.', 'end');
      await page.key('Enter');
      await page.save();
      eq(env.read('main.tex'), was, 'nothing written');
      await page.key('z', { ctrl: true });
      await sleep(80);
      eq(await page.eval(`!!getSelection().focusNode.parentElement.closest('.caption')`), true, 'back in the caption');
      await page.key('Enter');
      await type(page, 'Below.');
      await page.save();
      eq(env.read('main.tex'), was.replace('Last words', 'Below.\n\nLast words'), 'written with its first word');
      await type(page, ' More.');
      await page.save();
      eq(env.read('main.tex'), was.replace('Last words', 'Below. More.\n\nLast words'), 'and once');
    },
    async 'games: a click on a line opens it there, and looking changes nothing'(env, page) {
      const fig = '\\begin{figure}[t]\n\\centering\n\\procedure{$G$}{ a \\gets 1 \\\\\n  b \\gets 2   \\\\ c }\n\\caption{Two  games.}\n\\end{figure}\n\n';
      env.write('main.tex', paper(CC).replace('Last words', () => fig + 'Last words'));
      await page.eval('load(true)');
      await page.waitFor(`document.querySelector('.game-preview .gline')`, 8000, 'the game');
      const was = env.read('main.tex');
      await page.click(`js:document.querySelectorAll('.game-preview .gline')[1].querySelector('.gtext')`);
      await sleep(100);
      eq(await editing(page), 'b \\gets 2', 'the line clicked');
      await page.key('ArrowDown'); await page.key('ArrowDown'); await sleep(60);
      eq(await page.eval(`document.activeElement.closest('.caption') !== null`), true, 'under the last line is the caption');
      await page.key('ArrowUp'); await sleep(60);
      eq(await editing(page), 'c', 'and above it the last line');
      await page.key('Escape');
      await page.save();
      eq(env.read('main.tex'), was, 'nothing changed');
    },
  };
};
