// Tests of the faults that lost text or said something false (static/features/corefix.js
// and the repairs in app.js): each was seen by an author first.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

module.exports = ({ eq, has, hasNot, sleep }) => {
  const git = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  // the New paper dialog, filled in with real keys
  async function newPaper(env, page, name, cryptobib) {
    const parent = path.join(env.dir, 'papers');
    fs.mkdirSync(parent, { recursive: true });
    await page.eval(`openNewPaper()`);
    await page.waitFor(`!$('#newbox').hidden && $('#new-venue').options.length > 3`, 6000, 'the New paper dialog');
    await page.eval(`(() => { $('#new-parent').value = ${JSON.stringify(parent)}; document.querySelector('input[name=new-cb][value=${cryptobib}]').checked = true; $('#new-more').hidden = false; $('#new-name').focus(); })()`);
    await page.type(name);
    await page.key('Enter');
    await page.waitFor(`DOC && DOC.path && DOC.path.includes(${JSON.stringify(name)}) && $('#newbox').hidden && ORDER.length > 0`, 10000, 'the new paper open');
    return path.join(parent, name);
  }
  const toasts = `[...document.querySelectorAll('.toast')].map((t) => t.textContent).join('|')`;

  // a paper with the word and the symbol in every kind of place
  const RICH = String.raw`\documentclass{article}
\usepackage{amsmath,amsthm,algpseudocode}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}[theorem]{Lemma}
\title{The Oracle Bound}
\author{Ada Example}
\begin{document}
\maketitle
\section{The oracle and $q$}\label{sec:oracle}
An oracle answers $q$ queries, so $\frac{q(q-1)}{2^{n+1}}$ and $\mathcal{A} + A$ stay\footnote{The oracle is lazy, $q>0$.}.
A product $qx$ and $q x$ too. % oracle $q$
\begin{equation}\label{eq:q}
  \Pr[\mathsf{bad}] \leq q \cdot 2^{-n}
\end{equation}

\begin{lemma}[Bad oracle]\label{lem:oracle}
An adversary with $x^q$ power.
\end{lemma}

\begin{table}[t]
\caption{Costs of an oracle}\label{tab:oracle}
\begin{tabular}{l|c}
Oracle   & Cost \\ \hline
the oracle & $2q$ \\ % oracle
\end{tabular}
\end{table}

\begin{figure}[t]
\begin{algorithmic}[1]
\State ask the oracle for $x_q$
\If{$q = 0$} \State \Return $1$ \Comment{oracle} \EndIf
\end{algorithmic}
\caption{A game.}\label{fig:game}
\end{figure}

\begin{lstlisting}
oracle = 1
\end{lstlisting}
\end{document}
`;
  async function open(env, page, text, wait) {
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`$('#doc').innerText.includes(${JSON.stringify(wait)})`, 8000, 'the paper');
    await sleep(100);
  }
  async function replaceAll(page, q, r, key = 'Enter') {
    await page.key('h', { ctrl: true }); await sleep(80);
    await page.eval(`(() => { $('#find-q').select(); })()`); await page.type(q); await sleep(50);
    await page.eval(`(() => { $('#find-r').focus(); $('#find-r').select(); })()`); await page.type(r);
    await page.key(key, { ctrl: true }); await sleep(150);
    return page.eval(`[...document.querySelectorAll('.toast')].pop().textContent`);
  }

  const left = (page) => page.eval(`[...document.querySelectorAll('#find-left .left-head, #find-left .left-row, #find-left .left-rest')].map((r) => r.className === 'left-head' ? r.lastChild.data + ' |' : [...r.childNodes].map((n) => n.textContent.trim()).join(' ')).join(' ')`);

  return {
    async 'corefix: replacing a symbol changes it inside every formula, never the formula, its label or another symbol'(env, page) {
      await open(env, page, RICH, 'answers');
      const said = await replaceAll(page, '$q$', '$Q$');
      has(said, 'Replaced 11 occurrences', 'counted');
      has(await left(page), 'Beside another letter or digit: one word, or two symbols | Section 1 A product $qx$', 'qx is named');
      has(await left(page), 'In comments | Section 1', 'the comment too');
      await page.save();
      const want = RICH.replace('and $q$}', 'and $Q$}').replace('answers $q$', 'answers $Q$').replace('q(q-1)', 'Q(Q-1)').replace('$q>0$', '$Q>0$')
        .replace('$q x$', '$Q x$').replace('q \\cdot', 'Q \\cdot').replace('x^q', 'x^Q').replace('$2q$', '$2Q$').replace('x_q', 'x_Q').replace('$q = 0$', '$Q = 0$');
      eq(env.read('main.tex'), want, 'main.tex');
      await page.key('z', { ctrl: true }); await sleep(150);      // in the bar
      await page.save();
      eq(env.read('main.tex'), RICH, 'one Ctrl+Z takes all of it back');
      has(await replaceAll(page, '$A$', '$B$'), 'Replaced 1 occurrence', 'A, not \\mathcal{A}');
      await page.save();
      eq(env.read('main.tex'), RICH.replace('+ A$', '+ B$'), 'A only');
      // words for a symbol: only where the formula is nothing else
      const words = await replaceAll(page, '$q$', 'many');
      has(await left(page), 'In a longer formula: write the new text as $…$', 'the others are named');
      has(words, 'left as they were, listed in the bar', 'the message says so');
      await page.save();
      eq(env.read('main.tex'), RICH.replace('+ A$', '+ B$').replace('and $q$}', 'and many}').replace('answers $q$', 'answers many'), 'the formulas that are q');
    },
    async 'corefix: replacing a word covers the title, the names of theorems, footnotes, games and cells; the rest is named'(env, page) {
      await open(env, page, RICH, 'answers');
      const said = await replaceAll(page, 'oracle', 'box & co');
      has(said, '3 places left as they were', 'counted');
      const list = await left(page);
      has(list, 'In listings and verbatim text', 'the listing is named'); has(list, 'In comments', 'the comments too');
      has(list, '3 in labels, citations and commands', 'and how many are names');
      await page.save();
      const want = RICH.split('\n').map((l) => {
        if (/^oracle = 1/.test(l)) return l;
        const [, text, rest] = /^(.*?)((?<!\\)%.*|\\label\{.*)?$/.exec(l);
        return text.replace(/oracle/g, 'box \\& co').replace(/Oracle/g, 'Box \\& co') + (rest || '');
      }).join('\n');
      eq(env.read('main.tex'), want, 'main.tex');
      has(await page.eval(`$('#doc h1').textContent`), 'Box & co', 'the title on the page');
      await page.key('z', { ctrl: true }); await sleep(150);
      await page.save();
      eq(env.read('main.tex'), RICH, 'taken back');
    },
    async 'corefix: Replace goes through the title, a cell and the text one by one, and undo takes them back one by one'(env, page) {
      await open(env, page, RICH, 'answers');
      await page.eval(`scrollTo(0, 0)`); await sleep(80);
      await page.key('h', { ctrl: true }); await sleep(80);
      await page.eval(`$('#find-case').checked = true`);
      await page.type('Oracle');
      eq(await page.eval(`$('#find-count').textContent`), '1 of 2', 'the title and a cell');
      await page.eval(`$('#find-r').focus()`); await page.type('Oracle X');
      await page.key('Enter'); await sleep(150);
      eq(await page.eval(`$('#find-count').textContent`), '2 of 2', 'on to the cell, not to the new title');
      await page.key('Enter'); await sleep(150);
      await page.save();
      eq(env.read('main.tex'), RICH.replace('The Oracle Bound', 'The Oracle X Bound').replace('Oracle   &', 'Oracle X   &'), 'both');
      await page.key('z', { ctrl: true }); await sleep(150);
      await page.save();
      eq(env.read('main.tex'), RICH.replace('The Oracle Bound', 'The Oracle X Bound'), 'the cell back');
      await page.key('z', { ctrl: true }); await sleep(150);
      await page.save();
      eq(env.read('main.tex'), RICH, 'the title back');
    },
    async 'corefix: Enter twice after a displayed formula at the end of a theorem goes on after the theorem; what is typed, pasted or inserted there stays in place'(env, page) {
      const main = env.read('main.tex');
      const start = async (env2) => {
        env.write('main.tex', main.replace('\\begin{document}', '\\newtheorem{theorem}{Theorem}\n\\begin{document}').replace('A second paragraph', `\\begin{${env2}}\nA sentence with\n\\end{${env2}}\n\nA second paragraph`));
        await page.eval('load(true)');
        await page.waitFor(`$('#doc').innerText.includes('A sentence with')`, 8000, 'the paper');
        await page.select('A sentence with', 'end');
        await page.key('m', { ctrl: true, shift: true }); await sleep(150);
        await page.type('a=b'); await page.key('Enter', { ctrl: true }); await sleep(150);
        return env.read('main.tex');
      };
      const display = (t) => t.replace('A sentence with\n', 'A sentence with\n\\[\n  a=b\n\\]\n');
      for (const name of ['theorem', 'proof']) {
        const text = await start(name);
        await page.key('Enter'); await sleep(120);
        await page.key('Enter'); await sleep(120);
        await page.type('After it.');
        await page.save();
        eq(env.read('main.tex'), display(text).replace(`\\end{${name}}\n\n`, `\\end{${name}}\n\nAfter it.\n\n`), 'after the ' + name);
      }
      let text = await start('theorem');
      await page.key('Enter'); await sleep(120);
      await page.type('Inside it.');
      await page.save();
      eq(env.read('main.tex'), display(text).replace('\\]\n', '\\]\n\nInside it.\n'), 'one Enter: a paragraph in the theorem');
      text = await start('theorem');
      await page.paste('Pasted.');
      await page.save();
      eq(env.read('main.tex'), display(text).replace('\\]\n', '\\]\nPasted.\n'), 'pasted under the formula');
      text = await start('theorem');
      await page.key('m', { ctrl: true }); await sleep(150);
      await page.type('c'); await page.key('Enter'); await sleep(150);
      await page.save();
      eq(env.read('main.tex'), display(text).replace('\\]\n', '\\]\n$c$\n'), 'a formula under the formula');
      // not a fresh formula: the caret comes there by a key
      env.write('main.tex', display(text)); await page.eval('load(true)'); await sleep(300);
      await page.select('A sentence with', 'end');
      await page.key('ArrowRight'); await sleep(80);
      eq(await page.eval(`(commit(), editedFiles().length)`), 0, 'nothing is edited by going there');
      await page.type('Later.');
      await page.save();
      has(env.read('main.tex').replace(/\s+/g, ' '), '\\] Later. \\end{theorem}', 'typed under an old one');
      env.write('main.tex', display(text)); await page.eval('(forgetDocument(), load(false))'); await sleep(300);
      const at = await page.eval(`(() => { const r = [...document.querySelectorAll('#doc .display')].find((c) => c.dataset.src.includes('a=b')).getBoundingClientRect(); return { x: r.left + 90, y: r.bottom + 3 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      await sleep(60);
      await page.typeKeys('Clicked');
      await page.save();
      eq(env.read('main.tex'), display(text).replace('\\]\n', '\\]\nClicked\n'), 'typed where one clicks under it');
    },
    async 'corefix: a replacement made in the source view is undone and redone from the paper view, apart from what was typed around it'(env, page) {
      const main = env.read('main.tex');
      const text = () => page.eval(`(commit(), FILES['main.tex'].text)`);
      await page.key('e', { ctrl: true, alt: true });
      await page.waitFor(`SRC.on && $('#srcta').value.includes('Final words')`, 5000, 'the LaTeX view');
      await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf('Final words'); t.focus(); t.setSelectionRange(i, i); })()`);
      await page.typeKeys('One ');
      await page.key('h', { ctrl: true }); await sleep(80);
      await page.type('paper'); await page.eval(`$('#find-r').focus()`); await page.type('essay');
      await page.key('Enter', { ctrl: true }); await sleep(100);
      await page.key('Escape'); await sleep(80);
      await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf('One Final'); t.focus(); t.setSelectionRange(i, i); })()`);
      await page.typeKeys('Two ');
      await page.key('Escape');
      await page.waitFor(`!SRC.on`, 3000, 'back in the paper');
      const one = main.replace('Final words', 'One Final words'), all = one.replace(/paper/g, 'essay'), two = all.replace('One Final', 'Two One Final');
      eq(await text(), two, 'all three');
      const steps = [two, all, one, main];
      for (const want of steps.slice(1)) { await page.key('z', { ctrl: true }); await sleep(120); eq(await text(), want, 'undone'); }
      for (const want of steps.reverse().slice(1)) { await page.key('y', { ctrl: true }); await sleep(120); eq(await text(), want, 'redone'); }
      await page.save();
      eq(env.read('main.tex'), two, 'saved');
      // undone in the source view: nothing is left to undo in the paper
      await page.key('e', { ctrl: true, alt: true }); await page.waitFor(`SRC.on && $('#srcta').value.includes('Two One')`, 5000, 'the source again');
      await page.key('h', { ctrl: true }); await sleep(80);
      await page.eval(`$('#find-q').select()`); await page.type('essay'); await page.eval(`$('#find-r').select(); $('#find-r').focus()`); await page.type('paper');
      await page.key('Enter', { ctrl: true }); await sleep(80);
      await page.key('z', { ctrl: true }); await sleep(80);
      await page.key('Escape'); await sleep(60); await page.key('Escape');
      await page.waitFor(`!SRC.on`, 3000, 'back');
      eq(await text(), two, 'undone there');
      await page.key('z', { ctrl: true }); await sleep(120);
      eq(await text(), all, 'the step before is the one that is undone');
    },
    async 'corefix: a lemma made a theorem changes its \\begin and its \\end, over several paragraphs, and one undo takes it back'(env, page) {
      const text = RICH.replace('An adversary with $x^q$ power.\n', 'An adversary with $x^q$ power.\n\n\\begin{theorem}\nInner.\n\\end{theorem}\n\nIts last words.\n');
      await open(env, page, text, 'last words');
      const rename = async (find, from, to) => {
        await page.click(`js:[...document.querySelectorAll('#doc .envbegin')].find((c) => c.textContent.includes(${JSON.stringify(find)}))`);
        await page.waitFor(`!$('#drawer').hidden`, 3000, 'the drawer');
        await page.eval(`(() => { const t = $('#drawer-src'), i = t.value.indexOf(${JSON.stringify(from)}); t.setSelectionRange(i, i + ${from.length}); })()`);
        await page.type(to); await page.key('Enter'); await sleep(150);
      };
      await rename('Bad oracle', 'lemma', 'theorem');
      has(await page.pageText(), 'Theorem 1 (Bad oracle)', 'its name on the page');
      await page.save();
      eq(env.read('main.tex'), text.replace('\\begin{lemma}', '\\begin{theorem}').replace('\\end{lemma}', '\\end{theorem}'), 'both ends');
      await page.key('z', { ctrl: true }); await sleep(150);
      await page.save();
      eq(env.read('main.tex'), text, 'undone');
      await rename('Bad oracle', 'lemma', 'claim');
      has(await page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.textContent).join()`), 'no \\newtheorem{claim}', 'an unknown kind is said');
      await page.save();
      eq(env.read('main.tex'), text.replace('\\begin{lemma}', '\\begin{claim}').replace('\\end{lemma}', '\\end{claim}'), 'both ends all the same');
    },
    async 'corefix: Open never shows the list of the last time, whose numbers would open other papers'(env, page) {
      await page.key('o', { ctrl: true });
      await page.waitFor(`document.querySelector('#open-recent .open-paper')`, 4000, 'the list');
      await page.key('Escape');
      await page.waitFor(`$('#openbox').hidden`, 2000, 'closed');
      await page.eval(`(() => { const f = window.fetch; window.fetch = (u, o) => (u === '/api/recent' ? new Promise((r) => setTimeout(r, 500)).then(() => f(u, o)) : f(u, o)); })()`);
      await page.key('o', { ctrl: true });
      eq(await page.eval(`!$('#openbox').hidden && document.querySelectorAll('#open-recent .open-paper').length`), 0, 'no old list while the new one is fetched');
      await page.waitFor(`document.querySelector('#open-recent .open-paper')`, 4000, 'the new list');
    },
    async 'corefix: the source view keeps the line ends of a file, \r\n or mixed'(env, page) {
      const body = env.read('sections/body.tex'), main = env.read('main.tex');
      const crlf = main.replace(/\n/g, '\r\n'), mixed = body.split('\n').map((l, i, a) => (i === a.length - 1 ? l : l + (i % 3 ? '\r\n' : '\n'))).join('');
      env.write('main.tex', crlf); env.write('sections/body.tex', mixed);
      await page.eval(`location.reload()`); await sleep(300);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && FILES['main.tex'].text.includes('\\r')`, 9000, 'the page');
      const text = (n) => page.eval(`(commit(), FILES[${JSON.stringify(n)}].text)`);
      for (const [name, was, word] of [['main.tex', crlf, 'Final words'], ['sections/body.tex', mixed, null]]) {
        await page.eval(`toggleSource()`); await page.waitFor(`SRC.on`, 3000, 'the source');
        await page.eval(`openSourceFile(${JSON.stringify(name)})`); await sleep(120);
        eq(await page.eval(`$('#srcstate').textContent`), '', 'not edited');
        await page.eval(`toggleSource()`); await page.waitFor(`!SRC.on`, 3000, 'the paper');
        eq(await text(name), was, name + ' only looked at');
      }
      await page.eval(`toggleSource()`); await page.waitFor(`SRC.on`, 3000, 'the source');
      const type = async (name, at, keys) => {
        await page.eval(`openSourceFile(${JSON.stringify(name)})`); await sleep(120);
        await page.eval(`(() => { const t = $('#srcta'); t.focus(); t.setSelectionRange(${at}, ${at}); })()`);
        for (const k of keys) await page.key(k);
        await sleep(100);
      };
      await type('main.tex', main.indexOf('Final words'), ['N', 'o', 'w', 'Enter']);
      const line = body.split('\n')[1];
      await type('sections/body.tex', body.indexOf(line) + line.length, ['X']);
      await page.save();
      eq(env.read('main.tex'), crlf.replace('Final words', 'Now\r\nFinal words'), 'a line more');
      eq(env.read('sections/body.tex'), mixed.replace(line, () => line + 'X'), 'a letter more, every line end as it was');
    },
    async 'corefix: a new paper opens while cryptobib is fetched; what cannot be fetched is said, and tried again'(env, page) {
      // nothing at PE_CRYPTOBIB_URL yet: as without a network
      const dir = await newPaper(env, page, 'offline', 'submodule');
      eq(fs.readFileSync(path.join(dir, 'cryptobib', 'crypto.bib'), 'utf8'), '% stand-in, until cryptobib is fetched (submodule)\n', 'an empty file in its place');
      const main = fs.readFileSync(path.join(dir, 'main.tex'), 'utf8');
      has(main, '\\bibliography{cryptobib/abbrev3,cryptobib/crypto,references}', 'named from the start');
      await page.waitFor(`!$('#banner').hidden && $('#banner').textContent.includes('cryptobib could not be fetched')`, 10000, 'the failure said');
      // the network is back
      const cb = path.join(env.dir, 'cryptobib-src');
      fs.mkdirSync(cb);
      fs.writeFileSync(path.join(cb, 'abbrev3.bib'), '@string{ec = "EUROCRYPT"}\n');
      fs.writeFileSync(path.join(cb, 'crypto.bib'), '@misc{EC:Test, author = {A}, title = {T}, year = {2020}}\n');
      git(['init', '-q'], cb); git(['add', '.'], cb); git(['commit', '-qm', 'bib'], cb);
      await page.click(`js:[...$('#banner').querySelectorAll('button')].find((b) => b.textContent === 'Try again')`);
      await page.waitFor(`${toasts}.includes('cryptobib is here')`, 15000, 'cryptobib to arrive');
      has(fs.readFileSync(path.join(dir, 'cryptobib', 'crypto.bib'), 'utf8'), 'EC:Test', 'the real one');
      has(fs.readFileSync(path.join(dir, '.gitmodules'), 'utf8'), 'path = cryptobib', 'a submodule');
      has(git(['status', '--short'], dir).toString(), 'A  cryptobib', 'staged');
      eq(fs.readFileSync(path.join(dir, 'main.tex'), 'utf8'), main, 'main.tex as it was made');
      eq(await page.eval(`fetch('/api/bib?q=EC:Test').then((r) => r.text())`).then((t) => t.includes('EC:Test')), true, 'Cite finds it');
    },

    async 'corefix: a heading made from selected words keeps them, in the main file and in a section file'(env, page) {
      const main = env.read('main.tex'), body = env.read('sections/body.tex');
      await page.select('paragraph about');
      await page.key('1', { ctrl: true, alt: true });
      await sleep(150);
      await page.type(' X');          // the cursor is at the end of the title
      await page.save();
      eq(env.read('main.tex'), main.replace('A second paragraph about encryption', 'A second\n\n\\section{paragraph about X}\n\nencryption'), 'main.tex');
      await page.select('formula');
      await page.key('2', { ctrl: true, alt: true });
      await sleep(150);
      await page.save();
      eq(env.read('sections/body.tex'), body.replace('with a formula $', 'with a\n\n\\subsection{formula}\n\n$'), 'a section file');
      for (let i = 0; i < 4; i++) { await page.key('z', { ctrl: true }); await sleep(80); }
      await page.save();
      eq(env.read('main.tex') + env.read('sections/body.tex'), main + body, 'undone');
    },
    async 'corefix: a section made from selected words with a formula, in a section file, gets a file of its own'(env, page) {
      await page.eval(`(() => { const e = ORDER.find((s) => s.src.startsWith('Body text')).edit; e.focus(); const w = document.createTreeWalker(e, 4); const t = w.nextNode(); const r = document.createRange(); r.setStart(t, 10); r.setEnd(e.querySelector('.math').parentNode, [...e.childNodes].indexOf(e.querySelector('.math')) + 1); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
      await page.key('1', { ctrl: true, alt: true });
      await sleep(250);
      await page.save();
      const files = fs.readdirSync(path.join(env.paper, 'sections')).map((n) => env.read('sections/' + n)).join('');
      has(files, '\\section{with a formula $\\Adv$}', 'the title');
      has(files, 'and more words.', 'the text under it');
      has(files, 'Body text', 'the text above it');
    },
    async 'corefix: a display made from selected words holds them; cancelled, they are back; an impossible heading loses nothing'(env, page) {
      const main = env.read('main.tex');
      await page.select('encryption');
      await page.key('m', { ctrl: true, shift: true });
      await page.waitFor(`!$('#drawer').hidden`);
      eq(await page.eval(`$('#drawer-src').value`), 'encryption', 'the words in the formula');
      await page.key('Escape'); await sleep(100);
      await page.save();
      eq(env.read('main.tex'), main, 'cancelled');
      await page.eval(`(() => { const a = ORDER.find((s) => s.src.startsWith('A second')).edit, b = ORDER.find((s) => s.src.startsWith('Other papers')).edit; a.focus(); getSelection().setBaseAndExtent(a.firstChild, 3, b.firstChild, 4); })()`);
      await page.key('1', { ctrl: true, alt: true });
      await sleep(150);
      await page.save();
      eq(env.read('main.tex'), main, 'nothing changed over two paragraphs');
    },
  };
};
