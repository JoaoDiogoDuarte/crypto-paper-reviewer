// Tests of static/features/send.js and features/send.py: sending the paper to the
// co-authors with a reason, getting theirs first, and what can stop a send.
// The shared repository is a bare one in the folder of the test.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
module.exports = ({ eq, has, hasNot, untouched, MAIN }) => {
  const git = (dir, who, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org', GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org' } }).trim();
  const ANA = 'Ana Ribeiro', MINA = 'Mina Okafor';
  const me = (env) => { git(env.paper, ANA, 'config', 'user.name', ANA); git(env.paper, ANA, 'config', 'user.email', 'ana@example.org'); git(env.paper, ANA, 'config', 'commit.gpgsign', 'false'); };
  // the paper, a bare repository beside it, and Mina's clone
  const shared = (env) => {
    const remote = path.join(env.dir, 'remote.git'), mina = path.join(env.dir, 'mina');
    git(env.paper, ANA, 'init', '-q', '-b', 'main'); me(env);
    git(env.paper, ANA, 'add', '-A'); git(env.paper, ANA, 'commit', '-qm', 'First version');
    git(env.dir, ANA, 'init', '-q', '--bare', '-b', 'main', remote);
    git(env.paper, ANA, 'remote', 'add', 'origin', remote); git(env.paper, ANA, 'push', '-qu', 'origin', 'main');
    git(env.dir, MINA, 'clone', '-q', remote, mina);
    return { remote, mina, sends: (from, to, msg) => { const f = path.join(mina, 'main.tex'), was = fs.readFileSync(f, 'utf8'); if (!was.includes(from)) throw new Error('not there: ' + from); fs.writeFileSync(f, was.replace(from, () => to)); git(mina, MINA, 'commit', '-qam', msg); git(mina, MINA, 'push', '-q'); } };
  };
  const text = (page) => page.eval(`$('#panel-coauthors .co-body').innerText`);
  const waits = (page, t) => page.waitFor(`$('#panel-coauthors .co-body') && $('#panel-coauthors .co-body').innerText.includes(${JSON.stringify(t)}) && !CO.sent.busy`, 12000, 'the panel to show ' + t).catch(async (e) => { throw new Error(e.message + '\nit shows: ' + (await text(page)).slice(0, 600)); });
  const k = (key) => `js:[...document.querySelectorAll('#panel-coauthors [data-k]')].find((x) => x.dataset.k === ${JSON.stringify(key)})`;
  const open = async (page, t) => { await page.command('send'); await waits(page, t); };
  const why = async (page, words) => { await page.click(k('send why')); await page.type(words); };
  const type = async (page, word, more) => { await page.select(word, 'end'); await page.type(more); };
  const inRemote = (r, file = 'main.tex') => git(r.remote, ANA, 'show', 'main:' + file);
  const local = (env) => env.read('main.tex') + git(env.paper, ANA, 'rev-parse', 'HEAD') + git(env.paper, ANA, 'status', '--porcelain');

  return {
    async 'send: the edits are saved, committed with the reason and pushed, by keyboard'(env, page) {
      const r = shared(env);
      await type(page, 'Final words', ' of the paper');
      await open(page, 'Send to');
      has(await text(page), 'Why (they see this)');
      hasNot(await text(page), 'remote.git', 'no address is shown');
      eq(await page.eval(`$('#panel-coauthors [data-k="send"]').textContent`), 'Save and send');
      untouched(env, 'main.tex');
      await page.waitFor(`document.activeElement.id === 'send-why'`, 4000, 'the focus in the field');
      await page.type('Say which words. '); await page.key('Enter'); await page.key('Enter'); await page.type('The end was abrupt.');
      await page.key('Enter', { ctrl: true });
      await waits(page, 'Sent to');
      eq(env.read('main.tex'), MAIN.replace('Final words', 'Final words of the paper'), 'saved');
      eq(inRemote(r), env.read('main.tex').trim(), 'the others have it');
      eq(git(r.remote, ANA, 'log', '-1', '--format=%an|%s|%b', 'main'), `${ANA}|Say which words.|The end was abrupt.`, 'the reason');
      eq(git(env.paper, ANA, 'status', '--porcelain', '--untracked-files=no'), '', 'nothing left');
      await open(page, 'Nothing to send.');
    },

    async 'send: only the files ticked go; a new file the paper reads is offered, another is not ticked; what is staged stays'(env, page) {
      env.write('part.tex', 'A part.\n');
      const r = shared(env);
      env.write('part.tex', 'A longer part.\n'); env.write('extra.tex', 'New text.\n'); env.write('old-notes.tex', 'Private.\n'); env.write('secret.txt', 'x\n');
      env.write('main.tex', MAIN.replace('Final words', '\\input{extra}\n\nFinal words'));
      git(env.paper, ANA, 'add', 'part.tex');
      await page.waitFor(`!!FILES['extra.tex']`, 9000, 'the new file on the page');
      await open(page, 'extra.tex (new)');
      has(await text(page), '1 new file the paper does not read'); hasNot(await text(page), 'secret.txt');
      eq(await page.eval(`$('#panel-coauthors [data-k="take old-notes.tex"]').checked`), false, 'not ticked');
      await page.click(k('take part.tex'));
      await page.click(k('send'));
      await waits(page, 'Send to');
      await page.waitFor(`!CO.sent.busy && CO.sent.state === 'sent'`, 9000);
      eq(git(r.remote, ANA, 'show', '--name-only', '--format=', 'main'), 'extra.tex\nmain.tex', 'these alone');
      eq(git(env.paper, ANA, 'diff', '--cached', '--name-only'), 'part.tex', 'still staged');
      has(git(r.remote, ANA, 'log', '-1', '--format=%s', 'main'), 'Changes to ', 'words of its own without a reason');
      eq(env.read('part.tex'), 'A longer part.\n');
    },

    async 'send: a co-author was quicker: nothing is committed, get them, then send; the reason stays'(env, page) {
      const r = shared(env);
      r.sends('Other papers', 'Many papers', 'Related work: many');
      env.write('main.tex', MAIN.replace('Final words', 'Last words'));
      await page.waitFor(`ORDER.some((s) => s.src.startsWith('Last words'))`, 9000);
      const before = local(env);
      await open(page, 'Send to');
      await why(page, 'Shorter end');
      await page.key('Enter', { ctrl: true });
      await waits(page, 'Mina sent changes first.');
      has(await text(page), 'Related work: many');
      eq(local(env), before, 'nothing was committed or changed');
      await page.click(k('incoming'));
      await waits(page, 'main.tex');
      eq(await page.eval(`(() => { const c = $('#panel-coauthors .co-card:not(.send-card)'); return c.querySelector('b').textContent + '|' + c.querySelector('.d-del').textContent + '|' + c.querySelector('.d-ins').textContent; })()`), 'Mina Okafor|Other|Many', 'who changes what');
      await page.click(k('get'));
      await waits(page, 'Why (they see this)');
      const both = MAIN.replace('Final words', 'Last words').replace('Other papers', 'Many papers');
      eq(env.read('main.tex'), both, 'both changes');
      await page.waitFor(`ORDER.some((s) => s.src.startsWith('Many papers'))`, 6000, 'the page follows');
      eq(await page.eval(`$('#send-why').value`), 'Shorter end', 'the reason is still there');
      await page.click(k('send'));
      await waits(page, 'Sent to');
      eq(inRemote(r), both.trim(), 'sent');
      eq(git(r.remote, ANA, 'log', '--format=%s', 'main'), 'Shorter end\nRelated work: many\nFirst version', 'after hers, nothing forced');
    },

    async 'send: their changes are looked for and got, and then read one by one, though the paper was never marked as read'(env, page) {
      const r = shared(env);
      await page.waitFor(`CO.paper && CO.me.name !== 'me'`, 8000);
      r.sends('Other papers', 'Many papers', 'Related work: many');
      await page.command('look');
      await waits(page, 'Mina sent changes.');
      await page.waitFor(`document.activeElement.classList.contains('send-card')`, 3000, 'the card has the focus');
      await page.key('Enter');
      await waits(page, 'You have the changes of Mina.');
      eq((await text(page)).includes('Nothing to send'), false, 'the answer is about what was asked');
      await page.waitFor(`document.activeElement.dataset.k === 'send got' && !CO.sent.busy`, 5000, 'the focus on what comes next');
      await page.key('Enter');
      await page.waitFor(`CO.view === 'since' && $('#panel-coauthors .since-card, #panel-coauthors .co-card')`, 9000, 'the changes');
      await waits(page, 'Related work: many');
      eq(await page.eval(`$('#panel-coauthors .d-ins').textContent`), 'Many', 'what is new');
    },

    async 'send: a change of the abstract is called that; comments that come are shown by what they say'(env, page) {
      const abs = MAIN.replace('\\begin{document}', () => '\\begin{document}\n\\begin{abstract}\nWe show a thing.\n\nIt has two parts.\n\\end{abstract}\n');
      env.write('main.tex', abs);
      const r = shared(env);
      env.write('main.tex', abs.replace('two parts', 'three parts'));
      await page.waitFor(`FILES['main.tex'].text.includes('three parts')`, 9000, 'the change on the page');
      await open(page, 'Send to');
      eq(await page.eval(`$('#send-why').placeholder`), 'Changes to Abstract');
      env.write('main.tex', abs);
      const c = (id, t) => JSON.stringify({ id, t: '2026-12-01T10:00:00Z', by: MINA, do: 'comment', text: t, at: { file: 'main.tex', kind: 'para', before: '', after: '' } }) + '\n';
      for (const [id, t] of [['m1', 'Is this true?'], ['m2', 'Cite them.']]) { fs.appendFileSync(path.join(r.mina, 'comments.jsonl'), c(id, t)); git(r.mina, MINA, 'add', '-A'); git(r.mina, MINA, 'commit', '-qm', 'Comments on the paper'); }
      git(r.mina, MINA, 'push', '-q');
      await page.eval(`CO.sendLook()`);
      await waits(page, 'Mina sent changes');
      const t = (await text(page)).replace(/\s+/g, ' ');
      has(t, 'Comment: \u201cIs this true?\u201d Mina, 1 Dec', 'the first'); has(t, 'Comment: \u201cCite them.\u201d', 'the second'); hasNot(t, 'Comments on the paper', 'not the name of the commit');
      await page.click(k('incoming'));
      await waits(page, '2 new comments and answers');
    },

    async 'send: Esc closes what they change and not the panel; that their changes are unread is still said after a send'(env, page) {
      const r = shared(env);
      await page.waitFor(`CO.paper && CO.me.name !== 'me'`, 8000);
      r.sends('Other papers', 'Many papers', 'Related work: many');
      await page.command('look');
      await waits(page, 'Mina sent changes.');
      await page.click(k('incoming'));
      await waits(page, 'main.tex');
      await page.key('Escape');
      await page.waitFor(`!$('#panel-coauthors').innerText.includes('main.tex')`, 3000, 'the changes put away');
      eq(await page.eval(`PANELS.shown + ' ' + document.activeElement.dataset.k`), 'coauthors incoming', 'the panel stays, and the focus on the button');
      await page.key('Escape');
      eq(await page.eval(`PANELS.shown`), null, 'the next Esc closes it');
      await page.command('send');
      await waits(page, 'Mina sent changes.');
      await page.click(k('get'));
      await waits(page, 'You have the changes of Mina.');
      await page.waitFor(`!CO.sent.busy && ORDER.some((s) => s.src.startsWith('Many papers'))`, 9000);
      await page.select('Final words'); await page.type('Last words'); await page.save();
      await waits(page, 'Why (they see this)');
      await page.click(k('send'));
      await waits(page, 'Sent to');
      has(await text(page), 'You have the changes of Mina.', 'still to be read');
      await page.click(k('got read'));
      await waits(page, 'Related work: many');
      await page.eval(`CO.show('send')`);
      await page.waitFor(`!CO.sent.busy && CO.git && CO.git.files`, 5000); await new Promise((r) => setTimeout(r, 300));
      hasNot(await text(page), 'You have the changes', 'looked at');
    },

    async 'send: Ctrl+Z after their changes came takes back what was typed here, and nothing of theirs'(env, page) {
      const r = shared(env);
      await page.waitFor(`CO.paper && CO.me.name !== 'me'`, 8000);
      await page.select('Final words', 'end'); await page.type(' of mine');
      await page.key('s', { ctrl: true });
      await page.waitFor(`!editedFiles().length`, 6000);
      r.sends('Other papers', 'Many papers', 'Related work: many');
      await page.command('look');
      await waits(page, 'Mina sent changes');
      await page.click(k('get'));
      await page.select('Final words of mine', 'end');        // on in the text at once
      await page.waitFor(`ORDER.some((s) => s.src.startsWith('Many papers')) && !CO.sent.busy && CO.since.news !== null`, 9000);
      eq(await page.eval(`$('#doc').contains(document.activeElement)`), true, 'the cursor stays in the text');
      await page.key('z', { ctrl: true });
      const theirs = MAIN.replace('Other papers', 'Many papers');
      eq(await page.eval(`FILES['main.tex'].text`), theirs, 'my words are gone, hers are there');
      await page.key('y', { ctrl: true });
      eq(await page.eval(`FILES['main.tex'].text`), theirs.replace('Final words', 'Final words of mine'), 'and redone');
      await page.key('z', { ctrl: true }); await page.key('s', { ctrl: true });
      await page.waitFor(`!editedFiles().length && !SAVING`, 6000);
      eq(env.read('main.tex'), theirs, 'saved');
    },

    async 'send: what is typed while their changes come in is put together with them'(env, page) {
      const r = shared(env);
      await page.waitFor(`CO.paper && CO.me.name !== 'me'`, 8000);
      r.sends('Other papers', 'Many papers', 'Related work: many');
      await page.command('look');
      await waits(page, 'Mina sent changes');
      await page.eval(`{ const f = window.fetch; window.fetch = async (u, o) => { const a = await f(u, o); if (String(u) === '/api/doc') await new Promise((ok) => setTimeout(ok, 900)); return a; }; }`);
      await page.click(k('get'));
      await page.waitFor(`CO.sent.got`, 6000);
      await page.select('Final words', 'end'); await page.type(' of mine');
      const theirs = MAIN.replace('Other papers', 'Many papers'), both = theirs.replace('Final words', 'Final words of mine');
      await page.waitFor(`ORDER.some((s) => s.src.startsWith('Many papers'))`, 9000, 'hers in the page');
      eq(await page.eval(`commit(false), FILES['main.tex'].text`), both, 'both');
      eq(await page.eval(`$('#doc').contains(document.activeElement)`), true, 'the cursor stays');
      await page.key('z', { ctrl: true });
      eq(await page.eval(`FILES['main.tex'].text`), theirs, 'Ctrl+Z: mine only');
      await page.key('y', { ctrl: true }); await page.key('s', { ctrl: true });
      await page.waitFor(`!editedFiles().length && !SAVING`, 6000, 'saved without a question');
      eq(env.read('main.tex'), both);
    },

    async 'send: edits not saved are saved first, and put together with the changes of a co-author'(env, page) {
      const r = shared(env);
      r.sends('Other papers', 'Many papers', 'Many');
      await type(page, 'Final words', ' here');
      await open(page, 'Save and send');
      await page.click(k('fetch'));
      await waits(page, 'Mina sent changes first.');
      untouched(env, 'main.tex');
      eq(await page.eval(`$('#panel-coauthors [data-k="get"]').textContent`), 'Save and get them');
      await page.click(k('get'));
      await waits(page, 'Why (they see this)');
      const both = MAIN.replace('Other papers', 'Many papers').replace('Final words', 'Final words here');
      eq(env.read('main.tex'), both, 'both on disk');
      await page.waitFor(`ORDER.some((s) => s.src.startsWith('Final words here')) && ORDER.some((s) => s.src.startsWith('Many papers'))`, 9000, 'both on the page');
      await page.click(k('send'));
      await waits(page, 'Sent to');
      eq(inRemote(r), both.trim());
      has(JSON.stringify(await page.eval(`fetch('/api/history').then((r) => r.json())`)), 'main.tex', 'kept in History');
    },

    async 'send: the same words changed by both: nothing is touched, committed or not, and both are shown'(env, page) {
      const r = shared(env);
      r.sends('Final words', 'Last words', 'Last');
      env.write('main.tex', MAIN.replace('Final words', 'Closing words'));
      for (const committed of [false, true]) {
        if (committed) git(env.paper, ANA, 'commit', '-qam', 'Closing');
        const before = local(env);
        if (committed) await page.eval(`(() => { const f = window.fetch; window.fetch = async (u, o) => { const r = await f(u, o); if (String(u).endsWith('/status')) await new Promise((ok) => { window.LATE = ok; }); return r; }; })()`);      // the repository is read slowly
        await open(page, committed ? 'Mina' : 'Send to');
        await page.click(k('fetch')); await waits(page, 'Mina sent changes first.');
        await page.click(k('get'));
        await page.waitFor(`document.activeElement.classList.contains('settle-card')`, 9000, 'both versions, to settle in the page (tests/features/settle.js)');
        eq(local(env), before, 'nothing changed');
        eq(await page.eval(`[...document.querySelectorAll('.settle-text')].map((x) => x.textContent.trim()).join('|')`), 'Closing words of the paper.|Last words of the paper.', 'side by side');
        if (committed) { await page.eval(`LATE()`); await page.eval(`new Promise((ok) => setTimeout(ok, 300))`); eq(await page.eval(`document.activeElement.classList.contains('settle-card')`), true, 'the focus stays'); }
        await page.key('Escape'); await waits(page, 'changed the same words in main.tex');
        if (committed) await page.eval(`LATE()`);
        eq(local(env), before, 'nor by Esc');
      }
    },

    async 'send: comments go alone, and are put together with those of a co-author'(env, page) {
      const c = (who, id, t) => JSON.stringify({ id, t: '2026-12-29T10:00:00Z', by: who, do: 'comment', text: t, at: { file: 'main.tex', kind: 'para', quote: 'Final words', from: 0, before: '', after: '', block: 'Final words' } }) + '\n';
      env.write('comments.jsonl', c(ANA, 'a1', 'One')); env.write('.gitattributes', 'comments.jsonl merge=union\n');
      const r = shared(env);
      fs.appendFileSync(path.join(r.mina, 'comments.jsonl'), c(MINA, 'm1', 'Two')); git(r.mina, MINA, 'commit', '-qam', 'b'); git(r.mina, MINA, 'push', '-q');
      fs.appendFileSync(path.join(env.paper, 'comments.jsonl'), c(ANA, 'a2', 'Three'));
      await open(page, 'Your comments and answers');
      await page.click(k('send')); await waits(page, 'Mina sent changes first.');
      await page.click(k('get'));
      await page.waitFor(`!CO.sent.busy && CO.sent.state === 'got' && CO.threads.length === 3`, 9000, 'the three comments');
      await waits(page, 'Send to'); await page.click(k('send')); await waits(page, 'Sent to');
      eq(inRemote(r, 'comments.jsonl').split('\n').map((l) => JSON.parse(l).text).sort().join(), 'One,Three,Two', 'all three');
      eq(git(env.paper, ANA, 'status', '--porcelain'), '');
    },

    async 'send: no answer, a refused password, a refused push: said in words, the work and the reason stay'(env, page) {
      const r = shared(env);
      env.write('main.tex', MAIN.replace('Final words', 'Last words'));
      const before = local(env), bad = path.join(env.dir, 'ssh');
      const answers = (line) => { fs.writeFileSync(bad, `#!/bin/sh\necho '${line}' >&2\nexit 255\n`, { mode: 0o755 }); };
      git(env.paper, ANA, 'config', 'core.sshCommand', bad); git(env.paper, ANA, 'remote', 'set-url', 'origin', 'ana@server.invalid:paper.git');
      answers('ssh: Could not resolve hostname server.invalid: Name or service not known');
      await open(page, 'Send to'); await why(page, 'The reason');
      await page.key('Enter', { ctrl: true }); await waits(page, 'Not sent: no connection.');
      has(await text(page), 'Your work is saved here');
      answers('ana@server.invalid: Permission denied (publickey).');
      await page.click(k('send')); await waits(page, 'Not sent: the server refused the password.');
      eq(local(env), before, 'nothing was committed');
      eq(await page.eval(`$('#send-why').value`), 'The reason');
      // the server takes the question and refuses the push: the commit waits
      git(env.paper, ANA, 'remote', 'set-url', 'origin', r.remote);
      fs.writeFileSync(path.join(r.remote, 'hooks', 'pre-receive'), '#!/bin/sh\necho "The branch is closed" >&2\nexit 1\n', { mode: 0o755 });
      await page.click(k('send')); await waits(page, 'Not sent: the server refused it.');
      has(await text(page), 'The branch is closed'); has(await text(page), 'Not sent yet:');
      fs.unlinkSync(path.join(r.remote, 'hooks', 'pre-receive'));
      await page.click(k('send')); await waits(page, 'Sent to');
      eq(git(r.remote, ANA, 'log', '--format=%s', 'main'), 'The reason\nFirst version', 'once');
    },

    async 'send: a paper without Git is shared through an empty repository; one with other files is refused'(env, page) {
      const other = path.join(env.dir, 'other'), full = path.join(env.dir, 'full.git'), empty = path.join(env.dir, 'empty.git');
      fs.mkdirSync(other); fs.writeFileSync(path.join(other, 'a.tex'), 'a'); git(other, MINA, 'init', '-q', '-b', 'main'); git(other, MINA, 'add', '-A'); git(other, MINA, 'commit', '-qm', 'Other');
      git(env.dir, MINA, 'clone', '-q', '--bare', other, full); git(env.dir, MINA, 'init', '-q', '--bare', empty);
      await open(page, 'This paper has no shared repository.');
      await page.waitFor(`document.activeElement.dataset.k === 'send why'`, 4000, 'the focus on the button');
      await page.key('Enter');
      await waits(page, 'Address of the repository');
      const put = async (t) => { await page.eval(`$('#send-address').select()`); await page.type(t); await page.key('Enter'); };
      await put('ext::sh -c true');
      await page.waitFor(`$('#panel-coauthors').innerText.includes('not the address of a repository')`, 6000);
      await put(full); await waits(page, 'That repository holds other files.');
      eq(fs.existsSync(path.join(env.paper, '.git')), false, 'nothing was made');
      await put(empty); await waits(page, 'Why (they see this)');
      me(env);
      untouched(env, 'main.tex');
      await page.click(k('send')); await waits(page, 'Sent to');
      eq(git(empty, ANA, 'show', 'main:main.tex'), MAIN.trim(), 'the paper is there');
      hasNot(git(empty, ANA, 'ls-tree', '-r', '--name-only', 'main'), '.aux', 'no files of a build');
    },
  };
};
