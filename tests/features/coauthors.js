// Tests of static/features/coauthors.js and features/coauthors.py: comments,
// suggestions, what changed since the last reading, commits upstream, notes.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
module.exports = ({ eq, has, hasNot, sleep, untouched, onlyChange, mainSrc, FILES, MAIN }) => {
  const events = (env) => (fs.existsSync(path.join(env.paper, 'comments.jsonl')) ? env.read('comments.jsonl').trim().split('\n').map((l) => JSON.parse(l)) : []);
  // git as a given author, away from the user's own configuration
  const git = (dir, who, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: who + '@example.org', GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: who + '@example.org' } });
  const repo = (env, who = 'Ana') => {
    git(env.paper, who, 'init', '-q', '-b', 'main');
    git(env.paper, who, 'config', 'user.name', who);
    git(env.paper, who, 'config', 'user.email', who + '@example.org');
    git(env.paper, who, 'add', '-A');
    git(env.paper, who, 'commit', '-qm', 'First version');
  };
  const btn = (text, n = 0) => `js:[...document.querySelectorAll('#panel-coauthors button')].filter((b) => b.textContent === ${JSON.stringify(text)} && b.offsetWidth)[${n}]`;
  const panel = (page) => page.eval(`$('#panel-coauthors').innerText`);
  const waitPanel = (page, text) => page.waitFor(`$('#panel-coauthors') && $('#panel-coauthors').innerText.includes(${JSON.stringify(text)})`, 8000, 'the panel to show ' + text);
  const ready = (page) => page.waitFor(`CO.paper && CO.me.name !== 'me'`, 8000, 'the comments to be read');
  const iAm = async (page, name) => { await ready(page); await page.eval(`(async () => { await fetch('/api/coauthors/me', { method: 'POST', headers: { 'X-Token': TOKEN }, body: JSON.stringify({ name: ${JSON.stringify(name)} }) }); CO.me = { name: ${JSON.stringify(name)} }; })()`); };
  // (in the panel; beside the text: tests/features/review.js)
  const commentOn = async (page, text, needle) => {
    await page.eval(`PANELS.shown === 'coauthors' && CO.view === 'comments' ? 0 : CO.show('comments')`);
    if (needle) await page.select(needle);
    await page.key('C', { ctrl: true, alt: true, shift: true });
    await page.waitFor(`document.activeElement && document.activeElement.dataset.k === 'write new'`, 4000, 'the box to write in');
    await page.type(text);
    await page.key('Enter', { ctrl: true });
    await waitPanel(page, text);
    await page.waitFor(`!CO.writing`, 4000, 'the comment to be written');
  };
  const write = (env, list) => fs.appendFileSync(path.join(env.paper, 'comments.jsonl'), list.map((e) => JSON.stringify(e) + '\n').join(''));
  const by = (who, id, rest) => ({ id, t: '2026-12-01T10:00:00Z', by: who, ...rest });
  const suggestion = (who, id, old, now, extra = {}) => by(who, id, { do: 'suggest', at: { file: 'main.tex', kind: 'para', before: '', after: '', ...extra }, old, new: now });
  const reread = async (page, n) => { await page.waitFor(`CO.threads.length === ${n}`, 9000, n + ' threads'); };
  const LAST = 'Final words of the paper.\n';
  const lastSrc = (page) => page.eval(`segSource(ORDER.find((s) => /^Final words/.test(s.src)), [])`);
  const place = (page, i = 0) => page.eval(`(() => { const t = CO.threads[${i}], p = CO.places.get(t.id); return p.state + ': ' + (p.b && p.from !== null ? p.b.src.slice(p.from, p.to) : ''); })()`);

  return {
    async 'coauthors: a comment on a selection, a reply, resolved and opened again; the .tex files stay as they are'(env, page) {
      await iAm(page, 'Ana');
      await commentOn(page, 'Which dog?', 'lazy dog');
      let e = events(env);
      eq(e.length, 1, 'one line');
      eq([e[0].do, e[0].by, e[0].text, e[0].at.quote, e[0].at.file].join('|'), 'comment|Ana|Which dog?|lazy dog|main.tex', 'the event');
      eq(await page.eval(`[...CSS.highlights.get('co-now')].map(String).join()`), 'lazy dog', 'painted on the page');
      await iAm(page, 'Ben');
      await page.click(btn('Reply'));
      await page.type('The one of the example.');
      await page.click(btn('Reply'));
      await waitPanel(page, 'You');
      await page.click(btn('Resolve'));
      await waitPanel(page, 'None of this kind');
      await page.eval(`(() => { const s = $('#panel-coauthors select'); s.value = 'closed'; s.onchange(); })()`);
      await waitPanel(page, 'Resolved by You');
      await page.click(btn('Open again'));
      await page.waitFor(`CO.threads[0].state === 'open'`);
      e = events(env);
      eq(e.map((x) => x.do + ' ' + x.by).join(), 'comment Ana,reply Ben,resolve Ben,reopen Ben', 'one line for each');
      await page.save();
      untouched(env, 'main.tex', 'sections/body.tex');
    },

    async 'coauthors: a comment on a formula being edited, on a paragraph with the cursor in it, on a figure with its button'(env, page) {
      await iAm(page, 'Ana');
      await page.click(`js:[...document.querySelectorAll('#doc .chip.math')].find((x) => x.dataset.src === '$x^2 + y^2$')`);
      await page.waitFor(`!$('#drawer').hidden`);
      await commentOn(page, 'Why squares?');
      await page.key('Escape');
      await page.eval(`leaveDrawer()`);
      await page.select('Other papers', 'start');
      await commentOn(page, 'Cite them.');
      await page.click(`js:[...document.querySelectorAll('#doc .seg.figure .co-tool')][0]`);
      await page.type('Redraw it.');
      await page.click(btn('Post'));
      await waitPanel(page, 'Redraw it.');
      await page.waitFor(`!CO.writing`);
      const e = events(env);
      eq(e.map((x) => x.at.kind + '|' + (x.at.quote || '')).join(), 'para|$x^2 + y^2$,para|,figure|', 'what each is on');
      await page.save();
      untouched(env, 'main.tex');
    },

    async 'coauthors: the source and the page agree on what is selected, across emphasis, formulas and lists'(env, page) {
      env.write('main.tex', MAIN.replace('Other papers exist.', 'Other \\emph{papers with $a_1$ inside} exist --- and ``many\'\' \\textbf{do so} \\cite{GM84} well.\n\\begin{itemize}\n  \\item One thing.\n  \\item Another thing.\n\\end{itemize}'));
      await page.waitFor(`ORDER.some((s) => s.src.includes('Another thing'))`, 9000);
      await ready(page);
      for (const [a, b, want] of [['with ', 'exist', 'with $a_1$ inside} exist'], ['papers', 'papers', 'papers'], ['do so', 'do so', 'do so'], ['many', 'well', "many'' \\textbf{do so} \\cite{GM84} well"], ['Another thing', 'Another thing', 'Another thing']]) {
        const got = await page.eval(`(() => { const ed = ORDER.find((s) => s.src.includes('Another thing')).edit, find = (x) => { const w = document.createTreeWalker(ed, 4); let n; while ((n = w.nextNode())) if (n.data.includes(x)) return [n, n.data.indexOf(x)]; };
          const r = document.createRange(), a = find(${JSON.stringify(a)}), b = find(${JSON.stringify(b)}); r.setStart(...a); r.setEnd(b[0], b[1] + ${b.length}); ed.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          ACTION_DEFS.find((d) => d[0] === 'comment')[4](); const t = CO.writing; CO.writing = null; return [t.at.quote, t.range ? t.range.toString() : null]; })()`);
        eq(got[0], want, 'the source of the selection');
        eq(!!got[1] && got[1].includes(a.trim()), true, 'painted where it is: ' + got[1]);
      }
      eq(await page.eval('editedFiles().length'), 0, 'nothing edited');
    },

    async 'coauthors: an anchor follows edits before it, in it, a move to another file, and an edit by another program; a lost one is listed'(env, page) {
      await iAm(page, 'Ana');
      await commentOn(page, 'Which dog?', 'jumps over the lazy dog');
      await page.select('The quick', 'start');
      await page.type('As we know, ');
      await page.select('lazy', 'end');
      await page.type(' and old');
      await page.eval('CO.refresh()');
      eq(await place(page), 'edited: jumps over the lazy and old dog', 'after an edit in it');
      await page.save();
      await page.waitFor(`CO.threads[0].ats.length === 2`, 5000, 'the anchor to be written anew');
      eq(events(env)[1].at.quote, 'jumps over the lazy and old dog', 'the new anchor');
      // another program: the paragraph is reworded and goes to another file
      env.write('main.tex', env.read('main.tex').replace(/As we know[^]*?here\.\n/, ''));
      env.write('sections/body.tex', FILES['sections/body.tex'] + '\nIt is known that the quick fox jumps over the very lazy and old dog.\nWe study $x^2 + y^2$ here.\n');
      await page.waitFor(`(CO.places.get(CO.threads[0].id) || { b: 0 }).b && CO.places.get(CO.threads[0].id).b.file === 'sections/body.tex'`, 12000, 'the anchor in the other file');
      eq(await place(page), 'edited: jumps over the very lazy and old dog', 'found there');
      env.write('sections/body.tex', FILES['sections/body.tex']);
      await waitPanel(page, 'Lost their place (1)').catch(async () => { throw new Error('not listed as lost: ' + await panel(page)); });
      has(await panel(page), 'lazy and old dog', 'with its old text');
    },

    async 'coauthors: a suggestion is typed, shown as deleted and inserted text, and is not in the .tex; Accept, undo, accept, save'(env, page) {
      await iAm(page, 'Ana');
      await page.key('S', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`CO.suggesting && !$('#co-bar').hidden`);
      await page.select('Final words', 'end');
      await page.type(' and thoughts');
      await page.select('Other papers', 'start');       // leaves the block
      await page.waitFor(`document.querySelectorAll('#doc .co-sug').length === 1`, 6000, 'the suggestion under its block');
      eq(await page.eval(`$('#doc .co-sug .d-ins').textContent.trim()`), 'and thoughts', 'the inserted text');
      eq(await page.eval(`document.activeElement.textContent.startsWith('Other papers')`), true, 'the cursor stays where it went');
      eq((await lastSrc(page)).split('\n')[0], 'Final words of the paper.', 'the block is as it was');
      await page.save();
      untouched(env, 'main.tex');
      eq(await page.eval('editedFiles().length'), 0, 'nothing edited');
      await page.key('S', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`!CO.suggesting`);
      await page.click(`js:$('#doc .co-sug button')`);
      await page.waitFor(`editedFiles().length === 1`);
      eq((await lastSrc(page)).split('\n')[0], 'Final words and thoughts of the paper.', 'in the text');
      untouched(env, 'main.tex');
      eq(events(env).length, 1, 'not closed before the paper is saved');
      eq(await page.eval(`document.activeElement.textContent.startsWith('Other papers')`), true, 'the cursor is where it was before the click');
      await page.select('Other papers', 'start');
      await page.key('z', { ctrl: true });
      await page.waitFor(`document.querySelectorAll('#doc .co-sug').length === 1`, 4000, 'the suggestion back after undo');
      eq(await mainSrc(page), MAIN, 'undone');
      await page.click(`js:$('#doc .co-sug button')`);
      await page.waitFor(`editedFiles().length === 1`);
      await page.save();
      onlyChange(env, 'main.tex', 'Final words', 'Final words and thoughts');
      await page.waitFor(`CO.threads[0].state === 'accepted'`);
      eq(events(env).map((x) => x.do).join(), 'suggest,accept', 'closed by the save');
    },

    async 'coauthors: Ctrl+S while suggesting records, a second change to the block joins the first, a new and a deleted paragraph'(env, page) {
      await iAm(page, 'Ana');
      await page.eval(`ACTION_DEFS.find((d) => d[0] === 'suggesting')[4]()`);
      await page.waitFor(`CO.suggesting`);
      await page.select('second paragraph', 'start');
      await page.type('short ');
      await page.save();
      await page.waitFor(`CO.threads.length === 1`);
      await page.select('schemes', 'end');
      await page.type(' today');
      await page.save();
      await page.waitFor(`CO.threads[0].new.includes('today')`);
      eq(await page.eval(`CO.threads.length + CO.threads[0].new`), '1A short second paragraph about encryption schemes today.', 'one suggestion with both');
      await page.select('Detail text lives here.', 'end');
      await page.key('Enter');
      await page.type('One more thing.');
      await page.save();
      await page.waitFor(`CO.threads.length === 2`);
      await page.select('Other papers', 'start');
      await page.key('x', { ctrl: true, alt: true });
      await page.save();
      await page.waitFor(`CO.threads.length === 3`);
      untouched(env, 'main.tex', 'sections/body.tex');
      await page.click(`js:$('#co-bar button')`);
      await page.waitFor(`!CO.suggesting`);
      await page.eval(`openPanel('coauthors')`);
      await page.click(btn('Accept all'));
      await page.waitFor(`editedFiles().length === 2`);
      await page.save();
      eq(env.read('main.tex'), MAIN.replace('A second paragraph about encryption schemes.', 'A short second paragraph about encryption schemes today.')
        .replace('Other papers exist.\n\n', ''), 'the changed and the deleted paragraph');
      eq(env.read('sections/body.tex'), FILES['sections/body.tex'].replace('lives here.', 'lives here.\n\nOne more thing.'), 'the new one');
      await page.waitFor(`CO.threads.every((t) => t.state === 'accepted')`);
    },

    async 'coauthors: two sentences changed in one paragraph are two suggestions; what goes in is marked in the text; each is decided for itself'(env, page) {
      await iAm(page, 'Ana');
      const mode = async (on) => { await page.key('S', { ctrl: true, alt: true, shift: true }); await page.waitFor(`CO.suggesting === ${on}`); };
      await mode(true);
      await page.select('quick'); await page.type('slow');
      await page.select('here', 'end'); await page.type(' and there');
      await page.save();
      await page.waitFor(`CO.threads.length === 2`);
      const news = () => page.eval(`JSON.stringify(CO.threads.filter(CO.isOpen).map((t) => t.new))`);
      eq(await news(), JSON.stringify(['The slow brown fox jumps over the lazy dog.', 'We study $x^2 + y^2$ here and there.']), 'one for each sentence');
      eq(await page.eval(`document.querySelectorAll('#doc .co-sug').length + ' ' + [...CSS.highlights.get('co-out')].map(String).join()`), '2 quick', 'both under the paragraph, the old word struck');
      // the green mark stands after "here"
      eq(await page.eval(`(() => { const m = [...document.querySelectorAll('#doc .co-in-at')], x = m[0].getBoundingClientRect(), p = ORDER.find((s) => s.src.startsWith('The quick')).edit, w = document.createTreeWalker(p, 4);
        let n; while ((n = w.nextNode())) { const i = n.data.indexOf('here'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 4); const b = r.getBoundingClientRect(); return m.length + ' ' + (Math.abs(x.left + 1 - b.right) < 3) + ' ' + (Math.abs(x.top - b.top) < 4); } } })()`), '1 true true', 'where the words go');
      // more of the second sentence joins its suggestion
      await page.select('study'); await page.type('examine');
      await page.save();
      await page.waitFor(`CO.threads.some((t) => t.new.includes('examine'))`);
      eq(await news(), JSON.stringify(['The slow brown fox jumps over the lazy dog.', 'We examine $x^2 + y^2$ here and there.']), 'still two');
      await mode(false);
      await page.click(`js:$('#doc .co-sug button')`);
      await page.waitFor(`document.querySelectorAll('#doc .co-sug').length === 1 && editedFiles().length === 1`);
      await page.click(`js:$('#doc .co-sug button:nth-of-type(2)')`);
      await page.waitFor(`CO.threads[1].state === 'rejected'`);
      await page.save();
      onlyChange(env, 'main.tex', 'The quick', 'The slow');
      await page.waitFor(`CO.threads[0].state === 'accepted'`);
    },

    async 'coauthors: a change across two sentences that have suggestions takes both in; a sentence edited since is found in its paragraph'(env, page) {
      await iAm(page, 'Ana');
      const mode = async (on) => { await page.key('S', { ctrl: true, alt: true, shift: true }); await page.waitFor(`CO.suggesting === ${on}`); };
      await mode(true);
      await page.select('quick'); await page.type('slow');
      await page.select('here', 'end'); await page.type(' and there');
      await page.save();
      await page.waitFor(`CO.threads.length === 2`);
      await page.select('dog', 'end'); await page.key('Delete'); await page.type(' and');
      await page.save();
      await page.waitFor(`CO.threads.length === 3`);
      eq(await page.eval(`JSON.stringify(CO.threads.filter(CO.isOpen).map((t) => t.new))`), JSON.stringify(['The slow brown fox jumps over the lazy dog and\nWe study $x^2 + y^2$ here and there.']), 'one with all three changes');
      await mode(false);
      await page.click(`js:$('#doc .co-sug button:nth-of-type(2)')`);
      await page.waitFor(`!$('#doc .co-sug')`);
      const old = 'The quick brown fox jumps over the lazy dog.';
      write(env, [suggestion('Ben', 'z1', old, old.replace('lazy', 'sleepy'), { block: old + '\nWe study $x^2 + y^2$ here.', from: 0, after: '\nWe study' })]);
      await reread(page, 4);
      await page.select('quick'); await page.type('slow');
      await page.eval('CO.refresh()');
      eq(await page.eval(`CO.places.get('z1').state + ': ' + CO.places.get('z1').now`), 'edited: ' + old.replace('quick', 'slow'), 'the sentence, not the paragraph');
      await page.click(`js:$('#doc .co-sug[data-id="z1"] button')`);
      await page.waitFor(`FILES['main.tex'].text.includes('sleepy')`);
      await page.save();
      onlyChange(env, 'main.tex', old, 'The slow brown fox jumps over the sleepy dog.');
    },

    async 'coauthors: the tab over Comments, Since you last read and Send has a name of its own'(env, page) {
      await page.eval(`CO.show('send')`);
      const names = await page.eval(`[document.querySelector('#panel .panel-tabs [aria-selected="true"] .panel-name').textContent, ...[...document.querySelectorAll('#panel-coauthors .co-views button')].map((b) => b.textContent)].join()`);
      has(names, 'Co-authors,Comments,Since you last read,Send');
    },

    async 'coauthors: a suggestion for a paragraph changed since is merged word by word; the same words changed twice ask; Reject'(env, page) {
      await iAm(page, 'Ana');
      const old = 'A second paragraph about encryption schemes.';
      write(env, [suggestion('Ben', 's1', old, 'A second paragraph about modern encryption schemes.'), suggestion('Ben', 's2', 'Final words of the paper.', 'Last words of the paper.'),
        suggestion('Ben', 's3', 'Other papers exist.', 'No other papers exist.')]);
      await reread(page, 3);
      await page.select('schemes', 'end');
      await page.type(' and more');
      await page.select('Final words');
      await page.type('Closing words');
      await page.eval('CO.refresh()');
      await page.click(`js:$('#doc .co-sug[data-id="s1"] button')`);
      await page.waitFor(`ORDER.some((s) => s.src === 'A second paragraph about modern encryption schemes and more.')`, 5000, 'both changes');
      await page.click(`js:$('#doc .co-sug[data-id="s2"] button')`);
      await page.waitFor(`!$('#askbox').hidden`, 5000, 'the question');
      await page.key('Escape');
      eq(await page.eval(`ORDER.some((s) => s.src.startsWith('Closing words'))`), true, 'left as it is');
      await page.click(`js:$('#doc .co-sug[data-id="s3"] button:nth-of-type(2)')`);
      await page.waitFor(`CO.threads.find((t) => t.id === 's3').state === 'rejected'`);
      await page.save();
      eq(env.read('main.tex'), MAIN.replace(old, 'A second paragraph about modern encryption schemes and more.').replace('Final words', 'Closing words'), 'the file');
    },

    async 'coauthors: suggestions on a heading, a caption and a split paragraph show only what changes; accepted, they are exact'(env, page) {
      await iAm(page, 'Ana');
      await page.key('S', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`CO.suggesting`);
      await page.select('Related work', 'end');
      await page.type(' and history');
      await page.select('A caption', 'end');
      await page.type(' that is long');
      await page.select('We study', 'start');
      await page.key('Enter');
      await page.save();
      await page.waitFor(`CO.threads.length === 3 && document.querySelectorAll('#doc .co-sug').length === 3`);
      eq(await page.eval(`[...document.querySelectorAll('#doc .co-sug .co-diff')].slice(1).map((d) => d.textContent + '|' + d.querySelectorAll('.d-del').length).join()`), 'Related work and history|0,A caption that is long here.|0', 'the title and the caption alone');
      eq(await page.eval(`$('#doc .co-sug .co-par').textContent`), '¶ ', 'the new paragraph is marked');
      untouched(env, 'main.tex');
      await page.click(`js:$('#co-bar button')`);
      await page.waitFor(`!CO.suggesting`);
      await page.eval(`openPanel('coauthors')`);
      await page.click(btn('Accept all'));
      await page.waitFor(`editedFiles().length === 1`);
      await page.save();
      eq(env.read('main.tex').replace(/dog\.\n\s*\nWe/, 'dog.\nWe'), MAIN.replace('{Related work}', '{Related work and history}').replace('A caption here', 'A caption that is long here'), 'the file');
      eq(/dog\.\n\s*\nWe/.test(env.read('main.tex')), true, 'two paragraphs');
    },

    async 'coauthors: Ctrl+Z opens a rejected suggestion again and Ctrl+Shift+Z closes it, among other edits; one of my own stays under Closed'(env, page) {
      await iAm(page, 'Ana');
      write(env, [suggestion('Ben', 's1', 'Other papers exist.', 'No other papers exist.'), suggestion('Ana', 's2', 'Final words of the paper.', 'Last words of the paper.')]);
      await reread(page, 2);
      const states = () => page.eval(`CO.threads.map((t) => t.state).join()`), are = (w) => page.waitFor(`CO.threads.map((t) => t.state).join() === '${w}'`, 5000, w).catch(async () => eq(await states(), w));
      const no = (id) => page.click(`js:$('#doc .co-sug[data-id="${id}"] button:nth-of-type(2)')`);
      const z = (shift) => page.key('z', { ctrl: true, shift });
      await page.select('schemes', 'end'); await page.type(' and more');
      await no('s1'); await are('rejected,open');
      await no('s2'); await are('rejected,rejected');
      await page.eval(`CO.filter = 'closed'; CO.show('comments')`);
      await waitPanel(page, 'Taken back by'); await waitPanel(page, 'Rejected by');
      await z(); await are('rejected,open');
      await z(); await are('open,open');
      has(await mainSrc(page), 'schemes and more', 'the edit before them stays');
      await z(); await page.waitFor(`!editedFiles().length`, 4000, 'then the edit');
      await z(true); await page.waitFor(`editedFiles().length === 1`, 4000, 'the edit again');
      await z(true); await are('rejected,open');
      await z(true); await are('rejected,rejected');
      await z(); await z(); await are('open,open');
      await page.select('schemes and more', 'end'); await page.type(' of them');
      await no('s1'); await are('rejected,open');
      await page.select('schemes and more', 'end'); await page.type(' now');
      await z(); hasNot(await mainSrc(page), 'more now', 'an edit after it goes first'); eq(await states(), 'rejected,open', 'and only that');
      await z(); await are('open,open');
      await page.save();
      eq(env.read('main.tex'), MAIN.replace('schemes', 'schemes and more of them'), 'the file');
    },

    async 'coauthors: a suggestion accepted, undone and done again is accepted, and the save closes it'(env, page) {
      await iAm(page, 'Ana');
      write(env, [suggestion('Ben', 's1', 'Other papers exist.', 'No other papers exist.')]);
      await reread(page, 1);
      await page.click(`js:$('#doc .co-sug button')`);
      await page.waitFor(`CO.accepted.size === 1`, 4000, 'accepted');
      await page.key('z', { ctrl: true });
      await page.waitFor(`!CO.accepted.size && !!$('#doc .co-sug')`, 4000, 'open after the undo');
      await page.key('z', { ctrl: true, shift: true });
      await page.waitFor(`CO.accepted.size === 1 && !$('#doc .co-sug')`, 4000, 'accepted again');
      await page.eval(`CO.show('comments')`);
      eq(await page.eval(`/has this text already/.test($('#panel-coauthors').innerText)`), false, 'nothing to close by hand');
      await page.save();
      await page.waitFor(`CO.threads[0].state === 'accepted'`, 4000, 'closed by the save');
    },

    async 'coauthors: edits left by a crash while suggesting come back as suggestions, not as edits'(env, page) {
      await iAm(page, 'Ana');
      await page.eval(`ACTION_DEFS.find((d) => d[0] === 'suggesting')[4]()`);
      await page.waitFor(`CO.suggesting`);
      await page.select('Final words', 'end');
      await page.type(' here');
      await page.eval(`writeDraft(); window.__old = true; window.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), true)`);
      await page.send('Page.reload');
      await page.waitFor(`!window.__old && typeof CO !== 'undefined' && CO.threads.length === 1`, 20000, 'the suggestion after the reload');
      eq(await page.eval(`CO.suggesting + CO.threads[0].new.split('\\n')[0]`), 'trueFinal words here of the paper.', 'recorded');
      await page.save();
      untouched(env, 'main.tex');
    },

    async 'coauthors: a file with a conflict in it keeps its lines; the same event on both sides counts once; markup in it is text'(env, page) {
      await iAm(page, 'Ana');
      const a = by('<img src=x onerror=alert(1)>', 'c1', { do: 'comment', text: '<b>hi</b>', at: { file: 'main.tex', kind: 'para', block: LAST.trim() } });
      const text = '<<<<<<< HEAD\n' + JSON.stringify(a) + '\n=======\n' + JSON.stringify(a) + '\n>>>>>>> x';
      env.write('comments.jsonl', text);
      await reread(page, 1);
      await page.eval(`openPanel('coauthors')`);
      await waitPanel(page, '3 lines of comments.jsonl cannot be read');
      eq(await page.eval(`$('#panel-coauthors').querySelectorAll('img, .co-text b').length`), 0, 'no markup');
      await commentOn(page, 'Mine', 'lazy dog');
      eq(env.read('comments.jsonl').startsWith(text + '\n{'), true, 'only added to, on a line of its own');
    },

    async 'coauthors: two co-authors comment at once, and Git keeps both lines'(env, page) {
      repo(env);
      await iAm(page, 'Ana');
      await commentOn(page, 'From Ana', 'lazy dog');
      const said = await page.eval(`$('#toasts').textContent`);
      has(said, 'Send takes them to your co-authors', 'where the comment is, in words'); hasNot(said, 'gitattributes', 'nothing of Git');
      eq(env.read('.gitattributes'), 'comments.jsonl merge=union\n', 'the rule');
      git(env.paper, 'Ana', 'add', '-A'); git(env.paper, 'Ana', 'commit', '-qm', 'c');
      git(env.paper, 'Ben', 'checkout', '-qb', 'ben');
      write(env, [by('Ben', 'b1', { do: 'comment', text: 'From Ben', at: { file: 'main.tex', kind: 'para', block: LAST.trim() } })]);
      git(env.paper, 'Ben', 'commit', '-qam', 'b');
      git(env.paper, 'Ana', 'checkout', '-q', 'main');
      await page.waitFor(`CO.threads.length === 1`, 9000);
      await commentOn(page, 'Ana again', 'Other papers');
      git(env.paper, 'Ana', 'commit', '-qam', 'a');
      git(env.paper, 'Ana', 'merge', '-q', '--no-edit', 'ben');
      await reread(page, 3);
      eq(events(env).map((x) => x.text).sort().join(), 'Ana again,From Ana,From Ben', 'all there');
    },

    async 'coauthors: notes in the text are listed and walked through; one moves to the comments'(env, page) {
      const src = MAIN.replace('\\begin{document}', '\\usepackage{todonotes}\n\\newcommand{\\carla}[1]{\\textcolor{red}{[Carla: #1]}}\n\\newcommand{\\new}[1]{\\textcolor{blue}{#1}}\n\\begin{document}')
        .replace('Other papers exist.', 'Other papers\\todo[author=Ana]{cite \\emph{two}} exist. \\new{Some are new.}\n% TODO: a table').replace('Final words', 'Final \\carla{which?} words');
      env.write('main.tex', src);
      await page.waitFor(`ORDER.some((s) => s.src.includes('which?'))`, 9000);
      await iAm(page, 'Ana');
      await page.eval(`openPanel('coauthors')`);
      await page.click(btn('Notes'));
      await waitPanel(page, '3 notes');
      eq(await page.eval(`CO.notes.map((n) => n.by + ':' + n.text).join('|')`), 'Ana:cite two|:a table|Carla:which?', 'what they say, and who');
      eq(await page.eval(`[...document.querySelectorAll('#panel-coauthors .co-card .co-head b')].map((b) => b.textContent).join('|')`), 'Note of Ana|% TODO|Note of Carla', 'whose note');
      await page.key('n', { alt: true });
      await page.key('N', { alt: true, shift: true });
      eq(await page.eval('CO.noteAt'), 2, 'next, then previous');
      await page.click(btn('Move to the comments', 2));
      await page.waitFor(`CO.threads.length === 1 && editedFiles().length === 1`);
      await page.save();
      eq(env.read('main.tex'), src.replace(' \\carla{which?}', ''), 'out of the text');
      eq(events(env)[0].text, 'Carla: which?', 'a comment');
      eq(await place(page), 'here: ', 'at its paragraph');
    },

    async 'coauthors: a command for notes says whose it is: \\todoada is a note of Ada, one named by a colour is nobody\'s'(env, page) {
      env.write('main.tex', MAIN.replace('\\begin{document}', '\\usepackage{todonotes}\n\\newcommand{\\todoada}[1]{\\todo[color=red]{#1}}\n\\newcommand{\\mynote}[1]{\\todo{#1}}\n\\newcommand{\\red}[1]{\\todo{#1}}\n\\begin{document}')
        .replace('Final words', 'Final \\todoada{one} \\mynote{two} \\red{three} words'));
      await page.waitFor(`ORDER.some((s) => s.src.includes('three'))`, 9000);
      await page.eval(`CO.show('notes')`);
      await waitPanel(page, '3 notes');
      eq(await page.eval(`[...document.querySelectorAll('#panel-coauthors .co-card .co-head b')].map((b) => b.textContent).join('|')`), 'Note of Ada|\\mynote|\\red');
    },

    async 'coauthors: while suggesting no file is called edited; the old and the new word do not touch'(env, page) {
      await iAm(page, 'Ana');
      await page.eval(`ACTION_DEFS.find((d) => d[0] === 'suggesting')[4]()`);
      await page.waitFor(`CO.suggesting`);
      await page.select('Final'); await page.type('Last');
      await page.waitFor(`$('#dirty').textContent`, 4000, 'the state');
      eq(await page.eval(`$('#dirty').textContent + '|' + $('#save').textContent`), 'not suggested yet|Suggest');
      await page.save();
      await reread(page, 1);
      await page.waitFor(`$('#save').textContent === 'Saved' && !$('#dirty').textContent`, 4000, 'nothing left');
      await page.eval(`CO.show('comments')`);
      await waitPanel(page, 'Last');
      const gap = await page.eval(`[...document.querySelectorAll('.co-diff .d-del')].map((d) => d.nextElementSibling.getBoundingClientRect().left - d.getBoundingClientRect().right)`);
      eq(gap.length > 0 && gap.every((g) => g > 1.5), true, 'a space between them: ' + gap);
      untouched(env, 'main.tex');
      await page.eval(`$('#co-bar button').click()`); await page.waitFor(`!CO.suggesting`);
      await page.select('Final', 'end'); await page.type('ly');
      await page.waitFor(`$('#dirty').textContent`, 4000);
      eq(await page.eval(`$('#dirty').textContent + '|' + $('#save').textContent`), '1 file edited|Save', 'as always when editing');
    },

    async 'coauthors: the server writes only what is an event, with the token, in the open paper'(env, page) {
      await ready(page);
      const post = (body, token = 'TOKEN') => page.eval(`fetch('/api/coauthors/add', { method: 'POST', headers: { 'X-Token': ${token} }, body: JSON.stringify(${JSON.stringify(body)}) }).then((r) => r.status)`);
      const paper = await page.eval('CO.paper'), c = { do: 'comment', text: 'x', at: { file: 'main.tex' } };
      eq(await post({ paper, events: [c] }, '"no"'), 403, 'without the token');
      eq(await post({ paper, events: [{ do: 'format-disk' }] }), 400, 'an unknown event');
      eq(await post({ paper, events: [{ ...c, text: ' ' }] }), 400, 'an empty comment');
      eq(await post({ paper: '/other/main.tex', events: [c] }), 409, 'another paper');
      eq(fs.existsSync(path.join(env.paper, 'comments.jsonl')), false, 'nothing written');
      fs.symlinkSync(path.join(env.dir, 'outside'), path.join(env.paper, 'comments.jsonl'));
      eq(await post({ paper, events: [c] }), 400, 'a link out of the folder');
      eq(fs.existsSync(path.join(env.dir, 'outside')), false, 'nothing outside');
    },
  };
};
