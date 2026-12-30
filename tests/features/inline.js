// Files read within a line, long formulas, invisible signs of a paste, and
// letters that an edit beside them leaves as they are.
'use strict';
const R = String.raw;
const paper = (body, pre = '') => '\\documentclass{article}\n\\usepackage{amsmath}\n' + pre + '\\begin{document}\n' + body + '\n\\end{document}\n';
module.exports = ({ eq, sleep }) => {
  async function open(env, page, body, last, pre) {
    env.write('main.tex', paper(body, pre));
    await page.eval('load(true)');
    await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(paper(body, pre))} && ORDER.some((s) => s.edit && s.src.includes(${JSON.stringify(last)}))`, 9000, 'the paper');
    await sleep(100);
  }
  const body = (page) => page.eval(`(flushEdits(), commit(), FILES['main.tex'].text.split('\\\\begin{document}\\n')[1].split('\\n\\\\end{document}')[0])`);
  const clip = (page, type) => page.eval(`(() => { if ('${type}' !== 'paste') window.CLIP = new DataTransfer(); const a = getSelection().anchorNode; (a.nodeType === 1 ? a : a.parentElement).dispatchEvent(new ClipboardEvent('${type}', { clipboardData: CLIP, bubbles: true, cancelable: true })); })()`);
  // what Unicode writes in two ways, as code points where it is not ASCII
  const seen = (s) => s.replace(/[^\x00-\x7f]/g, (c) => '<' + c.codePointAt(0).toString(16) + '>');
  return {
    async 'inline: a long formula is drawn, and a macro that calls itself ends quickly'(env, page) {
      const rows = Array.from({ length: 400 }, (_, i) => R`\Adv(\A_{${i}}) &\le \A \dots \ne \Prob{x=1}+\negl`).join(' \\\\\n');
      await open(env, page, 'Words before.\n\n\\begin{align}\n' + rows + '\n\\end{align}\n\nLast words.', 'Last words',
        '\\newcommand{\\Adv}{\\mathbf{Adv}}\n\\newcommand{\\A}{\\mathcal{A}}\n\\newcommand{\\Prob}[1]{\\Pr[#1]}\n\\newcommand{\\negl}{\\mathsf{negl}(n)}\n');
      eq(await page.eval(`JSON.stringify([!!document.querySelector('#doc .chip.math .katex-html'), document.querySelectorAll('#doc .katex-error, #doc .chip.math.bad').length])`), '[true,0]', '400 lines');
      const ms = await page.eval(`(() => { const was = DOC.macros; DOC.macros = { ...was, '\\\\loopa': 'x+x+x+x+x+x\\\\loopa' }; const t = performance.now(), n = el('span'); typesetInto('$\\\\loopa ' + 'y'.repeat(300) + '$', n, false); DOC.macros = was; return n.classList.contains('bad') ? performance.now() - t : -1; })()`);
      eq(ms >= 0 && ms < 2500, true, 'a loop: ' + ms);
    },
    async 'inline: a file read within a sentence, a table or a formula stands in its place'(env, page) {
      env.write('word.tex', 'spring\n'); env.write('row.tex', 'Leek & 3 \\\\\n'); env.write('form.tex', 'x^2+1\n'); env.write('para.tex', 'First half.\n\nSecond half');
      const was = 'The radish grows in \\input{word} every year.\n\n\\begin{tabular}{lr}\nRadish & 1 \\\\\n\\input{row}\nOnion & 4 \\\\\n\\end{tabular}\n\nWe know that $\\input{form}=0$ holds for turnips.\n\nA start \\input{para} and the end. Last words.';
      await open(env, page, was, 'Last words');
      const paras = await page.eval(`JSON.stringify(ORDER.filter((s) => s.kind === 'para').map((s) => s.src.slice(0, 9)))`);
      eq(paras, JSON.stringify(['The radis', '\\begin{ta', 'We know t', 'A start \\']), 'four blocks');
      eq(await page.eval(`ORDER.find((s) => s.src.startsWith('The radish')).edit.textContent`), 'The radish grows in spring every year.', 'the sentence');
      eq(await page.eval(`(() => { const s = ORDER.find((x) => x.src.startsWith('We know')); return !s.edit.querySelector('.bad') && /x2.*\\+1=0/.test(s.edit.querySelector('.katex-html').textContent.replace(/\\s/g, '')); })()`), true, 'the formula');
      eq(await page.eval(`ORDER.find((s) => s.src.startsWith('A start')).edit.querySelectorAll('.inputfile').length`), 1, 'one chip for two paragraphs');
      eq(await page.eval(`[...reachableFiles()].sort().join()`), 'form.tex,main.tex,para.tex,row.tex,word.tex', 'the files of the paper');
      await page.select('every year', 'end'); await page.type(' again'); await sleep(80);
      await page.select('for turnips', 'end'); await page.type(' too'); await sleep(80);
      const now = was.replace('every year', 'every year again').replace('for turnips', 'for turnips too');
      eq(await body(page), now, 'typed beside them');
      await page.save();
      eq(env.read('main.tex'), paper(now), 'saved');
      eq([env.read('word.tex'), env.read('row.tex'), env.read('form.tex')].join('|'), 'spring\n|Leek & 3 \\\\\n|x^2+1\n', 'the files read');
      await page.eval(`void srcDelete('word.tex')`); await sleep(150);
      eq([await page.eval(`document.body.innerText.includes('word.tex is read inside a sentence')`), env.read('word.tex')].join(), 'true,spring\n', 'not to the trash');
      env.write('word.tex', 'autumn\n'); env.write('row.tex', 'Kale & 7 \\\\\n');
      await page.eval('load(true)');
      await page.waitFor(`ORDER.find((s) => s.src.startsWith('The radish')).edit.textContent.includes('in autumn every')`, 6000, 'the new word');
      eq(await page.eval(`(() => { const k = document.querySelector('#doc .chip.snippet').dataset; return [k.snip.includes('Kale & 7'), k.src.includes('row')].join(); })()`), 'true,true', 'the picture of the table follows its file');
    },
    async 'inline: a file on a line of its own, or with a section in it, is shown as blocks as before'(env, page) {
      env.write('sec.tex', '\\section{Leeks}\nWords of leeks.\n'); env.write('own.tex', 'Words of the file.\n');
      await open(env, page, '\\section{One}\\input{own}\n\nSome text. \\input{sec}\n\nLast words.', 'Last words');
      eq(await page.eval(`JSON.stringify(ORDER.filter((s) => s.kind === 'para' || s.kind === 'heading').map((s) => s.file + ':' + s.src.slice(0, 13)))`),
        JSON.stringify(['main.tex:\\section{One}', 'own.tex:Words of the ', 'main.tex:Some text. ', 'sec.tex:\\section{Leek', 'sec.tex:Words of leek', 'main.tex:Last words.']), 'the blocks');
    },
    async 'inline: signs that turn the writing direction are dropped from a paste, and kept where the paper has them'(env, page) {
      const was = 'Words before.\n\nA co-author wrote \u202aabc\u202c here.\n\nLast words.';
      await open(env, page, was, 'Last words');
      await page.select('Words before', 'end');
      await page.paste(' \u202aturnips\u202c \u2066and\u2069 \u200eleeks\u200f'); await sleep(80);
      eq(seen(await body(page)), seen(was.replace('before', 'before turnips and leeks')), 'pasted');
      await page.select('here', 'end'); await page.type(' too'); await sleep(80);
      eq(seen(await body(page)), seen(was.replace('before', 'before turnips and leeks').replace('here', 'here too')), 'typed beside those of the paper');
    },
    async 'inline: joining, cutting and pasting leave the letters of the paper as they are'(env, page) {
      const two = 'Second cafe\u0301 \u2014 with x\u2009y, \u201cquoted\u201d and \u2264 here.', was = 'First words.\n\n' + two + '\n\nLast words.';
      await open(env, page, was, 'Last words');
      const back = async (t) => { await page.key('z', { ctrl: true }); await sleep(80); eq(seen(await body(page)), seen(was), t + ': undone'); };
      await page.select('Second', 'start'); await page.key('Backspace'); await sleep(80);
      eq(seen(await body(page)), seen('First words.\n' + two + '\n\nLast words.'), 'Backspace');
      await back('Backspace');
      await page.select('First words.', 'end'); await page.key('Delete'); await sleep(80);
      eq(seen(await body(page)), seen('First words.\n' + two + '\n\nLast words.'), 'Delete');
      await back('Delete');
      // a selection from the first paragraph into the second
      await page.eval(`(() => { const [a, b] = ORDER.filter((s) => s.kind === 'para').map((s) => s.edit.firstChild); getSelection().setBaseAndExtent(a, 6, b, 7); })()`);
      await page.key('Backspace'); await sleep(80);
      eq(seen(await body(page)), seen('First ' + two.slice(7) + '\n\nLast words.'), 'deleted across');
      await back('across');
      // the whole second paragraph cut, and pasted into the last
      await page.eval(`(() => { const e = ORDER.filter((s) => s.kind === 'para')[1].edit; e.focus(); getSelection().selectAllChildren(e); })()`);
      await clip(page, 'cut'); await sleep(80);
      await page.select('Last words.', 'end'); await clip(page, 'paste'); await sleep(80);
      eq(seen(await body(page)).endsWith(seen('Last words.' + two)), true, 'cut and pasted: ' + seen(await body(page)));
      // a cell of a table
      eq(seen(await page.eval(`(() => { const t = L.parseTabulars('\\\\begin{tabular}{l}\\ncafe\u0301 \u2014 x \\\\\\\\\\n\\\\end{tabular}')[0]; const [td] = cellField(t, 0, 0, 0, 0); td.append(' y'); return cellLatex(td).trim(); })()`)), seen('cafe\u0301 \u2014 x y'), 'a cell');
      // but what comes from outside is written for LaTeX, as before
      await page.save();
      await open(env, page, 'First words.\n\nLast words.', 'Last words');
      await page.select('First words', 'end'); await page.paste(' cafe\u0301 x\u2009y'); await sleep(80);
      eq(seen(await body(page)), 'First words caf<e9> x y.\n\nLast words.', 'from outside');
    },
  };
};
