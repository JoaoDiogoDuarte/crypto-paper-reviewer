// Tests of the panel EasyCrypt, on a small development written here.  Those of
// the checking run the real easycrypt and are left out where there is none.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const HAS = (() => { try { execFileSync('easycrypt', ['config'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();

const BASE = `require import AllCore.

(* The key length. *)
op klen : { int | 0 < klen } as gt0_klen.

op cost (q : int) : int = q * klen.

axiom cost_bound (q : int) : cost q <= 100.

lemma helper (q : int) : cost q = q * klen.
proof. by rewrite /cost. qed.

lemma gap : klen <= 100.
proof. admit. qed.
`;
const SCHEME = `require import AllCore Base.

(* the game (* of nested comments: lemma no : false. *) *)
module type Adv = { proc guess() : bool }.

module Game0 (A : Adv) = {
  proc main() : bool = {
    var b : bool;
    b <@ A.guess();
    return b;
  }
}.

(*> correct *)
lemma correctness (q : int) : cost q = q * klen.
proof. exact helper. qed.
(*< correct *)

lemma key_bound : klen <= 100.
proof. exact gap. qed.

(* thm:main *)
lemma final (q : int) : cost q <= 100 /\\ cost q = q * klen.
proof. by split; [apply cost_bound | apply correctness]. qed.
`;
const TEX = String.raw`\documentclass{article}
\usepackage{amsmath,amsthm,listings,algpseudocode}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}[theorem]{Lemma}
\newtheorem{definition}[theorem]{Definition}
\newtheorem{remark}[theorem]{Remark}
\lstset{basicstyle=\ttfamily}
\newcommand{\ecsnippet}[2]{\lstinputlisting[rangeprefix=(*,rangebeginprefix=(*>\ ,rangeendprefix=(*<\ ,rangesuffix=\ *),includerangemarker=false,linerange=#2-#2]{#1}}
\begin{document}
\section{Results}
We begin with the scheme.

\begin{lemma}[Correctness]\label{lem:correctness}
For every $q$ the cost of $q$ keys is $q \cdot k$.
\end{lemma}

\begin{remark}
This is easy.
\end{remark}

\begin{theorem}\label{thm:main}
For every $q$ the cost is at most $100$.
\end{theorem}

% \begin{theorem} not there \end{theorem}
\begin{lemma}
The key has at most $100$ bits.
\end{lemma}

\begin{figure}
\begin{algorithmic}
\State $b \gets A()$
\State \Return $b$
\end{algorithmic}
\caption{The guessing game.}\label{fig:game}
\end{figure}

The code follows.

\ecsnippet{ec/Scheme.ec}{correct}

The end of the paper.
\end{document}
`;

