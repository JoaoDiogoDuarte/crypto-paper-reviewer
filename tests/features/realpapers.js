// Tests from opening real papers: what broke, each on a small example of its own.
'use strict';
const fs = require('fs');
const path = require('path');
module.exports = ({ eq, has, hasNot, sleep, waitHttp, MAIN }) => {
  // the paper with other files, the server and the page started again
  const reopen = async (env, page, files, config) => {
    await env.stopServer();
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    fs.writeFileSync(path.join(env.state, 'config.json'), JSON.stringify(config || { build: 'true' }));
    await env.startServer();
    await page.send('Page.navigate', { url: `http://127.0.0.1:${env.port}/` });
    await sleep(200);
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof AUXVER !== 'undefined' && AUXVER > 0 && typeof PANELS !== 'undefined'`, 15000, 'the page');
  };
  const paper = (body, pre = '') => `\\documentclass{article}\n\\usepackage{amsmath}\n${pre}\\begin{document}\n\\section{One}\n${body}\n\\end{document}\n`;
  const waitState = async (env, want, ms = 40000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(150)) {
      const s = await (await fetch(`http://127.0.0.1:${env.port}/api/state`)).json();
      if (s.build.state === want) return s.build;
    }
    throw new Error('the build never was: ' + want);
  };
  return {
    async 'real papers: a preview that arrives is no edit, and < > and no-break spaces stay as typed'(env, page) {
      const src = paper('Time\u00a0is <\u00a05 or > 3 here, \\frobnicate{a} indeed.\n\n\\begin{center}\n  \\fbox{x}\n\n \\end{center}\n\nLast\u200b words.',
        '\\newcommand{\\frobnicate}[1]{\\fbox{\\rule{1em}{1ex}#1}}\n');
      await reopen(env, page, { 'main.tex': src });
      await page.waitFor(`document.querySelectorAll('#doc .chip.snippet.drawn').length >= 1`, 60000, 'the picture of the command');
      await sleep(300);
      eq(await page.eval(`(flushEdits(), ORDER.filter((s) => s.touched).length)`), 0, 'blocks taken for edited');
      await page.save();
      eq(env.read('main.tex'), src, 'saved without an edit');
      // an edit in the same paragraphs leaves the rest of them
      await page.select('indeed', 'end'); await page.type(' so');
      await page.select('Last', 'end'); await page.type('ing');
      await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('indeed', 'indeed so').replace('Last', 'Lasting'), 'saved after two edits');
    },
    async 'real papers: a blank line before \\end{center} survives an edit beside it'(env, page) {
      const src = paper('\\begin{center}\n  Some words here.\n\n \\end{center}');
      await reopen(env, page, { 'main.tex': src });
      await page.select('Some words', 'end'); await page.type(' more');
      await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('Some words', 'Some words more'), 'main.tex');
    },
    async 'real papers: a figure or a command LaTeX cannot draw does not take the others with it'(env, page) {
      const fig = (t, l) => `\\begin{figure}\n${t}\n\\caption{Caption ${l}}\n\\end{figure}`;
      await reopen(env, page, { 'main.tex': paper([fig('\\fbox{good one}', 'A'), fig('\\nosuchcommand', 'B'), fig('\\fbox{good two}', 'C'),
        'Words \\boxa{x} and \\boxbad{y} and \\boxb{z}.'].join('\n\n'),
      '\\newcommand{\\boxa}[1]{\\fbox{\\rule{1em}{1ex}#1}}\\newcommand{\\boxb}[1]{\\fbox{\\rule{2em}{1ex}#1}}\\newcommand{\\boxbad}[1]{\\undefinedthing\\rule{1em}{1ex}#1}\n') });
      await page.waitFor(`document.querySelectorAll('#doc .seg.figure img').length === 2 && document.querySelectorAll('#doc .chip.snippet.drawn').length === 2`, 90000, 'the pictures of the good ones');
      await page.eval(`load(true)`); await sleep(500);
      has(await page.pageText(), 'could not draw this alone: Undefined control sequence', 'why the third is missing');
    },
    async 'real papers: macros with an optional argument, unbraced bodies, delimiters and cryptocode options in formulas'(env, page) {
      await reopen(env, page, { 'main.tex': paper('One $\\Adv{x} + \\Adv[B]{x}$, two $\\eps$, three $\\abs*{y}$, four $\\pk + \\negl + \\negl[n]$.\n\nA definition here: \\newcommand{\\late}{\\mathsf{late}} and $\\late$.',
        '\\usepackage[keys,asymptotics,lambda,operators]{cryptocode}\n\\usepackage{mathtools}\n\\newcommand{\\Adv}[2][A]{\\mathsf{Adv}_{#1}(#2)}\n\\newcommand\\eps\\varepsilon\n\\DeclarePairedDelimiter\\abs{\\lvert}{\\rvert}\n') });
      const shown = await page.eval(`[...document.querySelectorAll('#doc .chip.math')].map((c) => (c.querySelector('.katex-html') || c).textContent.replace(/[\\u200b\\s]/g, '')).join(' ')`);
      hasNot(shown, '\\', 'a command as text');
      has(shown, 'AdvA', 'the default'); has(shown, 'AdvB', 'the argument given'); has(shown, 'late', 'defined in the text');
      eq(await page.eval(`document.querySelectorAll('#doc .katex-error, #doc .katex [style*="#cc0000"]').length`), 0, 'errors');
    },
    async 'real papers: a formula KaTeX cannot show is typeset by LaTeX, and saves as it was'(env, page) {
      const src = paper('Here is $a \\strange b$ inline.\n\n\\begin{eqnarray*}\na & = & b \\\\\nc & = & d\n\\end{eqnarray*}', '\\newcommand{\\strange}{\\mathrel{\\vcenter{\\hbox{\\rule{1em}{1ex}}}}}\n');
      await reopen(env, page, { 'main.tex': src });
      await page.waitFor(`document.querySelector('#doc .chip.viatex.drawn img')`, 60000, 'the formula by LaTeX');
      eq(await page.eval(`document.querySelectorAll('#doc .chip.display .katex-error').length`), 0, 'eqnarray* in KaTeX');
      await page.select('inline', 'end'); await page.type(' too'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('inline', 'inline too'), 'main.tex');
    },
    async 'real papers: font switches, lone braces, \\\\ and the contents show no LaTeX'(env, page) {
      await reopen(env, page, { 'main.tex': paper('\\tableofcontents\n\n{\\bf Strong} words\\\\[2pt] on two lines\\footnotemark{}.\\footnotetext{The note.}\n\n{\n\nInside a group.\n\n}') });
      const text = await page.pageText();
      for (const raw of ['\\', '{', '}', '2pt']) hasNot(text, raw, 'raw LaTeX');
      eq(await page.eval(`getComputedStyle([...document.querySelectorAll('#doc .chip')].find((c) => c.textContent === ' Strong' || c.textContent.trim() === 'Strong')).fontWeight`), '700', 'the bold group');
    },
    async 'real papers: a longtable with blank lines, [H] in two columns, and a drawing whose own macros stay its own'(env, page) {
      const src = paper('Before.\n\n\\begin{longtable}{l l}\n\\caption{Long one}\\label{tab:long}\\\\\n\\hline\nHead & Two \\\\\n\\endfirsthead\nLater & \\\\\n\\endhead\n\\hline\n\\endlastfoot\n\nA & B \\\\\n\nC & D \\\\\n\\end{longtable}\n\n\\begin{algorithm}\n\\KwData{x}\nstep\\;\n\\end{algorithm}\n\nAfter \\boxa{x}.\n\n\\begin{figure}\n\\def\\c{3}\\def\\n{4}\\fbox{\\c\\n}\n\\caption{C}\n\\end{figure}\n\nThen \\boxa{\\c{c}}.',
        '\\usepackage{longtable}\\usepackage[ruled]{algorithm2e}\n\\newcommand{\\boxa}[1]{\\fbox{\\rule{1em}{1ex}#1}}\n').replace('\\documentclass{', '\\documentclass[twocolumn]{');
      await reopen(env, page, { 'main.tex': src });
      await page.waitFor(`document.querySelectorAll('#doc .chip.snippet.drawn').length === 4 && document.querySelector('#doc .seg.figure img')`, 90000, 'the four pictures and the figure');
      hasNot(await page.pageText(), '\\endhead', 'raw LaTeX');
      await page.save(); eq(env.read('main.tex'), src, 'saved without an edit');
    },
    async 'real papers: a heading may be indented or have spaces, and a figure with parts shows its own caption and number'(env, page) {
      const src = paper('Words.\n\n  \\section {Two}\\label{sec:two}\n  Text two.\n\n\\begin{figure}\n\\begin{subfigure}{.4\\textwidth}\\fbox{a}\\caption{Part a}\\label{fig:a}\\end{subfigure}\n\\caption{The whole}\\label{fig:whole}\n\\end{figure}', '\\usepackage{subcaption}\n');
      await reopen(env, page, { 'main.tex': src });
      eq(await page.eval(`ORDER.filter((s) => s.kind === 'heading').length`), 2, 'headings');
      eq(await page.eval(`document.querySelector('#doc .figure .caption [contenteditable]').textContent`), 'The whole', 'the caption');
      await page.select('Two', 'end'); await page.type(' more'); await page.save(); await sleep(300);
      eq(env.read('main.tex'), src.replace('{Two}', '{Two more}'), 'main.tex');
    },
    async 'real papers: Enter in the middle of a word of a list item, then Backspace, gives the word back'(env, page) {
      const src = paper('\\begin{itemize}\n  \\item In some cases here.\n  \\item Last one.\n\\end{itemize}');
      await reopen(env, page, { 'main.tex': src });
      for (const at of ['In so', 'In some']) {
        await page.select(at, 'end'); await page.key('Enter');
        eq(await page.eval(`document.querySelectorAll('#doc .chip.item').length`), 3, 'items after Enter');
        await page.key('Backspace'); await page.type('X'); await page.save(); await sleep(300);
        eq(env.read('main.tex'), src.replace(at, at + 'X'), 'main.tex after ' + at);
        await page.key('Backspace'); await page.save(); await sleep(300);
        eq(env.read('main.tex'), src, 'as before');
      }
    },
    async 'real papers: two spaces the author wrote stay when the paragraph is edited'(env, page) {
      const src = paper('This implies  $a \\le  b$ here  and there.');
      await reopen(env, page, { 'main.tex': src });
      await page.select('there', 'end'); await page.type('  more'); await page.save(); await sleep(300);
      const now = env.read('main.tex');
      has(now, 'This implies  $a \\le  b$ here  and there', 'the author\'s spaces'); hasNot(now, 'there  more', 'typed ones are tidied');
    },
    async 'real papers: formulas without a label have the number of the PDF, or none where it is not known'(env, page) {
      const eqn = (t, l) => `\\begin{equation}${l ? `\\label{${l}}` : ''}\n${t}\n\\end{equation}`;
      const body = [eqn('a=1'), 'Text.', eqn('b=2', 'e:b'), 'Text.', '\\begin{align}\nc&=3\\\\\nd&=4\\notag\\\\\ne&=5\n\\end{align}', 'Text.', eqn('f=6', 'e:f'), 'Text.', eqn('g=7')].join('\n');
      const tags = () => page.eval(`[...document.querySelectorAll('#doc .chip.math.display')].map((c) => [...c.querySelectorAll('.katex-html .tag, .katex-html .eqn-num')].map((t) => t.textContent.replace(/[^0-9.]/g, '')).join('')).join(' ')`);
      await reopen(env, page, { 'main.tex': paper(body) }, {});
      await page.eval(`requestBuild(false)`); await waitState(env, 'ok'); await page.eval(`load(true)`); await sleep(500);
      eq(await tags(), '1 2 34 5 6', 'the numbers');
      // a counter set by hand is counted with it
      await reopen(env, page, { 'main.tex': paper(body.replace('Text.\n\\begin{align}', '\\stepcounter{equation}Text.\n\\begin{align}')) }, {});
      await page.eval(`requestBuild(false)`); await waitState(env, 'ok'); await page.eval(`load(true)`); await sleep(500);
      eq(await tags(), '1 2 45 6 7', 'the numbers after \\stepcounter');
    },
    async 'real papers: accents in braces, the parts of a figure with their captions, alpha labels with braces'(env, page) {
      const src = paper('A na\\"{i}ve caf\\\'{e} and na\\"{\\i}ve \\cite{x}.\n\n\\begin{figure}\n\\begin{subfigure}{.4\\textwidth}\\fbox{a}\\caption{Partone}\\end{subfigure}\n\\caption{The whole}\n\\end{figure}\n\n\\begin{thebibliography}{X}\n\\bibitem[{Sta}21]{x} Someone.\n\\end{thebibliography}', '\\usepackage{subcaption}\n');
      await reopen(env, page, { 'main.tex': src }, {});
      await page.waitFor(`document.querySelector('#doc .seg.figure img')`, 60000, 'the figure');
      await page.eval(`requestBuild(false)`); await waitState(env, 'ok'); await page.eval(`load(true)`); await sleep(500);
      has(await page.pageText(), 'A naïve café and naïve [Sta21]', 'the text');
      const texts = fs.readdirSync(path.join(env.state, 'cache')).filter((f) => f.endsWith('.txt')).map((f) => fs.readFileSync(path.join(env.state, 'cache', f), 'utf8')).join('');
      has(texts, 'Partone', 'the caption of the part is in the picture'); hasNot(texts, 'The whole', 'that of the figure is not');
      await page.save(); eq(env.read('main.tex'), src, 'saved without an edit');
    },
    async 'real papers: a \\label before the \\caption gives no number to the figure, and a proof has the end marks of the PDF'(env, page) {
      const body = ['\\begin{figure}\n\\label{fig:early}\n\\fbox{a}\n\\caption{Early $x$}\n\\end{figure}', '\\begin{figure}\n\\fbox{b}\n\\caption{Late}\\label{fig:late}\n\\end{figure}', '\\begin{proof}\nFirst.\n\\end{proof}', '\\begin{proof}\nSecond. \\qedhere\n\\end{proof}'].join('\n\n');
      const src = paper('Text.\n\n\\section{Two}\n' + body, '\\usepackage{amsthm}\n');
      const marks = () => page.eval(`($('#doc').textContent.match(/∎/g) || []).length`);
      await reopen(env, page, { 'main.tex': src }, {});
      await page.eval(`requestBuild(false)`); await waitState(env, 'ok'); await page.eval(`load(true)`); await sleep(500);
      eq(await page.eval(`[...document.querySelectorAll('#doc .capnum')].map((e) => e.textContent.trim()).join(' ')`), 'Figure 1. Figure 2.', 'the numbers');
      eq(await marks(), 2, 'end marks');
      const ll = src.replace('{article}', '{llncs}').replace('\\usepackage{amsthm}\n', '').replace('\\qedhere', '\\qed');
      await reopen(env, page, { 'main.tex': ll });
      eq(await marks(), 1, 'end marks in llncs');
      await page.save(); eq(env.read('main.tex'), ll, 'saved without an edit');
    },
    async 'real papers: theorems numbered within sections, rows of a split, an empty \\cite'(env, page) {
      const ex = '\\begin{exmp}\nWords.\n\\end{exmp}';
      const src = paper([ex, '\\section{Two}\nSee \\cite{}.', ex, ex.replace('Words', 'More'), '\\begin{align}\\label{e:one}\na=1\n\\end{align}',
        '\\begin{align}\n\\begin{split}\nb&=2\\\\\n&=3\n\\end{split}\n\\end{align}', '\\begin{equation}\\label{e:three}\nc=3\n\\end{equation}'].join('\n\n'), '\\usepackage{amsthm}\n\\newtheorem{exmp}{Example}[section]\n');
      await reopen(env, page, { 'main.tex': src }, {});
      await page.eval(`requestBuild(false)`); await waitState(env, 'ok'); await page.eval(`load(true)`); await sleep(500);
      eq(await page.eval(`[...document.querySelectorAll('#doc .thmhead')].map((e) => e.textContent.trim()).join(' ')`), 'Example 1.1. Example 2.1. Example 2.2.', 'theorems');
      eq(await page.eval(`[...document.querySelectorAll('#doc .katex-html .tag')].map((t) => t.textContent.replace(/[^0-9]/g, '')).join(' ')`), '1 2 3', 'formulas');
      eq(await page.eval(`document.querySelector('#doc .chip.cite').textContent`), '[?]', 'the empty citation');
      eq(await page.eval(`[...document.querySelectorAll('#doc .chip.math.display')].filter((c) => c.scrollWidth > c.clientWidth).length`), 0, 'formulas with a scroll bar');
      await page.save(); eq(env.read('main.tex'), src, 'saved without an edit');
      const ll = paper('\\begin{lemma}\nA.\n\\end{lemma}\n\n\\begin{theorem}\nB.\n\\end{theorem}').replace('{article}', '{llncs}');
      const heads = () => page.eval(`[...document.querySelectorAll('#doc .thmhead')].map((e) => e.textContent.trim()).join(' ')`);
      await reopen(env, page, { 'main.tex': ll });
      eq(await heads(), 'Lemma 1. Theorem 1.', 'llncs');
      await reopen(env, page, { 'main.tex': ll.replace('\\documentclass', '\\documentclass[envcountsame]') });
      eq(await heads(), 'Lemma 1. Theorem 2.', 'llncs with envcountsame');
    },
    async 'real papers: ltablex tables, \\hypertarget around a heading, an algorithm environment of the author'(env, page) {
      const src = paper(['\\hypertarget{two}{%\n\\section{Two}\\label{two}}', '\\begin{tabularx}{\\textwidth}{X c}\nWords & b \\\\\nMore & d\n\\caption{Inside}\\label{t:in}\n\\end{tabularx}',
        '\\begin{steps}{Name}\n  \\State one\n\n  \\If{$x$}\n  \\State two\n\n  \\EndIf\n\\end{steps}', 'Last.'].join('\n\n'),
      '\\usepackage{ltablex,algpseudocode}\n\\newenvironment{steps}[1]{\\textbf{#1}\\begin{algorithmic}[1]}{\\end{algorithmic}}\n');
      await reopen(env, page, { 'main.tex': src });
      await page.waitFor(`document.querySelectorAll('#doc .chip.snippet.drawn').length === 2`, 60000, 'the table and the algorithm as one picture each');
      const text = await page.pageText();
      for (const raw of ['hypertarget', 'State', 'EndIf', 'tabularx']) hasNot(text, raw, 'raw LaTeX');
      await page.save(); eq(env.read('main.tex'), src, 'saved without an edit');
    },
    async 'real papers: with one .bib missing or a mistake in one, the other citations have their numbers and the message says what is wrong'(env, page) {
      const src = paper('See \\cite{here} and \\cite{gone}.\n\n\\bibliographystyle{plain}\n\\bibliography{shared/absent,mine}');
      const good = '@misc{here, author = {A. Author}, title = {Title}, year = {2020}}\n';
      const cites = () => page.eval(`[...document.querySelectorAll('#doc .chip.cite')].map((c) => c.textContent).join(' ')`);
      await reopen(env, page, { 'main.tex': src, 'mine.bib': good }, {});
      await page.eval(`requestBuild(false)`);
      const b = await waitState(env, 'error');
      has(b.message, 'shared/absent', 'the message');
      await page.eval(`load(true)`); await sleep(500);
      eq(await cites(), '[1] [gone]', 'the citations');
      has(await page.eval(`$('#build').textContent`), 'PDF built, but', 'the line under the title');
      await reopen(env, page, { 'main.tex': src.replace('shared/absent,', '').replace(' and \\cite{gone}', ''), 'mine.bib': good + good }, {});
      await page.eval(`requestBuild(false)`);
      has((await waitState(env, 'error')).message, 'BibTeX', 'the message about the entry twice');
      await page.eval(`load(true)`); await sleep(500);
      eq(await cites(), '[1]', 'the citation');
    },
    async 'real papers: a short caption stays out of the picture, and a run-in title is apart from its text'(env, page) {
      const src = paper('\\paragraph{Title.}Text here.\n\n\\begin{table}\n\\caption[Shortone]{Longone of it.}\n\\begin{tabular}{l}Cellword\\end{tabular}\n\\end{table}');
      await reopen(env, page, { 'main.tex': src });
      await page.waitFor(`document.querySelector('#doc .seg.table img')`, 60000, 'the table');
      const texts = fs.readdirSync(path.join(env.state, 'cache')).filter((f) => f.endsWith('.txt')).map((f) => fs.readFileSync(path.join(env.state, 'cache', f), 'utf8')).join('');
      has(texts, 'Cellword', 'the picture'); hasNot(texts, 'Longone', 'the caption in the picture');
      eq(await page.eval(`parseFloat(getComputedStyle(document.querySelector('#doc .parhead')).marginRight) > 3`), true, 'the space after the title');
      await page.save(); eq(env.read('main.tex'), src, 'saved without an edit');
    },
    async 'real papers: a click on a formula opens that one, also with a superscript in the line below'(env, page) {
      const src = paper('Words ' + Array.from({ length: 60 }, (_, n) => '$i$ $M^{k-\\kappa}$ ' + 'a'.repeat(1 + n % 7) + ' $j$ ').join('') + 'end.');
      await reopen(env, page, { 'main.tex': src });
      const wrong = await page.eval(`(() => { const all = [...document.querySelectorAll('#doc .chip.math')]; return all.filter((c) => {
        c.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = c.querySelector('.katex-html .base .mord').getBoundingClientRect(), x = r.left + r.width / 2;
        for (let y = r.top + 3; y < r.bottom - 3; y += .5) { const e = document.elementFromPoint(x, y), h = e && e.closest('.chip'); if (h && h !== c) return true; }
        return false; }).length + ' of ' + all.length; })()`);
      eq(wrong, '0 of 180', 'the formulas covered by another');
      await page.click(`#doc .chip.math[data-src="$M^{k-\\\\kappa}$"] .vlist .mord`);
      await page.waitFor(`!$('#drawer').hidden`, 3000, 'the drawer of a click on the superscript');
      eq(await page.eval(`$('#drawer-src').value`), 'M^{k-\\kappa}', 'its source');
    },
    async 'folder: its Makefile runs only once allowed, asked once, and never for a page without the token'(env, page) {
      const mk = 'all:\n\t@echo ran >> made.txt\n';
      await reopen(env, page, { 'main.tex': paper('Some words.'), Makefile: mk }, {});
      const made = () => fs.existsSync(path.join(env.paper, 'made.txt'));
      await page.select('Some words', 'end'); await page.type(' more'); await page.save();
      await page.waitFor(`!$('#trustbox').hidden`, 15000, 'the question');
      eq(made(), false, 'the Makefile before the answer');
      eq(await page.eval(`$('#doc').contains(document.activeElement)`), true, 'the cursor stays in the text');
      const bare = await fetch(`http://127.0.0.1:${env.port}/api/trust`, { method: 'POST', body: JSON.stringify({ use: true, files: ['Makefile'] }) });
      eq(bare.status, 403, 'an answer without the token');
      has(await page.eval(`$('#trustbox').textContent`), 'echo ran', 'what it would run');
      // without it: plain latexmk
      await page.click('#build'); await sleep(200);
      eq(await page.eval(`document.activeElement.textContent`), 'Build without it', 'the safe answer has the focus');
      await page.key('Enter');
      await waitState(env, 'ok');
      eq(made(), false, 'the Makefile after a no');
      eq(fs.existsSync(path.join(env.paper, 'main.pdf')), true, 'the PDF');
      // asked no more; the menu changes the answer
      await page.eval(`requestBuild(false)`); await waitState(env, 'ok');
      eq(await page.eval(`$('#trustbox').hidden`), true, 'asked once');
      await page.eval(`openSettings('paper')`);
      await page.click('#trustbtn');
      await page.waitFor(`!$('#trustbox').hidden`, 5000, 'the question again');
      await page.click('js:[...document.querySelectorAll("#trustbox button")].find((b) => b.textContent === "Allow for this folder")');
      for (let i = 0; i < 80 && !made(); i++) await sleep(100);
      eq(made(), true, 'the Makefile once allowed');
    },
    async 'folder: a latexmkrc is not run by figures, previews or a build before the answer; a new file asks again'(env, page) {
      const rc = `system('echo ran >> ${path.join('.', 'rc.txt')}');\n`;
      await reopen(env, page, { 'main.tex': paper('Some \\boxa{x} words.\n\n\\begin{figure}\n\\fbox{f}\n\\caption{C}\n\\end{figure}', '\\newcommand{\\boxa}[1]{\\fbox{\\rule{1em}{1ex}#1}}\n'), '.latexmkrc': rc }, {});
      await page.waitFor(`document.querySelector('#doc .chip.snippet.drawn') && document.querySelector('#doc .seg.figure img')`, 60000, 'the pictures');
      await page.eval(`requestBuild(false)`);
      await page.waitFor(`!$('#trustbox').hidden`, 15000, 'the question');
      await page.click('js:[...document.querySelectorAll("#trustbox button")].find((b) => b.textContent === "Build without it")');
      await waitState(env, 'ok');
      eq(fs.existsSync(path.join(env.paper, 'rc.txt')), false, 'the latexmkrc');
      env.write('Makefile', 'all:\n\t@echo x > made.txt\n');
      await page.eval(`requestBuild(false)`);
      await page.waitFor(`!$('#trustbox').hidden`, 15000, 'the question about the new file');
      eq(fs.existsSync(path.join(env.paper, 'made.txt')), false, 'the new Makefile');
    },
  };
};
