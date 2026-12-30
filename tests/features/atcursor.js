// The search and the keys leave what is being written as it was: opened and
// closed over a formula, a game, a cell, the title or the LaTeX, one writes on
// where one was; and a command that cannot act there says why
// (static/features/atcursor.js).
'use strict';
module.exports = ({ eq, has, sleep }) => {
  const PAPER = `\\documentclass{article}
\\usepackage{algpseudocode}
\\title{On Harvests}
\\author{A. Farmer}
\\begin{document}
\\maketitle
\\section{Start}
The harvest happens in autumn. We study $a + b$ here.

\\begin{figure}
\\begin{algorithmic}
\\State $x \\gets 5$
\\State $y \\gets 6$
\\end{algorithmic}
\\caption{A game.}
\\end{figure}

\\begin{table}
\\caption{Costs.}
\\begin{tabular}{lr}
Step & Time \\\\
Plant & 10 \\\\
\\end{tabular}
\\end{table}

The end.\\label{end}
\\end{document}
`;
  const start = async (env, page) => { env.write('main.tex', PAPER); await page.waitFor(`ORDER.some((s) => s.src.includes('The harvest'))`, 9000, 'the paper'); await sleep(200); };
  const said = async (page, k, o) => { await page.eval(`$('#toasts').textContent = ''`); await page.key(k, o); await sleep(200); return page.eval(`$('#toasts').innerText`); };
  const open = async (page) => { await page.key('x', { alt: true }); await page.waitFor(`!$('#palette').hidden && document.activeElement.id === 'pal-q'`, 4000, 'the search'); await sleep(100); };
  const overAndBack = async (page) => {
    await page.eval(`window.WAS = document.activeElement, 1`); await open(page);
    await page.key('Escape'); await sleep(200);
    eq(await page.eval(`$('#palette').hidden && document.activeElement === window.WAS`), true, 'the search is closed and the cursor is back');
  };
  const ask = async (page, words) => {
    await page.eval(`$('#toasts').textContent = ''`); await open(page); await page.type(words);
    await page.waitFor(`!PAL.busy && $('#pal-q').value === ${JSON.stringify(words)}`); await sleep(80); await page.key('Enter'); await sleep(300);
    return page.eval(`$('#toasts').innerText`);
  };
  const paper = (page) => page.eval(`ORDER.map((s) => segSource(s, [])).join('')`);
  const formula = async (page) => { await page.click(`js:document.querySelector('#doc .seg.para .chip.math')`); await page.waitFor(`document.activeElement.id === 'drawer-src'`, 4000, 'the formula'); await page.key('End'); };
  const inGame = async (page) => { await page.click(`js:document.querySelector('#doc .seg.figure .gline .gshow')`); await page.waitFor(`!!FV.page && document.activeElement.className.includes('gsrc')`, 4000, 'in the game'); await page.key('End'); };
  const inCell = async (page) => { await page.click(`js:[...document.querySelectorAll('#doc .seg.table td')].find((t) => t.textContent.includes('Plant'))`); await page.waitFor(`!!FV.page && document.activeElement.tagName === 'TD'`, 4000, 'in the cell'); await page.key('End'); };
  const inText = async (page) => { await page.click(`js:ORDER.find((s) => s.src.includes('The end')).edit`); await page.key('End'); };

  return {
    async 'atcursor: a formula and a new footnote being written are still there when the search is opened over them and closed'(env, page) {
      await start(env, page);
      await formula(page); await page.typeKeys('+c');
      await overAndBack(page);
      await page.typeKeys('+d'); await page.key('Enter'); await sleep(200);
      has((await paper(page)).replace(/\s/g, ''), '$a+b+c+d$');
      await inText(page);
      await page.eval('void insertFootnote()'); await sleep(200);
      await page.typeKeys('Except here');
      await overAndBack(page);
      await page.typeKeys(' too'); await page.key('Enter'); await sleep(200);
      has(await paper(page), '\\footnote{Except here too}');
    },

    async 'atcursor: a line of a game, a cell, the title and the LaTeX are written on after the search'(env, page) {
      await start(env, page);
      await inGame(page); await page.typeKeys(' u'); await overAndBack(page); await page.typeKeys('v'); await sleep(100);
      eq(await page.eval(`!!FV.page`), true, 'still in the game');
      await inCell(page); await page.typeKeys('ing'); await overAndBack(page); await page.typeKeys('s'); await sleep(100);
      await page.click('#doc h1'); await page.waitFor(`document.activeElement.classList.contains('titleedit')`, 4000, 'the title');
      await page.key('End'); await page.typeKeys(' and'); await overAndBack(page); await page.typeKeys(' More'); await page.key('Enter'); await sleep(300);
      const now = await paper(page);
      has(now, ' uv'); has(now, 'Plantings');
      has(await page.eval(`document.querySelector('#doc h1').textContent`), 'On Harvests and More');
      await page.eval('toggleSource(true)'); await page.waitFor(`SRC.on && !!$('#srcta').value`); await page.click('#srcta');
      await overAndBack(page);
      eq(await page.eval('SRC.on'), true, 'the LaTeX is still shown');
    },

    async 'atcursor: from a cell and a game the search and the keys do what the command says, or say why not'(env, page) {
      await start(env, page);
      await inCell(page); await page.key('Home'); await page.key('End', { shift: true });
      await ask(page, 'bold');
      has(await page.eval(`document.activeElement.tagName + document.activeElement.innerHTML`), '<strong', 'bold in the cell');
      has(await ask(page, 'bulleted list'), 'not for a cell of a table');
      eq(await page.eval(`document.activeElement.tagName`), 'TD', 'and one is still in it');
      const order = () => page.eval(`ORDER.filter((s) => /^(figure|table|para)$/.test(s.kind)).map((s) => s.kind[0]).join('')`);
      const first = await order(); has(first, 'ft');
      await page.key('ArrowUp', { ctrl: true, alt: true }); await sleep(400);
      has(await order(), 'tf', 'the table went up at the first press');
      await inGame(page);
      has(await said(page, 'b', { ctrl: true }), 'not for a line of a game');
      has(await said(page, 'm', { ctrl: true }), 'type $');
      eq(await page.eval(`document.activeElement.className`), 'gsrc', 'still in the line');
      await page.key('ArrowDown', { ctrl: true, alt: true }); await sleep(400);
      eq((await order()).endsWith('f'), true, 'the game went down: ' + await order());
      await inCell(page);
      await ask(page, 'open the figure or table');
      eq(await page.eval(`$('#figview').hidden`), false, 'the window of the table');
    },

    async 'atcursor: in the LaTeX view cite and reference are written, the other commands of the paper say so, and the cursor stays'(env, page) {
      await start(env, page);
      await page.eval('toggleSource(true)'); await page.waitFor(`SRC.on && !!$('#srcta').value`); await page.click('#srcta');
      await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf('The end.') + 8; t.setSelectionRange(i, i); })()`);
      has(await said(page, 'b', { ctrl: true }), 'only in the paper');
      has(await said(page, '1', { ctrl: true, alt: true }), 'only in the paper');
      await page.key('c', { ctrl: true, alt: true }); await page.typeKeys('k1'); await sleep(150);
      has(await page.eval(`$('#srcta').value`), 'The end.\\cite{k1}');
      await page.eval(`$('#srcta').setSelectionRange(0, 0)`);
      await ask(page, 'reference');
      has(await page.eval(`$('#srcta').value.slice(0, 8)`), 'ref{}', 'from the search too');
      await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf('autumn'); t.setSelectionRange(i, i); })()`);
      await ask(page, 'select to the start of the line');
      eq(await page.eval(`document.activeElement.id + ' ' + ($('#srcta').selectionEnd > $('#srcta').selectionStart)`), 'srcta true', 'the selection is there');
    },

    async 'atcursor: with no cursor in the text a command of the text says so, by key and from the search'(env, page) {
      await start(env, page);
      await page.eval(`document.activeElement.blur(); getSelection().removeAllRanges()`);
      const was = await paper(page);
      for (const [k, o] of [['b', { ctrl: true }], ['c', { ctrl: true, alt: true }], ['1', { ctrl: true, alt: true }], ['Enter', { alt: true }], ['d', { ctrl: true }]]) has(await said(page, k, o), 'Put the cursor in the text first', k);
      has(await ask(page, 'footnote'), 'Put the cursor in the text first');
      has(await ask(page, 'new paragraph'), 'Put the cursor in the text first');
      eq(await paper(page), was, 'and nothing is changed');
    },

    async 'atcursor: with a formula open the left column and a command of the search work, and the formula is kept'(env, page) {
      await start(env, page);
      await page.eval('toggleSidebar(false, false)');
      await formula(page); await page.typeKeys('+c');
      await page.key('o', { alt: true }); await sleep(300);
      eq(await page.eval('sidebarOpen()'), true, 'the left column');
      has((await paper(page)).replace(/\s/g, ''), '$a+b+c$');
      await formula(page); await page.typeKeys('+d');
      await ask(page, 'keyboard shortcuts');
      eq(await page.eval(`$('#drawer').hidden`), true, 'the formula is closed');
      has((await paper(page)).replace(/\s/g, ''), '$a+b+c+d$');
    },

    async 'atcursor: Esc pressed somewhere else keeps what is being written in a formula'(env, page) {
      await start(env, page);
      await formula(page); await page.typeKeys('+c');
      await page.key('F6'); await sleep(250);
      eq(await page.eval(`document.activeElement.id !== 'drawer-src' && !$('#drawer').hidden`), true, 'somewhere else, the formula still open');
      await page.key('Escape'); await sleep(250);
      eq(await page.eval(`$('#drawer').hidden`), true, 'the formula is closed');
      has((await paper(page)).replace(/\s/g, ''), '$a+b+c$');
    },
  };
};
