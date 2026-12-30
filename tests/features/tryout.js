// What an author met in a first try-out: entries of the bibliography that
// moved, notes that are none, deleting what is not used, one name for one thing.
'use strict';
const fs = require('fs');
const path = require('path');

const ENTRY = (key, more = '') => `@article{${key},\n  author = {Ada ${key}},\n  title = {On ${key} {\\'e}},${more}\n  year = 2020,\n}\n`;
const BIB = ['Known01', 'SpareA', 'SpareB', 'Known02', 'SpareC', 'SpareD'].map((k) => ENTRY(k)).join('\n');
const PAPER = String.raw`\documentclass{article}
\usepackage{amsmath,xcolor}
\newcommand{\Keys}{\mathcal{K}}
\begin{document}
\section{One}
The set $\Keys$ is that of~\cite{Known01,Known02}.

Another paragraph of the text.

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;

// one of each thing that is not used, and things that are one
const TIDY = String.raw`\documentclass{article}
\usepackage{amsmath,amsthm}
\newtheorem{lemma}{Lemma}
\newcommand{\Ranges}{\mathcal{R}}
\newcommand{\Relation}{\mathcal{R}}
  \newcommand{\Spare}{\mathsf{spare}}
\newcommand{\Two}{\mathsf{two}}\newcommand{\Keys}{\mathcal{K}} % the keys
\long\def\Three#1{\mathbf{#1
  x}} % kept words
