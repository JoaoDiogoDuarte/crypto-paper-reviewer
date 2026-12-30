// Faults that were known and left: two people of one name, very many comments
// on one place, the heading of a \paragraph, a proof in one version, a file that
// is read twice, a copy the assistant's tool has shut, and a full disk.
'use strict';
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const FAKE = [process.execPath, path.join(__dirname, '..', 'fake_agent.js')];
process.env.PE_CHAT_AGENTS = process.env.PE_CHAT_AGENTS || JSON.stringify({ claude: FAKE, agy: FAKE });   // never the real tools
const PRE = '\\documentclass{article}\n\\usepackage{amsmath,amsthm,cleveref}\n\\newtheorem{theorem}{Theorem}\n\\newif\\iffull\n\\fulltrue\n\\begin{document}\n';
module.exports = ({ eq, has, hasNot, sleep }) => {
  async function open(env, page, text, last, files = {}) {
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(text)} && $('#doc').textContent.includes(${JSON.stringify(last)})`, 9000, 'the paper');
    await sleep(150);
  }
  const now = (page, f = 'main.tex') => page.eval(`(flushEdits(), commit(), FILES[${JSON.stringify(f)}].text)`);
  const undo = async (page) => { await page.key('z', { ctrl: true }); await sleep(200); };
  const git = (dir, name, mail, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: mail, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: mail } });
  const NAME = 'Ana Silva';
  const repo = (env) => {
    git(env.paper, NAME, 'ana@one.example', 'init', '-q', '-b', 'main');
    git(env.paper, NAME, 'ana@one.example', 'config', 'user.name', NAME);
    git(env.paper, NAME, 'ana@one.example', 'config', 'user.email', 'Ana@one.example');
    git(env.paper, NAME, 'ana@one.example', 'add', '-A');
    git(env.paper, NAME, 'ana@one.example', 'commit', '-qm', 'First version');
  };
  const reload = async (page) => {
    await page.send('Page.reload'); await sleep(300);
    await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && !!CO.paper`, 15000, 'the page');
  };
  const lines = (env) => env.read('comments.jsonl').trim().split('\n').map((l) => JSON.parse(l));
  const card = (text) => `[...document.querySelectorAll('#panel-coauthors .co-card')].find((c) => c.innerText.includes(${JSON.stringify(text)}))`;
  const at = { file: 'main.tex', kind: 'para', quote: '', from: 0, before: '', after: '', block: 'Final words of the paper.\n' };
  const comment = (id, who, text) => JSON.stringify({ id, t: '2026-12-01T10:00:00Z', by: NAME, ...(who ? { who } : {}), do: 'comment', text, at }) + '\n';
  const see = async (page, text) => { await page.eval(`CO.show('comments')`); await page.waitFor(`!!${card(text)}`, 9000, text); };

  return {
    async 'leftovers: a comment of another person with my name is not mine; one without a number is, as before'(env, page) {
      repo(env); await reload(page);
      const other = 'aaaabbbbccccdddd';
      env.write('comments.jsonl', comment('c1', other, 'Hers') + comment('c2', '', 'Of an older version'));
      await page.eval(`CO.reread(true)`);
      await page.select('Final words');
      await page.key('C', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.activeElement.dataset.k === 'write new'`, 4000, 'the field');
      await page.type('My own'); await page.key('Enter', { ctrl: true });
      await page.waitFor(`CO.threads.length === 3 && !CO.writing`, 6000, 'written');
      await see(page, 'Hers');
      const says = (t) => page.eval(`(() => { const c = ${card(t)}; return c.querySelector('.co-name').textContent + ' ' + [...c.querySelectorAll('button')].map((b) => b.textContent).filter((x) => /Edit|Delete/.test(x)); })()`);
      eq(await says('Hers'), NAME + ' ', 'another person'); eq(await says('My own'), 'You Edit,Delete', 'mine'); eq(await says('Of an older version'), 'You Edit,Delete', 'as before');
      // what is written: a number of chance beside the name, the same each time, and no address
      const mine = lines(env).pop();
      eq(/^[0-9a-f]{16}$/.test(mine.who), true, 'the number'); eq(mine.who !== other, true);
      hasNot(env.read('comments.jsonl'), 'one.example', 'no address'); hasNot(env.read('comments.jsonl'), require('os').hostname(), 'no computer');
      await page.click(`js:[...${card('My own')}.querySelectorAll('button')].find((b) => b.textContent === 'Reply')`);
      await page.type('More'); await page.key('Enter', { ctrl: true });
      await page.waitFor(`CO.threads.some((t) => t.replies.length)`, 6000, 'the answer');
      eq(lines(env).pop().who, mine.who, 'the same number');
      // written by me at another computer: said once, and taken back
      const settings = async (word) => {
        await page.eval(`openSettings('people')`);
        await page.waitFor(`[...document.querySelectorAll('.same-name button')].some((b) => b.textContent === ${JSON.stringify(word)})`, 6000, word);
        await page.click(`js:[...document.querySelectorAll('.same-name button')].find((b) => b.textContent === ${JSON.stringify(word)})`);
      };
      await settings('They are mine');
      await page.waitFor(`CO.isMine(CO.threads.find((t) => t.id === 'c1'))`, 6000, 'mine too');
      await settings('Not mine');
      await page.waitFor(`!CO.isMine(CO.threads.find((t) => t.id === 'c1'))`, 6000, 'hers again');
      eq(env.read('comments.jsonl').startsWith(comment('c1', other, 'Hers') + comment('c2', '', 'Of an older version')), true, 'no old line is changed');
    },

    async 'leftovers: a commit of another person with my name is no change of my own'(env, page) {
      repo(env);
      env.write('main.tex', env.read('main.tex').replace('Final words', 'My final words')); git(env.paper, NAME, 'ana@one.example', 'commit', '-qam', 'Mine');
      await reload(page);
      const base = git(env.paper, NAME, 'x', 'rev-parse', 'HEAD~1').trim();
      env.write('main.tex', env.read('main.tex').replace('lazy dog', 'sleepy dog')); git(env.paper, NAME, 'ana@two.example', 'commit', '-qam', 'Hers');
      await page.waitFor(`$('#doc').textContent.includes('sleepy dog')`, 9000, 'her change');
      const got = await page.eval(`(async () => { const post = (w, b) => fetch('/api/coauthors/' + w, { method: 'POST', headers: { 'X-Token': TOKEN }, body: JSON.stringify(b) }).then((r) => r.json());
        const t = FILES['main.tex'].text.split('\\n'), line = (w) => t.findIndex((l) => l.includes(w)) + 1;
        const w = await post('who', { ref: '${base}', files: { 'main.tex': { text: FILES['main.tex'].text, blocks: [[line('sleepy'), line('sleepy')], [line('My final'), line('My final')]] } } });
        await post('read', { mark: true, commit: '${base}' });
        return { by: w.files['main.tex'].blocks.map((b) => b.by), fresh: (await post('read', {})).new, all: JSON.stringify(w) }; })()`);
      eq(JSON.stringify(got.by), JSON.stringify([[NAME], ['']]), 'whose'); eq(got.fresh, 1, 'one is new to me'); hasNot(got.all, 'example', 'no address goes to the page');
      await page.eval(`CO.show('since')`);
      await page.waitFor(`$('#panel-coauthors').innerText.includes('sleepy')`, 12000, 'her change in the list');
      has(await page.eval(`$('#panel-coauthors').innerText`), '1 change of your own', 'mine is counted apart');
    },

    async 'leftovers: 300 comments on one word leave the page as long as it is, and each can be reached'(env, page) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
      const long = await page.eval(`document.documentElement.scrollHeight`);
      env.write('comments.jsonl', Array.from({ length: 300 }, (_, i) => comment('c' + i, '', 'Number ' + i + '.')).join(''));
      await page.waitFor(`CO.threads.length === 300 && !!document.querySelector('#margin .co-card')`, 12000, 'the comments');
      eq(await page.eval(`document.querySelectorAll('#margin .co-card').length + ' ' + document.querySelector('#margin .co-more').textContent`), '3 297 more');
      eq(await page.eval(`document.documentElement.scrollHeight`) - long < 400, true, 'the page stays its length');
      await page.click('#margin .co-more');
      await page.waitFor(`document.activeElement.dataset.k === 'c3'`, 6000, 'the fourth has the focus');
      eq(await page.eval(`document.querySelectorAll('#panel-coauthors .co-card').length`), 50, 'a part of them');
      // the arrows go on over the end of the part, and back
      await page.eval(`[...document.querySelectorAll('#panel-coauthors .co-card')].pop().focus()`);
      await page.key('ArrowDown'); eq(await page.eval(`document.activeElement.dataset.k`), 'c50', 'on');
      await page.key('ArrowUp'); eq(await page.eval(`document.activeElement.dataset.k`), 'c49', 'back');
      // (the one that is open is drawn, wherever it is)
      await page.eval(`CO.goThread(CO.threads[222])`); await page.waitFor(`!!${card('Number 222.')}`, 4000, 'one far down');
      await page.click(`js:[...${card('Number 222.')}.querySelectorAll('button')].find((b) => b.textContent === 'Resolve')`);
      await page.waitFor(`CO.threads[222].state === 'resolved' && !${card('Number 222.')}`, 6000, 'resolved');
      eq(lines(env).length, 301, 'one line more');
    },

    async 'leftovers: 300 suggestions on one paragraph leave the page as long as it is, and each can be reached'(env, page) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
      const long = await page.eval(`document.documentElement.scrollHeight`), old = 'Final words of the paper.';
      has(env.read('main.tex'), old);
      const suggest = (i, a, b) => JSON.stringify({ id: 's' + i, t: '2026-12-01T10:00:00Z', by: 'Ben', do: 'suggest', text: '', old: a, new: b, at: { ...at, block: '' } }) + '\n';
      env.write('comments.jsonl', Array.from({ length: 300 }, (_, i) => suggest(i, old, 'Final words ' + i + ' of the paper.')).join(''));
      await page.waitFor(`CO.threads.length === 300 && !!document.querySelector('#doc .co-sug')`, 12000, 'the suggestions');
      eq(await page.eval(`document.querySelectorAll('#doc .co-sug[data-id]').length + ' ' + document.querySelector('#doc .co-rest').textContent`), '3 297 more suggestions');
      eq(await page.eval(`document.documentElement.scrollHeight`) - long < 600, true, 'the page stays its length');
      await page.click('#doc .co-rest button');
      await page.waitFor(`document.activeElement.dataset.k === 's3'`, 6000, 'the fourth has the focus');
      eq(await page.eval(`!!document.querySelector('#doc .co-sug[data-id="s3"]')`), true, 'and its box in the page');
      // Review, All: a part of them, and the arrows go on
      await page.eval(`openPanel('review')`); await page.waitFor(`!!document.querySelector('#panel-review .co-more')`, 6000, 'All');
      const drawn = () => page.eval(`document.querySelectorAll('#panel-review .rv-list > .co-card, #panel-review .rv-list > .rv-row').length`);
      eq(await drawn(), 50); has(await page.eval(`$('#panel-review').innerText`), '300 suggestions');
      await page.click(`#panel-review .co-more[data-k="later"]`);
      eq(await page.eval(`document.activeElement.dataset.k`), 's50', 'the next part'); eq(await drawn(), 50);
      await page.eval(`[...document.querySelectorAll('#panel-review .rv-row')].pop().focus()`); await page.key('ArrowDown');
      await page.waitFor(`document.activeElement.dataset.k === 's100'`, 4000, 'over its end');
      // Accept all draws the boxes at its end, not after each
      const words = old.split(' ');
      env.write('comments.jsonl', words.map((w, i) => suggest(i, old, words.map((x, k) => (k === i ? 'new' + x : x)).join(' '))).join(''));
      await page.eval(`CO.show('comments')`); await page.waitFor(`CO.threads.length === ${words.length}`, 9000, 'five');
      await page.eval(`window.drawings = 0; document.addEventListener('comments-drawn', () => window.drawings++)`);
      await page.click(`js:[...document.querySelectorAll('#panel-coauthors button')].find((b) => b.textContent === 'Accept all')`);
      await page.waitFor(`/suggestions? accepted/i.test($('#toasts').innerText)`, 9000, 'accepted');
      eq(await page.eval(`window.drawings`) < 4, true, 'drawn once');
    },

    async 'leftovers: the labels of sub-figures in a file read twice are those of LaTeX'(env, page) {
      const sub = (n, k) => `\\begin{subfigure}{.4\\textwidth}${n}\\caption{${n}}\\label{fig:${k}}\\end{subfigure}\n`;
      const twice = '\\begin{figure}\n' + sub('Left', 'l') + sub('Right', 'r') + '\\caption{Both sides}\\label{fig:b}\n\\end{figure}\n\nSee \\ref{fig:l}, \\ref{fig:r} and \\ref{fig:b}.\n';
      // (main.aux as pdflatex writes it)
      const aux = [1, 2].map((n) => `\\newlabel{fig:l}{{${n}a}{1}{}{subfigure.${n}.1}{}}\n\\newlabel{sub@fig:l}{{a}{1}{}{subfigure.${n}.1}{}}\n\\newlabel{fig:r}{{${n}b}{1}{}{subfigure.${n}.2}{}}\n\\newlabel{sub@fig:r}{{b}{1}{}{subfigure.${n}.2}{}}\n\\newlabel{fig:b}{{${n}}{1}{}{figure.${n}}{}}\n`).join('');
      await open(env, page, '\\documentclass{article}\n\\usepackage{graphicx,subcaption}\n\\begin{document}\nFirst words.\n\n\\input{twice}\n\nBetween.\n\n\\input{twice}\n\nLast words, \\ref{fig:r}.\n\\end{document}\n', 'Last words', { 'twice.tex': twice, 'main.aux': '\\relax\n' + aux });
      await page.waitFor(`document.querySelectorAll('#doc .readagain').length === 1`, 9000, 'twice');
      await page.waitFor(`document.querySelectorAll('#doc .capno, #doc .capnum').length > 1`, 6000, 'numbers');
      eq(await page.eval(`[...document.querySelectorAll('#doc .chip.ref')].map((e) => e.textContent.trim()).join(' ')`), '2a 2b 2 2a 2b 2 2b');
      eq(await page.eval(`[...document.querySelectorAll('#doc .capnum')].map((e) => e.textContent.trim()).join(' ')`), 'Figure 1. Figure 2.');
    },

    async 'leftovers: a save that failed is said in red before a build that failed, until one goes through'(env, page) {
      await page.select('Final words', 'end'); await page.type(' here');
      const was = env.read('main.tex');
      // (the answer of the server on a full disk)
      await page.eval(`(() => { const real = window.fetch; window.full = true; window.fetch = (u, o) => (window.full && String(u) === '/api/save' ? Promise.resolve(new Response(JSON.stringify({ error: 'the disk is full' }), { status: 500 })) : real(u, o)); })()`);
      await page.key('s', { ctrl: true });
      const said = () => page.eval(`$('#banner').hidden ? '' : $('#banner').innerText`);
      await page.waitFor(`/Saving main.tex failed: the disk is full/.test($('#banner').innerText)`, 6000, 'said');
      await page.eval(`setBuild({ state: 'running', message: 'latexmk', at: 1 }); setBuild({ state: 'error', message: 'fflush() failed', at: 2 })`);
      has(await said(), 'Saving main.tex failed: the disk is full. Your edits are still here.', 'still, after the build');
      eq(await page.eval(`$('#banner').classList.contains('critical')`), true, 'red'); eq(env.read('main.tex'), was);
      await page.key('Escape'); has(await said(), 'Saving main.tex failed', 'Esc leaves it');
      await page.eval(`window.full = false`);
      await page.click(`js:[...document.querySelectorAll('#banner button')].find((b) => b.textContent === 'Save again')`);
      await page.waitFor(`!/Saving main.tex failed/.test($('#banner').innerText) || $('#banner').hidden`, 9000, 'over');
      has(env.read('main.tex'), 'Final words here');
    },

    async 'leftovers: the cross and Delete of a \\paragraph take its heading, the text stays'(env, page) {
      const text = PRE + '\\section{Start}\n\nFirst words.\n\n\\paragraph{Our way.} It is short.\n\nLast words.\n\\end{document}\n', less = text.replace('\\paragraph{Our way.} ', '');
      await open(env, page, text, 'Last words');
      const seg = `ORDER.find((s) => s.src.includes('It is short'))`;
      await page.click(`js:${seg}.el.querySelector('.deltool')`); await sleep(200);
      eq(await now(page), less, 'the cross'); await page.select('Last words', 'end'); await undo(page); eq(await now(page), text, 'undone');
      await page.select('is short', 'end'); await page.key('Enter', { alt: true });
      await page.waitFor(`!!document.querySelector('#typelist.blockmenu:not([hidden])')`, 3000, 'the menu');
      has(await page.eval(`$('#typelist').innerText`), 'Delete the heading');
      await page.key('Delete'); await sleep(200);
      eq(await now(page), less, 'the menu'); await undo(page); eq(await now(page), text, 'undone');
      // a second press takes the text
      await page.click(`js:${seg}.el.querySelector('.deltool')`); await sleep(200);
      await page.click(`js:${seg}.el.querySelector('.deltool')`); await sleep(200);
      hasNot(await now(page), 'It is short');
    },

    async 'leftovers: a proof out of an \\iffull stays in that version in the appendix'(env, page) {
      const proof = '\\begin{proof}\nIt is clear.\n\\end{proof}';
      const text = (body) => PRE + '\\section{Start}\n\n\\begin{theorem}\\label{thm:a}\nAll is well.\n\\end{theorem}\n\n' + body + '\n\nLast words.\n\n\\appendix\n\n\\section{More}\n\nMore words.\n\\end{document}\n';
      const move = async () => { await page.select('It is clear', 'end'); await page.key('Enter', { alt: true }); await page.waitFor(`!!document.querySelector('#typelist.blockmenu:not([hidden])')`, 3000, 'the menu'); await page.key('a'); await sleep(250); };
      const whole = text('\\iffull\n' + proof + '\n\\fi');
      await open(env, page, whole, 'More words');
      await move();
      const t = await now(page), app = t.slice(t.indexOf('\\appendix'));
      has(app, 'More words.\n\n\\iffull\n\\section{Proof of Theorem~\\ref{thm:a}}'); has(app, proof + '\n\\fi\n', 'and its end');
      has(await page.eval(`[...document.querySelectorAll('.toast')].map((x) => x.textContent).join()`), 'only in the version with \\iffull', 'it is said');
      await undo(page); eq(await now(page), whole, 'undone');
      await open(env, page, text(proof), 'More words'); await move();
      hasNot(await now(page).then((x) => x.slice(x.indexOf('\\appendix'))), '\\iffull', 'none where none was');
    },

    async 'leftovers: a file read twice is in Contents twice, and each reading has the numbers of LaTeX'(env, page) {
      const body = '\\section{Body}\\label{sec:b}\nIn \\cref{thm:a} and \\cref{sec:b}.\n\n\\begin{theorem}\\label{thm:a} All is well. \\end{theorem}\n\n\\subsection{Deep}\n\\begin{equation}\\label{eq:a} a = b \\end{equation}\n\n\\begin{table}\\caption{Sizes}\\label{tab:a}\\begin{tabular}{l}x\\end{tabular}\\end{table}\n';
      await open(env, page, PRE + '\\section{Start}\nSee \\cref{thm:a}.\n\n\\input{body}\n\n\\section{Between}\n\\begin{theorem}\\label{thm:m} Mid. \\end{theorem}\n\n\\input{body}\n\n\\section{Last}\nLast words.\n\\end{document}\n', 'Last words', { 'body.tex': body });
      await page.waitFor(`document.querySelectorAll('#doc .readagain').length === 1`, 9000, 'twice');
      await page.eval(`sidebarOpen() || toggleSidebar(true)`); await sleep(600);
      const rows = () => page.eval(`(refreshSidebar(), SIDEBAR.all.map((i) => (i.num + ' ' + i.text).trim()).join(' | '))`);
      // (as pdflatex numbers it)
      eq(await rows(), '1 Start | 2 Body | Theorem 1 | 2.1 Deep | 3 Between | Theorem 2 | 4 Body | Theorem 3 | 4.1 Deep | 5 Last');
      const all = (sel) => page.eval(`[...document.querySelectorAll('#doc ${sel}')].map((e) => e.textContent.trim()).join(' | ')`);
      eq(await all('.capnum'), 'Table 1. | Table 2.'); eq((await all('.katex-html .tag')).replace(/\u200b/g, ''), '(1) | (2)');
      eq((await all('.chip.ref')).replace(/\u00a0/g, ' ').toLowerCase(), 'theorem 3 | theorem 3 | section 4 | theorem 3 | section 4', 'a reference has the last');
      // a click goes to the second one
      await page.eval(`window.scrollTo(0, 0)`);
      await page.click(`js:[...document.querySelectorAll('#sb-list .sb-item')].filter((r) => r.textContent.includes('Body'))[1]`); await sleep(400);
      eq(await page.eval(`document.activeElement.closest('.readagain') !== null && document.activeElement.getBoundingClientRect().top < innerHeight && document.activeElement.getBoundingClientRect().bottom > 0`), true, 'it is in sight');
      // it follows the first
      await page.select('Deep', 'end'); await page.type(' water');
      await page.waitFor(`SIDEBAR.all.filter((i) => i.text === 'Deep water').length === 2`, 6000, 'both are renamed');
      eq(await now(page, 'body.tex'), body.replace('Deep', 'Deep water'), 'one place in the file');
    },

    async 'leftovers: the assistant goes on after its tool shut its copy, and what it had written is there'(env, page) {
      await page.key('c', { alt: true }); await page.waitFor(`!!document.querySelector('.chat-off .primary')`); await page.key('Enter');
      await page.waitFor(`!!document.querySelector('.chat-foot textarea') && document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
      const say = async (...l) => {
        const n = await page.eval(`CHAT.items.size`);
        await page.click('.chat-foot textarea'); await page.type(l.join('\n')); await page.key('Enter');
        await page.waitFor(`CHAT.items.size > ${n} && CHAT.state === 'idle' && !CHAT.busy`, 20000, 'the answer'); await sleep(200);
      };
      const log = () => page.eval(`document.querySelector('.chat-log').innerText`), was = env.read('main.tex');
      await say('REPLACE main.tex /brown fox/red fox/', 'RIGHTS main.tex', 'RIGHTS .');
      eq(await page.eval(`CHAT.changes.map((c) => c.file).join()`), 'main.tex', 'the change is offered');
      await say('REPLACE main.tex /lazy dog/sleepy dog/', 'SAY Second answer.');
      has(await log(), 'Second answer.'); eq(await page.eval(`CHAT.changes.length`) >= 1, true); has(await page.eval(`CHAT.changes.map((c) => c.new).join()`), 'sleepy dog');
      has(await page.eval(`CHAT.changes.map((c) => c.new).join()`), 'red fox', 'the first one is kept');
      // what rights do not mend: a folder where the text was
      const open = () => page.eval(`CHAT.changes.map((c) => c.new).join()`);
      await say('FOLDER main.tex', 'SAY Third answer.');
      has(await log(), 'left main.tex unreadable'); has(await open(), 'red fox', 'still open after it'); has(await open(), 'sleepy dog');
      // the whole copy is gone, and something else has its name
      const at = path.join(env.state, 'chat', await page.eval('CHAT.id'));
      fs.renameSync(path.join(at, 'copy'), path.join(env.dir, 'old-copy')); fs.writeFileSync(path.join(at, 'copy'), 'x');
      await say('SAY Fourth answer.');
      has(await log(), 'It has a new one, with the suggestions'); has(await log(), 'Fourth answer.');
      has(await open(), 'red fox', 'kept in the new copy'); has(await open(), 'sleepy dog');
      // one that was refused does not come back with it
      const n = await page.eval(`CHAT.changes.length`);
      await page.click(`.chat-changes [data-do="no"]`); await page.waitFor(`CHAT.changes.length < ${n} && !CHAT.busy`, 6000, 'refused');
      const left = await open();
      fs.renameSync(path.join(at, 'copy'), path.join(env.dir, 'old-copy-2')); fs.writeFileSync(path.join(at, 'copy'), 'x');
      await say('SAY Fifth answer.');
      eq(await open(), left, 'the refused one stays away');
      await say('REPLACE main.tex /Final words/Closing words/');
      has(await page.eval(`CHAT.changes.map((c) => c.new).join()`), 'Closing words', 'and it works on');
      eq(env.read('main.tex'), was, 'the paper is as it was');
    },
  };
};
