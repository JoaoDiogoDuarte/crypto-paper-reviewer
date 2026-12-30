// The numbers between two builds (static/features/numbers.js): worked out from
// the source as LaTeX gives them, marked until a build confirms them, and the
// setting for when the PDF is built.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const R = String.raw;
// every kind of number, for each class; X: what only that class has
const body = (th) => R`
\section{One}\label{s:one}
First words, \cref{t:a,l:b,s:sub,app:one,app:sub} and \cite{Zed20,Abe99}.
\begin{equation}\label{e:one} a = b \end{equation}
\begin{equation*} c = d \end{equation*}
\begin{theorem}\label{t:a} All of it. \end{theorem}
\begin{lemma}[Named]\label{l:b} Some of it, \cite{Mid10}. \end{lemma}
\subsection{Under}\label{s:sub}
\begin{align} x &= 1 \label{e:x} \\ y &= 2 \nonumber \\ z &= \begin{cases} 1 \\ 2 \end{cases} \label{e:z} \end{align}
\begin{subequations}\label{e:sub}
\begin{align} u &= 1 \label{e:u} \\ v &= 2 \label{e:v} \end{align}
\end{subequations}
\begin{equation}\tag{T1}\label{e:tag} t = t \end{equation}
\begin{definition}\label{d:one} It is so. \end{definition}
\subsubsection{Deeper}\label{s:deep}
\section*{Without}
\begin{figure}[t] A \caption{A figure}\label{f:one} \end{figure}
\begin{table}[t] \caption{A table}\label{b:one} \begin{tabular}{c} 1 \end{tabular} \end{table}
\begin{figure}[t] B \caption{Another \cite{Abe99}}\label{f:two} \end{figure}
\begin{enumerate} \item\label{i:one} one \item two \begin{enumerate} \item\label{i:deep} deep \end{enumerate} \end{enumerate}
\iffalse \begin{theorem}\label{t:off} Not here. \end{theorem} \fi
% \begin{theorem} nor here \end{theorem}
\section{Two}\label{s:two}
\begin{theorem}\label{t:two} More. \end{theorem}
\begin{multline}\label{e:m} p \\ = q \end{multline}
\begin{corollary}\label{c:one} And so. \end{corollary}
\bibliographystyle{plain}
\bibliography{refs}
\appendix
\section{Further}\label{app:one}
\begin{lemma}\label{l:app} Last. \end{lemma}
\subsection{Within}\label{app:sub}
\begin{equation}\label{e:app} w \end{equation}
\end{document}
`;
const BIB = R`@article{Zed20, author={Zoe Zed}, title={Last things}, journal={J}, year=2020}
@article{Abe99, author={Ann Abe}, title={First things}, journal={J}, year=1999}
@article{Mid10, author={Max Mid}, title={Middle things}, journal={J}, year=2010}
`;
const OWN = R`\newtheorem{theorem}{Theorem}[section]
\newtheorem{lemma}[theorem]{Lemma}
\newtheorem{corollary}[theorem]{Corollary}
\theoremstyle{definition}\newtheorem{definition}{Definition}
`;
const PRE = {
  article: R`\documentclass{article}\usepackage{amsmath,amsthm}\usepackage{hyperref}\usepackage{cleveref}` + '\n' + OWN + R`\numberwithin{equation}{section}`,
  llncs: R`\documentclass{llncs}\usepackage{amsmath}\usepackage{hyperref}\usepackage{cleveref}`,
  acmart: R`\documentclass[acmsmall,nonacm]{acmart}\usepackage{cleveref}`,
  IEEEtran: R`\documentclass{IEEEtran}\usepackage{amsmath,amsthm}\usepackage{hyperref}\usepackage{cleveref}` + '\n' + OWN.replace('[section]', ''),
  lipics: R`\documentclass[a4paper,UKenglish]{lipics-v2021}\usepackage{cleveref}`,
  iacrj: R`\documentclass[version=submission]{iacrj}\usepackage{cleveref}`,
};
const FRONT = {
  lipics: R`\title{T}\author{A}{B}{a@b.c}{}{}\authorrunning{A}\Copyright{A}\ccsdesc{Theory}\keywords{k}\maketitle`,
  iacrj: R`\title{T}\addauthor[inst={1}]{A B}\addaffiliation{C}\maketitle`,
  llncs: R`\title{T}\author{A}\institute{B}\maketitle`, acmart: R`\title{T}\author{A}\affiliation{\country{X}}\maketitle`,
};
module.exports = ({ eq, has, hasNot, sleep }) => {
  const chips = (page) => page.eval(`[...document.querySelectorAll('#doc .chip.ref, #doc .chip.cite')].map((c) => c.textContent.replace(/\\u00a0/g, ' ') + (c.classList.contains('undef') ? ' gone' : c.classList.contains('waits') ? ' waits' : '')).join(' | ')`);
  async function start(env, page, text, bib = BIB) {
    env.write('refs.bib', bib);
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`typeof LIVE !== 'undefined' && LIVE.now && DOC.files['main.tex'].text === ${JSON.stringify(text)}`, 9000, 'the paper');
  }
  const cited = (page, n) => page.waitFor(`Object.keys(DOC.aux.cites).length === ${n}`, 15000, 'the numbers of the citations');
  const latex = (env) => { try { execFileSync('latexmk', ['-norc', '-pdf', '-interaction=nonstopmode', '-f', 'main.tex'], { cwd: env.paper, stdio: 'ignore', timeout: 90000, env: { ...process.env, TEXINPUTS: path.join(__dirname, '../../classes') + '//:' } }); } catch (e) { /* the .aux says */ } };
  const tests = {};
  for (const cls of Object.keys(PRE)) {
    tests[`numbers: worked out before a build as LaTeX gives them after it, ${cls}`] = async (env, page) => {
      // (LaTeX's repair of cleveref passes over a label after some displays: in this text only with iacrj, where the build says it)
      const named = cls === 'iacrj' ? '' : ',app:one';
      const text = PRE[cls] + '\n\\begin{document}\n' + (FRONT[cls] || '') + body();
      await start(env, page, text);
      await cited(page, 3);
      const got = await page.eval(`({ labels: Object.fromEntries(Object.entries(DOC.aux.labels).map(([k, l]) => [k, l.v])), cites: DOC.aux.cites, text: refText('cref', 't:a,l:b,s:sub${named}') + refText('autoref', 'app:one') + refText('autoref', 'app:sub') + refText('autoref', 's:sub'), heads: LIVE.now.heads.filter((h) => h.num).map((h) => h.num), states: [...new Set(Object.values(LIVE.state))].join() })`);
      eq(got.states, 'wait', 'all wait for a build');
      latex(env);
      await page.eval(`requestBuild(false)`);        // (the test's latexmk builds nothing: the .aux is read)
      await page.waitFor(`LIVE.orig && (LIVE.orig['s:one'] || {}).v`, 20000, 'the numbers of LaTeX');
      const real = await page.eval(`({ labels: Object.fromEntries(Object.entries(LIVE.orig).map(([k, l]) => [k, l.v])), cites: LIVE.cites, text: refText('cref', 't:a,l:b,s:sub${named}') + refText('autoref', 'app:one') + refText('autoref', 'app:sub') + refText('autoref', 's:sub'), heads: DOC.aux.heads.filter((h) => h.num).map((h) => h.num.replace(/[.:]$/, '')) })`);
      for (const k of Object.keys(real.labels)) if (!(k in got.labels)) delete real.labels[k];
      eq(JSON.stringify(Object.entries(got.labels).sort()), JSON.stringify(Object.entries(real.labels).sort()), 'the labels');
      eq(JSON.stringify(Object.entries(got.cites).sort()), JSON.stringify(Object.entries(real.cites).sort()), 'the citations');
      eq(got.heads.join(' '), real.heads.join(' '), 'the headings');
      eq(got.text, real.text, 'the words of a reference');
      eq(await page.eval(`document.querySelectorAll('#doc .waits, #doc .undef').length`), 0, 'nothing waits any more');
    };
  }
  const SMALL = R`\documentclass{article}
\usepackage{amsthm,cleveref}
\newtheorem{theorem}{Theorem}
\begin{document}
\section{Start}\label{s:start}

Opening words, by \cref{t:last} and~\cite{Zed20}.

\begin{theorem}\label{t:last} All is well. \end{theorem}

Closing words.

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;
  const AUX = R`\relax
