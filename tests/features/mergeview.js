// Tests of static/features/mergeview.js: what a merge gives, shown before it
// happens, wherever two sets of changes meet.
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, hasNot, sleep, untouched, mainSrc, MAIN, BODY, BIB }) => {
  const MERGE = require('../../static/features/mergeview-core.js');
  const PAR = 'We define a scheme as a triple of algorithms.\nThe adversary makes at most $q$ queries to the oracle.\nThe bound is tight.';
  const PAPER = MAIN.replace('A second paragraph about encryption schemes.', () => PAR);
  const load = async (env, page, text = PAPER) => {
    env.write('main.tex', text);
    await page.eval('load()');
    await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(text)} && ORDER.length > 0`, 8000, 'the paper');
    await sleep(100);
  };
  const type = async (page, at, text) => { await page.select(at, text.startsWith(' ') ? 'end' : null); await page.type(text); };
  const asked = async (page) => { await page.clash(); await page.waitFor(`!!EXT.view`, 12000, 'the question with its preview'); };
  const outside = async (env, page, text, name = 'main.tex') => { env.write(name, text); await page.eval('lastTyping = 0'); await asked(page); };
  const closed = (page) => page.waitFor(`$('#external').hidden`, 8000, 'the question to close');
  const text = (page, sel) => page.eval(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent).join('|')`);
  const src = (page) => page.eval(`FILES['main.tex'].text`);

  return {
    async 'merge: word by word, in Node: exact for one side, nothing lost, what both changed is never decided'() {
      const base = PAR + '\n', put = (m, t, picks) => MERGE.text(MERGE.parts(base, m, t), picks);
      eq(put(base.replace('triple', 'pair'), base.replace('tight', 'loose')), base.replace('triple', 'pair').replace('tight', 'loose'), 'two places');
      eq(put(base.replace('at most', 'fewer than'), base.replace('oracle', 'random oracle')), base.replace('at most', 'fewer than').replace('oracle', 'random oracle'), 'one sentence, other words');
      eq(put(base.replace('at most', 'fewer than'), base.replace('at most', 'exactly')), null, 'the same words');
      eq(put(base.replace('at most', 'fewer than'), base.replace('at most', 'exactly'), { 1: 'theirs' }), base.replace('at most', 'exactly'), 'chosen');
      eq(put(base + 'Mine.\n', base + 'Theirs.\n', { 1: 'both' }), base + 'Mine.\nTheirs.\n', 'both');
      eq(put(base.replace('The adversary', '{\\bf The adversary').replace('oracle.', 'oracle.}'), base.replace('queries', 'calls')), null, 'half a group is never merged');
      eq(put(base.replace('.\nThe bound', '. The bound'), base.replace('tight', 'loose')), base.replace('.\nThe bound', '. The bound').replace('tight', 'loose'), 'a line break');
      let seed = 7;
      const R = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
      const W = ['a', 'the', '$x$', '\\emph{b c}', '.', '\n', '\n\n', '{', '}', '\\cref{x}', 'word', '%c\n', ' '];
      const make = (n) => Array.from({ length: n }, () => W[R(W.length)] + (R(2) ? ' ' : '')).join('');
      const edit = (s, k) => { while (k--) { const i = R(s.length + 1); s = s.slice(0, i) + (R(3) ? make(R(4)) : '') + s.slice(i + R(12)); } return s; };
      for (let i = 0; i < 3000; i++) {
        const b = make(R(60)), m = edit(b, R(4)), t = edit(b, R(4)), p = MERGE.parts(b, m, t);
        eq(p.map((x) => ('same' in x ? x.same : x.was)).join(''), b, 'the pieces are the base');
        eq(MERGE.text(MERGE.parts(b, m, b)) + '\0' + MERGE.text(MERGE.parts(b, b, t)) + '\0' + MERGE.text(MERGE.parts(b, m, m)), m + '\0' + t + '\0' + m, 'one side alone, and the same on both');
      }
    },

    async 'merge: the question shows the merged places by side, one key accepts; nothing on disk before the save; Ctrl+Z gives the page back'(env, page) {
      await load(env, page);
      await type(page, 'tight', ' for all');
      await type(page, 'lazy dog', ' and cat');
      const theirs = PAPER.replace('a triple of', 'a tuple of three').replace('Other papers exist', 'Many papers exist');
      const both = theirs.replace('tight', 'tight for all').replace('lazy dog', 'lazy dog and cat');
      const mine = PAPER.replace('tight', 'tight for all').replace('lazy dog', 'lazy dog and cat');
      await outside(env, page, theirs);
      has(await page.eval(`$('#external-count').textContent`), 'You changed 2 places, and the file on disk changed in 2. All of it goes together.', 'how many from each side');
      eq(await text(page, '.mv-card .mv-where'), 'line 6 · yours|line 9 · on disk, yours|line 14 · on disk', 'the changed places only');
      eq(await text(page, '.mv-ch[data-by=theirs] .d-ins'), 'tuple of three|Many', 'what came from disk');
      eq(await text(page, '.mv-ch[data-by=theirs] > .mv-tag'), 'on disk|on disk', 'said in words, not by colour alone');
      has(await text(page, '#external-reload-says'), 'Drops your 2 unsaved changes. Ctrl+Z brings them back.', 'what Reload loses');
      has(await text(page, '#external-overwrite-says'), 'The 2 changes on disk are lost from the file, but kept in History', 'what Keep mine loses');
      eq(await page.eval(`!!document.querySelector('.mv .katex') && !document.querySelector('.mv-tex')`), true, 'as the paper, not as LaTeX');
      await page.click('.mv-card:nth-of-type(2) .mv-raw');
      has(await text(page, '.mv-tex'), 'makes at most $q$ queries', 'the LaTeX, one click away');
      await page.click('.mv-card:nth-of-type(2) .mv-raw');
      eq(await src(page), mine, 'the page is as it was while the question is open');
      await page.key('m');
      await closed(page);
      eq(await src(page), both, 'both');
      eq(env.read('main.tex'), theirs, 'nothing written by the merge');
      await page.key('z', { ctrl: true });
      eq(await mainSrc(page), mine, 'one Ctrl+Z: the page as it was');
      // the other changes are not on the page any more: a save asks, and writes nothing
      await page.key('s', { ctrl: true });
      await asked(page);
      eq(env.read('main.tex'), theirs, 'not written over');
      await page.key('Escape');
      await closed(page);
      await page.key('y', { ctrl: true });
      eq(await mainSrc(page), both, 'redo');
      await page.save();
      eq(env.read('main.tex'), both, 'saved without a question');
      eq(await page.eval(`$('#external').hidden`), true, 'no question');
    },

    async 'merge: where both changed the same words, 1, 2 and 3 choose mine, theirs or both; Merge waits for it'(env, page) {
      await load(env, page);
      await type(page, 'at most', 'fewer than');
      await type(page, 'Other papers', 'Some papers');
      await outside(env, page, PAPER.replace('at most', 'exactly').replace('Other papers', 'Many papers'));
      eq(await page.eval(`$('#external-merge').textContent`), 'Merge (2 to choose)M', 'the button says so');
      eq(await text(page, '.mv-card:first-of-type .mv-side-text'), 'fewer than|exactly|fewer than exactly', 'side by side');
      eq(await page.eval(`document.activeElement.dataset.pick`), 'mine', 'the first choice has the focus');
      await page.key('m');
      await sleep(200);
      eq(await page.eval(`$('#external').hidden`), false, 'nothing is merged before the choice');
      await page.key('2');
      eq(await text(page, '.mv-side[aria-pressed=true] .mv-side-text'), 'exactly', 'theirs');
      await page.key('ArrowRight'); await page.key('ArrowRight'); await page.key('ArrowLeft'); await page.key('ArrowLeft');
      await page.key('Enter');           // mine, for the second
      eq(await page.eval(`EXT.view.open() + ' ' + document.activeElement.id`), '0 external-merge', 'all chosen: Enter merges');
      has(await text(page, '.mv-ch'), 'exactly', 'the choice is in the text above');
      await page.key('Enter');
      await closed(page);
      await page.save();
      eq(env.read('main.tex'), PAPER.replace('at most', 'exactly').replace('Other papers', 'Some papers'), 'as chosen');
    },

    async 'merge: Take the one on disk, and with a backup: Ctrl+Z brings the edits back, and a save then asks'(env, page) {
      await load(env, page);
      for (const k of ['r', 'b']) {
        await type(page, 'tight', ' for all');
        const theirs = PAPER.replace('a triple of', k + ' tuple of');
        await outside(env, page, theirs);
        await page.key(k);
        await closed(page);
        await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(theirs)}`, 6000, 'the version on disk');
        await page.key('z', { ctrl: true });
        eq(await mainSrc(page), (k === 'r' ? PAPER : PAPER.replace('a triple of', 'r tuple of')).replace('tight', 'tight for all'), 'the edits are back');
        await page.key('s', { ctrl: true });
        await asked(page);
        eq(env.read('main.tex'), theirs, 'not written over');
        await page.key('r');
        await closed(page);
        await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(theirs)}`, 6000);
        await page.eval(`$('#banner').hidden = true`);
      }
      eq(fs.readdirSync(env.paper).filter((n) => n.includes('.editor-backup-')).length, 1, 'one backup');
    },

    async 'merge: the file changes once more while the question is open: the preview is made again, nothing goes in unseen'(env, page) {
      await load(env, page);
      await type(page, 'at most', 'fewer than');
      await outside(env, page, PAPER.replace('at most', 'exactly'));
      await page.key('1');
      env.write('main.tex', PAPER.replace('at most', 'exactly').replace('tight', 'loose'));
      await page.key('m');
      await page.waitFor(`/changed again meanwhile/.test($('#external-why').textContent)`, 5000, 'the note');
      eq(await page.eval(`$('#external').hidden`), false, 'not merged yet');
      has(await text(page, '.mv-ch[data-by=theirs]'), 'loose', 'the new change is shown');
      eq(await page.eval('EXT.view.open()'), 0, 'the choice made before is kept');
      await page.key('m');
      await closed(page);
      eq(await src(page), PAPER.replace('at most', 'fewer than').replace('tight', 'loose'), 'merged');
    },

    async 'merge: equations, figures, a paragraph taken out, a list: drawn, with the LaTeX of what changed; text of a file is never markup'(env, page) {
      const X = PAPER.replace('Other papers exist.', () => 'Other papers exist.\n\\begin{align}\n a &= b \\\\\n c &= d\n\\end{align}\nThus done.\n\nA paragraph to go.\n\n\\begin{itemize}\n\\item one\n\\item two\n\\end{itemize}');
      await load(env, page, X);
      await type(page, 'Thus done', ' now');
      const theirs = X.replace('c &= d', () => 'c &= d + 1').replace('A paragraph to go.\n\n', '').replace('\\item two', () => '\\item two <img src=x onerror=alert(1)>').replace('A caption here', 'The caption here');
      await outside(env, page, theirs);
      eq(await text(page, '.mv-ch[data-by=theirs] .d-del'), 'A paragraph to go.  |A', 'taken out, and the old word of the caption');
      eq(await page.eval(`document.querySelectorAll('.mv img[onerror]').length + ' ' + document.querySelectorAll('.mv .katex-display, .mv .katex').length`), '0 2', 'no element from the text; the formula is drawn');
      has(await text(page, '.mv-tex'), 'c &= don disk + 1', 'what changed in the equation');
      eq(page.dialogs.length, 0, 'no script ran');
      await page.key('m');
      await closed(page);
      await page.save();
      eq(env.read('main.tex'), theirs.replace('Thus done', 'Thus done now'), 'exact on disk');
    },

    async 'merge: choices that leave half of an environment are pointed out'(env, page) {
      const X = PAPER.replace('Other papers exist.', 'One here.\nTwo here.\nThree here.');
      await load(env, page, X);
      await page.eval(`(() => { snapshot(); FILES['main.tex'].text = ${JSON.stringify(X.replace('One here.', () => '\\begin{center}\nOne mine.').replace('Three here.', () => 'Three here.\n\\end{center}'))}; render(); markEdited(); })()`);
      await outside(env, page, X.replace('One here.', 'One theirs.'));
      await page.key('2');
      has(await text(page, '.mv-warn'), 'lacks its other half', 'the warning');
      await page.key('Escape');
      await closed(page);
    },

    async 'merge: a .bib edited in the source view and changed on disk: both, Ctrl+Z, saved'(env, page) {
      await page.eval(`(async () => { await toggleSource(true); await openSourceFile('refs.bib'); $('#srcta').focus(); $('#srcta').setSelectionRange(0, 0); })()`);
      await page.type('% mine\n');
      env.write('refs.bib', BIB + '% theirs\n');
      await page.key('s', { ctrl: true });
      await page.waitFor(`STRIPS.shown === 'clash'`, 6000, 'the message');
      eq(env.read('refs.bib'), BIB + '% theirs\n', 'not written over');
      await asked(page);
      await page.key('m');
      await closed(page);
      eq(await page.eval(`$('#srcta').value`), '% mine\n' + BIB + '% theirs\n', 'both, in the view');
      await page.click('#srcta');
      await page.key('z', { ctrl: true });
      eq(await page.eval(`SRC.extra['refs.bib'].text`), '% mine\n' + BIB, 'back');
      await page.key('y', { ctrl: true });
      eq(await page.eval(`SRC.extra['refs.bib'].text`), '% mine\n' + BIB + '% theirs\n', 'and again');
      await page.save();
      eq(env.read('refs.bib'), '% mine\n' + BIB + '% theirs\n', 'on disk');
      untouched(env, 'main.tex');
    },

    async 'layout: the question with its preview, by itself and beside a panel, at three sizes'(env, page) {
      const { PROBE } = require('./layout.js');
      const X = PAPER.replace('Other papers exist.', Array.from({ length: 9 }, (_, i) => `Paper number ${i} is about something.`).join('\n\n'));
      await load(env, page, X);
      await type(page, 'at most', 'fewer than');
      await type(page, 'Paper number 3', 'Article 3');
      await outside(env, page, X.replace('at most', 'exactly').replace(/about something/g, 'about a thing'));
      for (const [w, h] of [[1400, 900], [900, 700], [700, 450]]) for (const panel of ['', 'coauthors']) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await page.eval(panel ? `openPanel('${panel}')` : 'closePanel()');
        await sleep(200);
        eq((await page.eval(`${PROBE}('#external')`)).join('; '), '', `${w} by ${h} ${panel}`);
        eq(await page.eval(`$('.mv').clientHeight > 60`), true, 'room for the preview');
        if (h < 640) continue;      // a low window: the question takes the place of the header
        await page.click('#menubtn');
        await page.waitFor(`!$('#mainmenu').hidden`);
        eq((await page.eval(`${PROBE}('#mainmenu')`)).join('; '), '', `the menu over it, ${w} by ${h} ${panel}`);
        await page.click('#menubtn');
        await page.waitFor(`$('#mainmenu').hidden`);
      }
      await page.key('Escape');
    },

    async 'merge: undone after the save, the page says what is no longer in it'(env, page) {
      await load(env, page);
      await type(page, 'tight', ' for all');
      await outside(env, page, PAPER.replace('a triple of', 'a pair of'));
      await page.key('m');
      await closed(page);
      await page.save();
      await page.key('z', { ctrl: true });
      eq(await mainSrc(page), PAPER.replace('tight', 'tight for all'), 'undone');
      has(await text(page, '#toasts .toast'), 'what had come from disk is no longer in main.tex', 'said');
    },

    async 'merge: a suggestion for words changed since: the choice goes into the paper as an edit'(env, page) {
      await load(env, page);
      await page.waitFor(`!!CO.paper`, 8000);
      env.write('comments.jsonl', JSON.stringify({ id: 'a1', t: '2026-12-01T10:00:00Z', by: 'Ben', do: 'suggest', at: { file: 'main.tex', kind: 'para', before: '', after: '' }, old: PAR, new: PAR.replace('at most', 'exactly').replace('tight', 'loose') }) + '\n');
      await page.waitFor('CO.threads.length === 1', 9000, 'the suggestion');
      await type(page, 'at most', 'fewer than');
      await page.eval('CO.refresh()');
      await page.click(`js:$('#doc .co-sug[data-id="a1"] button')`);
      await page.waitFor(`!$('#askbox').hidden && !!$('#askbox .mv-side')`, 5000, 'the question');
      eq(await text(page, '#askbox .mv-side-head'), 'Mine1|Ben2|Both3', 'whose words');
      await page.key('1');
      await page.key('Enter');
      await page.waitFor(`$('#askbox').hidden`);
      await sleep(150);
      const want = PAPER.replace('at most', 'fewer than').replace('tight', 'loose');
      eq(await mainSrc(page), want, 'mine there, his elsewhere');
      eq(env.read('main.tex'), PAPER, 'nothing written');
      await page.key('z', { ctrl: true });
      eq(await mainSrc(page), PAPER.replace('at most', 'fewer than'), 'Ctrl+Z');
    },
  };
};