module.exports = ({ eq, has, hasNot, sleep }) => {
  const LINKS = 'easycrypt-links.json';
  async function start(env, page, { tex = TEX, files = { 'ec/Base.ec': BASE, 'ec/Scheme.ec': SCHEME }, open = true } = {}) {
    env.write('main.tex', tex);
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes('The end of the paper'))`, 8000, 'the paper');
    await sleep(150);
    if (open) await panel(page);
  }
  async function panel(page) {
    await page.key('E', { ctrl: true, alt: true, shift: true });
    await ready(page);
  }
  const ready = async (page) => { await page.waitFor(`EC.data && !EC.busy && document.querySelector('#panel-easycrypt .ec-views')`, 8000, 'the .ec files'); await sleep(60); };
  const btn = (text) => `js:[...document.querySelectorAll('#panel-easycrypt button')].find((b) => b.textContent === ${JSON.stringify(text)})`;
  // (the buttons below a statement are there once it has been read)
  const press = async (page, sel) => { await page.waitFor(`!document.querySelector('#panel-easycrypt .ec-waits')`, 8000, 'the statement'); await page.click(sel); };
  const row = (name) => `js:[...document.querySelectorAll('.ec-row')].find((b) => b.textContent.includes(${JSON.stringify(name)}))`;
  const text = (page) => page.eval(`document.querySelector('#panel-easycrypt').textContent`);
  const links = (env) => JSON.parse(env.read(LINKS));
  const linkTo = (page, key, file, name) => page.eval(`fetch('/api/easycrypt/link', { method: 'POST', headers: { 'X-Token': TOKEN }, body: JSON.stringify({ claim: EC.claims.find((c) => c.key === ${JSON.stringify(key)}), claims: EC.claims, file: ${JSON.stringify(file)}, name: ${JSON.stringify(name)} }) }).then((r) => r.status)`);
  const again = async (page) => { await page.eval('refresh_ec()'.replace('refresh_ec()', `(closePanel(), openPanel('easycrypt'))`)); await sleep(50); await ready(page); };
  const claim = (page, key) => page.eval(`(() => { const c = EC.claims.find((x) => x.key === ${JSON.stringify(key)}); return c && c.link; })()`);
  const known = async (page, key) => (await claim(page, key)).parts[0].known.join(' ');
  const idle = (page) => page.waitFor(`EC.run && !EC.starting && !EC.run.on && !EC.poll && !EC.busy`, 60000, 'the end of the check');

  const tests = {
    async 'easycrypt: claims are found, one is linked by keys, and its mark opens it'(env, page) {
      await start(env, page);
      eq(await page.eval(`[...document.querySelectorAll('.ec-row')].map((b) => b.querySelector('.ec-what span').textContent).join('|')`),
        'Lemma 1 (Correctness)|Theorem 3|Lemma 4|Figure 1 (The guessing game)', 'the claims, without the remark and the comment');
      eq(await page.eval(`document.activeElement.className`), 'ec-row', 'the first claim has the keyboard');
      await page.key('ArrowDown'); await page.key('Enter');
      await page.waitFor(`document.querySelector('.ec-detail .ec-code')`, 5000, 'the suggested statement');
      const t = await text(page);
      has(t, 'the comment above it names thm:main', 'why it is suggested');
      has(await page.eval(`document.querySelector('.ec-detail .ec-code').textContent`), 'lemma final (q : int)', 'the statement');
      hasNot(await page.eval(`document.querySelector('.ec-detail .ec-code').textContent`), 'proof', 'without the proof');
      eq(fs.existsSync(path.join(env.paper, LINKS)), false, 'nothing is kept before the user confirms');
      await press(page, btn('Link'));
      await page.waitFor(`document.querySelector('.ec-mark')`, 5000, 'the mark');
      const l = links(env).links;
      eq(l.length + ' ' + l[0].paper.label + ' ' + l[0].ec[0].file + ' ' + l[0].ec[0].name, '1 thm:main Scheme.ec final', 'the file in the folder of the paper');
      eq(await page.eval(`document.querySelector('.ec-mark').closest('.seg').textContent.includes('cost is at most')`), true, 'beside its statement');
      has(await text(page), 'Scheme.ec has not been checked from here.', 'what is known');
      eq(env.read('main.tex'), TEX, 'the paper');
      await page.key('Escape');
      await page.click('.ec-mark');
      await page.waitFor(`document.querySelector('.ec-detail .ec-code')`, 5000, 'the formal statement');
      eq(await page.eval(`document.querySelector('.ec-row[aria-expanded=true]').dataset.key`), 'thm:main', 'a click on the mark opens it');
      eq(await page.eval(`$('#dirty') ? $('#save').classList.contains('has-changes') : false`), false, 'no edit');
    },
    async 'easycrypt: a mark is not in the text: typing beside it, saving, copying'(env, page) {
      await start(env, page);
      await linkTo(page, 'thm:main', 'Scheme.ec', 'final');
      await again(page); await page.key('Escape');
      await page.select('at most', 'end', 0);
      await page.typeKeys(' about');
      await page.waitFor(`$('#save').classList.contains('has-changes')`, 8000, 'the edit');
      await page.key('s', { ctrl: true });
      await page.waitFor(`!$('#save').classList.contains('has-changes')`, 8000, 'the save');
      eq(env.read('main.tex'), TEX.replace('is at most $', 'is at most about $'), 'only this word');
      await again(page);
      eq((await claim(page, 'thm:main')).rewritten, true, 'the statement in the paper changed');
      await page.click(row('Theorem 3'));
      await press(page, btn('It does'));
      await page.waitFor(`!EC.claims.find((c) => c.key === 'thm:main').link.rewritten`, 5000, 'confirmed again');
      has(links(env).links[0].paper.text, 'at most about', 'the new text is kept');
    },
    async 'easycrypt: axiom, admit, an admit in a lemma it uses, a definition'(env, page) {
      await start(env, page);
      const see = async (name, state, piece, file = 'Base.ec') => {
        await linkTo(page, 'lem:correctness', file, name); await again(page);
        const l = await claim(page, 'lem:correctness'), p = l.parts[l.parts.length - 1];
        eq(p.state, state, name); has(p.known.join(' '), piece, name);
      };
      await see('cost_bound', 'axiom', 'nothing proves it');
      await see('gt0_klen', 'axiom', 'nothing proves it');
      await see('gap', 'admitted', 'Its proof uses admit.');
      await see('key_bound', 'admitted', 'Its proof uses `gap` (Base.ec, line 13), admitted.', 'Scheme.ec');
      await see('correctness', 'unchecked', 'not named by its proof: `gap`', 'Scheme.ec');
      await see('final', 'unchecked', 'Axioms that its proofs name: `cost_bound` (Base.ec, line 8).', 'Scheme.ec');
      await see('Game0', 'defined', 'nothing to prove', 'Scheme.ec');
      await see('klen', 'declared', 'no definition');
    },
    async 'easycrypt: a changed statement, a changed definition and a lemma that is gone'(env, page) {
      await start(env, page);
      await linkTo(page, 'thm:main', 'Scheme.ec', 'final');
      env.write('ec/Scheme.ec', SCHEME.replace('exact helper', 'by rewrite helper').replace('(* thm:main *)', '(* thm:main, the bound *)'));
      await again(page);
      eq((await claim(page, 'thm:main')).parts[0].changed, null, 'a proof and a comment are no change');
      env.write('ec/Base.ec', BASE.replace('q * klen.\n\naxiom', 'q * klen + 1.\n\naxiom'));
      await again(page);
      let c = (await claim(page, 'thm:main')).parts[0].changed;
      eq(JSON.stringify(c), JSON.stringify({ was: null, defs: [{ name: 'cost', file: 'Base.ec', how: 'changed' }] }), 'the definition of cost');
      env.write('ec/Scheme.ec', SCHEME.replace('cost q <= 100 /', 'cost q <= 200 /'));
      await again(page);
      await page.click(row('Theorem 3'));
      await page.waitFor(`document.querySelector('.ec-code .d-ins')`, 5000, 'the difference');
      eq(await page.eval(`document.querySelector('.ec-code .d-del').textContent + '>' + document.querySelector('.ec-code .d-ins').textContent`), '100>200', 'old and new');
      eq(await page.eval(`document.querySelector('.ec-mark').dataset.mark`), '≠', 'the mark says so');
      await press(page, btn('Confirm as it is now'));
      await page.waitFor(`!EC.claims.find((c) => c.key === 'thm:main').link.parts[0].changed`, 5000, 'confirmed');
      env.write('ec/Scheme.ec', SCHEME.replace('lemma final', 'lemma final_bound'));
      env.write('ec/Other.ec', 'require import AllCore.\nlemma final : true.\nproof. trivial. qed.\n');
      await again(page);
      eq((await claim(page, 'thm:main')).state, 'missing', 'gone');
      await press(page, btn('Link final in Other.ec'));
      await page.waitFor(`EC.claims.find((c) => c.key === 'thm:main').link.state === 'unchecked'`, 5000, 'linked to the other file');
      eq(links(env).links[0].ec.length, 1, 'in place of the old one');
    },
    async 'easycrypt: choosing by name, two counterparts, none, removing'(env, page) {
      await start(env, page);
      await page.click(row('Figure')); await press(page, btn('Choose…'));
      await page.waitFor(`document.querySelectorAll('.ec-choice').length > 5`, 5000, 'the list');
      eq(await page.eval(`document.activeElement.placeholder`), 'Name, file or kind', 'ready to type');
      await page.type('game0');
      eq(await page.eval(`[...document.querySelectorAll('.ec-choice code')].map((x) => x.textContent).join()`), 'Game0', 'found');
      await page.key('Enter');
      await page.waitFor(`document.querySelectorAll('.ec-part').length === 1`, 5000, 'linked');
      await press(page, btn('Add another…'));
      await page.waitFor(`document.querySelectorAll('.ec-choice').length > 5`, 5000, 'the list');
      await page.type('adv module'); await page.key('Enter');
      await page.waitFor(`document.querySelectorAll('.ec-part').length === 2`, 5000, 'a second one');
      eq(links(env).links[0].ec.map((e) => e.name).join(), 'Game0,Adv', 'both kept');
      await press(page, btn('Remove'));
      await page.waitFor(`document.querySelectorAll('.ec-part').length === 1`, 5000, 'one left');
      await page.click(row('Lemma 4')); await press(page, btn('No counterpart'));
      await page.waitFor(`EC.claims.find((c) => c.head === 'Lemma 4').link`, 5000, 'said');
      has(await text(page), 'No formal counterpart', 'shown');
    },
    async 'easycrypt: every part is a command: the claim at the cursor, the views, the table, the folder'(env, page) {
      await start(env, page, { open: false });
      const run = async (id) => { await page.eval(`ACTION_DEFS.find((a) => a[0] === 'easycrypt-${id}')[4]()`); await ready(page); await sleep(80); };
      await page.select('cost is at most', 'end');
      await run('here');
      eq(await page.eval(`document.querySelector('.ec-row[aria-expanded=true]').dataset.key`), 'thm:main', 'the claim with the cursor');
      await run('listings');
      eq(await page.eval(`document.activeElement.textContent`), 'Listings', 'the listings');
      await run('unlinked');
      eq(await page.eval(`document.activeElement.dataset.key`), 'main.tex claim 1', 'the next claim');
      await run('folder');
      await page.waitFor(`document.activeElement.getAttribute('aria-label') === 'The folder of the .ec files'`, 5000, 'the folder');
      await page.key('Escape'); await page.key('Escape');
      await page.select('We begin with', 'end');
      await run('insert');
      await page.waitFor(`ORDER.some((s) => s.src.includes('tab:easycrypt'))`, 5000, 'the table');
      eq(env.read('main.tex'), TEX, 'not written before a save');
    },
    async 'easycrypt: a link without a label follows its claim, and a deleted claim is told'(env, page) {
      await start(env, page);
      const key = await page.eval(`EC.claims.find((c) => c.head === 'Lemma 4').key`);
      await linkTo(page, key, 'Scheme.ec', 'key_bound');
      const one = '\\begin{lemma}\nThe key has at most $100$ bits.\n\\end{lemma}\n';
      env.write('main.tex', TEX.replace(one, '\\begin{lemma}\nNew and different words here.\n\\end{lemma}\n\n' + one.replace('at most', 'no more than')));
      await page.eval('load(true)'); await sleep(300); await again(page);
      eq(await page.eval(`EC.claims.filter((c) => c.link).map((c) => c.text).join('|')`), 'The key has no more than $100$ bits.', 'the same claim');
      env.write('main.tex', TEX.replace(one, ''));
      await page.eval('load(true)'); await sleep(300); await again(page);
      has(await text(page), 'Links whose claim is not in the paper any more', 'told');
      await page.click('.ec-lost button');
      await page.waitFor(`!document.querySelector('.ec-lost')`, 5000, 'removed');
      eq(fs.readFileSync(path.join(env.paper, LINKS), 'utf8').includes('key_bound'), false, 'gone from the file');
    },
    async 'easycrypt: listings that miss their file, mark or lines, and new numbers with undo'(env, page) {
      const lst = (o, f = 'ec/Scheme.ec') => `\\lstinputlisting[${o}]{${f}}`;
      const tex = TEX.replace('The end of the paper.', ['\\ecsnippet{ec/Scheme.ec}{corect}', '\\ecsnippet{ec/Gone.ec}{x}', lst('linerange={10-900}'), lst('linerange={15-16}'), lst('firstline=8,lastline=20'), 'The end of the paper.'].join('\n\n'));
      await start(env, page, { tex });
      await page.click(`js:[...document.querySelectorAll('.ec-views button')][1]`);
      const all = await page.eval(`JSON.stringify(EC.data.listings.map((l) => l.problems))`);
      const [ok, mark, gone, long, right, cut] = JSON.parse(all);
      eq(ok.length, 0, 'the right one');
      has(mark.join(), 'no line with the mark (*> corect *). Marks with a similar name: correct.', 'the mark'); has(gone.join(), 'ec/Gone.ec is not there', 'the file');
      has(long.join(), 'asks for lines 10 to 900', 'the lines'); eq(right.length, 0, 'whole declarations'); has(cut.join(), 'inside `Game0`', 'cut');
      const redraws = await page.eval(`new Promise((ok) => { let n = 0; const o = new MutationObserver(() => n++); setTimeout(() => { o.observe(document.querySelector('.ec-listing').parentElement, { childList: true }); setTimeout(() => { o.disconnect(); ok(n); }, 1500); }, 1000); })`);
      eq(redraws, 0, 'the list stands still');
      await page.click(`js:[...[...document.querySelectorAll('.ec-listing')].find((x) => x.textContent.includes('lines 15 to 16')).querySelectorAll('button')].find((x) => x.textContent === 'These lines are right')`);
      await page.waitFor(`EC.data.listings.some((l) => l.kept) && !EC.busy`, 5000, 'remembered');
      env.write('ec/Scheme.ec', SCHEME.replace('(* the game', 'op more : int.\n\n(* the game'));
      await again(page);
      await press(page, btn('Use lines 17 to 18'));
      await page.waitFor(`ORDER.some((s) => s.src.includes('linerange={17-18}')) && !EC.busy`, 5000, 'new numbers');
      eq(env.read('main.tex'), tex, 'nothing is written before a save');
      await page.key('Escape');
      await page.select('We begin', 'end'); await page.key('z', { ctrl: true });
      await page.waitFor(`ORDER.some((s) => s.src.includes('linerange={15-16}'))`, 5000, 'Ctrl+Z takes it back');
      await page.key('y', { ctrl: true });
      await page.waitFor(`ORDER.some((s) => s.src.includes('linerange={17-18}'))`, 5000, 'and again');
      await page.key('s', { ctrl: true });
      await page.waitFor(`!$('#save').classList.contains('has-changes')`, 8000, 'the save');
      eq(env.read('main.tex'), tex.replace('linerange={15-16}', 'linerange={17-18}'), 'only the numbers');
    },
    async 'easycrypt: the table of coverage goes into the paper, and Ctrl+Z takes it back'(env, page) {
      await start(env, page);
      await linkTo(page, 'thm:main', 'Scheme.ec', 'final'); await linkTo(page, 'lem:correctness', 'Base.ec', 'cost_bound');
      await again(page); await page.key('Escape');
      await page.select('We begin with', 'end');
      await panel(page);
      await page.click(`js:[...document.querySelectorAll('.ec-views button')][2]`);
      has(await text(page), '2 of 4 claims have a formal counterpart', 'the count');
      await press(page, btn('Insert in the paper'));
      await page.waitFor(`ORDER.some((s) => s.src.includes('tab:easycrypt'))`, 5000, 'the table');
      eq(env.read('main.tex'), TEX, 'not written yet');
      eq(await page.eval(`[...document.querySelectorAll('.ec-mark')].map((m) => m.closest('.seg').seg.src.includes('thm:main') || m.closest('.seg').seg.src.includes('lem:correctness')).join()`), 'true,true', 'the signs stay beside their claims');
      await page.key('Escape'); await page.key('s', { ctrl: true });
      await page.waitFor(`!$('#save').classList.contains('has-changes')`, 8000, 'the save');
      const got = env.read('main.tex'), a = got.indexOf('\\begin{table}'), b = got.indexOf('\\end{table}') + 11;
      has(got, 'Theorem~\\ref{thm:main} & \\texttt{final} & \\texttt{Scheme.ec} & Not checked \\\\', 'a row');
      has(got, 'Lemma~\\ref{lem:correctness} & \\texttt{cost\\_bound} & \\texttt{Base.ec} & Axiom \\\\', 'another');
      eq(got.slice(0, a).trimEnd() + '\n\n' + got.slice(b).trimStart(), TEX, 'the rest of the paper');
      await page.select('We begin with', 'end'); await page.key('z', { ctrl: true });
      await page.waitFor(`!ORDER.some((s) => s.src.includes('tab:easycrypt'))`, 5000, 'taken back');
    },
    async 'easycrypt: no .ec files, a folder outside the project, and no token'(env, page) {
      await start(env, page, { files: {} });
      has(await text(page), 'No .ec files in the project of this paper.', 'said');
      const ask = (p, body, token = true) => page.eval(`fetch('/api/easycrypt${p}', { method: 'POST', headers: ${token} ? { 'X-Token': TOKEN } : {}, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
      eq(await ask('/folder', { folder: '../../../..' }), 400, 'outside');
      eq(await ask('/check', { files: ['/etc/passwd'] }), 400, 'no such file');
      eq(await ask('/check', { files: ['x'] }, false), 403, 'no token');
      eq(await ask('/item', { file: '../../x.ec', name: 'x' }), 404, 'only files that were found');
      eq(fs.existsSync(path.join(env.paper, LINKS)), false, 'no file is made');
    },
  };
  if (HAS) Object.assign(tests, {
    async 'easycrypt: a check: one file, then those it uses, what each means, and a later change'(env, page) {
      const base = BASE.replace(/\nlemma gap[^]*$/, ''), scheme = SCHEME.replace(/lemma key_bound[^]*?qed\.\n/, '');
      await start(env, page, { files: { 'ec/Base.ec': base, 'ec/Scheme.ec': scheme } });
      await linkTo(page, 'thm:main', 'Scheme.ec', 'final'); await again(page);
      await page.click(row('Theorem 3'));
      await press(page, btn('Check Scheme.ec')); await idle(page);
      eq((await claim(page, 'thm:main')).state, 'partly', 'only its own file');
      has(await known(page, 'thm:main'), 'EasyCrypt does not replay the files that Scheme.ec loads. 1 of 1', 'said');
      await press(page, btn('Check it and the files it uses')); await idle(page);
      eq((await claim(page, 'thm:main')).state, 'proved', 'both: ' + await known(page, 'thm:main'));
      const rec = JSON.parse(fs.readFileSync(path.join(env.state, 'easycrypt-checks.json'), 'utf8'));
      eq(rec['ec/Scheme.ec'].axioms.map((a) => a.name).join(), 'Base.cost_bound,Base.gt0_klen', "EasyCrypt's own list of axioms");
      eq(fs.readdirSync(path.join(env.paper, 'ec')).join(), 'Base.ec,Scheme.ec', 'nothing is left beside the files');
      eq(env.read('ec/Scheme.ec'), scheme, 'the .ec file');
      env.write('ec/Base.ec', base.replace('by rewrite /cost', 'by rewrite /cost //')); await again(page);
      eq((await claim(page, 'thm:main')).state, 'unchecked', 'a file it uses changed');
      has(await known(page, 'thm:main'), 'which it uses, changed since', 'said');
    },
    async 'easycrypt: no button moves under the mouse while the panel reads and checks'(env, page) {
      const base = BASE.replace(/\nlemma gap[^]*$/, ''), scheme = SCHEME.replace(/lemma key_bound[^]*?qed\.\n/, '');
      await start(env, page, { files: { 'ec/Base.ec': base, 'ec/Scheme.ec': scheme } });
      await linkTo(page, 'thm:main', 'Scheme.ec', 'final'); await again(page);
      // a slow server, and at every frame: where Check stands, and whether it can be clicked
      await page.eval(`(() => { const f = window.fetch; window.fetch = (...x) => /easycrypt/.test(String(x[0])) ? new Promise((r) => setTimeout(r, 250)).then(() => f(...x)) : f(...x);
        window.STOOD = []; const look = () => { const b = ${btn('Check Scheme.ec').slice(3)}; if (b && getComputedStyle(b).visibility === 'visible') { const y = Math.round(b.getBoundingClientRect().top + EC.box.scrollTop); if (STOOD[STOOD.length - 1] !== y) STOOD.push(y); } requestAnimationFrame(look); }; look(); })()`);
      await page.click(row('Theorem 3'));
      await press(page, btn('Check Scheme.ec')); await idle(page); await sleep(400);
      eq(await page.eval('STOOD.length'), 1, 'Check stood still: ' + await page.eval('STOOD.join()'));
      eq((await claim(page, 'thm:main')).parts.length, 1, 'still linked');
    },
    async 'easycrypt: a check that fails, and files that end before everything is proved'(env, page) {
      const bad = SCHEME.replace('by split; [apply cost_bound | apply correctness]', 'trivial');
      const half = 'require import AllCore.\nabstract theory T.\n  op n : int.\n  axiom n_pos : 0 < n.\n  lemma n_ge : 0 <= n.\n  proof. exact (ltzW _ _ n_pos). qed.\nend T.\n\nlemma fine : true.\nproof. trivial. qed.\n\nclone T as T1 with op n <- 0\n  proof *.\n';
      await start(env, page, { files: { 'ec/Base.ec': BASE, 'ec/Scheme.ec': bad, 'ec/Half.ec': half } });
      await linkTo(page, 'thm:main', 'Scheme.ec', 'final'); await linkTo(page, 'lem:correctness', 'Scheme.ec', 'correctness'); await linkTo(page, 'fig:game', 'Half.ec', 'fine');
      await again(page);
      await press(page, btn('Check all')); await idle(page);
      eq((await claim(page, 'thm:main')).state, 'failed', 'its proof is wrong');
      has(await known(page, 'thm:main'), 'failed at line 24', 'where');
      has(await known(page, 'lem:correctness'), 'stands before that line and was replayed', 'a lemma before it');
      // an admit nearby that nothing reaches is told, and no more; a hint may use it
      env.write('ec/Scheme.ec', SCHEME); await again(page); await press(page, btn('Check all')); await idle(page);
      eq((await claim(page, 'thm:main')).state, 'proved', 'its proof does not reach the admit');
      has(await known(page, 'thm:main'), 'not named by its proof: `gap`', 'told all the same');
      env.write('ec/Scheme.ec', SCHEME.replace('(*> correct', 'hint exact : gap.\n\n(*> correct')); await again(page); await press(page, btn('Check all')); await idle(page);
      eq((await claim(page, 'thm:main')).state, 'partly', 'a hint may use it');
      eq((await claim(page, 'fig:game')).state, 'partly', 'the silent end: ' + await known(page, 'fig:game'));
      has(await known(page, 'fig:game'), 'the file ends before something is proved', 'said');
    },
    async 'easycrypt: a check is stopped'(env, page) {
      const slow = 'require import AllCore.\n' + Array.from({ length: 6000 }, (_, i) => `lemma l${i} (a b : int) : a = b \\/ a <> b.\nproof. by case: (a = b). qed.\n`).join('');
      await start(env, page, { files: { 'ec/Slow.ec': slow } });
      await linkTo(page, 'thm:main', 'Slow.ec', 'l5'); await again(page);
      await page.click(row('Theorem 3')); await press(page, btn('Check Slow.ec'));
      await page.waitFor(`EC.run && EC.run.line > 20`, 20000, 'the check to run');
      eq(await page.eval(`fetch('/api/easycrypt/item', { method: 'POST', headers: { 'X-Token': TOKEN }, body: JSON.stringify({ file: 'Slow.ec', name: 'l5' }) }).then((r) => r.status)`), 200, 'the copy is not taken for a file of the project');
      await page.click('.ec-run button'); await idle(page);
      eq(fs.existsSync(path.join(env.state, 'easycrypt-checks.json')), false, 'no result is kept');
      eq((await claim(page, 'thm:main')).state, 'unchecked', 'still not checked');
      has(await known(page, 'thm:main'), 'has not been checked from here', 'said');
    },
  });
  return tests;
};