\citation{Zed20}
\bibstyle{plain}
\bibdata{refs}
\newlabel{s:start}{{1}{1}}
\newlabel{s:start@cref}{{[section][1][]1}{[1][1][]1}}
\newlabel{t:last}{{1}{1}}
\newlabel{t:last@cref}{{[theorem][1][]1}{[1][1][]1}}
\bibcite{Zed20}{1}
\@writefile{toc}{\contentsline {section}{\numberline {1}Start}{1}{}}
`;
  async function built(env, page, text = SMALL, aux = AUX) {
    await start(env, page, text);
    env.write('main.aux', aux);
    await page.eval(`requestBuild(false)`);
    await page.waitFor(`(LIVE.orig['t:last'] || {}).v === '1' && BUILD.state !== 'running'`, 15000, 'the build');
    await cited(page, 1);
  }
  return { ...tests,
    async 'numbers: a theorem put before another and a new citation show their numbers at once, marked until the build'(env, page) {
      await built(env, page);
      eq(await chips(page), 'theorem 1 | [1]', 'as built, plain');
      await page.select('Opening words', 'end');
      await page.key('End'); await page.key('Enter');
      await page.typeKeys('/theorem A name'); await page.key('Enter'); await page.typeKeys('New one.');
      await page.waitFor(`document.querySelector('#doc .chip.ref').textContent.replace(/\\u00a0/g, ' ') === 'theorem 2'`, 6000, 'the number worked out');
      await page.waitFor(`document.querySelector('#doc .chip.ref').classList.contains('waits')`, 2000, 'its mark');   // (drawn a moment after the number)
      has(await page.eval(`document.querySelector('#doc .chip.ref').title`), 'From the source; the next build confirms it', 'its hint');
      hasNot(await page.pageText(), '??', 'the page');
      eq(await page.eval(`[...document.querySelectorAll('#doc .chip.thmhead')].map((c) => c.classList.contains('waits')).join()`), 'true,true', 'the new one and the one it moved');
    },
    async 'numbers: words written in a statement leave its number confirmed'(env, page) {
      await built(env, page);
      await page.select('All is', 'end'); await page.typeKeys(' really');
      await sleep(900);
      eq(await page.eval(`document.querySelectorAll('#doc .waits').length`), 0, 'nothing waits');
    },
    async 'numbers: a label that is nowhere is marked, says so and offers the nearest'(env, page) {
      await start(env, page, SMALL.replace('t:last}', 't:lost}').replace('\\cite{Zed20}', '\\cite{Zed2}'));
      await page.waitFor(`document.querySelectorAll('#doc .chip.undef').length === 2`, 15000, 'both marked');
      has(await page.eval(`document.querySelector('#doc .chip.ref').title`), 'no \\label of this name in the paper. Near: t:last', 'what is missing');
      has(await page.eval(`document.querySelector('#doc .chip.cite').title`), 'no entry of this name in the .bib', 'and the entry');
      await page.eval(`$('#refslost').click()`);
      await page.click('#doc .chip.ref');
      await page.waitFor(`!!document.querySelector('#drawer .near button')`, 4000, 'the offer');
      eq(await page.eval(`document.querySelector('#drawer .near').textContent`), 'No label “t:lost”. Did you meant:last', 'its words');
      await page.click('#drawer .near button');
      await page.waitFor(`!document.querySelector('#doc .chip.ref.undef')`, 4000, 'mended');
      await page.click('#doc .chip.cite');
      await page.waitFor(`!!document.querySelector('#drawer .near button')`, 6000, 'the offer for the entry');
      await page.click('#drawer .near button');
      await page.save();
      eq(env.read('main.tex'), SMALL, 'the file');
    },
    async 'numbers: the label of a statement that is deleted is nowhere, though the last build had it'(env, page) {
      await built(env, page);
      env.write('main.tex', SMALL.replace('\\label{t:last}', ''));
      await page.waitFor(`!!document.querySelector('#doc .chip.ref.undef')`, 9000, 'marked');
    },
    async 'numbers: a counter that a macro sets is not guessed: the name shows, quietly'(env, page) {
      await start(env, page, SMALL.replace('\\begin{document}', '\\begin{document}\n\\setcounter{theorem}{\\numexpr 3+4}'));
      await page.waitFor(`document.querySelector('#doc .chip.ref').textContent === 't:last'`, 6000, 'the name');
      await page.waitFor(`document.querySelector('#doc .chip.ref').className === 'chip ref nonum waits'`, 3000, 'its look');
    },
    async 'numbers: where nobody can tell a number none is shown, before the first build'(env, page) {
      const doc = (pre, body) => R`\documentclass{article}
