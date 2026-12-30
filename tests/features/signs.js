// < > | typed in words (static/features/signs.js): in OT1 they print as other
// characters outside maths.  Games, paragraphs, headings, captions, lists, cells.
'use strict';
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

const paper = (pre) => String.raw`\documentclass{article}
\usepackage{amsmath,amssymb,amsthm}
\usepackage{algorithm,algpseudocode}
${pre}\begin{document}
\section{Head}\label{sec:intro}

First words.

Old a | b < c words.

\begin{itemize}
\item One item
\end{itemize}

\begin{table}
\caption{Cap here}
\begin{tabular}{ll}
cell & bb \\
\end{tabular}
\end{table}

\begin{figure}
\begin{algorithmic}
  \State old c > q | r
  \State other
\end{algorithmic}
\end{figure}

Last words.
\end{document}
`;
module.exports = ({ eq, has, hasNot, sleep }) => {
  async function start(env, page, pre = '') {
    env.write('main.tex', paper(pre));
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('First words')`, 8000, 'the paper');
    await sleep(150);
  }
  async function type(page, text) {
    for (const c of text) await page.key(c === '\n' ? 'Enter' : c);
    await sleep(60);
  }
  async function newGame(page, text) {
    await page.select('Last words.', 'end');
    await page.key('Enter');
    await type(page, '/game\n' + text);
    await page.key('Escape');
    await sleep(80);
  }
  const game = (env) => env.read('main.tex').split('\\begin{algorithmic}[1]')[1].split('\\end{algorithmic}')[0].trim().split('\n').map((l) => l.trim());
  function printed(env) {
    const tex = path.join(path.dirname(env.paper), 'tex'), job = 'pe-signs-' + process.pid;
    fs.mkdirSync(tex, { recursive: true });
    try { execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-output-directory=' + tex, '-jobname=' + job, 'main.tex'], { cwd: env.paper, timeout: 60000, stdio: 'pipe' }); }
    catch (e) { throw new Error('LaTeX: ' + (/^![^]{0,200}/m.exec(String(e.stdout)) || [e.message])[0]); }
    return execFileSync('pdftotext', ['-layout', `${tex}/${job}.pdf`, '-'], { encoding: 'utf8' });
  }
  return {
    async 'signs: a condition typed in words in a game gets its dollars, and prints as typed'(env, page) {
      await start(env, page);
      await newGame(page, 'if c > q\nreturn \\bot');
      await page.key('Enter');
      await page.save();
      eq(game(env).slice(0, 3).join('\n'), '\\If{$c > q$}\n\\State \\Return $\\bot$\n\\EndIf', 'the source');
      const pdf = printed(env);
      has(pdf, 'if c > q then', 'the PDF');
    },
    async 'signs: for, while, else if, plain lines and comments; words stay words'(env, page) {
      await start(env, page);
      const said = JSON.parse(await page.eval(`JSON.stringify([
        'c > q', 'the key is old', 'abort if a < b and b | c', 'x = 0', 'count > limit', 'abort (if c > q)', '$x$ > 3 and old', 'non-zero x < 3',
        '\\\\textbf{big > small}', 'x <- y', 'x != y', 'old \\\\cite{a|b} words', '5\\\\% < x', 'a word', '\\\\foo{a<b}', 'is ok = true', '$a < b$ holds'].map(dollarsFor))`));
      eq(said.join('\n'), ['$c > q$', 'the key is old', 'abort if $a < b$ and $b | c$', '$x = 0$', 'count $>$ limit', 'abort (if $c > q)$', '$x$ $> 3$ and old', 'non-zero $x < 3$',
        '\\textbf{big $>$ small}', '$x \\gets y$', '$x \\neq y$', 'old \\cite{a|b} words', '5\\% $<$ x', 'a word', '\\foo{a<b}', 'is ok $=$ true', '$a < b$ holds'].join('\n'), 'each line');
      await newGame(page, 'while i < n\nabort if a | b // x > y here');
      await page.save();
      eq(game(env).slice(0, 2).join('\n'), '\\While{$i < n$}\n\\State abort if $a | b$ \\Comment{$x > y$ here}', 'typed');
    },
    async 'signs: a game line of the paper keeps what was not typed now'(env, page) {
      await start(env, page);
      await page.eval(`[...document.querySelectorAll('.game .gline')].find((r) => r.textContent.includes('old c')).id = 'old-line'`);
      await page.click('#old-line .gshow');
      await page.waitFor(`document.activeElement.className === 'gsrc'`, 3000, 'the line');
      await page.key('End');
      await type(page, ' if s < t');
      await page.key('Escape');
      await page.save();
      has(env.read('main.tex'), '\\State old c > q | r if $s < t$\n  \\State other\n', 'only the new comparison');
    },
    async 'signs: typed in a paragraph, heading, caption, list and cell they print as typed'(env, page) {
      await start(env, page);
      for (const w of ['Head', 'First words.', 'c words.', 'One item', 'Cap here', 'cell']) {
        if (w === 'cell') { await page.click(`js:[...document.querySelectorAll('.tabular-preview td')].find((x) => x.getClientRects().length)`); await page.key('End'); }
        else await page.select(w, 'end');
        await type(page, ' x < y | z');
        await page.key('Escape');
      }
      await page.save();
      const src = env.read('main.tex'), T = ' x \\textless{} y \\textbar{} z';
      for (const w of ['\\section{Head', 'First words.', 'Old a | b < c words.', '\\item One item', '\\caption{Cap here', 'cell']) has(src, w + T, w);
      const pdf = printed(env);
      eq(pdf.split('x < y | z').length - 1, 6, 'in the PDF: ' + pdf);
    },
    async 'signs: saved with the cursor in the line, and in the title of the paper'(env, page) {
      await start(env, page);
      await page.select('Last words.', 'end');
      await page.key('Enter');
      await type(page, '/game\nif c > q');
      await page.save();
      has(game(env)[0], '\\State if $c > q$', 'the line as it is so far');
      await type(page, ' + 1\nx');
      await page.key('Escape');
      await page.save();
      has(game(env)[0], '\\If{$c > q$ + 1}', 'gone on with');
      env.write('main.tex', paper('\\title{On a > b}\n\\author{Ann Other}\n').replace('\\section', '\\maketitle\n\\section'));
      await page.waitFor(`document.querySelector('h1.doctitle')`, 9000, 'the title');
      await sleep(200);
      await page.click('h1.doctitle');
      await page.key('End');
      await type(page, ' and x < y');
      await page.key('Enter');
      await page.save();
      has(env.read('main.tex'), '\\title{On a > b and x $<$ y}', 'only what was typed');
    },
    async 'signs: a paper with T1 fonts keeps them as typed'(env, page) {
      await start(env, page, '\\usepackage[T1]{fontenc}\n');
      await page.select('First words.', 'end');
      await type(page, ' a | b');
      await newGame(page, 'if c > q\nx | y');
      await page.save();
      has(env.read('main.tex'), 'First words. a | b\n', 'the text');
      eq(game(env).slice(0, 2).join('\n'), '\\If{c > q}\n\\State x | y', 'the game');
      has(printed(env), 'if c > q then', 'the PDF');
    },
  };
};
