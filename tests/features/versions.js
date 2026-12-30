// Tests of static/features/versions.js and features/versions.py: a block in
// one version of the paper, hiding what a version leaves out, building all.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
module.exports = ({ eq: eq1, has, hasNot, sleep, MAIN }) => {
  const eq = (got, want, what) => (typeof want === 'object' ? eq1(JSON.stringify(got), JSON.stringify(want), what) : eq1(got, want, what));
  const PRE = '\\newif\\iffull\n\\fulltrue\n\\begin{document}';
  // the paper with a switch, and `body` in place of the text of Related work
  const paper = (body = 'Other papers exist.', pre = PRE) => MAIN.replace('\\begin{document}', () => pre).replace('Other papers exist.', () => body);
  const open = async (env, page, text, files = {}) => {
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    env.write('main.tex', text);
    await page.eval('load()');
    await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(text)} && ORDER.length > 0`, 8000, 'the paper');
    await sleep(150);
  };
  const FULL = ['7', { ctrl: true, alt: true }], SHORT = ['8', { ctrl: true, alt: true }], BOTH = ['9', { ctrl: true, alt: true }];
  const put = async (page, key) => { await page.key(...key); await sleep(250); };
  const visible = (page, text) => page.eval(`(() => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) if (t.data.includes(${JSON.stringify(text)})) return t.parentElement.getClientRects().length > 0; return null; })()`);
  const toasts = (page) => page.eval(`[...document.querySelectorAll('#toasts .toast')].map((t) => t.textContent).join(' | ')`);
  const hide = async (page) => { await page.key('H', { ctrl: true, alt: true, shift: true }); await sleep(200); };
  const P3 = 'One is here.\n\nTwo is here.\n\nThree is here.';

  return {
    async 'versions: Ctrl+Alt+7, 8 and 9 put the paragraph in the full version, the short one, both; Ctrl+Z; exact on disk'(env, page) {
      await open(env, page, paper(P3));
      await page.select('Two is', 'end');
      await put(page, FULL);
      eq(env.read('main.tex'), paper(P3), 'nothing is written before the save');
      await page.save();
      eq(env.read('main.tex'), paper(P3.replace('Two is here.', '\\iffull\nTwo is here.\n\\fi')), 'full');
      await put(page, SHORT);
      await page.save();
      eq(env.read('main.tex'), paper(P3.replace('Two is here.', '\\iffull\\else\nTwo is here.\n\\fi')), 'short: the cursor is still in it');
      await put(page, BOTH);
      await page.save();
      eq(env.read('main.tex'), paper(P3), 'both: the file as it was');
      await put(page, FULL);
      await page.key('z', { ctrl: true });
      await sleep(200);
      eq(await page.eval(`FILES['main.tex'].text`), paper(P3), 'one Ctrl+Z');
    },
    async 'versions: neighbours share one \\iffull, one taken out of the middle splits it'(env, page) {
      await open(env, page, paper(P3));
      for (const t of ['One is', 'Three is', 'Two is']) { await page.select(t, 'end'); await put(page, FULL); }
      await page.save();
      eq(env.read('main.tex'), paper('\\iffull\nOne is here.\n\nTwo is here.\n\nThree is here.\n\\fi'), 'one conditional');
      await page.select('Two is', 'end');
      await put(page, BOTH);
      await page.save();
      eq(env.read('main.tex'), paper('\\iffull\nOne is here.\n\\fi\n\nTwo is here.\n\n\\iffull\nThree is here.\n\\fi'), 'split');
    },
    async 'versions: a selected sentence, several selected blocks, a heading with its section'(env, page) {
      const text = 'First one. Second one. Third one.\n\nAnother here.';
      await open(env, page, paper(text));
      await page.select('Second one.');
      await put(page, FULL);
      await page.save();
      eq(env.read('main.tex'), paper(text.replace('Second one. ', '\\iffull Second one. \\fi ')), 'the sentence');
      await put(page, BOTH);
      await page.save();
      eq(env.read('main.tex'), paper(text), 'it was still selected');
      await page.eval(`(() => { const f = (t) => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes(t)) return n; }; getSelection().setBaseAndExtent(f('First one'), 3, f('Another here'), 4); })()`);
      await put(page, FULL);
      await page.save();
      eq(env.read('main.tex'), paper('\\iffull\n' + text + '\n\\fi'), 'two blocks, whole');
      await put(page, BOTH);
      await page.select('Details', 'end');
      await put(page, FULL);
      await page.save();
      eq(env.read('main.tex'), paper(text), 'main.tex as before');
      eq(env.read('sections/body.tex'), '\\section{Body}\\label{sec:body}\nBody text with a formula $\\Adv$ and more words.\n\n\\iffull\n\\subsection{Details}\nDetail text lives here.\n\\fi\n', 'the subsection');
      await page.select('Conclusion', 'end');
      await put(page, FULL);
      await page.save();
      eq(env.read('main.tex'), paper(text).replace('\\section{Conclusion}', () => '\\iffull\n\\section{Conclusion}').replace('Final words of the paper.\n', () => 'Final words of the paper.\n\\fi\n'), 'the last section, up to the bibliography');
    },
    async 'versions: a theorem is taken whole, the mark and comments of the paper stay'(env, page) {
      const thm = '\\begin{proof}\nFirst step.\n\nSecond step.\n\\end{proof}';
      await open(env, page, paper('\\iffull % the long part\nOne is here.\n\\fi % long\n\n' + thm));
      await page.select('First step', 'end');
      await put(page, FULL);
      await page.save();
      eq(env.read('main.tex'), paper('\\iffull % the long part\nOne is here.\n\n' + thm + '\n\\fi % long'), 'the whole proof joins the part before it');
    },
    async 'versions: the button beside a block has the three choices, from the keyboard too'(env, page) {
      await open(env, page, paper(P3));
      await page.click(`js:ORDER.find((s) => s.src === 'Two is here.').el.querySelector('.vertool')`);
      await sleep(100);
      has(await page.eval(`$('#vermenu').textContent`), 'Short version only', 'the menu');
      await page.key('ArrowDown');
      await page.key('Enter');
      await sleep(250);
      eq(await page.eval(`!!$('#vermenu')`), false, 'closed');
      await page.save();
      eq(env.read('main.tex'), paper(P3.replace('Two is here.', '\\iffull\\else\nTwo is here.\n\\fi')), 'short');
    },
    async 'versions: a paper without a switch is offered one; the switch and the block are one Ctrl+Z'(env, page) {
      await open(env, page, MAIN);
      await page.select('Other papers', 'end');
      await page.key(...FULL);
      await page.waitFor(`!$('#askbox').hidden`, 3000, 'the question');
      await page.key('Enter');
      await page.waitFor(`FILES['main.tex'].text.includes('\\\\fi\\n')`, 4000, 'the block');
      await page.save();
      const want = MAIN.replace('\\documentclass{article}', () => '\\documentclass{article}\n\\newif\\iffull\n\\fulltrue  % full version; \\fullfalse: short').replace('Other papers exist.', () => '\\iffull\nOther papers exist.\n\\fi');
      eq(env.read('main.tex'), want, 'the switch and the block');
      await page.key('z', { ctrl: true });
      await sleep(250);
      eq(await page.eval(`FILES['main.tex'].text`), MAIN, 'one undo');
    },
    async 'versions: switching the version changes the switch only, and greys the other text at once'(env, page) {
      const text = paper('\\iffull\nLong words here.\n\\else\nShort words.\n\\fi');
      await open(env, page, text);
      const grey = (t) => page.eval(`(() => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes(${JSON.stringify(t)})) return inLeftOut(n.parentElement) && LEFT_OUT.some((r) => r.intersectsNode(n)) || !!n.parentElement.closest('.leftout'); })()`);
      eq([await grey('Long words'), await grey('Short words')], [false, true], 'full');
      await page.key('V', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`PANELS.shown === 'versions' && document.querySelector('[data-id="set-full-false"]')`, 3000, 'the panel');
      await page.click('[data-id="set-full-false"]');
      await sleep(300);
      eq([await grey('Long words'), await grey('Short words')], [true, false], 'short, before the save');
      await page.save();
      eq(env.read('main.tex'), text.replace('\\fulltrue', '\\fullfalse'), 'one word of the preamble');
      await page.eval('caretBack()');
      await page.key('6', { ctrl: true, alt: true });
      await sleep(300);
      await page.save();
      eq(env.read('main.tex'), text, 'Ctrl+Alt+6 goes back');
      await page.key('z', { ctrl: true }); await sleep(250);
      eq([await grey('Long words'), await grey('Short words')], [true, false], 'Undo changes the page too');
    },
    async 'versions: the toggles, the comment package, \\ifnum and \\ifdefined are read, and written as the paper does'(env, page) {
      const cases = [
        ['\\newtoggle{full}\n\\toggletrue{full}', '\\iftoggle{full}{%\nX.\n}{}%', '\\iftoggle{full}{%\nTwo is here.\n}{}%', '\\togglefalse{full}'],
        ['\\includecomment{full}', '\\begin{full}\nX.\n\\end{full}', '\\begin{full}\nTwo is here.\n\\end{full}', '\\excludecomment{full}'],
        ['\\def\\full{1}', '\\ifnum\\full=1\nX.\n\\fi', '\\ifnum\\full=1\nTwo is here.\n\\fi', '\\def\\full{0}'],
        ['\\def\\FULL{}', '\\ifdefined\\FULL\nX.\n\\fi', '\\ifdefined\\FULL\nTwo is here.\n\\fi', '%\\def\\FULL{}'],
        ['\\newif\\ifshort\n\\shortfalse', '\\ifshort\nX.\n\\fi', '\\ifshort\\else\nTwo is here.\n\\fi', '\\shorttrue'],
      ];
      for (const [set, use, want, off] of cases) {
        const text = (two) => paper(`${use}\n\nMiddle.\n\n${two}\n\nLast.`, set + '\n\\begin{document}');
        await open(env, page, text('Two is here.'));
        await page.select('Two is', 'end');
        await put(page, FULL);
        await page.save();
        eq(env.read('main.tex'), text(want), set);
        eq(await page.eval(`!!ORDER.find((s) => s.edit && /Two is/.test(s.edit.textContent)).edit.querySelector('.chip.offmark') || document.querySelectorAll('#doc .leftout').length > 0 && inLeftOut(ORDER.find((s) => s.src.includes('Two is')).edit)`), false, set + ': printed');
        await page.key('6', { ctrl: true, alt: true });
        await sleep(300);
        await page.save();
        has(env.read('main.tex'), off, set + ': switched');
        eq(await page.eval(`(() => { const s = ORDER.find((x) => x.edit && /Two is/.test(x.edit.textContent)); return inLeftOut(s.edit); })()`), true, set + ': grey now');
      }
    },
    async 'versions: hidden text leaves a mark, a click shows it; find, a selection and Delete never act on what is not seen'(env, page) {
      const text = paper('One is here. \\iffull Inline words. \\fi Then more.\n\n\\iffull\nTwo is here.\n\nThree is here.\n\\fi\n\nFour is here.', PRE.replace('true', 'false'));
      await open(env, page, text);
      await hide(page);
      eq([await visible(page, 'Inline words'), await visible(page, 'Two is'), await visible(page, 'Three is'), await visible(page, 'Four is')], [false, false, false, true], 'hidden');
      eq(await page.eval(`[...document.querySelectorAll('.offclosed')].map((c) => c.dataset.off).join('|')`), 'Full version: text hidden|Full version: 2 blocks hidden', 'the marks');
      // Backspace at the start of the block after it
      await page.select('Four is', 'start');
      await page.key('Backspace'); await sleep(150);
      eq(await visible(page, 'Three is'), true, 'shown, not deleted');
      eq(await page.eval(`editedFiles().length`), 0, 'nothing changed');
      await page.click('js:document.querySelectorAll(".offshown")[0]'); await sleep(150);
      eq(await visible(page, 'Three is'), false, 'the mark hides it again');
      await page.eval(`(() => { const f = (t) => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes(t)) return n; }; getSelection().setBaseAndExtent(f('One is'), 0, f('Then more'), 4); })()`);
      await sleep(150);
      eq(await visible(page, 'Inline words'), true, 'in a selection: shown');
      await page.key('f', { ctrl: true });
      await page.type('Two is'); await sleep(500);
      await page.key('Enter'); await sleep(400);
      eq(await visible(page, 'Two is'), true, 'found: shown');
      await page.key('Escape');
      await page.save();
      eq(env.read('main.tex'), text, 'the file is the same');
      // kept for this paper
      await page.eval('location.reload()'); await sleep(500);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && document.querySelector('.offclosed')`, 15000, 'hidden after a reload');
      await hide(page);
      eq(await visible(page, 'Two is'), true, 'grey again');
    },
    async 'versions: typing beside hidden text, and into a shown part, saves only that'(env, page) {
      const text = paper('One is here. \\iffull Inline words. \\fi Then more.\n\n\\iffull\nTwo is here.\n\\fi\n\nFour is here.', PRE.replace('true', 'false'));
      await open(env, page, text);
      await hide(page);
      await page.select('Then more', 'end'); await page.type(' words');
      await page.click('js:document.querySelectorAll(".offclosed")[1]'); await sleep(150);
      await page.select('Two is', 'end'); await page.typeKeys(' really'); await sleep(900);
      eq(await visible(page, 'Two is'), true, 'stays open while it is written');
      await page.save();
      eq(env.read('main.tex'), text.replace('Then more', 'Then more words').replace('Two is', 'Two is really'), 'both edits, nothing else');
    },
    async 'versions: hidden text is not read aloud, the diff shows it, and it is grey again after'(env, page) {
      await open(env, page, paper('One is here. \\iffull Inline words.\\fi\n\n\\iffull\nTwo is here.\n\\fi\n\nFour is here.', PRE.replace('true', 'false')));
      const said = () => page.eval(`TTS.build(0).map((p) => p.text).join(' ')`);
      const grey = () => page.eval(`(() => { const w = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes('Inline words')) return LEFT_OUT.some((r) => r.intersectsNode(n) && !r.collapsed); })()`);
      has(await said(), 'Two is here', 'read while it is grey');
      await hide(page);
      hasNot(await said(), 'Two is here', 'hidden block'); hasNot(await said(), 'Inline words', 'hidden words'); has(await said(), 'Four is here', 'the rest');
      // the end of a line that ends in hidden text
      await page.select('One is', 'end'); await page.key('End'); await page.type('Now. '); await sleep(300);
      eq(await visible(page, 'Inline words'), false, 'the cursor does not go into it');
      await page.key('v', { ctrl: true, alt: true });
      await page.waitFor(`DIFF_SHOWN`, 5000, 'the diff'); await sleep(300);
      eq(await visible(page, 'Two is'), true, 'in the diff');
      await page.key('v', { ctrl: true, alt: true });
      await page.waitFor(`!DIFF_SHOWN`, 5000, 'out of the diff'); await sleep(300);
      eq(await visible(page, 'Two is'), false, 'hidden again');
      await hide(page);
      eq([await visible(page, 'Inline words'), await grey()], [true, true], 'grey, not black');
      await page.save();
      has(env.read('main.tex'), 'One is here. Now. \\iffull Inline words.\\fi\n\n\\iffull\nTwo is here.\n\\fi', 'typed before the hidden text');
    },
    async 'versions: a reference into text its version does not have is said, and the panel goes to it'(env, page) {
      await open(env, page, paper('Two is here.\\label{par:two}\n\nSee \\ref{par:two} there.'));
      await page.select('Two is', 'end');
      await put(page, FULL);
      has(await toasts(page), 'A reference points into text its version does not have', 'said at once');
      await page.key('V', { ctrl: true, alt: true, shift: true }); await sleep(300);
      eq(await page.eval(`PANELS.all.get('versions').tab.title`), 'Versions (1)', 'counted');
      has(await page.eval(`document.querySelector('.ver-ref').textContent`), '\\ref{par:two} in the short version points to text in the full version only', 'which');
      await page.click('.ver-ref'); await sleep(200);
      has(await page.eval(`caretSeg().src`), 'See \\ref', 'the cursor is there');
      await put(page, FULL);
      eq(await page.eval(`verWarnings(verNow()).length`), 0, 'both in the full version');
    },
    async 'versions: words of each version, and the count of the bar is of this one'(env, page) {
      await open(env, page, paper('\\iffull\nfour words are here\n\\else\none\n\\fi'));
      const n = await page.eval(`(countWords(), countWords.total)`);
      eq(await page.eval(`(verNow(), VERSIONS.wordsOut(), [wordsIn({ full: true }), wordsIn({ full: false })])`), [n, n - 3], 'full and short');
      await page.key('6', { ctrl: true, alt: true }); await sleep(300);
      eq(await page.eval(`(countWords(), countWords.total)`), n - 3, 'short');
    },
    async 'versions: all versions built at once, with unsaved edits, and no source file changes'(env, page) {
      const pre = '\\input{pre}\n\\begin{document}';
      const text = paper('Named: \\ifanon nobody\\else somebody\\fi.\n\n\\iffull\nLongword here.\\newpage More.\n\\fi', pre).replace('\\input{sections/body}', '\\input{./sections/body}').replace(/\\begin\{lstlisting\}[^]*\\end\{lstlisting\}\n/, '').replace('\\bibliographystyle{plain}\n\\bibliography{refs}\n', '');
      await open(env, page, text, { 'pre.tex': '\\newif\\iffull \\fulltrue\n\\newif\\ifanon \\anonfalse\n', 'sections/body.tex': '\\section{Body}\\label{sec:body}\n\\iffull Fullbody.\\fi Allbody.\n' });
      await page.select('Final words', 'end'); await page.type(' unsaved');
      await page.key('V', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.querySelector('[data-id="build"]')`, 3000, 'the panel');
      await page.click('[data-id="tick-short-anonymous"]');
      await page.click('[data-id="build"]');
      await page.waitFor(`VERSIONS.build.running`, 5000, 'started');
      await page.waitFor(`!VERSIONS.build.running && Object.keys(VERSIONS.build.items).length === 3`, 60000, 'built');
      const got = await page.eval(`Object.fromEntries(Object.entries(VERSIONS.build.items).map(([k, v]) => [k, [v.state, v.message, v.pages]]))`);
      for (const k of ['full-named', 'full-anonymous', 'short-named']) eq(got[k].slice(0, 2), ['ok', ''], k);
      eq(got['full-named'][2] > got['short-named'][2], true, 'more pages');
      const words = (k) => execFileSync('pdftotext', [path.join(env.state, 'versions', `main-${k}.pdf`), '-']).toString();
      has(words('full-named'), 'Longword', 'full'); has(words('full-named'), 'somebody', 'named'); has(words('full-named'), 'Fullbody', 'an input file');
      has(words('full-anonymous'), 'nobody', 'anonymous');
      hasNot(words('short-named'), 'Longword', 'short'); hasNot(words('short-named'), 'Fullbody', 'short'); has(words('short-named'), 'unsaved', 'the edit');
      eq([env.read('main.tex'), env.read('pre.tex')], [text, '\\newif\\iffull \\fulltrue\n\\newif\\ifanon \\anonfalse\n'], 'the source');
      eq(fs.readdirSync(env.paper).filter((n) => /\.(pdf|log|aux|fls)$/.test(n)), [], 'nothing left in the folder');
      eq(await page.eval(`fetch('/api/versions/pdf?name=full-named').then((r) => r.status + r.headers.get('content-type'))`), '200application/pdf', 'the PDF opens');
      eq(await page.eval(`fetch('/api/versions/pdf?name=..%2F..%2Fpaper%2Fmain').then((r) => r.status)`), 404, 'no other file');
      const post = (files) => page.eval(`fetch('/api/versions/build', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ versions: [{ slug: 'x', files: ${JSON.stringify(files)} }] }) }).then((r) => r.status)`);
      eq(await post({ '../../evil.tex': 'x' }), 400, 'no path outside the paper');
    },
    async 'versions: another switch from the panel; a name that is taken is refused'(env, page) {
      await open(env, page, paper());
      await page.key('V', { ctrl: true, alt: true, shift: true }); await sleep(300);
      await page.click('.ver-more summary');
      await page.click('[data-id="newname"]'); await page.type('full'); await page.key('Enter'); await sleep(200);
      has(await toasts(page), 'already in the paper', 'refused');
      await page.key('a', { ctrl: true }); await page.type('anon'); await page.key('Enter'); await sleep(300);
      await page.save();
      eq(env.read('main.tex'), paper().replace('\\documentclass{article}', () => '\\documentclass{article}\n\\newif\\ifanon\n\\anonfalse  % named version; \\anontrue: anonymous'), 'added, off');
      eq(await page.eval(`document.querySelectorAll('.ver-list input').length`), 4, 'four versions');
    },
  };
};
