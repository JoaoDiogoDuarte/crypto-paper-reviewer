// Tests of what nobody planned for: a paper that reads itself, names LaTeX
// cannot read, a program that is killed in a save.
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, hasNot, sleep }) => {
  const paper = (body) => '\\documentclass{article}\n\\title{Turnips}\n\\author{Ann}\n\\begin{document}\n\\maketitle\n\n' + body + '\n\\end{document}\n';
  const open = async (env, page, files, blank = false) => {
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    await page.eval(`(() => { window.before = true; })()`);
    await page.send('Page.reload');
    await page.waitFor(`!window.before && document.readyState === 'complete' && typeof ORDER !== 'undefined' && (ORDER.length > 0 || ${blank}) && typeof AUXVER !== 'undefined' && AUXVER > 0`, 15000, 'the page');
  };
  const text = (page) => page.eval(`document.querySelector('#doc').textContent`);
  const said = (page) => page.eval(`$('#banner').hidden ? '' : $('#banner').textContent`);
  const press = (page, word) => page.eval(`[...document.querySelectorAll('#banner button')].find((b) => b.textContent.trim() === ${JSON.stringify(word)}).click()`);
  const saved = async (page) => { await page.key('s', { ctrl: true }); await page.waitFor(`!SAVING && editedFiles().length === 0`, 15000, 'the save'); };
  const newFileNamed = async (page, name) => {
    page.dialogAnswer = true;
    await page.eval(`(() => { window.ANSWER = ${JSON.stringify(name)}; $('#files-new').click(); return 1; })()`);
    await sleep(300);
  };
  return {
    async 'misuse: a paper that reads itself is shown, says so, and the line can be taken out'(env, page) {
      const main = paper('First words.\n\n\\input{main}\n\n\\section{Roots}\nLast words.');
      await open(env, page, { 'main.tex': main });
      const t = await text(page);
      has(t, 'First words.', 'before it'); has(t, 'Last words.', 'after it');
      eq(t.split('First words.').length, 2, 'once');
      has(await said(page), 'main.tex reads itself (\\input{main}, line 9)', 'the strip');
      await press(page, 'Take it out');
      await page.waitFor(`$('#banner').hidden`, 4000, 'the strip goes');
      await saved(page);
      hasNot(env.read('main.tex'), '\\input', 'taken out');
      await page.key('z', { ctrl: true });
      await page.waitFor(`!$('#banner').hidden`, 4000, 'and is back with the line');
      eq(await page.eval(`FILES['main.tex'].text`), main, 'undone');
    },
    async 'misuse: files that read each other in a circle are shown once each'(env, page) {
      await open(env, page, { 'main.tex': paper('Top.\n\n\\input{sections/a}\n\n\\input{sections/c}'), 'sections/a.tex': 'Words of a.\n\n\\input{sections/b}\n',
        'sections/b.tex': 'Words of b.\n\n\\input{sections/a}\n\nMore of b.\n', 'sections/c.tex': 'Words of c.\n\n\\input{sections/c}\n' });
      const t = await text(page);
      for (const w of ['Top.', 'Words of a.', 'Words of b.', 'More of b.', 'Words of c.']) eq(t.split(w).length, 2, w);
      has(await said(page), 'reads itself', 'said');
      await press(page, 'Show it');
      await page.waitFor(`SRC.on && $('#srcta').value.includes('\\\\input{sections/')`, 5000, 'the line in the LaTeX view');
    },
    async 'misuse: \\input of itself typed in the LaTeX view: said, and the page stays'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.\n\nLast words.') });
      await page.eval(`(async () => { await toggleSource(true); await openSourceFile('main.tex'); const ta = $('#srcta'); const at = ta.value.indexOf('Last'); ta.focus(); ta.setSelectionRange(at, at); })()`);
      await page.type('\\input{main} ');
      await page.eval(`toggleSource(false)`);
      await saved(page);
      has(env.read('main.tex'), '\\input{main} Last', 'saved as typed');
      has(await said(page), 'reads itself', 'said');
      has(await text(page), 'Last words.', 'the text is there');
    },
    async 'misuse: a file name LaTeX cannot read or the disk cannot hold is refused'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      for (const [name, why] of [['50% a#b', 'cannot read'], ['a\\b', 'cannot read'], ['x'.repeat(300), 'too long']]) {
        await newFileNamed(page, name);
        has(await page.eval(`document.body.innerText`), why, name.slice(0, 20));
        eq(await page.eval(`Object.keys(FILES).join()`), 'main.tex', 'no file');
      }
      await newFileNamed(page, 'notes.tex.tex');
      await saved(page);
      has(env.read('main.tex'), '\\input{notes.tex.tex}', 'its whole name');
      eq(fs.existsSync(path.join(env.paper, 'notes.tex.tex')), true, 'the file');
    },
    async 'misuse: a new file that cannot be written: the reason is said'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`(() => { structural(() => { newFile('${'y'.repeat(300)}.tex', 'Words.\\n'); insertInputAfter(newSectionPlace(null), '${'y'.repeat(300)}.tex'); }); })()`);
      await page.key('s', { ctrl: true });
      await page.waitFor(`!SAVING && /too long/.test($('#banner').textContent)`, 8000, 'the reason');
      hasNot(await said(page), 'not running', 'not that');
    },
    async 'misuse: killed after a save reached the disk: the next save goes through'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); })()`);
      await page.type('new ');
      // the save is written, and its answer is lost with the program
      await page.eval(`(() => { const real = window.fetch; window.fetch = async (u, o) => { if (u !== '/api/save') return real(u, o); await real(u, o); throw new TypeError('Failed to fetch'); }; window.realFetch = real; })()`);
      await page.key('s', { ctrl: true });
      await page.waitFor(`!SAVING && /not running/.test($('#banner').textContent)`, 8000, 'the save fails');
      has(env.read('main.tex'), 'First new words.', 'it is on disk');
      await env.stopServer(); await env.startServer();
      await page.eval(`(() => { window.fetch = window.realFetch; })()`);
      await page.type('good ');
      await page.key('s', { ctrl: true });
      await page.waitFor(`!SAVING && editedFiles().length === 0`, 15000, 'the next save');
      eq(env.read('main.tex'), paper('First new good words.'), 'both');
      eq(await page.eval(`CLASHES.size`), 0, 'no clash');
    },
    async 'misuse: another change on disk after a lost answer is still a clash'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); })()`);
      await page.type('new ');
      await page.interceptSaves('fail');
      await page.key('s', { ctrl: true });
      await page.waitFor(`!SAVING && !$('#banner').hidden`, 8000, 'the save fails');
      await page.interceptSaves(null);
      env.write('main.tex', paper('First other words.'));
      await page.key('s', { ctrl: true });
      await page.waitFor(`!SAVING && CLASHES.size === 1`, 8000, 'the clash');
      eq(env.read('main.tex'), paper('First other words.'), 'not written over');
    },
    async 'misuse: the main file deleted, then a section: said by name, and written again'(env, page) {
      const main = paper('First words.\n\n\\input{sections/a}');
      await open(env, page, { 'main.tex': main, 'sections/a.tex': 'Words of a.\n' });
      fs.unlinkSync(path.join(env.paper, 'main.tex'));
      await page.waitFor(`/main.tex is no longer in the folder/.test($('#banner').textContent)`, 9000, 'main.tex is gone');
      has(await text(page), 'First words.', 'the page stays');
      await page.eval(`(() => { CHECKS.extra = null; CHECKS.run(true); })()`);
      await sleep(3200);
      hasNot(await page.eval(`$('#toasts').textContent`), 'bibliography', 'no wrong reason');
      await press(page, 'Write it again');
      await page.waitFor(`!SAVING && editedFiles().length === 0`, 9000, 'written');
      eq(env.read('main.tex'), main, 'whole');
      await page.waitFor(`$('#banner').hidden`, 9000, 'the strip goes');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('Words of a')); setPaperCaret(s, FILES['sections/a.tex'].text.indexOf('of')); })()`);
      await page.type('new ');
      fs.unlinkSync(path.join(env.paper, 'sections/a.tex'));
      await page.key('s', { ctrl: true });
      await page.waitFor(`/Not saved: a.tex is no longer/.test($('#banner').textContent)`, 9000, 'the section is gone');
      await press(page, 'Write it again');
      await page.waitFor(`!SAVING && editedFiles().length === 0`, 9000, 'written');
      eq(env.read('sections/a.tex'), 'Words new of a.\n', 'with the edit');
    },
    async 'misuse: a section deleted, with and without unsaved edits, is named until it is settled, and not only for a moment'(env, page) {
      const main = paper('First words.\n\n\\input{sections/a}'), gone = /a.tex is no longer in the folder/;
      await open(env, page, { 'main.tex': main, 'sections/a.tex': 'Words of a.\n' });
      fs.unlinkSync(path.join(env.paper, 'sections/a.tex'));
      await page.waitFor(`${gone}.test($('#banner').textContent)`, 9000, 'said without a save');
      has(await text(page), 'Words of a.', 'the page keeps it');
      await press(page, 'Write it again');
      await page.waitFor(`$('#banner').hidden && !SAVING`, 9000, 'the strip goes');
      eq(env.read('sections/a.tex'), 'Words of a.\n', 'there again');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('Words of a')); setPaperCaret(s, FILES['sections/a.tex'].text.indexOf('of')); })()`);
      await page.type('new ');
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); })()`);
      await page.type('two ');
      fs.unlinkSync(path.join(env.paper, 'sections/a.tex'));
      await page.key('s', { ctrl: true });
      await sleep(7000);      // over some turns of the poll, and the build of the save
      has(await said(page), 'a.tex is no longer in the folder', 'still said');
      has(await text(page), 'Words new of a.', 'the edit is on the page');
      await press(page, 'Write it again');
      await page.waitFor(`!SAVING && editedFiles().length === 0`, 9000, 'written');
      eq(env.read('sections/a.tex'), 'Words new of a.\n', 'with the edit');
      hasNot(await page.eval(`$('#toasts').textContent`), 'bibliography', 'no wrong reason');
    },
    async 'misuse: a paper opened without one of its sections says which; not for a file of the preamble'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.\n\n\\input{sections/gone}\n\nLast words.').replace('\\begin{document}', '\\input{glyphtounicode}\n\\begin{document}') });
      await page.waitFor(`!$('#banner').hidden`, 5000, 'the strip');
      has(await said(page), 'main.tex reads sections/gone (line 10), and there is no such file', 'which');
      hasNot(await said(page), 'more', 'only that one');
      env.write('sections/gone.tex', 'Here again.\n');
      await page.waitFor(`$('#banner').hidden && document.querySelector('#doc').textContent.includes('Here again')`, 9000, 'the page takes it in when it is there');
      // an edit kept from before main.tex was emptied: its sections are there, only not read yet
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); })()`);
      await page.type('new ');
      await sleep(1500);
      env.write('main.tex', '');
      await open(env, page, {}, true);
      await page.waitFor(`!$('#banner').hidden`, 5000, 'the draft is offered');
      await press(page, 'Put back');
      await sleep(3000);
      hasNot(await said(page), 'no such file', 'nothing false');
    },
    async 'misuse: a file that may not be read is named; a read-only one is written only on request'(env, page) {
      if (process.getuid && process.getuid() === 0) return;
      const file = () => path.join(env.paper, 'main.tex');
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); })()`);
      await page.type('new ');
      fs.chmodSync(file(), 0o000);
      await page.key('s', { ctrl: true });
      await page.waitFor(`/cannot be read|could not read/.test($('#banner').textContent)`, 9000, 'said');
      hasNot(await said(page), 'not running', 'not that');
      fs.chmodSync(file(), 0o444);
      await page.waitFor(`!SAVING && !/cannot be read/.test($('#banner').textContent)`, 9000, 'readable again');
      await page.key('s', { ctrl: true });
      await page.waitFor(`/main.tex is read-only/.test($('#banner').textContent)`, 9000, 'locked');
      eq(env.read('main.tex'), paper('First words.'), 'nothing written');
      await press(page, 'Save all the same');
      await page.waitFor(`!SAVING && editedFiles().length === 0`, 9000, 'written');
      eq(env.read('main.tex'), paper('First new words.'), 'the edit');
      eq(fs.statSync(file()).mode & 0o777, 0o444, 'still read-only');
    },
    async 'misuse: a merge left open and a file that is no text are named'(env, page) {
      await open(env, page, { 'main.tex': paper('First.\n\n<<<<<<< HEAD\nMine.\n=======\nTheirs.\n>>>>>>> other') });
      has(await said(page), 'main.tex holds a Git merge that was not finished (<<<<<<<, line 9)', 'the merge');
      fs.writeFileSync(path.join(env.paper, 'main.tex'), Buffer.from('\ufeff' + paper('First.'), 'utf16le'));
      await open(env, page, {}, true);
      await page.waitFor(`!$('#banner').hidden`, 5000, 'the strip');
      has(await said(page), 'main.tex is not a text file in UTF-8', 'UTF-16');
      hasNot(await said(page), 'documentclass', 'not a wrong reason');
    },
    async 'misuse: primes and control characters of a paste'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); const d = new DataTransfer();
        d.setData('text/plain', 'k\u2032 and Enc\u2032 and \u03b1\u2033, don\u2032t\u0000\u0007 '); s.edit.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
      await saved(page);
      eq(env.read('main.tex'), paper("First $k'$ and Enc$'$ and $\\alpha''$, don't words."), 'as LaTeX');
    },
    async 'misuse: what is pasted into an open formula goes in once, without control characters'(env, page) {
      await open(env, page, { 'main.tex': paper('We study $x$ here.') });
      await page.click('#doc .math');
      await page.waitFor(`document.activeElement && document.activeElement.id === 'drawer-src'`, 5000, 'the box of the formula');
      await page.key('End');
      await page.eval(`(() => { const d = new DataTransfer(); d.setData('text/plain', '$ + y\u0000\u0007\u200b^2$');
        document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
      await page.key('Enter');
      await saved(page);
      const out = env.read('main.tex');
      eq(out.replace(/x \+ y|x\+ y/, 'x + y'), paper('We study $x + y^2$ here.'), 'in the formula');
    },
    async 'misuse: typing over everything goes under the title, not before it'(env, page) {
      const at = (gap, body) => '\\documentclass{article}\n\\title{T}\n\\author{Ann}\n\\begin{document}\n\\maketitle' + gap + body + '\n\n\\end{document}\n';
      for (const [gap, body] of [['\n', 'First words.\n\nMore words.'], ['\n', '\\begin{abstract}\nShort.\n\\end{abstract}\n\n\\section{One}\nMore words.'], ['\n\n', 'First words.\n\nMore words.']]) {
        await open(env, page, { 'main.tex': at(gap, body) });
        await page.eval(`(() => { const s = ORDER.filter((x) => x.edit).pop(); s.edit.focus(); getSelection().selectAllChildren(s.edit); getSelection().collapseToEnd(); })()`);
        await page.key('End', { ctrl: true });
        await page.key('Home', { ctrl: true, shift: true });
        await page.typeKeys('New start');
        await saved(page);
        eq(env.read('main.tex'), at(gap, 'New start'), 'under the title');
        for (let i = 0; i < 12 && await page.eval(`editedFiles().length === 0 || FILES['main.tex'].text !== ${JSON.stringify(at(gap, body))}`); i++) await page.key('z', { ctrl: true });
        eq(await page.eval(`FILES['main.tex'].text`), at(gap, body), 'undone');
      }
    },
    async 'misuse: _ and ^ in the title are escaped, its formulas stay; a hyphen of a PDF is joined'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.click('#doc h1.doctitle');
      await page.eval(`(() => { const t = document.querySelector('.titleedit'), d = new DataTransfer(); t.select(); d.setData('text/plain', 'Intro-\\nduction for x_1 and 5% & $y_2^3$'); t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
      await page.key('Enter');
      await saved(page);
      has(env.read('main.tex'), '\\title{Introduction for x\\_1 and 5\\% \\& $y_2^3$}', 'the title');
    },
    async 'misuse: a web page pasted into a heading gives its words'(env, page) {
      await open(env, page, { 'main.tex': paper('\\section{Roots}\n\nWords.') });
      await page.eval(`(() => { const s = ORDER.find((x) => x.kind === 'heading'), d = new DataTransfer(); s.edit.focus(); getSelection().selectAllChildren(s.edit); getSelection().collapseToEnd();
        d.setData('text/html', '<h2>Big <em>Title</em></h2><table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>'); d.setData('text/plain', 'Big Title a b c d');
        s.edit.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
      await saved(page);
      const out = env.read('main.tex');
      eq(out.split('\\section').length, 2, out); hasNot(out, 'tabular', 'no table');
      eq(/\\section\{Roots ?Big \\emph\{Title\} a b c d ?\}/.test(out), true, out);
    },
    async 'misuse: a whole document pasted brings its text and the commands it uses, not its title; not into a formula'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.\n\nA formula $x$ here.') });
      const other = '\\documentclass{article}\n\\newcommand{\\foo}[1]{\\textbf{#1}}\n\\newcommand{\\unused}{no}\n\\title{Other}\n\\begin{document}\n\\title{Other}\\maketitle\nIt is \\foo{bold}.\n\\end{document}\n';
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')), d = new DataTransfer(); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); d.setData('text/plain', ${JSON.stringify(other)});
        s.edit.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
      await page.click('#doc .chip.math');
      await page.waitFor(`document.activeElement.matches('#drawer-src')`, 4000, 'the formula');
      const was = await page.eval(`$('#drawer-src').value`);
      await page.eval(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(other)}); $('#drawer-src').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
      eq(await page.eval(`$('#drawer-src').value`), was, 'nothing in the formula');
      has(await page.eval(`$('#toasts').textContent`), 'cannot go into a formula', 'said');
      await page.key('Escape');
      await saved(page);
      const out = env.read('main.tex');
      has(out, '\\newcommand{\\foo}[1]{\\textbf{#1}}\n\\begin{document}', 'the command'); hasNot(out, 'unused', 'only what is used');
      eq(out.split('\\maketitle').length, 2, 'one title'); hasNot(out, 'Other', 'not its title');
      has(out, 'It is \\foo{bold}.', 'the text');
    },
    async 'misuse: \\documentclass deleted, or main.tex emptied: said after the save, and put back'(env, page) {
      const main = paper('First words.');
      await open(env, page, { 'main.tex': main });
      for (const now of [main.replace('\\documentclass{article}\n', ''), '']) {
        await page.eval(`(async () => { await toggleSource(true); await openSourceFile('main.tex'); const t = $('#srcta'); t.focus(); t.select(); document.execCommand(${JSON.stringify(now ? 'insertText' : 'delete')}, false, ${JSON.stringify(now)}); })()`);
        await saved(page);
        has(await said(page), now ? 'main.tex has no \\documentclass' : 'main.tex is empty', 'said');
        await press(page, 'Put it back');
        await page.eval(`[...document.querySelectorAll('.external-actions button')].find((b) => b.textContent === 'Put it back' && b.getClientRects().length).click()`);
        eq(await page.eval(`FILES['main.tex'].text`), main, 'in the page');
        eq(await page.eval(`$('#srcta').value`), main, 'in the LaTeX view');
        await saved(page);
        eq(env.read('main.tex'), main, 'back');
        eq(await said(page), '', 'nothing more is said');
      }
    },
    async 'misuse: a file that is no picture is not added'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`addImages([new File(['no picture'], 'not.png', { type: 'image/png' })], null)`);
      await page.waitFor(`/not.png is not a PNG file/.test($('#banner').textContent)`, 5000, 'said');
      eq(await page.eval(`FILES['main.tex'].text.includes('includegraphics')`), false, 'no figure');
      eq(fs.existsSync(path.join(env.paper, 'figures', 'not.png')), false, 'no file');
    },
    async 'misuse: a program that hangs in a save is named; the save goes through when it answers'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); })()`);
      await page.type('new ');
      env.srv.kill('SIGSTOP');
      try {
        await page.key('s', { ctrl: true });
        await page.waitFor(`/has not answered the save/.test($('#banner').textContent)`, 9000, 'said');
      } finally { env.srv.kill('SIGCONT'); }
      await page.waitFor(`!SAVING && editedFiles().length === 0`, 15000, 'saved');
      await page.waitFor(`!/has not answered/.test($('#banner').hidden ? '' : $('#banner').textContent)`, 3000, 'the message goes');
      eq(env.read('main.tex'), paper('First new words.'), 'the edit');
    },
    async 'misuse: Go to line says what is no number; Paper details says that the program is away'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`(async () => { await toggleSource(true); window.ANSWER = 'abc'; return 1; })()`);
      page.dialogAnswer = true;
      await page.eval(`(() => { SOURCE_ACTIONS.gotoLine(); return 1; })()`);
      await page.waitFor(`/is not a line number/.test($('#toasts').textContent)`, 4000, 'said');
      await env.stopServer();
      await page.eval(`openPaper()`);
      has(await page.eval(`$('#toasts').textContent`), 'does not answer', 'said');
      await env.startServer();
    },
    async 'misuse: a large paste is announced, and arrives'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')), d = new DataTransfer(); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); d.setData('text/plain', 'many roots '.repeat(38000) + 'END ');
        s.edit.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
      has(await page.eval(`$('#toasts').textContent`), 'Pasting 0.4 MB', 'said first');
      await page.waitFor(`document.querySelector('#doc').textContent.includes('END')`, 20000, 'the text');
      await page.waitFor(`!document.querySelector('.toast.working')`, 5000, 'and the message goes');
    },
    async 'misuse: many paragraphs pasted at once do not hold the window for long, and every word arrives'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      // the work on the text alone: 5 MB took some 8 s of it, the same list of lines read again for every paragraph
      const r = await page.eval(`(() => { const p = 'turnips and beans '.repeat(28).trim(), t = Array.from({ length: 10000 }, (_, i) => p + ' ' + i + '.').join('\\n\\n');
        const t0 = performance.now(), src = plainToLatex(t), one = performance.now() - t0, t1 = performance.now(); plainToLatex(t.slice(0, t.length / 5)); return { same: src === t, one, fifth: performance.now() - t1 }; })()`);
      eq(r.same, true, 'the words');
      if (r.one > 12 * r.fifth && r.one > 1500) throw new Error(`five times the text takes ${Math.round(r.one)} ms, a fifth ${Math.round(r.fifth)} ms`);
      const list = await page.eval(`plainToLatex('Before.\\n\\n- one\\n\\n- two\\n\\nAfter.')`);
      has(list, '\\item one', 'a list whose items are paragraphs is one still');
    },
    async 'misuse: a log of 1.2 MB pasted without a blank line comes in soon'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      const r = await page.eval(`(async () => { const s = ORDER.find((x) => x.src.includes('First')), d = new DataTransfer(); setPaperCaret(s, FILES['main.tex'].text.indexOf('words'));
        d.setData('text/plain', Array.from({ length: 2200 }, (_, i) => 'many words of a garden '.repeat(24) + i + '.').join('\\n')); const t0 = performance.now();
        s.edit.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
        const said = !!document.querySelector('.toast.working .turning'); while (document.querySelector('.toast.working')) await new Promise((q) => setTimeout(q, 30));
        commit(); return { said, ms: performance.now() - t0, whole: FILES['main.tex'].text.includes('garden 2199.words'), align: getComputedStyle(s.edit).textAlign }; })()`);
      eq([r.said, r.whole, r.align].join(), 'true,true,left', 'said, whole, not justified');
      if (r.ms > 9000) throw new Error('it took ' + Math.round(r.ms) + ' ms');
    },
    async 'misuse: a formula that never ends: said, LaTeX stopped soon, the others drawn'(env, page) {
      const main = '\\documentclass{article}\n\\newcommand{\\turnip}{\\beet}\n\\newcommand{\\beet}{\\turnip}\n\\begin{document}\nFirst $a+\\turnip$ words.\n\nThen \\fbox{\\rule{3pt}{4pt}} more.\n\\end{document}\n';
      await env.stopServer();
      fs.writeFileSync(path.join(env.state, 'config.json'), '{}');      // (a real build)
      await env.startServer();
      await open(env, page, { 'main.tex': main });
      await page.waitFor(`/LaTeX could not finish a formula and was stopped: .turnip calls itself through .beet and never ends/.test($('#banner').hidden ? '' : $('#banner').textContent)`, 60000, 'said');
      await page.waitFor(`!!document.querySelector('#doc .chip.snippet.drawn img')`, 8000, 'the other one is drawn');
      eq(env.read('main.tex'), main, 'nothing written');
      // and the PDF
      await page.select('words', 'end'); await page.typeKeys(' here'); await saved(page);
      await page.waitFor(`BUILD.state === 'error' && /stopped: .turnip calls itself/.test(BUILD.message) && BUILD.line === 5`, 60000, 'the build says it, with its line').catch(async (e) => { throw new Error(e.message + ': ' + await page.eval(`JSON.stringify(BUILD)`)); });
    },
    async 'misuse: a section renamed by another program is called renamed, and can be read under its new name'(env, page) {
      const main = paper('Top.\n\n\\input{sections/a}\n\nEnd.');
      await open(env, page, { 'main.tex': main, 'sections/a.tex': 'Words of a.\n', 'sections/copy.tex': 'Other words.\n' });
      await page.select('Words of a', 'end'); await page.typeKeys(' mine');
      fs.renameSync(path.join(env.paper, 'sections/a.tex'), path.join(env.paper, 'sections/b.tex'));
      await page.waitFor(`/a.tex was renamed to b.tex by another program/.test($('#banner').textContent)`, 12000, 'renamed');
      await sleep(4500);
      has(await said(page), 'was renamed to b.tex', 'and still said later');
      await press(page, 'Use the new name');
      await page.waitFor(`$('#banner').hidden`, 4000, 'settled');
      has(await text(page), 'Words of a mine', 'the edit is there');
      await saved(page); await sleep(4500);
      eq(env.read('main.tex'), main.replace('sections/a', 'sections/b'), 'the line follows');
      eq(env.read('sections/b.tex'), 'Words of a mine.\n', 'the edit is in it');
      eq(fs.existsSync(path.join(env.paper, 'sections/a.tex')), false, 'no second file');
      eq(await said(page), '', 'nothing left to say');
      has(await text(page), 'Words of a mine', 'on the page');
      await page.key('z', { ctrl: true }); await page.key('z', { ctrl: true });
      await sleep(400);
      has(await text(page), 'Words of a', 'an undo keeps the section');
    },
    async 'misuse: a section that is gone, with a copy that was there before, is not called renamed'(env, page) {
      await open(env, page, { 'main.tex': paper('Top.\n\n\\input{a}\n\nEnd.'), 'a.tex': 'Words of a.\n', 'copy.tex': 'Words of a.\n' });
      fs.unlinkSync(path.join(env.paper, 'a.tex'));
      await page.waitFor(`/a.tex is no longer in the folder/.test($('#banner').textContent)`, 12000, 'gone');
      hasNot(await said(page), 'was renamed', 'not renamed');
    },
    async 'misuse: a save that fails is said in red, until one gets through'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await page.eval(`(() => { const real = fetch; window.fetch = (u, o) => (String(u) === '/api/save' && !window.free ? Promise.resolve(new Response(JSON.stringify({ error: 'could not write main.tex: No space left on device' }), { status: 500 })) : real(u, o)); })()`);
      await page.select('First words', 'end'); await page.typeKeys(' more'); await page.key('s', { ctrl: true });
      await page.waitFor(`/Saving main.tex failed: .*No space left/.test($('#banner').textContent)`, 8000, 'said');
      eq(await page.eval(`$('#banner').classList.contains('critical')`), true, 'red');
      await sleep(4500);
      has(await said(page), 'No space left', 'it stays');
      await page.eval(`window.free = true`);
      await saved(page);
      await page.waitFor(`$('#banner').hidden`, 4000, 'gone after a save');
    },
    async 'misuse: in a window of 400 px no key lies over a name and every × is in its corner'(env, page) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 700, deviceScaleFactor: 1, mobile: false });
      // the header, the Save button too, beside a scroll bar of 10 px
      const past = await page.eval(`(() => { document.documentElement.style.width = '390px'; const r = [...document.querySelectorAll('#bar > button, #views, #words-row')].filter((e) => e.getClientRects().length).map((e) => Math.round(e.getBoundingClientRect().right)); document.documentElement.style.width = ''; return Math.max(...r); })()`);
      if (past > 390) throw new Error('the header ends at ' + past + ' of 390 px');
      await page.eval(`openPaper()`);
      eq(await page.eval(`(() => { const h = document.querySelector('#paperbox .fv-head').getBoundingClientRect(), x = $('#md-close').getBoundingClientRect(); return x.top - h.top < 30 && h.right - x.right < 30; })()`), true, 'the ×');
      await page.key('Escape');
      await page.eval(`(async () => { await toggleSource(true); })()`);
      eq(await page.eval(`[...document.querySelectorAll('#srchead button')].filter((b) => b.getClientRects().length).every((b) => b.getBoundingClientRect().right <= innerWidth)`), true, 'the buttons of the LaTeX view');
      eq(await page.eval(`$('#srcfiles').offsetWidth <= 130`), true, 'room for the text');
      await page.send('Emulation.clearDeviceMetricsOverride');
    },
    async 'misuse: a section that links to itself: the build says so, and works again once it is mended'(env, page) {
      env.write('sections/x.tex', ''); fs.unlinkSync(path.join(env.paper, 'sections/x.tex'));
      fs.symlinkSync('x.tex', path.join(env.paper, 'sections/x.tex'));
      await open(env, page, { 'main.tex': paper('First words.\n\n\\input{sections/x}') });
      const type = async (w) => { await page.eval(`(() => { const s = ORDER.find((x) => x.src.includes('First')); setPaperCaret(s, FILES['main.tex'].text.indexOf('words')); })()`); await page.type(w); await page.key('s', { ctrl: true }); };
      const state = `fetch('/api/state').then((r) => r.json()).then((s) => s.build.state + ' ' + s.build.message)`;
      await type('new ');
      let got = '';
      for (let i = 0; i < 40 && !/^error/.test(got); i++) { await sleep(250); got = await page.eval(state); }
      has(got, 'error could not run build: x.tex', 'said');
      fs.unlinkSync(path.join(env.paper, 'sections/x.tex')); env.write('sections/x.tex', 'Words of x.\n');
      await sleep(500);
      await type('good ');
      for (let i = 0; i < 40 && /^error/.test(got); i++) { await sleep(250); got = await page.eval(state); }
      hasNot(got, 'error', 'it builds again');
    },
    async 'misuse: History brings back a save made before a file was renamed, and before the renaming'(env, page) {
      const main = paper('First words.\n\n\\input{sections/body}\n\nLast words.');
      await open(env, page, { 'sections/body.tex': '\\section{Roots}\n\nOld harvest.\n', 'main.tex': main });
      await page.select('Old harvest', 'start'); await page.type('Very '); await saved(page);
      await page.select('Last words', 'start'); await page.type('My '); await saved(page);
      page.dialogAnswer = true;
      await page.eval(`renameFile('sections/body.tex', 'sections/part.tex')`);
      await page.waitFor(`!!FILES['sections/part.tex'] && document.querySelector('#doc').textContent.includes('Very Old harvest')`, 8000, 'renamed');
      const back = async (row) => {
        await page.eval(`$('#historybtn').click()`);
        await page.waitFor(`HIST.list.length >= 3 && document.querySelectorAll('#history-list .hist-item').length >= 3`, 5000, 'the saves');
        await page.click(`js:document.querySelectorAll('#history-list .hist-item')[${row}]`);
        await page.waitFor(`HIST.cur === HIST.list[${row}] && !!document.querySelector('#history-detail .hist-actions button')`, 5000, 'the save');
        await sleep(300);
        await page.click('#history-detail .hist-actions button');
        await page.waitFor(`$('#historybox').hidden`, 5000, 'brought back');
      };
      await back(0);
      has(await text(page), 'Very Old harvest', 'before the renaming: the section stays');
      has(await said(page), 'Renamed files keep their new name: sections/part.tex', 'said');
      eq(await page.eval(`editedFiles().join()`), '', 'nothing changed');
      await back(1);
      has(await text(page), 'Very Old harvest', 'main.tex of before: the section stays');
      hasNot(await text(page), 'My Last', 'main.tex as before that save');
      await back(2);
      hasNot(await said(page), 'Not restored', 'the file is found');
      await saved(page);
      eq(env.read('sections/part.tex'), '\\section{Roots}\n\nOld harvest.\n', 'the words of before, in the renamed file');
      eq(env.read('main.tex'), main.replace('sections/body', 'sections/part'), 'main.tex reads it');
      eq(fs.existsSync(path.join(env.paper, 'sections/body.tex')), false, 'no second file');
    },
    async 'misuse: One file per section does what it says when the paper changes on disk under its question'(env, page) {
      const main = paper('\\section{Roots}\n\nFirst words.\n\n\\section{Leaves}\n\nLast words.');
      await open(env, page, { 'main.tex': main });
      await page.eval(`(() => { window.ASKED = 0; window.sure = (h, t) => new Promise((ok) => { ASKED++; window.YES = () => ok(true); }); splitAllSections(); return 1; })()`);
      await page.waitFor(`ASKED === 1`, 3000, 'the question');
      env.write('main.tex', main.replace('First words', 'First other words'));
      await page.waitFor(`FILES['main.tex'].text.includes('other')`, 9000, 'read again');
      await page.eval(`(YES(), 1)`);
      await page.waitFor(`editedFiles().length === 3`, 4000, 'moved');
      eq(await page.eval('ASKED'), 1, 'the same sections: asked once');
      await saved(page);
      eq(env.read('sections/roots.tex'), '\\section{Roots}\n\nFirst other words.\n', 'the first file');
      hasNot(env.read('main.tex'), 'words', 'out of main.tex');
    },
    async 'misuse: One file per section, saved, undone, saved, and again: the same files'(env, page) {
      const main = paper('\\section{Roots}\n\nFirst words.\n\n\\section{Leaves}\n\nLast words.');
      await open(env, page, { 'main.tex': main });
      const split = async () => { page.dialogAnswer = true; await page.eval(`splitAllSections()`); await saved(page); };
      const there = () => fs.readdirSync(path.join(env.paper, 'sections')).filter((f) => /^(roots|leaves)/.test(f)).sort().join();
      await split();
      const cut = env.read('main.tex');
      await page.key('z', { ctrl: true }); await sleep(300); await saved(page);
      eq(env.read('main.tex'), main, 'undone');
      await page.select('First words', 'start'); await page.type('My '); await saved(page);
      await split();
      eq(there(), 'leaves.tex,roots.tex', 'no second ones');
      eq(env.read('main.tex'), cut, 'main.tex');
      eq(env.read('sections/roots.tex'), '\\section{Roots}\n\nMy First words.\n', 'with what was typed since');
      await page.key('z', { ctrl: true }); await sleep(300);
      eq(await page.eval(`FILES['main.tex'].text`), main.replace('First', 'My First'), 'undo');
    },
    async 'misuse: a new section of the same name does not take the file of one that was taken out'(env, page) {
      await open(env, page, { 'main.tex': paper('\\section{Roots}\n\nFirst words.\n\n\\section{Leaves}\n\nLast words.') });
      page.dialogAnswer = true;
      await page.eval(`splitAllSections()`); await saved(page);
      env.write('main.tex', paper('\\section{Roots}\n\nQuite another text.\n\nOf two paragraphs.\n\n\\input{sections/leaves}'));
      await page.waitFor(`FILES['main.tex'].text.includes('Quite')`, 9000, 'read again');
      await page.eval(`splitAllSections()`); await saved(page);
      eq(env.read('sections/roots.tex'), '\\section{Roots}\n\nFirst words.\n', 'kept');
      has(env.read('sections/roots-2.tex'), 'Quite another', 'the new one');
    },
    async 'misuse: paragraphs pasted into a cell stay in it; the cells around are not touched'(env, page) {
      const table = '\\begin{table}\n\\begin{tabular}{ll}\nPlant & Days \\\\\nWater & 9 \\\\\nSun & 7 \\\\\n\\end{tabular}\n\\caption{Sizes.}\n\\end{table}';
      const main = paper('First words.\n\n' + table + '\n\nLast words.');
      await open(env, page, { 'main.tex': main });
      const cell = `[...document.querySelectorAll('#doc td, #fv-body td')].filter((e) => e.getClientRects().length).find((e) => /Plant/.test(e.textContent))`;
      const put = (t) => page.eval(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(t)}); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
      const src = () => page.eval(`(commit(), FILES['main.tex'].text)`);
      for (const t of ['first part\n\nsecond part', 'first part\n\nsecond\tpart']) {
        await page.click('js:' + cell); await sleep(400);
        await put(t); await sleep(400);
        const now = await src();
        has(now, 'first part second part', 'in one cell');
        has(now, 'Water & 9 \\\\\nSun & 7 \\\\', 'the rows below'); has(now, '& Days \\\\', 'the cell beside');
        has(await page.eval(`$('#toasts').textContent`), 'a cell has no paragraphs', 'said');
        await page.key('z', { ctrl: true }); await sleep(300);
        eq(await src(), main, 'one step back');
        await page.key('Escape'); await sleep(200);
      }
      await page.click('js:' + cell); await sleep(400);
      await put('a\tb\n\nc\td'); await sleep(400);
      has(await src(), 'a & b \\\\\nc & d \\\\\nSun & 7', 'the same number of tabs: cells');
    },
  async 'misuse: macros and theorems named like the words built into JavaScript: the page is drawn'(env, page) {
    const names = ['toString', 'constructor', 'valueOf', 'hasOwnProperty'];
    env.write('main.tex', env.read('main.tex').replace('\\begin{document}', () => names.map((n) => `\\newcommand{\\${n}}{leek}\n`).join('') +
      '\\newtheorem{constructor}{Claim}\n\\newtheorem{__proto__}{Remark}\n\\begin{document}\n\\begin{constructor}\\label{toString}All leeks are \\toString.\\end{constructor}\nSee \\ref{toString}.\n'));
    await page.send('Page.reload'); await sleep(1000);
    await page.waitFor(`typeof ORDER !== 'undefined' && $('#doc').innerText.includes('All leeks are')`, 15000, 'the page');
    has(await page.eval(`$('#doc').innerText`), 'Other papers exist', 'all of it');
    eq(await page.eval(`!!countNow.said`), false, 'and the numbers are counted');
  },
    async 'misuse: a talk says that slides are not shown, and leads to the LaTeX'(env, page) {
      const talk = '\\documentclass[aspectratio=169]{beamer}\n\\title{Turnips}\n\\begin{document}\n\\begin{frame}{First}\nRadish words.\n\\end{frame}\n\\end{document}\n';
      await open(env, page, { 'main.tex': talk });
      has(await said(page), 'This is a talk. Slides are not shown here as slides', 'the strip');
      await press(page, 'Open the LaTeX view');
      await page.waitFor(`SRC.on && $('#srcta') && $('#srcta').value.includes('Radish')`, 6000, 'the LaTeX view');
      eq(await said(page), '', 'the strip is gone');
      eq(await page.eval(`(() => { const t = $('#srcta'); return t.value.slice(0, t.selectionStart).split('\\n').length; })()`), 4, 'at the first slide');
      eq(env.read('main.tex'), talk, 'nothing written');
      await open(env, page, { 'main.tex': paper('% \\documentclass{beamer}\nWords.') });
      hasNot(await said(page), 'talk', 'a paper is none');
    },
    async 'misuse: in a formula of 100 lines the letters come first, the drawing when the typing rests'(env, page) {
      const rows = (n) => Array.from({ length: n }, (_, i) => `a_{${i}} &= b^{${i}} + \\frac{${i}}{n}`).join(' \\\\\n');
      const main = (n, more = '') => paper(`Words.\n\\begin{align}\n${rows(n)}${more}\n\\end{align}\nAfter.`).replace('\\title', '\\usepackage{amsmath}\n\\title');
      const typed = async (n) => {
        await open(env, page, { 'main.tex': main(n) });
        await page.eval(`(() => { const o = mathChip; window.drawn = 0; mathChip = (...a) => { window.drawn++; return o(...a); }; const c = document.querySelector('#doc .chip.math'); c.scrollIntoView({ block: 'end' }); openDrawer(c, segOf(c)); window.drawn = 0; })()`);
        for (const x of 'uvwxy') await page.key(x);
        return page.eval(`[window.drawn, $('#drawer-src').value.endsWith('uvwxy')].join()`);
      };
      eq(await typed(2), '5,true', 'a short formula is drawn at each letter');
      await page.key('Escape');
      const [drawn, all] = (await typed(100)).split(',');
      eq(all, 'true', 'the letters are there');
      eq(+drawn < 5, true, 'drawn less often: ' + drawn);
      await page.waitFor(`/uvwxy/.test($('#drawer-preview .katex-mathml annotation').textContent)`, 5000, 'drawn when the typing rests');
      await sleep(100);
      eq(await page.eval(`(() => { const ta = $('#drawer-src'), p = textAreaPoint(ta, ta.selectionStart); return p.top > chromeBottom() && p.top + p.h < innerHeight; })()`), true, 'the cursor is still in the window');
      await page.key('z');
      await page.key('Enter');
      eq(await page.eval(`$('#drawer').hidden`), true, 'applied');
      await saved(page);
      eq(env.read('main.tex'), main(100, 'uvwxyz'), 'the last letter too');
    },
    async 'misuse: no style rule makes a change in the header restyle the whole page'(env, page) {
      await open(env, page, { 'main.tex': paper('Words.') });
      // A:has(~ B) > C: each change beside A restyles all that follows (300 ms for a long formula)
      eq(await page.eval(`[...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch (e) { return []; } }).map((r) => r.selectorText || '').filter((t) => /:has\\(\\s*~(?:[^()]|\\([^()]*(?:\\([^()]*\\))?[^()]*\\))*\\)[^,]*?[\\s>+~]+[^\\s,]/.test(t)).join(' ;; ')`), '', 'such rules');
      // the card New paper still stands alone on the first screen
      const see = `getComputedStyle($('#openbox').firstElementChild).visibility`;
      eq(await page.eval(`(() => { $('#openbox').hidden = false; $('#openbox').classList.add('start'); const was = ${see}; $('#open-new').click(); return was; })()`), 'visible', 'the first screen');
      await page.waitFor(`!$('#newbox').hidden && ${see} === 'hidden'`, 5000, 'the card stands alone');
      eq(await page.eval(`(() => { $('#new-cancel').click(); return ${see} + ' ' + document.activeElement.id; })()`), 'visible open-new', 'and back, with the keyboard');
    },
    async 'misuse: pages that are not on screen are not measured block by block'(env, page) {
      const body = Array.from({ length: 60 }, (_, i) => `\\section{Part ${i}}\n\n` + Array.from({ length: 6 }, (_, k) => `Words ${i}.${k} ` + 'of the garden '.repeat(60)).join('\n\n')).join('\n\n');
      await open(env, page, { 'main.tex': paper(body) });
      await page.eval(`(() => { if (!sidebarOpen()) toggleSidebar(true, false); })()`);
      const r = JSON.parse(await page.eval(`(async () => {
        const own = Element.prototype.getBoundingClientRect, out = [];
        for (const part of [0.3, 0.95]) {
          scrollTo(0, document.documentElement.scrollHeight * part);
          for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
          let far = 0;
          Element.prototype.getBoundingClientRect = function () {
            const p = this.closest('.page'), b = p && p !== this && own.call(p);
            if (b && (b.bottom < 0 || b.top > innerHeight)) far++;
            return own.call(this);
          };
          const a = viewAnchor(); markCurrentSection();
          Element.prototype.getBoundingClientRect = own;
          const top = chromeBottom(), seen = ORDER.filter((s) => s.el && s.el.isConnected).findIndex((s) => { const b = own.call(s.el); return b.height && b.bottom > top; });
          const heads = SIDEBAR.items.filter((it) => own.call(it.anchor).top <= top + 80);
          out.push([far, a.i === seen, !!SIDEBAR.current && SIDEBAR.current === (heads.length ? heads[heads.length - 1].row : null)]);
        }
        return JSON.stringify([document.querySelectorAll('#doc .page').length > 5, out]);
      })()`));
      eq(r[0], true, 'several pages');
      for (const [far, first, section] of r[1]) { eq(far, 0, 'measured in pages off screen'); eq(first, true, 'the first block on screen'); eq(section, true, 'the section on screen'); }
    },
  };
};
