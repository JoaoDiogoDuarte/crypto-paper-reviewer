// Tests of static/features/since.js and mathdiff.js: what changed since you last
// read, answering a co-author, marking read, changes inside formulas.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
module.exports = ({ eq, has, hasNot, sleep, untouched, MAIN }) => {
  const events = (env) => (fs.existsSync(path.join(env.paper, 'comments.jsonl')) ? env.read('comments.jsonl').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const git = (dir, who, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org', GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org' } }).trim();
  const FIRST = MAIN.replace('Final words', '\\begin{equation}\n\\mathsf{Adv}\\le \\frac{s^2}{2^n}+q\n\\end{equation}\n\nFinal words');
  const repo = async (env, page) => {
    env.write('main.tex', FIRST);
    git(env.paper, 'Ana Ribeiro', 'init', '-q', '-b', 'main');
    git(env.paper, 'Ana Ribeiro', 'config', 'user.name', 'Ana Ribeiro');
    git(env.paper, 'Ana Ribeiro', 'config', 'user.email', 'ana@example.org');
    git(env.paper, 'Ana Ribeiro', 'add', '-A');
    git(env.paper, 'Ana Ribeiro', 'commit', '-qm', 'First version');
    await page.waitFor(`ORDER.some((s) => s.src.includes('frac{s^2}'))`, 9000, 'the paper to be read again');
    await page.eval(`(async () => { CO.me = await (await fetch('/api/coauthors/me', { method: 'POST', headers: { 'X-Token': TOKEN }, body: '{}' })).json(); })()`);
  };
  // a commit of a co-author, as a pull brings it
  const change = (env, who, from, to, ...msg) => { const was = env.read('main.tex'); if (!was.includes(from)) throw new Error('not in the file: ' + from); env.write('main.tex', was.replace(from, () => to)); git(env.paper, who, 'commit', '-qam', msg[0], ...msg.slice(1).flatMap((m) => ['-m', m])); };
  const seen = (page, text) => page.waitFor(`ORDER.some((s) => s.src.includes(${JSON.stringify(text)}))`, 9000, 'the page to show ' + text);
  const text = (page) => page.eval(`$('#panel-coauthors .co-body').innerText`);
  const waitText = (page, t) => page.waitFor(`$('#panel-coauthors .co-body') && $('#panel-coauthors .co-body').innerText.includes(${JSON.stringify(t)})`, 9000, 'the panel to show ' + t).catch(async (e) => { throw new Error(e.message + '; it shows: ' + (await text(page)).slice(0, 300) + ' | ' + await page.eval(`JSON.stringify([CO.since.ref, CO.since.head, CO.since.busy, CO.since.all.map((x) => [x.place, x.by]), CO.since.mine, DIFF.on])`)); });
  const key = (page, k) => page.eval(`$('#panel-coauthors .since-card [data-k="${k}"]').click()`);
  const card = (page, sel = '') => page.eval(`(() => { const c = $('#panel-coauthors .since-card ${sel}'); return c ? c.innerText : ''; })()`);
  const read = async (page) => { await page.command('since'); await waitText(page, 'You have not marked'); await page.click(`js:$('#panel-coauthors [data-k="mark"]')`); await waitText(page, 'Nothing changed since you last read'); };
  const two = async (env, page) => {
    await repo(env, page);
    await read(page);
    await page.eval('closePanel()');
    change(env, 'Tom Weiss', 'Other papers exist.', 'Many papers exist.', 'Related work: many');
    change(env, 'Mina Okafor', '\\frac{s^2}{2^n}', '\\frac{qs}{2^n}', 'Count pairs of queries', 'Blocks of one query never collide.\nSo q times s is enough.', 'Signed-off-by: M <m@example.org>');
    await seen(page, 'frac{qs}'); await seen(page, 'Many papers');
  };

  return {
    async 'since: the changes of co-authors one by one with their reason, F8, and Esc back to the cursor'(env, page) {
      await two(env, page);
      await page.select('second paragraph', 'end');
      const at = await page.eval(`caretSeg().src`);
      await page.command('since');
      await waitText(page, 'Change 1 of 2');
      has(await card(page), 'Tom Weiss'); has(await card(page), 'Related work: many');
      await page.waitFor(`document.activeElement.classList.contains('since-card')`, 4000, 'the focus on the card');
      await page.key('F8');
      await waitText(page, 'Change 2 of 2');
      const c = await card(page);
      has(c, 'Mina Okafor'); has(c, 'Count pairs of queries'); has(c, 'Blocks of one query never collide. So q times s is enough.');
      hasNot(c, 'Signed-off', 'lines for programs are left out');
      eq(await page.eval(`$('#doc .diff-current .d-del').textContent.includes('s') && $('#doc .diff-current .d-ins').textContent.includes('q')`), true, 'the formula is marked inside');
      eq(await page.eval(`$('#doc .diff-current').querySelectorAll('.katex-html .mfrac').length`), 1, 'one fraction, not two');
      eq(await page.eval(`getComputedStyle($('#diffbar')).display`), 'none', 'one set of buttons');
      await page.key('F8', { shift: true });
      await waitText(page, 'Change 1 of 2');
      await page.key('Escape');
      await page.waitFor(`!PANELS.shown && !DIFF.on`, 4000, 'the view to close');
      eq(await page.eval(`caretSeg().src`), at, 'the cursor is where it was');
      await page.type('Z');
      await page.save();
      eq(env.read('main.tex').replace('Z', ''), FIRST.replace('Other papers', 'Many papers').replace('\\frac{s^2}', '\\frac{qs}'), 'only the letter typed is new');
    },

    async 'since: Reply to Mina opens in the card, Ctrl+Enter posts it at the change, with the commit'(env, page) {
      await two(env, page);
      await page.command('since');
      await waitText(page, 'Change 1 of 2');
      await page.key('F8');
      await waitText(page, 'Change 2 of 2');
      has(await card(page, '.co-acts'), 'Reply to Mina');
      await page.key('Enter');
      await page.waitFor(`document.activeElement.tagName === 'TEXTAREA'`, 3000, 'the field');
      await page.type('Does this hold for q = 1?');
      await page.key('Enter', { ctrl: true });
      await page.waitFor(`$('#panel-coauthors .since-card .co-reply')`, 4000, 'the reply in the card');
      const e = events(env);
      eq(e.length, 1, 'one comment');
      eq([e[0].do, e[0].text, e[0].at.why, e[0].at.file].join('|'), 'comment|Does this hold for q = 1?|Count pairs of queries|main.tex');
      eq(e[0].at.commit, git(env.paper, 'Ana Ribeiro', 'rev-parse', 'HEAD'), 'the commit it answers');
      untouched(env, 'sections/body.tex');
      await page.waitFor(`document.activeElement.classList.contains('since-card')`, 3000, 'the focus on the card again');
      await page.eval(`CO.show('comments')`);
      await waitText(page, 'On the change');
      eq(await page.eval(`DIFF.on`), false, 'the comparison went with its view');
      eq(await page.eval(`CO.places.get(CO.threads[0].id).state`), 'here', 'it stands at the formula');
    },

    async 'since: Mark read takes one change away, the last one moves the mark, and Not yet brings all back'(env, page) {
      await two(env, page);
      await page.command('since');
      await waitText(page, 'Change 1 of 2');
      await key(page, 'read');
      await waitText(page, 'Change 1 of 1');
      has(await card(page), 'Mina Okafor'); has(await text(page), '1 marked read');
      await page.key('Escape');
      await page.waitFor(`!DIFF.on`);
      await page.command('since');
      await waitText(page, 'Change 1 of 1');
      has(await card(page), 'Mina Okafor', 'it is still read');
      await key(page, 'read');
      await waitText(page, 'You have read everything');
      eq(await page.eval(`CO.since.mark.commit`), git(env.paper, 'Ana Ribeiro', 'rev-parse', 'HEAD'), 'read up to the last commit');
      await page.click(`js:$('#panel-coauthors [data-k="unread"]')`);
      await waitText(page, 'Change 1 of 1');
      has(await text(page), '1 marked read', 'as before');
      untouched(env, 'sections/body.tex');
    },

    async 'since: a changed table is told by its cells, and what they change shows the same'(env, page) {
      const tab = (n) => `\\begin{table}\n\\caption{The sizes.}\\label{tab:s}\n\\begin{tabular}{lr}\nScheme & Bytes \\\\\n\\hline\nOurs & ${n} \\\\\nTheirs & 40 \\\\\n\\end{tabular}\n\\end{table}\n\n`;
      env.write('main.tex', MAIN.replace('Final words', () => tab(118) + 'Final words'));
      git(env.paper, 'Ana Ribeiro', 'init', '-q', '-b', 'main');
      git(env.paper, 'Ana Ribeiro', 'config', 'user.name', 'Ana Ribeiro');
      git(env.paper, 'Ana Ribeiro', 'config', 'user.email', 'ana@example.org');
      git(env.paper, 'Ana Ribeiro', 'add', '-A');
      git(env.paper, 'Ana Ribeiro', 'commit', '-qm', 'First version');
      await seen(page, 'Ours & 118');
      await read(page);
      await page.eval('closePanel()');
      change(env, 'Mina Okafor', 'Ours & 118', 'Ours & 120', 'Measured again');
      await seen(page, 'Ours & 120');
      await page.command('since');
      await waitText(page, 'Measured again');
      eq(await page.eval(`[...document.querySelectorAll('#panel-coauthors .since-card .since-cells > div')].map((d) => d.textContent).join('|')`), 'Ours, Bytes: 118 \u2192 120', 'the cell, by its row and column');
      eq(await page.eval(`CO.wordDiff(${JSON.stringify(tab(118))}, ${JSON.stringify(tab(120))}, 'table').textContent`), 'Ours, Bytes: 118 \u2192 120', 'the same in a suggestion and before getting it');
    },

    async 'since: a commit that comes while the list is open stays new, and changes of your own are not in it'(env, page) {
      await two(env, page);
      change(env, 'Ana Ribeiro', 'Final words', 'Last words', 'My own');
      await seen(page, 'Last words');
      await page.command('since');
      await waitText(page, 'Change 1 of 2');
      has(await text(page), '1 change of your own');
      change(env, 'Tom Weiss', 'second paragraph', 'later paragraph', 'Later');
      await waitText(page, 'There is a new commit');
      hasNot(await text(page), 'Later', 'not under the eyes');
      await page.click(`js:$('#panel-coauthors [data-k="mark"]')`);
      await seen(page, 'later paragraph');
      await waitText(page, 'later');
      has(await card(page), 'Tom Weiss'); has(await text(page), 'Change 1 of 1');
    },

    async 'since: the menu of the co-authors counts what is new; Ask the chat takes the change along; no Git says so'(env, page) {
      await page.command('since');
      await waitText(page, 'no Git commits');
      await page.eval('closePanel()');
      await two(env, page);
      await page.send('Page.reload'); await sleep(500);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length && typeof CO !== 'undefined' && $('#people') && !$('#people').hidden`, 9000, 'the co-authors in the header');
      await page.click('#people');
      await page.waitFor(`$('#people-since .people-n').textContent === '2 new'`, 4000, 'the count');
      await page.click('#people-since');
      await waitText(page, 'Change 1 of 2');
      await key(page, 'ask');
      await page.waitFor(`PANELS.shown === 'chat' && CHAT.context.length === 1`, 4000, 'the chat');
      const c = await page.eval(`CHAT.context[0].label + '\\n' + CHAT.context[0].text`);
      for (const x of ['Related work, change by Tom Weiss', 'Before:\nOther papers', 'Now:\nMany papers', 'Reason given by Tom Weiss: Related work: many']) has(c, x);
      eq(await page.eval(`DIFF.on`), false, 'the paper is as it was');
    },

    async 'since: signs that changed inside formulas are marked, and what is not alike is not'(env, page) {
      const d = (a, b) => page.eval(`(() => { const m = mathDiff(${JSON.stringify(a)}, ${JSON.stringify(b)}); return m && JSON.stringify(m.parts); })()`);
      eq(await d('$a\\le\\sigma^2/2^n$', '$a\\le q\\sigma/2^n$'), '[["\\\\sigma^2","q \\\\sigma"]]');
      eq(await d('$a+\\frac{q}{2^n}$', '$a+\\frac{q}{2^k}$'), '[["2^n","2^k"]]', 'inside a fraction');
      eq(await d('\\[\\begin{aligned}a&=b\\\\c&=d\\end{aligned}\\]', '\\[\\begin{aligned}a&=b\\\\c&=e\\end{aligned}\\]') !== undefined, true);
      eq(await d('\\begin{align}a&=b\\\\c&=d\\end{align}', '\\begin{align}a&=b\\\\c&=e\\end{align}'), '[["d","e"]]', 'in a row');
      eq(await d('$x$', '$y+z$'), null, 'nothing is left');
      eq(await d('$a+{b$', '$a+c$'), null, 'braces that do not match');
      eq(await d('$a+\\left(b+c\\right)$', '$a+\\left(b+d\\right)$'), '[["\\\\left(b+c\\\\right)","\\\\left(b+d\\\\right)"]]', 'brackets stay together');
    },
  };
};
