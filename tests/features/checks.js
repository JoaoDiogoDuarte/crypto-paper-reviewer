// Tests of the panel Checks: static/features/checks-core.js on papers written
// here, and the panel used as an author would.
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('../../static/features/checks-core.js');

const GAME = (n, lines) => ['\\begin{minipage}{.3\\textwidth}', '\\begin{algorithmic}[1]', `\\Statex \\underline{Game $\\G{${n}}$}`, ...lines, '\\end{algorithmic}', '\\end{minipage}'].join('\n');
const PAPER = String.raw`\documentclass{article}
\usepackage{amsmath,amsthm,algorithm,algpseudocode,xcolor}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}{Lemma}
\newcommand{\Adversary}{\mathcal{A}}
\newcommand{\B}{\mathcal{B}}
\newcommand{\Ranges}{\mathcal{R}}
\newcommand{\Relation}{\mathcal{R}}
\newcommand{\Spare}{\mathsf{spare}}
\newcommand{\G}[1]{\mathsf{G}_{#1}}
\newcommand{\Adv}[2]{\mathbf{Adv}^{\mathsf{#1}}(#2)}
\newcommand{\Coll}{\mathsf{coll}}
\newcommand{\Set}{\mathcal{Q}}
\newcommand{\Keys}{\mathcal{K}}
\newcommand{\sample}{\mathrel{\leftarrow\!\!\mathrel{\$}}}
\newcommand{\new}[1]{\textcolor{blue}{#1}}
\begin{document}
\section{Introduction}
A KEM gives a key to two parties.
We study key-encapsulation mechanisms, with $\Ranges$ and $\Relation$.

\section{Preliminaries}\label{sec:prelim}
A key encapsulation mechanism (KEM) has three algorithms.

The key is drawn from $\Keys$, and an adversary $\mathcal{A}$ sees it, as $\mathcal{A}$ may.
We use the cipher of~\cite{Known01} and the mode of~\cite{Missing02}.

\section{The Scheme}
Let $\Keys$ be the set of keys, and let $m$ and $c$ be strings.

\begin{lemma}\label{lem:alone}
The scheme is correct.
\end{lemma}

\begin{theorem}\label{thm:main}
For every $\Adversary$ there are $\B_1$ and $\B_2$ with
\[ \Adv{cca}{\Adversary} \le \Adv{prf}{\B_1} + \frac{q^2}{2^n}. \]
\end{theorem}
\begin{proof}
The games are in \ref{fig:games}. We have
\begin{align*}
 |\Pr[\G{0}^{\Adversary}=1] - \Pr[\G{1}^{\Adversary}=1]| &\le \Adv{prf}{\B_1}, \\
 |\Pr[\G{1}^{\Adversary}=1] - \Pr[\G{2}^{\Adversary}=1]| &\le \Adv{mac}{\B_2} + \frac{q^2}{2^n}.
\end{align*}
The advantage in the last step is $\Pr[\G{5}^{\Adversary}=1]$.
\end{proof}

\begin{figure}
${GAME(0, ['\\State $k\\sample\\Keys$', '\\State $b\\gets\\Adversary^{\\mathsf{Enc},\\mathsf{Dec}}(k)$', '\\State \\Return $b$', '\\Statex \\underline{Oracle $\\mathsf{Enc}(m)$}', '\\State $c\\gets F(k,m)$', '\\State \\Return $c$'])}
${GAME(1, ['\\State $b\\gets\\Adversary^{\\mathsf{Enc},\\mathsf{Dec}}(k)$', '\\State \\Return \\new{$b$}', '\\Statex \\underline{Oracle $\\mathsf{Enc}(m)$}', '\\State \\new{$c\\gets \\rho(k,m)$}', '\\State $\\Coll\\gets 1$', '\\State $\\Set\\gets\\Set\\cup\\{c\\}$', '\\State \\Return $c$'])}
${GAME(2, ['\\State $b\\gets\\Adversary^{\\mathsf{Enc},\\mathsf{Dec}}(k)$', '\\State \\Return $b$', '\\Statex \\underline{Oracle $\\mathsf{Enc}(m)$}', '\\State \\new{$c\\sample\\{0,1\\}^n$}', '\\State \\Return $c$'])}
\caption{The games.}\label{fig:games}
\end{figure}

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;
const REFS = '@article{Known01,\n  title = {A},\n}\n@article{Unused03,\n  title = {B},\n}\n';

const run = (tex, more = {}) => C.run({ files: { 'main.tex': tex }, main: 'main.tex', theorems: { theorem: { name: 'Theorem' }, lemma: { name: 'Lemma' } }, bib: { 'refs.bib': REFS }, ...more });
const ids = (r, kind) => r.findings.filter((f) => !kind || f.kind === kind).map((f) => f.id);
const doc = (body, pre = '') => `\\documentclass{article}\n${pre}\n\\begin{document}\n${body}\n\\end{document}\n`;
const algo = (...lines) => `\\begin{algorithmic}\n${lines.join('\n')}\n\\end{algorithmic}\n`;

module.exports = ({ eq, has, hasNot, sleep, untouched }) => {
  async function open(env, page, tex = PAPER) {
    env.write('main.tex', tex); env.write('refs.bib', REFS);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes('Let $\\\\Keys$'))`, 8000, 'the paper');
    await sleep(150);
    await page.key('K', { ctrl: true, alt: true, shift: true });
    await page.waitFor(`document.querySelector('#panel-checks .check-views') && CHECKS.res`, 8000, 'the checks');
    await sleep(80);
  }
  const listed = (page) => page.eval(`[...document.querySelectorAll('#panel-checks .check-go')].map((b) => b.dataset.id).join('\\n')`);
  const find = (id) => `js:[...document.querySelectorAll('#panel-checks .check-go')].find((b) => b.dataset.id === ${JSON.stringify(id)})`;
  const button = (text) => `js:[...document.querySelectorAll('#panel-checks button')].find((b) => b.textContent === ${JSON.stringify(text)})`;
  return {
    async 'checks: each kind finds its mistake in a paper that has one of each'() {
      const r = run(PAPER);
      eq(r.errors, undefined, 'no check fails');
      eq(ids(r).join('\n'), ['macro-bypass:Adversary', 'macro-same:Ranges=Relation', 'macro-unused:Spare',
        'spelling:key encapsulation mechanism', 'acronym:KEM', 'cite-undefined:Missing02', 'cite-unused:Unused03', 'label-unused:lem:alone',
        'game-unset:\\mathsf:G1:k', 'game-oracle:\\mathsf:Dec', 'game-flag:\\mathsf:coll', 'game-set:\\mathsf:G1:\\mathcal:Q',
        'game-mark:\\mathsf:G1:\\mathsfcoll\\gets1', 'game-mark:\\mathsf:G1:\\mathcalQ\\gets\\mathcalQ\\cup\\{c\\}', 'game-mark:\\mathsf:G1:=Return b',
        'proof-game:\\mathsf:G5', 'proof-bound:thm:main:Adv^mac(•)'].join('\n'), 'the findings');
      const f = r.findings.find((x) => x.kind === 'macro-bypass');
      eq(f.places.map((p) => PAPER.slice(p.at, p.end)).join(), '\\mathcal{A},\\mathcal{A}', 'the exact places');
      eq(r.pairs.map((p) => p.map((i) => r.units[i].name).join('>')).join(), 'Game G_0>Game G_1,Game G_1>Game G_2', 'consecutive games');
      eq(r.bounds[0].hops.length, 2, 'both hops read');
    },
    async 'checks: the demo paper has no false alarm'({ }, page) {
      const root = path.join(__dirname, '../../docs/demo-paper'), files = {};
      for (const n of ['main.tex', 'preamble.tex', 'sections/introduction.tex', 'sections/games.tex', 'sections/bound.tex']) files[n] = fs.readFileSync(path.join(root, n), 'utf8');
      const r = C.run({ files, main: 'main.tex', bib: { 'refs.bib': fs.readFileSync(path.join(root, 'refs.bib'), 'utf8') } });
      eq(ids(r).filter((i) => !i.startsWith('cite-unused')).join(), '', 'nothing to say');
      eq(r.pairs.length, 1, 'its two games'); void page;
    },
    async 'checks: games: what is set elsewhere, said in the text or an argument is no finding'() {
      const quiet = (body, what, pre = '') => eq(ids(run(doc(body, pre))).filter((i) => /^game/.test(i)).join(), '', what);
      quiet(algo('\\Statex \\underline{Game $G_0$}', '\\State $S \\gets \\emptyset$', '\\State $S \\gets S \\cup \\{1\\}$'), 'an initialised set');
      quiet(algo('\\Statex \\underline{Game $G_0$}', '\\State $\\mathcal{S} \\gets \\mathcal{S} \\cup \\{1\\}$') + 'The set $\\mathcal{S}$ is empty at the start.', 'said in the text');
      quiet(algo('\\Procedure{Enc}{$k, m$}', '\\State \\Return $E(k,m)$', '\\EndProcedure'), 'arguments');
      quiet(algo('\\State \\Return $\\{ h ~|~ h \\in \\mathcal{H} \\}$') + 'Here $\\mathcal{H}$ is a set.', 'a set builder');
      quiet(algo('\\Statex \\underline{Game $G_0$}', '\\State $\\mathsf{bad} \\gets 1$') + 'Then $\\Pr[\\mathsf{bad}]$ is small.', 'a flag in the analysis');
      quiet('\\procedure{Game $G_0$}{ k \\sample K \\\\ \\pcreturn k }\\procedure{Game $G_1$}{ k \\sample K \\\\ \\pcreturn k }', 'cryptocode');
      const u = run(doc('\\procedure{Game $G_0$}{ k \\sample K \\\\ \\pcreturn k }\\procedureblock{Game $G_1$}{ \\pcreturn k }'));
      eq(ids(u, 'game-unset').join(), 'game-unset:G1:k', 'cryptocode, with \\procedureblock');
    },
    async 'checks: games: two proofs with their own G_0, numbered variables, and lines struck out'() {
      const g = (n, ...lines) => algo(`\\Statex \\underline{Game $G_${n}$}`, ...lines.map((l) => '\\State ' + l));
      const k1 = '$(\\sk_1, \\pk_1) \\gets \\mathsf{Gen}()$', k2 = '$(\\sk_2, \\pk_2) \\gets \\mathsf{Gen}()$', both = '\\Return $(\\pk_1, \\pk_2, \\sk_1, \\sk_2)$';
      const pre = '\\newcommand{\\sk}{sk}\n\\newcommand{\\pk}{pk}\n\\newcommand{\\removed}[1]{\\textcolor{red}{#1}}\n\\newcommand{\\added}[1]{\\adjustbox{bgcolor=green}{\\strut #1}}';
      const games = (r) => ids(r).filter((i) => /^game/.test(i)).join();
      const r = run(doc(g(0, k1, k2, both) + g(1, k1, k2, both) + 'The other proof.\n\n' + g(0, k1, k2, both) + g(1, k2, both), pre));
      eq(r.pairs.length, 2, 'a hop in each proof');
      eq(games(r), 'game-unset:G1:\\mathit:pk1,game-unset:G1:\\mathit:sk1', 'the second G_1 lacks the first key, though the other one has it');
      eq(games(run(doc(g(0, k1, both.replace(', \\sk_2', '').replace(', \\pk_2', '')) + g(1, `\\removed{${k1}}`, `\\added{$(\\sk_1, \\pk_1) \\gets 0$}`, both.replace(', \\sk_2', '').replace(', \\pk_2', '')), pre))), '', 'a line struck out and the one in its place');
    },
    async 'checks: one block for several games is split by the comments of its lines'() {
      const r = run(doc(algo('\\Statex \\underline{Games $G_0$--$G_2$}', '\\State $k \\gets 1$', '\\State $x \\gets F(k)$ \\Comment{$G_0$}', '\\State $x \\gets 2$ \\Comment{$G_1$--$G_2$}', '\\State \\Return $x$')));
      eq(r.units.map((u) => u.name + ':' + u.lines.length).join(), 'G_0:4,G_1:4,G_2:4', 'three games');
      eq(C.align(r.units[0].lines.map((l) => l.key), r.units[1].lines.map((l) => l.key)).filter((x) => !x[2]).length, 1, 'one line differs');
    },
    async 'checks: notation, terms and citations: what is right stays quiet'() {
      const q = (body, pre, what) => eq(ids(run(doc(body, pre), { bib: {} })).join(), '', what);
      q('A public-key scheme has a public key. The real-world bound holds in the real world.', '', 'a compound before a noun, and the noun');
      q('\\section{A}We use $\\X$.\\section{B}Let $\\X$ be a set. Let $\\X$ be a group.', '\\newcommand{\\X}{\\mathcal{X}}', 'introduced more than once');
      q('% \\mathcal{X} in a comment\n$\\X$ \\verb|\\mathcal{X}|', '\\newcommand{\\X}{\\mathcal{X}}', 'comments and \\verb');
      q('See \\figref{one}. \\begin{figure}\\caption{C}\\label{fig:one}\\end{figure}', '\\newcommand{\\figref}[1]{Figure~\\ref{fig:#1}}', 'a reference through a macro');
      eq(ids(run(doc('\\cite{Nothing}'), { bib: {}, bibMissing: ['../x.bib'] })).join(), '', 'a bibliography that cannot be read');
      eq(ids(run(doc('\\nocite{*}'))).join(), '', '\\nocite{*}');
      const s = run(doc('\\section{A}We use $\\X$.\\section{B}Let $\\X$ be a set.', '\\newcommand{\\X}{\\mathcal{X}}'), { bib: {} });
      eq(ids(s).join(), 'symbol-order:X', 'used in A, introduced in B');
      const p = run(doc('\\begin{lemma}\\label{l}A.\\end{lemma}\\begin{proof}By \\ref{m}.\\end{proof}\n\\begin{lemma}\\label{m}B \\ref{l}.\\end{lemma}\\begin{proof}C.\\end{proof}\n\\begin{theorem}\\label{t}D.\\end{theorem}\n\nWe go on.'), { bib: {} });
      eq(ids(p).join(), 'claim-noproof:t', 'a theorem without proof');
    },
    async 'checks: the panel lists findings, a click goes to the place, and no file changes'(env, page) {
      await open(env, page);
      has(await listed(page), 'macro-bypass:Adversary', 'the findings are listed');
      eq(await page.eval(`PANELS.all.get('checks').tab.title`), 'Checks (6)', 'the serious ones on the tab');
      has(await page.eval(`$('#panel-checks .check-sum').textContent`), '6 serious, 11 more', 'and the others said');
      await page.click(find('macro-bypass:Adversary'));
      await sleep(250);
      has(await page.eval(`(caretSeg() || {}).src || ''`), 'The key is drawn', 'the cursor in the paragraph');
      has(await page.eval(`(${find('macro-bypass:Adversary').slice(3)}).textContent`), '1 of 2 places', 'the first place');
      await page.click(find('macro-bypass:Adversary'));
      await sleep(150);
      has(await page.eval(`(${find('macro-bypass:Adversary').slice(3)}).textContent`), '2 of 2 places', 'then the second');
      // a place that the page does not show opens in the source
      await page.click(find('macro-same:Ranges=Relation'));
      await page.waitFor(`SRC.on && $('#srcta').value.slice($('#srcta').selectionStart).startsWith('\\\\newcommand{\\\\Ranges}')`, 5000, 'the definition in the source');
      eq(await page.eval('editedFiles().length'), 0, 'nothing is edited');
      eq(env.read('main.tex'), PAPER, 'the file on disk');
    },
    async 'checks: keys: arrows move, Delete ignores, and the choice is kept for the paper'(env, page) {
      await open(env, page);
      await page.eval(`document.querySelector('#panel-checks .check-go').focus()`);
      await page.key('ArrowDown');
      eq(await page.eval('document.activeElement.dataset.id'), 'game-oracle:\\mathsf:Dec', 'the arrow');
      await page.key('Delete'); await sleep(200);
      hasNot(await listed(page), 'game-oracle:', 'ignored');
      eq(await page.eval('document.activeElement.dataset.id'), 'game-flag:\\mathsf:coll', 'the focus on the next one');
      await page.click(`js:document.querySelector('#panel-checks [aria-label="Turn off: Colour mark and real difference"]')`);
      await sleep(200);
      hasNot(await listed(page), 'game-mark:', 'the kind is off');
      eq(JSON.stringify(JSON.parse(fs.readFileSync(path.join(env.state, 'checks.json'), 'utf8'))), JSON.stringify({ off: ['game-mark'], ignored: ['game-oracle:\\mathsf:Dec'] }), 'kept beside the paper');
      await page.send('Page.reload'); await sleep(300);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHECKS !== 'undefined' && AUXVER > 0`, 15000, 'the page again');
      await page.key('K', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.querySelector('#panel-checks .check-hidden')`, 8000, 'what is hidden');
      hasNot(await listed(page), 'game-oracle:', 'still ignored');
      eq(await page.eval(`document.querySelector('.check-hidden summary').textContent`), '1 ignored, 1 turned off', 'and said so');
      await page.click('.check-hidden summary');
      await page.click(button('Bring back')); await sleep(150);
      await page.click(button('Turn on')); await sleep(150);
      has(await listed(page), 'game-oracle:', 'back'); has(await listed(page), 'game-mark:', 'back too');
    },
    async 'checks: a safe correction changes only the words it is about, as one undo step; what is not safe has none'(env, page) {
      const fixes = (tex, more) => run(tex, more).findings.filter((f) => f.fix).map((f) => [f.kind, f.fix.label, ...f.fix.edits.map((e) => e.was + '>' + e.to)].join('|')).join('\n');
      eq(fixes(PAPER), 'macro-bypass|Write \\Adversary|\\mathcal{A}>\\Adversary|\\mathcal{A}>\\Adversary', 'a macro for what is typed out');
      eq(fixes(doc('$\\mathcal{A}x$ and $\\mathcal{A}^2$, $\\mathcal{A}$', '\\newcommand{\\A}{\\mathcal{A}}'), { bib: {} }).split('|').slice(2).map((x) => x.split('>')[1]).join(), '\\A ,\\A,\\A', 'a letter after it keeps its distance');
      const sp = fixes(doc('A chosen ciphertext attack, a chosen-ciphertext attack and Chosen ciphertext attacks. The chosen-ciphertext attack. A chosen-ciphertext attack.'), { bib: {} });
      has(sp, 'chosen ciphertext attack>chosen-ciphertext attack', 'the rarer spelling'); has(sp, 'Chosen ciphertext attacks>Chosen-ciphertext attacks', 'its capital and its plural stay');
      eq(fixes(doc('A chosen ciphertext attack and a chosen-ciphertext attack.'), { bib: {} }), '', 'as many of both: nobody can say');
      has(fixes(doc('We \\cite{known-01}.')), 'known-01>Known01', 'a key with other capitals and signs');
      eq(fixes(doc('We \\cite{Known02}.')), '', 'one digit off is another paper');
      await open(env, page);
      await page.click(button('Write \\Adversary'));
      await page.waitFor(`editedFiles().length === 1`, 4000, 'an edit');
      eq(env.read('main.tex'), PAPER, 'not saved');
      await page.key('s', { ctrl: true });
      await page.waitFor('editedFiles().length === 0', 8000, 'saved');
      const now = PAPER.replace('adversary $\\mathcal{A}$ sees it, as $\\mathcal{A}$', 'adversary $\\Adversary$ sees it, as $\\Adversary$');
      eq(env.read('main.tex'), now, 'the two places and nothing else');
      await page.eval(`goPart('text')`);
      await page.key('z', { ctrl: true });
      await page.waitFor(`editedFiles().length === 1`, 4000, 'undone in one step');
      await page.key('s', { ctrl: true });
      await page.waitFor('editedFiles().length === 0', 8000, 'saved');
      eq(env.read('main.tex'), PAPER, 'as it was');
    },
    async 'checks: an edit in the page is checked before it is saved'(env, page) {
      await open(env, page);
      has(await listed(page), 'acronym:KEM', 'KEM comes too early');
      await page.select('A KEM gives', 'start');
      for (let k = 0; k < 6; k++) await page.key('Delete');
      await page.typeKeys('It ');
      await page.waitFor(`!CHECKS.res.findings.some((f) => f.kind === 'acronym')`, 8000, 'the finding to go');
      eq(await page.eval(`caretSeg().src.includes('KEM gives')`), true, 'the cursor stays in the text');
      eq(env.read('main.tex'), PAPER, 'not saved');
      await page.key('s', { ctrl: true });
      await page.waitFor('editedFiles().length === 0', 8000, 'saved');
      eq(env.read('main.tex'), PAPER.replace('A KEM gives', 'It gives'), 'only the edit');
    },
    async 'checks: two games side by side, by default a hop, any two on request'(env, page) {
      await open(env, page);
      await page.click(button('Compare games')); await sleep(150);
      const names = () => page.eval(`[...document.querySelectorAll('.cg-pick select')].map((s) => s.selectedOptions[0].textContent).join('>')`);
      eq(await names(), 'Game G_0>Game G_1', 'the first hop');
      eq(await page.eval(`document.querySelectorAll('.cg-diff').length`), 8, 'four rows differ, on both sides');
      hasNot(await page.eval(`document.querySelector('.cg-grid').innerText`), '\\mathsf', 'printed, not LaTeX');
      await page.click('.cg-next'); await sleep(100);
      eq(await names(), 'Game G_1>Game G_2', 'the next hop');
      await page.eval(`document.querySelector('.cg-pick select').focus()`);
      await page.key('ArrowUp'); await sleep(150);
      eq(await names(), 'Game G_0>Game G_2', 'any two');
      await page.key('Escape'); await sleep(100);
      eq(await page.eval(`$('#panel').hidden + ' ' + $('#panel').classList.contains('checks-wide')`), 'true false', 'Escape closes it');
      untouched(env, 'sections/body.tex');
    },
    async 'checks: the bound beside the hops of its proof'(env, page) {
      await open(env, page);
      await page.click(button('Bounds')); await sleep(150);
      eq(await page.eval(`[...document.querySelectorAll('.cb-step')].map((x) => x.textContent).join()`), 'Bound,G0 → G1,G1 → G2', 'the steps');
      eq(await page.eval(`document.querySelectorAll('.cb-missing').length + ' ' + document.querySelector('.cb-missing .cb-note').textContent`), '1 not in the bound', 'the term that is missing');
    },
    async 'checks: the server reads no .bib outside the folder and keeps only strings'(env, page) {
      fs.writeFileSync(path.join(env.dir, 'secret.bib'), '@misc{Secret, title={x}}');
      env.write('main.tex', PAPER.replace('\\bibliography{refs}', '\\bibliography{refs,../secret}'));
      const base = `http://127.0.0.1:${env.port}/api/checks`;
      const d = await (await fetch(base)).json();
      eq(Object.keys(d.bib).join() + '|' + d.missing.join(), 'refs.bib|../secret.bib', 'the one outside is named, not read');
      const no = await fetch(base, { method: 'POST', body: '{"off":["x"]}' });
      eq(no.ok, false, 'a POST without the token');
      const got = await page.eval(`fetch('/api/checks', { method: 'POST', headers: { 'X-Token': TOKEN }, body: JSON.stringify({ off: ['a', 3, null, 'a'], ignored: 'x' }) }).then((r) => r.json()).then(JSON.stringify)`);
      eq(got, '{"off":["a"],"ignored":[]}', 'only strings, each once');
    },
  };
};