\newcommand{\Slides}{\mathsf{slides}}
\newcommand{\Old}{\mathsf{old}}
\newcommand{\advx}{\mathsf{made}}
\newcommand{\pick}[1]{\csname adv#1\endcsname}
\begin{document}
\section{One}
The set $\Ranges$, the set $\Relation$ and $\Relation_1$ of $\Keys$, $\pick{x}$. % \Relation stays here
We write \verb|\Relation| too, and cite~\cite{Known01,Known02}, \cite[p.~3]{Known02}, \cite{Known02}.

A chosen-ciphertext attack, a chosen ciphertext attack and a chosen-ciphertext attack. % chosen ciphertext attack
\begin{lemma}\label{lem:one}
  Every $x \in \Relation$ is good.
\end{lemma}
\begin{equation}
  \label{eq:alone}
  a = b
\end{equation}
\begin{equation}\label{eq:slides}
  a = c
\end{equation}

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;
const TWIN = (key, author) => `@article{${key},\n  author = {${author}},\n  title = {One and the Same Long Title},\n  year = 2020,\n}\n`;
const TIDY_BIB = `% my list\n${TWIN('Known01', 'Ada Known')}\n${ENTRY('SpareA', '\n  note = "a } b {",')}  @misc(SpareP, title = {A (b) c}, year = 2001)\n\n${ENTRY('SpareB')}\n${TWIN('Known02', 'Known, Ada')}${ENTRY('SpareC')}`;
const SLIDES = String.raw`\documentclass{beamer}
\input{shared}
\begin{document}
$\Slides$ \cite{SpareB}
\bibliography{refs}
\end{document}
`;

module.exports = ({ eq, has, hasNot, sleep }) => {
  async function open(env, page, files, ready = 'ORDER.length > 2') {
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    await page.eval('load(true)');
    await page.waitFor(ready, 8000, 'the paper');
    await sleep(150);
    await checks(page);
  }
  async function checks(page) {
    await page.key('K', { ctrl: true, alt: true, shift: true });
    await page.waitFor(`document.querySelector('#panel-checks .check-views') && CHECKS.res`, 8000, 'the checks');
    await page.eval(`document.querySelectorAll('#panel-checks .check-fold[aria-expanded=false]').forEach((b) => b.click())`);
    await sleep(80);
  }
  const finding = (id) => `js:[...document.querySelectorAll('#panel-checks .check-go')].find((b) => b.dataset.id === ${JSON.stringify(id)})`;
  const shown = (page, id) => page.eval(`((${finding(id).slice(3)}) || {}).textContent || ''`);
  const listed = (page) => page.eval(`[...document.querySelectorAll('#panel-checks .check-go')].map((b) => b.dataset.id).join('\\n')`);
  // the text at the cursor of the LaTeX view
  const atCursor = (page) => page.eval(`SRC.name + ':' + $('#srcta').value.slice($('#srcta').selectionStart).split('\\n')[0]`);
  const lineOf = (text, what) => text.slice(0, text.indexOf(what)).split('\n').length;
  // the lines of an entry, selected and deleted with the key
  async function deleteByHand(page, key) {
    await page.eval(`{ const t = $('#srcta'), a = t.value.indexOf('@article{${key},'), b = t.value.indexOf('\\n}\\n', a) + 3; t.focus(); t.setSelectionRange(a, b); }`);
    await page.key('Delete');
  }

  const button = (id, text) => `js:[...${finding(id).slice(3)}.closest('.check').querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(text)})`;
  const toasts = (page) => page.eval(`[...document.querySelectorAll('.toast, #toast, #toasts')].map((e) => e.textContent).join()`);
  const text = (page, n) => page.eval(`FILES[${JSON.stringify(n)}] ? FILES[${JSON.stringify(n)}].text : (SRC.extra[${JSON.stringify(n)}] || {}).text`);
  const asked = (page) => page.waitFor(`!$('#askbox').hidden`, 8000, 'the question').then(() => page.eval(`$('#askbox').innerText`));
  const answer = (page, t) => page.click(`js:[...$('#ask-actions').children].find((b) => b.textContent === ${JSON.stringify(t)})`);
  const save = async (page) => { await page.key('s', { ctrl: true }); await page.waitFor('editedFiles().length === 0 && !SAVING', 8000, 'saved'); };
  const undo = async (page) => { await page.eval(`goPart('text')`); await page.key('z', { ctrl: true }); await sleep(250); };

  return {
    async 'tryout: a macro that is not used is deleted with its line and nothing else, one undo brings it back'(env, page) {
      const files = { 'main.tex': TIDY, 'refs.bib': TIDY_BIB, 'old.tex': 'Loose words with $\\Old$.\n' };
      await open(env, page, files);
      const step = async (id, want, name) => {
        await page.click(button('macro-unused:' + id, 'Delete'));
        await page.waitFor(`!CHECKS.res.findings.some((f) => f.id === 'macro-unused:${id}')`, 8000, name + ' is gone from the list');
        eq(await text(page, 'main.tex'), want, name);
      };
      const one = TIDY.replace('  \\newcommand{\\Spare}{\\mathsf{spare}}\n', '');
      await step('Spare', one, 'its line');
      eq(env.read('main.tex'), TIDY, 'not written before a save');
      const two = one.replace('\\newcommand{\\Two}{\\mathsf{two}}', '');
      await step('Two', two, 'what stands beside it stays');
      const three = two.replace(/\\long\\def[^]*?x\}\}(?= % kept)/, '');
      await step('Three', three, 'two lines, and the comment stays');
      await undo(page);
      eq(await text(page, 'main.tex'), two, 'one undo, one macro');
      await save(page);
      eq(env.read('main.tex'), two, 'and on disk');
      for (const n of ['refs.bib', 'old.tex']) eq(env.read(n), files[n], n + ' is as it was');
      // it is used in a file that the paper does not read
      await page.click(button('macro-unused:Old', 'Delete')); await sleep(900);
      has(await toasts(page), '\\Old is used in old.tex, line 1');
      await page.click(button('macro-unused:advx', 'Delete')); await sleep(900);
      has(await toasts(page), '\\csname', 'a name put together');
      eq(await text(page, 'main.tex'), two, 'both stay');
    },
    async 'tryout: what another document or a class uses is not deleted, and Delete all shows its list first'(env, page) {
      const tex = TIDY.replace(/(\\newcommand\{\\Slides\}.*\n)/, '\\input{shared}\n').replace('\\newcommand{\\Old}', '\\newcommand{\\theHlemma}{x}\n\\newcommand{\\Hook}{\\mathsf{h}}\n\\newcommand{\\Old}');
      const files = { 'main.tex': tex, 'shared.tex': '\\newcommand{\\Slides}{\\mathsf{slides}}\n', 'slides.tex': SLIDES, 'refs.bib': TIDY_BIB, 'my.cls': '\\providecommand{\\Hook}{y}\n',
        'other.tex': '\\documentclass{article}\\newcommand{\\Spare}{x}\\begin{document}\\Spare\\end{document}\n' };
      await open(env, page, files);
      const all = (kind) => `js:document.querySelector('#panel-checks .check-go[data-id^="${kind}"]').closest('.check-list').querySelector('.check-all')`;
      await page.click(all('macro-unused'));
      const q = await asked(page);
      for (const w of ['\\Spare', '\\Two', '\\Three', '\\Old', '\\Slides\nused in slides.tex, line 4', '\\theHlemma\nread by', '\\Hook\nused in my.cls, line 1']) has(q, w);
      await answer(page, 'Cancel'); await sleep(200);
      eq(await text(page, 'main.tex'), tex, 'nothing without a yes');
      await page.click(all('macro-unused')); await asked(page);
      await answer(page, 'Delete 4'); await sleep(900);
      const want = tex.replace('  \\newcommand{\\Spare}{\\mathsf{spare}}\n', '').replace('\\newcommand{\\Two}{\\mathsf{two}}', '').replace(/\\long\\def[^]*?x\}\}(?= % kept)/, '').replace('\\newcommand{\\Old}{\\mathsf{old}}\n', '');
      eq(await text(page, 'main.tex'), want, 'the four of the list');
      await undo(page);
      eq(await text(page, 'main.tex'), tex, 'one undo brings all back');
      // the labels: only the \\label goes
      await page.click(button('label-unused:eq:alone', 'Delete the label')); await sleep(900);
      const l = tex.replace('  \\label{eq:alone}\n', '');
      eq(await text(page, 'main.tex'), l, 'the line of the label');
      await page.click(button('label-unused:lem:one', 'Delete the label')); await sleep(900);
      eq(await text(page, 'main.tex'), l.replace('\\label{lem:one}', ''), 'the lemma stays');
      await save(page);
      for (const n of Object.keys(files)) if (n !== 'main.tex') eq(env.read(n), files[n], n + ' is as it was');
    },
    async 'tryout: an entry is deleted from the .bib by its key, a shared .bib asks first, and an undo brings it back'(env, page) {
      await open(env, page, { 'main.tex': TIDY, 'refs.bib': TIDY_BIB });
      // brackets in the values, and an entry in ( )
      await page.click(button('cite-unused:SpareP', 'Delete'));
      await page.waitFor(`!CHECKS.res.findings.some((f) => f.id === 'cite-unused:SpareP')`, 8000);
      const one = TIDY_BIB.replace(/ {2}@misc\(.*\n/, '');
      eq(await text(page, 'refs.bib'), one, 'its line');
      eq(env.read('refs.bib'), TIDY_BIB, 'not written before a save');
      await page.click(button('cite-unused:SpareC', 'Delete'));
      await page.waitFor(`!CHECKS.res.findings.some((f) => f.id === 'cite-unused:SpareC')`, 8000);
      const two = one.replace(ENTRY('SpareC'), '');
      eq(await text(page, 'refs.bib'), two, 'the right one after a deletion');
      await undo(page);
      eq(await text(page, 'refs.bib'), one, 'one undo');
      await save(page);
      eq(env.read('refs.bib'), one, 'on disk'); eq(env.read('main.tex'), TIDY, 'the paper is as it was');
      // slides that read the same file
      env.write('slides.tex', SLIDES); env.write('shared.tex', '% nothing\n');
      await page.click(button('cite-unused:SpareB', 'Delete')); await sleep(900);
      has(await toasts(page), 'SpareB is used in slides.tex, line 4');
      await page.click(button('cite-unused:SpareC', 'Delete'));
      has(await asked(page), 'refs.bib is also read by slides.tex');
      await answer(page, 'Cancel'); await sleep(200);
      eq(await text(page, 'refs.bib'), one, 'no is no');
      // an entry without its last brace takes nothing with it
      env.write('refs.bib', one.replace(ENTRY('SpareB'), ENTRY('SpareB').replace(/\n\}\n$/, '\n'))); fs.unlinkSync(path.join(env.paper, 'slides.tex'));
      await page.waitFor(`(SRC.extra['refs.bib'].text.match(/^}/gm) || []).length === 4`, 9000, 'the change on disk');
      const broken = await text(page, 'refs.bib');
      await page.click(button('cite-unused:SpareB', 'Delete')); await sleep(900);
      has(await toasts(page), 'do not match');
      eq(await text(page, 'refs.bib'), broken, 'nothing was taken');
    },
    async 'tryout: of two macros, two spellings and two entries for one thing the author chooses one'(env, page) {
      await open(env, page, { 'main.tex': TIDY, 'refs.bib': TIDY_BIB });
      await page.click(button('macro-same:Ranges=Relation', 'Use \\Ranges'));
      const q = await asked(page);
      has(q, 'these 3 places'); has(q, 'main.tex, line 16'); has(q, 'main.tex, line 21');
      await answer(page, 'Change 3 places'); await sleep(900);
      const one = TIDY.replace('the set $\\Relation$ and $\\Relation_1$', 'the set $\\Ranges$ and $\\Ranges_1$').replace('\\in \\Relation$', '\\in \\Ranges$');
      eq(await text(page, 'main.tex'), one, 'not in the comment, not in \\\\verb, not its definition');
      eq(await page.eval('document.activeElement.dataset.id'), 'macro-unused:Relation', 'on to the one that is left');
      await page.click(button('macro-unused:Relation', 'Delete')); await sleep(900);
      const two = one.replace('\\newcommand{\\Relation}{\\mathcal{R}}\n', '');
      eq(await text(page, 'main.tex'), two);
      // the other way round after two undos
      await undo(page); await undo(page);
      eq(await text(page, 'main.tex'), TIDY, 'each was one step');
      await sleep(2200);
      await page.click(button('macro-same:Ranges=Relation', 'Use \\Relation')); await asked(page); await answer(page, 'Change it'); await sleep(900);
      const other = TIDY.replace('The set $\\Ranges$', 'The set $\\Relation$');
      eq(await text(page, 'main.tex'), other);
      // the rarer spelling, chosen on purpose
      const sp = await page.eval(`CHECKS.res.findings.find((f) => f.kind === 'spelling').id`);
      await page.click(button(sp, 'Use “chosen ciphertext attack”')); await asked(page); await answer(page, 'Change 2 places'); await sleep(900);
      const spelt = other.replace('A chosen-ciphertext attack, a chosen ciphertext attack and a chosen-ciphertext attack.', 'A chosen ciphertext attack, a chosen ciphertext attack and a chosen ciphertext attack.');
      eq(await text(page, 'main.tex'), spelt);
      // two entries: cited together, once
      await page.click(button('cite-same:Known01=Known02', 'Use Known01')); await asked(page); await answer(page, 'Change 3 places'); await sleep(900);
      const cited = spelt.replace('\\cite{Known01,Known02}, \\cite[p.~3]{Known02}, \\cite{Known02}', '\\cite{Known01}, \\cite[p.~3]{Known01}, \\cite{Known01}');
      eq(await text(page, 'main.tex'), cited);
      await page.click(button('cite-unused:Known02', 'Delete')); await sleep(900);
      await save(page);
      eq(env.read('main.tex'), cited, 'the paper on disk');
      eq(env.read('refs.bib'), TIDY_BIB.replace(TWIN('Known02', 'Known, Ada'), ''), 'and the bibliography');
    },
    async 'tryout: one name in all files of the paper is one undo'(env, page) {
      const tex = TIDY.replace('A chosen-ciphertext attack, a', '\\input{part}\n\nA chosen-ciphertext attack, a'), part = 'Here $\\Relation$ stands in another file.\r\n% $\\Relation$\r\n';
      await open(env, page, { 'part.tex': part, 'main.tex': tex, 'refs.bib': TIDY_BIB });
      await page.click(button('macro-same:Ranges=Relation', 'Use \\Ranges'));
      has(await asked(page), 'part.tex, line 1');
      await answer(page, 'Change 4 places'); await sleep(900);
      eq(await text(page, 'part.tex'), part.replace('$\\Relation$', '$\\Ranges$'), 'the other file, with its line ends');
      hasNot((await text(page, 'main.tex')).split('good')[0].split('Every')[1], 'Relation');
      await undo(page);
      eq(await text(page, 'part.tex'), part, 'one undo'); eq(await text(page, 'main.tex'), tex, 'for both files');
      eq(await page.eval('editedFiles().length'), 0);
    },
    async 'tryout: macros that would not print the same cannot take each other\'s place'() {
      const C = require('../../static/features/checks-core.js');
      const why = (defs, body) => { const t = `\\documentclass{article}\n${defs}\n\\begin{document}\n${body}\n\\end{document}\n`; const f = C.run({ files: { 'main.tex': t }, main: 'main.tex' }).findings.find((x) => x.kind === 'macro-same'); return f ? f.same.map((s) => s.why || 'ok').join(' | ') : 'none'; };
      const A = '\\newcommand{\\A}{\\mathcal{R}}', B = '\\newcommand{\\B}{\\mathcal{R}}';
      eq(why(A + '\n' + B, '$\\A \\B$'), 'ok | ok');
      has(why(A + '\n' + '\\newcommand{\\B}{\\ensuremath{\\mathcal{R}}}', '$\\A$ and \\B{} here'), '\\B also stands outside formulas', 'one that needs a formula');
      has(why('\\DeclareMathOperator{\\A}{Adv}\n\\DeclareMathOperator*{\\B}{Adv}', '$\\A \\B$'), 'limits');
      has(why('\\newcommand{\\A}[1]{\\mathcal{R}_{#1}}\n\\newcommand{\\B}[1][x]{\\mathcal{R}_{#1}}', '$\\A{y} \\B[y]$'), 'same arguments');
      has(why('\\newcommand{\\A}{a scheme}\n\\newcommand{\\B}{ascheme}', '\\A{} \\B{}'), 'spaces');
      has(why(A, `$\\A$ ${B} $\\B$`), 'defined only after');
      has(why(A + '\n' + B, `$\\A \\B$ \\renewcommand{\\B}{x} $\\B$`), 'more than once');
    },
    async 'tryout: the PDF says the same after what is unused is deleted and two macros are one'(env, page) {
      const { execFileSync } = require('child_process');
      const build = (n) => { const d = fs.mkdtempSync(path.join(env.dir, n)); for (const f of ['main.tex', 'refs.bib']) fs.writeFileSync(path.join(d, f), env.read(f));
        execFileSync('latexmk', ['-norc', '-pdf', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'], { cwd: d, stdio: 'ignore', timeout: 90000 });
        return execFileSync('pdftotext', ['-layout', path.join(d, 'main.pdf'), '-']).toString(); };
      const tex = TIDY.replace(' % \\Relation stays here', '').replace('We write \\verb|\\Relation| too, and', 'We');
      await open(env, page, { 'main.tex': tex, 'refs.bib': TIDY_BIB.replace('"a } b {"', '"a b"') });
      const before = build('before');
      await page.click(button('macro-same:Ranges=Relation', 'Use \\Ranges')); await asked(page); await answer(page, 'Change 3 places'); await sleep(900);
      for (const kind of ['macro-unused', 'cite-unused', 'label-unused']) {
        await page.click(`js:document.querySelector('#panel-checks .check-go[data-id^="${kind}"]').closest('.check-list').querySelector('.check-all')`);
        await asked(page); await page.click(`js:$('#ask-actions').children[0]`); await sleep(1100);
      }
      await save(page);
      const now = env.read('main.tex');
      hasNot(now, '\\Relation'); hasNot(now, '\\Spare'); hasNot(now, '\\label'); hasNot(env.read('refs.bib'), 'Spare'); has(env.read('refs.bib'), 'Known02');
      has(now, '\\advx', 'the one that \\\\csname makes');
      eq(build('after'), before, 'the text of the PDF');
    },
    async 'tryout: after an entry of the bibliography is deleted, the next one chosen is the right one'(env, page) {
      await open(env, page, { 'main.tex': PAPER, 'refs.bib': BIB });
      await page.click(finding('cite-unused:SpareA'));
      await page.waitFor(`SRC.on && SRC.name === 'refs.bib'`, 5000, 'the .bib in the LaTeX view');
      eq(await atCursor(page), 'refs.bib:@article{SpareA,');
      await deleteByHand(page, 'SpareA');
      // at once, before the checks have run again
      await page.click(finding('cite-unused:SpareC')); await sleep(300);
      eq(await atCursor(page), 'refs.bib:@article{SpareC,', 'the entry that was chosen');
      const one = BIB.replace(ENTRY('SpareA'), '');
      await sleep(2300);
      has(await shown(page, 'cite-unused:SpareC'), `line ${lineOf(one, '@article{SpareC')}`, 'and its line');
      hasNot(await listed(page), 'SpareA', 'the deleted one is gone');
      await deleteByHand(page, 'SpareB'); await sleep(2300);
      const two = one.replace(ENTRY('SpareB'), '');
      has(await shown(page, 'cite-unused:SpareD'), `line ${lineOf(two, '@article{SpareD')}`, 'after a second one too');
      await page.click(finding('cite-unused:SpareD')); await sleep(300);
      eq(await atCursor(page), 'refs.bib:@article{SpareD,');
      // an undo puts it back
      await page.eval(`$('#srcta').focus()`); await page.key('z', { ctrl: true });
      eq(await page.eval(`$('#srcta').value`), one, 'one undo');
      await page.click(finding('cite-unused:SpareD')); await sleep(300);
      eq(await atCursor(page), 'refs.bib:@article{SpareD,', 'after an undo');
      await sleep(2300);
      has(await shown(page, 'cite-unused:SpareD'), `line ${lineOf(one, '@article{SpareD')}`);
    },
    async 'tryout: a .bib changed by another program is read again before the checks go to it'(env, page) {
      await open(env, page, { 'main.tex': PAPER, 'refs.bib': BIB });
      await page.click(finding('cite-unused:SpareA'));
      await page.waitFor(`SRC.on && SRC.name === 'refs.bib'`, 5000);
      const next = ENTRY('Early') + '\n' + BIB;
      env.write('refs.bib', next);
      await page.click(finding('cite-unused:SpareC')); await sleep(500);
      eq(await atCursor(page), 'refs.bib:@article{SpareC,', 'the entry that was chosen');
      eq(await page.eval(`$('#srcta').value`), next, 'the text as it is on disk');
      await page.waitFor(`(${finding('cite-unused:Early').slice(3)})`, 8000, 'the new entry is found');
      has(await shown(page, 'cite-unused:SpareD'), `line ${lineOf(next, '@article{SpareD')}`);
      eq(await page.eval('editedFiles().length'), 0, 'nothing is edited');
    },
    async 'tryout: a place is right in a .bib with Windows line ends'(env, page) {
      await open(env, page, { 'main.tex': PAPER, 'refs.bib': BIB.replace(/\n/g, '\r\n') });
      await page.click(finding('cite-unused:SpareC'));
      await page.waitFor(`SRC.on && SRC.name === 'refs.bib'`, 5000); await sleep(200);
      eq(await atCursor(page), 'refs.bib:@article{SpareC,');
    },
    async 'tryout: Submission goes to the right place after an edit, and says when the place is gone'(env, page) {
      const tex = PAPER.replace('Another paragraph of the text.', 'One line.\n\n\\todo{first thing}\n\nAnother paragraph of the text.\n\n\\todo{second thing}');
      env.write('main.tex', tex); env.write('refs.bib', BIB);
      await page.eval('load(true)'); await page.waitFor('ORDER.length > 6', 8000); await sleep(150);
      await page.key('U', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.activeElement.dataset.id === 'venue'`, 8000);
      await page.eval(`(() => { const s = document.querySelector('#panel-submit select'); s.value = 'eurocrypt-2027'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await page.waitFor(`SUBMIT.res && !SUBMIT.busy && document.querySelector('#panel-submit .sub-find')`, 20000, 'the check').catch(async (e) => { throw new Error(e.message + await page.eval(`JSON.stringify([SUBMIT.busy, SUBMIT.seq, !!SUBMIT.res, document.querySelector('#panel-submit').textContent.slice(600, 1500)])`)); });
      const there = (what) => `js:[...[...document.querySelectorAll('#panel-submit .sub-find')].find((b) => b.textContent.includes('${what}')).querySelectorAll('button')].find((b) => b.textContent === 'Go there')`;
      eq(await page.eval(`SUBMIT.res.findings.filter((f) => /thing/.test(f.text)).length`), 2, 'both are found');
      await page.eval(`toggleSource(true)`);
      await page.waitFor(`SRC.on && SRC.name === 'main.tex'`, 5000, 'the LaTeX view');
      await page.eval(`{ const t = $('#srcta'), i = t.value.indexOf('One line.'); t.focus(); t.setSelectionRange(i, i); }`);
      await page.type('Some words more.\nAnd a line.\n');
      await page.eval(`{ const t = $('#srcta'), i = t.value.indexOf('\\\\todo{first thing}'); t.setSelectionRange(i, i + 19); }`);
      await page.key('Delete');
      // (at once: the check runs again a moment after the last key)
      await page.click(there('first thing')); await sleep(150);
      has(await page.eval(`[...document.querySelectorAll('.toast, #toast, #toasts')].map((e) => e.textContent).join()`), 'has changed since the check', 'the note that is gone');
      await page.click(there('second thing')); await sleep(400);
      eq(await atCursor(page), 'main.tex:\\todo{second thing}', 'the note that was chosen');
    },
    async 'tryout: what a game consists of is no note; real notes are found in and outside games'(env, page) {
      const tex = String.raw`\documentclass{article}
\usepackage{xcolor,todonotes}
\usepackage[operators]{cryptocode}
\author{Ada Lovelace}
\newcommand{\gproc}[2]{\fbox{\footnotesize\procedure[linenumbering]{#1}{#2}}}
\newcommand{\gbox}[2]{\colorbox{gray!10}{Game: \gproc{#1}{#2}}}
\newcommand{\gcom}[1]{\textcolor{gray}{[#1]}}
\newcommand{\ghead}[1]{\textcolor{blue}{Oracle: #1}}
\newcommand{\ada}[1]{\textcolor{red}{[Ada: #1]}}
\newcommand{\bob}[1]{\textcolor{green}{[Bob: #1]}}
\begin{document}
\section{Games}
Text before the games. \bob{say more here}

\begin{figure}
\gproc{$\mathsf{Enc}(m)$}{
  c \gets m \pccomment{a remark in the game} \\
  k \gets c \ada{is this right?} \\
  \todo{sample r} \pcreturn c }
\begin{pcvstack}
\ghead{Dec} \procedure{$\mathsf{Dec}(c)$}{ m \gets c \gcom{undo it} \\ \pcreturn m }
\end{pcvstack}
\caption{Two games.}
\end{figure}

\gbox{Three}{ x \gets 1 }

\todo{write the end}
\end{document}
`;
      env.write('main.tex', tex);
      await page.eval('load(true)'); await page.waitFor('ORDER.length > 4', 8000); await sleep(150);
      const want = 'ada,bob,todo,todo';
      eq(await page.eval(`CO.findNotes().map((n) => n.cmd.slice(1)).sort().join()`), want, 'the notes in the text');
      eq(await page.eval(`['gproc', 'gbox', 'gcom', 'ghead', 'ada', 'bob', 'todo'].map((n) => +SAY.isNote('\\\\' + n + '{x}')).join('')`), '0000111', 'what is not read aloud');
      await page.key('U', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.activeElement.dataset.id === 'venue'`, 8000);
      await page.eval(`(() => { const s = document.querySelector('#panel-submit select'); s.value = 'eurocrypt-2027'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await page.waitFor(`SUBMIT.res && !SUBMIT.busy && document.querySelector('#panel-submit .sub-find')`, 20000, 'the check');
      eq(await page.eval(`SUBMIT.res.findings.filter((f) => /^To do|^.\\w+ is in the text/.test(f.text)).map((f) => f.text.replace('To do: ', '')).sort().join('|')`), 'is this right?|sample r|say more here|write the end', 'what is left to do before a submission');
      eq(env.read('main.tex'), tex, 'the paper is as it was');
    },
  };
};
