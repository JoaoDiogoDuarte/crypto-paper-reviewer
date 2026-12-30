// Tests of the panel Submission, used as an author would before a deadline:
// real key presses and clicks, a PDF built by latexmk, the files compared.
'use strict';
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');

const FILL = 'The adversary makes at most $q$ queries to its oracle and then guesses a bit of the game. '.repeat(9) + '\n\n';
const PAPER = String.raw`\documentclass{llncs}
\usepackage{amsmath,geometry,hyperref}
\newcommand{\todo}[1]{}
\newif\ifanon
\anonfalse
% written on the train
\begin{document}
\title{A Paper on Games}
\ifanon\author{Anonymous Submission}\institute{}\else\author{Ann Smith}\institute{Univ. of Somewhere}\fi
\maketitle
\begin{abstract}An abstract.\end{abstract}
\section{Introduction}
The quick brown fox jumps over the lazy dog.

In our previous work~\cite{Known}, we built a scheme.

The word \todo{finish} is last, see~\cite{Missing}.

\ifanon\else
We thank Bob, supported by grant No.~4567.
\fi

${FILL.repeat(6)}
\bibliographystyle{splncs04}
\bibliography{refs}
\end{document}
`;
const REFS = '@article{Known, author={Ann Smith}, title={A Known Paper}, journal={J}, year={2020}}\n';