\usepackage{amsthm,amsmath,thm-restate,cleveref}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}{Lemma}
${pre}
\begin{document}
\section{Start}\label{s:start}

By \cref{l:one}, \cref{t:last} and \cref{s:end}.

\begin{lemma}\label{l:one} First. \end{lemma}

${body}

\begin{theorem}\label{t:last} All is well. \end{theorem}

\begin{theorem} No label. \end{theorem}

\section{End}\label{s:end}

\end{document}
`;
      const seen = () => page.eval(`[...document.querySelectorAll('#doc .chip.ref, #doc .chip.thmhead, #doc .heading > .num')].map((c) => c.firstChild.data.replace(/\\u00a0/g, ' ').trim()).join(' | ')`);
      const all = (th, sec = '2') => `1 | ${'lemma 1'} | ${th ? 'theorem ' + th : 't:last'} | ${sec ? 'section 2' : 's:end'} | Lemma 1. | HERE${th ? `Theorem ${th}. | Theorem ${+th + 1}.` : 'Theorem. | Theorem.'}${sec ? ' | ' + sec : ''}`;
      const cases = [
        // [what, preamble, body, the number of the last theorem, the heads in the body, the number of the last section]
        ['a conditional nobody can decide', '', R`\ifdim\hsize>1pt \begin{theorem} Perhaps. \end{theorem} \fi`, '', 'Theorem. | '],
        ['a macro that opens a statement', R`\newcommand{\bthm}{\begin{theorem}}\newcommand{\ethm}{\end{theorem}}`, R`\bthm Hidden. \ethm`, '', ''],
        ['a macro that opens a section', R`\newcommand{\more}[1]{\section{#1}}`, R`\more{Between}`, '1', '', ''],
        ['\\newif is no \\if', R`\newif\iffull \fullfalse`, R`\iffull \begin{theorem} Not here. \end{theorem} \fi`, '1', null],
        ['a macro that drops what it is given', R`\newcommand{\COMMENT}[1]{}`, R`\COMMENT{\begin{theorem} Not here. \end{theorem}}`, '1', null],
        ['a statement called later', '', R`\begin{restatable*}{theorem}{late} Called. \end{restatable*}

Then the call.

\late`, '2', null],
      ];
      for (const [what, pre, text, th, inside, sec] of cases) {
        await start(env, page, doc(pre, text));
        await page.waitFor(`document.querySelectorAll('#doc .chip.ref.waits').length === 3`, 9000, what);
        if (inside === null) { eq(await page.eval(`[...document.querySelectorAll('#doc .chip.ref')].map((c) => c.textContent.replace(/\\u00a0/g, ' ')).join(' | ')`), `lemma 1 | theorem ${th} | section 2`, what); continue; }
        eq(await seen(), all(th, sec).replace('HERE', inside), what);
      }
    },
    async 'numbers: a line of an algorithm of the paper is not given the number of the section'(env, page) {
      await start(env, page, SMALL.replace('\\begin{document}', R`\newenvironment{steps}{\begin{enumerate}}{\end{enumerate}}` + '\n\\begin{document}')
        .replace('Closing words.', R`By \ref{i:one} and \ref{i:two}.` + '\n\n' + R`\begin{steps} \item\label{i:one} One. \end{steps}` + '\n\n' + R`\begin{unknownbox} \label{i:two} Two. \end{unknownbox}`));
      await page.waitFor(`[...document.querySelectorAll('#doc .chip.ref')].map((c) => c.textContent).slice(1).join() === 'i:one,i:two'`, 6000, 'their names');
    },
    async 'numbers: a build confirms them in place: the cursor, the view and what is typed stay'(env, page) {
      await start(env, page, SMALL.replace('Closing words.', Array.from({ length: 40 }, (_, i) => `Closing words ${i}, see \\cref{s:start}.`).join('\n\n')));
      await cited(page, 1);
      await page.select('Closing words 30', 'end');
      await page.typeKeys('x'); await sleep(900);
      const at = `(() => { const r = getSelection().getRangeAt(0); return Math.round(caretSeg().el.getBoundingClientRect().top); })()`;
      env.write('main.aux', AUX);
      await page.eval(`requestBuild(false)`);
      eq(await page.eval(`document.body.classList.contains('building')`), true, 'the sign of a build');
      const was = await page.eval(at);
      // typing goes on while it ends
      for (let i = 0; i < 24 && await page.eval(`!!document.querySelector('#doc .waits')`); i++) { await page.typeKeys('x'); await sleep(400); }
      eq(await page.eval(`document.querySelectorAll('#doc .waits').length + ' ' + document.body.classList.contains('building')`), '0 false', 'plain, while typing');
      const now = await page.eval(at);
      eq(now, was, 'the line has not moved');
      has(await page.eval(`caretSeg().el.textContent`), 'xx', 'the cursor is where it was');
    },
    async 'numbers: with "Only when I ask" a save builds nothing, says the PDF is older, and one key builds'(env, page) {
      await built(env, page);
      env.write('main.pdf', '%PDF-1.4');
      await page.eval(`openSettings('writing')`);
      await page.eval(`[...document.querySelectorAll('#settings-body button')].find((b) => b.textContent === 'Only when I ask').click(); closeSettings()`);
      await sleep(200);
      await page.select('Closing words', 'end'); await page.typeKeys(' more');
      await page.save(); await sleep(2600);
      has(env.read('main.tex'), 'Closing words more', 'saved');
      eq(await page.eval(`BUILD.state + ': ' + $('#build').textContent`), 'old: PDF: out of date', 'and not built');
      await page.select('Closing words more', 'end'); await page.typeKeys(' still');
      await page.key('b', { ctrl: true, alt: true });
      await page.waitFor(`BUILD.state === 'running'`, 6000, 'the build');
      has(env.read('main.tex'), 'more still', 'saved first');
      await page.waitFor(`BUILD.state === 'ok' && $('#build').textContent === 'PDF: rebuilt'`, 15000, 'built');
      await page.eval(`setBuilds(false)`);
    },
    async 'numbers: a build that fails leaves them waiting'(env, page) {
      await start(env, page, SMALL);
      await cited(page, 1);
      env.write('fail-build', '1');
      await page.eval(`setBuild({ state: 'running', message: '' }); setBuild({ state: 'error', message: 'Undefined control sequence', at: 5 })`);
      eq(await chips(page), 'theorem 1 waits | [1] waits', 'still marked');
      eq(await page.eval(`document.body.classList.contains('building')`), false, 'no sign of a build');
    },
  };
};
