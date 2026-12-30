// What two people who used the program for the first time stumbled over.
'use strict';
const R = String.raw;
const paper = (body, pre = '') => R`\documentclass{article}
\usepackage{amsthm}
\usepackage{cleveref}
\newtheorem{theorem}{Theorem}
` + pre + '\\begin{document}\n' + body + '\n\\end{document}\n';
module.exports = ({ eq, has, hasNot, sleep }) => {
  const size = (page, width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  async function open(env, page, text, last) {
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes(${JSON.stringify(last)}))`, 9000, 'the paper');
    await sleep(100);
  }
  return {
    async 'mend: New paper takes the venue typed also with Tab and with a click elsewhere, and an empty field changes nothing'(env, page) {
      await page.eval('openNewPaper(); 0');
      await page.waitFor(`!$('#newbox').hidden && NEW.venues.length > 0 && $('#new-venue-q').value`, 5000, 'New paper');
      const venue = () => page.eval(`$('#new-venue').value + '|' + ($('#new-venue-q').value === $('#new-venue').selectedOptions[0].text)`);
      await page.click('#new-venue-q'); await page.typeKeys('ccs'); await page.key('Tab');
      eq(await venue(), 'acmart|true', 'Tab');
      await page.click('#new-venue-q'); await page.typeKeys('usenix'); await page.click('#new-ptitle');
      eq(await venue(), 'usenix|true', 'a click in the title');
      await page.click('#new-venue-q'); await page.key('Backspace'); await page.key('Tab');
      eq(await venue(), 'usenix|true', 'emptied');
      await page.click('#new-venue-q'); await page.typeKeys('nosuchvenue'); await page.key('Tab');
      eq(await venue(), 'usenix|true', 'no venue of that name');
      await page.click('#new-venue-q'); await page.typeKeys('ccs'); await page.key('Escape');
      eq(await venue(), 'usenix|true', 'Esc takes nothing');
    },
    async 'mend: why a paper was not made stands above the buttons in a low window, and goes when the folder is changed'(env, page) {
      await size(page, 1400, 820);
      await page.eval('openNewPaper(); 0');
      await page.waitFor(`!$('#newbox').hidden && NEW.venues.length > 0`, 5000, 'New paper');
      await page.click('#new-change');
      await page.eval(`$('#new-parent').value = ''`);
      await page.click('#new-parent'); await page.typeKeys('/no/such/folder/' + 'with-a-long-name/'.repeat(6));
      await page.key('Enter');
      await page.waitFor(`$('#new-status').classList.contains('bad')`, 5000, 'the reason');
      const at = await page.eval(`(() => { const r = document.createRange(); r.selectNodeContents($('#new-status')); const a = r.getBoundingClientRect(), b = $('#new-create').getBoundingClientRect(), c = $('#newbox').getBoundingClientRect(); return { over: a.bottom <= b.top, seen: b.bottom <= c.bottom - 10 && a.top >= c.top }; })()`);
      eq(JSON.stringify(at), JSON.stringify({ over: true, seen: true }), 'the reason and the buttons');
      await page.typeKeys('x');
      eq(await page.eval(`$('#new-status').textContent`), '', 'while another is typed');
    },
    async 'mend: an appendix is called what the build calls it: \\cref goes by cleveref, \\autoref by hyperref'(env, page) {
      eq(await page.eval(`(() => {
        const was = DOC.aux;
        DOC.aux = { ...was, labels: { 'app:a': { v: 'A', type: 'section', auto: 'appendix' }, 'app:b': { v: 'B', type: 'appendix', auto: 'appendix' }, 'app:c': { v: 'B.1', type: 'subappendix' }, s: { v: 'II', type: 'section' } } };
        try { return ['app:a', 'app:b', 'app:c', 's'].map((k) => refText('Cref', k) + '/' + refText('autoref', k)).join('; ').replace(/\\u00a0/g, ' '); } finally { DOC.aux = was; }
      })()`), 'Section A/Appendix A; Appendix B/Appendix B; Appendix B.1/subsection B.1; Section II/section II');
    },
    async 'mend: before a build \\crefalias says that a section is an appendix'(env, page) {
      const body = (more) => R`\section{One}\label{one}

See \Cref{far}.

\appendix` + more + R`
\section{Far}\label{far}

Last words.`;
      const text = () => page.eval(`document.querySelector('#doc .chip.ref').textContent.replace(/\\u00a0/g, ' ')`);
      await open(env, page, paper(body('')), 'Last words');
      const plain = await page.eval(`DOC.cref.appendix`) ? 'Appendix A' : 'Section A';
      eq(await text(), plain, 'as this LaTeX has it');
      await open(env, page, paper(body('\n\\crefalias{section}{appendix}')) + '%', 'Last words');
      await page.waitFor(`document.querySelector('#doc .chip.ref').textContent.startsWith('Appendix')`, 5000, 'the alias');
    },
    async 'mend: the words of the list of references are never counted, so the count moves only with what is typed'(env, page) {
      env.write('refs.bib', '@article{a, author={Ann Abe}, title={A title of many different words indeed}, journal={J}, year=1999}\n');
      await open(env, page, paper('One two three \\cite{a}.\n\n\\bibliographystyle{plain}\n\\bibliography{refs}'), 'One two');
      await page.waitFor(`/title of many/.test((document.querySelector('#doc .refs') || {}).textContent || '')`, 9000, 'the list of references');
      await page.eval('countWords()');
      const before = await page.eval('countWords.total');
      eq(before, 4, 'the words of the text and the heading References');
      await page.select('One two three', 'end'); await page.typeKeys(' four five');
      await page.waitFor(`countWords.total !== ${before}`, 3000, 'the count');
      eq(await page.eval('countWords.total') - before, 2, 'two words more');
    },
    async 'mend: the search for "theorem" offers to add one below the cursor; one undo takes it away'(env, page) {
      const text = paper('First words.\n\nLast words.');
      await open(env, page, text, 'Last words');
      await page.select('First words', 'end');
      await page.key('x', { alt: true });
      await page.waitFor(`!$('#palette').hidden`, 3000, 'the search');
      await page.typeKeys('theorem');
      await page.waitFor(`[...document.querySelectorAll('#palette *')].some((e) => e.textContent === 'Add a theorem below')`, 3000, 'the offer');
      eq(await page.eval(`findAll('theorem').filter((x) => x.kind === 'command')[0].label`), 'Add a theorem below', 'the first command');
      await page.click(`js:[...document.querySelectorAll('#palette *')].filter((e) => e.textContent === 'Add a theorem below').pop()`);
      await page.waitFor(`document.querySelectorAll('#doc .thmhead').length === 1`, 4000, 'the theorem');
      await page.typeKeys('It holds.');
      await page.save();
      eq(env.read('main.tex'), text.replace('First words.', 'First words.\n\n\\begin{theorem}\nIt holds.\n\\end{theorem}'), 'the file');
      for (let i = 0; i < 12 && await page.eval(`document.querySelectorAll('#doc .thmhead').length`); i++) await page.key('z', { ctrl: true });
      await page.save();
      eq(env.read('main.tex'), text, 'as it was');
    },
    async 'mend: at 900 px the LaTeX view has a way back that can be seen'(env, page) {
      await size(page, 900, 700);
      await page.eval('toggleSource(true)');
      await page.waitFor(`SRC.on`, 5000, 'the LaTeX view');
      await sleep(200);
      await page.click('#srcx');
      await page.waitFor(`!SRC.on`, 5000, 'the paper again');
    },
    async 'mend: Rename from the menu has the cursor in its field'(env, page) {
      await page.select('Body text', 'end');
      await page.eval(`document.activeElement.blur(); getSelection().removeAllRanges()`);
      await page.click('#menubtn'); await page.click('#panelbtn-rename');
      await page.typeKeys('sec:x');
      eq(await page.eval(`document.querySelector('.rn-from').value`), 'sec:x', 'what is typed goes there');
    },
    async 'mend: the entry of Contents that is marked is the one at the top, also with another close under or above it'(env, page) {
      const long = (w) => (w + ' words that fill the page. ').repeat(60);
      await open(env, page, paper(R`\section{Alpha}

${long('First')}

\begin{theorem} Short. \end{theorem}

\subsection{Beta}

${long('Second')}

\section{Gamma}

\subsection{Delta}

${long('Third')}

${long('Last')}`), 'Last words');
      await page.eval('toggleSidebar(true)');
      await sleep(200);
      const marked = `(document.querySelector('.sb-item.current .sb-text') || {}).textContent`;
      // each heading at the top, with the next one close under it
      const top = (name, d) => page.eval(`(() => { const s = ORDER.find((x) => x.kind === 'heading' && x.src.includes('{${name}}')); scrollBy(0, s.el.getBoundingClientRect().top - chromeBottom() - ${d}); })()`);
      for (const name of ['Beta', 'Gamma']) for (const d of [28, 4]) {
        await top(name, d); await sleep(250); await top(name, d); await sleep(250);      // (the heights settle)
        eq(await page.eval(marked), name, `${name}, ${d} px under the header`);
      }
      // the list unfolds under the resting mouse: the row that comes there is not marked
      await page.eval('scrollTo(0, 0)'); await sleep(250);
      await page.click(`js:[...document.querySelectorAll('.sb-item')].find((r) => r.querySelector('.sb-text').textContent === 'Delta')`);
      await sleep(400);
      eq(await page.eval(marked), 'Delta', 'the entry clicked');
      eq(await page.eval(`[...document.querySelectorAll('.sb-item:not(.current):not(.sel)')].filter((r) => getComputedStyle(r).backgroundColor !== 'rgba(0, 0, 0, 0)').length`), 0, 'no other has a colour');
    },
    async 'mend: the foot of the left column shows the state of the build whole'(env, page) {
      await size(page, 1400, 900);
      await page.eval('toggleSidebar(true)');
      const cut = `(() => { const e = $('#build'); return e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > $('#sub').getBoundingClientRect().right; })()`;
      for (const b of [{ state: 'unbuilt', message: 'not built yet' }, { state: 'running', message: 'build queued' }]) {
        await page.eval(`setBuild(${JSON.stringify(b)})`); eq(await page.eval(cut), false, b.message);
      }
      await page.select('Body text', 'end'); await page.typeKeys('x');
      await page.waitFor(`$('#dirty').textContent`, 3000, 'one file edited');
      await page.eval(`setBuild({ state: 'old', message: 'older than the text' })`);
      eq(await page.eval(cut), false, 'with a file edited');
    },
    async 'mend: the footnote of an author stands under the authors with its mark, and the file stays as it is'(env, page) {
      const text = R`\documentclass{article}
\title{A title}
\author{Ann Abe\thanks{Paid by nobody.}\\ Here \and Bob Bee\thanks{Paid by \emph{all}.}}
\begin{document}
\maketitle

Last words.
\end{document}
`;
      await open(env, page, text, 'Last words');
      const got = await page.eval(`({ names: document.querySelector('.docauthors .names').textContent, notes: [...document.querySelectorAll('.docauthors .frontnote')].map((d) => d.textContent) })`);
      has(got.names, 'Ann Abe∗', 'the mark'); has(got.names, 'Bob Bee†', 'the second mark');
      eq(got.notes.join('|'), '∗ Paid by nobody.|† Paid by all.', 'the notes');
      await page.select('Last words', 'end'); await page.typeKeys('x'); await page.save();
      eq(env.read('main.tex'), text.replace('Last words', 'Last wordsx'), 'the file');
    },
    async 'mend: an entry of the .bib that is indented is cited by its own key, also with others on one line'(env, page) {
      env.write('refs.bib', '@string{ed = "Oded Regev"}\n@article{Regev05,\n  author = ed,\n  title = {On Lattices},\n  year = 2005\n}\n  @inproceedings{FO99,\n    author = {Fujisaki, Eiichiro and Okamoto, Tatsuaki},\n    title = {Secure {I}ntegration},\n    year = {1999}\n  }\n@comment{no}\n@misc{One, title={First of a line}} @misc{Two, title={Second of a line}}\n');
      const text = paper('First words.\n\n\\bibliographystyle{plain}\n\\bibliography{refs}');
      await open(env, page, text, 'First words');
      await page.select('First words', 'end');
      for (const [q, title] of [['fuji', 'Secure Integration'], ['regev', 'On Lattices'], ['second', 'Second of a line']]) {
        await page.typeKeys(' [@' + q);
        await page.waitFor(`LIST.open && LIST.rows.length === 1 && LIST.rows[0].label === ${JSON.stringify(title)}`, 6000, title);
        await page.key('Enter');
        await sleep(100);
      }
      await page.save();
      eq(env.read('main.tex'), text.replace('First words', 'First words~\\cite{FO99} \\cite{Regev05} \\cite{Two}'), 'the keys written');
    },
    async 'mend: in the LaTeX view an entry of a .bib does not start under the indent of the one before it'(env, page) {
      env.write('refs.bib', '\n');
      await open(env, page, paper('First words.\n\n\\bibliography{refs}'), 'First words');
      await page.eval(`toggleSource(true).then(() => openSourceFile('refs.bib', 1))`);
      await page.waitFor(`SRC.on && SRC.name === 'refs.bib'`, 5000, 'the file');
      await page.click('#srcta');
      await page.eval(`$('#srcta').setSelectionRange(0, 0)`);
      for (const l of ['@misc{a,', '  title = {A},', 'year = 1}', '@misc{b,']) { await page.typeKeys(l); await page.key('Enter'); }
      eq(await page.eval(`$('#srcta').value.replace(/[\\s}]+$/, '')`), '@misc{a,\n  title = {A},\n  year = 1}\n@misc{b,', 'the lines');
    },
    async 'mend: a space at the end of a paragraph that ends its file is still there after opening it again'(env, page) {
      for (const [was, now] of [['One word ', 'One word and'], ['One word \n', 'One word and\n'], ['One \\emph{word} \n\n', 'One \\emph{word} and\n\n']]) {
        env.write('sections/body.tex', '\\section{Body}\n\n' + was);
        await page.send('Page.reload');
        await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.some((s) => s.src.startsWith('One ')) && FILES['sections/body.tex'].text.endsWith(${JSON.stringify(was)})`, 15000, 'the paper');
        await sleep(200);
        await page.click(`js:ORDER.find((s) => s.src.startsWith('One ')).edit`);
        await page.key('End'); await page.typeKeys('and'); await page.save();
        eq(env.read('sections/body.tex'), '\\section{Body}\n\n' + now, 'the file');
      }
    },
    async 'mend: Ctrl+Alt+B saves what was written, and then builds that'(env, page) {
      const builds = () => page.eval('window.__builds');
      await page.eval(`window.__builds = []; { const f = window.fetch; window.fetch = (u, o) => { if (String(u) === '/api/build') __builds.push(o.body); return f(u, o); }; } 0`);
      const was = env.read('sections/body.tex');
      await page.select('Body text', 'end'); await page.typeKeys('x');
      await page.key('b', { ctrl: true, alt: true });
      await page.waitFor(`!SAVING && editedFiles().length === 0`, 8000, 'the save');
      eq(env.read('sections/body.tex'), was.replace('Body text', 'Body textx'), 'the file');
      await page.key('b', { ctrl: true, alt: true }); await sleep(200);
      eq((await builds()).join(), '{"clean":false}', 'a save builds by itself; with nothing to save the key builds');
      await page.select('Body textx', 'end'); await page.typeKeys('y');
      await page.key('B', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`!SAVING && editedFiles().length === 0 && __builds.length === 2`, 8000, 'the clean build');
      eq(env.read('sections/body.tex'), was.replace('Body text', 'Body textxy'), 'the file');
      eq((await builds())[1], '{"clean":true}', 'a clean build');
    },
    async 'mend: Enter after "[@" and words nobody has is an Enter, and a sentence closes the list'(env, page) {
      env.write('refs.bib', '@misc{One, title={First}}\n');
      const text = paper('First words\n\nLast words.\n\n\\bibliography{refs}');
      await open(env, page, text, 'Last words');
      await page.select('First words', 'end');
      await page.typeKeys(' [@nobody');
      await page.waitFor(`LIST.open && /Nothing in your/.test($('#typelist').textContent)`, 6000, 'nothing found');
      await page.key('Enter'); await page.typeKeys('Next [@who'); await page.key('Enter');      // (before the answer)
      await sleep(600);
      await page.typeKeys('Then [@these are many words of a sentence that goes on');
      await page.waitFor('!LIST.open', 4000, 'the list closed');
      await page.typeKeys('.');
      await page.save();
      const out = env.read('main.tex').replace(/\]/g, '');
      has(out, 'First words [@nobody\n\nNext [@who\n\nThen [@these are many words of a sentence that goes on.\n\nLast words.', 'three paragraphs');
    },
    async 'mend: letters typed after an Enter that waits for the search stand after it'(env, page) {
      env.write('refs.bib', '@misc{One, title={First}}\n');
      const text = paper('First words\n\nLast words.\n\n\\bibliography{refs}');
      await open(env, page, text, 'Last words');
      await page.eval(`(() => { const f = window.fetch; window.fetch = async (u, o) => { if (String(u).startsWith('/api/citefind')) await new Promise((r) => setTimeout(r, 900)); return f(u, o); }; })()`);
      await page.select('First words', 'end');
      await page.typeKeys(' [@nobody'); await page.key('Enter'); await page.typeKeys('Next one');
      await sleep(3000); await page.typeKeys(' goes on.');
      await page.save();
      has(env.read('main.tex').replace(/\]/g, ''), 'First words [@nobody\n\nNext one goes on.\n\nLast words.', 'a new paragraph');
      await page.select('Last words.', 'end');
      await page.typeKeys(' See [@First'); await page.key('Enter'); await page.typeKeys(' and more');
      await sleep(3000); await page.save();
      has(env.read('main.tex'), 'See~\\cite{One} and more', 'a citation that is found');
    },
    async 'mend: entries typed into the .bib are found before they are saved, and those taken out are not'(env, page) {
      env.write('refs.bib', '@misc{Old, title={Taken out}}\n');
      const text = paper('First words\n\nLast words.\n\n\\bibliography{refs}');
      await open(env, page, text, 'Last words');
      await page.eval(`toggleSource(true).then(() => openSourceFile('refs.bib', 1))`);
      await page.waitFor(`SRC.on && SRC.name === 'refs.bib'`, 5000, 'the file');
      await page.click('#srcta'); await page.eval(`$('#srcta').select()`);
      await page.type('@misc{Fresh, title={Just typed}}\n');
      await page.key('Escape');
      await page.waitFor('!SRC.on', 5000, 'the paper');
      await page.select('First words', 'end');
      await page.typeKeys(' [@typed');
      await page.waitFor(`LIST.open && LIST.rows.length === 1 && LIST.rows[0].hint === 'Fresh'`, 6000, 'the entry');
      eq(await page.eval(`bibFind('taken').then((r) => r.json()).then((d) => d.hits.length)`), 0, 'the one taken out');
      await page.key('Enter');
      await page.waitFor(`!!document.querySelector('#doc .chip.cite')`, 6000, 'the citation in the text');
      await page.save();
      has(env.read('main.tex'), 'First words~\\cite{Fresh}', 'the citation');
      has(env.read('refs.bib'), '@misc{Fresh', 'saved with it');
      eq(await page.eval(`bibFind('typed').then((r) => r.json()).then((d) => d.hits.length)`), 1, 'found on disk too');
    },
    async 'mend: a game with \\t: its lines are indented, the line being typed shows as it will stand, and Enter keeps the step'(env, page) {
      const text = paper('First words.\n\n\\begin{figure}[t]\n  \\begin{pchstack}[center,space=1em]\n    \\procedure{$G_0$}{%\n      \\pcif b = 1 \\\\\n      \\t \\pcreturn \\bot \\\\\n      \\t[2] \\pcreturn 0 \\\\\n      \\pcreturn b\n    }\n    \\begin{pcvstack}\n    \\procedure{$H$}{%\n      \\pcreturn c\n    }\n    \\procedure{$K$}{%\n      \\pcreturn d\n    }\n    \\end{pcvstack}\n  \\end{pchstack}\n  \\caption{Two games.}\n\\end{figure}\n\nLast words.', '\\usepackage[operators]{cryptocode}\n');
      await open(env, page, text, 'Last words');
      await page.eval(`FIGPAGE.open(ORDER.find((s) => s.kind === 'figure'), { gi: 0, li: 1, caret: 'end' })`);
      const at = () => page.eval(`JSON.stringify([...document.querySelectorAll('.figpage .game')].map((g) => { const r = g.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width)]; }))`);
      const red = (sel) => page.eval(`!!document.querySelector('${sel} .katex-error, ${sel} [style*="204, 0, 0"], ${sel} [style*="#cc0000"]')`);
      const before = await at(), [a, b, c] = JSON.parse(before);
      eq(a[1] === b[1] && b[0] > a[0] + a[2] && c[0] === b[0] && c[1] > b[1], true, 'side by side as in the PDF, the two of a pcvstack under each other: ' + before);
      eq(await red('.figpage'), false, 'no \\t in red');
      has(await page.eval(`$('#gf-show').textContent`), '⊥', 'the line being edited');
      has(await page.eval(`getComputedStyle($('#gf-show'), '::before').content`), 'Preview', 'named as what it is');
      await page.key('Enter'); await page.typeKeys("return b'");
      eq(await page.eval(`FV.at.ta.value`), "\\t return b'", 'the step is kept');
      eq(await page.eval(`[...$('#gf-show').querySelectorAll('.mathbf')].map((x) => x.textContent).join('')`), 'return', 'the word is a command already');
      await page.typeKeys(' + a line that is a good deal longer');
      const now = JSON.parse(await at());
      eq(JSON.stringify(now.map((x) => [x[0], x[2]])), JSON.stringify([a, b, c].map((x) => [x[0], x[2]])), 'the boxes keep their place and width');
      for (let k = 0; k < ' + a line that is a good deal longer'.length; k++) await page.key('Backspace');
      await page.key('Escape'); await page.save();
      eq(env.read('main.tex'), text.replace('\\bot \\\\\n', "\\bot \\\\\n      \\t \\pcreturn b' \\\\\n"), 'the file');
    },
    async 'mend: Shift+Tab takes one step from a line of a game with \\t[3], \\t[2] and \\t'(env, page) {
      const text = paper('First words.\n\n\\begin{figure}[t]\n  \\procedure{$G_0$}{%\n    \\t[3] \\pcreturn 0 \\\\\n    \\pcreturn b\n  }\n  \\caption{A game.}\n\\end{figure}\n\nLast words.', '\\usepackage[operators]{cryptocode}\n');
      await open(env, page, text, 'Last words');
      await page.eval(`FIGPAGE.open(ORDER.find((s) => s.kind === 'figure'), { gi: 0, li: 0, caret: 'end' })`);
      const seen = [];
      for (let k = 0; k < 3; k++) { await page.key('Tab', { shift: true }); await sleep(120); seen.push(await page.eval('FV.at.ta.value')); }
      eq(seen.join(' | '), '\\t[2] \\pcreturn 0 | \\t \\pcreturn 0 | \\pcreturn 0', 'step by step');
      await page.key('Escape'); await page.save();
      eq(env.read('main.tex'), text.replace('\\t[3] ', ''), 'the file');
    },
    async 'mend: in Node, the columns of games are those of one \\begin{pchstack} around them all'() {
      const L = require('../../static/latex.js'), p = (t) => `\\procedure{$${t}$}{%\n x\n}\n`;
      const cols = (src) => JSON.stringify(L.gameColumns(src, L.parseGames(src, [])));
      const H = (x) => `\\begin{pchstack}[center]\n${x}\\end{pchstack}\n`, V = (x) => `\\begin{pcvstack}\n${x}\\end{pcvstack}\n`;
      eq(cols(H(p('A') + '\\pchspace\n' + p('B'))), '[[0],[1]]', 'two');
      eq(cols(H(V(p('A') + p('B')) + p('C'))), '[[0,1],[2]]', 'a stack and one');
      eq(cols(V(H(p('A') + p('B')) + p('C'))), 'null', 'rows of them');
      eq(cols(H(p('A')) + H(p('B'))), 'null', 'two rows');
      eq(cols(p('A') + p('B')), 'null', 'none');
      eq(cols(H(p('A') + p('B')) + p('C')), 'null', 'one outside');
      eq(cols('% \\begin{pchstack}\n' + p('A') + p('B')), 'null', 'in a comment');
    },
    async 'mend: an align with two labels shows both in the formula editor, one with a single label none, and the file keeps its layout'(env, page) {
      const text = paper('First words\n\\begin{align}\\label{eq:one}\n  a &= b \\\\\n  c &= d \\label{eq:two}\n\\end{align}\nand then\n\\begin{align}\n  e &= f \\label{eq:three}\n\\end{align}\nLast words.', '\\usepackage{amsmath}\n');
      await open(env, page, text, 'Last words');
      const edit = async (n) => { await page.eval(`document.querySelectorAll('#doc .chip.math.display')[${n}].click()`); await page.waitFor(`!$('#drawer').hidden`, 3000, 'the editor'); return page.eval(`$('#drawer-src').value`); };
      eq(await edit(1), 'e &= f', 'one label');
      await page.key('Escape');
      const shown = await edit(0);
      has(shown, '\\label{eq:one}', 'the first'); has(shown, '\\label{eq:two}', 'the second');
      await page.eval(`(() => { const t = $('#drawer-src'), i = t.value.indexOf('d \\\\label') + 1; t.setSelectionRange(i, i); })()`);
      await page.typeKeys('+1'); await page.key('Enter'); await page.save();
      eq(env.read('main.tex'), text.replace('d \\label', 'd+1 \\label'), 'the file: only what was typed is new');
    },
    async 'mend: a displayed formula has the same room over and under it, and a tint ending in one is followed by no gap'(env, page) {
      await open(env, page, paper('First words\n\\[ a = b \\]\nmore words.\n\n\\begin{theorem}\nWe have\n\\[ c = d \\]\n\\end{theorem}\n\nAfter the first.\n\\[ e = f \\]\n\nA new one.\n\n\\begin{theorem}\nWe have words.\n\\end{theorem}\n\nLast words.'), 'Last words');
      await page.waitFor(`document.querySelectorAll('#doc .tint').length === 2`, 5000, 'the tints');
      await sleep(200);
      const m = await page.eval(`(() => { const box = (t) => { const w = document.createTreeWalker($('#doc'), 4); let n; while ((n = w.nextNode())) if (n.data.includes(t)) { const r = document.createRange(), i = n.data.indexOf(t); r.setStart(n, i); r.setEnd(n, i + t.length); return r.getBoundingClientRect(); } };
        const f = document.querySelector('#doc .chip.math.display .katex-html').getBoundingClientRect(), t = [...document.querySelectorAll('#doc .tint')].map((x) => x.getBoundingClientRect()), em = parseFloat(getComputedStyle(document.querySelector('#doc .para')).fontSize);
        return { over: (f.top - box('First words').bottom) / em, under: (box('more words').top - f.bottom) / em, one: (box('After the first').top - t[0].bottom) / em, two: (box('Last words').top - t[1].bottom) / em, last: (box('A new one').top - [...document.querySelectorAll('#doc .chip.math.display .katex-html')].pop().getBoundingClientRect().bottom) / em }; })()`);
      eq(Math.abs(m.over - m.under) < .45 && m.over < 1.6 && m.under < 1.6, true, 'the room round a formula, in em: ' + JSON.stringify(m));
      eq(m.last < 1.6, true, 'under one that ends its paragraph, in em: ' + JSON.stringify(m));
      eq(Math.abs(m.one - m.two) < .5, true, 'the room under the tints, in em: ' + JSON.stringify(m));
    },
    async 'mend: a dollar raised over an arrow by the paper stands over the arrow'(env, page) {
      await open(env, page, paper('First $k \\getsr K$ and Last words.', '\\usepackage{amsmath}\n\\newcommand{\\getsr}{\\mathrel{\\leftarrow\\mkern-14mu\\raisebox{.6ex}[0pt][0pt]{$\\scriptscriptstyle\\$$}}}\n'), 'Last words');
      const m = await page.eval(`(() => { const all = [...document.querySelectorAll('#doc .chip.math .katex-html span')].filter((x) => !x.children.length), of = (t) => { const x = all.find((y) => y.textContent === t); return x && { b: x.getBoundingClientRect(), size: parseFloat(getComputedStyle(x).fontSize) }; };
        const d = of('$'), a = of('←'); return d && a ? { small: d.size < a.size * .7, up: d.b.bottom < a.b.bottom - 3, over: d.b.left > a.b.left && d.b.right < a.b.right + 2 } : null; })()`);
      eq(JSON.stringify(m), JSON.stringify({ small: true, up: true, over: true }), 'the $');
      hasNot(await page.eval(`document.querySelector('#doc .chip.math').textContent`), '0pt', 'its measures are not shown');
    },
    async 'mend: with only online voices of the browser none is chosen, and one here is'(env, page) {
      const got = await page.eval(`(async () => { const real = window.fetch, get = speechSynthesis.getVoices; try {
        window.fetch = (u, o) => String(u).startsWith('/api/voices') ? Promise.resolve(new Response('[]')) : real(u, o);
        let list = [{ name: 'Google US English', lang: 'en-US', localService: false }, { name: 'Google Deutsch', lang: 'de-DE', localService: false }];
        speechSynthesis.getVoices = () => list; localStorage.removeItem('voice');
        await TTS.loadServerVoices(); const online = $('#voice').value;
        list = [...list, { name: 'Here', lang: 'en-GB', localService: true }]; TTS.fillVoices(); const here = $('#voice').value;
        localStorage.setItem('voice', 'browser|Google US English'); TTS.fillVoices(); const chosen = $('#voice').value;
        localStorage.removeItem('voice'); return [online, here, chosen].join(); } finally { window.fetch = real; speechSynthesis.getVoices = get; } })()`);
      eq(got, ',browser|Here,browser|Google US English', 'only online, one here, one the author chose');
    },
    async 'mend: in the LaTeX view F6 goes to its files and to the header, and back to the text'(env, page) {
      await page.eval('toggleSource(true)'); await page.waitFor(`document.activeElement.id === 'srcta'`, 5000, 'the LaTeX view');
      const f6 = async () => { await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6', bubbles: true, cancelable: true }))`); return page.eval(`(() => { const a = document.activeElement; return a.closest('#srcfiles') ? 'files' : a.closest('#bar') ? 'header' : a.id; })()`); };
      eq([await f6(), await f6(), await f6()].join(), 'files,header,srcta', 'three times F6');
      await page.eval('toggleSource(false)');
    },
    async 'mend: an author typed in the LaTeX view stands under the title at once, and the search can add one'(env, page) {
      env.write('main.tex', paper('Last words.', '\\title{A Title}\n').replace('\\begin{document}\n', '\\begin{document}\n\\maketitle\n'));
      await page.eval('load(true)'); await page.waitFor(`ORDER.some((s) => s.src.includes('Last words')) && $('#doc .doctitle')`, 9000, 'the paper');
      await page.eval(`(() => { snapshot(); const f = FILES['main.tex']; f.text = f.text.replace('\\\\title{A Title}', () => '\\\\title{A Title}\\n\\\\author{Ann Rocha \\\\and Ben Ito}'); render(); })()`);
      const names = () => page.eval(`(($('#doc .docauthors .names') || {}).textContent || '')`);
      eq(await names(), 'Ann Rocha and Ben Ito', 'typed in the LaTeX');
      await page.eval(`ACTION_DEFS.find((a) => a[0] === 'author')[4]()`);
      await page.typeKeys('Cy Low'); await page.key('Enter');
      has(await names(), 'Cy Low', 'added by the command');
      has(await page.eval(`FILES['main.tex'].text`), 'Cy Low', 'in the source');
    },
    async 'mend: Ctrl+O on the first screen asks for a folder'(env, page) {
      await page.eval(`window.DOCWAS = DOC; window.PICKED = 0; $('#open-system').onclick = () => { PICKED++; }; 0`);
      await page.eval(`(async () => { DOC = null; await showStart(); })()`);
      await page.key('o', { ctrl: true });
      eq(await page.eval('PICKED'), 1, 'asked once');
      await page.eval(`DOC = DOCWAS; $('#openbox').hidden = true; 0`);
    },
    async 'mend: the number of a heading has the dot of its class, and none where the PDF has none'(env, page) {
      const text = '\\documentclass{article}\n\\begin{document}\n\\section{One}\nLast words.\n\\end{document}\n';
      const num = () => page.eval(`$('#doc .heading .num').textContent`);
      await open(env, page, text, 'Last words'); eq(await num(), '1', 'article');
      await open(env, page, text.replace('{article}', '{IEEEtran}').replace('Last', 'Lost'), 'Lost words'); eq(/^(?:1|I)\.$/.test(await num()), true, 'IEEEtran');
    },
    async 'mend: the colours of statements do not go out when the page is drawn again'(env, page) {
      await open(env, page, paper('\\begin{theorem}\nWe have it.\n\\end{theorem}\n\nLast words.'), 'Last words');
      await page.waitFor(`document.querySelectorAll('#doc .tint').length === 1`, 5000, 'the tint');
      const got = await page.eval(`(async () => { const s = ORDER.find((x) => x.src.includes('We have')); structural(() => { s.src = s.src.replace('We have', 'They have'); });
        const n = []; for (let i = 0; i < 6; i++) { await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); n.push(document.querySelectorAll('#doc .tint').length); } return n.join(''); })()`);
      eq(got, '111111', 'tints in the frames after the change');
    },
    async 'mend: a \\cref without a name in the box of LaTeX is no error of the page'(env, page) {
      eq(await page.eval(`JSON.stringify([refText('cref', ''), refText('Cref', ' , '), refText('ref', '')])`), '["","",""]', 'nothing yet');
    },
    async 'mend: a formula in what a check says is shown as one, and stays LaTeX where it cannot be'(env, page) {
      const got = await page.eval(`(() => { const d = CHECKS.say('It costs \`$x^2$\`, see \`\\\\label{a}\` and \`$\\\\nosuch{$\`.', el('div')); return [d.querySelectorAll('.check-maths .katex').length, [...d.querySelectorAll('code')].map((c) => c.textContent).join('|')].join(' '); })()`);
      eq(got, '1 \\label{a}|\\nosuch{', 'one formula, two pieces of LaTeX');
    },
    async 'mend: Game in the menu of the + writes a game below the block, and a new table comes into view'(env, page) {
      await open(env, page, paper(Array.from({ length: 30 }, (_, i) => 'Paragraph number ' + i + ' with words.').join('\n\n') + '\n\nLast words.', '\\usepackage{cryptocode}\n\\usepackage{booktabs}\n'), 'Last words');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('number 9 ')); addMenu(s, s.el); [...$('#menu').children].find((b) => b.textContent === 'Game').click(); })()`);
      eq(await page.eval(`/number 9 with words\\.\\s*\\\\begin\\{figure\\}[^]*\\\\procedure/.test(FILES['main.tex'].text) + ' ' + !!document.querySelector('#doc .figpage')`), 'true true', 'a game under it, being written');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('number 20 ')); s.el.scrollIntoView({ block: 'end' }); TABLEPAGE.ask(s.el, (t) => insertAfter(s, t)); })()`);
      await page.key('Enter'); await sleep(200);
      const m = await page.eval(`(() => { const r = ORDER.find((x) => x.kind === 'table').el.getBoundingClientRect(); return [r.top > chromeBottom(), r.bottom <= innerHeight].join(); })()`);
      eq(m, 'true,true', 'the whole table is in the window');
    },
    async 'mend: the title has the room of the header while no section stands beside it'(env, page) {
      await size(page, 1400, 820);
      const m = await page.eval(`(() => { const t = $('#title'), h = $('#here'); t.textContent = 'The Switching Lemma, Step by Step'; h.textContent = ''; const alone = t.scrollWidth <= t.clientWidth; h.textContent = '3 The Construction'; return [alone, h.scrollWidth <= h.clientWidth].join(); })()`);
      eq(m, 'true,true', 'the title alone, and the section beside it, are whole');
    },
    async 'mend: Versions opened by its keys takes the keyboard'(env, page) {
      await open(env, page, paper('First.\n\nLast words.', '\\newif\\iffull\\fulltrue\n'), 'Last words');
      await page.select('Last words', 'end');
      await page.key('V', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`PANELS.shown === 'versions' && $('#panel').contains(document.activeElement)`, 3000, 'the focus in the panel');
    },
    async 'mend: a tie is as wide as a space, as in the PDF'(env, page) {
      await open(env, page, paper('We have it~here and \\emph{it~is so} there.\n\nLast words.'), 'Last words');
      await page.eval('document.fonts.ready.then(() => 0)');
      const m = await page.eval(`[...document.querySelectorAll('#doc .chip.tie')].map((t) => { const n = t.nextSibling, r = document.createRange(), i = n.data.indexOf(' '); r.setStart(n, i); r.setEnd(n, i + 1); return Math.abs(r.getBoundingClientRect().width - t.getBoundingClientRect().width) < .4; }).join()`);
      eq(m, 'true,true', 'upright and italic');
    },
  };
};
