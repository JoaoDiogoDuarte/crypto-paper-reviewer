// Tests of features/bothsides.py and its cards in static/features/send.js: what
// Git cannot put together of my changes and a co-author's, beside two versions
// of a sentence, and a merge left half done, which is never sent.
'use strict';
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
module.exports = ({ eq, has, hasNot, MAIN }) => {
  const ANA = 'Ana Ribeiro', MINA = 'Mina Okafor';
  const git = (dir, who, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org', GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org' } }).trim();
  const fails = (f) => { try { f(); } catch (e) { return; } throw new Error('Git was to end in a conflict'); };
  const HARVEST = '\\section{Harvest of the seeds}\n\nThe harvest is counted once a year.\n\nEach basket is weighed twice.\n';
  const PAPER = MAIN.replace('Final words', () => `${HARVEST}\n\\section{Storage in the barn}\n\nThe barn is dry and cold.\n\n\\section{Transport to the town}\n\nThe cart leaves on Monday.\n\nFinal words`);
  const cut = PAPER.replace(HARVEST + '\n', '');
  const before = (what, text = HARVEST) => cut.replace(what, () => text + '\n' + what);
  // the paper with these files, a bare repository beside it, and Mina's clone
  const shared = (env, files = {}) => {
    const remote = path.join(env.dir, 'remote.git'), mina = path.join(env.dir, 'mina');
    for (const [n, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(env.paper, n)), { recursive: true }); fs.writeFileSync(path.join(env.paper, n), t); }
    git(env.paper, ANA, 'init', '-q', '-b', 'main');
    for (const [k, v] of [['user.name', ANA], ['user.email', 'ana@example.org'], ['commit.gpgsign', 'false']]) git(env.paper, ANA, 'config', k, v);
    git(env.paper, ANA, 'add', '-A'); git(env.paper, ANA, 'commit', '-qm', 'First version');
    git(env.dir, ANA, 'init', '-q', '--bare', '-b', 'main', remote);
    git(env.paper, ANA, 'remote', 'add', 'origin', remote); git(env.paper, ANA, 'push', '-qu', 'origin', 'main');
    git(env.dir, MINA, 'clone', '-q', remote, mina);
    return { remote, mina, sends: (files, msg) => {
      for (const [n, t] of Object.entries(files)) if (t === null) fs.unlinkSync(path.join(mina, n)); else fs.writeFileSync(path.join(mina, n), t);
      git(mina, MINA, 'add', '-A'); git(mina, MINA, 'commit', '-qm', msg); git(mina, MINA, 'push', '-q');
    } };
  };
  const bytes = (env, n) => fs.readFileSync(path.join(env.paper, n));
  const text = (page) => page.eval(`$('#panel-coauthors .co-body').innerText`);
  const waits = (page, t) => page.waitFor(`$('#panel-coauthors .co-body') && $('#panel-coauthors .co-body').innerText.includes(${JSON.stringify(t)}) && !CO.sent.busy`, 12000, 'the panel to show ' + t).catch(async (e) => { throw new Error(e.message + '\nit shows: ' + (await text(page)).slice(0, 700)); });
  const k = (key) => `js:[...document.querySelectorAll('#panel-coauthors [data-k]')].find((x) => x.dataset.k === ${JSON.stringify(key)})`;
  const state = (env) => git(env.paper, ANA, 'rev-parse', 'HEAD') + git(env.paper, ANA, 'status', '--porcelain') + git(env.paper, ANA, 'diff', 'HEAD', '--binary');
  // looked for and asked for: the question stands there, and nothing was changed
  const asks = async (env, page, says) => {
    await page.command('look'); await waits(page, 'Mina sent changes');
    const was = state(env);
    await page.click(k('get')); await waits(page, says);
    eq(state(env), was, 'nothing changed before the answer');
  };
  const sent = async (page) => { await page.click(k('send')); await page.waitFor(`!CO.sent.busy && CO.sent.state === 'sent'`, 12000, 'sent').catch(async (e) => { throw new Error(e.message + '\nit shows: ' + (await text(page)).slice(0, 700)); }); };
  const commit = (env, msg) => git(env.paper, ANA, 'commit', '-qam', msg);
  const PNG = (n) => Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), Buffer.from([0, 255, 13, 10, n])]);

  const out = {};
  for (const [how, begin] of [
    ['git stash pop', (env) => { git(env.paper, ANA, 'stash', '-q'); env.write('main.tex', MAIN.replace('Final words', 'Last words')); commit(env, 'Last'); fails(() => git(env.paper, ANA, 'stash', 'pop')); }],
    ['git revert', (env) => { commit(env, 'Closing'); env.write('main.tex', MAIN.replace('Final words', 'Last words')); commit(env, 'Last'); fails(() => git(env.paper, ANA, 'revert', '--no-edit', 'HEAD~1')); }],
    ['git pull --rebase --autostash', (env, r) => { r.sends({ 'main.tex': MAIN.replace('Final words', 'Last words') }, 'Last'); try { git(env.paper, ANA, 'pull', '-q', '--rebase', '--autostash'); } catch (e) { /* Git calls it a success */ } }],
    ['a commit with the signs in it', (env) => { env.write('main.tex', MAIN.replace('Final words', '<<<<<<< HEAD\nClosing words\n=======\nLast words\n>>>>>>> theirs\nFinal words')); commit(env, 'All'); }],
  ]) {
    out[`bothsides: a merge left half done is not sent, and the place is said: ${how}`] = async (env, page) => {
      const r = shared(env);
      env.write('main.tex', MAIN.replace('Final words', 'Closing words'));
      begin(env, r);
      has(env.read('main.tex'), '<<<<<<<');
      const was = git(r.remote, ANA, 'rev-parse', 'main'), line = env.read('main.tex').split('\n').findIndex((x) => x.startsWith('<<<<<<<')) + 1;
      await page.waitFor(`FILES['main.tex'].text.includes('<<<<<<<')`, 9000, 'the page has it');
      // what the page asks for is refused by the server too
      const d = await page.eval(`(async () => (await fetch('/api/coauthors/send', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ files: ['main.tex'], why: 'x' }) })).json())()`);
      eq(['signs', 'busy'].includes(d.state), true, 'refused: ' + d.state);
      eq(git(r.remote, ANA, 'rev-parse', 'main'), was, 'nothing was sent');
      await page.command('send');
      if (how === 'git revert') { await waits(page, 'A merge is under way'); return; }
      await waits(page, `main.tex, line ${line}`);
      eq(await page.eval(`!!document.querySelector('#panel-coauthors [data-k="send"]')`), false, 'no Send');
      if (how.startsWith('git pull')) return;
      // put in order and saved: it goes
      env.write('main.tex', MAIN.replace('Final words', 'Both words'));
      await page.waitFor(`FILES['main.tex'].text.includes('Both words')`, 9000);
      await page.command('send'); await waits(page, 'Send to');
      await sent(page);
      eq(git(r.remote, ANA, 'show', 'main:main.tex'), env.read('main.tex').trim());
    };
  }

  return Object.assign(out, {
    async 'bothsides: signs of a merge that the co-authors have too, as a paper on Git prints them, stop nothing'(env, page) {
      const r = shared(env, { 'main.tex': MAIN.replace('Final words', '\\begin{verbatim}\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n\\end{verbatim}\n\nFinal words') });
      env.write('main.tex', env.read('main.tex').replace('Final words', 'Last words'));
      await page.waitFor(`FILES['main.tex'].text.includes('Last words')`, 9000);
      await page.command('send'); await waits(page, 'Send to'); await sent(page);
      has(git(r.remote, ANA, 'show', 'main:main.tex'), 'Last words');
    },

    async 'bothsides: a section both moved is asked about, and stands once, where it was chosen; committed or only saved'(env, page) {
      const mine = before('\\section{Transport'), theirs = cut.replace('Final words', () => HARVEST.replace('twice', 'three times') + '\nFinal words');
      const r = shared(env, { 'main.tex': PAPER });
      await page.waitFor(`FILES['main.tex'].text.includes('Harvest')`, 9000);
      env.write('main.tex', mine.replace('once a year', 'every year'));
      await page.waitFor(`FILES['main.tex'].text.includes('every year')`, 9000);
      r.sends({ 'main.tex': theirs }, 'Harvest at the end');
      await asks(env, page, 'both moved');
      has(await text(page), 'Harvest of the seeds'); has(await text(page), 'Transport to the town');
      await page.click(k('ask theirs')); await waits(page, 'You have the changes of Mina');
      eq(env.read('main.tex'), theirs.replace('once a year', 'every year'), 'where she put it, with the words of both');
      await page.waitFor(`[...document.querySelectorAll('#doc h2, #doc h1, #doc h3')].filter((x) => x.textContent.includes('Harvest')).length === 1`, 8000, 'once on the page');
    },
    async 'bothsides: a section both moved, committed here: mine is kept, in the merge itself'(env, page) {
      const mine = before('\\section{Transport'), theirs = cut.replace('Final words', () => HARVEST + '\nFinal words').replace('dry and cold', 'dry and dark');
      const r = shared(env, { 'main.tex': PAPER });
      env.write('main.tex', mine); commit(env, 'Harvest before Transport');
      await page.waitFor(`FILES['main.tex'].text.indexOf('Harvest') > FILES['main.tex'].text.indexOf('Storage')`, 9000);
      r.sends({ 'main.tex': theirs }, 'Harvest at the end');
      await asks(env, page, 'both moved');
      await page.click(k('ask mine')); await waits(page, 'You have the changes of Mina');
      eq(env.read('main.tex'), mine.replace('dry and cold', 'dry and dark'));
      eq(git(env.paper, ANA, 'status', '--porcelain', '--untracked-files=no'), '', 'all in the merge');
      await sent(page);
      eq(git(r.remote, ANA, 'show', 'main:main.tex'), env.read('main.tex').trim());
    },
    async 'bothsides: an \\input line both moved is read once'(env, page) {
      const at = (what) => MAIN.replace('Final words', () => ['First of all.', 'Then the rest.', 'At last the end.'].flatMap((x, i) => (i === what ? ['\\input{sections/extra}', x] : [x])).join('\n\n') + '\n\nFinal words');
      const r = shared(env, { 'main.tex': at(0), 'sections/extra.tex': 'The body of the paper.\n' });
      env.write('main.tex', at(1)); commit(env, 'Body later');
      await page.waitFor(`FILES['main.tex'].text.indexOf('First of all') < FILES['main.tex'].text.indexOf('sections/extra')`, 9000);
      r.sends({ 'main.tex': at(2) }, 'Body last');
      await asks(env, page, 'both moved');
      await page.click(k('ask theirs')); await waits(page, 'You have the changes of Mina');
      eq(env.read('main.tex'), at(2));
    },
    async 'bothsides: a passage only one moved, and new words of both, ask nothing'(env, page) {
      const r = shared(env, { 'main.tex': PAPER });
      env.write('main.tex', PAPER.replace('once a year', 'every year')); commit(env, 'Year');
      await page.waitFor(`FILES['main.tex'].text.includes('every year')`, 9000);
      r.sends({ 'main.tex': PAPER.replace('leaves on Monday', 'leaves on Friday') }, 'Friday');
      await page.command('look'); await waits(page, 'Mina sent changes'); await page.click(k('get'));
      await waits(page, 'You have the changes of Mina');
      eq(env.read('main.tex'), PAPER.replace('once a year', 'every year').replace('leaves on Monday', 'leaves on Friday'));
    },

    async 'bothsides: a file they put into another one, with my commits in it: my words are carried there'(env, page) {
      const body = 'The seeds are red.\n\nThe seeds are small.\n', main = MAIN.replace('Final words', () => '\\input{sections/extra}\n\nFinal words');
      const r = shared(env, { 'main.tex': main, 'sections/extra.tex': body });
      env.write('sections/extra.tex', body.replace('small', 'tiny')); commit(env, 'Tiny');
      await page.waitFor(`FILES['sections/extra.tex'] && FILES['sections/extra.tex'].text.includes('tiny')`, 9000);
      r.sends({ 'main.tex': main.replace('\\input{sections/extra}\n', () => body), 'sections/extra.tex': null }, 'One file');
      await page.command('look'); await waits(page, 'Mina sent changes'); await page.click(k('get'));
      await waits(page, 'You have the changes of Mina');
      eq(env.read('main.tex'), main.replace('\\input{sections/extra}\n', () => body.replace('small', 'tiny')));
      eq(fs.existsSync(path.join(env.paper, 'sections/extra.tex')), false, 'gone, as she wanted');
      await sent(page);
      has(git(r.remote, ANA, 'show', 'main:main.tex'), 'tiny');
    },
    async 'bothsides: a file they took out and I changed: kept, or taken out here too'(env, page) {
      const r = shared(env, { 'one.tex': 'The first part.\n', 'two.tex': 'The second part.\n', 'main.tex': MAIN.replace('Final words', () => '\\input{one}\n\n\\input{two}\n\nFinal words') });
      env.write('one.tex', 'The very first part.\n'); env.write('two.tex', 'The very second part.\n'); commit(env, 'Very');
      await page.waitFor(`FILES['two.tex'] && FILES['two.tex'].text.includes('very')`, 9000);
      r.sends({ 'one.tex': null, 'two.tex': null, 'main.tex': MAIN }, 'Shorter');
      await asks(env, page, 'Mina took out one.tex, and you changed it.');
      await page.click(k('ask mine')); await waits(page, 'Mina took out two.tex');
      await page.click(k('ask theirs')); await waits(page, 'You have the changes of Mina');
      eq(env.read('one.tex'), 'The very first part.\n'); eq(fs.existsSync(path.join(env.paper, 'two.tex')), false); eq(env.read('main.tex'), MAIN);
      await sent(page);
      eq(git(r.remote, ANA, 'ls-tree', '--name-only', 'main', 'one.tex', 'two.tex'), 'one.tex');
    },
    async 'bothsides: comments.jsonl taken out by a co-author while I have a new comment: it stays, and goes again'(env, page) {
      const line = (id, text) => JSON.stringify({ id, do: 'comment', t: 1700000000, by: ANA, at: { file: 'main.tex', quote: 'Final words' }, text }) + '\n';
      const r = shared(env, { 'comments.jsonl': line('aaaaaaaa', 'First note') });
      r.sends({ 'comments.jsonl': null, 'main.tex': MAIN.replace('Other papers', 'Many papers') }, 'Tidy up');
      env.write('comments.jsonl', line('aaaaaaaa', 'First note') + line('bbbbbbbb', 'Second note'));
      await page.command('look'); await waits(page, 'Mina sent changes'); await page.click(k('get'));
      await waits(page, 'You have the changes of Mina');
      has(env.read('comments.jsonl'), 'First note'); has(env.read('comments.jsonl'), 'Second note'); has(env.read('main.tex'), 'Many papers');
      await sent(page);
      has(git(r.remote, ANA, 'show', 'main:comments.jsonl'), 'Second note');
    },

    async 'bothsides: a picture both changed, committed or not: shown, one is taken, and every byte of it is right'(env, page) {
      for (const committed of [false, true]) {
        const n = committed ? 10 : 0, r = committed ? env.shared : (env.shared = shared(env, { 'plot.png': PNG(1), 'main.tex': MAIN }));
        env.write('plot.png', PNG(n + 2));
        if (committed) commit(env, 'My plot');
        r.sends({ 'plot.png': PNG(n + 3), 'main.tex': MAIN.replace('Other papers', committed ? 'Few papers' : 'Many papers') }, 'New plot');
        await asks(env, page, 'both changed plot.png');
        eq(await page.eval(`document.querySelectorAll('.send-pictures img').length + '|' + [...document.querySelectorAll('.send-pictures img')].every((i) => i.complete && i.naturalWidth > 0)`), '2|true', 'both are seen');
        await page.click(k(committed ? 'ask mine' : 'ask theirs')); await waits(page, 'You have the changes of Mina');
        eq(bytes(env, 'plot.png').equals(PNG(n + (committed ? 2 : 3))), true, 'the one chosen');
        has(env.read('main.tex'), committed ? 'Few papers' : 'Many papers');
        if (!committed) { eq(bytes(env, 'plot-mine.png').equals(PNG(2)), true, 'mine beside it'); has(await text(page), 'plot-mine.png'); eq(git(env.paper, ANA, 'status', '--porcelain', '--untracked-files=no'), ''); } else {
          await sent(page);
          eq(execFileSync('git', ['show', 'main:plot.png'], { cwd: r.remote }).equals(PNG(12)), true, 'sent whole');
          git(r.mina, MINA, 'pull', '-q');
        }
      }
    },

    async 'bothsides: what a co-author took back is not sent again unasked: taken out here too, my own words stay'(env, page) {
      for (const how of ['saved', 'committed', 'the same sentence']) {
        const r = how === 'saved' ? (env.shared = shared(env)) : env.shared;
        if (how !== 'saved') git(r.mina, MINA, 'pull', '-q');
        const first = git(r.mina, MINA, 'rev-parse', 'HEAD'), was = fs.readFileSync(path.join(r.mina, 'main.tex'), 'utf8');
        r.sends({ 'main.tex': was.replace('Final words', 'We thank Zoe.\n\nFinal words') }, 'oops ' + how);
        await page.command('look'); await waits(page, 'Mina sent changes'); await page.click(k('get')); await waits(page, 'You have the changes of Mina');
        const mine = how === 'the same sentence' ? ['We thank Zoe.', 'We thank Zoe and Tom.'] : [/Other( \w+)? papers/, 'Other ' + how + ' papers'];
        env.write('main.tex', env.read('main.tex').replace(...mine));
        await page.waitFor(`FILES['main.tex'].text.includes(${JSON.stringify(mine[1])})`, 9000);
        if (how !== 'saved') commit(env, 'Mine ' + how);
        git(r.mina, MINA, 'reset', '-q', '--hard', first); git(r.mina, MINA, 'push', '-qf');
        await page.command('look'); await waits(page, '1 commit was taken back'); has(await text(page), 'oops ' + how);
        eq(await page.eval(`!!document.querySelector('#panel-coauthors [data-k="send"]')`), false, 'no Send before it is decided');
        await page.click(k('withdrawn out'));
        if (how === 'the same sentence') { await page.waitFor(`document.activeElement.classList.contains('settle-card')`, 9000, 'both versions'); await page.key('k'); }
        await waits(page, 'Send to');
        eq(env.read('main.tex'), how === 'the same sentence' ? was.replace('Final words', 'We thank Zoe and Tom.\n\nFinal words') : was.replace(...mine), how);
        await sent(page);
        hasNot(git(r.remote, ANA, 'log', '--format=%s', 'main'), 'oops ' + how, 'nor in its history: ' + how);
      }
    },
    async 'bothsides: what a co-author took back is refused by the server too, and goes again when I say so'(env, page) {
      const r = shared(env), first = git(r.mina, MINA, 'rev-parse', 'HEAD');
      r.sends({ 'main.tex': MAIN.replace('Final words', 'We thank Zoe.\n\nFinal words') }, 'Thanks');
      await page.command('look'); await waits(page, 'Mina sent changes'); await page.click(k('get')); await waits(page, 'You have the changes of Mina');
      env.write('main.tex', env.read('main.tex').replace('Other papers', 'Many papers'));
      await page.waitFor(`FILES['main.tex'].text.includes('Many papers')`, 9000);
      await page.command('send'); await waits(page, 'Send to');
      git(r.mina, MINA, 'reset', '-q', '--hard', first); git(r.mina, MINA, 'push', '-qf');
      await page.click(k('send')); await waits(page, '1 commit was taken back');       // the card was drawn before
      eq(git(r.remote, ANA, 'rev-parse', 'main'), first, 'not sent');
      await page.click(k('withdrawn keep')); await waits(page, 'Send to'); await sent(page);
      has(git(r.remote, ANA, 'show', 'main:main.tex'), 'We thank Zoe.'); has(git(r.remote, ANA, 'show', 'main:main.tex'), 'Many papers');
    },
    async 'bothsides: Git refuses the commit at the end: every file is as it was, also those that have nothing to do with it'(env, page) {
      const r = shared(env, { 'other.tex': 'One.\n' }), first = git(r.mina, MINA, 'rev-parse', 'HEAD');
      r.sends({ 'main.tex': MAIN.replace('Final words', 'We thank Zoe.\n\nFinal words') }, 'oops');
      git(env.paper, ANA, 'pull', '-q');
      env.write('main.tex', env.read('main.tex').replace('We thank Zoe.', 'We thank Zoe and Tom.')); commit(env, 'Tom');
      env.write('other.tex', 'One and two.\n');
      git(r.mina, MINA, 'reset', '-q', '--hard', first); git(r.mina, MINA, 'push', '-qf');
      const hook = path.join(env.paper, '.git/hooks/pre-commit'); fs.mkdirSync(path.dirname(hook), { recursive: true }); fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      await page.waitFor(`FILES['main.tex'].text.includes('Zoe and Tom')`, 9000);
      await page.command('look'); await waits(page, '1 commit was taken back');
      const was = state(env);
      await page.click(k('withdrawn out')); await page.waitFor(`document.activeElement.classList.contains('settle-card')`, 9000, 'both versions'); await page.key('t');
      await waits(page, 'Git could not put their changes in');
      eq(state(env), was, 'as before'); eq(env.read('other.tex'), 'One and two.\n');
      fs.unlinkSync(hook); await page.click(k('withdrawn out')); await page.waitFor(`document.activeElement.classList.contains('settle-card')`, 9000, 'both versions again'); await page.key('t'); await waits(page, 'Send to');
      eq(env.read('main.tex'), MAIN, 'theirs'); eq(env.read('other.tex'), 'One and two.\n'); hasNot(git(env.paper, ANA, 'log', '--format=%s'), 'oops');
    },
  });
};
