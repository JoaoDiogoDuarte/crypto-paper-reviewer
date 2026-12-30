// Tests of static/features/spoken.js: what the reader says of formulas,
// references, citations, games and tables.  Nothing sounds.
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, hasNot, sleep, visible, fakeSpeech, MAIN }) => {
  const LIST = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spoken-formulas.json'), 'utf8'));
  const DEFS = String.raw`\newcommand{\A}{\mathcal{A}}
\newcommand{\Range}{\mathcal{R}}
\newcommand{\sample}{\mathrel{\leftarrow\!\!\mathrel{\$}}}
\newcommand{\Win}[2]{\mathsf{Win}_{#1}(#2)} % say: the event that #2 wins against #1
`;
  // the paper with this text for its last paragraph; true when it is on the page
  async function paper(env, page, text, mark) {
    const main = MAIN.replace('\\begin{document}', '\\usepackage{algpseudocode}\n' + DEFS + '\\begin{document}').replace('Final words of the paper.', () => text);
    env.write('main.tex', main);
    await fakeSpeech(page);
    await page.waitFor(`document.querySelector('#doc').textContent.includes(${JSON.stringify(mark)})`, 8000, 'the text');
    await sleep(200);
    return main;
  }
  const said = (page) => page.eval(`TTS.build(0).map((x) => x.text)`);
  const line = (all, start) => all.find((x) => x.startsWith(start)) || 'nothing begins with ' + start;
  const GAMES = String.raw`\begin{figure}[t]
\begin{algorithmic}[1]
\Statex \underline{Game $\mathsf{G}_0$}
\State $y\sample\{0,1\}^n$
\If{$y\in\Range$}
  \State $b\gets 1$
\EndIf
\State \Return $y$
\end{algorithmic}
\caption{The only game.}\label{fig:g}
\end{figure}

After the game.`;
  return {
    async 'spoken: the list of formulas is said as it was read and approved'(env, page) {
      const out = await page.eval(`(() => { DOC.macros = { ...DOC.macros, ...${JSON.stringify({ ...LIST.macros, '\\A': '\\mathcal{A}', '\\G': '\\mathsf{G}_{#1}', '\\Bad': '\\mathsf{bad}', '\\Range': '\\mathcal{R}', '\\Func': '\\mathsf{Func}(#1)', '\\Perm': '\\mathsf{Perm}(#1)', '\\Adv': '\\mathbf{Adv}^{\\mathsf{#1}}(#2)', '\\sample': '\\mathrel{\\leftarrow\\!\\!\\mathrel{\\$}}' })} };
        return ${JSON.stringify(LIST.formulas.map((f) => f[0]))}.map((s) => mathSpeech(s)); })()`);
      eq(LIST.formulas.length >= 100, true, 'a hundred formulas');
      const bad = LIST.formulas.map(([src, want], i) => (out[i] === want ? null : `${src}\n   said ${out[i]}\n   want ${want}`)).filter(Boolean);
      eq(bad.join('\n'), '', `${bad.length} said otherwise`);
    },
    async 'spoken: no sign is passed over in silence'(env, page) {
      const signs = ['+', '-', '\\pm', '\\cdot', '\\times', '/', '=', '\\neq', '<', '>', '\\le', '\\ge', '\\ll', '\\gg', '\\approx', '\\equiv', '\\sim', '\\simeq', '\\cong', '\\propto', '\\in', '\\notin', '\\ni', '\\subset', '\\subseteq',
        '\\supset', '\\supseteq', '\\subsetneq', '\\cup', '\\cap', '\\setminus', '\\sqcup', '\\uplus', '\\land', '\\lor', '\\oplus', '\\otimes', '\\odot', '\\circ', '\\star', '\\ast', '\\to', '\\mapsto', '\\gets', '\\leftrightarrow', '\\Rightarrow',
        '\\Leftarrow', '\\Leftrightarrow', '\\implies', '\\iff', '\\hookrightarrow', '\\mid', '\\|', '\\vdash', '\\models', '\\perp', '\\preceq', '\\succeq', '\\coloneqq', '\\triangleq', '\\bmod', '\\bowtie', '\\longrightarrow'];
      const out = await page.eval(`${JSON.stringify(signs)}.map((s) => [s, mathSpeech('$x ' + s + ' y$')]).filter(([s, t]) => !/^x \\S.* y$/.test(t) || /[^\\x20-\\x7e]/.test(t) || /cannot/.test(t)).map((x) => x.join(' said: '))`);
      eq(out.join('\n'), '', 'each has a word');
    },
    async 'spoken: a displayed equation is read, in one column of the words with its text'(env, page) {
      await paper(env, page, 'So we have\n\\begin{equation}\\label{eq:q}\n  x^2 \\le \\frac{q}{2^n}\n\\end{equation}\nThis ends it. And\n\\begin{align}\n a &= b \\\\\n  &\\le c.\n\\end{align}', 'This ends it');
      const all = await said(page);
      has(all.join('|'), 'So we have x squared is at most q over 2 to the n.|This ends it.', 'numbered, with a pause after it');
      has(all.join('|'), 'And a equals b.|is at most c.', 'line by line');
    },
    async 'spoken: a formula fits its sentence, and the author can say how a macro is said'(env, page) {
      await paper(env, page, 'Let $x\\sample S$ and $n \\ge 1$. With $n=128$ it holds. He draws $y\\sample S$. If $y\\in S$ then stop. We bound $\\Win{F}{\\A}$.', 'We bound');
      const all = await said(page);
      eq(line(all, 'Let'), 'Let x be sampled from S and n be at least 1.');
      eq(line(all, 'With'), 'With n equal to 128 it holds.');
      eq(line(all, 'He'), 'He draws y from S.');
      eq(line(all, 'If'), 'If y is in S then stop.');
      eq(line(all, 'We bound'), 'We bound the event that A wins against F.');
    },
    async 'spoken: p(x+1) is an application when the paper calls p a function, else a product'(env, page) {
      env.write('sections/body.tex', '\\section{Body}\\label{sec:body}\nLet $p$ be a random polynomial and $u_i\\colon X\\to Y$. Take a function of $n$. Then $p(x+1)$, $u_1(x+1)$, $n(x+1)$ and $p(p-1)$.\n');
      await page.waitFor(`document.querySelector('#doc').textContent.includes('Take a function')`, 8000, 'the text');
      eq(await page.eval(`['p(x+1)', 'u_1(x+1)', 'n(x+1)', 'p(p-1)'].map((x) => mathSpeech('$' + x + '$')).join(' | ')`),
        'p of x plus 1 | u 1 of x plus 1 | n times the quantity x plus 1 | p times the quantity p minus 1', 'said');
    },

    async 'spoken: references by their names, citations briefly'(env, page) {
      await paper(env, page, 'See \\cref{fig:g} and Section~\\ref{sec:body}. It is known~\\cite{GM84}. As \\cite{GM84} shows, it holds.\n\n' + GAMES, 'After the game');
      const all = await said(page);
      hasNot(all.join('|'), '??', 'no question marks');
      has(line(all, 'See'), 'Figure 2 and Section 3', 'the figure and the section, numbered before a build');
      eq(/^It is known, cit(ed|ing .+)\.$/.test(line(all, 'It is known')), true, line(all, 'It is known'));
      eq(/^As (the cited work|[A-Z].*) shows, it holds\.$/.test(line(all, 'As')), true, line(all, 'As'));
    },
    async 'spoken: "et al." and a citation say a name once, a footnote stays in its sentence, a note for the authors is not read'(env, page) {
      env.write('main.bbl', String.raw`\begin{thebibliography}{1}\bibitem{GM84} Shafi Goldwasser and Silvio Micali. Probabilistic encryption. 1984.\end{thebibliography}`);
      await paper(env, page, String.raw`\newcommand{\todoada}[1]{\textcolor{red}{[Ada: #1]}}Goldwasser et al.~\cite{GM84} treat it. We follow. \cite{GM84} is first. The bound is tight.\footnote{Up to a constant.} It holds\footnote{Always.} for all. \todoada{mention the draft} Next one.

If $\Pr[\mathsf{Decaps}(sk, c) \neq k] \leq \delta$ for all. The game $\mathsf{IND\text{-}CCA}_{\mathsf{KEM}}^{\A}$ ends. So $a \neq b \leq c$. After it.`, 'After it');
      const all = (await said(page)).join('|');
      hasNot(all, 'Goldwasser et al. Goldwasser', 'the name once');
      has(all, 'Goldwasser et al., cited, treat it.', 'and that it is cited');
      has(all, '|The bound is tight, with a footnote.|It holds, with a footnote, for all.|', 'no sentence of its own');
      hasNot(all, 'Ada', 'the note'); hasNot(all, 'draft', 'the note');
      has(all, 'is not equal to k, is at most delta', 'the probability is what is at most delta');
      has(all, 'a is not equal to b, which is at most c', 'a chain stays one');
      has(all, 'IND-CCA KEM with A', 'the game and its adversary');
      await page.eval(`localStorage.setItem('read-footnotes', '1')`);
      has((await said(page)).join('|'), 'The bound is tight, footnote:|Up to a constant, end of the footnote.|It holds', 'read out');
      await page.eval(`localStorage.removeItem('read-footnotes')`);
    },
    async 'spoken: a game is announced in a sentence, and read line by line when asked for; nothing is edited'(env, page) {
      const main = await paper(env, page, 'Before the game.\n\n' + GAMES, 'After the game');
      const all = await said(page);
      has(all.join('|'), 'Figure 2, with one game.|The only game.|After the game.', 'announced, not read');
      await page.select('Before the game', 'start');
      await page.key('r', { alt: true });
      eq(await page.eval(visible('.said-out')), false, 'not offered in the text');
      await page.eval(`__fake.finish()`);
      eq(await page.eval(`TTS.now().text`), 'Figure 2, with one game.', 'the game');
      eq(await page.eval(visible('.said-out')), true, 'offered');
      await page.click('.said-out');
      const heard = [];
      for (let i = 0; i < 7; i++) { heard.push(await page.eval(`TTS.now() ? TTS.now().text : ''`)); await page.eval(`__fake.finish()`); }
      eq(heard.join('|'), 'Game G 0.|y is sampled from 0 1 to the n.|if y is in R, then:|b gets 1.|end of the if.|return y.|After the game.', 'its lines, then on');
      eq(env.read('main.tex'), main, 'the file is untouched');
      eq(await page.eval(`editedFiles().length`), 0, 'nothing to save');
    },
    async 'spoken: a table is announced with its size, and read by its columns'(env, page) {
      await paper(env, page, '\\begin{table}[t]\n\\begin{tabular}{lr}\n\\hline\nName & Size \\\\\n\\hline\nfoo & $2^{8}$ \\\\\nbar & 4 \\\\\n\\hline\n\\end{tabular}\n\\caption{Sizes.}\n\\end{table}\n\nAfter it.', 'After it');
      has((await said(page)).join('|'), 'Table 1, with two rows and two columns.|Sizes.|After it.');
      eq((await page.eval(`SAY.readOut(ORDER.find((s) => s.kind === 'table'))`)).join('|'), 'The columns are Name, Size.|Row 1: foo, Size 2 to the 8.|Row 2: bar, Size 4.', 'row by row');
    },
  };
};
