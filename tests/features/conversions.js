// The page beside the PDF, and what an edit writes: each thing that real papers
// showed wrongly, on a small example of its own.
'use strict';
const fs = require('fs');
const path = require('path');
module.exports = ({ eq, has, hasNot, sleep }) => {
  const reopen = async (env, page, files, config) => {
    await env.stopServer();
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    fs.writeFileSync(path.join(env.state, 'config.json'), JSON.stringify(config || { build: 'true' }));
    await env.startServer();
    await page.send('Page.navigate', { url: `http://127.0.0.1:${env.port}/` });
    await sleep(200);
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof AUXVER !== 'undefined' && AUXVER > 0 && typeof PANELS !== 'undefined'`, 15000, 'the page');
  };
  const kpse = (f) => { try { return require('child_process').execFileSync('kpsewhich', [f]).toString().trim(); } catch { return ''; } };
  const paper = (body, pre = '', cls = 'article') => `\\documentclass{${cls}}\n\\usepackage{amsmath}\n${pre}\\begin{document}\n\\section{One}\n${body}\n\\end{document}\n`;
  const style = (page, sel, prop = 'fontStyle') => page.eval(`getComputedStyle(document.querySelector(${JSON.stringify(sel)})).${prop}`);
  const slant = (page, word) => page.eval(`(() => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) if (t.data.includes(${JSON.stringify(word)})) return getComputedStyle(t.parentElement).fontStyle; return 'no such word'; })()`);
  const shows = (page) => page.eval(`(() => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let t, o = ''; while ((t = w.nextNode())) if (!t.parentElement.closest('.hidden, .katex-mathml, button, script, .tools')) o += t.data; return o.replace(/[\\u00a0\\s]+/g, ' '); })()`);
  // LaTeX's numbers without a build: the .aux as LaTeX writes it
  const aux = (labels) => '\\relax\n' + labels.map(([k, v, a]) => `\\newlabel{${k}}{{${v}}{1}{}{${a}.${v}}{}}\n`).join('');
  return {
    async 'conversions: definitions are upright, theorems in italics, and emphasis in italics is upright'(env, page) {
      const src = paper(['definition', 'theorem', 'game', 'note'].map((e) => `\\begin{${e}}\nWords of a ${e} with \\emph{${e}emph} here.\n\\end{${e}}`).join('\n\n'),
        '\\usepackage{amsthm}\n\\newtheorem{theorem}{Theorem}\n\\theoremstyle{definition}\n\\newtheorem{definition}{Definition}\n\\newtheoremstyle{mine}{3pt}{3pt}{\\itshape}{}{\\bfseries}{.}{ }{}\n\\theoremstyle{mine}\n\\newtheorem{game}{Game}\n\\theoremstyle{remark}\n\\newtheorem{note}{Note}\n');
      await reopen(env, page, { 'main.tex': src });
      for (const [e, body, emph] of [['definition', 'normal', 'italic'], ['theorem', 'italic', 'normal'], ['game', 'italic', 'normal'], ['note', 'normal', 'italic']]) {
        eq(await slant(page, `Words of a ${e}`), body, e);
        eq(await slant(page, `${e}emph`), emph, `the emphasis in ${e}`);
      }
      await page.select('Words of a definition', 'end'); await page.type(' typed'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('of a definition', 'of a definition typed'), 'main.tex');
    },
    async 'conversions: llncs sets examples and remarks upright'(env, page) {
      await reopen(env, page, { 'main.tex': paper('\\begin{example}\nWords one.\n\\end{example}\n\n\\begin{lemma}\nWords two.\n\\end{lemma}\n\n\\begin{own}\nWords three.\n\\end{own}', '\\spnewtheorem{own}{Own}{\\bfseries}{\\rmfamily}\n', 'llncs') });
      eq(await slant(page, 'Words one'), 'normal', 'example');
      eq(await slant(page, 'Words two'), 'italic', 'lemma');
      eq(await slant(page, 'Words three'), 'normal', 'own');
    },
    async 'conversions: the name of a remark is in italics where the class or its style says so'(env, page) {
      const head = (w) => page.eval(`(() => { const p = ORDER.find((s) => s.src.includes(${JSON.stringify(w)})).el, c = getComputedStyle(p.querySelector('.thmhead')); return c.fontStyle + ' ' + (+c.fontWeight > 500 ? 'bold' : 'plain'); })()`);
      const body = ['lemma', 'remark', 'own'].map((e) => `\\begin{${e}}\nWords of ${e}.\n\\end{${e}}`).join('\n\n');
      for (const [pre, cls] of [['\\spnewtheorem{own}{Own}{\\itshape}{\\rmfamily}\n', 'llncs'],
        ['\\usepackage{amsthm}\n\\newtheorem{lemma}{Lemma}\n\\theoremstyle{remark}\n\\newtheorem{remark}{Remark}\n\\newtheoremstyle{mine}{3pt}{3pt}{}{}{\\itshape}{.}{ }{}\n\\theoremstyle{mine}\n\\newtheorem{own}{Own}\n', 'article']]) {
        await reopen(env, page, { 'main.tex': paper(body, pre, cls) });
        eq(await head('Words of lemma'), 'normal bold', cls);
        eq(await head('Words of remark'), 'italic plain', cls);
        eq(await head('Words of own'), 'italic plain', cls);
      }
    },
    async 'conversions: a part has its number, and the sections go on counting'(env, page) {
      const body = '\\part{First things}\n\n\\section{Two}\n\nWords.\n\n\\part{Later things}\n\n\\section{Three}\n\nMore.\n\n\\part*{Rest}\n\nEnd.';
      const heads = () => page.eval(`ORDER.filter((s) => s.kind === 'heading').map((s) => [...s.el.querySelectorAll('.partno, .num, .htitle')].map((x) => x.textContent).join('|')).join(' / ')`);
      const want = '1|One / Part I|First things / 2|Two / Part II|Later things / 3|Three / Rest';
      await reopen(env, page, { 'main.tex': paper(body) });
      eq(await heads(), want, 'without a build');
      const line = (l, t) => `\\@writefile{toc}{\\contentsline {${l}}{${t}}{1}{}\\protected@file@percent }\n`;
      await reopen(env, page, { 'main.tex': paper(body), 'main.aux': '\\relax\n' + line('section', '\\numberline {1}One') + line('part', 'I\\hspace {1em}First things') + line('section', '\\numberline {2}Two') + line('part', 'II\\hspace {1em}Later things') + line('section', '\\numberline {3}Three') });
      eq(await heads(), want, 'as the last build printed them');
      env.write('main.aux', env.read('main.aux') + line('section', '\\numberline {4}A heading made by a macro'));
      await reopen(env, page, {});
      has(await heads(), 'Part II|Later things', 'the .aux has a heading more than the source');
      const src = env.read('main.tex');
      await page.select('Later things', 'end'); await page.type(' yet'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('Later things', 'Later things yet'), 'only the title changed');
    },
    async 'conversions: \\autoref writes the names of hyperref, or those of the paper'(env, page) {
      const body = 'See \\autoref{s}, \\autoref{ss}, \\autoref{f} and \\autoref{fa}.';
      const files = (pre) => ({ 'main.tex': paper(body, '\\usepackage{hyperref}\n' + pre), 'main.aux': aux([['s', '2', 'section'], ['ss', '2.1', 'subsection'], ['f', '3', 'figure'], ['fa', '3a', 'subfigure']]) });
      await reopen(env, page, files(''));
      has(await shows(page), 'See section 2, subsection 2.1, Figure 3 and Figure 3a.');
      await reopen(env, page, files('\\def\\sectionautorefname{Sect.}\n\\renewcommand{\\subsectionautorefname}{Part}\n'));
      has(await shows(page), 'See Sect. 2, Part 2.1, Figure 3');
    },
    async 'conversions: several citations stand in the order of the source, unless a package sorts them'(env, page) {
      const files = (pre) => ({ 'main.tex': paper('As in \\cite{c,a,b} and \\cite{d,a}.', pre), 'main.aux': '\\relax\n\\bibcite{a}{1}\n\\bibcite{b}{2}\n\\bibcite{c}{3}\n\\bibcite{d}{5}\n' });
      await reopen(env, page, files(''));
      has(await shows(page), 'As in [3, 1, 2] and [5, 1].');
      await reopen(env, page, files('\\usepackage{cite}\n'));
      has(await shows(page), 'As in [1–3] and [1, 5].');
      await reopen(env, page, files('\\usepackage[numbers,sort]{natbib}\n'));
      has(await shows(page), 'As in [1, 2, 3] and [1, 5].');
    },
    async 'conversions: the subtitle and the keywords stand under the title'(env, page) {
      const src = '\\documentclass{llncs}\n\\title{The title}\n\\subtitle{And more}\n\\author{A. Writer}\n\\institute{Uni}\n\\begin{document}\n\\maketitle\n\\begin{abstract}\nShort.\n\\end{abstract}\n\\keywords{games \\and proofs}\n\\section{One}\nText.\n\\end{document}\n';
      await reopen(env, page, { 'main.tex': src });
      eq(await page.eval(`document.querySelector('.docauthors .subtitle').textContent + ' | ' + document.querySelector('.docauthors .keywords').textContent`), 'And more | Keywords: games · proofs');
      await page.click('.docauthors .keywords'); await sleep(500);
      has(await page.eval(`document.activeElement.value || document.activeElement.textContent || ''`), '\\keywords', 'the source beside the page');
      // inside the abstract they are shown there, once
      await reopen(env, page, { 'main.tex': src.replace('Short.\n\\end{abstract}\n\\keywords{games \\and proofs}', 'Short.\n\\keywords{games \\and proofs}\n\\end{abstract}') });
      eq((await shows(page)).split('Keywords').length - 1, 1, 'keywords shown once');
    },
    async 'conversions: a figure that reads its picture from a file is one figure, with its caption'(env, page) {
      const src = paper('Before.\n\n\\begin{figure}\n\\centering\n\\input{pics/one}\n\\caption{A picture from a file.}\\label{fig:p}\n\\end{figure}\n\nAfter.\n\n% \\begin{figure}\n\\input{pics/text}\n% \\end{figure}');
      await reopen(env, page, { 'main.tex': src, 'pics/one.tex': '\\fbox{\\rule{2em}{1em}}\n', 'pics/text.tex': 'Words from a file.\n' });
      eq(await page.eval(`ORDER.filter((s) => s.kind === 'figure').length`), 1, 'figures');
      await page.waitFor(`document.querySelectorAll('#doc .seg.figure img').length === 1`, 90000, 'its picture');
      hasNot(await shows(page), '\\caption', 'the caption as source');
      has(await shows(page), 'Words from a file.', 'an \\input outside a figure');
      const first = await page.eval(`document.querySelector('#doc .seg.figure img').src`);
      // the file changes: the picture is drawn again
      env.write('pics/one.tex', '\\fbox{\\rule{5em}{1em}}\n');
      await page.eval(`load(true)`); await sleep(500); await page.eval(`requestBuild(false)`);
      await page.waitFor(`(document.querySelector('#doc .seg.figure img') || {}).src !== undefined && document.querySelector('#doc .seg.figure img').src !== ${JSON.stringify(first)}`, 90000, 'the new picture');
      await page.select('After', 'end'); await page.type('wards'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('After', 'Afterwards'), 'main.tex');
      eq(env.read('pics/one.tex'), '\\fbox{\\rule{5em}{1em}}\n', 'the file of the picture');
    },
    async 'conversions: a figure wider than the line is not cut off'(env, page) {
      await reopen(env, page, { 'main.tex': paper('\\begin{figure}\n\\noindent\\rule{1.2\\textwidth}{1cm}\n\\caption{Wide.}\n\\end{figure}\n\n\\begin{figure}\n\\noindent\\rule{\\textwidth}{1cm}\n\\caption{Full.}\n\\end{figure}') });
      await page.waitFor(`document.querySelectorAll('#doc .seg.figure img').length === 2 && [...document.querySelectorAll('#doc .seg.figure img')].every((i) => i.naturalWidth)`, 90000, 'the pictures');
      const [a, b] = await page.eval(`[...document.querySelectorAll('#doc .seg.figure img')].map((i) => i.naturalWidth)`);
      if (Math.abs(a / b - 1.2) > 0.03) throw new Error(`the wide one is ${(a / b).toFixed(2)} times the full one`);
    },
    async 'conversions: captions outside a figure, starred and sub-paragraphs, spaces in \\texttt'(env, page) {
      const src = paper('\\begin{minipage}{5cm}\nBox.\n\\end{minipage}\n\\captionof{figure}{Words of \\emph{it}.}\n\\label{fig:o}\n\n\\paragraph*{Thanks.} To all.\n\n\\subparagraph{Small.} And this.\n\nThe \\texttt{key:\\,value\\_x} here.');
      await reopen(env, page, { 'main.tex': src, 'main.aux': aux([['fig:o', '4', 'figure']]) });
      const t = await shows(page);
      has(t, 'Figure 4. Words of it.'); has(t, 'Thanks. To all.'); has(t, 'Small. And this.'); hasNot(t, '\\,'); has(t, 'value_x');
      eq(await style(page, '#doc .parhead', 'fontWeight'), '700', 'a starred paragraph is bold');
      await page.select('Thanks', 'end'); await page.type(' again'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('Thanks', 'Thanks again'), 'main.tex');
    },
    async 'conversions: \\tikz up to its semicolon, tabbing with macros of its own, tabularx in the text'(env, page) {
      const src = paper('A mark \\tikz[baseline] \\draw (0,0) rectangle (1em,1ex); here.\n\n\\begin{tabbing}\n\\newcommand{\\ind}{xx}\\ind \\= one \\\\\n \\> two\n\\end{tabbing}\n\n\\begin{tabularx}{.9\\textwidth}{c X}\na & b \\\\\n\\end{tabularx}',
        '\\usepackage{tikz,tabularx}\n\\newcommand{\\ind}{yy}\n');
      await reopen(env, page, { 'main.tex': src });
      await page.waitFor(`document.querySelectorAll('#doc .chip.snippet.drawn').length === 3`, 90000, 'the pictures of the three').catch(async (e) => { throw new Error(e.message + ': ' + await page.eval(`[...document.querySelectorAll('#doc .chip.snippet:not(.drawn)')].map((c) => c.title.slice(0, 200)).join(' || ')`)); });
      hasNot(await shows(page), 'rectangle');
      await page.select('here', 'end'); await page.type(' now'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('here', 'here now'), 'main.tex');
    },
    async 'conversions: small capitals in a formula, and the arrow of \\sample'(env, page) {
      await reopen(env, page, { 'main.tex': paper('Run $\\textsc{Mix}(x)$ and $x \\sample S$ now.', '\\usepackage[operators]{cryptocode}\n') });
      const t = await page.eval(`[...document.querySelectorAll('#doc .chip.math .katex-html')].map((c) => c.textContent.replace(/[\\u200b\\u00a0\\s]/g, '')).join(' ')`);
      has(t, 'MIX(x)'); has(t, 'x←$S');
      eq(await page.eval(`document.querySelectorAll('#doc .katex-error').length`), 0, 'formulas that failed');
    },
    async 'conversions: wrapped and turned figures are figures'(env, page) {
      const src = paper('Before.\n\n\\begin{wrapfigure}{r}{0.4\\textwidth}\n  \\fbox{A box}\n\n  more\n  \\caption{Beside the text}\\label{f:w}\n\\end{wrapfigure}\nThe text around it.\n\n\\begin{sidewaystable}\n  \\begin{tabular}{c}turned\\end{tabular}\n  \\caption{On its side}\n\\end{sidewaystable}\n\nAfter.',
        '\\usepackage{wrapfig,rotating}\n');
      await reopen(env, page, { 'main.tex': src });
      await page.waitFor(`document.querySelectorAll('#doc .seg.figure img, #doc .seg.table img').length >= 2`, 90000, 'both pictures');
      const t = await shows(page);
      hasNot(t, '0.4'); hasNot(t, 'textwidth'); has(t, 'Figure 1. Beside the text'); has(t, 'Table 1. On its side');
      await page.select('Beside the text', 'end'); await page.type(' here'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('Beside the text', 'Beside the text here'), 'main.tex');
    },
    async 'conversions: subequations carry the numbers of the paper'(env, page) {
      const src = paper('\\begin{equation}a\\end{equation}\n\n\\begin{equation}b\\end{equation}\n\n\\begin{subequations}\\label{e:s}\n\\begin{align}\nx &= 1 \\label{e:a}\\\\\ny &= 2 \\label{e:b}\n\\end{align}\n\\end{subequations}\n\nBy \\eqref{e:b}.\n\n\\begin{equation}c\\end{equation}\n\n\\begin{equation}d\\tag{\\ref{e:a}\'}\\label{e:t}\\end{equation}\n\nAnd \\eqref{e:t}.');
      await reopen(env, page, { 'main.tex': src, 'main.aux': aux([['e:s', '3', 'equation'], ['e:a', '3a', 'equation'], ['e:b', '3b', 'equation'], ['e:t', "\\ref {e:a}'", 'equation']]) });
      await page.waitFor(`document.querySelectorAll('#doc .chip.snippet.drawn').length === 1`, 90000, 'the picture of the subequations');
      const t = await shows(page);
      has(t, 'By (3b)'); has(t, "And (3a')");
      eq(await page.eval(`[...document.querySelectorAll('#doc .chip.math.display .katex-html .tag')].slice(0, 3).map((x) => x.textContent.replace(/[^0-9()]/g, '')).join(' ')`), '(1) (2) (4)', 'numbers around it');
      const py = require('child_process').execFileSync('python3', ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(path.join(__dirname, '../..'))}); import server
L = {'k': {'v': '3a'}, 's': {'v': '2.13'}}
print(server.equation_start(r'\\begin{subequations}\\label{k}', L).strip()); print(server.equation_start(r'\\begin{align}\\label{s}', L).strip()); print('tagform' in server.equation_start(r'\\begin{align}x', L))`]).toString();
      eq(py, '\\setcounter{equation}{2}\\def\\theequation{\\arabic{equation}}%\n\\setcounter{equation}{12}\\def\\theequation{2.\\arabic{equation}}%\nTrue\n', 'where the count starts');
    },
    async 'conversions: every author of an OASIcs paper, and the footnote of one is counted'(env, page) {
      if (!kpse('lipics-v2021.cls')) return;
      const src = '\\documentclass{oasics-v2021}\n\\title{A title}\n\\author{Ann One\\footnote{Corresponding}}{Uni A}{a@a.org}{}{}\n\\author{Bob Two}{Uni B}{b@b.org}{}{}\n\\begin{document}\n\\maketitle\nText\\footnote{Second.} here.\n\\end{document}\n';
      await reopen(env, page, { 'main.tex': src, 'oasics-v2021.cls': '\\ProvidesClass{oasics-v2021}\\LoadClassWithOptions{lipics-v2021}\n' });
      const t = await shows(page);
      has(t, 'Ann One'); has(t, 'Bob Two');
      eq(await page.eval(`document.querySelector('#doc .chip.fnote').textContent`), '2', 'the footnote');
    },
    async 'conversions: a proof that ends in a formula has its box'(env, page) {
      await reopen(env, page, { 'main.tex': paper('\\begin{proof}\nSo it is\n\\[ a = b. \\]\n\\end{proof}\n\nAfter.', '\\usepackage{amsthm}\n') });
      has(await shows(page), '∎');
    },
    async 'conversions: the numbers of nested lists, and labels of the paper\'s own'(env, page) {
      const list = (opt, body) => `\\begin{enumerate}${opt}\n${body}\\end{enumerate}\n`;
      const src = paper(list('', '\\item a1\n' + list('', '\\item b1\n\\item b2\n' + list('', '\\item c1\n\\item c2\n')) + '\\item a2\n\\item[x)] own\n\\item a3\n') + '\nText.\n\n' +
        list('[label=\\textbf{Step \\Alph*:}, start=2]', '\\item d1\n\\item d2\n') + '\nText.\n\n' + list('[label=(\\roman*)]', '\\item e1\n') + '\nText.\n\n' + list('[resume,label=(\\roman*)]', '\\item e2\n'),
        '\\usepackage{enumitem}\n');
      const marks = `[...document.querySelectorAll('#doc .itemmark')].map((m) => m.textContent.trim()).join(' ')`;
      await reopen(env, page, { 'main.tex': src });
      eq(await page.eval(marks), '1. (a) (b) i. ii. 2. x) 3. Step B: Step C: (i) (ii)');
      // a new item is counted at once, and so are those after it
      await page.select('b1', 'end'); await page.key('Enter'); await page.type('new'); await sleep(200);
      eq(await page.eval(marks), '1. (a) (b) (c) i. ii. 2. x) 3. Step B: Step C: (i) (ii)', 'after a new item');
      await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('\\item b1\n', '\\item b1\n\\item new\n'), 'main.tex');
      // the paper's own, and the short form of the enumerate package
      await reopen(env, page, { 'main.tex': paper(list('', '\\item a\n' + list('[i)]', '\\item b\n\\item c\n')), '\\usepackage{enumerate}\n\\renewcommand{\\labelenumi}{[\\theenumi]}\n\\renewcommand{\\theenumi}{\\Roman{enumi}}\n') });
      eq(await page.eval(marks), '[I] i) ii)', 'own labels');
      await reopen(env, page, { 'main.tex': paper(list('', '\\item a\n' + list('', '\\item b\n')), '', 'IEEEtran') });
      eq(await page.eval(marks), '1) a)', 'IEEEtran');
    },
    async 'conversions: a reference to an item at depth, a subsection of the appendix, shared counters, \\proof'(env, page) {
      const src = paper('\\begin{definition} \\label{d}\nA thing.\n\\end{definition}\n\n\\begin{lemma}\nOther.\n\\end{lemma}\n\n\\proof\nClear.\n\\endproof\n\nSee \\cref{i}, \\autoref{s}, \\autoref{a}.',
        '\\usepackage{amsthm,aliascnt,hyperref,cleveref}\n\\newtheorem{theorem}{Theorem}[section]\n\\newaliascnt{lemma}{theorem}\n\\newtheorem{lemma}[lemma]{Lemma}\n\\newaliascnt{definition}{theorem}\n\\newtheorem{definition}[definition]{Definition}\n');
      await reopen(env, page, { 'main.tex': src, 'main.aux': aux([['d', '1.4', 'definition'], ['i', '3g', 'enumii'], ['s', 'B.2', 'subsection'], ['a', 'C', 'appendix']]) + '\\newlabel{i@cref}{{[enumii][7][3]3g}{[1][1][]1}}\n' });
      const t = await shows(page);
      has(t, 'Definition 1.4. A thing.'); has(t, 'Lemma 1.5. Other.'); has(t, 'Proof. Clear. ∎');
      has(t, 'See item 3g, subsection B.2, Appendix C.');
    },
    async 'conversions: \\footnotemark and its \\footnotetext are one footnote, and acmart numbers its lists (1)'(env, page) {
      await reopen(env, page, { 'main.tex': paper('One\\footnotemark{} and\n\\footnotetext{Its text.}\ntwo\\footnote{Second.} and\\footnotemark[1] and\\footnote{Third.}.\n\n\\begin{enumerate}\n\\item a\n\\end{enumerate}', '', 'acmart') });
      eq(await page.eval(`[...document.querySelectorAll('#doc .chip.fnote')].map((c) => c.textContent + (c.classList.contains('fntext') ? 't' : '')).join(' ')`), '1 1t 2 1 3', 'the numbers');
      eq(await page.eval(`document.querySelector('#doc .itemmark').textContent.trim()`), '(1)', 'the item');
    },
    async 'conversions: a list in a theorem stays in italics over its paragraphs, and \\proof of the paper is its own'(env, page) {
      await reopen(env, page, { 'main.tex': paper('Text.\n\n\\begin{theorem}\nFirst\n\\begin{enumerate}\n\\item one\n\n\\item two\n\n\\item three\n\\end{enumerate}\n\nLast words.\n\\end{theorem}\n\nOutside \\proof{x} it.', '\\newtheorem{theorem}{Theorem}\n\\newcommand{\\proof}[1]{claim #1}\n') });
      for (const w of ['one', 'two', 'three', 'Last words']) eq(await slant(page, w), 'italic', w);
      eq(await slant(page, 'Outside'), 'normal', 'after it');
      const t = await shows(page); has(t, 'Outside claim x it.'); hasNot(t, 'Proof');
    },
    async 'conversions: anchors in a heading, links in the text, a label used twice, a small dollar in an arrow'(env, page) {
      const src = paper('\\subsection{\\texorpdfstring{\\protect\\hypertarget{anchor-1}{}{}Why powers}{Why powers}}\nSee \\hyperlink{anchor-1}{the part above} and $x \\rs y$.\n\n\\begin{equation}a\\label{e:x}\\end{equation}\n\n\\begin{equation}b\\label{e:y}\\end{equation}\n\n\\begin{equation}c\\label{e:x}\\end{equation}',
        '\\usepackage{hyperref}\n\\newcommand{\\rs}{{\\mbox{\\tiny${\\$}$\\normalsize}}\\rightarrow}\n');
      await reopen(env, page, { 'main.tex': src, 'main.aux': aux([['e:x', '3', 'equation'], ['e:y', '2', 'equation']]) });
      const t = await shows(page);
      hasNot(t, 'anchor-1'); has(t, 'Why powers'); has(t, 'See the part above and');
      eq(await page.eval(`[...document.querySelectorAll('#doc .chip.math.display .katex-html .tag')].map((x) => x.textContent.replace(/[^0-9()]/g, '')).join(' ')`), '(1) (2) (3)', 'the numbers');
      has(await page.eval(`JSON.stringify(DOC.macros['\\\\rs'])`), 'scriptscriptstyle');
      await page.select('See', 'end'); await page.type(' also'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('See', 'See also'), 'main.tex');
    },
    async 'conversions: a box wider than its minipage is shown to its right edge'(env, page) {
      await reopen(env, page, { 'main.tex': paper('Before\n\\begin{minipage}{3em}\n\\mbox{aaaaaaaaaaaaaaaaaaaaaaaa}\n\\end{minipage}\nafter.\n\n\\begin{minipage}{3em}\nb\n\\end{minipage}') });
      await page.waitFor(`document.querySelectorAll('#doc .chip.snippet.drawn').length === 2`, 90000, 'both boxes');
      const w = await page.eval(`[...document.querySelectorAll('#doc .chip.snippet.drawn')].map((c) => c.getBoundingClientRect().width)`);
      eq(w[0] > w[1] * 3, true, 'the wide one has room: ' + w.join(' '));
    },
    async 'conversions: what \\ignore{...} swallows over several paragraphs is marked as not in the PDF'(env, page) {
      const src = paper('Shown.\n\n\\ignore{\nOld words.\n\n\\subsection{Old part}\n\nMore {old} words.\n\n}\n\nShown again.', '\\newcommand{\\ignore}[1]{}\n');
      await reopen(env, page, { 'main.tex': src });
      const off = (w) => page.eval(`(() => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) if (t.data.includes(${JSON.stringify(w)}) && t.parentElement.closest('.seg')) return !!t.parentElement.closest('.leftout') || LEFT_OUT.some((r) => r.intersectsNode(t)); return 'none'; })()`);
      for (const [w, want] of [['Shown.', false], ['Old words', true], ['Old part', true], ['More', true], ['Shown again', false]]) eq(await off(w), want, w);
      hasNot(await shows(page), '\\ignore{');
      await page.select('Shown again', 'end'); await page.type(' now'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('Shown again', 'Shown again now'), 'main.tex');
    },
    async 'conversions: \\captionof in a wrapped figure is its caption'(env, page) {
      await reopen(env, page, { 'main.tex': paper('Text.\n\n\\begin{wrapfigure}{r}{0.4\\textwidth}\n\\fbox{x}\n\\captionof{figure}{Words of it}\n\\end{wrapfigure}\nMore.', '\\usepackage{wrapfig,capt-of}\n') });
      has(await shows(page), 'Words of it'); hasNot(await shows(page), 'captionof');
      await page.waitFor(`document.querySelectorAll('#doc .seg.figure img').length === 1`, 60000, 'its picture');
    },
    async 'conversions: bullets of the class and of the paper'(env, page) {
      const list = '\\begin{itemize}\n\\item one\n\\begin{itemize}\n\\item two\n\\end{itemize}\n\\end{itemize}';
      const marks = () => page.eval(`JSON.stringify([...document.querySelectorAll('#doc .chip.item .itemmark')].map((x) => x.textContent.trim()))`);
      for (const [cls, pre, want] of [['llncs', '', ['–', '•']], ['article', '', ['•', '–']], ['article', '\\renewcommand{\\labelitemi}{--}\n\\renewcommand\\labelitemii{$\\circ$}\n', ['–', '∘']], ['article', '\\renewcommand{\\labelitemi}{\\mine{x}}\n', ['•', '–']]]) {
        const src = paper(list, pre, cls);
        await reopen(env, page, { 'main.tex': src });
        eq((await marks()).replace(/∘[^"]*/, '∘'), JSON.stringify(want), cls + ' ' + pre);
        await page.select('one', 'end'); await page.type(' more'); await page.save(); await sleep(300);
        eq(env.read('main.tex'), src.replace('one', 'one more'), 'main.tex');
      }
    },
    async 'conversions: the title of a statement on the line after its \\begin'(env, page) {
      const src = paper('\\begin{theorem}\n    [Clocks agree]\n    \\label{t}\nWords of it.\n\\end{theorem}\n\n\\begin{theorem}\n\n[A] stays text.\n\\end{theorem}', '\\newtheorem{theorem}{Theorem}\n');
      await reopen(env, page, { 'main.tex': src });
      has(await shows(page), 'Theorem 1 (Clocks agree).'); hasNot(await shows(page), '[Clocks');
      has(await shows(page), '[A] stays text');
      await page.select('Words of it', 'end'); await page.type(' typed'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('Words of it', 'Words of it typed'), 'main.tex');
    },
    async 'conversions: \\cref that prints what \\Cref does has its capital'(env, page) {
      const body = '\\begin{equation}\\label{e}\nx\n\\end{equation}\nSee \\cref{e}.';
      for (const [pre, want] of [['', 'eq. (1)'], ['\\AtBeginDocument{\\let\\cref\\Cref}\n', 'Equation (1)']]) {
        await reopen(env, page, { 'main.tex': paper(body, '\\usepackage{cleveref}\n' + pre), 'main.aux': aux([['e', 1, 'equation']]) });
        eq(await page.eval(`document.querySelector('#doc .chip.ref').textContent.replace(/\\u00a0/g, ' ')`), want, pre);
      }
    },
    async 'conversions: a turned sign is drawn by LaTeX, as it is turned'(env, page) {
      await reopen(env, page, { 'main.tex': paper('Runs $K \\toright x$ and $a \\to b$.', '\\usepackage{graphicx}\n\\newcommand{\\toright}{\\rotatebox[origin=c]{-180}{$\\leftarrow$}}\n') });
      await page.waitFor(`document.querySelectorAll('#doc .chip.math.viatex.drawn').length === 1`, 60000, 'the turned one');
      eq(await page.eval(`document.querySelectorAll('#doc .chip.math').length`), 2, 'formulas');
    },
    async 'conversions: the contents list shows a formula once and a macro as its words'(env, page) {
      await reopen(env, page, { 'main.tex': paper('Text.\n\n\\section{$\\prf{enc}$: Range}\nText.\n\n\\section{\\Tool and more}\nText.', '\\usepackage{xspace}\n\\newcommand{\\prf}[1]{\\ensuremath{\\Pi^{\\mathtt{#1}}}}\n\\newcommand{\\Tool}{Promo\\xspace}\n') });
      eq(await page.eval(`JSON.stringify(paperItems('contents').map((x) => x.text))`), JSON.stringify(['One', 'Πenc: Range', 'Promo and more']), 'contents');
    },
    async 'conversions: a subtitle in the brackets of \\title'(env, page) {
      await reopen(env, page, { 'main.tex': '\\documentclass{article}\n\\title[running = {Short},\nsubtitle = {Second line}\n]{First line}\n\\author{A. Writer}\n\\begin{document}\n\\maketitle\nText.\n\\end{document}\n' });
      eq(await page.eval(`(document.querySelector('.subtitle') || {}).textContent`), 'Second line', 'subtitle');
    },
  };
};
