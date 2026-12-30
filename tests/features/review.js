// Tests of static/features/margincards.js and review.js: the comments beside
// their words, and everything there is to look at in the order of the text.
'use strict';
const fs = require('fs');
const path = require('path');
module.exports = ({ eq, has, hasNot, sleep, untouched, MAIN }) => {
  const at = (quote, block, file = 'main.tex') => ({ file, kind: 'para', quote, from: block.indexOf(quote), before: '', after: '', block });
  const DOG = /^.*lazy dog[^]*?(?=\n\n)/m.exec(MAIN)[0], LAST = 'Final words of the paper.';
  const say = (id, by, text, quote, block, extra = {}) => ({ id, t: '2026-12-01T10:00:00Z', by, do: 'comment', text, at: at(quote, block), ...extra });
  const put = async (env, page, list) => {
    env.write('comments.jsonl', list.map((e) => JSON.stringify(e) + '\n').join(''));
    await page.waitFor(`CO.threads.length === ${list.filter((e) => e.do === 'comment').length} && CO.me.name !== 'me'`, 9000, 'the comments');
    await page.waitFor(`CHECKS.res`, 9000, 'the checks to have run by themselves');
  };
  const two = [say('c2', 'Tom', 'Really final?', 'Final words', LAST), say('c1', 'Mina', 'Which dog?', 'lazy dog', DOG)];
  // a card and its words, both seen from the top of the window
  const cards = (page) => page.eval(`[...document.querySelectorAll('#margin .co-card')].filter((c) => c.offsetHeight).map((c) => { const r = c.getBoundingClientRect(); return [c.dataset.k || 'new', Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.right)]; })`);
  const wordsTop = (page, id) => page.eval(`Math.round(CO.ranges.get('${id}').getClientRects()[0].top)`);
  const focus = (page) => page.eval(`(document.activeElement.closest('[data-k]') || document.activeElement).dataset.k || document.activeElement.id || document.activeElement.tagName`);
  const caret = (page) => page.eval(`(() => { const s = getSelection(); return s.anchorNode ? s.anchorNode.data + '|' + s.anchorOffset : ''; })()`);
  const events = (env) => env.read('comments.jsonl').trim().split('\n').map((l) => JSON.parse(l));
  return {
    async 'review: comments stand at the height of their words, are answered and resolved there, and the text does not move'(env, page) {
      const x = await page.eval(`ORDER.find((s) => s.src.includes('lazy dog')).el.getBoundingClientRect().left`);
      await put(env, page, two);
      await page.waitFor(`!$('#margin').hidden && document.querySelectorAll('#margin .co-card').length === 2`, 5000, 'the cards');
      eq(await page.eval(`ORDER.find((s) => s.src.includes('lazy dog')).el.getBoundingClientRect().left`), x, 'the text is where it was');
      const list = await cards(page);
      eq(list.map((c) => c[0]).join(), 'c1,c2', 'in the order of the text');
      eq(Math.abs(list[0][1] - await wordsTop(page, 'c1')) < 16, true, 'at its words');
      eq(list[0][3] > await page.eval(`ORDER.find((s) => s.src.includes('lazy dog')).el.getBoundingClientRect().right`) && list[0][4] <= 1400, true, 'beside the text');
      await page.click(`js:[...document.querySelectorAll('#margin [data-k="c1"] button')].find((b) => b.textContent === 'Reply')`);
      await page.typeKeys('The one of the example.');
      await page.key('Enter', { ctrl: true });
      await page.waitFor(`CO.threads.find((t) => t.id === 'c1').replies.length === 1`, 5000, 'the reply');
      eq(events(env).pop().text, 'The one of the example.', 'in the file');
      await page.waitFor(`$('#margin [data-k="c1"]').innerText.includes('You')`, 3000, 'on the card');
      await page.click(`js:[...document.querySelectorAll('#margin [data-k="c1"] button')].find((b) => b.textContent === 'Resolve')`);
      await page.waitFor(`document.querySelectorAll('#margin .co-card').length === 1`, 5000, 'gone from the margin');
      eq(events(env).pop().do, 'resolve');
      untouched(env, 'main.tex');
    },

    async 'review: after an answer the cursor is in the text where it was, and closing the panel leaves the chosen comment marked'(env, page) {
      await put(env, page, two);
      await page.waitFor(`document.querySelectorAll('#margin .co-card').length === 2`, 5000, 'the cards');
      await page.select('lazy dog', 'end');
      const was = await caret(page);
      await page.click(`js:[...document.querySelectorAll('#margin [data-k="c1"] button')].find((b) => b.textContent === 'Reply')`);
      await page.typeKeys('Yes.');
      await page.key('Enter', { ctrl: true });
      await page.waitFor(`CO.threads.find((t) => t.id === 'c1').replies.length === 1 && $('#doc').contains(document.activeElement)`, 5000, 'back in the text');
      eq(await caret(page), was, 'at the same place');
      const painted = `(CSS.highlights.get('co-now') || { size: 0 }).size`;
      eq(await page.eval(painted), 1, 'marked');
      await page.eval(`CO.show('comments')`); await page.eval(`closePanel()`);
      eq(await page.eval(painted), 1, 'still marked');
      untouched(env, 'main.tex');
    },

    async 'review: a new comment is written beside the selection; Esc drops it and gives the cursor back; where there is no room, in the panel'(env, page) {
      await page.waitFor(`CO.paper && CO.me.name !== 'me'`, 8000);
      await page.select('lazy dog');
      await page.key('C', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.activeElement.dataset.k === 'write new'`, 4000, 'the field');
      eq(await page.eval(`$('#margin').contains(document.activeElement) + ' ' + PANELS.shown`), 'true null', 'in the margin');
      const [c] = await cards(page), top = await page.eval(`Math.round(CO.writing.range.getClientRects()[0].top)`);
      eq(Math.abs(c[1] - top) < 16, true, 'at the words');
      await page.typeKeys('No.');
      await page.key('Escape');
      eq(await page.eval(`$('#doc').contains(document.activeElement) + ' ' + !!CO.writing`), 'true false', 'back in the text');
      // the page is drawn again while one writes, as when a build ends
      await page.key('C', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.activeElement.dataset.k === 'write new'`, 4000);
      await page.typeKeys('Hm');
      await page.eval('RENDER_CACHE.clear(); render(); 0');
      await page.typeKeys('m');
      eq(await page.eval(`document.activeElement.value + '|' + CO.writing.range`), 'Hmm|lazy dog', 'what is written stays, and its words are marked');
      await page.key('Escape');
      eq(await page.eval(`$('#doc').contains(document.activeElement) + ' ' + getSelection()`), 'true lazy dog', 'and back to the same words');
      eq(fs.existsSync(path.join(env.paper, 'comments.jsonl')), false, 'nothing written');
      await page.select('lazy dog');
      await page.key('C', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.activeElement.dataset.k === 'write new'`, 4000);
      await page.typeKeys('Which dog?');
      await page.key('Enter', { ctrl: true });
      await page.waitFor(`CO.threads.length === 1 && document.activeElement.closest('#margin .co-card')`, 5000, 'posted, with the focus on its card');
      eq(events(env)[0].at.quote, 'lazy dog');
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
      await page.waitFor(`$('#margin').hidden`, 3000, 'no room');
      await page.select('Final words');
      await page.key('C', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.activeElement.dataset.k === 'write new' && PANELS.shown === 'coauthors'`, 4000, 'in the panel');
      untouched(env, 'main.tex');
    },

    async 'review: ten comments on one page do not overlap, also with one open, and each stays near its words'(env, page) {
      const words = ['Final', 'Final words', 'words', 'words of', 'of', 'of the', 'the', 'the paper', 'paper', 'words of the'];
      const long = 'Within one query the points are distinct anyway, so say across queries and give the reason, which is that the counter runs over consecutive values.';
      const list = words.map((w, i) => say('t' + i, i % 2 ? 'Mina' : 'Tom', i % 3 ? 'Why?' : long, w, LAST));
      eq(list.length, 10, 'ten of them');
      await put(env, page, list);
      await page.waitFor(`document.querySelectorAll('#margin .co-card').length === 10`, 5000);
      const apart = async (what) => {
        await sleep(250);
        const l = await cards(page);
        eq(l.length, 10, 'all ten are there ' + what);
        eq(l.filter((c, i) => i && c[1] < l[i - 1][2]).map((c) => c[0]).join(), '', 'none lies on the one before ' + what);
      };
      await apart('');
      const id = await page.eval(`document.querySelectorAll('#margin .co-card')[6].dataset.k`);
      await page.click(`#margin [data-k="${id}"]`);
      await page.waitFor(`$('#margin [data-k="${id}"]').classList.contains('co-open')`, 3000, 'open');
      await apart('with one open');
      const c = (await cards(page)).find((q) => q[0] === id);
      eq(Math.abs(c[1] - await wordsTop(page, id)) < 16, true, 'the one chosen is at its words');
    },

    async 'review: F8 goes through comments, checks and a proposal in the order of the text, with the focus on the card; Esc gives the place back'(env, page) {
      const tex = MAIN.replace('Other papers exist.', 'Other papers exist~\\cite{Nowhere99}.');
      env.write('main.tex', tex);
      await page.waitFor(`ORDER.some((s) => s.src.includes('Nowhere99'))`, 9000);
      await put(env, page, two);
      await page.waitFor(`CHECKS.live().some((f) => f.id === 'cite-undefined:Nowhere99')`, 9000, 'the finding');
      const n = await page.eval(`CO.threads.length + CHECKS.live().filter((f) => PaperChecks.SERIOUS.has(f.kind)).length`);
      await page.waitFor(`+$('#reviewcount').textContent === ${n}`, 3000, 'the number at Review');
      await page.select('The quick', 'start');
      const before = [await caret(page), await page.eval('scrollY')];
      const seen = [];
      for (let k = 0; k < n; k++) { await page.key('F8'); await page.waitFor(`REVIEW.at && document.activeElement.dataset.k === REVIEW.at && REVIEW.at !== ${JSON.stringify(seen[seen.length - 1] || '')}`, 4000, 'card ' + k); seen.push(await focus(page)); }
      eq(seen[0], 'c1', 'from the cursor on');
      eq(new Set(seen).size, n, 'each once');
      eq(seen.indexOf('c1') < seen.indexOf('cite-undefined:Nowhere99') && seen.indexOf('cite-undefined:Nowhere99') < seen.indexOf('c2'), true, 'in the order of the text: ' + seen);
      eq(await page.eval(`document.querySelectorAll('#panel-review .rv-row, #panel-review .co-card').length + '|' + $('#panel-review .rv-at').textContent.split(' of ')[1] + '|' + PANELS.all.get('review').tab.querySelector('.panel-count').textContent`), `${n}|${n}|${n}`, 'the counts agree');
      await page.key('F8', { shift: true });
      await page.waitFor(`document.activeElement.dataset.k === ${JSON.stringify(seen[n - 2])}`, 4000, 'and back');
      await page.key('Escape');
      eq([await caret(page), await page.eval('scrollY')].join(), before.join(), 'the cursor and the view as before');
      eq(await page.eval(`$('#doc').contains(document.activeElement) + ' ' + PANELS.shown`), 'true null', 'the panel that F8 opened is closed');
      await page.typeKeys('x');
      eq(await page.eval(`ORDER.some((s) => segSource(s, []).includes('xThe quick'))`), true, 'one can write on');
      await page.key('z', { ctrl: true });
      eq(await page.eval(`editedFiles().length`), 0, 'nothing else changed');
      // people only
      await page.key('n', { alt: true });
      await page.waitFor(`document.activeElement.dataset.k === 'c1'`, 4000);
      await page.key('n', { alt: true });
      await page.waitFor(`document.activeElement.dataset.k === 'c2'`, 4000, 'Alt+N passes over the checks');
    },

    async 'review: from the card, Enter answers, a correction goes to the next card, and a finding is ignored'(env, page) {
      const tex = MAIN.replace('Other papers exist.', 'Other papers exist~\\cite{gm-84}, and~\\cite{Nowhere99}.');
      env.write('main.tex', tex);
      await page.waitFor(`ORDER.some((s) => s.src.includes('Nowhere99'))`, 9000);
      await put(env, page, [two[0]]);
      await page.waitFor(`CHECKS.live().some((f) => f.id === 'cite-undefined:gm-84' && f.fix)`, 9000, 'the finding with its correction');
      await page.eval(`openPanel('review')`);
      await page.click(`js:[...document.querySelectorAll('#panel-review .rv-check')].find((r) => r.textContent.includes('gm-84'))`);
      await page.waitFor(`document.activeElement.dataset.k === 'cite-undefined:gm-84'`, 3000);
      eq(await page.eval(`document.querySelectorAll('.rv-marks[data-kind=check] .rv-box:not([hidden])').length`), 1, 'its place is framed');
      await page.key('Enter');
      await page.waitFor(`editedFiles().length === 1 && document.activeElement.dataset.k === 'cite-undefined:Nowhere99'`, 5000, 'corrected, and the next card has the focus');
      await page.click(`js:$('#panel-review [data-k="ignore"]')`);
      await page.waitFor(`document.activeElement.dataset.k === 'c2'`, 4000, 'ignored: the comment is next');
      await page.key('Enter');
      await page.waitFor(`document.activeElement.dataset.k === 'write c2'`, 3000, 'Enter answers');
      await page.typeKeys('Yes.');
      await page.key('Enter', { ctrl: true });
      await page.waitFor(`CO.threads[0].replies.length === 1`, 4000);
      await page.key('s', { ctrl: true });
      await page.waitFor('editedFiles().length === 0', 8000, 'saved');
      eq(env.read('main.tex'), tex.replace('gm-84', 'GM84'), 'only the key');
    },

    async 'review: with nothing to look at it says so, and F8 takes the focus from nobody'(env, page) {
      await page.waitFor(`CHECKS.res && CO.paper`, 9000);
      await page.eval(`CHECKS.settings.off = PaperChecks.KINDS.flatMap(([, l]) => l.map(([k]) => k)); CHECKS.run()`);
      await page.select('The quick', 'start');
      await page.key('F8');
      await sleep(200);
      eq(await page.eval(`$('#doc').contains(document.activeElement) + ' ' + PANELS.shown + ' ' + $('#reviewcount').textContent`), 'true null ', 'the cursor stays');
      await page.eval(`openPanel('review')`);
      has(await page.eval(`$('#panel-review').innerText`), 'Nothing to look at', 'the panel');
    },
  };
};
