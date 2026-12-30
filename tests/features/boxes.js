// Source shown in a box and read back (title, authors, headings, captions,
// formulas, cells, games, code): opened and left it writes the bytes it had,
// with comments, line breaks, \% and odd spacing in it, and Windows line ends.
'use strict';
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
const FAKE = [process.execPath, path.join(__dirname, '..', 'fake_agent.js')];
process.env.PE_CHAT_AGENTS = JSON.stringify({ claude: FAKE, agy: FAKE });   // never the real tools
const BUILDS = spawnSync('bwrap', ['--ro-bind', '/', '/', '--unshare-all', 'true']).status === 0 && spawnSync('latexmk', ['-v']).status === 0;
const N = '% ask Bob: 5 & #3';
const BODY = String.raw`\begin{abstract}
We  show NOTE
   that 50\% of  roots $x  % inner note
 + y$ are odd.
\end{abstract}

\section{Heads  with NOTE
  odd\,\% spacing $a  +b$}\label{sec:h}

Plain  words  here\footnote{A foot NOTE
  note  with 5\% in it.} and	a tab NOTE
   go on \emph{two  words NOTE
  more} end.

\begin{equation}\label{eq:one}
  a  =  b NOTE
    + 5\%   c
\end{equation}

\begin{theorem}[Name  NOTE
  odd 5\%]\label{thm:n}
Claim  one NOTE
  holds.
\end{theorem}

\begin{itemize}
  \item  One  NOTE
    more
  \item[(a)  b]  Two\%
\end{itemize}

\begin{table}[t]
  \centering
  \caption[Short  NOTE
   one]{Long  cap NOTE
   with  5\%}\label{tab:t}
  \begin{tabular}{l  c} NOTE
    \hline
    a  b NOTE
      c\% &  $x  y$  \\ NOTE
    \multicolumn{2}{c}{ wide  NOTE
      cell }  \\[2pt]
    d&e  \\
    \hline
  \end{tabular}
\end{table}

\begin{figure}[t]
  \begin{algorithmic}[1]
    \Procedure{Go  on}{$x  ,y$} NOTE
    \State $y  \gets  5\%$   \Comment{a  note} NOTE
      \If{$x  =1$}% tight
    \State \Return  $y$
    \EndIf
    \EndProcedure
  \end{algorithmic}
  \caption{Game  NOTE
    cap}
\end{figure}

\begin{verbatim}
 raw  % x  & #
	tab
\end{verbatim}

Last words.`.replace(/NOTE/g, N);
const TITLE = String.raw`\title[Short  NOTE
 one]{Roots  of many NOTE
   kinds\thanks{Grant  5\% NOTE
   no}}`.replace(/NOTE/g, N);
const LONG = String.raw`\title{Roots  of
   many\,\% \url{http://a.b/c#e_f}
   kinds\thanks{Grant   5\%
   no}}`;
const paper = (front, cls = 'article') => `\\documentclass{${cls}}\n\\usepackage{amsthm,amsmath,algorithm,algpseudocode,hyperref}\n\\newtheorem{theorem}{Theorem}\n${front}\n\\begin{document}\n\\maketitle\n\n${BODY}\n\n\\end{document}\n`;

