// What the tester found who deleted, joined and moved everything in a paper:
// no word and no comment goes that was not meant to go.
'use strict';
const paper = (body, pre = '') => '\\documentclass{article}\n\\usepackage{amsthm}\n\\newtheorem{theorem}{Theorem}\n\\newtheorem{corollary}{Corollary}\n' + pre + '\\begin{document}\n' + body + '\n\\end{document}\n';
module.exports = ({ eq, sleep }) => {
  async function open(env, page, body, last, pre) {
    if (await page.eval(`flushEdits(), commit(), Object.values(FILES).some((f) => f.text !== f.disk)`)) await page.save();
    env.write('main.tex', paper(body, pre));
    await page.eval('load(true)');
    await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(paper(body, pre))} && ORDER.some((s) => s.edit && s.src.includes(${JSON.stringify(last)}))`, 9000, 'the paper');
    await sleep(100);
  }
  // the body as it would be saved
  const body = (page) => page.eval(`(flushEdits(), commit(), FILES['main.tex'].text.split('\\\\begin{document}\\n')[1].split('\\n\\\\end{document}')[0])`);
  const undone = async (page, was) => { await page.key('z', { ctrl: true }); await sleep(80); eq(await body(page), was, 'Ctrl+Z gives all back'); };
  const mouse = (page, type, x, y) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const toast = (page) => page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ')`);
  // where a word of the paper stands
  const box = (page, word) => page.eval(`(() => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.data.indexOf(${JSON.stringify(word)}); if (i < 0) continue;
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${word.length}); const b = r.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; } return null; })()`);
  // selects from the start of one word to the end of another, over blocks
  const span = (page, a, b) => page.eval(`(() => { const at = (w, end) => { const t = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let n; while ((n = t.nextNode())) { const i = n.data.indexOf(w); if (i >= 0) return [n, i + (end ? w.length : 0)]; } };
    const x = at(${JSON.stringify(a)}), y = at(${JSON.stringify(b)}, true); hostOf(x[0]).focus(); getSelection().setBaseAndExtent(...x, ...y); })()`);

  return {
    async 'rearrange: selected text is never dragged, also not from its very edge'(env, page) {
      const was = 'First we have it. Second sentence stands here.\n\nOther words are down here.';
      await open(env, page, was, 'Other words');
      await page.eval(`window.textWith = (w) => { const t = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let n; while ((n = t.nextNode())) if (n.data.includes(w)) return n; }; 0`);
      for (const off of [-1, -0.5, 0, 0.5, 2]) {
        await page.eval(`(() => { const n = textWith('Second'); const i = n.data.indexOf('Second'); n.parentElement.closest('[contenteditable=true]').focus(); getSelection().setBaseAndExtent(n, i, n, n.data.length); })()`);
        const a = await box(page, 'Second'), b = await box(page, 'are down');
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.l + off, y: (a.t + a.b) / 2 });
        await mouse(page, 'mousePressed', a.l + off, (a.t + a.b) / 2);
        for (let k = 1; k <= 8; k++) { await mouse(page, 'mouseMoved', a.l + (b.l - a.l) * k / 8, a.t + (b.t + 8 - a.t) * k / 8); await sleep(15); }
        await mouse(page, 'mouseReleased', b.l, b.t + 8);
        await sleep(80);
        eq(await body(page), was, 'pressed ' + off + ' px from the edge');
      }
      eq(await page.eval(`(() => { const t = textWith('Second'); const e = new DragEvent('dragstart', { bubbles: true, cancelable: true }); t.dispatchEvent(e); return e.defaultPrevented; })()`), true, 'a drag that starts at the text itself');
    },
    async 'rearrange: the term of an item stays as words when the item is joined'(env, page) {
      const list = (env2, a, b) => `Words before.\n\n\\begin{${env2}}\n  \\item[${a}] The text one.\n  \\item[${b}] The text two.\n\\end{${env2}}\n\nLast words.`;
      const was = list('description', 'Termone', 'Termtwo');
      await open(env, page, was, 'Last words');
      await page.select('The text one', 'start'); await page.key('Backspace'); await sleep(80);
      eq(await body(page), 'Words before.\n\n\\textbf{Termone} The text one.\n\\begin{description}\n  \\item[Termtwo] The text two.\n\\end{description}\n\nLast words.', 'the first item');
      await undone(page, was);
      await page.select('text one.', 'end'); await page.key('Delete'); await sleep(80);
      const joined = 'Words before.\n\n\\begin{description}\n  \\item[Termone] The text one.\n  \\textbf{Termtwo} The text two.\n\\end{description}\n\nLast words.';
      eq(await body(page), joined, 'Delete at the end of the first');
      await undone(page, was);
      await page.select('The text two', 'start'); await page.key('Backspace'); await sleep(80);
      eq(await body(page), joined, 'Backspace at the start of the second');
      await undone(page, was);
      const num = list('enumerate', '(a)', '(b)');
      await open(env, page, num, 'Last words');
      await page.select('text one.', 'end'); await page.key('Delete'); await sleep(80);
      eq(await body(page), 'Words before.\n\n\\begin{enumerate}\n  \\item[(a)] The text one.\n  (b) The text two.\n\\end{enumerate}\n\nLast words.', 'a number of its own');
    },
    async 'rearrange: an item with a term and no text yet keeps its term'(env, page) {
      const was = 'Words before.\n\n\\begin{description}\n  \\item[Termone] The text one.\n  \\item[Termtwo] Q\n  \\item[Termthree] The text three.\n\\end{description}\n\nLast words.';
      await open(env, page, was, 'Last words');
      await page.select('Q', 'end'); await page.key('Backspace'); await page.key('Backspace'); await sleep(80);
      eq((await body(page)).replace(/\s+/g, ' '), 'Words before. \\begin{description} \\item[Termone] The text one. \\textbf{Termtwo} \\item[Termthree] The text three. \\end{description} Last words.', 'Backspace');
      await open(env, page, was + ' ', 'Last words');
      await page.select('Q', 'end'); await page.key('Backspace'); await page.key('Enter'); await sleep(80);
      eq(/\\item\[Termtwo\]/.test(await body(page)), true, 'Enter');
      await open(env, page, was, 'Last words');
      await page.select('Q', 'end'); await page.key('Backspace'); await page.key('Delete'); await sleep(80);
      const t = await body(page);
      eq([/Termtwo/.test(t), /Termthree/.test(t)].join(), 'true,true', 'Delete');
    },
    async 'rearrange: a comment between two paragraphs stays when they are joined'(env, page) {
      const was = 'Words before.\n\n% only a comment\n\nNext words here.\n\nLast words.';
      await open(env, page, was, 'Last words');
      await page.select('Next words', 'start'); await page.key('Backspace'); await sleep(80);
      eq(await body(page), 'Words before.\n% only a comment\nNext words here.\n\nLast words.', 'Backspace');
      await page.typeKeys('new '); await sleep(80);
      eq(await body(page), 'Words before.\n% only a comment\nnew Next words here.\n\nLast words.', 'what is typed then');
      await page.save(); eq(env.read('main.tex'), paper('Words before.\n% only a comment\nnew Next words here.\n\nLast words.'), 'the file');
      await open(env, page, was, 'Next words');
      await page.select('Words before.', 'end'); await page.key('Delete'); await sleep(80);
      eq(await body(page), 'Words before.\n% only a comment\nNext words here.\n\nLast words.', 'Delete');
      await undone(page, was);
      const tight = 'Words before.\n% above\n\n% two\n% lines\nNext words here.\n\nLast words.';
      await open(env, page, tight, 'Last words');
      await page.select('Next words', 'start'); await page.key('Backspace'); await sleep(80);
      eq(((await body(page)).match(/%[^\n]*/g) || []).join(), '% above,% two,% lines', 'comments at the paragraphs');
    },
    async 'rearrange: Backspace and Delete never draw words into a comment, and never take it'(env, page) {
      const cases = ['One here.\n\n% how it was\n\nTwo here.', 'One here.\n% how it was\n\nTwo here.', 'One here. % how it was\n\nTwo here.', 'One here.\n\n% how it was\nTwo here.',
        'One here.\n\n% how it was\n% and more\n\nTwo here.', 'One here.\n\n% how it was\n\n\\textbf{Two here.}', '\\emph{One here.}\n\n% how it was\n\n\\emph{Two here.}', 'One here. % how it was\n\n$x$ Two here.',
        '\\begin{itemize}\n\\item One here. % how it was\n\\item Two here.\n\\end{itemize}', '\\begin{itemize}\n\\item One here.\n% how it was\n\n\\item Two here.\n\\end{itemize}'];
      for (const was of cases) for (const key of ['Backspace', 'Delete']) {
        await open(env, page, was + '\n\nLast words.', 'Last words');
        if (key === 'Backspace') await page.select('Two here', 'start'); else await page.select('One here.', 'end');
        for (let k = 1; k <= 3; k++) {
          await page.key(key); await sleep(60);
          const now = await body(page), what = `${key} ${k} in ${JSON.stringify(was)}: ${JSON.stringify(now)}`;
          eq(/%[^\n]*(wo here|ne here|\$x|Last)/.test(now), false, what);
          eq((now.match(/% how it was(?=\n)/g) || []).length, 1, 'the comment is there, ' + what);
        }
        await page.typeKeys('new'); await sleep(60);
        eq(/%[^\n]*new/.test(await body(page)), false, 'typed then: ' + await body(page));
      }
    },
    async 'rearrange: a comment ends its line, whatever stands behind it'(env, page) {
      await open(env, page, 'Words.\n\nLast words.', 'Last words');
      const got = await page.eval(`(() => {
        const note = () => chip('hidden', '% c'), el2 = (t, ...k) => { const e = document.createElement(t); e.append(...k); return e; };
        const at = (...k) => ser(el2('div', ...k));
        return [at('a ', note(), 'b'), at('a ', note(), '', 'b'), at('a ', note(), chip('math', '$x$')), at('a ', note(), el2('strong', 'b')), at(el2('em', 'a ', note()), 'b'),
          at(el2('em', el2('strong', 'a ', note()))), at('a ', note(), chip('nl', '\\n', ' '), 'b'), at('a ', note(), chip('parbreak', '\\n\\n', ''), 'b'), at('a ', note()), at(el2('span', 'a ', note()), el2('span', 'b'))];
      })()`);
      eq(got.join(' | '), ['a % c\nb', 'a % c\nb', 'a % c\n$x$', 'a % c\n\\textbf{b}', '\\emph{a % c\n}b', '\\emph{\\textbf{a % c\n}}', 'a % c\nb', 'a % c\n\nb', 'a % c', 'a % c\nb'].join(' | '), 'as LaTeX');
    },
    async 'rearrange: deleting a paragraph leaves the comment above it'(env, page) {
      await open(env, page, 'Words before.\n\n% only a comment\n\nNext words here.\n\nLast words.', 'Last words');
      await page.select('Next words', 'start'); await page.key('x', { ctrl: true, alt: true }); await sleep(100);
      eq(await body(page), 'Words before.\n\n% only a comment\n\nLast words.', 'the comment');
      await open(env, page, 'Words before.\n\nNext % inside\nwords here.\n\nLast words.', 'Last words');
      await page.select('words here', 'start'); await page.key('x', { ctrl: true, alt: true }); await sleep(100);
      eq(await body(page), 'Words before.\n\nLast words.', 'a comment inside goes with it');
      eq(/comment/.test(await toast(page)), true, 'and it is said');
    },
    async 'rearrange: deleting the abstract leaves \\maketitle'(env, page) {
      const pre = '\\title{A title}\n\\author{Ann Abe}\n', was = '\\maketitle\n\\begin{abstract}\nShort words of it.\n\\end{abstract}\n\nLast words.';
      await open(env, page, was, 'Last words', pre);
      await page.select('Short words', 'start'); await page.key('x', { ctrl: true, alt: true }); await sleep(100);
      eq(await body(page), '\\maketitle\n\nLast words.', 'the title stays');
      await undone(page, was);
    },
    async 'rearrange: an empty item taken away leaves the cursor in its place'(env, page) {
      await open(env, page, 'Words before.\n\\begin{itemize}\n  \\item The first item.\n\n  Second part of it.\n  \\item The next item.\n  \\item Third.\n    \\[ a = b \\]\n  \\item Fourth.\n\\end{itemize}\n\nLast words.', 'Last words');
      await page.select('Third.'); await page.key('Delete'); await sleep(50);
      await page.key('Delete'); await sleep(50); await page.typeKeys('new'); await sleep(80);
      const t = await body(page);
      eq(/\\item The next item\.\s+new\s+\\\[ a = b \\\]\s+\\item Fourth/.test(t) ? 'where the item was' : t, 'where the item was', 'typed after Delete');
    },
    async 'rearrange: the second paragraph of an item stands under its item'(env, page) {
      await open(env, page, '\\begin{itemize}\n  \\item The first item.\n\n  Second part of it.\n  \\item The next item.\n\\end{itemize}\nAfter it.\n\nLast words.', 'Last words');
      const x = {}; for (const w of ['The first', 'Second part', 'The next', 'After it', 'Last words']) x[w] = Math.round((await box(page, w)).l);
      eq([Math.abs(x['Second part'] - x['The first']) > 3 ? 1 : 0, x['The next'] - x['The first'], x['After it'] - x['Last words'], x['The first'] > x['Last words']].join(), '0,0,0,true', 'the left edges');
    },
    async 'rearrange: every button beside a short theorem can be reached along the column'(env, page) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 820, deviceScaleFactor: 1, mobile: false });
      await open(env, page, 'Words before.\n\n\\begin{corollary}\nWe have it.\n\\end{corollary}\n\\begin{theorem}\nIt holds.\n\\end{theorem}\n\nLast words.', 'Last words');
      await page.waitFor(`document.querySelectorAll('#doc .tint').length === 2`, 5000, 'the tints');
      const a = await box(page, 'We have');
      const go = async (x, y) => { await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); };
      await go(a.l, (a.t + a.b) / 2); await sleep(80);
      const tools = await page.eval(`[...ORDER.find((s) => s.src.includes('We have')).el.querySelectorAll('.tools button')].filter((b) => b.offsetWidth).map((b) => { const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })`);
      eq(tools.length > 2, true, 'the buttons');
      let from = [tools[0][0] + 12, (a.t + a.b) / 2];
      const got = [];
      for (const t of tools) {
        for (let k = 1; k <= 6; k++) { await go(from[0] + (t[0] - from[0]) * k / 6, from[1] + (t[1] - from[1]) * k / 6); await sleep(10); }
        got.push(await page.eval(`(() => { const b = document.elementFromPoint(${t[0]}, ${t[1]}).closest('.tools button'); return !!b && segOf(b).src.includes('We have'); })()`));
        from = t;
      }
      eq(got.join(), tools.map(() => 'true').join(), 'the button under the mouse is of this theorem');
    },
    async 'rearrange: a list pasted in the middle of an item parts it there'(env, page) {
      const was = '\\begin{itemize}\n  \\item One two three four.\n  \\item Last item.\n\\end{itemize}\n\nLast words.';
      await open(env, page, was, 'Last words');
      const list = '\\begin{itemize}\n  \\item New one.\n  \\item New two.\n\\end{itemize}';
      await page.select('three', 'start'); await page.paste(list); await sleep(100);
      eq(await body(page), '\\begin{itemize}\n  \\item One two\n  \\item New one.\n  \\item New two.\n  \\item three four.\n  \\item Last item.\n\\end{itemize}\n\nLast words.', 'at the cursor');
      await undone(page, was);
      await page.select('four.', 'end'); await page.paste(list); await sleep(100);
      eq(await body(page), '\\begin{itemize}\n  \\item One two three four.\n  \\item New one.\n  \\item New two.\n  \\item Last item.\n\\end{itemize}\n\nLast words.', 'at its end');
    },
    async 'rearrange: Backspace at the start of a heading says what it did, its label too'(env, page) {
      await open(env, page, '\\section{One}\n\nWords.\n\n\\subsection{Two of it}\\label{sec:two}\n\nLast words.', 'Last words');
      await page.select('Two of it', 'start'); await page.key('Backspace'); await sleep(80);
      eq([/\\section\{Two of it\}/.test(await body(page)), /now a section/i.test(await toast(page))].join(), 'true,true', 'a section');
      await page.key('Backspace'); await sleep(80);
      eq([/\n\nTwo of it\n\n/.test(await body(page)), /sec:two/.test(await toast(page))].join(), 'true,true', 'text');
    },
    async 'rearrange: a paragraph beside \\else changes places in its own version only'(env, page) {
      const pre = '\\newif\\iffull\n\\fulltrue\n', was = 'Words before.\n\n\\iffull Alpha one.\n\nBeta two.\n\\else Gamma three.\n\\fi\n\nLast words.', turned = was.replace('Alpha one', 'X').replace('Beta two', 'Alpha one').replace('X', 'Beta two');
      await open(env, page, was, 'Last words', pre);
      await page.select('Beta two', 'start'); await page.key('ArrowUp', { alt: true, shift: true }); await sleep(100);
      eq(await body(page), turned, 'up');
      eq(await page.eval(`getSelection().focusNode.data.includes('Beta two')`), true, 'the cursor goes along');
      await page.key('ArrowDown', { alt: true, shift: true }); await sleep(100);
      eq(await body(page), was, 'and back');
      await page.key('ArrowDown', { alt: true, shift: true }); await sleep(100);
      eq(await body(page), was, 'not into the other version');
      eq(/iffull/.test(await toast(page)), true, 'and it is said');
      await page.select('Last words', 'start'); await page.key('ArrowUp', { alt: true, shift: true }); await sleep(100);
      eq(await body(page), 'Words before.\n\nLast words.\n\n\\iffull Alpha one.\n\nBeta two.\n\\else Gamma three.\n\\fi', 'over all of it');
    },
    async 'rearrange: a figure does not enter a version, and keeps paragraphs apart'(env, page) {
      const fig = '\\begin{figure}[t]\n  \\caption{Capword here.}\n\\end{figure}', pre = '\\newif\\iffull\n\\fulltrue\n';
      const down = async () => { await page.select('Capword', 'start'); await page.key('ArrowDown', { ctrl: true, alt: true }); await sleep(120); return body(page); };
      const up = async () => { await page.select('Capword', 'start'); await page.key('ArrowUp', { ctrl: true, alt: true }); await sleep(120); return body(page); };
      const was = `Words before.\n\n${fig}\n\n\\section{Head}\nPar one.\n\nPar two.\n\nLast words.`;
      await open(env, page, was, 'Last words');
      const steps = [was];
      steps.push(await down(), await down(), await down());
      eq(steps[3], `Words before.\n\n\\section{Head}\nPar one.\n\nPar two.\n\n${fig}\n\nLast words.`, 'three down');
      for (let k = 2; k >= 0; k--) eq(await up(), steps[k], 'up to ' + k);
      // text on the line after the figure
      await open(env, page, `\\section{Head}\n${fig}\nPar one.\n\nPar two.\n\nLast words.`, 'Last words');
      await down(); 
      eq(/Par one\.\s*\n\s*\n\s*Par two/.test((await down()).replace(fig, '')), true, 'still two paragraphs');
      const full = `${fig}\n\n\\iffull Alpha one.\n\nBeta two.\n\\else Gamma three.\n\\fi\n\nLast words.`;
      await open(env, page, full, 'Last words', pre);
      eq(await down(), `\\iffull Alpha one.\n\nBeta two.\n\\else Gamma three.\n\\fi\n\n${fig}\n\nLast words.`, 'over both versions');
    },
    async 'rearrange: the comment behind a file goes with its section'(env, page) {
      env.write('sections/one.tex', '\\section{First}\nText of one.\n'); env.write('sections/two.tex', '\\section{Second}\nText of two.\n'); env.write('sections/three.tex', '\\section{Third}\nText of three.\n');
      const was = '\\input{sections/one}\n\\input{sections/two} % the long one\n\\input{sections/three}\n\nLast words.';
      await open(env, page, was, 'Last words');
      await page.waitFor(`ORDER.some((s) => s.kind === 'heading' && s.src.includes('Second'))`, 5000, 'the sections');
      await page.select('Second', 'start'); await page.key('ArrowUp', { ctrl: true, alt: true }); await sleep(120);
      eq(await body(page), '\\input{sections/two} % the long one\n\\input{sections/one}\n\\input{sections/three}\n\nLast words.', 'up');
      await undone(page, was);
    },
    async 'rearrange: the comment behind a row of a table goes with the row'() {
      const L = require('../../static/latex.js'), T = require('../../static/features/tablecore.js');
      const src = '\\begin{tabular}{lc}\n\\hline\na & 1 \\\\\nb & 2 \\\\ % measured twice\n\\hline\nc & 3 \\\\[2pt] % of c\nd & 4\n\\end{tabular}';
      const moved = (y, to, from = src) => { const t = L.parseTabulars(from)[0]; T.moveRows(t, y, y, to); return from.slice(0, t.bodyStart) + L.tabularBody(t) + from.slice(t.bodyEnd); };
      const rows = (s) => s.split('\n').filter((l) => /&/.test(l)).map((l) => l.replace(/\s+/g, ' ')).join('|');
      eq(rows(moved(1, 0)), 'b & 2 \\\\ % measured twice|a & 1 \\\\|c & 3 \\\\[2pt] % of c|d & 4', 'up');
      eq(moved(0, 2, moved(1, 0)), src, 'and back');
      const last = moved(1, 4);
      eq([/b & 2\s*% measured twice\n/.test(last), /d & 4\s*\\\\/.test(last), /% of c/.test(last)].join(), 'true,true,true', 'to the end: ' + last);
    },
    async 'rearrange: a paragraph beside \\else becomes a theorem in its own version'(env, page) {
      await open(env, page, '\\iffull Alpha one.\n\nBeta two.\n\\else Gamma three.\n\\fi\n\nLast words.', 'Last words', '\\newif\\iffull\n\\fulltrue\n');
      await page.select('Beta two', 'start'); await page.key('Enter', { alt: true }); await sleep(150); await page.typeKeys('t'); await sleep(200);
      eq(await body(page), '\\iffull Alpha one.\n\n\\begin{theorem}\nBeta two.\n\\end{theorem}\n\\else Gamma three.\n\\fi\n\nLast words.', 'the theorem');
    },
    async 'rearrange: a section is not split inside a proof of several paragraphs'(env, page) {
      const was = '\\section{One}\nWords.\n\n\\begin{proof}\nFirst part.\n\nSecond part.\n\\end{proof}\n\nLast words.';
      await open(env, page, was, 'Last words');
      await page.select('part.', 'start'); await page.select('Second', 'end'); await page.key('s', { ctrl: true, alt: true }); await sleep(200);
      eq(await body(page), was, 'nothing is changed');
      eq(/inside the proof/.test(await toast(page)), true, 'and it is said');
      await page.select('Last', 'start'); await page.key('s', { ctrl: true, alt: true }); await sleep(200);
      eq(/\\end\{proof\}\s+\\section\{/.test(await body(page)), true, 'after it');
    },
    async 'rearrange: a list command in a list turns its kind'(env, page) {
      const was = 'Words before.\n\\begin{itemize}\n  \\item One it. % note\n  \\item Two it.\n    \\begin{enumerate}[label=(\\roman*)]\n      \\item Inner a.\n    \\end{enumerate}\n  \\item Three it.\n\\end{itemize}\n\nLast words.';
      await open(env, page, was, 'Last words');
      await page.eval(`(() => { const f = (w) => { const t = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let n; while ((n = t.nextNode())) if (n.data.includes(w)) return n; }; const a = f('One it'), b = f('Three it'); hostOf(a).focus(); getSelection().setBaseAndExtent(a, a.data.indexOf('One'), b, b.data.indexOf('Three') + 8); })()`);
      await page.eval(`insertList('enumerate')`); await sleep(120);
      const turned = was.replace('\\begin{itemize}', '\\begin{enumerate}').replace('\\end{itemize}', '\\end{enumerate}');
      eq(await body(page), turned, 'selected items');
      await undone(page, was);
      await page.select('Inner', 'end'); await page.eval(`insertList('itemize')`); await sleep(120);
      eq(await body(page), was.replace('{enumerate}[label=(\\roman*)]', '{itemize}').replace('\\end{enumerate}', '\\end{itemize}'), 'the inner list alone');
      await undone(page, was);
      await page.select('Two it', 'end'); await page.eval(`insertList('itemize')`); await sleep(80);
      eq(await body(page), was, 'of that kind already');
    },
    async 'rearrange: an item that is cut takes its label along'(env, page) {
      for (const [one, sel] of [['\\item\\label{it:x} Alpha one.', 'Alpha one.'], ['\\item Alpha one. \\label{it:x}', 'Alpha one.']]) {
        const was = `See \\ref{it:x}.\n\n\\begin{enumerate}\n  ${one}\n  \\item Beta two.\n\\end{enumerate}\n\nLast words.`;
        await open(env, page, was, 'Last words');
        await page.select(sel);
        await page.eval(`(() => { window.CB = new DataTransfer(); getSelection().focusNode.parentElement.dispatchEvent(new ClipboardEvent('cut', { clipboardData: CB, bubbles: true, cancelable: true })); })()`); await sleep(100);
        eq(/\\label/.test(await body(page)), false, 'the label is cut');
        await page.select('Beta two.', 'end'); await page.key('Enter'); await sleep(80);
        await page.eval(`(() => { const s = getSelection(), n = s.focusNode; (n.nodeType === 1 ? n : n.parentElement).dispatchEvent(new ClipboardEvent('paste', { clipboardData: CB, bubbles: true, cancelable: true })); })()`); await sleep(120);
        const t = await body(page);
        eq(/\\item Beta two\.\s+\\item\s*(\\label\{it:x\} ?Alpha one\.|Alpha one\. ?\\label\{it:x\})/.test(t) ? 'with it' : t, 'with it', 'pasted');
        // part of an item: its label stays
        await open(env, page, was, 'Last words');
        await page.select('Alpha'); await page.eval(`getSelection().focusNode.parentElement.dispatchEvent(new ClipboardEvent('cut', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }))`); await sleep(80);
        eq(/\\label\{it:x\}/.test(await body(page)), true, 'part of it');
      }
    },
    async 'rearrange: a section pasted in a proof, a statement or a list goes behind it or in front of it'(env, page) {
      const sec = '\\subsection{Moved}\\label{sec:m}\n\nMoved words.', after = '\n\n\\section{Next}\n\nLast words.';
      const envs = { proof: '\\begin{proof}\nWe show it.\n\\end{proof}', theorem: '\\begin{theorem}[Name]\\label{t}\nWe show it.\n\\end{theorem}', list: '\\begin{itemize}\n  \\item We show it.\n\\end{itemize}' };
      for (const [name, block] of Object.entries(envs)) for (const how of ['end', 'Enter', 'middle', 'start']) {
        const was = 'Words before.\n\n' + block + after, front = how === 'start';
        await open(env, page, was, 'Last words');
        await page.select(how === 'middle' ? 'show it' : 'We show it.', how === 'end' || how === 'Enter' ? 'end' : 'start');
        if (how === 'Enter') { await page.key('Enter'); await sleep(60); }
        await page.paste(sec); await sleep(120);
        eq(await body(page), 'Words before.\n\n' + (front ? sec + '\n\n' + block : block + '\n\n' + sec) + after, name + ', ' + how);
        eq((await toast(page)).includes(`Pasted ${front ? 'in front of' : 'behind'} the ${name}: a section cannot be inside it`), true, 'it is said: ' + await toast(page));
        if (how === 'middle') await undone(page, was);
        else { await page.typeKeys('Typed.'); eq((await body(page)).includes('Moved words.Typed.'), true, 'the cursor is at its end'); }
      }
      const two = 'Words before.\n\n\\begin{proof}\nFirst part.\n\nWe show it.\n\\end{proof}\nTail words.' + after;
      await open(env, page, two, 'Last words');
      await page.select('First part.', 'end'); await page.paste(sec); await sleep(120);
      eq(await body(page), two.replace('\nTail', '\n\n' + sec + '\n\nTail'), 'a proof of two paragraphs, with words right behind it');
      await page.save(); eq(env.read('main.tex'), paper(await body(page)), 'the file');
      await open(env, page, two, 'Last words');
      await page.select('We show it.', 'end'); await page.paste(' And more.'); await sleep(80);
      eq(await body(page), two.replace('show it.', 'show it. And more.'), 'words go in as before');
    },
    async 'rearrange: a section pasted at the start of a heading stands in front of it'(env, page) {
      const sec = '\\section{Moved}\\label{sec:m}\n\nMoved words.', was = 'Words before.\n\n\\section{Next}\\label{sec:n}\n\nLast words.';
      await open(env, page, was, 'Last words');
      await page.select('Next', 'start'); await page.paste(sec); await sleep(120);
      eq(await body(page), 'Words before.\n\n' + sec + '\n\n\\section{Next}\\label{sec:n}\n\nLast words.', 'in front of it');
      await page.typeKeys('Typed.'); eq((await body(page)).includes('Moved words.Typed.'), true, 'the cursor is at its end');
      await open(env, page, was, 'Last words');
      await page.select('Next', 'end'); await page.paste('\\section{ Words}'); await sleep(120);
      eq(/^Words before\.\n\n\\section\{Next ?Words\}\\label\{sec:n\}\n\nLast words\.$/.test(await body(page)), true, 'the words of a heading alone go into it: ' + await body(page));
    },
    async 'rearrange: a deletion that ends in an entry of the bibliography leaves its \\bibitem'(env, page) {
      for (const sep of ['\n', '\n\n']) {
        const head = '\\begin{thebibliography}{9}', gap = sep === '\n' ? '\n' : '\n\n', tail = '\n\\end{thebibliography}';
        const was = `Words stand here.\n\n${head}\n\\bibitem{a} Alpha one two.${sep}\\bibitem[Be]{b} Beta one three.${sep}\\bibitem{c} Gamma four.${tail}`;
        for (const [to, first] of [['Alpha one', `\n\\bibitem{a} two.${sep}\\bibitem[Be]{b} Beta one three.`], ['Beta one', `${gap}\\bibitem[Be]{b} three.`]]) for (const key of ['Delete', 'Z']) {
          await open(env, page, was, 'Gamma');
          await span(page, 'stand', to);
          if (key === 'Z') await page.typeKeys('Z'); else await page.key(key);
          await sleep(100);
          eq(await body(page), `Words ${key === 'Z' ? 'Z' : ''}\n\n${head}${first}${sep}\\bibitem{c} Gamma four.${tail}`, `${key} to ${to}, ${sep.length} line ends`);
          await page.key('z', { ctrl: true }); await sleep(80);
        }
        eq(await body(page), was, 'Ctrl+Z gives all back');
      }
    },
    async 'rearrange: a deletion that ends in the caption of a figure in a list leaves the \\item before it'(env, page) {
      const fig = (words) => `\n\n\\begin{figure}\n\\centering\n\\caption{${words}}\n\\end{figure}\n\n`;
      for (const item of ['', ' One text.']) {
        const was = `Words stand here.\n\n\\begin{enumerate}\n  \\item${item}${fig('The caption words.')}  \\item Second text.\n\\end{enumerate}\n\nLast words.`;
        await open(env, page, was, 'Last words');
        await span(page, 'stand', 'The caption'); await page.key('Delete'); await sleep(100);
        eq(await body(page), `Words \n\n\\begin{enumerate}\n  \\item${fig(' words.')}  \\item Second text.\n\\end{enumerate}\n\nLast words.`, 'the item' + item);
        await undone(page, was);
      }
    },
    async 'rearrange: the first Backspace behind a comment joins, and a comment in a paragraph stays'(env, page) {
      for (const [was, ...then] of [['One here.\n\n% c1\nTwo here.', 'One here.\n% c1\nTwo here.', 'One here.% c1\nTwo here.', 'One here% c1\nTwo here.'],
        ['One here.\n\n% c1\n% c2\nTwo here.', 'One here.\n% c1\n% c2\nTwo here.', 'One here.% c1\n% c2\nTwo here.', 'One here% c1\n% c2\nTwo here.'],
        ['One here.\n% c1\nTwo here.', 'One here.% c1\nTwo here.', 'One here% c1\nTwo here.']]) {
        await open(env, page, was + '\n\nLast words.', 'Last words');
        await page.select('Two here', 'start');
        for (const [k, now] of then.entries()) { await page.key('Backspace'); await sleep(60); eq(await body(page), now + '\n\nLast words.', `Backspace ${k + 1} in ${JSON.stringify(was)}`); }
      }
    },
    async 'rearrange: list items selected with all their text go, and leave no empty one'(env, page) {
      const list = (...x) => `Words before.\n\n\\begin{itemize}\n${x.map((t) => `  \\item ${t}`).join('\n')}\n\\end{itemize}\n\nLast words.`;
      const was = list('Aone here.', 'Btwo here.', 'Cthree here.', 'Dfour here.');
      for (const [a, b, left] of [['Btwo', 'Cthree here.', ['Aone here.', 'Dfour here.']], ['Aone', 'Btwo here.', ['Cthree here.', 'Dfour here.']], ['Cthree', 'Dfour here.', ['Aone here.', 'Btwo here.']]])
        for (const [key, how] of [['Backspace', {}], ['Delete', {}], ['x', { ctrl: true }]]) {
          await open(env, page, was, 'Last words');
          await span(page, a, b); await page.key(key, how); await sleep(100);
          eq(await body(page), list(...left), `${key} from ${a}`);
          await undone(page, was);
        }
      // with blank lines between the items each is a block of its own
      const airy = (...x) => `Words before.\n\n\\begin{itemize}\n${x.map((t) => `\\item ${t}`).join('\n\n')}\n\\end{itemize}\n\nLast words.`;
      const wide = airy('Aone here.', 'Btwo here.', 'Cthree here.', 'Dfour here.'), tight = (t) => t.replace(/\n{2,}/g, '\n');
      for (const [a, b, left] of [['Btwo', 'Cthree here.', ['Aone here.', 'Dfour here.']], ['Aone', 'Btwo here.', ['Cthree here.', 'Dfour here.']], ['Cthree', 'Dfour here.', ['Aone here.', 'Btwo here.']]]) {
        await open(env, page, wide, 'Last words');
        await span(page, a, b); await page.key('Backspace'); await sleep(100);
        eq(tight(await body(page)), tight(airy(...left)), `apart, from ${a}`);
        await undone(page, wide);
      }
      await open(env, page, wide, 'Last words');
      await span(page, 'Aone', 'Dfour here.'); await page.key('Backspace'); await sleep(100);
      eq(tight(await body(page)), 'Words before.\nLast words.', 'the whole list, apart');
      // a list that holds a setting is not left without an item: it would not build
      const set = was.replace('{itemize}\n', '{itemize}\n  \\setlength{\\itemsep}{0pt}\n');
      await open(env, page, set, 'Last words');
      await span(page, 'Aone', 'Dfour here.'); await page.key('Backspace'); await sleep(100);
      eq(/\\item(?![a-z])/.test(await body(page)) === /\\begin/.test(await body(page)), true, 'no list without an item');
      await undone(page, set);
      // a paragraph of the item that stays keeps the mark of it
      const more = airy('Aone here.', 'Btwo here.', 'Cthree here.\n\nSecond of three.');
      await open(env, page, more, 'Last words');
      await span(page, 'Btwo', 'Cthree here.'); await page.key('Backspace'); await sleep(100);
      eq(tight(await body(page)).replace('\\item \n', '\\item\n'), tight(airy('Aone here.', '\nSecond of three.')).replace('\\item \n', '\\item\n'), 'its second paragraph stays in it');
      // what is typed over them has an item to stand in
      await open(env, page, was, 'Last words');
      await span(page, 'Btwo', 'Cthree here.'); await page.typeKeys('New'); await sleep(100);
      eq(await body(page), list('Aone here.', 'New', 'Dfour here.'), 'typed over two');
      // all of them: the list goes, its neighbours stay
      await open(env, page, was, 'Last words');
      await span(page, 'Aone', 'Dfour here.'); await page.key('Backspace'); await sleep(100);
      eq((await body(page)).replace(/\n{2,}/g, '\n\n'), 'Words before.\n\nLast words.', 'the whole list');
      await undone(page, was);
    },
    async 'rearrange: what is deleted is called by its name'(env, page) {
      const env2 = (n, t) => `\\begin{${n}}\n${t} here.\n\\end{${n}}`;
      await open(env, page, `Words before.\n\n${env2('corollary', 'Cword')}\n\n${env2('proof', 'Pword')}\n\nPlain here.\n\nLast words.`, 'Last words');
      for (const [w, name] of [['Cword', 'corollary'], ['Pword', 'proof'], ['Plain', 'paragraph']]) {
        await page.eval(`$('#toasts').textContent = ''`);
        await page.select(w, 'start'); await page.key('x', { ctrl: true, alt: true }); await sleep(200);
        eq(await toast(page), `Deleted the ${name}: Ctrl+Z restores it`, w);
      }
    },
    async 'rearrange: the message that a label is gone goes when the label is back'(env, page) {
      const table = '\\begin{table}\n\\centering\n\\begin{tabular}{l}\na\\\\\n\\end{tabular}\n\\caption{Tcap.}\\label{tab:x}\n\\end{table}';
      const was = `See \\ref{tab:x} first.\n\nAlpha beta.\n\n${table}\n\nGamma delta.\n\nLast words.`;
      const said = async () => (await toast(page)).includes('took the label tab:x');
      await open(env, page, was, 'Last words');
      await span(page, 'beta.', 'Gamma'); await page.key('x', { ctrl: true }); await sleep(100);
      eq(await said(), true, 'said after the cut');
      await page.select('Last words.', 'end'); await page.key('v', { ctrl: true });
      await page.waitFor(`FILES['main.tex'].text.includes('label{tab:x}')`, 3000, 'the paste'); await sleep(600);
      eq(await said(), false, 'pasted');
      await open(env, page, was, 'Last words');
      await span(page, 'beta.', 'Gamma'); await page.key('Backspace'); await sleep(100);
      eq(await said(), true, 'said after the deletion');
      await page.key('z', { ctrl: true }); await sleep(600);
      eq([await body(page), await said()].join('|'), was + '|false', 'taken back');
    },
    async 'rearrange: the text of an item behind a list inside it stands under the item'(env, page) {
      const was = '\\begin{itemize}\n  \\item Aone words.\n  \\begin{enumerate}\n    \\item Inner words.\n  \\end{enumerate}\n  Tail words.\n  \\item Btwo words.\n\\end{itemize}\nOutside words.\n\nLast words.';
      await open(env, page, was, 'Last words');
      const left = async (w) => Math.round((await box(page, w)).l);
      { const off = await left('Tail') - await left('Aone'); if (Math.abs(off) > 4) throw new Error('under the text of its item' + ': ' + off + ' px beside it'); }
      eq(await left('Outside'), await left('Last'), 'behind the list: at the margin');
      await page.select('Tail words', 'end'); await page.typeKeys(' more'); await sleep(100);
      eq(await body(page), was.replace('Tail words', 'Tail words more'), 'typed there');
      { const off = await left('Tail') - await left('Aone'); if (Math.abs(off) > 4) throw new Error('after typing' + ': ' + off + ' px beside it'); }
    },
    async 'rearrange: a line before a formula that does not fit is not stretched'(env, page) {
      const words = 'For every adversary that plays it, $\\mathrm{Adversarial}(A) \\le \\mathrm{PrPrPrPr}[\\mathrm{Gamegamegame}_{0}^{A}\\text{ sets a flag that is long }x]$ and more words come after it so that the paragraph goes on for another line.';
      await open(env, page, words + '\n\nLast words.', 'Last words');
      // the gaps between the words of the first line, at every width
      const gaps = () => page.eval(`(() => { const t = ORDER.find((s) => s.edit && s.src.includes('For every')).edit.firstChild, r = document.createRange(), i = t.data.indexOf('every '); r.setStart(t, i + 5); r.setEnd(t, i + 6); return r.getBoundingClientRect().width / parseFloat(getComputedStyle(t.parentElement).fontSize); })()`);
      let cured = 0;
      for (const w of [560, 600, 640, 680, 720]) {
        await page.eval(`(() => { const e = ORDER.find((s) => s.edit && s.src.includes('For every')).edit; e.style.width = '${w}px'; })()`); await sleep(120);
        const g = await gaps(); cured += await page.eval(`document.querySelectorAll('.lineends').length`);
        if (g > 0.6) throw new Error(`gaps of ${g.toFixed(2)} em at ${w} px`);
      }
      if (!cured) throw new Error('no width had a line to mend');
      await page.select('For every', 'end'); await page.typeKeys(' new'); await sleep(100);
      eq(await body(page), words.replace('For every', 'For every new') + '\n\nLast words.', 'the text is the same');
      // no letter waits for the measuring: it comes in the pause after them
      await page.eval(`(() => { const was = Element.prototype.getBoundingClientRect; window.BASES = 0; Element.prototype.getBoundingClientRect = function () { if (this.classList.contains('base')) window.BASES++; return was.call(this); }; window.unspy = () => { Element.prototype.getBoundingClientRect = was; }; })()`);
      const n = await page.eval(`(async () => { for (let i = 0; i < 8; i++) { document.execCommand('insertText', false, 'i'); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 5))); } return BASES; })()`);
      await sleep(600);
      const after = await page.eval(`(unspy(), BASES)`), g = await gaps();
      eq(`${n} ${after > 0}`, '0 true', 'measured while typing, and after it');
      if (g > 0.6) throw new Error(`gaps of ${g.toFixed(2)} em after the pause`);
    },
    async 'rearrange: a click of these tests goes after a formula that moves as a number arrives'(env, page) {
      // (random_edits.js pressed where the formula had been: "timed out waiting for the drawer")
      const src = 'Some words with \\cite{Known} in the line, and then a formula $x_{103}$ stands here.';
      await open(env, page, src + '\n\nLast words.', 'Last words');
      await page.eval(`(() => { const c = document.querySelector('#doc .chip.cite'); addEventListener('mousemove', () => { c.textContent = '[a much longer label than it had before]'; }, { once: true, capture: true }); })()`);
      await page.click(`js:document.querySelector('#doc .chip.math')`);
      await page.waitFor(`!$('#drawer').hidden && $('#drawer-src').value.includes('{103}')`, 3000, 'the drawer');
      await page.key('Escape');
      eq(await body(page), src + '\n\nLast words.', 'nothing changed');
    },
    async 'rearrange: a comment behind the \\\\ of a line of a cryptocode game goes where the line goes'(env, page) {
      const game = (lines) => `First words.\n\n\\begin{figure}[t]\n  \\procedure{$G_0$}{%\n${lines}\n    }\n  \\caption{One game.}\n\\end{figure}\n\nLast words.`;
      const A = '      a \\gets key', B = '      b \\gets tag', C = '      c \\gets hop', D = '      d \\gets end';
      const was = game(`${A} \\\\\n${B} \\\\ % why the tag\n${C} \\\\[2pt]\n${D}`);
      const L = require('../../static/latex.js');
      for (const src of [was, game('a \\\\%x\n b\\\\[1ex]%\n\n % own line\n c \\\\ d % end\n'), game('a \\\\ % one\n % two\n b \\\\\n')])
        for (const g of L.parseGames(src)) eq(L.joinPieces(g.lines.flatMap(L.gameLinePieces), src), src.slice(g.bodyStart, g.bodyEnd), 'read and written as it was');
      await open(env, page, was, 'Last words', '\\usepackage[operators]{cryptocode}\n');
      const at = async (li) => { await page.eval(`FIGPAGE.open(ORDER.find((s) => s.kind === 'figure'), { gi: 0, li: ${li}, caret: 'end' })`); await sleep(100); };
      const done = async () => { await page.key('Escape'); await sleep(80); return body(page); };
      const back = async () => { for (let k = 0; k < 6 && await body(page) !== was; k++) { await page.key('z', { ctrl: true }); await sleep(60); } eq(await body(page), was, 'taken back'); };
      await at(1);
      eq(await page.eval('FV.at.ta.value'), 'b \\gets tag', 'the line of b alone is typed in');
      await page.key('ArrowDown', { alt: true });
      eq(await done(), game(`${A} \\\\\n${C} \\\\[2pt]\n${B} \\\\ % why the tag\n${D}`), 'moved down with its comment');
      await back();
      await at(2); await page.key('ArrowUp', { alt: true });
      eq(await done(), game(`${A} \\\\\n${C} \\\\[2pt]\n${B} \\\\ % why the tag\n${D}`), 'the line under it moved up: the comment stays with b');
      await back();
      await at(1); await page.eval('duplicateGameLines()');
      eq(await done(), game(`${A} \\\\\n${B} \\\\ % why the tag\n${B} \\\\ % why the tag\n${C} \\\\[2pt]\n${D}`), 'duplicated');
      await back();
      await at(1); await page.eval('gameDeleteHere()');
      eq(await done(), game(`${A} \\\\\n${C} \\\\[2pt]\n${D}`), 'deleted with it');
      await back();
      await at(1); await page.key('ArrowDown', { alt: true }); await page.key('ArrowDown', { alt: true });
      eq(await done(), game(`${A} \\\\\n${C} \\\\[2pt]\n${D} \\\\\n${B} % why the tag`), 'as the last line, without the \\\\');
      await back();
      await at(1); await page.key('Enter'); await page.typeKeys('x');
      eq(await done(), game(`${A} \\\\\n${B} \\\\ % why the tag\n      x \\\\\n${C} \\\\[2pt]\n${D}`), 'a new line takes no comment');
      await page.save();
      eq(env.read('main.tex').includes('% why the tag\n      x \\\\\n'), true, 'saved');
    },
    async 'rearrange: a footnote of two paragraphs is one mark in its sentence, and is written back as it was'(env, page) {
      for (const was of ['Oneaaaq\\footnote{Noteaaaq.\n\nNotebbbq.} here.\n\nLast words.', '\\begin{itemize}\n\\item Oneaaaq\\footnote{Noteaaaq.\n\n  Notebbbq.} here.\n\\end{itemize}\n\nLast words.', '\\begin{theorem}\nOneaaaq\\footnote{Noteaaaq % not }\n\nNotebbbq.} here.\n\\end{theorem}\n\nLast words.']) {
        await open(env, page, was, 'Last words');
        const shown = await page.eval(`$('#doc').innerText`);
        eq(/Noteaaaq|Notebbbq/.test(shown), false, 'the words of the note are not in the text: ' + shown);
        eq(await page.eval(`document.querySelectorAll('#doc .chip.fnote').length`), 1, 'one mark');
        await page.select('here.', 'end'); await page.typeKeys(' More');
        eq(await body(page), was.replace('here.', 'here. More'), 'typed after it');
        await undone(page, was);
      }
      // its box: changed there, the empty line stays
      const was = 'Oneaaaq\\footnote{Noteaaaq.\n\nNotebbbq.} here.\n\nLast words.';
      await open(env, page, was, 'Last words');
      const at = await page.eval(`(() => { const r = $('#doc .chip.fnote').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await mouse(page, 'mousePressed', ...at); await mouse(page, 'mouseReleased', ...at); await sleep(120);
      await page.typeKeys(' Morecccq'); await page.key('Enter', { ctrl: true }); await sleep(80);
      eq(await body(page), was.replace('Notebbbq.}', 'Notebbbq. Morecccq}'), 'changed in its box');
    },
    async 'rearrange: a selection over a whole list with blank lines round its items is deleted in one go'(env, page) {
      const lists = ['\\begin{itemize}\n\n\\item\n\\begin{proof}\n  of it.\n\\end{proof}\n\n\\end{itemize}', '\\begin{itemize}\n\n\\item of it.\n\n\\end{itemize}', '\\begin{enumerate}\n\n\\item % why\n\n\\item of it.\n\n\\end{enumerate}'];
      for (const list of lists) for (const mid of ['', '\\section{Middleq}\n\n']) {
        const was = `Oneaaaq first words.\n\n${list}\n\n${mid}Twoaaaq last words.`;
        await open(env, page, was, 'Twoaaaq');
        await span(page, 'first', 'last'); await page.key('Delete'); await sleep(150);
        const now = await body(page);
        eq(/itemize|enumerate|item|proof|Middleq/.test(now), false, 'the list is gone: ' + now);
        eq(now.replace(/\s+/g, ' '), 'Oneaaaq words.', 'the rest is there');
        eq(/Undid|Kept/.test(await toast(page)), false, 'nothing refused');
        await undone(page, was);
      }
      // selected in part, the list stays a list, with its comment; settings between the blocks stay
      const half = 'Oneaaaq first words.\n\n\\begin{itemize} % why\n\n\\item\n\nTwoaaaq last words.\n\n\\end{itemize}\n\nThreeaaaq.';
      await open(env, page, half, 'Threeaaaq');
      await span(page, 'first', 'last'); await page.key('Delete'); await sleep(150);
      const now = await body(page);
      eq(/^Oneaaaq\s+\\begin\{itemize\} % why\s+\\item\s+words\.\s+\\end\{itemize\}\s+Threeaaaq\.$/.test(now), true, 'still a list: ' + now);
      await undone(page, half);
    },
    async 'rearrange: \\subref shows the letter of the sub-figure, as in the PDF'(env, page) {
      const was = '\\begin{figure}[t]\n\\begin{subfigure}{.4\\textwidth}x\\caption{Leftq}\\label{f:a}\\end{subfigure}\n\\begin{subfigure}{.4\\textwidth}x\\caption{Rightq}\\label{f:c}\\end{subfigure}\n\\caption{Both}\\label{f:b}\n\\end{figure}\n\nSee \\subref{f:a} and \\subref*{f:c} here.\n\nLast words.';
      await open(env, page, was, 'Last words', '\\usepackage{subcaption}\n');
      await page.eval(`Object.assign(DOC.aux.labels, { 'f:a': { v: '1a' }, 'sub@f:a': { v: 'a' }, 'f:c': { v: '1b' }, 'sub@f:c': { v: '(b)' } }); render(); 0`);
      eq(await page.eval(`ORDER.find((s) => s.src.includes('See ')).el.innerText.includes('See a and b here.')`), true, 'the letters');
      eq(await page.eval(`document.querySelectorAll('#doc .chip.ref').length`), 2, 'as references');
      await page.select('here.', 'end'); await page.typeKeys(' More');
      eq(await body(page), was.replace('here.', 'here. More'), 'written back as it was');
    },

    async 'rearrange: Enter at the start of a paragraph, Up, and what is typed stands in the new line'(env, page) {
      const above = { paragraph: 'Aaa above.', heading: '\\section{Aaa}', list: '\\begin{itemize}\n  \\item Aaa one.\n\\end{itemize}', theorem: '\\begin{theorem}\nAaa holds.\n\\end{theorem}', formula: 'Aaa\n\\[ x = y \\]', figure: '\\begin{figure}\n\\centering\nX\n\\caption{Aaa}\n\\end{figure}' };
      const got = [], want = [];
      for (const [name, a] of Object.entries(above)) {
        const was = `${a}\n\nBelow it stands.\n\nLast words.`;
        await open(env, page, was, 'Last words');
        await page.select('Below it', 'start');
        await page.key('Enter'); await page.key('ArrowUp'); await page.type('newb'); await sleep(60);
        got.push(name + ': ' + (await body(page)).replace(/\n{3,}/g, '\n\n')); want.push(name + ': ' + `${a}\n\nnewb\n\nBelow it stands.\n\nLast words.`);
      }
      eq(got.join('\n=====\n'), want.join('\n=====\n'), 'the new words');
      // and Backspace takes the Enter back, once or twice
      const was = 'Aaa above.\n\nBelow it stands.\n\nLast words.';
      for (const n of [1, 2]) {
        await open(env, page, was, 'Last words');
        await page.select('Below it', 'start');
        for (let i = 0; i < n; i++) await page.key('Enter');
        for (let i = 0; i < n; i++) await page.key('Backspace');
        await sleep(80);
        eq(await body(page), was, n + ' times Enter, then Backspace');
        await page.type('X');
        eq(await body(page), was.replace('Below', 'XBelow'), 'the cursor');
      }
    },

    async 'rearrange: Ctrl+Alt+1 and 2 in the title of a \\paragraph makes the whole title the heading'(env, page) {
      const rest = '\n\nLast words.';
      for (const [n, cmd] of [[1, 'section'], [2, 'subsection']]) {
        const was = 'Words before.\n\n\\paragraph{Heading here.} Text of it.' + rest;
        await open(env, page, was, 'Last words');
        await page.select('Heading here', 'end');
        await page.key(String(n), { ctrl: true, alt: true }); await sleep(200);
        eq(await body(page), `Words before.\n\n\\${cmd}{Heading here.}\n\nText of it.` + rest, cmd);
        await undone(page, was);
      }
      // its label goes with it, the text before it in the block stays before it
      await open(env, page, 'One here.\n\\paragraph{Mid title}\\label{par:m} Under it.' + rest, 'Last words');
      await page.select('Mid title', 'start');
      await page.key('2', { ctrl: true, alt: true }); await sleep(200);
      eq(await body(page), 'One here.\n\n\\subsection{Mid title}\\label{par:m}\n\nUnder it.' + rest, 'label');
    },
    async 'rearrange: what is cut and pasted into a footnote stays LaTeX, and what cannot stand there is said'(env, page) {
      const float = '\\begin{figure}\n\\centering\nX\n\\caption{Of $x$}\\label{fig:a}\n\\end{figure}';
      const list = '\\begin{itemize}\n  \\item one $y$\n  \\item two\n\\end{itemize}';
      for (const [cut, a, b, want, says] of [
        [`Aaa $z$ one. % remark\nMore bbb.`, 'Aaa', 'bbb.', 'Aaa $z$ one. % remark\nMore bbb.', ''],
        [`Aaa one.\n\n${list}\n\nEnd bbb.`, 'Aaa', 'bbb.', `Aaa one.\n\n${list}\n\nEnd bbb.`, ''],
        [`Aaa one.\n\n${float}\n\nEnd bbb.`, 'Aaa', 'bbb.', 'Aaa one.\n\nOf $x$\n\nEnd bbb.', 'without the figure (its caption is here) and the label fig:a'],
      ]) {
        await open(env, page, `Note here\\footnote{Old.} it is.\n\n${cut}\n\nLast words.`, 'Last words');
        await span(page, a, b);
        await page.eval(`(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); window.CLIP = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent('cut', { clipboardData: CLIP, bubbles: true, cancelable: true })); })()`);
        await sleep(150);
        await page.eval(`openDrawer([...document.querySelectorAll('#doc .chip')].find((c) => (c.dataset.src || '').startsWith('\\\\footnote')))`);
        await page.waitFor(`!$('#drawer').hidden`, 3000, 'the box');
        await page.eval(`(() => { const t = $('#drawer-src'); t.focus(); const i = t.value.indexOf('Old.') + 4; t.setSelectionRange(i, i); t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: CLIP, bubbles: true, cancelable: true })); })()`);
        await page.key('Enter', { ctrl: true }); await sleep(150);
        const got = await body(page);
        eq(got.slice(0, got.indexOf(' it is.')), `Note here\\footnote{Old.${want}}`, 'in the note');
        const said = await toast(page);
        eq(says ? said.includes(says) : !said.includes('Pasted without'), true, 'said: ' + said);
      }
    },
    async 'rearrange: references and figures take their numbers after a section is pasted elsewhere or a figure deleted'(env, page) {
      const fig = (n) => `\\begin{figure}\n\\centering\nX\n\\caption{Fig ${n}}\\label{fig:${n}}\n\\end{figure}`;
      const was = `\\section{One}\\label{sec:a}\n\nSee \\ref{sec:c} here.\n\n\\section{Two}\\label{sec:c}\n\nText two.\n\n${fig('p')}\n\nBetween them.\n\n${fig('q')}\n\nSee fig \\ref{fig:q} there.\n\n\\section{Three}\\label{sec:d}\n\nLast words.`;
      await open(env, page, was, 'Last words');
      const refs = () => page.eval(`[...document.querySelectorAll('#doc .chip.ref')].map((c) => c.textContent).join('|')`), caps = () => page.eval(`[...document.querySelectorAll('#doc .capnum')].map((c) => c.textContent.trim()).join('|')`);
      eq(await refs(), '2|2', 'before');
      await span(page, 'two.', 'Between');
      await page.key('Delete');
      await sleep(900);
      const c1 = await caps();
      eq(/2/.test(c1) + ' ' + await refs(), 'false 2|1', 'the next figure is the first: ' + c1);
      await open(env, page, was, 'Last words');
      await span(page, 'Two', 'Text two.');
      await page.eval(`(() => { window.CLIP = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent('cut', { clipboardData: CLIP, bubbles: true, cancelable: true })); })()`);
      await sleep(600);
      await page.select('Last words.', 'end');
      await page.eval(`document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: CLIP, bubbles: true, cancelable: true }))`);
      await sleep(900);
      eq(await refs(), '3|2', 'pasted: ' + await body(page));
      eq((await toast(page)).includes('took the label'), false, 'the message is gone');
    },
    async 'rearrange: a table takes the comment above it to the appendix; a % in a footnote says what is wrong'(env, page) {
      const tab = '% about the table\n\\begin{table}\n\\caption{Sizes}\n\\begin{tabular}{l}\na\n\\end{tabular}\n\\end{table}';
      await open(env, page, `Words here\\footnote{Half.}.\n\n${tab}\n\nLast words.\n\n\\appendix\n\n\\section{More}\n\nMore words.`, 'Last words');
      await page.select('Sizes', 'end');
      await page.key('Enter', { alt: true }); await sleep(150); await page.key('a'); await sleep(250);
      eq(await body(page), `Words here\\footnote{Half.}.\n\nLast words.\n\n\\appendix\n\n\\section{More}\n\nMore words.\n\n${tab}`, 'moved');
      await page.eval(`openDrawer([...document.querySelectorAll('#doc .chip')].find((c) => (c.dataset.src || '').startsWith('\\\\footnote')))`);
      await page.eval(`(() => { const t = $('#drawer-src'); t.value = '\\\\footnote{\\\\url{http://a.org} 50% & more}'; t.dispatchEvent(new Event('input', { bubbles: true })); applyDrawer(false); })()`);
      const said = await toast(page);
      eq(said.includes('what follows a % is a comment') && !said.includes('partner'), true, said);
      await page.key('Escape');
    },
    async 'rearrange: an author moved and not saved can be moved again after a reload'(env, page) {
      const front = (a, b) => `\\title{A}\n\\author{${a} \\\\ Here \\and ${b} \\\\ There}\n\\maketitle\n\nLast words.`;
      await open(env, page, front('Ann Lee', 'Bo Li'), 'Last words');
      const go = async (who, key) => { await page.click(`js:[...document.querySelectorAll('.docauthors [data-front="name"]')].find((n) => n.textContent.includes('${who}'))`); await page.waitFor(`!!document.querySelector('.docauthors .authoredit')`, 3000, 'the name open'); await page.key(key, { alt: true, shift: true }); await sleep(200); };
      await go('Ann', 'ArrowDown');
      await page.key('Escape'); await sleep(1500);
      await page.send('Page.reload'); await sleep(800);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length && FILES['main.tex'] && FILES['main.tex'].text.includes('Bo Li \\\\\\\\ Here')||FILES['main.tex'].text.indexOf('Bo Li') < FILES['main.tex'].text.indexOf('Ann Lee')`, 9000, 'the words back');
      await sleep(300);
      eq(await page.eval(`[...document.querySelectorAll('.docauthors [data-front="name"]')].map((n) => n.textContent).join('|')`), 'Bo Li|Ann Lee', 'the order shown');
      await go('Ann', 'ArrowUp');
      eq((await body(page)).includes('\\author{Ann Lee'), true, await toast(page));
    },

    async 'rearrange: a section pasted elsewhere in a built paper keeps the numbers of the references to it'(env, page) {
      const was = `\\section{One}\\label{sec:a}\n\nSee \\ref{sec:c} here.\n\n\\subsection{Two}\\label{sec:c}\n\nText two.\n\n\\section{Three}\\label{sec:d}\n\nLast words.`;
      const label = (k, v, t) => `\\newlabel{${k}}{{${v}}{1}{}{}{}}\n\\newlabel{${k}@cref}{{[${t}][1][]${v}}{[1][1][]1}}\n`;
      env.write('main.aux', '\\relax\n' + label('sec:a', '1', 'section') + label('sec:c', '1.1', 'subsection') + label('sec:d', '2', 'section'));
      const refs = () => page.eval(`[...document.querySelectorAll('#doc .chip.ref')].map((c) => c.textContent).join('|')`);
      for (const [wait, to] of [[0, 'Last words.'], [900, 'Last words.'], [150, 'Three'], [900, 'Three'], [150, 'here.']]) {
        await open(env, page, was, 'Last words');
        await page.waitFor(`document.querySelector('#doc .chip.ref').textContent === '1.1'`, 4000, 'the number of the build');
        await span(page, 'Two', 'Text two.');
        // (in the page, so that the pause is what it says on a busy machine too)
        await page.eval(`(async () => { const clip = new DataTransfer(), send = (type) => document.activeElement.dispatchEvent(new ClipboardEvent(type, { clipboardData: clip, bubbles: true, cancelable: true }));
          send('cut'); await new Promise((r) => setTimeout(r, ${wait}));
          const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT), to = ${JSON.stringify(to)}; let n; while ((n = w.nextNode()) && !n.data.includes(to));
          hostOf(n).focus(); getSelection().collapse(n, n.data.indexOf(to) + (to === 'Three' ? 0 : to.length)); send('paste'); })()`);
        await sleep(900);
        eq(await refs(), to === 'Last words.' ? '2.1' : '1.1', `pasted at ${to} after ${wait} ms: ` + await body(page));
      }
      env.write('main.aux', '\\relax\n');
    },

    async 'crazy: in two columns the buttons of a block stand beside its lines; in a narrow window a panel leaves the lines whole'(env, page) {
      const words = 'The adversary asks the oracle for a commitment and the reduction answers with the value that it was given before. '.repeat(3);
      await open(env, page, Array.from({ length: 10 }, (_, i) => `P${i} ${words}`).join('\n\n') + '\n\nLast words.', 'Last words');
      try {
        for (const w of [1400, 900]) for (const panel of [false, true]) {
          await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
          await page.eval(`(${panel} ? openPanel('checks') : closePanel(), document.body.classList.add('two'), 0)`); await sleep(400);
          const over = await page.eval(`[...document.querySelectorAll('#doc .seg.para')].filter((s) => { const r = document.createRange(); r.selectNodeContents(s.edit || s.querySelector('.para')); const lines = [...r.getClientRects()];
            return [...s.querySelectorAll('.tools button')].some((b) => { const k = b.getBoundingClientRect(); return k.width && lines.some((l) => l.bottom > k.top && l.top < k.bottom && l.right > k.left + 1 && l.left < k.right); }); }).length`);
          eq(over, 0, `${w} px, panel ${panel}`);
        }
        await page.send('Emulation.setDeviceMetricsOverride', { width: 640, height: 800, deviceScaleFactor: 1, mobile: false });
        await page.eval(`(document.body.classList.remove('two'), openPanel('checks'), scrollTo(0, 0), 0)`); await sleep(400);
        eq(await page.eval(`(() => { const p = $('#panel').getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(ORDER.find((s) => s.edit && s.src.startsWith('P0')).edit); return [...r.getClientRects()].every((l) => l.bottom < p.top || l.right < p.left) && p.height > 250; })()`), true, 'the first lines are not under the panel');
        // the cursor in a line under it: the line comes up
        await page.select('Last words.', 'end'); await page.key('ArrowLeft'); await sleep(200);
        eq(await page.eval(`getSelection().getRangeAt(0).getBoundingClientRect().bottom <= $('#panel').getBoundingClientRect().top + 1`), true, 'the line of the cursor');
      } finally {
        await page.eval(`(document.body.classList.remove('two'), closePanel(), 0)`);
        await page.send('Emulation.clearDeviceMetricsOverride');
      }
    },
    async 'crazy: a click on a word of {\\small ...} opens its LaTeX with the cursor at that word'(env, page) {
      await open(env, page, 'Before {\\small one word and one more small word here} after.\n\nLast words.', 'Last words');
      const b = await page.eval(`(() => { const c = [...document.querySelectorAll('#doc .chip')].find((x) => (x.dataset.src || '').startsWith('{\\\\small')), w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.data.lastIndexOf('word'); if (i < 0) continue; const r = document.createRange(); r.setStart(n, i + 2); r.setEnd(n, i + 3); const q = r.getBoundingClientRect(); return { x: q.left + 1, y: (q.top + q.bottom) / 2 }; } })()`);
      await mouse(page, 'mousePressed', b.x, b.y); await mouse(page, 'mouseReleased', b.x, b.y);
      await page.waitFor(`!$('#drawer').hidden`, 3000, 'the box');
      eq(await page.eval(`(() => { const t = $('#drawer-src'); return t.value.slice(0, t.selectionStart) + '|' + t.value.slice(t.selectionStart); })()`), '{\\small one word and one more small wo|rd here}', 'the cursor');
      await page.key('Escape');
      eq(await page.eval(`[clock(new Date(new Date().getFullYear() - 1, 10, 25, 6, 34)), clock(new Date(new Date().getFullYear() - 1, 10, 25, 6, 34))].every((x) => x.includes(String(new Date().getFullYear() - 1)))`), true, 'the year of an edit of last year');
    },
    async 'crazy: quick clicks at one place do not press what the first one brought up'(env, page) {
      const was = 'First words.\n\nLast words.';
      await open(env, page, was, 'Last words');
      const at = await page.eval(`(() => { const s = ORDER.find((x) => x.edit && x.src.startsWith('First')).el, b = s.querySelector('.tools button').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }); await sleep(100);
      // the menu comes up under the mouse, as near the edge of a window
      await page.eval(`(() => { new MutationObserver(() => { const m = $('#menu'); if (!m.hidden) { m.style.left = (${at.x} - 20) + 'px'; m.style.top = (${at.y} - 8 + scrollY) + 'px'; } }).observe($('#menu'), { attributes: true, attributeFilter: ['hidden'] }); })()`);
      for (let i = 0; i < 3; i++) { await mouse(page, 'mousePressed', at.x, at.y); await mouse(page, 'mouseReleased', at.x, at.y); await sleep(30); }
      await sleep(150);
      eq(await body(page), was, 'nothing was added');
      await sleep(500);
      if (await page.eval(`$('#menu').hidden`)) { await mouse(page, 'mousePressed', at.x, at.y); await mouse(page, 'mouseReleased', at.x, at.y); await sleep(500); }
      await mouse(page, 'mousePressed', at.x, at.y); await mouse(page, 'mouseReleased', at.x, at.y); await sleep(200);
      eq((await body(page)).includes('Write here.'), true, 'a click of its own does');
    },
    async 'crazy: Ctrl+Z that takes out what came back after a reload says so'(env, page) {
      const was = 'First words.\n\nLast words.';
      await open(env, page, was, 'Last words');
      await page.select('First', 'end'); await page.type(' new'); await sleep(1500);
      await page.eval(`writeDraft()`);
      await page.send('Page.reload'); await sleep(800);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length && FILES['main.tex'].text.includes('First new')`, 9000, 'the words back');
      await page.select('Last words', 'end');
      await page.key('z', { ctrl: true }); await sleep(200);
      eq(await body(page), was, 'taken out');
      const said = await toast(page);
      eq(/all the edits that were back/.test(said), true, 'said: ' + said);
      await page.key('y', { ctrl: true }); await sleep(200);
      eq((await body(page)).includes('First new'), true, 'and back');
    },
    async 'crazy: the Send card with a file that is new on the page and changed for Git'(env, page) {
      await open(env, page, 'First words.\n\nLast words.', 'Last words');
      eq(await page.eval(`(() => { const was = FILES['main.tex'].disk, git = CO.git; FILES['main.tex'].disk = null; const to = el('div');
        try { CO.git = { repo: true, branch: 'main', to: 'origin/main', upstream: 'origin/main', signs: [], state: 'linked', files: [{ name: 'main.tex', state: 'changed', used: true, lines: [[1, 9]] }], pending: [], coming: [], ahead: 0, behind: 0 }; CO.drawSend(to); return !!to.querySelector('.send-places') || to.innerHTML.slice(0, 300); } catch (e) { return String(e); } finally { FILES['main.tex'].disk = was; CO.git = git; } })()`), true, 'its places');
    },
  };
};
