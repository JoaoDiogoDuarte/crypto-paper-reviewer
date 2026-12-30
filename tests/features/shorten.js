// Cutting a paper to its length: the pages in the foot, headings that go or
// change, and tables that go to the appendix.
'use strict';
const PRE = '\\documentclass{article}\n\\usepackage{cleveref}\n\\begin{document}\n';
const TABLE = '\\begin{table}\n  \\centering\n  \\begin{tabular}{ll}\n    a & b \\\\\n  \\end{tabular}\n  \\caption{Our sizes}\\label{tab:sizes}\n\\end{table}';
// a PDF of n empty pages
function pdf(n) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${n} /Kids [${Array.from({ length: n }, (_, i) => `${i + 3} 0 R`).join(' ')}] >>`,
    ...Array.from({ length: n }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>')];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const k = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return k; });
  const x = out.length;
  return out + `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((k) => String(k).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
}
module.exports = ({ eq, has, sleep }) => {
  async function open(env, page, text, last, files = {}) {
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(text)} && $('#doc').textContent.includes(${JSON.stringify(last)})`, 9000, 'the paper');
    await sleep(150);
  }
  const now = (page, f = 'main.tex') => page.eval(`(flushEdits(), commit(), FILES[${JSON.stringify(f)}].text)`);
  const heads = (page) => page.eval(`[...document.querySelectorAll('#doc .heading > .num')].map((n) => n.textContent + ' ' + n.parentElement.querySelector('.htitle').textContent).join(' | ')`);
  const toast = (page) => page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ')`);
  const undo = async (page) => { await page.key('z', { ctrl: true }); await sleep(150); };
  const menu = async (page, k) => {
    await page.key('Enter', { alt: true });
    await page.waitFor(`!!document.querySelector('#typelist.blockmenu:not([hidden])')`, 3000, 'the menu');
    const rows = await page.eval(`$('#typelist').innerText`);
    if (k) { await page.key(k); await sleep(200); } else { await page.key('Escape'); }
    return rows;
  };
  return {
    async 'shorten: the foot says how many pages the PDF has, and follows each build'(env, page) {
      await open(env, page, PRE + 'Some words here.\n\\end{document}\n', 'Some words');
      eq(await page.eval(`($('#pages') || {}).textContent`), '', 'no PDF, no number');
      env.write('main.pdf', pdf(13));
      await page.waitFor(`$('#pages').textContent === '13 pages'`, 8000, 'the pages of the PDF');
      env.write('main.pdf', pdf(1));
      await page.waitFor(`$('#pages').textContent === '1 page'`, 8000, 'the pages of the next one');
      eq(await page.eval(`(() => { const a = $('#words').getBoundingClientRect(), b = $('#pages').getBoundingClientRect(); return b.width > 20 && b.left >= a.right && Math.abs(a.top - b.top) < 2 && b.right <= $('#sub').getBoundingClientRect().right; })()`), true, 'beside the words');
      // nothing in the foot is cut off, also in a narrow window
      for (const w of [1400, 900]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
        for (const state of ['ok', 'old', 'running']) {
          const got = await page.eval(`(() => { setBuild({ state: '${state}', message: { ok: 'PDF rebuilt', old: 'out of date', running: 'latexmk' }['${state}'], at: 7 }); showPages(13);
            const p = $('#pages').getBoundingClientRect(), end = $('#sub').getBoundingClientRect().right; return p.width > 20 && $('#pages').scrollWidth <= $('#pages').clientWidth + 1 && [...$('#sub').children].every((e) => !e.getClientRects().length || e.getBoundingClientRect().right <= end); })()`);
          eq(got, true, `${w} px, ${state}`);
        }
      }
    },
    async 'shorten: the next subsection takes its number when one is deleted with a selection'(env, page) {
      const cut = '\\subsection{Middle}\n\nMiddle words.\n\n';
      const text = PRE + '\\section{Start}\n\n\\subsection{First}\n\nFirst words.\n\n' + cut + '\\subsection{Third}\n\nThird words.\n\n\\section{Next}\n\nNext words.\n\\end{document}\n';
      await open(env, page, text, 'Next words');
      eq(await heads(page), '1 Start | 1.1 First | 1.2 Middle | 1.3 Third | 2 Next', 'before');
      await page.eval(`(() => { const t = [...document.querySelectorAll('#doc .htitle')].find((h) => h.textContent === 'Middle'), p = ORDER.find((s) => s.edit && s.src.includes('Middle words')).edit; t.focus(); const r = document.createRange(); r.selectNodeContents(p); getSelection().setBaseAndExtent(t, 0, r.endContainer, r.endOffset); })()`);
      await page.key('Delete');
      for (let i = 0; i < 20 && !(await heads(page)).includes('1.2 Third'); i++) await sleep(150);
      eq(await heads(page), '1 Start | 1.1 First | 1.2 Third | 2 Next', 'after');
      eq(await now(page), text.replace(cut, ''), 'only that is gone');
      await undo(page);
      eq(await heads(page), '1 Start | 1.1 First | 1.2 Middle | 1.3 Third | 2 Next', 'undone');
      eq(await now(page), text, 'the text undone');
    },
    async 'shorten: a table goes to the appendix out of its file, and Ctrl+Z brings it back'(env, page) {
      const part = `Words before, see \\cref{tab:sizes}.\n\n${TABLE}\n\nWords after.\n`;
      const main = PRE + '\\input{prelims}\n\n\\section{End}\n\nLast words.\n\n\\appendix\n\n\\section{More}\n\nMore words.\n\\end{document}\n';
      await open(env, page, main, 'More words', { 'prelims.tex': part });
      await page.select('Our sizes', 'end');
      has(await menu(page), 'To the appendix', 'the row');
      await page.select('Our sizes', 'end');
      await menu(page, 'a');
      eq(await now(page, 'prelims.tex'), part.replace(TABLE + '\n\n', ''), 'gone from its file');
      eq(await now(page), main.replace('More words.\n', `More words.\n\n${TABLE}\n`), 'at the end of the appendix');
      has(await toast(page), 'The table is in the appendix', 'said');
      await page.select('Our sizes', 'end');
      await menu(page, 'a');
      has(await toast(page), 'This table is in the appendix', 'not twice');
      await undo(page);
      eq(await now(page, 'prelims.tex'), part, 'back'); eq(await now(page), main, 'back in main.tex');
    },
    async 'shorten: a paper without an appendix gets one for its table, and words round it stay apart'(env, page) {
      const wrap = (s) => PRE + s + '\n\\end{document}\n', made = `\n\n\\appendix\n\n\\section{Further tables}\\label{app:tables}\n\n${TABLE}`;
      for (const [was, want] of [
        [`One here.\n${TABLE}\n\nTwo here.`, `One here.\n\nTwo here.${made}`],
        [`One here.\n${TABLE}\nTwo here.`, `One here.\nTwo here.${made}`],
        [`One here.\n\n${TABLE}`, `One here.${made}`],
        [`One here.\n\n${TABLE}\n% a note\n\nTwo here.`, `One here.\n\n% a note\n\nTwo here.${made}`],
      ]) {
        await open(env, page, wrap(was), 'One here');
        await page.select('Our sizes', 'end');
        await menu(page, 'a');
        eq(await now(page), wrap(want), was);
        await undo(page);
        eq(await now(page), wrap(was), 'undone');
      }
    },
    async 'shorten: a table of one version only stays, and says why'(env, page) {
      const text = PRE + `One here.\n\n\\iffalse\\else\n\nWords.\n\n${TABLE}\n\n\\fi\n\nTwo here.\n\\end{document}\n`;
      await open(env, page, text, 'Two here');
      await page.select('Our sizes', 'end');
      await menu(page, 'a');
      has(await toast(page), 'so it stays', 'the reason');
      eq(await now(page), text, 'nothing moved');
    },
    async 'shorten: Ctrl+Alt+1 in the heading of a subsection makes it a section'(env, page) {
      const text = PRE + '\\section{Start}\n\nWords.\n\n\\subsection{Part}\\label{s:part}\n\nPart words.\n\\end{document}\n';
      await open(env, page, text, 'Part words');
      await page.select('Part', 'end');
      await page.key('1', { ctrl: true, alt: true }); await sleep(200);
      eq(await now(page), text.replace('\\subsection{Part}', '\\section{Part}'), 'a section now');
      has(await toast(page), 'Now a section', 'said');
      await undo(page);
      eq(await now(page), text, 'undone');
      // a lower level still goes under it
      await page.select('Start', 'end');
      await page.key('2', { ctrl: true, alt: true }); await sleep(200);
      eq(await now(page), text.replace('\\section{Start}\n', '\\section{Start}\n\n\\subsection{Write here.}\n'), 'a subsection under the section');
    },
    async 'shorten: Ctrl+Alt+X in the title of a \\paragraph takes the title and leaves its text'(env, page) {
      const two = 'Above it.\n\\paragraph{Second way.}\\label{p:two} Its words.';
      const text = PRE + `\\paragraph{First way.} Words of it stay.\n\n${two}\n\nLast words.\n\\end{document}\n`;
      await open(env, page, text, 'Last words');
      await page.select('First way', 'end');
      await page.key('x', { ctrl: true, alt: true }); await sleep(200);
      eq(await now(page), text.replace('\\paragraph{First way.} ', ''), 'the title alone');
      has(await toast(page), 'its text stays', 'said');
      await undo(page);
      eq(await now(page), text, 'undone');
      await page.select('Second way', 'end');
      await page.key('x', { ctrl: true, alt: true }); await sleep(200);
      eq(await now(page), text.replace(two, 'Above it.\n\nIts words.'), 'the text above stays apart');
      await undo(page);
      await page.select('Words of it', 'end');
      await page.key('x', { ctrl: true, alt: true }); await sleep(200);
      eq(await now(page), text.replace('\\paragraph{First way.} Words of it stay.\n', ''), 'in its text: the whole paragraph, as before');
    },
  };
};