module.exports = ({ eq, has, hasNot, sleep }) => {
  const build = (env) => { try { execFileSync('latexmk', ['-norc', '-pdf', '-synctex=1', '-interaction=nonstopmode', 'main.tex'], { cwd: env.paper, stdio: 'ignore', timeout: 90000 }); } catch (e) { /* an undefined citation */ } };
  async function open(env, page, tex = PAPER, built = true) {
    env.write('main.tex', tex); env.write('refs.bib', REFS);
    if (built) build(env);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes('lazy dog') && s.el && FILES['main.tex'].text.includes('llncs'))`, 8000, 'the paper');
    await sleep(150);
    await page.key('U', { ctrl: true, alt: true, shift: true });
    await page.waitFor(`document.activeElement.dataset.id === 'venue'`, 8000, 'the panel, with the venue focused');
  }
  const text = (page) => page.eval(`document.querySelector('#panel-submit').textContent`);
  const checked = (page, what) => page.waitFor(`SUBMIT.res && !SUBMIT.busy && document.querySelector('#panel-submit .sub-item')`, 15000, what || 'the findings');
  // as a user of the keyboard: the first letters of its name choose a venue
  async function choose(page, id) {
    await page.eval(`(() => { const s = document.querySelector('#panel-submit select'); s.focus(); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.waitFor(`SUBMIT.res && SUBMIT.res.venue.id === ${JSON.stringify(id)} && !SUBMIT.busy`, 15000, 'the check for ' + id);
  }
  const card = (part) => `[...document.querySelectorAll('#panel-submit .sub-find')].find((b) => b.textContent.includes(${JSON.stringify(part)}))`;
  // its button at the right, or the one with this text
  const button = (part, label) => `js:[...${card(part)}.querySelectorAll('button')].find((b) => ${label ? `b.textContent === ${JSON.stringify(label)}` : 'b.dataset.lead'})`;
  const byId = (id) => `#panel-submit [data-id="${id}"]`;
  return {
    async 'submit: a venue is chosen, the findings are listed, and a click goes to the place'(env, page) {
      await open(env, page);
      await choose(page, 'eurocrypt-2027');
      await checked(page);
      const all = await text(page);
      for (const x of ['of 27', '“Ann Smith” and “Univ. of Somewhere” are printed on page 1', 'Funding:', 'our previous work', 'The package geometry', 'Undefined citation Missing', 'To do: finish', 'The pages have no numbers', '1 comment in 1 file']) has(all, x, 'found');
      await page.click(button('our previous work'));
      eq(await page.eval(`${card('To do: finish')}.matches('.co-card') && !${card('our previous work')}.matches('.co-card')`), true, 'a card for what is to fix, a line for what is to judge');
      await page.waitFor(`document.querySelector('.boxflash') && document.querySelector('.boxflash').textContent.includes('previous work')`, 4000, 'the paragraph');
      eq(await page.eval('SRC.on'), false, 'on the page');
      await page.click(button('The package geometry'));
      await page.waitFor(`SRC.on && SRC.name === 'main.tex'`, 4000, 'the preamble in the LaTeX view');
      eq(await page.eval(`$('#srcta').value.slice($('#srcta').selectionStart).startsWith('\\\\usepackage{amsmath,geometry')`), true, 'the cursor is there');
      eq(env.read('main.tex'), PAPER, 'the file is as it was');
      eq(await page.eval('editedFiles().length'), 0, 'and nothing was edited');
    },
    async 'submit: an edit not saved yet counts, and a finding goes away with it'(env, page) {
      await open(env, page, PAPER, false);
      await choose(page, 'eurocrypt-2027');
      has(await text(page), 'There is no PDF yet', 'said');
      hasNot(await text(page), 'To do: The quick brown', 'not there yet');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('lazy dog')); setPaperCaret(s, FILES['main.tex'].text.indexOf('The quick')); })()`);
      await page.type('TODO ');
      await page.waitFor(`document.querySelector('#panel-submit').textContent.includes('To do: The quick brown')`, 9000, 'found after a pause');
      await page.key('z', { ctrl: true });
      await page.waitFor(`!document.querySelector('#panel-submit').textContent.includes('To do: The quick brown')`, 9000, 'gone again');
      eq(env.read('main.tex'), PAPER, 'nothing written');
    },
    async 'submit: the anonymous version is one click away, and one Ctrl+Z back'(env, page) {
      await open(env, page);
      await choose(page, 'eurocrypt-2027');
      await page.click(byId('anon'));
      await page.waitFor(`!document.querySelector('#panel-submit [data-id=anon]') && !SUBMIT.busy && !document.querySelector('#panel-submit').textContent.includes('Funding:')`, 9000, 'the text of the named version is not read');
      has(await text(page), 'The PDF is older than the text', 'said');
      await page.save();
      eq(env.read('main.tex'), PAPER.replace('\\anonfalse', '\\anontrue'), 'only the switch');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('lazy dog')); setPaperCaret(s, FILES['main.tex'].text.indexOf('The quick')); })()`);
      await page.key('z', { ctrl: true });
      await page.waitFor(`FILES['main.tex'].text.includes('\\\\anonfalse')`, 4000, 'taken back');
    },
    async 'submit: Make an anonymous version makes an anonymous one'(env, page) {
      const named = PAPER.replace(/\\newif\\ifanon\n\\anonfalse\n/, '').replace(/\\ifanon\\author.*?\\else(.*)\\fi/, '$1').replace(/\\ifanon\\else\n([^]*?)\\fi\n/, '$1');
      await open(env, page, named);
      await choose(page, 'eurocrypt-2027');
      await page.click(button('are printed on page 1', 'Make an anonymous version…'));
      await page.waitFor(`document.activeElement.textContent === 'Convert and build'`, 8000, 'the dialog, at the button that makes it');
      eq(await page.eval(`document.querySelector('#md-body .convert h4').textContent + '|' + document.querySelector('#md-body .convert input[type=checkbox]').checked`), 'Make an anonymous version|true', 'it says so, and is ticked');
      eq(await page.eval(`(() => { const b = document.querySelector('#md-body').getBoundingClientRect(), c = document.querySelector('#md-body .convert input[type=checkbox]').getBoundingClientRect(); return c.top >= b.top && c.bottom <= b.bottom; })()`), true, 'in view');
      await page.key('Enter');
      await page.waitFor(`/written/.test(document.querySelector('#md-body .convert').textContent)`, 90000, 'made');
      const made = env.read('converted/llncs/main-llncs-anon.tex').split('%@paper-editor origin')[0];
      hasNot(made, 'Smith', 'no name'); hasNot(made, 'Somewhere', 'no affiliation');
      eq(env.read('main.tex'), named, 'the paper is as it was');
    },
    async 'submit: what runs out of its column is said after a conversion, and is a fault in Submission'(env, page) {
      const wide = PAPER.replace(', see~\\cite{Missing}', '').replace('\\maketitle', '\\maketitle\n\\begin{figure}\n\\rule{12cm}{1cm}\n\\caption{A broad picture}\n\\end{figure}');
      await open(env, page, wide);
      await page.eval(`openPaper({ classes: ['ieee'] })`);
      await page.waitFor(`document.querySelector('#md-body .convert select')`, 8000, 'the dialog');
      await page.eval(`(() => { const s = document.querySelector('#md-body .convert select'); s.value = 'ieee'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await page.click(`js:[...document.querySelectorAll('#md-body .convert button')].find((b) => /Convert/.test(b.textContent))`);
      await page.waitFor(`/written/.test(document.querySelector('#md-body .convert').textContent)`, 90000, 'made');
      const said = await page.eval(`document.querySelector('#md-body .convert').textContent`);
      has(said, 'written and built, but in the PDF', 'not only that it was built');
      if (!/Figure “A broad picture” \([^)]*, line \d+\) is \d+pt too wide: figure\* instead of figure gives it both columns/.test(said)) throw new Error('which one: ' + said.slice(-400));
      eq(await page.eval(`[...document.querySelectorAll('#md-body .convert p')].find((p) => /written and built/.test(p.textContent)).className`), 'missing', 'not in green');
      await page.click(`js:[...document.querySelectorAll('#md-body .convert button')].find((b) => /Open it/.test(b.textContent))`);
      await page.waitFor(`DOC.main.includes('converted/ieee') && document.querySelector('#paperbox').hidden && ORDER.some((s) => s.src.includes('lazy dog') && s.el)`, 15000, 'the new paper');
      if (!(await page.eval(`!!document.querySelector('#panel-submit select')`))) await page.key('U', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.querySelector('#panel-submit select')`, 8000, 'the panel');
      await choose(page, 'eurocrypt-2027');
      await page.waitFor(`SUBMIT.res && SUBMIT.res.findings.some((f) => f.kind === 'overfull' && f.level === 'bad' && /^Figure “A broad picture” is \\d+pt too wide/.test(f.text))`, 15000, 'a fault, with its name');
    },
    async 'submit: no tick says "no names" or "no notes" while a note of the paper prints a first name'(env, page) {
      const tex = PAPER.replace('\\anonfalse', '\\newcommand{\\todoann}[1]{\\textcolor{red}{[Ann: #1]}}\\usepackage{xcolor}\n\\anontrue').replace('~\\cite{Missing}', '').replace('\\todo{finish}', '\\todoann{shorter?}');
      await open(env, page, tex);
      await choose(page, 'eurocrypt-2027');
      await checked(page);
      let all = await text(page);
      for (const x of ['The first name “Ann” is printed on page 1', 'To do: shorter?', 'The command \\todoann has the name “Ann” in it', 'The references have “Ann Smith”']) has(all, x, 'found');
      hasNot(all, 'No names in the text', 'no tick for the names'); hasNot(all, 'no notes left', 'nor for the notes');
      const clean = tex.replace(/\\newcommand\{\\todoann\}.*\n/, '').replace('\\todoann{shorter?}', 'word');
      env.write('main.tex', clean); build(env);
      // (a build made outside the program is not noticed by the panel, which may have read the older PDF)
      await page.eval('load(true).then(() => { SUBMIT.aux = -1; })');
      await page.waitFor(`!SUBMIT.busy && document.querySelector('#panel-submit').textContent.includes('No names in the text or the PDF, but for the references')`, 15000, 'the tick, which speaks of the references');
      has(await text(page), 'no notes left', 'and the other');
    },
    async 'submit: a finding is ignored with Delete, stays so, and comes back'(env, page) {
      await open(env, page, PAPER, false);
      await choose(page, 'eurocrypt-2027');
      await checked(page);
      await page.eval(`${card('our previous work')}.focus()`);
      await page.key('Delete');
      await page.waitFor(`/1 ignored/.test(document.querySelector('#panel-submit').textContent)`, 3000, 'ignored');
      eq(await page.eval(`!!document.activeElement.closest('#panel-submit')`), true, 'the focus stays in the list');
      await sleep(200);
      eq(JSON.parse(fs.readFileSync(path.join(env.state, 'submission.json'), 'utf8')).ignored.length, 1, 'kept for the paper');
      await page.eval(`document.querySelector('#panel-submit [data-id=ignored]').scrollIntoView()`);
      await page.click(byId('ignored'));
      await page.click(`js:[...document.querySelectorAll('#panel-submit button')].find((b) => b.textContent === 'Bring back')`);
      await page.waitFor(`!/1 ignored/.test(document.querySelector('#panel-submit').textContent)`, 3000, 'back');
    },
    async 'submit: the rules are edited, a mistake is told, and the shipped ones come back'(env, page) {
      await open(env, page, PAPER, false);
      await choose(page, 'tches');
      await page.click(byId('rules'));
      has(await text(page), 'At most 20 pages, without the references (not confirmed)', 'marked');
      has(await text(page), 'not read yet', 'said');
      await page.click(byId('edit'));
      await page.eval(`(() => { const t = document.querySelector('#panel-submit textarea'); t.value = t.value.replace('"pages": 20', '"pages": "x"'); t.dispatchEvent(new Event('input')); t.focus(); })()`);
      await page.key('Enter', { ctrl: true });
      await page.waitFor(`/"pages" must be a number/.test(document.querySelector('#panel-submit [role=alert]').textContent)`, 3000, 'told');
      await page.eval(`(() => { const t = document.querySelector('#panel-submit textarea'); t.value = t.value.replace('"pages": "x"', '"pages": 33'); t.dispatchEvent(new Event('input')); t.focus(); })()`);
      await page.key('Enter', { ctrl: true });
      await page.waitFor(`/At most 33 pages/.test(document.querySelector('#panel-submit').textContent)`, 5000, 'the new rule');
      await page.click(byId('reset'));
      await page.waitFor(`/At most 20 pages/.test(document.querySelector('#panel-submit').textContent)`, 5000, 'the shipped rule');
    },
    async 'submit: the source archive is made, proved and listed, with an edit not saved yet'(env, page) {
      await open(env, page);
      await choose(page, 'eurocrypt-2027');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('lazy dog')); setPaperCaret(s, FILES['main.tex'].text.indexOf('The quick')); })()`);
      await page.type('Today ');
      await page.click(byId('make'));
      await page.waitFor(`SUBMIT.archive && SUBMIT.archive.state !== 'running'`, 60000, 'the archive');
      await sleep(100);
      const said = await text(page);
      has(said, 'main-eurocrypt-2027.zip', 'its name');
      eq(/\d+ files, builds alone\./.test(said), true, 'proved');
      has(said, 'Nothing was uploaded.', 'said');
      has(said, 'in it may name you', 'the author is in the source');
      await page.click(byId('show'));
      await page.waitFor(`/It is in .*main-eurocrypt-2027\\.zip/.test(document.body.textContent)`, 4000, 'where it is (the tests open no window)');
      await page.eval(`document.querySelector('#panel-submit .sub-archive').scrollIntoView()`);
      const zip = path.join(env.state, 'submission', 'main-eurocrypt-2027.zip'), read = (n) => execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.read(sys.argv[2]).decode() if len(sys.argv) > 2 else " ".join(z.namelist()))', zip, ...(n ? [n] : [])], { encoding: 'utf8' });
      const names = read();
      for (const n of ['main.tex', 'main.bbl', 'refs.bib']) has(names, n, 'in the archive');
      hasNot(names, 'other.tex', 'not needed');
      has(read('main.tex'), 'Today The quick', 'with the edit');
      hasNot(read('main.tex'), 'on the train', 'without the comment');
      eq(env.read('main.tex'), PAPER, 'the paper is as it was');
    },
    async 'submit: acknowledgements in a file of a section are left out with Enter, one Ctrl+Z back'(env, page) {
      const ack = '\\subsubsection*{Acknowledgements.}\nWe thank Tom. Supported by the ERC under grant agreement No.~101019547.\n';
      const main = PAPER.replace(/\\newif\\ifanon\n\\anonfalse\n/, '').replace(/\\ifanon\\author.*\n/, '\\author{Ann Smith}\\institute{Univ. of Somewhere}\n').replace(/\\ifanon\\else[^]*?\\fi\n/, '\\input{ack}\n');
      env.write('ack.tex', ack);
      await open(env, page, main);
      await choose(page, 'eurocrypt-2027');
      const said = 'The acknowledgements name a grant';
      await page.waitFor(`!!${card(said)}`, 9000, 'the card');
      await page.eval(`${card(said)}.focus()`);
      await page.key('Enter');
      await page.waitFor(`!SUBMIT.busy && !document.querySelector('#panel-submit').textContent.includes(${JSON.stringify(said)})`, 9000, 'gone from the list');
      await page.waitFor(`!!document.activeElement.closest('.sub-find')`, 3000, 'the next line has the keyboard');
      eq(env.read('ack.tex'), ack, 'nothing is written before a save');
      await page.save();
      eq(env.read('ack.tex'), '\\ifanon\\else\n' + ack + '\\fi\n', 'only the named version prints them');
      eq(env.read('main.tex'), main.replace('\\documentclass{llncs}\n', '\\documentclass{llncs}\n\\newif\\ifanon\n\\anontrue  % anonymous version; \\anonfalse: named\n'), 'a switch, turned on');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('lazy dog')); setPaperCaret(s, FILES['main.tex'].text.indexOf('The quick')); })()`);
      await page.key('z', { ctrl: true });
      await page.waitFor(`FILES['ack.tex'].text === ${JSON.stringify(ack)} && FILES['main.tex'].text === ${JSON.stringify(main)}`, 4000, 'one step takes both back');
    },
    async 'submit: a paper with a switch for its names uses it, and the archive holds nothing of the named version'(env, page) {
      const tex = PAPER.replace('\\anonfalse', '\\anontrue').replace('\\bibliographystyle', '\\paragraph{Funding.} By the grant 7654321.\n\n\\bibliographystyle');
      await open(env, page, tex);
      await choose(page, 'eurocrypt-2027');
      await page.click(button('name a grant', 'Leave it out'));
      await page.waitFor(`!SUBMIT.busy && !document.querySelector('#panel-submit').textContent.includes('name a grant')`, 9000, 'gone from the list');
      await page.save();
      eq(env.read('main.tex'), tex.replace('\\paragraph{Funding.} By the grant 7654321.\n', '\\ifanon\\else\n\\paragraph{Funding.} By the grant 7654321.\n\\fi\n'), 'the switch of the paper');
      await page.click(byId('make'));
      await page.waitFor(`SUBMIT.archive && SUBMIT.archive.state !== 'running'`, 60000, 'the archive');
      const zip = path.join(env.state, 'submission', 'main-eurocrypt-2027.zip'), got = execFileSync('python3', ['-c', 'import sys,zipfile; print(zipfile.ZipFile(sys.argv[1]).read("main.tex").decode())', zip], { encoding: 'utf8' });
      for (const x of ['Ann Smith', 'Somewhere', '7654321', 'Bob', '4567']) hasNot(got, x, 'not in the archive');
      has(got, 'Anonymous Submission', 'the anonymous branch is');
      eq(await page.eval(`SUBMIT.archive.proof + ' ' + (SUBMIT.archive.message || '')`), 'ok ', 'it builds alone');
    },
    async 'submit: F8 goes through the list and Esc brings the cursor back'(env, page) {
      await open(env, page, PAPER, false);
      await choose(page, 'eurocrypt-2027');
      await page.key('F8');
      await page.waitFor(`document.activeElement.matches('.sub-find.current')`, 3000, 'from the list of venues');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('lazy dog')); setPaperCaret(s, FILES['main.tex'].text.indexOf('brown')); })()`);
      const first = await page.eval('SUBMIT.at');
      await page.key('F8');
      await page.waitFor(`document.activeElement.matches('.sub-find.current')`, 3000, 'from the text');
      eq(await page.eval('SUBMIT.at') !== first, true, 'the next one');
      await page.key('F8', { shift: true });
      eq(await page.eval('SUBMIT.at'), first, 'and back');
      await page.key('Escape');
      await page.type('very ');
      eq(await page.eval(`FILES['main.tex'].text.includes('quick very brown') || ORDER.some((s) => s.el && s.el.textContent.includes('quick very brown'))`), true, 'the cursor is where it was');
      eq(await page.eval(`PANELS.shown`), 'submit', 'the panel stays');
    },
    async 'submit: at 900 px and in the dark theme everything is in the panel'(env, page) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
      await page.eval(`document.documentElement.dataset.theme = 'dark'`);
      await open(env, page);
      await choose(page, 'eurocrypt-2027');
      await checked(page);
      eq(await page.eval(`(() => { const b = document.querySelector('#panel-submit'); return b.scrollWidth <= b.clientWidth; })()`), true, 'nothing to the side');
      await page.key('Escape');
      eq(await page.eval(`$('#panel').hidden`), true, 'Esc closes it');
      await page.send('Emulation.clearDeviceMetricsOverride');
    },
  };
};
