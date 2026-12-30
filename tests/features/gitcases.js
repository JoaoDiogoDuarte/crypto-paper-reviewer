// What co-authors do with Git beside the paper: files renamed, merged away or
// new on both sides, commits amended, a branch renamed, clocks that are wrong.
// The shared repository is a bare one in the folder of the test.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
module.exports = ({ eq, has, hasNot, MAIN }) => {
  const ANA = 'Ana Ribeiro', MINA = 'Mina Okafor', BODY = '\\section{Harvest}\nPlant the seed in spring.\n\nWater it twice a week.\n\nLeave it alone in winter.\n';
  const git = (dir, who, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org', GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org' } }).trim();
  const WITH = MAIN.replace('Final words', '\\input{body}\n\nFinal words');
  const shared = async (env, page) => {
    env.write('body.tex', BODY); env.write('main.tex', WITH);
    const remote = path.join(env.dir, 'remote.git'), mina = path.join(env.dir, 'mina'), me = (...a) => git(env.paper, ANA, ...a);
    me('init', '-q', '-b', 'main'); me('config', 'user.name', ANA); me('config', 'user.email', 'ana@example.org'); me('config', 'commit.gpgsign', 'false');
    me('add', '-A'); me('commit', '-qm', 'First version');
    git(env.dir, ANA, 'init', '-q', '--bare', '-b', 'main', remote);
    me('remote', 'add', 'origin', remote); me('push', '-qu', 'origin', 'main');
    git(env.dir, MINA, 'clone', '-q', remote, mina);
    await page.waitFor(`!!FILES['body.tex'] && $('#doc').textContent.includes('Water it twice')`, 9000, 'the file on the page');
    const her = (...a) => git(mina, MINA, ...a);
    return { remote, mina, me, her, put: (n, t) => fs.writeFileSync(path.join(mina, n), t), read: (n) => fs.readFileSync(path.join(mina, n), 'utf8'), push: (msg) => { her('add', '-A'); her('commit', '-qm', msg); her('push', '-q'); } };
  };
  const text = (page) => page.eval(`$('#panel-coauthors .co-body').innerText`);
  const waits = (page, t) => page.waitFor(`$('#panel-coauthors .co-body') && $('#panel-coauthors .co-body').innerText.includes(${JSON.stringify(t)}) && !CO.sent.busy`, 12000, 'the panel to show ' + t);
  const k = (key) => `js:[...document.querySelectorAll('#panel-coauthors [data-k]')].find((x) => x.dataset.k === ${JSON.stringify(key)})`;
  const open = async (page, t) => { await page.command('send'); await waits(page, 'Look for their changes'); await page.click(k('fetch')); await waits(page, t); };
  const type = async (page, word, more) => { await page.select(word, 'end'); await page.type(more); };
  const exists = (env, n) => fs.existsSync(path.join(env.paper, n));

  return {
    async 'git: a file they renamed takes the words I have not committed; one they put into another file too'(env, page) {
      const r = await shared(env, page);
      await type(page, 'twice a week', ' at dawn');
      r.her('mv', 'body.tex', 'harvest.tex'); r.put('main.tex', WITH.replace('{body}', '{harvest}')); r.push('Renamed');
      await open(page, 'Mina sent changes');
      await page.click(k('get')); await waits(page, 'You have the changes of');
      eq(env.read('harvest.tex'), BODY.replace('a week', 'a week at dawn'), 'my words in the renamed file');
      eq(exists(env, 'body.tex'), false); eq(env.read('main.tex'), WITH.replace('{body}', '{harvest}'));
      eq(r.me('status', '--porcelain', '--untracked-files=no').trim(), 'M harvest.tex', 'still mine to send');
      await page.waitFor(`$('#doc').textContent.includes('a week at dawn')`, 9000);
      r.put('main.tex', WITH.replace('\\input{body}', BODY.trim())); r.her('rm', '-q', 'harvest.tex'); r.push('One file');
      await open(page, 'Mina sent changes');
      await page.click(k('get')); await waits(page, 'You have the changes of');
      eq(env.read('main.tex'), WITH.replace('\\input{body}', BODY.trim().replace('a week', 'a week at dawn')), 'my words in main.tex');
      eq(exists(env, 'harvest.tex'), false);
    },

    async 'git: a file they took out, changed here: nothing happens before I choose; my file is kept'(env, page) {
      const r = await shared(env, page);
      await type(page, 'twice a week', ' at dawn');
      r.her('rm', '-q', 'body.tex'); r.put('main.tex', WITH.replace('\\input{body}\n\n', '')); r.push('Without the harvest');
      await open(page, 'Mina sent changes');
      await page.click(k('get')); await waits(page, 'has no clear place');
      eq(env.read('main.tex'), WITH); eq(env.read('body.tex'), BODY.replace('a week', 'a week at dawn'));
      await page.click(k('aside')); await waits(page, 'You have the changes of');
      eq(env.read('main.tex'), WITH.replace('\\input{body}\n\n', '')); eq(env.read('body.tex'), BODY.replace('a week', 'a week at dawn'), 'kept');
    },

    async 'git: a new file of the same name on both sides: mine is kept beside theirs'(env, page) {
      const r = await shared(env, page);
      env.write('figs.tex', 'My figures.\n'); r.put('figs.tex', 'Her figures.\n'); r.push('Figures');
      await open(page, 'Mina sent changes');
      await page.click(k('get')); await waits(page, 'both made a new file figs.tex');
      eq(env.read('figs.tex'), 'My figures.\n');
      await page.click(k('aside')); await waits(page, 'You have the changes of');
      eq(env.read('figs.tex'), 'Her figures.\n'); eq(env.read('figs-mine.tex'), 'My figures.\n');
    },

    async 'git: a history begun anew is taken over; where nothing is known of the old one, that is said in words'(env, page) {
      const r = await shared(env, page);
      await type(page, 'twice a week', ' at dawn');
      r.her('checkout', '-q', '--orphan', 'new'); r.her('commit', '-qm', 'Anew'); r.her('push', '-qf', 'origin', 'new:main');
      await open(page, 'Mina sent changes');
      await page.click(k('get')); await waits(page, 'You have the changes of');
      eq(r.me('log', '--format=%s'), 'Anew'); eq(env.read('body.tex'), BODY.replace('a week', 'a week at dawn'));
      r.me('config', 'core.logAllRefUpdates', 'false'); fs.rmSync(path.join(env.paper, '.git/logs/refs/remotes'), { recursive: true, force: true });
      r.her('checkout', '-q', '--orphan', 'third'); r.her('commit', '-qm', 'Third'); r.her('push', '-qf', 'origin', 'third:main');
      await open(page, 'Mina sent changes');
      await page.click(k('get')); await waits(page, 'was begun anew');
      hasNot(await text(page), 'fatal'); eq(env.read('body.tex'), BODY.replace('a week', 'a week at dawn'));
    },

    async 'git: a commit they amended is theirs: no question, their correction comes, my own commit and edits stay'(env, page) {
      const r = await shared(env, page);
      r.put('body.tex', BODY.replace('the seed', 'the red seed')); r.push('Red');
      await open(page, 'Mina sent changes');
      await page.click(k('get')); await waits(page, 'You have the changes of');
      env.write('main.tex', WITH.replace('Final words', 'Last words')); r.me('commit', '-qam', 'My own commit');
      await page.waitFor(`$('#doc').textContent.includes('Last words')`, 9000);
      await type(page, 'in winter', ' too');
      r.put('body.tex', BODY.replace('the seed', 'the blue seed')); r.her('commit', '-qa', '--amend', '-m', 'Blue'); r.her('push', '-qf');
      await open(page, 'Mina sent changes');
      await page.click(k('get')); await waits(page, 'You have the changes of');
      eq(env.read('body.tex'), BODY.replace('the seed', 'the blue seed').replace('in winter', 'in winter too'));
      has(env.read('main.tex'), 'Last words');
      eq(r.me('log', '--format=%s', '-3'), 'My own commit\nBlue\nFirst version', 'the commit they withdrew is gone');
    },

    async 'git: a branch renamed on the server: nothing is sent to the old one, one press goes over'(env, page) {
      const r = await shared(env, page);
      r.her('branch', '-m', 'final'); r.her('push', '-q', 'origin', 'final'); git(r.remote, MINA, 'symbolic-ref', 'HEAD', 'refs/heads/final'); r.her('push', '-q', 'origin', ':main');
      await type(page, 'twice a week', ' at dawn');
      await page.command('send'); await waits(page, 'Send to');
      await page.click(k('send')); await waits(page, 'on another branch: final');
      eq(git(r.remote, MINA, 'branch', '--format=%(refname:short)'), 'final', 'main was not made again');
      await page.click(k('send why')); await waits(page, 'Send to');
      await page.click(k('send')); await waits(page, 'Sent to');
      eq(git(r.remote, MINA, 'show', 'final:body.tex'), BODY.trim().replace('a week', 'a week at dawn')); eq(git(r.remote, MINA, 'branch', '--format=%(refname:short)'), 'final');
    },

    async 'git: a rebase begun in a terminal is called one that is under way'(env, page) {
      const r = await shared(env, page);
      env.write('body.tex', BODY.replace('the seed', 'my seed')); r.me('commit', '-qam', 'Mine');
      r.put('body.tex', BODY.replace('the seed', 'her seed')); r.push('Hers'); r.me('fetch', '-q');
      try { r.me('rebase', 'origin/main'); } catch (e) { /* the conflict it is about */ }
      await page.command('send'); await waits(page, 'A merge is under way');
      hasNot(await text(page), 'No branch is checked out');
    },

    async 'git: typing goes on while what both changed is put together: it is done, and no letter is lost'(env, page) {
      const r = await shared(env, page);
      r.put('body.tex', BODY.replace('the seed', 'her seed')); r.push('Hers');
      env.write('body.tex', BODY.replace('the seed', 'my seed'));
      await page.waitFor(`$('#doc').textContent.includes('Plant my seed')`, 9000);
      await open(page, 'Mina sent changes');
      await page.click(k('get')); await page.waitFor(`CO.view === 'settle' && !!document.querySelector('.settle-card')`, 12000);
      await type(page, 'twice a week', ' at dawn');
      // more is typed while the save before it runs
      await page.eval(`(() => { const f = window.fetch; window.fetch = async (u, o) => { const r = await f(u, o); if (String(u).includes('/api/save') && !window.typedOn) { window.typedOn = true; const s = ORDER.find((x) => x.src.includes('alone')); getSelection().collapse(s.edit, s.edit.childNodes.length); s.edit.focus(); document.execCommand('insertText', false, ' Yes.'); } return r; }; })()`);
      await page.click(`js:[...document.querySelectorAll('.settle-card [data-k]')].find((x) => x.dataset.k.startsWith('theirs '))`);
      await waits(page, 'You have the changes of');
      eq(await page.eval(`window.typedOn`), true);
      await page.key('s', { ctrl: true });
      await page.waitFor(`!editedFiles().length`, 9000);
      const got = env.read('body.tex');
      has(got, 'her seed'); has(got, 'a week at dawn'); has(got, 'Yes.');
    },

    async 'git: comments follow each other as they stand in the file, whatever the clocks say; NaN and a byte order mark cost no comment'(env, page) {
      const line = (id, by, t, o) => JSON.stringify({ id, t, by, ...o }) + '\n', at = { file: 'main.tex', kind: 'para', quote: '', from: 0, before: '', after: '', block: 'Final words' };
      env.write('comments.jsonl', '\ufeff' + line('c1', ANA, '2026-01-05T10:00:00Z', { do: 'comment', text: 'Why three?', at }) + line('x1', ANA, '2026-01-05T11:00:00Z', { do: 'resolve', re: 'c1' })
        + line('x2', MINA, '2025-01-05T10:00:00Z', { do: 'reopen', re: 'c1' }) + line('r1', MINA, '2025-01-05T10:00:01Z', { do: 'reply', re: 'c1', text: 'No, still wrong!' })
        + line('c2', MINA, '2031-01-05T10:00:00Z', { do: 'comment', text: 'From the future', at }) + '{"id":"n1","t":"2026-01-01T00:00:00Z","by":"x","do":"comment","n":NaN}\n{"id":"n2","t":"2026-01-01T00:00:00Z","by":"x","do":"comment","n":1e999}\n');
      await page.eval(`CO.reread(true)`);
      const said = () => page.eval(`CO.threads.map((t) => t.id + ' ' + t.state + ' ' + t.replies.length)`);
      eq((await said()).join(), 'c1 open 1,c2 open 0'); eq(await page.eval(`CO.bad`), 2);
      await page.eval(`CO.show('comments')`); await page.waitFor(`$('#panel-coauthors .co-body').innerText.includes('No, still wrong!')`, 9000);
      await page.click(`js:[...document.querySelectorAll('#panel-coauthors .co-card')].find((x) => x.innerText.includes('From the future'))`);
      await page.click(`js:[...[...document.querySelectorAll('#panel-coauthors .co-card')].find((x) => x.innerText.includes('From the future')).querySelectorAll('button')].find((x) => x.textContent === 'Resolve')`);
      await page.waitFor(`CO.threads[1].state === 'resolved'`, 6000, 'resolved, though the comment is from the future');
    },

    async 'git: a file read twice stands on the page twice, with the numbers of LaTeX, and is changed in one place'(env, page) {
      env.write('body.tex', BODY); env.write('main.tex', WITH.replace('Final words', 'Between the two.\n\n\\section{Later}\nFinal words\n\n\\input{body}'));
      await page.waitFor(`document.querySelectorAll('#doc .readagain').length === 1`, 9000);
      const count = (w) => page.eval(`$('#doc').innerText.split(${JSON.stringify(w)}).length - 1`);
      eq(await count('Water it twice'), 2);
      const heads = await page.eval(`[...document.querySelectorAll('#doc h2')].map((h) => h.textContent.replace(/\\s+/g, ' ').trim()).filter((t) => /Harvest|Later/.test(t))`), n = heads.map((h) => parseInt(h, 10));
      eq(heads.map((h) => h.replace(/^[\d. ]+/, '')).join(), 'Harvest,Later,Harvest'); eq([n[1] - n[0], n[2] - n[1]].join(), '1,1', 'numbers: ' + heads);
      await type(page, 'twice a week', ' at dawn');
      await page.waitFor(`$('#doc .readagain').textContent.includes('a week at dawn')`, 5000, 'the second follows');
      await page.key('s', { ctrl: true }); await page.waitFor(`!editedFiles().length`, 9000);
      eq(env.read('body.tex'), BODY.replace('a week', 'a week at dawn'));
    },
  };
};
