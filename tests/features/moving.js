// Tests of static/features/moving.js: lists joined, a statement passed with its
// proof, authors in another order, half a theorem pasted, a click beside a line.
'use strict';
const paper = (body, cls = '\\documentclass{article}') => cls + '\n\\usepackage{amsthm}\n\\newtheorem{theorem}{Theorem}\n\\newtheorem{lemma}[theorem]{Lemma}\n\\begin{document}\n' + body + '\n\n\\end{document}\n';
module.exports = ({ eq, has, sleep }) => {
  async function open(env, page, body, last = 'Last words', cls) {
    if (await page.eval(`flushEdits(), commit(), Object.values(FILES).some((f) => f.text !== f.disk)`)) await page.save();
    const text = paper(body, cls);
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(text)} && ORDER.some((s) => s.edit && s.src.includes(${JSON.stringify(last)}))`, 9000, 'the paper');
    await sleep(100);
    await page.eval(`document.querySelectorAll('.toast').forEach((t) => t.remove())`);
  }
  const body = (page) => page.eval(`(flushEdits(), commit(), FILES['main.tex'].text.split('\\\\begin{document}\\n')[1].split('\\n\\n\\\\end{document}')[0])`);
  const undone = async (page, was, n = 1) => { for (let i = 0; i < n; i++) { await page.key('z', { ctrl: true }); await sleep(80); } eq(await body(page), was, 'Ctrl+Z gives all back'); };
  const said = (page) => page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ')`);
  // from the start of a to the end of b
  const pick = (page, a, b) => page.eval(`(() => { const f = (w) => { const t = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let n; while ((n = t.nextNode())) { const i = n.data.indexOf(w); if (i >= 0) return [n, i]; } };
    const a = f(${JSON.stringify(a)}), b = f(${JSON.stringify(b)}); hostOf(a[0]).focus(); getSelection().setBaseAndExtent(a[0], a[1], b[0], b[1] + ${b.length}); })()`);
  const clip = async (page, type) => { await page.eval(`(() => { if ('${type}' === 'cut') window.CLIP = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent('${type}', { clipboardData: CLIP, bubbles: true, cancelable: true })); })()`); await sleep(120); };
  const press = async (page, x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(80); };
  const move = async (page, key) => { await page.key(key, { alt: true, shift: true }); await sleep(150); };
  const list = (env, ...items) => `\\begin{${env}}\n${items.map((x) => '  \\item ' + x).join('\n')}\n\\end{${env}}`;
  const LEMMA = '\\begin{lemma}\\label{lem:one}\nFirst claim.\n\\end{lemma}\n\n\\begin{proof}\nIt is clear.\n\\end{proof}';

  return {
    async 'moving: a theorem cut in part is pasted as words, not as \\begin{theorem}'(env, page) {
      const was = `Words before stand here.\n\n${LEMMA}\n\n\\begin{theorem}[Name]\\label{thm:n}\nSecond claim here.\n\\end{theorem}\n\nLast words.`;
      await open(env, page, was);
      await pick(page, 'stand here', 'Second claim');
      await clip(page, 'cut');
      await page.select('Last words.', 'end');
      await clip(page, 'paste');
      eq(await body(page), `Words before \n\n\\begin{theorem}[Name]\\label{thm:n}\n here.\n\\end{theorem}\n\nLast words.stand here.\n\n${LEMMA}\n\nSecond claim`, 'pasted');
      eq((await said(page)).includes('not complete'), false, 'nothing was incomplete');
      await undone(page, was, 2);
      // from the middle of a statement to the text after it
      await pick(page, 'claim here', 'Last');
      await clip(page, 'cut');
      await page.select('Words before', 'start');
      await clip(page, 'paste');
      const now = await body(page);
      eq(now.startsWith('claim here.\n\nLastWords before'), true, now);
      await undone(page, was, 2);
    },
    async 'moving: half a list is pasted as a list'(env, page) {
      const was = `Words before.\n\n${list('itemize', 'Item one.', 'Item two.', 'Item three.')}\n\nWords after.\n\nLast words.`;
      await open(env, page, was);
      await pick(page, 'one.', 'Words after');
      await clip(page, 'cut');
      await page.select('Last words.', 'end');
      await clip(page, 'paste');
      const now = await body(page);
      eq((now.match(/\\begin\{itemize\}/g) || []).length, (now.match(/\\end\{itemize\}/g) || []).length, now);
      eq(/textbackslash/.test(now), false, now);
      has(now, `Last words.one.\n\\begin{itemize}\n  \\item Item two.\n  \\item Item three.\n\\end{itemize}\n\nWords after`);
      await undone(page, was, 2);
    },
    async 'moving: a paste into a heading says which comment and label it left out'(env, page) {
      await open(env, page, 'Words % a note\nare here\\label{x:y} now.\n\n\\section{Head}\n\nLast words.');
      await pick(page, 'Words', 'now');
      await clip(page, 'cut');
      await page.select('Head', 'end');
      await clip(page, 'paste');
      has(await body(page), '\\section{HeadWords are here now}');
      has(await said(page), 'Pasted without the comment and the label x:y, which cannot stand in a heading');
      await open(env, page, 'Words are here.\n\n\\section{Head}\n\nLast words.');
      await pick(page, 'Words', 'are');
      await clip(page, 'cut');
      await page.select('Head', 'end');
      await clip(page, 'paste');
      eq((await said(page)).includes('Pasted without'), false, 'nothing left out, nothing said');
    },
    async 'moving: a paragraph passes a statement together with its proof'(env, page) {
      const was = `Moving words.\n\n${LEMMA}\n\nLast words.`, after = `${LEMMA}\n\nMoving words.\n\nLast words.`;
      await open(env, page, was);
      await page.select('Moving', 'start');
      await move(page, 'ArrowDown');
      eq(await body(page), after, 'down');
      await move(page, 'ArrowUp');
      eq(await body(page), was, 'up');
      await undone(page, after);
      // from between the two it still gets out, one way and the other
      const between = LEMMA.replace('\n\n', '\n\nMoving words.\n\n') + '\n\nLast words.';
      await open(env, page, between);
      await page.select('Moving', 'start');
      await move(page, 'ArrowDown');
      eq(await body(page), after, 'out of the middle');
    },
    async 'moving: into a theorem and back leaves no empty line before a displayed formula'(env, page) {
      for (const was of ['Text runs into\n\\begin{equation}\n  a = b\n\\end{equation}\nand goes on.\n\nLast words.', 'Text runs into\n\\[ a = b \\]\n\nLast words.']) {
        await open(env, page, was);
        await page.select('Text runs', 'start');
        for (const k of ['t', 'm']) {
          await page.key('Enter', { alt: true }); await page.waitFor(`document.activeElement.closest('#blockmenu, .blockmenu, .popover, #menu') || true`, 1000, 'the menu'); await sleep(200);
          await page.key(k); await sleep(250);
          if (k === 't') has(await body(page), '\\begin{theorem}');
        }
        eq((await body(page)).trim(), was, 'as it was');
      }
      // a theorem before a formula and one after it
      await open(env, page, '\\begin{theorem}\nClaim is\n\\end{theorem}\n\\begin{equation}\n  a = b\n\\end{equation}\n\\begin{lemma}\nwhere it ends.\n\\end{lemma}\n\nLast words.');
      for (const w of ['Claim', 'where']) { await page.select(w, 'start'); await page.key('Enter', { alt: true }); await sleep(200); await page.key('m'); await sleep(250); }
      eq((await body(page)).trim(), 'Claim is\n\\begin{equation}\n  a = b\n\\end{equation}\nwhere it ends.\n\nLast words.');
    },
    async 'moving: two lists that follow each other become one with Backspace or Delete'(env, page) {
      const two = (gap, a = 'itemize', opt = '') => `Start.\n\n${list(a, 'First one.', 'First two.')}${gap}${list('itemize', 'Second one.', 'Second two.').replace('{itemize}', '{itemize}' + opt)}\n\nLast words.`;
      const one = (kept = '') => `Start.\n\n\\begin{itemize}\n  \\item First one.\n  \\item First two.\n${kept}  \\item Second one.\n  \\item Second two.\n\\end{itemize}\n\nLast words.`;
      const back = async () => { await page.select('Second one', 'start'); await page.key('Backspace'); await sleep(100); };
      const del = async () => { await page.select('First two.', 'end'); await page.key('Delete'); await sleep(100); };
      for (const go of [back, del]) {
        for (const [gap, opt, kept] of [['\n\n', '', ''], ['\n\n% a note\n\n', '[nosep]', '  % a note\n']]) {
          await open(env, page, two(gap, 'itemize', opt));
          await go();
          eq(await body(page), one(kept), 'joined');
          await page.type('X');
          has(await body(page), go === back ? '\\item XSecond one.' : 'First two.X\n', 'the cursor stays');
          await undone(page, two(gap, 'itemize', opt), 2);
        }
      }
      // the line between them deleted first, as a person does it
      await open(env, page, two('\n\nBetween.\n\n'));
      await pick(page, 'Between.', 'Between.');
      await page.key('Backspace'); await page.key('Backspace'); await sleep(80); await page.key('Delete'); await sleep(100);
      eq(await body(page), one(), 'the line, then the lists');
      await open(env, page, two('\n\nBetween.\n\n'));
      await pick(page, 'Between.', 'Between.');
      for (let i = 0; i < 3; i++) { await page.key('Backspace'); await sleep(80); }
      eq(await body(page), one(), 'with Backspace alone');
      // words between them, or a list of another kind: as before
      await open(env, page, two('\n\n', 'enumerate'));
      await del();
      eq(await body(page), two('\n\n', 'enumerate'), 'two kinds stay two lists');
      await open(env, page, two('\n\nBetween.\n\n'));
      await del();
      has(await body(page), 'Between.');
      eq((await body(page)).match(/\\begin\{itemize\}/g).length, 2, 'words between them');
    },
    async 'moving: a click just beside a full line puts the cursor at its end'(env, page) {
      const long = 'Some words that go on and on over many lines of the paper so that a line is full. '.repeat(6).trim();
      await open(env, page, long + '\n\nLast words.');
      const at = await page.eval(`(() => { const p = ORDER.find((s) => s.kind === 'para').edit, r = document.createRange(), n = p.firstChild, b = p.getBoundingClientRect(); let end = 0, top = null;
        for (let i = 0; i < n.data.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); if (!q.width) continue; if (top === null) top = q.top; if (Math.abs(q.top - top) > 5) { end = i; break; } }
        return { l: b.left, r: b.right, y: top + 8, end }; })()`);
      for (const [x, want] of [[at.r + 1, 'end'], [at.r + 20, 'end'], [at.r + 40, 'end'], [at.l - 12, 'start']]) {
        await page.eval(`document.activeElement.blur(), getSelection().removeAllRanges()`);
        await press(page, x, at.y);
        await page.type('Q');
        const place = want === 'end' ? long.slice(0, at.end).trimEnd().length : 0;
        eq(await body(page), long.slice(0, place) + 'Q' + long.slice(place) + '\n\nLast words.', 'at ' + x);
        await undone(page, long + '\n\nLast words.');
      }
    },
    async 'moving: an author changes places with the next, by the keys that move a paragraph'(env, page) {
      const names = () => page.eval(`[...document.querySelectorAll('.docauthors [data-front="name"]')].map((n) => (n.querySelector('input') || {}).value || n.textContent).join('|')`);
      const go = async (body0, cls, from, key, want, shown) => {
        await open(env, page, body0, 'Last words', cls);
        await page.click(`js:[...document.querySelectorAll('.docauthors [data-front="name"]')].find((n) => n.textContent.includes('${from}'))`);
        await page.waitFor(`!!document.querySelector('.docauthors .authoredit')`, 3000, 'the name open');
        await move(page, key);
        eq(await body(page), want, 'moved');
        has(await names(), shown);
      };
      const end = '\n\\maketitle\n\nLast words.', head = '\\title{A}\n';
      const was = head + '\\author{Ann Lee \\\\ Here % a note\n  \\and Bo Li \\\\ There \\and Cy Wu \\\\ Yonder}' + end;
      await go(was, undefined, 'Ann', 'ArrowDown', head + '\\author{Bo Li \\\\ There % a note\n  \\and Ann Lee \\\\ Here \\and Cy Wu \\\\ Yonder}' + end, 'Bo Li|Ann Lee|Cy Wu');
      has(await said(page), 'Ann Lee is author 2 of 3 now');
      eq(await page.eval(`[...document.querySelectorAll('.docauthors .affil')].map((n) => n.textContent).join('|')`), '1 There|2 Here|3 Yonder', 'the affiliations in the order of the names');
      // the name is still open: once more, and past the end
      await move(page, 'ArrowDown');
      eq(await names(), 'Bo Li|Cy Wu|Ann Lee');
      await move(page, 'ArrowDown');
      has(await said(page), 'Ann Lee is already the last author');
      await undone(page, was, 2);
      // authors with commands of their own
      const lip = (a, b) => head + `\\author{${a}}{Here}{${a[0]}@x.org}{}{}\n\\author{${b}}{There}{${b[0]}@x.org}{}{}` + end;
      const acm = (...l) => head + l.map((a) => `\\author{${a}}\n\\orcid{${a.length}}\n\\affiliation{\\institution{Of ${a}}\\country{X}}\n\\email{${a[0]}@x.org}`).join('\n\n') + end;
      await go(acm('Ann Lee', 'Bo Li'), '\\documentclass{acmart}', 'Bo', 'ArrowUp', acm('Bo Li', 'Ann Lee'), 'Bo Li|Ann Lee');
      const swapped = head + '\\author{Bo Li}{There}{B@x.org}{}{}\n\\author{Ann Lee}{Here}{A@x.org}{}{}' + end;
      await go(lip('Ann Lee', 'Bo Li'), '\\documentclass{lipics-v2021}', 'Bo', 'ArrowUp', swapped, 'Bo Li|Ann Lee');
      const inst = (a, b) => head + `\\author{${a} \\and ${b}}\n\\institute{Here \\and There}` + end;
      await go(inst('Ann Lee\\inst{1}', 'Bo Li\\inst{2}'), '\\documentclass{llncs}', 'Ann', 'ArrowDown', inst('Bo Li\\inst{2}', 'Ann Lee\\inst{1}'), 'Bo Li|Ann Lee');
      await page.key('Escape');
      await page.save();
      eq(env.read('main.tex').includes('Bo Li\\inst{2} \\and Ann Lee\\inst{1}'), true, 'saved');
    },
    async 'moving: who drags a section in the Contents is told the keys, and they work there'(env, page) {
      const s = (n) => `\\section{${n}}\nText of ${n}.`;
      await open(env, page, `${s('One')}\n\n${s('Two')}\n\nLast words.`);
      await page.eval(`toggleSidebar(true), SIDEBAR.tab = 'contents', refreshSidebar()`);
      await page.waitFor(`[...document.querySelectorAll('.sb-item')].some((x) => /Two/.test(x.textContent))`, 3000, 'the list');
      const r = await page.eval(`(() => { const b = [...document.querySelectorAll('.sb-item')].find((x) => /Two/.test(x.textContent)).getBoundingClientRect(); return { x: b.left + 40, y: b.top + 8 }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...r, button: 'left', buttons: 1, clickCount: 1 });
      for (const d of [6, 14, 24]) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y - d, button: 'left', buttons: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y - 24, button: 'left', clickCount: 1 });
      await sleep(100);
      has(await said(page), 'To move a section, click it here, then press Ctrl+Alt+↑ or Ctrl+Alt+↓');
      await press(page, r.x, r.y);
      await page.key('ArrowUp', { ctrl: true, alt: true });
      await sleep(200);
      has(await body(page), `${s('Two')}\n\nLast words.\n\n${s('One')}`);
    },
  };
};
