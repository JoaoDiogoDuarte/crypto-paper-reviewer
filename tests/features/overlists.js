// Tests of deleting and typing over blocks and lists at the speed of a person,
// of entries of a bibliography pasted into the text, and of what an undo of a
// new section leaves on disk.
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, hasNot, sleep }) => {
  const paper = (body) => '\\documentclass{article}\n\\usepackage{amsthm}\n\\newtheorem{theorem}{Theorem}\n\\title{Turnips}\n\\author{Ann}\n\\begin{document}\n\\maketitle\n\n' + body + '\n\\end{document}\n';
  const open = async (env, page, files) => {
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    await page.eval(`(() => { window.before = true; })()`);
    await page.send('Page.reload');
    await page.waitFor(`!window.before && document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof AUXVER !== 'undefined' && AUXVER > 0`, 15000, 'the page');
    await page.eval(`(() => {
      window.spotOf = (w) => { const t = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); for (let n; (n = t.nextNode());) { const i = n.parentElement.closest('.tools') ? -1 : n.data.indexOf(w); if (i >= 0) return [n, i]; } throw new Error('not on the page: ' + w); };
      window.pickText = (a, b) => { const s = spotOf(a), e = spotOf(b); s[0].parentElement.closest('[contenteditable=true]').focus(); getSelection().setBaseAndExtent(s[0], s[1], e[0], e[1] + b.length); };
      window.caretAfter = (a) => { const s = spotOf(a); s[0].parentElement.closest('[contenteditable=true]').focus(); getSelection().collapse(s[0], s[1] + a.length); };
    })()`);
  };
  const type = async (page, word) => { for (const x of word) { await page.key(x); await sleep(45); } await sleep(80); };
  const text = (page) => page.eval(`(() => { commit(); return Object.values(FILES).map((f) => f.text).join('\\n'); })()`);
  const saved = async (page) => { await page.key('s', { ctrl: true }); await page.waitFor(`!SAVING && editedFiles().length === 0`, 15000, 'the save'); };
  const said = (page) => page.eval(`$('#toasts').textContent`);
  const nested = '\\section{Roots}\n\nFirst one stands.\n\nSecond one stands.\n\n\\begin{itemize}\n\\item\n  \\begin{enumerate}\n  \\item Inner a is here.\n  \\item Inner b is here.\n  \\end{enumerate}\n\\item Outer b is here.\n\\end{itemize}\n\n\\begin{theorem}\nA claim is true.\n\\end{theorem}\n\nLast words.';
  const deep = 'Before it.\n\n\\begin{itemize}\n\\item\n  \\begin{enumerate}\n  \\item\n    \\begin{itemize}\n    \\item Deep a is here.\n    \\end{itemize}\n  \\item Deep b is here.\n  \\end{enumerate}\n\\item Outer b is here.\n\\end{itemize}\n\nLast words.';
  // every list begins with an \item, and \begin and \end pair
  const lists = (t, what) => {
    eq((/\\begin\{(?:itemize|enumerate|description)\}\s*(?!\s*\\item)[^]{0,60}/.exec(t.replace(/\\label\{[^}]*\}/g, '')) || [''])[0], '', what + ': a list without an \\item');
    const open = [];
    for (const m of t.matchAll(/\\(begin|end)\{([^}]*)\}/g)) if (m[1] === 'begin') open.push(m[2]); else eq(open.pop(), m[2], what + ': pairs');
  };
  return {
    async 'overlists: a word typed over a selection that ends in a list stands together, where the selection was'(env, page) {
      for (const [a, b, body] of [['First one', 'Inner a', nested], ['First one', 'Inner b', nested], ['Roots', 'Inner a', nested], ['Second one', 'Outer b', nested], ['First one', 'claim', nested], ['Before', 'Deep a', deep], ['Before', 'Deep b', deep]]) {
        await open(env, page, { 'main.tex': paper(body) });
        await page.eval(`pickText(${JSON.stringify(a)}, ${JSON.stringify(b)})`);
        await type(page, 'newword');
        const t = await text(page), what = `${a} to ${b}`;
        eq(t.split('newword').length, 2, what + ': the word');
        eq(/newword is (?:here|true)/.test(t) || /newword\s*\n/.test(t), true, what + ': where the selection was: ' + t.slice(t.indexOf('newword') - 60, t.indexOf('newword') + 60));
        lists(t, what);
        for (const x of [body.slice(body.indexOf(b) + b.length).trim().split('\n').pop()]) has(t, x, what + ': what stands after it');
        for (let i = 0; i < 4 && !(await text(page)).includes(body); i++) await page.key('z', { ctrl: true });
        has(await text(page), body, what + ': undone');
      }
    },
    async 'overlists: a deletion that ends in a list three deep leaves an item in each list'(env, page) {
      for (const [a, b] of [['it.', 'Deep a'], ['it.', 'Deep b'], ['it.', 'Deep a is here.']]) for (const key of ['Backspace', 'x']) {
        await open(env, page, { 'main.tex': paper(deep) });
        await page.eval(`pickText(${JSON.stringify(a)}, ${JSON.stringify(b)})`);
        await page.key(key);
        await sleep(150);
        const t = await text(page);
        lists(t, `${a} to ${b}, ${key}`);
        has(t, 'Before', 'the text before'); has(t, 'Outer b is here.', 'the item after');
        hasNot(await said(page), 'Kept \\item', 'nothing to mend');
        await page.key('z', { ctrl: true });
        eq((await text(page)).includes(deep), true, 'undone');
      }
    },
    async 'overlists: Backspace in an emptied item that holds a list keeps a label the text refers to'(env, page) {
      const body = (word) => `See \\ref{it:c}.\n\n\\begin{itemize}\n\\item One is here.\n\\item\\label{it:c} ${word}\n  \\begin{enumerate}\n  \\item Inner a.\n  \\end{enumerate}\n\\end{itemize}\n\nLast words.`;
      await open(env, page, { 'main.tex': paper(body('Three')) });
      await page.eval(`caretAfter('Three')`);
      for (let i = 0; i < 6; i++) { await page.key('Backspace'); await sleep(40); }
      const t = await text(page);
      has(t, '\\label{it:c}', 'the label'); hasNot(t, 'Three', 'the words are gone'); has(t, 'One is here.', 'the item before');
      lists(t, 'emptied');
      has(await said(page), 'has a label that the text refers to', 'it is said');
      // nothing refers to it: the item is joined to the one before, and its list stays
      await open(env, page, { 'main.tex': paper(body('Four').replace('See \\ref{it:c}.', 'See this.')) });
      await page.eval(`caretAfter('Four')`);
      for (let i = 0; i < 5; i++) { await page.key('Backspace'); await sleep(40); }
      const u = await text(page);
      has(u, 'One is here.', 'the item before'); has(u, '\\item Inner a.', 'the list in it'); eq(u.split('\\item').length, 3, 'one item less');
      lists(u, 'joined');
    },
    async 'overlists: entries of the bibliography pasted into the text come as words'(env, page) {
      const bib = '\\begin{thebibliography}{9}\n\\bibitem{alpha} A. Alpha. Roots.\n\\bibitem{beta} B. Beta. Leaves.\n\\end{thebibliography}';
      await open(env, page, { 'main.tex': paper('Some words here.\n\n' + bib) });
      await page.eval(`(() => { window.DT = new DataTransfer(); pickText('Alpha. Roots', 'B. Beta'); const e = new ClipboardEvent('copy', { clipboardData: DT, bubbles: true, cancelable: true }); getSelection().anchorNode.parentElement.dispatchEvent(e); })()`);
      const paste = (at) => page.eval(`(() => { caretAfter(${JSON.stringify(at)}); getSelection().anchorNode.parentElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: DT, bubbles: true, cancelable: true })); })()`);
      await paste('Some words');
      const t = await text(page), [above, below] = t.split('\\begin{thebibliography}');
      hasNot(above, '\\bibitem', 'none in the text'); has(above, 'Alpha. Roots', 'its words'); has(above, 'B. Beta', 'and those of the next');
      has(below, '\\bibitem{alpha}', 'the bibliography as it was'); has(await said(page), 'of the bibliography', 'it is said');
      await page.key('z', { ctrl: true });
      await paste('Leaves.');
      eq((await text(page)).split('\\bibitem').length, 4, 'in the bibliography an entry stays one');
    },
    async 'overlists: a new section saved and undone does not leave its file behind'(env, page) {
      const main = paper('\\section{Roots}\n\nFirst part.\n\nSecond part.');
      await open(env, page, { 'main.tex': main });
      await page.eval(`(() => { snapshot(); newFile('sections/leaves.tex', '\\\\section{Leaves}\\n\\nSecond part.\\n'); FILES['main.tex'].text = FILES['main.tex'].text.replace('Second part.', '\\\\input{sections/leaves}'); render(); markEdited(); })()`);
      await saved(page);
      eq(fs.existsSync(path.join(env.paper, 'sections/leaves.tex')), true, 'written');
      await page.key('z', { ctrl: true });
      await saved(page);
      eq(env.read('main.tex'), main, 'undone');
      eq(fs.existsSync(path.join(env.paper, 'sections/leaves.tex')), false, 'the file is gone');
      has(await said(page), 'moved to', 'it is said');
      await page.key('y', { ctrl: true });
      await saved(page);
      has(env.read('sections/leaves.tex'), 'Second part.', 'redone: it is back');
    },
    async 'overlists: a deletion that takes a label the text refers to says so'(env, page) {
      await open(env, page, { 'main.tex': paper('See \\ref{sec:b}.\n\n\\section{Roots}\n\nSome words here.\n\n\\section{Leaves}\\label{sec:b}\n\nLast words.') });
      await page.eval(`pickText('words here', 'Leaves')`);
      await page.key('Backspace');
      await sleep(100);
      hasNot(await text(page), '\\label{sec:b}', 'the label went');
      has(await said(page), 'sec:b, which the text refers to', 'it is said');
      await page.key('z', { ctrl: true });
      has(await text(page), '\\label{sec:b}', 'undone');
    },
  };
};
