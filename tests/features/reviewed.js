// Faults found by reading the code again: a race, a message that says what is
// not so, work done twice.
'use strict';
const fs = require('fs'), path = require('path');
const paper = (body) => '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n' + body + '\n\\end{document}\n';
module.exports = ({ eq, has, hasNot, sleep }) => {
  async function open(env, page, files, last) {
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.edit && s.src.includes(${JSON.stringify(last)}))`, 9000, 'the paper');
    await sleep(150);
  }
  const said = (page) => page.eval(`$('#banner').hidden ? '' : $('#banner').textContent`);
  const LONG = 'For every adversary that plays it, $\\mathrm{Adversarial}(A) \\le \\mathrm{PrPrPrPr}[\\mathrm{Gamegamegame}_{0}^{A}\\text{ sets a flag that is long }x]$ and more words come after it so that the paragraph goes on for another line.';
  // a width at which the line before the formula is mended (looseline.js)
  async function mended(page, sel) {
    for (let w = 520; w <= 740; w += 20) {
      await page.eval(`(() => { for (const e of document.querySelectorAll(${JSON.stringify(sel)})) if (e.textContent.includes('For every')) e.style.width = '${w}px'; })()`); await sleep(120);
      if (await page.eval(`[...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => e.querySelector('.lineends'))`)) return;
    }
    throw new Error('no width had a line to mend');
  }
  return {
    async 'reviewed: after a build a paragraph with a mended line keeps its element, as the others do'(env, page) {
      await open(env, page, { 'main.tex': paper(LONG + '\n\nLast words.') }, 'Last words');
      const wide = await page.eval(`$('#doc').style.width`);
      for (let w = 520; ; w += 20) {
        if (w > 740) throw new Error('no width had a line to mend');
        await page.eval(`$('#doc').style.width = '${w}px'`); await sleep(120);
        if (await page.eval(`!!document.querySelector('#doc .lineends')`)) break;
      }
      eq(await page.eval(`(() => { const at = (w) => ORDER.find((s) => s.edit && s.src.includes(w)).el, a = at('For every'), b = at('Last words');
        DOC.macros = { ...DOC.macros, '\\\\newone': 'x' }; render(); return [at('Last words') === b, at('For every') === a].join(); })()`), 'true,true', 'the same elements');
      await page.eval(`$('#doc').style.width = ${JSON.stringify(wide)}`);
    },
    async 'reviewed: no letter typed with a real key waits for the lines to be measured'(env, page) {
      await open(env, page, { 'main.tex': paper(LONG + '\n\nLast words.') }, 'Last words');
      await page.select('For every', 'end'); await sleep(500);
      await page.eval(`(() => { const was = Element.prototype.getBoundingClientRect; window.BASES = 0; Element.prototype.getBoundingClientRect = function () { if (this.classList.contains('base')) window.BASES++; return was.call(this); }; window.unspy = () => { Element.prototype.getBoundingClientRect = was; }; })()`);
      const n = [];
      for (const k of 'one two') { await page.key(k); await sleep(60); n.push(await page.eval('BASES')); }
      await sleep(700);
      eq(`${n.join()} ${await page.eval('(unspy(), BASES)') > 0}`, '0,0,0,0,0,0,0 true', 'measured at each letter, and after them');
    },
    async 'reviewed: a file read twice is not drawn again for an edit elsewhere'(env, page) {
      await open(env, page, { 'main.tex': paper('Top words.\n\n\\input{sections/a}\n\nMiddle words.\n\n\\input{sections/a}\n\nLast words.'), 'sections/a.tex': LONG + '\n' }, 'Last words');
      await page.waitFor(`document.querySelectorAll('#doc .readagain').length === 1`, 9000, 'twice');
      await mended(page, '#doc .readagain .para');
      await page.eval(`window.AGAIN = $('#doc .readagain'); 0`);
      await page.select('Top words', 'end'); await page.typeKeys(' more'); await sleep(1200);
      eq(await page.eval(`$('#doc .readagain') === AGAIN`), true, 'the same element');
      await page.select('For every', 'end'); await page.typeKeys(' new');
      await page.waitFor(`$('#doc .readagain').textContent.includes('For every new adversary')`, 5000, 'its own text is followed');
    },
    async 'reviewed: a section renamed, put back and renamed again is called by its name now'(env, page) {
      const at = (n) => path.join(env.paper, 'sections', n + '.tex');
      await open(env, page, { 'main.tex': paper('Top.\n\n\\input{sections/a}\n\nEnd.'), 'sections/a.tex': 'Words of a.\n' }, 'Words of a');
      fs.renameSync(at('a'), at('b'));
      await page.waitFor(`/was renamed to b.tex/.test($('#banner').textContent) && !$('#banner').hidden`, 12000, 'renamed');
      fs.renameSync(at('b'), at('a'));
      await page.waitFor(`$('#banner').hidden`, 12000, 'back');
      await sleep(2500);
      fs.renameSync(at('a'), at('c'));
      await page.waitFor(`/a.tex (was renamed|is no longer)/.test($('#banner').textContent) && !$('#banner').hidden`, 12000, 'away again');
      has(await said(page), 'was renamed to c.tex', 'the name it has');
      // once more while that is asked: the button does not lead to a name that is gone
      fs.renameSync(at('c'), at('d'));
      await page.eval(`[...document.querySelectorAll('#banner button')].find((b) => b.textContent.trim() === 'Use the new name').click()`); await sleep(1500);
      has(await page.eval(`(commit(), FILES['main.tex'].text)`), '\\input{sections/d}', 'the file that is there');
    },
    async 'reviewed: an \\end that is missing is said so, also beside a comment with braces'(env, page) {
      await open(env, page, { 'main.tex': paper('Words here\\footnote{Half.}.\n\nLast words.') }, 'Last words');
      const tell = async (src) => {
        await page.eval(`(() => { $('#toasts').replaceChildren(); openDrawer([...document.querySelectorAll('#doc .chip')].find((c) => (c.dataset.src || '').startsWith('\\\\footnote'))); const t = $('#drawer-src'); t.value = ${JSON.stringify(src)}; t.dispatchEvent(new Event('input', { bubbles: true })); applyDrawer(false); })()`);
        const t = await page.eval(`$('#toasts').textContent`); await page.eval(`closeDrawer(true)`); await sleep(150);
        return t;
      };
      has(await tell('\\footnote{\\begin{center} % see {there}\nHalf.}'), 'a \\begin or \\end without its partner', 'the \\begin');
    },
    async 'reviewed: LaTeX that ends in a comment behind \\\\ does not take the brace of a footnote along'(env, page) {
      await open(env, page, { 'main.tex': paper('Words here\\footnote{Old.} it is.\n\nLast words.') }, 'Last words');
      const got = await page.eval(`(() => { openDrawer([...document.querySelectorAll('#doc .chip')].find((c) => (c.dataset.src || '').startsWith('\\\\footnote')));
        const t = $('#drawer-src'), d = new DataTransfer(), i = t.value.indexOf('Old.') + 4; t.focus(); t.setSelectionRange(i, i); d.setData(LATEX_MIME, 'One\\\\\\\\% a note');
        t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); return t.value; })()`);
      has(got, 'Old.One\\\\% a note\n', 'the comment ends its line');
      await page.eval(`closeDrawer(true)`);
    },
    async 'reviewed: words typed while a crashed window is waited for stay, with the ones that come back'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.\n\nMiddle words.\n\nLast words.') }, 'Last words');
      // the lock of a window that does not answer, and what it left
      await page.eval(`(() => { navigator.locks.request('pe-window:crashed1', () => new Promise(() => {}));
        const f = FILES['main.tex']; localStorage.setItem(DRAFT.paper() + '#crashed1', JSON.stringify({ t: Date.now() - 60000, files: { 'main.tex': { text: f.text.replace('Last words', 'Last lost words'), base: f.base } }, extra: {} }));
        load(false); })()`);
      await sleep(700);
      await page.select('First words', 'end'); await page.typeKeys(' typed'); await page.eval(`(() => { writeDraft(); const was = Storage.prototype.setItem; window.unspy = () => { Storage.prototype.setItem = was; }; Storage.prototype.setItem = function (k, v) { if (k !== DRAFT.key()) was.call(this, k, v); }; })()`); await page.typeKeys(' now');
      await page.waitFor(`$('#doc').textContent.includes('Last lost words')`, 9000, 'the words of the other window'); await page.eval('unspy()');
      const t = await page.eval(`(commit(), FILES['main.tex'].text)`);
      has(t, 'First words typed now.', 'what was typed meanwhile'); has(t, 'Last lost words.', 'and theirs');
      eq(env.read('main.tex').includes('lost'), false, 'nothing written');
      await page.key('z', { ctrl: true }); await sleep(300);
      const u = await page.eval(`(commit(), FILES['main.tex'].text)`);
      has(u, 'First words typed now.', 'an undo takes out theirs only'); hasNot(u, 'lost', 'theirs');
    },
  };
};