module.exports = ({ eq, has, hasNot, sleep }) => {
  async function open(env, page, text) {
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(text)} && ORDER.some((s) => s.edit && s.src.includes('Last words'))`, 9000, 'the paper');
    await sleep(150);
  }
  const now = (page) => page.eval(`(flushEdits(), commit(), FILES['main.tex'].text)`);
  const said = (page) => page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ')`);
  const same = async (page, text, what) => {
    const got = await now(page);
    if (got === text) return;
    let i = 0; while (got[i] === text[i]) i++;
    eq(got.slice(Math.max(0, i - 20), i + 60), text.slice(Math.max(0, i - 20), i + 60), what);
  };
  const letter = async (page) => { await page.type('q'); await page.key('Backspace'); };
  const leave = (page) => page.eval(`(document.activeElement && document.activeElement.blur(), 0)`);
  const source = (page) => page.eval(`!!$('#srcta').offsetParent`);

  // the text, the code, each formula and command, and the windows of the floats
  async function text(page, t) {
    const all = `#doc [contenteditable=true], #doc .seg textarea`, n = await page.eval(`document.querySelectorAll('${all}').length`);
    eq(n > 9, true, 'the places of the page');
    for (let i = 0; i < n; i++) {
      const name = await page.eval(`(() => { const x = document.querySelectorAll('${all}')[${i}]; x.focus(); if (x.tagName !== 'TEXTAREA') { getSelection().selectAllChildren(x); getSelection().collapseToEnd(); } return x.textContent.slice(0, 25); })()`);
      await letter(page); await leave(page);
      await same(page, t, 'a letter and Backspace in ' + name);
    }
  }
  async function chips(page, t) {
    const n = await page.eval(`document.querySelectorAll('#doc .chip').length`);
    for (let i = 0; i < n; i++) for (const mode of ['applied', 'typed']) {
      const name = await page.eval(`(() => { const c = document.querySelectorAll('#doc .chip')[${i}]; if (!c || !c.dataset.src || c.matches('.hidden, .nl, .tie')) return null; openDrawer(c, segOf(c)); return c.dataset.src.slice(0, 25); })()`);
      if (!name) break;
      if (mode === 'typed') await letter(page);
      await page.key('Enter', { ctrl: true });
      await page.eval(`(!$('#drawer').hidden && closeDrawer(true), 0)`);
      await same(page, t, name + ' ' + mode);
    }
  }
  async function windows(page, t) {
    for (let i = 0; i < 2; i++) {
      const show = (tab) => page.eval(`(openFigure(ORDER.filter((s) => /^(figure|table)$/.test(s.kind))[${i}]), ${tab ? `showFigTab('${tab}')` : 0}, 0)`);
      await show();
      const tabs = await page.eval(`[...document.querySelectorAll('.fv-tabs button')].filter((b) => !b.hidden).map((b) => b.dataset.tab)`);
      await page.eval('(closeFigure(), 0)');
      eq(tabs.includes(i ? 'games' : 'cells') && tabs.includes('latex'), true, tabs.join());
      for (const tab of tabs) {
        await show(tab);
        if (tab === 'latex') { await page.eval(`$('#fv-body textarea').focus()`); await letter(page); }
        const n = tab === 'cells' ? await page.eval(`document.querySelectorAll('#fv-body td[contenteditable=true]').length`) : tab === 'games' ? 7 : 0;
        for (let k = 0; k < n; k++) {
          await page.eval(tab === 'cells' ? `(() => { const x = document.querySelectorAll('#fv-body td[contenteditable=true]')[${k}]; x.focus(); getSelection().selectAllChildren(x); getSelection().collapseToEnd(); })()`
            : `(() => { const g = FV.games[0]; if (g.lines[${k - 1}] || ${k} === 0) editGameLine(g, ${k - 1}); })()`);
          if (tab === 'cells' || await page.eval('!!FV.at')) await letter(page);
        }
        await page.eval('(closeFigure(), 0)');
        await same(page, t, `the window of float ${i}, ${tab}`);
      }
    }
  }
  const out = {
    async 'boxes: a click on a title with a comment opens the LaTeX, and prints no comment'(env, page) {
      const t = paper(TITLE + `\n\\author{Ada  ${N}\n   Lind \\and Bo   Ek}`);
      await open(env, page, t);
      await page.click('h1.doctitle');
      await page.waitFor(`!!$('#srcta').offsetParent`, 5000, 'the LaTeX view');
      eq(await page.eval(`!!document.querySelector('.titleedit')`), false, 'no box of one line');
      has(await said(page), 'The title has a comment in it');
      await page.eval('toggleSource(false)'); await sleep(200);
      await same(page, t, 'after the title');
      await page.click('.docauthors .name');
      await page.waitFor(`!!$('#srcta').offsetParent`, 5000, 'the LaTeX view');
      await page.eval('toggleSource(false)'); await sleep(200);
      await same(page, t, 'after the name');
      eq(env.read('main.tex'), t, 'the file');
    },
    async 'boxes: a title and authors on several lines: left as they are, and only what is typed is new'(env, page) {
      const front = LONG + '\n\\author{Ada\n     Lind\\inst{1} \\and Bo   Ek\\inst{2}}\n\\institute{Uni   of\n   A \\& B \\and Lab   C\\%}';
      const t = paper(front, 'llncs');
      await open(env, page, t);
      const spots = ['h1.doctitle', '.docauthors [data-front=name]', '.docauthors [data-front=affil]'];
      const box = `document.activeElement.matches('.titleedit, .authoredit')`;
      for (const sel of spots) for (const mode of ['left', 'Enter', 'letter']) {
        await page.click(sel); await page.waitFor(box, 3000, `the box of ${sel} (${mode})`);
        if (mode === 'letter') { await page.key('End'); await letter(page); }
        if (mode === 'Enter') await page.key('Enter'); else await leave(page);
        await sleep(50);
        await same(page, t, `${sel} ${mode}`);
      }
      hasNot(await said(page), 'changed', 'nothing is said to be changed');
      // one letter: the line breaks and the # of the address stay
      let want = t;
      for (const [sel, a, b] of [[spots[0], 'Roots  of\n', 'zRoots  of\n'], [spots[1], 'Ada\n', 'zAda\n'], [spots[2], 'Uni   of\n', 'zUni   of\n']]) {
        await page.click(sel); await page.waitFor(box, 3000, 'the box of ' + sel);
        await page.eval('document.activeElement.setSelectionRange(0, 0)'); await page.type('z'); await page.key('Enter'); await sleep(50);
        want = want.replace(a, b);
        await same(page, want, 'one letter in ' + sel);
      }
      await page.save();
      eq(env.read('main.tex'), want, 'the file');
      // a sign typed is that sign
      await page.click(spots[0]); await page.waitFor(box); await page.eval('document.activeElement.setSelectionRange(0, 0)'); await page.type('5% '); await page.key('Enter'); await sleep(50);
      await same(page, want.replace('zRoots', '5\\% zRoots'), 'a % typed');
    },
    async 'boxes: a formula clicked in a paper with Windows line ends is not rewritten'(env, page) {
      const t = paper(LONG).replace(/\n/g, '\r\n');
      await open(env, page, t);
      for (const sel of ['#doc .chip.math.display', '#doc .chip.math:not(.display)']) {
        await page.click(sel); await page.waitFor(`!$('#drawer').hidden`, 3000, 'the box');
        await page.select('Last words', 'end'); await page.eval(`(leaveDrawer(), 0)`);
        await same(page, t, 'after ' + sel);
      }
      await page.select('Last words', 'end'); await page.type(' q'); await page.save();
      eq(env.read('main.tex'), t.replace('Last words', 'Last words q'), 'the file');
    },
    async 'boxes: a suggestion in a paper in Latin-1 is built in Latin-1'(env, page) {
      if (!BUILDS) return;
      const t = '\\documentclass{article}\n\\usepackage[latin1]{inputenc}\n\\usepackage[T1]{fontenc}\n\\begin{document}\nM\u00fcller has three parts.\n\nLast words.\n\\end{document}\n';
      fs.writeFileSync(path.join(env.paper, 'main.tex'), Buffer.from(t, 'latin1'));
      await page.eval('load(true)');
      await page.waitFor(`$('#doc').innerText.includes('M\u00fcller')`, 9000, 'the paper');
      await page.key('c', { alt: true });
      await page.waitFor(`!!document.querySelector('.chat-off .primary')`); await page.key('Enter');
      await page.waitFor(`!!document.querySelector('.chat-foot textarea') && document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
      const say = async (line) => {
        await page.click('.chat-foot textarea'); await page.type(line);
        const n = await page.eval('CHAT.items.size');
        await page.key('Enter');
        await page.waitFor(`CHAT.items.size > ${n} && CHAT.state === 'idle' && !CHAT.busy`, 20000, 'the answer');
        await page.waitFor(`!document.querySelector('.chat-check.wait') && !!document.querySelector('.chat-check')`, 60000, 'the build');
        return page.eval(`document.querySelector('.chat-checks').innerText`);
      };
      has(await say('REPLACE main.tex /three parts/three sch\u00f6ne parts/'), 'Builds', 'it builds');
      await page.click('.chat-no'); await sleep(200);
      const bad = await say('REPLACE main.tex /three parts/three Erd\u0151s parts/');
      has(bad, 'Latin-1, which has no \u201c\u0151\u201d', 'the reason');
      eq(fs.readFileSync(path.join(env.paper, 'main.tex')).equals(Buffer.from(t, 'latin1')), true, 'the file');
    },
  };
  for (const [ends, nl] of [['', '\n'], [', with Windows line ends', '\r\n']]) for (const [what, run] of [['the text and the code', text], ['each formula and command', chips], ['tables and games in their window', windows]]) {
    out[`boxes: ${what}: opened, a letter typed and taken out, the same bytes${ends}`] = async (env, page) => {
      const t = paper(LONG).replace(/\n/g, nl);
      await open(env, page, t);
      await run(page, t);
      eq(env.read('main.tex'), t, 'the file');
    };
  }
  return out;
};
