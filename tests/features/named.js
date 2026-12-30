// Commands do what their names say: several cursors from the search, reading a
// game or a table from inside it, keys a browser does not take, and windows
// that say what they change (findings of the try-out of every command).
'use strict';
module.exports = ({ eq, has, hasNot, sleep, fakeSpeech }) => {
  const PAPER = `\\documentclass{article}
\\usepackage{algpseudocode}
\\begin{document}
\\section{Start}
The harvest happens in autumn, and every farmer knows the turnip.

The turnip is hard, and the turnip market is harder. Nobody has counted all of the turnips in the storehouses of the northern provinces.

\\begin{figure}
\\begin{algorithmic}
\\State $x \\gets 5$
\\State $y \\gets 6$
\\end{algorithmic}
\\caption{The set $R$ starts empty.}
\\end{figure}

\\begin{table}
\\caption{Sizes.}
\\begin{tabular}{ll}
Level & Key \\\\
one & two \\\\
\\end{tabular}
\\end{table}

The end.
\\end{document}
`;
  const start = async (env, page, text = PAPER) => { env.write('main.tex', text); await page.waitFor(`ORDER.some((s) => s.src.includes('The harvest'))`, 9000, 'the paper'); await sleep(200); };
  const toasts = (page) => page.eval(`$('#toasts').innerText`);
  const list = async (page, words) => { await page.key('x', { alt: true }); await page.waitFor(`!$('#palette').hidden`); await page.type(words); await page.waitFor(`!PAL.busy && $('#pal-q').value === ${JSON.stringify(words)}`); await sleep(100); return page.eval(`[...document.querySelectorAll('#pal-list .pal-item .main')].map((x) => x.textContent)`); };
  const ask = async (page, words) => { const l = await list(page, words); await page.key('Enter'); await sleep(300); return l[0]; };
  // the cursor in a word of a paragraph
  const into = (page, para, word) => page.eval(`(() => { const s = ORDER.find((s) => s.src.includes(${JSON.stringify(para)})), w = document.createTreeWalker(s.edit, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) { const i = n.data.indexOf(${JSON.stringify(word)}); if (i >= 0) { s.edit.focus(); getSelection().collapse(n, i + 1); return true; } } return false; })()`);
  const read = (page) => page.eval(`TTS.now() ? TTS.now().seg.kind : 'nothing'`);

  return {
    async 'named: the commands for several cursors work from the search'(env, page) {
      await start(env, page);
      await into(page, 'The turnip is', 'turnip');
      eq(await ask(page, 'mark every occurrence in the paper'), 'Mark every occurrence in the paper');
      eq(await page.eval(`MC.cursors.length`), 3, 'marked');
      await ask(page, 'drop the last cursor');
      eq(await page.eval(`MC.cursors.length`), 2, 'one dropped');
      await ask(page, 'insert 0, 1');
      const src = await page.eval(`commit(), ORDER.map((s) => segSource(s, [])).join('')`);
      has(src, 'knows the 0.', 'the first'); has(src, 'The 1 is hard', 'the second'); has(src, 'the turnip market', 'not the third');
      await page.key('Escape');
      eq(await page.eval(`mcActive()`), false, 'back to one');
    },

    async 'named: Mark every occurrence goes on to the paper when the paragraph has the word once; the numbers have a key that no browser takes'(env, page) {
      await start(env, page);
      await into(page, 'The harvest', 'turnip');
      await page.key('c', { ctrl: true, shift: true }); await page.key('d', { ctrl: true, shift: true }); await sleep(200);
      eq(await page.eval(`MC.cursors.length`), 3, 'whole words of the paper');
      await page.key('c', { ctrl: true, shift: true }); await page.key('0'); await sleep(200);
      has(await page.eval(`commit(), ORDER.map((s) => segSource(s, [])).join('')`), 'The 1 is hard, and the 2 market', 'numbered');
      eq(await page.eval(`ACTION_DEFS.filter((d) => d[3].some((k) => /(^| )(C-[NTWntw]|C-S-[NTW])$/.test(k) && !(k === "C-w" && /Electron\\//.test(navigator.userAgent)))).map((d) => d[0]).join()`), '', 'no key that a browser keeps');
      eq(await page.eval(`(() => { const all = {}; for (const [id, , scope, keys] of ACTION_DEFS) for (const k of keys) (all[k] = all[k] || []).push([id, scope]); return Object.entries(all).filter(([, l]) => l.length > 1 && (l.some((x) => x[1] === 'global') || new Set(l.map((x) => x[1])).size < l.length)).map(([k, l]) => k + ':' + l.map((x) => x[0])).join(); })()`), '', 'no key twice');
      await page.key('Escape');
    },

    async 'named: the line is copied with Alt+Shift+W'(env, page) {
      await start(env, page);
      await into(page, 'The harvest', 'harvest');
      await page.key('W', { alt: true, shift: true }); await sleep(200);
      has(await page.eval(`KILLS.map((k) => k.plain).join('|')`), 'harvest', 'copied');
    },

    async 'named: Alt+R in a cell of a table or a line of a game reads from there, and Read the game or table out starts there'(env, page) {
      await start(env, page); await fakeSpeech(page);
      await page.click(`js:document.querySelector('#doc .seg.table td')`); await sleep(300);
      await page.key('r', { alt: true }); await sleep(200);
      eq(await read(page), 'table', 'from the table');
      await page.key('s', { alt: true });
      await page.click(`js:document.querySelector('#doc .seg.figure .gline .gshow')`); await sleep(300);
      await page.key('r', { alt: true }); await sleep(200);
      eq(await read(page), 'figure', 'from the game');
      await page.key('s', { alt: true }); await sleep(100);
      await page.click(`js:document.querySelector('#doc .seg.table td')`); await sleep(300);
      await ask(page, 'read the game or table out');
      eq(await read(page), 'table', 'read out');
      eq(await page.eval(`SAY.open.has(TTS.now().seg.src)`), true, 'with its lines');
      await page.key('s', { alt: true });
    },

    async 'named: a command with nothing to do says so'(env, page) {
      await start(env, page);
      await page.key('p', { alt: true }); has(await toasts(page), 'Nothing is being read', 'Pause');
      await ask(page, 'read faster'); has(await toasts(page), 'Reading speed 1.1', 'the speed');
      await ask(page, 'next change in the diff'); has(await toasts(page), 'Show what changed first', 'the changes');
      await ask(page, 'stop the answer'); has(await toasts(page), 'No answer is being written', 'the chat');
    },

    async 'named: the search finds commands by the words an author has for them, and offers in the paper none that only the LaTeX shows'(env, page) {
      await start(env, page);
      eq((await list(page, 'open'))[0], 'Open a paper directory', 'open'); await page.key('Escape');
      eq((await list(page, 'print'))[0], 'Open the PDF in a tab', 'print'); await page.key('Escape');
      for (const [words, name] of [['anonymise', 'Submission'], ['page limit', 'Submission'], ['export', 'Convert to another venue'], ['paper details', 'Convert to another venue']]) {
        has((await list(page, words)).join('|'), name, words); await page.key('Escape');
      }
      hasNot((await list(page, 'wrap long lines')).join('|'), 'Wrap long', 'in the paper'); await page.key('Escape');
      await page.eval(`toggleSource(true)`); await page.waitFor(`SRC.on && !!$('#srcta').value`);
      eq((await list(page, 'wrap long lines'))[0], 'Wrap long lines in the source', 'in the LaTeX'); await page.key('Escape');
    },

    async 'named: the conversion is called so, and a document without a title has its file name in the header'(env, page) {
      await start(env, page);
      has(await page.eval(`$('#paperbtn').textContent`), 'Convert to another venue', 'in the menu');
      eq(await page.eval(`$('#title').textContent`), 'main.tex', 'the name of the file');
      await ask(page, 'paper details');
      await page.waitFor(`!$('#paperbox').hidden`);
      eq(await page.eval(`$('#paper-title').textContent`), 'Convert to another venue', 'the window');
      has(await page.eval(`$('#md-body').textContent`), 'do not touch this paper', 'what it leaves');
      await page.key('Escape');
      eq(env.read('main.tex'), PAPER, 'the paper');
    },

    async 'named: the list under Find has whole words, and says where the text goes on'(env, page) {
      await start(env, page);
      await page.key('f', { ctrl: true }); await page.type('counted'); await page.waitFor(`document.querySelectorAll('#find-list .find-row').length === 1`);
      eq(await page.eval(`$('#find-list').innerText.trim()`), '… the turnip market is harder. Nobody has counted all of the turnips in the storehouses of the northern …', 'the row');
    },

    async 'named: the caption in the window of a figure shows each formula once'(env, page) {
      await start(env, page);
      await page.eval(`openFigure(ORDER.find((s) => s.kind === 'figure')); showFigTab('image'); 0`); await sleep(300);
      const text = await page.eval(`$('#fv-body .fv-caption') ? $('#fv-body .fv-caption').innerText : $('#fv-body').innerText`);
      eq((text.match(/R|\u211b/g) || []).length <= 1, true, 'once: ' + text);
      has(text, 'starts empty', 'the words');
      eq(await page.eval(`!!document.querySelector('#fv-body .fv-caption mjx-container, #fv-body .fv-caption .chip.math')`), true, 'typeset');
    },

    async 'named: a click on a greyed button of a table leaves the cursor in its cell'(env, page) {
      await start(env, page);
      await page.click(`js:document.querySelector('#doc .seg.table td')`); await sleep(300);
      await page.click(`js:document.querySelector('.tablebar [data-do="split"]')`); await sleep(200);
      await page.key('End'); await page.typeKeys('zz');
      await page.key('Escape'); await sleep(200);
      has(await page.eval(`commit(), ORDER.find((s) => s.kind === 'table').edit && segSource(ORDER.find((s) => s.kind === 'table'), [])`), 'Levelzz', 'typed in the cell');
    },

    async 'named: a reference in the short version only is not counted as undefined in the full one'(env, page) {
      env.write('main.tex', env.read('main.tex').replace('\\begin{document}', () => '\\newif\\iffull\\fulltrue\n\\begin{document}').replace('lazy dog.', () => 'lazy dog. See \\cref{sec:nowhere}.'));
      await page.waitFor(`document.querySelectorAll('#doc .chip.undef').length === 1`, 12000, 'one is undefined');
      await into(page, 'lazy dog', 'lazy');
      await ask(page, 'in the short version only'); await sleep(700);
      eq(await page.eval(`$('#refslost').hidden + ' ' + document.querySelectorAll('#doc .chip.undef').length + ' ' + document.querySelectorAll('#doc .chip.skipped').length`), 'true 0 1', 'not in this PDF, so not counted');
    },

    async 'named: the buttons beside a figure stand between the left column and the text'(env, page) {
      await start(env, page);
      for (const w of [1280, 1100, 900]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 820, deviceScaleFactor: 1, mobile: false }); await sleep(300);
        eq(await page.eval(`(() => { const s = document.querySelector('#doc .seg.figure'); s.style.minHeight = '180px'; const all = [...s.querySelector(':scope > .tools').children].map((x) => x.getBoundingClientRect()).filter((r) => r.width), names = $('#sidebar').getBoundingClientRect().right - 8;
          return all.length > 5 && Math.min(...all.map((r) => r.left)) >= names && Math.max(...all.map((r) => r.bottom)) <= s.getBoundingClientRect().bottom + 1; })()`), true, 'at ' + w);
      }
    },

    async 'named: Whole page over the PDF can be read once it is pressed; a report says whom to give it to; a new file of the LaTeX view says that it is written at once'(env, page) {
      await start(env, page);
      const pressed = await page.eval(`(() => { const b = document.querySelector('#pdfside .pdf-act[aria-pressed]'); b.style.transition = 'none'; b.setAttribute('aria-pressed', 'true'); const c = getComputedStyle(b), n = (x) => x.match(/[\\d.]+/g).slice(0, 3).reduce((a, v) => a + +v, 0); return [c.color, c.backgroundColor, Math.abs(n(c.color) - n(c.backgroundColor))]; })()`);
      eq(pressed[2] > 350, true, 'its words on their ground: ' + pressed);
      page.eval(`REC.report(); 0`); await page.waitFor(`!$('#askbox').hidden`); await page.key('Enter');
      await page.waitFor(`/The report is kept/.test($('#banner').textContent)`, 8000, 'the report');
      has(await page.eval(`$('#banner').textContent`), 'give this file to whoever', 'what to do with it'); has(await page.eval(`$('#banner').textContent`), 'words of your paper', 'what is in it');
      await page.eval(`toggleSource(true)`); await page.waitFor(`SRC.on && !!$('#srcta').value`);
      page.eval(`srcNewFile(); 0`); await page.waitFor(`!$('#askbox').hidden`);
      has(await page.eval(`$('#askbox').textContent`), 'written to the disk at once', 'the new file');
      await page.key('Escape');
    },

    async 'named: the list of citations says that nothing is picked, and what the search online looks for'(env, page) {
      await start(env, page);
      await into(page, 'The harvest', 'harvest');
      await page.key('c', { ctrl: true, alt: true }); await page.waitFor(`!$('#palette').hidden`); await sleep(300);
      const press = (name) => page.click(`js:[...document.querySelectorAll('#pal-foot button')].find((b) => b.textContent.startsWith('${name}'))`);
      await press('Insert picked'); await sleep(100);
      has(await toasts(page), 'Nothing is picked yet');
      await press('Search online'); await sleep(900);
      has(await page.eval(`$('#pal-list').textContent`), 'Crossref and arXiv', 'the line');
      await press('Back to local'); await sleep(400);
      has(await page.eval(`$('#pal-list').textContent`), 'the bibliography', 'and back');
      await page.key('Escape');
    },
  };
};
